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
import { IxmlNavigation } from './ixmlNavigation';
import { XsltTokenDiagnostics } from './xsltTokenDiagnostics';

// the problems in an Invisible XML grammar (.ixml), from IxmlParser - as the document opens and changes, while it's open
export class IxmlDiagnostics {
	private static collection: vscode.DiagnosticCollection;

	public static activate(context: vscode.ExtensionContext) {
		IxmlDiagnostics.collection = vscode.languages.createDiagnosticCollection('ixml');
		context.subscriptions.push(IxmlDiagnostics.collection,
			vscode.workspace.onDidOpenTextDocument((document) => IxmlDiagnostics.update(document)),
			vscode.workspace.onDidChangeTextDocument((event) => IxmlDiagnostics.update(event.document)),
			vscode.workspace.onDidCloseTextDocument((document) => IxmlDiagnostics.collection.delete(document.uri)));
		vscode.workspace.textDocuments.forEach((document) => IxmlDiagnostics.update(document));
	}

	private static update(document: vscode.TextDocument) {
		if (document.languageId === 'ixml') {
			IxmlDiagnostics.collection.set(document.uri, IxmlDiagnostics.diagnostics(document));
		}
	}

	public static diagnostics(document: vscode.TextDocument): vscode.Diagnostic[] {
		return IxmlNavigation.grammar(document).problems.map((problem) => {
			const range = new vscode.Range(document.positionAt(problem.start), document.positionAt(problem.end));
			const severity = problem.severity === 'error' ? vscode.DiagnosticSeverity.Error : problem.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
			const diagnostic = new vscode.Diagnostic(range, problem.message, severity);
			diagnostic.source = XsltTokenDiagnostics.source;
			if (problem.code) {
				diagnostic.code = problem.code;
			}
			if (problem.code === 'unused-rule') {
				diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
			}
			return diagnostic;
		});
	}
}
