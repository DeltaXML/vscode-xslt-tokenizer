/**
 * Test suite for the Invisible XML grammar builder (IxmlBuilder): the result pane's text - indented XML, a failure as
 * found and expected, ambiguity, errors - the failure as a problem in the sample, and, with a SaxonJ jar whose lib folder
 * has CoffeeFilter in XSPEC_SAXON_JAR (any edition), the builder parsing again as the sample changes
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { IxmlBuilder, IxmlParseResult } from '../../src/ixmlBuilder';
import { SaxonLib } from '../../src/saxonLib';
import { IxmlMapping, IxmlNode } from '../../src/ixmlMapping';

const failedTree = '<failed xmlns:ixml="http://invisiblexml.org/NS" ixml:state="failed"><line>2</line><column>4</column><pos>18</pos><unexpected>a</unexpected>' +
	'<permitted>\'r\', \'y\'</permitted><also-predicted>\'A\', \'D\'</also-predicted><could-be-next><in rule="month"><tokens>\'A\', \'D\'</tokens></in></could-be-next>' +
	'<unfinished><open rule="date" start="15" end="16"><input>3 </input></open><open rule="$1_x" start="15" end="15"><input>3</input></open></unfinished></failed>';

suite('Invisible XML: grammar builder', () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-builder-')));

	suiteTeardown(async () => {
		await vscode.workspace.getConfiguration('XSLT.tasks').update('saxonJar', undefined, vscode.ConfigurationTarget.Global);
	});

	test('the XML indented: a tag on each line where tags are next to each other - not within text, or a value with > or quotes', () => {
		assert.strictEqual(IxmlBuilder.indent('<dates><date day=\'12\' month=\'a>b\'/><date day="3"/></dates>'),
			'<dates>\n  <date day=\'12\' month=\'a>b\'/>\n  <date day="3"/>\n</dates>');
		assert.strictEqual(IxmlBuilder.indent('<expr><expr>1</expr>+<num>2</num></expr>'), '<expr>\n  <expr>1</expr>+<num>2</num>\n</expr>');
	});

	test('a failure: what was found, what was expected and the rule - from where the adapter found it failed, or CoffeeFilter\'s line and column', () => {
		const input = '12 March 2026\n3 Mai 1999';
		// CoffeeFilter's own: the 'a' - its permitted characters are for the 'i'
		assert.deepEqual(IxmlBuilder.failure({ tree: failedTree, line: 2, column: 4 }, input),
			{ message: 'Invisible XML: \'a\' isn\'t expected here - expected \'r\' or \'y\' (in month)', start: 17, end: 18, line: 1, column: 3 });
		// the adapter's: the 'i', from the start of the literal that failed
		assert.deepEqual(IxmlBuilder.failure({ tree: failedTree, failedAt: 18, terminalStart: 16, permittedHere: true, rules: ['date', 'month'] }, input),
			{ message: 'Invisible XML: \'i\' isn\'t expected here - expected \'r\' or \'y\' (in month)', start: 16, end: 19, line: 1, column: 4 });
		// permitted characters for another place: not given
		assert.strictEqual(IxmlBuilder.failure({ tree: failedTree, failedAt: 17, terminalStart: 16, permittedHere: false, rules: ['month'] }, '12 March 2026\n3 Mx').message,
			'Invisible XML: \'x\' isn\'t expected here (in month)');
		assert.strictEqual(IxmlBuilder.failure({ tree: failedTree, failedAt: 4, terminalStart: 2, rules: ['month'] }, '3 Ma').message,
			'Invisible XML: the input ended - expected \'r\' or \'y\' (in month)');
	});

	test('the result pane: parsed, ambiguous, failed, a grammar CoffeeFilter rejects, and no CoffeeFilter', () => {
		assert.strictEqual(IxmlBuilder.resultText({ constructed: true, succeeded: true, tree: '<a><b/></a>', parseMs: 2, grammarMs: 90 }, 'g.ixml', 's.txt'),
			'<!-- Invisible XML: s.txt parsed with g.ixml (2 ms, grammar 90 ms) -->\n<a>\n  <b/>\n</a>');
		assert.include(IxmlBuilder.resultText({ constructed: true, succeeded: true, tree: '<a/>', ambiguous: true, parses: 2, parseMs: 1 }, 'g.ixml', 's.txt'), 'ambiguous: 2 parses, one is shown');
		const failed: IxmlParseResult = { constructed: true, succeeded: false, tree: failedTree, line: 2, column: 4, parseMs: 1 };
		assert.match(IxmlBuilder.resultText(failed, 'g.ixml', 's.txt', '12 March 2026\n3 Mai 1999'), /^<!-- Invisible XML: s.txt doesn't match g.ixml: at line 2, column 4 - Invisible XML: 'a' isn't expected here/);
		assert.strictEqual(IxmlBuilder.resultText({ constructed: false, error: { message: 'Undefined symbol(s): ‘b’.' } }, 'g.ixml', 's.txt'),
			'<!-- Invisible XML: the grammar can\'t be used - Undefined symbol(s): ‘b’. -->\n');
		assert.include(IxmlBuilder.resultText({ error: { message: 'CoffeeFilter isn\'t on the classpath', noCoffeeFilter: true } }, 'g.ixml', 's.txt'), 'from Maven has no lib folder');
	});

	test('the failure in the sample: from the terminal\'s start to the character that failed - counted in characters, not UTF-16 units', async () => {
		const file = path.join(dir, 'failure.txt');
		fs.writeFileSync(file, '12 March 2026\n😀 Mai 1999');
		const sample = await vscode.workspace.openTextDocument(file);
		const [diagnostic] = IxmlBuilder.sampleDiagnostics(sample, { constructed: true, succeeded: false, tree: failedTree, failedAt: 18, terminalStart: 16, rules: ['month'] });
		// 'Mai': after '😀 ' - 3 UTF-16 units
		assert.deepEqual([diagnostic.range.start.line, diagnostic.range.start.character, diagnostic.range.end.character], [1, 3, 6]);
		assert.strictEqual(diagnostic.message, 'Invisible XML: \'i\' isn\'t expected here - expected \'r\' or \'y\' (in month)');
	});

	test('the builder: the sample parsed - again as it changes, with a failure in the sample - and a large sample only when saved', async function () {
		const jar = process.env.XSPEC_SAXON_JAR;
		if (!jar || !fs.existsSync(jar) || SaxonLib.jarsFor(jar).length === 0) {
			this.skip();
		}
		this.timeout(60000);
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		await vscode.workspace.getConfiguration('XSLT.tasks').update('saxonJar', jar, vscode.ConfigurationTarget.Global);
		const grammar = vscode.Uri.file(path.join(dir, 'dates.ixml'));
		const sample = vscode.Uri.file(path.join(dir, 'dates-sample.txt'));
		fs.writeFileSync(grammar.fsPath, 'dates: date++-#a.\ndate: day, -" ", month.\n@day: ["0"-"9"]+.\n@month: "March"; "May".');
		fs.writeFileSync(sample.fsPath, '12 March\n3 May');
		const waitFor = async (test: (result: string) => boolean) => {
			for (let i = 0; i < 400; i++) {
				const result = IxmlBuilder.resultFor(grammar);
				if (result && test(result)) {
					return result;
				}
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			return IxmlBuilder.resultFor(grammar) ?? '';
		};
		try {
			await vscode.commands.executeCommand(IxmlBuilder.openCommand, grammar, sample);
			assert.include(await waitFor((r) => r.includes('<dates>')), '<dates>\n  <date day=\'12\' month=\'March\'/>\n  <date day=\'3\' month=\'May\'/>\n</dates>');
			const resultEditor = vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === IxmlBuilder.scheme);
			assert.strictEqual(resultEditor?.document.languageId, 'xml');
			// a change to the sample: parsed again, and the failure shown in it
			const sampleDocument = await vscode.workspace.openTextDocument(sample);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(sample, sampleDocument.positionAt(sampleDocument.getText().length), '\n4 Mai');
			await vscode.workspace.applyEdit(edit);
			assert.include(await waitFor((r) => r.includes('doesn\'t match')), 'at line 3, column 5');
			const [problem] = vscode.languages.getDiagnostics(sample);
			assert.strictEqual(problem?.message, 'Invisible XML: \'i\' isn\'t expected here - expected \'r\' or \'y\' (in month)');
			assert.deepEqual([problem.range.start.line, problem.range.start.character, problem.range.end.character], [2, 2, 5]);
			// more than maxLiveLength characters: not parsed as it changes
			const large = new vscode.WorkspaceEdit();
			large.replace(sample, new vscode.Range(0, 0, sampleDocument.lineCount, 0), Array(600).fill('12 March').join('\n'));
			await vscode.workspace.applyEdit(large);
			assert.include(await waitFor((r) => r.includes('parsed only when')), 'the sample has 5399 characters');
			await sampleDocument.save();
			assert.include(await waitFor((r) => r.includes('parsed with')), 'dates-sample.txt parsed with dates.ixml');
		} finally {
			await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputText &&
				(tab.input.uri.fsPath.startsWith(dir) || tab.input.uri.scheme === IxmlBuilder.scheme)));
		}
	});
});

suite('Invisible XML: grammar builder mapping', () => {
	// for '12 March\n3 May' with dates: date++-#a. date: day, -" ", month>m. @day: ... @month: ...
	const input = '12 March\n3 May';
	const result = '<!-- header -->\n<dates>\n  <date day=\'12\' m=\'March\'/>\n  <date day=\'3\' m=\'May\'/>\n</dates>';
	const nodes: IxmlNode[] = [
		{ kind: 'element', name: 'dates', rule: 'dates', start: 0, end: 14 }, { kind: 'element', name: 'date', rule: 'date', start: 0, end: 8 },
		{ kind: 'attribute', name: 'day', rule: 'day', start: 0, end: 2 }, { kind: 'attribute', name: 'm', rule: 'month', start: 3, end: 8 },
		{ kind: 'element', name: 'date', rule: 'date', start: 9, end: 14 }, { kind: 'attribute', name: 'day', rule: 'day', start: 9, end: 10 },
		{ kind: 'attribute', name: 'm', rule: 'month', start: 11, end: 14 }];

	test('the result\'s elements and attributes paired with the adapter\'s nodes - and from either side, the innermost node with its path', () => {
		const mapping = IxmlMapping.map(nodes, input, result)!;
		assert.lengthOf(mapping, 7);
		// from the sample: 'March' is the first date's m attribute - the space between, the date element
		const march = IxmlMapping.atInput(mapping, input.indexOf('March') + 1)!;
		assert.strictEqual(IxmlMapping.path(march), 'dates › date › @m');
		assert.strictEqual(march.rule, 'month');
		assert.strictEqual(result.substring(march.resultStart, march.resultEnd), 'm=\'March\'');
		assert.strictEqual(IxmlMapping.path(IxmlMapping.atInput(mapping, 2)!), 'dates › date');
		// from the result: the second date's start tag, then its day attribute
		const secondDate = IxmlMapping.atResult(mapping, result.lastIndexOf('<date') + 2)!;
		assert.deepEqual([secondDate.name, input.substring(secondDate.inputStart, secondDate.inputEnd)], ['date', '3 May']);
		const day = IxmlMapping.atResult(mapping, result.lastIndexOf('day=') + 1)!;
		assert.deepEqual([day.rule, input.substring(day.inputStart, day.inputEnd)], ['day', '3']);
	});

	test('no mapping when the names don\'t match - e.g. another tree of an ambiguous parse; positions in characters, not UTF-16 units', () => {
		assert.isUndefined(IxmlMapping.map([{ ...nodes[0], name: 'other' }, ...nodes.slice(1)], input, result));
		const emoji = IxmlMapping.map([{ kind: 'element', name: 'a', rule: 'a', start: 0, end: 2 }, { kind: 'element', name: 'b', rule: 'b', start: 1, end: 2 }], '😀x', '<a>😀<b>x</b></a>')!;
		assert.deepEqual(emoji.map((n) => [n.inputStart, n.inputEnd]), [[0, 3], [2, 3]]);
	});

	test('the builder: the sample\'s node at the cursor, and an ambiguous parse as a warning in the sample', async function () {
		const jar = process.env.XSPEC_SAXON_JAR;
		if (!jar || !fs.existsSync(jar) || SaxonLib.jarsFor(jar).length === 0) {
			this.skip();
		}
		this.timeout(60000);
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		await vscode.workspace.getConfiguration('XSLT.tasks').update('saxonJar', jar, vscode.ConfigurationTarget.Global);
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-mapping-')));
		const grammar = vscode.Uri.file(path.join(dir, 'sum.ixml'));
		const sample = vscode.Uri.file(path.join(dir, 'sum.txt'));
		fs.writeFileSync(grammar.fsPath, 'expr: expr, "+", expr; num.\nnum: ["0"-"9"]+.');
		fs.writeFileSync(sample.fsPath, '1+22+3');
		try {
			await vscode.commands.executeCommand(IxmlBuilder.openCommand, grammar, sample);
			for (let i = 0; i < 400 && !IxmlBuilder.resultFor(grammar)?.includes('ambiguous'); i++) {
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			assert.include(IxmlBuilder.resultFor(grammar), 'ambiguous: 2 parses, one is shown');
			assert.strictEqual(IxmlBuilder.nodeAtSample(grammar, 2)?.rule, 'num');
			const warnings = vscode.languages.getDiagnostics(sample).filter((d) => d.severity === vscode.DiagnosticSeverity.Warning);
			assert.deepEqual(warnings.map((w) => [w.range.start.character, w.range.end.character, w.message]), [[0, 6, 'Invisible XML: ambiguous - \'expr\' matches this in 2 ways; the result shows one']]);
		} finally {
			await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputText &&
				(tab.input.uri.fsPath.startsWith(dir) || tab.input.uri.scheme === IxmlBuilder.scheme)));
		}
	});
});
