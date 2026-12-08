/**
 * Test suite for XPath keyword completions:
 * - after an operand, only keyword operators - e.g. 'cast as', 'instance of', 'union' - and 'return' or 'satisfies'
 *   where they apply, but not those of 3 characters or fewer, e.g. 'and' or 'eq', which are quicker to type
 * - at the start of an expression, snippets for the expressions with several parts, e.g. 'let $x := … return …'
 *
 * The cursor position is marked by '¦'.
 */
import * as vscode from 'vscode';
import { assert } from 'chai';
import { XSLTConfiguration } from '../../src/languageConfigurations';
import { XsltDefinitionProvider } from '../../src/xsltDefinitionProvider';

async function completions(content: string, version = '3.0') {
	const marked = `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" version="${version}">
  <xsl:template match="/">
    ${content}
  </xsl:template>
</xsl:stylesheet>`;
	const offset = marked.indexOf('¦');
	const document = await vscode.workspace.openTextDocument({ content: marked.replace('¦', ''), language: 'xslt' });
	const result = await new XsltDefinitionProvider(XSLTConfiguration.configuration).provideCompletionItems(document, document.positionAt(offset), new vscode.CancellationTokenSource().token, { triggerKind: vscode.CompletionTriggerKind.Invoke, triggerCharacter: undefined });
	return Array.isArray(result) ? result : result?.items ?? [];
}

const labels = async (content: string, version?: string) => (await completions(content, version)).map((item) => typeof item.label === 'string' ? item.label : item.label.label);
const select = (expression: string) => `<xsl:sequence select="${expression}"/>`;
const operators = ['cast as', 'castable as', 'instance of', 'treat as', 'idiv', 'union', 'intersect', 'except'];
const snippets = ['for $x in … return …', 'let $x := … return …', 'some $x in … satisfies …', 'every $x in … satisfies …', 'if (…) then … else …', 'map { … }', 'array { … }'];

suite('XPath keyword completions', () => {
	test('after a number, only keyword operators', async () => {
		assert.sameMembers((await labels(select('1 ¦'))).map((l) => l.trim()), operators);
	});

	test('after a closing bracket, with a partly typed keyword', async () => {
		assert.sameMembers((await labels(select('array { 1 } ca¦'))).map((l) => l.trim()), operators);
	});

	test("in XPath 4.0, 'otherwise' and the node comparisons too", async () => {
		assert.sameMembers((await labels(select('1 ¦'), '4.0')).map((l) => l.trim()), operators.concat('otherwise', 'is-not', 'precedes', 'follows', 'precedes-or-is', 'follows-or-is'));
	});

	test("after the condition of an 'if', only 'then'", async () => {
		assert.sameMembers((await labels(select('if (empty(@a)) ¦'))).map((l) => l.trim()), ['then']);
		assert.sameMembers((await labels(select('if (empty(@a)) th¦'), '4.0')).map((l) => l.trim()), ['then']);
	});

	test("after a parenthesized expression that isn't an 'if' condition, the operators", async () => {
		assert.sameMembers((await labels(select('if (1) then (empty(@a)) ¦'))).map((l) => l.trim()), operators.concat('else'));
		assert.sameMembers((await labels(select('(empty(@a)) ¦'))).map((l) => l.trim()), operators);
	});

	test("in the 'then' branch of an 'if', 'else' too", async () => {
		assert.sameMembers((await labels(select('if (empty(@a)) then 1 ¦'))).map((l) => l.trim()), operators.concat('else'));
		assert.sameMembers((await labels(select('if (empty(@a)) then $x + count(*) el¦'))).map((l) => l.trim()), operators.concat('else'));
		// the outer 'if' has no 'else' yet
		assert.include((await labels(select('if (1) then if (2) then 3 else 4 ¦'))).map((l) => l.trim()), 'else');
	});

	test("no 'else' where the 'then' branch has ended, or within brackets in it", async () => {
		const noElse = ['if (1) then 2 else 3 ¦', 'if (1) then 2, 3 ¦', 'if (1) then (2 ¦', 'f(if (1) then 2, 3 ¦', 'if (1) then if (2) then 3 else 4 else 5 ¦'];
		for (const expression of noElse) {
			assert.notInclude((await labels(select(expression))).map((l) => l.trim()), 'else', expression);
		}
	});

	test("in XPath 4.0, 'else' after a braced 'if' too", async () => {
		assert.include((await labels(select('if (1) { 2 } ¦'), '4.0')).map((l) => l.trim()), 'else');
		assert.notInclude((await labels(select('if (1) { 2 } else { 3 } ¦'), '4.0')).map((l) => l.trim()), 'else');
		assert.notInclude((await labels(select('map { 1: 2 } ¦'), '4.0')).map((l) => l.trim()), 'else');
	});

	test("after the bound expression of a 'for', 'return' too", async () => {
		assert.includeMembers((await labels(select('for $i in (1, 2) ¦'))).map((l) => l.trim()), ['return', 'cast as']);
	});

	test('at the start of an expression, the snippets and the functions', async () => {
		const items = await labels(select('(1, ¦'));
		assert.includeMembers(items, snippets.concat('count'));
		assert.notInclude(items, 'if (…) { … }');
		assert.notInclude(items, 'for $x at $i in … return …');
		assert.notInclude(items, 'for key $k value $v in … return …');
	});

	test('a partly typed keyword at the start of the attribute value', async () => {
		const items = await completions(select('le¦'));
		const item = items.find((i) => i.label === 'let $x := … return …');
		assert.isDefined(item);
		assert.equal((item!.insertText as vscode.SnippetString).value, 'let $${1:x} := ${2} return ${0}');
		assert.equal(item!.filterText, 'let');
	});

	test('xdm:trace, from the bundled xdm-view library, where it is not included', async () => {
		const items = await completions(select('xdm:tr¦'));
		const item = items.find((i) => i.label === 'xdm:trace(…, label) - pretty-printed trace');
		assert.isDefined(item);
		assert.equal((item!.insertText as vscode.SnippetString).value, "xdm:trace(${1:value}, '${2:label}')$0");
		assert.equal(item!.filterText, 'xdm:trace');
	});

	test("in XPath 4.0, the braced 'if' too", async () => {
		assert.include(await labels(select('(1, ¦'), '4.0'), 'if (…) { … }');
	});

	const snippets40: [string, string, string][] = [
		['a positional variable', 'for $x at $i in … return …', 'for $${1:x} at $${2:i} in ${3} return ${0}'],
		['map bindings', 'for key $k value $v in … return …', 'for key $${1:k} value $${2:v} in ${3} return ${0}'],
	];
	snippets40.forEach(([description, label, snippet]) => {
		test(`in XPath 4.0, 'for' with ${description} too`, async () => {
			const items = await completions(select('fo¦'), '4.0');
			const item = items.find((i) => i.label === label);
			assert.isDefined(item);
			assert.equal((item!.insertText as vscode.SnippetString).value, snippet);
			assert.equal(item!.filterText, 'for');
		});
	});

	test('no keywords or snippets in a path step', async () => {
		const items = await labels(select('/¦'));
		assert.notInclude(items, 'let $x := … return …');
		assert.notInclude(items, 'cast as');
	});

	test('after the attribute value, the attribute names', async () => {
		const items = await labels(`<xsl:sequence select="1" ¦/>`);
		assert.notInclude(items, 'cast as');
	});

	test('after an attribute value template, no keyword operators', async () => {
		assert.notInclude(await labels(`<a href="{1} ¦"/>`), 'cast as');
	});

	test('after a text value template, no keyword operators', async () => {
		assert.notInclude(await labels(`<p xsl:expand-text="yes">{1} ¦</p>`), 'cast as');
	});

	test("after 'instance of', the types", async () => {
		assert.include(await labels(select('1 instance of ¦')), 'xs:integer');
	});

	['@id', '$m?a', 'count#1', 'true()', '()', '.'].forEach((operand) => {
		test(`after ${operand}, only keyword operators`, async () => {
			assert.sameMembers((await labels(select(`${operand} ¦`))).map((l) => l.trim()), operators);
		});
	});

	const templateText: [string, string][] = [
		['after an enclosed expression', '`a {$a} te¦`'],
		['after an enclosed expression, before more text', '`a {$a} te¦ xt`'],
		['between enclosed expressions, before a brace', '`{$a} x¦{$a}`'],
		['on a new line', '`{$a}\n        te¦`']
	];
	templateText.forEach(([name, expression]) => {
		test(`none within the text of a string template, ${name}`, async () => {
			assert.deepEqual(await labels(select(expression), '4.0'), []);
		});
	});

	test('keyword operators after a string template or a string literal', async () => {
		assert.includeMembers((await labels(select('`a {1}` ¦'), '4.0')).map((l) => l.trim()), ['cast as', 'instance of']);
		assert.includeMembers((await labels(select("'a' ¦"))).map((l) => l.trim()), ['cast as', 'instance of']);
	});

	test('the expression snippets within the enclosed expression of a string template', async () => {
		assert.include(await labels(select('`a {¦}`'), '4.0'), 'let $x := … return …');
	});
});
