/**
 * Test suite for XProc 3 steps: the checks of their options and ports, quick fixes, completion and hover (see
 * src/xprocProblems.ts, src/xprocCompletions.ts and src/xprocHover.ts). The errors expected are those of XML Calabash 3.1.4
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import * as vscode from 'vscode';
import { XProcProblems } from '../../src/xprocProblems';

suite('XProc steps', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xproc-steps-'));
	let count = 0;
	const file = (name: string, content: string) => {
		const fsPath = path.join(dir, name);
		fs.writeFileSync(fsPath, content);
		return fsPath;
	};
	const xmlns = 'xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:cx="http://xmlcalabash.com/ns/extensions" xmlns:ex="urn:ex"';
	file('nested.xpl', `<p:library ${xmlns} version="3.1"><p:declare-step type="ex:deep"><p:input port="source"/></p:declare-step></p:library>`);
	file('library.xpl', `<p:library ${xmlns} version="3.1"><p:import href="nested.xpl"/>
<p:declare-step type="ex:step"><p:documentation>Does a thing.</p:documentation><p:input port="source" primary="true"/><p:input port="more"/><p:output port="result"/>
<p:option name="size" as="xs:integer" required="true"/><p:option name="mode" values="('fast', 'slow')" select="'fast'"/><p:option name="fixed" static="true" select="1"/></p:declare-step>
<p:declare-step type="ex:private" visibility="private"><p:identity/></p:declare-step></p:library>`);

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
	});
	suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));

	const open = async (content: string) => vscode.workspace.openTextDocument(vscode.Uri.file(file(`test${count++}.xpl`, content)));
	const pipeline = (body: string) => `<p:declare-step ${xmlns} version="3.1">\n  <p:import href="library.xpl"/>\n  <p:input port="source"/>\n  ${body}\n</p:declare-step>`;
	const problems = async (body: string) => {
		const document = await open(pipeline(body));
		return XProcProblems.problems(document).map((d) => `${document.getText(d.range)}: ${d.message.replace(/^XProc: /, '')}`);
	};
	const hasOne = async (body: string, start: string) => {
		const found = await problems(body);
		assert.lengthOf(found, 1, `${body}: ${found.join('\n')}`);
		assert.isTrue(found[0].startsWith(start), `${body}: ${found[0]}`);
	};
	// the document without the '|', which marks the position
	const at = async (content: string) => {
		const offset = content.indexOf('|');
		const document = await open(content.replace('|', ''));
		return { document, position: document.positionAt(offset) };
	};
	const completions = async (content: string, trigger?: string) => {
		const { document, position } = await at(content);
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, position, trigger);
		// not words of the document
		return { document, items: list.items.filter((item) => item.kind !== vscode.CompletionItemKind.Text) };
	};
	const labels = async (content: string, trigger?: string) => (await completions(content, trigger)).items.map((item) => typeof item.label === 'string' ? item.label : item.label.label);
	const inserted = (item: vscode.CompletionItem | undefined) => item?.insertText instanceof vscode.SnippetString ? item.insertText.value : item?.insertText;
	const hover = async (body: string) => {
		const { document, position } = await at(pipeline(body));
		const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
		return hovers.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n');
	};

	test('steps used as they are declared have no problems', async () => {
		assert.deepEqual(await problems(`<p:identity name="i" message="m" timeout="9" depends="j" use-when="true()"/>
<p:add-attribute match="/*" attribute-name="{'a'}"><p:with-option name="attribute-value" select="1"/></p:add-attribute>
<p:xslt parameters="map{}" populate-default-collection="1"><p:documentation>x</p:documentation><p:with-input port="stylesheet" href="a.xsl"/></p:xslt>
<p:insert position="after"><p:with-input port="insertion"><b/></p:with-input></p:insert>
<ex:step size="3" mode="slow" p:message="m" cx:any="x"><p:with-input port="more"><p:empty/></p:with-input></ex:step><ex:deep/>
<p:choose><p:when test="1" timeout="3"><p:identity><p:with-input><b/></p:with-input></p:identity></p:when></p:choose><p:invisible-xml><p:with-input port="grammar"><p:empty/></p:with-input></p:invisible-xml>`), []);
	});

	test('options: unknown, missing, set twice, static, and values that aren\'t allowed', async () => {
		await hasOne('<p:identity foo="1"/>', 'foo: XS0031: p:identity has no option \'foo\' - it has no options');
		await hasOne('<p:delete match="b"><p:with-option name="x" select="1"/></p:delete>', 'x: XS0031: p:delete has no option \'x\' - its options are: match');
		await hasOne('<p:delete/>', 'p:delete: XS0018');
		await hasOne('<p:delete match="a"><p:with-option name="match" select="1"/></p:delete>', 'match: XS0027');
		await hasOne('<p:delete><p:with-option name="match" select="1"/><p:with-option name="match" select="1"/></p:delete>', 'match: XS0080');
		await hasOne('<ex:step size="1" fixed="2"><p:with-input port="more" href="a.xml"/></ex:step>', 'fixed: XS0092');
		await hasOne('<ex:step size="big"><p:with-input port="more" href="a.xml"/></ex:step>', 'big: XD0036');
		await hasOne('<ex:step size="1" mode="up"><p:with-input port="more" href="a.xml"/></ex:step>', 'up: XD0019: \'up\' isn\'t a value of the option \'mode\' - its values are: fast, slow');
		await hasOne('<ex:deep message="m"/>', 'message: XS0031');
	});

	test('input ports: unknown, connected twice, not connected, and with no name', async () => {
		await hasOne('<p:identity><p:with-input port="zz"><a/></p:with-input></p:identity>', 'zz: XS0114');
		await hasOne('<p:identity><p:with-input port="source"><a/></p:with-input><p:with-input><a/></p:with-input></p:identity>', 'p:with-input: XS0086');
		await hasOne('<p:xslt/>', 'p:xslt: XS0003: the input port \'stylesheet\'');
		await hasOne('<p:directory-list path="."><p:with-input><a/></p:with-input></p:directory-list>', 'p:with-input: XS0065');
		await hasOne('<p:for-each><p:with-input port="s"><a/></p:with-input><p:identity/></p:for-each>', 'port="s": XS0043');
		assert.deepEqual(await problems('<p:identity><p:with-input use-when="true()"><a/></p:with-input><p:with-input use-when="false()"><a/></p:with-input></p:identity>'), []);
	});

	test('what a step can contain, and an unknown step', async () => {
		await hasOne('<p:identity><p:input port="source"/></p:identity>', 'p:input: XS0100: p:input can\'t be in the step p:identity - use p:with-input');
		await hasOne('<p:identity>text</p:identity>', 'p:identity: XS0037');
		await hasOne('<p:identity><p:with-input><p:empty/><a/></p:with-input></p:identity>', 'a: XS0100');
		await hasOne('<p:no-such/>', 'p:no-such: XS0044');
		await hasOne('<ex:private/>', 'ex:private: XS0044');
		assert.deepEqual(await problems('<p:no-such use-when="false()"/>'), []);
		// it may be declared in what can't be read
		assert.deepEqual(await problems('<p:import href="missing.xpl"/><ex:unknown/>'), []);
	});

	test('attributes of other elements', async () => {
		await hasOne('<p:for-each foo="1"><p:identity/></p:for-each>', 'foo: XS0008');
		await hasOne('<p:choose><p:when test="1" message="m"><p:identity/></p:when></p:choose>', 'message: XS0008');
		await hasOne('<p:if><p:identity/></p:if>', 'p:if: XS0038');
		await hasOne('<p:option name="a" required="true" select="1"/>', 'p:option: XS0017');
		await hasOne('<p:identity><p:with-input href="a.xml"><a/></p:with-input></p:identity>', 'a: XS0081');
		await hasOne('<p:identity><p:with-input href="a.xml" pipe="source"/></p:identity>', 'p:with-input: XS0085');
	});

	test('nothing in inline content, p:pipeinfo or XProc 1.0, and with other prefixes for XProc', async () => {
		assert.deepEqual(await problems('<p:pipeinfo><p:delete/></p:pipeinfo><p:identity><p:with-input><p:inline><p:delete foo="1"/></p:inline></p:with-input></p:identity>'), []);
		assert.deepEqual(XProcProblems.problems(await open('<p:declare-step xmlns:p="http://www.w3.org/ns/xproc" version="1.0"><p:delete/></p:declare-step>')), []);
		assert.lengthOf(XProcProblems.problems(await open('<declare-step xmlns="http://www.w3.org/ns/xproc" version="3.0"><input port="source"/><delete/></declare-step>')), 1);
		assert.deepEqual(await problems('<p:delete xmlns:q="http://www.w3.org/ns/xproc"><q:with-option name="match" select="1"/></p:delete>'), []);
	});

	test('quick fixes: the text after each', async () => {
		const fixed = async (body: string, title: RegExp) => {
			const document = await open(pipeline(body));
			const action = XProcProblems.codeActions(document, XProcProblems.problems(document)).find((a) => title.test(a.title));
			assert.isDefined(action, `${title}`);
			const editor = await vscode.window.showTextDocument(document);
			await vscode.workspace.applyEdit(action!.edit!);
			const text = editor.document.getText();
			await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
			return text;
		};
		assert.include(await fixed('<p:delete />', /Add the option 'match'/), '<p:delete match="" />');
		assert.include(await fixed('<p:xslt>\n    <p:with-input><a/></p:with-input>\n  </p:xslt>', /Connect the input port 'stylesheet'/), '<p:xslt>\n    <p:with-input port="stylesheet" href=""/>\n    <p:with-input>');
		assert.include(await fixed('<cx:unique-id match="/*"/>', /^Import /), '<p:import href="library.xpl"/>\n  <p:import href="https://xmlcalabash.com/ext/library/unique-id.xpl"/>');
		assert.deepEqual(await problems('<p:import href="https://xmlcalabash.com/ext/library/unique-id.xpl"/><cx:unique-id match="/*"/>'), []);
	});

	test('completion of elements: steps with their required options and ports, and what can be in each element', async () => {
		const { items } = await completions(pipeline('<p:|'), '<');
		const item = (label: string) => items.find((i) => i.label === label);
		assert.strictEqual(inserted(item('p:add-attribute')), 'p:add-attribute attribute-name="$1" attribute-value="$2"$0/>');
		assert.strictEqual(inserted(item('p:xslt')), 'p:xslt>\n\t<p:with-input port="stylesheet" href="$1"/>\n</p:xslt>');
		assert.strictEqual(inserted(item('ex:step')), 'ex:step size="$1">\n\t<p:with-input port="more" href="$2"/>\n</ex:step>');
		assert.isDefined(item('p:for-each'));
		assert.isDefined(item('ex:deep'));
		assert.isUndefined(item('ex:private'));
		assert.isUndefined(item('p:when'));
		assert.lengthOf(items.filter((i) => i.label === 'p:xslt'), 1);
		// an extension step's library is imported with it
		assert.strictEqual(item('cx:unique-id')!.additionalTextEdits![0].newText, '\n  <p:import href="https://xmlcalabash.com/ext/library/unique-id.xpl"/>');
		assert.includeMembers(await labels(pipeline('<p:choose><|')), ['p:when', 'p:otherwise']);
		assert.notInclude(await labels(pipeline('<p:choose><|')), 'p:xslt');
		assert.includeMembers(await labels(pipeline('<p:xslt><|')), ['p:with-input', 'p:with-option', 'p:with-input port="stylesheet"', 'p:with-option name="parameters"']);
		assert.notInclude(await labels(pipeline('<p:xslt><p:with-input port="stylesheet" href="a"/><|')), 'p:with-input port="stylesheet"');
		assert.deepEqual(await labels(pipeline('<p:identity><p:with-input><p:inline><|</p:inline>')), []);
		// changing the name of a step
		assert.strictEqual(inserted((await completions(pipeline('<p:i|dentity name="a"/>'))).items.find((i) => i.label === 'p:delete')), 'p:delete');
	});

	test('completion of a new file\'s outermost element', async () => {
		assert.deepEqual(await labels('<|', '<'), ['p:declare-step', 'p:library']);
	});

	test('completion of attributes: a step\'s options not set yet, and another element\'s', async () => {
		const add = await labels(pipeline('<p:add-attribute match="a" | attribute-name="b"/>'));
		assert.includeMembers(add, ['attribute-value', 'name', 'message', 'use-when']);
		assert.notIncludeMembers(add, ['match', 'attribute-name']);
		assert.includeMembers(await labels(pipeline('<ex:step |/>')), ['size', 'mode', 'name', 'p:message']);
		assert.notInclude(await labels(pipeline('<ex:step |/>')), 'fixed');
		const { items } = await completions(pipeline('<p:xslt |/>'));
		assert.strictEqual(inserted(items.find((i) => i.label === 'parameters')), 'parameters="map { $1 }"$0');
		assert.includeMembers(await labels(pipeline('<p:if |/>')), ['test', 'collection']);
	});

	test('completion of values: of options, option names, port names and content types', async () => {
		assert.deepEqual(await labels(pipeline('<p:insert position="|"/>'), '"'), ['first-child', 'last-child', 'before', 'after']);
		assert.deepEqual(await labels(pipeline('<ex:step mode="|"/>')), ['fast', 'slow']);
		assert.deepEqual(await labels(pipeline('<p:xslt><p:with-input port="|"/></p:xslt>')), ['source', 'stylesheet']);
		assert.deepEqual(await labels(pipeline('<ex:step size="1"><p:with-option name="|"/></ex:step>')), ['mode']);
		assert.deepEqual(await labels(pipeline('<p:option name="a" static="|"/>')), ['true', 'false']);
		assert.include(await labels(pipeline('<p:input port="a" content-types="xml |"/>')), 'json');
		assert.deepEqual(await labels(pipeline('<p:identity name="|"/>')), []);
	});

	test('completion of XPath: functions and the variables in scope, also in value templates', async () => {
		const before = '<p:option name="opt" as="xs:string"/><p:option name="st" static="true" select="1"/><p:variable name="v" select="1"/>';
		for (const body of ['<p:if test="|"/>', '<p:if test="$|"/>', '<p:identity message="{|}"/>', '<p:identity message="{$|}"/>', '<p:identity><p:with-input><a>{|}</a></p:with-input></p:identity>',
			'<p:identity><p:with-input><a>{$|}</a></p:with-input></p:identity>', '<p:set-attributes attributes="|"/>', '<p:for-each><p:variable name="own" select="|"/></p:for-each>']) {
			const found = await labels(pipeline(`${before}${body}<p:variable name="later" select="1"/>`));
			assert.includeMembers(found, ['$opt', '$st', '$v'], body);
			assert.notIncludeMembers(found, ['$later', '$own'], body);
		}
		const functions = await labels(pipeline('<p:if test="|"/>'));
		assert.includeMembers(functions, ['p:document-property', 'count']);
		assert.notInclude(functions, 'current-group');
		const nested = await labels(pipeline(`${before}<p:declare-step type="ex:n"><p:variable name="in" select="1"/><p:if test="$|"/></p:declare-step>`));
		assert.includeMembers(nested, ['$st', '$in']);
		assert.notIncludeMembers(nested, ['$opt', '$v']);
	});

	test('hover: a step, its options and ports, other elements, and functions', async () => {
		const step = await hover('<p:xs|lt/>');
		assert.include(step, 'invokes an XSLT stylesheet');
		assert.include(step, '`stylesheet`');
		assert.include(step, '`initial-mode` as `xs:QName?`');
		assert.include(await hover('<ex:s|tep/>'), 'Does a thing.');
		assert.include(await hover('<p:insert pos|ition="after"/>'), '`first-child`');
		assert.include(await hover('<p:xslt><p:with-option name="para|meters" select="1"/></p:xslt>'), 'map(');
		assert.include(await hover('<p:xslt><p:with-input port="style|sheet"/></p:xslt>'), 'Input port of `p:xslt`');
		assert.include(await hover('<p:cho|ose/>'), 'first `p:when` whose test is true');
		assert.include(await hover('<p:group><p:identity/></p:gr|oup>'), 'Groups steps');
		assert.include(await hover('<p:if test="p:document-pro|perty(., \'a\')"/>'), 'p:document-property( $doc');
		assert.include(await hover('<p:if test="cou|nt(*)"/>'), 'count(');
	});
});
