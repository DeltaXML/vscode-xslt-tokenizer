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
import { IxmlToken, IxmlTokenType as T } from './ixmlLexer';
import { IxmlGrammar, IxmlParser, IxmlProblemCode, IxmlRule, ixmlClasses } from './ixmlParser';
import { IxmlNavigation } from './ixmlNavigation';
import { IxmlHover } from './ixmlHover';

// what's completed at a place in a grammar: a rule's name where a nonterminal goes, a class in a set, an alias after
// '>', the name of a new rule - one used but not yet defined - at a rule's start, and at the start, the prolog
export type IxmlCompletionKind = 'rule' | 'class' | 'alias' | 'newRule' | 'hex' | 'none';

export interface IxmlCompletionContext {
	kind: IxmlCompletionKind;
	// the name being typed - or where it goes
	start: number;
	end: number;
	// at the start of the grammar, with no prolog: it's offered too
	prolog: boolean;
	// for an alias: the name it renames
	renamed?: string;
	// for an encoded character: what's typed after the '#'
	query?: string;
}

// editing an Invisible XML grammar: auto-completion; quick fixes for the problems IxmlParser reports - a rule to
// create for a name used but not defined, the closest rule or class name, a mark to remove or change, the version for
// renaming - and refactorings of a rule's name: its mark (element, attribute or hidden) for all its uses or this one,
// and its name in the output (ixml 1.1's name>alias)
export class IxmlEditing implements vscode.CompletionItemProvider, vscode.CodeActionProvider {
	public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite];

	public static activate(context: vscode.ExtensionContext) {
		const editing = new IxmlEditing();
		context.subscriptions.push(
			vscode.languages.registerCompletionItemProvider({ language: 'ixml' }, editing, '[', '>', '#'),
			vscode.languages.registerCodeActionsProvider({ language: 'ixml' }, editing, { providedCodeActionKinds: IxmlEditing.providedCodeActionKinds }));
	}

	// what's completed at the offset
	public static context(grammar: IxmlGrammar, text: string, offset: number): IxmlCompletionContext {
		const tokens = grammar.tokens;
		const none: IxmlCompletionContext = { kind: 'none', start: offset, end: offset, prolog: false };
		// in a comment or string: nothing
		if (tokens.some((t) => (t.type === T.Comment || t.type === T.String) && t.start < offset && (offset < t.end || t.unterminated))) {
			return none;
		}
		const significant = tokens.filter((t) => t.type !== T.Comment);
		// an encoded character being typed: '#', then a hex code or a character's name - where a terminal can go, not
		// straight after one, where a ',' or ';' is needed
		const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
		const hash = /#[\p{L}\p{N}_-]*$/u.exec(text.substring(lineStart, offset));
		if (hash) {
			const hashStart = lineStart + hash.index;
			const before = significant.filter((t) => t.end <= hashStart);
			const previous = before[before.length - 1];
			const afterFactor = previous && [T.Name, T.String, T.Hex, T.CloseParen, T.CloseSet, T.Class].includes(previous.type);
			if (afterFactor || previous?.type === T.Exclusion) {
				return none;
			}
			const rest = /^[\p{L}\p{N}_-]*/u.exec(text.substring(offset))?.[0] ?? '';
			return { kind: 'hex', start: hashStart, end: offset + rest.length, prolog: false, query: hash[0].substring(1) };
		}
		// the name being typed: a token ending at the offset, or containing it
		const typing = significant.find((t) => [T.Name, T.Class, T.Keyword].includes(t.type) && t.start < offset && offset <= t.end);
		const start = typing ? typing.start : offset;
		const end = typing ? typing.end : offset;
		const before = significant.filter((t) => t.end <= start);
		const previous = before[before.length - 1];
		const atStart = before.length === 0;
		const prolog = atStart && grammar.version === undefined && !text.substring(0, start).trim().replace(/\{[^}]*\}/g, '').trim();
		// in a set: after its '[' - and not its ']' or a rule's '.'
		const lastOpen = before.map((t) => t.type).lastIndexOf(T.OpenSet);
		const inSet = lastOpen >= 0 && !before.slice(lastOpen).some((t) => t.type === T.CloseSet || t.type === T.Period);
		if (inSet) {
			return previous && (previous.type === T.OpenSet || previous.type === T.Alternative) ? { kind: 'class', start, end, prolog: false } : none;
		}
		if (!previous || previous.type === T.Period || (previous.type === T.Mark && (before.length === 1 || before[before.length - 2].type === T.Period))) {
			return { kind: 'newRule', start, end, prolog };
		}
		if (previous.type === T.Rename) {
			const renamed = before[before.length - 2];
			return { kind: 'alias', start, end, prolog: false, ...(renamed?.type === T.Name ? { renamed: text.substring(renamed.start, renamed.end) } : {}) };
		}
		const afterRepeat = previous.type === T.Repeat && ['**', '++'].includes(text.substring(previous.start, previous.end));
		if ([T.Define, T.Comma, T.Alternative, T.OpenParen, T.Mark].includes(previous.type) || afterRepeat) {
			return { kind: 'rule', start, end, prolog: false };
		}
		return none;
	}

	public provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | vscode.CompletionList {
		const grammar = IxmlNavigation.grammar(document);
		const text = document.getText();
		const context = IxmlEditing.context(grammar, text, document.offsetAt(position));
		const range = new vscode.Range(document.positionAt(context.start), document.positionAt(context.end));
		const items: vscode.CompletionItem[] = [];
		if (context.prolog) {
			const item = new vscode.CompletionItem('ixml version', vscode.CompletionItemKind.Keyword);
			item.insertText = new vscode.SnippetString('ixml version "${1|1.0,1.1|}".\n$0');
			item.detail = 'The prolog: the ixml version of the grammar';
			item.range = range;
			item.sortText = '0';
			items.push(item);
		}
		const referenced = new Set(grammar.tokens.filter((t) => t.role === 'reference').map((t) => text.substring(t.start, t.end)));
		const rules = IxmlEditing.distinctRules(grammar);
		switch (context.kind) {
			case 'rule':
				for (const rule of rules) {
					const item = new vscode.CompletionItem(rule.name, IxmlEditing.completionKind(rule));
					item.detail = `${rule.serialized === 'attribute' ? 'attribute' : rule.serialized === 'hidden' ? 'hidden' : 'element'}${rule.alias ? ` - named ${text.substring(rule.alias.start, rule.alias.end)}` : ''}`;
					item.documentation = IxmlHover.describe(grammar, text, rule, rule.serialized);
					// those not used yet first: the likeliest to be wanted
					item.sortText = `${referenced.has(rule.name) ? 1 : 0}${rule.name}`;
					item.range = range;
					items.push(item);
				}
				break;
			case 'newRule': {
				const defined = new Set(rules.map((r) => r.name));
				for (const name of [...referenced].filter((n) => !defined.has(n))) {
					const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
					item.detail = 'used, but not yet defined';
					item.insertText = new vscode.SnippetString(`${name}: $0.`);
					item.sortText = `1${name}`;
					item.range = range;
					items.push(item);
				}
				break;
			}
			case 'class':
				Object.entries(ixmlClasses).forEach(([code, description], index) => {
					const item = new vscode.CompletionItem({ label: code, description }, vscode.CompletionItemKind.EnumMember);
					item.detail = `Unicode class ${code}: ${description}`;
					item.sortText = String(index).padStart(2, '0');
					item.range = range;
					items.push(item);
				});
				break;
			case 'hex':
				items.push(...IxmlEditing.characterItems(context.query ?? '', range));
				// the names searched again as more is typed
				return new vscode.CompletionList(items, true);
			case 'alias': {
				// the other names in the output: a rule's or an alias
				const names = new Set([...rules.map((r) => r.name), ...grammar.tokens.filter((t) => t.role === 'alias').map((t) => text.substring(t.start, t.end))]);
				names.delete(context.renamed ?? '');
				for (const name of names) {
					const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Reference);
					item.detail = `named ${name} in the output`;
					item.range = range;
					items.push(item);
				}
				break;
			}
		}
		return items;
	}

	public provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
		const grammar = IxmlNavigation.grammar(document);
		const text = document.getText();
		const actions: vscode.CodeAction[] = [];
		for (const diagnostic of context.diagnostics) {
			const code = diagnostic.code as IxmlProblemCode | undefined;
			if (code) {
				actions.push(...this.quickFixes(document, grammar, text, diagnostic, code));
			}
		}
		if (!context.only || context.only.contains(vscode.CodeActionKind.RefactorRewrite) || vscode.CodeActionKind.RefactorRewrite.contains(context.only)) {
			actions.push(...this.refactorings(document, grammar, text, document.offsetAt(range.start)));
		}
		return actions;
	}

	private quickFixes(document: vscode.TextDocument, grammar: IxmlGrammar, text: string, diagnostic: vscode.Diagnostic, code: IxmlProblemCode): vscode.CodeAction[] {
		const actions: vscode.CodeAction[] = [];
		const offset = document.offsetAt(diagnostic.range.start);
		const name = document.getText(diagnostic.range);
		const fix = (title: string, edit: vscode.WorkspaceEdit, preferred = false) => {
			const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
			action.diagnostics = [diagnostic];
			action.edit = edit;
			action.isPreferred = preferred;
			actions.push(action);
		};
		const replace = (replacement: string, start = diagnostic.range.start, end = diagnostic.range.end) => {
			const edit = new vscode.WorkspaceEdit();
			edit.replace(document.uri, new vscode.Range(start, end), replacement);
			return edit;
		};
		switch (code) {
			case 'undefined-rule': {
				// after the rule it's used in
				const rule = grammar.rules.find((r) => r.start <= offset && offset <= r.end) ?? grammar.rules[grammar.rules.length - 1];
				const at = document.positionAt(rule ? rule.end : text.length);
				const edit = new vscode.WorkspaceEdit();
				edit.set(document.uri, [new vscode.SnippetTextEdit(new vscode.Range(at, at), new vscode.SnippetString(`\n${name}: $0.`))]);
				fix(`Create rule '${name}'`, edit, true);
				for (const closest of IxmlEditing.closest(name, IxmlEditing.distinctRules(grammar).map((r) => r.name))) {
					fix(`Change to '${closest}'`, replace(closest));
				}
				break;
			}
			case 'unknown-class':
				for (const closest of IxmlEditing.closest(name, Object.keys(ixmlClasses), true)) {
					fix(`Change to '${closest}' (${ixmlClasses[closest]})`, replace(closest), closest.toLowerCase() === name.toLowerCase());
				}
				break;
			case 'root-attribute': {
				const mark = IxmlEditing.markBefore(grammar, offset);
				if (mark) {
					fix('Remove the \'@\' mark: the root is an element', replace('', document.positionAt(mark.start), document.positionAt(mark.end)), true);
				}
				break;
			}
			case 'terminal-attribute':
				fix('Change to \'-\': hidden', replace('-'), true);
				fix('Remove the mark: kept', replace(''));
				break;
			case 'renaming-version':
			case 'unknown-version': {
				const version = grammar.tokens.find((t) => t.type === T.String);
				if (version && grammar.version !== undefined) {
					const quote = text[version.start];
					const versions = code === 'renaming-version' ? ['1.1'] : ['1.0', '1.1'];
					versions.forEach((v, i) => fix(`Change to ixml version ${v}`, replace(`${quote}${v}${quote}`, document.positionAt(version.start), document.positionAt(version.end)), i === versions.length - 1));
				}
				break;
			}
			case 'string-escape': {
				const replacement = IxmlEditing.withoutEscapes(grammar, text, offset);
				if (replacement) {
					fix('Use encoded characters for the escapes, e.g. #a for \\n', replace(replacement.text, document.positionAt(replacement.start), diagnostic.range.end), true);
				}
				break;
			}
			case 'unused-rule': {
				const rule = grammar.rules.find((r) => r.nameToken.start === offset);
				if (rule) {
					// with the line end after it
					let end = rule.end;
					while (end < text.length && (text[end] === ' ' || text[end] === '\t')) {
						end++;
					}
					end += text.startsWith('\r\n', end) ? 2 : text[end] === '\n' ? 1 : 0;
					fix(`Remove rule '${rule.name}'`, replace('', document.positionAt(rule.start), document.positionAt(end)));
				}
				break;
			}
		}
		return actions;
	}

	// for a rule's name - where it's defined or used: its mark, and its name in the output
	private refactorings(document: vscode.TextDocument, grammar: IxmlGrammar, text: string, offset: number): vscode.CodeAction[] {
		const significant = grammar.tokens.filter((t) => t.type !== T.Comment);
		const index = significant.findIndex((t) => t.type === T.Name && (t.role === 'definition' || t.role === 'reference') && t.start <= offset && offset <= t.end);
		if (index < 0) {
			return [];
		}
		const token = significant[index];
		const name = text.substring(token.start, token.end);
		const rule = grammar.rules.find((r) => r.name === name);
		const definition = token.role === 'definition';
		const mark = significant[index - 1]?.type === T.Mark ? significant[index - 1] : undefined;
		const own = mark ? text[mark.start] : undefined;
		const actions: vscode.CodeAction[] = [];
		const action = (title: string, edit: vscode.WorkspaceEdit) => {
			const a = new vscode.CodeAction(title, vscode.CodeActionKind.RefactorRewrite);
			a.edit = edit;
			actions.push(a);
		};
		// the mark: replaced, inserted or removed
		const markEdit = (replacement: string) => {
			const edit = new vscode.WorkspaceEdit();
			if (mark) {
				edit.replace(document.uri, new vscode.Range(document.positionAt(mark.start), document.positionAt(mark.end)), replacement);
			} else {
				edit.insert(document.uri, document.positionAt(token.start), replacement);
			}
			return edit;
		};
		const where = definition ? 'everywhere' : 'here';
		const ruleMark = rule?.serialized === 'attribute' ? '@' : rule?.serialized === 'hidden' ? '-' : '^';
		const marks: [string, string][] = [['^', 'an element'], ['@', 'an attribute'], ['-', 'hidden']];
		for (const [m, what] of marks) {
			// already so, by its own mark - or, for a definition without one, as an element
			if (m === (own ?? (definition ? '^' : undefined))) {
				continue;
			}
			// a definition's element: no mark is needed
			action(`Make '${name}' ${what} ${where} (${definition && m === '^' ? 'no mark' : m})`, markEdit(definition && m === '^' ? '' : m));
		}
		if (!definition && own) {
			action(`Remove the mark here: '${name}' as its rule is (${ruleMark === '^' ? 'an element' : ruleMark === '@' ? 'an attribute' : 'hidden'})`, markEdit(''));
		}
		// its name in the output: ixml 1.1's renaming
		const alias = significant[index + 1]?.type === T.Rename ? significant[index + 2] : undefined;
		if (alias?.type === T.Name) {
			const edit = new vscode.WorkspaceEdit();
			edit.delete(document.uri, new vscode.Range(document.positionAt(token.end), document.positionAt(alias.end)));
			action(`Remove the output name '${text.substring(alias.start, alias.end)}' ${where === 'here' ? 'here' : 'from the rule'}`, edit);
		} else if (rule?.serialized !== 'hidden' || !definition) {
			const edit = new vscode.WorkspaceEdit();
			const at = document.positionAt(token.end);
			const edits: (vscode.TextEdit | vscode.SnippetTextEdit)[] = [new vscode.SnippetTextEdit(new vscode.Range(at, at), new vscode.SnippetString(`>\${1:${name}}`))];
			// a grammar that says it's 1.0: now 1.1
			const version = grammar.version === '1.0' ? grammar.tokens.find((t) => t.type === T.String) : undefined;
			if (version) {
				const quote = text[version.start];
				edits.push(new vscode.TextEdit(new vscode.Range(document.positionAt(version.start), document.positionAt(version.end)), `${quote}1.1${quote}`));
			}
			edit.set(document.uri, edits);
			action(`Rename '${name}' in the output ${definition ? 'everywhere' : 'here'} (${name}>…)${version ? ' - and make the grammar ixml 1.1' : ''}`, edit);
		}
		return actions;
	}

	// a string with what other languages write as escapes, e.g. "a\nb", as ixml writes it: its parts, with encoded
	// characters between them - "a", #a, "b". With its mark or insertion on each part, and in brackets unless it's a
	// term of its own, e.g. not before a repeat. In a set, the string's characters, then the encoded ones: "ab"; #a
	public static withoutEscapes(grammar: IxmlGrammar, text: string, offset: number): { start: number; text: string } | undefined {
		const significant = grammar.tokens.filter((t) => t.type !== T.Comment);
		const index = significant.findIndex((t) => t.type === T.String && t.start === offset);
		const token = significant[index];
		if (!token || token.unterminated) {
			return undefined;
		}
		const raw = text.substring(token.start, token.end);
		const quote = raw[0];
		// the parts, with any doubled quotes as they are
		const parts = raw.substring(1, raw.length - 1).split(/(\\[nrt])/).filter((p) => p !== '')
			.map((p) => IxmlParser.escapes[p] ? { hex: IxmlParser.escapes[p].hex } : { string: `${quote}${p}${quote}` });
		const before = significant.slice(0, index);
		const lastOpen = before.map((t) => t.type).lastIndexOf(T.OpenSet);
		if (lastOpen >= 0 && !before.slice(lastOpen).some((t) => t.type === T.CloseSet || t.type === T.Period)) {
			const characters = parts.filter((p) => p.string).map((p) => p.string!.substring(1, p.string!.length - 1)).join('');
			const hexes = [...new Set(parts.filter((p) => p.hex).map((p) => p.hex!))];
			return { start: token.start, text: [...(characters ? [`${quote}${characters}${quote}`] : []), ...hexes].join('; ') };
		}
		const previous = significant[index - 1];
		const prefixed = previous && (previous.type === T.Mark || previous.type === T.Insertion) ? previous : undefined;
		const prefix = prefixed ? text.substring(prefixed.start, prefixed.end) : '';
		const items = parts.map((p) => prefix + (p.hex ?? p.string));
		const start = prefixed ? prefixed.start : token.start;
		if (items.length === 1) {
			return { start, text: items[0] };
		}
		const termBefore = significant[index - (prefixed ? 2 : 1)];
		const termAfter = significant[index + 1];
		const wholeTerm = (!termBefore || [T.Define, T.Comma, T.Alternative, T.OpenParen].includes(termBefore.type)) &&
			(!termAfter || [T.Comma, T.Alternative, T.Period, T.CloseParen].includes(termAfter.type));
		return { start, text: wholeTerm ? items.join(', ') : `(${items.join(', ')})` };
	}

	// the characters offered after '#', before a name is typed: whitespace and line ends, the quotes - which in a string
	// must be doubled - and characters easily confused with others, often in real input
	public static readonly commonCharacters = [0x9, 0xA, 0xD, 0x20, 0xA0, 0x22, 0x27, 0x2010, 0x2011, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D,
		0x2026, 0x200B, 0x202F, 0x2028, 0xFEFF];
	public static readonly maxCharacterItems = 50;

	// the encoded characters for what's typed after '#': the common ones; for a hex code, that character first -
	// selected, so Enter keeps what's typed - then those whose code starts with it; for a name, the characters whose
	// names have it, the common ones and those starting with it first
	public static characterItems(query: string, range: vscode.Range): vscode.CompletionItem[] {
		const names = IxmlHover.characterNamesData();
		const item = (codePoint: number, sortText: string, preselect = false) => {
			const hex = codePoint.toString(16);
			const name = IxmlHover.nameOf(codePoint);
			const description = IxmlHover.describeCharacter(hex);
			const ch = String.fromCodePoint(codePoint);
			const visible = !/^[\p{Z}\p{C}]$/u.test(ch);
			const i = new vscode.CompletionItem({ label: `#${hex}`, description: `${visible ? `${ch}  ` : ''}${name ?? ''}` }, vscode.CompletionItemKind.Constant);
			i.insertText = `#${hex}`;
			i.detail = description;
			// filtered here, not by VS Code: as typed
			i.filterText = `#${query}`;
			i.sortText = sortText;
			i.preselect = preselect;
			i.range = range;
			return i;
		};
		const items: vscode.CompletionItem[] = [];
		const seen = new Set<number>();
		const add = (codePoint: number, sortText: string, preselect = false) => {
			if (!seen.has(codePoint) && items.length < IxmlEditing.maxCharacterItems) {
				seen.add(codePoint);
				items.push(item(codePoint, sortText, preselect));
			}
		};
		const q = query.toLowerCase();
		if (q === '') {
			IxmlEditing.commonCharacters.forEach((c, i) => add(c, `0${String(i).padStart(2, '0')}`));
			return items;
		}
		if (/^[0-9a-f]{1,6}$/.test(q)) {
			const codePoint = parseInt(q, 16);
			if (codePoint <= 0x10FFFF && (codePoint < 0xD800 || codePoint > 0xDFFF)) {
				add(codePoint, '0', true);
			}
			IxmlEditing.commonCharacters.filter((c) => c.toString(16).startsWith(q)).forEach((c) => add(c, `1${c.toString(16).padStart(6, '0')}`));
		}
		// by name: a word of it starting with what's typed first, then containing it
		const words = q.split(/[-_]/).filter((w) => w);
		if (/[g-z]/.test(q) || q.length >= 3) {
			const matches = Object.entries(names).map(([cp, name]) => ({ cp: Number(cp), name: name.toLowerCase() }))
				.filter((n) => words.every((w) => n.name.includes(w)))
				.map((n) => ({ ...n, rank: (IxmlEditing.commonCharacters.includes(n.cp) ? 0 : 2) + (n.name.split(/[\s(),-]+/).some((w) => w.startsWith(words[0])) ? 0 : 1) }))
				.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.cp - b.cp);
			matches.forEach((m, i) => add(m.cp, `2${m.rank}${String(i).padStart(4, '0')}`));
		}
		return items;
	}

	// the mark before the name at the offset
	private static markBefore(grammar: IxmlGrammar, offset: number): IxmlToken | undefined {
		const significant = grammar.tokens.filter((t) => t.type !== T.Comment);
		const index = significant.findIndex((t) => t.start === offset);
		return index > 0 && significant[index - 1].type === T.Mark ? significant[index - 1] : undefined;
	}

	// the first rule with each name
	private static distinctRules(grammar: IxmlGrammar): IxmlRule[] {
		const seen = new Set<string>();
		return grammar.rules.filter((r) => !seen.has(r.name) && seen.add(r.name));
	}

	private static completionKind(rule: IxmlRule): vscode.CompletionItemKind {
		return rule.serialized === 'attribute' ? vscode.CompletionItemKind.Property : rule.serialized === 'hidden' ? vscode.CompletionItemKind.Struct : vscode.CompletionItemKind.Function;
	}

	// up to 3 names closest to one, by edit distance - within a third of its length, or 1
	public static closest(name: string, names: string[], ignoreCase = false): string[] {
		const key = (s: string) => ignoreCase ? s.toLowerCase() : s;
		const limit = Math.max(1, Math.floor(name.length / 3));
		return names.filter((n) => n !== name).map((n) => ({ n, d: IxmlEditing.distance(key(name), key(n)) })).filter((c) => c.d <= limit)
			.sort((a, b) => a.d - b.d || a.n.localeCompare(b.n)).slice(0, 3).map((c) => c.n);
	}

	private static distance(a: string, b: string): number {
		const row = Array.from({ length: b.length + 1 }, (_v, i) => i);
		for (let i = 1; i <= a.length; i++) {
			let previous = row[0];
			row[0] = i;
			for (let j = 1; j <= b.length; j++) {
				const current = row[j];
				row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
				previous = current;
			}
		}
		return row[b.length];
	}
}
