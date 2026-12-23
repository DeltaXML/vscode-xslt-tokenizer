/**
 * Test suite for the names in an XProc 3 pipeline: Go to Definition, Find All References, Rename, hover, links and completion
 * of step names and ports, and the checks of connections (see src/xprocNavigation.ts and src/xprocConnections.ts). The errors
 * expected are those of XML Calabash 3.1.4
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import * as vscode from 'vscode';
import { XProcHrefs } from '../../src/xprocHrefs';
import { XProcProblems } from '../../src/xprocProblems';

suite('XProc navigation', () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'xproc-navigation-')));
	let count = 0;
	const file = (name: string, content: string) => {
		const fsPath = path.join(dir, name);
		fs.writeFileSync(fsPath, content);
		return fsPath;
	};
	const xmlns = 'xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:ex="urn:ex"';
	const library = file('library.xpl', `<p:library ${xmlns} version="3.1">
<p:option name="lib-opt" static="true" select="1"/>
<p:declare-step type="ex:step"><p:input port="source" primary="true"/><p:input port="more"/><p:output port="out"/>
<p:option name="size" select="1"/><p:identity message="{$size}"/></p:declare-step></p:library>`);

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
	});
	suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));

	const pipeline = (body: string) => `<p:declare-step ${xmlns} version="3.1" name="main">\n<p:import href="library.xpl"/>\n<p:input port="source" primary="true"/><p:input port="extra"/><p:output port="result" sequence="true"/>\n${body}\n</p:declare-step>`;
	// the '|' marks the position
	const at = async (body: string) => {
		const content = pipeline(body);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file(`test${count++}.xpl`, content.replace('|', ''))));
		return { document, position: document.positionAt(content.indexOf('|')) };
	};
	const lineAt = async (location: vscode.Location) => {
		const document = await vscode.workspace.openTextDocument(location.uri);
		const { start } = location.range;
		// what's before the name in its tag, and the name
		const before = document.getText(new vscode.Range(new vscode.Position(start.line, 0), start));
		return `${path.basename(location.uri.fsPath).replace(/^test\d+/, 'test')}: ${before.substring(before.lastIndexOf('<'))}[${document.getText(location.range)}]`;
	};
	const definition = async (body: string) => {
		const { document, position } = await at(body);
		const found = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, position);
		return Promise.all(found.map(lineAt));
	};
	const references = async (body: string) => {
		const { document, position } = await at(body);
		const found = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position);
		return (await Promise.all(found.map(lineAt))).sort();
	};
	const renamed = async (body: string, newName: string) => {
		const { document, position } = await at(body);
		const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, position, newName);
		const apply = (text: string, doc: vscode.TextDocument, edits: vscode.TextEdit[]) => [...edits].sort((a, b) => b.range.start.compareTo(a.range.start))
			.reduce((result, e) => result.substring(0, doc.offsetAt(e.range.start)) + e.newText + result.substring(doc.offsetAt(e.range.end)), text);
		const result = new Map<string, string>();
		for (const [uri, edits] of edit.entries()) {
			const doc = await vscode.workspace.openTextDocument(uri);
			result.set(path.basename(uri.fsPath).replace(/^test\d+/, 'test'), apply(doc.getText(), doc, edits));
		}
		return result;
	};
	const labels = async (body: string) => {
		const { document, position } = await at(body);
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, position);
		return list.items.filter((item) => item.kind !== vscode.CompletionItemKind.Text).map((item) => typeof item.label === 'string' ? item.label : item.label.label);
	};
	const problems = async (body: string) => XProcProblems.problems((await at(`${body}|`)).document).map((d) => d.message.replace(/^XProc: /, ''));
	const hasOne = async (body: string, start: string) => {
		const found = await problems(body);
		assert.lengthOf(found, 1, `${body}: ${found.join('\n')}`);
		assert.isTrue(found[0].startsWith(start), `${body}: ${found[0]}`);
	};

	test('definition of a step name, from pipe, p:pipe and depends', async () => {
		assert.deepEqual(await definition('<p:identity name="one"/><p:identity><p:with-input pipe="result@o|ne"/></p:identity>'), ['test.xpl: <p:identity name="[one]']);
		assert.deepEqual(await definition('<p:identity name="one"/><p:identity><p:with-input><p:pipe step="o|ne"/></p:with-input></p:identity>'), ['test.xpl: <p:identity name="[one]']);
		assert.deepEqual(await definition('<p:identity name="one"/><p:identity name="two"/><p:identity depends="one t|wo"/>'), ['test.xpl: <p:identity name="[two]']);
		assert.deepEqual(await definition('<p:identity><p:with-input pipe="extra@ma|in"/></p:identity>'), ['test.xpl: <p:declare-step xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:ex="urn:ex" version="3.1" name="[main]']);
	});

	test('definition of a port', async () => {
		assert.deepEqual(await definition('<p:identity><p:with-input pipe="ex|tra@main"/></p:identity>'), ['test.xpl: <p:input port="[extra]']);
		assert.deepEqual(await definition('<p:group name="g"><p:output port="r"/><p:identity/></p:group><p:identity><p:with-input><p:pipe step="g" port="|r"/></p:with-input></p:identity>'), ['test.xpl: <p:output port="[r]']);
		assert.deepEqual(await definition('<ex:step><p:with-input port="mo|re"><a/></p:with-input></ex:step>'), ['library.xpl: <p:input port="[more]']);
		// a standard step's isn't declared in a pipeline: the step
		assert.deepEqual(await definition('<p:identity name="one"/><p:identity><p:with-input pipe="res|ult@one"/></p:identity>'), ['test.xpl: <[p:identity]']);
		// each alternative of a p:choose declares it
		assert.lengthOf(await definition('<p:choose name="c"><p:when test="1"><p:output port="x"/><p:identity/></p:when><p:otherwise><p:output port="x"/><p:identity/></p:otherwise></p:choose><p:identity><p:with-input pipe="|x@c"/></p:identity>'), 2);
	});

	test('definition of options, variables, step types and step functions', async () => {
		assert.deepEqual(await definition('<p:variable name="v" select="1"/><p:identity message="{$|v}"/>'), ['test.xpl: <p:variable name="[v]']);
		// the nearest of two with the same name
		assert.deepEqual(await definition('<p:variable name="v" select="1"/><p:group><p:variable name="v" as="xs:integer" select="2"/><p:identity message="{$|v}"/></p:group>'), ['test.xpl: <p:variable name="[v]']);
		assert.deepEqual(await definition('<ex:step si|ze="2"><p:with-input port="more"><a/></p:with-input></ex:step>'), ['library.xpl: <p:option name="[size]']);
		assert.deepEqual(await definition('<ex:step><p:with-option name="si|ze" select="2"/><p:with-input port="more"><a/></p:with-input></ex:step>'), ['library.xpl: <p:option name="[size]']);
		assert.deepEqual(await definition('<p:identity message="{$lib|-opt}"/>'), ['library.xpl: <p:option name="[lib-opt]']);
		assert.deepEqual(await definition('<ex:st|ep><p:with-input port="more"><a/></p:with-input></ex:step>'), ['library.xpl: <p:declare-step type="ex:[step]']);
		assert.deepEqual(await definition('<p:variable name="v" select="ex:st|ep(., .)"/><p:identity/>'), ['library.xpl: <p:declare-step type="ex:[step]']);
	});

	test('references', async () => {
		assert.deepEqual(await references('<p:identity name="o|ne"/><p:identity depends="one"><p:with-input pipe="@one"/></p:identity>'),
			['test.xpl: <p:identity depends="[one]', 'test.xpl: <p:identity name="[one]', 'test.xpl: <p:with-input pipe="@[one]']);
		// a step with the same name in another pipeline isn't one
		assert.lengthOf(await references('<p:declare-step type="ex:in"><p:identity name="one"/><p:identity depends="one"/></p:declare-step><p:identity name="o|ne"/>'), 1);
		assert.deepEqual(await references('<p:variable name="v" select="1"/><p:identity message="{$|v} {for $v in 1 return $v}"/>'), ['test.xpl: <p:identity message="{$[v]', 'test.xpl: <p:variable name="[v]']);
	});

	test('rename', async () => {
		const step = await renamed('<p:identity name="o|ne"/><p:identity depends="one"><p:with-input pipe="result@one"/></p:identity>', 'first');
		assert.deepEqual([...step], [['test.xpl', pipeline('<p:identity name="first"/><p:identity depends="first"><p:with-input pipe="result@first"/></p:identity>')]]);
		// the start and end tags, and the library
		const type = await renamed('<ex:st|ep size="1"><p:with-input port="more"><a/></p:with-input></ex:step>', 'ex:other');
		assert.strictEqual(type.get('test.xpl'), pipeline('<ex:other size="1"><p:with-input port="more"><a/></p:with-input></ex:other>'));
		assert.include(type.get('library.xpl'), 'type="ex:other"');
		const option = await renamed('<ex:step si|ze="1"><p:with-input port="more"><a/></p:with-input></ex:step>', 'width');
		assert.include(option.get('test.xpl'), '<ex:step width="1">');
		assert.include(option.get('library.xpl'), '<p:option name="width" select="1"/><p:identity message="{$width}"/>');
		const fails = async (body: string, newName: string) => {
			let failed = false;
			await renamed(body, newName).catch(() => failed = true);
			assert.isTrue(failed, body);
		};
		await fails('<p:identity name="o|ne"/>', 'a b');
		await fails('<p:identity name="one"/><p:identity><p:with-input pipe="res|ult@one"/></p:identity>', 'x');
	});

	test('hover and links', async () => {
		const { document, position } = await at('<p:identity name="one"/><p:identity><p:with-input pipe="@o|ne"/></p:identity>');
		const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
		assert.include(hovers.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n'), '<p:identity name="one"/>');
		const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', document.uri);
		assert.deepEqual(links.filter((l) => l.target?.scheme === 'file').map((l) => l.target!.fsPath), [library]);
	});

	const missing = async (body: string) => XProcHrefs.problems((await at(`${body}|`)).document).map((d) => `${vscode.DiagnosticSeverity[d.severity]}: ${d.message.replace(/^XProc: the file '([^']*)'.*$/, '$1')}`);
	const load = (href: string) => `<p:load href="${href}"/>`;

	test('links: also to a file that isn\'t there, which VS Code offers to create - not one that\'s written, or isn\'t known', async () => {
		const { document } = await at(`<p:xslt><p:with-input port="stylesheet" href="no%20ne.xsl"/></p:xslt><p:store href="out.xml"/><p:load href="{'a'}.xml"/><p:load href="http://example.com/a.xml"/><p:load href="folder/"/>
<p:identity><p:with-input xml:base="sub/"><p:document href="a.xml"/><p:inline><p:document href="b.xml"/></p:inline></p:with-input></p:identity>|`);
		const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', document.uri);
		assert.deepEqual(links.filter((l) => l.target?.scheme === 'file').map((l) => l.target!.fsPath).sort(), [library, path.join(dir, 'no ne.xsl'), path.join(dir, 'sub', 'a.xml')].sort());
	});

	test('files that aren\'t found: those a step reads', async () => {
		assert.deepEqual(await missing('<p:xslt><p:with-input port="stylesheet" href="none.xsl"/></p:xslt><p:identity><p:with-input><p:document href="none.xml"/></p:with-input></p:identity>' + load('no.xml')), ['Error: none.xsl', 'Error: none.xml', 'Error: no.xml']);
		assert.deepEqual(await missing(load('library.xpl') + load('{$x}.xml') + load('http://example.com/a.xml') + '<p:load use-when="false()" href="none.xml"/><p:file-info href="none.xml"/><p:file-delete href="none.xml"/>'), []);
		assert.lengthOf(await missing(load('%gg')), 1);
	});

	test('files that aren\'t found: not those the pipeline writes - and a warning where they may not be needed', async () => {
		assert.deepEqual(await missing('<p:store href="tmp.xml"/>' + load('tmp.xml') + '<p:file-mkdir href="new/"/>' + load('new/a.xml') + '<p:file-copy href="library.xpl" target="copy.xpl"/>' + load('copy.xpl')), []);
		assert.deepEqual(await missing('<p:store href="{$x}"/>' + load('tmp.xml')), ['Warning: tmp.xml']);
		assert.deepEqual(await missing(`<p:try>${load('tmp.xml')}<p:catch><p:identity/></p:catch></p:try>`), ['Warning: tmp.xml']);
	});

	test('files that aren\'t found, in the editor: until they\'re created', async () => {
		const { document } = await at('<p:xslt><p:with-input port="stylesheet" href="later.xsl"/></p:xslt>|');
		const changed = await vscode.workspace.openTextDocument(vscode.Uri.file(file('both.xpl', document.getText().replace('library.xpl', 'later.xpl'))));
		const messages = () => vscode.languages.getDiagnostics(changed.uri).map((d) => d.message).filter((m) => m.includes('later.'));
		const until = async (count: number) => {
			for (let i = 0; i < 50 && messages().length !== count; i++) {
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			assert.lengthOf(messages(), count, messages().join('\n'));
		};
		await vscode.window.showTextDocument(changed);
		await until(2);
		const stylesheet = file('later.xsl', '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"/>');
		file('later.xpl', fs.readFileSync(library, 'utf8'));
		await vscode.window.showTextDocument(vscode.Uri.file(stylesheet));
		await vscode.window.showTextDocument(changed);
		await until(0);
		await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
	});

	test('outline: what identifies each element, and its kind', async () => {
		const outline = async (content: string) => {
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file(`test${count++}.xpl`, content)));
			const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
			const lines: string[] = [];
			const add = (symbol: vscode.DocumentSymbol, indent: string) => {
				if (symbol.name !== 'attributes') {
					lines.push(`${indent}${symbol.name}${symbol.detail ? ` (${symbol.detail})` : ''}: ${vscode.SymbolKind[symbol.kind]}`);
					symbol.children.forEach((child) => add(child, `${indent} `));
				}
			};
			symbols.forEach((symbol) => add(symbol, ''));
			return lines;
		};
		const content = (p: string) => `<${p}library ${xmlns} xmlns="http://www.w3.org/ns/xproc" version="3.1">
<${p}import href="library.xpl"/>
<${p}declare-step type="ex:main" name="main"><${p}input port="source"/><${p}output port="result"/><${p}option name="size"/>
	<${p}choose name="c"><${p}when test="$size
		= 1"><${p}identity name="i"/></${p}when><${p}otherwise><ex:step/></${p}otherwise></${p}choose>
	<${p}if name="cond" test="$size &lt; 2"><${p}identity/></${p}if>
	<${p}viewport match="b"><${p}xslt><${p}with-input port="stylesheet"><${p}pipe step="main" port="source"/></${p}with-input><${p}with-input><a xmlns=""/></${p}with-input></${p}xslt></${p}viewport>
</${p}declare-step></${p}library>`;
		const expected = [
			'p:library: Package', ' p:import \u203A library.xpl: File', ' p:declare-step \u203A ex:main (main): Function',
			'  p:input \u203A source: Interface', '  p:output \u203A result: Interface', '  p:option \u203A size: Module',
			'  p:choose \u203A c: TypeParameter', '   p:when \u203A $size = 1: Namespace', '    p:identity \u203A i: Method', '   p:otherwise: Namespace', '    ex:step: Method',
			'  p:if \u203A cond ($size < 2): Namespace', '   p:identity: Method',
			'  p:viewport \u203A b: EnumMember', '   p:xslt: Method', '    p:with-input \u203A stylesheet: Interface', '     p:pipe \u203A source@main: Object', '    p:with-input: Interface', '     a: Object'];
		assert.deepEqual(await outline(content('p:')), expected);
		// with XProc as the default namespace
		assert.deepEqual(await outline(content('')), expected);
	});

	test('completion of step names and ports', async () => {
		const steps = '<p:identity name="one"/><p:group name="g"><p:output port="r"/><p:identity name="inner"/></p:group>';
		assert.sameMembers(await labels(`${steps}<p:identity name="self"><p:with-input pipe="|"/></p:identity>`), ['@one', 'result@one', '@g', 'r@g', '@main', 'source@main', 'extra@main']);
		assert.sameMembers(await labels(`${steps}<p:identity name="self" depends="|"/>`), ['one', 'g']);
		assert.sameMembers(await labels(`${steps}<p:identity><p:with-input><p:pipe step="|"/></p:with-input></p:identity>`), ['one', 'g', 'main']);
		assert.sameMembers(await labels(`${steps}<p:identity><p:with-input><p:pipe step="main" port="|"/></p:with-input></p:identity>`), ['source', 'extra']);
	});

	test('connections with no problems', async () => {
		for (const body of [
			// a step after the one that reads it, an error port, an alternative's output, and an output from a step inside
			'<p:identity><p:with-input pipe="@later"/></p:identity><p:identity name="later"><p:with-input><b/></p:with-input></p:identity>',
			'<p:try><p:identity/><p:catch name="c"><p:identity><p:with-input pipe="error@c"/></p:identity></p:catch></p:try>',
			'<p:for-each name="f"><p:identity><p:with-input pipe="current@f"/></p:identity></p:for-each>',
			'<p:group><p:output port="r" pipe="@i"/><p:identity name="i"/></p:group>',
			'<p:viewport match="b" name="v"><p:output port="tmp"/><p:identity/></p:viewport><p:identity><p:with-input pipe="result@v"/></p:identity>',
			'<p:sink/><p:variable name="v" select="1"/><p:identity><p:with-input><a/></p:with-input></p:identity>'
		]) {
			assert.deepEqual(await problems(body), [], body);
		}
	});

	test('problems of connections', async () => {
		await hasOne('<p:identity><p:with-input pipe="@none"/></p:identity>', 'XS0022');
		// a step can't depend on one it's in, so 'main' isn't suggested
		await hasOne('<p:identity name="one"/><p:identity depends="none"/>', 'XS0073: there\'s no step named \'none\' in scope - those in scope are: one');
		await hasOne('<p:identity name="one"/><p:identity><p:with-input pipe="zz@one"/></p:identity>', 'XS0022');
		// an output that no p:output names
		await hasOne('<p:group name="g"><p:identity/></p:group><p:identity><p:with-input pipe="result@g"/></p:identity>', 'XS0022');
		await hasOne('<p:group name="g"><p:identity depends="g"/></p:group>', 'XS0022');
		await hasOne('<p:try><p:identity name="i"/><p:catch><p:identity><p:with-input pipe="@i"/></p:identity></p:catch></p:try>', 'XS0022');
		await hasOne('<p:identity name="a"/><p:identity name="a"/>', 'XS0002');
		await hasOne('<p:sink/><p:identity/>', 'XS0032');
		assert.isTrue((await problems('<p:identity name="a" depends="b"/><p:identity name="b" depends="a"/>')).every((m) => m.startsWith('XS0001')));
		assert.isNotEmpty(await problems('<p:identity name="a" depends="b"/><p:identity name="b" depends="a"/>'));
	});
});
