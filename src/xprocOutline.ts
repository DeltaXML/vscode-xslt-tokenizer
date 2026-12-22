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
import { XProcConnections } from './xprocConnections';
import { XProcNode, XProcSignatures } from './xprocSignatures';
import { parseXml } from './xspecXml';

// The outline of an XProc pipeline: what identifies each element, and an icon for its kind - for the symbols made for any XML
// language, which have only an element's name attribute
export class XProcOutline {
	// copies of the symbols, labelled: those given are kept to match names in XPath with, when the pipeline is a context file
	public static labelled(document: vscode.TextDocument, symbols: vscode.DocumentSymbol[]): vscode.DocumentSymbol[] {
		const nodes = new Map(XProcSignatures.nodes(parseXml(document.getText())).map((node) => [node.element.start, node]));
		const copy = (symbol: vscode.DocumentSymbol): vscode.DocumentSymbol => {
			const node = symbol.kind === vscode.SymbolKind.Array && symbol.name === 'attributes' ? undefined : nodes.get(document.offsetAt(symbol.range.start));
			if (!node) {
				return symbol;
			}
			const { label, detail } = XProcOutline.identify(node);
			// with XProc as the default namespace, an element with no prefix is named as p:identity - but not one in no namespace
			const elementName = node.isXProc ? symbol.name.split(' ')[0] : node.element.name;
			const name = label ? `${elementName} \u203A ${label}` : symbol.name.replace(/^\S+/, () => elementName);
			const result = new vscode.DocumentSymbol(name, detail ?? '', XProcOutline.kind(node, symbol.kind), symbol.range, symbol.selectionRange);
			result.children = symbol.children.map(copy);
			return result;
		};
		return symbols.map(copy);
	}

	// the label for an element, and what's shown after it - neither for one identified by its name attribute alone
	private static identify(node: XProcNode): { label?: string, detail?: string } {
		if (node.item.role !== 'xproc') {
			return {};
		}
		const value = (name: string) => node.element.attributes.get(name)?.replace(/\s+/g, ' ').trim() || undefined;
		// a step's name is what other steps refer to, so it's the label if there is one
		const named = (other: string | undefined) => value('name') ? { label: value('name'), detail: other } : { label: other };
		switch (node.localName) {
			case 'declare-step':
			case 'pipeline':
				return value('type') ? { label: value('type'), detail: value('name') } : {};
			case 'input':
			case 'output':
			case 'with-input':
			case 'run-input':
				return { label: value('port') };
			case 'pipe':
				return { label: value('step') || value('port') ? `${value('port') ?? ''}${value('step') ? `@${value('step')}` : ''}` : undefined };
			case 'import':
			case 'import-functions':
			case 'document':
				return { label: value('href') };
			case 'if':
			case 'when':
				return named(value('test'));
			case 'viewport':
				return named(value('match'));
			case 'catch':
				return named(value('code'));
			default:
				return {};
		}
	}

	private static kind(node: XProcNode, current: vscode.SymbolKind): vscode.SymbolKind {
		const is = (...names: string[]) => XProcConnections.is(node, ...names);
		if (node.item.role === 'inline' || node.item.role === 'ignored') {
			return vscode.SymbolKind.Object;
		} else if (XProcSignatures.isAtomicStep(node)) {
			return vscode.SymbolKind.Method;
		} else if (!node.parent) {
			return vscode.SymbolKind.Package;
		} else if (is('declare-step', 'pipeline')) {
			return vscode.SymbolKind.Function;
		} else if (is('input', 'output', 'with-input', 'run-input')) {
			return vscode.SymbolKind.Interface;
		} else if (is('import', 'import-functions')) {
			return vscode.SymbolKind.File;
		} else if (is('option', 'variable', 'with-option', 'run-option')) {
			// as for an XSLT variable or parameter
			return vscode.SymbolKind.Module;
		} else if (is('choose', 'try')) {
			return vscode.SymbolKind.TypeParameter;
		} else if (is('if', 'when', 'otherwise', 'catch', 'finally', 'group')) {
			return vscode.SymbolKind.Namespace;
		} else if (is('for-each', 'viewport')) {
			return vscode.SymbolKind.EnumMember;
		}
		return current === vscode.SymbolKind.Null ? vscode.SymbolKind.Object : current;
	}
}
