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
import { XmlElement, parseXml, descendants } from './xspecXml';
import { XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { SchIncludes } from './schIncludes';

// Schematron with an XQuery query binding (ISO Schematron 2025, e.g. XQS): a rule's context is an XQuery expression,
// evaluated with the document node as its context - not an XSLT pattern, as with an XSLT binding. So a relative path,
// e.g. context="foo", selects only a root element foo - and context="@id" nothing - where with XSLT it matches every foo.
// Reported, as information, for each branch of the context that starts with a step from the document node: a name test,
// *, @, child:: or attribute::, or a kind test, e.g. text(). With a quick fix inserting // before each, which means the
// same in both bindings
export class SchXQueryContext {
	public static readonly relativeCode = 'sch-xquery-relative-context';
	private static readonly kindTests = ['element', 'attribute', 'node', 'text', 'comment', 'processing-instruction', 'schema-element', 'schema-attribute', 'namespace-node'];

	public static problems(document: vscode.TextDocument): vscode.Diagnostic[] {
		return SchXQueryContext.relativeContexts(document).map(({ start, end, value, branches }) => {
			const first = value.substring(branches[0] - start).trim().split(/[\s|[/]/)[0];
			const what = /^@|^attribute::/.test(first) ? `'${first}' selects nothing - the document node has no attributes` : `'${first}' selects only a root element, not every one as with an XSLT binding`;
			const diagnostic = new vscode.Diagnostic(new vscode.Range(document.positionAt(start), document.positionAt(end)),
				`Schematron: with an XQuery query binding, a rule's context is an expression evaluated from the document node, not an XSLT pattern - ${what}: use //${first.replace(/^(?:child|attribute)::/, (axis) => axis === 'attribute::' ? '@' : '')}`,
				vscode.DiagnosticSeverity.Information);
			diagnostic.code = SchXQueryContext.relativeCode;
			return diagnostic;
		});
	}

	// a quick fix: // before each branch that starts from the document node
	public static codeActions(document: vscode.TextDocument, diagnostics: readonly vscode.Diagnostic[]): vscode.CodeAction[] {
		const contexts = diagnostics.some((d) => d.code === SchXQueryContext.relativeCode) ? SchXQueryContext.relativeContexts(document) : [];
		return diagnostics.filter((d) => d.code === SchXQueryContext.relativeCode).flatMap((diagnostic) => {
			const found = contexts.find((c) => c.start === document.offsetAt(diagnostic.range.start));
			if (!found) {
				return [];
			}
			const action = new vscode.CodeAction('Insert // - match it anywhere, as with an XSLT binding', vscode.CodeActionKind.QuickFix);
			action.diagnostics = [diagnostic];
			action.isPreferred = true;
			action.edit = new vscode.WorkspaceEdit();
			found.branches.forEach((offset) => action.edit!.insert(document.uri, document.positionAt(offset), '//'));
			return [action];
		});
	}

	// the rule contexts with a branch from the document node: the value's offsets, as written, and each such branch's start
	private static relativeContexts(document: vscode.TextDocument): { start: number, end: number, value: string, branches: number[] }[] {
		const text = document.getText();
		if (!SchXQueryContext.isXQuery(document, text)) {
			return [];
		}
		const root = parseXml(text);
		if (!root) {
			return [];
		}
		const colon = root.name.indexOf(':');
		const prefix = colon > 0 ? root.name.substring(0, colon + 1) : '';
		const isRule = (e: XmlElement) => e.name === prefix + 'rule';
		const found: { start: number, end: number, value: string, branches: number[] }[] = [];
		for (const rule of [root, ...descendants(root)].filter(isRule)) {
			const startTag = text.substring(rule.start, rule.contentStart);
			const attribute = /\scontext\s*=\s*(["'])/.exec(startTag);
			if (!attribute) {
				continue;
			}
			const start = rule.start + attribute.index + attribute[0].length;
			const end = text.indexOf(attribute[1], start);
			if (end < 0) {
				continue;
			}
			const value = text.substring(start, end);
			const branches = SchXQueryContext.relativeBranches(value).map((offset) => start + offset);
			if (branches.length > 0) {
				found.push({ start, end, value, branches });
			}
		}
		return found;
	}

	// the schema's query binding - or, for a file sch:include brings in, that of the schema that includes it
	private static isXQuery(document: vscode.TextDocument, text: string) {
		let binding = XsltTokenDiagnostics.schQueryBinding(text);
		if (binding === undefined && document.uri.scheme === 'file') {
			const chain = SchIncludes.instance.chain(document.fileName);
			const top = chain.length > 1 ? SchIncludes.textOf(chain[0]) : undefined;
			binding = top !== undefined ? XsltTokenDiagnostics.schQueryBinding(top) : undefined;
		}
		return !!binding?.startsWith('xquery');
	}

	// the offsets in the expression, as written in the attribute, of each top-level branch - split by | and union - that
	// starts with a step from the context: within a leading (...), its branches
	public static relativeBranches(expression: string, from = 0, to = expression.length): number[] {
		const result: number[] = [];
		for (const [start, end] of SchXQueryContext.branches(expression, from, to)) {
			let at = start;
			while (at < end && /\s/.test(expression.charAt(at))) {
				at++;
			}
			const rest = expression.substring(at, end);
			if (rest.startsWith('(')) {
				const close = SchXQueryContext.closing(expression, at, end);
				if (close > 0) {
					result.push(...SchXQueryContext.relativeBranches(expression, at + 1, close));
				}
			} else if (SchXQueryContext.isRelativeStep(rest)) {
				result.push(at);
			}
		}
		return result;
	}

	private static isRelativeStep(step: string) {
		if (step.startsWith('@') || step.startsWith('*')) {
			return true;
		}
		const name = /^(?:Q\{[^}]*\}[\w.-]+|[A-Za-z_][\w.-]*(?::(?:[A-Za-z_][\w.-]*|\*))?)/.exec(step)?.[0];
		if (!name) {
			// /, $, ., a literal, ...
			return false;
		}
		const after = step.substring(name.length).trimStart();
		if (after.startsWith('::')) {
			return name === 'child' || name === 'attribute';
		}
		if (after.startsWith('(')) {
			return SchXQueryContext.kindTests.includes(name);
		}
		// e.g. for $x in ..., map { ... }: not a name test
		return !/^[${#"']/.test(after);
	}

	// the top-level branches of the expression between the offsets: split by | and union, outside brackets and literals
	private static branches(expression: string, from: number, to: number): [number, number][] {
		const result: [number, number][] = [];
		let depth = 0;
		let start = from;
		for (let i = from; i < to; i++) {
			const quote = SchXQueryContext.quoteAt(expression, i);
			if (quote) {
				const close = expression.indexOf(quote, i + quote.length);
				i = close < 0 ? to : close + quote.length - 1;
				continue;
			}
			const c = expression.charAt(i);
			if ('([{'.includes(c)) {
				depth++;
			} else if (')]}'.includes(c)) {
				depth--;
			} else if (depth === 0 && c === '|' && expression.charAt(i + 1) !== '|' && expression.charAt(i - 1) !== '|') {
				result.push([start, i]);
				start = i + 1;
			} else if (depth === 0 && /\s/.test(expression.charAt(i - 1)) && /^union(?=[\s(/$])/.test(expression.substring(i, to))) {
				result.push([start, i]);
				start = i + 'union'.length;
			}
		}
		result.push([start, to]);
		return result;
	}

	// the end of the parenthesised expression starting at the offset, or -1
	private static closing(expression: string, open: number, to: number) {
		let depth = 0;
		for (let i = open; i < to; i++) {
			const quote = SchXQueryContext.quoteAt(expression, i);
			if (quote) {
				const close = expression.indexOf(quote, i + quote.length);
				i = close < 0 ? to : close + quote.length - 1;
				continue;
			}
			const c = expression.charAt(i);
			if ('([{'.includes(c)) {
				depth++;
			} else if (')]}'.includes(c) && --depth === 0) {
				return i;
			}
		}
		return -1;
	}

	// a string literal's delimiter at the offset, as written in the attribute: a quote, or its entity reference
	private static quoteAt(expression: string, i: number) {
		const c = expression.charAt(i);
		if (c === '"' || c === '\'') {
			return c;
		}
		return ['&quot;', '&apos;', '&#34;', '&#39;'].find((entity) => expression.startsWith(entity, i));
	}
}
