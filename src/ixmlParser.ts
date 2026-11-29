/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import { IxmlLexer, IxmlSerialization, IxmlToken, IxmlTokenType as T } from './ixmlLexer';

// a parser for Invisible XML grammars (https://invisiblexml.org/1.0/, with 1.1's renaming), by recursive descent over
// IxmlLexer's tokens, following the spec's grammar for ixml - for the problems in a grammar, as CoffeeFilter's are
// vague, e.g. 'Failed to parse grammar' for a rule that isn't defined - and the rules, for navigation. After a syntax
// error, it goes on from the next rule, so the problems in the others are reported too

export interface IxmlProblem {
	start: number;
	end: number;
	message: string;
	severity: 'error' | 'warning' | 'information';
	// for quick fixes: what the problem is, and the name it's about
	code?: IxmlProblemCode;
	name?: string;
}

export type IxmlProblemCode = 'undefined-rule' | 'duplicate-rule' | 'root-attribute' | 'unused-rule' | 'unmatchable-rule' | 'unknown-class' |
	'terminal-attribute' | 'unknown-version' | 'renaming-version' | 'string-escape';

export interface IxmlNonterminal { kind: 'nonterminal'; name: IxmlToken; alias?: IxmlToken; serialized: IxmlSerialization }
export interface IxmlLiteral { kind: 'literal'; token: IxmlToken; mark?: IxmlToken }
export interface IxmlSet { kind: 'set'; start: number; end: number; exclusion: boolean; members: number; mark?: IxmlToken }
export interface IxmlInsertion { kind: 'insertion'; token: IxmlToken }
export interface IxmlGroup { kind: 'group'; alts: IxmlAlt[] }
export type IxmlFactor = IxmlNonterminal | IxmlLiteral | IxmlSet | IxmlInsertion | IxmlGroup;
export interface IxmlTerm { factor: IxmlFactor; repeat?: '?' | '*' | '+' | '**' | '++'; separator?: IxmlFactor }
export type IxmlAlt = IxmlTerm[];

export interface IxmlRule {
	name: string;
	nameToken: IxmlToken;
	alias?: IxmlToken;
	serialized: IxmlSerialization;
	alts: IxmlAlt[];
	// from its mark or name to its '.' - or where it stopped, for a rule with a syntax error
	start: number;
	end: number;
	// with a syntax error: its alternatives aren't known - its nonterminals are the names the lexer found in it
	incomplete?: boolean;
}

export interface IxmlGrammar {
	tokens: IxmlToken[];
	version?: string;
	rules: IxmlRule[];
	problems: IxmlProblem[];
}

// the Unicode general categories a set's class may be - and LC, cased letters, which CoffeeFilter accepts
export const ixmlClasses: { [code: string]: string } = {
	L: 'letter', LC: 'cased letter: Lu, Ll or Lt', Lu: 'uppercase letter', Ll: 'lowercase letter', Lt: 'titlecase letter', Lm: 'modifier letter', Lo: 'other letter',
	M: 'mark', Mn: 'non-spacing mark', Mc: 'spacing combining mark', Me: 'enclosing mark',
	N: 'number', Nd: 'decimal digit', Nl: 'letter number, e.g. Roman numerals', No: 'other number, e.g. ½',
	P: 'punctuation', Pc: 'connector punctuation, e.g. _', Pd: 'dash', Ps: 'opening punctuation, e.g. (', Pe: 'closing punctuation, e.g. )',
	Pi: 'initial quote', Pf: 'final quote', Po: 'other punctuation',
	S: 'symbol', Sm: 'math symbol', Sc: 'currency symbol', Sk: 'modifier symbol', So: 'other symbol',
	Z: 'separator', Zs: 'space separator', Zl: 'line separator', Zp: 'paragraph separator',
	C: 'other', Cc: 'control character', Cf: 'format character', Co: 'private use', Cn: 'unassigned', Cs: 'surrogate'
};
const classes = new Set(Object.keys(ixmlClasses));

const describe: { [type: number]: string } = {
	[T.Name]: 'a name', [T.Keyword]: 'a name', [T.String]: 'a string', [T.Hex]: 'a hex character', [T.Class]: 'a character class', [T.Mark]: 'a mark',
	[T.Insertion]: '\'+\'', [T.Exclusion]: '\'~\'', [T.Repeat]: 'a repeat', [T.Range]: '\'-\'', [T.Rename]: '\'>\'', [T.Define]: '\':\'',
	[T.Alternative]: '\';\'', [T.Comma]: '\',\'', [T.Period]: '\'.\'', [T.OpenParen]: '\'(\'', [T.CloseParen]: '\')\'', [T.OpenSet]: '\'[\'',
	[T.CloseSet]: '\']\'', [T.Comment]: 'a comment', [T.Unknown]: 'a character'
};

class SyntaxError extends Error { }

export class IxmlParser {
	private readonly tokens: IxmlToken[];
	private pos = 0;
	private readonly problems: IxmlProblem[] = [];

	private constructor(private readonly text: string, private readonly allTokens: IxmlToken[]) {
		this.tokens = allTokens.filter((t) => t.type !== T.Comment);
	}

	public static parse(text: string): IxmlGrammar {
		const parser = new IxmlParser(text, IxmlLexer.tokenize(text));
		const grammar = parser.grammar();
		IxmlParser.check(grammar, text);
		grammar.problems.sort((a, b) => a.start - b.start);
		return grammar;
	}

	// the text of a token - for a string, its characters, with a doubled quote as one
	public static valueOf(text: string, token: IxmlToken): string {
		const raw = text.substring(token.start, token.end);
		if (token.type === T.String) {
			const quote = raw[0];
			return raw.substring(1, token.unterminated ? raw.length : raw.length - 1).split(quote + quote).join(quote);
		}
		if (token.type === T.Hex) {
			return String.fromCodePoint(Math.min(parseInt(raw.substring(1), 16), 0x10FFFF));
		}
		return raw;
	}

	private grammar(): IxmlGrammar {
		const grammar: IxmlGrammar = { tokens: this.allTokens, rules: [], problems: this.problems };
		// problems the lexer found
		for (const t of this.allTokens) {
			if (t.unterminated) {
				this.error(t, t.type === T.Comment ? 'The comment has no closing \'}\' - comments nest, so each \'{\' needs a \'}\'' : 'The string has no closing quote - a string can\'t continue on the next line');
			}
		}
		if (this.peek()?.type === T.Keyword) {
			try {
				grammar.version = this.prolog();
			} catch (e) {
				this.recover(e, 0);
			}
		}
		if (!this.peek()) {
			this.error(undefined, 'A grammar needs at least one rule');
		}
		while (this.peek()) {
			const start = this.pos;
			try {
				grammar.rules.push(this.rule());
			} catch (e) {
				this.recover(e, start);
				// the rule's name, for its references - when it got that far
				const rule = this.partialRule(start);
				if (rule) {
					grammar.rules.push(rule);
				}
			}
		}
		return grammar;
	}

	private prolog(): string {
		this.next();
		this.expect(T.Keyword, '\'version\'');
		const version = this.expect(T.String, 'the version string, e.g. "1.0"');
		this.expect(T.Period, '\'.\' to end the prolog');
		const value = IxmlParser.valueOf(this.text, version);
		if (value !== '1.0' && value !== '1.1') {
			this.warning(version, `ixml version ${value} isn't known: the versions are "1.0" and "1.1" - the result is marked ixml:state="version-mismatch"`, 'unknown-version');
		}
		return value;
	}

	private rule(): IxmlRule {
		const first = this.peek()!;
		const mark = this.accept(T.Mark);
		const nameToken = this.expect(T.Name, 'a rule\'s name');
		const alias = this.accept(T.Rename) ? this.expect(T.Name, 'the alias after \'>\'') : undefined;
		this.expect(T.Define, '\':\' or \'=\' after the rule\'s name');
		const alts = this.alts();
		const period = this.peek();
		if (period?.type !== T.Period) {
			const what = period?.role === 'definition' || (period?.type === T.Mark && this.peek(1)?.role === 'definition') ?
				`'.' to end the rule '${this.textOf(nameToken)}' before the next rule` : `'.' to end the rule '${this.textOf(nameToken)}'`;
			throw this.expected(what);
		}
		this.next();
		return { name: this.textOf(nameToken), nameToken, ...(alias ? { alias } : {}), serialized: nameToken.serialized ?? 'element', alts, start: (mark ?? first).start, end: period.end };
	}

	// a rule with a syntax error: its name, if it got that far - to the end of what was read
	private partialRule(start: number): IxmlRule | undefined {
		const first = this.tokens[start];
		const nameToken = first?.type === T.Mark ? this.tokens[start + 1] : first;
		if (nameToken?.type !== T.Name || nameToken.role !== 'definition') {
			return undefined;
		}
		const last = this.tokens[this.pos - 1] ?? nameToken;
		return { name: this.textOf(nameToken), nameToken, serialized: nameToken.serialized ?? 'element', alts: [], start: first.start, end: last.end, incomplete: true };
	}

	private alts(): IxmlAlt[] {
		const alts = [this.alt()];
		while (this.accept(T.Alternative)) {
			alts.push(this.alt());
		}
		return alts;
	}

	// terms separated by commas - none, for an empty alternative
	private alt(): IxmlAlt {
		const terms: IxmlAlt = [];
		if (!this.startsFactor()) {
			return terms;
		}
		terms.push(this.term());
		while (this.accept(T.Comma)) {
			terms.push(this.term());
		}
		return terms;
	}

	private term(): IxmlTerm {
		const factor = this.factor();
		const repeat = this.accept(T.Repeat);
		if (!repeat) {
			return { factor };
		}
		const op = this.textOf(repeat) as IxmlTerm['repeat'];
		if (op === '**' || op === '++') {
			if (!this.startsFactor()) {
				throw this.expected(`the separator after '${op}'`);
			}
			return { factor, repeat: op, separator: this.factor() };
		}
		return { factor, repeat: op };
	}

	private startsFactor(): boolean {
		const t = this.peek();
		return t !== undefined && [T.Mark, T.Name, T.String, T.Hex, T.Exclusion, T.OpenSet, T.Insertion, T.OpenParen].includes(t.type);
	}

	private factor(): IxmlFactor {
		const mark = this.accept(T.Mark);
		const t = this.peek();
		if (t?.type === T.Name) {
			this.next();
			const alias = this.accept(T.Rename) ? this.expect(T.Name, 'the alias after \'>\'') : undefined;
			return { kind: 'nonterminal', name: t, ...(alias ? { alias } : {}), serialized: t.serialized ?? 'element' };
		}
		if (mark && this.textOf(mark) === '@' && t && [T.String, T.Hex, T.OpenSet, T.Exclusion].includes(t.type)) {
			this.error(mark, 'A terminal can\'t be an attribute: its mark may be \'^\' (kept) or \'-\' (hidden)', 'terminal-attribute');
		}
		if (t?.type === T.String || t?.type === T.Hex) {
			this.next();
			this.checkCharacters(t);
			return { kind: 'literal', token: t, ...(mark ? { mark } : {}) };
		}
		if (t?.type === T.Exclusion || t?.type === T.OpenSet) {
			return this.set(mark);
		}
		if (mark) {
			throw this.expected('a name, string, hex character or set after the mark');
		}
		if (t?.type === T.Insertion) {
			this.next();
			const inserted = this.peek();
			if (inserted?.type !== T.String && inserted?.type !== T.Hex) {
				throw this.expected('a string or hex character to insert after \'+\'');
			}
			this.next();
			this.checkCharacters(inserted);
			return { kind: 'insertion', token: inserted };
		}
		if (t?.type === T.OpenParen) {
			this.next();
			const alts = this.alts();
			this.expect(T.CloseParen, '\')\'');
			return { kind: 'group', alts };
		}
		throw this.expected('a name, string, hex character, set, insertion or \'(\'');
	}

	private set(mark?: IxmlToken): IxmlSet {
		const exclusion = this.accept(T.Exclusion) !== undefined;
		const open = this.expect(T.OpenSet, '\'[\' after \'~\'');
		let members = 0;
		if (this.peek()?.type !== T.CloseSet) {
			this.member();
			members++;
			while (this.accept(T.Alternative)) {
				this.member();
				members++;
			}
		}
		const close = this.expect(T.CloseSet, members > 0 ? '\';\' or \']\'' : 'a member or \']\'');
		const set: IxmlSet = { kind: 'set', start: (mark ?? open).start, end: close.end, exclusion, members, ...(mark ? { mark } : {}) };
		if (members === 0 && !exclusion) {
			this.warning(set, 'An empty set matches no character');
		}
		return set;
	}

	// a string, a hex character, a range or a class
	private member() {
		const t = this.peek();
		if (t?.type === T.Class) {
			this.next();
			if (!classes.has(this.textOf(t))) {
				this.error(t, `'${this.textOf(t)}' isn't a Unicode character class - e.g. L (letters), Lu, Nd (digits), P, Zs`, 'unknown-class', this.textOf(t));
			}
			return;
		}
		if (t?.type !== T.String && t?.type !== T.Hex) {
			throw this.expected('a string, hex character, range or character class');
		}
		this.next();
		this.checkCharacters(t);
		if (!this.accept(T.Range)) {
			return;
		}
		const to = this.peek();
		if (to?.type !== T.String && to?.type !== T.Hex) {
			throw this.expected('a character to end the range after \'-\'');
		}
		this.next();
		this.checkCharacters(to);
		const from = this.rangeCharacter(t);
		const end = this.rangeCharacter(to);
		if (from !== undefined && end !== undefined && from > end) {
			this.error({ start: t.start, end: to.end }, `The range is empty: ${this.textOf(t)} comes after ${this.textOf(to)}`);
		}
	}

	// a range's character - a string must have just one
	private rangeCharacter(t: IxmlToken): number | undefined {
		const value = IxmlParser.valueOf(this.text, t);
		if ([...value].length !== 1) {
			if (value.length > 0) {
				this.error(t, 'A range\'s ends must each be one character');
			}
			return undefined;
		}
		return value.codePointAt(0);
	}

	// a string isn't empty; a hex character is a Unicode character, not a surrogate
	// the encoded characters for what other languages write as escapes in strings: ixml has none
	public static readonly escapes: { [escape: string]: { hex: string, name: string } } = {
		'\\n': { hex: '#a', name: 'a line feed' }, '\\r': { hex: '#d', name: 'a carriage return' }, '\\t': { hex: '#9', name: 'a tab' }
	};

	private checkCharacters(t: IxmlToken) {
		if (t.type === T.String && !t.unterminated && IxmlParser.valueOf(this.text, t) === '') {
			this.error(t, 'A string can\'t be empty');
		} else if (t.type === T.String) {
			// e.g. "\n": a backslash and an 'n' - perhaps meant as a line feed
			const escape = /\\[nrt]/.exec(IxmlParser.valueOf(this.text, t))?.[0];
			if (escape) {
				const { hex, name } = IxmlParser.escapes[escape];
				this.problems.push({ start: t.start, end: t.end, severity: 'information', code: 'string-escape',
					message: `ixml strings have no escapes: "${escape}" is a backslash and '${escape[1]}' - for ${name}, use ${hex}` });
			}
		} else if (t.type === T.Hex) {
			const digits = this.textOf(t).substring(1);
			const value = digits.length > 6 ? Infinity : parseInt(digits, 16);
			if (value > 0x10FFFF) {
				this.error(t, `${this.textOf(t)} is beyond Unicode's last character, #10FFFF`);
			} else if (value >= 0xD800 && value <= 0xDFFF) {
				this.error(t, `${this.textOf(t)} is a surrogate, not a character`);
			}
		}
	}

	// the checks of the rules: each nonterminal has a rule, and each rule's name one - each rule is used, from the first,
	// the root - and can match something
	private static check(grammar: IxmlGrammar, text: string) {
		const byName = new Map<string, IxmlRule>();
		for (const rule of grammar.rules) {
			const first = byName.get(rule.name);
			if (first) {
				grammar.problems.push({ ...IxmlParser.span(rule.nameToken), severity: 'error', message: `The rule '${rule.name}' is already defined, on line ${IxmlParser.lineOf(text, first.nameToken.start)}`, code: 'duplicate-rule', name: rule.name });
			} else {
				byName.set(rule.name, rule);
			}
		}
		// renaming (name>alias) is ixml 1.1: CoffeeFilter allows it in a 1.0 grammar, other processors may not
		if (grammar.version === '1.0') {
			const rename = grammar.tokens.find((t) => t.type === T.Rename);
			if (rename) {
				grammar.problems.push({ ...IxmlParser.span(rename), severity: 'information', message: 'Renaming (name>alias) is ixml 1.1, but the grammar says it\'s version 1.0: CoffeeFilter allows it - other processors may not', code: 'renaming-version' });
			}
		}
		const root = grammar.rules[0];
		if (root?.serialized === 'attribute') {
			grammar.problems.push({ ...IxmlParser.span(root.nameToken), severity: 'error', message: `The first rule, '${root.name}', is the root: it's the document element, so can't be an attribute`, code: 'root-attribute', name: root.name });
		}
		// the nonterminals of each rule - their names - and of one with a syntax error, the names the lexer found in it
		const inAlts = (alts: IxmlAlt[]): IxmlToken[] => alts.flatMap((alt) => alt.flatMap((term) => [term.factor, ...(term.separator ? [term.separator] : [])]))
			.flatMap((factor) => factor.kind === 'nonterminal' ? [factor.name] : factor.kind === 'group' ? inAlts(factor.alts) : []);
		const nonterminals = (rule: IxmlRule): IxmlToken[] => rule.incomplete ?
			grammar.tokens.filter((t) => t.role === 'reference' && t.start >= rule.start && t.end <= rule.end) : inAlts(rule.alts);
		for (const rule of grammar.rules) {
			for (const name of nonterminals(rule)) {
				const value = text.substring(name.start, name.end);
				if (!byName.has(value)) {
					grammar.problems.push({ ...IxmlParser.span(name), severity: 'error', message: `No rule is named '${value}'`, code: 'undefined-rule', name: value });
				}
			}
		}
		// the rules the root uses, directly or not
		if (root) {
			const used = new Set<string>([root.name]);
			const pending = [root];
			while (pending.length > 0) {
				for (const name of nonterminals(pending.pop()!)) {
					const rule = byName.get(text.substring(name.start, name.end));
					if (rule && !used.has(rule.name)) {
						used.add(rule.name);
						pending.push(rule);
					}
				}
			}
			for (const rule of byName.values()) {
				if (!used.has(rule.name)) {
					grammar.problems.push({ ...IxmlParser.span(rule.nameToken), severity: 'warning', message: `The rule '${rule.name}' isn't used by the first rule, '${root.name}', or the rules it uses`, code: 'unused-rule', name: rule.name });
				}
			}
		}
		// the rules that can match: one of their alternatives can - not for a rule with a syntax error
		const parsed = [...byName.values()].filter((rule) => !rule.incomplete);
		const matches = new Set<string>();
		const canMatch = (factor: IxmlFactor): boolean => {
			switch (factor.kind) {
				case 'nonterminal': {
					const name = text.substring(factor.name.start, factor.name.end);
					// an undefined rule, or one with a syntax error, is reported or assumed to match
					return matches.has(name) || !parsed.some((rule) => rule.name === name);
				}
				case 'set': return factor.members > 0 || factor.exclusion;
				case 'group': return factor.alts.some(altMatches);
				default: return true;
			}
		};
		const altMatches = (alt: IxmlAlt) => alt.every((term) => term.repeat === '?' || term.repeat === '*' || term.repeat === '**' || canMatch(term.factor));
		for (let changed = true; changed;) {
			changed = false;
			for (const rule of parsed) {
				if (!matches.has(rule.name) && rule.alts.some(altMatches)) {
					matches.add(rule.name);
					changed = true;
				}
			}
		}
		for (const rule of parsed) {
			if (!matches.has(rule.name)) {
				grammar.problems.push({ ...IxmlParser.span(rule.nameToken), severity: 'warning', message: `The rule '${rule.name}' can't match any input: each alternative needs a rule that can't match, e.g. itself`, code: 'unmatchable-rule', name: rule.name });
			}
		}
	}

	private static span(t: { start: number, end: number }) {
		return { start: t.start, end: t.end };
	}

	private static lineOf(text: string, offset: number) {
		let line = 1;
		for (let i = 0; i < offset; i++) {
			if (text.charCodeAt(i) === 10) {
				line++;
			}
		}
		return line;
	}

	private peek(ahead = 0): IxmlToken | undefined {
		return this.tokens[this.pos + ahead];
	}

	private next(): IxmlToken | undefined {
		return this.tokens[this.pos++];
	}

	private accept(type: T): IxmlToken | undefined {
		return this.peek()?.type === type ? this.next() : undefined;
	}

	private expect(type: T, what: string): IxmlToken {
		const t = this.accept(type);
		if (!t) {
			throw this.expected(what);
		}
		return t;
	}

	private textOf(t: IxmlToken) {
		return this.text.substring(t.start, t.end);
	}

	// a syntax error at the next token - or at the end. A character ixml doesn't have is reported as that
	private expected(what: string): SyntaxError {
		const t = this.peek();
		if (t?.type === T.Unknown) {
			this.error(t, this.textOf(t) === '#' ? '\'#\' needs hex digits after it, e.g. #a for a line feed' : `'${this.textOf(t)}' isn't part of ixml's syntax - put it in a string: "${this.textOf(t)}"`);
			return new SyntaxError();
		}
		const found = !t ? 'the end' : `${describe[t.type]}${[T.Name, T.Keyword, T.Class].includes(t.type) ? ` '${this.textOf(t)}'` : ''}`;
		this.error(t, `Expected ${what}, but found ${found}`);
		return new SyntaxError();
	}

	// after a syntax error in the rule - or prolog - from the token at ruleStart: on from the next rule - after the next
	// '.', or at the next rule's mark or name, as when a rule has no '.'
	private recover(e: unknown, ruleStart: number) {
		if (!(e instanceof SyntaxError)) {
			throw e;
		}
		const nameAt = this.tokens[ruleStart]?.type === T.Mark ? ruleStart + 1 : ruleStart;
		while (this.peek()) {
			const t = this.peek()!;
			const startsRule = t.role === 'definition' || (t.type === T.Mark && this.peek(1)?.role === 'definition');
			if (startsRule && this.pos > nameAt) {
				return;
			}
			this.next();
			if (t.type === T.Period) {
				return;
			}
		}
	}

	private error(at: { start: number, end: number } | undefined, message: string, code?: IxmlProblemCode, name?: string) {
		this.problems.push({ ...this.at(at), message, severity: 'error', ...(code ? { code } : {}), ...(name ? { name } : {}) });
	}

	private warning(at: { start: number, end: number }, message: string, code?: IxmlProblemCode) {
		this.problems.push({ ...this.at(at), message, severity: 'warning', ...(code ? { code } : {}) });
	}

	// a problem's span - at the end, the last character
	private at(t: { start: number, end: number } | undefined) {
		return t ? { start: t.start, end: t.end } : { start: Math.max(0, this.text.trimEnd().length - 1), end: this.text.trimEnd().length };
	}
}
