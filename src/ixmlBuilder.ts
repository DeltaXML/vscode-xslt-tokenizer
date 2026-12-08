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
import * as path from 'path';
import { SaxonLib } from './saxonLib';
import { XPathQueryServer } from './xpathQueryServer';
import { XSpecRunner } from './xspecRunner';
import { XsltDebug } from './xsltDebug';
import { XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { IxmlMappedNode, IxmlMapping, IxmlNode } from './ixmlMapping';
import { IxmlNavigation } from './ixmlNavigation';
import { IxmlParser } from './ixmlParser';
import { IxmlToken, IxmlTokenType } from './ixmlLexer';
import { IxmlBuilderFiles } from './ixmlBuilderFiles';
import { IxmlReference } from './ixmlReference';
import * as crypto from 'crypto';

// where an input can be parsed more than one way: the rule, what it matched, and its ways - and where the first two
// differ: the characters that they give to different rules, or to one rule matching different input (in characters)
export interface IxmlAmbiguity {
	rule?: string;
	start: number;
	end: number;
	ways: string[];
	differs?: { start: number; end: number; owners: { rule: string; start: number; end: number }[] };
}

// the result of parsing a sample input with a grammar (see IxmlParse.java)
export interface IxmlParseResult {
	constructed?: boolean;
	succeeded?: boolean;
	tree?: string;
	line?: number;
	column?: number;
	offset?: number;
	ambiguous?: boolean;
	parses?: number;
	grammarMs?: number;
	parseMs?: number;
	// where a failed parse failed, in characters - not UTF-16 units - and where the terminal that failed starts, e.g. a
	// literal; whether CoffeeFilter's permitted characters are for there; the rules that were to match there
	failedAt?: number;
	terminalStart?: number;
	permittedHere?: boolean;
	rules?: string[];
	// for a parse that succeeded: the result's elements and attributes, with the input each matched and its rule; where
	// it's ambiguous, in characters
	nodes?: IxmlNode[];
	ambiguities?: IxmlAmbiguity[];
	error?: { message: string; noCoffeeFilter?: boolean };
}

interface Session {
	grammar: vscode.Uri;
	sample: vscode.Uri;
	result: vscode.Uri;
	content: string;
	timer?: NodeJS.Timeout;
	// the parse awaited: a newer one supersedes it
	generation: number;
	// the result's nodes mapped to the sample's text - as it was parsed, its version - and the rules
	mapping?: IxmlMappedNode[];
	sampleVersion?: number;
}

// the Invisible XML grammar builder: a grammar (.ixml) with a sample input beside it, and the XML it parses the input
// to beside that - parsed again as either changes, as regex101 does for a regular expression. A failed parse is shown
// in the input, where it failed, with what was expected. With CoffeeFilter, the parser Saxon's invisible-xml() uses,
// in a Java process kept running (see IxmlParse.java) - from the lib folder of the SaxonJ download of the
// XSLT.tasks.saxonJar setting: any edition, as invisible-xml() needs Saxon-PE or EE but CoffeeFilter doesn't.
// The input and output - and a grammar started from an example, or new, until it's saved as a file - are the builder's
// own documents (see IxmlBuilderFiles), named e.g. (ixml input) dates, laid out with the grammar above the input and
// the output beside them. The parser's time grows steeply with the input, so an input of more than maxLiveLength
// characters is parsed after a longer pause in typing - and a parse taking more than timeoutMs is stopped
export class IxmlBuilder implements vscode.TextDocumentContentProvider {
	public static readonly scheme = 'ixml-result';
	public static readonly openCommand = 'xslt-xpath.ixmlOpenBuilder';
	public static readonly chooseSampleCommand = 'xslt-xpath.ixmlChooseSample';
	public static readonly saveGrammarCommand = 'xslt-xpath.ixmlSaveGrammarAs';
	public static readonly exampleCommand = 'xslt-xpath.ixmlNewFromExample';
	// the example grammars, each with a sample: in xslt-resources/ixml/examples - name.ixml and name.txt, or for a grammar
	// the extension uses, the grammar's own file, relative to that folder
	public static readonly examples: { name: string; label: string; description: string; grammar?: string }[] = [
		{ name: 'dates', label: 'Dates', description: 'marks: elements, attributes and hidden rules' },
		{ name: 'csv', label: 'CSV', description: 'repeats with separators (++), line ends (#a), quoted fields' },
		{ name: 'arithmetic', label: 'Arithmetic', description: 'precedence without ambiguity' },
		{ name: 'url', label: 'URL', description: 'optional parts (?) and sets that exclude characters (~)' },
		{ name: 'log', label: 'Log lines', description: 'insertions (+): text that isn\'t in the input' },
		{ name: 'phone', label: 'Phone numbers', description: 'Unicode classes (Nd), and leaving out characters' },
		{ name: 'renaming', label: 'Time ranges', description: 'ixml 1.1 renaming: one rule, two names (name>alias)' },
		{ name: 'xdoc-md', label: 'xdoc-md notes', description: 'a real grammar: the documentation notes of xsl:note', grammar: '../../xdoc-md/xdoc-md.ixml' }
	];

	// an example's grammar file, in the examples folder
	public static exampleGrammar(examplesFolder: string, example: { name: string; grammar?: string }): string {
		return path.join(examplesFolder, example.grammar ?? `${example.name}.ixml`);
	}
	public static readonly mainClass = 'com.deltaxml.xslt.debug.IxmlParse';
	public static maxLiveLength = 4000;
	public static timeoutMs = 10000;
	public static debounceMs = 300;
	// for an input of more than maxLiveLength characters
	public static largeDebounceMs = 2000;
	public static autoSaveMs = 500;
	private static instance: IxmlBuilder | undefined;
	// the labels of the builder's documents - their names, in their editors' tabs
	public static readonly grammarPrefix = '(ixml) ';
	public static readonly inputPrefix = '(ixml input) ';
	public static readonly outputPrefix = '(ixml output) ';
	private files!: IxmlBuilderFiles;
	private readonly autoSaving = new Set<string>();
	private readonly autoSaveTimers = new Map<string, NodeJS.Timeout>();

	private readonly sessions = new Map<string, Session>();
	private readonly changed = new vscode.EventEmitter<vscode.Uri>();
	public readonly onDidChange = this.changed.event;
	private readonly server = new XPathQueryServer();
	private readonly diagnostics = vscode.languages.createDiagnosticCollection('ixml-sample');
	// where the node at the cursor is: in the sample, the result and the grammar
	private readonly highlight = vscode.window.createTextEditorDecorationType({
		backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
		borderColor: new vscode.ThemeColor('editor.findMatchBorder'), borderStyle: 'solid', borderWidth: '1px'
	});

	private constructor(private readonly context: vscode.ExtensionContext) { }

	public static activate(context: vscode.ExtensionContext) {
		const builder = new IxmlBuilder(context);
		IxmlBuilder.instance = builder;
		builder.files = IxmlBuilderFiles.register(context);
		context.subscriptions.push(builder.changed, builder.diagnostics, { dispose: () => builder.server.dispose() },
			vscode.workspace.registerTextDocumentContentProvider(IxmlBuilder.scheme, builder),
			// from an editor's title bar or menu, the arguments are the editor's resource and an object for its group - so
			// each argument is used only when it's of the type expected
			vscode.commands.registerCommand(IxmlBuilder.openCommand, (uri?: unknown, inputFrom?: unknown) => builder.open(IxmlBuilder.uriArg(uri), IxmlBuilder.uriArg(inputFrom))),
			vscode.commands.registerCommand(IxmlBuilder.chooseSampleCommand, (uri?: unknown, file?: unknown) => builder.loadInput(IxmlBuilder.uriArg(uri), IxmlBuilder.uriArg(file))),
			vscode.commands.registerCommand(IxmlBuilder.exampleCommand, (name?: unknown, newName?: unknown) => builder.newFromExample(IxmlBuilder.stringArg(name), IxmlBuilder.stringArg(newName))),
			vscode.commands.registerCommand(IxmlBuilder.saveGrammarCommand, (uri?: unknown, file?: unknown) => builder.saveGrammarAs(IxmlBuilder.uriArg(uri), IxmlBuilder.uriArg(file))),
			vscode.commands.registerCommand(IxmlReference.showCommand, () => builder.showReference()),
			vscode.workspace.onDidChangeTextDocument((event) => builder.changedDocument(event.document, false)),
			vscode.workspace.onDidSaveTextDocument((document) => builder.changedDocument(document, true)),
			vscode.workspace.onDidCloseTextDocument((document) => {
				if (document.uri.scheme === IxmlBuilder.scheme) {
					builder.close(document.uri);
				}
			}),
			builder.highlight,
			vscode.window.onDidChangeTextEditorSelection((event) => builder.selectionChanged(event.textEditor)),
			vscode.languages.registerHoverProvider({ scheme: IxmlBuilderFiles.scheme }, { provideHover: (document, position) => builder.sampleHover(document, position) }));
	}

	private static uriArg(arg: unknown): vscode.Uri | undefined {
		return arg instanceof vscode.Uri ? arg : undefined;
	}

	private static stringArg(arg: unknown): string | undefined {
		return typeof arg === 'string' ? arg : undefined;
	}

	// for testing: the node of a session's result at an offset in its sample
	public static nodeAtSample(grammar: vscode.Uri, offset: number): IxmlMappedNode | undefined {
		const session = IxmlBuilder.instance?.sessions.get(grammar.toString());
		return session?.mapping ? IxmlMapping.atInput(session.mapping, offset) : undefined;
	}

	// the session whose sample or result the document is - with its mapping, if it's for the sample's text
	private sessionOf(document: vscode.TextDocument): { session: Session; inSample: boolean } | undefined {
		for (const session of this.sessions.values()) {
			if (document.uri.toString() === session.result.toString()) {
				return { session, inSample: false };
			}
			if (document.uri.toString() === session.sample.toString()) {
				return { session, inSample: true };
			}
		}
		return undefined;
	}

	// for testing: what was last highlighted, by document - its text
	public static readonly highlighted = new Map<string, string[]>();

	// the cursor in the sample or result: its node highlighted in the other, and its rule in the grammar
	private selectionChanged(editor: vscode.TextEditor) {
		const found = this.sessionOf(editor.document);
		if (!found) {
			return;
		}
		const { session, inSample } = found;
		const mapping = session.mapping && (!inSample || session.sampleVersion === editor.document.version) ? session.mapping : undefined;
		const offset = editor.document.offsetAt(editor.selection.active);
		const node = mapping ? (inSample ? IxmlMapping.atInput(mapping, offset) : IxmlMapping.atResult(mapping, offset)) : undefined;
		const editors = vscode.window.visibleTextEditors;
		const show = (uri: vscode.Uri, ranges: (document: vscode.TextDocument) => vscode.Range[], reveal: boolean) => {
			for (const e of editors.filter((e) => e.document.uri.toString() === uri.toString())) {
				const r = node ? ranges(e.document) : [];
				e.setDecorations(this.highlight, r);
				IxmlBuilder.highlighted.set(e.document.uri.toString(), r.map((range) => e.document.getText(range)));
				if (reveal && r.length > 0) {
					e.revealRange(r[0], vscode.TextEditorRevealType.InCenterIfOutsideViewport);
				}
			}
		};
		show(session.sample, (d) => [new vscode.Range(d.positionAt(node!.inputStart), d.positionAt(node!.inputEnd))], !inSample);
		show(session.result, (d) => node!.highlights.map(([start, end]) => new vscode.Range(d.positionAt(start), d.positionAt(end))), inSample);
		show(session.grammar, (d) => {
			const rule = IxmlNavigation.grammar(d).rules.find((r) => r.name === node!.rule);
			return rule ? [new vscode.Range(d.positionAt(rule.nameToken.start), d.positionAt(rule.nameToken.end))] : [];
		}, true);
	}

	// in the sample: the path to the result's node there, and its rule
	private sampleHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
		const found = this.sessionOf(document);
		if (!found?.inSample || !found.session.mapping || found.session.sampleVersion !== document.version) {
			return undefined;
		}
		const node = IxmlMapping.atInput(found.session.mapping, document.offsetAt(position));
		if (!node) {
			return undefined;
		}
		const md = new vscode.MarkdownString();
		md.appendMarkdown(`Invisible XML: \`${IxmlMapping.path(node)}\` - rule \`${node.rule}\``);
		return new vscode.Hover(md, new vscode.Range(document.positionAt(node.inputStart), document.positionAt(node.inputEnd)));
	}

	// for testing: the session's result for a grammar, once its parse is done
	public static resultFor(grammar: vscode.Uri): string | undefined {
		return IxmlBuilder.instance?.sessions.get(grammar.toString())?.content;
	}

	// for testing: the input of a grammar's builder
	public static inputFor(grammar: vscode.Uri): vscode.Uri | undefined {
		return IxmlBuilder.instance?.sessions.get(grammar.toString())?.sample;
	}

	public provideTextDocumentContent(uri: vscode.Uri): string {
		const session = [...this.sessions.values()].find((s) => s.result.toString() === uri.toString());
		if (session) {
			return session.content;
		}
		// a result restored with the window, after a reload: its builder started again - the grammar is in its query
		if (uri.query) {
			const grammar = vscode.Uri.parse(uri.query);
			setTimeout(() => this.start(grammar));
			return '<!-- Invisible XML: parsing... -->';
		}
		return '<!-- Invisible XML: no grammar builder for this result -->';
	}

	// the label of a builder document, or a grammar file's name
	public static label(uri: vscode.Uri): string {
		return path.posix.basename(uri.path);
	}

	// the key of a grammar's builder documents, and its name: for a file, a hash of its path and its name; for a
	// grammar of the builder's own, those in its path - /key/(ixml) name
	private static keyOf(grammar: vscode.Uri): { key: string; name: string } {
		if (grammar.scheme === IxmlBuilderFiles.scheme) {
			const [key] = grammar.path.split('/').filter((p) => p);
			return { key, name: IxmlBuilder.label(grammar).substring(IxmlBuilder.grammarPrefix.length) };
		}
		return { key: crypto.createHash('sha1').update(grammar.fsPath).digest('hex').substring(0, 10), name: path.basename(grammar.fsPath, '.ixml') };
	}

	private static builderUri(key: string, prefix: string, name: string): vscode.Uri {
		return vscode.Uri.from({ scheme: IxmlBuilderFiles.scheme, path: `/${key}/${prefix}${name}` });
	}

	// a grammar the builder can open: an .ixml file, or one of its own
	private static isGrammar(uri: vscode.Uri | undefined): uri is vscode.Uri {
		return !!uri && (uri.fsPath.endsWith('.ixml') || (uri.scheme === IxmlBuilderFiles.scheme && IxmlBuilder.label(uri).startsWith(IxmlBuilder.grammarPrefix)));
	}

	// the session for a grammar - with its input, made if it isn't there - its output parsed, without showing it
	private start(grammar: vscode.Uri, inputText?: string): Session {
		const { key, name } = IxmlBuilder.keyOf(grammar);
		const input = IxmlBuilder.builderUri(key, IxmlBuilder.inputPrefix, name);
		if (inputText !== undefined || !this.files.exists(input)) {
			this.files.write(input, inputText ?? '');
		}
		const result = vscode.Uri.from({ scheme: IxmlBuilder.scheme, path: `/${key}/${IxmlBuilder.outputPrefix}${name}`, query: grammar.toString() });
		const previous = this.sessions.get(grammar.toString());
		if (previous?.timer) {
			clearTimeout(previous.timer);
		}
		const session: Session = { grammar, sample: input, result, content: previous?.content ?? '<!-- Invisible XML: parsing... -->', generation: 0 };
		this.sessions.set(grammar.toString(), session);
		this.parse(session);
		return session;
	}

	// opens the builder for the grammar - the active editor's - with its input: the grammar above the input, on the left,
	// and the output on the right. With a file, its text as the input. With no grammar, one to start from is chosen
	private async open(uri?: vscode.Uri, inputFrom?: vscode.Uri, inputText?: string) {
		const grammar = uri ?? vscode.window.activeTextEditor?.document.uri;
		if (!IxmlBuilder.isGrammar(grammar)) {
			await this.newFromExample();
			return;
		}
		const session = this.start(grammar, inputFrom ? fs.readFileSync(inputFrom.fsPath, 'utf8') : inputText);
		// the grammar above the input; the output - above the syntax reference, unless that was closed
		const reference = IxmlReference.wanted;
		const right = reference ? { groups: [{ size: 0.6 }, { size: 0.4 }], size: 0.5 } : { size: 0.5 };
		await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{ groups: [{}, {}], size: 0.5 }, right] });
		await vscode.window.showTextDocument(grammar, { viewColumn: vscode.ViewColumn.One, preview: false });
		await vscode.window.showTextDocument(session.sample, { viewColumn: vscode.ViewColumn.Two, preview: false, preserveFocus: true });
		const resultDocument = await vscode.workspace.openTextDocument(session.result);
		if (resultDocument.languageId !== 'xml') {
			await vscode.languages.setTextDocumentLanguage(resultDocument, 'xml');
		}
		await vscode.window.showTextDocument(session.result, { viewColumn: vscode.ViewColumn.Three, preview: false, preserveFocus: true });
		if (reference) {
			await IxmlReference.show(vscode.ViewColumn.Four, true);
		}
	}

	// the syntax reference shown again: in the builder's layout, for the active editor's builder - or the last opened -
	// or, with no builder open, beside the active editor
	private async showReference() {
		const active = vscode.window.activeTextEditor?.document.uri.toString();
		const sessions = [...this.sessions.values()];
		const session = sessions.find((s) => [s.grammar, s.sample, s.result].some((u) => u.toString() === active)) ?? sessions[sessions.length - 1];
		if (session) {
			await IxmlReference.want();
			await this.open(session.grammar);
		} else {
			await IxmlReference.show(vscode.ViewColumn.Beside, false);
		}
	}

	// a grammar to start from, in the builder's own documents - an example, with its sample as the input, or a new one:
	// (ixml) name and (ixml input) name. One already there is opened as it is: it may have been changed
	private async newFromExample(name?: string, newName?: string) {
		let example = IxmlBuilder.examples.find((e) => e.name === name);
		let empty = name === IxmlBuilder.emptyGrammar;
		if (!example && !empty) {
			const items: (vscode.QuickPickItem & { example?: typeof IxmlBuilder.examples[number] })[] = [
				{ label: '$(new-file) New grammar...', description: 'a grammar to write, with an input' },
				{ label: 'Examples', kind: vscode.QuickPickItemKind.Separator },
				...IxmlBuilder.examples.map((e) => ({ label: e.label, description: e.description, example: e }))];
			const pick = await vscode.window.showQuickPick(items, { title: 'Invisible XML: Grammar Builder', placeHolder: 'A grammar to start from - with an input' });
			if (!pick) {
				return;
			}
			example = pick.example;
			empty = !example;
		}
		let grammar: vscode.Uri;
		if (example) {
			grammar = IxmlBuilder.builderUri(`example-${example.name}`, IxmlBuilder.grammarPrefix, example.name);
			const source = vscode.Uri.joinPath(this.context.extensionUri, 'xslt-resources', 'ixml', 'examples').fsPath;
			if (!this.files.exists(grammar)) {
				this.files.write(grammar, fs.readFileSync(IxmlBuilder.exampleGrammar(source, example), 'utf8'));
				this.files.write(IxmlBuilder.builderUri(`example-${example.name}`, IxmlBuilder.inputPrefix, example.name), fs.readFileSync(path.join(source, `${example.name}.txt`), 'utf8'));
			}
		} else {
			const chosen = newName ?? await vscode.window.showInputBox({ title: 'Invisible XML: New Grammar', prompt: 'The grammar\'s name - e.g. what it parses', value: 'grammar',
				validateInput: (v) => /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u.test(v) ? undefined : 'Letters, digits, spaces, \'.\', \'-\' or \'_\'' });
			if (!chosen) {
				return;
			}
			grammar = IxmlBuilder.builderUri(`new-${chosen.replace(/[^\p{L}\p{N}_-]/gu, '_')}`, IxmlBuilder.grammarPrefix, chosen);
			if (!this.files.exists(grammar)) {
				this.files.write(grammar, IxmlBuilder.starterGrammar);
			}
		}
		await this.open(grammar);
	}

	// a grammar of the builder's own saved as a file - by default in the workspace's first folder - and the builder
	// opened on the file, with the same input. The builder's own documents are closed
	private async saveGrammarAs(uri?: vscode.Uri, file?: vscode.Uri) {
		const grammar = uri ?? vscode.window.activeTextEditor?.document.uri;
		if (!grammar || grammar.scheme !== IxmlBuilderFiles.scheme || !IxmlBuilder.isGrammar(grammar)) {
			vscode.window.showInformationMessage('Invisible XML: Save Grammar As is for a grammar the builder made - an example, or a new grammar');
			return;
		}
		const { name } = IxmlBuilder.keyOf(grammar);
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri;
		const target = file ?? await vscode.window.showSaveDialog({ title: 'Save the grammar as', filters: { 'Invisible XML': ['ixml'] },
			...(workspaceFolder ? { defaultUri: vscode.Uri.joinPath(workspaceFolder, `${name}.ixml`) } : {}) });
		if (!target) {
			return;
		}
		const grammarDocument = await vscode.workspace.openTextDocument(grammar);
		fs.mkdirSync(path.dirname(target.fsPath), { recursive: true });
		fs.writeFileSync(target.fsPath, grammarDocument.getText());
		const session = this.sessions.get(grammar.toString());
		const input = session ? (await vscode.workspace.openTextDocument(session.sample)).getText() : undefined;
		// saved, so closing them doesn't ask
		const own = [grammar, ...(session ? [session.sample, session.result] : [])];
		for (const document of vscode.workspace.textDocuments.filter((d) => own.some((u) => u.toString() === d.uri.toString()) && d.isDirty)) {
			await document.save();
		}
		await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((g) => g.tabs)
			.filter((tab) => tab.input instanceof vscode.TabInputText && own.some((u) => u.toString() === (tab.input as vscode.TabInputText).uri.toString())));
		if (session) {
			this.close(session.result);
		}
		await this.open(target, undefined, input);
	}

	// the input replaced with a file's text - for the active editor's grammar, opening the builder if it isn't open
	private async loadInput(uri?: vscode.Uri, file?: vscode.Uri) {
		const grammar = uri ?? vscode.window.activeTextEditor?.document.uri;
		const session = grammar ? this.sessions.get(grammar.toString()) ?? [...this.sessions.values()].find((s) => s.sample.toString() === grammar.toString()) : undefined;
		const target = session?.grammar ?? grammar;
		if (!IxmlBuilder.isGrammar(target)) {
			vscode.window.showInformationMessage('Invisible XML: open a grammar (.ixml) first');
			return;
		}
		const chosen = file ?? (await vscode.window.showOpenDialog({ canSelectMany: false, title: 'The input for the grammar builder' }))?.[0];
		if (!chosen) {
			return;
		}
		await this.open(target, chosen);
	}

	public static readonly emptyGrammar = 'empty';
	// a new grammar: lines of text, to change for the format
	public static readonly starterGrammar = `{ An Invisible XML grammar: a rule on each line - name: what it matches.
  The first rule is the root: the XML's document element. Change these rules for your format. }
document: line++-#a, -#a?.
line: ~[#a]+.
`;

	private close(result: vscode.Uri) {
		for (const [key, session] of this.sessions) {
			if (session.result.toString() === result.toString()) {
				if (session.timer) {
					clearTimeout(session.timer);
				}
				this.diagnostics.delete(session.sample);
				this.sessions.delete(key);
			}
		}
	}

	// a grammar or sample changed: parsed again, after a pause in typing - or for a large sample, only when saved
	// a grammar or input changed: parsed again after a pause in typing - a longer one for a large input, as the time to
	// parse grows steeply with its length - or at once when saved. The builder's own documents are saved for it, shortly
	// after a change, so closing them never asks: those saves are ignored here
	private changedDocument(document: vscode.TextDocument, saved: boolean) {
		const key = document.uri.toString();
		if (document.uri.scheme === IxmlBuilderFiles.scheme) {
			if (saved && this.autoSaving.has(key)) {
				return;
			}
			if (!saved) {
				clearTimeout(this.autoSaveTimers.get(key));
				this.autoSaveTimers.set(key, setTimeout(async () => {
					this.autoSaveTimers.delete(key);
					if (document.isDirty && !document.isClosed) {
						this.autoSaving.add(key);
						try {
							await document.save();
						} finally {
							this.autoSaving.delete(key);
						}
					}
				}, IxmlBuilder.autoSaveMs));
			}
		}
		for (const session of this.sessions.values()) {
			if (key !== session.grammar.toString() && key !== session.sample.toString()) {
				continue;
			}
			if (session.timer) {
				clearTimeout(session.timer);
			}
			const input = vscode.workspace.textDocuments.find((d) => d.uri.toString() === session.sample.toString());
			const large = (input?.getText().length ?? 0) > IxmlBuilder.maxLiveLength;
			session.timer = setTimeout(() => this.parse(session), saved ? 0 : large ? IxmlBuilder.largeDebounceMs : IxmlBuilder.debounceMs);
		}
	}

	private async parse(session: Session) {
		session.timer = undefined;
		const generation = ++session.generation;
		const grammar = await vscode.workspace.openTextDocument(session.grammar);
		const sample = await vscode.workspace.openTextDocument(session.sample);
		const input = sample.getText();
		if (input === '') {
			this.diagnostics.delete(session.sample);
			session.mapping = undefined;
			this.show(session, `<!-- Invisible XML: the input is empty - type some in ${IxmlBuilder.label(session.sample)}, or start from an example: Invisible XML: New Grammar from Example... -->\n`);
			return;
		}
		const saxonJar = XSpecRunner.saxonJar(session.grammar);
		if (!saxonJar) {
			this.show(session, '<!-- Invisible XML: set XSLT.tasks.saxonJar to the Saxon jar of a SaxonJ download - any edition - for the CoffeeFilter parser in its lib folder -->');
			return;
		}
		let result: IxmlParseResult;
		try {
			result = await this.request(saxonJar, grammar.getText(), input);
		} catch (e) {
			if (generation !== session.generation) {
				// superseded by a newer parse
				return;
			}
			result = { error: { message: e instanceof Error ? e.message : String(e) } };
		}
		if (generation !== session.generation) {
			return;
		}
		this.diagnostics.set(session.sample, [...IxmlBuilder.sampleDiagnostics(sample, result), ...IxmlBuilder.ambiguityDiagnostics(sample, result, grammar)]);
		const content = IxmlBuilder.resultText(result, IxmlBuilder.label(session.grammar), IxmlBuilder.label(session.sample), input);
		session.mapping = result.nodes ? IxmlMapping.map(result.nodes, input, content) : undefined;
		session.sampleVersion = sample.version;
		this.show(session, content);
	}

	// in the Java process kept running - stopped if it takes too long
	private request(saxonJar: string, grammar: string, input: string): Promise<IxmlParseResult> {
		const adapterJar = vscode.Uri.joinPath(this.context.extensionUri, 'xslt-resources', 'xslt-debugger', 'xslt-debugger.jar').fsPath;
		const args = ['-cp', [adapterJar, ...SaxonLib.classPath(saxonJar)].join(path.delimiter), IxmlBuilder.mainClass];
		let timer: NodeJS.Timeout | undefined;
		const timeout = new Promise<IxmlParseResult>((resolve) => timer = setTimeout(() => {
			this.server.dispose();
			resolve({ error: { message: `the parse took more than ${IxmlBuilder.timeoutMs / 1000} seconds, so was stopped - a shorter input, or a less ambiguous grammar, is quicker` } });
		}, IxmlBuilder.timeoutMs));
		return Promise.race([this.server.request(XsltDebug.javaCommand, args, path.dirname(saxonJar), { grammar, input }), timeout])
			.finally(() => clearTimeout(timer));
	}

	private show(session: Session, content: string) {
		session.content = content;
		this.changed.fire(session.result);
	}

	// the result pane's text: what happened, then the XML - indented - or the failure as CoffeeFilter describes it
	public static resultText(result: IxmlParseResult, grammar: string, sample: string, input = ''): string {
		if (result.error) {
			const hint = result.error.noCoffeeFilter ? ' - a Saxon jar from Maven has no lib folder: add coffeefilter and coffeegrinder jars beside it, in lib' : '';
			return `<!-- Invisible XML: ${result.constructed === false ? `the grammar can't be used - ` : ''}${IxmlBuilder.comment(result.error.message)}${hint} -->\n`;
		}
		const time = `${result.parseMs ?? 0} ms${result.grammarMs !== undefined ? `, grammar ${result.grammarMs} ms` : ''}`;
		if (!result.succeeded) {
			const failure = IxmlBuilder.failure(result, input);
			return `<!-- Invisible XML: ${sample} doesn't match ${grammar}: at line ${failure.line + 1}, column ${failure.column + 1} - ${IxmlBuilder.comment(failure.message)} (${time}) -->\n` +
				IxmlBuilder.indent(result.tree ?? '');
		}
		const ambiguity = result.ambiguous ? ` - ambiguous: ${result.parses === undefined || result.parses < 0 ? 'more than one parse' : `${result.parses} parses`}, one is shown` : '';
		return `<!-- Invisible XML: ${sample} parsed with ${grammar} (${time})${ambiguity} -->\n` + IxmlBuilder.indent(result.tree ?? '');
	}

	// the problem in the sample, where the parse failed - from the start of the terminal that failed, e.g. 'Mai' for "May"
	public static sampleDiagnostics(sample: vscode.TextDocument, result: IxmlParseResult): vscode.Diagnostic[] {
		if (result.error || result.succeeded !== false) {
			return [];
		}
		const failure = IxmlBuilder.failure(result, sample.getText());
		const range = new vscode.Range(sample.positionAt(failure.start), sample.positionAt(failure.end));
		const diagnostic = new vscode.Diagnostic(range, failure.message, vscode.DiagnosticSeverity.Error);
		diagnostic.source = XsltTokenDiagnostics.source;
		return [diagnostic];
	}

	// where the parse is ambiguous: a warning for each place, with the rule and how many ways it matches
	public static ambiguityDiagnostics(sample: vscode.TextDocument, result: IxmlParseResult, grammar?: vscode.TextDocument): vscode.Diagnostic[] {
		const text = sample.getText();
		const characters = [...text];
		const offsetOf = (index: number) => characters.slice(0, Math.max(0, Math.min(index, characters.length))).join('').length;
		const textOf = (start: number, end: number) => characters.slice(start, end).join('');
		return (result.ambiguities ?? []).map((a) => {
			const differs = a.differs && a.differs.owners.length === 2 ? a.differs : undefined;
			const range = differs ? new vscode.Range(sample.positionAt(offsetOf(differs.start)), sample.positionAt(offsetOf(differs.end))) :
				new vscode.Range(sample.positionAt(offsetOf(a.start)), sample.positionAt(offsetOf(a.end)));
			let message: string;
			if (differs) {
				const [x, y] = differs.owners;
				const what = IxmlBuilder.describeInput(textOf(differs.start, differs.end));
				const by = x.rule !== y.rule ? `'${x.rule}' or by '${y.rule}'` :
					`'${x.rule}' matching ${IxmlBuilder.describeInput(textOf(x.start, x.end))} or by '${y.rule}' matching ${IxmlBuilder.describeInput(textOf(y.start, y.end))}`;
				message = `Invisible XML: ambiguous - ${what} can be matched by ${by}; the output shows one`;
			} else {
				const what = a.rule && !a.rule.startsWith('$') ? `'${a.rule}' matches this` : 'this can be matched';
				message = `Invisible XML: ambiguous - ${what} in ${a.ways.length} ways; the output shows one`;
			}
			const diagnostic = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Warning);
			diagnostic.source = XsltTokenDiagnostics.source;
			if (differs && grammar) {
				const first = characters[differs.start];
				const related = [...new Set(differs.owners.map((o) => o.rule))].map((rule) => IxmlBuilder.ruleLocation(grammar, rule, first))
					.filter((r): r is vscode.DiagnosticRelatedInformation => !!r);
				if (related.length > 0) {
					diagnostic.relatedInformation = related;
				}
			}
			return diagnostic;
		});
	}

	// input as a message shows it: a line end, a space or a tab by name; other text quoted - shortened if it's long
	public static describeInput(text: string): string {
		const names: { [ch: string]: string } = { '\n': 'the line end', '\r': 'the carriage return', '\r\n': 'the line end', ' ': 'the space', '\t': 'the tab' };
		if (names[text]) {
			return names[text];
		}
		const shown = [...text].length > 30 ? [...text].slice(0, 29).join('') + '…' : text;
		return `'${shown.replace(/\r?\n/g, '\\n')}'`;
	}

	// where a rule is in the grammar, for an ambiguity: its terminal that can match the character - e.g. the #a of
	// -#a? for a line end - or else its name
	public static ruleLocation(grammar: vscode.TextDocument, name: string, ch: string | undefined): vscode.DiagnosticRelatedInformation | undefined {
		const parsed = IxmlNavigation.grammar(grammar);
		const rule = parsed.rules.find((r) => r.name === name);
		if (!rule) {
			return undefined;
		}
		const text = grammar.getText();
		const matches = (t: IxmlToken): boolean => {
			if (ch === undefined) {
				return false;
			}
			if (t.type === IxmlTokenType.Hex || t.type === IxmlTokenType.String) {
				return IxmlParser.valueOf(text, t).includes(ch);
			}
			if (t.type === IxmlTokenType.Class) {
				const code = text.substring(t.start, t.end);
				try {
					return code === 'LC' ? /^[\p{Lu}\p{Ll}\p{Lt}]$/u.test(ch) : new RegExp(`^\\p{${code}}$`, 'u').test(ch);
				} catch {
					return false;
				}
			}
			return false;
		};
		// not one in a set that excludes it, e.g. the #a of ~[#a]
		let excluded = false;
		let previous: IxmlToken | undefined;
		const terminal = parsed.tokens.filter((t) => t.type !== IxmlTokenType.Comment && t.start >= rule.start && t.end <= rule.end).find((t) => {
			if (t.type === IxmlTokenType.OpenSet) {
				excluded = previous?.type === IxmlTokenType.Exclusion;
			} else if (t.type === IxmlTokenType.CloseSet) {
				excluded = false;
			}
			previous = t;
			return !excluded && matches(t);
		});
		const at = terminal ?? rule.nameToken;
		const location = new vscode.Location(grammar.uri, new vscode.Range(grammar.positionAt(at.start), grammar.positionAt(at.end)));
		const what = ch === undefined ? '' : ` ${IxmlBuilder.describeInput(ch)}`;
		return new vscode.DiagnosticRelatedInformation(location, terminal ? `'${name}': ${text.substring(at.start, at.end)} can match${what}` : `'${name}' is defined here`);
	}

	// what the failed parse found, and expected - where, as UTF-16 offsets in the input, and its 0-based line and column
	// (in characters): from where the adapter found it failed, or else CoffeeFilter's line and column
	public static failure(result: IxmlParseResult, input = ''): { message: string; start: number; end: number; line: number; column: number } {
		const tree = result.tree ?? '';
		const value = (name: string) => {
			const match = new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(tree);
			return match ? IxmlBuilder.unescape(match[1]) : undefined;
		};
		const characters = [...input];
		// a character offset as a UTF-16 one
		const offsetOf = (index: number) => characters.slice(0, Math.max(0, Math.min(index, characters.length))).join('').length;
		let failedAt: number;
		let start: number;
		if (result.failedAt !== undefined) {
			failedAt = result.failedAt;
			start = Math.min(result.terminalStart ?? failedAt, failedAt);
		} else {
			// CoffeeFilter's line and column: of a character
			const lines = input.split('\n');
			const before = lines.slice(0, Math.max((result.line ?? 1) - 1, 0)).reduce((sum, l) => sum + [...l].length + 1, 0);
			failedAt = start = before + Math.max((result.column ?? 1) - 1, 0);
		}
		const unexpected = characters[failedAt] ?? (result.failedAt === undefined ? value('unexpected') : undefined);
		const permitted = result.permittedHere === false ? undefined : value('permitted');
		const rules = result.rules?.length ? result.rules : [...[...tree.matchAll(/<open rule="([^"]*)"/g)].map((m) => m[1]), /<could-be-next>\s*<in rule="([^"]*)"/.exec(tree)?.[1] ?? '']
			.filter((r) => r && !r.startsWith('$'));
		// the innermost
		const rule = rules[rules.length - 1];
		const found = unexpected === undefined ? 'the input ended' : `'${unexpected === '\n' ? '\\n' : unexpected === '\r' ? '\\r' : unexpected}' isn't expected here`;
		const expected = permitted ? ` - expected ${permitted.replace(/, (?=[^,]*$)/, ' or ')}` : '';
		const startOffset = offsetOf(start);
		const failedOffset = offsetOf(failedAt);
		const end = unexpected !== undefined && unexpected !== '\n' && unexpected !== '\r' ? failedOffset + unexpected.length : failedOffset;
		const lineStart = input.lastIndexOf('\n', failedOffset - 1) + 1;
		const line = input.substring(0, failedOffset).split('\n').length - 1;
		return { message: `Invisible XML: ${found}${expected}${rule ? ` (in ${rule})` : ''}`, start: startOffset, end: Math.max(end, startOffset), line, column: [...input.substring(lineStart, failedOffset)].length };
	}

	private static unescape(text: string) {
		return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
			.replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10))).replace(/&amp;/g, '&');
	}

	private static comment(text: string) {
		return text.replace(/--/g, '- -');
	}

	// the XML, a tag on each line where tags are next to each other - text, and so mixed content, is left as it is
	public static indent(xml: string): string {
		const parts: string[] = [];
		let pos = 0;
		while (pos < xml.length) {
			if (xml[pos] === '<') {
				let end = pos + 1;
				let quote: string | undefined;
				for (; end < xml.length; end++) {
					const ch = xml[end];
					if (quote) {
						if (ch === quote) {
							quote = undefined;
						}
					} else if (ch === '"' || ch === '\'') {
						quote = ch;
					} else if (ch === '>') {
						break;
					}
				}
				parts.push(xml.substring(pos, end + 1));
				pos = end + 1;
			} else {
				const next = xml.indexOf('<', pos);
				const end = next < 0 ? xml.length : next;
				parts.push(xml.substring(pos, end));
				pos = end;
			}
		}
		let out = '';
		let depth = 0;
		let previousTag = false;
		for (const part of parts) {
			const isTag = part.startsWith('<');
			const isEnd = part.startsWith('</');
			const isStart = isTag && !isEnd && !part.endsWith('/>') && !part.startsWith('<?') && !part.startsWith('<!');
			if (isEnd) {
				depth--;
			}
			if (isTag && previousTag && out.length > 0) {
				out += '\n' + '  '.repeat(Math.max(depth, 0));
			}
			out += part;
			if (isStart) {
				depth++;
			}
			previousTag = isTag;
		}
		return out.replace(/\n$/, '');
	}
}
