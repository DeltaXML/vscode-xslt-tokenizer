/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */

// the tokens of an Invisible XML grammar (https://invisiblexml.org/1.0/ - and 1.1's renaming, name>alias) - for its
// semantic highlighting and for the parser that checks it. Every character is in a token, or is whitespace: what the
// grammar doesn't allow is an Unknown token, and a string or comment not ended runs to its line's end or the text's
// end, marked unterminated - so a grammar being typed is still tokenized
export enum IxmlTokenType {
	// a nonterminal's name - its role says where it is
	Name,
	// 'ixml' and 'version' in the prolog: ixml version "1.0".
	Keyword,
	// a quoted string: "abc" or 'abc' - a quote doubled within it is one quote
	String,
	// an encoded character: #a0
	Hex,
	// a Unicode character class in a set, e.g. L or Nd
	Class,
	// before a rule or nonterminal: @ (attribute), ^ (element), - (hidden) - before a terminal, ^ or -
	Mark,
	// + before a string or encoded character: inserted in the result
	Insertion,
	// ~ before a set: any character not in it
	Exclusion,
	// after a factor: ? * + ** ++
	Repeat,
	// - between a range's characters in a set: "a"-"z"
	Range,
	// > between a name and its alias (ixml 1.1)
	Rename,
	// : or = after a rule's name
	Define,
	// ; or | between alternatives - or between a set's members
	Alternative,
	// , between terms
	Comma,
	// . ending a rule - or the prolog
	Period,
	OpenParen,
	CloseParen,
	OpenSet,
	CloseSet,
	// { ... } - comments nest
	Comment,
	// a character the grammar doesn't allow here
	Unknown
}

export type IxmlNameRole = 'definition' | 'reference' | 'alias';
export type IxmlSerialization = 'element' | 'attribute' | 'hidden';

const marks: { [mark: string]: IxmlSerialization } = { '^': 'element', '@': 'attribute', '-': 'hidden' };

export interface IxmlToken {
	type: IxmlTokenType;
	// offsets in the text: start inclusive, end exclusive
	start: number;
	end: number;
	// for a Name: a rule's name where it's defined, a nonterminal's where it's used, or the alias it's renamed to
	role?: IxmlNameRole;
	// for a Name: how the nonterminal is serialized here - by its own mark, or else its rule's, or else as an element.
	// For an alias, that of the name it renames
	serialized?: IxmlSerialization;
	// for a String or Comment: not ended
	unterminated?: boolean;
}

const nameStart = /[_\p{L}]/u;
const nameFollower = /[-_.·‿⁀\p{L}\p{Nd}\p{Mn}]/u;
const whitespace = /[\p{Zs}\t\n\r]/u;
const hexDigit = /[0-9a-fA-F]/;

// the token types that end a factor: a repeat after them is a repeat, not an insertion
const factorEnds = new Set([IxmlTokenType.Name, IxmlTokenType.String, IxmlTokenType.Hex, IxmlTokenType.CloseParen, IxmlTokenType.CloseSet]);

export class IxmlLexer {

	// the text's tokens, in order - not whitespace
	public static tokenize(text: string): IxmlToken[] {
		const tokens: IxmlToken[] = [];
		let pos = 0;
		let inSet = false;
		// the last token that isn't a comment
		let previous: IxmlToken | undefined;
		const push = (token: IxmlToken) => {
			tokens.push(token);
			if (token.type !== IxmlTokenType.Comment) {
				previous = token;
			}
		};
		while (pos < text.length) {
			const start = pos;
			const ch = String.fromCodePoint(text.codePointAt(pos)!);
			if (whitespace.test(ch)) {
				pos += ch.length;
				continue;
			}
			if (ch === '{') {
				const end = IxmlLexer.commentEnd(text, pos);
				push({ type: IxmlTokenType.Comment, start, end: end.end, ...(end.unterminated ? { unterminated: true } : {}) });
				pos = end.end;
				continue;
			}
			if (ch === '"' || ch === '\'') {
				const end = IxmlLexer.stringEnd(text, pos);
				push({ type: IxmlTokenType.String, start, end: end.end, ...(end.unterminated ? { unterminated: true } : {}) });
				pos = end.end;
				continue;
			}
			if (ch === '#') {
				pos++;
				while (pos < text.length && hexDigit.test(text[pos])) {
					pos++;
				}
				// '#' alone is Unknown: the parser reports it
				push({ type: pos > start + 1 ? IxmlTokenType.Hex : IxmlTokenType.Unknown, start, end: pos });
				continue;
			}
			if (nameStart.test(ch)) {
				pos = IxmlLexer.nameEnd(text, pos);
				push({ type: inSet ? IxmlTokenType.Class : IxmlTokenType.Name, start, end: pos });
				continue;
			}
			const single = (type: IxmlTokenType, length = 1) => {
				pos += length;
				push({ type, start, end: pos });
			};
			switch (ch) {
				case '[':
					inSet = true;
					single(IxmlTokenType.OpenSet);
					break;
				case ']':
					inSet = false;
					single(IxmlTokenType.CloseSet);
					break;
				case '(': single(IxmlTokenType.OpenParen); break;
				case ')': single(IxmlTokenType.CloseParen); break;
				case ':': case '=': single(IxmlTokenType.Define); break;
				case ';': case '|': single(IxmlTokenType.Alternative); break;
				case ',': single(IxmlTokenType.Comma); break;
				case '.':
					// a set not ended, e.g. while it's typed, ends with the rule
					inSet = false;
					single(IxmlTokenType.Period);
					break;
				case '@': case '^': single(IxmlTokenType.Mark); break;
				case '~': single(IxmlTokenType.Exclusion); break;
				case '>': single(IxmlTokenType.Rename); break;
				case '?': single(IxmlTokenType.Repeat); break;
				case '-':
					// in a set, between a range's characters; otherwise a mark
					single(inSet ? IxmlTokenType.Range : IxmlTokenType.Mark);
					break;
				case '*':
					single(IxmlTokenType.Repeat, text[pos + 1] === '*' ? 2 : 1);
					break;
				case '+':
					// after a factor, a repeat: + or ++; otherwise an insertion
					if (previous && factorEnds.has(previous.type)) {
						single(IxmlTokenType.Repeat, text[pos + 1] === '+' ? 2 : 1);
					} else {
						single(IxmlTokenType.Insertion);
					}
					break;
				default:
					pos += ch.length;
					push({ type: IxmlTokenType.Unknown, start, end: pos });
			}
		}
		IxmlLexer.classify(tokens, text);
		return tokens;
	}

	// a name's end: its followers - but not a final '.' before whitespace, a comment or the end, which ends the rule, as
	// rules are separated by whitespace or comments: in 'a: b.' the name is 'b'; in 'a: b.c.' it's 'b.c'
	private static nameEnd(text: string, pos: number): number {
		pos += String.fromCodePoint(text.codePointAt(pos)!).length;
		while (pos < text.length) {
			const ch = String.fromCodePoint(text.codePointAt(pos)!);
			if (!nameFollower.test(ch)) {
				break;
			}
			pos += ch.length;
		}
		if (text[pos - 1] === '.') {
			const next = pos < text.length ? String.fromCodePoint(text.codePointAt(pos)!) : '';
			if (next === '' || next === '{' || whitespace.test(next)) {
				pos--;
			}
		}
		return pos;
	}

	// a string's end: after its closing quote - a doubled quote is part of it. Not ended by its line's end: it stops there
	private static stringEnd(text: string, pos: number): { end: number, unterminated?: boolean } {
		const quote = text[pos++];
		while (pos < text.length) {
			const ch = text[pos];
			if (ch === quote) {
				if (text[pos + 1] === quote) {
					pos += 2;
					continue;
				}
				return { end: pos + 1 };
			}
			if (ch === '\n' || ch === '\r') {
				break;
			}
			pos++;
		}
		return { end: pos, unterminated: true };
	}

	// a comment's end: after the '}' matching its '{' - or, not ended, the text's end
	private static commentEnd(text: string, pos: number): { end: number, unterminated?: boolean } {
		let depth = 0;
		while (pos < text.length) {
			const ch = text[pos++];
			if (ch === '{') {
				depth++;
			} else if (ch === '}' && --depth === 0) {
				return { end: pos };
			}
		}
		return { end: pos, unterminated: true };
	}

	// the names' roles - a rule's name where it's defined: a name followed by an optional alias and ':' or '=', which
	// are only after a rule's name - also when the rule before has no '.', e.g. while it's typed - and the prolog's
	// keywords: 'ixml' and 'version' at the start, before a string
	private static classify(tokens: IxmlToken[], text: string) {
		const significant = tokens.filter((t) => t.type !== IxmlTokenType.Comment);
		const word = (t: IxmlToken | undefined, value: string) => t?.type === IxmlTokenType.Name && text.substring(t.start, t.end) === value;
		let i = 0;
		if (word(significant[0], 'ixml') && word(significant[1], 'version') && significant[2]?.type !== IxmlTokenType.Define) {
			significant[0].type = significant[1].type = IxmlTokenType.Keyword;
			i = 2;
		}
		for (; i < significant.length; i++) {
			const t = significant[i];
			if (t.type !== IxmlTokenType.Name) {
				continue;
			}
			const before = significant[i - 1];
			if (before?.type === IxmlTokenType.Rename) {
				t.role = 'alias';
				continue;
			}
			const after = significant[i + 1]?.type === IxmlTokenType.Rename && significant[i + 2]?.type === IxmlTokenType.Name ? significant[i + 3] : significant[i + 1];
			t.role = after?.type === IxmlTokenType.Define ? 'definition' : 'reference';
			if (before?.type === IxmlTokenType.Mark) {
				t.serialized = marks[text[before.start]];
			}
		}
		// how each is serialized: a name without a mark as its rule is - the first rule with its name - or as an element;
		// an alias as the name it renames
		const ruleSerialization = new Map<string, IxmlSerialization>();
		significant.filter((t) => t.role === 'definition').forEach((t) => {
			const name = text.substring(t.start, t.end);
			if (!ruleSerialization.has(name)) {
				ruleSerialization.set(name, t.serialized ?? 'element');
			}
		});
		significant.forEach((t, index) => {
			if (t.role === 'reference' || t.role === 'definition') {
				t.serialized ??= ruleSerialization.get(text.substring(t.start, t.end)) ?? 'element';
			} else if (t.role === 'alias') {
				t.serialized = significant[index - 2]?.serialized ?? 'element';
			}
		});
	}
}
