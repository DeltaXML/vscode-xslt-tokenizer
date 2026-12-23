/**
 * Test suite for the problems of files that aren't found, in the editor: gone when the file is created, and back when it's
 * deleted - without a change to the document that refers to it.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { assert } from 'chai';

const xsl = (body: string) => `<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform" version="3.0">${body}</xsl:stylesheet>`;

suite('Missing files', () => {
	let folder: string;

	suiteSetup(async () => {
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'missing-files-')));
	});

	suiteTeardown(() => fs.rmSync(folder, { recursive: true, force: true }));

	const check = async (name: string, content: string, missing: string, missingContent: string) => {
		const uri = vscode.Uri.file(path.join(folder, name));
		const missingUri = vscode.Uri.file(path.join(folder, missing));
		fs.writeFileSync(uri.fsPath, content);
		const until = async (count: number, when: string) => {
			const messages = () => vscode.languages.getDiagnostics(uri).map((d) => d.message).filter((m) => /found/.test(m) && m.includes(missing));
			for (let i = 0; i < 80 && messages().length !== count; i++) {
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			assert.lengthOf(messages(), count, `${when}: ${messages().join('\n')}`);
		};
		await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
		await until(1, 'before');
		const create = new vscode.WorkspaceEdit();
		create.createFile(missingUri, { contents: Buffer.from(missingContent) });
		await vscode.workspace.applyEdit(create);
		await until(0, 'created');
		const remove = new vscode.WorkspaceEdit();
		remove.deleteFile(missingUri);
		await vscode.workspace.applyEdit(remove);
		await until(1, 'deleted');
		await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
	};

	test('XSLT: xsl:import', () => check('import.xsl', xsl('<xsl:import href="imported.xsl"/>'), 'imported.xsl', xsl('')));

	test('XSLT: xsl:include', () => check('include.xsl', xsl('<xsl:include href="included.xsl"/>'), 'included.xsl', xsl('')));

	test('Schematron: sch:include', () => check('schema.sch', '<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt3"><sch:include href="part.sch"/></sch:schema>',
		'part.sch', '<sch:pattern xmlns:sch="http://purl.oclc.org/dsdl/schematron"><sch:rule context="a"><sch:assert test="b">b</sch:assert></sch:rule></sch:pattern>'));

	test('XSpec: the stylesheet under test', () => check('tests.xspec', '<x:description xmlns:x="http://www.jenitennison.com/xslt/xspec" stylesheet="tested.xsl"><x:scenario label="a"><x:context><a/></x:context><x:expect label="b" test="true()"/></x:scenario></x:description>',
		'tested.xsl', xsl('')));

	test('XProc: p:with-input', () => check('pipeline.xpl', '<p:declare-step xmlns:p="http://www.w3.org/ns/xproc" version="3.1"><p:output port="result"/><p:identity><p:with-input href="data.xml"/></p:identity></p:declare-step>',
		'data.xml', '<a/>'));
});
