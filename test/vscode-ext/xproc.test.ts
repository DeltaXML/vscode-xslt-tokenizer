/**
 * Test suite for XProc 3 pipelines (.xpl, .xproc): XPath expressions, the scope of options and variables, and what's
 * imported (see src/xprocLexing.ts and src/xprocScope.ts)
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import * as vscode from 'vscode';
import { XsltSymbolProvider } from '../../src/xsltSymbolProvider';
import { XProcConfiguration } from '../../src/languageConfigurations';
import { LanguageConfiguration } from '../../src/xslLexer';
import { XMLDocumentFormattingProvider } from '../../src/xmlDocumentFormattingProvider';

suite('XProc', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xproc-'));
	let count = 0;
	const file = (name: string, content: string) => {
		const fsPath = path.join(dir, name);
		fs.writeFileSync(fsPath, content);
		return fsPath;
	};
	const xprocNs = 'xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f" xmlns:ex="urn:ex"';
	file('functions.xsl', `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:g="urn:f" version="3.0">
  <xsl:function name="g:double" visibility="public"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function>
</xsl:stylesheet>`);
	file('library.xpl', `<p:library ${xprocNs} version="3.0">
  <p:option name="public" static="true" select="1"/>
  <p:option name="private" static="true" visibility="private" select="$public"/>
  <p:declare-step type="ex:step"><p:input port="source"/><p:option name="o"/><p:identity message="{$o}"/></p:declare-step>
</p:library>`);

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
	});
	suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));

	const open = async (content: string) => vscode.workspace.openTextDocument(vscode.Uri.file(file(`test${count++}.xpl`, content)));
	const moduleDiagnostics = (XsltSymbolProvider as unknown as { moduleDiagnostics(d: vscode.TextDocument, parent: boolean, config: LanguageConfiguration): Promise<vscode.Diagnostic[]> }).moduleDiagnostics;
	const problems = async (content: string) => {
		const document = await open(content);
		assert.strictEqual(document.languageId, 'xproc');
		return (await moduleDiagnostics.call(XsltSymbolProvider, document, false, XProcConfiguration.configuration)).map((d) => `${document.getText(d.range)}: ${d.message}`);
	};
	// with an input for the first step to read, unless the body or XProc 1.0 has its own
	const pipeline = (body: string, version = '3.1') => `<p:declare-step ${xprocNs} version="${version}">${version === '1.0' || body.startsWith('<p:input') ? '' : '<p:input port="source"/>'}\n${body}\n</p:declare-step>`;
	const concerning = (reported: string[], text: string) => reported.filter((m) => m.includes(text));

	test('a pipeline with options, variables, inline content and XProc functions has no problems', async () => {
		assert.deepEqual(await problems(pipeline(`<p:input port="source"/>
<p:output port="result" serialization="map { 'indent': true() }"/>
<p:option name="size" as="xs:integer" select="2"/>
<p:variable name="doc" select="p:document-property(., 'base-uri')"/>
<p:for-each><p:with-input select="//x"/><p:variable name="i" select="p:iteration-position() + $size"/>
<p:add-attribute match="/*" attribute-name="n" attribute-value="{$i}"/></p:for-each>
<p:identity><p:with-input><result doc="{$doc}">{$size}</result></p:with-input></p:identity>`)), []);
	});

	test('a variable is in scope only after its declaration, and may be redeclared', async () => {
		const reported = await problems(pipeline('<p:identity message="{$v}"/>\n<p:variable name="v" select="1"/>\n<p:variable name="v" select="$v + 1"/>\n<p:identity message="{$v}"/>'));
		assert.lengthOf(reported, 1, reported.join('\n'));
		assert.match(reported[0], /^\$v: /);
	});

	test('a nested step sees only the static options outside it', async () => {
		const reported = await problems(pipeline(`<p:option name="s" static="true" select="1"/><p:option name="d" select="2"/>
<p:declare-step type="ex:n"><p:input port="source"/><p:identity message="{$s}"/><p:identity message="{$d}"/></p:declare-step>
<ex:n p:message="{$d}"/>`));
		assert.lengthOf(reported, 1, reported.join('\n'));
		assert.match(reported[0], /^\$d: /);
	});

	test('unused options and variables - but not those of a step implemented elsewhere, or a library', async () => {
		assert.lengthOf(await problems(pipeline('<p:option name="o"/><p:variable name="v" select="1"/><p:identity/>')), 2);
		assert.deepEqual(await problems(`<p:library ${xprocNs} version="3.1"><p:option name="o" static="true" select="1"/><p:declare-step type="ex:e"><p:option name="x"/></p:declare-step></p:library>`), []);
	});

	test('imports: static options, step functions, and functions of a stylesheet', async () => {
		const reported = await problems(pipeline(`<p:import href="library.xpl"/><p:import-functions href="functions.xsl"/>
<p:identity message="{$public}{f:double(2)}{ex:step(., map{'o': 1})?result}{ex:step(.)?result}"/>
<p:identity message="{$private}"/><p:identity message="{f:missing(1)}"/>`));
		assert.lengthOf(concerning(reported, '$private'), 1, reported.join('\n'));
		assert.lengthOf(concerning(reported, 'f:missing'), 1, reported.join('\n'));
		assert.lengthOf(reported, 2, reported.join('\n'));
	});

	// step, input: attributes of the p:xslt and its p:with-input
	const xslt = (content: string, { step = '', input = 'port="stylesheet" expand-text="false"' } = {}) =>
		pipeline(`<p:option name="opt" select="1"/><p:xslt message="{$opt}" ${step}><p:with-input ${input}><xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">\n${content}\n</xsl:stylesheet></p:with-input></p:xslt>`);
	const template = (content: string) => `<xsl:template match="/">${content}</xsl:template>`;

	test('an inline stylesheet is checked as a module of its own, where it is in the pipeline', async () => {
		const reported = await problems(xslt(template('<xsl:variable name="a" select="1"/><xsl:value-of select="$a + $missing"/><xsl:value-of select="$opt"/><xsl:value-off select="1"/><xsl:call-template name="nowhere"/><xsl:value-of select="none(1)"/>')));
		assert.deepEqual(reported.map((m) => m.split(': X')[0]), ['$missing', '$opt', 'xsl:value-off', '"nowhere"', 'none'], reported.join('\n'));
	});

	test('an inline stylesheet: the pipeline\'s namespaces, and problems on the line of its start tag', async () => {
		assert.deepEqual(await problems(xslt('<xsl:function name="f:one" as="xs:integer"><xsl:sequence select="1"/></xsl:function>' + template('<xsl:value-of select="f:one()"/>'))), []);
		// after the namespaces that are added to the start tag to check it
		const line = xslt(template('<xsl:value-of select="$missing"/>')).replace('version="3.0">\n<xsl:t', 'version="3.0"><xsl:t');
		assert.include(line, 'version="3.0"><xsl:template match="/"><xsl:value-of');
		assert.deepEqual((await problems(line)).map((m) => m.split(': X')[0]), ['$missing']);
	});

	test('an inline stylesheet: value templates the pipeline expands first, unless they\'re turned off', async () => {
		const input = 'port="stylesheet"';
		assert.deepEqual(await problems(xslt(template('<a b="{{name()}}">{$opt}</a>'), { input })), []);
		assert.lengthOf(concerning(await problems(xslt(template('<a b="{{$missing}}"/>'), { input })), '$missing cannot be resolved'), 1);
		// an attribute's value isn't known, so only the pipeline's own check of it is made
		assert.deepEqual((await problems(xslt(template('<a b="{$x}"/><xsl:value-of select="$y"/>'), { input }))).map((m) => m.split(':')[0]), ['$x']);
		assert.deepEqual(await problems(xslt(template('<a b="{name()}">{name()}</a>'))), []);
	});

	test('an option or variable is matched by its namespace, not its prefix', async () => {
		const option = '<p:option xmlns:my="urn:a" name="my:opt" select="1"/>';
		const use = (reference: string, uri = 'urn:a') => `<p:identity xmlns:m="${uri}"><p:with-input><r>{${reference}}</r></p:with-input></p:identity>`;
		assert.deepEqual(await problems(pipeline(option + use('$m:opt'))), []);
		assert.deepEqual(await problems(pipeline(option + use('$Q{urn:a}opt'))), []);
		assert.deepEqual(await problems(pipeline('<p:variable name="v" select="1"/>' + use('$Q{}v'))), []);
		// another namespace: neither resolved nor used
		const other = await problems(pipeline(option + use('$m:opt', 'urn:b')));
		assert.lengthOf(concerning(other, '$m:opt cannot be resolved'), 1, other.join('\n'));
		assert.lengthOf(other, 2, other.join('\n'));
		// not in scope: an option of the pipeline, in a step declared in it - and a variable, before it's declared
		const nested = `${option}<p:declare-step type="my:step" xmlns:my="urn:a"><p:output port="result"/>${use('$m:opt')}</p:declare-step>`;
		assert.lengthOf(concerning(await problems(pipeline(nested + '<p:identity/>')), '$m:opt cannot be resolved'), 1);
		assert.lengthOf(concerning(await problems(pipeline(use('$m:opt') + option.replace('p:option', 'p:variable'))), '$m:opt cannot be resolved'), 1);
	});

	test('an inline stylesheet: its imports, relative to the pipeline', async () => {
		assert.deepEqual(await problems(xslt('<xsl:import href="functions.xsl"/>' + template('<xsl:value-of select="f:double(2)"/>'))), []);
		assert.lengthOf(concerning(await problems(xslt('<xsl:import href="none.xsl"/>')), 'none.xsl'), 1);
	});

	test('an inline stylesheet: the mode the step starts in', async () => {
		const mode = template('<b/>') + '<xsl:template match="doc" mode="m"><a/></xsl:template>';
		assert.lengthOf(await problems(xslt(mode)), 1);
		assert.deepEqual(await problems(xslt(mode, { step: 'initial-mode="m"' })), []);
	});

	test('an inline stylesheet that isn\'t checked: one that\'s the source of a step, or still being typed', async () => {
		const wrong = template('<xsl:value-of select="$missing"/>');
		assert.deepEqual(await problems(pipeline(`<p:identity><p:with-input expand-text="false"><xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">${wrong}</xsl:stylesheet></p:with-input></p:identity>`)), []);
		assert.deepEqual(concerning(await problems(xslt(wrong).replace('</xsl:stylesheet>', '')), '$missing'), []);
	});

	test('an inline stylesheet in a p:inline: hints too', async () => {
		const reported = await problems(pipeline(`<p:xslt><p:with-input port="stylesheet"><p:inline expand-text="false"><xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">
<xsl:template match="/"><xsl:variable name="x" select="1"/><xsl:value-of select="$x"/>{$y}</xsl:template></xsl:stylesheet></p:inline></p:with-input></p:xslt>`));
		assert.lengthOf(reported, 1);
		assert.include(reported[0], 'is output as written: expand-text is off');
		assert.lengthOf(await problems(pipeline(`<p:xslt><p:with-input port="stylesheet"><p:inline expand-text="false"><xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">
<xsl:template match="/"><xsl:variable name="x" select="1"/></xsl:template></xsl:stylesheet></p:inline></p:with-input></p:xslt>`)), 1);
	});

	test('a step type declared twice - once, though it\'s a function with or without options', async () => {
		const step = '<p:declare-step type="ex:s"><p:option name="o"/></p:declare-step>';
		const reported = await problems(pipeline(step + '\n' + step));
		assert.lengthOf(reported, 1, reported.join('\n'));
		assert.include(reported[0], "the step type 'ex:s' is declared more than once");
	});

	test('p:run: its options\' values are XPath', async () => {
		assert.deepEqual(await problems(pipeline('<p:option name="o" as="map(*)"/><p:run><p:with-input href="library.xpl"/><p:run-option name="o" select="$o"/></p:run>')), []);
	});

	test('an unknown XProc function, and an XPath error', async () => {
		assert.lengthOf(await problems(pipeline('<p:identity message="{p:no-such()}"/>')), 1);
		assert.isNotEmpty(await problems(pipeline('<p:if test="1 +"><p:identity/></p:if>')));
	});

	test('XProc 1.0: only problems with the XML', async () => {
		assert.deepEqual(await problems(pipeline('<p:option name="o"/><p:delete match="{$x}"/><p:identity><p:input port="source"><p:pipe step="a" port="{b}"/></p:input></p:identity>', '1.0')), []);
		assert.isNotEmpty(await problems(pipeline('<p:identity><p:input port="source"></p:identity>', '1.0')));
	});

	test('formatting indents nested steps', async () => {
		const document = await open(pipeline('<p:input port="source"/>\n<p:group>\n<p:identity/>\n</p:group>'));
		const edits = new XMLDocumentFormattingProvider(XProcConfiguration.configuration).provideDocumentFormattingEdits(document, { tabSize: 2, insertSpaces: true }, new vscode.CancellationTokenSource().token) as vscode.TextEdit[];
		const lines = document.getText().split('\n');
		[...edits].sort((a, b) => b.range.start.compareTo(a.range.start)).forEach((e) => {
			lines[e.range.start.line] = lines[e.range.start.line].substring(0, e.range.start.character) + e.newText + lines[e.range.start.line].substring(e.range.end.character);
		});
		assert.deepEqual(lines.slice(2, 5), ['  <p:group>', '    <p:identity/>', '  </p:group>']);
	});
});
