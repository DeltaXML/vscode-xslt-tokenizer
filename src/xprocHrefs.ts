/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { HrefPaths } from './hrefPaths';
import { XProcLexing } from './xprocLexing';
import { XProcScope } from './xprocScope';
import { XProcNode, XProcSignatures } from './xprocSignatures';
import { parseXml, XmlElement } from './xspecXml';

interface Href {
	node: XProcNode;
	value: string;
	start: number;
	end: number;
	// the file - undefined if it isn't one, e.g. an http: URI, or isn't a valid path
	path?: string;
	base?: string;
}

// XProc 3: the files the href attributes of a pipeline refer to: links to them - to one that isn't there too, as VS Code then
// offers to create it - and the problems of those that aren't there. Not one with a value template, whose value isn't known
export class XProcHrefs {
	// the elements that read the document of their href - others may write it, or test if it's there
	private static readonly reading = ['with-input', 'input', 'output', 'variable', 'with-option', 'run-input', 'run-option', 'document', 'load', 'import', 'import-functions'];
	// the steps that write files, by the attributes for where
	private static readonly writing = /^(?:store|file-(?:copy|move|mkdir|touch|create-tempfile))$/;

	// checks the pipelines shown again when a file that isn't found may have been created, or one may have gone: VS Code
	// doesn't ask for a pipeline's problems again until its text changes. check: finds the problems of a pipeline
	public static register(context: vscode.ExtensionContext, check: (document: vscode.TextDocument) => Promise<unknown>) {
		const recheck = (all: boolean) => new Set(vscode.window.visibleTextEditors.map((editor) => editor.document)).forEach((document) => {
			if (document.languageId === 'xproc' && (all || vscode.languages.getDiagnostics(document.uri).some(({ message }) => /^XProc: the file '.*' isn't found: |^Included\/imported file '.*' not found$/.test(message)))) {
				check(document).then(undefined, () => undefined);
			}
		});
		context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(() => recheck(false)), vscode.workspace.onDidSaveTextDocument(() => recheck(false)), vscode.workspace.onDidCreateFiles(() => recheck(false)),
			vscode.workspace.onDidDeleteFiles(() => recheck(true)), vscode.workspace.onDidRenameFiles(() => recheck(true)));
	}

	private static find(text: string, fileName: string): Href[] {
		const root = parseXml(text);
		if (!root || XProcLexing.isVersion1Root(root)) {
			return [];
		}
		return XProcSignatures.nodes(root).filter((node) => node.item.role === 'xproc').flatMap((node) => {
			const value = node.element.attributes.get('href')?.trim();
			const range = value && !/[{}]/.test(value) ? XProcSignatures.attributeRanges(text, node.element).find(({ name }) => name === 'href') : undefined;
			const base = XProcHrefs.baseOf(node.element, fileName);
			return range && base !== undefined ? [{ node, value: value!, start: range.valueStart, end: range.valueEnd, path: HrefPaths.toPath(value!, base), base }] : [];
		});
	}

	// what an element's hrefs are relative to: the pipeline, or an xml:base - undefined if that isn't a file path
	private static baseOf(element: XmlElement | undefined, fileName: string): string | undefined {
		if (!element) {
			return fileName;
		}
		const outer = XProcHrefs.baseOf(element.parent, fileName);
		const base = element.attributes.get('xml:base')?.trim();
		return base && outer !== undefined ? HrefPaths.toPath(base, outer) : outer;
	}

	public static links(document: vscode.TextDocument): vscode.DocumentLink[] {
		return document.uri.scheme !== 'file' ? [] : XProcHrefs.find(document.getText(), document.fileName).filter((href) => {
			const stat = href.path !== undefined ? fs.statSync(href.path, { throwIfNoEntry: false }) : undefined;
			return stat ? stat.isFile() : href.path !== undefined && XProcHrefs.reading.includes(href.node.localName) && !/[\\/]$/.test(href.path);
		}).map((href) => new vscode.DocumentLink(new vscode.Range(document.positionAt(href.start), document.positionAt(href.end)), vscode.Uri.file(href.path!)));
	}

	// a file that's read but isn't there. It's a warning when it may be there, or not needed, when the pipeline runs: the default
	// of an input port, in a p:try, or where the pipeline writes files whose names aren't known
	public static problems(document: vscode.TextDocument): vscode.Diagnostic[] {
		if (document.uri.scheme !== 'file') {
			return [];
		}
		const text = document.getText();
		const hrefs = XProcHrefs.find(text, document.fileName);
		const missing = hrefs.filter(({ node, value, base, path: file }) => !node.conditional && XProcHrefs.reading.includes(node.localName) && !XProcHrefs.isModule(node, value) &&
			(file !== undefined ? !fs.existsSync(file) : HrefPaths.fileProblem(value, base) !== undefined));
		if (missing.length === 0) {
			return [];
		}
		const written = XProcHrefs.written(XProcSignatures.nodes(parseXml(text)), document.fileName);
		return missing.filter(({ path: file }) => !file || !written.some((target) => target !== undefined && (file === target || file.startsWith(target.replace(/[\\/]$/, '') + path.sep)))).map((href) => {
			const problem = href.path === undefined ? HrefPaths.fileProblem(href.value, href.base) : undefined;
			const isWarning = href.node.localName === 'input' || written.includes(undefined) || XProcHrefs.isInTry(href.node);
			return new vscode.Diagnostic(new vscode.Range(document.positionAt(href.start), document.positionAt(href.end)),
				problem ? `XProc: the file '${href.value}' can't be resolved: ${problem}` : `XProc: the file '${href.value}' isn't found: ${href.path}`,
				isWarning ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
		});
	}

	// a library or stylesheet imported, whose file is reported as an xsl:import's is
	private static isModule(node: XProcNode, href: string): boolean {
		return node.localName === 'import' || (node.localName === 'import-functions' && XProcScope.isStylesheet(href));
	}

	private static isInTry(node: XProcNode): boolean {
		for (let n: XProcNode | undefined = node; n; n = n.parent) {
			if (n.isXProc && n.localName === 'try') {
				return true;
			}
		}
		return false;
	}

	// the files and folders the pipeline's steps write - undefined for one whose name isn't known
	private static written(nodes: XProcNode[], fileName: string): (string | undefined)[] {
		return nodes.filter((node) => node.item.role === 'xproc' && XProcHrefs.writing.test(node.localName)).flatMap((node) => {
			const names = /copy|move/.test(node.localName) ? ['target'] : ['href'];
			return names.map((name) => {
				const value = node.element.attributes.get(name)?.trim();
				const base = XProcHrefs.baseOf(node.element, fileName);
				return value && !/[{}]/.test(value) && base !== undefined ? HrefPaths.toPath(value, base) : undefined;
			});
		});
	}
}
