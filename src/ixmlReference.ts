/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';

// a cheat sheet of Invisible XML's syntax, for the grammar builder - (ixml reference), in a webview with the theme's
// fonts and colors, from xslt-resources/ixml/reference.html. The builder shows it beside the output, unless it was
// closed: then only Show Syntax Reference shows it, until it's shown again
export class IxmlReference {
	public static readonly viewType = 'ixmlReference';
	public static readonly showCommand = 'xslt-xpath.ixmlShowReference';
	public static readonly title = '(ixml reference)';
	private static readonly closedKey = 'ixml.referenceClosed';
	private static panel: vscode.WebviewPanel | undefined;
	private static context: vscode.ExtensionContext;
	// closed by the extension until then - e.g. by a test - not by the user
	private static closingUntil = 0;

	public static activate(context: vscode.ExtensionContext) {
		IxmlReference.context = context;
		// Show Syntax Reference is registered by the builder, which lays it out
		context.subscriptions.push(
			// closed by the user: its tab closed in the window. Not when its panel's disposed - that's also when the window
			// closes or reloads, when the tab's kept, to be restored
			vscode.window.tabGroups.onDidChangeTabs((event) => {
				const closed = event.closed.some((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(IxmlReference.viewType));
				if (closed && Date.now() > IxmlReference.closingUntil) {
					IxmlReference.context.globalState.update(IxmlReference.closedKey, true);
				}
			}),
			// shown again after a reload
			vscode.window.registerWebviewPanelSerializer(IxmlReference.viewType, {
				deserializeWebviewPanel: async (panel: vscode.WebviewPanel) => IxmlReference.adopt(panel)
			}));
	}

	// whether the builder shows it: not if the user closed it
	public static get wanted(): boolean {
		return !IxmlReference.context?.globalState.get<boolean>(IxmlReference.closedKey, false);
	}

	// wanted again, e.g. for the builder to show
	public static async want() {
		await IxmlReference.context.globalState.update(IxmlReference.closedKey, false);
	}

	public static get isOpen(): boolean {
		return !!IxmlReference.panel;
	}

	// shown in the column - from the builder, without taking the focus - and wanted again
	public static async show(column: vscode.ViewColumn, preserveFocus: boolean) {
		await IxmlReference.context.globalState.update(IxmlReference.closedKey, false);
		if (IxmlReference.panel) {
			IxmlReference.panel.reveal(column, preserveFocus);
			return;
		}
		const panel = vscode.window.createWebviewPanel(IxmlReference.viewType, IxmlReference.title, { viewColumn: column, preserveFocus }, { enableFindWidget: true });
		IxmlReference.adopt(panel);
	}

	private static adopt(panel: vscode.WebviewPanel) {
		// a close from now on is the user's
		IxmlReference.closingUntil = 0;
		IxmlReference.panel = panel;
		panel.title = IxmlReference.title;
		panel.iconPath = vscode.Uri.joinPath(IxmlReference.context.extensionUri, 'resources', 'icons', 'ixml.svg');
		panel.webview.html = IxmlReference.html();
		panel.onDidDispose(() => {
			if (IxmlReference.panel === panel) {
				IxmlReference.panel = undefined;
			}
		});
	}

	public static html(): string {
		const body = fs.readFileSync(vscode.Uri.joinPath(IxmlReference.context.extensionUri, 'xslt-resources', 'ixml', 'reference.html').fsPath, 'utf8');
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
	body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0 12px 16px; line-height: 1.45; }
	h1 { font-size: 1.3em; margin: 12px 0 4px; }
	h2 { font-size: 1.05em; margin: 18px 0 6px; padding-bottom: 2px; border-bottom: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.35)); }
	table { border-collapse: collapse; width: 100%; margin: 4px 0 8px; }
	td, th { text-align: left; vertical-align: top; padding: 3px 8px 3px 0; }
	th { font-weight: 600; color: var(--vscode-descriptionForeground); padding-top: 8px; }
	td:first-child { white-space: nowrap; width: 1%; padding-right: 14px; }
	table.compact { width: auto; }
	table.compact td, table.compact th { padding-right: 18px; }
	table.compact td:nth-child(3) { white-space: nowrap; padding-left: 12px; }
	code { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); color: var(--vscode-textPreformat-foreground);
		background: var(--vscode-textCodeBlock-background); padding: 0 3px; border-radius: 3px; }
	.tip { color: var(--vscode-descriptionForeground); margin: 4px 0 8px; }
	ul { padding-left: 18px; margin: 4px 0; }
	li { margin: 3px 0; }
</style>
</head>
<body>
${body}
</body>
</html>`;
	}

	// for the builder: closed without counting as the user's, e.g. before a layout that shows it again
	public static closeQuietly() {
		if (IxmlReference.panel) {
			// its tab's closed a moment after
			IxmlReference.closingUntil = Date.now() + 2000;
			IxmlReference.panel.dispose();
		}
	}
}
