/**
 * Test suite for the Invisible XML lexer (IxmlLexer) and the semantic highlighting of .ixml files from its tokens
 * (IxmlSemanticTokens): the spec's grammar for ixml itself, and the cases where a character's meaning depends on where
 * it is - '-' as a mark or a range, '+' as an insertion or a repeat, '.' in a name or ending a rule
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { IxmlLexer, IxmlTokenType as T } from '../../src/ixmlLexer';
import { IxmlSemanticTokens } from '../../src/ixmlSemanticTokens';
import { IxmlParser } from '../../src/ixmlParser';

// the tokens as [type, text, role?]
const lex = (text: string) => IxmlLexer.tokenize(text).map((t) => {
	const token: (string | undefined)[] = [T[t.type], text.substring(t.start, t.end)];
	if (t.role) {
		token.push(t.role);
	}
	if (t.unterminated) {
		token.push('unterminated');
	}
	return token;
});

// the grammar of ixml in ixml, from the ixml 1.0 specification
const ixmlGrammar = `{ The grammar of ixml }
         ixml: s, prolog?, rule++RS, s.

          -s: (whitespace; comment)*. {Optional spacing}
         -RS: (whitespace; comment)+. {Required spacing}
 -whitespace: -[Zs]; tab; lf; cr.
        -tab: -#9.
         -lf: -#a.
         -cr: -#d.
     comment: -"{", (cchar; comment)*, -"}".
      -cchar: ~["{}"].

      prolog: version, s.
     version: -"ixml", RS, -"version", RS, string, s, -'.' .

        rule: (mark, s)?, name, s, -["=:"], s, -alts, -".".
       @mark: ["@^-"].
        alts: alt++(-[";|"], s).
         alt: term**(-",", s).
       -term: factor;
              option;
              repeat0;
              repeat1.
     -factor: terminal;
              nonterminal;
              insertion;
              -"(", s, alts, -")", s.
     repeat0: factor, (-"*", s; -"**", s, sep).
     repeat1: factor, (-"+", s; -"++", s, sep).
      option: factor, -"?", s.
         sep: factor.
 nonterminal: (mark, s)?, name, s.

   -terminal: literal;
              charset.
     literal: quoted;
              encoded.
     -quoted: (tmark, s)?, string, s.

       @name: namestart, namefollower*.
  -namestart: ["_"; L].
-namefollower: namestart; ["-.·‿⁀"; Nd; Mn].

      @tmark: ["^-"].
      @string: -'"', dstring, -'"';
              -"'", sstring, -"'".
     -dstring: dchar+.
     -sstring: schar+.
        dchar: ~['"'; #a; #d];
              '"', -'"'. {all characters except line breaks; quotes must be doubled}
        schar: ~["'"; #a; #d];
              "'", -"'". {all characters except line breaks; quotes must be doubled}
    -encoded: (tmark, s)?, -"#", hex, s.
        @hex: ["0"-"9"; "a"-"f"; "A"-"F"]+.

    -charset: inclusion;
              exclusion.
   inclusion: (tmark, s)?,          set.
   exclusion: (tmark, s)?, -"~", s, set.
        -set: -"[", s,  (member, s)**(-[";|"], s), -"]", s.
      member: string;
              -"#", hex;
              range;
              class.
      -range: from, s, -"-", s, to.
       @from: character.
         @to: character.
  -character: -'"', dchar, -'"';
              -"'", schar, -"'";
              "#", hex.
      -class: code.
       @code: capital, letter?.
    -capital: ["A"-"Z"].
     -letter: ["a"-"z"].
   insertion: -"+", s, (string; -"#", hex), s.
`;

suite('Invisible XML: lexer and semantic highlighting', () => {

	test('the spec\'s grammar for ixml: every character in a token or whitespace - no Unknown - and each rule defined once', () => {
		const tokens = IxmlLexer.tokenize(ixmlGrammar);
		assert.deepEqual(tokens.filter((t) => t.type === T.Unknown).map((t) => ixmlGrammar.substring(t.start, t.end)), []);
		// what isn't in a token is whitespace
		let covered = '';
		let pos = 0;
		for (const t of tokens) {
			covered += ixmlGrammar.substring(pos, t.start);
			pos = t.end;
		}
		covered += ixmlGrammar.substring(pos);
		assert.match(covered, /^\s*$/);
		const defined = tokens.filter((t) => t.role === 'definition').map((t) => ixmlGrammar.substring(t.start, t.end));
		assert.include(defined, 'ixml');
		assert.include(defined, 'namefollower');
		assert.lengthOf(defined, 50);
		assert.strictEqual(new Set(defined).size, defined.length);
		// every reference is to a rule defined
		const referenced = tokens.filter((t) => t.role === 'reference').map((t) => ixmlGrammar.substring(t.start, t.end));
		assert.deepEqual(referenced.filter((name) => !defined.includes(name)), []);
		// and the parser finds no problems in it
		assert.deepEqual(IxmlParser.parse(ixmlGrammar).problems, []);
	});

	test('a rule: a mark, its name defined, references, strings, a set with a class, a range and a hex character - the rule\'s final period not in a name', () => {
		assert.deepEqual(lex('-digit: ["0"-"9"; Nd; #661], b.'), [
			['Mark', '-'], ['Name', 'digit', 'definition'], ['Define', ':'],
			['OpenSet', '['], ['String', '"0"'], ['Range', '-'], ['String', '"9"'], ['Alternative', ';'], ['Class', 'Nd'], ['Alternative', ';'], ['Hex', '#661'], ['CloseSet', ']'],
			['Comma', ','], ['Name', 'b', 'reference'], ['Period', '.']]);
	});

	test('names with periods and hyphens: the period ends the rule only before whitespace, a comment or the end', () => {
		assert.deepEqual(lex('a.b: c-d.e.\nf:g.{c}'), [
			['Name', 'a.b', 'definition'], ['Define', ':'], ['Name', 'c-d.e', 'reference'], ['Period', '.'],
			['Name', 'f', 'definition'], ['Define', ':'], ['Name', 'g', 'reference'], ['Period', '.'], ['Comment', '{c}']]);
	});

	test('+ as an insertion before a string or hex character, and as a repeat after a factor - ++ and ** with a separator', () => {
		assert.deepEqual(lex('a: +"x", b+, c++",", (d)*, e**#2c, +#a.').map((t) => t.slice(0, 2)), [
			['Name', 'a'], ['Define', ':'], ['Insertion', '+'], ['String', '"x"'], ['Comma', ','],
			['Name', 'b'], ['Repeat', '+'], ['Comma', ','], ['Name', 'c'], ['Repeat', '++'], ['String', '","'], ['Comma', ','],
			['OpenParen', '('], ['Name', 'd'], ['CloseParen', ')'], ['Repeat', '*'], ['Comma', ','],
			['Name', 'e'], ['Repeat', '**'], ['Hex', '#2c'], ['Comma', ','], ['Insertion', '+'], ['Hex', '#a'], ['Period', '.']]);
	});

	test('marks, exclusion and option: @ ^ - before nonterminals and terminals, ~ before a set', () => {
		assert.deepEqual(lex('^a = @b, -"x", ^~["y"], c?.').map((t) => t.slice(0, 2)), [
			['Mark', '^'], ['Name', 'a'], ['Define', '='], ['Mark', '@'], ['Name', 'b'], ['Comma', ','], ['Mark', '-'], ['String', '"x"'], ['Comma', ','],
			['Mark', '^'], ['Exclusion', '~'], ['OpenSet', '['], ['String', '"y"'], ['CloseSet', ']'], ['Comma', ','], ['Name', 'c'], ['Repeat', '?'], ['Period', '.']]);
	});

	test('the prolog\'s keywords - but not a rule named ixml', () => {
		assert.deepEqual(lex('ixml version "1.1".\nixml: a.').map((t) => t.slice(0, 3)), [
			['Keyword', 'ixml'], ['Keyword', 'version'], ['String', '"1.1"'], ['Period', '.'],
			['Name', 'ixml', 'definition'], ['Define', ':'], ['Name', 'a', 'reference'], ['Period', '.']]);
		assert.deepEqual(lex('ixml: version.').map((t) => t.slice(0, 3)), [['Name', 'ixml', 'definition'], ['Define', ':'], ['Name', 'version', 'reference'], ['Period', '.']]);
	});

	test('ixml 1.1 renaming: name>alias, in a rule\'s definition and a nonterminal', () => {
		assert.deepEqual(lex('date>when: day>d, month.'), [
			['Name', 'date', 'definition'], ['Rename', '>'], ['Name', 'when', 'alias'], ['Define', ':'],
			['Name', 'day', 'reference'], ['Rename', '>'], ['Name', 'd', 'alias'], ['Comma', ','], ['Name', 'month', 'reference'], ['Period', '.']]);
	});

	test('attribute names: @ on the rule, or on the nonterminal - which overrides the rule\'s mark - and an alias as its name', () => {
		const text = '-a: @b, b, ^b, c>d, -c. @b: "x". c: @e>f. e: "y".';
		const serialized = IxmlLexer.tokenize(text).filter((t) => t.role).map((t) => `${text.substring(t.start, t.end)} ${t.role} ${t.serialized}`);
		assert.deepEqual(serialized, [
			'a definition hidden', 'b reference attribute', 'b reference attribute', 'b reference element', 'c reference element', 'd alias element', 'c reference hidden',
			'b definition attribute', 'c definition element', 'e reference attribute', 'f alias attribute', 'e definition element']);
	});

	test('strings with doubled quotes; nested comments, across lines; not ended - a string at its line\'s end, a comment at the text\'s end - the next rule\'s name still defined', () => {
		assert.deepEqual(lex('a: "say ""hi""", \'it\'\'s\' {a {nested}\ncomment}.'), [
			['Name', 'a', 'definition'], ['Define', ':'], ['String', '"say ""hi"""'], ['Comma', ','], ['String', '\'it\'\'s\''], ['Comment', '{a {nested}\ncomment}'], ['Period', '.']]);
		assert.deepEqual(lex('a: "open\nb: c. {open'), [
			['Name', 'a', 'definition'], ['Define', ':'], ['String', '"open', 'unterminated'],
			['Name', 'b', 'definition'], ['Define', ':'], ['Name', 'c', 'reference'], ['Period', '.'], ['Comment', '{open', 'unterminated']]);
	});

	test('characters the grammar doesn\'t allow: Unknown - and # without hex digits', () => {
		assert.deepEqual(lex('a: b & c, #.').map((t) => t.slice(0, 2)), [
			['Name', 'a'], ['Define', ':'], ['Name', 'b'], ['Unknown', '&'], ['Name', 'c'], ['Comma', ','], ['Unknown', '#'], ['Period', '.']]);
	});

	test('semantic tokens of an .ixml file: VS Code\'s standard types - a comment across lines as a token on each', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-'));
		const file = path.join(dir, 'date.ixml');
		fs.writeFileSync(file, '{a\ncomment} date: day, -" ", +"x", [L]+, s.\n@day: #30. -s: " ".');
		const document = await vscode.workspace.openTextDocument(file);
		assert.strictEqual(document.languageId, 'ixml');
		const tokens = await vscode.commands.executeCommand<vscode.SemanticTokens>('vscode.provideDocumentSemanticTokens', document.uri);
		const legend = await vscode.commands.executeCommand<vscode.SemanticTokensLegend>('vscode.provideDocumentSemanticTokensLegend', document.uri);
		assert.deepEqual(legend.tokenTypes, IxmlSemanticTokens.legend.tokenTypes);
		// decoded: [line, character, text, type, declaration?]
		const decoded: (string | number | boolean)[][] = [];
		let line = 0;
		let character = 0;
		for (let i = 0; i < tokens.data.length; i += 5) {
			const [deltaLine, deltaStart, length, type, modifiers] = tokens.data.slice(i, i + 5);
			line += deltaLine;
			character = deltaLine === 0 ? character + deltaStart : deltaStart;
			decoded.push([line, character, document.lineAt(line).text.substr(character, length), legend.tokenTypes[type], modifiers === 1]);
		}
		assert.deepEqual(decoded, [
			[0, 0, '{a', 'comment', false], [1, 0, 'comment}', 'comment', false],
			[1, 9, 'date', 'function', true], [1, 15, 'day', 'property', false], [1, 20, '-', 'keyword', false], [1, 21, '" "', 'string', false],
			[1, 26, '+', 'keyword', false], [1, 27, '"x"', 'string', false], [1, 33, 'L', 'enumMember', false], [1, 35, '+', 'operator', false], [1, 38, 's', 'type', false],
			[2, 0, '@', 'keyword', false], [2, 1, 'day', 'property', true], [2, 6, '#30', 'number', false], [2, 11, '-', 'keyword', false], [2, 12, 's', 'type', true], [2, 15, '" "', 'string', false]]);
	});
});
