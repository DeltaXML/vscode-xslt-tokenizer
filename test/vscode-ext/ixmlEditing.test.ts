/**
 * Test suite for editing Invisible XML grammars (IxmlEditing): what's completed where - rules, classes, aliases, new
 * rules and the prolog - quick fixes for IxmlParser's problems, and refactorings of a rule's mark and output name
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { IxmlParser } from '../../src/ixmlParser';
import { IxmlEditing } from '../../src/ixmlEditing';

// the completion context at the '|' in the text
const contextAt = (marked: string) => {
	const offset = marked.indexOf('|');
	const text = marked.replace('|', '');
	const c = IxmlEditing.context(IxmlParser.parse(text), text, offset);
	return `${c.kind} '${text.substring(c.start, c.end)}'${c.prolog ? ' prolog' : ''}${c.renamed ? ` renamed ${c.renamed}` : ''}`;
};

suite('Invisible XML: editing', () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-editing-')));
	let count = 0;
	// a grammar in a file of its own
	const open = async (text: string) => {
		const file = path.join(dir, `g${++count}.ixml`);
		fs.writeFileSync(file, text);
		return vscode.workspace.openTextDocument(file);
	};
	const actions = async (document: vscode.TextDocument, at: string, kind?: vscode.CodeActionKind) => {
		const start = document.positionAt(document.getText().indexOf(at) + 1);
		// this extension's: those with edits - not, e.g., an AI assistant's Fix and Explain
		return (await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri, new vscode.Range(start, start), kind?.value))
			.filter((a) => a.edit !== undefined);
	};
	const apply = async (document: vscode.TextDocument, action: vscode.CodeAction | undefined) => {
		assert.isDefined(action, 'the action');
		await vscode.workspace.applyEdit(action!.edit!);
		const text = document.getText();
		// saved: a document left with unsaved changes stops a later test that closes all editors, with a save prompt
		await document.save();
		return text;
	};
	const problems = async (document: vscode.TextDocument) => {
		for (let i = 0; i < 50 && vscode.languages.getDiagnostics(document.uri).length === 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	};

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
	});

	suiteTeardown(async () => {
		await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs)
			.filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.fsPath.startsWith(dir)));
	});

	test('what\'s completed where: rules in a rule\'s body, classes in a set, an alias after \'>\', a new rule at a rule\'s start - the prolog first', () => {
		assert.strictEqual(contextAt('|'), 'newRule \'\' prolog');
		assert.strictEqual(contextAt('{a comment} |'), 'newRule \'\' prolog');
		assert.strictEqual(contextAt('a: b. |'), 'newRule \'\'');
		assert.strictEqual(contextAt('a: b. -|'), 'newRule \'\'');
		assert.strictEqual(contextAt('a: |'), 'rule \'\'');
		assert.strictEqual(contextAt('a: da|y.'), 'rule \'day\'');
		assert.strictEqual(contextAt('a: b, @|'), 'rule \'\'');
		assert.strictEqual(contextAt('a: (b; |'), 'rule \'\'');
		assert.strictEqual(contextAt('a: b**|'), 'rule \'\'');
		assert.strictEqual(contextAt('a: b>|'), 'alias \'\' renamed b');
		assert.strictEqual(contextAt('a: [|'), 'class \'\'');
		assert.strictEqual(contextAt('a: ["x"; N|'), 'class \'N\'');
		assert.strictEqual(contextAt('a: ["x" |'), 'none \'\'');
		assert.strictEqual(contextAt('a: "x|"'), 'none \'\'');
		assert.strictEqual(contextAt('a: {b|}'), 'none \'\'');
		assert.strictEqual(contextAt('a: b |'), 'none \'\'');
	});

	test('completion: rules - not yet used first - with their kind; classes with what they are; the names a rule uses but nobody defines', async () => {
		const document = await open('dates: date+.\ndate: day.\n@day: digit+.\n-digit: ["0"-"9"].\n@month: "May".\n');
		const at = async (offset: number) => (await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(offset))).items;
		const rules = await at(document.getText().indexOf('day.'));
		const sorted = [...rules].sort((a, b) => (a.sortText ?? '') < (b.sortText ?? '') ? -1 : 1);
		assert.deepEqual(sorted.map((i) => `${i.label} ${vscode.CompletionItemKind[i.kind!]}`), ['dates Function', 'month Property', 'date Function', 'day Property', 'digit Struct']);
		const classes = await at(document.getText().indexOf('"0"'));
		assert.includeMembers(classes.map((i) => (i.label as vscode.CompletionItemLabel).label), ['Nd', 'Lu', 'Zs', 'LC']);
		assert.strictEqual(classes.find((i) => (i.label as vscode.CompletionItemLabel).label === 'Nd')?.detail, 'Unicode class Nd: decimal digit');
		const undefinedUse = await open('dates: date+, year.\ndate: "x".\n');
		const newRules = (await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', undefinedUse.uri, undefinedUse.positionAt(undefinedUse.getText().length))).items;
		assert.deepEqual(newRules.map((i) => [i.label, (i.insertText as vscode.SnippetString).value]), [['year', 'year: $0.']]);
		const empty = await open('');
		const prolog = (await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', empty.uri, new vscode.Position(0, 0))).items;
		assert.deepEqual(prolog.map((i) => i.label), ['ixml version']);
	});

	test('quick fixes: create an undefined rule after the one using it, or change to the closest name; the closest class', async () => {
		const document = await open('dates: date, yeer.\nyear: "y".\ndate: [Ndd].\n');
		await problems(document);
		const fixes = await actions(document, 'yeer', vscode.CodeActionKind.QuickFix);
		assert.deepEqual(fixes.map((f) => f.title), ['Create rule \'yeer\'', 'Change to \'year\'']);
		assert.strictEqual(await apply(document, fixes[0]), 'dates: date, yeer.\nyeer: .\nyear: "y".\ndate: [Ndd].\n');
		const classFixes = await actions(document, 'Ndd', vscode.CodeActionKind.QuickFix);
		assert.strictEqual(classFixes[0]?.title, 'Change to \'Nd\' (decimal digit)');
	});

	test('quick fixes: the root\'s @ removed; a terminal\'s @ hidden; the version for renaming; an unused rule removed', async () => {
		const root = await open('@a: "x".\n');
		await problems(root);
		assert.strictEqual(await apply(root, (await actions(root, 'a:', vscode.CodeActionKind.QuickFix))[0]), 'a: "x".\n');
		const terminal = await open('a: @"x".\n');
		await problems(terminal);
		assert.strictEqual(await apply(terminal, (await actions(terminal, '@"', vscode.CodeActionKind.QuickFix)).find((f) => f.isPreferred)), 'a: -"x".\n');
		const version = await open('ixml version "1.0".\na: b>c.\nb: "x".\n');
		await problems(version);
		assert.strictEqual(await apply(version, (await actions(version, '>c', vscode.CodeActionKind.QuickFix))[0]), 'ixml version "1.1".\na: b>c.\nb: "x".\n');
		const unused = await open('a: "x".\nb: "y".\nc: "z".\n');
		await problems(unused);
		const removeB = (await actions(unused, '\nb', vscode.CodeActionKind.QuickFix)).find((f) => f.title === 'Remove rule \'b\'');
		assert.strictEqual(await apply(unused, removeB), 'a: "x".\nc: "z".\n');
	});

	test('refactoring a rule\'s name: its mark everywhere or here, and its name in the output - a 1.0 grammar made 1.1', async () => {
		const document = await open('ixml version "1.0".\ndate: day, -" ", month.\n@day: ["0"-"9"]+.\nmonth: "May".\n');
		const titles = async (at: string) => (await actions(document, at, vscode.CodeActionKind.RefactorRewrite)).map((a) => a.title);
		assert.deepEqual(await titles('@day:'), ['Make \'day\' an element everywhere (no mark)', 'Make \'day\' hidden everywhere (-)', 'Rename \'day\' in the output everywhere (day>…) - and make the grammar ixml 1.1']);
		assert.deepEqual(await titles(' day,'), ['Make \'day\' an element here (^)', 'Make \'day\' an attribute here (@)', 'Make \'day\' hidden here (-)', 'Rename \'day\' in the output here (day>…) - and make the grammar ixml 1.1']);
		const hideDay = (await actions(document, ' day,', vscode.CodeActionKind.RefactorRewrite)).find((a) => a.title.startsWith('Make \'day\' hidden here'));
		assert.strictEqual(await apply(document, hideDay), 'ixml version "1.0".\ndate: -day, -" ", month.\n@day: ["0"-"9"]+.\nmonth: "May".\n');
		const rename = (await actions(document, ' month.', vscode.CodeActionKind.RefactorRewrite)).find((a) => a.title.startsWith('Rename'));
		assert.strictEqual(await apply(document, rename), 'ixml version "1.1".\ndate: -day, -" ", month>month.\n@day: ["0"-"9"]+.\nmonth: "May".\n');
		assert.include(await titles(' month>'), 'Remove the output name \'month\' here');
		assert.include(await titles('-day,'), 'Remove the mark here: \'day\' as its rule is (an attribute)');
	});

	test('the closest names: within a third of the length, or 1 - by case too for classes', () => {
		assert.deepEqual(IxmlEditing.closest('yeer', ['year', 'yearly', 'day']), ['year']);
		assert.deepEqual(IxmlEditing.closest('nd', ['Nd', 'N', 'Nl'], true), ['Nd', 'N', 'Nl']);
		assert.deepEqual(IxmlEditing.closest('month', ['day']), []);
	});
});

suite('Invisible XML: escapes in strings, and typing in strings and comments', () => {
	const fixed = (text: string) => {
		const grammar = IxmlParser.parse(text);
		const problem = grammar.problems.find((p) => p.code === 'string-escape');
		assert.isDefined(problem, `a string-escape problem in ${text}`);
		const r = IxmlEditing.withoutEscapes(grammar, text, problem!.start)!;
		return text.substring(0, r.start) + r.text + text.substring(problem!.end);
	};

	test('a string with \\n, \\r or \\t: information - ixml strings have no escapes', () => {
		const [problem] = IxmlParser.parse('a: "x\\ny".').problems;
		assert.deepEqual([problem.severity, problem.code, problem.message],
			['information', 'string-escape', 'ixml strings have no escapes: "\\n" is a backslash and \'n\' - for a line feed, use #a']);
		assert.deepEqual(IxmlParser.parse('a: "x\\\\y", "C:\\\\path".').problems.filter((p) => p.code === 'string-escape').length, 0);
	});

	test('the quick fix: the string split around encoded characters - with its mark or insertion on each part, in brackets when it isn\'t a term of its own, and in a set as members', () => {
		assert.strictEqual(fixed('a: "x\\ny".'), 'a: "x", #a, "y".');
		assert.strictEqual(fixed('a: b, "\\t", c.'), 'a: b, #9, c.');
		assert.strictEqual(fixed('a: "x\\r\\ny"+.'), 'a: ("x", #d, #a, "y")+.');
		assert.strictEqual(fixed('a: -"x\\ny".'), 'a: -"x", -#a, -"y".');
		assert.strictEqual(fixed('a: +"x\\ny".'), 'a: +"x", +#a, +"y".');
		assert.strictEqual(fixed('a: ["a\\nb"; "c"].'), 'a: ["ab"; #a; "c"].');
		assert.strictEqual(fixed('a: \'say \'\'x\'\'\\n\'.'), 'a: \'say \'\'x\'\'\', #a.');
	});

	test('typing: in a comment or string, quotes and brackets aren\'t closed - VS Code knows where they are from the grammar', async function () {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-typing-')));
		const file = path.join(dir, 'typing.ixml');
		const original = 'a: "x  y". { don  }\n';
		fs.writeFileSync(file, original);
		const document = await vscode.workspace.openTextDocument(file);
		// typed into this editor - shown again before each key, as another suite may have made another active. The type
		// command types where the keyboard focus is: only when VS Code's window has it, and this editor is active - or
		// the keys could go to another widget, e.g. while the tests run in a window behind others
		const typeAt = async (offset: number, text: string) => {
			const editor = await vscode.window.showTextDocument(document, { preview: false });
			if (!vscode.window.state.focused || vscode.window.activeTextEditor?.document !== document) {
				throw new Error('not focused');
			}
			editor.selection = new vscode.Selection(document.positionAt(offset), document.positionAt(offset));
			await vscode.commands.executeCommand('type', { text });
		};
		const reset = async () => {
			const edit = new vscode.WorkspaceEdit();
			edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), original);
			await vscode.workspace.applyEdit(edit);
		};
		try {
			// the grammar's tokens may come a moment after the document opens, or changes - so, under load, tried again
			let typed = '';
			for (let attempt = 0; attempt < 20; attempt++) {
				await reset();
				await new Promise((resolve) => setTimeout(resolve, 100));
				try {
					await typeAt(document.getText().indexOf('don') + 3, '\'');
					await typeAt(document.getText().indexOf('x ') + 2, '(');
				} catch {
					this.skip();
				}
				typed = document.getText();
				if (typed === 'a: "x ( y". { don\'  }\n') {
					break;
				}
			}
			if (typed === original) {
				// the keys went elsewhere
				this.skip();
			}
			assert.strictEqual(typed, 'a: "x ( y". { don\'  }\n');
			// outside them, closed as usual
			await typeAt(document.getText().length - 1, ' (');
			assert.strictEqual(document.getText(), 'a: "x ( y". { don\'  } ()\n');
		} finally {
			// this test's editor only, unchanged - so closing it doesn't ask to save
			await reset();
			await document.save();
			await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs)
				.filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.fsPath === file));
		}
	});
});

suite('Invisible XML: encoded character completion', () => {
	const range = new vscode.Range(0, 0, 0, 0);
	const labels = (items: vscode.CompletionItem[]) => items.map((i) => (i.label as vscode.CompletionItemLabel).label);

	test('where: after \'#\' where a terminal can go - as a term, an insertion, in a set or a range - not after a factor, or in a string or comment', () => {
		assert.strictEqual(contextAt('a: #|'), 'hex \'#\'');
		assert.strictEqual(contextAt('a: b, #li|'), 'hex \'#li\'');
		assert.strictEqual(contextAt('a: +#|'), 'hex \'#\'');
		assert.strictEqual(contextAt('a: [#3|'), 'hex \'#3\'');
		assert.strictEqual(contextAt('a: ["0"-#3|'), 'hex \'#3\'');
		assert.strictEqual(contextAt('a: -#|'), 'hex \'#\'');
		assert.strictEqual(contextAt('a: b #|'), 'none \'\'');
		assert.strictEqual(contextAt('a: "x#|"'), 'none \'\'');
		assert.strictEqual(contextAt('a: { #| }'), 'none \'\'');
	});

	test('the items: the common characters for \'#\'; for a hex code, that one first and selected; for a name, the characters named so', () => {
		const common = IxmlEditing.characterItems('', range);
		assert.lengthOf(common, IxmlEditing.commonCharacters.length);
		assert.deepEqual(labels(common).slice(0, 5), ['#9', '#a', '#d', '#20', '#a0']);
		assert.strictEqual((common[1].label as vscode.CompletionItemLabel).description, 'line feed');
		assert.strictEqual(common[1].insertText, '#a');
		const hex = IxmlEditing.characterItems('a', range);
		assert.deepEqual([labels(hex)[0], hex[0].preselect], ['#a', true]);
		assert.include(labels(hex), '#a0');
		const lineFeed = IxmlEditing.characterItems('line', range);
		assert.strictEqual(labels(lineFeed)[0], '#a');
		const arrows = IxmlEditing.characterItems('arrow', range);
		assert.isAtMost(arrows.length, IxmlEditing.maxCharacterItems);
		assert.isTrue(arrows.every((i) => /arrow/.test((i.label as vscode.CompletionItemLabel).description ?? '')), 'each named with arrow');
		const degree = IxmlEditing.characterItems('degree', range);
		assert.deepEqual([labels(degree)[0], (degree[0].label as vscode.CompletionItemLabel).description], ['#b0', '°  degree sign']);
	});

	test('completion in a grammar: typing \'#\' offers them - and searches again as a name is typed', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-chars-')));
		const file = path.join(dir, 'chars.ixml');
		fs.writeFileSync(file, 'a: b, #deg.\nb: "x".\n');
		const document = await vscode.workspace.openTextDocument(file);
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(document.getText().indexOf('.')), '#');
		assert.isTrue(list.isIncomplete);
		assert.strictEqual(labels(list.items)[0], '#b0');
		assert.strictEqual(list.items[0].range && (list.items[0].range as vscode.Range).start.character, 6);
	});
});
