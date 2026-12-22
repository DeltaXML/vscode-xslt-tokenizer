/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as fs from 'fs';
import * as vscode from 'vscode';
import { XProcConnections } from './xprocConnections';
import { XProcLexing } from './xprocLexing';
import { XProcNode, XProcSignatures } from './xprocSignatures';
import { XProcOption } from './xprocSteps';
import { parseXml, XmlElement } from './xspecXml';

interface Fix { title: string, at: number, snippet: string }
interface Problem { message: string, start: number, end: number, fix?: Fix }

// XProc 3: how each step is used, compared with its declaration - its options and input ports - and the attributes of
// XProc's other elements. Each is a static error that XML Calabash 3.1.4 reports with the same code, or for an option's
// literal value, the error it has when the step runs. Not checked: a step whose declaration isn't known, as something
// imported can't be read. The connections between steps are checked by XProcConnections
export class XProcProblems {
	public static readonly fixable = 'xproc-fixable';
	private static readonly maxListed = 12;

	public static problems(document: vscode.TextDocument): vscode.Diagnostic[] {
		return XProcProblems.find(document).map((problem) => {
			const range = new vscode.Range(document.positionAt(problem.start), document.positionAt(problem.end));
			const diagnostic = new vscode.Diagnostic(range, `XProc: ${problem.message}`, vscode.DiagnosticSeverity.Error);
			if (problem.fix) {
				diagnostic.code = XProcProblems.fixable;
			}
			return diagnostic;
		});
	}

	// quick fixes: a missing option, attribute or connection added, or the library of an extension step imported
	public static codeActions(document: vscode.TextDocument, diagnostics: readonly vscode.Diagnostic[]): vscode.CodeAction[] {
		const relevant = diagnostics.filter((d) => d.code === XProcProblems.fixable);
		if (relevant.length === 0) {
			return [];
		}
		const problems = XProcProblems.find(document);
		return relevant.flatMap((diagnostic) => {
			const fix = problems.find((p) => p.fix && diagnostic.message === `XProc: ${p.message}` && p.start === document.offsetAt(diagnostic.range.start))?.fix;
			if (!fix) {
				return [];
			}
			const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
			action.diagnostics = [diagnostic];
			action.isPreferred = true;
			const position = document.positionAt(fix.at);
			action.edit = new vscode.WorkspaceEdit();
			// a snippet's new lines are given the indentation of the line it's in, so they're without it
			const indent = /^[ \t]*/.exec(document.lineAt(position.line).text)![0];
			const range = new vscode.Range(position, position);
			action.edit.set(document.uri, [fix.snippet.includes('$') ? new vscode.SnippetTextEdit(range, new vscode.SnippetString(fix.snippet.replace('\n' + indent, '\n'))) : new vscode.TextEdit(range, fix.snippet)]);
			return [action];
		});
	}

	// the text of an imported file: as it's being edited, if it's open
	public static readFile(fileName: string): string | undefined {
		const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.fileName === fileName);
		try {
			return open ? open.getText() : fs.readFileSync(fileName, 'utf8');
		} catch {
			return undefined;
		}
	}

	public static isFile(fileName: string): boolean {
		return !!fs.statSync(fileName, { throwIfNoEntry: false })?.isFile();
	}

	public static signatures(document: vscode.TextDocument, root: XmlElement | undefined): XProcSignatures {
		return new XProcSignatures(root, document.uri.scheme === 'file' ? document.fileName : undefined, XProcProblems.readFile);
	}

	// where a p:import can be added to a pipeline, and its text: after the last one, or first in the outermost element
	public static importEdit(text: string, root: XmlElement, prefix: string, href: string): { at: number, text: string } | undefined {
		const imports = root.children.filter((child) => ['import', 'import-functions'].includes(XProcLexing.localName(child.name)));
		const last = imports[imports.length - 1];
		const at = last ? last.end : root.contentStart;
		if (at < 0 || root.contentStart === root.end) {
			return undefined;
		}
		const next = last ?? root.children[0];
		const lineBreak = next ? /\r?\n[ \t]*$/.exec(text.substring(0, next.start))?.[0] ?? '' : '\n  ';
		return { at, text: `${lineBreak}<${prefix}import href="${href}"/>` };
	}

	private static find(document: vscode.TextDocument): Problem[] {
		const text = document.getText();
		const root = parseXml(text);
		if (!root || XProcLexing.isVersion1Root(root) || XProcSignatures.prefixFor(root, XProcLexing.namespace) === undefined) {
			return [];
		}
		const signatures = XProcProblems.signatures(document, root);
		const problems: Problem[] = [];
		for (const node of XProcSignatures.nodes(root)) {
			if (node.item.role === 'xproc') {
				const prefix = node.element.name.substring(0, node.element.name.indexOf(':') + 1);
				if (XProcSignatures.coreElement(node)) {
					problems.push(...XProcProblems.coreProblems(text, node));
				} else if (!node.parent || !XProcSignatures.isAtomicStep(node.parent)) {
					problems.push(...XProcProblems.stepProblems(text, root, node, prefix, signatures));
				}
			} else if (node.item.role === 'step' && node.parent) {
				const prefix = XProcSignatures.prefixFor(node.element, XProcLexing.namespace);
				// what's within an atomic step is reported there
				if (prefix !== undefined && !XProcSignatures.isAtomicStep(node.parent)) {
					problems.push(...XProcProblems.stepProblems(text, root, node, prefix, signatures));
				}
			}
		}
		// the connections between steps
		problems.push(...new XProcConnections(text, root, signatures).problems());
		return problems;
	}

	private static nameRange(element: XmlElement) {
		return { start: element.start + 1, end: element.start + 1 + element.name.length };
	}

	private static listed(names: string[]): string {
		return names.length > 0 && names.length <= XProcProblems.maxListed ? `: ${names.join(', ')}` : '';
	}

	// before the '>' or '/>' of a start tag, and any space before it
	private static endOfAttributes(text: string, element: XmlElement): number {
		let at = element.contentStart - (text.charAt(element.contentStart - 2) === '/' ? 2 : 1);
		while (/\s/.test(text.charAt(at - 1))) {
			at--;
		}
		return at;
	}

	// ---------------------------------------------------------------- elements that aren't atomic steps

	private static coreProblems(text: string, node: XProcNode): Problem[] {
		const { element, localName } = node;
		const core = XProcSignatures.coreElement(node)!;
		const problems: Problem[] = [];
		const has = (name: string) => element.attributes.has(name);
		if (localName !== 'documentation' && localName !== 'pipeinfo') {
			const allowed = [...core.attributes, ...XProcSignatures.commonAttributes];
			XProcSignatures.attributeRanges(text, element).filter(({ name }) => name !== 'xmlns' && !name.includes(':') && !allowed.includes(name)).forEach(({ name, start }) =>
				problems.push({ message: `XS0008: ${element.name} has no attribute '${name}' - its attributes are${XProcProblems.listed(core.attributes) || ' in the XProc specification'}`, start, end: start + name.length }));
		}
		core.required?.filter((name) => !has(name)).forEach((name) => problems.push({
			message: `XS0038: ${element.name} must have a '${name}' attribute`, ...XProcProblems.nameRange(element),
			fix: { title: `Add a '${name}' attribute`, at: XProcProblems.endOfAttributes(text, element), snippet: ` ${name}="$1"` }
		}));
		if (!node.parent && !has('version')) {
			problems.push({
				message: `XS0062: ${element.name}, the outermost element, must have a 'version' attribute`, ...XProcProblems.nameRange(element),
				fix: { title: 'Add version="3.1"', at: XProcProblems.endOfAttributes(text, element), snippet: ' version="3.1"' }
			});
		}
		if (localName === 'option' && ['true', '1'].includes(element.attributes.get('required')?.trim() ?? '') && has('select')) {
			problems.push({ message: `XS0017: the option '${element.attributes.get('name') ?? ''}' is required, so it can't have a default value - a select attribute`, ...XProcProblems.nameRange(element) });
		}
		// a connection: an href, a pipe or content - only one of them
		if (core.attributes.includes('href') && localName !== 'import' && localName !== 'import-functions' && localName !== 'document' && (has('href') || has('pipe'))) {
			const attribute = has('href') ? 'href' : 'pipe';
			const content = element.children.find((child) => !XProcProblems.isAnnotation(child));
			if (has('href') && has('pipe')) {
				problems.push({ message: `XS0085: ${element.name} can't have both an href and a pipe attribute`, ...XProcProblems.nameRange(element) });
			} else if (content) {
				problems.push({ message: `${attribute === 'href' ? 'XS0081' : 'XS0082'}: ${element.name} can't have both ${attribute === 'href' ? 'an href' : 'a pipe'} attribute and content`, ...XProcProblems.nameRange(content) });
			}
		}
		// a connection's content: p:inline, p:document and p:pipe elements, or p:empty alone, or elements that are documents
		if (node.item.children === 'bindings') {
			const content = element.children.filter((child) => !XProcProblems.isAnnotation(child) && !child.attributes.has('use-when'));
			const connections = content.filter((child) => ['inline', 'document', 'pipe', 'empty'].some((name) => XProcSignatures.isNamed(child, name)));
			const empty = connections.find((child) => XProcSignatures.isNamed(child, 'empty'));
			const other = connections.length > 0 ? content.find((child) => !connections.includes(child)) : undefined;
			const pipe = localName === 'input' ? connections.find((child) => XProcSignatures.isNamed(child, 'pipe')) : undefined;
			if (other) {
				problems.push({ message: `XS0100: ${other.name} can't be with ${connections[0].name} in ${element.name} - to have both, put it in a p:inline`.replace('p:inline', connections[0].name.replace(/[^:]*$/, 'inline')), ...XProcProblems.nameRange(other) });
			} else if (empty && connections.length > 1) {
				problems.push({ message: `XS0100: ${empty.name} can't be with other connections in ${element.name}`, ...XProcProblems.nameRange(empty) });
			} else if (pipe) {
				problems.push({ message: `XS0100: ${pipe.name} can't be in ${element.name}, whose content is its default input`, ...XProcProblems.nameRange(pipe) });
			}
		}
		// these have a single input, with no name
		if (['for-each', 'viewport', 'choose', 'when', 'if', 'run'].includes(localName)) {
			element.children.filter((child) => XProcSignatures.isNamed(child, 'with-input') && child.attributes.has('port')).forEach((child) => {
				const port = XProcSignatures.attributeRanges(text, child).find(({ name }) => name === 'port')!;
				problems.push({ message: `XS0043: the input of ${element.name} has no name, so ${child.name} can't have a port attribute here`, start: port.start, end: port.valueEnd + 1 });
			});
		}
		return problems;
	}

	private static isAnnotation(element: XmlElement): boolean {
		return XProcSignatures.isNamed(element, 'documentation') || XProcSignatures.isNamed(element, 'pipeinfo');
	}

	// ---------------------------------------------------------------- atomic steps

	private static stepProblems(text: string, root: XmlElement, node: XProcNode, prefix: string, signatures: XProcSignatures): Problem[] {
		const { element } = node;
		const step = signatures.find(element);
		if (!step) {
			if (node.conditional || signatures.isDeclared(element) || (!node.isXProc && !signatures.complete)) {
				return [];
			}
			const library = XProcSignatures.extensionStep(element)?.library;
			const edit = library ? XProcProblems.importEdit(text, root, XProcSignatures.prefixFor(root, XProcLexing.namespace) ?? prefix, library) : undefined;
			return [{
				message: node.isXProc ? `XS0044: there's no step or element ${element.name} in XProc 3` :
					`XS0044: the step ${element.name} isn't declared${library ? ` - it's one of XML Calabash's extension steps, declared in the library ${library}` : ' in this file, or in a library it imports'}`,
				...XProcProblems.nameRange(element), fix: edit ? { title: `Import ${library}`, at: edit.at, snippet: edit.text } : undefined
			}];
		}
		const problems: Problem[] = [];
		const attributes = XProcSignatures.attributeRanges(text, element);
		// what sets each option
		const set = new Set<string>();
		const options = step.options.filter((option) => !step.staticOptions?.includes(option.name)).map((option) => option.name);
		const checkOption = (name: string, start: number, end: number) => {
			if (step.staticOptions?.includes(name)) {
				problems.push({ message: `XS0092: the option '${name}' of ${element.name} is static, so it can't be set here`, start, end });
				return undefined;
			}
			const option = step.options.find((o) => o.name === name);
			if (!option) {
				problems.push({ message: `XS0031: ${element.name} has no option '${name}'${options.length > 0 ? ` - its options are${XProcProblems.listed(options) || ' in its declaration'}` : ' - it has no options'}`, start, end });
			}
			return option;
		};
		const common = ['name', ...(node.isXProc ? [...XProcSignatures.stepAttributes, ...XProcSignatures.commonAttributes] : [])];
		attributes.filter(({ name }) => name !== 'xmlns' && !name.includes(':') && !common.includes(name)).forEach(({ name, start, valueStart, valueEnd }) => {
			const option = checkOption(name, start, start + name.length);
			set.add(name);
			const invalid = option ? XProcProblems.valueProblem(option, element.attributes.get(name) ?? '') : undefined;
			if (invalid) {
				problems.push({ message: invalid, start: valueStart, end: Math.max(valueEnd, valueStart + 1) });
			}
		});
		if (element.text.trim() !== '' && !node.conditional) {
			problems.push({ message: `XS0037: ${element.name} can't have text - a document is in its ${prefix}with-input`, ...XProcProblems.nameRange(element) });
		}
		const connected = new Set<string>();
		const primary = XProcSignatures.primaryInput(step);
		for (const child of element.children) {
			const range = XProcProblems.nameRange(child);
			const conditional = node.conditional || child.attributes.has('use-when');
			const attribute = (name: string) => XProcSignatures.attributeRanges(text, child).find((a) => a.name === name);
			if (XProcSignatures.isNamed(child, 'with-option')) {
				const name = XProcSignatures.plainName(child.attributes.get('name'));
				if (name) {
					const at = attribute('name')!;
					checkOption(name, at.valueStart, at.valueEnd);
					if (set.has(name) && !conditional) {
						const isShortcut = attributes.some((a) => a.name === name);
						problems.push({ message: isShortcut ? `XS0027: the option '${name}' is also set by an attribute of ${element.name}` : `XS0080: the option '${name}' is already set for ${element.name}`, start: at.valueStart, end: at.valueEnd });
					}
					set.add(name);
				} else if (child.attributes.has('name')) {
					// a name in a namespace: not compared with the step's, if it has any
					const inNamespace = step.options.filter((option) => /[:{]/.test(option.name));
					inNamespace.forEach((option) => set.add(option.name));
					if (inNamespace.length === 0) {
						const at = attribute('name')!;
						checkOption(child.attributes.get('name')!.trim(), at.valueStart, at.valueEnd);
					}
				}
			} else if (XProcSignatures.isNamed(child, 'with-input')) {
				const at = attribute('port');
				const name = child.attributes.get('port')?.trim() ?? primary?.port;
				const isEmpty = !child.attributes.has('href') && !child.attributes.has('pipe') && child.children.every((c) => XProcProblems.isAnnotation(c)) && child.text.trim() === '';
				const port = step.inputs.find((input) => input.port === name);
				const ports = step.inputs.map((input) => input.port);
				if (name === undefined) {
					problems.push({ message: `XS0065: ${element.name} has no primary input port, so ${child.name} must have a port attribute${ports.length > 0 ? ` - its input ports are: ${ports.join(', ')}` : ''}`, ...range });
				} else if (!port) {
					problems.push({ message: `XS0114: ${element.name} has no input port '${name}' - ${ports.length > 0 ? `its input ports are: ${ports.join(', ')}` : 'it has no input ports'}`, start: at!.valueStart, end: at!.valueEnd });
				} else if (connected.has(name) && !conditional) {
					problems.push({ message: `XS0086: the input port '${name}' of ${element.name} is already connected`, ...(at ? { start: at.valueStart, end: at.valueEnd } : range) });
				}
				if (name !== undefined && !isEmpty) {
					connected.add(name);
				}
			} else if (!XProcProblems.isAnnotation(child) && !conditional) {
				const instead = XProcSignatures.isNamed(child, 'input') ? ` - use ${prefix}with-input` : XProcSignatures.isNamed(child, 'option') || XProcSignatures.isNamed(child, 'with-param') ? ` - use ${prefix}with-option` : '';
				problems.push({ message: `XS0100: ${child.name} can't be in the step ${element.name}${instead || `, only ${prefix}with-input and ${prefix}with-option`}`, ...range });
			}
		}
		step.options.filter((option) => option.required && !set.has(option.name) && !step.staticOptions?.includes(option.name)).forEach(({ name }) => problems.push({
			message: `XS0018: ${element.name} must have the option '${name}'`, ...XProcProblems.nameRange(element),
			fix: name.includes(':') ? undefined : { title: `Add the option '${name}'`, at: XProcProblems.endOfAttributes(text, element), snippet: ` ${name}="$1"` }
		}));
		// not the primary input port: by default, it's connected to the output of the step before
		step.inputs.filter((input) => !input.primary && !input.hasDefault && !connected.has(input.port)).forEach(({ port }) => problems.push({
			message: `XS0003: the input port '${port}' of ${element.name} isn't connected`, ...XProcProblems.nameRange(element), fix: XProcProblems.connectFix(text, element, prefix, port)
		}));
		return problems;
	}

	private static connectFix(text: string, element: XmlElement, prefix: string, port: string): Fix | undefined {
		if (element.children.some((child) => XProcSignatures.isNamed(child, 'with-input') && child.attributes.get('port')?.trim() === port)) {
			// it's there, with nothing in it
			return undefined;
		}
		const withInput = `<${prefix}with-input port="${port}" href="$1"/>`;
		const title = `Connect the input port '${port}'`;
		if (element.contentStart !== element.end) {
			const lineBreak = element.children[0] ? /\r?\n[ \t]*$/.exec(text.substring(0, element.children[0].start))?.[0] ?? '' : '';
			return { title, at: element.contentStart, snippet: lineBreak + withInput };
		}
		return undefined;
	}

	// a literal value that isn't one the option can have - for a value template, or a type other than these, it's not known
	private static valueProblem(option: XProcOption, value: string): string | undefined {
		if (/[{}]/.test(value) || XProcSignatures.isMapOption(option)) {
			return undefined;
		}
		if (option.values) {
			return option.values.includes(value) ? undefined : `XD0019: '${value}' isn't a value of the option '${option.name}' - its values are: ${option.values.join(', ')}`;
		}
		const type = option.as?.replace(/\s*\?\s*$/, '').trim();
		if (type === 'xs:boolean') {
			return /^\s*(?:true|false|1|0)\s*$/.test(value) ? undefined : `XD0036: the option '${option.name}' is an xs:boolean: true or false, not '${value}'`;
		}
		return type === 'xs:integer' && !/^\s*[-+]?\d+\s*$/.test(value) ? `XD0036: the option '${option.name}' is an xs:integer, not '${value}'` : undefined;
	}
}

