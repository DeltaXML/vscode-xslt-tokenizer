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
import { HrefPaths } from './hrefPaths';
import { ReadableStep, XProcConnections } from './xprocConnections';
import { XProcLexing } from './xprocLexing';
import { XProcProblems } from './xprocProblems';
import { XProcNode, XProcSignature, XProcSignatures } from './xprocSignatures';
import { parseXml } from './xspecXml';

type SymbolKind = 'step name' | 'port' | 'option' | 'variable' | 'step type';

interface Occurrence {
	// what it refers to: its kind, the file and element that declare it, and for a port or option, its name
	key: string;
	kind: SymbolKind;
	start: number;
	end: number;
	isDeclaration: boolean;
	// not among the references, but renamed with them: the name in an end tag
	isEndTag?: boolean;
	// where to go when nothing declares it, e.g. the step, for an output port of a standard step
	fallback?: { start: number, end: number };
}

// XProc 3: Go to Definition, Find All References and Rename - and hover and links - for the names in a pipeline, scoped as
// XProcConnections scopes them:
// - a step's name, from p:pipe's step, a pipe attribute and depends
// - a port, from p:pipe's port and a pipe attribute: an output port of a step or an input of the pipeline - and from
//   p:with-input, in the step's declaration
// - an option of a step, from an attribute or p:with-option - and an option or variable, from a reference to it in XPath
// - a step type, from the steps that run it, and XPath functions with its name
// Those of a step type, its ports and options, and a library's options, are found in the workspace's other pipelines too
export class XProcNavigation {
	private static readonly pattern = '**/*.{xpl,xproc}';

	public static register(context: vscode.ExtensionContext, functions: vscode.DefinitionProvider) {
		const selector = { language: 'xproc' };
		context.subscriptions.push(
			// a function that isn't a step: in the stylesheet imported
			vscode.languages.registerDefinitionProvider(selector, { provideDefinition: (document, position, token) => XProcNavigation.definition(document, position) ?? (XProcNavigation.occurrenceAt(document, position) ? undefined : functions.provideDefinition(document, position, token)) }),
			vscode.languages.registerReferenceProvider(selector, { provideReferences: (document, position, { includeDeclaration }) => XProcNavigation.references(document, position, includeDeclaration) }),
			vscode.languages.registerRenameProvider(selector, {
				prepareRename: (document, position) => XProcNavigation.renameRange(document, position),
				provideRenameEdits: (document, position, newName) => XProcNavigation.rename(document, position, newName)
			}),
			vscode.languages.registerDocumentLinkProvider(selector, { provideDocumentLinks: (document) => XProcNavigation.links(document) }));
	}

	// ---------------------------------------------------------------- the names in a file

	private static key(kind: SymbolKind, file: string, start: number, name = '') {
		return [kind, file, start, name].join('|');
	}

	private static fileOf(document: vscode.TextDocument): string {
		return document.uri.scheme === 'file' ? document.fileName : document.uri.toString();
	}

	private static connections(text: string, file: string): XProcConnections | undefined {
		const root = parseXml(text);
		return !root || XProcLexing.isVersion1Root(root) ? undefined : new XProcConnections(text, root, new XProcSignatures(root, file, XProcProblems.readFile));
	}

	private static occurrences(text: string, file: string): Occurrence[] {
		const connections = XProcNavigation.connections(text, file);
		if (!connections) {
			return [];
		}
		const result: Occurrence[] = [];
		const { signatures } = connections;
		const add = (kind: SymbolKind, key: string, range: { start: number, end: number } | undefined, isDeclaration = false, more: Partial<Occurrence> = {}) =>
			range && result.push({ kind, key, start: range.start, end: range.end, isDeclaration, ...more });
		const key = XProcNavigation.key;
		// the file and element that declare a step - undefined for a standard step or an extension step
		const declaredBy = (step: XProcSignature | undefined) => step?.start === undefined ? undefined : { file: step.declaredIn ?? file, start: step.start };
		const localRange = (range: { name: string, start: number, end: number }) => ({ start: range.start + range.name.indexOf(':') + 1, end: range.end });
		const optionRange = (range: { name: string, start: number, end: number } | undefined) => range ? { start: range.start + (/^Q\{[^}]*\}/.exec(range.name)?.[0].length ?? 0), end: range.end } : undefined;
		for (const node of connections.nodes) {
			const { element, parent } = node;
			if (node.item.role === 'inline' || node.item.role === 'ignored') {
				continue;
			}
			const is = (...names: string[]) => XProcConnections.is(node, ...names);
			if (XProcConnections.hasStepName(node)) {
				add('step name', key('step name', file, element.start), connections.attributeRange(element, 'name'), true);
			}
			if (is('declare-step')) {
				const type = connections.attributeRange(element, 'type');
				add('step type', key('step type', file, element.start), type ? localRange(type) : undefined, true);
			} else if (parent && is('input', 'output')) {
				// the output of an alternative is the p:choose's or p:try's
				const owner = is('output') && XProcConnections.is(parent, 'when', 'otherwise', 'catch', 'finally') ? parent.parent! : parent;
				add('port', key('port', file, owner.element.start, `${node.localName}/${element.attributes.get('port')?.trim()}`), connections.attributeRange(element, 'port'), true);
			} else if (parent && is('option')) {
				add('option', key('option', file, parent.element.start, XProcConnections.nameOf(node)), connections.attributeRange(element, 'name'), true);
			} else if (is('variable')) {
				add('variable', key('variable', file, element.start), connections.attributeRange(element, 'name'), true);
			} else if (XProcSignatures.isAtomicStep(node)) {
				const step = signatures.find(element);
				const declared = declaredBy(step);
				if (!step || !declared) {
					continue;
				}
				const type = key('step type', declared.file, declared.start);
				add('step type', type, localRange({ name: element.name, start: element.start + 1, end: element.start + 1 + element.name.length }));
				if (element.contentEnd < element.end) {
					add('step type', type, localRange({ name: element.name, start: element.contentEnd + 2, end: element.contentEnd + 2 + element.name.length }), false, { isEndTag: true });
				}
				XProcSignatures.attributeRanges(text, element).filter(({ name }) => step.options.some((option) => option.name === name)).forEach(({ name, start }) =>
					add('option', key('option', declared.file, declared.start, name), { start, end: start + name.length }));
			} else if (parent && XProcSignatures.isAtomicStep(parent) && is('with-input', 'with-option')) {
				const step = signatures.find(parent.element);
				const declared = declaredBy(step);
				const range = connections.attributeRange(element, is('with-input') ? 'port' : 'name');
				const name = is('with-input') ? range?.name : XProcSignatures.plainName(range?.name) ?? range?.name;
				if (declared && range && is('with-input') && step!.inputs.some((port) => port.port === name)) {
					add('port', key('port', declared.file, declared.start, `input/${name}`), range);
				} else if (declared && is('with-option') && step!.options.some((option) => option.name === name)) {
					add('option', key('option', declared.file, declared.start, name), optionRange(range));
				}
			}
		}
		for (const reference of connections.references) {
			const target = connections.target(reference);
			if (!target) {
				continue;
			}
			const { element } = target.node;
			if (reference.step) {
				add('step name', key('step name', file, element.start), reference.step);
			}
			if (reference.port && connections.readablePorts(target)?.some((port) => port.port === reference.port!.name)) {
				const portKey = XProcNavigation.readKey(target, reference.port.name, file, declaredBy(XProcSignatures.isAtomicStep(target.node) ? signatures.find(element) : undefined));
				add('port', portKey, reference.port, false, { fallback: { start: element.start + 1, end: element.start + 1 + element.name.length } });
			}
		}
		for (const reference of connections.variableReferences()) {
			const { declaration, name } = reference;
			const imported = declaration ? undefined : signatures.importedOptions.get(name);
			if (declaration) {
				add(declaration.localName as SymbolKind, declaration.localName === 'option' ? key('option', file, declaration.parent!.element.start, name) : key('variable', file, declaration.element.start), reference);
			} else if (imported) {
				// a library is the outermost element: its options are keyed by where that starts, as in the library's own file
				const library = parseXml(XProcProblems.readFile(imported.file) ?? '');
				add('option', key('option', imported.file, library?.start ?? 0, name), reference);
			}
		}
		for (const reference of connections.functionReferences()) {
			const declared = reference.name.includes(':') ? declaredBy(signatures.find(reference.from.element, reference.name)) : undefined;
			if (declared) {
				add('step type', key('step type', declared.file, declared.start), localRange(reference));
			}
		}
		return result;
	}

	private static readKey({ node, relation }: ReadableStep, port: string, file: string, declared: { file: string, start: number } | undefined): string {
		return XProcNavigation.key('port', declared?.file ?? file, declared?.start ?? node.element.start, `${relation === 'ancestor' ? 'input' : 'output'}/${port}`);
	}

	private static occurrenceAt(document: vscode.TextDocument, position: vscode.Position): Occurrence | undefined {
		const offset = document.offsetAt(position);
		const at = XProcNavigation.occurrences(document.getText(), XProcNavigation.fileOf(document)).filter(({ start, end, kind }) => offset >= start - (kind === 'option' || kind === 'variable' ? 1 : 0) && offset <= end);
		// one the position is in, before one it's just before the start of
		return at.find(({ start }) => offset >= start) ?? at[0];
	}

	// ---------------------------------------------------------------- navigation

	private static location(document: vscode.TextDocument, file: string, { start, end }: { start: number, end: number }): vscode.Location {
		if (file === XProcNavigation.fileOf(document)) {
			return new vscode.Location(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)));
		}
		const text = XProcProblems.readFile(file) ?? '';
		const positionAt = (offset: number) => {
			const before = text.substring(0, offset).split('\n');
			return new vscode.Position(before.length - 1, before[before.length - 1].length);
		};
		return new vscode.Location(vscode.Uri.file(file), new vscode.Range(positionAt(start), positionAt(end)));
	}

	// the file that declares what an occurrence refers to
	private static declaringFile(occurrence: Occurrence): string {
		return occurrence.key.split('|')[1];
	}

	private static declarations(document: vscode.TextDocument, occurrence: Occurrence): { file: string, found: Occurrence }[] {
		const file = XProcNavigation.declaringFile(occurrence);
		const text = file === XProcNavigation.fileOf(document) ? document.getText() : XProcProblems.readFile(file);
		return text === undefined ? [] : XProcNavigation.occurrences(text, file).filter((o) => o.isDeclaration && o.key === occurrence.key).map((found) => ({ file, found }));
	}

	public static definition(document: vscode.TextDocument, position: vscode.Position): vscode.Location[] | undefined {
		const occurrence = XProcNavigation.occurrenceAt(document, position);
		if (!occurrence) {
			return undefined;
		}
		const locations = XProcNavigation.declarations(document, occurrence).map(({ file, found }) => XProcNavigation.location(document, file, found));
		return locations.length > 0 ? locations : occurrence.fallback ? [XProcNavigation.location(document, XProcNavigation.fileOf(document), occurrence.fallback)] : undefined;
	}

	// each occurrence of what's at the position: in the file - or in the workspace's pipelines, for what a file that imports
	// this one can use
	private static async all(document: vscode.TextDocument, occurrence: Occurrence): Promise<{ file: string, found: Occurrence }[]> {
		const own = XProcNavigation.fileOf(document);
		const matching = (text: string, file: string) => XProcNavigation.occurrences(text, file).filter((o) => o.key === occurrence.key).map((found) => ({ file, found }));
		const result = matching(document.getText(), own);
		const isShared = occurrence.kind === 'step type' || occurrence.kind === 'port' || occurrence.kind === 'option';
		if (!isShared || document.uri.scheme !== 'file') {
			return result;
		}
		const name = document.getText().substring(occurrence.start, occurrence.end);
		const workspaceFiles = (await vscode.workspace.findFiles(XProcNavigation.pattern, '**/node_modules/**', 5000)).filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath);
		const files = new Set([XProcNavigation.declaringFile(occurrence), ...workspaceFiles]);
		files.delete(own);
		for (const file of files) {
			const text = XProcProblems.readFile(file);
			if (text?.includes(name)) {
				result.push(...matching(text, file));
			}
		}
		return result;
	}

	public static async references(document: vscode.TextDocument, position: vscode.Position, includeDeclaration: boolean): Promise<vscode.Location[] | undefined> {
		const occurrence = XProcNavigation.occurrenceAt(document, position);
		return occurrence ? (await XProcNavigation.all(document, occurrence)).filter(({ found }) => !found.isEndTag && (includeDeclaration || !found.isDeclaration))
			.map(({ file, found }) => XProcNavigation.location(document, file, found)) : undefined;
	}

	// ---------------------------------------------------------------- rename

	public static renameRange(document: vscode.TextDocument, position: vscode.Position): vscode.Range {
		const occurrence = XProcNavigation.occurrenceAt(document, position);
		if (!occurrence) {
			throw new Error('Rename: a step\'s name, or a step type, port, option or variable declared in a pipeline');
		} else if (XProcNavigation.declarations(document, occurrence).length === 0) {
			throw new Error(`Rename: '${document.getText().substring(occurrence.start, occurrence.end)}' isn't declared in a pipeline`);
		}
		return new vscode.Range(document.positionAt(occurrence.start), document.positionAt(occurrence.end));
	}

	public static async rename(document: vscode.TextDocument, position: vscode.Position, newName: string): Promise<vscode.WorkspaceEdit> {
		XProcNavigation.renameRange(document, position);
		const occurrence = XProcNavigation.occurrenceAt(document, position)!;
		// as it may be typed: $name for a variable, or a step type with its prefix, which isn't changed
		const isVariable = occurrence.kind === 'variable' || occurrence.kind === 'option';
		const name = isVariable ? newName.trim().replace(/^\$/, '') : occurrence.kind === 'step type' ? newName.trim().replace(/^[^:]*:/, '') : newName.trim();
		if (!(isVariable ? /^(?:[\p{L}_][\p{L}\p{N}_.\u00B7-]*:)?[\p{L}_][\p{L}\p{N}_.\u00B7-]*$/u : /^[\p{L}_][\p{L}\p{N}_.\u00B7-]*$/u).test(name)) {
			throw new Error(`Rename: '${newName}' isn't a valid name for a ${occurrence.kind}`);
		}
		const edit = new vscode.WorkspaceEdit();
		(await XProcNavigation.all(document, occurrence)).forEach(({ file, found }) => {
			const { uri, range } = XProcNavigation.location(document, file, found);
			edit.replace(uri, range, name);
		});
		return edit;
	}

	// ---------------------------------------------------------------- hover, links and completion

	// the start tag that declares the name at the position
	public static hover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
		const occurrence = XProcNavigation.occurrenceAt(document, position);
		if (!occurrence || occurrence.isDeclaration || occurrence.kind === 'step type') {
			return undefined;
		}
		const file = XProcNavigation.declaringFile(occurrence);
		const text = file === XProcNavigation.fileOf(document) ? document.getText() : XProcProblems.readFile(file) ?? '';
		const declared = XProcNavigation.declarations(document, occurrence)[0]?.found ?? occurrence.fallback;
		const element = declared ? XProcSignatures.nodes(parseXml(text)).filter((node) => node.element.start < declared.start && declared.start < node.element.contentStart).pop()?.element : undefined;
		if (!element) {
			return undefined;
		}
		const tag = text.substring(element.start, element.contentStart).replace(/\s+/g, ' ');
		return new vscode.Hover(new vscode.MarkdownString().appendCodeblock(tag, 'xml'), new vscode.Range(document.positionAt(occurrence.start), document.positionAt(occurrence.end)));
	}

	// the files that a pipeline's href attributes refer to
	public static links(document: vscode.TextDocument): vscode.DocumentLink[] {
		const text = document.getText();
		const fileName = document.uri.scheme === 'file' ? document.fileName : undefined;
		return XProcSignatures.nodes(parseXml(text)).filter((node) => node.item.role === 'xproc').flatMap((node) => {
			const href = XProcSignatures.attributeRanges(text, node.element).find((attribute) => attribute.name === 'href');
			const value = node.element.attributes.get('href')?.trim();
			const path = href && value && !/[{}]/.test(value) ? HrefPaths.toPath(value, fileName) : undefined;
			return path !== undefined && XProcProblems.isFile(path) ? [new vscode.DocumentLink(new vscode.Range(document.positionAt(href!.valueStart), document.positionAt(href!.valueEnd)), vscode.Uri.file(path))] : [];
		});
	}

	// what can be read by a connection at an offset: the names of steps, each with its ports - or for depends, the steps
	public static readable(document: vscode.TextDocument, offset: number, forDepends = false): { step: string, ports: string[], element: string }[] {
		const connections = XProcNavigation.connections(document.getText(), XProcNavigation.fileOf(document));
		const node = connections?.nodeAt(offset);
		const from: XProcNode | undefined = XProcConnections.is(node, 'pipe') ? node!.parent : node;
		if (!connections || !from) {
			return [];
		}
		return connections.stepsInScope(from).filter(({ relation }) => relation !== 'self' && !(forDepends && relation === 'ancestor')).map((step) => ({
			step: XProcConnections.nameOf(step.node)!, ports: [...new Set((connections.readablePorts(step) ?? []).map((port) => port.port))], element: step.node.element.name
		}));
	}
}
