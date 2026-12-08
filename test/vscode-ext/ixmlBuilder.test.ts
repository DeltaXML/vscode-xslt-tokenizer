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
import { IxmlParser } from '../../src/ixmlParser';
import { IxmlReference } from '../../src/ixmlReference';
import * as cp from 'child_process';

const failedTree = '<failed xmlns:ixml="http://invisiblexml.org/NS" ixml:state="failed"><line>2</line><column>4</column><pos>18</pos><unexpected>a</unexpected>' +
	'<permitted>\'r\', \'y\'</permitted><also-predicted>\'A\', \'D\'</also-predicted><could-be-next><in rule="month"><tokens>\'A\', \'D\'</tokens></in></could-be-next>' +
	'<unfinished><open rule="date" start="15" end="16"><input>3 </input></open><open rule="$1_x" start="15" end="15"><input>3</input></open></unfinished></failed>';

// the builder's documents saved - so closing them doesn't ask - and closed, with any files in the folder, and the window
// back to one editor group
const closeBuilder = async (dir?: string) => {
	IxmlReference.closeQuietly();
	for (const document of vscode.workspace.textDocuments.filter((d) => d.uri.scheme === 'ixml-builder' && d.isDirty)) {
		await document.save();
	}
	await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputText &&
		((dir && tab.input.uri.fsPath.startsWith(dir)) || tab.input.uri.scheme === IxmlBuilder.scheme || tab.input.uri.scheme === 'ixml-builder')));
	await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{}] });
};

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

	test('the builder: the input - from a file - parsed, again as it changes, with a failure shown in it - a large input after a longer pause - laid out with the grammar above the input, the output beside them', async function () {
		const jar = process.env.XSPEC_SAXON_JAR;
		if (!jar || !fs.existsSync(jar) || SaxonLib.jarsFor(jar).length === 0) {
			this.skip();
		}
		this.timeout(60000);
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		await vscode.workspace.getConfiguration('XSLT.tasks').update('saxonJar', jar, vscode.ConfigurationTarget.Global);
		const grammar = vscode.Uri.file(path.join(dir, 'dates.ixml'));
		const sampleFile = vscode.Uri.file(path.join(dir, 'dates-sample.txt'));
		fs.writeFileSync(grammar.fsPath, 'dates: date++-#a.\ndate: day, -" ", month.\n@day: ["0"-"9"]+.\n@month: "March"; "May".');
		fs.writeFileSync(sampleFile.fsPath, '12 March\n3 May');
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
			await vscode.commands.executeCommand(IxmlBuilder.openCommand, grammar, sampleFile);
			assert.include(await waitFor((r) => r.includes('<dates>')), '<dates>\n  <date day=\'12\' month=\'March\'/>\n  <date day=\'3\' month=\'May\'/>\n</dates>');
			const input = IxmlBuilder.inputFor(grammar)!;
			assert.strictEqual(IxmlBuilder.label(input), '(ixml input) dates');
			// the layout: the grammar above the input, on the left, and the output above the syntax reference, on the right -
			// a webview's tab there a moment after it's made
			for (let i = 0; i < 100 && !vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => t.label === '(ixml reference)'); i++) {
				await new Promise((r) => setTimeout(r, 20));
			}
			const groups = vscode.window.tabGroups.all.map((g) => g.tabs.map((t) => t.label));
			assert.lengthOf(groups, 4);
			assert.include(groups[0], 'dates.ixml');
			assert.include(groups[1], '(ixml input) dates');
			assert.include(groups[2], '(ixml output) dates');
			assert.include(groups[3], '(ixml reference)');
			const resultEditor = vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === IxmlBuilder.scheme);
			assert.strictEqual(resultEditor?.document.languageId, 'xml');
			// a change to the input: parsed again, and the failure shown in it
			const inputDocument = await vscode.workspace.openTextDocument(input);
			const edit = new vscode.WorkspaceEdit();
			edit.insert(input, inputDocument.positionAt(inputDocument.getText().length), '\n4 Mai');
			await vscode.workspace.applyEdit(edit);
			assert.include(await waitFor((r) => r.includes('doesn\'t match')), 'at line 3, column 5');
			const [problem] = vscode.languages.getDiagnostics(input);
			assert.strictEqual(problem?.message, 'Invisible XML: \'i\' isn\'t expected here - expected \'r\' or \'y\' (in month)');
			assert.deepEqual([problem.range.start.line, problem.range.start.character, problem.range.end.character], [2, 2, 5]);
			// the input saved for it, so closing it doesn't ask
			for (let i = 0; i < 40 && inputDocument.isDirty; i++) {
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
			assert.isFalse(inputDocument.isDirty, 'saved by the builder');
			// more than maxLiveLength characters: parsed after a longer pause
			const large = new vscode.WorkspaceEdit();
			large.replace(input, new vscode.Range(0, 0, inputDocument.lineCount, 0), Array(600).fill('12 March').join('\n'));
			await vscode.workspace.applyEdit(large);
			assert.include(await waitFor((r) => r.includes('parsed with')), '(ixml input) dates parsed with dates.ixml');
		} finally {
			await closeBuilder(dir);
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

	test('the builder: the input\'s node at the cursor, and an ambiguous parse as a warning in the input', async function () {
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
			const warnings = vscode.languages.getDiagnostics(IxmlBuilder.inputFor(grammar)!).filter((d) => d.severity === vscode.DiagnosticSeverity.Warning);
			// at the + that the two ways differ on, with the rule in the grammar
			assert.deepEqual(warnings.map((w) => [w.range.start.character, w.range.end.character, w.message]),
				[[1, 2, 'Invisible XML: ambiguous - \'+\' can be matched by \'expr\' matching \'1+22\' or by \'expr\' matching \'1+22+3\'; the output shows one']]);
			assert.deepEqual(warnings[0].relatedInformation?.map((r) => [r.location.uri.fsPath, r.location.range.start.character, r.message]), [[grammar.fsPath, 12, '\'expr\': "+" can match \'+\'']]);
		} finally {
			await closeBuilder(dir);
		}
	});
});

suite('Invisible XML: highlighting between the input, output and grammar', () => {
	test('the cursor in the input: the attribute or element made from it highlighted in the output - all of it - and its rule in the grammar; in the output: the input it came from', async function () {
		const jar = process.env.XSPEC_SAXON_JAR;
		if (!jar || !fs.existsSync(jar) || SaxonLib.jarsFor(jar).length === 0) {
			this.skip();
		}
		this.timeout(60000);
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		await vscode.workspace.getConfiguration('XSLT.tasks').update('saxonJar', jar, vscode.ConfigurationTarget.Global);
		try {
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, 'dates');
			const grammar = vscode.Uri.from({ scheme: 'ixml-builder', path: '/example-dates/(ixml) dates' });
			for (let i = 0; i < 200 && !IxmlBuilder.resultFor(grammar)?.includes('<dates>'); i++) {
				await new Promise((r) => setTimeout(r, 50));
			}
			const input = IxmlBuilder.inputFor(grammar)!;
			const inputEditor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === input.toString())!;
			const output = vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === IxmlBuilder.scheme)!;
			// the output's editor updated
			for (let i = 0; i < 100 && !output.document.getText().includes('<dates>'); i++) {
				await new Promise((r) => setTimeout(r, 20));
			}
			// what's highlighted in each editor, once the cursor's moved - in the input, the grammar and the output
			const highlights = async (editor: vscode.TextEditor, offset: number) => {
				IxmlBuilder.highlighted.clear();
				editor.selection = new vscode.Selection(editor.document.positionAt(offset), editor.document.positionAt(offset));
				for (let i = 0; i < 50 && IxmlBuilder.highlighted.size === 0; i++) {
					await new Promise((r) => setTimeout(r, 20));
				}
				const of = (uri: vscode.Uri) => IxmlBuilder.highlighted.get(uri.toString());
				return [of(input), of(grammar), of(output.document.uri)];
			};
			const text = output.document.getText();
			assert.deepEqual(await highlights(inputEditor, 4), [['March'], ['month'], ['month=\'March\'']]);
			assert.deepEqual(await highlights(output, text.indexOf('<date', text.indexOf('<date ') + 1) + 2),
				[['3 May 1999'], ['date'], ['<date day=\'3\' month=\'May\' year=\'1999\'/>']]);
			const dates = await highlights(output, text.indexOf('<dates>') + 2);
			assert.deepEqual(dates[2], ['<dates>', '</dates>']);
		} finally {
			await closeBuilder();
		}
	});
});

suite('Invisible XML: syntax reference', () => {
	const labels = () => vscode.window.tabGroups.all.map((g) => g.tabs.map((t) => t.label));
	// a webview's tab is there a moment after it's made
	const referenceShown = async () => {
		for (let i = 0; i < 100 && !labels().flat().includes('(ixml reference)'); i++) {
			await new Promise((r) => setTimeout(r, 20));
		}
	};

	test('beside the output when the builder opens - closed, not shown again until Show Syntax Reference; its page from the theme', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		try {
			await IxmlReference.want();
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, 'dates');
			await referenceShown();
			assert.lengthOf(labels(), 4);
			assert.include(labels()[3], '(ixml reference)');
			assert.isTrue(IxmlReference.isOpen);
			// its panel disposed, as when the window closes or reloads - the tab kept - is not the user closing it
			IxmlReference.closeQuietly();
			await new Promise((r) => setTimeout(r, 100));
			assert.isTrue(IxmlReference.wanted, 'still wanted after its panel was disposed');
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, 'dates');
			await referenceShown();
			// closed by the user - its tab closed: the builder opens without it
			await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview));
			for (let i = 0; i < 50 && IxmlReference.wanted; i++) {
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.isFalse(IxmlReference.wanted);
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, 'dates');
			assert.lengthOf(labels(), 3);
			assert.isFalse(labels().flat().includes('(ixml reference)'));
			// shown again, in the builder's layout
			await vscode.commands.executeCommand(IxmlReference.showCommand);
			await referenceShown();
			assert.isTrue(IxmlReference.wanted);
			assert.lengthOf(labels(), 4);
			assert.include(labels()[3], '(ixml reference)');
			const html = IxmlReference.html();
			assert.include(html, 'Invisible XML syntax');
			assert.include(html, 'Content-Security-Policy');
			assert.include(html, 'var(--vscode-editor-font-family)');
		} finally {
			await closeBuilder();
			await IxmlReference.want();
		}
	});
});

suite('Invisible XML: builder commands from an editor\'s title bar', () => {
	test('Open Grammar Builder with the arguments a title bar button gives - the editor\'s resource, and an object for its group', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-title-')));
		const grammar = vscode.Uri.file(path.join(dir, 'title.ixml'));
		fs.writeFileSync(grammar.fsPath, 'title: "x".\n');
		try {
			await vscode.commands.executeCommand(IxmlBuilder.openCommand, grammar, { groupId: 1 });
			assert.isDefined(IxmlBuilder.inputFor(grammar), 'the builder opened, not an error for the group object');
			assert.include(vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label)), '(ixml input) title');
			// the input's title bar button: the input replaced by a file's text - here the file given, as if chosen
			const file = vscode.Uri.file(path.join(dir, 'title-input.txt'));
			fs.writeFileSync(file.fsPath, 'x');
			const input = IxmlBuilder.inputFor(grammar)!;
			await vscode.commands.executeCommand(IxmlBuilder.chooseSampleCommand, input, file);
			const inputDocument = await vscode.workspace.openTextDocument(input);
			for (let i = 0; i < 50 && inputDocument.getText() !== 'x'; i++) {
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.strictEqual(inputDocument.getText(), 'x');
		} finally {
			await closeBuilder(dir);
		}
	});
});

suite('Invisible XML: where an ambiguous parse differs', () => {
	test('the characters the two ways give to different rules - here a line end, to newline or url - with each rule\'s terminal that can match it, in the grammar', async () => {
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-ambiguity-')));
		fs.writeFileSync(path.join(dir, 'urls.ixml'), 'urls: url++newline, newline?.\n-newline: -#d?, -#a.\nurl: ~[#a; #d]+, -#a?.\n');
		fs.writeFileSync(path.join(dir, 'urls.txt'), 'https://a.com/x\nhttp://b.org/\n');
		const grammar = await vscode.workspace.openTextDocument(path.join(dir, 'urls.ixml'));
		const sample = await vscode.workspace.openTextDocument(path.join(dir, 'urls.txt'));
		const result: IxmlParseResult = { constructed: true, succeeded: true, ambiguous: true, parses: 2, ambiguities: [{ rule: 'urls', start: 0, end: 30, ways: ['a', 'b'],
			differs: { start: 29, end: 30, owners: [{ rule: 'newline', start: 29, end: 30 }, { rule: 'url', start: 16, end: 30 }] } }] };
		const [warning] = IxmlBuilder.ambiguityDiagnostics(sample, result, grammar);
		assert.strictEqual(warning.message, 'Invisible XML: ambiguous - the line end can be matched by \'newline\' or by \'url\'; the output shows one');
		assert.deepEqual([warning.range.start.line, warning.range.start.character, warning.range.end.line, warning.range.end.character], [1, 13, 2, 0]);
		assert.deepEqual(warning.relatedInformation?.map((r) => [r.location.range.start.line, r.location.range.start.character, r.message]),
			[[1, 17, '\'newline\': #a can match the line end'], [2, 18, '\'url\': #a can match the line end']]);
		// no differing characters: the whole span, as before
		const [plain] = IxmlBuilder.ambiguityDiagnostics(sample, { ...result, ambiguities: [{ rule: 'urls', start: 0, end: 30, ways: ['a', 'b'] }] }, grammar);
		assert.strictEqual(plain.message, 'Invisible XML: ambiguous - \'urls\' matches this in 2 ways; the output shows one');
	});
});

suite('Invisible XML: example grammars', () => {
	const examples = path.join(__dirname, '..', '..', '..', 'xslt-resources', 'ixml', 'examples');

	test('each example: a grammar and a sample - with no problems', () => {
		assert.lengthOf(IxmlBuilder.examples, 8);
		for (const example of IxmlBuilder.examples) {
			const grammar = fs.readFileSync(IxmlBuilder.exampleGrammar(examples, example), 'utf8');
			assert.isTrue(fs.existsSync(path.join(examples, `${example.name}.txt`)), `${example.name}.txt`);
			assert.deepEqual(IxmlParser.parse(grammar).problems.map((p) => p.message), [], example.name);
		}
	});

	test('each example\'s sample parses with its grammar - not ambiguously - with CoffeeFilter, from a SaxonJ jar\'s lib folder in XSPEC_SAXON_JAR', function () {
		const jar = process.env.XSPEC_SAXON_JAR;
		if (!jar || !fs.existsSync(jar) || SaxonLib.jarsFor(jar).length === 0) {
			this.skip();
		}
		this.timeout(60000);
		const adapter = path.join(__dirname, '..', '..', '..', 'xslt-resources', 'xslt-debugger', 'xslt-debugger.jar');
		const requests = IxmlBuilder.examples.map((e) => JSON.stringify({ grammar: fs.readFileSync(IxmlBuilder.exampleGrammar(examples, e), 'utf8'),
			input: fs.readFileSync(path.join(examples, `${e.name}.txt`), 'utf8') })).join('\n') + '\n';
		const run = cp.spawnSync('java', ['-cp', [adapter, ...SaxonLib.classPath(jar)].join(path.delimiter), IxmlBuilder.mainClass, '--server'], { input: requests, encoding: 'utf8' });
		const results = run.stdout.trim().split('\n').map((line) => JSON.parse(line) as IxmlParseResult);
		assert.lengthOf(results, IxmlBuilder.examples.length, run.stderr);
		results.forEach((r, i) => assert.deepEqual([IxmlBuilder.examples[i].name, r.succeeded, r.ambiguous], [IxmlBuilder.examples[i].name, true, false], r.tree ?? r.error?.message));
		// the phone numbers: only the digits
		assert.include(results[IxmlBuilder.examples.findIndex((e) => e.name === 'phone')].tree, 'national=\'02079460958\'');
		// xdoc-md: a tag continued on the next line, and a quoted field name without its quotes
		const note = results[IxmlBuilder.examples.findIndex((e) => e.name === 'xdoc-md')].tree;
		assert.include(note, '<param name=\'strict\'>whether to reject a date<line>without a year - continued on the next line</line></param>');
		assert.include(note, '<field name=\'day of month\'>');
	});

	test('New Grammar from Example: the grammar and input as the builder\'s own documents - one already there kept - and Save Grammar As: a file, with the same input', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-examples-')));
		const grammar = vscode.Uri.from({ scheme: 'ixml-builder', path: '/example-csv/(ixml) csv' });
		try {
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, 'csv');
			const grammarDocument = await vscode.workspace.openTextDocument(grammar);
			assert.strictEqual(grammarDocument.languageId, 'ixml');
			const input = IxmlBuilder.inputFor(grammar)!;
			assert.strictEqual(IxmlBuilder.label(input), '(ixml input) csv');
			const labels = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label));
			assert.includeMembers(labels, ['(ixml) csv', '(ixml input) csv', '(ixml output) csv']);
			// changed, then opened again: kept
			await vscode.workspace.fs.writeFile(input, Buffer.from('a,b\n'));
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, 'csv');
			const inputDocument = await vscode.workspace.openTextDocument(input);
			// the open document updated from the file a moment later
			for (let i = 0; i < 50 && inputDocument.getText() !== 'a,b\n'; i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
			assert.strictEqual(inputDocument.getText(), 'a,b\n');
			// saved as a file: the builder opened on it, with the same input - the builder's grammar closed
			const file = vscode.Uri.file(path.join(dir, 'my-csv.ixml'));
			await vscode.commands.executeCommand(IxmlBuilder.saveGrammarCommand, grammar, file);
			assert.strictEqual(fs.readFileSync(file.fsPath, 'utf8'), grammarDocument.getText());
			assert.strictEqual((await vscode.workspace.openTextDocument(IxmlBuilder.inputFor(file)!)).getText(), 'a,b\n');
			const after = vscode.window.tabGroups.all.flatMap((g) => g.tabs.map((t) => t.label));
			assert.include(after, 'my-csv.ixml');
			assert.notInclude(after, '(ixml) csv');
		} finally {
			await closeBuilder(dir);
		}
	});

	test('a new grammar: one to change, with no problems, as the builder\'s own - with an empty input, the result saying how to start', async () => {
		assert.deepEqual(IxmlParser.parse(IxmlBuilder.starterGrammar).problems, []);
		try {
			await vscode.commands.executeCommand(IxmlBuilder.exampleCommand, IxmlBuilder.emptyGrammar, 'test grammar');
			const grammar = vscode.Uri.from({ scheme: 'ixml-builder', path: '/new-test_grammar/(ixml) test grammar' });
			assert.strictEqual((await vscode.workspace.openTextDocument(grammar)).getText(), IxmlBuilder.starterGrammar);
			for (let i = 0; i < 100 && !IxmlBuilder.resultFor(grammar)?.includes('empty'); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
			assert.strictEqual(IxmlBuilder.resultFor(grammar),
				'<!-- Invisible XML: the input is empty - type some in (ixml input) test grammar, or start from an example: Invisible XML: New Grammar from Example... -->\n');
		} finally {
			await closeBuilder();
		}
	});

	test('in an ixml editor\'s title bar: the builder - for the builder\'s own grammar, Save Grammar As - and in its More Actions menu, the examples and loading the input', () => {
		const manifest = vscode.extensions.getExtension('deltaxml.xslt-xpath')!.packageJSON;
		const title = (manifest.contributes.menus['editor/title'] as { command: string; when: string; group: string }[]).filter((m) => m.when.includes('resourceLangId == ixml'));
		assert.deepEqual(title.map((m) => [m.command, m.group]), [[IxmlBuilder.openCommand, 'navigation'], [IxmlBuilder.saveGrammarCommand, 'navigation'],
			[IxmlReference.showCommand, 'navigation@9'], [IxmlBuilder.exampleCommand, '1_ixml@1'], [IxmlBuilder.chooseSampleCommand, '1_ixml@2']]);
		// the extension started for the builder's documents, e.g. restored with the window after a reload - and for the
		// syntax reference's webview
		assert.includeMembers(manifest.activationEvents, ['onFileSystem:ixml-builder', 'onWebviewPanel:ixmlReference']);
		// in the input's title bar: loading the input from a file - for (ixml input) editors only
		const input = (manifest.contributes.menus['editor/title'] as { command: string; when: string; group: string }[]).find((m) => m.command === IxmlBuilder.chooseSampleCommand && m.group === 'navigation@1');
		assert.isDefined(input);
		const pattern = /resourceFilename =~ \/(.*)\/$/.exec(input!.when)![1];
		assert.isTrue(new RegExp(pattern).test('(ixml input) dates'));
		assert.isFalse(new RegExp(pattern).test('(ixml) dates'));
	});

});
