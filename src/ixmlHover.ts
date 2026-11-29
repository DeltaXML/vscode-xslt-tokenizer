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
import * as fs from 'fs';
import { IxmlSerialization, IxmlTokenType } from './ixmlLexer';
import { IxmlAlt, IxmlFactor, IxmlGrammar, IxmlRule, IxmlTerm, ixmlClasses } from './ixmlParser';
import { IxmlNavigation } from './ixmlNavigation';

// how often a child is in an element: once, perhaps, any number of times, or at least once
type Occurrence = '' | '?' | '*' | '+';

// what a rule puts in the element that has it: attributes, child elements, and whether there's text - each in the
// order they're first found
export interface IxmlShape {
	attributes: Map<string, Occurrence>;
	children: Map<string, Occurrence>;
	text: boolean;
}

// hover over a rule's name in an Invisible XML grammar: the shape of the XML it's serialized as, by the marks - for an
// element, its attributes, children and text; for an attribute, the element it's on; for a hidden rule, what it puts in
// the element using it. Hidden rules are taken as their content, attributes' as attributes and elements' as children,
// with how often each is there: in a repeat, an option, or only some alternatives. A summary, as the alternatives may
// give different shapes
export class IxmlHover implements vscode.HoverProvider {

	public static activate(context: vscode.ExtensionContext) {
		IxmlHover.namesFile = vscode.Uri.joinPath(context.extensionUri, 'xslt-resources', 'ixml', 'unicode-chars.json').fsPath;
		context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'ixml' }, new IxmlHover()),
			vscode.languages.registerFoldingRangeProvider({ language: 'ixml' }, { provideFoldingRanges: (document) => IxmlHover.foldingRanges(document) }));
	}

	// a rule on more than one line, and a comment
	public static foldingRanges(document: vscode.TextDocument): vscode.FoldingRange[] {
		const grammar = IxmlNavigation.grammar(document);
		const ranges: vscode.FoldingRange[] = [];
		const add = (start: number, end: number, kind?: vscode.FoldingRangeKind) => {
			const first = document.positionAt(start).line;
			const last = document.positionAt(end).line;
			if (last > first) {
				ranges.push(new vscode.FoldingRange(first, last, kind));
			}
		};
		grammar.rules.forEach((rule) => add(rule.start, rule.end));
		grammar.tokens.filter((t) => t.type === IxmlTokenType.Comment).forEach((t) => add(t.start, t.end, vscode.FoldingRangeKind.Comment));
		return ranges.sort((a, b) => a.start - b.start);
	}

	// character names from the Unicode Character Database, for a selection of characters (see ThirdPartyNotices.txt),
	// by code point - read when first needed
	private static namesFile: string | undefined;
	private static names: { [codePoint: string]: string } | undefined;

	// the characters with names, by code point
	public static characterNamesData(): { [codePoint: string]: string } {
		IxmlHover.nameOf(0);
		return IxmlHover.names!;
	}

	public static nameOf(codePoint: number): string | undefined {
		if (!IxmlHover.names) {
			try {
				IxmlHover.names = IxmlHover.namesFile ? JSON.parse(fs.readFileSync(IxmlHover.namesFile, 'utf8')) : {};
			} catch {
				IxmlHover.names = {};
			}
		}
		return IxmlHover.names![String(codePoint)] ?? IxmlHover.characterNames[codePoint];
	}

	// the invisible and easily confused characters, by name - for when the names file hasn't one
	private static readonly characterNames: { [codePoint: number]: string } = {
		0x9: 'tab', 0xA: 'line feed', 0xD: 'carriage return', 0x20: 'space', 0x85: 'next line', 0xA0: 'no-break space', 0xAD: 'soft hyphen',
		0x2002: 'en space', 0x2003: 'em space', 0x2009: 'thin space', 0x200B: 'zero width space', 0x200C: 'zero width non-joiner', 0x200D: 'zero width joiner',
		0x2010: 'hyphen', 0x2011: 'non-breaking hyphen', 0x2013: 'en dash', 0x2014: 'em dash', 0x2018: 'left single quotation mark', 0x2019: 'right single quotation mark',
		0x201C: 'left double quotation mark', 0x201D: 'right double quotation mark', 0x2028: 'line separator', 0x2029: 'paragraph separator', 0x202F: 'narrow no-break space',
		0x2060: 'word joiner', 0x3000: 'ideographic space', 0xFEFF: 'zero width no-break space (byte order mark)', 0xFFFD: 'replacement character'
	};

	// an encoded character, e.g. #a0: the character, its code point and Unicode class - and its name, for some
	public static describeCharacter(hex: string): string | undefined {
		const codePoint = parseInt(hex.replace(/^#/, ''), 16);
		if (isNaN(codePoint) || codePoint > 0x10FFFF) {
			return undefined;
		}
		const code = `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
		if (codePoint >= 0xD800 && codePoint <= 0xDFFF) {
			return `${code} - a surrogate, not a character`;
		}
		const ch = String.fromCodePoint(codePoint);
		const category = Object.keys(ixmlClasses).filter((c) => c.length === 2 && c !== 'LC').find((c) => new RegExp(`^\\p{${c}}$`, 'u').test(ch));
		const name = IxmlHover.nameOf(codePoint);
		const visible = category && /^[LMNPS]/.test(category) ? ` \`${ch === '`' ? '` ` `' : ch}\`` : '';
		return `${code}${visible}${name ? ` - ${name}` : ''}${category ? ` - ${category}: ${ixmlClasses[category]}` : ''}`;
	}

	public provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
		const offset = document.offsetAt(position);
		const grammar = IxmlNavigation.grammar(document);
		// an encoded character or a set's class
		const other = grammar.tokens.find((t) => (t.type === IxmlTokenType.Hex || t.type === IxmlTokenType.Class) && t.start <= offset && offset <= t.end);
		if (other) {
			const value = document.getText().substring(other.start, other.end);
			const range = new vscode.Range(document.positionAt(other.start), document.positionAt(other.end));
			const description = other.type === IxmlTokenType.Hex ? IxmlHover.describeCharacter(value) : ixmlClasses[value] ? `Unicode class \`${value}\`: ${ixmlClasses[value]}` : undefined;
			return description ? new vscode.Hover(new vscode.MarkdownString(description), range) : undefined;
		}
		const token = grammar.tokens.find((t) => t.type === IxmlTokenType.Name && t.role && t.start <= offset && offset <= t.end);
		if (!token) {
			return undefined;
		}
		const text = document.getText();
		const tokens = grammar.tokens.filter((t) => t.type !== IxmlTokenType.Comment);
		// an alias: the name it renames; a name: its alias, if it's renamed here
		const index = tokens.indexOf(token);
		const nameToken = token.role === 'alias' ? tokens[index - 2] : token;
		const aliasToken = token.role === 'alias' ? token : tokens[index + 1]?.type === IxmlTokenType.Rename ? tokens[index + 2] : undefined;
		const name = text.substring(nameToken.start, nameToken.end);
		const rule = grammar.rules.find((r) => r.name === name);
		if (!rule) {
			return undefined;
		}
		const markdown = IxmlHover.describe(grammar, text, rule, nameToken.serialized ?? rule.serialized, aliasToken ? text.substring(aliasToken.start, aliasToken.end) : undefined);
		return new vscode.Hover(markdown, new vscode.Range(document.positionAt(token.start), document.positionAt(token.end)));
	}

	// the hover's text, for the rule serialized as here, and named as here
	public static describe(grammar: IxmlGrammar, text: string, rule: IxmlRule, serialized: IxmlSerialization, alias?: string): vscode.MarkdownString {
		const md = new vscode.MarkdownString();
		const outputName = alias ?? (rule.alias ? text.substring(rule.alias.start, rule.alias.end) : rule.name);
		if (rule.incomplete) {
			md.appendMarkdown(`Rule \`${rule.name}\` - its shape isn't known until its syntax error is fixed`);
			return md;
		}
		const shape = IxmlHover.shape(grammar, text, rule);
		if (serialized === 'element') {
			md.appendMarkdown(`Element \`${outputName}\`${outputName !== rule.name ? ` - rule \`${rule.name}\`` : ''}`);
			md.appendCodeblock(IxmlHover.element(outputName, shape), 'xml');
		} else if (serialized === 'attribute') {
			md.appendMarkdown(`Attribute \`${outputName}\` of the element using it - its value is the text it matches${shape.attributes.size > 0 || shape.children.size > 0 ? ', also that of its elements, without their names - and its attributes are dropped' : ''}`);
			md.appendCodeblock(`${outputName}="…"`, 'xml');
		} else {
			md.appendMarkdown(`Hidden \`${rule.name}\` - what it matches goes into the element using it`);
			const lines = IxmlHover.content(shape);
			md.appendCodeblock(lines.length > 0 ? lines.join('\n') : '(nothing)', 'xml');
		}
		if (serialized !== rule.serialized) {
			md.appendMarkdown(`\n\nHere by its mark - the rule is ${rule.serialized === 'attribute' ? 'an attribute' : rule.serialized === 'hidden' ? 'hidden' : 'an element'}`);
		}
		return md;
	}

	// an element with the shape, e.g. <date day="…" month="…"/>, or with its children and text on lines of their own
	private static element(name: string, shape: IxmlShape): string {
		const attributes = [...shape.attributes].map(([a, occurrence]) => ` ${a}="…"${occurrence === '?' ? '?' : ''}`).join('');
		if (shape.children.size === 0) {
			return shape.text ? `<${name}${attributes}>…</${name}>` : `<${name}${attributes}/>`;
		}
		return [`<${name}${attributes}>`, ...[...shape.children].map(([c, occurrence]) => `  <${c}/>${occurrence}`), ...(shape.text ? ['  …'] : []), `</${name}>`].join('\n');
	}

	// a hidden rule's content: its attributes, then children and text
	private static content(shape: IxmlShape): string[] {
		return [...[...shape.attributes].map(([a, occurrence]) => `${a}="…"${occurrence === '?' ? '?' : ''}`),
			...[...shape.children].map(([c, occurrence]) => `<${c}/>${occurrence}`), ...(shape.text ? ['…'] : [])];
	}

	// what a rule puts in the element that has it
	public static shape(grammar: IxmlGrammar, text: string, rule: IxmlRule, inlining = new Set<string>()): IxmlShape {
		inlining.add(rule.name);
		const shape = IxmlHover.alts(grammar, text, rule.alts, inlining);
		inlining.delete(rule.name);
		return shape;
	}

	private static empty(): IxmlShape {
		return { attributes: new Map(), children: new Map(), text: false };
	}

	// alternatives: what's in each - in only some, as if optional
	private static alts(grammar: IxmlGrammar, text: string, alts: IxmlAlt[], inlining: Set<string>): IxmlShape {
		const shapes = alts.map((alt) => IxmlHover.sequence(grammar, text, alt, inlining));
		const result = IxmlHover.empty();
		for (const shape of shapes) {
			result.text ||= shape.text;
			for (const key of ['attributes', 'children'] as const) {
				shape[key].forEach((occurrence, name) => {
					const inAll = shapes.every((s) => s[key].has(name));
					const merged = result[key].has(name) ? IxmlHover.either(result[key].get(name)!, occurrence) : occurrence;
					result[key].set(name, inAll ? merged : IxmlHover.optional(merged));
				});
			}
		}
		return result;
	}

	// terms one after another: a name more than once is there more than once
	private static sequence(grammar: IxmlGrammar, text: string, alt: IxmlAlt, inlining: Set<string>): IxmlShape {
		const result = IxmlHover.empty();
		for (const term of alt) {
			const shape = IxmlHover.term(grammar, text, term, inlining);
			result.text ||= shape.text;
			for (const key of ['attributes', 'children'] as const) {
				shape[key].forEach((occurrence, name) => {
					result[key].set(name, result[key].has(name) ? IxmlHover.both(result[key].get(name)!, occurrence) : occurrence);
				});
			}
		}
		return result;
	}

	private static term(grammar: IxmlGrammar, text: string, term: IxmlTerm, inlining: Set<string>): IxmlShape {
		const shape = IxmlHover.factor(grammar, text, term.factor, inlining);
		if (term.separator) {
			const separator = IxmlHover.factor(grammar, text, term.separator, inlining);
			// between repeats: as often as they are, less one
			shape.text ||= separator.text;
			for (const key of ['attributes', 'children'] as const) {
				separator[key].forEach((occurrence, name) => shape[key].set(name, shape[key].has(name) ? IxmlHover.both(shape[key].get(name)!, occurrence) : IxmlHover.repeated(occurrence, '*')));
			}
		}
		if (term.repeat) {
			const repeat = term.repeat === '**' ? '*' : term.repeat === '++' ? '+' : term.repeat;
			for (const key of ['attributes', 'children'] as const) {
				shape[key].forEach((occurrence, name) => shape[key].set(name, IxmlHover.repeated(occurrence, repeat)));
			}
		}
		return shape;
	}

	private static factor(grammar: IxmlGrammar, text: string, factor: IxmlFactor, inlining: Set<string>): IxmlShape {
		const shape = IxmlHover.empty();
		switch (factor.kind) {
			case 'nonterminal': {
				const name = text.substring(factor.name.start, factor.name.end);
				const outputName = factor.alias ? text.substring(factor.alias.start, factor.alias.end) : name;
				const rule = grammar.rules.find((r) => r.name === name);
				if (factor.serialized === 'element') {
					shape.children.set(rule?.alias && !factor.alias ? text.substring(rule.alias.start, rule.alias.end) : outputName, '');
				} else if (factor.serialized === 'attribute') {
					shape.attributes.set(rule?.alias && !factor.alias ? text.substring(rule.alias.start, rule.alias.end) : outputName, '');
				} else if (rule && !rule.incomplete && !inlining.has(name)) {
					return IxmlHover.shape(grammar, text, rule, inlining);
				}
				return shape;
			}
			case 'literal': case 'set':
				shape.text = !factor.mark || text[factor.mark.start] !== '-';
				return shape;
			case 'insertion':
				shape.text = true;
				return shape;
			case 'group':
				return IxmlHover.alts(grammar, text, factor.alts, inlining);
		}
	}

	// perhaps not there
	private static optional(o: Occurrence): Occurrence {
		return o === '' ? '?' : o === '+' ? '*' : o;
	}

	// there by one alternative or another
	private static either(a: Occurrence, b: Occurrence): Occurrence {
		if (a === b) {
			return a;
		}
		const many = a === '*' || a === '+' || b === '*' || b === '+';
		const maybe = a === '?' || a === '*' || b === '?' || b === '*';
		return many ? (maybe ? '*' : '+') : '?';
	}

	// there twice: at least once, if either is always there
	private static both(a: Occurrence, b: Occurrence): Occurrence {
		return a === '' || a === '+' || b === '' || b === '+' ? '+' : '*';
	}

	// within a repeat
	private static repeated(o: Occurrence, repeat: '?' | '*' | '+'): Occurrence {
		if (repeat === '?') {
			return IxmlHover.optional(o);
		}
		if (repeat === '*') {
			return '*';
		}
		return o === '' || o === '+' ? '+' : '*';
	}
}
