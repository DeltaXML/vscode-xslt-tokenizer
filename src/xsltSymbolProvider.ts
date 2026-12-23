import * as vscode from 'vscode';
import { XsltPackages } from './xsltPackages';
import { PackageScope, PackageFix, AbstractComponent, OverridingDeclaration } from './packageScope';
import { XslLexer, LanguageConfiguration, GlobalInstructionData, GlobalInstructionType, DocumentTypes } from './xslLexer';
import { ImportPrecedence } from './importPrecedence';
import { ModulePrefixes } from './modulePrefixes';
import { DiagnosticCode, XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { GlobalsProvider } from './globalsProvider';
import * as path from 'path';
import { exit } from 'process';
import { DocumentChangeHandler } from './documentChangeHandler';
import * as url from 'url';
import { BaseToken, CharLevelState, ExitCondition, LexPosition, TokenLevelState, XPathLexer } from './xpLexer';
import { ContextRange, ElementData, VariableData, XPathData, XsltTokenCompletions } from './xsltTokenCompletions';
import { anyDocumentSymbol, XSLTCodeActions } from './xsltCodeActions';
import { ImportIndex } from './importIndex';
import { SchIncludes } from './schIncludes';
import { XSLTConfiguration } from './languageConfigurations';
import * as fs from 'fs';
import { HrefPaths, ImportProblem } from './hrefPaths';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { XsltDebugOutputs } from './xsltDebug';
import { XSpecNodeNames } from './xspecNodeNames';
import { XProcInlineXslt } from './xprocInlineXslt';
import { XProcOutline } from './xprocOutline';

interface ImportedGlobals {
	href: string;
	data: GlobalInstructionData[];
	error: boolean;
}

interface Cleaned {
	cleanedTokens: TokenWithUnion[];
	hasParentAxis: boolean;
	// the path starts with a variable, followed to its declaration
	viaVariable?: boolean;
}

interface GlobalsSummary {
	globals: ImportedGlobals[];
	hrefs: string[];
}

export interface XsltPackage {
	name: string;
	path: string;
	version?: string;
	// from the XSLT.resources.xsltPackages setting, rather than found in the workspace
	fromSetting?: boolean;
}

export enum SelectionType {
	Current,
	Next,
	Previous,
	Parent,
	FirstChild
}

enum AxisType {
	Attribute,
	Self,
	Child,
	Descendant,
	DescendantOrSelf,
	Parent,
	ParentKeep,
	Ancestor,
	AncestorOrSelf,
	FollowingSibling,
	PrecedingSibling,
	Union
}

interface SymbolWithParent extends vscode.DocumentSymbol {
	parent?: vscode.DocumentSymbol;
	isAttr?: boolean;
}

interface TokenWithUnion extends BaseToken {
	union?: boolean;
}

export type possDocumentSymbol = vscode.DocumentSymbol | null;
type Entry = [string, number];
enum UseSource {
	none = "none",
	latest = "latest"
}

export class XsltSymbolProvider implements vscode.DocumentSymbolProvider {

	public static instanceForXSLT: XsltSymbolProvider|null = null;
	private readonly xslLexer: XslLexer;
	public readonly collection: vscode.DiagnosticCollection | null;
	// documents that aren't the file to fix: an earlier version of it, in a source control diff - and an AI agent's: Claude Code's
	// diff (the original, the proposed change and a read-only view), and VS Code's for GitHub Copilot's chat edits (a snapshot of the
	// file before them, and the original they're compared with), and Copilot's pull request documents - whose problems would otherwise
	// stay in the Problems view, and reopen the old version when clicked
	private static readonly historySchemes = ['git', 'gitlens', 'git-graph', 'svn', 'review', 'pr',
		'_claude_vscode_fs_left', '_claude_vscode_fs_right', '_claude_vscode_fs_readonly',
		'chat-editing-snapshot-text-model', 'chat-editing-text-model', 'copilot-pr'];
	private internalDiagnostics: vscode.Diagnostic[];
	private readonly languageConfig: LanguageConfiguration;
	private docType: DocumentTypes;
	public static documentSymbols = new Map<vscode.Uri, vscode.DocumentSymbol[]>();
	private importHrefs: Map<string, string[]> = new Map();
	public static importSymbolHrefs: Map<string, string[]> = new Map();
	// the imports added for a module's parent stylesheet, which aren't in the module: not checked as its own are
	private static parentImports = new WeakSet<GlobalInstructionData>();
	private static readonly useSourceFile: UseSource = <UseSource>vscode.workspace.getConfiguration('XSLT.resources').get('useSourceFile');
	// the declarations imported by each document, by its URI, when it was last checked
	private importedGlobalsByDocument = new Map<string, GlobalInstructionData[]>();
	// the problems found by the last check of each document: import and package problems first
	private lastDiagnostics = new Map<string, { version: number, diagnostics: vscode.Diagnostic[] }>();
	// and its declarations: its own, then those of the modules it imports or includes and the packages it uses, highest
	// import precedence first
	private lastDeclarations = new Map<string, { own: GlobalInstructionData[], imported: GlobalInstructionData[] }>();
	// the results of checks with a top-level stylesheet given (see getDocumentSymbols), by the document and the stylesheet
	private topLevelChecks = new Map<string, { diagnostics: vscode.Diagnostic[], own: GlobalInstructionData[], imported: GlobalInstructionData[] }>();
	// false when another extension already reports the same problems, e.g. Red Hat's XML extension for XML files
	private readonly showDiagnostics: () => boolean;

	public constructor(xsltConfiguration: LanguageConfiguration, collection: vscode.DiagnosticCollection | null, showDiagnostics: () => boolean = () => true) {
		this.xslLexer = new XslLexer(xsltConfiguration);
		this.xslLexer.provideCharLevelState = true;
		this.collection = collection;
		this.showDiagnostics = showDiagnostics;
		this.languageConfig = xsltConfiguration;
		this.docType = xsltConfiguration.docType;
		this.internalDiagnostics = [];
		if (xsltConfiguration.docType === DocumentTypes.XSLT) {
			XsltSymbolProvider.instanceForXSLT = this;
		}
		// a read-only copy of a file, e.g. an older version in a source control diff, is closed when the diff is: its
		// problems go too, not left to link to a document that's no longer shown
		if (collection) {
			vscode.workspace.onDidCloseTextDocument((closed) => XsltSymbolProvider.clearClosed(collection, closed.uri));
			// and as soon as its last tab is closed
			vscode.window.tabGroups.onDidChangeTabs((e) => XsltSymbolProvider.clearClosedTabs(collection, e.closed));
			// a folder removed from the workspace: the problems of its files that aren't open in an editor go too
			vscode.workspace.onDidChangeWorkspaceFolders((e) => XsltSymbolProvider.clearRemovedFolders(collection, e.removed.map((folder) => folder.uri)));
		}
	}

	public static getSymbolsForActiveDocument(): vscode.DocumentSymbol[] {
		return vscode.window.activeTextEditor ? XsltSymbolProvider.getSymbolsForDocument(vscode.window.activeTextEditor.document.uri) : [];
	}

	// the cached symbols of the document - none if they haven't been computed yet, e.g. for a document not shown in an
	// editor - also when the cache has another Uri object for the same file
	public static getSymbolsForDocument(uri: vscode.Uri): vscode.DocumentSymbol[] {
		let result = XsltSymbolProvider.documentSymbols.get(uri);
		if (!result) {
			const uriString = uri.toString();
			for (const [cachedUri, cachedSymbols] of XsltSymbolProvider.documentSymbols) {
				if (cachedUri.toString() === uriString) {
					result = cachedSymbols;
					break;
				}
			}
		}
		return result ?? [];
	}

	// the cached symbols of a closed document: an untitled document's URI, e.g. untitled:Untitled-1, is used again for the
	// next one, which mustn't have these symbols before its own are computed
	public static forgetDocument(uri: vscode.Uri) {
		const uriString = uri.toString();
		[...XsltSymbolProvider.documentSymbols.keys()].filter((cachedUri) => cachedUri.toString() === uriString)
			.forEach((cachedUri) => XsltSymbolProvider.documentSymbols.delete(cachedUri));
	}

	// a closed document's problems go when it's a read-only copy, e.g. in a source control diff, or a file that's in no
	// workspace folder - e.g. one open when its folder was removed. Those of a file in the workspace stay, as it's still
	// one to fix
	public static clearClosed(collection: vscode.DiagnosticCollection, uri: vscode.Uri) {
		if (uri.scheme === 'untitled') {
			return;
		}
		if (uri.scheme !== 'file' || !vscode.workspace.getWorkspaceFolder(uri)) {
			collection.delete(uri);
		}
	}

	// the problems of the files in the folders, e.g. removed from the workspace - except those of a file that's open in an
	// editor, which is still checked
	public static clearRemovedFolders(collection: vscode.DiagnosticCollection, folders: vscode.Uri[]) {
		const prefixes = folders.map((folder) => folder.toString().replace(/\/$/, '') + '/');
		const open = new Set(vscode.workspace.textDocuments.filter((doc) => XsltSymbolProvider.isOpenInEditor(doc)).map((doc) => doc.uri.toString()));
		const cleared: vscode.Uri[] = [];
		collection.forEach((uri) => {
			if (prefixes.some((prefix) => uri.toString().startsWith(prefix)) && !open.has(uri.toString())) {
				cleared.push(uri);
			}
		});
		cleared.forEach((uri) => collection.delete(uri));
	}

	// whether the document is open in an editor tab, shown or not - not one only loaded, e.g. an XML context file read
	// for completions - so its problems are reported, also after it's changed by an AI agent while another file is active
	// whether a document's problems are reported: a file to fix - a file, a new untitled document, or a document of a file system
	// that can be written to, e.g. a remote one (SSH, WSL, a container, a GitHub repository) - not a read-only copy of one,
	// whatever shows it: an earlier version in a source control diff, or an AI agent's diff, from a content provider or a read-only
	// file system - so an agent we don't know about is covered too. Not the schemes known to be copies, even if writable; nor the
	// debugger's view of the output written so far (incomplete while the stylesheet runs, so not well-formed), nor a failed test's
	// expected or actual result in the Test Results view's diff
	public static isFileToFix(uri: vscode.Uri): boolean {
		if (XsltSymbolProvider.historySchemes.includes(uri.scheme) || uri.scheme === XsltDebugOutputs.scheme || uri.scheme === 'vscode-test-data') {
			return false;
		}
		if (uri.scheme === 'file' || uri.scheme === 'untitled') {
			return true;
		}
		try {
			return vscode.workspace.fs.isWritableFileSystem(uri.scheme) === true;
		} catch {
			return false;
		}
	}

	// the documents a tab shows: a text editor's, or both sides of a diff's
	private static tabUris(tab: vscode.Tab): vscode.Uri[] {
		const input = tab.input;
		if (input instanceof vscode.TabInputText) {
			return [input.uri];
		} else if (input instanceof vscode.TabInputTextDiff) {
			return [input.original, input.modified];
		}
		return [];
	}

	// a closed tab's documents that aren't files - e.g. a diff's original - and no other tab shows: their problems go now, not when
	// VS Code closes the document, which can be minutes later - in the meantime clicking one would show the old version again
	public static clearClosedTabs(collection: vscode.DiagnosticCollection, closed: readonly vscode.Tab[]) {
		const shown = new Set(vscode.window.tabGroups.all.flatMap((group) => group.tabs).flatMap((tab) => XsltSymbolProvider.tabUris(tab)).map((uri) => uri.toString()));
		for (const uri of closed.flatMap((tab) => XsltSymbolProvider.tabUris(tab))) {
			if (uri.scheme !== 'file' && uri.scheme !== 'untitled' && !shown.has(uri.toString())) {
				collection.delete(uri);
			}
		}
	}

	public static isOpenInEditor(document: vscode.TextDocument) {
		const uri = document.uri.toString();
		return vscode.window.visibleTextEditors.some((editor) => editor.document === document) ||
			vscode.window.tabGroups.all.some((group) => group.tabs.some((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri));
	}

	public async provideDocumentSymbols(document: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.DocumentSymbol[] | undefined> {
		const result = this.getDocumentSymbols(document, false);
		return result;
	}

	private static findMatchingParent(map: Map<string, string[]>, path: string) {
		let matchingKey: string | undefined;
		// use last entry - not one for a file that's been deleted since, which would be reported as not found - nor one for a
		// stylesheet that no longer imports or includes the module, e.g. changed to use a package: it's removed, as it
		// would be until the stylesheet is checked again
		for (const entry of [...map.entries()]) {
			if (entry[1].find((x) => x === path) && !XsltSymbolProvider.isDeletedFile(entry[0])) {
				// the stylesheet itself, remembered with what it imports - not a parent
				if (entry[0] === path || ImportIndex.reaches(entry[0], path)) {
					matchingKey = entry[0];
				} else {
					map.delete(entry[0]);
				}
			}
		}
		return matchingKey;
	}

	// topLevel: a top-level stylesheet to check the module with, instead of the one found for it, e.g. given to the MCP
	// server's lint_file tool - a check that's kept apart from the editor's: its problems aren't shown, nor cached for the
	// document, and the stylesheet isn't remembered as the module's parent
	public async getDocumentSymbols(document: vscode.TextDocument, onlyActiveDocument: boolean, topLevel?: string): Promise<vscode.DocumentSymbol[] | undefined> {
		if (onlyActiveDocument && vscode.window.activeTextEditor) {
			if (document.fileName !== vscode.window.activeTextEditor.document.fileName) {
				return [];
			}
		}
		// the problems found are only reported if the document hasn't changed since: a run for a later version reports them
		const version = document.version;
		const allTokens = this.xslLexer.analyse(document.getText());
		// this check's own copies of the lexer's results: another document may be analysed by the same lexer while this
		// check waits for its imports to be processed, e.g. two stylesheets changed by an AI agent
		const isVersion4 = this.xslLexer.isXSLT40;
		this.languageConfig['isVersion4'] = isVersion4;
		const languageConfig = { ...this.languageConfig, isVersion4 };
		const globalInstructionData = this.xslLexer.globalInstructionData.slice();
		const prefixBindings = SchIncludes.withContext(document, this.xslLexer.prefixBindings);
		const xsltPackages: XsltPackage[] = XsltPackages.all();

		// Import/include XSLT - ensuring no duplicates
		const localImportedHrefs = XsltSymbolProvider.importSymbolHrefs;
		let { importedGlobals1, accumulatedHrefs }:
			{ importedGlobals1: ImportedGlobals[]; accumulatedHrefs: string[] }
			= await XsltSymbolProvider.processTopLevelImports(!topLevel, this.xslLexer, localImportedHrefs, document, globalInstructionData, xsltPackages, topLevel ?? true);

		let topLevelHrefs = XsltSymbolProvider.accumulateImportHrefs(xsltPackages, importedGlobals1, []);


		let globalsSummary0: GlobalsSummary = { globals: importedGlobals1, hrefs: accumulatedHrefs };
		const maxImportLevel = 20;

		let processNestedGlobals = async () => {
			let level = 0;
			while (globalsSummary0.hrefs.length > 0 && level < maxImportLevel) {
				globalsSummary0 = await XsltSymbolProvider.processImportedGlobals(xsltPackages, globalsSummary0.globals, accumulatedHrefs, level === 0);
				level++;
			}
		};

		await processNestedGlobals();

		const inlineDiagnostics = this.docType === DocumentTypes.XPROC ? await XsltSymbolProvider.inlineXsltDiagnostics(document) : [];

		return new Promise((resolve, reject) => {
			let symbols: vscode.DocumentSymbol[] = [];
			let allImportedGlobals: GlobalInstructionData[] = [];
			let importErrors: { data: GlobalInstructionData, problem?: ImportProblem }[] = [];

			// hrefs that have no file path, e.g. file://folder/a.xsl, or a URI that the XML catalog doesn't map to a file - so
			// they aren't imported
			// and packages that aren't found - only once the workspace's packages are known, unless it isn't scanned
			const packagesKnown = !ImportIndex.isEnabled() || ImportIndex.instance.built;
			const packageErrors: GlobalInstructionData[] = [];
			globalInstructionData.forEach((data) => {
				if (data.type === GlobalInstructionType.Import || data.type === GlobalInstructionType.Include) {
					const problem = HrefPaths.importProblem(data.name, document.fileName);
					if (problem) {
						importErrors.push({ data, problem });
					} else if (this.docType !== DocumentTypes.XSPEC && this.docType !== DocumentTypes.XPROC && !XsltSymbolProvider.parentImports.has(data)) {
						// XTSE0165: an xsl:package module can't be imported or included - as Saxon reports it
						const target = HrefPaths.toPath(data.name, document.fileName);
						const pkg = target ? ImportIndex.packageOf(target) : undefined;
						if (pkg) {
							const imported = data.type === GlobalInstructionType.Import ? 'imported' : 'included';
							importErrors.push({ data, problem: { message: `XTSE0165: '${data.name}' is the xsl:package '${pkg.name}', so it can't be ${imported} - use it with xsl:use-package`, warning: false } });
						}
					}
				} else if (data.type === GlobalInstructionType.UsePackage && packagesKnown && !XsltPackages.find(xsltPackages, data.name, data.version)) {
					packageErrors.push(data);
				}
			});

			globalsSummary0.globals.forEach((globals) => {
				if (globals.error) {
					if (topLevelHrefs.indexOf(globals.href) > -1) {
						let errorData = globalInstructionData.find((dataObject) => {
							let result = false;
							if (dataObject.type === GlobalInstructionType.Import || dataObject.type === GlobalInstructionType.Include) {
								result = HrefPaths.toPath(dataObject.name, document.fileName) === globals.href;
							}
							return result;
						});
						if (errorData) {
							importErrors.push({ data: errorData });
						}
					}
				} else {
					globals.data.forEach((global) => {
						global['href'] = globals.href;
						allImportedGlobals.push(global);
					});
				}
			});
			allImportedGlobals = XsltSymbolProvider.withPackageComponents(document, globalInstructionData, allImportedGlobals, xsltPackages);
			ModulePrefixes.toModule(allImportedGlobals, prefixBindings);
			// highest import precedence first: the first declaration with a name is the one used
			allImportedGlobals = ImportPrecedence.sort(allImportedGlobals, document.fileName);
			if (!topLevel) {
				this.importedGlobalsByDocument.set(document.uri.toString(), allImportedGlobals);
			}
			let diagnostics = XsltSymbolProvider.packageDiagnostics(document, globalInstructionData, prefixBindings, xsltPackages, allImportedGlobals,
				XsltTokenDiagnostics.calculateDiagnostics(languageConfig, this.docType, document, allTokens, globalInstructionData, allImportedGlobals, symbols));
			let importDiagnostics: vscode.Diagnostic[] = [];
			// an XSpec file's references to files are checked as XSpec resolves them, e.g. with an xml:base (see XSpecHrefs)
			if (this.docType === DocumentTypes.XSPEC) {
				importErrors = [];
			}
			importErrors.forEach((importError) => {
				importDiagnostics.push(XsltTokenDiagnostics.createImportDiagnostic(importError.data, importError.problem, document.getText()));
			});
			packageErrors.forEach((data) => {
				const diagnostic = XsltTokenDiagnostics.createPackageNotFoundDiagnostic(data, document.getText());
				if (this.docType === DocumentTypes.XSPEC) {
					// x:helper's package-name
					diagnostic.message = diagnostic.message.replace(/^XTSE3000: Package/, 'XSpec: the helper package');
				}
				importDiagnostics.push(diagnostic);
			});
			const allDiagnostics = XsltTokenDiagnostics.labelled(importDiagnostics.concat(diagnostics, inlineDiagnostics));
			if (topLevel) {
				// a check with a top-level stylesheet given: only its results, apart from the editor's
				this.topLevelChecks.set(XsltSymbolProvider.topLevelKey(document, topLevel), { diagnostics: allDiagnostics, own: globalInstructionData, imported: allImportedGlobals });
				resolve(symbols);
				return;
			}
			// for a document that isn't open in an editor too, e.g. checked by the MCP server's lint_file tool
			this.lastDiagnostics.set(document.uri.toString(), { version, diagnostics: allDiagnostics });
			this.lastDeclarations.set(document.uri.toString(), { own: globalInstructionData, imported: allImportedGlobals });
			if (!XsltSymbolProvider.isOpenInEditor(document) || document.version !== version) {

			} else {
				if (this.collection) {
					// only for a file to fix - not a read-only copy of one, e.g. in a diff (see isFileToFix)
					if (allDiagnostics.length > 0 && this.showDiagnostics() && XsltSymbolProvider.isFileToFix(document.uri)) {
						this.collection.set(document.uri, allDiagnostics);
					} else {
						// only this document's problems - not those of other documents
						this.collection.delete(document.uri);
					};
				}
				this.internalDiagnostics = diagnostics;
			}
			XsltSymbolProvider.documentSymbols.set(document.uri, symbols);
			resolve(this.docType === DocumentTypes.XPROC ? XProcOutline.labelled(document, symbols) : symbols);
		});

	}

	// the problems of the document with a change, e.g. a function extracted - with the declarations imported when it was
	// last checked, not those of another document checked since
	public calculateVirtualDiagnostics(document: vscode.TextDocument) {
		const allTokens = this.xslLexer.analyse(document.getText());
		const globalInstructionData = this.xslLexer.globalInstructionData.slice();
		const languageConfig = { ...this.languageConfig, isVersion4: this.xslLexer.isXSLT40 };
		const importedGlobals = this.importedGlobalsByDocument.get(document.uri.toString()) ?? [];

		// the symbols found aren't needed - not the document's cached symbols, which they would be added to
		let diagnostics = XsltTokenDiagnostics.calculateDiagnostics(languageConfig, this.docType, document, allTokens, globalInstructionData, importedGlobals, []);
		return diagnostics;
	}
	
	// the problems of a document, as it is now - whether or not it's open in an editor: checked again, as a module it
	// imports may have changed since its last check
	// - with the top-level stylesheet given, if there is one, instead of the one found for it (see getDocumentSymbols)
	public async diagnosticsFor(document: vscode.TextDocument, topLevel?: string): Promise<vscode.Diagnostic[]> {
		await this.getDocumentSymbols(document, false, topLevel);
		return (topLevel ? this.takeTopLevelCheck(document, topLevel)?.diagnostics : this.lastDiagnostics.get(document.uri.toString())?.diagnostics) ?? [];
	}

	// the declarations of a document and of the modules it imports or includes, as it is now (see diagnosticsFor)
	public async declarationsFor(document: vscode.TextDocument, topLevel?: string): Promise<{ own: GlobalInstructionData[], imported: GlobalInstructionData[] }> {
		await this.getDocumentSymbols(document, false, topLevel);
		const check = topLevel ? this.takeTopLevelCheck(document, topLevel) : this.lastDeclarations.get(document.uri.toString());
		return check ? { own: check.own, imported: check.imported } : { own: [], imported: [] };
	}

	// the results of a check with a top-level stylesheet given - removed, as each check is made again when asked for
	private takeTopLevelCheck(document: vscode.TextDocument, topLevel: string) {
		const key = XsltSymbolProvider.topLevelKey(document, topLevel);
		const check = this.topLevelChecks.get(key);
		this.topLevelChecks.delete(key);
		return check;
	}

	private static topLevelKey(document: vscode.TextDocument, topLevel: string) {
		return `${document.uri.toString()}\n${topLevel}`;
	}

	public get diagnosticsArray() : vscode.Diagnostic[] {
		return this.internalDiagnostics;
	}	

	// the parent imported with the module: true for the top-level stylesheet importing or including it, directly or
	// indirectly - one opened recently, or from the index of the workspace's modules - false for none, or a path
	// for an XSpec file whose tests run in an XSLT test runner - for a stylesheet, a Schematron or an XProc step, not an
	// XQuery module - the file URI of XSpec's src/common/runtime-utils.xsl, bundled with the extension, which XSpec's
	// compiler includes in every runner (src/compiler/xslt/main.xsl): common-utils, deep-equal, namespace-vars,
	// report-sequence, uqname-utils and wrap
	public static xspecRuntimeUtils(document: vscode.TextDocument): string | undefined {
		if (document.languageId !== 'xspec' || !SaxonTaskProvider.extensionURI) {
			return undefined;
		}
		const root = /<(?:[\w.-]+:)?description\b[^>]*>/.exec(document.getText())?.[0];
		if (!root || !/\s(stylesheet|schematron|xproc)\s*=/.test(root)) {
			return undefined;
		}
		const utils = vscode.Uri.joinPath(SaxonTaskProvider.extensionURI, 'xslt-resources', 'xspec', 'src', 'common', 'runtime-utils.xsl').fsPath;
		return fs.existsSync(utils) ? HrefPaths.fileUri(utils) : undefined;
	}

	// a path of a file that isn't there now - not a name with no folder, e.g. an untitled document's
	private static isDeletedFile(fileName: string) {
		return path.isAbsolute(fileName) && !fs.existsSync(fileName);
	}

	public static async processTopLevelImports(update: boolean, xslLexer: XslLexer, localImportedHrefs: Map<string, string[]>, document: vscode.TextDocument, globalInstructionData: GlobalInstructionData[], xsltPackages: XsltPackage[], parent: boolean | string = true) {
		const inferParent = parent === true;
		let matchingParent = typeof parent === 'string' ? parent : inferParent && document.languageId !== 'sch' ? this.findMatchingParent(localImportedHrefs, document.fileName) : undefined;
		if (inferParent && document.languageId === 'sch' && document.uri.scheme === 'file') {
			// Schematron: a file sch:include brings in - the schema that includes it, for the XSLT functions it declares or
			// includes (see SchIncludes) - from an index of the workspace's .sch files, built the first time it's needed
			const chain = SchIncludes.instance.chain(document.fileName);
			matchingParent = chain.length > 1 ? chain[0] : undefined;
			if (!SchIncludes.instance.built) {
				SchIncludes.instance.whenBuilt();
			}
		}
		if (inferParent && !matchingParent && document.uri.scheme === 'file' && ImportIndex.isEnabled()) {
			// the top-level stylesheet importing or including the module, from an index of the workspace's modules - built
			// in the background the first time it's needed, when the open XSLT modules are checked again
			matchingParent = ImportIndex.instance.masterFor(document.fileName);
			if (!ImportIndex.instance.built) {
				ImportIndex.instance.whenBuilt();
			}
		}
		let importedGlobals1: ImportedGlobals[] = [];
		let accumulatedHrefs: string[];
		if (matchingParent) {
			// TODO: get globalInstructionData for this point!
			const token: BaseToken = {
				line: 1,
				startCharacter: 0,
				length: matchingParent?.length,
				value: matchingParent,
				tokenType: 0
			};
			const importInstruction: GlobalInstructionData = {
				type: GlobalInstructionType.Import,
				// an href, as for an xsl:import
				name: HrefPaths.fileUri(matchingParent),
				token: token,
				idNumber: 0
			};

			XsltSymbolProvider.parentImports.add(importInstruction);
			globalInstructionData.push(importInstruction);
		}
		// XSpec: the utilities XSpec includes in every XSLT test runner - their functions and variables, e.g. x:UQName()
		// and $x:apos, can be used in its XPath expressions (see XsltSymbolProvider.xspecRuntimeUtils)
		const runtimeUtils = XsltSymbolProvider.xspecRuntimeUtils(document);
		if (runtimeUtils && !globalInstructionData.some((g) => g.type === GlobalInstructionType.Import && g.name === runtimeUtils)) {
			globalInstructionData.push({ type: GlobalInstructionType.Import, name: runtimeUtils, token: { line: 0, startCharacter: 0, length: 0, value: '', tokenType: 0 }, idNumber: 0 });
		}

		const importedG = { data: globalInstructionData, href: document.fileName, error: false };
		accumulatedHrefs = [importedG.href];
		importedGlobals1 = [importedG];
		const inheritHrefs = this.getImportHrefs(xsltPackages, importedGlobals1);
		// not an XSpec file, whose x:description stylesheet is read as an import: the stylesheet it tests would be checked
		// with it as its top-level stylesheet - and once it's deleted, report it as not found
		if (update && document.languageId !== 'xspec' && document.languageId !== 'xproc') {
			if (matchingParent) {
				const newInheritHres = localImportedHrefs.get(matchingParent)?.concat(inheritHrefs);
				if (newInheritHres) {
					localImportedHrefs.set(matchingParent, newInheritHres);
				}
			} else {
				localImportedHrefs.set(document.fileName, inheritHrefs);
			}
		}

		return { importedGlobals1, accumulatedHrefs };
	}

	// the top-level stylesheet that the module depends on, to be run: one importing or including it, directly or
	// indirectly, that declares something used by the module or a module it imports or includes - undefined if it can be
	// run on its own. Each module of the tree is linted with the top-level stylesheet, and as it would be when the module
	// is run: for the module, on its own, and for the modules it imports or includes, with the module as their parent - a
	// problem reported only in the second case is for a reference that the top-level stylesheet resolves
	public static async parentDependency(document: vscode.TextDocument): Promise<string | undefined> {
		const topLevel = ImportIndex.isEnabled() ? ImportIndex.instance.masterFor(document.fileName) : undefined;
		if (!topLevel) {
			return undefined;
		}
		const key = (d: vscode.Diagnostic) => `${d.range.start.line}:${d.range.start.character}:${d.message}`;
		const dependsOnTopLevel = async (doc: vscode.TextDocument, parentWhenRun: string | false) => {
			const withTopLevel = new Set((await XsltSymbolProvider.moduleDiagnostics(doc, topLevel)).map(key));
			return (await XsltSymbolProvider.moduleDiagnostics(doc, parentWhenRun)).some((d) => !withTopLevel.has(key(d)));
		};
		if (await dependsOnTopLevel(document, false)) {
			return topLevel;
		}
		// the modules the module imports or includes, directly or indirectly
		const tree = new Set<string>();
		const addReferences = (file: string) => ImportIndex.instance.referencesOf(file).forEach((reference) => {
			if (reference.path !== document.fileName && !tree.has(reference.path) && fs.existsSync(reference.path)) {
				tree.add(reference.path);
				addReferences(reference.path);
			}
		});
		addReferences(document.fileName);
		for (const file of tree) {
			if (await dependsOnTopLevel(await vscode.workspace.openTextDocument(vscode.Uri.file(file)), document.fileName)) {
				return topLevel;
			}
		}
		return undefined;
	}

	// the diagnostics of the module, with its imports and includes, and the parent (see processTopLevelImports)
	private static async moduleDiagnostics(document: vscode.TextDocument, parent: boolean | string, languageConfig: LanguageConfiguration = XSLTConfiguration.configuration, withImportProblems = false): Promise<vscode.Diagnostic[]> {
		const xslLexer = new XslLexer(languageConfig);
		xslLexer.provideCharLevelState = true;
		const allTokens = xslLexer.analyse(document.getText());
		xslLexer.prefixBindings = SchIncludes.withContext(document, xslLexer.prefixBindings);
		const globalInstructionData = xslLexer.globalInstructionData;
		const xsltPackages: XsltPackage[] = XsltPackages.all();
		const { importedGlobals1, accumulatedHrefs } = await XsltSymbolProvider.processTopLevelImports(false, xslLexer, XsltSymbolProvider.importSymbolHrefs, document, globalInstructionData, xsltPackages, parent);
		let summary: GlobalsSummary = { globals: importedGlobals1, hrefs: accumulatedHrefs };
		for (let level = 0; summary.hrefs.length > 0 && level < 20; level++) {
			summary = await XsltSymbolProvider.processImportedGlobals(xsltPackages, summary.globals, accumulatedHrefs, level === 0);
		}
		const importedGlobals: GlobalInstructionData[] = [];
		summary.globals.filter((globals) => !globals.error).forEach((globals) => globals.data.forEach((global) => {
			global['href'] = globals.href;
			importedGlobals.push(global);
		}));
		const withPackages = XsltSymbolProvider.withPackageComponents(document, globalInstructionData, importedGlobals, xsltPackages);
		ModulePrefixes.toModule(withPackages, xslLexer.prefixBindings);
		const diagnostics = XsltSymbolProvider.packageDiagnostics(document, globalInstructionData, xslLexer.prefixBindings, xsltPackages, withPackages,
			XsltTokenDiagnostics.calculateDiagnostics({ ...languageConfig, isVersion4: xslLexer.isXSLT40 }, languageConfig.docType, document, allTokens, globalInstructionData, withPackages, []));
		if (withImportProblems) {
			globalInstructionData.filter((data) => data.type === GlobalInstructionType.Import || data.type === GlobalInstructionType.Include).forEach((data) => {
				const problem = HrefPaths.importProblem(data.name, document.fileName);
				const target = HrefPaths.toPath(data.name, document.fileName);
				if (problem || summary.globals.some((globals) => globals.error && globals.href === target)) {
					diagnostics.push(XsltTokenDiagnostics.createImportDiagnostic(data, problem, document.getText()));
				}
			});
		}
		return languageConfig.docType === DocumentTypes.XPROC ? diagnostics.concat(await XsltSymbolProvider.inlineXsltDiagnostics(document)) : diagnostics;
	}

	// XProc: the problems of the stylesheets written in a pipeline, each checked as a module on its own
	private static async inlineXsltDiagnostics(pipeline: vscode.TextDocument): Promise<vscode.Diagnostic[]> {
		const diagnostics: vscode.Diagnostic[] = [];
		for (const stylesheet of XProcInlineXslt.stylesheets(pipeline)) {
			diagnostics.push(...stylesheet.inPipeline(await XsltSymbolProvider.moduleDiagnostics(stylesheet.document, false, XSLTConfiguration.configuration, true)));
		}
		return diagnostics;
	}

	public static selectTextWithSymbol(symbol: vscode.DocumentSymbol | undefined) {
		if (DocumentChangeHandler.lastActiveXMLEditor && symbol) {
			const range = symbol.range;
			if (vscode.window.activeTextEditor) {
				vscode.window.activeTextEditor.revealRange(range);
			}
			DocumentChangeHandler.lastActiveXMLEditor.selection = new vscode.Selection(range.start, range.end);
		}
	}

	// the symbol of the element at the position, in the document (uri) - by default, the active editor's - undefined if the
	// document's symbols haven't been computed yet
	public static symbolForXMLElement(selectionType: SelectionType, position: vscode.Position, expandText?: string[], uri = vscode.window.activeTextEditor?.document.uri) {
		const rootSymbol = uri ? XsltSymbolProvider.getSymbolsForDocument(uri)[0] : undefined;
		if (rootSymbol) {
			const path: string[] = [];
			const selection = new vscode.Selection(position, position);
			return this.getChildSymbolForSelection(selection, rootSymbol, path, selectionType, null, null, null, expandText);
		}
	}

	public static selectXMLElement(selectionType: SelectionType) {
		const selection = vscode.window.activeTextEditor?.selection;
		if (selection) {
			const result = XsltSymbolProvider.symbolForXMLElement(selectionType, selection.start);
			if (result !== null) {
				XsltSymbolProvider.selectTextWithSymbol(result);
			}
		}
	}

	// the location of the editor's cursor - by default, the active editor's - as a path, e.g. /orders/order[2]/@id
	public static getXPathFromSelection(expandText?: string[], editor = vscode.window.activeTextEditor) {
		if (editor) {
			const selection = editor.selection;
			const rootSymbol = XsltSymbolProvider.getSymbolsForDocument(editor.document.uri)[0];
			if (!rootSymbol) {
				return undefined;
			}
			const newPath = ['/' + rootSymbol.name.split(' ')[0]];
			const result = this.getChildSymbolForSelection(selection, rootSymbol, newPath, SelectionType.Current, null, null, null, expandText);
			const fullPath = newPath.join('');
			return fullPath;
		}
	}

	public static findVariableTypeAtSymbol(targetSymbol: anyDocumentSymbol, variableNames: string[], types: Map<string, string>, mergeNames: string[], uri = vscode.window.activeTextEditor?.document.uri) {
		const rootSymbol = uri ? XsltSymbolProvider.getSymbolsForDocument(uri)[0] : undefined;
		if (targetSymbol && rootSymbol) XsltSymbolProvider.findChildVariableTypeAtSymbol(targetSymbol, rootSymbol, variableNames, types, mergeNames);
	}


	private static findChildVariableTypeAtSymbol(targetSymbol: vscode.DocumentSymbol, parentSymbol: vscode.DocumentSymbol, variableNames: string[], types: Map<string, string>, mergeNames: string[]) {
		for (const childSymbol of parentSymbol.children) {			
			if (childSymbol.range.contains(targetSymbol.range)) {
				XsltSymbolProvider.findChildVariableTypeAtSymbol(targetSymbol, childSymbol, variableNames, types, mergeNames);
				break;
			} else {
				// preceding sibling:
				if (childSymbol.kind === vscode.SymbolKind.Module) {
					const attrs = childSymbol.children[0];
					if (attrs && attrs.kind === vscode.SymbolKind.Array && attrs.name === 'attributes') {
						const nameAttr = attrs.children.find((attr) => attr.name === 'name');
						if (nameAttr) {
							const fixedName = nameAttr.detail.substring(1, nameAttr.detail.length - 1);
							if (variableNames.includes(fixedName)) {
								const typeAttr = attrs.children.find((attr) => attr.name === 'as');
								if (typeAttr) {
									types.set(fixedName, typeAttr.detail.substring(1, typeAttr.detail.length - 1));
								}
							}
						}
					}
				} else if (childSymbol.kind === vscode.SymbolKind.Object) {
					const symbolName = childSymbol.name;
					if (symbolName.startsWith('xsl:merge-source')) {
						const doc = vscode.window.activeTextEditor!.document;
					const attrs = childSymbol.children[0];
						if (attrs && attrs.kind === vscode.SymbolKind.Array && attrs.name === 'attributes') {
							const nameAttr = attrs.children.find((attr) => attr.name === 'name');
							if (nameAttr) {
								const attrValueFull = XSLTCodeActions.getAttrValueFromSymbol(doc, nameAttr);
								mergeNames.push(attrValueFull);
							}
						}
					} else if (symbolName === 'xsl:merge') {
						mergeNames.length = 0;
					}
				}
			}

		}
	}

	private static getChildSymbolForSelection(selection: vscode.Selection, symbol: vscode.DocumentSymbol, path: string[], selectionType: SelectionType, parentSymbol: possDocumentSymbol, precedingSymbol: possDocumentSymbol, nextSymbol: possDocumentSymbol, expandText?: string[]): possDocumentSymbol {
		const selectionPos = new vscode.Position(selection.start.line, selection.start.character + 1);
		const result = symbol.children.find((sym) => sym.range.contains(selectionPos));

		if (result) {
			const resultName = result.name.split(' ')[0];
			let nextSibling = null;
			let precedingSibling = null;
			let firstChild = null;
			let precedingSymbolNames = 1;
			let breakNext = false;
			for (const sibling of symbol.children) {
				if (breakNext) {
					nextSibling = sibling;
					break;
				} if (sibling === result) {
					if (selectionType === SelectionType.Next) {
						breakNext = true;
					} else {
						break;
					}
				} else {
					precedingSibling = sibling;
					const siblingName = sibling.name.split(' ')[0];
					if (siblingName === resultName) {
						precedingSymbolNames++;
					}
				}
			}
			const isAttributesSymbol = symbol.kind === vscode.SymbolKind.Array && symbol.name === 'attributes';
			if (!isAttributesSymbol && expandText) {
				const attributes = symbol.children.find((attr) => attr.kind === vscode.SymbolKind.Array);
				if (attributes) {
					const expandTextAttr = attributes.children.find((attr) => attr.name === 'expand-text' || attr.name === 'xsl:expand-text');
					if (expandTextAttr && expandTextAttr.detail) {
						expandText.push(expandTextAttr.detail);
					}
				}
			}
			if (isAttributesSymbol) {
				path.push('/@' + resultName);
			} else if (!(result.kind === vscode.SymbolKind.Array && result.name === 'attributes')) {
				path.push('/' + resultName + `[${precedingSymbolNames}]`);
			}
			if (isAttributesSymbol && selectionType === SelectionType.Parent) {
				return parentSymbol;
			} else {
				return this.getChildSymbolForSelection(selection, result, path, selectionType, symbol, precedingSibling, nextSibling, expandText);
			}
		} else if (selectionType === SelectionType.Parent) {
			return parentSymbol;
		} else if (selectionType === SelectionType.Previous) {
			return precedingSymbol;
		} else if (selectionType === SelectionType.Next) {
			return nextSymbol;
		} else if (selectionType === SelectionType.FirstChild) {
			const firstChild = symbol.children.length > 0 ? symbol.children[0] : null;
			if (firstChild) {
				if (firstChild.kind === vscode.SymbolKind.Array && firstChild.name === 'attributes') {
					return symbol.children.length > 1 ? symbol.children[1] : null;
				} else {
					return firstChild;
				}
			} else {
				return null;
			}
		} else {
			return symbol;
		}
	}

	public static getCompletionNodeNames(
		allTokens: BaseToken[],
		globalInstructionData: GlobalInstructionData[],
		xsltVariables: VariableData[], 
		xpathVariables: VariableData[], 
		index: number,
		xpathStack: XPathData[], 
		symbols: vscode.DocumentSymbol[],
		eNames: string[],
		aNames: string[]
		) 
		{
		if (this.useSourceFile === UseSource.none) {
			return [eNames, aNames];
		}
		const {cleanedTokens, hasParentAxis, viaVariable} = XsltSymbolProvider.filterPathTokens(allTokens, globalInstructionData, xsltVariables, xpathVariables,index, xpathStack);
		// console.log('pathTokens')
		// console.log(cleanedTokens);
		// a relative path: from the context set by the template, or by the xsl:for-each or xsl:iterate, it's in - if that gives names
		// - or, in the 'Find Nodes' query file, by the expressions a chained one runs on the results of
		const queryContext = XsltSymbolProvider.queryContext;
		if ((XsltSymbolProvider.contextElementStack || queryContext) && XsltSymbolProvider.pathStart(cleanedTokens, allTokens[index]) === 'relative' && !viaVariable) {
			const context = XsltSymbolProvider.contextElementStack ?
				XsltSymbolProvider.contextPathTokens(allTokens, XsltSymbolProvider.contextElementStack, globalInstructionData, xsltVariables, xpathVariables) :
				queryContext!.patterns ? { tokens: [XsltSymbolProvider.descendantToken(), ...queryContext!.tokens], hasParentAxis: queryContext!.hasParentAxis } : queryContext;
			if (context) {
				const inContext = XsltSymbolProvider.getExpectedForXPathLocation(cleanedTokens.concat(context.tokens), symbols, hasParentAxis || context.hasParentAxis);
				if (inContext[0].length > 0 || inContext[1].length > 0) {
					return inContext;
				}
			}
		}
		const result = XsltSymbolProvider.getExpectedForXPathLocation(cleanedTokens, symbols, hasParentAxis);
		const [elementNames, attrNames] = result;
		// console.log('elementNames');
		// console.log(elementNames);
		// console.log('attrtNames');
		// console.log(attrNames);
		return result;
	}

	// the elements above the cursor, set by the completions: for the context of a relative path
	public static contextElementStack: ElementData[] | undefined;

	// 'Find Nodes with XPath': the context path of an expression of the query file indented under others, which it runs
	// on the results of (see chainContextTokens) - set only while its completions are worked out
	public static queryContext: { tokens: TokenWithUnion[]; hasParentAxis: boolean; patterns: boolean } | undefined;

	private static descendantToken(): BaseToken {
		return { line: 1, startCharacter: 0, length: 2, value: '//', tokenType: TokenLevelState.operator, charType: CharLevelState.dSep };
	}

	// the context path of a chain of the query file's expressions, as their tokens - outermost first, without the one at
	// the cursor - in the order of filterPathTokens, as contextPathTokens gives an instruction's. An XPath expression's
	// results are the next one's context; an XSLT pattern's are where the next one matches, at any depth - so patterns
	// are joined by '//'. Undefined unless each one that's needed is a simple path
	public static chainContextTokens(chain: BaseToken[][], globalInstructionData: GlobalInstructionData[], patterns: boolean) {
		let result: TokenWithUnion[] = [];
		let hasParentAxis = false;
		for (let i = chain.length - 1; i >= 0; i--) {
			const tokens = chain[i];
			if (tokens.length === 0 || !XsltSymbolProvider.isSimplePath(tokens, { start: 0, end: tokens.length - 1, isPattern: patterns })) {
				return undefined;
			}
			const path = XsltSymbolProvider.filterPathTokens(tokens, globalInstructionData, [], [], tokens.length - 1, []);
			const start = XsltSymbolProvider.pathStart(path.cleanedTokens, tokens[tokens.length - 1]);
			if (start === 'unknown' || path.viaVariable) {
				return undefined;
			}
			if (patterns && result.length > 0) {
				result.push(XsltSymbolProvider.descendantToken());
			}
			result = result.concat(path.cleanedTokens);
			hasParentAxis = hasParentAxis || path.hasParentAxis;
			if (start === 'absolute') {
				break;
			}
		}
		return { tokens: result, hasParentAxis, patterns };
	}

	// elements whose content, or whose xsl:sort, has a context other than that of the instruction above it - or none
	private static readonly contextBreakers = ['xsl:for-each-group', 'xsl:analyze-string', 'xsl:matching-substring', 'xsl:non-matching-substring', 'xsl:merge',
		'xsl:merge-source', 'xsl:merge-action', 'xsl:accumulator-rule', 'xsl:key', 'xsl:function', 'xsl:copy', 'xsl:source-document', 'xsl:on-completion',
		'xsl:apply-templates', 'xsl:perform-sort', 'xsl:template'];

	// where a path, as its tokens from filterPathTokens - the last is its first step, begins: 'absolute' for / or //, 'relative' to the
	// context, or 'unknown' - a variable that isn't resolved. last: the token at the end of the path, for when it has no steps
	private static pathStart(cleanedTokens: BaseToken[], last: BaseToken | undefined): 'absolute' | 'relative' | 'unknown' {
		const first = cleanedTokens.length > 0 ? cleanedTokens[cleanedTokens.length - 1] : last;
		if (!first) {
			return 'relative';
		}
		if (first.tokenType === TokenLevelState.variable) {
			return 'unknown';
		}
		return first.value === '/' || first.value === '//' ? 'absolute' : 'relative';
	}

	// a path of steps, with predicates, e.g. a/b[c = 1]/@d or $v/e - not a union, a function call or any other expression
	private static isSimplePath(tokens: BaseToken[], range: ContextRange) {
		let depth = 0;
		for (let i = range.start; i <= range.end; i++) {
			const token = tokens[i];
			const type = <TokenLevelState>token.tokenType;
			const char = <CharLevelState>token.charType;
			if (type === TokenLevelState.operator && char === CharLevelState.lPr) {
				depth++;
			} else if (type === TokenLevelState.operator && char === CharLevelState.rPr) {
				depth--;
			} else if (depth === 0) {
				const isStep = type === TokenLevelState.nodeNameTest || type === TokenLevelState.attributeNameTest || type === TokenLevelState.axisName ||
					type === TokenLevelState.nodeType || type === TokenLevelState.variable;
				const isSeparator = type === TokenLevelState.operator && ((char === CharLevelState.sep && token.value === '/') ||
					(char === CharLevelState.dSep && ['//', '::', '()'].includes(token.value)));
				if (!isStep && !isSeparator) {
					return false;
				}
			}
		}
		return depth === 0;
	}

	// the path to the context node set by the elements above the cursor, in the order of filterPathTokens - the template's match, and
	// the select of each xsl:for-each and xsl:iterate within it, unless one of them is a absolute path: undefined if that's not known
	private static contextPathTokens(tokens: BaseToken[], stack: ElementData[], globalInstructionData: GlobalInstructionData[], xsltVariables: VariableData[], xpathVariables: VariableData[]) {
		let result: TokenWithUnion[] = [];
		let hasParentAxis = false;
		for (let i = stack.length - 1; i >= 0; i--) {
			const element = stack[i];
			const range = element.contextRange;
			if (!range) {
				if (XsltSymbolProvider.contextBreakers.includes(element.symbolName)) {
					return undefined;
				}
				continue;
			}
			if (!XsltSymbolProvider.isSimplePath(tokens, range)) {
				return undefined;
			}
			const path = XsltSymbolProvider.filterPathTokens(tokens, globalInstructionData, xsltVariables, xpathVariables, range.end, []);
			const start = XsltSymbolProvider.pathStart(path.cleanedTokens, tokens[range.end]);
			if (start === 'unknown' || (start === 'relative' && path.viaVariable)) {
				return undefined;
			}
			result = result.concat(path.cleanedTokens);
			hasParentAxis = hasParentAxis || path.hasParentAxis;
			// a pattern, or an absolute path, is where the context begins - else it's relative to that of the element above
			if (range.isPattern || start === 'absolute') {
				return { tokens: result, hasParentAxis };
			}
		}
		return undefined;
	}

	public static filterPathTokens(tokens: BaseToken[], globalInstructionData: GlobalInstructionData[], xsltVariables: VariableData[], xpathVariables: VariableData[], position: number, xpathStack: XPathData[]) {
		let cleanedTokens: TokenWithUnion[] = [];
		const bracketTokens: BaseToken[] = [];
		let saveToken = false;
		let nesting = 0;
		let exitLoop = false;
		let finalSlashToken: BaseToken|undefined;
		let xpathStacksChecked = 0;
		let lastTokenWasSlash = false;
		let lastTokenWasSlash2 = false;
		let hasParentAxis = false;
		let foundVariableToken = false;
		let viaVariable = false;
		let isNextBracketUnion = false;
		let collectBracketTokens = false;

		// track backwards to get all tokens in path
		for (let i = position; i > -1; i--) {
			const token: TokenWithUnion = tokens[i];
			const isXSLToken = token.tokenType >= XsltTokenCompletions.xsltStartTokenNumber;
			let xpathCharType = <CharLevelState>token.charType;
			let xpathTokenType = <TokenLevelState>token.tokenType;
			if (nesting > 0) {
				if (xpathTokenType === TokenLevelState.operator && xpathCharType === CharLevelState.lPr) {
					nesting--;
				}
			} else if (collectBracketTokens) {
				// test to see if: (element1|element2)
				switch (xpathTokenType) {
					case TokenLevelState.operator:
						switch (xpathCharType) {
							case CharLevelState.lB:
								// TODO: handle case of: /countries/(sibling|sibling2)
								cleanedTokens = cleanedTokens.concat(...bracketTokens);
								// saveToken = true;
								// temp fix to terminate when finding (...)/country
								bracketTokens.length = 0;
								isNextBracketUnion = false;
								collectBracketTokens = false;
								break;
							case CharLevelState.sep:
								exitLoop = (token.value !== '|' && token.value !== ',');
								isNextBracketUnion = !exitLoop;
								break;
							case CharLevelState.rPr:
								nesting++;
								break;
							default:
								exitLoop = true;
						}
						break;
					case TokenLevelState.nodeNameTest:
						if (isNextBracketUnion) {
							token.union = true;
						}
						bracketTokens.push(token);
						break;
					default:
						exitLoop = true;
						break;
				}
			} else {
				switch (xpathTokenType) {
					case TokenLevelState.operator:
						switch (xpathCharType) {
							case CharLevelState.rPr:
								nesting++;
								break;
							case CharLevelState.rB:
								collectBracketTokens = true;
								break;
							case CharLevelState.dSep:
								exitLoop = (token.value !== '//' && token.value !== '::' && token.value !== '()');
								saveToken = token.value === '//';
								break;
							case CharLevelState.sep:
								// keep '/' char if it's the last part of the reversed path meaning we're on an absolute path
								exitLoop = token.value !== '/';
								if (!exitLoop && i === 0) {
									cleanedTokens.push(token);
								} 
								if (!exitLoop) {
									finalSlashToken = token;
									lastTokenWasSlash = true;
								}
								break;
							case CharLevelState.lPr:
							case CharLevelState.lB:
								xpathStacksChecked++;
								break;
							default:
								exitLoop = true;
								break;
						}
						break;
					case TokenLevelState.nodeNameTest:
					case TokenLevelState.attributeNameTest:
						saveToken = true;
						break;
					case TokenLevelState.axisName:
						saveToken = token.value !== 'child';
						if (!hasParentAxis) {
							hasParentAxis = ['parent', 'ancestor', 'ancestor-or-self', 'following-sibling', 'preceding-sibling', 'following-sibling-or-self', 'preceding-sibling-or-self'].indexOf(token.value) !== -1;
						}
						break;
					case TokenLevelState.nodeType:
						saveToken = ['*', '..','node','element','item'].indexOf(token.value) !== -1;
						if (!hasParentAxis) {
							hasParentAxis = token.value === '..';
						}
						// TODO: for '..' case, we can just pop cleanedTokens and not save?
						exitLoop = !(saveToken || token.value === '.');
						break;
					case TokenLevelState.variable:
						// e.g. $dev/body
						foundVariableToken = true;
						let xpv = xpathVariables.find(v => v.token.value === token.value);
						if (!xpv) {
							const tv = token.value.substring(1);
							xpv = xsltVariables.find(v => v.name === tv);
						}
						if (!xpv) {
							const tv = token.value.substring(1);
							const gd = globalInstructionData.find(d => d.type === GlobalInstructionType.Variable && d.name === tv);
							if (gd?.idNumber) {
								xpv = { index: gd.idNumber, token: gd.token, name: gd.name };
							}
						}
						if (xpv) {
							viaVariable = true;
							const lastTokenIndex = XsltSymbolProvider.fetchXPathVariableTokens(tokens, xpv);
							// recursive call:
							if (position === lastTokenIndex) {
								foundVariableToken = false;
								cleanedTokens.push(token);
								exitLoop = true;
							} else {
								const result: Cleaned = XsltSymbolProvider.filterPathTokens(tokens, globalInstructionData, xsltVariables, xpathVariables, lastTokenIndex, xpathStack );
								// console.log('xpv', xpv);
								// console.log('lastTokenIndex', lastTokenIndex, tokens[lastTokenIndex]);
								// console.log('filteredVarTokens', result.cleanedTokens);
								if (!hasParentAxis) {
									hasParentAxis = result.hasParentAxis;
								}
								cleanedTokens = cleanedTokens.concat(result.cleanedTokens);
							}
						} else {
							// add the $dev token
							const varFromExtXPath = XsltTokenCompletions.extXPathVariables.get(token.value.substring(1));
							if (varFromExtXPath) {
								const xpLexer = new XPathLexer();
								const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
								const extTokens = xpLexer.analyse(varFromExtXPath, ExitCondition.None, lexPosition);
								const result: Cleaned = XsltSymbolProvider.filterPathTokens(extTokens, globalInstructionData, xsltVariables, xpathVariables, extTokens.length - 1, [] );
								if (!hasParentAxis) {
									hasParentAxis = result.hasParentAxis;
								}
								cleanedTokens = cleanedTokens.concat(result.cleanedTokens);
							} else {
								cleanedTokens.push(token);
								exitLoop = true;
							}
						}
					default:
						exitLoop = true;
						break;
				}
			}
			if (foundVariableToken) {
				// $var gives context so don't check if we're in a predicate
				break;
			} else if (exitLoop) {
				// check to see if we're still within a predicate: el1[el2 and el3]
				exitLoop = false;
				let predicateStart = -1;

				const xpathStackEnd = xpathStack.length - (xpathStacksChecked + 1);
				for (let x = xpathStackEnd; x > -1; x--) {
					xpathStacksChecked++;
					const item = xpathStack[x];
					if ((item.token.charType === CharLevelState.lPr || item.token.charType === CharLevelState.lB) && item.tokenIndex) {
						predicateStart = item.tokenIndex;
						break;
					}
				}
				if (predicateStart === -1) {
					if (lastTokenWasSlash2 && finalSlashToken) {
						cleanedTokens.push(finalSlashToken);
					}
					break;
				} else {
					// warning: changes the loop counter which will be decremented next!!
					i = predicateStart;
				}
			} else if (nesting === 0 && saveToken && bracketTokens.length === 0) {
				cleanedTokens.push(token);
			}
			lastTokenWasSlash2 = lastTokenWasSlash;
			lastTokenWasSlash = false;
			saveToken = false;
		}
		return {cleanedTokens, hasParentAxis, viaVariable};
	}

	static fetchXPathVariableTokens(tokens: BaseToken[], xpv: VariableData) {
		let result = -1;
		let nesting = 0;
		let exitForLoop = false;
		let onXsltTokensAtStart = false;

		// For xsl:variable/xsl:param declarations, selectExprStartIndex is captured directly
		// while scanning the element's attributes and points at the true start of the select
		// attribute's expression, regardless of what other attributes (e.g. as=) intervene
		// between name= and select=. XPath-level let/for/anonymous-function range-variable
		// bindings don't set this field, so they keep using the fixed +2 offset (xpv.index
		// there points at the $var token itself, and +2 skips exactly one keyword - ':=' or 'in').
		const startPosiiton = xpv.selectExprStartIndex !== undefined ? xpv.selectExprStartIndex : xpv.index + 2;

		for (let index = startPosiiton; index < tokens.length; index++) {
			const token = tokens[index];

			const isXSLToken = token.tokenType >= XsltTokenCompletions.xsltStartTokenNumber;
			if (isXSLToken) {
				if (index === startPosiiton) {
					onXsltTokensAtStart = true;
				}
				if (onXsltTokensAtStart) {
					result++;
					continue;
				} else {
					break;
				}
			} else {
				onXsltTokensAtStart = false;
			}

			let xpathCharType = <CharLevelState>token.charType;
			let xpathTokenType = <TokenLevelState>token.tokenType;
			switch (xpathTokenType) {
				case TokenLevelState.operator:
					if (xpathCharType === CharLevelState.lPr) {
						nesting++;
					} else if (xpathCharType === CharLevelState.rPr) {
						nesting--;
					} else if (nesting === 0 && xpathCharType === CharLevelState.sep && token.value === ',') {
						exitForLoop = true;
					}				
					break;
				case TokenLevelState.complexExpression:
					if (nesting === 0) {
						exitForLoop = true;
					}
					break;
				default:
					break;
			}
			if (exitForLoop) {
				break;
			} else {
				result++;
			}
		}

		return result + startPosiiton;
	}

	public static getExpectedForXPathLocation(tokens: TokenWithUnion[], symbols: vscode.DocumentSymbol[], hasParentAxis: boolean) {		
		if (symbols.length === 0) {
			return [[], []];
		}	

		if (tokens.length === 0) {
			const token: BaseToken = {
				line: 1,
				startCharacter: 0,
				length: 1,
				value: '//',
				tokenType: TokenLevelState.operator,
				charType: CharLevelState.dSep
			};
			tokens.push(token);
		} else {
			const tv = tokens[tokens.length - 1].value;
			if (!(tv === '/' || tv === '//')) {
				const token: BaseToken = {
					line: 1,
					startCharacter: 0,
					length: 1,
					value: '//',
					tokenType: TokenLevelState.operator,
					charType: CharLevelState.dSep
				};
				tokens.push(token);
			}
		}	
		const lastTokenIndex = tokens.length - 1;	
		// start with root element symbol:
		let currentSymbols: SymbolWithParent[] = [];
		let isDocumentNode = false;
		let nextAxis = AxisType.Child;
		let isPathStart = true;
		let isPathEnd = false;
		let unionElementNames: string[] = [];

		// track backwards to get all tokens in path
		for (let i = lastTokenIndex; i > -1; i--) {
			const token = tokens[i];
			const tv = token.value;
			let xpathCharType = <CharLevelState>token.charType;
			let xpathTokenType = <TokenLevelState>token.tokenType;
			let currentAxis = nextAxis;
			isPathEnd = i === 0;
			nextAxis = AxisType.Child;
			let nextSymbols: SymbolWithParent[] = [];
			let descendantAttrNames: string[] = [];

			switch (xpathTokenType) {
				case TokenLevelState.operator:
					switch (xpathCharType) {
						case CharLevelState.sep:
							if (isPathStart) {
								isDocumentNode = token.value === '/';
								nextSymbols = [symbols[0]];
							}
							break;
						case CharLevelState.dSep:
							if (token.value === '//') {
								// need to just hold and wait for next token
								// 1. //*
								// 2. //element
								nextSymbols = isPathStart? [symbols[0]] : currentSymbols;
								const descendantOrSelf = isPathStart;
								const {outSymbols, attrNameArray} = XsltSymbolProvider.getDescendantSymbols(nextSymbols, descendantOrSelf, hasParentAxis);
								nextSymbols = outSymbols;
								descendantAttrNames = attrNameArray;
								nextAxis = AxisType.Descendant;
							}
					}
					break;
				case TokenLevelState.nodeNameTest:
					if (isDocumentNode) {
						isDocumentNode = false;
						// starting point: assume root element - or for an XSpec file, any root of its test data
						if (XSpecNodeNames.isRoot(currentSymbols[0])) {
							nextSymbols = currentSymbols[0].children.filter((child) => child.kind !== vscode.SymbolKind.Array && xpathNameMatchesSymbol(token.value, child.name));
						} else if (xpathNameMatchesSymbol(token.value, currentSymbols[0].name)) {
							nextSymbols = currentSymbols;
						}
					} else if (token.union) {
						unionElementNames.push(token.value);
						nextSymbols = currentSymbols;
					} else if (currentAxis !== AxisType.Child && currentAxis !== AxisType.Parent ) {
						nextSymbols = currentSymbols.filter(current => xpathNameMatchesSymbol(token.value, current.name));
					} else {
						unionElementNames.push(token.value);
						for (let i = 0; i < currentSymbols.length; i++) {
							const symbol = currentSymbols[i];
							if (hasParentAxis) {
								symbol.children.forEach((child: SymbolWithParent) => {
									if (child.kind !== vscode.SymbolKind.Array && xpathNamesMatcheSymbol(unionElementNames, child.name)) {
										if (!child.parent) {
											child.parent = symbol;
										}
										nextSymbols.push(child);
									}
								});
							} else {
								const next = symbol.children.filter(child => child.kind !== vscode.SymbolKind.Array && xpathNamesMatcheSymbol(unionElementNames, child.name));
								nextSymbols = nextSymbols.concat(next);
							}
						}
						unionElementNames.length = 0;
					}
					break;
				case TokenLevelState.attributeNameTest:
					const attrTokenValue = token.value.substring(1);
					currentSymbols.forEach(symbol => {
						const attrContainer = symbol.children.length > 0? symbol.children[0] : undefined;
						if (attrContainer && attrContainer.kind === vscode.SymbolKind.Array) {
							const attributes = attrContainer.children;
							attributes.forEach((attr: SymbolWithParent) => {
								if (attr.name === attrTokenValue) {
									attr.isAttr = true;
									if (hasParentAxis) {
										attr.parent = symbol;
									}
									nextSymbols.push(attr);
								}
							});
						} 
					});
					// leave axisType as child
					break;
				case TokenLevelState.axisName:
					switch (token.value) {
						case 'self':
							nextAxis = AxisType.Self;
							nextSymbols = currentSymbols;
							break;
						case 'descendant-or-self':
						case 'descendant':
							nextSymbols = isPathStart ? [symbols[0]] : currentSymbols;
							nextAxis = AxisType.Descendant;
							if (token.value === 'descendant-or-self') {
								nextAxis = AxisType.DescendantOrSelf;
							}
							const { outSymbols, attrNameArray } = XsltSymbolProvider.getDescendantSymbols(nextSymbols, nextAxis === AxisType.DescendantOrSelf, hasParentAxis);
							nextSymbols = outSymbols;
							descendantAttrNames = attrNameArray;
							break;
						case 'attribute':
							currentSymbols.forEach(symbol => {
								const attrContainer = symbol.children.length > 0? symbol.children[0] : undefined;
								if (attrContainer && attrContainer.kind === vscode.SymbolKind.Array) {
									const attributes = attrContainer.children;
									attributes.forEach((attr: SymbolWithParent) => {
										attr.isAttr = true;
										if (hasParentAxis) {
											attr.parent = symbol;
										}
										nextSymbols.push(attr);
									});
								} 
							});
							nextAxis = AxisType.Attribute;
							break;
						case 'parent':
							currentSymbols.forEach(symbol => { if (symbol.parent) nextSymbols.push(symbol.parent); });
							nextAxis = AxisType.ParentKeep;
							break;
						case 'following-sibling':
						case 'following-sibling-or-self':
						case 'preceding-sibling':
						case 'preceding-sibling-or-self': {
							// include all following or preceding siblings - and, for the XPath 4.0 '-or-self' axes, the node itself
							const isFollowing = token.value.startsWith('following');
							const includeSelfNode = token.value.endsWith('-or-self');
							currentSymbols.forEach(symbol => {
								if (includeSelfNode) {
									nextSymbols.push(symbol);
								}
								const sParent = symbol.parent;
								if (sParent) {
									const pos = symbol.range.start;
									sParent.children.forEach((c: SymbolWithParent) => {
										if (c.kind !== vscode.SymbolKind.Array && (
											(isFollowing && c.range.start.isAfter(pos) ||
											(!isFollowing && c.range.start.isBefore(pos))
											)
										)) {
											if (hasParentAxis && !c.parent) {
												c.parent = sParent;
											}
											nextSymbols.push(c);
										}
									});
								} 
							});
							nextAxis = isFollowing ? AxisType.FollowingSibling : AxisType.PrecedingSibling;
							break;
						}
						case 'ancestor-or-self':
							nextAxis = AxisType.AncestorOrSelf;
						case 'ancestor':
							const includeSelf = nextAxis === AxisType.AncestorOrSelf;
							currentSymbols.forEach(symbol => {
								let s: SymbolWithParent | undefined = symbol;
								if (includeSelf) {
									nextSymbols.push(s);
								}
								while (s) {
									s = s.parent;
									if (s) {
										nextSymbols.push(s);
									}
								}
							});
							if (!includeSelf) {
								nextAxis = AxisType.Ancestor;
							}
							break;
					}
					break;
				case TokenLevelState.nodeType:
					if (isPathStart) {
						// TODO: start with all descendants?
						currentSymbols = [symbols[0]];
					}
					if (['*','node','element','item'].indexOf(token.value) !== -1) {
						if (isDocumentNode) {
							isDocumentNode = false;
							nextSymbols = XSpecNodeNames.isRoot(currentSymbols[0]) ? currentSymbols[0].children.filter((child) => child.kind !== vscode.SymbolKind.Array) : currentSymbols;
						} else if (currentAxis !== AxisType.Child && currentAxis !== AxisType.Parent) {
							nextSymbols = currentSymbols;
						} else {
							currentSymbols.forEach(symbol => {
								if (hasParentAxis) {
									symbol.children.forEach((child: SymbolWithParent) => {
										if (child.kind !== vscode.SymbolKind.Array) {
											if (!child.parent) {
												child.parent = symbol;
											}
											nextSymbols.push(child);
										}
									});
								} else {
									const elementChildren = symbol.children.filter(child => child.kind !== vscode.SymbolKind.Array);
									nextSymbols = nextSymbols.concat(elementChildren);
								}
							});
						}
					} else if (token.value === '..') {
						currentSymbols.forEach(symbol => {if (symbol.parent) nextSymbols.push(symbol.parent);});
						nextAxis = AxisType.Parent;
					}
					break;
				case TokenLevelState.variable:
					// can only happen at start of path - assume all descendant-or-self
					const descendantOrSelf = true;
					nextSymbols = [symbols[0]];
					const { outSymbols, attrNameArray } = XsltSymbolProvider.getDescendantSymbols(nextSymbols, descendantOrSelf, hasParentAxis);
					nextSymbols = outSymbols;
					descendantAttrNames = attrNameArray;
					nextAxis = AxisType.DescendantOrSelf;
					isDocumentNode = false;
					break;
				case TokenLevelState.operator:
					break;
			}

			currentSymbols = nextSymbols;
			isPathStart = false;

			if (i === 0) {
				let elementNames = new Set<string>();
				let attrNames = new Set<string>();

				if (isDocumentNode && XSpecNodeNames.isRoot(currentSymbols[0])) {
					// an XSpec file's test data: the root of each part of it
					currentSymbols[0].children.forEach((child) => {
						if (child.kind !== vscode.SymbolKind.Array) {
							elementNames.add(child.name);
						}
					});
				} else if (isDocumentNode) {
					elementNames.add(currentSymbols[0].name);
				} else if (nextAxis === AxisType.Attribute) {
					currentSymbols.forEach(current => {
						if (current.isAttr) {
							attrNames.add(current.name);
						}});
				} else if (nextAxis !== AxisType.Child && nextAxis !== AxisType.Parent) {
					currentSymbols.forEach(current => {
						if (current.isAttr) {
							attrNames.add(current.name);
						} else if (!XSpecNodeNames.isRoot(current)) {
							elementNames.add(current.name);
						}
					});
				} else {
					for (let x = 0; x < currentSymbols.length; x++) {
						const curentSymbol = currentSymbols[x];
						curentSymbol.children.forEach(child => {
							if (child.kind === vscode.SymbolKind.Array && child.name === 'attributes') {
								child.children.forEach(child => attrNames.add('@' + child.name));
							} else {
								elementNames.add(child.name);
							}
						});
					}
				}
				const attrNameArray = (nextAxis === AxisType.Descendant || nextAxis === AxisType.DescendantOrSelf)
				? descendantAttrNames : [...attrNames];
				return [[...elementNames], attrNameArray];
			} // end if (i == 0)

		}

		return [[], []];

		function xpathNameMatchesSymbol(xpathName: string, symbolName: string) {
			let matches: boolean;
			if (xpathName.startsWith('*:')) {
				let symName = symbolName;
				const colonPos = symName.indexOf(':');
				symName = (colonPos > -1) ? symName.substring(colonPos + 1) : symName;
				matches = symName === xpathName.substring(2);
			} else {
				matches = symbolName === xpathName;
			}
			return matches;
		}

		function xpathNamesMatcheSymbol(xpathNames: string[], symbolName: string) {
			return !!xpathNames.find(v => xpathNameMatchesSymbol(v, symbolName));
		}
	}


	private static getDescendantSymbols(currentSymbols: vscode.DocumentSymbol[], descendantOrSelf: boolean, hasParentAxis: boolean, nodeName?: string) {
		let newSymbols: vscode.DocumentSymbol[] = [];
		let parentSymbols: vscode.DocumentSymbol[] = [];
		const isNameTest = nodeName !== undefined;
		let outSymbols:vscode.DocumentSymbol[] = descendantOrSelf? [...currentSymbols] : [];
		let attrNames = new Set<string>();

		do {
			// recursive descent to get all descendants
			currentSymbols.forEach(symbol => {
				symbol.children.forEach((child: SymbolWithParent)  => {
					if (child.kind === vscode.SymbolKind.Array) {
						child.children.forEach((attr: SymbolWithParent) => {
							attrNames.add('@' + attr.name);
							attr.isAttr = true;
							if (hasParentAxis){
								attr.parent = symbol;
							}
						});
					} else {
						if (hasParentAxis){
							child.parent = symbol;
						}
						outSymbols.push(child);
					}
				});
			});
			newSymbols = newSymbols.concat(outSymbols);
			currentSymbols = outSymbols;
			outSymbols = [];
		} while (currentSymbols.length > 0);
		if (isNameTest) {
			outSymbols = newSymbols.filter(symbol => symbol.name === nodeName);
		} else {
			outSymbols = newSymbols;
		}
		const attrNameArray = [...attrNames];
		return {outSymbols, attrNameArray};
	}

	public static getSymbolFromXPathLocator(rawText: string, symbols: vscode.DocumentSymbol[]) {
		const text = rawText.startsWith('/') ? rawText.substring(1) : '';
		const pathParts = text.split('/');

		if (symbols.length === 0) {
			return;
		}

		let currentSymbol: vscode.DocumentSymbol | undefined = symbols[0];

		pathParts.forEach((item, i) => {
			const isLastItem = i === pathParts.length - 1;
			if (currentSymbol === undefined) {
				// can't yet handle attribute-test: /element/@attribute
				return;
			} else if (isLastItem && item.startsWith('@') && currentSymbol.children.length > 0) {
				const attrName = item.substring(1);
				const attributesSymbol: vscode.DocumentSymbol | undefined = undefined;
				const firstChild = currentSymbol.children[0];
				if (firstChild.kind === vscode.SymbolKind.Array && firstChild.name === 'attributes') {
					currentSymbol = firstChild.children.find(symbol => symbol.name === attrName);
				} else {
					currentSymbol = undefined;
				}
				return;
			}
			const pos = item.indexOf('[');
			let pathName: string = '';
			// only want one result;
			let pathIndex = 1;
			if (pos === -1) {
				pathName = item;
			} else {
				const predicateString = item.substring(pos + 1, item.length - 1);
				const predicateNum = Number(predicateString);
				pathIndex = -1;
				if (!Number.isNaN(predicateNum)) {
					pathIndex = predicateNum;
				}
				pathName = item.substr(0, pos);
			}

			if (i === 0) {
				const spacePos = currentSymbol.name.indexOf(' ');
				const symbolName = spacePos === -1 ? currentSymbol.name : currentSymbol.name.substring(0, spacePos);
				currentSymbol = symbolName === pathName && pathIndex === 1 ? currentSymbol : undefined;
			} else {
				let nameCount = 0;
				currentSymbol = currentSymbol.children.find((symbol) => {
					const spacePos = symbol.name.indexOf(' ');
					const symbolName = spacePos === -1 ? symbol.name : symbol.name.substring(0, spacePos);
					if (symbolName === pathName) {
						nameCount++;
						return pathIndex === nameCount;
					} else {
						return false;
					}
				});
			}
		});
		return currentSymbol;
	}

	// the declarations imported, with the components of the packages that the stylesheet's modules use - the document
	// (text and globalInstructionData) and those it imports or includes (see PackageScope)
	// - and the document's declarations in xsl:override, which replace those of the package
	public static withPackageComponents(document: vscode.TextDocument, globalInstructionData: GlobalInstructionData[], importedGlobals: GlobalInstructionData[], xsltPackages: XsltPackage[]): GlobalInstructionData[] {
		const { all, documentOverrides } = PackageScope.usePackagesOf(document.getText(), globalInstructionData, importedGlobals);
		if (all.length === 0) {
			return importedGlobals;
		}
		// each with the component it overrides, e.g. for its documentation in hover help
		const targets = documentOverrides.length > 0 ? PackageScope.overrideTargets(document.getText()) : [];
		const overrides: OverridingDeclaration[] = documentOverrides.map((declaration) => ({
			...declaration, href: document.fileName,
			overridden: targets.find((t) => t.override.token.line === declaration.token.line && t.override.token.startCharacter === declaration.token.startCharacter)?.original
		}));
		return importedGlobals.concat(overrides, PackageScope.components(all, xsltPackages, PackageScope.workspaceFolder()));
	}

	// the document's diagnostics, with the problems with its xsl:use-package elements, e.g. an xsl:accept of a component
	// the package doesn't have - and for an xsl:package, its modes that aren't declared (importedGlobals have the
	// document's prefixes). A reference to an abstract component that isn't overridden, which isn't found, is reported
	// as that, with a fix to override it - the fixes are kept in PackageScope.fixes
	public static packageDiagnostics(document: vscode.TextDocument, globalInstructionData: GlobalInstructionData[], prefixBindings: Map<string, string> | undefined, xsltPackages: XsltPackage[], importedGlobals: GlobalInstructionData[], diagnostics: vscode.Diagnostic[]): vscode.Diagnostic[] {
		const text = document.getText();
		const fixes = new Map<string, PackageFix[]>();
		PackageScope.fixes.set(document.uri.toString(), fixes);
		const withFixes = (diagnostic: vscode.Diagnostic, problemFixes: PackageFix[], code = DiagnosticCode.packageProblem) => {
			if (problemFixes.length > 0) {
				diagnostic.code = code;
				fixes.set(XsltTokenDiagnostics.recordFixKey(diagnostic.range, diagnostic.message), problemFixes);
			}
			return diagnostic;
		};
		const result = diagnostics.concat(PackageScope.modeProblems(text, prefixBindings, importedGlobals).map((problem) =>
			withFixes(new vscode.Diagnostic(new vscode.Range(document.positionAt(problem.offset), document.positionAt(problem.offset + problem.length)), problem.message, vscode.DiagnosticSeverity.Error), problem.fixes)));
		const { documentUsePackages, documentBindings, all } = PackageScope.usePackagesOf(text, globalInstructionData, importedGlobals);
		const bindings = prefixBindings ?? documentBindings;
		const workspace = PackageScope.workspaceFolder();
		// a reference to a private component of a package the module can use - its own xsl:use-package, or that of the
		// stylesheet that imports or includes it: not found, as it isn't visible - e.g. once its visibility is narrowed
		const privates = all.length > 0 ? PackageScope.privatesOf(all, bindings, xsltPackages, workspace) : [];
		const withPrivates = (diagnostic: vscode.Diagnostic) => {
			const hidden = privates.find((p) => XsltSymbolProvider.isReferenceTo(diagnostic.message, p));
			if (!hidden) {
				return diagnostic;
			}
			const label = hidden.kind === 'function' ? `${hidden.name}#${hidden.arity}` : hidden.kind === 'variable' ? '$' + hidden.name : hidden.name;
			const message = `The ${hidden.kind === 'attribute-set' ? 'attribute set' : hidden.kind} ${label} is private in package '${hidden.packageName}', so it can't be used here - it must be public in the package`;
			return withFixes(new vscode.Diagnostic(diagnostic.range, message, vscode.DiagnosticSeverity.Error), hidden.fix ? [hidden.fix] : []);
		};
		if (documentUsePackages.length === 0) {
			return privates.length > 0 ? result.map(withPrivates) : result;
		}
		// XTSE3008: in a module that's imported - directly, or through xsl:include - as Saxon reports it
		const importer = document.uri.scheme === 'file' && ImportIndex.isEnabled() && ImportIndex.instance.built ? XsltSymbolProvider.importerOf(document.fileName) : undefined;
		if (importer) {
			documentUsePackages.forEach((usePackage) => {
				const range = XsltTokenDiagnostics.elementNameRange(text, usePackage.token);
				if (range) {
					result.push(new vscode.Diagnostic(range, `XTSE3008: xsl:use-package can't be in an imported module - ${path.basename(importer)} imports this one${XsltSymbolProvider.importerOf(document.fileName, new Set(), true) ? '' : ', through xsl:include'}: it belongs in the top-level stylesheet`, vscode.DiagnosticSeverity.Error));
				}
			});
		}
		const abstracts = PackageScope.abstractsOf(text, documentUsePackages, bindings, xsltPackages, workspace);
		const declarations = globalInstructionData.filter((g) => PackageScope.componentKind(g.type) !== undefined);
		return result.map((diagnostic) => {
			const abstract = abstracts.find((a) => XsltSymbolProvider.isReferenceTo(diagnostic.message, a));
			if (!abstract) {
				return withPrivates(diagnostic);
			}
			const label = abstract.kind === 'function' ? `${abstract.name}#${abstract.arity}` : abstract.kind === 'variable' ? '$' + abstract.name : abstract.name;
			const message = `The abstract ${abstract.kind === 'attribute-set' ? 'attribute set' : abstract.kind} ${label} of package '${abstract.packageName}' isn't overridden, so it can't be used here - override it in the xsl:use-package`;
			return withFixes(new vscode.Diagnostic(diagnostic.range, message, vscode.DiagnosticSeverity.Error), [abstract.fix], DiagnosticCode.abstractNotOverridden);
		}).concat(PackageScope.problems(text, documentUsePackages, declarations, bindings, xsltPackages, workspace).map((problem) => {
			const token = problem.token;
			// a problem with the xsl:use-package as a whole is on its element name, not its name attribute, a link
			const range = (problem.onElement ? XsltTokenDiagnostics.elementNameRange(text, token) : undefined) ??
				new vscode.Range(token.line, token.startCharacter, token.line, token.startCharacter + token.length);
			const diagnostic = new vscode.Diagnostic(range, problem.message, problem.isWarning ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
			return withFixes(diagnostic, problem.fixes ?? [], problem.isWarning ? DiagnosticCode.abstractNotOverridden : DiagnosticCode.packageProblem);
		}));
	}

	// the module that imports the module, directly - or that imports a module including it - undefined if there's none.
	// With directly, only a module that imports it
	private static importerOf(file: string, visited = new Set<string>(), directly = false): string | undefined {
		for (const importer of ImportIndex.instance.importersOf(file)) {
			const reference = ImportIndex.instance.referencesOf(importer).find((r) => path.normalize(r.path) === path.normalize(file));
			if (reference && !reference.isInclude) {
				return importer;
			}
			if (!directly && reference?.isInclude && !visited.has(importer)) {
				visited.add(importer);
				const indirect = XsltSymbolProvider.importerOf(importer, visited);
				if (indirect) {
					return indirect;
				}
			}
		}
		return undefined;
	}

	// whether a diagnostic's message is for a reference to the component that isn't found
	private static isReferenceTo(message: string, component: { kind: string, name: string, arity?: number }) {
		const match = (pattern: RegExp) => pattern.exec(message);
		switch (component.kind) {
			case 'function': {
				const found = match(/^XPath: Function: '(.+)' with (\d+) arguments not found$/);
				return !!found && found[1] === component.name && Number(found[2]) === component.arity;
			}
			case 'template':
				return match(/^XSLT: xsl:template with name '(.+)' not found$/)?.[1] === component.name;
			case 'attribute-set':
				return match(/^XSLT: xsl:attribute-set with name '(.+)' not found$/)?.[1] === component.name;
			case 'variable':
				return match(/^XPath: The variable\/parameter:? \$(\S+) cannot be resolved/)?.[1] === component.name;
			default:
				return false;
		}
	}

	public static async processImportedGlobals(xsltPackages: XsltPackage[], importedGlobals1: ImportedGlobals[], level1Hrefs: string[], topLevel: boolean): Promise<GlobalsSummary> {
		let level2Globals: Promise<ImportedGlobals[]>[] = [];
		let level2Hrefs = XsltSymbolProvider.accumulateImportHrefs(xsltPackages, importedGlobals1, level1Hrefs);
		let newGlobals: ImportedGlobals[] = [];

		level2Hrefs.forEach((href) => {
			level2Globals.push(XsltSymbolProvider.fetchImportedGlobals([href]));
		});
		let importedGlobals2Array = await Promise.all(level2Globals);
		importedGlobals2Array.forEach((importedGlobals2) => {
			if (topLevel) {
				newGlobals = newGlobals.concat(importedGlobals2);
			} else {
				importedGlobals1 = importedGlobals1.concat(importedGlobals2);
			}
		});

		if (topLevel) {
			return { globals: newGlobals, hrefs: level2Hrefs };
		} else {
			return { globals: importedGlobals1, hrefs: level2Hrefs };
		}
	}

	// the paths of the modules imported or included - not packages, which aren't imported: their components are added by
	// withPackageComponents
	public static accumulateImportHrefs(xsltPackages: XsltPackage[], importedGlobals: ImportedGlobals[], existingHrefs: string[]): string[] {
		let result: string[] = [];
		importedGlobals.forEach((importedG) => {
			importedG.data.forEach((data) => {
				if (data.type === GlobalInstructionType.Import || data.type === GlobalInstructionType.Include) {
					let resolvedName = HrefPaths.toPath(data.name, importedG.href);
					if (resolvedName !== undefined && existingHrefs.indexOf(resolvedName) < 0) {
						existingHrefs.push(resolvedName);
						result.push(resolvedName);
					}
				}
			});
		});
		return result;
	}

	private static getImportHrefs(xsltPackages: XsltPackage[], importedGlobals: ImportedGlobals[]): string[] {
		let result: string[] = [];
		importedGlobals.forEach((importedG) => {
			importedG.data.forEach((data) => {
				if (data.type === GlobalInstructionType.Import || data.type === GlobalInstructionType.Include) {
					let resolvedName = HrefPaths.toPath(data.name, importedG.href);
					if (resolvedName !== undefined) {
						result.push(resolvedName);
					}
				}
			});
		});
		return result;
	}

	public static async fetchImportedGlobals(inputHrefs: string[]): Promise<ImportedGlobals[]> {
		let result: ImportedGlobals[] = [];
		//let inputHrefs: string[] = this.accumulateImportHrefs(globalInstructionData, existingHrefs, docHref);
		let lastIndex = inputHrefs.length - 1;
		if (lastIndex < 0) {
			return result;
		} else {
			return new Promise((resolve, reject) => {
				inputHrefs.forEach((href, index) => {
					GlobalsProvider.provideGlobals(href).then((globals) => {
						result.push({ href: href, data: globals.data, error: globals.error });
						if (index === lastIndex) {
							resolve(result);
						}
					});
				});
			});
		}
	}
}

