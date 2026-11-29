/**
 * Test suite for the Invisible XML parser (IxmlParser) and the problems it reports in .ixml files (IxmlDiagnostics):
 * syntax errors, with recovery at the next rule; checks of strings, hex characters, ranges and classes; and of the
 * rules - undefined, duplicate, unused, unmatchable, an attribute root. The errors are those CoffeeFilter (Saxon 13's
 * invisible-xml()) raises - often only as 'Failed to parse grammar' - and the warnings for grammars it runs
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { IxmlParser } from '../../src/ixmlParser';

// the problems as 'severity: text at the problem - message'
const problems = (text: string) => IxmlParser.parse(text).problems.map((p) => `${p.severity}: ${text.substring(p.start, p.end)} - ${p.message}`);

const dates = `dates: date++-#a.
date: day, -" ", month, -" ", year.
@day: digit, digit?.
@month: "January"; "February"; "March"; "April"; "May"; "June"; "July";
        "August"; "September"; "October"; "November"; "December".
@year: digit, digit, digit, digit.
-digit: ["0"-"9"].`;

suite('Invisible XML: parser and problems', () => {

	test('no problems: a grammar of dates; a prolog, comments, insertions, exclusions, groups, separators, renaming and empty alternatives', () => {
		assert.deepEqual(problems(dates), []);
		const grammar = IxmlParser.parse(dates);
		assert.deepEqual(grammar.rules.map((r) => `${r.name} ${r.serialized}`), ['dates element', 'date element', 'day attribute', 'month attribute', 'year attribute', 'digit hidden']);
		assert.deepEqual(problems(`ixml version "1.1". {a {nested} comment}
list: item**(-",", s), +#a; .
item>entry: ^~[",;" ; #a; L; Nd]+; -"(", list, -")"; .
-s: " "*.`), []);
	});

	test('syntax errors: what was expected and found - the next rules still checked', () => {
		assert.deepEqual(problems('a: b c.\nb: "x" ; d.\nc = "y".'), [
			'error: c - Expected \'.\' to end the rule \'a\', but found a name \'c\'',
			'error: d - No rule is named \'d\'']);
		assert.deepEqual(problems('a: (b.\nb: "x".'), ['error: . - Expected \')\', but found \'.\'']);
		assert.deepEqual(problems('a: b,.\nb: "x".'), ['error: . - Expected a name, string, hex character, set, insertion or \'(\', but found \'.\'']);
		assert.deepEqual(problems('a: b**.\nb: "x".'), ['error: . - Expected the separator after \'**\', but found \'.\'']);
		assert.deepEqual(problems('a: + b.\nb: "x".'), ['error: b - Expected a string or hex character to insert after \'+\', but found a name \'b\'']);
		assert.deepEqual(problems('a: "x" & "y".'), ['error: & - \'&\' isn\'t part of ixml\'s syntax - put it in a string: "&"']);
		assert.deepEqual(problems('a: #.'), ['error: # - \'#\' needs hex digits after it, e.g. #a for a line feed']);
		assert.deepEqual(problems(''), ['error:  - A grammar needs at least one rule']);
	});

	test('a rule without its \'.\': reported before the next rule, which is still read', () => {
		assert.deepEqual(problems('a: b\nb: "x".'), ['error: b - Expected \'.\' to end the rule \'a\' before the next rule, but found a name \'b\'']);
		assert.deepEqual(problems('a: b, c\n-c: "y".\nb: "x".'), ['error: - - Expected \'.\' to end the rule \'a\' before the next rule, but found a mark']);
	});

	test('strings and comments not ended', () => {
		assert.deepEqual(problems('a: "x.\nb: "y".'), [
			'error: "x. - The string has no closing quote - a string can\'t continue on the next line',
			'error: b - Expected \'.\' to end the rule \'a\' before the next rule, but found a name \'b\'',
			'warning: b - The rule \'b\' isn\'t used by the first rule, \'a\', or the rules it uses']);
		assert.deepEqual(problems('a: "x". {a {b}'), ['error: {a {b} - The comment has no closing \'}\' - comments nest, so each \'{\' needs a \'}\'']);
	});

	test('characters: an empty string, a hex character beyond Unicode or a surrogate, a range\'s ends, a class that isn\'t a Unicode category, a terminal as an attribute', () => {
		assert.deepEqual(problems('a: "", #110000, #d800, #10FFFF, [""; "ab"-"z"; "z"-"a"; Xx; LC; Cs], @"x".'), [
			'error: "" - A string can\'t be empty',
			'error: #110000 - #110000 is beyond Unicode\'s last character, #10FFFF',
			'error: #d800 - #d800 is a surrogate, not a character',
			'error: "" - A string can\'t be empty',
			'error: "ab" - A range\'s ends must each be one character',
			'error: "z"-"a" - The range is empty: "z" comes after "a"',
			'error: Xx - \'Xx\' isn\'t a Unicode character class - e.g. L (letters), Lu, Nd (digits), P, Zs',
			'error: @ - A terminal can\'t be an attribute: its mark may be \'^\' (kept) or \'-\' (hidden)']);
		assert.deepEqual(problems('a: [#30-#39; "a"-"f"], ~[]; [].'), ['warning: [] - An empty set matches no character']);
	});

	test('rules: undefined, defined twice, not used, unable to match, and an attribute root', () => {
		assert.deepEqual(problems('@a: b, c. b: "x". b: "y". d: a. e: e, "z".'), [
			'error: a - The first rule, \'a\', is the root: it\'s the document element, so can\'t be an attribute',
			'error: c - No rule is named \'c\'',
			'error: b - The rule \'b\' is already defined, on line 1',
			'warning: d - The rule \'d\' isn\'t used by the first rule, \'a\', or the rules it uses',
			'warning: e - The rule \'e\' isn\'t used by the first rule, \'a\', or the rules it uses',
			'warning: e - The rule \'e\' can\'t match any input: each alternative needs a rule that can\'t match, e.g. itself']);
		// a rule used only with a repeat that may be empty, or by itself in an option, can match
		assert.deepEqual(problems('a: b*, c. b: b, "x". c: "y"; c, "z".'), ['warning: b - The rule \'b\' can\'t match any input: each alternative needs a rule that can\'t match, e.g. itself']);
	});

	test('the prolog: an unknown version - and a rule named ixml without one', () => {
		assert.deepEqual(problems('ixml version "2.0". a: "x".'), ['warning: "2.0" - ixml version 2.0 isn\'t known: the versions are "1.0" and "1.1" - the result is marked ixml:state="version-mismatch"']);
		assert.deepEqual(problems('ixml version "1.0" a: "x".'), ['error: a - Expected \'.\' to end the prolog, but found a name \'a\'']);
		assert.deepEqual(problems('ixml: "x".'), []);
	});

	test('problems in an .ixml file - the unused rule faded', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-problems-'));
		const file = path.join(dir, 'dates.ixml');
		fs.writeFileSync(file, 'dates: date.\ndate: day.\nmonth: "May".');
		const document = await vscode.workspace.openTextDocument(file);
		let diagnostics: vscode.Diagnostic[] = [];
		for (let i = 0; i < 50 && diagnostics.length === 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
			diagnostics = vscode.languages.getDiagnostics(document.uri);
		}
		assert.deepEqual(diagnostics.map((d) => [d.range.start.line, d.range.start.character, d.severity, d.message, d.tags?.length ?? 0, d.source]), [
			[1, 6, vscode.DiagnosticSeverity.Error, 'No rule is named \'day\'', 0, 'dx.xslt-xpath'],
			[2, 0, vscode.DiagnosticSeverity.Warning, 'The rule \'month\' isn\'t used by the first rule, \'dates\', or the rules it uses', 1, 'dx.xslt-xpath']]);
	});
});
