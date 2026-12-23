/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as path from 'path';
import * as vscode from 'vscode';

// the problems of files that aren't found, e.g. of an xsl:import's href, kept up to date as files are created and deleted: VS Code
// doesn't ask for a document's problems again until its text changes
export class MissingFiles {
	private static readonly notFound = /^Included\/imported file '.*' not found$|\bthe file .* isn't found/;

	// check: finds the problems of a document open in an editor, by its language
	public static register(context: vscode.ExtensionContext, check: { [languageId: string]: (document: vscode.TextDocument) => Promise<unknown> }, isOpen: (document: vscode.TextDocument) => boolean) {
		let timer: NodeJS.Timeout | undefined;
		let created = false;
		let shown = false;
		const deleted = new Set<string>();
		const recheck = () => {
			const visible = new Set(vscode.window.visibleTextEditors.map((editor) => editor.document));
			// a file deleted, or its folder, is named in the hrefs that refer to it
			const names = [...deleted].flatMap((name) => [name, encodeURI(name), name.replace(/&/g, '&amp;')]);
			vscode.workspace.textDocuments.filter((document) => check[document.languageId] && isOpen(document)).forEach((document) => {
				const mayBeFound = (created || (shown && visible.has(document))) && vscode.languages.getDiagnostics(document.uri).some(({ message }) => MissingFiles.notFound.test(message));
				if (mayBeFound || (names.length > 0 && MissingFiles.mentions(document.getText(), names))) {
					check[document.languageId](document).then(undefined, () => undefined);
				}
			});
			created = shown = false;
			deleted.clear();
		};
		// once for many files, e.g. when a branch is switched
		const later = () => {
			clearTimeout(timer);
			timer = setTimeout(recheck, 200);
		};
		const onCreated = () => {
			created = true;
			later();
		};
		const onDeleted = (uri: vscode.Uri) => {
			deleted.add(path.basename(uri.fsPath));
			later();
		};
		// the watcher is for the workspace's files, however they change - the events are for others too, changed in VS Code
		const watcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
		context.subscriptions.push(watcher, watcher.onDidCreate(onCreated), watcher.onDidDelete(onDeleted),
			vscode.workspace.onDidSaveTextDocument(onCreated), vscode.workspace.onDidCreateFiles(onCreated),
			vscode.workspace.onDidDeleteFiles((e) => e.files.forEach(onDeleted)),
			vscode.workspace.onDidRenameFiles((e) => {
				e.files.forEach(({ oldUri }) => onDeleted(oldUri));
				onCreated();
			}),
			vscode.window.onDidChangeVisibleTextEditors(() => {
				shown = true;
				later();
			}),
			{ dispose: () => clearTimeout(timer) });
	}

	private static mentions(text: string, names: string[]): boolean {
		return names.some((name) => text.includes(name));
	}
}
