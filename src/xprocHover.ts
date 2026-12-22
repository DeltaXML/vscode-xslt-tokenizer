/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { XProcLexing } from './xprocLexing';
import { XProcProblems } from './xprocProblems';
import { XProcAttributeRange, XProcNode, XProcSignature, XProcSignatures } from './xprocSignatures';
import { XProcOption, XProcPort } from './xprocSteps';
import { parseXml } from './xspecXml';

// XProc 3: hover help for a pipeline's elements, before the hovers it shares with stylesheets, e.g. a function's signature
// (see XSLTHoverProvider):
// - a step: what it does, its input and output ports, and its options
// - an option of a step, as an attribute or a p:with-option's name: its type, default value and possible values
// - an input port of a step, in a p:with-input's port attribute
// - another XProc element: what it's for
export class XProcHover {

	public static hover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const root = parseXml(text);
		if (!root || XProcLexing.isVersion1Root(root)) {
			return undefined;
		}
		const nodes = XProcSignatures.nodes(root);
		const node = nodes.find(({ element }) => element.start < offset && offset < element.contentStart) ??
			// an end tag's name
			nodes.find(({ element }) => offset > element.contentEnd + 1 && offset <= element.contentEnd + 2 + element.name.length && element.contentEnd > element.contentStart - 1 && element.contentEnd < element.end);
		if (!node || node.item.role === 'inline' || node.item.role === 'ignored') {
			return undefined;
		}
		const { element } = node;
		const range = (start: number, end: number) => new vscode.Range(document.positionAt(start), document.positionAt(end));
		const signatures = XProcProblems.signatures(document, root);
		if (offset > element.contentEnd && element.contentEnd >= element.contentStart && element.contentEnd < element.end) {
			return XProcHover.elementHover(node, signatures, range(element.contentEnd + 2, element.contentEnd + 2 + element.name.length));
		}
		const nameEnd = element.start + 1 + element.name.length;
		if (offset <= nameEnd) {
			return XProcHover.elementHover(node, signatures, range(element.start + 1, nameEnd));
		}
		const attributes = XProcSignatures.attributeRanges(text, element);
		const isOn = ({ start, name }: XProcAttributeRange) => offset >= start && offset <= start + name.length;
		const isIn = ({ valueStart, valueEnd }: XProcAttributeRange) => offset >= valueStart && offset <= valueEnd;
		if (XProcSignatures.isAtomicStep(node)) {
			const attribute = attributes.find(isOn);
			const step = attribute ? signatures.find(element) : undefined;
			const option = step?.options.find((o) => o.name === attribute!.name);
			return option ? new vscode.Hover(XProcHover.optionMarkdown(option, element.name), range(attribute!.start, attribute!.start + attribute!.name.length)) : undefined;
		}
		// p:with-option's name, or p:with-input's port
		const step = node.parent && XProcSignatures.isAtomicStep(node.parent) ? signatures.find(node.parent.element) : undefined;
		const attribute = step ? attributes.find((a) => a.name === (node.localName === 'with-option' ? 'name' : node.localName === 'with-input' ? 'port' : '') && isIn(a)) : undefined;
		if (!step || !attribute) {
			return undefined;
		}
		const value = element.attributes.get(attribute.name)!.trim();
		const at = range(attribute.valueStart, attribute.valueEnd);
		if (node.localName === 'with-option') {
			const option = step.options.find((o) => o.name === XProcSignatures.plainName(value));
			return option ? new vscode.Hover(XProcHover.optionMarkdown(option, node.parent!.element.name), at) : undefined;
		}
		const port = step.inputs.find((input) => input.port === value);
		return port ? new vscode.Hover(new vscode.MarkdownString(`Input port of \`${node.parent!.element.name}\`: ${XProcHover.portText(port)}`), at) : undefined;
	}

	private static elementHover(node: XProcNode, signatures: XProcSignatures, range: vscode.Range): vscode.Hover | undefined {
		const core = XProcSignatures.coreElement(node);
		if (core) {
			const markdown = new vscode.MarkdownString().appendCodeblock(`<${node.element.name}>`, 'xml');
			return new vscode.Hover(markdown.appendMarkdown(XProcHover.withPrefix(core.description, node.element.name)), range);
		}
		const step = signatures.find(node.element);
		return step ? new vscode.Hover(XProcHover.stepMarkdown(step, node.element.name), range) : undefined;
	}

	// an element's description, with the prefix the pipeline has for XProc
	public static withPrefix(description: string, elementName: string): string {
		const prefix = elementName.substring(0, elementName.indexOf(':') + 1);
		return description.replace(/`p:/g, '`' + prefix);
	}

	// text from a step's declaration, as plain text
	private static plain(text: string): string {
		return text.replace(/[\\`*_{}[\]<>()#+!|~]/g, '\\$&');
	}

	public static stepMarkdown(step: XProcSignature, name = step.type): vscode.MarkdownString {
		const markdown = new vscode.MarkdownString().appendCodeblock(`<${name}>`, 'xml');
		if (step.description) {
			markdown.appendMarkdown(XProcHover.plain(step.description));
		}
		const list = (title: string, items: string[]) => items.length > 0 ? markdown.appendMarkdown(`\n\n**${title}**\n\n${items.map((item) => `- ${item}`).join('\n')}`) : markdown;
		list('Input ports', step.inputs.map((port) => `\`${port.port}\` - ${XProcHover.portText(port)}`));
		list('Output ports', step.outputs.map((port) => `\`${port.port}\` - ${XProcHover.portText(port)}`));
		// those required first
		const options = [...step.options.filter((o) => o.required), ...step.options.filter((o) => !o.required)];
		list('Options', options.map((option) => `\`${option.name}\`${option.as ? ` as \`${option.as}\`` : ''}${option.required ? ' - required' : option.select ? ` - default \`${option.select}\`` : ''}`));
		if (step.library) {
			markdown.appendMarkdown(`\n\n---\nExtension step, declared in \`${step.library}\``);
		} else if (step.declaredIn) {
			markdown.appendMarkdown(`\n\n---\nDeclared in \`${path.basename(step.declaredIn)}\``);
		}
		return markdown;
	}

	public static portText(port: XProcPort): string {
		const facts = [port.primary ? 'primary' : '', port.sequence ? 'a sequence of documents' : 'one document', port.contentTypes ? `content types: \`${port.contentTypes}\`` : '', port.hasDefault ? 'has a default' : ''];
		return facts.filter((fact) => fact !== '').join(', ');
	}

	public static optionMarkdown(option: XProcOption, stepName: string): vscode.MarkdownString {
		const markdown = new vscode.MarkdownString().appendCodeblock(`${option.name}${option.as ? ' as ' + option.as : ''}`, 'xpath');
		const facts = [`${option.required ? 'Required option' : 'Option'} of \`${stepName}\``];
		if (option.values) {
			facts.push(`Values: ${option.values.map((value) => `\`${value}\``).join(', ')}`);
		}
		if (option.select) {
			facts.push(`Default: \`${option.select}\``);
		}
		if (XProcSignatures.isMapOption(option)) {
			facts.push('As an attribute, its value is an XPath expression, not a value template');
		}
		return markdown.appendMarkdown(facts.join('\n\n'));
	}
}
