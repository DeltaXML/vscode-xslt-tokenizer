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
import { IxmlSerialization, IxmlToken, IxmlTokenType } from './ixmlLexer';
import { IxmlGrammar, IxmlParser, IxmlRule } from './ixmlParser';

// navigation in an Invisible XML grammar (.ixml): the Outline - a symbol for each rule - Go to Definition, Find All
// References, Rename, highlights of a rule's name, and the Call Hierarchy: the rules a rule uses, and those using it.
// From the lexer's name tokens, so also in a rule with a syntax error
export class IxmlNavigation implements vscode.DocumentSymbolProvider, vscode.DefinitionProvider, vscode.ReferenceProvider, vscode.RenameProvider,
	vscode.DocumentHighlightProvider, vscode.CallHierarchyProvider {

	private static cache = new WeakMap<vscode.TextDocument, { version: number, grammar: IxmlGrammar }>();
	private static readonly namePattern = /^[_\p{L}][-_.·‿⁀\p{L}\p{Nd}\p{Mn}]*$/u;

	public static activate(context: vscode.ExtensionContext) {
		const selector = { language: 'ixml' };
		const navigation = new IxmlNavigation();
		context.subscriptions.push(
			vscode.languages.registerDocumentSymbolProvider(selector, navigation, { label: 'Invisible XML' }),
			vscode.languages.registerDefinitionProvider(selector, navigation),
			vscode.languages.registerReferenceProvider(selector, navigation),
			vscode.languages.registerRenameProvider(selector, navigation),
			vscode.languages.registerDocumentHighlightProvider(selector, navigation),
			vscode.languages.registerCallHierarchyProvider(selector, navigation));
	}

	// the document's grammar - parsed once for each version
	public static grammar(document: vscode.TextDocument): IxmlGrammar {
		const cached = IxmlNavigation.cache.get(document);
		if (cached?.version === document.version) {
			return cached.grammar;
		}
		const grammar = IxmlParser.parse(document.getText());
		IxmlNavigation.cache.set(document, { version: document.version, grammar });
		return grammar;
	}

	// the symbol kinds, as the names are colored: an element's rule as a function, an attribute's as a property, a hidden
	// one's as a struct (a type)
	public static symbolKind(serialized: IxmlSerialization): vscode.SymbolKind {
		return serialized === 'attribute' ? vscode.SymbolKind.Property : serialized === 'hidden' ? vscode.SymbolKind.Struct : vscode.SymbolKind.Function;
	}

	public provideDocumentSymbols(document: vscode.TextDocument): vscode.DocumentSymbol[] {
		const text = document.getText();
		return IxmlNavigation.grammar(document).rules.map((rule) => {
			const mark = rule.serialized === 'attribute' ? '@' : rule.serialized === 'hidden' ? '-' : '';
			const detail = [mark, ...(rule.alias ? [`> ${text.substring(rule.alias.start, rule.alias.end)}`] : [])].filter((d) => d).join(' ');
			return new vscode.DocumentSymbol(rule.name, detail, IxmlNavigation.symbolKind(rule.serialized), IxmlNavigation.range(document, rule), IxmlNavigation.range(document, rule.nameToken));
		});
	}

	public provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.Location | undefined {
		const rule = this.ruleAt(document, position);
		return rule ? new vscode.Location(document.uri, IxmlNavigation.range(document, rule.nameToken)) : undefined;
	}

	public provideReferences(document: vscode.TextDocument, position: vscode.Position, context: vscode.ReferenceContext): vscode.Location[] {
		const name = this.nameAt(document, position);
		if (!name) {
			return [];
		}
		return this.occurrences(document, name.value).filter((t) => context.includeDeclaration || t.role !== 'definition')
			.map((t) => new vscode.Location(document.uri, IxmlNavigation.range(document, t)));
	}

	public provideDocumentHighlights(document: vscode.TextDocument, position: vscode.Position): vscode.DocumentHighlight[] {
		const name = this.nameAt(document, position);
		if (!name) {
			return [];
		}
		return this.occurrences(document, name.value).map((t) => new vscode.DocumentHighlight(IxmlNavigation.range(document, t),
			t.role === 'definition' ? vscode.DocumentHighlightKind.Write : vscode.DocumentHighlightKind.Read));
	}

	public prepareRename(document: vscode.TextDocument, position: vscode.Position): vscode.Range {
		const t = this.tokenAt(document, position);
		if (t?.type !== IxmlTokenType.Name) {
			throw new Error('Rename: place the cursor on a rule\'s name');
		}
		if (t.role === 'alias') {
			throw new Error('Rename: an alias is only a name for the output - edit it where it is');
		}
		return IxmlNavigation.range(document, t);
	}

	public provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): vscode.WorkspaceEdit {
		const name = this.nameAt(document, position);
		if (!name) {
			throw new Error('Rename: place the cursor on a rule\'s name');
		}
		if (!IxmlNavigation.namePattern.test(newName)) {
			throw new Error(`Rename: '${newName}' isn't an ixml name - it starts with a letter or '_', then letters, digits, '-', '.' or '_'`);
		}
		if (newName !== name.value && IxmlNavigation.grammar(document).rules.some((rule) => rule.name === newName)) {
			throw new Error(`Rename: there's already a rule named '${newName}'`);
		}
		const edit = new vscode.WorkspaceEdit();
		this.occurrences(document, name.value).forEach((t) => edit.replace(document.uri, IxmlNavigation.range(document, t), newName));
		return edit;
	}

	public prepareCallHierarchy(document: vscode.TextDocument, position: vscode.Position): vscode.CallHierarchyItem | undefined {
		const rule = this.ruleAt(document, position);
		return rule ? IxmlNavigation.item(document, rule) : undefined;
	}

	// the rules a rule uses, each with where
	public provideCallHierarchyOutgoingCalls(item: vscode.CallHierarchyItem): Thenable<vscode.CallHierarchyOutgoingCall[]> {
		return Promise.resolve(vscode.workspace.openTextDocument(item.uri)).then((document) => {
			const grammar = IxmlNavigation.grammar(document);
			const rule = grammar.rules.find((r) => r.name === item.name);
			if (!rule) {
				return [];
			}
			const calls = new Map<string, vscode.Range[]>();
			IxmlNavigation.referencesIn(document, grammar, rule).forEach((t) => {
				const name = document.getText(IxmlNavigation.range(document, t));
				calls.set(name, [...(calls.get(name) ?? []), IxmlNavigation.range(document, t)]);
			});
			return [...calls].flatMap(([name, ranges]) => {
				const called = grammar.rules.find((r) => r.name === name);
				return called ? [new vscode.CallHierarchyOutgoingCall(IxmlNavigation.item(document, called), ranges)] : [];
			});
		});
	}

	// the rules using a rule, each with where
	public provideCallHierarchyIncomingCalls(item: vscode.CallHierarchyItem): Thenable<vscode.CallHierarchyIncomingCall[]> {
		return Promise.resolve(vscode.workspace.openTextDocument(item.uri)).then((document) => {
			const grammar = IxmlNavigation.grammar(document);
			const seen = new Set<string>();
			return grammar.rules.flatMap((rule) => {
				if (seen.has(rule.name)) {
					return [];
				}
				seen.add(rule.name);
				const ranges = IxmlNavigation.referencesIn(document, grammar, rule)
					.filter((t) => document.getText(IxmlNavigation.range(document, t)) === item.name).map((t) => IxmlNavigation.range(document, t));
				return ranges.length > 0 ? [new vscode.CallHierarchyIncomingCall(IxmlNavigation.item(document, rule), ranges)] : [];
			});
		});
	}

	private static item(document: vscode.TextDocument, rule: IxmlRule): vscode.CallHierarchyItem {
		const mark = rule.serialized === 'attribute' ? '@' : rule.serialized === 'hidden' ? '-' : '';
		return new vscode.CallHierarchyItem(IxmlNavigation.symbolKind(rule.serialized), rule.name, mark, document.uri, IxmlNavigation.range(document, rule), IxmlNavigation.range(document, rule.nameToken));
	}

	// the nonterminals' names in a rule
	private static referencesIn(document: vscode.TextDocument, grammar: IxmlGrammar, rule: IxmlRule): IxmlToken[] {
		return grammar.tokens.filter((t) => t.role === 'reference' && t.start >= rule.start && t.end <= rule.end);
	}

	// the names of a rule: where it's defined, and its nonterminals - not aliases
	private occurrences(document: vscode.TextDocument, name: string): IxmlToken[] {
		const text = document.getText();
		return IxmlNavigation.grammar(document).tokens.filter((t) => (t.role === 'definition' || t.role === 'reference') && text.substring(t.start, t.end) === name);
	}

	// the token at the position - or just before it, at a name's end
	private tokenAt(document: vscode.TextDocument, position: vscode.Position): IxmlToken | undefined {
		const offset = document.offsetAt(position);
		const tokens = IxmlNavigation.grammar(document).tokens;
		return tokens.find((t) => t.start <= offset && offset < t.end) ?? tokens.find((t) => t.end === offset && t.type === IxmlTokenType.Name);
	}

	// a rule's name at the position - for an alias, the name it renames
	private nameAt(document: vscode.TextDocument, position: vscode.Position): { token: IxmlToken, value: string } | undefined {
		let t = this.tokenAt(document, position);
		if (t?.role === 'alias') {
			const tokens = IxmlNavigation.grammar(document).tokens.filter((token) => token.type !== IxmlTokenType.Comment);
			t = tokens[tokens.indexOf(t) - 2];
		}
		if (t?.type !== IxmlTokenType.Name || !t.role) {
			return undefined;
		}
		return { token: t, value: document.getText(IxmlNavigation.range(document, t)) };
	}

	// the rule named at the position - the first, if there's more than one
	private ruleAt(document: vscode.TextDocument, position: vscode.Position): IxmlRule | undefined {
		const name = this.nameAt(document, position);
		return name ? IxmlNavigation.grammar(document).rules.find((rule) => rule.name === name.value) : undefined;
	}

	private static range(document: vscode.TextDocument, span: { start: number, end: number }) {
		return new vscode.Range(document.positionAt(span.start), document.positionAt(span.end));
	}
}
