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
	ambiguities?: { rule?: string; start: number; end: number; ways: string[] }[];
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
// in the sample, where it failed, with what was expected. With CoffeeFilter, the parser Saxon's invisible-xml() uses,
// in a Java process kept running (see IxmlParse.java) - from the lib folder of the SaxonJ download of the
// XSLT.tasks.saxonJar setting: any edition, as invisible-xml() needs Saxon-PE or EE but CoffeeFilter doesn't.
// The parser's time grows steeply with the input, so a sample of more than maxLiveLength characters is parsed only when
// it or the grammar is saved - and a parse taking more than timeoutMs is stopped
export class IxmlBuilder implements vscode.TextDocumentContentProvider {
	public static readonly scheme = 'ixml-result';
	public static readonly openCommand = 'xslt-xpath.ixmlOpenBuilder';
	public static readonly chooseSampleCommand = 'xslt-xpath.ixmlChooseSample';
	public static readonly mainClass = 'com.deltaxml.xslt.debug.IxmlParse';
	public static maxLiveLength = 4000;
	public static timeoutMs = 10000;
	public static debounceMs = 300;
	private static readonly samplesKey = 'ixml.samples';
	private static instance: IxmlBuilder | undefined;

	private readonly sessions = new Map<string, Session>();
	private readonly changed = new vscode.EventEmitter<vscode.Uri>();
	public readonly onDidChange = this.changed.event;
	private readonly server = new XPathQueryServer();
	private readonly diagnostics = vscode.languages.createDiagnosticCollection('ixml-sample');
	// where the node at the cursor is: in the sample, the result and the grammar
	private readonly highlight = vscode.window.createTextEditorDecorationType({
		backgroundColor: new vscode.ThemeColor('editor.wordHighlightStrongBackground'),
		borderColor: new vscode.ThemeColor('editor.wordHighlightStrongBorder'), borderStyle: 'solid', borderWidth: '1px'
	});

	private constructor(private readonly context: vscode.ExtensionContext) { }

	public static activate(context: vscode.ExtensionContext) {
		const builder = new IxmlBuilder(context);
		IxmlBuilder.instance = builder;
		context.subscriptions.push(builder.changed, builder.diagnostics, { dispose: () => builder.server.dispose() },
			vscode.workspace.registerTextDocumentContentProvider(IxmlBuilder.scheme, builder),
			vscode.commands.registerCommand(IxmlBuilder.openCommand, (uri?: vscode.Uri, sample?: vscode.Uri) => builder.open(uri, false, sample)),
			vscode.commands.registerCommand(IxmlBuilder.chooseSampleCommand, (uri?: vscode.Uri) => builder.open(uri, true)),
			vscode.workspace.onDidChangeTextDocument((event) => builder.changedDocument(event.document, false)),
			vscode.workspace.onDidSaveTextDocument((document) => builder.changedDocument(document, true)),
			vscode.workspace.onDidCloseTextDocument((document) => {
				if (document.uri.scheme === IxmlBuilder.scheme) {
					builder.close(document.uri);
				}
			}),
			builder.highlight,
			vscode.window.onDidChangeTextEditorSelection((event) => builder.selectionChanged(event.textEditor)),
			vscode.languages.registerHoverProvider({ scheme: 'file' }, { provideHover: (document, position) => builder.sampleHover(document, position) }));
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
				if (reveal && r.length > 0) {
					e.revealRange(r[0], vscode.TextEditorRevealType.InCenterIfOutsideViewport);
				}
			}
		};
		show(session.sample, (d) => [new vscode.Range(d.positionAt(node!.inputStart), d.positionAt(node!.inputEnd))], !inSample);
		show(session.result, (d) => [new vscode.Range(d.positionAt(node!.nameStart), d.positionAt(node!.nameEnd))], inSample);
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

	public provideTextDocumentContent(uri: vscode.Uri): string {
		return [...this.sessions.values()].find((s) => s.result.toString() === uri.toString())?.content ?? '<!-- Invisible XML: no grammar builder for this result -->';
	}

	// opens the builder for the grammar - the active editor's - with its sample: the one given, the one used before, or
	// one chosen
	private async open(uri?: vscode.Uri, choose = false, sampleUri?: vscode.Uri) {
		const grammarUri = uri ?? vscode.window.activeTextEditor?.document.uri;
		if (!grammarUri || !grammarUri.fsPath.endsWith('.ixml')) {
			vscode.window.showInformationMessage('Invisible XML: open a grammar (.ixml) first');
			return;
		}
		const samples = this.context.workspaceState.get<{ [grammar: string]: string }>(IxmlBuilder.samplesKey, {});
		let sample = sampleUri?.fsPath ?? (choose ? undefined : samples[grammarUri.fsPath]);
		if (!sample || !fs.existsSync(sample)) {
			sample = await this.chooseSample(grammarUri);
			if (!sample) {
				return;
			}
		}
		if (sample !== samples[grammarUri.fsPath]) {
			await this.context.workspaceState.update(IxmlBuilder.samplesKey, { ...samples, [grammarUri.fsPath]: sample });
		}
		const name = path.basename(grammarUri.fsPath, '.ixml');
		const result = vscode.Uri.from({ scheme: IxmlBuilder.scheme, path: `/${name} (parse result).xml`, query: grammarUri.toString() });
		const previous = this.sessions.get(grammarUri.toString());
		if (previous?.timer) {
			clearTimeout(previous.timer);
		}
		const session: Session = { grammar: grammarUri, sample: vscode.Uri.file(sample), result, content: '<!-- Invisible XML: parsing... -->', generation: 0 };
		this.sessions.set(grammarUri.toString(), session);
		const grammarEditor = await vscode.window.showTextDocument(grammarUri, { preview: false });
		const column = (grammarEditor.viewColumn ?? vscode.ViewColumn.One) + 1;
		await vscode.window.showTextDocument(session.sample, { viewColumn: column, preview: false, preserveFocus: true });
		const resultDocument = await vscode.workspace.openTextDocument(result);
		await vscode.languages.setTextDocumentLanguage(resultDocument, 'xml');
		await vscode.window.showTextDocument(resultDocument, { viewColumn: column + 1, preview: false, preserveFocus: true });
		await this.parse(session, true);
	}

	// a sample: a new file beside the grammar, or one chosen
	private async chooseSample(grammar: vscode.Uri): Promise<string | undefined> {
		const newSample = path.join(path.dirname(grammar.fsPath), `${path.basename(grammar.fsPath, '.ixml')}-sample.txt`);
		const create = fs.existsSync(newSample) ? `Use ${path.basename(newSample)}` : `New sample: ${path.basename(newSample)}`;
		const pick = await vscode.window.showQuickPick([create, 'Choose a file...'], { title: `Invisible XML: the sample input for ${path.basename(grammar.fsPath)}` });
		if (pick === create) {
			if (!fs.existsSync(newSample)) {
				fs.writeFileSync(newSample, '');
			}
			return newSample;
		}
		if (pick) {
			const chosen = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(path.dirname(grammar.fsPath)), canSelectMany: false, title: 'The sample input' });
			return chosen?.[0]?.fsPath;
		}
		return undefined;
	}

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
	private changedDocument(document: vscode.TextDocument, saved: boolean) {
		for (const session of this.sessions.values()) {
			if (document.uri.toString() !== session.grammar.toString() && document.uri.toString() !== session.sample.toString()) {
				continue;
			}
			if (session.timer) {
				clearTimeout(session.timer);
			}
			session.timer = setTimeout(() => this.parse(session, saved), saved ? 0 : IxmlBuilder.debounceMs);
		}
	}

	private async parse(session: Session, saved: boolean) {
		session.timer = undefined;
		const generation = ++session.generation;
		const grammar = await vscode.workspace.openTextDocument(session.grammar);
		const sample = await vscode.workspace.openTextDocument(session.sample);
		const input = sample.getText();
		if (!saved && input.length > IxmlBuilder.maxLiveLength) {
			this.show(session, `<!-- Invisible XML: the sample has ${input.length} characters - parsed only when it or the grammar is saved, above ${IxmlBuilder.maxLiveLength}, as the time to parse grows steeply with its length -->\n` +
				session.content.replace(/^<!-- Invisible XML: the sample has .*-->\n/, ''));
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
		this.diagnostics.set(session.sample, [...IxmlBuilder.sampleDiagnostics(sample, result), ...IxmlBuilder.ambiguityDiagnostics(sample, result)]);
		const content = IxmlBuilder.resultText(result, path.basename(session.grammar.fsPath), path.basename(session.sample.fsPath), input);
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
			resolve({ error: { message: `the parse took more than ${IxmlBuilder.timeoutMs / 1000} seconds, so was stopped - a shorter sample, or a less ambiguous grammar, is quicker` } });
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
	public static ambiguityDiagnostics(sample: vscode.TextDocument, result: IxmlParseResult): vscode.Diagnostic[] {
		const text = sample.getText();
		const characters = [...text];
		const offsetOf = (index: number) => characters.slice(0, Math.max(0, Math.min(index, characters.length))).join('').length;
		return (result.ambiguities ?? []).map((a) => {
			const range = new vscode.Range(sample.positionAt(offsetOf(a.start)), sample.positionAt(offsetOf(a.end)));
			const what = a.rule && !a.rule.startsWith('$') ? `'${a.rule}' matches this` : 'this can be matched';
			const diagnostic = new vscode.Diagnostic(range, `Invisible XML: ambiguous - ${what} in ${a.ways.length} ways; the result shows one`, vscode.DiagnosticSeverity.Warning);
			diagnostic.source = XsltTokenDiagnostics.source;
			return diagnostic;
		});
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
