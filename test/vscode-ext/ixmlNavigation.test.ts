/**
 * Test suite for navigation in Invisible XML grammars (IxmlNavigation) - the Outline, Go to Definition, Find All
 * References, Rename, highlights and the Call Hierarchy - and the hover with the XML shape of a rule (IxmlHover)
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';

const dates = `dates: date++-#a.
date: day, -" ", month>m, -" ", year.
@day: digit, digit?.
@month: "January"; "February"; "March".
@year: digit, digit, digit, digit.
-digit: ["0"-"9"].
`;

suite('Invisible XML: navigation and hover', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-navigation-'));
	let document: vscode.TextDocument;
	// the position of the nth occurrence of a string, plus an offset
	const at = (find: string, nth = 1, plus = 1) => {
		let index = -1;
		for (let i = 0; i < nth; i++) {
			index = document.getText().indexOf(find, index + 1);
		}
		return document.positionAt(index + plus);
	};
	const where = (range: vscode.Range) => `${range.start.line}:${range.start.character}-${range.end.character}`;

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const file = path.join(dir, 'dates.ixml');
		fs.writeFileSync(file, dates);
		document = await vscode.workspace.openTextDocument(file);
	});

	test('the Outline: a symbol for each rule - its kind by its mark, the mark and alias as its detail', async () => {
		const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
		assert.deepEqual(symbols.map((s) => [s.name, vscode.SymbolKind[s.kind], s.detail, where(s.selectionRange), s.range.end.line]), [
			['dates', 'Function', '', '0:0-5', 0], ['date', 'Function', '', '1:0-4', 1], ['day', 'Property', '@', '2:1-4', 2],
			['month', 'Property', '@', '3:1-6', 3], ['year', 'Property', '@', '4:1-5', 4], ['digit', 'Struct', '-', '5:1-6', 5]]);
	});

	test('Go to Definition and Find All References - from a reference, the definition or an alias', async () => {
		const definitions = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, at('digit, digit?'));
		assert.deepEqual(definitions.map((d) => where(d.range)), ['5:1-6']);
		const references = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, at('-digit'));
		assert.deepEqual(references.map((r) => where(r.range)), ['2:6-11', '2:13-18', '4:7-12', '4:14-19', '4:21-26', '4:28-33', '5:1-6']);
		// from the alias m: month
		const fromAlias = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, at('>m', 1, 1));
		assert.deepEqual(fromAlias.map((d) => where(d.range)), ['3:1-6']);
	});

	test('highlights: the definition as a write, references as reads', async () => {
		const highlights = await vscode.commands.executeCommand<vscode.DocumentHighlight[]>('vscode.executeDocumentHighlights', document.uri, at('day,'));
		assert.deepEqual(highlights.map((h) => [where(h.range), h.kind]), [['1:6-9', vscode.DocumentHighlightKind.Read], ['2:1-4', vscode.DocumentHighlightKind.Write]]);
	});

	test('Rename: the definition and references - not an alias, an existing rule\'s name, or a name ixml doesn\'t allow', async () => {
		const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, at('year.'), 'yyyy');
		assert.deepEqual(edit.get(document.uri).map((e) => [where(e.range), e.newText]), [['1:32-36', 'yyyy'], ['4:1-5', 'yyyy']]);
		for (const [position, name, message] of [[at('year.'), 'day', 'already a rule named \'day\''], [at('year.'), '1y', 'isn\'t an ixml name'], [at('>m', 1, 1), 'mm', 'alias']] as const) {
			try {
				await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, position, name);
				assert.fail(`renamed to ${name}`);
			} catch (e) {
				assert.include(String(e), message);
			}
		}
	});

	test('the Call Hierarchy: the rules a rule uses, and those using it', async () => {
		const [item] = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>('vscode.prepareCallHierarchy', document.uri, at('date:'));
		assert.strictEqual(item.name, 'date');
		const outgoing = await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>('vscode.provideOutgoingCalls', item);
		assert.deepEqual(outgoing.map((c) => [c.to.name, vscode.SymbolKind[c.to.kind], c.fromRanges.length]), [['day', 'Property', 1], ['month', 'Property', 1], ['year', 'Property', 1]]);
		const [digit] = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>('vscode.prepareCallHierarchy', document.uri, at('-digit'));
		const incoming = await vscode.commands.executeCommand<vscode.CallHierarchyIncomingCall[]>('vscode.provideIncomingCalls', digit);
		assert.deepEqual(incoming.map((c) => [c.from.name, c.fromRanges.length]), [['day', 2], ['year', 4]]);
	});

	test('hover: an element\'s shape - attributes from attribute rules, children with how often, hidden rules\' content, an alias as its name', async () => {
		const hover = async (position: vscode.Position) => {
			const [h] = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
			return h.contents.map((c) => (c as vscode.MarkdownString).value).join('\n');
		};
		const dateHover = await hover(at('date:'));
		assert.include(dateHover, 'Element `date`');
		assert.include(dateHover, '<date day="…" m="…" year="…"/>');
		// the separator -#a is hidden: no text
		assert.include(await hover(at('dates')), '<dates>\n  <date/>+\n</dates>');
		assert.include(await hover(at('@day')), 'Attribute `day` of the element using it');
		assert.include(await hover(at('-digit')), 'Hidden `digit`');
	});

	test('hover: options, alternatives and repeats - and a reference whose mark differs from its rule\'s', async () => {
		const file = path.join(dir, 'shape.ixml');
		fs.writeFileSync(file, 'a: b?, (c; d), e*, e, -f, ^g. b: "b". c: "c". d: "d". e: "e". -f: @h, i+. @g: "g". @h: "h". i: "i".');
		const shapeDocument = await vscode.workspace.openTextDocument(file);
		const [h] = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', shapeDocument.uri, new vscode.Position(0, 0));
		const value = h.contents.map((c) => (c as vscode.MarkdownString).value).join('\n');
		assert.include(value, '<a h="…">\n  <b/>?\n  <c/>?\n  <d/>?\n  <e/>+\n  <i/>+\n  <g/>\n</a>');
		const [g] = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', shapeDocument.uri, new vscode.Position(0, shapeDocument.getText().indexOf('^g') + 1));
		assert.include(g.contents.map((c) => (c as vscode.MarkdownString).value).join('\n'), 'Here by its mark - the rule is an attribute');
	});
});

suite('Invisible XML: character hovers and folding', () => {
	test('hover on an encoded character: its code point, the character if it\'s visible, a name for some, and its class - and on a set\'s class', async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-hover-'));
		const file = path.join(dir, 'chars.ixml');
		fs.writeFileSync(file, 'a: #a0, #41, [Nd; #1F600].');
		const document = await vscode.workspace.openTextDocument(file);
		const hover = async (find: string) => {
			const [h] = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(document.getText().indexOf(find) + 1));
			return h.contents.map((c) => (c as vscode.MarkdownString).value).join('\n');
		};
		assert.strictEqual(await hover('#a0'), 'U+00A0 - no-break space - Zs: space separator');
		// a name from the Unicode Character Database
		assert.strictEqual(await hover('#41'), 'U+0041 `A` - latin capital letter a - Lu: uppercase letter');
		assert.strictEqual(await hover('#1F600'), 'U+1F600 `😀` - So: other symbol');
		assert.strictEqual(await hover('Nd'), 'Unicode class `Nd`: decimal digit');
	});

	test('folding: a rule on more than one line, and a comment', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ixml-folding-'));
		const file = path.join(dir, 'fold.ixml');
		fs.writeFileSync(file, '{ a comment\n  on two lines }\nmonth: "January";\n       "February".\nday: "1".\n');
		const document = await vscode.workspace.openTextDocument(file);
		const ranges = await vscode.commands.executeCommand<vscode.FoldingRange[]>('vscode.executeFoldingRangeProvider', document.uri);
		assert.deepEqual(ranges.map((r) => [r.start, r.end, r.kind]), [[0, 1, vscode.FoldingRangeKind.Comment], [2, 3, undefined]]);
	});
});
