/**
 * Test suite for editing Schematron (.sch) files: auto-completion from the ISO Schematron 2025 schema, as SchXslt2 - the
 * Schematron processor bundled with XSpec - implements it (see src/schSchema.ts)
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assert } from 'chai';
import { XsltSymbolProvider } from '../../src/xsltSymbolProvider';
import { SchConfiguration } from '../../src/languageConfigurations';
import { LanguageConfiguration, XslLexer } from '../../src/xslLexer';
import { SchXslt2Checks } from '../../src/schXslt2Checks';
import { SchReferences } from '../../src/schReferences';
import { SchIncludes } from '../../src/schIncludes';
import { SchRequired } from '../../src/schRequired';
import { SchXQueryContext } from '../../src/schXQueryContext';
import { SchSnippets } from '../../src/schSnippets';
import { XSpecRunner } from '../../src/xspecRunner';
import { SchVariables } from '../../src/schVariables';
import { SchematronValidation } from '../../src/schematronValidation';
import { XSpecSchematron } from '../../src/xspecSchematron';
import { SchExpandText } from '../../src/schExpandText';

suite('Schematron', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sch-'));
	let count = 0;

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
	});

	const completions = async (content: string, marker = '|') => {
		const offset = content.indexOf(marker);
		const file = path.join(dir, `complete${count++}.sch`);
		fs.writeFileSync(file, content.replace(marker, ''));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		assert.strictEqual(document.languageId, 'sch');
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(offset));
		return list.items.map((item) => typeof item.label === 'string' ? item.label : item.label.label);
	};
	const prefixed = (body: string) => `<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt3">\n${body}\n</sch:schema>`;
	const unprefixed = (body: string) => `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt3">\n${body}\n</schema>`;

	// the text of the file, formatted - not applied to the document, which, left with unsaved changes, would be checked again
	// as other tests run
	const formatted = async (file: string) => {
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', document.uri, { tabSize: 2, insertSpaces: true });
		return (edits ?? []).map((edit) => [document.offsetAt(edit.range.start), document.offsetAt(edit.range.end), edit.newText] as const)
			.sort((a, b) => b[0] - a[0]).reduce((text, [start, end, newText]) => text.substring(0, start) + newText + text.substring(end), document.getText());
	};

	const ruleChildren = ['assert', 'report', 'let', 'extends', 'p', 'include'];

	test('elements: with the Schematron namespace as the default - no prefix, as most Schematron files are written', async () => {
		const names = await completions(unprefixed('<pattern><rule context="a">\n<|\n</rule></pattern>'));
		assert.includeMembers(names, ruleChildren, names.join(', '));
		assert.isFalse(names.some((name) => name.startsWith('sch:')), names.join(', '));
	});

	test('elements: with the prefix of sch:schema, e.g. sch or iso', async () => {
		const names = await completions(prefixed('<sch:pattern><sch:rule context="a">\n<|\n</sch:rule></sch:pattern>'));
		assert.includeMembers(names, ruleChildren.map((name) => 'sch:' + name), names.join(', '));
		const iso = await completions(`<iso:schema xmlns:iso="http://purl.oclc.org/dsdl/schematron"><iso:pattern><iso:rule context="a">\n<|\n</iso:rule></iso:pattern></iso:schema>`);
		assert.includeMembers(iso, ruleChildren.map((name) => 'iso:' + name), iso.join(', '));
	});

	test('ISO Schematron 2025, as SchXslt2 implements it: groups, parameters and the XSLT declarations it copies', async () => {
		const schemaChildren = await completions(unprefixed('<|'));
		assert.includeMembers(schemaChildren, ['ns', 'let', 'param', 'phase', 'pattern', 'group', 'include', 'diagnostics', 'properties',
			'xsl:function', 'xsl:key', 'xsl:accumulator', 'xsl:include', 'xsl:import', 'xsl:use-package'], schemaChildren.join(', '));
		// not Schematron 1.5's key, nor XSLT declarations SchXslt2 ignores
		for (const name of ['key', 'xsl:param', 'xsl:variable', 'xsl:template']) {
			assert.notInclude(schemaChildren, name, schemaChildren.join(', '));
		}
		const assertAttributes = await completions(unprefixed('<pattern><rule context="a"><assert | test="1"/></rule></pattern>'));
		assert.includeMembers(assertAttributes, ['severity', 'properties', 'flag', 'diagnostics', 'role', 'subject', 'id'], assertAttributes.join(', '));
		const severities = await completions(unprefixed('<pattern><rule context="a"><assert severity="|" test="1"/></rule></pattern>'));
		assert.includeMembers(severities, ['info', 'warning', 'error', 'fatal'], severities.join(', '));
		const phaseAttributes = await completions(unprefixed('<phase | id="p"/>'));
		assert.includeMembers(phaseAttributes, ['from', 'when'], phaseAttributes.join(', '));
		const ruleAttributes = await completions(unprefixed('<pattern><rule | context="a"/></pattern>'));
		assert.includeMembers(ruleAttributes, ['visit-each', 'abstract', 'flag'], ruleAttributes.join(', '));
		const patternAttributes = await completions(unprefixed('<pattern |/>'));
		assert.includeMembers(patternAttributes, ['abstract', 'is-a', 'documents'], patternAttributes.join(', '));
	});

	test('formatting: end tags with no prefix are outdented', async () => {
		const file = path.join(dir, `format${count++}.sch`);
		fs.writeFileSync(file, unprefixed('<pattern>\n<rule context="a">\n<assert test="1"/>\n</rule>\n</pattern>'));
		assert.deepEqual((await formatted(file)).split('\n').slice(1, 6), ['  <pattern>', '    <rule context="a">', '      <assert test="1"/>', '    </rule>', '  </pattern>']);
	});

	test('the outline and breadcrumbs: the elements as they\'re written - with no prefix, or the file\'s', async () => {
		const outline = async (content: string) => {
			const file = path.join(dir, `outline${count++}.sch`);
			fs.writeFileSync(file, content);
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
			const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
			const names = (list: vscode.DocumentSymbol[]): string[] => list.filter((s) => s.name !== 'attributes').flatMap((s) => [s.name, ...names(s.children)]);
			return names(symbols ?? []);
		};
		assert.deepEqual(await outline(unprefixed('<pattern id="p"><rule context="a"><assert test="1"/></rule></pattern>')), ['schema', 'pattern › p', 'rule › a', 'assert › 1']);
		assert.deepEqual(await outline(prefixed('<sch:pattern id="p"><sch:rule context="a"><sch:assert test="1"/></sch:rule></sch:pattern>')), ['sch:schema', 'sch:pattern › p', 'sch:rule › a', 'sch:assert › 1']);
		// each element by what identifies it: a rule by its context - an abstract rule by its id - an assertion by its id, else
		// its test, on one line
		assert.deepEqual(await outline(unprefixed(`<phase id="ph"><active pattern="p"/></phase><pattern is-a="ap"/>
<pattern id="p"><rule abstract="true" id="ar"/><rule context="row
   [@n]"><extends rule="ar"/><assert id="a1" test="1"/><report test="count(*)
 gt 1"/></rule></pattern>`)),
			['schema', 'phase › ph', 'active › p', 'pattern › is-a ap', 'pattern › p', 'rule › ar', 'rule › row [@n]', 'extends › ar', 'assert › a1', 'report › count(*) gt 1']);
	});

	const moduleDiagnostics = (XsltSymbolProvider as unknown as { moduleDiagnostics(d: vscode.TextDocument, parent: boolean, config: LanguageConfiguration): Promise<vscode.Diagnostic[]> }).moduleDiagnostics;
	const problems = async (content: string) => {
		const file = path.join(dir, `problems${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration);
		return diagnostics.filter((d) => d.severity !== vscode.DiagnosticSeverity.Hint).map((d) => `${d.range.start.line}: ${d.message}`);
	};

	test('variables: sch:let and sch:param, in scope as SchXslt2 declares them - the schema\'s and a phase\'s are global', async () => {
		assert.deepEqual(await problems(unprefixed(`
<let name="g" value="1"/>
<param name="gp" value="2"/>
<phase id="ph"><let name="phv" value="3"/><active pattern="p"/></phase>
<pattern id="p">
<let name="pv" value="4"/>
<rule context="a">
<let name="rv" value="5"/>
<assert test="$g + $gp + $phv + $pv + $rv + $undeclared">x</assert>
</rule>
</pattern>`)), ['9: XPath: The variable/parameter $undeclared cannot be resolved']);
	});

	test('variables: a rule\'s sch:let is in scope in the rule, and a pattern\'s in the pattern - not in others', async () => {
		assert.deepEqual(await problems(unprefixed(`
<pattern id="p1"><let name="pv" value="1"/>
<rule context="a"><let name="rv" value="2"/><assert test="$pv + $rv">x</assert></rule>
<rule context="b"><assert test="$rv">x</assert></rule>
</pattern>
<pattern id="p2"><rule context="c"><assert test="$pv">x</assert></rule></pattern>`)),
		['4: XPath: The variable/parameter $rv cannot be resolved', '6: XPath: The variable/parameter $pv cannot be resolved']);
	});

	test('variables: an abstract pattern\'s parameters are replaced as text, so they aren\'t variable references - also with a prefix', async () => {
		assert.deepEqual(await problems(unprefixed(`
<pattern abstract="true" id="ap"><rule context="$ctx"><assert test="$param1">y</assert></rule></pattern>
<pattern is-a="ap" id="p"><param name="ctx" value="a"/><param name="param1" value="true()"/></pattern>`)), []);
		// the sch:param of a pattern with is-a give the parameters values - they aren't unused variables
		const file = path.join(dir, `problems${count++}.sch`);
		fs.writeFileSync(file, unprefixed(`
<pattern abstract="true" id="ap"><param name="ctx"/><rule context="$ctx"><assert test="true()">y</assert></rule></pattern>
<pattern is-a="ap" id="p"><param name="ctx" value="a"/></pattern>
<pattern id="q"><rule context="b"><let name="unused" value="1"/><assert test="true()">y</assert></rule></pattern>`));
		const hints = (await moduleDiagnostics.call(XsltSymbolProvider, await vscode.workspace.openTextDocument(vscode.Uri.file(file)), false, SchConfiguration.configuration))
			.filter((d) => d.severity === vscode.DiagnosticSeverity.Hint).map((d) => `${d.range.start.line}: ${d.message}`);
		assert.deepEqual(hints, ['4: variable is unused']);
		assert.deepEqual(await problems(prefixed(`
<sch:group abstract="true" id="ag"><sch:rule context="$ctx"><sch:assert test="$p">y</sch:assert></sch:rule></sch:group>`)), []);
	});

	test('a new file: auto-completion of the outermost element offers a Schematron schema', async () => {
		const names = await completions('<|');
		assert.include(names, 'Schematron schema', names.join(', '));
	});

	test('prefixes: those of sch:ns, wherever it is - the only ones SchXslt2 declares in its validation stylesheet', async () => {
		assert.deepEqual(await problems(unprefixed(`<pattern><rule context="f:a"><assert test="@n castable as xs:integer">x</assert></rule></pattern>
<ns prefix="xs" uri="http://www.w3.org/2001/XMLSchema"/><ns prefix="f" uri="urn:f"/>`)), []);
		assert.deepEqual(await problems(unprefixed('<pattern><rule context="a"><assert test="@n castable as xs:integer and f:x(.)">x</assert></rule></pattern>')),
			["1: XPath: The prefix 'xs' isn't declared with sch:ns - SchXslt2 declares only the sch:ns prefixes in its validation stylesheet, not those declared with xmlns", "1: XPath: The prefix 'f' isn't declared with sch:ns - SchXslt2 declares only the sch:ns prefixes in its validation stylesheet, not those declared with xmlns"]);
	});

	test('prefixes: one declared with xmlns, not sch:ns, is undeclared in the schema\'s XPath - but declared within an XSLT element', async () => {
		const xmlns = 'xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"';
		assert.deepEqual(await problems(`<schema xmlns="http://purl.oclc.org/dsdl/schematron" ${xmlns} queryBinding="xslt3">
<pattern><rule context="a"><assert test="@n castable as xs:integer">x</assert></rule></pattern></schema>`), ["1: XPath: The prefix 'xs' isn't declared with sch:ns - SchXslt2 declares only the sch:ns prefixes in its validation stylesheet, not those declared with xmlns"]);
		assert.deepEqual(await problems(`<schema xmlns="http://purl.oclc.org/dsdl/schematron" ${xmlns} queryBinding="xslt3">
<xsl:key name="k" match="a" use="xs:integer(@n)"/></schema>`), []);
	});

	const xsl = 'xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema"';

	test('XSLT: a function declared with xsl:function - its parameters, variables and namespaces checked as in a stylesheet', async () => {
		assert.deepEqual(await problems(unprefixed(`<ns prefix="f" uri="urn:f"/>
<xsl:function ${xsl} name="f:x" as="xs:integer"><xsl:param name="a" as="xs:integer"/><xsl:variable name="v" select="$a + 1"/><xsl:sequence select="$v cast as xs:integer"/></xsl:function>
<pattern><rule context="a"><assert test="f:x(1) eq 2 and f:x() and f:nope(1)">x</assert></rule></pattern>`)),
		["3: XPath: Function: 'f:x' with 0 arguments not found", "3: XPath: Function: 'f:nope' with 1 arguments not found"]);
	});

	test('XSLT: the XPath of an XSLT element is checked, e.g. xsl:key\'s use', async () => {
		assert.deepEqual(await problems(unprefixed(`<xsl:key ${xsl} name="k" match="a" use="xs:integer(@n) + $undeclared"/>
<pattern><rule context="a"><assert test="key('k', 1)">x</assert></rule></pattern>`)), ['1: XPath: The variable/parameter $undeclared cannot be resolved']);
	});

	test('XSLT: the functions of a module included with xsl:include', async () => {
		fs.writeFileSync(path.join(dir, 'lib.xsl'), `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:g="urn:f">
<xsl:function name="g:lib"><xsl:param name="p"/><xsl:sequence select="$p"/></xsl:function></xsl:stylesheet>`);
		assert.deepEqual(await problems(unprefixed(`<ns prefix="f" uri="urn:f"/><xsl:include ${xsl} href="lib.xsl"/>
<pattern><rule context="a"><assert test="f:lib(1) and f:lib()">x</assert></rule></pattern>`)), ["2: XPath: Function: 'f:lib' with 0 arguments not found"]);
	});

	test('XSLT: a top-level XSLT declaration that SchXslt2 ignores, e.g. xsl:param, declares nothing', async () => {
		assert.deepEqual((await problems(unprefixed(`<xsl:param ${xsl} name="OTP" select="false()"/>
<pattern><rule context="a"><assert test="$OTP">x</assert></rule></pattern>`))).sort(), ['1: SchXslt2: xsl:param is ignored - only xsl:accumulator, xsl:function, xsl:include, xsl:import, xsl:import-schema, xsl:key, xsl:use-package are copied into its validation stylesheet - use sch:param, or move it to an included XSLT module', '2: XPath: The variable/parameter $OTP cannot be resolved']);
	});

	test('formatting: an XSLT element\'s end tag is outdented', async () => {
		const file = path.join(dir, `format${count++}.sch`);
		fs.writeFileSync(file, unprefixed(`<xsl:function ${xsl} name="f:x">\n<xsl:sequence select="1"/>\n</xsl:function>\n<pattern/>`));
		assert.deepEqual((await formatted(file)).split('\n').slice(2, 5), ['    <xsl:sequence select="1"/>', '  </xsl:function>', '  <pattern/>']);
	});

	// the problems with the document - and after applying the quick fix for the problem with the message, the text
	const fixed = async (content: string, message: RegExp) => {
		const file = path.join(dir, `fix${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration);
		const diagnostic = diagnostics.find((d) => message.test(d.message));
		assert.isDefined(diagnostic, diagnostics.map((d) => d.message).join('\n'));
		// the one that changes the text - not one that runs a command, e.g. opening a setting - the preferred one, if there are
		// others, e.g. moving a top-level declaration to an included module
		const all = SchXslt2Checks.codeActions(document, [diagnostic!]).filter((action) => action.edit);
		const actions = all.length > 1 ? all.filter((action) => action.isPreferred) : all;
		assert.lengthOf(actions, 1, diagnostic!.message);
		// applied to the text, not the document - which, left with unsaved changes, would be checked again as other tests run
		const edits = actions[0].edit!.get(document.uri).map((edit) => [document.offsetAt(edit.range.start), document.offsetAt(edit.range.end), edit.newText] as const);
		return edits.sort((a, b) => b[0] - a[0]).reduce((text, [start, end, newText]) => text.substring(0, start) + newText + text.substring(end), document.getText());
	};

	test('SchXslt2: an XSLT attribute of a Schematron element is ignored - xsl:expand-text too, unless the setting allows it - with a quick fix removing it', async () => {
		const schema = (patternAttributes: string) => `<schema xmlns="http://purl.oclc.org/dsdl/schematron" xmlns:x="http://www.w3.org/1999/XSL/Transform" queryBinding="xslt3" x:version="3.0">
<pattern id="p"${patternAttributes}><rule context="a"><assert test="b" x:use-when="true()">no b</assert></rule></pattern>
</schema>`;
		const messages = await problems(schema(' x:expand-text="yes"'));
		assert.deepEqual(messages, [
			'0: SchXslt2: the attribute xsl:version is ignored on sch:schema',
			'1: SchXslt2: the attribute xsl:expand-text is ignored on sch:pattern - text value templates with it are a non-standard extension, allowed by the setting XSLT.schematron.allowExpandText: see the quick fixes',
			'1: SchXslt2: the attribute xsl:use-when is ignored on sch:assert'
		]);
		assert.strictEqual(await fixed(schema(' x:expand-text="yes"'), /expand-text/), schema(''));
		// and a quick fix opening the setting - not changing it, as it's for every Schematron file
		const file = path.join(dir, `expand-text${count++}.sch`);
		fs.writeFileSync(file, schema(' x:expand-text="yes"'));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration);
		const actions = SchXslt2Checks.codeActions(document, diagnostics.filter((d) => /expand-text/.test(d.message)));
		assert.deepEqual(actions.map((a) => [a.title, a.command?.command]), [
			['Remove x:expand-text', undefined],
			['Open the setting XSLT.schematron.allowExpandText - for every Schematron file', SchExpandText.openSettingCommand]
		]);
		// x:use-when: just the one to remove it
		assert.lengthOf(SchXslt2Checks.codeActions(document, diagnostics.filter((d) => /use-when/.test(d.message))), 1);
		try {
			XslLexer.schAllowExpandText = true;
			assert.deepEqual(await problems(schema(' x:expand-text="yes"')), [
				'0: SchXslt2: the attribute xsl:version is ignored on sch:schema',
				'1: SchXslt2: the attribute xsl:use-when is ignored on sch:assert'
			]);
		} finally {
			XslLexer.schAllowExpandText = false;
		}
	});

	test('the status bar, for a Schematron file: tvt:on or tvt:off, by the XSLT.schematron.allowExpandText setting - and a click opens the setting', async () => {
		const file = path.join(dir, `status${count++}.sch`);
		fs.writeFileSync(file, unprefixed('<pattern/>'));
		const setting = vscode.workspace.getConfiguration('XSLT.schematron');
		try {
			await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
			assert.include(SchExpandText.status(), { text: 'tvt:off', shown: true });
			assert.include(SchExpandText.status()!.tooltip, '**not allowed**');
			await setting.update('allowExpandText', true, vscode.ConfigurationTarget.Global);
			assert.include(SchExpandText.status(), { text: 'tvt:on', shown: true });
			assert.include(SchExpandText.status()!.tooltip, 'for every Schematron file');
			// not for another file
			const xml = path.join(dir, `status${count++}.xml`);
			fs.writeFileSync(xml, '<a/>');
			await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(xml)));
			assert.isFalse(SchExpandText.status()!.shown);
			// the click: the Settings editor, at the setting
			await vscode.commands.executeCommand(SchExpandText.openSettingCommand);
			assert.strictEqual(vscode.window.tabGroups.activeTabGroup.activeTab?.label, 'Settings');
		} finally {
			await setting.update('allowExpandText', undefined, vscode.ConfigurationTarget.Global);
			await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		}
	});

	// a schema with the xsl prefix declared - and xsl:expand-text on the root, if expandText
	const withXsl = (body: string, expandText = true) => unprefixed(body).replace('queryBinding="xslt3">',
		`xmlns:xsl="http://www.w3.org/1999/XSL/Transform" queryBinding="xslt3"${expandText ? ' xsl:expand-text="yes"' : ''}>`);

	test('text value templates in messages: xsl:expand-text, with the XSLT.schematron.allowExpandText setting - checked as XPath, variables used, and {{ for a brace', async () => {
		const schema = withXsl(`<pattern id="p"><rule context="order"><let name="id" value="@id"/>
<assert test="@date">Order {$id} {{has}} no date: {$undeclared} <emph>{$u2}</emph></assert></rule></pattern>`);
		try {
			XslLexer.schAllowExpandText = true;
			assert.deepEqual(await problems(schema), ['2: XPath: The variable/parameter $undeclared cannot be resolved', '2: XPath: The variable/parameter $u2 cannot be resolved']);
			// $id is used in the message
			const file = path.join(dir, `problems${count++}.sch`);
			fs.writeFileSync(file, schema);
			const hints = (await moduleDiagnostics.call(XsltSymbolProvider, await vscode.workspace.openTextDocument(vscode.Uri.file(file)), false, SchConfiguration.configuration))
				.filter((d) => d.severity === vscode.DiagnosticSeverity.Hint);
			assert.lengthOf(hints, 0, hints.map((d) => d.message).join(', '));
			// only in messages - the text of assert, report, diagnostic and property, and emph, span and dir within them -
			// and where the nearest xsl:expand-text is yes
			assert.deepEqual(await problems(withXsl(`<title>{ title</title><p>{ schema</p><phase id="ph"><p>{ phase</p><active pattern="p"/></phase>
<pattern id="p"><title>{</title><p>{ pattern</p><rule context="a"><p>rule {</p><assert test="b">no {$a1}</assert><report test="b" xsl:expand-text="no">{ no</report></rule></pattern>
<pattern id="q" xsl:expand-text="no"><rule context="b"><assert test="b">{</assert><assert test="b" xsl:expand-text="yes">{$a2}</assert></rule></pattern>
<diagnostics><diagnostic id="d">{$a3}</diagnostic></diagnostics><properties><property id="pr">{$a4}</property></properties>`)), [
				'2: XPath: The variable/parameter $a1 cannot be resolved', '3: XPath: The variable/parameter $a2 cannot be resolved',
				'4: XPath: The variable/parameter $a3 cannot be resolved', '4: XPath: The variable/parameter $a4 cannot be resolved'
			]);
			// without xsl:expand-text: text
			assert.deepEqual(await problems(withXsl(`<pattern id="p"><rule context="a"><assert test="b">{ text</assert></rule></pattern>`, false)), []);
		} finally {
			XslLexer.schAllowExpandText = false;
		}
		// without the setting: text - with a warning that xsl:expand-text is ignored
		assert.deepEqual(await problems(schema), ['0: SchXslt2: the attribute xsl:expand-text is ignored on sch:schema - text value templates with it are a non-standard extension, allowed by the setting XSLT.schematron.allowExpandText: see the quick fixes']);
	});

	test('SchXslt2: XSLT it ignores - a top-level declaration it doesn\'t copy, or in a rule - or doesn\'t run, in a message', async () => {
		const messages = (await problems(unprefixed(`<ns prefix="f" uri="urn:f"/>
<xsl:param ${xsl} name="p" select="1"/>
<xsl:template ${xsl} match="a"/>
<xsl:function ${xsl} name="f:x"><xsl:sequence select="1"/></xsl:function>
<let name="v"><xsl:sequence ${xsl} select="1"/></let>
<pattern><rule context="a"><xsl:variable ${xsl} name="v2" select="1"/>
<assert test="true()">at <xsl:value-of ${xsl} select="path()"/></assert></rule></pattern>
<properties><property id="p1"><xsl:copy-of ${xsl} select="."/></property></properties>`))).map((m) => m.replace(/ - only .* are copied into its validation stylesheet/, ' - only ...'));
		assert.deepEqual(messages, [
			'2: SchXslt2: xsl:param is ignored - only ... - use sch:param, or move it to an included XSLT module',
			'3: SchXslt2: xsl:template is ignored - only ... - move it to an included XSLT module',
			'5: SchXslt2: xsl:sequence isn\'t run in the content of sch:let - it\'s copied into the value as it is: use the value attribute for an expression',
			'6: SchXslt2: xsl:variable is ignored in sch:rule - use sch:let',
			'7: SchXslt2: xsl:value-of isn\'t run in a message - it\'s copied into the report as it is - use sch:value-of'
		]);
	});

	test('SchXslt2: quick fixes - xsl:variable to sch:let, a top-level xsl:param to sch:param, xsl:value-of to sch:value-of', async () => {
		const rule = (content: string) => unprefixed(`<pattern><rule context="a">${content}<assert test="true()">x</assert></rule></pattern>`);
		assert.include(await fixed(rule(`<xsl:variable ${xsl} name="v" as="xs:integer" select="count(*) &lt; 2"/>`), /xsl:variable is ignored/),
			'<let name="v" value="count(*) &lt; 2" as="xs:integer"/>');
		assert.include(await fixed(prefixed(`<xsl:param ${xsl} name="OTP" select="false()"/>`), /xsl:param is ignored/), '<sch:param name="OTP" value="false()"/>');
		assert.include(await fixed(unprefixed(`<pattern><rule context="a"><assert test="true()">at <xsl:value-of ${xsl} select="path()"/></assert></rule></pattern>`), /xsl:value-of isn't run/),
			'at <value-of select="path()"/></assert>');
	});

	test('SchXslt2: XSLT within other elements in a message isn\'t run either - but a property\'s xsl:copy-of is, wherever it is', async () => {
		const messages = await problems(prefixed(`<sch:pattern><sch:rule context="a"><sch:assert test="true()" diagnostics="d">x</sch:assert></sch:rule></sch:pattern>
<sch:diagnostics><sch:diagnostic id="d"><out:details xmlns:out="urn:out"><out:at><xsl:value-of ${xsl} select="path()"/></out:at></out:details></sch:diagnostic></sch:diagnostics>
<sch:properties><sch:property id="p"><out:copy xmlns:out="urn:out"><xsl:copy-of ${xsl} select="."/></out:copy></sch:property></sch:properties>`));
		assert.deepEqual(messages, ['2: SchXslt2: xsl:value-of isn\'t run in a message - it\'s copied into the report as it is, as is the out:at element it\'s in - use sch:value-of']);
		// xsl:value-of to sch:value-of, which SchXslt2 runs within other elements too - but not xsl:variable to sch:let, not allowed in a message
		assert.include(await fixed(prefixed(`<sch:pattern><sch:rule context="a"><sch:report test="true()"><out:at xmlns:out="urn:out"><xsl:value-of ${xsl} select="1"/></out:at></sch:report></sch:rule></sch:pattern>`), /xsl:value-of isn't run/),
			'<out:at xmlns:out="urn:out"><sch:value-of select="1"/></out:at>');
		const file = path.join(dir, `message${count++}.sch`);
		fs.writeFileSync(file, prefixed(`<sch:pattern><sch:rule context="a"><sch:report test="true()"><out:at xmlns:out="urn:out"><xsl:variable ${xsl} name="v" select="1"/></out:at></sch:report></sch:rule></sch:pattern>`));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = (await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration)).filter((d) => d.code === SchXslt2Checks.notRunCode);
		assert.lengthOf(diagnostics, 1);
		assert.deepEqual(SchXslt2Checks.codeActions(document, diagnostics), []);
	});

	test('modes: no problem for a mode with no template rule in a message, whose XSLT isn\'t run - but one in an xsl:function', async () => {
		const messages = await problems(prefixed(`<sch:ns prefix="f" uri="urn:f"/>
<xsl:function ${xsl} name="f:x"><xsl:apply-templates select="." mode="nope"/></xsl:function>
<sch:pattern><sch:rule context="a"><sch:assert test="f:x()" diagnostics="d">x</sch:assert></sch:rule></sch:pattern>
<sch:diagnostics><sch:diagnostic id="d"><out:at xmlns:out="urn:out"><xsl:apply-templates ${xsl} select="." mode="schematron-get-full-path"/></out:at></sch:diagnostic></sch:diagnostics>`));
		assert.deepEqual(messages.filter((m) => m.includes('No template rule')), ["2: XSLT: No template rule has the mode 'nope'"]);
	});

	test('SchXslt2: a subject that is a sequence - path() with more than one argument - an error', async () => {
		assert.deepEqual(await problems(unprefixed(`<pattern><rule context="a" subject="., ../b">
<assert test="true()" subject="(., ../b)[1]">x</assert>
<report test="false()" subject=". , ../b, ../c">y</report>
<assert test="true()" subject="f(., 'a,b') (: x, y :)">z</assert>
</rule></pattern>`)).then((m) => m.filter((p) => p.includes('subject'))), [
			'1: SchXslt2: the subject is a sequence - SchXslt2 reports the location with path(., ../b), a call with 2 arguments that fails (XPST0017): use one node',
			'3: SchXslt2: the subject is a sequence - SchXslt2 reports the location with path(. , ../b, ../c), a call with 3 arguments that fails (XPST0017): use one node'
		]);
		assert.strictEqual(SchXslt2Checks.topLevelCommas('concat("a,", \'b\'\',\'), [1, 2], map { 1: 2, 3: 4 }'), 2);
	});

	test('SchXslt2: a schema written for the ISO Schematron skeleton with allow-foreign - one note, with more than one sign', async () => {
		const body = `<sch:pattern><sch:rule context="a"><sch:assert test="$v" diagnostics="d">x</sch:assert></sch:rule></sch:pattern>
<sch:diagnostics><sch:diagnostic id="d"><out:where xmlns:out="urn:out"><xsl:apply-templates ${xsl} select="." mode="schematron-get-full-path"/></out:where></sch:diagnostic></sch:diagnostics>`;
		const note = (messages: string[]) => messages.filter((m) => m.includes('ISO Schematron skeleton'));
		assert.deepEqual(note(await problems(prefixed(`<xsl:variable ${xsl} name="v" select="1"/>\n${body}`))), [
			'0: SchXslt2: the schema seems to be written for the ISO Schematron skeleton (iso_schematron_skeleton_for_saxon.xsl) with allow-foreign="true", which SchXslt2 doesn\'t emulate - it has a top-level xsl:variable; a mode the skeleton generates, e.g. schematron-get-full-path; XSLT run in a message, within other elements, e.g. xsl:apply-templates in out:where'
		]);
		// one sign: no note
		assert.deepEqual(note(await problems(prefixed(`<xsl:variable ${xsl} name="v" select="1"/>\n<sch:pattern><sch:rule context="a"><sch:assert test="$v">x</sch:assert></sch:rule></sch:pattern>`))), []);
	});

	test('SchXslt2: quick fix - xsl:variable with content and as to sch:let with the content, but not without as, whose value is a document node', async () => {
		assert.include(await fixed(unprefixed(`<xsl:variable ${xsl} name="v" as="element()*"><a n="1"/><b/></xsl:variable>`), /xsl:variable is ignored/),
			'<let name="v" as="element()*"><a n="1"/><b/></let>');
		// without as, or with an attribute value template or XSLT in the content: only moved to a module
		for (const variable of [`<xsl:variable ${xsl} name="v"><a/></xsl:variable>`, `<xsl:variable ${xsl} name="v" as="element()"><a n="{1}"/></xsl:variable>`,
			`<xsl:variable ${xsl} name="v" as="element()"><a><xsl:value-of select="1"/></a></xsl:variable>`]) {
			const file = path.join(dir, `content${count++}.sch`);
			fs.writeFileSync(file, unprefixed(variable));
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
			const diagnostics = (await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration)).filter((d) => d.code === SchXslt2Checks.ignoredCode);
			assert.deepEqual(SchXslt2Checks.codeActions(document, diagnostics).map((a) => [a.title, !!a.isPreferred]), [[`Move to an included XSLT module, content${count - 1}-declarations.xsl`, true]], variable);
		}
	});

	test('SchXslt2: quick fix - a top-level declaration moved to an included XSLT module: new, with the schema\'s namespaces, or the one it includes', async () => {
		const folder = fs.mkdtempSync(path.join(dir, 'move-'));
		const file = path.join(folder, 'rules.sch');
		const schema = `<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f" queryBinding="xslt2">
  <sch:ns prefix="nem" uri="urn:nem"/>
  <xsl:variable name="lookup">
    <nem:items>
      <nem:item name="a">A</nem:item>
    </nem:items>
  </xsl:variable>
  <xsl:template match="nem:item" mode="m"/>
  <sch:pattern><sch:rule context="a"><sch:assert test="$lookup">x</sch:assert></sch:rule></sch:pattern>
</sch:schema>`;
		fs.writeFileSync(file, schema);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const moduleUri = vscode.Uri.file(path.join(folder, 'rules-declarations.xsl'));
		const diagnostics = (await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration)).filter((d) => d.code === SchXslt2Checks.ignoredCode);
		assert.lengthOf(diagnostics, 2);
		const edited = (action: vscode.CodeAction, uri: vscode.Uri, from: string) => action.edit!.get(uri).map((e) => [e.range, e.newText] as const)
			.sort((a, b) => b[0].start.compareTo(a[0].start))
			.reduce((text, [range, newText]) => {
				const lines = text.split('\n');
				const offset = (p: vscode.Position) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
				return text.substring(0, offset(range.start)) + newText + text.substring(offset(range.end));
			}, from);
		const [one, all] = SchXslt2Checks.codeActions(document, [diagnostics[0]]);
		assert.deepEqual([one.title, all.title], ['Move to an included XSLT module, rules-declarations.xsl',
			'Move each ignored top-level XSLT declaration to an included XSLT module, rules-declarations.xsl (2)']);
		assert.strictEqual(edited(one, document.uri, schema), schema.replace(/<xsl:variable[\s\S]*?<\/xsl:variable>/, '<xsl:include href="rules-declarations.xsl"/>'));
		assert.strictEqual(edited(one, moduleUri, ''), `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f" xmlns:nem="urn:nem" exclude-result-prefixes="#all" version="2.0">
  <!-- declarations moved from rules.sch: SchXslt2 only copies some XSLT declarations of a schema into its validation stylesheet, xsl:include among them -->
  <xsl:variable name="lookup">
    <nem:items>
      <nem:item name="a">A</nem:item>
    </nem:items>
  </xsl:variable>
</xsl:stylesheet>
`);
		// both: the template's line removed
		assert.notInclude(edited(all, document.uri, schema), 'xsl:template');
		assert.include(edited(all, moduleUri, ''), '  </xsl:variable>\n  <xsl:template match="nem:item" mode="m"/>\n</xsl:stylesheet>');

		// the module, once it's there and included: the declaration added to it, and removed from the schema
		const module = '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="2.0">\n  <xsl:variable name="lookup" select="1"/>\n</xsl:stylesheet>\n';
		fs.writeFileSync(moduleUri.fsPath, module);
		const includingFile = path.join(folder, 'rules2.sch');
		const including = schema.replace('<xsl:variable', '<xsl:include href="rules2-declarations.xsl"/>\n  <xsl:variable').replace(/lookup/g, 'other');
		fs.writeFileSync(includingFile, including);
		fs.writeFileSync(path.join(folder, 'rules2-declarations.xsl'), module);
		const includingDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(includingFile));
		const ignored = (await moduleDiagnostics.call(XsltSymbolProvider, includingDocument, false, SchConfiguration.configuration)).filter((d) => d.code === SchXslt2Checks.ignoredCode);
		const [move] = SchXslt2Checks.codeActions(includingDocument, [ignored.find((d) => d.message.includes('xsl:template'))!]);
		assert.strictEqual(edited(move, includingDocument.uri, including), including.replace('  <xsl:template match="nem:item" mode="m"/>\n', ''));
		assert.strictEqual(edited(move, vscode.Uri.file(path.join(folder, 'rules2-declarations.xsl')), module), module.replace('</xsl:stylesheet>', '  <xsl:template match="nem:item" mode="m"/>\n</xsl:stylesheet>'));
	});

	test('SchXslt2: a variable declared in an included XSLT module is in scope, as SchXslt2 copies xsl:include', async () => {
		const folder = fs.mkdtempSync(path.join(dir, 'included-'));
		fs.writeFileSync(path.join(folder, 'm.xsl'), '<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0"><xsl:variable name="lookup"><a/></xsl:variable></xsl:stylesheet>');
		const file = path.join(folder, 'rules.sch');
		fs.writeFileSync(file, unprefixed(`<xsl:include ${xsl} href="m.xsl"/>\n<let name="items" value="$lookup/a"/>\n<pattern><rule context="a"><assert test="$items and $nope">x</assert></rule></pattern>`));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration);
		assert.deepEqual(diagnostics.filter((d) => d.severity !== vscode.DiagnosticSeverity.Hint).map((d) => `${d.range.start.line}: ${d.message}`), ['3: XPath: The variable/parameter: $nope cannot be resolved here, but it may be defined in an external module.']);
	});

	test('SchXslt2: a prefix not declared with sch:ns - one problem, with a quick fix adding the sch:ns', async () => {
		const content = `<schema xmlns="http://purl.oclc.org/dsdl/schematron" xmlns:f="urn:f" queryBinding="xslt3">
  <ns prefix="g" uri="urn:g"/>
  <pattern><rule context="a"><assert test="xs:integer(@n) gt 0 and f:x()">x</assert></rule></pattern>
</schema>`;
		assert.deepEqual(await problems(content), [
			"2: XPath: The prefix 'xs' isn't declared with sch:ns - SchXslt2 declares only the sch:ns prefixes in its validation stylesheet, not those declared with xmlns",
			"2: XPath: The prefix 'f' isn't declared with sch:ns - SchXslt2 declares only the sch:ns prefixes in its validation stylesheet, not those declared with xmlns"
		]);
		// a known namespace, e.g. xs - or the namespace an xmlns declares for the prefix
		assert.include(await fixed(content, /prefix 'xs'/), '<ns prefix="g" uri="urn:g"/>\n  <ns prefix="xs" uri="http://www.w3.org/2001/XMLSchema"/>');
		assert.include(await fixed(content, /prefix 'f'/), '<ns prefix="f" uri="urn:f"/>');
	});

	test('SchXslt2: an included module that declares the unnamed mode with use-accumulators, or accumulators', async () => {
		fs.writeFileSync(path.join(dir, 'modes.xsl'), `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
<xsl:mode use-accumulators="#all"/><xsl:accumulator name="acc" initial-value="0"><xsl:accumulator-rule match="a" select="$value + 1"/></xsl:accumulator></xsl:stylesheet>`);
		const file = path.join(dir, `include${count++}.sch`);
		fs.writeFileSync(file, unprefixed(`<xsl:include ${xsl} href="modes.xsl"/>`));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = SchXslt2Checks.problems(document);
		assert.deepEqual(diagnostics.map((d) => [vscode.DiagnosticSeverity[d.severity], /XTSE0545/.test(d.message) || /accumulator acc/.test(d.message)]),
			[['Error', true], ['Warning', true]]);
	});

	test('not reported: foreign elements, e.g. Schematron QuickFix\'s, with their attributes - and Schematron elements within them', async () => {
		assert.deepEqual(await problems(`<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" xmlns:sqf="http://www.schematron-quickfix.com/validator/process" queryBinding="xslt3">
<sch:pattern><sch:rule context="a"><sch:assert test="@id" sqf:fix="add-id">x</sch:assert>
<sqf:fix id="add-id"><sqf:description><sqf:title>Add <sch:value-of select="name()"/></sqf:title></sqf:description><sqf:add node-type="attribute" target="id" select="'1'"/></sqf:fix>
</sch:rule></sch:pattern>
<sch:properties><sch:property id="p"><user-data><elem1 id="i">x</elem1></user-data></sch:property></sch:properties>
<sch:pattern><sch:rule context="b"><sch:let name="v"><function xmlns="http://www.w3.org/2012/xquery">x</function></sch:let><sch:assert test="$v">x</sch:assert></sch:rule></sch:pattern></sch:schema>`), []);
	});

	test('not reported: a file sch:include includes, whose outermost element is, e.g., sch:pattern', async () => {
		assert.deepEqual(await problems(`<sch:pattern xmlns:sch="http://purl.oclc.org/dsdl/schematron"><sch:rule context="a"><sch:report test="b">x</sch:report></sch:rule></sch:pattern>`), []);
	});

	test('not reported: SchXslt2\'s $schxslt:phase, severity as a variable or another value, and other query bindings', async () => {
		assert.deepEqual(await problems(`<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt4"><ns prefix="schxslt" uri="http://dmaus.name/ns/2023/schxslt"/>
<let name="sev" value="'info'"/>
<pattern><rule context="a"><report test="$schxslt:phase eq 'A' and identity(1)" severity="$sev">x</report><assert test="1" severity="custom">x</assert></rule></pattern></schema>`), []);
		// XQuery's functions, e.g. local:add, declared in XQuery
		assert.deepEqual(await problems(`<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xquery31"><pattern><rule context="//a"><report test="local:add(0, 1)">x</report></rule></pattern></schema>`), []);
	});

	test('XQuery binding: a rule context that\'s a relative path selects from the document node - reported, with a quick fix inserting //', async () => {
		const xquery = (contexts: string[]) => `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xquery31"><pattern>${contexts.map((c) => `<rule context="${c}"><assert test="1">x</assert></rule>`).join('')}</pattern></schema>`;
		const relative = ['foo', 'p:foo[@a]', '@id', '*', 'child::foo', 'text()', 'a | b/c', '(a | //b)/c', 'a union b', "foo[. = 'x | y']", 'foo[. = &quot;a|b&quot;]'];
		const anchored = ['//foo', '/foo', '$nodes', 'key(\'k\', \'v\')', 'root()//a', '.', 'descendant::foo', '//a | //b', 'for $x in //a return $x', "'a'"];
		const file = path.join(dir, `xquery${count++}.sch`);
		fs.writeFileSync(file, xquery([...relative, ...anchored]));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = SchXQueryContext.problems(document);
		assert.deepEqual(diagnostics.map((d) => document.getText(d.range)), relative);
		assert.isTrue(diagnostics.every((d) => d.severity === vscode.DiagnosticSeverity.Information));
		assert.match(diagnostics[0].message, /'foo' selects only a root element.*: use \/\/foo$/);
		assert.match(diagnostics[2].message, /'@id' selects nothing/);
		// the quick fix: // before each branch from the document node
		const fixed = SchXQueryContext.codeActions(document, diagnostics).map((action) => {
			const edits = action.edit!.get(document.uri).map((e) => [document.offsetAt(e.range.start), e.newText] as const).sort((a, b) => b[0] - a[0]);
			const range = action.diagnostics![0].range;
			const start = document.offsetAt(range.start);
			return edits.reduce((value, [offset, insert]) => value.substring(0, offset - start) + insert + value.substring(offset - start), document.getText(range));
		});
		assert.deepEqual(fixed, ['//foo', '//p:foo[@a]', '//@id', '//*', '//child::foo', '//text()', '//a | //b/c', '(//a | //b)/c', '//a union //b', "//foo[. = 'x | y']", '//foo[. = &quot;a|b&quot;]']);
		// not with an XSLT binding, where the context is a pattern
		const xslt = path.join(dir, `xquery${count++}.sch`);
		fs.writeFileSync(xslt, xquery(relative).replace('xquery31', 'xslt3'));
		assert.lengthOf(SchXQueryContext.problems(await vscode.workspace.openTextDocument(vscode.Uri.file(xslt))), 0);
	});

	test('Schematron 1.5: not ISO Schematron, which SchXslt2 validates with - and its pattern names aren\'t QNames', async () => {
		assert.deepEqual(await problems(`<s:schema xmlns:s="http://www.ascc.net/xml/schematron"><s:pattern name="A 'quoted' constraint"><s:rule context="a"><s:assert test="b">x</s:assert></s:rule></s:pattern></s:schema>`),
			["0: SchXslt2: this isn't ISO Schematron, whose namespace is http://purl.oclc.org/dsdl/schematron - SchXslt2 doesn't validate with it"]);
	});

	test('ISO Schematron with Schematron 1.5\'s pattern name - e.g. its namespace changed by hand: quick fixes replace it with a title, one or each', async () => {
		const content = unprefixed(`<pattern name="First &amp; 'one'">
  <rule context="a"><assert test="b">x</assert></rule>
</pattern>
<pattern name="Second"/>
<pattern name="Titled"><title>Kept</title></pattern>`);
		const file = path.join(dir, `named${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostics = (await moduleDiagnostics.call(XsltSymbolProvider, document, false, SchConfiguration.configuration)).filter((d) => /'name'$/.test(d.message));
		assert.lengthOf(diagnostics, 3, diagnostics.map((d) => d.message).join('\n'));
		const actions = SchXslt2Checks.codeActions(document, [diagnostics[0]]);
		assert.deepEqual(actions.map((a) => a.title), ['Replace name with a title - Schematron 1.5\'s name', 'Replace each pattern\'s name with a title (3)']);
		const applied = (action: vscode.CodeAction) => action.edit!.get(document.uri).map((edit) => [document.offsetAt(edit.range.start), document.offsetAt(edit.range.end), edit.newText] as const)
			.sort((a, b) => b[0] - a[0]).reduce((text, [start, end, newText]) => text.substring(0, start) + newText + text.substring(end), content);
		assert.strictEqual(applied(actions[0]), content.replace(`<pattern name="First &amp; 'one'">\n  <rule`, `<pattern>\n  <title>First &amp; 'one'</title>\n  <rule`));
		const each = applied(actions[1]);
		assert.include(each, '<pattern><title>Second</title></pattern>');
		assert.include(each, '<pattern><title>Kept</title></pattern>');
		assert.deepEqual(await problems(each), []);
	});

	test('Schematron 1.5: the quick fix converts it to ISO Schematron - the namespace, a pattern\'s name as its title, and sch:key as xsl:key', async () => {
		const old = `<s:schema xmlns:s="http://www.ascc.net/xml/schematron">
  <s:key name='k' match="item" path='@code = "a"'/>
  <s:pattern name="Item &amp; 'code' constraint">
    <s:rule context="item"><s:assert test="key('k', @id)">x</s:assert></s:rule>
  </s:pattern>
  <s:pattern name="Empty"/>
  <s:pattern name="Titled"><s:title>The title</s:title><s:rule context="b" xmlns:s="http://www.ascc.net/xml/schematron"><s:report test="c">y</s:report></s:rule></s:pattern>
</s:schema>`;
		const iso = await fixed(old, /isn't ISO Schematron/);
		assert.strictEqual(iso, `<s:schema xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:s="http://purl.oclc.org/dsdl/schematron">
  <xsl:key name="k" match="item" use="@code = &quot;a&quot;"/>
  <s:pattern>
    <s:title>Item &amp; 'code' constraint</s:title>
    <s:rule context="item"><s:assert test="key('k', @id)">x</s:assert></s:rule>
  </s:pattern>
  <s:pattern><s:title>Empty</s:title></s:pattern>
  <s:pattern><s:title>The title</s:title><s:rule context="b" xmlns:s="http://purl.oclc.org/dsdl/schematron"><s:report test="c">y</s:report></s:rule></s:pattern>
</s:schema>`);
		// ISO Schematron, with no problems
		assert.deepEqual(await problems(iso), []);
	});

	test('the problems are in the Problems view for a Schematron file open in an editor', async () => {
		const file = path.join(dir, `published${count++}.sch`);
		fs.writeFileSync(file, unprefixed('<pattern><rule context="a"><assert test="$undeclared">x</assert></rule></pattern>'));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		await vscode.window.showTextDocument(document);
		let messages: string[] = [];
		for (let i = 0; i < 50 && messages.length === 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 100));
			messages = vscode.languages.getDiagnostics(document.uri).map((d) => d.message);
		}
		await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
		assert.deepEqual(messages, ['XPath: The variable/parameter $undeclared cannot be resolved']);
	});

	test('variables: an abstract rule and the rules extending it share their sch:let - as SchXslt2 copies its content into them', async () => {
		assert.deepEqual(await problems(unprefixed(`<pattern>
<rule abstract="true" id="base"><let name="fromBase" value="1"/></rule>
<rule abstract="true" id="ar"><extends rule="base"/><let name="fromAbstract" value="1"/><assert test="$fromExtender + $fromBase gt 0">x</assert></rule>
<rule context="a"><let name="fromExtender" value="1"/><extends rule="ar"/><assert test="$fromAbstract + $fromBase + $undeclared gt 0">x</assert></rule>
<rule context="b"><assert test="$fromAbstract">x</assert></rule></pattern>`)),
		['4: XPath: The variable/parameter $undeclared cannot be resolved', '5: XPath: The variable/parameter $fromAbstract cannot be resolved']);
	});

	test('references: errors where SchXslt2 stops, and warnings where it ignores the reference - with the ids of included files', async () => {
		fs.writeFileSync(path.join(dir, 'included-pattern.sch'), `<pattern xmlns="http://purl.oclc.org/dsdl/schematron" abstract="true" id="inc"><rule context="$c"><assert test="1">x</assert></rule></pattern>`);
		const messages = await problems(unprefixed(`<phase id="ph"><active pattern="p"/><active pattern="nope"/><active pattern="ap"/></phase>
<pattern abstract="true" id="ap"><param name="needed"/><param name="optional" value="1"/><rule context="$needed"><assert test="$optional">x</assert></rule></pattern>
<include href="included-pattern.sch"/>
<pattern id="p" is-a="ap"><param name="needed" value="a"/><param name="old-style" value="1"/></pattern>
<pattern id="p2" is-a="ap"/>
<pattern id="p3" is-a="inc"><param name="c" value="b"/></pattern>
<pattern id="p4" is-a="p"/>
<group id="g" is-a="ap"/>
<pattern id="p5" is-a="missing"/>
<pattern id="p6"><rule abstract="true" id="ar"><assert test="1" diagnostics="d1 dx" properties="px">x</assert></rule>
<rule context="a" id="r"><extends rule="ar"/><extends rule="r"/><extends rule="gone"/><assert test="1" id="p6">x</assert></rule></pattern>
<diagnostics><diagnostic id="d1">d</diagnostic></diagnostics>`));
		assert.deepEqual(messages.filter((m) => m.includes('SchXslt2:')).sort(), [
			'1: SchXslt2: no pattern or group has the id nope - the phase has no pattern with it',
			'1: SchXslt2: the pattern ap is abstract - only the patterns with is-a for it are run',
			'5: SchXslt2: the abstract pattern ap declares the parameter needed, with no value - supply it with sch:param',
			'7: SchXslt2: the pattern p isn\'t an abstract pattern - is-a must be the id of one',
			'8: SchXslt2: the pattern ap isn\'t an abstract group - is-a must be the id of one',
			'9: SchXslt2: no abstract pattern has the id missing',
			'10: SchXslt2: the id p6 isn\'t unique in the schema',
			'10: SchXslt2: no diagnostic has the id dx - it\'s left out of the report',
			'10: SchXslt2: no property has the id px - it\'s left out of the report',
			'11: SchXslt2: the rule r isn\'t abstract - extends must be the id of an abstract rule',
			'11: SchXslt2: no abstract rule has the id gone',
			'11: SchXslt2: the id p6 isn\'t unique in the schema'
		].sort());
	});

	test('references: Go to Definition from is-a, extends\' rule, active\'s pattern and diagnostics - also into an included file', async () => {
		fs.writeFileSync(path.join(dir, 'included-pattern2.sch'), `<pattern xmlns="http://purl.oclc.org/dsdl/schematron" abstract="true" id="inc2"/>`);
		const content = unprefixed(`<phase id="ph"><active pattern="p"/></phase>
<include href="included-pattern2.sch"/>
<pattern id="p" is-a="inc2"/>
<pattern id="q"><rule abstract="true" id="ar"/><rule context="a"><extends rule="ar"/><assert test="1" diagnostics="d1">x</assert></rule></pattern>
<diagnostics><diagnostic id="d1">d</diagnostic></diagnostics>`);
		const file = path.join(dir, `definition${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const at = (text: string) => document.positionAt(content.indexOf(text) + text.length - 1);
		const target = (text: string) => SchReferences.definition(document, at(text))?.map((l) => `${path.basename(l.uri.fsPath)}:${l.range.start.line}:${l.range.start.character}`);
		assert.deepEqual(target('pattern="p'), [`${path.basename(file)}:3:0`]);
		assert.deepEqual(target('is-a="inc2'), ['included-pattern2.sch:0:0']);
		assert.deepEqual(target('rule="ar'), [`${path.basename(file)}:4:16`]);
		assert.deepEqual(target('diagnostics="d1'), [`${path.basename(file)}:5:13`]);
	});

	test('links: the files of sch:include, sch:extends href and xsl:include - and one that isn\'t found is reported', async () => {
		fs.writeFileSync(path.join(dir, 'linked-pattern.sch'), `<pattern xmlns="http://purl.oclc.org/dsdl/schematron" id="lp"/>`);
		fs.writeFileSync(path.join(dir, 'linked-library.sch'), `<library xmlns="http://purl.oclc.org/dsdl/schematron"><rules><rule abstract="true" id="lr"/></rules></library>`);
		fs.writeFileSync(path.join(dir, 'linked.xsl'), `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>`);
		const content = unprefixed(`<include href="linked-pattern.sch"/>
<extends href="linked-library.sch#lr"/>
<xsl:include ${xsl} href="linked.xsl"/>
<include href="missing.sch"/>`);
		const file = path.join(dir, `links${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', document.uri);
		// not VS Code's own links for URIs, e.g. the namespaces' - and an xsl:include's link includes the quotes
		assert.deepEqual(links.filter((l) => l.target?.scheme === 'file').map((l) => `${document.getText(l.range).replace(/"/g, '')} ${path.basename(l.target!.fsPath)}`).sort(),
			['linked-library.sch linked-library.sch', 'linked-pattern.sch linked-pattern.sch', 'linked.xsl linked.xsl', 'missing.sch missing.sch']);
		assert.include(await problems(content), "4: SchXslt2: the file missing.sch isn't found");
	});

	test('required attributes: an error where SchXslt2 fails without it, else a warning - not within a foreign element', async () => {
		const messages = await problems(unprefixed(`<ns prefix="f"/>
<param name="p"/>
<phase><active/></phase>
<pattern abstract="true"><param name="c"/><rule context="$c"><assert test="1">x</assert></rule></pattern>
<pattern is-a="x" id="i"><param name="c"/></pattern>
<pattern id="p1"><rule><let value="1"/><assert>x <value-of/><span>s</span></assert><report test="1">y</report></rule>
<rule abstract="true"><extends/></rule></pattern>
<include/>
<diagnostics><diagnostic>d</diagnostic></diagnostics>
<properties><property>p<user-data xmlns="urn:data"><span/></user-data></property></properties>`));
		const required = messages.filter((m) => m.includes('must have'));
		assert.deepEqual(required, [
			"1: Schematron: ns must have a 'uri' attribute - SchXslt2 fails without it",
			"2: Schematron: param must have a 'value' attribute - ISO Schematron requires it",
			"3: Schematron: phase must have a 'id' attribute - ISO Schematron requires it",
			"3: Schematron: active must have a 'pattern' attribute - ISO Schematron requires it",
			"4: Schematron: pattern must have a 'id' attribute - ISO Schematron requires it",
			"5: Schematron: param must have a 'value' attribute - SchXslt2 fails without it",
			"6: Schematron: rule must have a 'context' attribute - SchXslt2 fails without it",
			"6: Schematron: let must have a 'name' attribute - SchXslt2 fails without it",
			"6: Schematron: assert must have a 'test' attribute - SchXslt2 fails without it",
			"6: Schematron: value-of must have a 'select' attribute - SchXslt2 fails without it",
			"6: Schematron: span must have a 'class' attribute - ISO Schematron requires it",
			"7: Schematron: rule must have a 'id' attribute - ISO Schematron requires it",
			"7: Schematron: extends must have one of the attributes 'rule', 'href' - ISO Schematron requires it",
			"8: Schematron: include must have a 'href' attribute - SchXslt2 fails without it",
			"9: Schematron: diagnostic must have a 'id' attribute - ISO Schematron requires it",
			"10: Schematron: property must have a 'id' attribute - ISO Schematron requires it"
		]);
		// the quick fix adds the attribute
		const file = path.join(dir, `required${count++}.sch`);
		fs.writeFileSync(file, unprefixed('<pattern><rule><assert test="1">x</assert></rule></pattern>'));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const diagnostic = SchRequired.problems(document)[0];
		const action = SchRequired.codeActions(document, [diagnostic])[0];
		assert.strictEqual(action.title, "Add a 'context' attribute");
	});

	test('element completion: each form of an element has the attributes it requires', async () => {
		const placed: [string, string][] = [['ns', 'schema'], ['param', 'schema'], ['param', 'pattern'], ['let', 'schema'], ['let', 'rule'], ['phase', 'schema'],
			['active', 'phase'], ['pattern', 'schema'], ['group', 'schema'], ['rule', 'pattern'], ['assert', 'rule'], ['report', 'rule'], ['extends', 'rule'],
			['extends', 'schema'], ['include', 'schema'], ['value-of', 'assert'], ['name', 'assert'], ['span', 'assert'], ['diagnostic', 'diagnostics'],
			['property', 'properties'], ['dir', 'p'], ['title', 'schema']];
		for (const [element, parent] of placed) {
			const snippets = SchSnippets.forElement(`sch:${element}`, parent);
			assert.isNotEmpty(snippets, element);
			for (const snippet of snippets!) {
				const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(snippet.body)?.[1];
				// a parameter in a pattern: one with is-a, which requires a value
				const requirements = SchRequired.ruleFor(element, parent, attribute, (name) => name === 'is-a' ? 'p' : undefined);
				for (const requirement of requirements) {
					assert.isTrue(requirement.oneOf.some((name) => attribute(name) !== undefined), `${snippet.label}: ${snippet.body}`);
				}
			}
		}
	});

	test('element completion: the forms of an element, with the file\'s prefix for Schematron - or none', async () => {
		const forms = async (content: string) => {
			const offset = content.indexOf('|');
			const file = path.join(dir, `forms${count++}.sch`);
			fs.writeFileSync(file, content.replace('|', ''));
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
			const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(offset));
			return new Map(list.items.map((item) => [typeof item.label === 'string' ? item.label : item.label.label, (item.insertText as vscode.SnippetString | undefined)?.value]));
		};
		const unprefixedForms = await forms(unprefixed('<pattern>\n<|\n</pattern>'));
		assert.strictEqual(unprefixedForms.get('rule'), 'rule context="$1">\n\t$0\n</rule>');
		assert.strictEqual(unprefixedForms.get('rule (abstract)'), 'rule abstract="true" id="$1">\n\t$0\n</rule>');
		const prefixedForms = await forms(prefixed('<sch:pattern><sch:rule context="a">\n<|\n</sch:rule></sch:pattern>'));
		assert.strictEqual(prefixedForms.get('sch:assert'), 'sch:assert test="$1">$2</sch:assert>$0');
		assert.strictEqual(prefixedForms.get('sch:let'), 'sch:let name="$1" value="$2"/>$0');
	});

	test('hover: references, rules, assertions, variables and elements - and a function\'s signature, as in a stylesheet', async () => {
		const content = unprefixed(`<let name="max" value="10"/>
<phase id="ph"><active pattern="p1"/></phase>
<pattern abstract="true" id="ap"><title>Tables</title><param name="table"/><param name="limit" value="5"/>
<rule context="$table"><assert test="count(row) le $limit">x</assert></rule></pattern>
<pattern id="pi" is-a="ap"><param name="table" value="tbl"/></pattern>
<pattern id="p1"><title>Rows</title>
<rule abstract="true" id="ar"><let name="n" value="count(*)"/><assert test="$n gt 0">empty</assert></rule>
<rule context="row[@a]"><assert test="1">x</assert></rule>
<rule context="row"><extends rule="ar"/><let name="v" value="@v"/><assert test="$v le $max and $n gt 0" diagnostics="d1" severity="warning">Row <value-of select="@id"/> too big</assert></rule>
</pattern>
<diagnostics><diagnostic id="d1">See <name/> for details</diagnostic></diagnostics>`);
		const file = path.join(dir, `hover${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		// the hover's text at the end of the text found - after the text before it, when given
		const hover = async (text: string, after = '') => {
			const offset = content.indexOf(text, content.indexOf(after)) + text.length - 1;
			const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(offset));
			// as shown: without the escapes of Markdown characters in text
			return hovers.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n').replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, '$1');
		};
		const isA = await hover('is-a="ap');
		assert.include(isA, 'abstract pattern ap');
		assert.include(isA, '`$table`: `tbl`');
		assert.include(isA, '`$limit`: `5` - the default');
		assert.include(isA, 'rule `tbl`');
		assert.include(isA, 'assert `count(row) le 5`');
		const extendsHover = await hover('rule="ar');
		assert.include(extendsHover, 'let `$n` := `count(*)`');
		assert.include(extendsHover, 'assert `$n gt 0`');
		assert.include(await hover('pattern="p1'), 'Rows');
		assert.include(await hover('diagnostics="d1'), 'See {name()} for details');
		const rule = await hover('<rule', '<rule context="row">');
		assert.include(rule, 'a node is handled by this rule only if it doesn\'t match an earlier rule');
		assert.include(rule, '`row[@a]`');
		// not the abstract rule, which has no context
		assert.notInclude(rule, '- ``');
		assert.include(rule, 'extends `ar`');
		const assertion = await hover('<assert', '<rule context="row">');
		assert.include(assertion, 'Reported when the test is **false**');
		assert.include(assertion, 'severity: `warning`');
		assert.include(assertion, 'Row {@id} too big');
		assert.include(assertion, 'Diagnostic `d1`: See {name()} for details');
		assert.include(await hover('$max'), 'let $max := 10');
		assert.include(await hover('$max'), 'the schema - global');
		assert.include(await hover('$n', 'test="$v'), 'let $n := count(*)');
		assert.include(await hover('$limit', 'le '), 'Parameter of the abstract pattern `ap`');
		assert.include(await hover('$limit', 'le '), '`pi`: not supplied');
		assert.include(await hover('<phase'), 'A phase');
		// a built-in function, as in a stylesheet
		assert.include(await hover('count', 'count(row)'), 'count(');
	});

	test('hover: an abstract pattern in an included file with another prefix, and a function of an included XSLT module', async () => {
		fs.writeFileSync(path.join(dir, 'hover-included.sch'), `<sch:pattern xmlns:sch="http://purl.oclc.org/dsdl/schematron" abstract="true" id="inc">
<sch:param name="c"/><sch:rule context="$c"><sch:report test="@x">x</sch:report></sch:rule></sch:pattern>`);
		fs.writeFileSync(path.join(dir, 'hover-functions.xsl'), `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f">
<xsl:function name="f:double"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function></xsl:stylesheet>`);
		const content = unprefixed(`<ns prefix="f" uri="urn:f"/><xsl:include ${xsl} href="hover-functions.xsl"/><include href="hover-included.sch"/>
<pattern id="i" is-a="inc"><param name="c" value="item"/></pattern>
<pattern><rule context="a"><assert test="f:double(1) eq 2">x</assert></rule></pattern>`);
		const file = path.join(dir, `hover${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const hover = async (text: string) => {
			const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(content.indexOf(text) + text.length - 1));
			return hovers.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n');
		};
		const isA = await hover('is-a="inc');
		assert.include(isA, 'rule `item`');
		assert.include(isA, 'report `@x`');
		assert.include(await hover('f:double'), 'f:double($n)');
		// in the included file: the values the including schema's patterns give its parameter
		SchIncludes.instance.buildFrom([file, path.join(dir, 'hover-included.sch')]);
		const included = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(dir, 'hover-included.sch')));
		const parameter = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', included.uri, included.positionAt(included.getText().indexOf('$c') + 1));
		const parameterText = parameter.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n').replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, '$1');
		assert.include(parameterText, 'Parameter of the abstract pattern `inc`');
		assert.include(parameterText, `\`i\` in \`${vscode.workspace.asRelativePath(file)}\`: \`item\``);
	});

	// with the Saxon jar setting, and XSpec's setting for syntax extensions, as given - restored afterwards
	const withSaxon = async <T>(saxonJar: string, allowSyntaxExtensions: string | undefined, run: () => Promise<T>) => {
		const tasks = vscode.workspace.getConfiguration('XSLT.tasks');
		const xspec = vscode.workspace.getConfiguration('XSLT.xspec');
		const savedJar = tasks.inspect<string>('saxonJar')?.globalValue;
		const savedSetting = xspec.inspect<string>('allowSyntaxExtensions')?.globalValue;
		await tasks.update('saxonJar', saxonJar, vscode.ConfigurationTarget.Global);
		await xspec.update('allowSyntaxExtensions', allowSyntaxExtensions, vscode.ConfigurationTarget.Global);
		try {
			return await run();
		} finally {
			await tasks.update('saxonJar', savedJar, vscode.ConfigurationTarget.Global);
			await xspec.update('allowSyntaxExtensions', savedSetting, vscode.ConfigurationTarget.Global);
		}
	};
	const noteSchema = (noteAttributes = '', functionAttributes = '') => unprefixed(`<ns prefix="f" uri="urn:f"/>
<xsl:function ${xsl} name="f:double"${functionAttributes}><xsl:note${noteAttributes}>Doubles a number</xsl:note><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function>
<pattern><rule context="a"><assert test="f:double(1) eq 2">x</assert></rule></pattern>`);

	test('xsl:note: in a declaration SchXslt2 copies, it needs Saxon\'s syntax extensions - not with use-when="false()"', async () => {
		const count = (content: string) => SchXslt2Checks.notesNeedingExtensions(content).length;
		assert.strictEqual(count(noteSchema()), 1);
		assert.strictEqual(count(noteSchema(' use-when="false()"')), 0);
		assert.strictEqual(count(noteSchema(' use-when=" false( ) "')), 0);
		assert.strictEqual(count(noteSchema('', ' use-when="false()"')), 0);
		// a top-level note isn't copied - it's reported as ignored
		assert.strictEqual(count(unprefixed(`<xsl:note ${xsl}>x</xsl:note>`)), 0);
	});

	test('xsl:note: reported for Saxon-HE, a Saxon before 13 or XSpec\'s setting off - not for Saxon-PE 13, or with use-when="false()"', async () => {
		const file = path.join(dir, `note${count++}.sch`);
		fs.writeFileSync(file, noteSchema());
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const noteProblems = () => SchXslt2Checks.problems(document).filter((d) => d.code === SchXslt2Checks.noteCode).map((d) => d.message.replace(/ - Saxon reports.*/, ''));
		const needs = 'SchXslt2: xsl:note in its stylesheet needs Saxon\'s syntax extensions, which ';
		assert.deepEqual(await withSaxon('/opt/SaxonHE13-0J/saxon-he-13.0.jar', undefined, async () => noteProblems()), [needs + 'Saxon-HE doesn\'t have']);
		assert.deepEqual(await withSaxon('/opt/SaxonPE12-8J/saxon-pe-12.8.jar', undefined, async () => noteProblems()), [needs + 'Saxon 12 doesn\'t have for it - Saxon 13 or later is needed']);
		assert.deepEqual(await withSaxon('/opt/SaxonPE13-1J/saxon-pe-13.1.jar', 'off', async () => noteProblems()), [needs + 'the XSLT.xspec.allowSyntaxExtensions setting turns off']);
		assert.deepEqual(await withSaxon('/opt/SaxonPE13-1J/saxon-pe-13.1.jar', undefined, async () => noteProblems()), []);
		// the quick fix adds use-when="false()"
		await withSaxon('/opt/SaxonHE13-0J/saxon-he-13.0.jar', undefined, async () => {
			const diagnostic = SchXslt2Checks.problems(document).find((d) => d.code === SchXslt2Checks.noteCode)!;
			const action = SchXslt2Checks.codeActions(document, [diagnostic])[0];
			const edit = action.edit!.get(document.uri)[0];
			assert.strictEqual(edit.newText, ' use-when="false()"');
			assert.strictEqual(document.getText(new vscode.Range(edit.range.start.translate(0, -8), edit.range.start)), 'xsl:note');
		});
	});

	test('xsl:note: XSpec turns Saxon\'s syntax extensions on for a Schematron with one, by "auto" - as for queryBinding="xslt4"', async () => {
		const xspecFor = (schema: string) => {
			const sch = path.join(dir, `tested${count++}.sch`);
			fs.writeFileSync(sch, schema);
			const xspecPath = path.join(dir, `tests${count++}.xspec`);
			fs.writeFileSync(xspecPath, `<x:description xmlns:x="http://www.jenitennison.com/xslt/xspec" schematron="${path.basename(sch)}"/>`);
			return vscode.Uri.file(xspecPath);
		};
		await withSaxon('/opt/SaxonPE13-1J/saxon-pe-13.1.jar', undefined, async () => {
			assert.strictEqual(XSpecRunner.syntaxExtensionsValue(xspecFor(noteSchema())), 'on');
			assert.strictEqual(XSpecRunner.syntaxExtensionsValue(xspecFor(noteSchema(' use-when="false()"'))), 'off');
			assert.strictEqual(XSpecRunner.syntaxExtensionsValue(xspecFor('<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt4"/>')), 'on');
		});
	});

	// a document from the text, with the offset of the end of a text found in it - after another text, when given
	const opened = async (content: string) => {
		const file = path.join(dir, `ids${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const at = (text: string, after = '') => document.positionAt(content.indexOf(text, content.indexOf(after)) + text.length);
		return { document, at };
	};
	const labels = (items: vscode.CompletionItem[] | undefined) => (items ?? []).map((i) => typeof i.label === 'string' ? i.label : i.label.label).sort();

	test('ids: auto-completion of a reference - the ids of the elements it can refer to', async () => {
		const { document, at } = await opened(unprefixed(`<phase id="ph1"><active pattern=""/></phase><phase id="ph2"/>
<pattern abstract="true" id="ap"><param name="c"/><param name="d" value="1"/><rule context="$c"><assert test="$d">x</assert></rule></pattern>
<group abstract="true" id="ag"/>
<pattern id="pi" is-a=""><param name="c" value="a"/><param name=""/></pattern>
<pattern id="p1"><rule abstract="true" id="ar"/><rule context="a" id="concrete"><extends rule=""/><assert test="1" diagnostics="d1 ">x</assert></rule></pattern>
<diagnostics><diagnostic id="d1">d</diagnostic><diagnostic id="d2">d</diagnostic></diagnostics>`).replace('queryBinding="xslt3"', 'queryBinding="xslt3" defaultPhase=""'));
		assert.deepEqual(labels(SchReferences.completions(document, at('defaultPhase="'))), ['ph1', 'ph2']);
		assert.deepEqual(labels(SchReferences.completions(document, at('active pattern="'))), ['p1', 'pi']);
		assert.deepEqual(labels(SchReferences.completions(document, at('is-a="'))), ['ap']);
		assert.deepEqual(labels(SchReferences.completions(document, at('extends rule="'))), ['ar']);
		assert.deepEqual(labels(SchReferences.completions(document, at('diagnostics="d1 '))), ['d1', 'd2']);
		// in a pattern with is-a, the abstract pattern's parameters not given yet
		const instance = await opened(unprefixed(`<pattern abstract="true" id="ap"><param name="c"/><param name="d" value="1"/></pattern>
<pattern id="pi" is-a="ap"><param name="c" value="a"/><param name=""/></pattern>`));
		assert.deepEqual(labels(SchReferences.completions(instance.document, instance.at('<param name="', 'value="a"'))), ['d']);
	});

	test('ids: Find All References and Rename - in the schema and the files it includes - and a defaultPhase no phase has', async () => {
		fs.writeFileSync(path.join(dir, 'ids-included.sch'), `<pattern xmlns="http://purl.oclc.org/dsdl/schematron" id="inc" is-a="ap"/>`);
		const content = unprefixed(`<phase id="ph"><active pattern="ap"/></phase>
<include href="ids-included.sch"/>
<pattern abstract="true" id="ap"><rule context="a"><assert test="1">x</assert></rule></pattern>
<pattern id="p2" is-a="ap"/>`).replace('queryBinding="xslt3"', 'queryBinding="xslt3" defaultPhase="nophase"');
		const { document, at } = await opened(content);
		const where = (locations: vscode.Location[] | undefined) => (locations ?? []).map((l) => `${path.basename(l.uri.fsPath)}:${l.range.start.line}`).sort();
		const file = path.basename(document.uri.fsPath);
		assert.deepEqual(where(SchReferences.referenceLocations(document, at('id="a'), true)), [`${file}:1`, `${file}:3`, `${file}:4`, 'ids-included.sch:0'].sort());
		assert.deepEqual(where(SchReferences.referenceLocations(document, at('id="a'), false)), [`${file}:1`, `${file}:4`, 'ids-included.sch:0'].sort());
		const edit = SchReferences.rename(document, at('is-a="a'), 'table');
		assert.strictEqual(edit?.entries().reduce((sum, [, edits]) => sum + edits.length, 0), 4);
		assert.include(await problems(content), '0: SchXslt2: no phase has the id nophase - no pattern is active');
	});

	test('ids: Rename of an id in a list, e.g. diagnostics="d1 d2" - only that id, and its declaration', async () => {
		const content = unprefixed(`<pattern id="p1"><rule context="a">
<assert test="1" diagnostics="d1 d2" properties="pr1">x</assert><report test="0" diagnostics="d2  d1">y</report></rule></pattern>
<diagnostics><diagnostic id="d1">one</diagnostic><diagnostic id="d2">two</diagnostic></diagnostics>
<properties><property id="pr1">p</property></properties>`);
		const { document, at } = await opened(content);
		// the document's text with the edit's changes - all in this file
		const renamed = (edit: vscode.WorkspaceEdit | undefined) => {
			const entries = edit?.entries() ?? [];
			assert.deepEqual(entries.map(([uri]) => uri.fsPath), [document.uri.fsPath]);
			let text = document.getText();
			[...entries[0][1]].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start)).forEach((e) => {
				text = text.substring(0, document.offsetAt(e.range.start)) + e.newText + text.substring(document.offsetAt(e.range.end));
			});
			return text;
		};
		// from a reference in a list: the token only, with the other ids and the spacing kept
		const range = SchReferences.renameRange(document, at('diagnostics="d1 d2'));
		assert.strictEqual(document.getText(range), 'd2');
		const fromReference = renamed(SchReferences.rename(document, at('diagnostics="d1 d2'), 'dTwo'));
		assert.include(fromReference, 'diagnostics="d1 dTwo"');
		assert.include(fromReference, 'diagnostics="dTwo  d1"');
		assert.include(fromReference, '<diagnostic id="dTwo">two</diagnostic>');
		assert.include(fromReference, '<diagnostic id="d1">one</diagnostic>');
		// from the declaration: each list that refers to it
		const fromDeclaration = renamed(SchReferences.rename(document, at('diagnostic id="d1'), 'first'));
		assert.include(fromDeclaration, 'diagnostics="first d2"');
		assert.include(fromDeclaration, 'diagnostics="d2  first"');
		assert.include(fromDeclaration, '<diagnostic id="first">one</diagnostic>');
		// properties too - a different kind of id, so a diagnostic's id of the same name isn't changed
		const fromProperty = renamed(SchReferences.rename(document, at('properties="pr1'), 'prop'));
		assert.include(fromProperty, 'properties="prop"');
		assert.include(fromProperty, '<property id="prop">p</property>');
	});

	test('text value templates: an abstract pattern\'s parameter in them is replaced - as sch:value-of\'s select - renamed with it, and its hover', async () => {
		const content = withXsl(`<pattern abstract="true" id="ap"><param name="required"/><rule context="a">
<assert test="normalize-space($required)">needs {$required}</assert></rule></pattern>
<pattern id="p" is-a="ap"><param name="required" value="@name"/></pattern>`);
		try {
			XslLexer.schAllowExpandText = true;
			assert.deepEqual(await problems(content), []);
			// the parameter, its value, and its references in the test and the text value template
			const file = path.join(dir, `tvt-param${count++}.sch`);
			fs.writeFileSync(file, content);
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
			const edit = SchVariables.rename(document, document.positionAt(content.indexOf('name="required"') + 8), 'attr');
			assert.lengthOf(edit!.get(document.uri), 4);
			const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(content.indexOf('{$required}') + 3));
			assert.include(hovers.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n'), 'Parameter of the abstract');
		} finally {
			XslLexer.schAllowExpandText = false;
		}
	});

	test('text value templates: Go to Definition, Find All References, Rename and hover for the variables in them - with xsl:expand-text, and the setting', async () => {
		const content = withXsl(`<let name="limit" value="5"/>
<pattern id="p"><p>{$id} isn't a reference here</p><rule context="order"><let name="id" value="@id"/>
<assert test="@date">Order {$id} has {count(line[@price gt $limit])} lines<!-- {$id} --> {{$id}} {
  string-join(line/@product, '{$id}')}<emph>{$id}</emph></assert>
<report test="@x">Order <value-of select="$id"/></report>
</rule></pattern>`);
		const file = path.join(dir, `tvt-nav${count++}.sch`);
		fs.writeFileSync(file, content);
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
		const at = (text: string, after = '') => document.positionAt(content.indexOf(text, content.indexOf(after)) + 2);
		const where = (locations: vscode.Location[] | undefined) => (locations ?? []).map((l) => `${l.range.start.line}:${l.range.start.character}`).sort();
		const declaration = document.positionAt(content.indexOf('name="id"') + 7);
		const hover = async (position: vscode.Position) => (await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position))
			.flatMap((h) => h.contents.map((c) => typeof c === 'string' ? c : c.value)).join('\n');
		try {
			XslLexer.schAllowExpandText = true;
			// the declaration, the value-of, and two text value templates: not the sch:p of the pattern, a comment, {{ }}, a string literal
			const references = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, at('{$id}', 'Order'));
			assert.deepEqual(where(references), ['2:84', '3:29', '4:46', '5:43']);
			assert.deepEqual(where(await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, at('$id}', 'Order'))), ['2:84']);
			assert.deepEqual(where(await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, at('$limit'))), ['1:11']);
			const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, declaration, 'orderId');
			assert.deepEqual(where(edit.get(document.uri).map((e) => new vscode.Location(document.uri, e.range))), ['2:84', '3:29', '4:46', '5:43']);
			assert.include(await hover(at('$id}', 'Order')), 'let $id := @id');
			assert.include(await hover(at('$limit')), 'let $limit := 5');
			// not in text that isn't a text value template
			assert.strictEqual(await hover(at('$id}}')), '');
		} finally {
			XslLexer.schAllowExpandText = false;
		}
		// without the setting: text
		assert.deepEqual(where(await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, declaration)), ['2:84', '5:43']);
		assert.strictEqual(await hover(at('$id}', 'Order')), '');
	});

	test('variables: Go to Definition, Find All References and Rename - as SchXslt2 scopes them', async () => {
		const { document, at } = await opened(unprefixed(`<let name="max" value="10"/>
<pattern abstract="true" id="ap"><rule context="$table"><assert test="count(row) le $max">x</assert></rule></pattern>
<pattern id="pi" is-a="ap"><param name="table" value="tbl"/></pattern>
<pattern id="p1">
<rule abstract="true" id="ar"><assert test="$v gt 0 and $max">x</assert></rule>
<rule context="row"><let name="v" value="@v"/><extends rule="ar"/><assert test="$v le $max and '$v' ne ''">x</assert></rule>
<rule context="cell"><let name="max" value="5"/><assert test="$max">x</assert></rule>
</pattern>`));
		const where = (locations: vscode.Location[] | undefined) => (locations ?? []).map((l) => `${l.range.start.line}:${l.range.start.character}`).sort();
		// a global, not where a rule's own declaration of the name hides it
		const max = where(SchVariables.references(document, at('$m', '<rule context="row">'), true));
		assert.deepEqual(max, where([...SchVariables.references(document, at('name="m'), true)!]));
		assert.lengthOf(max, 4);
		assert.deepEqual(where(SchVariables.definition(document, at('$m', '<rule context="row">'))), where(SchVariables.definition(document, at('name="m'))));
		// a rule's, in the abstract rule it extends too - not in a string literal
		assert.lengthOf(SchVariables.references(document, at('$v', '<rule context="row">'), true)!, 3);
		// the hidden one: just the rule's own
		assert.lengthOf(SchVariables.references(document, at('$m', '<rule context="cell">'), true)!, 2);
		// an abstract pattern's parameter, with the sch:param of the pattern with is-a
		const edit = SchVariables.rename(document, at('$t'), 'element');
		assert.deepEqual(edit?.get(document.uri).map((e) => document.getText(e.range)), ['table', 'table']);
	});

	test('ids and variables: through VS Code - completion, Go to Definition, Find All References and Rename', async () => {
		const { document, at } = await opened(unprefixed(`<let name="max" value="10"/>
<pattern abstract="true" id="ap"><rule context="a"><assert test="$max">x</assert></rule></pattern>
<pattern id="pi" is-a="ap"/>`));
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, at('is-a="'));
		assert.deepEqual(labels(list.items), ['ap']);
		const definitions = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, at('$m'));
		assert.deepEqual(definitions.map((l) => l.range.start.line), [1]);
		const references = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, at('id="a'));
		assert.deepEqual(references.map((l) => l.range.start.line).sort(), [2, 3]);
		const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, at('$m'), 'limit');
		assert.deepEqual(edit.get(document.uri).map((e) => e.newText), ['limit', 'limit']);
	});

	test('validate: the node of an SVRL location - an element\'s name, or an attribute - with namespaces as they\'re declared', async () => {
		const xml = `<doc xmlns:f="urn:f">
  <item n="1"/>
  <item n="a" x="1"/>
  <f:item><g xmlns="urn:g"><h/></g>text</f:item>
</doc>`;
		const at = (location: string) => {
			const span = SchematronValidation.locate(xml, location);
			return span ? xml.substring(span.start, span.end) : undefined;
		};
		const offset = (location: string) => SchematronValidation.locate(xml, location)!.start;
		assert.strictEqual(at('/Q{}doc[1]'), 'doc');
		assert.strictEqual(offset('/Q{}doc[1]/Q{}item[2]'), xml.indexOf('item n="a"'));
		assert.strictEqual(at('/Q{}doc[1]/Q{}item[2]/@x'), 'x="1"');
		assert.strictEqual(at('/Q{}doc[1]/Q{urn:f}item[1]'), 'f:item');
		assert.strictEqual(offset('/Q{}doc[1]/Q{urn:f}item[1]/Q{urn:g}g[1]/Q{urn:g}h[1]'), xml.indexOf('h/>'));
		// a text node: its parent
		assert.strictEqual(at('/Q{}doc[1]/Q{urn:f}item[1]/text()[1]'), 'f:item');
	});

	test('validate: an SVRL report\'s failed assertions and successful reports, and the schema an xml-model associates', async () => {
		const results = SchematronValidation.results(`<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl">
<svrl:fired-rule context="item"/>
<svrl:failed-assert id="int" role="warning" test="@n castable as xs:integer" location="/Q{}doc[1]/Q{}item[2]"><svrl:text>item a isn't an integer</svrl:text></svrl:failed-assert>
<svrl:successful-report test="@x" location="/Q{}doc[1]/Q{}item[2]"><svrl:diagnostic-reference diagnostic="d"><svrl:text>remove @x</svrl:text></svrl:diagnostic-reference><svrl:text>has x</svrl:text></svrl:successful-report>
</svrl:schematron-output>`);
		assert.deepEqual(results.map((r) => [r.kind, r.text, r.id, r.role, r.diagnostics]), [
			['assert', 'item a isn\'t an integer', 'int', 'warning', []],
			['report', 'has x', undefined, undefined, ['remove @x']]
		]);
		const xmlPath = path.join(dir, 'model.xml');
		assert.strictEqual(SchematronValidation.xmlModel('<?xml-model href="rules.sch" type="application/xml" schematypens="http://purl.oclc.org/dsdl/schematron"?><a/>', xmlPath), path.join(dir, 'rules.sch'));
		assert.isUndefined(SchematronValidation.xmlModel('<?xml-model href="rules.rng" schematypens="http://relaxng.org/ns/structure/1.0"?><a/>', xmlPath));
	});

	test('validate: an XML file with a schema - problems at the nodes, with a link to each assertion - needs a Saxon jar, in XSPEC_SAXON_JAR', async function () {
		const saxonJar = process.env.XSPEC_SAXON_JAR;
		if (!saxonJar) {
			this.skip();
		}
		fs.mkdirSync(path.join(dir, 'validate-lib'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'validate-lib', 'lib.xsl'), `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f">
<xsl:function name="f:ok"><xsl:param name="n"/><xsl:sequence select="$n castable as Q{http://www.w3.org/2001/XMLSchema}integer"/></xsl:function></xsl:stylesheet>`);
		const schema = path.join(dir, 'validate.sch');
		fs.writeFileSync(schema, unprefixed(`<ns prefix="f" uri="urn:f"/><xsl:include ${xsl} href="validate-lib/lib.xsl"/>
<pattern id="p"><rule context="item">
<assert test="f:ok(@n)" id="int" role="warning">item <value-of select="@n"/> isn't an integer</assert>
<report test="@x" id="x" diagnostics="d">has x</report>
</rule></pattern>
<diagnostics><diagnostic id="d">remove @x from <name/></diagnostic></diagnostics>`));
		const xmlPath = path.join(dir, 'validate.xml');
		const xml = '<doc>\n  <item n="1"/>\n  <item n="a" x="1"/>\n</doc>\n';
		fs.writeFileSync(xmlPath, xml);
		await withSaxon(saxonJar!, undefined, async () => {
			const results = await SchematronValidation.validate(vscode.Uri.file(xmlPath), schema, false);
			assert.lengthOf(results!, 2);
			const diagnostics = vscode.languages.getDiagnostics(vscode.Uri.file(xmlPath)).filter((d) => d.source?.startsWith('Schematron'));
			const code = (d: vscode.Diagnostic) => typeof d.code === 'object' ? d.code.value : d.code;
			assert.deepEqual(diagnostics.map((d) => [d.range.start.line, d.range.start.character, vscode.DiagnosticSeverity[d.severity], d.message, code(d)]), [
				[2, 3, 'Warning', 'item a isn\'t an integer', 'int'],
				[2, 3, 'Error', 'has x\nremove @x from item', 'x']
			]);
			const related = diagnostics[0].relatedInformation![0].location;
			assert.strictEqual(path.basename(related.uri.fsPath), 'validate.sch');
			assert.strictEqual(related.range.start.line, 3);
			// the code is a link to the assertion - VS Code opens the file at the line and column of the fragment
			const target = (diagnostics[0].code as { target: vscode.Uri }).target;
			assert.strictEqual(path.basename(target.fsPath), 'validate.sch');
			assert.strictEqual(target.fragment, 'L4,1');
			// and a code action shows it
			const xmlDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(xmlPath));
			const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', xmlDocument.uri, diagnostics[0].range);
			const show = actions.find((a) => a.title === 'Show the assertion in validate.sch');
			assert.isDefined(show);
			assert.strictEqual(show!.command?.command, SchematronValidation.showAssertionCommand);
			// valid: no problems
			fs.writeFileSync(xmlPath, '<doc><item n="2"/></doc>');
			assert.lengthOf((await SchematronValidation.validate(vscode.Uri.file(xmlPath), schema, false))!, 0);
			assert.lengthOf(vscode.languages.getDiagnostics(vscode.Uri.file(xmlPath)).filter((d) => d.source?.startsWith('Schematron')), 0);
		});
	});

	test('validate: the command - with the schema an xml-model associates, else the one last used, else one chosen', async function () {
		const saxonJar = process.env.XSPEC_SAXON_JAR;
		if (!saxonJar) {
			this.skip();
		}
		const schema = path.join(dir, 'command.sch');
		fs.writeFileSync(schema, unprefixed('<pattern><rule context="item"><assert test="@n" id="has-n">no n</assert></rule></pattern>'));
		const other = path.join(dir, 'command-other.sch');
		fs.writeFileSync(other, unprefixed('<pattern><rule context="item"><report test="true()" id="item">an item</report></rule></pattern>'));
		const withModel = path.join(dir, 'command-model.xml');
		fs.writeFileSync(withModel, '<?xml-model href="command.sch" schematypens="http://purl.oclc.org/dsdl/schematron"?>\n<doc><item/></doc>');
		const plain = path.join(dir, 'command-plain.xml');
		fs.writeFileSync(plain, '<doc><item n="1"/></doc>');
		const codes = (file: string) => vscode.languages.getDiagnostics(vscode.Uri.file(file)).filter((d) => d.source?.startsWith('Schematron'))
			.map((d) => typeof d.code === 'object' ? d.code.value : d.code);
		const chooser = SchematronValidation.chooseSchema;
		let chosen = 0;
		SchematronValidation.chooseSchema = async () => (chosen++, other);
		try {
			await withSaxon(saxonJar!, undefined, async () => {
				await vscode.commands.executeCommand(SchematronValidation.validateCommand, vscode.Uri.file(withModel));
				assert.deepEqual(codes(withModel), ['has-n']);
				assert.strictEqual(chosen, 0);
				// no xml-model: chosen, then remembered
				await vscode.commands.executeCommand(SchematronValidation.validateCommand, vscode.Uri.file(plain));
				await vscode.commands.executeCommand(SchematronValidation.validateCommand, vscode.Uri.file(plain));
				assert.deepEqual(codes(plain), ['item']);
				assert.strictEqual(chosen, 1);
			});
		} finally {
			SchematronValidation.chooseSchema = chooser;
		}
	});

	test('validate: the rules an SVRL report has fired and suppressed, their failures, and the active patterns', async () => {
		const coverage = SchematronValidation.coverageOf(`<svrl:schematron-output xmlns:svrl="http://purl.oclc.org/dsdl/svrl">
<svrl:active-pattern id="p2"/><svrl:active-pattern id="vscode-pattern-1"/>
<svrl:fired-rule id="vscode-rule-1" context="item[@x]"/><svrl:failed-assert ruleId="vscode-rule-1" test="false()" location="/a"><svrl:text>x</svrl:text></svrl:failed-assert>
<svrl:fired-rule id="vscode-rule-2" context="item"/><svrl:suppressed-rule id="vscode-rule-2" context="item"/>
<svrl:fired-rule id="named" context="item"/><svrl:fired-rule id="named" context="item"/><svrl:successful-report ruleId="named" test="1" location="/a"><svrl:text>a</svrl:text></svrl:successful-report>
</svrl:schematron-output>`);
		assert.deepEqual([...coverage.activePatterns], ['p2', 'vscode-pattern-1']);
		assert.deepEqual(Object.fromEntries(coverage.rules), {
			'vscode-rule-1': { fired: 1, suppressed: 0, failed: 1, reported: 0 },
			'vscode-rule-2': { fired: 1, suppressed: 1, failed: 0, reported: 0 },
			'named': { fired: 2, suppressed: 0, failed: 0, reported: 1 }
		});
	});

	test('validate: above each rule and pattern, how it was used - fired, suppressed or never - needs a Saxon jar, in XSPEC_SAXON_JAR', async function () {
		const saxonJar = process.env.XSPEC_SAXON_JAR;
		if (!saxonJar) {
			this.skip();
		}
		const schema = path.join(dir, 'lenses.sch');
		fs.writeFileSync(schema, unprefixed(`<pattern>
<rule context="item[@x]"><assert test="false()">x</assert></rule>
<rule context="item"><assert test="@n">n</assert></rule>
<rule context="nothing"><assert test="1">-</assert></rule>
</pattern>
<phase id="only2"><active pattern="p2"/></phase>
<pattern id="p2"><rule context="item" id="named"><report test="@n = 'a'">a</report></rule></pattern>`));
		const xmlPath = path.join(dir, 'lenses.xml');
		fs.writeFileSync(xmlPath, '<doc><item n="1"/><item n="a" x="1"/></doc>');
		await withSaxon(saxonJar!, undefined, async () => {
			await SchematronValidation.validate(vscode.Uri.file(xmlPath), schema, false);
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(schema));
			const lenses = SchematronValidation.codeLenses(document).map((l) => `${l.range.start.line}: ${l.command?.title}`).sort();
			assert.deepEqual(lenses, [
				'1: 2 of 3 rules fired with lenses.xml',
				'2: fired for 1 node - 1 failed assertion',
				'3: fired for 1 node - suppressed for 1 that an earlier rule matched first',
				'4: never fired with lenses.xml',
				'7: 1 of 1 rule fired with lenses.xml',
				'7: fired for 2 nodes - 1 report'
			].sort());
			// a phase without the first pattern: it wasn't active, so its rules have no counts
			fs.writeFileSync(schema, fs.readFileSync(schema, 'utf8').replace('queryBinding="xslt3"', 'queryBinding="xslt3" defaultPhase="only2"'));
			await SchematronValidation.validate(vscode.Uri.file(xmlPath), schema, false);
			const inPhase = SchematronValidation.codeLenses(await vscode.workspace.openTextDocument(vscode.Uri.file(schema))).map((l) => `${l.range.start.line}: ${l.command?.title}`).sort();
			assert.deepEqual(inPhase, ['1: not active when lenses.xml was validated', '7: 1 of 1 rule fired with lenses.xml', '7: fired for 2 nodes - 1 report'].sort());
		});
	});

	const phasedSchema = unprefixed(`<phase id="one"><title>The first checks</title><active pattern="p1"/></phase>
<phase id="two"><p>The second checks</p><active pattern="p2"/></phase>
<pattern id="p1"><rule context="item"><report test="true()" id="r1">p1</report></rule></pattern>
<pattern id="p2"><rule context="item"><report test="true()" id="r2">p2</report></rule></pattern>`).replace('queryBinding="xslt3"', 'queryBinding="xslt3" defaultPhase="one"');

	test('validate: a schema\'s phases - each with its title or first paragraph - and its default phase', async () => {
		assert.deepEqual(SchematronValidation.phasesOf(phasedSchema), {
			phases: [{ id: 'one', description: 'The first checks' }, { id: 'two', description: 'The second checks' }], defaultPhase: 'one'
		});
		assert.deepEqual(SchematronValidation.phasesOf(unprefixed('<pattern/>')), { phases: [], defaultPhase: undefined });
	});

	test('validate: with a phase chosen - remembered for the file and schema - needs a Saxon jar, in XSPEC_SAXON_JAR', async function () {
		const saxonJar = process.env.XSPEC_SAXON_JAR;
		if (!saxonJar) {
			this.skip();
		}
		const schema = path.join(dir, 'phased.sch');
		fs.writeFileSync(schema, phasedSchema);
		const other = path.join(dir, 'phased-other.sch');
		fs.writeFileSync(other, phasedSchema);
		const xmlPath = path.join(dir, 'phased.xml');
		fs.writeFileSync(xmlPath, '<?xml-model href="phased.sch" schematypens="http://purl.oclc.org/dsdl/schematron"?><doc><item/></doc>');
		const codes = () => vscode.languages.getDiagnostics(vscode.Uri.file(xmlPath)).filter((d) => d.source?.startsWith('Schematron'))
			.map((d) => typeof d.code === 'object' ? d.code.value : d.code).sort();
		const chooser = SchematronValidation.choosePhase;
		const offered: string[][] = [];
		let current = '';
		SchematronValidation.choosePhase = async (items, selected) => (offered.push(items.map((i) => i.phase)), current = selected, 'two');
		try {
			await withSaxon(saxonJar!, undefined, async () => {
				// the default phase: one
				await vscode.commands.executeCommand(SchematronValidation.validateCommand, vscode.Uri.file(xmlPath));
				assert.deepEqual(codes(), ['r1']);
				// phase two chosen, from the default, then remembered
				await vscode.commands.executeCommand(SchematronValidation.choosePhaseCommand, vscode.Uri.file(xmlPath));
				assert.deepEqual(offered[0], ['#DEFAULT', '#ALL', 'one', 'two']);
				assert.strictEqual(current, '#DEFAULT');
				assert.deepEqual(codes(), ['r2']);
				await vscode.commands.executeCommand(SchematronValidation.validateCommand, vscode.Uri.file(xmlPath));
				assert.deepEqual(codes(), ['r2']);
				assert.strictEqual(SchematronValidation.phaseFor(xmlPath, schema), 'two');
				// for another schema, its default phase
				assert.strictEqual(SchematronValidation.phaseFor(xmlPath, other), '#DEFAULT');
			});
		} finally {
			SchematronValidation.choosePhase = chooser;
		}
	});

	// a schema with text value templates - and an included file without xsl:expand-text, whose braces are text
	const tvtSchema = () => {
		fs.writeFileSync(path.join(dir, 'tvt-library.sch'), `<pattern xmlns="http://purl.oclc.org/dsdl/schematron" id="codes"><rule context="code">
<assert test="matches(., '^[A-Z]{2}$')" id="code">code <value-of select="."/> must match [A-Z]{2}</assert></rule></pattern>`);
		const schema = path.join(dir, 'tvt.sch');
		fs.writeFileSync(schema, withXsl(`<ns prefix="xs" uri="http://www.w3.org/2001/XMLSchema"/><include href="tvt-library.sch"/>
<pattern abstract="true" id="ap"><param name="required"/><rule context="item"><assert test="normalize-space($required)" id="req">{name()} needs {'$required'}: {$required}</assert></rule></pattern>
<pattern id="items" is-a="ap"><param name="required" value="@m"/></pattern>
<pattern id="p"><rule context="item"><assert test="@n castable as xs:integer" id="int">item {@n} {{n}} isn't an integer: {@n} {@n}</assert></rule></pattern>`));
		return schema;
	};

	test('validate: text value templates in messages, with xsl:expand-text and the XSLT.schematron.allowExpandText setting - needs a Saxon jar, in XSPEC_SAXON_JAR', async function () {
		const saxonJar = process.env.XSPEC_SAXON_JAR;
		if (!saxonJar) {
			this.skip();
		}
		const schema = tvtSchema();
		const xmlPath = path.join(dir, 'tvt.xml');
		fs.writeFileSync(xmlPath, '<doc><item n="a" m=""/><code>abc</code></doc>');
		const messages = () => vscode.languages.getDiagnostics(vscode.Uri.file(xmlPath)).filter((d) => d.source?.startsWith('Schematron')).map((d) => d.message).sort();
		const setting = vscode.workspace.getConfiguration('XSLT.schematron');
		await withSaxon(saxonJar!, undefined, async () => {
			await SchematronValidation.validate(vscode.Uri.file(xmlPath), schema, false);
			assert.deepEqual(messages(), ['code abc must match [A-Z]{2}', 'item {@n} {{n}} isn\'t an integer: {@n} {@n}', '{name()} needs {\'$required\'}: {$required}']);
			try {
				await setting.update('allowExpandText', true, vscode.ConfigurationTarget.Global);
				await SchematronValidation.validate(vscode.Uri.file(xmlPath), schema, false);
				// the included file's braces are text; an abstract pattern's parameter is replaced; the space between {@n} {@n} kept
				assert.deepEqual(messages(), ['code abc must match [A-Z]{2}', 'item a {n} isn\'t an integer: a a', 'item needs @m:']);
			} finally {
				await setting.update('allowExpandText', undefined, vscode.ConfigurationTarget.Global);
			}
		});
	});

	test('export as standard Schematron: the text value templates as sch:value-of, with the included file - needs a Saxon jar, in XSPEC_SAXON_JAR', async function () {
		const saxonJar = process.env.XSPEC_SAXON_JAR;
		if (!saxonJar) {
			this.skip();
		}
		const schema = tvtSchema();
		const target = path.join(dir, 'exported', 'tvt-standard.sch');
		fs.mkdirSync(path.dirname(target), { recursive: true });
		const dialog = SchematronValidation.saveDialog;
		let offered: vscode.Uri | undefined;
		SchematronValidation.saveDialog = async (options) => (offered = options.defaultUri, vscode.Uri.file(target));
		try {
			await withSaxon(saxonJar!, undefined, async () => {
				assert.strictEqual((await SchematronValidation.exportStandard(vscode.Uri.file(schema)))?.fsPath, target);
			});
		} finally {
			SchematronValidation.saveDialog = dialog;
			await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
		}
		assert.strictEqual(path.basename(offered!.fsPath), 'tvt-standard.sch');
		const exported = fs.readFileSync(target, 'utf8');
		assert.include(exported, `item <value-of select="@n"/> {n} isn't an integer: <value-of select="@n"/><value-of select="' '"/><value-of select="@n"/>`);
		assert.include(exported, 'must match [A-Z]{2}</assert>');
		assert.notInclude(exported, 'expand-text');
		// relative to it: its xml:base, and the included file's
		assert.include(exported, 'xml:base="../tvt.sch"');
		assert.include(exported, 'xml:base="../tvt-library.sch"');
		// standard Schematron: no problems
		assert.deepEqual(await problems(fs.readFileSync(target, 'utf8')), []);
	});

	test('completion: variables in scope - the schema\'s, the pattern\'s and the rule\'s', async () => {
		const variables = async (content: string) => (await completions(content)).filter((name) => name.startsWith('$')).sort();
		assert.deepEqual(await variables(unprefixed(`<let name="max" value="1"/>
<pattern><let name="pv" value="2"/><rule context="a"><let name="rv" value="3"/><assert test="$|">x</assert></rule></pattern>`)), ['$max', '$pv', '$rv']);
		// not another pattern's
		assert.deepEqual(await variables(unprefixed(`<let name="max" value="1"/>
<pattern><let name="pv" value="2"/></pattern><pattern><rule context="a"><assert test="$|">x</assert></rule></pattern>`)), ['$max']);
	});

	test('completion: element and attribute names from the data the schema validates - an XML file with an xml-model for it - not the schema\'s own', async () => {
		const schema = path.join(dir, 'names.sch');
		const content = unprefixed('<pattern><rule context="|"><assert test="1">x</assert></rule></pattern>');
		fs.writeFileSync(schema, content.replace('|', ''));
		const xmlPath = path.join(dir, 'names-data.xml');
		fs.writeFileSync(xmlPath, '<?xml-model href="names.sch" schematypens="http://purl.oclc.org/dsdl/schematron"?><orders><order id="1"><line/></order></orders>');
		await vscode.workspace.openTextDocument(vscode.Uri.file(xmlPath));
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(schema));
		await vscode.window.showTextDocument(document);
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(content.indexOf('|')));
		// not left open in an editor, for the tests after it
		await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
		const names = list.items.map((i) => typeof i.label === 'string' ? i.label : i.label.label);
		assert.includeMembers(names, ['orders', 'order', 'line'], names.join(', '));
		for (const own of ['rule', 'pattern', 'assert', '@context', '@test']) {
			assert.notInclude(names, own);
		}
	});

	test('rules that never fire: the same context as an earlier rule of the pattern, or after a rule for every element - not in a group', async () => {
		assert.deepEqual((await problems(unprefixed(`<pattern>
<rule context="item"><assert test="1">x</assert></rule>
<rule context=" item "><assert test="2">x</assert></rule>
</pattern>
<pattern>
<rule context="*"><assert test="1">x</assert></rule>
<rule context="item/line"><assert test="2">x</assert></rule>
<rule context="@id"><assert test="3">x</assert></rule>
</pattern>
<group><rule context="item"><assert test="1">x</assert></rule><rule context="item"><assert test="2">x</assert></rule></group>`))).filter((m) => m.includes('never fires')), [
			'3: Schematron: this rule never fires - an earlier rule in the pattern has the same context, and a node is handled only by the first rule whose context matches it',
			'7: Schematron: this rule never fires - an earlier rule in the pattern has the context *, which matches every element, and a node is handled only by the first rule whose context matches it'
		]);
	});

	test('variables: in an abstract pattern, a name that isn\'t a parameter - declared, or supplied with is-a - is a variable reference', async () => {
		assert.deepEqual(await problems(unprefixed(`<pattern abstract="true" id="ap"><param name="c"/><rule context="$c"><assert test="$supplied and $undeclared">x</assert></rule></pattern>
<pattern is-a="ap" id="p"><param name="c" value="a"/><param name="supplied" value="1"/></pattern>`)), ['1: XPath: The variable/parameter $undeclared cannot be resolved']);
	});

	// a schema with assertions, a report and a rule with ids - one assertion in an included file - and an XSpec file testing it
	const xspecSchematron = async () => {
		const sub = path.join(dir, `xspec-sch${count++}`);
		fs.mkdirSync(sub);
		fs.writeFileSync(path.join(sub, 'included.sch'), `<pattern xmlns="http://purl.oclc.org/dsdl/schematron" id="inc"><rule context="b"><assert test="1" id="inc1">x</assert></rule></pattern>`);
		const schemaContent = unprefixed(`<include href="included.sch"/>
<pattern><rule context="item" id="ru1">
<assert test="@n" id="a1" role="warning">item needs n</assert>
<assert test="@m" id="a2">item needs m</assert>
<report test="@x" id="r1">has x</report>
</rule></pattern>`);
		const schema = path.join(sub, 'tested.sch');
		fs.writeFileSync(schema, schemaContent);
		const xspecContent = `<x:description xmlns:x="http://www.jenitennison.com/xslt/xspec" schematron="tested.sch">
  <x:scenario label="s">
    <x:context><item/></x:context>
    <x:expect-assert id="a1" role=""/>
    <x:expect-report id=""/>
    <x:expect-rule id="" context=""/>
    <x:expect-not-assert id="missing"/>
    <x:expect-assert id="missing"/>
    <x:expect-assert id=""/>
  </x:scenario>
</x:description>`;
		const xspecPath = path.join(sub, 'tests.xspec');
		fs.writeFileSync(xspecPath, xspecContent);
		const xspec = await vscode.workspace.openTextDocument(vscode.Uri.file(xspecPath));
		const at = (text: string, after = '') => xspec.positionAt(xspecContent.indexOf(text, xspecContent.indexOf(after)) + text.length);
		return { schema, schemaContent, xspec, xspecPath, at };
	};

	test('XSpec: a Schematron test\'s ids, roles and contexts - auto-completion from the schema and the files it includes', async () => {
		const { xspec, at } = await xspecSchematron();
		assert.deepEqual(labels(XSpecSchematron.completions(xspec, at('id="', '<x:expect-assert id=""'))), ['a1', 'a2', 'inc1']);
		assert.deepEqual(labels(XSpecSchematron.completions(xspec, at('<x:expect-report id="'))), ['r1']);
		assert.deepEqual(labels(XSpecSchematron.completions(xspec, at('<x:expect-rule id="'))), ['ru1']);
		assert.deepEqual(labels(XSpecSchematron.completions(xspec, at('context="', '<x:expect-rule'))), ['b', 'item']);
		assert.deepEqual(labels(XSpecSchematron.completions(xspec, at('role="'))), ['warning']);
		// through VS Code: the XSpec completion and definition providers
		const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', xspec.uri, at('<x:expect-report id="'));
		assert.deepEqual(labels(list.items), ['r1']);
		const definitions = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', xspec.uri, at('id="a'));
		assert.deepEqual(definitions.map((l) => path.basename(l.uri.fsPath)), ['tested.sch']);
	});

	test('XSpec: a Schematron test\'s ids - Go to Definition, hover, and a warning for one the schema doesn\'t have', async () => {
		const { xspec, at } = await xspecSchematron();
		const definition = XSpecSchematron.definition(xspec, at('id="a'));
		assert.deepEqual(definition?.map((l) => `${path.basename(l.uri.fsPath)}:${l.range.start.line}`), ['tested.sch:3']);
		const hover = XSpecSchematron.hover(xspec, at('id="a'))!.contents.map((c) => typeof c === 'string' ? c : c.value).join('\n');
		assert.include(hover, 'assert test="@n"');
		assert.include(hover, 'role: `warning`');
		assert.deepEqual(XSpecSchematron.problems(xspec).map((d) => `${d.range.start.line}: ${d.message}`), [
			'6: XSpec: the schema has no assertion with the id missing - this expectation always passes',
			'7: XSpec: the schema has no assertion with the id missing - this expectation always fails'
		]);
	});

	test('XSpec: from the schema, an assertion\'s id - Find All References and Rename include the XSpec tests', async () => {
		const { schema, schemaContent, xspecPath } = await xspecSchematron();
		const files = XSpecSchematron.xspecFiles;
		XSpecSchematron.xspecFiles = async () => [vscode.Uri.file(xspecPath)];
		try {
			const document = await vscode.workspace.openTextDocument(vscode.Uri.file(schema));
			const position = document.positionAt(schemaContent.indexOf('id="a1"') + 5);
			const references = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position);
			assert.deepEqual(references.map((l) => `${path.basename(l.uri.fsPath)}:${l.range.start.line}`).sort(), ['tested.sch:3', 'tests.xspec:3']);
			const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, position, 'needs-n');
			assert.deepEqual(edit.entries().map(([uri, edits]) => `${path.basename(uri.fsPath)} ${edits.map((e) => e.newText).join()}`).sort(), ['tested.sch needs-n', 'tests.xspec needs-n']);
		} finally {
			XSpecSchematron.xspecFiles = files;
		}
	});
});
