/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *
 *  Contributors:
 *  DeltaXML Ltd. - XPath queries on XML files
 */
import * as vscode from 'vscode';
import * as path from 'path';
import * as cp from 'child_process';
import { XMLConfiguration } from './languageConfigurations';
import { XsltSymbolProvider } from './xsltSymbolProvider';
import { XsltDefinitionProvider } from './xsltDefinitionProvider';
import { XsltDebug } from './xsltDebug';
import { unquotedPath } from './settingPaths';
import { XPathQueryResults, XPathQueryFound } from './xpathQueryResults';
import { XPathQueryServer } from './xpathQueryServer';
import { XPathVersion, XPathVersionNumber, XPathQueryMode } from './xpathVersion';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { SaxonLib } from './saxonLib';

// an item of a query's result, from XPathQuery (in the debug adapter's jar): a node - where it is among the document's
// elements, and for an attribute its name - or an atomic value, or another item (a map, array or function)
export interface XPathQueryItem {
	kind: 'node' | 'atomic' | 'other';
	nodeKind?: string;
	path?: string;
	positions?: number[];
	name?: string;
	textIndex?: number;
	value?: string;
	type?: string;
	// where it is in the XML file, 1-based - for an assistant's query only: an attribute or text has its element's
	line?: number;
	column?: number;
	// for a node in another document than the one queried, e.g. from doc(): its URI - its positions are that document's
	otherDocument?: string;
}

// as VS Code's vscode.getEditorLayout gives it: groups in rows or columns, nested, each with its size
export interface EditorLayoutGroup {
	size?: number;
	groups?: EditorLayoutGroup[];
}

export interface EditorLayout {
	orientation: number;
	groups: EditorLayoutGroup[];
}

export interface XPathQueryResult {
	count?: number;
	items?: XPathQueryItem[];
	// the result (its first 100 items) as xdm:debug() writes it, without color - for the Output panel. Not given if
	// xdm-view can't be used, e.g. for a function item
	text?: string;
	// the XPath version Saxon used: 3.1 when 4.0 was asked for with Saxon-HE
	xpathVersion?: XPathVersionNumber;
	// for an assistant's query only: why nothing was found may be the document's default namespace
	hint?: string;
	// step: for an error in an expression a chained one runs on, which of them - from 0, the outermost
	error?: { message: string; code?: string; line?: number; column?: number; step?: number };
}

// an expression of the query file: its text, and its first line
export interface QueryExpression {
	text: string;
	startLine: number;
}

// 'Find Nodes with XPath': XPath expressions are written in a query file - an .xpath file, so with the editor's
// highlighting, checking and completion (of node names from the XML file, too) - kept for the workspace, one
// expression after another, separated by blank lines. The expression at the cursor runs with Saxon (the
// XSLT.tasks.saxonJar setting) on the XML file last in an editor; the editor goes to the first node it finds, and all
// of them are listed in VS Code's References view, to go from one to the next, and atomic values are written to an
// output channel
export class XPathQuery {
	public static readonly fileName = XPathVersion.queryFileName;
	public static readonly mainClass = 'com.deltaxml.xslt.debug.XPathQuery';
	// the most items of a result shown in the Output panel (XPathQuery.MAX_TEXT_ITEMS)
	public static readonly maxTextItems = 100;
	// a new query file's text: a first expression - the XML file's root element, quick to run - after a blank line, for
	// its ▶ Run. How it's used is in the ▶ Run hover
	public static seed(rootName?: string) {
		return `\n/${rootName ?? '*'}\n`;
	}

	// the ▶ Run hover: with the shortcut for this OS only
	public static runTooltip(platform = process.platform, chained = false) {
		const shortcut = platform === 'darwin' ? 'Cmd+Enter' : 'Ctrl+Enter';
		const what = XPathVersion.getQueryFileMode() === 'pattern' ? 'pattern' : 'expression';
		const on = chained ? (what === 'pattern' ? 'Find what the pattern below matches within the results of the one it\'s indented under' :
			'Run the expression below on each result of the one it\'s indented under') : `Run the ${what} below on the XML file last in an editor`;
		return `${on}\n\n${shortcut} runs the ${what} at the cursor - separate them with a blank line, and indent one under another to run it on that one's results`;
	}

	// an expression's indent: its first line's leading whitespace, a tab as 4 spaces
	private static indentOf(line: string) {
		return /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;
	}

	// the chain the expression at a line is the last of: indented under another expression - one before it, indented
	// less - it runs on that one's results, and so on, outermost first. Just the expression, if it isn't indented under one
	public static chainAt(text: string, line: number): QueryExpression[] | undefined {
		const expression = XPathQuery.expressionAt(text, line);
		if (!expression) {
			return undefined;
		}
		const lines = text.split(/\r?\n/);
		const starts = XPathQuery.expressionStarts(text);
		const chain = [expression];
		let indent = XPathQuery.indentOf(lines[expression.startLine]);
		for (let i = starts.indexOf(expression.startLine) - 1; i >= 0 && indent > 0; i--) {
			const own = XPathQuery.indentOf(lines[starts[i]]);
			if (own < indent) {
				chain.unshift(XPathQuery.expressionAt(text, starts[i])!);
				indent = own;
			}
		}
		return chain;
	}

	// the key a result is kept by: the chain's expressions, so a chained one's result goes when one before it changes
	private static chainKey(chain: QueryExpression[]) {
		return chain.map((e) => e.text).join('\n\u0000');
	}

	// the expression a chained one runs on the results of, on one line and cut short - for its ▶ Run
	public static runsOn(text: string, line: number, maxLength = 30): string | undefined {
		const chain = XPathQuery.chainAt(text, line);
		return chain && chain.length > 1 ? XPathQuery.cutShort(XPathQuery.withoutComments(chain[chain.length - 2].text).trim(), maxLength) : undefined;
	}


	// the expression at a line: the lines around it up to blank ones - or, from a blank line, the nearest before it -
	// unless it's only comments. Its first line, for where Saxon's errors are
	public static expressionAt(text: string, line: number): { text: string; startLine: number } | undefined {
		const lines = text.split(/\r?\n/);
		const isBlank = (i: number) => lines[i].trim() === '';
		let at = Math.min(line, lines.length - 1);
		while (at >= 0 && isBlank(at)) {
			at--;
		}
		if (at < 0) {
			return undefined;
		}
		let start = at;
		while (start > 0 && !isBlank(start - 1)) {
			start--;
		}
		let end = at;
		while (end < lines.length - 1 && !isBlank(end + 1)) {
			end++;
		}
		const expression = lines.slice(start, end + 1).join('\n');
		return XPathQuery.withoutComments(expression).trim() === '' ? undefined : { text: expression, startLine: start };
	}

	// the expressions' first lines - for the ▶ above each
	public static expressionStarts(text: string): number[] {
		const lines = text.split(/\r?\n/);
		const starts: number[] = [];
		for (let i = 0; i < lines.length; i++) {
			if (lines[i].trim() !== '' && (i === 0 || lines[i - 1].trim() === '')) {
				const expression = XPathQuery.expressionAt(text, i);
				if (expression && expression.startLine === i) {
					starts.push(i);
				}
			}
		}
		return starts;
	}

	// where each expression's '▶ Run' goes: on the blank line before it, if there is one (a line with only
	// whitespace on it), otherwise above its first line
	public static runPlaces(text: string): { expressionLine: number; onBlankLine: boolean }[] {
		const lines = text.split(/\r?\n/);
		return XPathQuery.expressionStarts(text).map((line) => ({ expressionLine: line, onBlankLine: line > 0 && lines[line - 1].trim() === '' }));
	}

	public static isQueryFile(document: vscode.TextDocument) {
		return XPathVersion.isQueryFile(document);
	}

	// the query file's blocks of lines - expressions, or only comments - each checked, and completed, on its own:
	// as the file's text with every other block blanked, keeping the positions
	public static separateBlocks(text: string): string[] {
		const lines = text.split('\n');
		const blocks: [number, number][] = [];
		lines.forEach((line, i) => {
			if (line.trim() === '') {
				return;
			}
			if (i > 0 && lines[i - 1].trim() !== '') {
				blocks[blocks.length - 1][1] = i;
			} else {
				blocks.push([i, i]);
			}
		});
		return blocks.map(([start, end]) => XPathQuery.keepLines(lines, start, end));
	}

	// the block at a line, for completion there - from a blank line, none: a new expression starts there
	public static separateBlockAt(text: string, line: number): string {
		const lines = text.split('\n');
		if (line >= lines.length || lines[line].trim() === '') {
			return XPathQuery.keepLines(lines, -1, -1);
		}
		let start = line;
		while (start > 0 && lines[start - 1].trim() !== '') {
			start--;
		}
		let end = line;
		while (end < lines.length - 1 && lines[end + 1].trim() !== '') {
			end++;
		}
		return XPathQuery.keepLines(lines, start, end);
	}

	private static keepLines(lines: string[], start: number, end: number) {
		return lines.map((line, i) => i >= start && i <= end ? line : line.replace(/[^\r]/g, ' ')).join('\n');
	}

	// a 'declare namespace p = "uri";' prolog, as the query file's checks allow, isn't XPath: it's blanked - keeping
	// the positions of the rest, for Saxon's errors - and its bindings given to Saxon separately
	public static withoutProlog(expression: string): { xpath: string; namespaces: { [prefix: string]: string } } {
		const namespaces: { [prefix: string]: string } = {};
		const declaration = /declare\s+namespace\s+([\p{L}_][\p{L}\p{N}_.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*;/uy;
		let xpath = expression;
		let offset = 0;
		for (;;) {
			// after whitespace and comments
			const skipped = /(?:\s|\(:[\s\S]*?:\))*/y;
			skipped.lastIndex = offset;
			offset += skipped.exec(xpath)![0].length;
			declaration.lastIndex = offset;
			const m = declaration.exec(xpath);
			if (!m) {
				break;
			}
			namespaces[m[1]] = m[2] ?? m[3];
			xpath = xpath.substring(0, m.index) + m[0].replace(/[^\n]/g, ' ') + xpath.substring(m.index + m[0].length);
			offset = m.index + m[0].length;
		}
		return { xpath, namespaces };
	}

	private static withoutComments(text: string) {
		return text.replace(/\(:[\s\S]*?:\)/g, '');
	}

	// the range of a node in the XML document: in its outline, from the document element down, by the elements'
	// positions - an element's name in its start tag, an attribute's, a text node's text (with the document), or for
	// another node, its element's name
	public static rangeOf(item: XPathQueryItem, symbols: vscode.DocumentSymbol[], document?: vscode.TextDocument): vscode.Range | undefined {
		if (!item.positions || item.positions.length === 0) {
			return undefined;
		}
		const elements = (list: vscode.DocumentSymbol[]) => list.filter((s) => !(s.kind === vscode.SymbolKind.Array && s.name === 'attributes'));
		let level = elements(symbols);
		let element: vscode.DocumentSymbol | undefined;
		for (const position of item.positions) {
			element = level[position - 1];
			if (!element) {
				return undefined;
			}
			level = elements(element.children);
		}
		if (item.nodeKind === 'attribute' && item.name) {
			const attributes = element!.children.find((s) => s.kind === vscode.SymbolKind.Array && s.name === 'attributes');
			const attribute = attributes?.children.find((s) => s.name === item.name);
			if (attribute) {
				return attribute.selectionRange;
			}
		}
		if (item.nodeKind === 'text' && item.textIndex && document) {
			const text = XPathQuery.textNodeSpan(document.getText(), document.offsetAt(XPathQuery.nameRange(element!).start) - 1, item.textIndex);
			if (text) {
				return new vscode.Range(document.positionAt(text[0]), document.positionAt(text[1]));
			}
		}
		return XPathQuery.nameRange(element!);
	}

	// an element's name in its start tag - its symbol's selection range starts there, but for mixed content goes on
	// to its last child
	private static nameRange(element: vscode.DocumentSymbol) {
		const start = element.selectionRange.start;
		return new vscode.Range(start, start.translate(0, element.name.split(' ')[0].length));
	}

	// where an element's nth text node is, from its start tag's '<': text nodes are the runs of text in its content
	// between child elements, comments and processing instructions - CDATA sections are part of them. Without the
	// whitespace around it, unless it's only whitespace. Found by matching tags - not by the symbols' ranges, which
	// may go on past an element's end tag
	public static textNodeSpan(xml: string, elementStart: number, textIndex: number): [number, number] | undefined {
		// after a tag's '>' - not one in an attribute value
		const tagEnd = (from: number) => {
			let quote = '';
			for (let i = from; i < xml.length; i++) {
				const c = xml[i];
				if (quote) {
					quote = c === quote ? '' : quote;
				} else if (c === '"' || c === "'") {
					quote = c;
				} else if (c === '>') {
					return i + 1;
				}
			}
			return xml.length;
		};
		const after = (from: number, end: string) => {
			const i = xml.indexOf(end, from);
			return i < 0 ? xml.length : i + end.length;
		};
		let at = tagEnd(elementStart);
		if (xml[at - 2] === '/') {
			return undefined;
		}
		const runs: [number, number][] = [];
		let runStart = at;
		let depth = 0;
		const endRun = (end: number) => {
			if (depth === 0 && end > runStart) {
				runs.push([runStart, end]);
			}
		};
		while (at < xml.length) {
			if (xml.startsWith('<![CDATA[', at)) {
				at = after(at, ']]>');
				continue;
			}
			if (xml.startsWith('</', at) && depth === 0) {
				// its end tag
				break;
			}
			if (xml[at] !== '<') {
				at++;
				continue;
			}
			endRun(at);
			if (xml.startsWith('<!--', at)) {
				at = after(at, '-->');
			} else if (xml.startsWith('<?', at)) {
				at = after(at, '?>');
			} else if (xml.startsWith('</', at)) {
				depth--;
				at = tagEnd(at);
			} else {
				at = tagEnd(at);
				depth += xml[at - 2] === '/' ? 0 : 1;
			}
			if (depth === 0) {
				runStart = at;
			}
		}
		endRun(at);
		const run = runs[textIndex - 1];
		if (!run) {
			return undefined;
		}
		const text = xml.substring(run[0], run[1]);
		const leading = text.length - text.trimStart().length;
		return text.trim() === '' ? run : [run[0] + leading, run[0] + text.trimEnd().length];
	}

	// a query's result in brief, shown after its expression: the first node found, as a path - or the values, as
	// XPath literals, cut short if they're long
	public static resultSummary(result: XPathQueryResult, maxLength = 60): string {
		const items = result.items ?? [];
		const count = result.count ?? items.length;
		if (count === 0) {
			return '= ()  nothing found';
		}
		const ofCount = count > 1 ? `  (${count} items)` : '';
		if (items[0].kind === 'node') {
			return `→ ${XPathQuery.cutShort(items[0].path ?? '', maxLength)}${count > 1 ? `  (1 of ${count})` : ''}`;
		}
		const literals = items.map((item) => item.kind === 'node' ? item.path ?? '' : item.kind === 'other' ? item.value ?? '' :
			/^(string|untypedAtomic|anyURI)$/.test(item.type ?? '') ? `'${(item.value ?? '').replace(/'/g, "''")}'` :
				item.type === 'boolean' ? `${item.value}()` : item.value ?? '');
		const values = count > 1 ? `(${literals.join(', ')}${count > items.length ? ', …' : ''})` : literals[0];
		return `= ${XPathQuery.cutShort(values, maxLength)}${values.length > maxLength || count > items.length ? ofCount : ''}`;
	}

	private static cutShort(text: string, maxLength: number) {
		const oneLine = text.replace(/\s*\n\s*/g, ' ');
		return oneLine.length > maxLength ? oneLine.substring(0, maxLength - 1) + '…' : oneLine;
	}

	private diagnostics = vscode.languages.createDiagnosticCollection('xpath-query');
	private output = vscode.window.createOutputChannel('XPath Query');
	// a Java process kept running between queries
	private server = new XPathQueryServer();
	// each query file's latest results, by the expression's text - so they stay with it as lines are added before it -
	// and the XML file it ran on
	private results = new Map<string, { expression: string; target: string; summary: string }[]>();
	private changed = new vscode.EventEmitter<void>();

	// the XML file queries run on: the one last in an editor - as the editor's Find works on the editor it's in. Not
	// the XSLT context file, chosen for a stylesheet, which stays as it is. Kept for the workspace
	public static target: vscode.Uri | undefined;
	private static targetChanged = new vscode.EventEmitter<void>();
	public static readonly onDidChangeTarget = XPathQuery.targetChanged.event;
	private static readonly targetKey = 'xpathQuery.target';
	// the XPath version of the query file's expressions, as Saxon evaluates them and the linter, completion etc. check
	// them (see XPathVersion): chosen with the status bar item - kept for the workspace
	private static readonly versionKey = 'xpathQuery.xpathVersion';
	// XPath expressions, or XSLT match patterns - chosen with the version
	private static readonly modeKey = 'xpathQuery.mode';
	private static versionChanged = new vscode.EventEmitter<void>();
	public static readonly onDidChangeVersion = XPathQuery.versionChanged.event;
	private versionItem = vscode.window.createStatusBarItem('xslt-xpath.xpathQueryVersion', vscode.StatusBarAlignment.Right, 100.09);
	// the version Saxon used last, if not the one chosen: 3.1, with Saxon-HE, for 4.0
	private versionUsed: XPathVersionNumber | undefined;

	private static saxonJarIsHE() {
		return SaxonTaskProvider.isSaxonHE(vscode.workspace.getConfiguration('XSLT.tasks').get<string>('saxonJar'));
	}

	private setVersion(version: XPathVersionNumber, mode = XPathVersion.getQueryFileMode()) {
		XPathVersion.setQueryFileVersion(version);
		XPathVersion.setQueryFileMode(mode);
		this.context.workspaceState.update(XPathQuery.versionKey, version);
		this.context.workspaceState.update(XPathQuery.modeKey, mode);
		this.versionUsed = undefined;
		this.updateVersionItem();
		XPathQuery.versionChanged.fire();
		this.changed.fire();
	}

	// e.g. 'XPath 4.0', or 'XSLT 3.0 Patterns'
	public static modeName(version: XPathVersionNumber, mode: XPathQueryMode) {
		return mode === 'pattern' ? `XSLT ${version === '4.0' ? '4.0' : '3.0'} Patterns` : `XPath ${version}`;
	}

	// XPath 3.1 or 4.0 expressions, or XSLT 3.0 or 4.0 match patterns: from a pick, or as given
	private async chooseMode(version?: XPathVersionNumber, mode?: XPathQueryMode) {
		if (!version) {
			const current = XPathQuery.modeName(XPathVersion.getQueryFileVersion(), XPathVersion.getQueryFileMode());
			const choices: { version: XPathVersionNumber; mode: XPathQueryMode; detail: string }[] = [
				{ version: '3.1', mode: 'xpath', detail: 'Expressions, as in XSLT 3.0' },
				{ version: '4.0', mode: 'xpath', detail: 'Expressions - needs Saxon-PE or Saxon-EE' },
				{ version: '3.1', mode: 'pattern', detail: 'Match patterns, as in xsl:template match - the nodes each matches' },
				{ version: '4.0', mode: 'pattern', detail: 'Match patterns, as in xsl:template match - needs Saxon-PE or Saxon-EE' }];
			const picked = await vscode.window.showQuickPick(choices.map((c) => {
				const label = XPathQuery.modeName(c.version, c.mode);
				return { label, description: label === current ? 'current' : undefined, detail: c.detail, choice: c };
			}), { title: 'Find Nodes: what the queries are' });
			if (!picked) {
				return;
			}
			version = picked.choice.version;
			mode = picked.choice.mode;
		}
		this.setVersion(version, mode ?? XPathVersion.getQueryFileMode());
	}

	// 'XPath 4.0' or 'XPath 3.1' beside the language, while the query file is in the editor - with a warning for 4.0
	// that Saxon-HE can't evaluate
	private updateVersionItem() {
		const editor = vscode.window.activeTextEditor;
		if (!editor || !XPathQuery.isQueryFile(editor.document)) {
			this.versionItem.hide();
			return;
		}
		const version = XPathVersion.getQueryFileVersion();
		const mode = XPathVersion.getQueryFileMode();
		const notSupported = version === '4.0' && (this.versionUsed === '3.1' || XPathQuery.saxonJarIsHE());
		const name = XPathQuery.modeName(version, mode);
		this.versionItem.text = `${notSupported ? '$(warning) ' : ''}${name}`;
		this.versionItem.tooltip = new vscode.MarkdownString((notSupported ?
			`**${mode === 'pattern' ? 'XSLT 4.0 patterns need' : 'XPath 4.0 needs'} Saxon-PE or Saxon-EE** - Saxon-HE evaluates XPath 3.1, so 4.0 syntax is a syntax error.\n\n` : '') +
			(mode === 'pattern' ? `Find Nodes: queries are XSLT match patterns (XPath ${version}), as in xsl:template match - each finds the nodes it matches.\n\n` :
				`Find Nodes with XPath: expressions are XPath ${version}${version === '3.1' ? ' (as in XSLT 3.0)' : ''} - checked, completed and evaluated as that.\n\n`) +
			'Click to change the version, or between XPath expressions and XSLT patterns.');
		this.versionItem.command = { title: 'Change What Queries Are', command: 'xslt-xpath.chooseXPathQueryMode' };
		this.versionItem.show();
	}

	private static isXMLFile(document: vscode.TextDocument) {
		return /^(xml|bpmn|dcp|sch|dv2-encoded|dv2-decoded)$/.test(document.languageId) && document.uri.scheme !== 'output';
	}

	private setTarget(uri: vscode.Uri) {
		if (uri.toString() !== XPathQuery.target?.toString()) {
			XPathQuery.target = uri;
			this.context.workspaceState.update(XPathQuery.targetKey, uri.toString());
			XPathQuery.targetChanged.fire();
			this.changed.fire();
		}
	}

	constructor(private context: vscode.ExtensionContext) {
		context.subscriptions.push(this.diagnostics, this.output, this.server);
		const savedVersion = context.workspaceState.get<XPathVersionNumber>(XPathQuery.versionKey);
		// without a choice: 4.0 - or 3.1, for Saxon-HE, which can't evaluate 4.0
		XPathVersion.setQueryFileVersion(savedVersion ?? (XPathQuery.saxonJarIsHE() ? '3.1' : '4.0'));
		XPathVersion.setQueryFileMode(context.workspaceState.get<XPathQueryMode>(XPathQuery.modeKey) ?? 'xpath');
		context.subscriptions.push(this.versionItem, XPathQuery.versionChanged);
		context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.toggleXPathQueryVersion', () =>
			this.setVersion(XPathVersion.getQueryFileVersion() === '4.0' ? '3.1' : '4.0')));
		context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.chooseXPathQueryMode', (version?: XPathVersionNumber, mode?: XPathQueryMode) =>
			this.chooseMode(version, mode)));
		context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => this.updateVersionItem()));
		context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
			if (e.affectsConfiguration('XSLT.tasks.saxonJar')) {
				this.versionUsed = undefined;
				this.updateVersionItem();
			}
		}));
		this.updateVersionItem();
		const saved = context.workspaceState.get<string>(XPathQuery.targetKey);
		XPathQuery.target = saved ? vscode.Uri.parse(saved) : undefined;
		const xmlEditor = [vscode.window.activeTextEditor, ...vscode.window.visibleTextEditors].find((e) => e && XPathQuery.isXMLFile(e.document));
		if (xmlEditor) {
			this.setTarget(xmlEditor.document.uri);
		}
		context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => {
			if (editor && XPathQuery.isXMLFile(editor.document)) {
				this.setTarget(editor.document.uri);
			}
		}));
		context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.findNodesWithXPath', () => this.openQueryFile()));
		context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.runXPathQuery', (uri?: vscode.Uri, line?: number) => this.run(uri, line)));
		// '▶ Run on orders.xml' for each expression: on the blank line before it, as an inlay hint, which takes no space
		// of its own - or, with no blank line before it, e.g. on the first line, as a CodeLens above it, or with CodeLens
		// turned off (editor.codeLens), as an inlay hint before it
		const selector = { language: 'xpath', pattern: '**/' + XPathQuery.fileName };
		// '▶ Run on orders.xml' - or, for an expression indented under another, '▶ Run on results of //order'
		const runTitle = (document: vscode.TextDocument, line: number) => {
			const target = XPathQuery.target;
			const on = XPathQuery.runsOn(document.getText(), line);
			return !target ? '▶ Run - first open an XML file' : on ? `▶ Run on results of ${on}` : `▶ Run on ${path.basename(target.fsPath)}`;
		};
		const runTooltip = (document: vscode.TextDocument, line: number) => XPathQuery.runTooltip(process.platform, !!XPathQuery.runsOn(document.getText(), line));
		const changed = this.changed;
		context.subscriptions.push(changed);
		context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.showXPathQueryOutput', () => this.output.show(true)));
		const codeLensOn = (document: vscode.TextDocument) => vscode.workspace.getConfiguration('editor', document).get<boolean>('codeLens', true);
		context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
			if (e.affectsConfiguration('editor.codeLens')) {
				changed.fire();
			}
		}));
		context.subscriptions.push(vscode.languages.registerCodeLensProvider(selector, {
			onDidChangeCodeLenses: changed.event,
			provideCodeLenses: (document) => XPathQuery.runPlaces(document.getText()).filter((place) => !place.onBlankLine).map((place) =>
				new vscode.CodeLens(new vscode.Range(place.expressionLine, 0, place.expressionLine, 0),
					{ title: runTitle(document, place.expressionLine), tooltip: runTooltip(document, place.expressionLine), command: 'xslt-xpath.runXPathQuery', arguments: [document.uri, place.expressionLine] }))
		}));
		context.subscriptions.push(vscode.languages.registerInlayHintsProvider(selector, {
			onDidChangeInlayHints: changed.event,
			provideInlayHints: (document, range) => {
				const text = document.getText();
				const withCodeLens = codeLensOn(document);
				const runs = XPathQuery.runPlaces(text).filter((place) => place.onBlankLine || !withCodeLens).map((place) => {
					const title = runTitle(document, place.expressionLine);
					// on the blank line before an indented expression: lined up with it - spaces before the label for the
					// indent the blank line hasn't got
					const indent = XPathQuery.indentOf(document.lineAt(place.expressionLine).text);
					const blankLength = place.onBlankLine ? document.lineAt(place.expressionLine - 1).text.length : 0;
					const label = new vscode.InlayHintLabelPart(place.onBlankLine ? ' '.repeat(Math.max(0, indent - XPathQuery.indentOf(document.lineAt(place.expressionLine - 1).text))) + title : title);
					label.command = { title, command: 'xslt-xpath.runXPathQuery', arguments: [document.uri, place.expressionLine] };
					label.tooltip = runTooltip(document, place.expressionLine);
					const hint = new vscode.InlayHint(new vscode.Position(place.onBlankLine ? place.expressionLine - 1 : place.expressionLine, blankLength), [label]);
					// before the expression, on its line
					hint.paddingRight = !place.onBlankLine;
					return hint;
				}).filter((hint) => range.contains(hint.position));
				return runs.concat(this.resultHints(document, text));
			}
		}));
		// the location of the cursor in the XML file: added to the query file from the XML file's editor - or, from the
		// query file, offered as a completion at the start of an expression
		context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.addXPathLocationToQueries', () => this.addLocation()));
		context.subscriptions.push(vscode.languages.registerCompletionItemProvider(selector, {
			provideCompletionItems: async (document, position) => {
				const start = XPathQuery.locationCompletionStart(document.getText(), position.line, position.character);
				const xmlEditor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === XPathQuery.target?.toString());
				const location = start !== undefined && xmlEditor ? await XPathQuery.cursorLocation(xmlEditor) : undefined;
				if (!location) {
					return undefined;
				}
				const item = new vscode.CompletionItem(location, vscode.CompletionItemKind.Reference);
				item.detail = `cursor in ${path.basename(xmlEditor!.document.uri.fsPath)}`;
				item.range = new vscode.Range(position.line, start!, position.line, position.character);
				item.sortText = '!';
				return [item];
			}
			// no trigger character: '/' triggers suggestions anyway (see XPathDocumentChangeHandler), from every provider -
			// as one of this provider's own, it would open them with only the location, and the element names never shown
		}));
		// the file it runs on is shown with each expression
		context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => changed.fire()));
		context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
			if (path.basename(e.document.uri.fsPath) === XPathQuery.fileName) {
				this.diagnostics.delete(e.document.uri);
			}
		}));
	}

	// the location of an XML editor's cursor, e.g. /orders/order[2]/@id - from its outline, built first if VS Code
	// hasn't asked for it yet
	private static async cursorLocation(editor: vscode.TextEditor): Promise<string | undefined> {
		await XsltDefinitionProvider.contextFileSymbols(editor.document.uri);
		return XsltSymbolProvider.getXPathFromSelection(undefined, editor);
	}

	// where a location typed at a line's cursor would start: at the start of an expression - only comments before it -
	// and replacing what's typed so far, e.g. '/ord'
	public static locationCompletionStart(text: string, line: number, character: number): number | undefined {
		const lines = text.split(/\r?\n/);
		let start = line;
		while (start > 0 && lines[start - 1].trim() !== '') {
			start--;
		}
		if (XPathQuery.withoutComments(lines.slice(start, line).join('\n')).trim() !== '') {
			return undefined;
		}
		const typed = /^(\s*)([/\w:.@[\]-]*)$/.exec(lines[line].substring(0, character));
		return typed ? typed[1].length : undefined;
	}

	// the query file's text with an expression added at the end, after a blank line - or, if it's there already, as
	// it is - and the expression's line
	public static withExpression(text: string, expression: string): { text: string; line: number } {
		const existing = XPathQuery.expressionStarts(text).find((line) => XPathQuery.expressionAt(text, line)!.text.trim() === expression);
		if (existing !== undefined) {
			return { text, line: existing };
		}
		const before = text.replace(/\s*$/, '');
		const added = `${before}\n\n${expression}\n`.replace(/^\n\n/, '\n');
		return { text: added, line: added.split('\n').length - 2 };
	}

	// from the XML file's editor: its cursor's location, as an expression in the query file, ready to run or change -
	// with the cursor not on a node, e.g. before the root element, just the query file
	private async addLocation() {
		const xmlEditor = vscode.window.activeTextEditor;
		if (!xmlEditor || !XPathQuery.isXMLFile(xmlEditor.document)) {
			vscode.window.showInformationMessage('XPath query: put the cursor on an element or attribute in an XML file first.');
			return;
		}
		const location = await XPathQuery.cursorLocation(xmlEditor);
		const queryEditor = await this.openQueryFile();
		if (!location) {
			return;
		}
		const document = queryEditor.document;
		const { text, line } = XPathQuery.withExpression(document.getText(), location);
		if (text !== document.getText()) {
			await queryEditor.edit((edit) => edit.replace(new vscode.Range(0, 0, document.lineCount, 0), text));
		}
		const end = document.lineAt(line).range.end;
		queryEditor.selection = new vscode.Selection(end, end);
		queryEditor.revealRange(new vscode.Range(end, end));
	}

	// after each expression run on the XML file queried, unchanged since, its result in brief
	private resultHints(document: vscode.TextDocument, text: string): vscode.InlayHint[] {
		const results = this.results.get(document.uri.toString()) ?? [];
		const target = XPathQuery.target?.toString();
		return XPathQuery.expressionStarts(text).flatMap((line) => {
			const chain = XPathQuery.chainAt(text, line)!;
			const expression = chain[chain.length - 1];
			const key = XPathQuery.chainKey(chain);
			const result = results.find((r) => r.expression === key && r.target === target);
			if (!result) {
				return [];
			}
			const lastLine = line + expression.text.split('\n').length - 1;
			const label = new vscode.InlayHintLabelPart(result.summary);
			label.command = { title: 'Show All', command: 'xslt-xpath.showXPathQueryOutput' };
			label.tooltip = 'The latest result - all of it in the XPath Query output';
			const hint = new vscode.InlayHint(document.lineAt(lastLine).range.end, [label]);
			hint.paddingLeft = true;
			return [hint];
		});
	}

	private setResult(queryDocument: vscode.TextDocument, expression: string, summary?: string) {
		const key = queryDocument.uri.toString();
		const target = XPathQuery.target?.toString() ?? '';
		// for each XML file: the same expression run on another keeps its result
		const results = (this.results.get(key) ?? []).filter((r) => r.expression !== expression || r.target !== target);
		if (summary !== undefined) {
			results.push({ expression, target, summary });
		}
		this.results.set(key, results);
		this.changed.fire();
	}

	private queryFileUri(): vscode.Uri {
		const storage = this.context.storageUri ?? this.context.globalStorageUri;
		return vscode.Uri.joinPath(storage, XPathQuery.fileName);
	}

	// the query file, in an editor group below the XML file - which it queries
	private async openQueryFile() {
		const active = vscode.window.activeTextEditor;
		if (active && XPathQuery.isXMLFile(active.document)) {
			this.setTarget(active.document.uri);
		}
		const uri = this.queryFileUri();
		try {
			await vscode.workspace.fs.stat(uri);
		} catch {
			await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
			// the root element: the XML file's outline has only it at the top - not comments, processing instructions or
			// a DOCTYPE. Usually cached, as VS Code's outline and breadcrumbs ask for it, and needed for completion anyway
			const target = XPathQuery.target;
			const symbols = target ? await XsltDefinitionProvider.contextFileSymbols(target) : undefined;
			await vscode.workspace.fs.writeFile(uri, Buffer.from(XPathQuery.seed(symbols?.[0]?.name), 'utf8'));
		}
		const document = await vscode.workspace.openTextDocument(uri);
		const open = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
		if (open) {
			return vscode.window.showTextDocument(document, { viewColumn: open.viewColumn });
		}
		const column = vscode.window.activeTextEditor?.viewColumn;
		await vscode.commands.executeCommand('workbench.action.newGroupBelow');
		const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Active, preview: false });
		const last = document.lineCount - 1;
		editor.selection = new vscode.Selection(last, document.lineAt(last).text.length, last, document.lineAt(last).text.length);
		// a quarter of the height the XML file's group had
		if (column) {
			const layout = XPathQuery.withQuarterBelow(await vscode.commands.executeCommand<EditorLayout>('vscode.getEditorLayout'), column);
			if (layout) {
				await vscode.commands.executeCommand('vscode.setEditorLayout', layout);
			}
		}
		return editor;
	}

	// an editor layout with the group below the one in a view column - the one just made below it - a quarter of their
	// height: the groups are numbered as they're laid out, so it's the next one, and they're in the same list
	public static withQuarterBelow(layout: EditorLayout | undefined, column: number): EditorLayout | undefined {
		if (!layout) {
			return undefined;
		}
		const copy: EditorLayout = JSON.parse(JSON.stringify(layout));
		let leaf = 0;
		const visit = (groups: EditorLayoutGroup[]): boolean => {
			for (let i = 0; i < groups.length; i++) {
				const group = groups[i];
				if (group.groups && group.groups.length > 0) {
					if (visit(group.groups)) {
						return true;
					}
				} else if (++leaf === column) {
					const below = groups[i + 1];
					if (!below || (below.groups && below.groups.length > 0)) {
						return false;
					}
					const total = (group.size ?? 1) + (below.size ?? 1);
					group.size = total * 0.75;
					below.size = total * 0.25;
					return true;
				}
			}
			return false;
		};
		return visit(copy.groups) ? copy : undefined;
	}

	// runs the expression at the line (or the cursor) of the query file
	private async run(uri?: vscode.Uri, line?: number) {
		const editor = vscode.window.activeTextEditor;
		const queryDocument = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
		if (!queryDocument) {
			return;
		}
		if (!XPathQuery.isQueryFile(queryDocument)) {
			vscode.window.showInformationMessage(`XPath query: runs an expression in the ${XPathQuery.fileName} editor - open it with 'Find Nodes with XPath...'.`);
			return;
		}
		const at = line ?? (editor && editor.document === queryDocument ? editor.selection.active.line : 0);
		// the expression, and those it runs on the results of, if it's indented under them
		const chain = XPathQuery.chainAt(queryDocument.getText(), at);
		const expression = chain?.[chain.length - 1];
		if (!chain || !expression) {
			vscode.window.showInformationMessage(`XPath query: no expression at the cursor - write one, then press ${process.platform === 'darwin' ? 'Cmd' : 'Ctrl'}+Enter.`);
			return;
		}
		const target = XPathQuery.target;
		if (!target) {
			vscode.window.showErrorMessage('XPath query: open the XML file to query first.');
			return;
		}
		const saxonJar = unquotedPath(vscode.workspace.getConfiguration('XSLT.tasks').get<string>('saxonJar'));
		if (!saxonJar) {
			vscode.window.showErrorMessage('XPath query: set the "XSLT.tasks.saxonJar" setting to your Saxon jar path first.');
			return;
		}
		const xmlDocument = await vscode.workspace.openTextDocument(target);
		const request = XPathQuery.chainRequest(chain, XPathVersion.getQueryFileMode());
		const key = XPathQuery.chainKey(chain);
		this.diagnostics.delete(queryDocument.uri);
		// only this expression's result, so it's easy to find
		this.output.clear();
		let result: XPathQueryResult;
		try {
			result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Evaluating XPath' }, () =>
				this.evaluate(saxonJar, { ...request, xml: xmlDocument.getText(), systemId: target.toString() }));
		} catch (e: any) {
			// a newer query stopped this one - e.g. one that didn't end: its result is shown instead
			if (e?.message !== XPathQueryServer.superseded) {
				vscode.window.showErrorMessage(`XPath query: Saxon couldn't be run - ${e?.message ?? e}`);
			}
			return;
		}
		if (result.xpathVersion && result.xpathVersion !== XPathVersion.getQueryFileVersion()) {
			this.output.appendLine(`Evaluated as XPath ${result.xpathVersion}: XPath ${XPathVersion.getQueryFileVersion()} needs Saxon-PE or Saxon-EE - ` +
				`change the version in the status bar, or the XSLT.tasks.saxonJar setting`);
		}
		if (result.error) {
			// in the expression, or in one it runs on the results of
			const failed = result.error.step !== undefined ? chain[result.error.step] ?? expression : expression;
			this.setResult(queryDocument, key);
			this.output.appendLine(`Error${result.error.code ? ' ' + result.error.code : ''} for ${failed.text.replace(/\s+/g, ' ').trim()}`);
			this.output.appendLine('  ' + result.error.message.replace(/\n/g, '\n  '));
			this.showError(queryDocument, failed, result.error);
			return;
		}
		this.setResult(queryDocument, key, XPathQuery.resultSummary(result));
		// from the References view's history or its Refresh: run again, on the XML file as it is then
		const find = async (): Promise<XPathQueryFound | undefined> => {
			const xml = await vscode.workspace.openTextDocument(target);
			const again = await this.evaluate(saxonJar, { ...request, xml: xml.getText(), systemId: target.toString() });
			if (again.error) {
				vscode.window.showErrorMessage(`XPath query: ${again.error.code ?? 'error'} - ${again.error.message}`);
				return undefined;
			}
			return { locations: await XPathQuery.locate(xml, again), message: XPathQuery.countText(again) };
		};
		await this.showResult(queryDocument, xmlDocument, chain.map((e) => e.text), result, find);
	}

	// what's sent to Saxon for a chain: its last expression - an XPath expression or an XSLT pattern - and those it runs on
	// the results of, each with the namespaces declared for it and for those before it
	public static chainRequest(chain: QueryExpression[], mode: XPathQueryMode) {
		let namespaces: { [prefix: string]: string } = {};
		const steps = chain.map((e) => {
			const step = XPathQuery.withoutProlog(e.text);
			namespaces = { ...namespaces, ...step.namespaces };
			return { xpath: step.xpath, namespaces };
		});
		const last = steps[steps.length - 1];
		return { xpath: last.xpath, namespaces: last.namespaces, context: steps.length > 1 ? steps.slice(0, -1) : undefined, pattern: mode === 'pattern' ? true : undefined };
	}

	// e.g. '12 items', or '1200 items (the first 1000 shown)'
	private static countText(result: XPathQueryResult) {
		const count = result.count ?? result.items?.length ?? 0;
		const shown = result.items?.length ?? 0;
		return `${count} ${count === 1 ? 'item' : 'items'}` + (count > shown ? ` (the first ${shown} shown)` : '');
	}

	// the nodes found, in the XML file - by its outline
	private static async locate(xmlDocument: vscode.TextDocument, result: XPathQueryResult): Promise<vscode.Location[]> {
		const nodes = (result.items ?? []).filter((item) => item.kind === 'node');
		if (nodes.length === 0) {
			return [];
		}
		const symbols = await new XsltSymbolProvider(XMLConfiguration.configuration, null).getDocumentSymbols(xmlDocument, false) ?? [];
		return nodes.map((item) => XPathQuery.rangeOf(item, symbols, xmlDocument)).filter((range): range is vscode.Range => !!range)
			.map((range) => new vscode.Location(xmlDocument.uri, range));
	}

	// the Java arguments to run the query program with the Saxon jar, and the folder to run it in - also for the MCP
	// server's evaluate_xpath tool
	public static javaArguments(extensionUri: vscode.Uri, saxonJar: string): { args: string[]; folder: string | undefined } {
		const adapterJar = vscode.Uri.joinPath(extensionUri, 'xslt-resources', 'xslt-debugger', 'xslt-debugger.jar').fsPath;
		const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		// a relative path is relative to the workspace folder, as for tasks
		const jar = folder && !path.isAbsolute(saxonJar) ? path.join(folder, saxonJar) : saxonJar;
		// with the jars of the Saxon download's lib folder that invisible-xml() needs (see SaxonLib)
		return { args: ['-cp', [adapterJar, ...SaxonLib.classPath(jar)].join(path.delimiter), XPathQuery.mainClass], folder };
	}

	private evaluate(saxonJar: string, request: object): Promise<XPathQueryResult> {
		const { args, folder } = XPathQuery.javaArguments(this.context.extensionUri, saxonJar);
		const version = XPathVersion.getQueryFileVersion();
		const versioned = { ...request, xpathVersion: version };
		// in the Java process kept running - or, if that fails (other than for a newer query), in one of its own
		return this.server.request(XsltDebug.javaCommand, args, folder, versioned).catch((e: Error) =>
			e.message === XPathQueryServer.superseded ? Promise.reject(e) : this.evaluateOnce(args, folder, versioned))
			.then((result: XPathQueryResult) => {
				// e.g. 3.1 for 4.0, with Saxon-HE: shown in the status bar
				const used = result.xpathVersion && result.xpathVersion !== version ? result.xpathVersion : undefined;
				if (used !== this.versionUsed) {
					this.versionUsed = used;
					this.updateVersionItem();
				}
				return result;
			});
	}

	// in a Java process of its own: the request on stdin, the result on stdout
	private evaluateOnce(args: string[], folder: string | undefined, request: object): Promise<XPathQueryResult> {
		return new Promise((resolve, reject) => {
			const child = cp.spawn(XsltDebug.javaCommand, args, { cwd: folder });
			let stdout = '';
			let stderr = '';
			child.stdout.on('data', (data: Buffer) => stdout += data.toString('utf8'));
			child.stderr.on('data', (data: Buffer) => stderr += data.toString('utf8'));
			child.on('error', reject);
			child.on('close', () => {
				try {
					resolve(JSON.parse(stdout));
				} catch {
					reject(new Error(stderr.trim().split('\n').slice(0, 3).join(' ') || 'no result'));
				}
			});
			child.stdin.end(JSON.stringify(request), 'utf8');
		});
	}

	private showError(queryDocument: vscode.TextDocument, expression: { text: string; startLine: number }, error: NonNullable<XPathQueryResult['error']>) {
		const lines = expression.text.split('\n');
		const lineIndex = Math.min(Math.max((error.line ?? 1) - 1, 0), lines.length - 1);
		const column = Math.min(Math.max((error.column ?? 1) - 1, 0), lines[lineIndex].length);
		const line = expression.startLine + lineIndex;
		const range = new vscode.Range(line, Math.max(0, column - 1), line, Math.max(column, lines[lineIndex].length));
		const diagnostic = new vscode.Diagnostic(range, `Saxon: ${error.message}`, vscode.DiagnosticSeverity.Error);
		diagnostic.code = error.code;
		diagnostic.source = 'XPath query';
		this.diagnostics.set(queryDocument.uri, [diagnostic]);
		vscode.window.setStatusBarMessage(`XPath query: ${error.code ?? 'error'} - see the Problems view`, 5000);
	}

	private async showResult(queryDocument: vscode.TextDocument, xmlDocument: vscode.TextDocument, chain: string[], result: XPathQueryResult,
		find: () => Promise<XPathQueryFound | undefined>) {
		const items = result.items ?? [];
		const nodes = items.filter((item) => item.kind === 'node');
		// a chain as its expressions, outermost first: e.g. //order ▸ item[@qty > 10]
		const oneLine = chain.map((e) => XPathQuery.withoutComments(e).replace(/\s+/g, ' ').trim()).join(' ▸ ');
		const count = XPathQuery.countText(result);
		const summary = count.replace(/^(\d+ items?)/, `$1 for ${oneLine}`);
		this.output.appendLine(summary);
		if (result.text !== undefined) {
			// as xdm:debug() writes it - or, if xdm-view couldn't be used, an item on each line
			this.output.appendLine(result.text);
			const count = result.count ?? items.length;
			if (count > XPathQuery.maxTextItems) {
				this.output.appendLine(`… the first ${XPathQuery.maxTextItems} of ${count} items shown`);
			}
		} else {
			for (const item of items) {
				this.output.appendLine('  ' + (item.kind === 'node' ? `${item.path}${item.value !== undefined ? '  ' + JSON.stringify(item.value) : ''}` :
					item.type ? `${item.value} (xs:${item.type})` : `${item.value}`));
			}
		}
		// a value - e.g. count(//item) - or nothing found: shown only after the expression, and in the output
		if (nodes.length === 0) {
			return;
		}
		const locations = await XPathQuery.locate(xmlDocument, result);
		if (locations.length === 0) {
			vscode.window.showInformationMessage(`XPath query: ${nodes.length} nodes found, but not in the XML file's outline - e.g. if it isn't well-formed`);
			return;
		}
		// the first node, in the XML file's editor - the one it was opened from, not the query file's group - and all of
		// them in the References view, to go from one to the next
		const queryColumn = vscode.window.visibleTextEditors.find((e) => e.document === queryDocument)?.viewColumn;
		const xmlEditor = vscode.window.visibleTextEditors.find((e) => e.document === xmlDocument && e.viewColumn !== queryColumn);
		const first = locations[0].range.start;
		await vscode.window.showTextDocument(xmlDocument, { viewColumn: xmlEditor?.viewColumn ?? vscode.ViewColumn.One, preserveFocus: false,
			selection: new vscode.Range(first, first) });
		vscode.window.setStatusBarMessage(`XPath query: ${summary}`, 10000);
		await XPathQueryResults.show(`${XPathVersion.getQueryFileMode() === 'pattern' ? 'Pattern' : 'XPath'}: ${oneLine}`, { locations, message: count }, find);
	}
}
