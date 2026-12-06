/**
 * Test suite for 'Find Nodes with XPath's XSLT patterns and chains: the query file's expressions can be XSLT match
 * patterns, chosen with its XPath version; and an expression indented under another runs on that one's results - so
 * its ▶ Run says so, what's sent to Saxon has the expressions before it, and completion offers names in their context.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { XPathQuery } from '../../src/xpathQuery';
import { XPathVersion } from '../../src/xpathVersion';
import { XPathConfiguration } from '../../src/languageConfigurations';
import { DocumentTypes } from '../../src/xslLexer';
import { ExitCondition, LexPosition, XPathLexer } from '../../src/xpLexer';
import { XsltTokenDiagnostics } from '../../src/xsltTokenDiagnostics';

const queries = `//order

  item[@qty > 1]

    (: its notes :)
    note

  @id

//customer

    name`;

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'xpath-query-chain-'));
let fileCount = 0;

// in a folder of its own: a file already open isn't read again
async function openQueries(text: string) {
	const fileFolder = path.join(folder, String(++fileCount));
	fs.mkdirSync(fileFolder);
	const file = path.join(fileFolder, 'queries.xpath');
	fs.writeFileSync(file, text);
	const document = await vscode.workspace.openTextDocument(file);
	return document.languageId === 'xpath' ? document : vscode.languages.setTextDocumentLanguage(document, 'xpath');
}

// as the extension checks the query file - an expression on its own (XPathSemanticTokensProvider.provideXPathProblems)
function problems(document: vscode.TextDocument) {
	const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
	const allTokens = new XPathLexer().analyse(document.getText(), ExitCondition.None, lexPosition);
	return XsltTokenDiagnostics.calculateDiagnostics(XPathConfiguration.configuration, DocumentTypes.XPath, document, allTokens, [], [], [])
		.map((d) => d.message);
}

async function completionLabels(document: vscode.TextDocument) {
	const end = document.positionAt(document.getText().length);
	const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, end);
	return list.items.map((item) => typeof item.label === 'string' ? item.label : item.label.label);
}

suite('Find Nodes: XSLT patterns and chained expressions', () => {
	test('an expression indented under another is chained to it - and to the one that one is under', () => {
		const texts = (line: number) => XPathQuery.chainAt(queries, line)!.map((e) => e.text.trim());
		assert.deepEqual(texts(0), ['//order']);
		assert.deepEqual(texts(2), ['//order', 'item[@qty > 1]']);
		assert.deepEqual(texts(5), ['//order', 'item[@qty > 1]', '(: its notes :)\n    note']);
		// back to the first level of indent: under //order, not item
		assert.deepEqual(texts(7), ['//order', '@id']);
		// indented further than needed: still under the one before that's indented less
		assert.deepEqual(texts(11), ['//customer', 'name']);
		assert.deepEqual(texts(9), ['//customer']);
	});

	test("a chained expression's ▶ Run names the one it runs on", () => {
		assert.isUndefined(XPathQuery.runsOn(queries, 0));
		assert.strictEqual(XPathQuery.runsOn(queries, 2), '//order');
		// without comments, cut short
		assert.strictEqual(XPathQuery.runsOn(queries, 5), 'item[@qty > 1]');
		assert.strictEqual(XPathQuery.runsOn('//order[@status = "late" and @id = "A1"]\n\n  item', 2, 20), '//order[@status = "…');
	});

	test("what's sent to Saxon: the expressions before, each with its namespaces and those of the ones before it", () => {
		const chain = XPathQuery.chainAt('declare namespace a = "urn:a";\n//a:order\n\n  declare namespace b = "urn:b";\n  b:item', 4)!;
		const request = XPathQuery.chainRequest(chain, 'pattern');
		assert.strictEqual(request.xpath.trim(), 'b:item');
		assert.deepEqual(request.namespaces, { a: 'urn:a', b: 'urn:b' });
		assert.deepEqual(request.context!.map((s) => [s.xpath.trim(), s.namespaces]), [['//a:order', { a: 'urn:a' }]]);
		assert.isTrue(request.pattern);
		// not chained, an XPath expression: just the expression
		const single = XPathQuery.chainRequest(XPathQuery.chainAt('//order', 0)!, 'xpath');
		assert.deepEqual([single.xpath, single.context, single.pattern], ['//order', undefined, undefined]);
	});

	test('the status bar names the kind of query', () => {
		assert.strictEqual(XPathQuery.modeName('3.1', 'xpath'), 'XPath 3.1');
		assert.strictEqual(XPathQuery.modeName('3.1', 'pattern'), 'XSLT 3.0 Patterns');
		assert.strictEqual(XPathQuery.modeName('4.0', 'pattern'), 'XSLT 4.0 Patterns');
	});

	suite('with the kind of query chosen', () => {
		let originalVersion: '3.1' | '4.0';
		let originalMode: 'xpath' | 'pattern';
		suiteSetup(async () => {
			await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
			originalVersion = XPathVersion.getQueryFileVersion();
			originalMode = XPathVersion.getQueryFileMode();
		});
		suiteTeardown(async () => {
			await vscode.commands.executeCommand('xslt-xpath.chooseXPathQueryMode', originalVersion, originalMode);
		});

		test("XSLT patterns are checked as an XSLT match is: 'or', 'and', 'eq' and ',' only within a predicate or call", async () => {
			await vscode.commands.executeCommand('xslt-xpath.chooseXPathQueryMode', '4.0', 'pattern');
			for (const pattern of ['order or item', 'order, item', "order and @id", 'order[1] eq 1']) {
				assert.lengthOf(problems(await openQueries(pattern)), 1, pattern);
			}
			for (const pattern of ['order | item', "order[@id = 'A1' or item]", 'item[concat(@qty, @id)]', '(: a, b :) order']) {
				assert.deepEqual(problems(await openQueries(pattern)), [], pattern);
			}
			// as XPath expressions, they're not reported
			await vscode.commands.executeCommand('xslt-xpath.chooseXPathQueryMode', '4.0', 'xpath');
			for (const xpath of ['order or item', 'order, item']) {
				assert.deepEqual(problems(await openQueries(xpath)), [], xpath);
			}
		});
	});

	suite('completion in context', () => {
		let originalTarget: vscode.Uri | undefined;
		let originalVersion: '3.1' | '4.0';
		let originalMode: 'xpath' | 'pattern';
		suiteSetup(async () => {
			await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
			originalTarget = XPathQuery.target;
			originalVersion = XPathVersion.getQueryFileVersion();
			originalMode = XPathVersion.getQueryFileMode();
			const xml = path.join(folder, 'orders.xml');
			fs.writeFileSync(xml, '<orders><order id="A1"><item qty="2"><note/></item></order><customer><name/></customer></orders>');
			XPathQuery.target = vscode.Uri.file(xml);
		});
		suiteTeardown(async () => {
			XPathQuery.target = originalTarget;
			await vscode.commands.executeCommand('xslt-xpath.chooseXPathQueryMode', originalVersion, originalMode);
		});

		test("XPath: the names of the children of the results it's chained to", async () => {
			await vscode.commands.executeCommand('xslt-xpath.chooseXPathQueryMode', '4.0', 'xpath');
			assert.strictEqual(XPathVersion.getQueryFileMode(), 'xpath');
			const chained = await completionLabels(await openQueries('//order\n\n  i'));
			assert.includeMembers(chained, ['item', '@id']);
			assert.notInclude(chained, 'customer');
			assert.notInclude(chained, '@qty');
			// not chained: any element's
			const alone = await completionLabels(await openQueries('//order\n\ni'));
			assert.includeMembers(alone, ['item', 'customer']);
		});

		test('XSLT patterns: the names of elements at any depth within those it matches', async () => {
			await vscode.commands.executeCommand('xslt-xpath.chooseXPathQueryMode', '3.1', 'pattern');
			assert.deepEqual([XPathVersion.getQueryFileVersion(), XPathVersion.getQueryFileMode()], ['3.1', 'pattern']);
			const chained = await completionLabels(await openQueries('order\n\n  n'));
			assert.includeMembers(chained, ['item', 'note']);
			assert.notInclude(chained, 'customer');
		});
	});
});
