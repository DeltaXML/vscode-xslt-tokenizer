/**
 * Not part of the test suite: lints the XProc files of a folder, to measure the linter's accuracy for XProc - run with
 * `npm run xproc-lint` (see .vscode-test.xproc.js).
 *
 * - XPROC_CORPUS: the folder to lint, e.g. a copy of https://github.com/xspec/xspec - or more than one, separated by ':'
 * - XPROC_OUT: the file for the results, a line for each problem - default xproc-lint-results.txt in the OS temp folder
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XsltSymbolProvider } from '../../src/xsltSymbolProvider';
import { XProcConfiguration } from '../../src/languageConfigurations';
import { LanguageConfiguration } from '../../src/xslLexer';

function xprocFiles(folder: string): string[] {
	return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
		const entryPath = path.join(folder, entry.name);
		return entry.isDirectory() ? (entry.name.startsWith('.') || entry.name === 'node_modules' ? [] : xprocFiles(entryPath)) : /\.(xpl|xproc)$/.test(entry.name) ? [entryPath] : [];
	});
}

suite('XProc files: lint', function () {
	this.timeout(0);
	test('lint each XProc file', async () => {
		if (!process.env.XPROC_CORPUS) {
			throw new Error('XPROC_CORPUS is not set');
		}
		const moduleDiagnostics = (XsltSymbolProvider as unknown as { moduleDiagnostics(d: vscode.TextDocument, parent: boolean, config: LanguageConfiguration): Promise<vscode.Diagnostic[]> }).moduleDiagnostics;
		const files = process.env.XPROC_CORPUS.split(':').flatMap(xprocFiles).sort();
		const lines: string[] = [];
		for (const file of files) {
			try {
				const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
				(await moduleDiagnostics.call(XsltSymbolProvider, document, false, XProcConfiguration.configuration)).forEach((d) =>
					lines.push(`${file}:${d.range.start.line + 1}\t${vscode.DiagnosticSeverity[d.severity]}\t${d.message}`));
			} catch (error) {
				lines.push(`${file}\tException\t${error instanceof Error ? error.stack?.split('\n').slice(0, 4).join(' | ') : error}`);
			}
		}
		fs.writeFileSync(process.env.XPROC_OUT ?? path.join(os.tmpdir(), 'xproc-lint-results.txt'), [`${files.length} files, ${lines.length} problems`, ...lines].join('\n') + '\n');
	});
});
