/**
 * Test suite for typing in 'Find Nodes with XPath's query file, where an expression indented under another runs on its
 * results: Enter keeps an expression's indentation - its first line's is the chain's, not the formatter's - and the
 * lines of an expression are indented from its first line's indentation.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { XPathConfiguration } from '../../src/languageConfigurations';
import { XMLDocumentFormattingProvider } from '../../src/xmlDocumentFormattingProvider';

const spaces: vscode.FormattingOptions = { tabSize: 2, insertSpaces: true };
const token = () => new vscode.CancellationTokenSource().token;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'xpath-query-typing-'));
let fileCount = 0;

// in a folder of its own: a file already open isn't read again
async function openQueries(lines: string[], fileName = 'queries.xpath') {
	const fileFolder = path.join(folder, String(++fileCount));
	fs.mkdirSync(fileFolder);
	const file = path.join(fileFolder, fileName);
	fs.writeFileSync(file, lines.join('\n'));
	const document = await vscode.workspace.openTextDocument(file);
	return document.languageId === 'xpath' ? document : vscode.languages.setTextDocumentLanguage(document, 'xpath');
}

async function apply(document: vscode.TextDocument, edits: vscode.TextEdit[]) {
	const edit = new vscode.WorkspaceEdit();
	edit.set(document.uri, edits);
	await vscode.workspace.applyEdit(edit);
}

suite('Find Nodes: typing indented expressions', () => {
	suiteTeardown(async () => {
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		await vscode.workspace.saveAll(false);
	});

	const provider = new XMLDocumentFormattingProvider(XPathConfiguration.configuration);

	// Enter at the end of the last line: the new line as VS Code gives it - empty, or indented - then on-type formatting
	async function enter(lines: string[], autoIndent: string) {
		const document = await openQueries([...lines, autoIndent]);
		await apply(document, provider.provideOnTypeFormattingEdits(document, new vscode.Position(lines.length, autoIndent.length), '\n', spaces, token()));
		return document.getText().split('\n');
	}

	test("Enter keeps an indented expression's indentation, and the new line continues it", async () => {
		for (const autoIndent of ['', '  ', '    ']) {
			assert.deepEqual(await enter(['//order', '', '  item[@qty > 1]'], autoIndent), ['//order', '', '  item[@qty > 1]', '  '], JSON.stringify(autoIndent));
			// within a bracket: indented further, from the expression's indentation
			assert.deepEqual(await enter(['//order', '', '  item['], autoIndent), ['//order', '', '  item[', '    '], JSON.stringify(autoIndent));
		}
	});

	test("Enter after a blank line - a new expression's start: the indentation VS Code gives is kept", async () => {
		for (const autoIndent of ['', '  ']) {
			assert.deepEqual(await enter(['//order', '', '  item', ''], autoIndent), ['//order', '', '  item', '', autoIndent], JSON.stringify(autoIndent));
		}
	});

	test('typing a chain line by line: each line as typed, each continuation from its expression\'s indentation', async () => {
		const document = await openQueries(['//order']);
		// each line: the indentation VS Code gives it - the line before's - then what's typed after it
		const typed: [string, string][] = [['', ''], ['', '  item['], ['', '@qty > 1'], ['', ']'], ['', ''], ['  ', '  @sku']];
		for (const [, text] of typed) {
			const last = document.lineCount - 1;
			const autoIndent = /^\s*/.exec(document.lineAt(last).text)![0];
			await apply(document, [vscode.TextEdit.insert(document.lineAt(last).range.end, '\n' + autoIndent)]);
			const line = last + 1;
			await apply(document, provider.provideOnTypeFormattingEdits(document, new vscode.Position(line, autoIndent.length), '\n', spaces, token()));
			// the indentation typed replaces any there
			const current = document.lineAt(line);
			const indent = /^\s*/.exec(text)![0];
			await apply(document, [vscode.TextEdit.replace(current.range, text.trim() === '' ? '' : (indent.length > 0 ? indent : /^\s*/.exec(current.text)![0]) + text.trimStart())]);
		}
		assert.deepEqual(document.getText().split('\n'), ['//order', '', '  item[', '    @qty > 1', '  ]', '', '  @sku']);
	});

	test('Format Document: each expression from its first line\'s indentation, which is kept - other XPath files as before', async () => {
		const document = await openQueries(['//order[', '@id = 1', ']', '', '    item[', 'if (@a)', 'then 1', 'else 2', ']', '', '      @sku']);
		await apply(document, provider.provideDocumentFormattingEdits(document, spaces, token()));
		assert.deepEqual(document.getText().split('\n'), ['//order[', '  @id = 1', ']', '', '    item[', '      if (@a)', '        then 1', '      else 2', '    ]', '', '      @sku']);
		const other = await openQueries(['  //order[', '@id = 1', ']'], 'other.xpath');
		await apply(other, provider.provideDocumentFormattingEdits(other, spaces, token()));
		assert.deepEqual(other.getText().split('\n'), ['//order[', '  @id = 1', ']']);
	});

	test('brackets, maps, arrays, if, for, let, some and inline functions: indented as at the start of the file, from the chain\'s indentation - typed or formatted', async () => {
		const cases: string[][] = [
			['map {', "'a': 1,", "'b': (", '2,', '3', ')', '}'],
			['if (@a)', 'then (', 'item', ')', 'else if (@b)', 'then 2', 'else 3'],
			['for $i in item', 'return $i/@qty'],
			['let $x := (', 'item,', 'note', ')', 'return count($x)'],
			['item ! (', 'if (@qty > 1)', 'then .', 'else ()', ')'],
			['array {', 'item ! map {', "'q': @qty", '}', '}'],
			['function($a) {', '$a + 1', '}(2)'],
			['some $i in item', 'satisfies $i/@qty > 1'],
			['(', 'item,', 'note', ')[1]'],
		];
		const indentOf = (l: string) => /^\s*/.exec(l)![0];
		for (const lines of cases) {
			// formatted at the start of the file, and indented under //order
			const alone = await openQueries(lines);
			await apply(alone, provider.provideDocumentFormattingEdits(alone, spaces, token()));
			const formatted = alone.getText().split('\n');
			const chained = await openQueries(['//order', '', ...lines.map((l, i) => i === 0 ? '    ' + l : l)]);
			await apply(chained, provider.provideDocumentFormattingEdits(chained, spaces, token()));
			const formattedChained = chained.getText().split('\n').slice(2);
			// typed line by line under //order: Enter after each, the new line as VS Code indents it (the line before's)
			const typing = await openQueries(['//order', '', '    ' + lines[0]]);
			for (const text of lines.slice(1)) {
				const last = typing.lineCount - 1;
				const autoIndent = indentOf(typing.lineAt(last).text);
				await apply(typing, [vscode.TextEdit.insert(typing.lineAt(last).range.end, '\n' + autoIndent)]);
				await apply(typing, provider.provideOnTypeFormattingEdits(typing, new vscode.Position(last + 1, autoIndent.length), '\n', spaces, token()));
				await apply(typing, [vscode.TextEdit.insert(typing.lineAt(last + 1).range.end, text)]);
			}
			// and Enter after the last line
			const last = typing.lineCount - 1;
			await apply(typing, [vscode.TextEdit.insert(typing.lineAt(last).range.end, '\n')]);
			await apply(typing, provider.provideOnTypeFormattingEdits(typing, new vscode.Position(last + 1, 0), '\n', spaces, token()));
			const typed = typing.getText().split('\n').slice(2, -1);
			const shifted = formatted.map((l) => '    ' + l);
			assert.deepEqual(formattedChained, shifted, `formatted: ${lines[0]}`);
			assert.deepEqual(typed, shifted, `typed: ${lines[0]}`);
		}
	});
});
