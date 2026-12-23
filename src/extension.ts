/**
 *  Copyright (c) 2025 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd. - XPath/XSLT Lexer/Syntax Highlighter
 */
import * as fs from 'fs';
import { XSpecRunner } from './xspecRunner';
import { XSpecHrefs } from './xspecHrefs';
import { XSpecLabels } from './xspecLabels';
import { XSpecCompat } from './xspecCompat';
import { XSpecRequired } from './xspecRequired';
import { XSpecVariables } from './xspecVariables';
import { XSpecExpectResult } from './xspecExpectResult';
import { SchXslt2Checks } from './schXslt2Checks';
import { SchExpandText } from './schExpandText';
import { SchReferences } from './schReferences';
import { SchRequired } from './schRequired';
import { SchXQueryContext } from './schXQueryContext';
import { DcpValueAttributes } from './dcpValueAttributes';
import { DcpParameters } from './dcpParameters';
import { SchHover } from './schHover';
import { SchVariables } from './schVariables';
import { SchematronValidation } from './schematronValidation';
import { XSpecSchematron } from './xspecSchematron';
import { XSpecFocus } from './xspecFocus';
import { XSpecCleanup } from './xspecCleanup';
import { XSpecScenario, XSpecPackageForm } from './xspecScenario';
import { XSpecLike } from './xspecLike';
import { HrefCompletion } from './hrefCompletion';
import { XSpecPackages } from './xspecPackages';
import { XSpecTestController } from './xspecTestController';
import { XSpecBreakpoints } from './xspecBreakpoints';
import { SchBreakpoints } from './schBreakpoints';
import * as vscode from 'vscode';
import { XdocNotes } from './xdocNote';
import { XPathLexer, ExitCondition, LexPosition, Token, BaseToken } from './xpLexer';
import { XMLDocumentFormattingProvider } from './xmlDocumentFormattingProvider';
import { SaxonTaskProvider, QuickRunTaskType } from './saxonTaskProvider';
import { SaxonJsTaskProvider } from './saxonJsTaskProvider';
import { SaxonCTaskProvider } from './saxonCTaskProvider';
import { XProcCompletions } from './xprocCompletions';
import { XProcHover } from './xprocHover';
import { MissingFiles } from './missingFiles';
import { XProcNavigation } from './xprocNavigation';
import { XProcProblems } from './xprocProblems';
import { XProcPortFiles } from './xprocPortFiles';
import { XProcRun } from './xprocRun';
import { XProcStepDocuments } from './xprocStepDocuments';
import { XProcTaskProvider } from './xprocTaskProvider';
import { XSLTConfiguration, XPathConfiguration, XMLConfiguration, XSLTLightConfiguration, DCPConfiguration, SchConfiguration, XSpecConfiguration, XProcConfiguration } from './languageConfigurations';
import { SelectionType, XsltSymbolProvider } from './xsltSymbolProvider';
import { XslLexer, LanguageConfiguration, DocumentTypes, GlobalInstructionData, GlobalInstructionType } from './xslLexer';
import { DocumentChangeHandler } from './documentChangeHandler';
import { on } from 'process';
import { XsltDefinitionProvider } from './xsltDefinitionProvider';
import { DocumentLinkProvider } from './documentLinkProvider';
import { FullDocumentLinkProvider } from './fullDocumentLinkProvider';

import { DCPSymbolProvider } from './dcpSymbolProvider';
import { XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { window } from 'vscode';
import { XSLTHoverProvider } from './xsltHoverProvider';
import { XSLTSignatureHelpProvider } from './xsltSignatureHelpProvider';
import * as os from 'os';
import * as path from 'path';
import { XsltTokenCompletions } from './xsltTokenCompletions';
import { XSLTReferenceProvider } from './xsltReferenceProvider';
import { XSLTCodeActions } from './xsltCodeActions';
import { PackageCodeLensProvider } from './packageCodeLens';
import { PackageNavigationProvider } from './packageNavigation';
import { PackageAnalysisView } from './packageAnalysisView';
import { wrapWith } from './xsltWrap';
import { ItemTypeSupport } from './itemTypeSupport';
import { SaxonTypeAliases } from './saxonTypeAliases';
import { CatalogSetting } from './catalogSetting';
import { CatalogDocumentProvider } from './catalogDocumentProvider';
import { ImportIndex } from './importIndex';
import { XsltPackages } from './xsltPackages';
import { HrefPaths } from './hrefPaths';
import { ImportTreeProvider } from './importTreeProvider';
import { SchIncludes } from './schIncludes';
import { SchematronFunctions } from './schematronFunctions';
import { SchematronContext } from './schematronContext';
import { SchematronStatus } from './schematronStatus';
import { SchematronTests } from './schematronTests';
import { SchematronDebug } from './schematronDebug';
import { SchematronProfile } from './schematronProfile';
import { SchematronSourceMap } from './schematronSourceMap';
import { FileSelection } from './fileSelection';
import { XPathQuery } from './xpathQuery';
import { EntityReferences } from './entityReferences';
import { FunctionOptionsHover } from './functionOptionsHover';
import { RedHatXml } from './redHatXml';
import { XmlCompletions } from './xmlCompletions';
import { XmlSemanticTokens } from './xmlSemanticTokens';
import { IxmlSemanticTokens } from './ixmlSemanticTokens';
import { IxmlDiagnostics } from './ixmlDiagnostics';
import { IxmlNavigation } from './ixmlNavigation';
import { IxmlHover } from './ixmlHover';
import { IxmlBuilder } from './ixmlBuilder';
import { IxmlEditing } from './ixmlEditing';
import { IxmlReference } from './ixmlReference';
import { XsltDebug, XsltDebugAdapterFactory, XsltDebugConfigurationProvider, XsltDebugExitCodes, XsltDebugOutputs, XsltDebugProblems, XsltEvaluatableExpressionProvider, XsltInlineValuesProvider } from './xsltDebug';
import { XsltNodeRules } from './xsltNodeRules';
import { XsltEmptySteps } from './xsltEmptySteps';
import { XsltCallHierarchyProvider } from './xsltCallHierarchy';
import { DebugSessionTools } from './mcp/debugSessionTools';
import { RunRequest } from './mcp/runRequest';
import { XsltProfile, ProfileDeclaration, ProfileEntry } from './xsltProfile';
import { XsltProfileView, XsltProfileCodeLensProvider, ProfileRow, ProfileRun, schematronLabels } from './xsltProfileView';
import { XsltProfileTimeline } from './xsltProfileTimeline';
import { TimelineCommands } from './timelineCommands';
import { XsltMcpDefinitionProvider, XsltMcpServer } from './mcp/xsltMcpServer';
import { WorkspaceCheck } from './workspaceCheck';
import { ClaudeCodeSetup, ClaudeScope } from './mcp/claudeCodeSetup';
import { ClaudeSkill } from './mcp/claudeSkill';
import { McpRoot } from './mcp/mcpRoot';



const tokenModifiers = new Map<string, number>();

const legend = (function () {
	// the XSLT lexer's token types, then those for documentation notes
	const tokenTypesLegend = XslLexer.getTextmateTypeLegend().concat(XdocNotes.tokenTypes);

	const tokenModifiersLegend = [
		'declaration', 'documentation', 'member', 'static', 'abstract', 'deprecated',
		'modification', 'async'
	];
	tokenModifiersLegend.forEach((tokenModifier, index) => tokenModifiers.set(tokenModifier, index));

	return new vscode.SemanticTokensLegend(tokenTypesLegend, tokenModifiersLegend);
})();

// why the stylesheet needs Saxon's syntax extensions: it's XSLT 4.0, or it uses item types or notes (see ItemTypeSupport)
async function syntaxExtensionsReason(fsPath: string) {
	try {
		const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(fsPath));
		return ItemTypeSupport.syntaxExtensionsReason(doc.getText());
	} catch {
		return undefined;
	}
}

// the highlight of a task shown in tasks.json - as for a symbol picked with 'Go to Symbol'
const taskHighlight = vscode.window.createTextEditorDecorationType({ isWholeLine: true, backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground') });

// opens the workspace folder's tasks.json with the first task that matches highlighted, and the cursor at its start -
// highlighted until the cursor's moved or the file's edited. A task just written to the file may not be in an open
// tasks.json document until VS Code has reloaded it, so that's retried briefly; with no matching task, the file's opened
async function showTaskInTasksJson(workspaceFolder: vscode.WorkspaceFolder, matches: (definition: vscode.TaskDefinition) => boolean) {
	const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(workspaceFolder.uri, '.vscode', 'tasks.json'));
	let taskRange = SaxonTaskProvider.taskRange(document.getText(), matches);
	for (let attempt = 0; !taskRange && attempt < 10; attempt++) {
		await new Promise((resolve) => setTimeout(resolve, 200));
		taskRange = SaxonTaskProvider.taskRange(document.getText(), matches);
	}
	const editor = await vscode.window.showTextDocument(document);
	if (!taskRange) {
		return;
	}
	const range = new vscode.Range(document.positionAt(taskRange.offset), document.positionAt(taskRange.offset + taskRange.length));
	editor.selection = new vscode.Selection(range.start, range.start);
	editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
	editor.setDecorations(taskHighlight, [range]);
	const listeners: vscode.Disposable[] = [];
	const clear = () => {
		editor.setDecorations(taskHighlight, []);
		listeners.forEach((listener) => listener.dispose());
	};
	listeners.push(vscode.window.onDidChangeTextEditorSelection((e) => {
		if (e.textEditor === editor && (e.kind === vscode.TextEditorSelectionChangeKind.Keyboard || e.kind === vscode.TextEditorSelectionChangeKind.Mouse)) {
			clear();
		}
	}));
	listeners.push(vscode.workspace.onDidChangeTextDocument((e) => {
		if (e.document === document && e.contentChanges.length > 0) {
			clear();
		}
	}));
	listeners.push(vscode.workspace.onDidCloseTextDocument((closed) => {
		if (closed === document) {
			clear();
		}
	}));
}

// The symbol providers also report problems, but VS Code only asks them for symbols for its breadcrumbs, sticky scroll
// or Outline view - with all of those off, no problems would be reported. So the symbols of each document in these
// languages that's open in an editor are asked for when it's shown or edited (after a pause in typing) - also when it
// isn't shown, e.g. edited by an AI agent. VS Code caches them per document version, so this costs nothing when one
// of those features has already asked
function requestSymbolsForProblems(context: vscode.ExtensionContext, languages: string[]) {
	const timers = new Map<string, NodeJS.Timeout>();
	const request = (document: vscode.TextDocument, delay: number) => {
		if (!languages.includes(document.languageId) || !XsltSymbolProvider.isOpenInEditor(document)) {
			return;
		}
		const key = document.uri.toString();
		clearTimeout(timers.get(key));
		timers.set(key, setTimeout(() => {
			timers.delete(key);
			vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', document.uri).then(undefined, () => undefined);
		}, delay));
	};
	const requestVisible = () => vscode.window.visibleTextEditors.forEach((e) => request(e.document, 100));
	context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(requestVisible));
	context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
		if (e.contentChanges.length > 0) {
			request(e.document, 500);
		}
	}));
	context.subscriptions.push(vscode.workspace.onDidOpenTextDocument((document) => request(document, 100)));
	context.subscriptions.push({ dispose: () => timers.forEach((timer) => clearTimeout(timer)) });
	requestVisible();
}

export function activate(context: vscode.ExtensionContext) {
	const fileSelector = new FileSelection(context);
	DocumentChangeHandler.isWindowsOS = os.platform() === 'win32';

	// a deliberate 'None' XML context file is restored synchronously, before registerXMLEditor() below can adopt
	// the active XML file as the context file
	DocumentChangeHandler.setLastPicked(null, fileSelector.isNoContextFile());

	// restore the deliberately-chosen XML context file on startup, rather than waiting for the user to open/pick
	// one again - only if it still exists. Deliberately not derived from the recently-used file list, since that
	// list also gets entries from any XML file the user happens to view (e.g. inspecting a transform's output)
	(async () => {
		const persistedContextFsPath = fileSelector.getContextFileUri();
		if (persistedContextFsPath) {
			try {
				const uri = vscode.Uri.file(persistedContextFsPath);
				await vscode.workspace.fs.stat(uri);
				DocumentChangeHandler.setLastPicked(uri, false);
				// registerXMLEditor() below already ran by the time this resolves and may have rendered the
				// status bar with the placeholder text (the last context file picked was still unset then) - refresh it
				DocumentChangeHandler.refreshStatusBarItem();
			} catch {
				// file no longer exists - leave this to be set the usual way, by opening/picking an XML file
			}
		}
	})();
	const xsltDiagnosticsCollection = vscode.languages.createDiagnosticCollection('xslt');
	const xsltSymbolProvider = new XsltSymbolProvider(XSLTConfiguration.configuration, xsltDiagnosticsCollection);

	const dcpDiagnosticsCollection = vscode.languages.createDiagnosticCollection('dcp');
	const dcpSymbolProvider = new DCPSymbolProvider(DCPConfiguration.configuration, dcpDiagnosticsCollection);
	const dcpDefintiionProvider = new XsltDefinitionProvider(DCPConfiguration.configuration);
	const dcpLinkProvider = new FullDocumentLinkProvider(DCPConfiguration.configuration);

	const schDiagnosticsCollection = vscode.languages.createDiagnosticCollection('sch');
	const schSymbolProvider = new XsltSymbolProvider(SchConfiguration.configuration, schDiagnosticsCollection);
	const schDefintiionProvider = new XsltDefinitionProvider(SchConfiguration.configuration);
	const schLinkProvider = new FullDocumentLinkProvider(SchConfiguration.configuration);

	const xspecDiagnosticsCollection = vscode.languages.createDiagnosticCollection('xspec');
	const xspecSymbolProvider = new XsltSymbolProvider(XSpecConfiguration.configuration, xspecDiagnosticsCollection);
	const xspecDefinitionProvider = new XsltDefinitionProvider(XSpecConfiguration.configuration);

	const xprocDiagnosticsCollection = vscode.languages.createDiagnosticCollection('xproc');
	const xprocSymbolProvider = new XsltSymbolProvider(XProcConfiguration.configuration, xprocDiagnosticsCollection);

	const xmlDefinitionProvider = new XsltDefinitionProvider(XMLConfiguration.configuration);
	const xpathDefinitionProvider = new XsltDefinitionProvider(XPathConfiguration.configuration);


	const xsltDefintiionProvider = new XsltDefinitionProvider(XSLTConfiguration.configuration);
	const xsltLinkProvider = new DocumentLinkProvider(XSLTLightConfiguration.configuration);

	const xmlDiagnosticsCollection = vscode.languages.createDiagnosticCollection('xml');
	const bpmnDiagnosticsCollection = vscode.languages.createDiagnosticCollection('bpmn');

	// Red Hat's XML extension reports the same well-formedness problems for XML files, so ours aren't shown as well
	const redHatXmlValidates = () => RedHatXml.validates();
	const xmlSymbolProvider = new XsltSymbolProvider(XMLConfiguration.configuration, xmlDiagnosticsCollection, () => !redHatXmlValidates());
	const updateXmlDiagnostics = () => {
		if (redHatXmlValidates()) {
			xmlDiagnosticsCollection.clear();
		} else {
			vscode.window.visibleTextEditors.filter((editor) => editor.document.languageId === 'xml').forEach((editor) => {
				vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', editor.document.uri).then(undefined, () => undefined);
			});
		}
	};
	context.subscriptions.push(vscode.extensions.onDidChange(updateXmlDiagnostics));
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
		if (e.affectsConfiguration('xml.validation.enabled')) {
			updateXmlDiagnostics();
		}
	}));
	const bpmnSymbolProvider = new XsltSymbolProvider(XMLConfiguration.configuration, bpmnDiagnosticsCollection);

	const docChangeHandler = new DocumentChangeHandler();
	let activeEditor = vscode.window.activeTextEditor;
	if (activeEditor) {
		docChangeHandler.registerXMLEditor(activeEditor);
	}

	async function formatUnchecked() {
		if (vscode.window.activeTextEditor) {
			const formatter = new XMLDocumentFormattingProvider(XMLConfiguration.configuration);
			formatter.indentMixedContent = true;
			const opts = vscode.window.activeTextEditor.options;
			const tabSize = opts.tabSize? opts.tabSize : 2;
			const cTabSize = typeof tabSize === 'number'? tabSize : Number(tabSize); 
			const insertSpaces = opts.insertSpaces !== undefined? opts.insertSpaces : true;
			const cInsertSpaces = typeof insertSpaces === 'boolean'? insertSpaces : Boolean(insertSpaces); 
			const formattingOpts: vscode.FormattingOptions = { tabSize: cTabSize, insertSpaces: cInsertSpaces};
			const tokenSource = new vscode.CancellationTokenSource();
			const edits = formatter.provideDocumentFormattingEdits(vscode.window.activeTextEditor.document, formattingOpts, tokenSource.token);
			const docUri = vscode.window.activeTextEditor.document.uri;
			for (let index = edits.length - 1; index > -1; index--) {
				const e = edits[index];
				const wse = new vscode.WorkspaceEdit();
				wse.replace(docUri, e.range, e.newText);
				let result = false;
				await vscode.workspace.applyEdit(wse).then(success => result = success);
				if (!result) {
					break;
				}
			}			
		}
	}

	// the XML selection commands in a quick pick, with their default keyboard shortcuts - a keyboard-friendly alternative
	// to the XML Selection submenu of the editor's context menu
	async function showXMLSelectionPick() {
		const shortcut = (digit: string) => (process.platform === 'darwin' ? '⇧⌘' : 'Ctrl+Shift+') + digit;
		const items = [
			{ label: 'Select current element', description: shortcut('0'), command: 'xslt-xpath.selectCurrentElement' },
			{ label: 'Select parent element', description: shortcut('9'), command: 'xslt-xpath.selectParentElement' },
			{ label: 'Select first child element', description: shortcut('8'), command: 'xslt-xpath.selectFirstChildElement' },
			{ label: 'Select preceding element', description: shortcut('6'), command: 'xslt-xpath.selectPrecedingElement' },
			{ label: 'Select following element', description: shortcut('7'), command: 'xslt-xpath.selectFollowingElement' },
			{ label: 'Find Nodes with XPath...', description: '', command: 'xslt-xpath.findNodesWithXPath' },
			{ label: 'Add XPath Location to Queries', description: process.platform === 'darwin' ? '⌥G' : 'Alt+G', command: 'xslt-xpath.addXPathLocationToQueries' }
		];
		const picked = await vscode.window.showQuickPick(items, { placeHolder: 'XML selection' });
		if (picked) {
			await vscode.commands.executeCommand(picked.command);
		}
	}

	let cachedSymbols: vscode.DocumentSymbol[] = [];
	let cachedSymbolsDocUri = vscode.Uri.parse('file:/empty');

	async function getSymbolFromXPath(args: any[], textDocument?: vscode.TextDocument) {
		const { xpath, uri } = args[0];
		const docUri = vscode.Uri.parse(uri);
		const useCachedSymbols = cachedSymbolsDocUri === docUri;
		const docs = vscode.workspace.textDocuments;
		const foundDoc = textDocument? textDocument : docs.find(doc => doc.uri.toString() === uri);
		if (!useCachedSymbols && foundDoc) {
			const sp = new XsltSymbolProvider(XMLConfiguration.configuration, null);
			const newSymbols = await sp.getDocumentSymbols(foundDoc, false);
			if (newSymbols) {
				cachedSymbols = newSymbols;
				cachedSymbolsDocUri = foundDoc.uri;
			}
		}
		const symbol = XsltSymbolProvider.getSymbolFromXPathLocator(xpath, cachedSymbols);
		if (symbol) {
			return symbol;
		}
	}

	async function selectXPathInDocument(args: any[]) {
		const { xpath, uri } = args[0];
		const docUri = vscode.Uri.parse(uri);
		let doc = await vscode.workspace.openTextDocument(docUri);
    const viewColumn = vscode.ViewColumn.Beside;
		const keepFocus = true;
    const editor = await vscode.window.showTextDocument(doc, viewColumn, keepFocus);
		const symbol = await getSymbolFromXPath(args, doc);
		if (symbol) {
			editor.selection = new vscode.Selection(symbol.range.start, symbol.range.end);
			editor.revealRange(symbol.range);
		}
	}

	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
		docChangeHandler.registerXMLEditor(editor);
	}));

	// the task definition a started or ended task carries still has its '${...}' variables unresolved, so a path
	// property (e.g. 'resultPath' or 'xsltFile') is resolved here - file-picker commands (directly, or via a tasks.json
	// input) resolve to the file the user picked for this run. Returns undefined for anything that can't be resolved
	const resolveTaskPath = (task: vscode.Task, propName: string) =>
		resolveTaskValue(task, task.definition.type === XProcTaskProvider.type && propName === 'resultPath' ? XProcTaskProvider.resultPath(task.definition) : task.definition[propName]);
	const resolveTaskValue = async (task: vscode.Task, resultPath: unknown): Promise<string | undefined> => {
		if (typeof resultPath !== 'string' || resultPath === '') {
			return undefined;
		}
		const workspaceFolder = typeof task.scope === 'object' ? task.scope : vscode.workspace.workspaceFolders?.[0];
		const resultPickerLabels: { [command: string]: string } = {
			'xslt-xpath.pickResultFile': FileSelection.RESULT_LABEL,
			'xslt-xpath.pickStage2ResultFile': FileSelection.STAGE2_RESULT_LABEL,
			'xslt-xpath.pickXsltFile': FileSelection.XSLT_LABEL,
			'xslt-xpath.pickXmlSourceFile': FileSelection.XML_SOURCE_LABEL,
		};
		const inputs: { id?: string; command?: string; args?: { label?: string } }[] = resultPath.includes('${input:') ? (await SaxonJsTaskProvider.getTasksObject()).inputs ?? [] : [];
		const pickedValueForCommand = (command: string | undefined, args?: { label?: string }) =>
			command === 'xslt-xpath.pickFile' ? (args?.label ? fileSelector.pickedValues.get(args.label) : undefined)
				: command && resultPickerLabels[command] ? fileSelector.pickedValues.get(resultPickerLabels[command]) : undefined;

		let unresolved = false;
		const resolved = resultPath.replace(/\$\{([^}]+)\}/g, (match: string, variable: string) => {
			let value: string | undefined;
			if (variable === 'workspaceFolder') {
				value = workspaceFolder?.uri.fsPath;
			} else if (variable === 'file') {
				value = vscode.window.activeTextEditor?.document.uri.fsPath;
			} else if (variable === 'workspaceFolderBasename') {
				value = workspaceFolder?.name;
			} else if (variable === 'userHome') {
				value = os.homedir();
			} else if (variable === 'pathSeparator' || variable === '/') {
				value = path.sep;
			} else if (variable.startsWith('env:')) {
				value = process.env[variable.substring('env:'.length)];
			} else if (variable.startsWith('config:')) {
				const configValue = vscode.workspace.getConfiguration().get(variable.substring('config:'.length));
				value = typeof configValue === 'string' ? configValue : undefined;
			} else if (variable.startsWith('command:')) {
				value = pickedValueForCommand(variable.substring('command:'.length));
			} else if (variable.startsWith('input:')) {
				const input = inputs.find((i) => i.id === variable.substring('input:'.length));
				value = pickedValueForCommand(input?.command, input?.args);
			}
			if (value === undefined) {
				unresolved = true;
				return match;
			}
			return value;
		});
		if (unresolved) {
			return undefined;
		}
		// the processor runs in the workspace folder, so a relative result path is relative to it
		return path.isAbsolute(resolved) || !workspaceFolder ? resolved : path.join(workspaceFolder.uri.fsPath, resolved);
	};

	// an XSLT 4.0 stylesheet run with "allowSyntaxExtensions40": "off" fails on any XPath 4.0 syntax, with Saxon errors
	// that don't mention the setting - as does an XSLT 3.0 one with item types or notes, when the extension allows them -
	// so warn once per task (Saxon-HE is excluded, as it has no XPath 4.0 syntax support)
	const warnedSyntaxExtensionTasks = new Set<string>();
	context.subscriptions.push(vscode.tasks.onDidStartTaskProcess(async (event) => {
		const t = event.execution.task;
		const isJava = t.definition.type === 'xslt';
		if (!(isJava || t.definition.type === 'xslt-c') || t.definition.allowSyntaxExtensions40 !== 'off' || warnedSyntaxExtensionTasks.has(t.name)) {
			return;
		}
		const saxonPathSetting = isJava ? 'saxonJar' : 'saxonCPath';
		const saxonPath = t.definition[saxonPathSetting] === '${config:XSLT.tasks.' + saxonPathSetting + '}' ?
			vscode.workspace.getConfiguration('XSLT.tasks').get<string>(saxonPathSetting) : t.definition[saxonPathSetting];
		const xsltFsPath = await resolveTaskPath(t, 'xsltFile');
		const reason = xsltFsPath ? await syntaxExtensionsReason(xsltFsPath) : undefined;
		if (SaxonTaskProvider.isSaxonHE(saxonPath) || !xsltFsPath || !reason) {
			return;
		}
		warnedSyntaxExtensionTasks.add(t.name);
		const openAction = 'Open tasks.json';
		const message = reason === 'xslt40' ?
			`Task '${t.name}': the XSLT 4.0 stylesheet '${path.basename(xsltFsPath)}' is run with "allowSyntaxExtensions40": "off", so Saxon will report any XPath 4.0 syntax as an error. Set it to "auto" or "on" in tasks.json.` :
			`Task '${t.name}': the stylesheet '${path.basename(xsltFsPath)}' uses XSLT 4.0 item types or notes, and is run with "allowSyntaxExtensions40": "off", so Saxon will report them as errors. Set it to "auto" or "on" in tasks.json.`;
		vscode.window.showWarningMessage(message, openAction).then(async (choice) => {
			const workspaceFolder = typeof t.scope === 'object' ? t.scope : vscode.workspace.workspaceFolders?.[0];
			if (choice === openAction && workspaceFolder) {
				showTaskInTasksJson(workspaceFolder, (definition) => definition.type === t.definition.type && definition.label === t.name);
			}
		});
	}));

	// reports a completed transform (a task or debug session), offering to 'Open' the result file if it exists
	const showTransformResult = async (message: string, failed: boolean, resultFsPath: string | undefined) => {
		let resultUri: vscode.Uri | undefined;
		if (!failed && resultFsPath) {
			try {
				resultUri = vscode.Uri.file(resultFsPath);
				await vscode.workspace.fs.stat(resultUri);
			} catch {
				resultUri = undefined;
			}
		}
		if (resultUri) {
			// for an HTML result, also 'Open in Browser' - VS Code's integrated browser
			const actions = SaxonTaskProvider.resultActions(resultUri.fsPath, await vscode.commands.getCommands(true));
			vscode.window.showInformationMessage(message, ...actions).then((choice) => {
				if (choice === SaxonTaskProvider.openResultAction) {
					vscode.commands.executeCommand('vscode.open', resultUri);
				} else if (choice === SaxonTaskProvider.openResultInBrowserAction) {
					vscode.commands.executeCommand(SaxonTaskProvider.integratedBrowserOpenFile, resultUri);
				}
			});
		} else if (failed) {
			vscode.window.showErrorMessage(message);
		} else {
			vscode.window.showInformationMessage(message);
		}
	};

	// onDidEndTaskProcess (rather than onDidEndTask) provides the exit code, so 'Open' is only offered for a result
	// written by this run - a failed run can leave an earlier run's result file in place
	context.subscriptions.push(vscode.tasks.onDidEndTaskProcess(async (event) => {
		const t = event.execution.task;
		// not for a Profile Stylesheet run, which shows the Profile view instead
		if (fileSelector.completedPick === true && !t.definition.profileRun && (t.definition.type === 'xslt' || t.definition.type === 'xslt-js' || t.definition.type === 'xslt-c' || t.definition.type === XProcTaskProvider.type)) {
			// exitCode is undefined when VS Code can't determine it (e.g. the task was terminated) - not treated as a failure
			const failed = event.exitCode !== undefined && event.exitCode !== 0;
			const message = failed ? `Task '${t.definition.label}' failed (exit code ${event.exitCode})` : `Completed task: '${t.definition.label}'`;
			const resultFsPath = failed ? undefined : await resolveTaskPath(t, 'resultPath');
			if (t.definition.type === XProcTaskProvider.type) {
				await XProcPortFiles.ran(t.definition, (value) => resolveTaskValue(t, value));
			}
			fileSelector.pickedValues.clear();
			await showTransformResult(message, failed, resultFsPath);
		}
		fileSelector.completedPick = true; // as fileselector may not be used for next task
	}));

	context.subscriptions.push(DocumentChangeHandler.contextStatusBarItem);
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'xslt' }, xsltSymbolProvider));
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'dcp' }, dcpSymbolProvider));
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'sch' }, schSymbolProvider));
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'xspec' }, xspecSymbolProvider));
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'xproc' }, xprocSymbolProvider));
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'xml' }, xmlSymbolProvider));
	context.subscriptions.push(vscode.languages.registerDocumentSymbolProvider({ language: 'bpmn' }, bpmnSymbolProvider));
	requestSymbolsForProblems(context, ['xslt', 'dcp', 'sch', 'xspec', 'xproc', 'xml', 'bpmn']);
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: 'xslt' }, xsltDefintiionProvider));
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: 'xspec' }, xspecDefinitionProvider));
	// a variable the XSpec file declares: each declaration it may be - one for each x:like using a shared scenario
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: 'xspec' }, { provideDefinition: (document, position) => XSpecVariables.definition(document, position) }));
	// XSpec tests of a Schematron schema: from an expectation's id to the assertion, report or rule (see XSpecSchematron)
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: 'xspec' }, { provideDefinition: (document, position) => XSpecSchematron.definition(document, position) }));
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xslt' }, xsltDefintiionProvider));
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'dcp' }, dcpDefintiionProvider));
	// DCP: its parameters - Go to Definition, Find All References, Rename and hover, from parameterRef, if, unless and $name
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: 'dcp' }, dcpDefintiionProvider));
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'dcp' }, { provideHover: (document, position) => DcpParameters.hover(document, position) }));
	const dcpReferenceProvider = new XSLTReferenceProvider();
	context.subscriptions.push(vscode.languages.registerReferenceProvider({ language: 'dcp' }, dcpReferenceProvider));
	context.subscriptions.push(vscode.languages.registerRenameProvider({ language: 'dcp' }, dcpReferenceProvider));
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'sch' }, schDefintiionProvider));
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xspec' }, xspecDefinitionProvider));
	// in an XSpec file with no outermost element yet, as '<' is typed: x:description (see XSpecScenario.rootCompletions)
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xspec' }, { provideCompletionItems: (document, position) => XSpecScenario.rootCompletions(document, position) }, '<'));
	// x:like's label: the labels of the scenarios it may use
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xspec' }, { provideCompletionItems: (document, position) => XSpecLike.completions(document, position) }, '"', '\''));
	// an XML file: the names and values the document uses, not general snippets (see XmlCompletions)
	XmlCompletions.activate(context);
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xpath' }, xpathDefinitionProvider));
	context.subscriptions.push(vscode.languages.registerDocumentLinkProvider({ language: 'xslt' }, xsltLinkProvider));
	context.subscriptions.push(vscode.languages.registerDocumentLinkProvider({ language: 'dcp' }, dcpLinkProvider));
	// Schematron: the XSLT modules xsl:include and xsl:import bring in, and the files of sch:include and sch:extends href
	context.subscriptions.push(vscode.languages.registerDocumentLinkProvider({ language: 'sch' }, {
		provideDocumentLinks: (document, token) => schLinkProvider.provideDocumentLinks(document, token).concat(SchReferences.links(document))
	}));
	// each file an XSpec file refers to, e.g. x:context's href, resolved as XSpec resolves it (see XSpecHrefs)
	context.subscriptions.push(vscode.languages.registerDocumentLinkProvider({ language: 'xspec' }, { provideDocumentLinks: (document) => XSpecHrefs.links(document) }));
	// scenario labels in bold and expectation labels in italic
	XSpecLabels.register(context);
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'xslt' }, new XSLTHoverProvider(xsltDefintiionProvider, XSLTConfiguration.configuration)));
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'xpath' }, new XSLTHoverProvider(xpathDefinitionProvider, XPathConfiguration.configuration)));
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'xspec' }, new XSLTHoverProvider(xspecDefinitionProvider, XSpecConfiguration.configuration)));
	// Schematron: its own hovers - references, rules, assertions, variables and elements - else those it shares with
	// stylesheets, e.g. a function's signature (see SchHover)
	const schHoverProvider = new XSLTHoverProvider(schDefintiionProvider, SchConfiguration.configuration);
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'sch' }, {
		provideHover: (document, position, token) => SchHover.hover(document, position) ?? schHoverProvider.provideHover(document, position, token)
	}));
	// XProc: a pipeline's steps, ports and options (see XProcCompletions, XProcHover and XProcProblems), and XPath as in a
	// stylesheet - only for a pipeline's elements and attribute values when '<' or a quote is typed
	const xprocDefinitionProvider = new XsltDefinitionProvider(XProcConfiguration.configuration);
	const xprocHoverProvider = new XSLTHoverProvider(undefined, XProcConfiguration.configuration);
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xproc' }, {
		provideCompletionItems: (document, position, token, completionContext) => XProcCompletions.completions(document, position) ??
			(completionContext.triggerKind === vscode.CompletionTriggerKind.TriggerCharacter ? undefined : xprocDefinitionProvider.provideCompletionItems(document, position, token, completionContext))
	}, '<', '"', '\''));
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'xproc' }, {
		provideHover: (document, position, token) => XProcHover.hover(document, position) ?? XProcNavigation.hover(document, position) ?? xprocHoverProvider.provideHover(document, position, token)
	}));
	// Go to Definition, Find All References, Rename and links
	XProcNavigation.register(context, xprocDefinitionProvider);
	MissingFiles.register(context, {
		xslt: (document) => xsltSymbolProvider.getDocumentSymbols(document, false),
		sch: (document) => schSymbolProvider.getDocumentSymbols(document, false),
		xspec: (document) => xspecSymbolProvider.getDocumentSymbols(document, false),
		xproc: (document) => xprocSymbolProvider.getDocumentSymbols(document, false)
	}, XsltSymbolProvider.isOpenInEditor);
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xproc', { provideCodeActions: (document, _range, actionContext) => XProcProblems.codeActions(document, actionContext.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// '"', "'" and '<' for the parameters of a named template, in an xsl:call-template
	context.subscriptions.push(vscode.languages.registerSignatureHelpProvider({ language: 'xslt' }, new XSLTSignatureHelpProvider(XSLTConfiguration.configuration, xsltDefintiionProvider), '(', ',', '"', '\'', '<'));
	context.subscriptions.push(vscode.languages.registerSignatureHelpProvider({ language: 'xpath' }, new XSLTSignatureHelpProvider(XPathConfiguration.configuration), '(', ','));
	context.subscriptions.push(vscode.languages.registerReferenceProvider({language: 'xslt'}, new XSLTReferenceProvider()));
	// in an XSpec file, the function, named template or mode of the stylesheet under test whose name is at the position,
	// e.g. x:call's function or x:context's mode: its declaration, and the name's range
	const stylesheetComponentAt = async (document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken) => {
		const nameRange = document.getWordRangeAtPosition(position, /Q\{[^}]*\}[\w.-]+|[\w.-]+(?::[\w.-]+)?/);
		const definition = nameRange ? await xspecDefinitionProvider.provideDefinition(document, position, token) : undefined;
		const componentTypes = [GlobalInstructionType.Function, GlobalInstructionType.Template, GlobalInstructionType.Mode, GlobalInstructionType.ModeInstruction, GlobalInstructionType.ModeTemplate];
		if (!nameRange || !definition?.instruction || !componentTypes.includes(definition.instruction.type) || definition.uri.scheme !== 'file' || definition.uri.toString() === document.uri.toString()) {
			return undefined;
		}
		return { definition, declarationDocument: await vscode.workspace.openTextDocument(definition.uri), nameRange };
	};
	// the name of an x:param of x:call - for a named template, its xsl:param: the declaration, its document, and the
	// name's range in the XSpec file. Not x:description's x:param, for a global parameter
	const templateParamAt = async (document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken) => {
		const param = XSpecScenario.templateParamAt(document.getText(), document.offsetAt(position), XsltDefinitionProvider.xspecPrefixOf(document));
		if (!param) {
			return undefined;
		}
		const nameRange = new vscode.Range(document.positionAt(param.nameStart), document.positionAt(param.nameStart + param.param.length));
		const definition = await xspecDefinitionProvider.provideDefinition(document, position, token);
		if (!definition || definition.uri.scheme !== 'file' || definition.uri.toString() === document.uri.toString()) {
			return undefined;
		}
		const declarationDocument = await vscode.workspace.openTextDocument(definition.uri);
		const declarationText = declarationDocument.getText();
		const tagStart = declarationText.lastIndexOf('<', declarationDocument.offsetAt(definition.range.start));
		if (tagStart < 0 || !/^<[\w.-]+:param\s/.test(declarationText.substring(tagStart, tagStart + 40))) {
			return undefined;
		}
		return { definition, declarationDocument, nameRange };
	};
	// a scenario's label, or an x:like's: the x:like elements using the scenario
	// and a variable's: its references, as XSpec scopes them (see XSpecVariables)
	// and a function, named template or mode of the stylesheet under test, e.g. x:call's function or x:context's mode: its
	// references in the stylesheets and the XSpec files, as found from its declaration
	context.subscriptions.push(vscode.languages.registerReferenceProvider({ language: 'xspec' }, { provideReferences: async (document, position, referenceContext, token) => {
		const xspecReferences = XSpecVariables.references(document, position, referenceContext.includeDeclaration) ?? XSpecLike.references(document, position, referenceContext.includeDeclaration);
		if (xspecReferences) {
			return xspecReferences;
		}
		const component = await stylesheetComponentAt(document, position, token) ?? await templateParamAt(document, position, token);
		if (!component) {
			return undefined;
		}
		const { definition, declarationDocument } = component;
		const references = await new XSLTReferenceProvider().provideReferences(declarationDocument, definition.range.start, referenceContext, token) ?? [];
		return referenceContext.includeDeclaration ? references : references.filter((l) => !(l.uri.toString() === definition.uri.toString() && l.range.intersection(definition.range)));
	} }));
	// and renamed there, and x:like's hover: the scenario it uses - and a function, named template or mode of the
	// stylesheet under test, renamed from its declaration
	context.subscriptions.push(vscode.languages.registerRenameProvider({ language: 'xspec' }, {
		prepareRename: async (document, position, token) => {
			const renamed = XSpecLike.prepareRename(document, position) ?? XSpecVariables.prepareRename(document, position);
			if (renamed) {
				return renamed;
			}
			const component = await stylesheetComponentAt(document, position, token) ?? await templateParamAt(document, position, token);
			if (!component) {
				throw new Error('Only a scenario\'s label, an x:like\'s, a variable declared in the XSpec file, a function, template or mode of the stylesheet, or a parameter of the template can be renamed');
			}
			// the declaration's other declarations may prevent it, e.g. an overriding function
			try {
				await new XSLTReferenceProvider().prepareRename(component.declarationDocument, component.definition.range.start, token);
			} catch (reason) {
				throw reason instanceof Error ? reason : new Error(String(reason));
			}
			return { range: component.nameRange, placeholder: document.getText(component.nameRange) };
		},
		provideRenameEdits: async (document, position, newName, token) => {
			if (XSpecLike.prepareRename(document, position)) {
				return XSpecLike.renameEdits(document, position, newName);
			}
			if (XSpecVariables.prepareRename(document, position)) {
				return XSpecVariables.renameEdits(document, position, newName);
			}
			const param = await templateParamAt(document, position, token);
			if (param) {
				const provider = new XSLTReferenceProvider();
				await provider.prepareRename(param.declarationDocument, param.definition.range.start, token);
				return provider.provideRenameEdits(param.declarationDocument, param.definition.range.start, newName, token);
			}
			const component = await stylesheetComponentAt(document, position, token);
			if (!component) {
				return undefined;
			}
			// the new name with the XSpec file's prefix, e.g. g:triple for g:double, is given the declaration's, e.g. f:triple
			const { definition, declarationDocument, nameRange } = component;
			const prefixOf = (name: string) => /^([^:{]+):/.exec(name)?.[1];
			const xspecPrefix = prefixOf(document.getText(nameRange));
			// the instruction's name has the XSpec file's prefix: the declaration's own is in its text
			const declarationPrefix = prefixOf(declarationDocument.getText(definition.range).replace(/^["']/, ''));
			const name = xspecPrefix !== undefined && declarationPrefix !== undefined && prefixOf(newName) === xspecPrefix ? declarationPrefix + newName.substring(newName.indexOf(':')) : newName;
			const provider = new XSLTReferenceProvider();
			await provider.prepareRename(declarationDocument, definition.range.start, token);
			return provider.provideRenameEdits(declarationDocument, definition.range.start, name, token);
		}
	}));
	context.subscriptions.push(vscode.languages.registerHoverProvider({ language: 'xspec' }, { provideHover: (document, position) => XSpecSchematron.hover(document, position) ?? XSpecVariables.hover(document, position) ?? XSpecLike.hover(document, position) ?? XSpecLike.scenarioHover(document, position, 'label') ?? XSpecLike.importHover(document, position) ??
		XSpecPackages.hover(document, position, XSLTHoverProvider.componentsMarkdown) }));
	// x:helper's package-name and package-version
	context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language: 'xspec' }, { provideCompletionItems: (document, position) => XSpecPackages.completions(document, position) }, '"', '\''));
	// the path in an href: xsl:import and xsl:include, and the files an XSpec file refers to
	for (const language of ['xslt', 'xspec']) {
		context.subscriptions.push(vscode.languages.registerCompletionItemProvider({ language }, { provideCompletionItems: (document, position) => HrefCompletion.completions(document, position) }, '"', '\'', '/'));
	}
	context.subscriptions.push(vscode.languages.registerRenameProvider({language: 'xslt'}, new XSLTReferenceProvider()));
	context.subscriptions.push(vscode.languages.registerCallHierarchyProvider({ language: 'xslt' }, new XsltCallHierarchyProvider()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.addTaskInputs', () => SaxonJsTaskProvider.addInputsToTasks()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickFile', async (...args) => await fileSelector.pickFile(args[0])));
	context.subscriptions.push(vscode.commands.registerCommand(SaxonTaskProvider.parameterValueCommand, async (...args) => await fileSelector.enterParameterValue(args[0])));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickXsltFile', async () => await fileSelector.pickXsltFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickXsltContextFile', async () => await fileSelector.pickXsltContextFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickXmlSourceFile', async () => await fileSelector.pickXmlSourceFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickXPathContextFile', async () => await fileSelector.pickXPathContextFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickStage2XmlSourceFile', async () => await fileSelector.pickStage2XmlSourceFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickResultFile', async () => await fileSelector.pickResultFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.pickStage2ResultFile', async () => await fileSelector.pickStage2ResultFile()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.setVariableNames', (...args) => XPathSemanticTokensProvider.setVariableNames(args[0])));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.formatUnchecked', () => formatUnchecked()));
	// XPath expressions, in a query file, evaluated on the XML context file - the nodes found are listed, to go to each
	new XPathQuery(context);
	// entity references, e.g. &company;: completion after '&', hover, and go to the DOCTYPE's declaration
	EntityReferences.activate(context);
	FunctionOptionsHover.activate(context);
	context.subscriptions.push(vscode.workspace.onDidCloseTextDocument((document) => {
		XsltTokenDiagnostics.forgetDocument(document.uri);
		XsltSymbolProvider.forgetDocument(document.uri);
	}));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.xmlSelectionPick', () => showXMLSelectionPick()));
	// when the index of the workspace's XSLT modules is first built, check the open modules again, for references to
	// declarations in the stylesheets that import or include them
	context.subscriptions.push({ dispose: () => ImportIndex.instance.dispose() });
	const relintXsltModules = () => vscode.workspace.textDocuments.filter((doc) => doc.languageId === 'xslt' && doc.uri.scheme === 'file').forEach((doc) => {
		XsltSymbolProvider.instanceForXSLT?.getDocumentSymbols(doc, false);
	});
	// the XML catalog: when it changes, the hrefs of the indexed modules and the open modules are resolved again
	CatalogSetting.activate(context, async () => {
		await ImportIndex.instance.refresh();
		relintXsltModules();
	});
	// with no catalog setting: offer the workspace folder's catalog.xml, if it's an XML catalog - not waited for
	CatalogSetting.offerWorkspaceCatalog(context);
	// XML catalog files: document links for their entries, and warnings for files and folders that aren't found
	CatalogDocumentProvider.activate(context);
	const onIndexBuilt = ImportIndex.instance.onDidChange(() => {
		if (ImportIndex.instance.built) {
			onIndexBuilt.dispose();
			relintXsltModules();
		}
	});
	// a package created, deleted or changed after the index is built: the open modules that use it were checked without it, or with its
	// old name or version - so they're checked again
	context.subscriptions.push(ImportIndex.instance.onDidChangePackages(() => {
		if (ImportIndex.instance.built) {
			relintXsltModules();
		}
	}));
	// the top-level stylesheets chosen for modules, saved for the workspace
	const topLevelChoicesKey = 'xslt-xpath.topLevelStylesheetChoices';
	ImportIndex.instance.setChoices(context.workspaceState.get(topLevelChoicesKey));
	const saveTopLevelChoices = async () => {
		await context.workspaceState.update(topLevelChoicesKey, ImportIndex.instance.choices);
		relintXsltModules();
	};
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.chooseTopLevelStylesheet', async () => {
		const document = vscode.window.activeTextEditor?.document;
		if (!document || document.languageId !== 'xslt' || document.uri.scheme !== 'file') {
			vscode.window.showErrorMessage('Choose Top-Level Stylesheet: open an XSLT module in the active editor first.');
			return;
		}
		const index = ImportIndex.instance;
		await index.whenBuilt();
		const module = document.fileName;
		const current = index.masterFor(module);
		const isChosen = index.isChosen(module);
		type Item = vscode.QuickPickItem & { stylesheet?: string, action?: 'automatic' | 'browse' };
		const items: Item[] = index.topLevelCandidates(module).map((stylesheet) => ({
			label: path.basename(stylesheet),
			description: vscode.workspace.asRelativePath(path.dirname(stylesheet)) + (stylesheet === current ? (isChosen ? ' · chosen' : ' · automatic') : ''),
			stylesheet
		}));
		items.push({ label: 'Automatic (nearest folder)', description: isChosen ? '' : 'current', action: 'automatic' }, { label: 'Browse...', action: 'browse' });
		const picked = await vscode.window.showQuickPick(items, { placeHolder: `The top-level stylesheet for ${path.basename(module)}` });
		if (!picked) {
			return;
		}
		if (picked.stylesheet) {
			index.chooseTopLevel(picked.stylesheet, module);
		} else if (picked.action === 'automatic') {
			index.clearChoice(module);
		} else {
			const uris = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'XSLT': ['xsl', 'xslt'] }, defaultUri: vscode.Uri.file(path.dirname(module)), openLabel: 'Choose' });
			if (!uris || uris.length === 0) {
				return;
			}
			index.chooseForModule(module, uris[0].fsPath);
		}
		await saveTopLevelChoices();
	}));
	// Schematron: the schemas chosen for the files sch:include brings in, saved for the workspace (see SchIncludes.chain)
	const includingSchemaChoicesKey = 'xslt-xpath.includingSchemaChoices';
	SchIncludes.instance.setChoices(context.workspaceState.get(includingSchemaChoicesKey));
	const saveIncludingSchemaChoices = () => context.workspaceState.update(includingSchemaChoicesKey, SchIncludes.instance.choices);
	context.subscriptions.push(vscode.commands.registerCommand(SchIncludes.chooseCommand, async () => {
		const document = vscode.window.activeTextEditor?.document;
		if (!document || document.languageId !== 'sch' || document.uri.scheme !== 'file') {
			vscode.window.showErrorMessage('Choose Including Schema: open a Schematron file that a schema includes first.');
			return;
		}
		const includes = SchIncludes.instance;
		await includes.whenBuilt();
		const file = document.fileName;
		const candidates = includes.topLevelCandidates(file);
		if (candidates.length === 0) {
			vscode.window.showInformationMessage(`Choose Including Schema: no schema in the workspace includes ${path.basename(file)}.`);
			return;
		}
		const current = includes.chain(file)[0];
		const isChosen = includes.isChosen(file);
		type Item = vscode.QuickPickItem & { schema?: string, automatic?: boolean };
		const items: Item[] = candidates.map((schema) => ({
			label: path.basename(schema),
			description: vscode.workspace.asRelativePath(path.dirname(schema)) + (schema === current ? (isChosen ? ' · chosen' : ' · automatic') : ''),
			schema
		}));
		items.push({ label: 'Automatic (nearest folder)', description: isChosen ? '' : 'current', automatic: true });
		const picked = await vscode.window.showQuickPick(items, { placeHolder: `The schema that includes ${path.basename(file)} - for its XML context file, and what's in scope where it's included` });
		if (!picked) {
			return;
		}
		if (picked.schema) {
			includes.chooseSchema(picked.schema, file);
		} else {
			includes.clearChoice(file);
		}
		await saveIncludingSchemaChoices();
	}));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.resetTopLevelStylesheets', async () => {
		const count = ImportIndex.instance.resetChoices() + SchIncludes.instance.resetChoices();
		await saveTopLevelChoices();
		await saveIncludingSchemaChoices();
		vscode.window.showInformationMessage(count === 0 ? 'There are no top-level stylesheet or including schema choices to clear.' : `Cleared ${count} top-level stylesheet or including schema choice${count === 1 ? '' : 's'}.`);
	}));
	// the Imports view's title button: choosing the top-level stylesheet - or for a Schematron file, the including schema
	const setImportsContext = () => vscode.commands.executeCommand('setContext', 'xslt-xpath.importsForSchematron', vscode.window.activeTextEditor?.document.languageId === 'sch');
	setImportsContext();
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(setImportsContext));
	// Quick Run for a module in the 'XSLT Imports' view, e.g. the top-level stylesheet
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.quickRunModule', async (node?: { path: string }) => {
		if (node?.path) {
			await quickRunDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(node.path)));
		}
	}));

	// the MCP server for AI assistants, while XSLT.mcp.enabled is on - its tools check a document as when it's open
	const mcpSymbolProvider = (document: vscode.TextDocument) => document.languageId === 'xslt' ? xsltSymbolProvider : document.languageId === 'xspec' ? xspecSymbolProvider : document.languageId === 'sch' ? schSymbolProvider : undefined;
	const mcpServer = new XsltMcpServer(context.secrets, {
		// and an XML file's: its well-formedness, also when Red Hat's XML extension shows those problems instead (see lint_file)
		problems: (document, topLevel) => (document.languageId === 'xml' ? xmlSymbolProvider : mcpSymbolProvider(document))?.diagnosticsFor(document, topLevel),
		declarations: (document, topLevel) => mcpSymbolProvider(document)?.declarationsFor(document, topLevel)
	}, context.workspaceState, context.extensionUri);
	// the problems of the files that aren't open, in the workspace or a folder - checked as the MCP tool lint_files does
	const workspaceCheck = new WorkspaceCheck((document) => mcpSymbolProvider(document)?.diagnosticsFor(document));
	context.subscriptions.push(workspaceCheck,
		vscode.commands.registerCommand('xslt-xpath.checkWorkspaceProblems', () => workspaceCheck.check()),
		vscode.commands.registerCommand('xslt-xpath.checkFolderProblems', (folder?: vscode.Uri) => workspaceCheck.check(folder)),
		vscode.commands.registerCommand('xslt-xpath.checkPackageUsers', (packageModule?: vscode.Uri) => workspaceCheck.checkPackageUsers(packageModule)),
		vscode.commands.registerCommand('xslt-xpath.clearWorkspaceCheckProblems', () => workspaceCheck.clear()));
	const mcpDefinitions = new XsltMcpDefinitionProvider(mcpServer);
	context.subscriptions.push(vscode.lm.registerMcpServerDefinitionProvider(XsltMcpServer.providerId, mcpDefinitions));
	// started for this window's workspace, at its port (see XsltMcpServer.start): when that's another than the last time -
	// or the first time, e.g. after the port was the same for every window - Claude Code set up for this project is set
	// up again with the URL, where it's set up
	const startMcpServer = async () => {
		if (!await mcpServer.start()) {
			return;
		}
		mcpDefinitions.refresh();
		// the skills that were installed by the set-up command: brought up to date with this version of the extension
		try {
			// with any that's new in this version, where the user has set them up - see ClaudeSkill.refreshAll
			const offered = context.globalState.get<string[]>(ClaudeSkill.offeredKey);
			const results = ClaudeSkill.refreshAll(context.extensionUri, offered);
			await context.globalState.update(ClaudeSkill.offeredKey, ClaudeSkill.offeredAfter(context.extensionUri, offered, results));
			const updated = results.filter((skill) => skill.status === 'updated' || skill.status === 'installed');
			if (updated.length > 0) {
				XsltMcpServer.log.info(`The skills for Claude Code are updated: ${updated.map((skill) => `${skill.path}${skill.status === 'installed' ? ' (new)' : ''}`).join(', ')}`);
			}
		} catch (e: any) {
			XsltMcpServer.log.warn(`The skills for Claude Code couldn't be updated: ${e?.message ?? e}`);
		}
		const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === 'file').map((folder) => folder.uri.fsPath);
		if (folders.length > 0 && mcpServer.url && mcpServer.previousPort !== mcpServer.port) {
			const { updated, result } = await ClaudeCodeSetup.update(mcpServer.url, await mcpServer.getToken(), folders, false, folders.length > 1);
			if (updated.length > 0) {
				XsltMcpServer.log.info(`Claude Code set up again for ${updated.join(', ')}, at ${mcpServer.url}`);
			} else if (result && !result.notFound) {
				XsltMcpServer.log.warn(`Claude Code couldn't be set up again: ${result.output}`);
			}
		}
	};
	if (XsltMcpServer.isEnabled()) {
		startMcpServer();
	}
	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
		if (e.affectsConfiguration('XSLT.mcp')) {
			mcpServer.stop();
			mcpDefinitions.refresh();
			if (XsltMcpServer.isEnabled()) {
				startMcpServer();
			}
		}
	}));
	context.subscriptions.push({ dispose: () => mcpServer.stop() });
	// this window's server URL - once it's started
	const mcpUrl = async () => {
		if (!mcpServer.url && XsltMcpServer.isEnabled()) {
			await startMcpServer();
		}
		return mcpServer.url;
	};
	// the 'claude mcp add' command, copied for the user to run - when Claude Code's CLI can't be run from here
	const copyClaudeCommand = async (url: string, scope: ClaudeScope, reason: string) => {
		await vscode.env.clipboard.writeText(ClaudeCodeSetup.addCommand(url, await mcpServer.getToken(), scope));
		vscode.window.showInformationMessage(`${reason} The 'claude mcp add' command is copied instead - run it in a terminal${scope === 'user' ? '' : ', in the project\'s folder'}. It includes the server's token: keep it private.`);
	};
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.setUpClaudeMcp', async () => {
		if (!XsltMcpServer.isEnabled()) {
			const enable = 'Enable MCP Server';
			if (await vscode.window.showInformationMessage('The XSLT/XPath MCP server isn\'t enabled (XSLT.mcp.enabled).', enable) !== enable) {
				return;
			}
			await vscode.workspace.getConfiguration('XSLT.mcp').update('enabled', true, vscode.ConfigurationTarget.Global);
		}
		const url = await mcpUrl();
		if (!url) {
			vscode.window.showErrorMessage('The XSLT/XPath MCP server couldn\'t be started - see the XSLT MCP Server output.');
			return;
		}
		// this project first: each window has a server of its own, for its workspace - all projects use this window's
		const folders = vscode.workspace.workspaceFolders ?? [];
		const multiRoot = folders.length > 1;
		const thisProject = { label: 'This project', description: folders.length === 1 ? folders[0].uri.fsPath : 'a workspace folder', detail: multiRoot ?
			'Claude Code started in the folder uses this window\'s server - it sees all the workspace\'s folders, and relative paths are from this folder' :
			'Claude Code started in the project\'s folder uses this window\'s server - recommended, with a window for each project', scope: 'local' as ClaudeScope };
		const allProjects = { label: 'All projects', description: '--scope user', detail: `Every Claude Code session uses this window's server, for its workspace - relative paths are from ${multiRoot ? 'the first workspace folder' : 'its folder'} - ${url}`, scope: 'user' as ClaudeScope };
		const choice = await vscode.window.showQuickPick(folders.length > 0 ? [thisProject, allProjects] : [allProjects], { title: 'Set Up MCP Server for Claude Code', placeHolder: 'Use the XSLT/XPath MCP server in...' });
		if (!choice) {
			return;
		}
		const folder = choice.scope === 'user' ? undefined : folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick({ placeHolder: 'The folder Claude Code is started in' });
		if (choice.scope === 'local' && !folder) {
			return;
		}
		// in a multi-root workspace the folder is the root of the server's URL: the tools' relative paths are from it
		const setUpUrl = folder && multiRoot ? McpRoot.urlFor(url, folder.uri.fsPath) : url;
		const result = await ClaudeCodeSetup.setUp(setUpUrl, await mcpServer.getToken(), choice.scope, folder?.uri.fsPath);
		if (result.ok) {
			// with the skills that say how to use its tools - for all projects: they only apply where the server is connected
			let skillText = '';
			try {
				const skills = ClaudeSkill.installAll(context.extensionUri);
				await context.globalState.update(ClaudeSkill.offeredKey, ClaudeSkill.offeredAfter(context.extensionUri, context.globalState.get<string[]>(ClaudeSkill.offeredKey), skills));
				const added = skills.filter((skill) => skill.status === 'installed' || skill.status === 'updated');
				const edited = skills.filter((skill) => skill.status === 'modified');
				if (added.length > 0) {
					skillText += ` The skills ${added.map((skill) => skill.name).join(', ')} are ${added.every((skill) => skill.status === 'updated') ? 'updated' : 'installed'} in ${path.dirname(path.dirname(added[0].path))}.`;
				}
				if (edited.length > 0) {
					skillText += ` ${edited.map((skill) => skill.name).join(', ')} ${edited.length === 1 ? 'was' : 'were'} edited, so ${edited.length === 1 ? 'it was' : 'they were'} left as ${edited.length === 1 ? 'it is' : 'they are'}.`;
				}
			} catch (e: any) {
				XsltMcpServer.log.warn(`The skills for Claude Code couldn't be installed: ${e?.message ?? e}`);
				skillText = ' The skills couldn\'t be installed - see the XSLT MCP Server output.';
			}
			vscode.window.showInformationMessage(`Claude Code is set up to use the XSLT/XPath MCP server${folder ? ` in ${folder.name}` : ' in all projects'}.${skillText} Start a new Claude Code session to use it: a session already running keeps its old settings.${multiRoot && folder ? ' For another of the workspace\'s folders, run this command again and choose it.' : ''}`);
		} else {
			XsltMcpServer.log.error(`claude mcp add failed: ${result.output}`);
			await copyClaudeCommand(setUpUrl, choice.scope, result.notFound ? 'Claude Code\'s \'claude\' command wasn\'t found.' : `Claude Code couldn't set up the server: ${result.output}`);
		}
	}));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.resetMcpToken', async () => {
		const reset = 'Reset Token';
		if (await vscode.window.showWarningMessage('Reset the XSLT/XPath MCP server\'s token? Assistants set up with the current token are set up again where possible.', { modal: true }, reset) !== reset) {
			return;
		}
		const token = await mcpServer.resetToken();
		mcpDefinitions.refresh();
		// Claude Code set up with the old token: for all projects, or for a workspace folder - with this window's server
		const url = await mcpUrl() ?? XsltMcpServer.url(XsltMcpServer.basePort());
		const { updated, result } = await ClaudeCodeSetup.update(url, token, (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath), true, (vscode.workspace.workspaceFolders?.length ?? 0) > 1);
		const setUp = 'Set Up MCP Server for Claude Code';
		const claude = updated.length > 0 ? `Claude Code is set up again with it, for ${updated.join(' and ')} - start a new Claude Code session: one already running keeps the old token.`
			: result?.notFound ? `Claude Code's 'claude' command wasn't found: set it up again with '${setUp}' after 'claude mcp remove xslt-xpath'.`
				: result ? `Claude Code couldn't be set up again: ${result.output}` : 'Claude Code wasn\'t set up with the old one.';
		if (result && !result.notFound) {
			XsltMcpServer.log.error(`claude mcp failed: ${result.output}`);
		}
		if (await vscode.window.showInformationMessage(`The MCP server's token is reset. GitHub Copilot uses the new one. ${claude}`, setUp) === setUp) {
			vscode.commands.executeCommand('xslt-xpath.setUpClaudeMcp');
		}
	}));

	// the 'XSLT Imports' view, for the active XSLT module
	const importTreeProvider = new ImportTreeProvider();
	importTreeProvider.view = vscode.window.createTreeView('xslt-xpath.imports', { treeDataProvider: importTreeProvider, showCollapseAll: true });
	context.subscriptions.push(importTreeProvider.view);
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => importTreeProvider.refresh()));
	context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((doc) => (doc.languageId === 'xslt' || doc.languageId === 'sch') && importTreeProvider.refresh()));
	context.subscriptions.push(ImportIndex.instance.onDidChange(() => importTreeProvider.refresh()));
	// Schematron: the schemas that include a file, for the view - from the workspace's .sch files
	context.subscriptions.push(SchIncludes.instance.onDidChange(() => {
		importTreeProvider.refresh();
		// and the open Schematron files are checked again: a file sch:include brings in is checked with what's in scope
		// where it's included (see SchIncludes.contextOf)
		vscode.workspace.textDocuments.filter((doc) => doc.languageId === 'sch' && doc.uri.scheme === 'file').forEach((doc) => schSymbolProvider.getDocumentSymbols(doc, false));
		// and the XML context file shown: the including schema's, which may be another
		DocumentChangeHandler.refreshStatusBarItem();
	}), SchIncludes.instance);
	// a module's context file is its top-level stylesheet's, which the index may only now know
	context.subscriptions.push(ImportIndex.instance.onDidChange(() => DocumentChangeHandler.refreshStatusBarItem()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.wrapWith', (uri?: vscode.Uri, start?: number, end?: number) => wrapWith(uri, start, end)));
	// Saxon's earlier syntax for named types, which Saxon 12.8 and later ignore, as XSLT 4.0 xsl:item-type declarations
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.convertSaxonTypeAliases', () => SaxonTypeAliases.convertWorkspace()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.selectCurrentElement', () => XsltSymbolProvider.selectXMLElement(SelectionType.Current)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.selectPrecedingElement', () => XsltSymbolProvider.selectXMLElement(SelectionType.Previous)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.selectFollowingElement', () => XsltSymbolProvider.selectXMLElement(SelectionType.Next)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.selectParentElement', () => XsltSymbolProvider.selectXMLElement(SelectionType.Parent)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.selectFirstChildElement', () => XsltSymbolProvider.selectXMLElement(SelectionType.FirstChild)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.symbolFromXPath', (...args) => getSymbolFromXPath(args)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.selectXPathInDocument', (...args) => selectXPathInDocument(args)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.setExtensionXPathVariable', (...args) => XsltTokenCompletions.extXPathVariables.set(args[0], args[1])));
	const quickRunTaskProviders: { [type in QuickRunTaskType]: { getTask(definition: vscode.TaskDefinition): vscode.Task | undefined } } = {
		'xslt': new SaxonTaskProvider(''),
		'xslt-js': new SaxonJsTaskProvider(''),
		'xslt-c': new SaxonCTaskProvider(''),
	};
	const getQuickRunTaskType = (uri?: vscode.Uri) => vscode.workspace.getConfiguration('XSLT.tasks', uri).get<QuickRunTaskType>('quickRunProcessor', 'xslt');

	// the status bar item shows the active processor as text (editor title buttons can only show an icon); the
	// context key picks which processor-specific variant of the editor title play button - and so its tooltip - is shown
	const quickRunProcessorStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 101);
	quickRunProcessorStatusBarItem.command = 'xslt-xpath.quickRunSwitchProcessor';
	context.subscriptions.push(quickRunProcessorStatusBarItem);
	const updateQuickRunProcessorIndicators = () => {
		const document = vscode.window.activeTextEditor?.document;
		const taskType = getQuickRunTaskType(document?.uri);
		vscode.commands.executeCommand('setContext', 'xslt-xpath.quickRunProcessor', taskType);
		// shown for XML files too, as a stylesheet picked from the XML file's Quick Run list runs with this processor
		if (document?.languageId === 'xslt' || document?.languageId === 'xml') {
			const processorName = SaxonTaskProvider.quickRunProcessorNames[taskType] ?? taskType;
			quickRunProcessorStatusBarItem.text = `$(play) ${processorName}`;
			quickRunProcessorStatusBarItem.tooltip = `Quick Run processor: ${processorName} - click to switch`;
			quickRunProcessorStatusBarItem.show();
		} else {
			quickRunProcessorStatusBarItem.hide();
		}
	};
	updateQuickRunProcessorIndicators();
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => updateQuickRunProcessorIndicators()));

	// the XML context file's status bar item, for a stylesheet Quick Run runs on itself (see quickRunSource): the label
	// of its task for the selected processor - when it has no xsl:initial-template, which is used instead
	DocumentChangeHandler.selfSourceTask = async (document) => {
		const taskLabel = await SaxonTaskProvider.quickRunTaskLabel(getQuickRunTaskType(document.uri), document.uri.fsPath, document.uri.fsPath);
		return taskLabel !== undefined && !await SaxonTaskProvider.declaresInitialTemplate(document, xsltDefintiionProvider) ? taskLabel : undefined;
	};
	// for a stylesheet with no XML context file picked for it, its Quick Run task's source - for the selected processor
	DocumentChangeHandler.taskContextFile = (stylesheetFsPath) => SaxonTaskProvider.quickRunTaskSource(getQuickRunTaskType(vscode.Uri.file(stylesheetFsPath)), stylesheetFsPath);
	// the item is first shown earlier in activation - e.g. for the stylesheet whose opening activated the extension
	DocumentChangeHandler.refreshStatusBarItem();
	const tasksFileWatcher = vscode.workspace.createFileSystemWatcher('**/.vscode/tasks.json');
	context.subscriptions.push(tasksFileWatcher);
	for (const onTasksFileEvent of [tasksFileWatcher.onDidChange, tasksFileWatcher.onDidCreate, tasksFileWatcher.onDidDelete]) {
		context.subscriptions.push(onTasksFileEvent(() => DocumentChangeHandler.refreshStatusBarItem()));
	}

	context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
		if (e.affectsConfiguration('XSLT.tasks.quickRunProcessor')) {
			updateQuickRunProcessorIndicators();
			DocumentChangeHandler.refreshStatusBarItem();
		}
		// item types and notes before XSLT 4.0, or functions provided by the processing system: check the open modules again
		if (e.affectsConfiguration(`${ItemTypeSupport.section}.${ItemTypeSupport.setting}`) ||
			e.affectsConfiguration(`${XsltTokenDiagnostics.externalFunctionPrefixesSection}.${XsltTokenDiagnostics.externalFunctionPrefixesSetting}`)) {
			relintXsltModules();
		}
	}));

	// the quick fix for a function with a prefix that isn't found: the prefix is added to those of functions the processing
	// system provides - in the workspace folder's settings, the workspace's, or with no workspace, the user's
	// the quick fixes for a package that isn't found: once the package file is known, the open modules are checked again
	const packageFound = async (packagePath: string) => {
		if (ImportIndex.isEnabled()) {
			await ImportIndex.instance.buildFrom([packagePath]);
		}
		relintXsltModules();
	};
	// a new package file, with the name - where the user chooses, by default named from the URI's last part, beside the
	// stylesheet - with the version the package-version asks for, if it's one version or a lowest one
	const packageAnalysisView = new PackageAnalysisView();
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.analyseAsPackage', (target?: vscode.Uri | { path: string }) => packageAnalysisView.analyse(target)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.convertToPackage', (target?: vscode.Uri | { path: string }) => packageAnalysisView.convert(target)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.overridePackageComponents', (uri: vscode.Uri, usePackageOffset: number) => XSLTCodeActions.overridePackageComponents(uri, usePackageOffset)));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.createPackage', async (name: string, versionRange: string | undefined, uri: vscode.Uri) => {
		const fileName = (name.split(/[/:#]/).filter((part) => part !== '').pop() ?? 'package').replace(/[^\w.-]/g, '-').replace(/\.xslt?$/, '') + '.xsl';
		const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(path.dirname(uri.fsPath), fileName)), filters: { 'XSLT': ['xsl', 'xslt'] }, title: `Create Package '${name}'` });
		if (!target) {
			return;
		}
		const stylesheet = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())?.getText() ?? '';
		const xsltVersion = stylesheet.match(/<[\w.-]+:(?:stylesheet|transform|package)\s[^>]*?\bversion\s*=\s*["']([^"']+)["']/)?.[1] ?? '3.0';
		const packageVersion = XsltPackages.lowestVersion(versionRange);
		const text = `<?xml version="1.0" encoding="UTF-8"?>\n<xsl:package xmlns:xsl="http://www.w3.org/1999/XSL/Transform"\n    xmlns:xs="http://www.w3.org/2001/XMLSchema"\n    exclude-result-prefixes="#all"\n    name="${name}"${packageVersion ? `\n    package-version="${packageVersion}"` : ''}\n    version="${xsltVersion}">\n\n</xsl:package>\n`;
		await vscode.workspace.fs.writeFile(target, Buffer.from(text, 'utf8'));
		await packageFound(target.fsPath);
		const editor = await vscode.window.showTextDocument(target, { viewColumn: vscode.ViewColumn.Beside });
		editor.selection = new vscode.Selection(editor.document.lineCount - 3, 0, editor.document.lineCount - 3, 0);
	}));
	// an existing package file, e.g. outside the workspace, added to the XSLT.resources.xsltPackages setting by its path -
	// if its xsl:package has the name, and a version in the range
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.addPackageFile', async (name: string, versionRange: string | undefined, uri: vscode.Uri) => {
		const picked = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(path.dirname(uri.fsPath)), filters: { 'XSLT': ['xsl', 'xslt'] }, title: `Package file for '${name}'`, canSelectMany: false });
		if (!picked || picked.length === 0) {
			return;
		}
		const packagePath = picked[0].fsPath;
		let declaration: { name: string; version: string } | undefined;
		try {
			declaration = ImportIndex.packageDeclaration(Buffer.from(await vscode.workspace.fs.readFile(picked[0])).toString('utf8'));
		} catch {
			declaration = undefined;
		}
		if (!declaration || declaration.name !== name || !XsltPackages.versionMatches(declaration.version, versionRange)) {
			const found = declaration ? `is package '${declaration.name}', version ${declaration.version}` : `isn't an xsl:package`;
			vscode.window.showErrorMessage(`Add Existing Package File: ${path.basename(packagePath)} ${found} - not '${name}'${versionRange ? ` with package-version '${versionRange}'` : ''}.`);
			return;
		}
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		const relative = workspaceFolder ? path.relative(workspaceFolder.uri.fsPath, packagePath) : undefined;
		const settingPath = relative !== undefined && !path.isAbsolute(relative) ? relative.split(path.sep).join('/') : HrefPaths.fileUri(packagePath);
		const config = vscode.workspace.getConfiguration('XSLT.resources', uri);
		const target = workspaceFolder ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
		const inspected = config.inspect<object[]>('xsltPackages');
		const current = (target === vscode.ConfigurationTarget.Workspace ? inspected?.workspaceValue : inspected?.globalValue) ?? [];
		await config.update('xsltPackages', current.concat([{ path: settingPath }]), target);
		await packageFound(packagePath);
	}));

	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.addExternalFunctionPrefix', async (prefix: string, uri?: vscode.Uri) => {
		const config = vscode.workspace.getConfiguration(XsltTokenDiagnostics.externalFunctionPrefixesSection, uri);
		const target = uri && vscode.workspace.getWorkspaceFolder(uri) ? vscode.ConfigurationTarget.WorkspaceFolder
			: vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
		const inspected = config.inspect<string[]>(XsltTokenDiagnostics.externalFunctionPrefixesSetting);
		const current = (target === vscode.ConfigurationTarget.WorkspaceFolder ? inspected?.workspaceFolderValue :
			target === vscode.ConfigurationTarget.Workspace ? inspected?.workspaceValue : inspected?.globalValue) ?? [];
		if (!current.includes(prefix)) {
			await config.update(XsltTokenDiagnostics.externalFunctionPrefixesSetting, current.concat([prefix]), target);
		}
	}));

	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.quickRunSwitchProcessor', async () => {
		const uri = vscode.window.activeTextEditor?.document.uri;
		const current = getQuickRunTaskType(uri);
		const items = (Object.keys(SaxonTaskProvider.quickRunProcessorNames) as QuickRunTaskType[]).map((taskType) => ({
			label: SaxonTaskProvider.quickRunProcessorNames[taskType],
			description: taskType === current ? `'${taskType}' task (current)` : `'${taskType}' task`,
			taskType: taskType,
		}));
		const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Select the XSLT processor used by Quick Run' });
		if (!picked || picked.taskType === current) {
			return;
		}
		// update the most specific level the setting is already defined at, so the change actually takes effect
		const config = vscode.workspace.getConfiguration('XSLT.tasks', uri);
		const inspected = config.inspect('quickRunProcessor');
		const target = inspected?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
			: inspected?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace
				: vscode.ConfigurationTarget.Global;
		await config.update('quickRunProcessor', picked.taskType, target);
	}));

	// a stylesheet with both match templates and xsl:initial-template can be run either way - Quick Run can't tell
	// which is intended, so it keeps to the XML context file, and points out the alternative once, when the task is created
	const showInitialTemplateTip = (label: string, sourceName: string, showTask: () => void) => {
		const editTaskAction = 'Edit Task';
		vscode.window.showInformationMessage(`Quick Run: task '${label}' applies templates to ${sourceName}. This stylesheet also declares xsl:initial-template - to start from it instead, add "initialTemplate": "" to the task (${sourceName} then becomes the global context item), or pick 'None' as the XML context file.`, editTaskAction).then((choice) => {
			if (choice === editTaskAction) {
				showTask();
			}
		});
	};

	// the first run of a stylesheet with a source saves a task for them in tasks.json - which isn't obvious, so this says
	// so, until the user asks not to
	const hideTaskSavedTipKey = 'xslt-xpath.hideTaskSavedTip';
	const showTaskSavedTip = (taskType: QuickRunTaskType, label: string, showTask: () => void) => {
		if (context.globalState.get(hideTaskSavedTipKey)) {
			return;
		}
		const editTaskAction = 'Edit Task';
		const hideAction = "Don't Show Again";
		const usedBy = taskType === 'xslt' ? 'Quick Run and Debug use' : 'Quick Run uses';
		vscode.window.showInformationMessage(`${usedBy} the task '${label}', saved in tasks.json - edit it to set stylesheet parameters, the result file and other options.`, editTaskAction, hideAction).then((choice) => {
			if (choice === editTaskAction) {
				showTask();
			} else if (choice === hideAction) {
				context.globalState.update(hideTaskSavedTipKey, true);
			}
		});
	};

	// shows the quick-run task for the stylesheet and source in tasks.json - by label too, as several may be for the pair
	const showQuickRunTask = (taskType: QuickRunTaskType, label: string, xsltFsPath: string, xmlSourceFsPath: string | undefined) => {
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		if (workspaceFolder) {
			showTaskInTasksJson(workspaceFolder, (definition) => definition.label === label &&
				SaxonTaskProvider.isQuickRunTaskFor(definition, taskType, xsltFsPath, xmlSourceFsPath, workspaceFolder.uri.fsPath));
		}
	};

	// the selected Quick Run processor's task type (or the one given), or undefined (having reported why) if it isn't
	// set up to run
	const getRunnableQuickRunTaskType = (uri: vscode.Uri, taskType = getQuickRunTaskType(uri), commandName = 'Quick Run XSLT'): QuickRunTaskType | undefined => {
		const processorName = SaxonTaskProvider.quickRunProcessorNames[taskType];
		if (!processorName) {
			vscode.window.showErrorMessage(`${commandName}: unrecognised "XSLT.tasks.quickRunProcessor" setting value '${taskType}' - use 'xslt', 'xslt-js' or 'xslt-c'.`);
			return undefined;
		}
		const enabledSetting = { 'xslt': 'java', 'xslt-js': 'js', 'xslt-c': 'saxonc' }[taskType];
		if (!vscode.workspace.getConfiguration(`XSLT.tasks.${enabledSetting}`).get('enabled')) {
			vscode.window.showErrorMessage(`${commandName}: ${processorName} tasks are disabled - enable the "XSLT.tasks.${enabledSetting}.enabled" setting to use this.`);
			return undefined;
		}
		if (taskType === 'xslt' && !vscode.workspace.getConfiguration('XSLT.tasks').get('saxonJar')) {
			vscode.window.showErrorMessage(`${commandName}: set the "XSLT.tasks.saxonJar" setting to your Saxon jar path first.`);
			return undefined;
		}
		if (taskType === 'xslt-c' && !vscode.workspace.getConfiguration('XSLT.tasks').get('saxonCPath')) {
			vscode.window.showErrorMessage(`${commandName}: set the "XSLT.tasks.saxonCPath" setting to the folder containing the SaxonC Transform executable first.`);
			return undefined;
		}
		return taskType;
	};

	// the quick-run task in tasks.json with the label, for the stylesheet and source - undefined (having logged why) if
	// it isn't found. A task just written to tasks.json isn't returned by fetchTasks until VS Code has asynchronously
	// reloaded the file - on a first run the initial fetch nearly always misses it, so this retries briefly
	const fetchPersistedTask = async (taskType: QuickRunTaskType, label: string, xsltFsPath: string, xmlSourceFsPath: string | undefined): Promise<vscode.Task | undefined> => {
		let persistedTasks: vscode.Task[] = [];
		for (let attempt = 0; attempt < 15; attempt++) {
			if (attempt > 0) {
				await new Promise((resolve) => setTimeout(resolve, 200));
			}
			persistedTasks = await vscode.tasks.fetchTasks({ type: taskType });
			const persistedTask = persistedTasks.find((t) => {
				const folder = typeof t.scope === 'object' ? t.scope : vscode.workspace.workspaceFolders?.[0];
				// by label too: the one picked, if several tasks are for the pair
				return !!folder && t.name === label && SaxonTaskProvider.isQuickRunTaskFor(t.definition, taskType, xsltFsPath, xmlSourceFsPath, folder.uri.fsPath);
			});
			if (persistedTask) {
				return persistedTask;
			}
		}
		console.warn(`Quick Run XSLT: expected a persisted task "${label}" for this xsltFile/xmlSource but vscode.tasks.fetchTasks returned: [${persistedTasks.map((t) => t.name).join(', ')}] - falling back to an ad hoc run.`);
		return undefined;
	};

	// runs the stylesheet with the given XML source (undefined: none, starting from xsl:initial-template). The first
	// use for an xslt+source pair persists a real task in .vscode/tasks.json (result path uses the file-picker command,
	// so it also lands in the recent-files list), letting the user add xslt parameters etc. by hand afterwards;
	// subsequent runs re-execute that same (possibly since-edited) persisted task
	const runQuickRunTask = async (taskType: QuickRunTaskType, xsltDocument: vscode.TextDocument, xmlSourceFsPath: string | undefined) => {
		const xsltFsPath = xsltDocument.uri.fsPath;
		try {
			const quickRunTask = await SaxonTaskProvider.findOrCreateQuickRunTask(taskType, xsltDocument, xmlSourceFsPath, xsltDefintiionProvider);
			if (quickRunTask === 'cancelled') {
				return;
			}
			if (quickRunTask) {
				const { label, created } = quickRunTask;
				if (created) {
					const showTask = () => showQuickRunTask(taskType, label, xsltFsPath, xmlSourceFsPath);
					if (xmlSourceFsPath && await SaxonTaskProvider.declaresInitialTemplate(xsltDocument, xsltDefintiionProvider)) {
						showInitialTemplateTip(label, path.basename(xmlSourceFsPath), showTask);
					} else {
						showTaskSavedTip(taskType, label, showTask);
					}
				}
				const persistedTask = await fetchPersistedTask(taskType, label, xsltFsPath, xmlSourceFsPath);
				if (persistedTask) {
					await vscode.tasks.executeTask(persistedTask);
					return;
				}
			}
		} catch (e) {
			// no workspace, or tasks.json couldn't be read/written - fall back to an ad hoc, non-persisted run below
			console.warn('Quick Run XSLT: failed to find/create a persisted task, falling back to an ad hoc run.', e);
		}

		const processorName = SaxonTaskProvider.quickRunProcessorNames[taskType];
		const definition = SaxonTaskProvider.createQuickRunTaskDefinition(taskType, `${processorName} Quick Run`, xsltFsPath, xmlSourceFsPath, '${command:xslt-xpath.pickResultFile}');
		if (taskType === 'xslt') {
			definition.saxonJar = vscode.workspace.getConfiguration('XSLT.tasks').get('saxonJar');
		}
		const task = quickRunTaskProviders[taskType].getTask(definition);
		if (task) {
			await vscode.tasks.executeTask(task);
		}
	};

	// for a module that depends on declarations in the top-level stylesheet importing it, the choice to run that
	// stylesheet or the module - for the rest of the session
	const parentRunChoices = new Map<string, 'parent' | 'module'>();

	// the stylesheet to run for the module: the module, or for a module that depends on declarations in its top-level
	// stylesheet - so it can't be compiled on its own - that stylesheet, if chosen - undefined if the run is cancelled.
	// The message and its buttons are for the button pressed: Quick Run, Debug, or Edit Debug/Run Task - the choice is
	// the same for each, as they run (or edit the task for) the same stylesheet
	const stylesheetToRun = async (document: vscode.TextDocument, action: 'run' | 'debug' | 'edit'): Promise<vscode.TextDocument | undefined> => {
		const parent = await XsltSymbolProvider.parentDependency(document);
		if (!parent) {
			return document;
		}
		let choice = parentRunChoices.get(document.fileName);
		if (!choice) {
			const [moduleName, parentName] = [path.basename(document.fileName), path.basename(parent)];
			const uses = `${moduleName} uses declarations from ${parentName}, which imports it`;
			const { message, runParent, runModule } = {
				run: { message: `Quick Run XSLT: ${uses}, so it can't be run on its own.`, runParent: `Run ${parentName}`, runModule: 'Run Anyway' },
				debug: { message: `Debug XSLT: ${uses}, so it can't be debugged on its own.`, runParent: `Debug ${parentName}`, runModule: 'Debug Anyway' },
				edit: { message: `Edit Debug/Run Task: ${uses}, so it can't be run or debugged on its own - edit the task that runs ${parentName}?`,
					runParent: `Edit Task for ${parentName}`, runModule: `Edit Task for ${moduleName}` }
			}[action];
			const picked = await vscode.window.showWarningMessage(message, runParent, runModule);
			if (!picked) {
				return undefined;
			}
			choice = picked === runParent ? 'parent' : 'module';
			parentRunChoices.set(document.fileName, choice);
		}
		return choice === 'parent' ? vscode.workspace.openTextDocument(vscode.Uri.file(parent)) : document;
	};

	const quickRunXslt = async () => {
		const activeEditor = vscode.window.activeTextEditor;
		if (!activeEditor || activeEditor.document.languageId !== 'xslt') {
			vscode.window.showErrorMessage('Quick Run XSLT: open an XSLT stylesheet in the active editor first.');
			return;
		}
		const document = await stylesheetToRun(activeEditor.document, 'run');
		if (document) {
			await quickRunDocument(document);
		}
	};

	// the XML context file to run the stylesheet with: { xmlSourceFsPath: undefined } for none, starting from
	// xsl:initial-template - or undefined (having said why) if there's no context file and no initial template. A
	// stylesheet can be its own source document, e.g. a quick test with a match="/" template - only when chosen, as
	// most such stylesheets are for another kind of document: with a task for that in tasks.json, or the error's
	// 'Run on Itself' button, which calls runOnItself
	const quickRunSource = async (xsltDocument: vscode.TextDocument, commandName: string, taskType: QuickRunTaskType, runOnItself: () => void): Promise<{ xmlSourceFsPath: string | undefined } | undefined> => {
		const pickContextFileAction = 'Pick XML Context File';
		const runOnItselfAction = 'Run on Itself';
		const offerContextFilePick = (message: string, canRunOnItself = false) => {
			const actions = canRunOnItself ? [pickContextFileAction, runOnItselfAction] : [pickContextFileAction];
			vscode.window.showErrorMessage(message, ...actions).then((choice) => {
				if (choice === pickContextFileAction) {
					vscode.commands.executeCommand('xslt-xpath.pickXsltContextFile');
				} else if (choice === runOnItselfAction) {
					runOnItself();
				}
			});
		};
		// without an XML context file - 'None' deliberately chosen, or none chosen yet - the stylesheet runs with no
		// source document, starting from xsl:initial-template ('-it') - an undefined xmlSourceFsPath selects this
		// throughout - so it must declare one
		// the stylesheet's own context file - the stylesheet run may not be the active one, e.g. the top-level stylesheet
		const { uri: xmlSourceUri, isNone } = await DocumentChangeHandler.contextFor(xsltDocument);
		const xmlSourceFsPath = xmlSourceUri?.fsPath;
		// a context file remembered from earlier may since have been deleted or moved
		if (xmlSourceUri?.scheme === 'file' && !await vscode.workspace.fs.stat(xmlSourceUri).then(() => true, () => false)) {
			offerContextFilePick(`${commandName}: the XML context file '${path.basename(xmlSourceUri.fsPath)}' no longer exists - pick another XML context file.`);
			return undefined;
		}
		if (!xmlSourceFsPath &&!await SaxonTaskProvider.declaresInitialTemplate(xsltDocument, xsltDefintiionProvider)) {
			const xsltFsPath = xsltDocument.uri.fsPath;
			if (await SaxonTaskProvider.quickRunTaskLabel(taskType, xsltFsPath, xsltFsPath) !== undefined) {
				return { xmlSourceFsPath: xsltFsPath };
			}
			offerContextFilePick(isNone ?
				`${commandName}: the XML context file is 'None', but this stylesheet (and its imported/included modules) does not declare an xsl:initial-template to start from - pick an XML context file instead, or run the stylesheet on itself.` :
				`${commandName}: no XML context file is set, and this stylesheet (and its imported/included modules) does not declare an xsl:initial-template to start from - open an XML source file, or pick one from the status bar, or run the stylesheet on itself.`, true);
			return undefined;
		}
		return { xmlSourceFsPath };
	};

	// runs the stylesheet with the XML context file, with the selected Quick Run processor
	const quickRunDocument = async (xsltDocument: vscode.TextDocument) => {
		const taskType = getRunnableQuickRunTaskType(xsltDocument.uri);
		if (!taskType) {
			return;
		}
		const source = await quickRunSource(xsltDocument, 'Quick Run XSLT', taskType, () => runQuickRunTask(taskType, xsltDocument, xsltDocument.uri.fsPath));
		if (source) {
			await runQuickRunTask(taskType, xsltDocument, source.xmlSourceFsPath);
		}
	};

	// the debug configuration for the active stylesheet (or the top-level stylesheet importing it), run as Quick Run
	// runs it with SaxonJ: with the XML context file, using the persisted quick-run 'xslt' task for the pair - created
	// on first use - so parameters etc. added to the task also apply when debugging
	// xmlSource: the source to run it on, if given - else Quick Run's, which may be asked for
	const debugConfigurationForActiveEditor = async (xmlSource?: string): Promise<vscode.DebugConfiguration | undefined> => {
		const activeEditor = vscode.window.activeTextEditor;
		if (!activeEditor || activeEditor.document.languageId !== 'xslt') {
			vscode.window.showErrorMessage('Debug XSLT: open an XSLT stylesheet in the active editor first.');
			return undefined;
		}
		if (!vscode.workspace.getConfiguration('XSLT.tasks').get('saxonJar')) {
			vscode.window.showErrorMessage('Debug XSLT: set the "XSLT.tasks.saxonJar" setting to your Saxon jar path first.');
			return undefined;
		}
		const xsltDocument = await stylesheetToRun(activeEditor.document, 'debug');
		const debugOnItself = async () => {
			const configuration = xsltDocument ? await debugConfiguration(xsltDocument, xsltDocument.uri.fsPath) : undefined;
			if (configuration) {
				await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(xsltDocument!.uri) ?? vscode.workspace.workspaceFolders?.[0], configuration);
			}
		};
		const source = xsltDocument ? (xmlSource ? { xmlSourceFsPath: xmlSource } : await quickRunSource(xsltDocument, 'Debug XSLT', 'xslt', debugOnItself)) : undefined;
		if (!xsltDocument || !source) {
			return undefined;
		}
		return debugConfiguration(xsltDocument, source.xmlSourceFsPath);
	};

	// the debug configuration for the stylesheet and source: its persisted quick-run 'xslt' task's
	const debugConfiguration = async (xsltDocument: vscode.TextDocument, xmlSourceFsPath: string | undefined): Promise<vscode.DebugConfiguration | undefined> => {
		try {
			const quickRunTask = await SaxonTaskProvider.findOrCreateQuickRunTask('xslt', xsltDocument, xmlSourceFsPath, xsltDefintiionProvider);
			if (quickRunTask === 'cancelled') {
				return undefined;
			}
			if (quickRunTask) {
				if (quickRunTask.created) {
					showTaskSavedTip('xslt', quickRunTask.label, () => showQuickRunTask('xslt', quickRunTask.label, xsltDocument.uri.fsPath, xmlSourceFsPath));
				}
				return { type: XsltDebug.type, request: 'launch', name: `Debug ${quickRunTask.label}`, task: quickRunTask.label };
			}
		} catch (e) {
			console.warn('Debug XSLT: failed to find/create a persisted task, falling back to an ad hoc configuration.', e);
		}
		// no workspace folder to persist a task in - with no resultPath, the result is shown in the Debug Console
		const { type, label, ...definition } = SaxonTaskProvider.createQuickRunTaskDefinition('xslt', 'Debug XSLT', xsltDocument.uri.fsPath, xmlSourceFsPath);
		return { ...definition, type: XsltDebug.type, request: 'launch', name: 'Debug XSLT' };
	};

	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.debugXslt', async () => {
		const configuration = await debugConfigurationForActiveEditor();
		if (configuration) {
			const folder = vscode.window.activeTextEditor ? vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri) : undefined;
			await vscode.debug.startDebugging(folder ?? vscode.workspace.workspaceFolders?.[0], configuration);
		}
	}));
	const debugConfigurationProvider = new XsltDebugConfigurationProvider(debugConfigurationForActiveEditor);
	context.subscriptions.push(vscode.debug.registerDebugConfigurationProvider(XsltDebug.type, debugConfigurationProvider));
	// the configurations offered in the Run and Debug view with no launch.json - only provideDebugConfigurations is
	// used for these, so a separate provider (resolveDebugConfiguration is called for each registered provider)
	context.subscriptions.push(vscode.debug.registerDebugConfigurationProvider(XsltDebug.type, {
		provideDebugConfigurations: (folder) => debugConfigurationProvider.provideDebugConfigurations(folder)
	}, vscode.DebugConfigurationProviderTriggerKind.Dynamic));
	context.subscriptions.push(vscode.debug.registerDebugAdapterDescriptorFactory(XsltDebug.type, new XsltDebugAdapterFactory(context.extensionUri)));
	context.subscriptions.push(vscode.languages.registerEvaluatableExpressionProvider([{ language: 'xslt' }, { language: 'sch' }], new XsltEvaluatableExpressionProvider()));
	// while paused, variable values at their declarations
	context.subscriptions.push(vscode.languages.registerInlineValuesProvider({ language: 'xslt' }, new XsltInlineValuesProvider()));
	// while paused, the step in a path (or lookup) after which its value is empty, faded
	XsltEmptySteps.register(context, XsltDebug.type);
	// after a run: the template rules each input node was processed by, and the nodes each template rule processed
	XsltNodeRules.register(context, XsltDebug.type);
	// the XSLT debug sessions, for the MCP tools that read a paused one
	DebugSessionTools.register(context, XsltDebug.type);
	// the last run, for the MCP tools that read it - and their requests to the user for a new one
	RunRequest.register(context, XsltDebug.type);
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.showProcessedNodes', (uri: vscode.Uri, position: vscode.Position) =>
		vscode.commands.executeCommand('editor.action.showReferences', uri, position, XsltNodeRules.processedLocations(uri, position.line))));
	// the output written so far, while debugging
	context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(XsltDebugOutputs.scheme, XsltDebugOutputs.get()));
	context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((e) => {
		XsltDebugOutputs.revealEnd(e.document);
		if (e.contentChanges.length > 0) {
			// Saxon's errors from the last debug session, for a file that's now been edited
			XsltDebugProblems.clearDocument(e.document.uri);
		}
	}));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.showDebugOutput', () => XsltDebugOutputs.get().show()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.showDebugOutputFromVariable', (variableContext) => XsltDebugOutputs.get().showFromVariable(variableContext)));
	// from a part of an XML output to the stylesheet instruction that wrote it: go to definition, and a command that keeps
	// the output in view
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ scheme: XsltDebugOutputs.scheme }, XsltDebugOutputs.get()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.goToDebugOutputSource', () => XsltDebugOutputs.get().goToSource()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.goToDebugOutputInput', () => XsltDebugOutputs.get().goToInput()));
	context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => XsltDebugOutputs.get().revealInOtherGroup(editor)));
	// a hint at the cursor's line, of the keys for that
	context.subscriptions.push(vscode.languages.registerInlayHintsProvider({ scheme: XsltDebugOutputs.scheme }, XsltDebugOutputs.get()));
	context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection((e) => XsltDebugOutputs.get().selectionChanged(e)));
	// output views restored from the last window, which would be empty
	XsltDebugOutputs.get().closeRestoredTabs(vscode.window.tabGroups.all.flatMap((group) => group.tabs));
	context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs((e) => XsltDebugOutputs.get().closeRestoredTabs(e.opened)));
	const debugExitCodes = new XsltDebugExitCodes();
	context.subscriptions.push(vscode.debug.registerDebugAdapterTrackerFactory(XsltDebug.type, debugExitCodes));
	// as for tasks: when the transform completes, 'Open' the result
	context.subscriptions.push(vscode.debug.onDidTerminateDebugSession(async (session) => {
		if (session.type === XsltDebug.type) {
			fileSelector.pickedValues.clear();
			// undefined if the session was stopped before the transform completed
			const exitCode = debugExitCodes.take(session);
			const staticErrors = debugExitCodes.takeStaticErrors(session);
			const failure = debugExitCodes.takeFailure(session);
			if (exitCode !== undefined) {
				const failed = exitCode !== 0;
				const message = XsltDebug.sessionEndMessage(session.name, exitCode, staticErrors, failure);
				const resultPath: string | undefined = session.configuration.resultPath;
				const resultFsPath = resultPath && !path.isAbsolute(resultPath) && session.workspaceFolder ? path.join(session.workspaceFolder.uri.fsPath, resultPath) : resultPath;
				await showTransformResult(message, failed, resultFsPath);
			}
		}
	}));
	// the processor-specific variants exist only so the editor title play button's tooltip names the processor
	for (const command of ['xslt-xpath.quickRunXslt', 'xslt-xpath.quickRunXsltSaxonJ', 'xslt-xpath.quickRunXsltSaxonJS', 'xslt-xpath.quickRunXsltSaxonC']) {
		context.subscriptions.push(vscode.commands.registerCommand(command, quickRunXslt));
	}

	// Profile Stylesheet: runs the stylesheet as Quick Run does - its task in tasks.json, created on first use - with
	// Saxon's timing profile (-TP), then shows the times of its templates, functions and globals in the Profile view.
	// With Saxon PE or EE: SaxonJ or SaxonC, whichever Quick Run uses (SaxonJ for SaxonJS, which has no profile)
	const profileCommandName = 'Profile Stylesheet';
	const profileXslt = async (stylesheetUri?: vscode.Uri) => {
		let xsltDocument: vscode.TextDocument | undefined;
		if (stylesheetUri instanceof vscode.Uri) {
			// Run Again, from the Profile view
			xsltDocument = await vscode.workspace.openTextDocument(stylesheetUri);
		} else {
			const activeEditor = vscode.window.activeTextEditor;
			if (!activeEditor || activeEditor.document.languageId !== 'xslt') {
				vscode.window.showErrorMessage(`${profileCommandName}: open an XSLT stylesheet in the active editor first.`);
				return;
			}
			xsltDocument = await stylesheetToRun(activeEditor.document, 'run');
		}
		if (!xsltDocument) {
			return;
		}
		const selected = getQuickRunTaskType(xsltDocument.uri);
		const taskType = getRunnableQuickRunTaskType(xsltDocument.uri, selected === 'xslt-js' ? 'xslt' : selected, profileCommandName);
		if (!taskType) {
			return;
		}
		const document = xsltDocument;
		const source = await quickRunSource(document, profileCommandName, taskType, () => runProfile(taskType, document, document.uri.fsPath));
		if (source) {
			await runProfile(taskType, document, source.xmlSourceFsPath);
		}
	};

	// runs the task as defined with Saxon's timing profile - its profile, and the runs asked for, or undefined when it's not
	// run, or gives none: why is shown. The definition is the task's, for its stylesheet - settingsUri has the settings
	const executeProfile = async (taskType: QuickRunTaskType, definition: vscode.TaskDefinition, label: string, settingsUri: vscode.Uri, commandName = profileCommandName) => {
		// Saxon's -TP is a feature of Saxon PE and EE
		const processorSetting = taskType === 'xslt' ? 'saxonJar' : 'saxonCPath';
		const processorPath: string | undefined = definition[processorSetting] === `\${config:XSLT.tasks.${processorSetting}}` || !definition[processorSetting] ?
			vscode.workspace.getConfiguration('XSLT.tasks').get(processorSetting) : definition[processorSetting];
		if (SaxonTaskProvider.isSaxonHE(processorPath)) {
			vscode.window.showErrorMessage(`${commandName}: profiling uses Saxon's timing profile, a feature of Saxon PE and EE - the task '${label}' uses Saxon-HE (${processorPath}).`);
			return undefined;
		}
		const profileFsPath = path.join(os.tmpdir(), `xslt-profile-${process.pid}-${Date.now()}.xml`);
		definition.label = `${label} (profile)`;
		definition.TPfilename = profileFsPath;
		definition.TPxslFilename = vscode.Uri.joinPath(context.extensionUri, 'xslt-resources', 'profile', 'profile-xml.xsl').fsPath;
		definition.profileRun = true;
		// more than one run, so the last is warm - see the setting
		const requestedRuns = Math.max(1, Math.min(100, Math.floor(vscode.workspace.getConfiguration('XSLT.tasks', settingsUri).get<number>('profileRuns', 1)) || 1));
		if (requestedRuns > 1) {
			definition.profileRepeat = requestedRuns;
		}
		const task = quickRunTaskProviders[taskType].getTask(definition);
		if (!task) {
			return undefined;
		}
		const execution = await vscode.tasks.executeTask(task);
		const exitCode = await new Promise<number | undefined>((resolve) => {
			let processExitCode: number | undefined;
			const processEnded = vscode.tasks.onDidEndTaskProcess((e) => {
				if (e.execution === execution) {
					processExitCode = e.exitCode;
				}
			});
			const taskEnded = vscode.tasks.onDidEndTask((e) => {
				if (e.execution === execution) {
					processEnded.dispose();
					taskEnded.dispose();
					resolve(processExitCode);
				}
			});
		});
		let xml: string | undefined;
		try {
			xml = await fs.promises.readFile(profileFsPath, 'utf8');
			await fs.promises.unlink(profileFsPath);
		} catch {
			xml = undefined;
		}
		const profile = xml !== undefined ? XsltProfile.parse(xml) : undefined;
		if (!profile) {
			vscode.window.showErrorMessage(exitCode !== undefined && exitCode !== 0 ?
				`${commandName}: the run failed (exit code ${exitCode}) - see the terminal for Saxon's messages.` :
				`${commandName}: Saxon didn't write a profile - see the terminal for its messages.`);
			return undefined;
		}
		if (exitCode !== undefined && exitCode !== 0) {
			vscode.window.showWarningMessage(`${commandName}: the run failed (exit code ${exitCode}) - the profile shows the part that ran.`);
		}
		return { profile, requestedRuns };
	};

	const runProfile = async (taskType: QuickRunTaskType, xsltDocument: vscode.TextDocument, xmlSourceFsPath: string | undefined) => {
		const xsltFsPath = xsltDocument.uri.fsPath;
		const processorName = SaxonTaskProvider.quickRunProcessorNames[taskType];
		// the Quick Run task's definition, so the run has its parameters, result file and other options
		let definition: vscode.TaskDefinition | undefined;
		let label = `${processorName} Quick Run`;
		try {
			const quickRunTask = await SaxonTaskProvider.findOrCreateQuickRunTask(taskType, xsltDocument, xmlSourceFsPath, xsltDefintiionProvider);
			if (quickRunTask === 'cancelled') {
				return;
			}
			if (quickRunTask) {
				label = quickRunTask.label;
				definition = (await fetchPersistedTask(taskType, label, xsltFsPath, xmlSourceFsPath))?.definition;
			}
		} catch (e) {
			console.warn(`${profileCommandName}: failed to find/create a persisted task, falling back to an ad hoc run.`, e);
		}
		definition = definition ? { ...definition } : SaxonTaskProvider.createQuickRunTaskDefinition(taskType, label, xsltFsPath, xmlSourceFsPath, '${command:xslt-xpath.pickResultFile}');
		if (taskType === 'xslt' && !definition.saxonJar) {
			definition.saxonJar = vscode.workspace.getConfiguration('XSLT.tasks').get('saxonJar');
		}
		const executed = await executeProfile(taskType, definition, label, xsltDocument.uri);
		if (!executed) {
			return;
		}
		const { profile, requestedRuns } = executed;
		const { settings, sourceSummary } = await profileSettings(definition, label, xmlSourceFsPath);
		const run: ProfileRun = {
			stylesheet: xsltDocument.uri, title: path.basename(xsltFsPath), processor: processorName, settings, sourceSummary,
			requestedRuns, runs: profile.runs,
			time: new Date(), total: profile.total, netTotal: XsltProfile.netTotal(profile), rows: await profileRows(profile.entries)
		};
		XsltProfileView.show(run);
		await XsltProfileTimeline.record(run);
	};

	// what a profile's times depend on, from its task: the task, the XML source and its size (or the initial template it
	// starts from), the initial mode, and the stylesheet parameters - with the values entered for this run
	const profileSettings = async (definition: vscode.TaskDefinition, label: string, xmlSourceFsPath: string | undefined) => {
		const settings: { label: string; value: string; note?: string }[] = [{ label: 'Task', value: label }];
		const sizeText = (bytes: number) => bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
		let sourceSummary: string;
		if (xmlSourceFsPath) {
			const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(xmlSourceFsPath));
			const shown = folder ? path.relative(folder.uri.fsPath, xmlSourceFsPath).split(path.sep).join('/') : xmlSourceFsPath;
			const size = await fs.promises.stat(xmlSourceFsPath).then((s) => sizeText(s.size), () => undefined);
			settings.push({ label: 'Source', value: shown, note: size });
			sourceSummary = path.basename(xmlSourceFsPath) + (size ? ` (${size})` : '');
		} else {
			sourceSummary = 'no source';
		}
		if (typeof definition.initialTemplate === 'string') {
			settings.push({ label: 'Initial template', value: definition.initialTemplate === '' ? 'xsl:initial-template' : definition.initialTemplate });
			if (!xmlSourceFsPath) {
				sourceSummary = 'from ' + (definition.initialTemplate === '' ? 'xsl:initial-template' : definition.initialTemplate);
			}
		}
		if (typeof definition.initialMode === 'string' && definition.initialMode !== '') {
			settings.push({ label: 'Initial mode', value: definition.initialMode });
		}
		settings.push(...XsltProfile.parameterSettings(Array.isArray(definition.parameters) ? definition.parameters : undefined,
			SaxonTaskProvider.parameterInputPrefix, (name) => fileSelector.lastParameterValue(name)));
		return { settings, sourceSummary };
	};

	// the rows for the Profile view: each entry with its declaration found in its module - as open in an editor, else as saved
	const profileRows = async (entries: ProfileEntry[]): Promise<ProfileRow[]> => {
		const texts = new Map<string, Promise<string | undefined>>();
		const textOf = (uri: vscode.Uri) => {
			const key = uri.toString();
			if (!texts.has(key)) {
				const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
				texts.set(key, open ? Promise.resolve(open.getText()) : fs.promises.readFile(uri.fsPath, 'utf8').catch(() => undefined));
			}
			return texts.get(key)!;
		};
		const rows: ProfileRow[] = [];
		for (const entry of entries) {
			let uri: vscode.Uri | undefined;
			try {
				uri = vscode.Uri.parse(entry.file, true);
			} catch {
				uri = undefined;
			}
			const text = uri?.scheme === 'file' ? await textOf(uri) : undefined;
			const declaration: ProfileDeclaration | undefined = text !== undefined ? XsltProfile.declarationAt(text, entry.construct, entry.line) : undefined;
			const { kind, label, mode } = XsltProfile.rowLabel(entry, declaration);
			const fsPath = uri?.scheme === 'file' ? uri.fsPath : entry.file;
			const folder = uri ? vscode.workspace.getWorkspaceFolder(uri) : undefined;
			rows.push({
				kind, label, mode, file: entry.file,
				construct: entry.construct, key: declaration ? XsltProfile.declarationKey(entry.construct, declaration.attributes) : undefined,
				module: folder ? path.relative(folder.uri.fsPath, fsPath).split(path.sep).join('/') : path.basename(fsPath),
				moduleTitle: fsPath,
				line: declaration ? declaration.line + 1 : entry.line,
				selection: declaration?.selection,
				count: entry.count, net: entry.net, avgNet: entry.avgNet, gross: entry.gross, avgGross: entry.avgGross
			});
		}
		return rows;
	};
	// Schematron: Profile: the schema compiled as for debugging, run on its XML context file with Saxon's timing profile -
	// the times of its rules, and its global lets, and of the functions it uses, in the Profile view and above the rules.
	// With Saxon PE or EE, as for a stylesheet
	const profileSchematronName = 'Schematron: Profile';
	const profileSchematron = async (uri?: vscode.Uri) => {
		const schema = SchematronContext.schemaOf(uri ?? vscode.window.activeTextEditor?.document.uri);
		if (!schema) {
			vscode.window.showInformationMessage(`${profileSchematronName} - open a Schematron file first.`);
			return;
		}
		const xml = SchematronContext.contextFor(schema)?.file ?? await SchematronContext.pick(schema);
		if (!xml) {
			return;
		}
		// not an untitled document, which Saxon can't read: saving it would open the Save As dialog
		for (const document of vscode.workspace.textDocuments.filter((d) => d.isDirty && d.uri.scheme === 'file' && (d.languageId === 'sch' || d.fileName === xml))) {
			await document.save();
		}
		const configuration = await SchematronDebug.configuration(schema, xml);
		if (typeof configuration === 'string') {
			vscode.window.showErrorMessage(configuration.replace(/^Schematron: Debug/, profileSchematronName));
			return;
		}
		const compiled: string = configuration.xsltFile;
		const schemaUri = vscode.Uri.file(schema);
		const label = `Schematron profile: ${path.basename(schema)}`;
		const definition = SaxonTaskProvider.createQuickRunTaskDefinition('xslt', label, compiled, xml, configuration.resultPath);
		definition.allowSyntaxExtensions40 = configuration.allowSyntaxExtensions40;
		definition.saxonJar = vscode.workspace.getConfiguration('XSLT.tasks').get('saxonJar');
		const executed = await executeProfile('xslt', definition, label, schemaUri, profileSchematronName);
		if (!executed) {
			return;
		}
		const { profile, requestedRuns } = executed;
		const map = SchematronSourceMap.load(schema, compiled, configuration.schematronPhase);
		if (!map) {
			vscode.window.showErrorMessage(`${profileSchematronName}: the schema's compiled stylesheet couldn't be read.`);
			return;
		}
		// the schema's rules and lets, from the compiled stylesheet's entries - and the stylesheets it uses as theirs
		const compiledEntries = profile.entries.filter((entry) => SchematronProfile.isCompiled(entry, compiled));
		const shown = (fsPath: string) => {
			const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(fsPath));
			return { module: folder ? path.relative(folder.uri.fsPath, fsPath).split(path.sep).join('/') : path.basename(fsPath), moduleTitle: fsPath };
		};
		const rows = [...SchematronProfile.rows(compiledEntries, map, (file) => SchIncludes.textOf(file), shown),
			...await profileRows(profile.entries.filter((entry) => !compiledEntries.includes(entry)))];
		const { settings, sourceSummary } = await profileSettings(definition, label, xml);
		const phaseName = SchematronValidation.phaseName(configuration.schematronPhase, fs.readFileSync(schema, 'utf8'));
		if (phaseName) {
			settings.splice(1, 0, { label: 'Phase', value: phaseName });
		}
		const run: ProfileRun = {
			stylesheet: schemaUri, title: path.basename(schema), processor: SaxonTaskProvider.quickRunProcessorNames.xslt, settings, sourceSummary,
			requestedRuns, runs: profile.runs, labels: schematronLabels, rerunCommand: 'xslt-xpath.profileSchematron',
			time: new Date(), total: profile.total, netTotal: rows.reduce((sum, row) => sum + (Number.isFinite(row.net) ? row.net : 0), 0), rows
		};
		XsltProfileView.show(run);
		await XsltProfileTimeline.record(run);
	};
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.profileSchematron', profileSchematron));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.profileXslt', profileXslt));
	// each profiled declaration's times, while the Profile view is open - a lens shows its row in the view
	context.subscriptions.push(vscode.languages.registerCodeLensProvider({ language: 'xslt' }, new XsltProfileCodeLensProvider()));
	context.subscriptions.push(vscode.languages.registerCodeLensProvider({ language: 'sch' }, new XsltProfileCodeLensProvider()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.showProfileRow', (index: number) => XsltProfileView.showRow(index)));
	// the profiles kept for each stylesheet, in its Timeline view
	XsltProfileTimeline.register(context);
	// commands to clear the profiles and XSpec runs from the Timeline view
	TimelineCommands.register(context);

	// shows, in tasks.json, the task of this type that Quick Run (or for 'xslt', Debug too) uses for the active stylesheet
	// (or the top-level stylesheet importing it) and the XML context file - first saving it, as a run would, if there
	// isn't one yet
	const editQuickRunTask = async (taskType: QuickRunTaskType) => {
		const commandName = 'Edit Quick Run Task';
		const activeEditor = vscode.window.activeTextEditor;
		if (!activeEditor || activeEditor.document.languageId !== 'xslt') {
			vscode.window.showErrorMessage(`${commandName}: open an XSLT stylesheet in the active editor first.`);
			return;
		}
		if (!vscode.workspace.workspaceFolders?.[0]) {
			vscode.window.showErrorMessage(`${commandName}: Quick Run tasks are saved in the workspace folder's .vscode/tasks.json - open a folder first.`);
			return;
		}
		const xsltDocument = await stylesheetToRun(activeEditor.document, 'edit');
		if (!xsltDocument) {
			return;
		}
		const showTask = async (xmlSourceFsPath: string | undefined) => {
			try {
				const quickRunTask = await SaxonTaskProvider.findOrCreateQuickRunTask(taskType, xsltDocument, xmlSourceFsPath, xsltDefintiionProvider);
				if (quickRunTask && quickRunTask !== 'cancelled') {
					showQuickRunTask(taskType, quickRunTask.label, xsltDocument.uri.fsPath, xmlSourceFsPath);
				}
			} catch (e) {
				vscode.window.showErrorMessage(`${commandName}: couldn't read or update tasks.json - ${e instanceof Error ? e.message : e}`);
			}
		};
		const source = await quickRunSource(xsltDocument, commandName, taskType, () => showTask(xsltDocument.uri.fsPath));
		if (source) {
			await showTask(source.xmlSourceFsPath);
		}
	};
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.editQuickRunTask', () => editQuickRunTask(getQuickRunTaskType(vscode.window.activeTextEditor?.document.uri))));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.editDebugTask', () => editQuickRunTask('xslt')));
	// the processor-specific variants exist only so their titles in the editor title run menu name the task
	const editTaskVariants: [string, QuickRunTaskType][] = [['xslt-xpath.editQuickRunTaskSaxonJ', 'xslt'], ['xslt-xpath.editQuickRunTaskSaxonJS', 'xslt-js'], ['xslt-xpath.editQuickRunTaskSaxonC', 'xslt-c']];
	for (const [command, taskType] of editTaskVariants) {
		context.subscriptions.push(vscode.commands.registerCommand(command, () => editQuickRunTask(taskType)));
	}

	// with an XML file active, offers the XSLT tasks that can run on it: tasks whose xmlSource is this file (e.g. those
	// Quick Run created from its stylesheets), tasks whose xmlSource is '${file}' (whatever file is active when the task
	// runs), or a stylesheet to pick - which creates a Quick Run task for it and this file, found in this list next time
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.quickRunXml', async () => {
		const activeEditor = vscode.window.activeTextEditor;
		if (!activeEditor || activeEditor.document.languageId !== 'xml') {
			vscode.window.showErrorMessage('Quick Run XSLT: open an XML file in the active editor first.');
			return;
		}
		const xmlUri = activeEditor.document.uri;
		const xmlFileName = path.basename(xmlUri.fsPath);

		const fetchedTasks = (await Promise.all((Object.keys(quickRunTaskProviders) as QuickRunTaskType[]).map((type) => vscode.tasks.fetchTasks({ type })))).flat();
		const sourceTasks: vscode.Task[] = [];
		const currentFileTasks: vscode.Task[] = [];
		// a task configured in tasks.json can be returned both as configured and by its provider - list it once
		const seen = new Set<string>();
		for (const t of fetchedTasks) {
			const key = JSON.stringify([t.definition.type, t.name, t.definition.xsltFile, t.definition.xmlSource]);
			if (seen.has(key)) {
				continue;
			}
			seen.add(key);
			const folder = typeof t.scope === 'object' ? t.scope : vscode.workspace.workspaceFolders?.[0];
			if (t.definition.xmlSource === '${file}') {
				currentFileTasks.push(t);
			} else if (folder && SaxonTaskProvider.hasXmlSource(t.definition, xmlUri.fsPath, folder.uri.fsPath)) {
				sourceTasks.push(t);
			}
		}

		const pickStylesheetAndRun = async () => {
			const taskType = getRunnableQuickRunTaskType(xmlUri);
			if (!taskType) {
				return;
			}
			const xsltFsPath = await fileSelector.pickXsltFile();
			if (!xsltFsPath) {
				fileSelector.completedPick = true; // no task runs, so nothing else would reset this for the next task
				return;
			}
			const xsltDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(xsltFsPath));
			await runQuickRunTask(taskType, xsltDocument, xmlUri.fsPath);
		};
		if (sourceTasks.length === 0 && currentFileTasks.length === 0) {
			await pickStylesheetAndRun();
			return;
		}

		type TaskItem = vscode.QuickPickItem & { task?: vscode.Task };
		const toItem = (t: vscode.Task): TaskItem => ({
			label: `$(play) ${t.name}`,
			description: SaxonTaskProvider.quickRunProcessorNames[t.definition.type as QuickRunTaskType],
			detail: typeof t.definition.xsltFile === 'string' ? t.definition.xsltFile.replace(/^\$\{workspaceFolder\}\//, '') : undefined,
			task: t,
		});
		const items: TaskItem[] = [];
		if (sourceTasks.length > 0) {
			items.push({ label: `tasks for ${xmlFileName}`, kind: vscode.QuickPickItemKind.Separator }, ...sourceTasks.map(toItem));
		}
		if (currentFileTasks.length > 0) {
			items.push({ label: 'tasks for the current file', kind: vscode.QuickPickItemKind.Separator }, ...currentFileTasks.map(toItem));
		}
		const pickStylesheetItem: TaskItem = {
			label: '$(file-code) Pick Stylesheet...',
			description: `- creates a ${SaxonTaskProvider.quickRunProcessorNames[getQuickRunTaskType(xmlUri)] ?? ''} Quick Run task for it and ${xmlFileName}`,
		};
		items.push({ label: '', kind: vscode.QuickPickItemKind.Separator }, pickStylesheetItem);

		const picked = await vscode.window.showQuickPick(items, { placeHolder: `Select an XSLT task to run on ${xmlFileName}`, matchOnDescription: true, matchOnDetail: true });
		if (picked?.task) {
			await vscode.tasks.executeTask(picked.task);
		} else if (picked === pickStylesheetItem) {
			await pickStylesheetAndRun();
		}
	}));
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xslt', new XSLTCodeActions(), { providedCodeActionKinds: XSLTCodeActions.providedCodeActionKinds }));
	context.subscriptions.push(vscode.languages.registerCodeLensProvider('xslt', new PackageCodeLensProvider()));
	const packageNavigation = new PackageNavigationProvider();
	context.subscriptions.push(vscode.languages.registerImplementationProvider('xslt', packageNavigation));
	context.subscriptions.push(vscode.languages.registerDeclarationProvider('xslt', packageNavigation));
	context.subscriptions.push(
		vscode.commands.registerCommand(XSLTCodeActions.COMMAND, () => vscode.env.openExternal(vscode.Uri.parse('https://unicode.org/emoji/charts-12.0/full-emoji-list.html')))
	);

	// syntax highlighters
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'xslt' }, new XsltSemanticTokensProvider(XSLTConfiguration.configuration), legend));
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'dcp' }, new XsltSemanticTokensProvider(DCPConfiguration.configuration), legend));
	const schSemanticTokensProvider = new XsltSemanticTokensProvider(SchConfiguration.configuration);
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'sch' }, schSemanticTokensProvider, legend));
	// Schematron text value templates, with xsl:expand-text, by the XSLT.schematron.allowExpandText setting: when it
	// changes, the open schemas are highlighted and checked again
	SchExpandText.activate(context, () => {
		schSemanticTokensProvider.refresh();
		vscode.workspace.textDocuments.filter((doc) => doc.languageId === 'sch' && doc.uri.scheme === 'file').forEach((doc) => schSymbolProvider.getDocumentSymbols(doc, false));
	});
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'xspec' }, new XsltSemanticTokensProvider(XSpecConfiguration.configuration), legend));
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'xproc' }, new XsltSemanticTokensProvider(XProcConfiguration.configuration), legend));
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'bpmn' }, new XsltSemanticTokensProvider(XMLConfiguration.configuration), legend));
	// an XML file: only its CDATA sections and namespace declarations - the rest keeps VS Code's XML grammar's colors (see XmlSemanticTokens)
	XmlSemanticTokens.activate(context, legend);
	// an Invisible XML grammar: from IxmlLexer's tokens, with its own legend of standard token types
	IxmlSemanticTokens.activate(context);
	IxmlDiagnostics.activate(context);
	IxmlNavigation.activate(context);
	IxmlHover.activate(context);
	IxmlBuilder.activate(context);
	IxmlEditing.activate(context);
	IxmlReference.activate(context);

	const xpathDiagnosticsCollection = vscode.languages.createDiagnosticCollection('xpath');
	const xpathSemanticTokensProvider = new XPathSemanticTokensProvider(xpathDiagnosticsCollection);
	context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'xpath' }, xpathSemanticTokensProvider, legend));
	// the 'Find Nodes with XPath' query file: checked again when it's to run on another XML file
	context.subscriptions.push(XPathQuery.onDidChangeTarget(() => vscode.workspace.textDocuments.filter((doc) => XPathQuery.isQueryFile(doc))
		.forEach((doc) => xpathSemanticTokensProvider.recheck(doc))));
	// - and as XPath 3.1 or 4.0, when the version is changed in the status bar
	context.subscriptions.push(XPathQuery.onDidChangeVersion(() => vscode.workspace.textDocuments.filter((doc) => XPathQuery.isQueryFile(doc))
		.forEach((doc) => xpathSemanticTokensProvider.recheck(doc))));
	// formatter
	let xsltFormatter = new XMLDocumentFormattingProvider(XSLTConfiguration.configuration);
	let xpathFormatter = new XMLDocumentFormattingProvider(XPathConfiguration.configuration);
	let xmlFormatter = new XMLDocumentFormattingProvider(XMLConfiguration.configuration);
	let dcpFormatter = new XMLDocumentFormattingProvider(DCPConfiguration.configuration);
	let schFormatter = new XMLDocumentFormattingProvider(SchConfiguration.configuration);
	let xspecFormatter = new XMLDocumentFormattingProvider(XSpecConfiguration.configuration);
	let xprocFormatter = new XMLDocumentFormattingProvider(XProcConfiguration.configuration);

	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('xslt',
		xsltFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider('xslt',
		xsltFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider('xslt',
		xsltFormatter, '\n', '/'));

	// Tab on an empty line, in XSLT and XML: to the indentation for its context (see the keybinding's 'when')
	const tabFormatters: { [languageId: string]: XMLDocumentFormattingProvider } = { xslt: xsltFormatter, xspec: xspecFormatter, xproc: xprocFormatter, sch: schFormatter, dcp: dcpFormatter };
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.tabToIndentation', () =>
		XMLDocumentFormattingProvider.tabToIndentation(vscode.window.activeTextEditor, tabFormatters[vscode.window.activeTextEditor?.document.languageId ?? ''] ?? xmlFormatter)));

	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('xpath',
		xpathFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider('xpath',
		xpathFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider('xpath',
		xpathFormatter, '\n', '/'));

	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider(['xml', 'bpmn'],
		xmlFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider(['xml', 'bpmn'],
		xmlFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider(['xml', 'bpmn'],
		xmlFormatter, '\n', '/'));

	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('dcp',
		dcpFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider('dcp',
		dcpFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider('dcp',
		dcpFormatter, '\n', '/'));
		
	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('sch',
		schFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider('sch',
		schFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider('sch',
		schFormatter, '\n', '/'));

	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('xspec',
		xspecFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider('xspec',
		xspecFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider('xspec',
		xspecFormatter, '\n', '/'));

	context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider('xproc',
		xprocFormatter));
	context.subscriptions.push(vscode.languages.registerDocumentRangeFormattingEditProvider('xproc',
		xprocFormatter));
	context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider('xproc',
		xprocFormatter, '\n', '/'));

	// used to locate bundled resources (xslt-resources) by task providers and code actions
	SaxonTaskProvider.extensionURI = context.extensionUri;

	// XSpec's tests in the Test Explorer, run with the bundled XSpec (see XSpecRunner)
	XSpecRunner.extensionUri = context.extensionUri;
	new XSpecTestController(context);
	XSpecBreakpoints.register(context);
	SchBreakpoints.register(context);
	context.subscriptions.push(vscode.commands.registerCommand(XSpecScenario.command, (uri: vscode.Uri, offset: number) => XSpecScenario.create(uri, offset)));
	context.subscriptions.push(vscode.commands.registerCommand(XSpecScenario.fileCommand, (uri?: vscode.Uri, xspecUri?: vscode.Uri, packageForm?: XSpecPackageForm) => {
		const stylesheetUri = uri ?? vscode.window.activeTextEditor?.document.uri;
		return stylesheetUri ? XSpecScenario.createFile(stylesheetUri, xspecUri, packageForm) : undefined;
	}));
	// in an XSpec file: pending scenarios for the declarations of the module tested that have none yet
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xspec', { provideCodeActions: (document, range) => XSpecScenario.codeActions(document, range) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.Refactor] }));
	// quick fixes for x:expect elements that XSpec 4 stops the run for (see XSpecCompat)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xspec', { provideCodeActions: (document, _range, context) => XSpecCompat.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// Schematron: Validate: an XML file validated with a schema, by SchXslt2 (see SchematronValidation)
	SchematronValidation.register(context);
	// Schematron: a schema's XML context file - in the status bar, for auto-completion, and validated by Quick Run with a
	// Schematron file in the editor (see SchematronContext)
	SchematronContext.activate(context);
	// the last validation's result of the XML file - or the Schematron file's context file - in the editor
	SchematronStatus.activate(context);
	// Schematron: debugging a schema on its XML context file - with the editor title's Debug button (see SchematronDebug)
	SchematronDebug.activate(context);
	// Schematron: XSpec tests generated from the XML context file, for a rule, an assertion or each rule (see SchematronTests)
	context.subscriptions.push(vscode.commands.registerCommand(SchematronTests.command, (uri: vscode.Uri, offset?: number) => SchematronTests.create(uri, offset)),
		vscode.languages.registerCodeActionsProvider('sch', { provideCodeActions: (document, range) => SchematronTests.codeActions(document, range) },
			{ providedCodeActionKinds: [vscode.CodeActionKind.Refactor] }));
	DocumentChangeHandler.schematronStatus = (item, document) => SchematronContext.showIn(item, document);
	SchematronContext.onChange = () => DocumentChangeHandler.refreshStatusBarItem();
	DocumentChangeHandler.refreshStatusBarItem();
	// Schematron: Go to Definition from is-a, extends' rule, active's pattern, and diagnostics and properties (see SchReferences)
	// - and of a function call, e.g. of an XSLT module the schema includes, or one that includes the file (see SchIncludes)
	const schDefinitionProvider = new XsltDefinitionProvider(SchConfiguration.configuration);
	context.subscriptions.push(vscode.languages.registerDefinitionProvider({ language: 'sch' }, {
		provideDefinition: async (document, position, token) => SchReferences.definition(document, position) ?? SchVariables.definition(document, position) ??
			await SchematronFunctions.definition(schDefinitionProvider, document, position, token)
	}));
	// Schematron: Find All References and Rename, for ids - patterns, rules, phases, diagnostics and properties - and for
	// sch:let and sch:param variables (see SchReferences and SchVariables)
	// - and for an assertion's, report's or rule's id, the XSpec expectations of the tests of the schema (see XSpecSchematron)
	context.subscriptions.push(vscode.languages.registerReferenceProvider({ language: 'sch' }, {
		provideReferences: async (document, position, referenceContext, token) => {
			const own = SchReferences.referenceLocations(document, position, referenceContext.includeDeclaration) ?? SchVariables.references(document, position, referenceContext.includeDeclaration);
			const tested = XSpecSchematron.schemaIdAt(document, position);
			if (!tested) {
				// - or a function's, with its calls in the stylesheets and Schematron files that use it
				return own ?? await SchematronFunctions.references(schDefinitionProvider, document, position, referenceContext, token);
			}
			const declaration = referenceContext.includeDeclaration && !own ? [new vscode.Location(document.uri, tested.range)] : [];
			return [...(own ?? declaration), ...await XSpecSchematron.xspecReferences(document.fileName, tested.kind, tested.id)];
		}
	}));
	context.subscriptions.push(vscode.languages.registerRenameProvider({ language: 'sch' }, {
		prepareRename: async (document, position, token) => {
			const range = SchReferences.renameRange(document, position) ?? XSpecSchematron.schemaIdAt(document, position)?.range ?? SchVariables.renameRange(document, position) ??
				await SchematronFunctions.prepareRename(schDefinitionProvider, document, position, token);
			if (!range) {
				throw new Error('Rename: a pattern, rule, assertion, report, phase, diagnostic or property id, a variable, or a function');
			}
			return range;
		},
		provideRenameEdits: async (document, position, newName, token) => {
			if (!SchReferences.renameRange(document, position) && !XSpecSchematron.schemaIdAt(document, position) && !SchVariables.renameRange(document, position)) {
				return SchematronFunctions.rename(schDefinitionProvider, document, position, newName, token);
			}
			const tested = XSpecSchematron.schemaIdAt(document, position);
			const edit = SchReferences.rename(document, position, newName) ?? (tested ? new vscode.WorkspaceEdit() : SchVariables.rename(document, position, newName));
			if (tested && edit) {
				// an assertion's or report's own id - a rule's is renamed with its extends - and its XSpec expectations
				if (tested.kind !== 'rule') {
					edit.replace(document.uri, tested.range, newName);
				}
				(await XSpecSchematron.xspecReferences(document.fileName, tested.kind, tested.id)).forEach((l) => edit.replace(l.uri, l.range, newName));
			}
			return edit;
		}
	}));
	// Schematron: quick fixes for the attributes ISO Schematron requires that an element is missing (see SchRequired)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('sch', { provideCodeActions: (document, _range, context) => SchRequired.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// Schematron with an XQuery query binding: // before a rule context's relative path (see SchXQueryContext)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('sch', { provideCodeActions: (document, _range, context) => SchXQueryContext.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// DCP: a quick fix adding literalValue to an element with none of literalValue, parameterRef and xpath (see DcpValueAttributes)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('dcp', { provideCodeActions: (document, _range, context) => DcpValueAttributes.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// Schematron: quick fixes for the XSLT SchXslt2 ignores or doesn't run, and for a prefix not declared with sch:ns (see SchXslt2Checks)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('sch', { provideCodeActions: (document, _range, context) => SchXslt2Checks.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// a quick fix for an x:expect whose select uses $x:result (see XSpecExpectResult)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xspec', { provideCodeActions: (document, _range, context) => XSpecExpectResult.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	// pending and focus on a scenario, and the quick fixes for a focus warning (see XSpecFocus)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xspec', { provideCodeActions: (document, range, context) => XSpecFocus.codeActions(document, range, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite] }));
	// quick fixes for the attributes XSpec requires that an element is missing (see XSpecRequired)
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider('xspec', { provideCodeActions: (document, _range, context) => XSpecRequired.codeActions(document, context.diagnostics) },
		{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.xspecRunFile', () => vscode.commands.executeCommand('testing.runCurrentFile')));
	// the files the tests leave in the xspec folders - with the reports, or keeping them
	context.subscriptions.push(vscode.commands.registerCommand(XSpecCleanup.command, () => XSpecCleanup.run()));
	context.subscriptions.push(vscode.commands.registerCommand('xslt-xpath.xspecOpenReport', async (uri?: vscode.Uri) => {
		const xspecPath = (uri ?? vscode.window.activeTextEditor?.document.uri)?.fsPath;
		const html = xspecPath ? XSpecRunner.files(xspecPath).html : undefined;
		if (!html || !fs.existsSync(html)) {
			vscode.window.showInformationMessage('XSpec: there\'s no report yet - run the tests first.');
			return;
		}
		await vscode.env.openExternal(vscode.Uri.file(html));
	}));

	XProcRun.register(context, showTaskInTasksJson, hideTaskSavedTipKey);
	XProcPortFiles.register(context, showTaskInTasksJson);
	XProcStepDocuments.register(context);

	let workspaceRoot = vscode.workspace.rootPath;
	if (!workspaceRoot) {
		return;
	}

	let xsltTaskEnabled = vscode.workspace.getConfiguration('XSLT.tasks.java').get('enabled');
	if (xsltTaskEnabled) {
		let xsltTaskProvider = vscode.tasks.registerTaskProvider(SaxonTaskProvider.SaxonBuildScriptType, new SaxonTaskProvider(workspaceRoot));
		context.subscriptions.push(xsltTaskProvider);
	}

	let xsltJsTaskEnabled = vscode.workspace.getConfiguration('XSLT.tasks.js').get('enabled');
	if (xsltJsTaskEnabled) {
		let xsltjsTaskProvider = vscode.tasks.registerTaskProvider(SaxonJsTaskProvider.SaxonBuildScriptType, new SaxonJsTaskProvider(workspaceRoot));
		context.subscriptions.push(xsltjsTaskProvider);
	}

	let xsltCTaskEnabled = vscode.workspace.getConfiguration('XSLT.tasks.saxonc').get('enabled');
	if (xsltCTaskEnabled) {
		let xsltCTaskProvider = vscode.tasks.registerTaskProvider(SaxonCTaskProvider.SaxonBuildScriptType, new SaxonCTaskProvider(workspaceRoot));
		context.subscriptions.push(xsltCTaskProvider);
	}
	//vscode.commands.executeCommand('xslt-xpath.setExtensionXPathVariable', 'new', '/countries/country');

}

export class XPathSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
	private xpLexer = new XPathLexer();
	private collection: vscode.DiagnosticCollection|undefined;
	public constructor(collection?: vscode.DiagnosticCollection) {
		this.collection = collection;
	}

	private static globalInstructionData: GlobalInstructionData[] = [];

	public static getGlobalInstructionData() {
		return XPathSemanticTokensProvider.globalInstructionData;
	}

	public static setVariableNames = (names: string[]) => {
		const data: GlobalInstructionData[] = [];

		names.forEach((name) => {
			const token: BaseToken = {
				line: 1,
				startCharacter: 0,
				length: 1,
				value: name,
				tokenType: 0
			};
			const variableInstruction: GlobalInstructionData = {
				type: GlobalInstructionType.Variable,
				name: name,
				token: token,
				idNumber: 0
			};
			data.push(variableInstruction);
		});
		XPathSemanticTokensProvider.globalInstructionData = data;
	};

	public provideXPathProblems(document: vscode.TextDocument) {
		return this.expressionTokens(document).flatMap((tokens) =>
			XsltTokenDiagnostics.calculateDiagnostics(XPathConfiguration.configuration, DocumentTypes.XPath, document, tokens, [], [], []));
	}

	// the document's tokens - or, in the 'Find Nodes with XPath' query file, each expression's, lexed on its own
	private expressionTokens(document: vscode.TextDocument): Token[][] {
		const texts = XPathQuery.isQueryFile(document) ? XPathQuery.separateBlocks(document.getText()) : [document.getText()];
		return texts.map((text) => {
			const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
			this.xpLexer.documentTokens = [];
			return this.xpLexer.analyse(text, ExitCondition.None, lexPosition);
		});
	}

	async provideDocumentSemanticTokens(document: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.SemanticTokens> {
		const expressionTokens = this.expressionTokens(document);
		setTimeout(() => this.reportProblems(expressionTokens, document), 0);
		const builder = new vscode.SemanticTokensBuilder();
		expressionTokens.flat().forEach((token) => {
			builder.push(token.line, token.startCharacter, token.length, token.tokenType, 0);
		});
		return builder.build();
	}

	// checked again, e.g. for another XML file's namespace prefixes
	public recheck(document: vscode.TextDocument) {
		this.reportProblems(this.expressionTokens(document), document);
	}

	private reportProblems(expressionTokens: Token[][], document: vscode.TextDocument) {
		if (this.collection) {
			// the prefixes declared in the XML file: for the 'Find Nodes with XPath' query file, the XML file it runs on -
			// otherwise the last XML file (or stylesheet) edited
			const contextFile = XPathQuery.isQueryFile(document) ? XPathQuery.target : undefined;
			const xmlData = (contextFile && DocumentChangeHandler.xmlnsPrefixesOf(contextFile)) || DocumentChangeHandler.lastXMLDocumentGlobalData;
			let diagnostics = XsltTokenDiagnostics.labelled(expressionTokens.flatMap((allTokens) =>
				XsltTokenDiagnostics.calculateDiagnostics(XPathConfiguration.configuration, DocumentTypes.XPath, document, allTokens, xmlData, XPathSemanticTokensProvider.globalInstructionData, [])));
			if (diagnostics.length > 0) {
				this.collection.set(document.uri, diagnostics);
			} else {
				// only this document's problems - not those of other documents
				this.collection.delete(document.uri);
			};
		}
	}
}

export class XsltSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {

	private xslLexer: XslLexer;
	private readonly changed = new vscode.EventEmitter<void>();
	public readonly onDidChangeSemanticTokens = this.changed.event;

	public constructor(languageConfig: LanguageConfiguration) {
		this.xslLexer = new XslLexer(languageConfig);
		this.xslLexer.provideCharLevelState = true;
	}

	// the tokens of every document are provided again, e.g. when a setting changes how they're lexed
	public refresh() {
		this.changed.fire();
	}

	async provideDocumentSemanticTokens(document: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.SemanticTokens> {
		// console.log('provideDocumentSemanticTokens');
		const text = document.getText();
		const allTokens = this.xslLexer.analyse(text);
		const builder = new vscode.SemanticTokensBuilder();
		// XSLT 4.0 documentation notes: their tokens replace the lexer's tokens within their content
		const notes = text.includes('xdoc-md') ? XdocNotes.highlight(text) : { tokens: [], ranges: [] };
		if (notes.ranges.length === 0) {
			allTokens.forEach((token) => {
				builder.push(token.line, token.startCharacter, token.length, token.tokenType, 0);
			});
			return builder.build();
		}
		const lineRanges = notes.ranges.map(([start, end]) => [document.positionAt(start).line, document.positionAt(end).line]);
		const isInNote = (token: BaseToken) => lineRanges.some(([startLine, endLine], i) => token.line >= startLine && token.line <= endLine && (() => {
			const offset = document.offsetAt(new vscode.Position(token.line, token.startCharacter));
			return offset < notes.ranges[i][1] && offset + token.length > notes.ranges[i][0];
		})());
		const noteTypeStart = XslLexer.getTextmateTypeLegend().length;
		const merged = allTokens.filter((token) => !isInNote(token)).map((token) => ({ line: token.line, character: token.startCharacter, length: token.length, type: token.tokenType }))
			.concat(notes.tokens.map((token) => {
				const position = document.positionAt(token.offset);
				return { line: position.line, character: position.character, length: token.length, type: noteTypeStart + token.type };
			}))
			.sort((a, b) => a.line - b.line || a.character - b.character);
		merged.forEach((token) => builder.push(token.line, token.character, token.length, token.type, 0));
		return builder.build();
	}
}
