/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as vscode from 'vscode';
import { XProcAttribute, XProcLexing } from './xprocLexing';
import { XProcHover } from './xprocHover';
import { XProcNavigation } from './xprocNavigation';
import { XProcProblems } from './xprocProblems';
import { XProcNode, XProcSignature, XProcSignatures } from './xprocSignatures';
import { XProcOption, XProcPort, xprocStepNamespaces } from './xprocSteps';
import { parseXml, XmlElement } from './xspecXml';

// the start tag the cursor is in
interface OpenTag {
	start: number;
	name: string;
	// the attributes before the one at the cursor
	attributes: Map<string, string>;
	// what's at the cursor: the text of it so far, and where it starts
	at: 'element' | 'attribute' | 'value';
	typed: string;
	from: number;
	// for a value: its attribute
	attribute?: string;
}

// XProc 3: completion of a pipeline's elements, attributes and attribute values:
// - an element: the steps, and the other elements that can be there. A step is inserted with its required options, and a
//   p:with-input for each input port that must be connected - an XML Calabash extension step, with its library imported
// - an attribute: the options of the step, or the attributes of another XProc element
// - a value: those of an option with a list of them, an option's name, a port's name
// XPath expressions, and those in value templates, are completed as in a stylesheet (see XsltDefinitionProvider)
export class XProcCompletions {
	private static readonly booleans = ['sequence', 'primary', 'required', 'static', 'collection', 'psvi-required', 'expand-text'];
	private static readonly contentTypes = ['any', 'xml', 'html', 'text', 'json'];
	private static readonly namesOnly = /^[^<>]*?>/;

	// undefined where the cursor isn't on markup: in an XPath expression, or text
	public static completions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		if (XProcLexing.isVersion1Root(parseXml(text))) {
			return [];
		}
		const tag = XProcCompletions.openTag(text, offset);
		if (!tag) {
			return undefined;
		}
		const parent = XProcSignatures.openNode(text.substring(0, tag.start));
		if (!parent) {
			if (tag.at !== 'element') {
				return XProcCompletions.inTag(document, tag, undefined, offset, text);
			}
			return /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*$/.test(text.substring(0, tag.start)) ? XProcCompletions.rootElements(document, tag, offset, text) : [];
		}
		if (parent.item.children === 'inline' || parent.item.children === 'ignored') {
			// a document: its value templates are XPath
			return XProcCompletions.inTemplate(tag) ? undefined : [];
		}
		return tag.at === 'element' ? XProcCompletions.elements(document, tag, parent, offset, text) : XProcCompletions.inTag(document, tag, parent, offset, text);
	}

	// the attribute value at the position is an XPath expression, or an empty value template - for the shared completions,
	// which can't tell by the attribute's name alone
	public static isXPathValue(document: vscode.TextDocument, position: vscode.Position): boolean {
		const text = document.getText();
		const tag = XProcCompletions.openTag(text, document.offsetAt(position));
		if (tag?.at !== 'value') {
			return false;
		}
		return XProcCompletions.inTemplate(tag) || XProcCompletions.valueKind(text, tag, XProcSignatures.openNode(text.substring(0, tag.start))) === XProcAttribute.XPath;
	}

	// value templates are on, for the text at the position: in inline content, unless an expand-text says not
	public static isExpandText(document: vscode.TextDocument, position: vscode.Position): boolean {
		const node = XProcSignatures.openNode(document.getText().substring(0, document.offsetAt(position)));
		if (node?.item.children !== 'inline' && node?.item.children !== 'bindings') {
			return false;
		}
		for (let n: XProcNode | undefined = node; n; n = n.parent) {
			const value = [...n.element.attributes].find(([name]) => n!.item.role === 'inline' ? /(^|:)inline-expand-text$/.test(name) : /(^|:)expand-text$/.test(name))?.[1];
			if (value !== undefined) {
				return value.trim() !== 'false';
			}
		}
		return true;
	}

	// ---------------------------------------------------------------- where the cursor is

	private static openTag(text: string, offset: number): OpenTag | undefined {
		const start = text.lastIndexOf('<', offset - 1);
		if (start < 0 || /^<[!?/]/.test(text.substring(start, start + 2))) {
			return undefined;
		}
		const before = text.substring(0, start);
		if (before.lastIndexOf('<!--') > before.lastIndexOf('-->') || before.lastIndexOf('<![CDATA[') > before.lastIndexOf(']]>')) {
			return undefined;
		}
		const tag = text.substring(start, offset);
		const name = /^<([\w.:-]*)/.exec(tag)![1];
		if (name.length + 1 === tag.length) {
			return { start, name, attributes: new Map(), at: 'element', typed: name, from: start + 1 };
		}
		const attributes = new Map<string, string>();
		const attribute = /\s*([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
		let end = attribute.lastIndex = name.length + 1;
		let match: RegExpExecArray | null;
		while ((match = attribute.exec(tag)) !== null) {
			attributes.set(match[1], match[2] ?? match[3]);
			end = attribute.lastIndex;
		}
		const rest = tag.substring(end);
		const value = /^\s*([^\s=/>"']+)\s*=\s*(["'])([\s\S]*)$/.exec(rest);
		if (value) {
			return { start, name, attributes, at: 'value', typed: value[3], from: offset - value[3].length, attribute: value[1] };
		}
		const attributeName = /^\s+([\w.:-]*)$/.exec(rest);
		return attributeName ? { start, name, attributes, at: 'attribute', typed: attributeName[1], from: offset - attributeName[1].length } : undefined;
	}

	// in a value, after a '{' that's not closed - '{{' is a literal brace
	private static inTemplate(tag: OpenTag): boolean {
		return tag.at === 'value' && /\{[^}]*$/.test(tag.typed.replace(/\{\{|\}\}/g, ''));
	}

	// an element for the tag at the cursor, as if it were closed
	private static tagNode(text: string, tag: OpenTag, parent: XProcNode | undefined): XProcNode {
		const attributes = new Map(tag.attributes);
		if (!parent) {
			// the outermost element: its namespaces, which may be after the cursor
			const end = text.indexOf('>', tag.start);
			[...text.substring(tag.start, end < 0 ? text.length : end).matchAll(/\s(xmlns(?::[\w.-]+)?)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].forEach((m) => attributes.set(m[1], m[2] ?? m[3]));
		}
		const element: XmlElement = { name: tag.name, attributes, children: [], text: '', start: tag.start, contentStart: tag.from, contentEnd: tag.from, end: tag.from, parent: parent?.element };
		return XProcSignatures.node(element, parent);
	}

	private static valueKind(text: string, tag: OpenTag, parent: XProcNode | undefined): XProcAttribute {
		const node = XProcCompletions.tagNode(text, tag, parent);
		const prefix = XProcSignatures.prefixFor(node.element, XProcLexing.namespace)?.replace(':', '') ?? '';
		return new XProcLexing(text).attribute(node.item, node.isXProc ? node.localName : tag.name, tag.attribute!, prefix, `="${tag.typed}"`);
	}

	// the steps in scope: those declared before the cursor, as the text at the cursor may not be well-formed, or after it
	private static step(document: vscode.TextDocument, text: string, tagStart: number, node: XProcNode): XProcSignature | undefined {
		return XProcProblems.signatures(document, parseXml(text.substring(0, tagStart))).find(node.element) ?? XProcProblems.signatures(document, parseXml(text)).find(node.element);
	}

	// ---------------------------------------------------------------- elements

	private static item(document: vscode.TextDocument, tag: OpenTag, offset: number, label: string, kind: vscode.CompletionItemKind): vscode.CompletionItem {
		const item = new vscode.CompletionItem(label, kind);
		const rest = /^[\w.:-]*/.exec(document.getText().substring(offset, offset + 200))![0];
		const start = document.positionAt(tag.from);
		item.range = { inserting: new vscode.Range(start, document.positionAt(offset)), replacing: new vscode.Range(start, document.positionAt(offset + rest.length)) };
		item.filterText = label;
		return item;
	}

	private static rootElements(document: vscode.TextDocument, tag: OpenTag, offset: number, text: string): vscode.CompletionItem[] {
		if (XProcCompletions.namesOnly.test(text.substring(offset))) {
			return ['p:declare-step', 'p:library'].map((name) => XProcCompletions.item(document, tag, offset, name, vscode.CompletionItemKind.Module));
		}
		const namespaces = 'xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema"';
		const pipeline = XProcCompletions.item(document, tag, offset, 'p:declare-step', vscode.CompletionItemKind.Module);
		pipeline.detail = 'XProc 3 pipeline';
		pipeline.insertText = new vscode.SnippetString(`p:declare-step ${namespaces} version="3.1">\n\t<p:input port="source"/>\n\t<p:output port="result"/>\n\n\t$0\n</p:declare-step>`);
		const library = XProcCompletions.item(document, tag, offset, 'p:library', vscode.CompletionItemKind.Module);
		library.detail = 'XProc 3 library';
		library.insertText = new vscode.SnippetString(`p:library ${namespaces} xmlns:\${1:my}="\${2:http://example.com/steps}" version="3.1">\n\t<p:declare-step type="\${1:my}:\${3:step}">\n\t\t<p:input port="source"/>\n\t\t<p:output port="result"/>\n\n\t\t$0\n\t</p:declare-step>\n</p:library>`);
		return [pipeline, library];
	}

	// the elements other than atomic steps that can be in an element, by its local name
	private static coreChildren(parent: XProcNode): string[] {
		const steps = XProcSignatures.compoundSteps;
		const connections = ['inline', 'document', 'pipe', 'empty'];
		const notes = ['documentation', 'pipeinfo'];
		switch (parent.localName) {
			case 'library':
				return ['import', 'import-functions', 'option', 'declare-step', ...notes];
			case 'declare-step':
				return ['input', 'output', 'option', 'import', 'import-functions', 'declare-step', 'variable', ...steps, ...notes];
			case 'for-each': case 'viewport': case 'if': case 'when':
				return ['with-input', 'output', 'variable', ...steps, ...notes];
			case 'group': case 'otherwise': case 'catch': case 'finally':
				return ['output', 'variable', ...steps, ...notes];
			case 'try':
				return ['output', 'variable', ...steps, 'catch', 'finally', ...notes];
			case 'choose':
				return ['with-input', 'when', 'otherwise', ...notes];
			case 'run':
				return ['with-input', 'run-input', 'run-option', 'output', ...notes];
			case 'input':
				return connections.filter((name) => name !== 'pipe').concat(notes);
			case 'with-input': case 'output': case 'variable': case 'with-option': case 'run-input': case 'run-option':
				return connections.concat(notes);
			default:
				return [];
		}
	}

	private static elements(document: vscode.TextDocument, tag: OpenTag, parent: XProcNode, offset: number, text: string): vscode.CompletionItem[] {
		const prefix = XProcSignatures.prefixFor(parent.element, XProcLexing.namespace);
		if (prefix === undefined) {
			return [];
		}
		// the start tag is there already: only its name is changed
		const nameOnly = XProcCompletions.namesOnly.test(text.substring(offset));
		if (XProcSignatures.isAtomicStep(parent)) {
			return XProcCompletions.stepChildren(document, tag, parent, offset, text, prefix, nameOnly);
		}
		const children = XProcCompletions.coreChildren(parent);
		const items = children.map((name) => {
			const label = prefix + name;
			const item = XProcCompletions.item(document, tag, offset, label, vscode.CompletionItemKind.Keyword);
			item.sortText = '0' + label;
			item.documentation = new vscode.MarkdownString(XProcHover.withPrefix(XProcSignatures.core[name].description, label));
			item.insertText = nameOnly ? label : new vscode.SnippetString(XProcCompletions.coreSnippet(name, prefix));
			return item;
		});
		if (!children.includes('variable') || !children.includes('group')) {
			return items;
		}
		// the steps: the standard steps, those declared or imported, then the extension steps not imported yet
		const root = parseXml(text.substring(0, tag.start))!;
		const add = (label: string, step: XProcSignature, order: string) => {
			const item = XProcCompletions.item(document, tag, offset, label, vscode.CompletionItemKind.Function);
			item.sortText = order + label;
			item.detail = step.declaredIn || step.library ? step.library ?? vscode.workspace.asRelativePath(step.declaredIn!) : undefined;
			item.documentation = XProcHover.stepMarkdown(step, label);
			item.insertText = nameOnly ? label : new vscode.SnippetString(XProcCompletions.stepSnippet(label, step, prefix));
			items.push(item);
			return item;
		};
		XProcSignatures.standardSteps().forEach((step) => add(prefix + XProcLexing.localName(step.type), step, '1'));
		const names = new Set<string>();
		[...XProcProblems.signatures(document, root).declared(), ...XProcProblems.signatures(document, parseXml(text)).declared()].forEach(({ namespace, step }) => {
			const stepPrefix = XProcSignatures.prefixFor(parent.element, namespace);
			const label = stepPrefix + XProcLexing.localName(step.type);
			if (stepPrefix !== undefined && !names.has(label)) {
				names.add(label);
				add(label, step, '0');
			}
		});
		XProcSignatures.extensionSteps().forEach(({ namespace, step }) => {
			const stepPrefix = XProcSignatures.prefixFor(parent.element, namespace);
			const label = stepPrefix + XProcLexing.localName(step.type);
			const edit = step.library ? XProcProblems.importEdit(text.substring(0, tag.start), root, XProcSignatures.prefixFor(root, XProcLexing.namespace) ?? prefix, step.library) : undefined;
			if (stepPrefix !== undefined && !names.has(label) && edit) {
				const item = add(label, step, '2');
				item.detail = `imports ${step.library}`;
				item.additionalTextEdits = [vscode.TextEdit.insert(document.positionAt(edit.at), edit.text)];
			}
		});
		return items;
	}

	private static coreSnippet(name: string, prefix: string): string {
		const tag = prefix + name;
		const required = (XProcSignatures.core[name].required ?? []).map((attribute, i) => ` ${attribute}="$${i + 1}"`).join('');
		switch (name) {
			case 'input': case 'output':
				return `${tag} port="$1"/>`;
			case 'with-input': case 'pipe': case 'empty':
				return `${tag}$1/>`;
			case 'import': case 'import-functions': case 'option': case 'variable': case 'with-option': case 'run-option': case 'run-input': case 'document':
				return `${tag}${required}$0/>`;
			case 'inline': case 'documentation': case 'pipeinfo':
				return `${tag}>$0</${tag}>`;
			case 'choose':
				return `${tag}>\n\t<${prefix}when test="$1">\n\t\t$2\n\t</${prefix}when>\n\t<${prefix}otherwise>\n\t\t$0\n\t</${prefix}otherwise>\n</${tag}>`;
			case 'try':
				return `${tag}>\n\t$1\n\t<${prefix}catch>\n\t\t$0\n\t</${prefix}catch>\n</${tag}>`;
			case 'run':
				return `${tag}>\n\t<${prefix}with-input$1/>\n\t<${prefix}output port="\${2:result}"/>\n</${tag}>`;
			case 'declare-step':
				return `${tag} type="$1">\n\t<${prefix}input port="source"/>\n\t<${prefix}output port="result"/>\n\n\t$0\n</${tag}>`;
			default:
				return `${tag}${required}>\n\t$0\n</${tag}>`;
		}
	}

	// a step with its required options, and its input ports that must be connected
	private static stepSnippet(name: string, step: XProcSignature, prefix: string): string {
		let stop = 1;
		const options = step.options.filter((option) => option.required && !option.name.includes(':') && !step.staticOptions?.includes(option.name)).map((option) => ` ${option.name}="$${stop++}"`).join('');
		const ports = step.inputs.filter((port) => !port.primary && !port.hasDefault);
		return ports.length === 0 ? `${name}${options}$0/>` : `${name}${options}>\n${ports.map((port) => `\t<${prefix}with-input port="${port.port}" href="$${stop++}"/>\n`).join('')}</${name}>`;
	}

	// a connection for each input port not connected yet, and each option not set yet
	private static stepChildren(document: vscode.TextDocument, tag: OpenTag, parent: XProcNode, offset: number, text: string, prefix: string, nameOnly: boolean): vscode.CompletionItem[] {
		const withInput = prefix + 'with-input';
		const withOption = prefix + 'with-option';
		const plain = [withInput, withOption].map((label) => {
			const item = XProcCompletions.item(document, tag, offset, label, vscode.CompletionItemKind.Keyword);
			item.sortText = '0' + label;
			item.documentation = new vscode.MarkdownString(XProcHover.withPrefix(XProcSignatures.core[XProcLexing.localName(label)].description, label));
			item.insertText = nameOnly ? label : new vscode.SnippetString(XProcCompletions.coreSnippet(XProcLexing.localName(label), prefix));
			return item;
		});
		const step = nameOnly ? undefined : XProcCompletions.step(document, text, tag.start, parent);
		if (!step) {
			return plain;
		}
		const ports = XProcCompletions.freePorts(step, parent.element, prefix).map((port) => {
			const item = XProcCompletions.item(document, tag, offset, `${withInput} port="${port.port}"`, vscode.CompletionItemKind.Interface);
			item.sortText = `1${port.primary || port.hasDefault ? 1 : 0}${port.port}`;
			item.detail = XProcHover.portText(port).replace(/`/g, '');
			item.insertText = new vscode.SnippetString(`${withInput} port="${port.port}"$1/>`);
			return item;
		});
		const options = XProcCompletions.freeOptions(step, parent.element, prefix).map((option) => {
			const item = XProcCompletions.item(document, tag, offset, `${withOption} name="${option.name}"`, vscode.CompletionItemKind.Property);
			item.sortText = `2${option.required ? 0 : 1}${option.name}`;
			item.detail = option.as;
			item.documentation = XProcHover.optionMarkdown(option, parent.element.name);
			item.insertText = new vscode.SnippetString(`${withOption} name="${option.name}" select="$1"/>`);
			return item;
		});
		return [...plain, ...ports, ...options];
	}

	// the input ports not connected by the elements so far
	private static freePorts(step: XProcSignature, element: XmlElement, prefix: string): XProcPort[] {
		const used = element.children.filter((child) => child.name === prefix + 'with-input').map((child) => child.attributes.get('port')?.trim() ?? XProcSignatures.primaryInput(step)?.port);
		return step.inputs.filter((port) => !used.includes(port.port));
	}

	private static freeOptions(step: XProcSignature, element: XmlElement, prefix: string): XProcOption[] {
		const used = [...element.attributes.keys(), ...element.children.filter((child) => child.name === prefix + 'with-option').map((child) => XProcSignatures.plainName(child.attributes.get('name')))];
		return step.options.filter((option) => !used.includes(option.name) && !step.staticOptions?.includes(option.name));
	}

	// ---------------------------------------------------------------- attributes

	private static inTag(document: vscode.TextDocument, tag: OpenTag, parent: XProcNode | undefined, offset: number, text: string): vscode.CompletionItem[] | undefined {
		const node = XProcCompletions.tagNode(text, tag, parent);
		if (node.item.role === 'inline' || node.item.role === 'ignored') {
			return XProcCompletions.inTemplate(tag) ? undefined : [];
		}
		const step = XProcSignatures.isAtomicStep(node) ? XProcCompletions.step(document, text, tag.start, node) : undefined;
		return tag.at === 'attribute' ? XProcCompletions.attributes(document, tag, node, step, offset, text) : XProcCompletions.values(document, tag, node, step, offset, text);
	}

	private static attributes(document: vscode.TextDocument, tag: OpenTag, node: XProcNode, step: XProcSignature | undefined, offset: number, text: string): vscode.CompletionItem[] {
		// those after the cursor too
		const after = /^[\w.:-]*((?:\s+[^\s=/>"'<]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)/.exec(text.substring(offset))?.[1] ?? '';
		const used = new Set([...tag.attributes.keys(), ...[...after.matchAll(/([^\s=/>"']+)\s*=\s*(?:"[^"]*"|'[^']*')/g)].map((m) => m[1])]);
		const hasValue = /^[\w.:-]*\s*=/.test(text.substring(offset));
		const items: vscode.CompletionItem[] = [];
		const add = (name: string, order: string, value = '$1', suggest = false) => {
			if (used.has(name)) {
				return undefined;
			}
			const item = XProcCompletions.item(document, tag, offset, name, vscode.CompletionItemKind.Reference);
			item.sortText = order + name;
			item.insertText = hasValue ? name : new vscode.SnippetString(`${name}="${value}"$0`);
			if (suggest && !hasValue) {
				item.command = { command: 'editor.action.triggerSuggest', title: 'Suggest' };
			}
			items.push(item);
			return item;
		};
		step?.options.filter((option) => !option.name.includes(':') && !step.staticOptions?.includes(option.name)).forEach((option) => {
			const item = add(option.name, option.required ? '0' : '1', XProcSignatures.isMapOption(option) ? 'map { $1 }' : '$1', !!XProcSignatures.optionValues(option));
			if (item) {
				item.kind = vscode.CompletionItemKind.Property;
				item.detail = `${option.required ? 'required, ' : ''}${option.as ?? 'item()*'}`;
				item.documentation = XProcHover.optionMarkdown(option, tag.name);
			}
		});
		const core = XProcSignatures.coreElement(node);
		if (core || node.isXProc) {
			core?.attributes.forEach((name) => add(name, core.required?.includes(name) ? '0' : '1', '$1', XProcCompletions.coreValues(node, name).length > 0 || name === 'pipe' || name === 'depends' || node.localName === 'pipe' || (node.localName === 'with-option' && name === 'name') || (node.localName === 'with-input' && name === 'port')));
			(core ? [] : XProcSignatures.stepAttributes).forEach((name) => add(name, '2'));
			XProcSignatures.commonAttributes.forEach((name) => add(name, '3', '$1', name === 'expand-text'));
		} else {
			const prefix = XProcSignatures.prefixFor(node.element, XProcLexing.namespace);
			add('name', '2');
			// on a step in another namespace, XProc's own attributes have its prefix
			if (prefix) {
				['message', 'depends', 'timeout', ...XProcSignatures.commonAttributes].forEach((name) => add(prefix + name, '3', '$1', name === 'expand-text'));
			}
		}
		return items;
	}

	private static coreValues(node: XProcNode, attribute: string): string[] {
		switch (attribute) {
			case 'visibility':
				return ['public', 'private'];
			case 'version':
				return ['3.1', '3.0'];
			case 'content-types':
				return XProcCompletions.contentTypes;
			case 'href':
				return node.localName === 'import' ? [...new Set(XProcSignatures.extensionSteps().map(({ step }) => step.library!))].sort() : [];
			default:
				return XProcCompletions.booleans.includes(attribute) ? ['true', 'false'] : [];
		}
	}

	private static values(document: vscode.TextDocument, tag: OpenTag, node: XProcNode, step: XProcSignature | undefined, offset: number, text: string): vscode.CompletionItem[] | undefined {
		const attribute = tag.attribute!;
		const kind = XProcCompletions.valueKind(text, tag, node.parent);
		if (kind === XProcAttribute.XPath || kind === XProcAttribute.Type || XProcCompletions.inTemplate(tag)) {
			return undefined;
		}
		if (kind === XProcAttribute.Xmlns) {
			const known = [XProcLexing.namespace, 'http://www.w3.org/2001/XMLSchema', 'http://www.w3.org/ns/xproc-step', xprocStepNamespaces.cx, xprocStepNamespaces.ex];
			return XProcCompletions.valueItems(document, tag, offset, text, known, vscode.CompletionItemKind.Module);
		}
		if (node.localName !== 'pipe' && (attribute === 'depends' && node.isXProc || attribute.endsWith(':depends'))) {
			return XProcCompletions.connectionValues(document, tag, node, offset, text) ?? [];
		}
		if (step) {
			const option = step.options.find((o) => o.name === attribute);
			const values = option ? XProcSignatures.optionValues(option) : attribute === 'expand-text' && node.isXProc ? ['true', 'false'] : undefined;
			return XProcCompletions.valueItems(document, tag, offset, text, values ?? []);
		}
		const parent = node.parent;
		if (parent && XProcSignatures.isAtomicStep(parent) && ((node.localName === 'with-input' && attribute === 'port') || (node.localName === 'with-option' && attribute === 'name'))) {
			const used = XProcCompletions.step(document, text, tag.start, parent);
			const prefix = tag.name.substring(0, tag.name.indexOf(':') + 1);
			if (!used) {
				return [];
			} else if (node.localName === 'with-input') {
				return XProcCompletions.valueItems(document, tag, offset, text, XProcCompletions.freePorts(used, parent.element, prefix).map((port) => port.port), vscode.CompletionItemKind.Interface);
			}
			const options = XProcCompletions.freeOptions(used, parent.element, prefix);
			const items = XProcCompletions.valueItems(document, tag, offset, text, options.map((option) => option.name), vscode.CompletionItemKind.Property);
			items.forEach((item, i) => {
				item.detail = `${options[i].required ? 'required, ' : ''}${options[i].as ?? 'item()*'}`;
				item.documentation = XProcHover.optionMarkdown(options[i], parent.element.name);
			});
			return items;
		}
		const connection = XProcCompletions.connectionValues(document, tag, node, offset, text);
		if (connection) {
			return connection;
		}
		return XProcCompletions.valueItems(document, tag, offset, text, node.isXProc ? XProcCompletions.coreValues(node, attribute) : attribute.endsWith(':expand-text') ? ['true', 'false'] : []);
	}

	// the steps and ports in scope: for p:pipe's step and port, a pipe attribute, or depends
	private static connectionValues(document: vscode.TextDocument, tag: OpenTag, node: XProcNode, offset: number, text: string): vscode.CompletionItem[] | undefined {
		const attribute = tag.attribute!;
		const isDepends = attribute === 'depends' || attribute.endsWith(':depends');
		const isPipe = node.isXProc && node.localName === 'pipe';
		if (!isDepends && !(attribute === 'pipe' && node.isXProc && node.item.children === 'bindings') && !(isPipe && (attribute === 'step' || attribute === 'port'))) {
			return undefined;
		}
		const steps = XProcNavigation.readable(document, tag.start + 1, isDepends);
		const kind = vscode.CompletionItemKind.Reference;
		if (isPipe && attribute === 'port') {
			const name = node.element.attributes.get('step') ?? /^[^<>]*?\sstep\s*=\s*["']([^"']*)["']/.exec(text.substring(offset))?.[1];
			return XProcCompletions.valueItems(document, tag, offset, text, [...new Set(steps.filter(({ step }) => name === undefined || step === name.trim()).flatMap(({ ports }) => ports))], kind);
		}
		const values = attribute === 'pipe' ? steps.flatMap(({ step, ports, element }) => [{ value: `@${step}`, element }, ...ports.map((port) => ({ value: `${port}@${step}`, element }))]) :
			steps.map(({ step, element }) => ({ value: step, element }));
		const items = XProcCompletions.valueItems(document, tag, offset, text, values.map(({ value }) => value), kind);
		items.forEach((item, i) => item.detail = values[i].element);
		return items;
	}

	// each value replaces the whole attribute value - or for a list, e.g. of content types, the one at the cursor
	private static valueItems(document: vscode.TextDocument, tag: OpenTag, offset: number, text: string, values: string[], kind = vscode.CompletionItemKind.EnumMember): vscode.CompletionItem[] {
		const isList = tag.attribute === 'content-types' || tag.attribute === 'pipe' || /(^|:)depends$/.test(tag.attribute!);
		const start = isList ? offset - /\S*$/.exec(tag.typed)![0].length : tag.from;
		const quote = text.charAt(tag.from - 1);
		const rest = new RegExp(isList ? `^[^\\s${quote}<]*` : `^[^${quote}<\\n]*(?=${quote})`).exec(text.substring(offset, offset + 500))?.[0] ?? '';
		const inserting = new vscode.Range(document.positionAt(start), document.positionAt(offset));
		return values.map((value, i) => {
			const item = new vscode.CompletionItem(value, kind);
			item.range = { inserting, replacing: new vscode.Range(inserting.start, document.positionAt(offset + rest.length)) };
			item.sortText = String(i).padStart(3, '0');
			return item;
		});
	}
}
