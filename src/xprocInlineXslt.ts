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
import { DiskTextDocument } from './mcp/diskTextDocument';
import { XProcLexing } from './xprocLexing';
import { XProcSignatures } from './xprocSignatures';
import { parseXml, XmlElement } from './xspecXml';

// XProc 3: a stylesheet written in a pipeline, for a step's stylesheet port, as a document of its own that can be checked
// as any stylesheet is - not one elsewhere, e.g. the source of a step that changes it before it's run. The rest of the pipeline is blank, so what's found is on the lines it's on in the pipeline.
// Two things come from the pipeline:
// - the namespaces in scope, which are added to the stylesheet's start tag
// - value templates: XML Calabash expands those in inline content before the stylesheet is run, unless expand-text is
//   false. There, a stylesheet's own have their braces doubled
export class XProcInlineXslt {
	private static readonly xsltNamespace = 'http://www.w3.org/1999/XSL/Transform';
	private static readonly outermost = ['stylesheet', 'transform', 'package'];

	private constructor(public readonly document: vscode.TextDocument, private readonly line: number, private readonly character: number, private readonly added: number, private readonly step: XmlElement | undefined) { }

	public static stylesheets(pipeline: vscode.TextDocument): XProcInlineXslt[] {
		const text = pipeline.getText();
		const root = text.includes(XProcInlineXslt.xsltNamespace) ? parseXml(text) : undefined;
		if (!root || XProcLexing.isVersion1Root(root)) {
			return [];
		}
		return XProcSignatures.nodes(root).filter(({ item, parent, element }) => item.role === 'inline' && parent?.item.role === 'xproc' && XProcInlineXslt.isStylesheet(text, element)).flatMap(({ element }) => {
			const input = XProcInlineXslt.stylesheetPort(element);
			if (!input) {
				return [];
			}
			const own = XProcInlineXslt.expanded(text, element);
			if (own === undefined) {
				return [];
			}
			const at = element.start + 1 + element.name.length;
			const namespaces = XProcInlineXslt.inheritedNamespaces(element);
			const blank = (part: string) => part.replace(/[^\r\n]/g, ' ');
			const content = blank(text.substring(0, element.start)) + own.substring(0, at - element.start) + namespaces + own.substring(at - element.start) + blank(text.substring(element.end));
			const { line, character } = pipeline.positionAt(at);
			// with the pipeline's path, which the hrefs of its imports are relative to
			return [new XProcInlineXslt(new DiskTextDocument(pipeline.uri, 'xslt', pipeline.version, content, pipeline.eol), line, character, namespaces.length, input.parent)];
		});
	}

	// the stylesheet's problems, where they are in the pipeline
	public inPipeline(diagnostics: vscode.Diagnostic[]): vscode.Diagnostic[] {
		return diagnostics.filter((diagnostic) => !this.isInitialMode(diagnostic)).map((diagnostic) => this.moved(diagnostic));
	}

	// a hint that nothing applies a mode that the step starts in: initial-mode, when its value is known
	private isInitialMode({ message }: vscode.Diagnostic): boolean {
		const mode = /^XSLT: no xsl:apply-templates .* applies the mode '([^']+)'/.exec(message)?.[1];
		const isOption = this.step?.children.some((child) => XProcSignatures.isNamed(child, 'with-option') && child.attributes.get('name')?.trim() === 'initial-mode');
		const initial = this.step?.attributes.get('initial-mode')?.trim();
		return mode !== undefined && (isOption || initial === mode || initial === `Q{}${mode}` || /^\{|[^Q]\{/.test(initial ?? ''));
	}

	private moved(diagnostic: vscode.Diagnostic): vscode.Diagnostic {
		const position = ({ line, character }: vscode.Position) => new vscode.Position(line, line === this.line && character > this.character ? Math.max(this.character, character - this.added) : character);
		const range = (r: vscode.Range) => new vscode.Range(position(r.start), position(r.end));
		diagnostic.range = range(diagnostic.range);
		diagnostic.relatedInformation = diagnostic.relatedInformation?.map((related) => related.location.uri.toString() !== this.document.uri.toString() ? related :
			new vscode.DiagnosticRelatedInformation(new vscode.Location(related.location.uri, range(related.location.range)), related.message));
		return diagnostic;
	}

	// complete, not one that's still being typed: with no end tag, it would go on to the end of the pipeline
	private static isStylesheet(text: string, element: XmlElement): boolean {
		return XProcInlineXslt.outermost.includes(XProcLexing.localName(element.name)) && text.startsWith(`</${element.name}`, element.contentEnd) &&
			XProcSignatures.namespaceOf(element, XProcInlineXslt.prefixOf(element.name)) === XProcInlineXslt.xsltNamespace;
	}

	// the p:with-input of a stylesheet port that the stylesheet is for - undefined if it isn't for one, or isn't used as it's
	// written: only what's selected from it, or with imports relative to an xml:base
	private static stylesheetPort(stylesheet: XmlElement): XmlElement | undefined {
		const parent = stylesheet.parent!;
		const input = XProcSignatures.isNamed(parent, 'inline') ? parent.parent : parent;
		if (!input || !XProcSignatures.isNamed(input, 'with-input') || input.attributes.get('port')?.trim() !== 'stylesheet' || input.attributes.has('select')) {
			return undefined;
		}
		for (let e: XmlElement | undefined = stylesheet; e; e = e.parent) {
			if (e.attributes.has('xml:base')) {
				return undefined;
			}
		}
		return input;
	}

	private static prefixOf(name: string): string {
		return name.includes(':') ? name.substring(0, name.indexOf(':')) : '';
	}

	private static inheritedNamespaces(element: XmlElement): string {
		const names = new Set([...element.attributes.keys()].filter((name) => name === 'xmlns' || name.startsWith('xmlns:')));
		let added = '';
		for (let e = element.parent; e; e = e.parent) {
			e.attributes.forEach((value, name) => {
				if ((name === 'xmlns' || name.startsWith('xmlns:')) && !names.has(name)) {
					names.add(name);
					added += value === '' ? '' : ` ${name}="${value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')}"`;
				}
			});
		}
		return added;
	}

	// ---------------------------------------------------------------- value templates

	// the stylesheet's text once the pipeline has expanded its value templates, each part where it was: a brace that was
	// doubled is single, with a space, and a template in text is letters. undefined if an attribute has a template, as its
	// value - a name, or an expression - isn't known
	private static expanded(text: string, stylesheet: XmlElement): string | undefined {
		let result = '';
		let isKnown = true;
		const template = /\{\{|\}\}|\{(?:[^{}"']|"[^"]*"|'[^']*'|\{[^{}]*\})*\}/g;
		const single = (match: string) => match === '{{' ? '{ ' : match === '}}' ? ' }' : undefined;
		const inText = (part: string, isExpanded: boolean) => isExpanded ? part.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|\{\{|\}\}|\{(?:[^{}"']|"[^"]*"|'[^']*'|\{[^{}]*\})*\}/g, (match) =>
			match.startsWith('<') ? match : single(match) ?? match.replace(/[^\r\n]/g, 'x')) : part;
		const add = (element: XmlElement, outer: boolean) => {
			const isExpanded = XProcInlineXslt.expandText(element, 'inline-expand-text') ?? outer;
			const startTag = text.substring(element.start, element.contentStart);
			result += isExpanded ? startTag.replace(template, (match) => {
				const brace = single(match);
				isKnown = isKnown && brace !== undefined;
				return brace ?? match;
			}) : startTag;
			let at = element.contentStart;
			for (const child of element.children) {
				result += inText(text.substring(at, child.start), isExpanded);
				add(child, isExpanded);
				at = child.end;
			}
			result += at < element.end ? inText(text.substring(at, element.contentEnd), isExpanded) + text.substring(element.contentEnd, element.end) : '';
		};
		let isExpanded = true;
		for (let e = stylesheet.parent; e; e = e.parent) {
			const value = XProcInlineXslt.expandText(e, 'expand-text');
			if (value !== undefined) {
				isExpanded = value;
				break;
			}
		}
		add(stylesheet, isExpanded);
		return isKnown ? result : undefined;
	}

	// expand-text on an XProc element, p:expand-text on another - or p:inline-expand-text
	private static expandText(element: XmlElement, name: string): boolean | undefined {
		for (const [attribute, value] of element.attributes) {
			const prefix = XProcInlineXslt.prefixOf(attribute);
			if (XProcLexing.localName(attribute) === name && (prefix ? XProcSignatures.namespaceOf(element, prefix) === XProcLexing.namespace : XProcSignatures.isXProcElement(element))) {
				return !['false', '0', 'no'].includes(value.trim());
			}
		}
		return undefined;
	}
}
