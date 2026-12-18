import { XSpecScenario } from './xspecScenario';
import * as vscode from 'vscode';
import { CodeActionDocument } from './codeActionDocument';
import { XPathSemanticTokensProvider } from './extension';
import { XSLTConfiguration } from './languageConfigurations';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { SchemaQuery } from './schemaQuery';
import { Data, RecordFix, XPathLexer } from './xpLexer';
import { possDocumentSymbol, SelectionType, XsltSymbolProvider } from './xsltSymbolProvider';
import { XsltTokenDefinitions } from './xsltTokenDefintions';
import { DiagnosticCode, XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { PackageScope, PackageFix } from './packageScope';
import { InlineRecordExtractionPlan, RecordExtraction, RecordExtractionPlan } from './recordExtraction';
import { XdocNotes } from './xdocNote';
import { ItemTypeSupport } from './itemTypeSupport';
import { RecordTypes } from './recordTypes';
import { Console } from 'console';
import * as path from 'path';
import * as fs from 'fs';
import { ImportIndex } from './importIndex';
import { wrapTarget, wrappersFor } from './xsltWrap';
import { TraceActions } from './traceActions';


enum ElementSelectionType {
	unknown,
	multilineStartEnd,
	multilineStartStart
}

enum LineTagStartType {
	unknown,
	startTag,  // <abc
	closeTag,  // </abc
}
enum LineTagEndType {
	unknown,
	selfClose, // abc/>
	endTag     // abc>
}
enum RangeTagType {
	unknown,
	singleElement,
	multipleElement,
	xpathAttribute,
	attribute
}
interface StartLineProps {
	lineType: LineTagStartType;
	tagName: string;
}
interface EndLineProps {
	lineType: LineTagEndType;
	endTagName: string;
}
interface ActionProps {
	document: vscode.TextDocument;
	range: vscode.Range;
	firstSymbol: anyDocumentSymbol;
	lastSymbol: anyDocumentSymbol;
	expandTextVal: string | undefined;
}
export type anyDocumentSymbol = vscode.DocumentSymbol | undefined | null;

enum XsltCodeActionKind {
	extractXsltFunction = 'xsl:function - full refactor',
	extractXsltFunctionPartial = 'xsl:function - partial refactor',
	extractXsltTemplate = 'xsl:template',
	extractXsltVariable = 'xsl:variable',
	fixXdmDebugRef = 'include XSLT module for xdm:debug and xdm:trace',
	copyXdmViewToWorkspace = 'copy xdm-view library into workspace',
	extractXsltFunctionFmXPath = 'xsl:function (XPath) - full refactor',
	extractXsltFunctionFmXPathPartial = 'xsl:function (XPath) - partial refactor',
	addMissingRecordFields = 'Add missing record fields',
	addMissingSwitchCasesWithSelect = 'Add missing xsl:when cases with select',
	addMissingSwitchCasesWithContent = 'Add missing xsl:when cases with content',
	extractRecordType = 'Extract record type',
	addDocumentationNote = 'Add documentation note',
	addMissingNoteParams = 'Add missing @param',
	addMissingNoteFields = 'Add missing @field',
	addMissingNoteValues = 'Add missing @value',
	addMissingNoteVariables = 'Add missing @variable',
	excludeNote = 'Exclude with use-when="false()"',
	convertSaxonTypeAliases = 'Convert all Saxon type aliases in the workspace to xsl:item-type...',
	removeDuplicateEnumValue = 'Remove duplicate enum value',
	addModeCurrent = 'Add mode="#current"',
	addModeDefault = 'Add mode="#default"',
	wrapWith = 'Wrap with...',
}

enum ExtractFunctionParams {
	context = 'c.x',
	position = 'c.p',
	last = 'c.l',
	currentGroup = 'g.current',
	currentGroupingKey = 'g.key',
	currentMergeGroup = 'm.current',
	currentMergeGroupMap = 'm.groups',
	currentMergeKey = 'm.key',
	regexGroup = 'r.group'
}

export class XSLTCodeActions implements vscode.CodeActionProvider {

	public static readonly providedCodeActionKinds = [
		vscode.CodeActionKind.QuickFix,
		vscode.CodeActionKind.Refactor
	];

	public static COMMAND_RENAME = 'editor.action.rename';
	public static COMMAND_SETTINGS = 'workbench.action.openSettings';
	public static COMMAND = 'code-actions-sample.command';
	private static regexForRegexGroup = new RegExp(/'regex-group\(\s*(\d+)\s*\)'$/);
	private static regexForVariable = new RegExp(/\$[^\s]+/);
	private schemaQuery = new SchemaQuery(XSLTConfiguration.schemaData4);
	private expectedElementData = this.schemaQuery.getExpected('xsl:function').elements;
	private expectedElementNames = this.expectedElementData.map((item) => item[0]);
	private static regexForAVT = new RegExp(/([^{}]+)|(\{[^\}]+})/g);

	private actionProps: ActionProps | null = null;
	// XPath 4.0: the 'Extract record type' refactoring for the selection, and the existing record types it could use instead
	private recordExtraction: { document: vscode.TextDocument, plan: RecordExtractionPlan, existingTypes: string[] } | null = null;
	// or for a record type within an 'as' attribute
	private inlineRecordExtraction: { document: vscode.TextDocument, plan: InlineRecordExtractionPlan } | null = null;
	private xpathTokenProvider = new XPathSemanticTokensProvider();

	private static changeFieldNameTitle(name: string) {
		return `Change to '${name}'`;
	}

	private static useRecordTypeTitle(name: string) {
		return `Use record type '${name}'`;
	}

	public static wrapWithTraceTitle(functionName: string) {
		return `Wrap with ${functionName}()`;
	}

	public static removeTraceTitle(functionName: string) {
		return `Remove ${functionName}() - keep the expression`;
	}

	// the edits for 'Extract record type', adding an xsl:item-type for the record type and setting the declaration's 'as',
	// then renaming the new type - or for 'Use record type', only setting the 'as'
	private addRecordTypeEdits(codeAction: vscode.CodeAction) {
		const { document, plan } = this.recordExtraction!;
		const isExtract = codeAction.title === XsltCodeActionKind.extractRecordType;
		const text = document.getText();
		const existingNames = [...text.matchAll(RecordTypes.xsltPattern(/<xsl:item-type\s[^>]*name\s*=\s*["']([^"']*)["']/g, text))].map((match) => match[1]);
		const typeName = isExtract ? RecordExtraction.newTypeName(existingNames) : this.recordExtraction!.existingTypes.find((name) => codeAction.title === XSLTCodeActions.useRecordTypeTitle(name))!;
		codeAction.edit = new vscode.WorkspaceEdit();
		const { asEdit, itemTypeInsert } = plan;
		const asRange = new vscode.Range(document.positionAt(asEdit.start), document.positionAt(asEdit.end));
		codeAction.edit.replace(document.uri, asRange, asEdit.isInsert ? ` as="${typeName}"` : typeName + asEdit.occurrence);
		if (isExtract) {
			this.addItemTypeEdit(codeAction.edit, document, typeName, plan.recordType, itemTypeInsert);
		}
		return codeAction;
	}

	// the edits for 'Extract record type' for a record type within an 'as' attribute: adding an xsl:item-type for it and
	// replacing it with the new type's name, then renaming the new type
	private addInlineRecordTypeEdits(codeAction: vscode.CodeAction) {
		const { document, plan } = this.inlineRecordExtraction!;
		codeAction.edit = new vscode.WorkspaceEdit();
		codeAction.edit.replace(document.uri, new vscode.Range(document.positionAt(plan.start), document.positionAt(plan.end)), plan.typeName);
		this.addItemTypeEdit(codeAction.edit, document, plan.typeName, plan.recordType, plan.itemTypeInsert);
		return codeAction;
	}

	// inserts the xsl:item-type declaration, then renames the new type
	private addItemTypeEdit(edit: vscode.WorkspaceEdit, document: vscode.TextDocument, typeName: string, recordType: string, itemTypeInsert: { offset: number, indent: string, isAfter: boolean }) {
		const declaration = `<xsl:item-type name="${typeName}" as="${recordType}"/>`;
		const insertPosition = document.positionAt(itemTypeInsert.offset);
		edit.insert(document.uri, insertPosition, XSLTCodeActions.inModule(document, itemTypeInsert.isAfter ? `\n${itemTypeInsert.indent}${declaration}` : `${itemTypeInsert.indent}${declaration}\n`));
		// the new type's name, after the edit - the xsl:item-type is before the type's use
		const nameLine = insertPosition.line + (itemTypeInsert.isAfter ? 1 : 0);
		this.executeRenameCommand(nameLine, itemTypeInsert.indent.length + '<xsl:item-type name="'.length, document.uri);
	}

	// XSLT 4.0: adds an @param to a documentation note for each parameter without one, an @field for each field, or an
	// @value for each enumeration value - as a snippet, with a placeholder for each description
	private static createNoteParamsAction(document: vscode.TextDocument, diagnostic: vscode.Diagnostic, fix: { line: number, character: number, text: string }, title: string) {
		const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
		action.diagnostics = [diagnostic];
		action.edit = new vscode.WorkspaceEdit();
		let tabStop = 1;
		const snippet = fix.text.replace(/[$}\\]/g, '\\$&').replace(/ description(?=\n|$)/g, () => ` \${${tabStop++}:description}`);
		const position = new vscode.Position(fix.line, fix.character);
		const snippetEdit = new vscode.SnippetTextEdit(new vscode.Range(position, position), new vscode.SnippetString(XSLTCodeActions.inModule(document, snippet)));
		// the lines have the indentation
		snippetEdit.keepWhitespace = true;
		action.edit.set(document.uri, [snippetEdit]);
		return action;
	}

	// XSLT 4.0: adds an xsl:when for each enumeration value that an xsl:switch doesn't test
	private static createSwitchCasesAction(document: vscode.TextDocument, diagnostic: vscode.Diagnostic, fix: RecordFix, title: string, text: string) {
		const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
		action.diagnostics = [diagnostic];
		action.edit = new vscode.WorkspaceEdit();
		const position = new vscode.Position(fix.line, fix.character);
		const end = fix.end ? new vscode.Position(fix.end.line, fix.end.character) : position.translate(0, fix.replaceLength ?? 0);
		// a snippet, for the cursor position after the edit: within the first select, or the first xsl:when's content
		const snippetText = text.replace(/[$}\\]/g, '\\$&');
		const withCursor = snippetText.replace(/select=""/, 'select="$0"') !== snippetText ? snippetText.replace(/select=""/, 'select="$0"') :
			snippetText.replace(/(<xsl:when test="[^"]*">(?:\n[ \t]*)?)/, '$1$$0');
		const snippetEdit = new vscode.SnippetTextEdit(new vscode.Range(position, end), new vscode.SnippetString(XSLTCodeActions.inModule(document, withCursor)));
		// the text already has the indentation
		snippetEdit.keepWhitespace = true;
		action.edit.set(document.uri, [snippetEdit]);
		return action;
	}

	private static createRecordFieldsAction(document: vscode.TextDocument, diagnostic: vscode.Diagnostic, fix: RecordFix) {
		const position = new vscode.Position(fix.line, fix.character);
		// the string literal keys use the quote character that isn't the attribute value's delimiter
		// - unless the text is markup, e.g. the attributes of an xsl:record
		const textBefore = document.getText(new vscode.Range(new vscode.Position(0, 0), position));
		const isApostropheAttribute = !fix.isMarkup && textBefore.lastIndexOf('=\'') > textBefore.lastIndexOf('="');
		const text = isApostropheAttribute ? fix.text.replace(/'/g, '"') : fix.text;
		const action = new vscode.CodeAction(XsltCodeActionKind.addMissingRecordFields, vscode.CodeActionKind.QuickFix);
		action.diagnostics = [diagnostic];
		action.edit = new vscode.WorkspaceEdit();
		action.edit.insert(document.uri, position, XSLTCodeActions.inModule(document, text));
		return action;
	}

	// text to insert in the document, with its prefix for XSLT, e.g. xslt:when for xsl:when (see RecordTypes.withXsltPrefix)
	public static readonly overrideComponentsTitle = 'Override Package Components...';

	// the offset of the start tag of the xsl:use-package with the position in it - or in its start tag
	private static usePackageAt(document: vscode.TextDocument, position: vscode.Position): number | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const isUsePackage = (tagStart: number) => RecordTypes.xsltPattern(/^<xsl:use-package[\s/>]/, text).test(text.substring(tagStart, tagStart + 40));
		const tagStart = text.lastIndexOf('<', offset);
		if (tagStart > -1 && isUsePackage(tagStart) && !text.substring(tagStart, offset).includes('>')) {
			return tagStart;
		}
		return RecordTypes.openElements(RecordTypes.blankMarkup(text), offset).reverse().find((element) => element.name === 'xsl:use-package')?.offset;
	}

	// the command for 'Override Package Components...': the components picked - abstract ones to begin with - are added to
	// the xsl:use-package's xsl:override, each with a declaration overriding it (see PackageScope.overrideSkeleton)
	public static async overridePackageComponents(uri: vscode.Uri, usePackageOffset: number) {
		const document = await vscode.workspace.openTextDocument(uri);
		const text = document.getText();
		const overridable = PackageScope.overridable(text, usePackageOffset);
		if (!overridable || overridable.components.length === 0) {
			vscode.window.showInformationMessage('The package has no components to override - public or abstract, and not already overridden');
			return;
		}
		const items = overridable.components.map((component) => ({
			label: PackageScope.label(component, overridable.bindings), description: component.packageVisibility,
			picked: component.packageVisibility === 'abstract', component
		}));
		const picked = await vscode.window.showQuickPick(items, { canPickMany: true, placeHolder: `Components of package '${overridable.usePackage.name}' to override` });
		if (!picked || picked.length === 0) {
			return;
		}
		const fix = PackageScope.overrideFix(text, overridable.usePackage, picked.map((item) => item.component), overridable.bindings, XSLTCodeActions.overrideComponentsTitle);
		if (!fix) {
			return;
		}
		await vscode.workspace.applyEdit(XSLTCodeActions.packageFixEdit(document, fix));
	}

	// the edits of a fix for a problem with packages (see PackageScope)
	private static packageFixEdit(document: vscode.TextDocument, fix: PackageFix) {
		const edit = new vscode.WorkspaceEdit();
		if (fix.path) {
			// another file, e.g. a module of the package: its text as it's open - else as it is on disk
			const uri = vscode.Uri.file(fix.path);
			const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
			const text = open ? open.getText() : fs.readFileSync(fix.path, 'utf8');
			const positionAt = (offset: number) => {
				const before = text.slice(0, offset).split('\n');
				return new vscode.Position(before.length - 1, before[before.length - 1].length);
			};
			fix.edits.forEach((textEdit) => edit.replace(uri, new vscode.Range(positionAt(textEdit.start), positionAt(textEdit.end)), textEdit.text));
			return edit;
		}
		fix.edits.forEach((textEdit) => edit.replace(document.uri, new vscode.Range(document.positionAt(textEdit.start), document.positionAt(textEdit.end)), XSLTCodeActions.inModule(document, textEdit.text)));
		return edit;
	}

	private static inModule(document: vscode.TextDocument, text: string) {
		return RecordTypes.withXsltPrefix(text, XsltTokenDiagnostics.xsltPrefixOf(document));
	}

	public provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] | undefined {
		let codeActions: vscode.CodeAction[] = [];

		// Diagnostic-driven fixes are decided purely from context.diagnostics, which VS Code
		// always passes fresh and pre-scoped to `range` - unlike `this.actionProps`, which is
		// only populated as a side effect further down (via estimateSelectionType) and so lags
		// one call behind. Gating these on actionProps meant the very first invocation for a
		// given diagnostic (e.g. the first "Quick Fix..." click from a hover) returned an empty
		// list, since actionProps hadn't been set yet.
		context.diagnostics
			.filter(diagnostic => (diagnostic.code === DiagnosticCode.parseHtmlRef || diagnostic.code === DiagnosticCode.xdmDebugRef)
				&& diagnostic.range.start.line === range.start.line)
			.forEach(diagnostic => {
				if (diagnostic.code === DiagnosticCode.parseHtmlRef) {
					codeActions.push(this.createCommandCodeAction(diagnostic));
				} else {
					codeActions.push(new vscode.CodeAction(XsltCodeActionKind.fixXdmDebugRef, vscode.CodeActionKind.QuickFix));
					codeActions.push(new vscode.CodeAction(XsltCodeActionKind.copyXdmViewToWorkspace, vscode.CodeActionKind.QuickFix));
				}
			});
		// a function with a prefix that isn't found, e.g. ext:lookup(): a fix that adds the prefix to the functions the
		// processing system provides, which aren't checked
		const prefixes = new Set<string>();
		context.diagnostics.filter((diagnostic) => diagnostic.code === DiagnosticCode.prefixedFunctionNotFound).forEach((diagnostic) => {
			const prefix = /Function: '([^':{}]+):/.exec(diagnostic.message)?.[1];
			if (!prefix || prefixes.has(prefix)) {
				return;
			}
			prefixes.add(prefix);
			const where = vscode.workspace.workspaceFolders ? 'this workspace' : 'user settings';
			const action = new vscode.CodeAction(`Don't report unknown '${prefix}:' functions in ${where}`, vscode.CodeActionKind.QuickFix);
			action.diagnostics = [diagnostic];
			action.command = { command: 'xslt-xpath.addExternalFunctionPrefix', title: action.title, arguments: [prefix, document.uri] };
			codeActions.push(action);
		});
		// a package not found: create it, or add an existing package file to the setting
		context.diagnostics.filter((diagnostic) => diagnostic.code === DiagnosticCode.packageNotFound).slice(0, 1).forEach((diagnostic) => {
			// the problem is on the xsl:use-package element's name
			const name = diagnostic.message.match(/Package '([^']*)'/)?.[1] ?? '';
			const versionRange = diagnostic.message.match(/package-version '([^']*)'/)?.[1];
			const create = new vscode.CodeAction(`Create Package '${name}'...`, vscode.CodeActionKind.QuickFix);
			create.diagnostics = [diagnostic];
			create.command = { command: 'xslt-xpath.createPackage', title: create.title, arguments: [name, versionRange, document.uri] };
			const add = new vscode.CodeAction('Add Existing Package File...', vscode.CodeActionKind.QuickFix);
			add.diagnostics = [diagnostic];
			add.command = { command: 'xslt-xpath.addPackageFile', title: add.title, arguments: [name, versionRange, document.uri] };
			codeActions.push(create, add);
		});
		// within an xsl:use-package: pick components of the package to override - as Java IDEs' 'Override/Implement Methods'
		const usePackageOffset = XSLTCodeActions.usePackageAt(document, range.start);
		if (usePackageOffset !== undefined && (PackageScope.overridable(document.getText(), usePackageOffset)?.components.length ?? 0) > 0) {
			const action = new vscode.CodeAction(XSLTCodeActions.overrideComponentsTitle, vscode.CodeActionKind.Refactor);
			action.command = { command: 'xslt-xpath.overridePackageComponents', title: action.title, arguments: [document.uri, usePackageOffset] };
			codeActions.push(action);
		}
		// a problem with packages, e.g. an abstract component of a used package that isn't overridden: its fixes
		const packageFixes = PackageScope.fixes.get(document.uri.toString());
		context.diagnostics.filter((diagnostic) => diagnostic.code === DiagnosticCode.abstractNotOverridden || diagnostic.code === DiagnosticCode.packageProblem).forEach((diagnostic) => {
			(packageFixes?.get(XsltTokenDiagnostics.recordFixKey(diagnostic.range, diagnostic.message)) ?? []).forEach((fix) => {
				const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
				action.diagnostics = [diagnostic];
				action.edit = XSLTCodeActions.packageFixEdit(document, fix);
				codeActions.push(action);
			});
		});
		// Saxon type aliases: a fix that runs the command to convert them in the workspace
		context.diagnostics.filter((diagnostic) => diagnostic.code === DiagnosticCode.saxonTypeAlias).slice(0, 1).forEach((diagnostic) => {
			const action = new vscode.CodeAction(XsltCodeActionKind.convertSaxonTypeAliases, vscode.CodeActionKind.QuickFix);
			action.diagnostics = [diagnostic];
			action.command = { command: 'xslt-xpath.convertSaxonTypeAliases', title: XsltCodeActionKind.convertSaxonTypeAliases };
			codeActions.push(action);
		});
		// XPath 4.0 record types: one fix adds all the missing fields of a map constructor or xsl:record - and for an unknown
		// field, a fix for each field name that could replace it
		const recordFixes = XsltTokenDiagnostics.recordFixes.get(document.uri.toString());
		const addedFixes = new Set<object>();
		context.diagnostics
			.filter(diagnostic => diagnostic.code === DiagnosticCode.recordFieldMissing || diagnostic.code === DiagnosticCode.recordFieldUnknown || diagnostic.code === DiagnosticCode.switchCasesMissing || diagnostic.code === DiagnosticCode.noteParamsMissing || diagnostic.code === DiagnosticCode.noteFieldsMissing || diagnostic.code === DiagnosticCode.noteValuesMissing || diagnostic.code === DiagnosticCode.noteVariablesMissing || diagnostic.code === DiagnosticCode.noteRequiresXSLT40 || diagnostic.code === DiagnosticCode.enumValueDuplicate)
			.forEach(diagnostic => {
				const fix = recordFixes?.get(XsltTokenDiagnostics.recordFixKey(diagnostic.range, diagnostic.message));
				if (fix && !addedFixes.has(fix)) {
					addedFixes.add(fix);
					if (diagnostic.code === DiagnosticCode.noteRequiresXSLT40) {
						// before XSLT 4.0: the note is excluded, so the processor doesn't see it
						const action = new vscode.CodeAction(XsltCodeActionKind.excludeNote, vscode.CodeActionKind.QuickFix);
						action.diagnostics = [diagnostic];
						action.edit = new vscode.WorkspaceEdit();
						action.edit.insert(document.uri, new vscode.Position(fix.line, fix.character), XSLTCodeActions.inModule(document, fix.text));
						codeActions.push(action);
					} else if (diagnostic.code === DiagnosticCode.recordFieldUnknown) {
						// a fix for each field name that could replace the unknown one, closest first
						(fix.alternatives ?? []).forEach((name) => {
							const action = new vscode.CodeAction(XSLTCodeActions.changeFieldNameTitle(name), vscode.CodeActionKind.QuickFix);
							action.diagnostics = [diagnostic];
							action.edit = new vscode.WorkspaceEdit();
							action.edit.replace(document.uri, new vscode.Range(fix.line, fix.character, fix.end!.line, fix.end!.character), name);
							codeActions.push(action);
						});
					} else if (diagnostic.code === DiagnosticCode.enumValueDuplicate) {
						const action = new vscode.CodeAction(XsltCodeActionKind.removeDuplicateEnumValue, vscode.CodeActionKind.QuickFix);
						action.diagnostics = [diagnostic];
						action.edit = new vscode.WorkspaceEdit();
						action.edit.delete(document.uri, new vscode.Range(fix.line, fix.character, fix.end!.line, fix.end!.character));
						codeActions.push(action);
					} else if (diagnostic.code === DiagnosticCode.noteParamsMissing || diagnostic.code === DiagnosticCode.noteFieldsMissing || diagnostic.code === DiagnosticCode.noteValuesMissing || diagnostic.code === DiagnosticCode.noteVariablesMissing) {
						codeActions.push(XSLTCodeActions.createNoteParamsAction(document, diagnostic, fix,
							diagnostic.code === DiagnosticCode.noteParamsMissing ? XsltCodeActionKind.addMissingNoteParams :
							diagnostic.code === DiagnosticCode.noteFieldsMissing ? XsltCodeActionKind.addMissingNoteFields :
							diagnostic.code === DiagnosticCode.noteValuesMissing ? XsltCodeActionKind.addMissingNoteValues : XsltCodeActionKind.addMissingNoteVariables));
					} else if (diagnostic.code === DiagnosticCode.switchCasesMissing) {
						codeActions.push(XSLTCodeActions.createSwitchCasesAction(document, diagnostic, fix, XsltCodeActionKind.addMissingSwitchCasesWithSelect, fix.text));
						if (fix.altText !== undefined) {
							codeActions.push(XSLTCodeActions.createSwitchCasesAction(document, diagnostic, fix, XsltCodeActionKind.addMissingSwitchCasesWithContent, fix.altText));
						}
					} else {
						codeActions.push(XSLTCodeActions.createRecordFieldsAction(document, diagnostic, fix));
					}
				}
			});
		if (codeActions.length > 0) {
			codeActions[0].isPreferred = true;
		}
		// an xsl:apply-templates without a mode, in a template rule with a mode: a mode attribute after the element name -
		// #current, the preferred fix, or #default where the default mode is meant
		context.diagnostics.filter((diagnostic) => diagnostic.code === DiagnosticCode.applyTemplatesDefaultMode).forEach((diagnostic) => {
			[XsltCodeActionKind.addModeCurrent, XsltCodeActionKind.addModeDefault].forEach((kind, i) => {
				const action = new vscode.CodeAction(kind, vscode.CodeActionKind.QuickFix);
				action.diagnostics = [diagnostic];
				action.edit = new vscode.WorkspaceEdit();
				action.edit.insert(document.uri, diagnostic.range.end, i === 0 ? ' mode="#current"' : ' mode="#default"');
				action.isPreferred = i === 0;
				codeActions.push(action);
			});
		});

		// XPath 4.0: 'Extract record type'
		this.recordExtraction = null;
		this.inlineRecordExtraction = null;
		if (ItemTypeSupport.isEnabledForText(document.getText(new vscode.Range(0, 0, 50, 0)))) {
			// a selected map constructor or xsl:map, or the cursor on the start tag of a declaration whose value is one
			const text = document.getText();
			const plan = range.isEmpty ? RecordExtraction.forCursor(text, document.offsetAt(range.start)) :
				RecordExtraction.forSelection(text, document.offsetAt(range.start), document.offsetAt(range.end));
			if (plan) {
				const existingTypes = RecordExtraction.matchingRecordTypes(text, plan.fieldNames);
				this.recordExtraction = { document, plan, existingTypes };
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractRecordType, vscode.CodeActionKind.RefactorExtract));
				existingTypes.forEach((name) => codeActions.push(new vscode.CodeAction(XSLTCodeActions.useRecordTypeTitle(name), vscode.CodeActionKind.RefactorRewrite)));
			} else {
				// or a record type within an 'as' attribute, e.g. the type of a field
				const inlinePlan = RecordExtraction.inlineRecordAt(text, document.offsetAt(range.start), document.offsetAt(range.end));
				if (inlinePlan) {
					this.inlineRecordExtraction = { document, plan: inlinePlan };
					codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractRecordType, vscode.CodeActionKind.RefactorExtract));
				}
			}
		}

		// 'Wrap with...': for selected instructions, or the element whose start tag is at the cursor - the command shows a
		// quick pick of the instructions that can wrap it, so it's only offered when there are some, e.g. not for the root
		// element, an xsl:param or a top-level declaration
		const wrapText = document.getText();
		const wrap = wrapTarget(wrapText, document.offsetAt(range.start), document.offsetAt(range.end));
		const isWrapVersion4 = /\sversion\s*=\s*["']4\.0["']/.test(wrapText.substring(0, 3000));
		if (wrap && wrappersFor(wrapText, wrap, isWrapVersion4).length > 0) {
			const action = new vscode.CodeAction(XsltCodeActionKind.wrapWith, vscode.CodeActionKind.RefactorRewrite);
			action.command = { command: 'xslt-xpath.wrapWith', title: XsltCodeActionKind.wrapWith, arguments: [document.uri, document.offsetAt(range.start), document.offsetAt(range.end)] };
			codeActions.push(action);
		}

		// an XSpec scenario testing the function, named template or template rule at the cursor (see XSpecScenario)
		const xspecDeclaration = document.uri.scheme === 'file' ? XSpecScenario.declarationAt(document.getText(), document.offsetAt(range.start)) : undefined;
		if (document.uri.scheme === 'file' && XSpecScenario.isInRootTag(document.getText(), document.offsetAt(range.start))) {
			// for a package: one for each way XSpec tests it, unless a test file is there already
			const xspecExists = fs.existsSync(path.join(path.dirname(document.fileName), path.basename(document.fileName, path.extname(document.fileName)) + '.xspec'));
			const forms = ImportIndex.packageDeclaration(document.getText()) && !xspecExists ? XSpecScenario.packageForms : [undefined];
			for (const form of forms) {
				const action = new vscode.CodeAction(`Create XSpec test file, with a scenario for each function and template${form ? ` - ${form.label}` : ''}`, vscode.CodeActionKind.Refactor);
				action.command = { command: XSpecScenario.fileCommand, title: action.title, arguments: [document.uri, undefined, form?.form] };
				codeActions.push(action);
			}
		}
		if (xspecDeclaration) {
			const action = new vscode.CodeAction(XSpecScenario.title(xspecDeclaration), vscode.CodeActionKind.Refactor);
			action.command = { command: XSpecScenario.command, title: action.title, arguments: [document.uri, document.offsetAt(range.start)] };
			codeActions.push(action);
		}

		// XSLT 4.0: a documentation note for the declaration at the cursor - before 4.0, excluded with use-when
		if (range.isEmpty) {
			// before XSLT 4.0, the note is excluded with use-when - unless notes are available (see ItemTypeSupport)
			const note = XdocNotes.noteSnippetAt(document.getText(), document.offsetAt(range.start), !ItemTypeSupport.isEnabledForText(document.getText(new vscode.Range(0, 0, 50, 0))));
			if (note) {
				const action = new vscode.CodeAction(XsltCodeActionKind.addDocumentationNote, vscode.CodeActionKind.RefactorRewrite);
				action.edit = new vscode.WorkspaceEdit();
				const noteRange = new vscode.Range(document.positionAt(note.insertOffset), document.positionAt(note.insertOffset + note.replaceLength));
				const snippetEdit = new vscode.SnippetTextEdit(noteRange, new vscode.SnippetString(XSLTCodeActions.inModule(document, note.snippet)));
				// the snippet has the indentation
				snippetEdit.keepWhitespace = true;
				action.edit.set(document.uri, [snippetEdit]);
				codeActions.push(action);
			}
		}

		// 'Remove trace()': the expression traced by the trace(), fn:trace() or xdm:trace() call whose name is at the cursor -
		// in an XPath attribute or attribute value template
		const traceCall = TraceActions.traceCallAt(document.getText(), document.offsetAt(range.start));
		if (traceCall && range.end.isBeforeOrEqual(document.positionAt(traceCall.end))) {
			const attribute = XsltSymbolProvider.symbolForXMLElement(SelectionType.Current, range.start, undefined, document.uri);
			if (attribute && (attribute.kind === vscode.SymbolKind.Event || attribute.kind === vscode.SymbolKind.Field)) {
				const action = new vscode.CodeAction(XSLTCodeActions.removeTraceTitle(traceCall.name), vscode.CodeActionKind.RefactorInline);
				action.edit = new vscode.WorkspaceEdit();
				action.edit.replace(document.uri, new vscode.Range(document.positionAt(traceCall.start), document.positionAt(traceCall.end)), TraceActions.unwrapped(document.getText(), traceCall));
				codeActions.push(action);
			}
		}

		let roughSelectionType : RangeTagType = RangeTagType.unknown;
		let firstTagName: string = '';
		let lastTagName: string = '';
		if (!range.isEmpty) {
			try {
				const result = this.estimateSelectionType(document, range);
				roughSelectionType = result.rangeTagType;
				firstTagName = result.firstTagName;
				lastTagName = result.lastTagName;
				// 'Wrap with xdm:trace()' and 'Wrap with trace()': for a whole XPath expression - not part of a name, which
				// may be one on its own, e.g. 'tot' of '$total'
				const fullText = document.getText();
				const startOffset = document.offsetAt(range.start);
				const endOffset = document.offsetAt(range.end);
				const nameChar = /[\w.:-]/;
				const splitsName = (nameChar.test(fullText.charAt(startOffset)) && /[\w.:$-]/.test(fullText.charAt(startOffset - 1))) ||
					(nameChar.test(fullText.charAt(endOffset - 1)) && nameChar.test(fullText.charAt(endOffset)));
				if (result.isXPathExpression && !splitsName) {
					for (const functionName of ['xdm:trace', 'trace']) {
						const action = new vscode.CodeAction(XSLTCodeActions.wrapWithTraceTitle(functionName), vscode.CodeActionKind.RefactorRewrite);
						const { prefix, label, suffix } = TraceActions.wrapSnippet(document.getText(range), functionName, result.attributeQuote);
						const snippet = new vscode.SnippetString().appendText(prefix).appendPlaceholder(label).appendText(suffix);
						action.edit = new vscode.WorkspaceEdit();
						action.edit.set(document.uri, [new vscode.SnippetTextEdit(range, snippet)]);
						codeActions.push(action);
					}
				}
			} catch (e: any) {
				console.error("Error on estimateSelectionType: " + e);
				return codeActions;
			}
		}

		switch (roughSelectionType) {

			case RangeTagType.xpathAttribute:
				// TODO: uncomment when refactor work is complete
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractXsltVariable, vscode.CodeActionKind.RefactorExtract));
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractXsltFunctionFmXPath, vscode.CodeActionKind.RefactorExtract));
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractXsltFunctionFmXPathPartial, vscode.CodeActionKind.RefactorExtract));
				break;
			case RangeTagType.singleElement:
			case RangeTagType.multipleElement:
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractXsltFunction, vscode.CodeActionKind.RefactorExtract));
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractXsltFunctionPartial, vscode.CodeActionKind.RefactorExtract));
				codeActions.push(new vscode.CodeAction(XsltCodeActionKind.extractXsltTemplate, vscode.CodeActionKind.RefactorExtract));
				break;
		}

		// Marking a single fix as `preferred` means that users can apply it with a
		// single keyboard shortcut using the `Auto Fix` command.
		//replaceWithSmileyFix.isPreferred = true;

		// const commandAction = this.createCommand();
		// codeActions.push(commandAction);

		return codeActions;
	}

	async resolveCodeAction(codeAction: vscode.CodeAction, token: vscode.CancellationToken): Promise<vscode.CodeAction> {
		if (this.inlineRecordExtraction && codeAction.title === XsltCodeActionKind.extractRecordType) {
			return this.addInlineRecordTypeEdits(codeAction);
		}
		if (this.recordExtraction && (codeAction.title === XsltCodeActionKind.extractRecordType || this.recordExtraction.existingTypes.some((name) => codeAction.title === XSLTCodeActions.useRecordTypeTitle(name)))) {
			return this.addRecordTypeEdits(codeAction);
		}
		if (!this.actionProps) return codeAction;

		const { document, range, firstSymbol, lastSymbol } = this.actionProps;
		const usedLastSymbol = lastSymbol ? lastSymbol : firstSymbol;

		const ancestorOrSelfSymbols = this.populateAncestorArray(usedLastSymbol, document.uri);
		const symbolKind = firstSymbol?.kind;
		const extraDescendants = symbolKind === vscode.SymbolKind.Event || symbolKind === vscode.SymbolKind.Field ? 1 : 0;
		const ancestorOrSelfCount = ancestorOrSelfSymbols.length;
		const isXdmDebugFix = codeAction.title == XsltCodeActionKind.fixXdmDebugRef || codeAction.title == XsltCodeActionKind.copyXdmViewToWorkspace;
		if (!isXdmDebugFix && ancestorOrSelfCount < 3 + extraDescendants) return codeAction;
		const targetSymbolRange = isXdmDebugFix ? range : ancestorOrSelfSymbols[ancestorOrSelfCount - 2].range;

		switch (codeAction.title) {
			case XsltCodeActionKind.fixXdmDebugRef: {
				const xdmViewPath = await SaxonTaskProvider.getXdmViewPath(document);
				this.insertXdmDebugInclude(codeAction, document, ancestorOrSelfSymbols, xdmViewPath);
				break;
			}
			case XsltCodeActionKind.copyXdmViewToWorkspace: {
				const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
				const targetBaseUri = workspaceFolder ? workspaceFolder.uri : vscode.Uri.file(path.dirname(document.uri.fsPath));
				const targetDirUri = vscode.Uri.joinPath(targetBaseUri, 'xslt-resources', 'xdm-view');
				const bundledDirUri = vscode.Uri.joinPath(SaxonTaskProvider.extensionURI!, 'xslt-resources', 'xdm-view');
				let targetExists = true;
				try {
					await vscode.workspace.fs.stat(targetDirUri);
				} catch {
					targetExists = false;
				}
				if (!targetExists) {
					try {
						await vscode.workspace.fs.copy(bundledDirUri, targetDirUri, { overwrite: false });
					} catch (e: any) {
						vscode.window.showErrorMessage(`Could not copy xdm-view into workspace: ${e?.message ?? e}`);
						break;
					}
				}
				const docBaseURI = path.dirname(document.uri.fsPath);
				const newXdmViewPath = path.relative(docBaseURI, vscode.Uri.joinPath(targetDirUri, 'xdm-view.xsl').fsPath);
				this.insertXdmDebugInclude(codeAction, document, ancestorOrSelfSymbols, newXdmViewPath);
				break;
			}
			case XsltCodeActionKind.extractXsltFunction:
			case XsltCodeActionKind.extractXsltFunctionPartial:
			case XsltCodeActionKind.extractXsltTemplate:
				const nullAttrParentRange = null;
				this.addExtractFunctionEdits(codeAction, document, range, targetSymbolRange, usedLastSymbol, nullAttrParentRange);
				break;
			case XsltCodeActionKind.extractXsltFunctionFmXPath:
			case XsltCodeActionKind.extractXsltFunctionFmXPathPartial:
			case XsltCodeActionKind.extractXsltVariable:
				let validAttrParent = ancestorOrSelfSymbols[1];
				if (validAttrParent.name === 'xsl:when') validAttrParent = ancestorOrSelfSymbols[2];
				const attrParentRange = validAttrParent.range;
				this.addExtractFunctionEdits(codeAction, document, range, targetSymbolRange, usedLastSymbol, attrParentRange);
				break;
		}
		return codeAction;
	}

	private insertXdmDebugInclude(codeAction: vscode.CodeAction, document: vscode.TextDocument, ancestorOrSelfSymbols: vscode.DocumentSymbol[], xdmViewIncludePath: string) {
		const rootElementSymbol = ancestorOrSelfSymbols[ancestorOrSelfSymbols.length - 1];
		const rootElementAttributes = rootElementSymbol.children.find(item => item.kind === vscode.SymbolKind.Array)?.children;
		if (rootElementAttributes) {
			const newXmlnsRange = rootElementAttributes[0].range;
			const firstChildElement = rootElementSymbol.children[1];
			if (firstChildElement) {
				codeAction.edit = new vscode.WorkspaceEdit();
				const prefixWS = this.getWhitespaceBeforeRangeLine(document, newXmlnsRange);
				codeAction.edit.insert(document.uri, newXmlnsRange.start, `xmlns:xdm="${'http://deltaxignia.com/ns/xdm-persistence'}"` + '\n' + prefixWS);
				codeAction.edit.insert(document.uri, firstChildElement.range.start, XSLTCodeActions.inModule(document, `<xsl:include href="${xdmViewIncludePath}"/>`) + '\n\t');
			}
		}
	}

	private populateAncestorArray(testSymbol: anyDocumentSymbol, uri: vscode.Uri) {
		const ancestorOrSelfSymbol: vscode.DocumentSymbol[] = [];
		while (testSymbol) {
			ancestorOrSelfSymbol.push(testSymbol);
			const tempSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Parent, testSymbol.range.start, undefined, uri);
			if (tempSymbol) {
				testSymbol = tempSymbol;
			} else {
				break;
			}
		}
		return ancestorOrSelfSymbol;
	}

	// isXPathExpression: the selection is a whole XPath expression, within an attribute (or value template) whose value
	// is delimited by attributeQuote - though rangeTagType is only xpathAttribute for one that isn't just a name
	private estimateSelectionType(document: vscode.TextDocument, initRange: vscode.Range): { rangeTagType: RangeTagType; firstTagName: string; lastTagName: string; isXPathExpression: boolean; attributeQuote: string } {
		let rangeTagType = RangeTagType.unknown,
			firstTagName = '',
			lastTagName = '',
			firstSymbol: possDocumentSymbol | undefined,
			lastSymbol: possDocumentSymbol | undefined,
			isXPathExpression = false,
			attributeQuote = '"';
		let range = initRange;

		const startPosition = range.start;
		const startLine = document.lineAt(startPosition.line).text;
		const startTagIndex = startLine.indexOf('<', startPosition.character);
		const expandText: string[] = [];
		if (startTagIndex < 0) {
			firstSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Current, range.start, expandText, document.uri);
			lastSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Current, range.end, undefined, document.uri);
			const rangeInsideAttributeFirstSymbol = firstSymbol && firstSymbol.range.contains(range);

			if (firstSymbol && lastSymbol && rangeInsideAttributeFirstSymbol) {
				if (firstSymbol.range.isEqual(lastSymbol.range)) {
					let isXPathAttribute = firstSymbol.kind === vscode.SymbolKind.Event;
					if (!isXPathAttribute && firstSymbol.kind === vscode.SymbolKind.Field) {
						// check if AVT
						isXPathAttribute = document.getText(firstSymbol.range).includes('{');
					} else if (!isXPathAttribute) {
						// not an attribute so check if TVT
						let et = expandText[expandText.length - 1];
						if (et) {
							et = et.length > 3 ? et.substring(1, et.length - 1) : et;
							const isExpanded = (et === 'yes' || et === 'true' || et === '1');
							if (isExpanded) {
								isXPathAttribute = document.getText(firstSymbol.range).includes('{');
							}
						}
					}
					if (isXPathAttribute) {
						const startCharOfAttrValue = XSLTCodeActions.getAttrStartFromSymbol(document, firstSymbol);
						const startCharOfSelection = document.offsetAt(range.start);
						if (startCharOfSelection >= startCharOfAttrValue) {
							const xpathText = document.getText(range);
							const diagnostics = this.xpathTokenProvider.provideXPathProblems(new CodeActionDocument(document.uri, xpathText));
							const blockingIssue = diagnostics.find((item) => item.severity !== vscode.DiagnosticSeverity.Hint &&
								item.code !== DiagnosticCode.unresolvedGenericRef &&
								item.code !== DiagnosticCode.prefixedFunctionNotFound &&
								item.code !== DiagnosticCode.unresolvedVariableRef &&
								item.code !== DiagnosticCode.xdmDebugRef &&
								item.code !== DiagnosticCode.parseHtmlRef);
							if (!blockingIssue) {
								// a whole expression, if only a name - it can be wrapped in a trace() call
								isXPathExpression = true;
								attributeQuote = document.getText(new vscode.Range(document.positionAt(startCharOfAttrValue - 1), document.positionAt(startCharOfAttrValue)));
								let pass = xpathText.length > 30;
								if (!pass) {
									// we need an expression other than just a name or whitespace
									for (let i = 0; i < xpathText.length; i++) {
										if (Data.estimatorSeparators.indexOf(xpathText.charAt(i)) > -1) {
											pass = true;
											break;
										}
									}
								}
								if (pass) {
									firstTagName = firstSymbol.name;
									lastSymbol = null;
									rangeTagType = RangeTagType.xpathAttribute;
								}
							}
						}
					}
				}
			}
		} else {
			let endPosition = range.end;
			if (endPosition.character === 0) {
				const prevLineIndex = endPosition.line - 1;
				const prevLineEndChar = document.lineAt(prevLineIndex).range.end.character;
				endPosition = endPosition.with({ line: prevLineIndex, character: prevLineEndChar });
				range = range.with({ end: endPosition });
			}
			const endLine = document.lineAt(endPosition.line).text;
			const endTagIndex = endLine.lastIndexOf('>', endPosition.character);
			const bothTagsOK = startTagIndex > - 1 && endTagIndex > -1;
			if (!bothTagsOK) {
				firstSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Parent, range.start, expandText, document.uri);
			} else {
				firstSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Current, range.start.with({ character: startTagIndex }), expandText, document.uri);
				lastSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Current, range.end.with({ character: endTagIndex }), undefined, document.uri);
				const firstSymbolInsideRange = firstSymbol && range.contains(firstSymbol.range);
				const lastSymbolInsideRange = lastSymbol && range.contains(lastSymbol.range);
				if (firstSymbol && lastSymbol && firstSymbolInsideRange && lastSymbolInsideRange) {
					const isSameSymbol = firstSymbol.range.isEqual(lastSymbol.range);
					const parentSymbol = XsltSymbolProvider.symbolForXMLElement(SelectionType.Parent, firstSymbol.range.start, undefined, document.uri);

					let allRangeElementsOK = true;
					if (parentSymbol) {
						if (isSameSymbol) {
							if (firstSymbol.name.startsWith('xsl:')) {
								const spacePos = firstSymbol.name.indexOf(' ');
								const realName = spacePos > -1 ? firstSymbol.name.substring(0, spacePos) : firstSymbol.name;
								allRangeElementsOK = realName !== 'xsl:param' && this.expectedElementNames.includes(realName);
							}
						} else {
							const parentSymbolLast = XsltSymbolProvider.symbolForXMLElement(SelectionType.Parent, lastSymbol.range.start, undefined, document.uri);
							allRangeElementsOK = !!parentSymbolLast && parentSymbol.range.isEqual(parentSymbolLast.range);
							if (allRangeElementsOK) {
								for (const sibling of parentSymbol.children) {
									if (sibling.kind !== vscode.SymbolKind.Array && sibling.range.end.isAfterOrEqual(firstSymbol.range.start) && sibling.range.start.isBeforeOrEqual(lastSymbol.range.end)) {
										if ((sibling.range.start.isAfterOrEqual(firstSymbol.range.start) && sibling.range.end.isAfter(lastSymbol.range.end)) ||
											(sibling.range.end.isBeforeOrEqual(lastSymbol.range.end) && sibling.range.start.isBefore(firstSymbol.range.start))) {
											allRangeElementsOK = false;
											break;
										} else if (sibling.name.startsWith('xsl:')) {
											const spacePos = sibling.name.indexOf(' ');
											const realName = spacePos > -1 ? sibling.name.substring(0, spacePos) : sibling.name;
											if (realName === 'xsl:param' || !this.expectedElementNames.includes(realName)) {
												allRangeElementsOK = false;
												break;
											}
										}
									}
								}
							}
						}
					}
					if (allRangeElementsOK) {
						firstTagName = firstSymbol.name;
						if (firstSymbol.range.isEqual(lastSymbol.range)) {
							lastSymbol = null;
							rangeTagType = RangeTagType.singleElement;
						} else {
							if (lastSymbol.range.end.isAfter(firstSymbol.range.end)) {
								rangeTagType = RangeTagType.multipleElement;
								lastTagName = lastSymbol.name;
							}
						}
					}
				}
			}
		}

		const expandTextVal: string | undefined = expandText[expandText.length - 1];

		this.actionProps = { document, range, firstSymbol, lastSymbol, expandTextVal };

		return { rangeTagType, firstTagName, lastTagName, isXPathExpression, attributeQuote };
	}

	public static getAttrStartFromSymbol(document: vscode.TextDocument, docSymbol: vscode.DocumentSymbol) {
		const fullText = document.getText(docSymbol.range);
		const sqPos = fullText.indexOf('\'');
		const dqPos = fullText.indexOf('"');
		const bothSingleAndDouble = sqPos > -1 && dqPos > -1;
		const qPos = bothSingleAndDouble ? Math.min(sqPos, dqPos) : Math.max(sqPos, dqPos);
		const startCharOfAttrValue = document.offsetAt(docSymbol.range.start) + qPos + 1;
		return startCharOfAttrValue;
	}

	public static getAttrValueFromSymbol(document: vscode.TextDocument, docSymbol: vscode.DocumentSymbol) {
		const fullText = document.getText(docSymbol.range);
		const sqPos = fullText.indexOf('\'');
		const dqPos = fullText.indexOf('"');
		const bothSingleAndDouble = sqPos > -1 && dqPos > -1;
		const qPos = bothSingleAndDouble ? Math.min(sqPos, dqPos) : Math.max(sqPos, dqPos);
		const attrValue = fullText.substring(qPos + 1, fullText.length - 1);
		const avtMatches = attrValue.match(XSLTCodeActions.regexForAVT);
		if (avtMatches) {
			const parts: string[] = [];
			avtMatches.forEach((avt) => {
				if (avt.charAt(0) === '{') {
					parts.push(avt.substring(1, avt.length - 1));
				} else {
					parts.push('\'' + avt + '\'');
				}
			});
			return parts.join('||');
		} else return '';
	}

	private createStubCodeAction(title: string): vscode.CodeAction {
		const fix = new vscode.CodeAction(title, vscode.CodeActionKind.RefactorExtract);
		return fix;
	}

	private addEditToCodeAction(codeAction: vscode.CodeAction, document: vscode.TextDocument, range: vscode.Range, text: string): vscode.CodeAction {
		const fullRange = this.extendRangeToFullLines(range);
		codeAction.edit = new vscode.WorkspaceEdit();
		//codeAction.edit.replace(document.uri, new vscode.Range(range.start, range.start.translate(0, 2)), text);
		codeAction.edit.replace(document.uri, fullRange, XSLTCodeActions.inModule(document, text));
		return codeAction;
	}

	private trimLeadingWS(text: string, charCount: number) {
		if (text.length < charCount) {
			return text.trimLeft();
		} else {
			const textPart1 = text.substring(0, charCount);
			const textPart2 = text.substring(charCount);
			return textPart1.trimLeft() + textPart2;
		}
	}

	private selectOrContentFromInstructionSymbol(document: vscode.TextDocument, elementSymbol: vscode.DocumentSymbol): { text: string; lines: number; isSelect: boolean } {
		const attributesSymbol = elementSymbol.children.find((item) => item.kind === vscode.SymbolKind.Array && item.name === 'attributes');
		if (attributesSymbol) {
			const selectAttributeSymbol = attributesSymbol.children.find((item) => item.name === 'select');
			if (selectAttributeSymbol) {
				const lines = (selectAttributeSymbol.range.end.line - selectAttributeSymbol.range.start.line) + 1;
				return { text: document.getText(selectAttributeSymbol.range), lines, isSelect: true };
			}
		}
		const childNodeSymbols = elementSymbol.children.filter((item) => item.kind !== vscode.SymbolKind.Array);
		let variableElementText = document.getText(elementSymbol.range);
		if (childNodeSymbols.length > 0) {
			if (attributesSymbol) {
				const foundAttributeRanges: vscode.Range[] = [];
				let attributesAdjacent = false;
				for (const attr of attributesSymbol.children) {
					if (attr.name === 'name' || attr.name === 'as') {
						if (foundAttributeRanges.length === 1) {
							if (attributesAdjacent) {
								foundAttributeRanges[0] = new vscode.Range(foundAttributeRanges[0].start, attr.range.end);
							} else {
								foundAttributeRanges.push(attr.range);
							}
							break;
						} else {
							foundAttributeRanges.push(attr.range);
							attributesAdjacent = true;
						}
					} else {
						attributesAdjacent = false;
					}
				}
				foundAttributeRanges.reverse();
				const elementStartPos = document.offsetAt(elementSymbol.range.start);
				for (const attrRange of foundAttributeRanges) {
					const deleteStartPos = document.offsetAt(attrRange.start) - elementStartPos;
					const deleteEndPos = document.offsetAt(attrRange.end) - elementStartPos;
					const beforeDelete2 = variableElementText.substring(0, deleteStartPos);
					const afterDelete2 = variableElementText.substring(deleteEndPos);

					variableElementText = beforeDelete2.trimRight() + afterDelete2;
				}
				variableElementText = '<xsl:sequence' + variableElementText.substring(13);
				const endTagPos = variableElementText.lastIndexOf('</');
				variableElementText = variableElementText.substring(0, endTagPos) + '</xsl:sequence>';
			}

			return { text: variableElementText, lines: 2, isSelect: false };
		}
		return { text: '', lines: 0, isSelect: false };
	}

	private addExtractFunctionEdits(codeAction: vscode.CodeAction, document: vscode.TextDocument, sourceRange: vscode.Range, targetRange: vscode.Range, finalSymbol: anyDocumentSymbol, attrParentRange: vscode.Range | null): vscode.CodeAction {
		const elementSelected = !attrParentRange;
		const forXSLTVariable = codeAction.title === XsltCodeActionKind.extractXsltVariable;
		const forXSLTemplate = codeAction.title === XsltCodeActionKind.extractXsltTemplate;
		const partialRefactor = codeAction.title === XsltCodeActionKind.extractXsltFunctionPartial || codeAction.title === XsltCodeActionKind.extractXsltFunctionFmXPathPartial;
		let fullRange = sourceRange;
		let fullRangeWithoutLeadingWS = sourceRange;
		const firstCharOnFirstLine = document.lineAt(fullRange.start.line).firstNonWhitespaceCharacterIndex;
		if (elementSelected) {
			fullRange = this.extendRangeToFullLines(sourceRange);
			fullRangeWithoutLeadingWS = fullRange.with({ start: fullRange.start.translate(0, firstCharOnFirstLine) });
		}
		const finalSymbolOnFirstLine = sourceRange.start.line === finalSymbol?.range.start.line;

		codeAction.edit = new vscode.WorkspaceEdit();
		//codeAction.edit.replace(document.uri, new vscode.Range(range.start, range.start.translate(0, 2)), text);
		const sequenceInstructionStart = '<xsl:sequence select="';
		const expandTextString = this.actionProps?.expandTextVal ? ' expand-text=' + this.actionProps.expandTextVal : '';
		const instrName = forXSLTemplate ? 'template' : forXSLTVariable ? 'variable' : 'function';
		const callName = forXSLTemplate ? 'dx:extractTemplate' : forXSLTVariable ? 'dx:extractVariable' : 'dx:extractFunction';
		const functionHeadText = `\n\n\t<xsl:${instrName} name="${callName}"${expandTextString} as="item()*">\n`;
		const functionFootText = `\n\t</xsl:${instrName}>`;
		let finalSymbolVariableName: string | null = null;

		let trimmedBodyText = '';
		const functionBodyText = document.getText(fullRange);
		const functionBodyLines = functionBodyText.trimRight().split('\n');
		let functionBodyLinesCount = functionBodyLines.length;
		const indent = elementSelected ? '\t\t' : forXSLTVariable ? '' : '\t\t\t';
		const trimmedLines = functionBodyLines.map((line) => indent + this.trimLeadingWS(line, firstCharOnFirstLine));
		const replacementIsVariable = finalSymbol && finalSymbol.name.startsWith('xsl:variable');

		if (replacementIsVariable) {
			const varNamePos = finalSymbol.name.lastIndexOf(' ');
			finalSymbolVariableName = finalSymbol.name.substring(varNamePos + 1);
			const { text: selectText, lines, isSelect } = this.selectOrContentFromInstructionSymbol(document, finalSymbol);
			const selectTextLines = selectText.split('\n');
			const trimmedSelectTextLines = selectTextLines.map((line) => '\t\t' + this.trimLeadingWS(line, firstCharOnFirstLine));
			const preFinalBodyLines = trimmedLines.slice(0, finalSymbol.range.start.line - (sourceRange.start.line));
			const preFinalBodyText = preFinalBodyLines.join('\n');
			if (isSelect) {
				trimmedSelectTextLines[0] = trimmedSelectTextLines[0].trimLeft();
				const trimmedSelectText = trimmedSelectTextLines.join('\n');
				let finalSequenceText = '\t\t<xsl:sequence';
				if (!finalSymbolOnFirstLine) {
					finalSequenceText = '\n' + finalSequenceText;
					functionBodyLinesCount++;
				}
				const separator = lines === 1 ? ' ' : '\n\t\t\t';
				trimmedBodyText = preFinalBodyText + finalSequenceText + separator + trimmedSelectText + '/>';
			} else {
				const newLine = preFinalBodyText.length > 0 ? '\n' : '';
				trimmedBodyText = preFinalBodyText + newLine + trimmedSelectTextLines.join('\n');
			}
		} else if (elementSelected || forXSLTVariable) {
			trimmedBodyText = trimmedLines.join('\n');
		} else {
			const trimmedLinesText = trimmedLines.join('\n');
			trimmedBodyText = '\t\t' + sequenceInstructionStart + '\n' + trimmedLinesText + '"/>';
			functionBodyLinesCount++; // we've added an extra line
		}

		const interimFunctionText = functionHeadText + trimmedBodyText + functionFootText;
		const { requiredArgNames, requiredParamNames, quickfixDiagnostics, addRegexMapInstruction, addMergeGroupMapInstruction } = this.findEvalContextErrors(document, functionBodyLinesCount, targetRange, interimFunctionText);
		const varTypeMap: Map<string, string> = new Map();
		const mergeNames: string[] = [];
		XsltSymbolProvider.findVariableTypeAtSymbol(finalSymbol, requiredParamNames, varTypeMap, mergeNames, document.uri);

		let fixedTrimmedBodyTextLines: string[] = [];
		let finalCorrectText: string;
		if (quickfixDiagnostics.length === 0 || partialRefactor) {
			finalCorrectText = trimmedBodyText;
		} else {
			this.fixFunctionBodyProblems(trimmedBodyText, targetRange, quickfixDiagnostics, fixedTrimmedBodyTextLines, addRegexMapInstruction);
			finalCorrectText = fixedTrimmedBodyTextLines.reverse().join('\n');
		}

		// replacement-text:
		let replacementAll = '';
		const prefixWS = this.getWhitespaceBeforeExpression(document, fullRange);
		let fnStartCharacter = -1;
		if (forXSLTemplate) {
			const ctPrefix = replacementIsVariable ? prefixWS + '\t' : prefixWS;
			const firstCtPrefix = replacementIsVariable ? ctPrefix : '';
			const addParams = requiredParamNames.length > 0;
			const selfCloseChar = addParams ? '' : '/';
			const ctReplacementStart = firstCtPrefix + '<xsl:call-template name="';
			const replacementLines: string[] = [ctReplacementStart + callName + '"' + selfCloseChar + '>'];
			fnStartCharacter = firstCharOnFirstLine + ctReplacementStart.length + 2;

			if (addParams) {
				requiredParamNames.forEach((paramName, index) => replacementLines.push(ctPrefix + `\t<xsl:with-param name="${paramName}" select="${requiredArgNames[index]}"/>`));
				replacementLines.push(ctPrefix + '</xsl:call-template>');
			}
			if (replacementIsVariable) {
				// wrap with xsl:variable instruction
				replacementLines.unshift(`<xsl:variable name="${finalSymbolVariableName}" as="item()*">`);
				replacementLines.push(prefixWS + `</xsl:variable>`);
			}
			replacementAll = replacementLines.join('\n') + "\n";
		} else {
			let replacementStart = sequenceInstructionStart;
			replacementStart = replacementIsVariable ? `<xsl:variable name="${finalSymbolVariableName}" as="item()*" select="` : replacementStart;
			const fnArgsString = requiredArgNames.map((arg) => arg).join(', ');
			const replcementFnCall = callName + '(';
			let instrText = '';
			if (forXSLTVariable) {
				replacementAll = prefixWS + '$' + callName;
				if (trimmedLines.length > 1) {
					// TODO: adjust indentedLine tabs according to nesting level:
					const indentedLine = '\n' + prefixWS + '\t';
					const indentedBodyText = indentedLine + trimmedLines.join(indentedLine);
					instrText = `<xsl:variable name="${callName}" as="item()*"\n${prefixWS}select="${indentedBodyText}"/>\n`;
				} else {
					instrText = `<xsl:variable name="${callName}" as="item()*" select="${trimmedBodyText}"/>\n`;
				}
			} else if (addRegexMapInstruction) {
				instrText = '<xsl:variable name="regex-group" select="map:merge(for $k in 0 to 99 return map:entry($k, regex-group($k)))"/>\n';
				if (elementSelected) instrText += prefixWS;
			}
			if (addMergeGroupMapInstruction) {
				instrText += `<xsl:variable name="merge-groups" select="map:merge(for $k in (${mergeNames.join(',')}) return map:entry($k, current-merge-group($k)))"/>\n`;
				if (elementSelected) instrText += prefixWS;
			}
			if (elementSelected) {
				fnStartCharacter = firstCharOnFirstLine + replacementStart.length + 2;
				replacementAll = instrText + replacementStart + replcementFnCall + fnArgsString + ')"/>\n';
			} else {
				fnStartCharacter = prefixWS.length + fullRange.start.character + 2;
				if (!forXSLTVariable) replacementAll = prefixWS + replcementFnCall + fnArgsString + ')';
				const parentStartLine = document.lineAt(attrParentRange.start.line);
				const firstCharOnFirstLine = parentStartLine.firstNonWhitespaceCharacterIndex;
				if (instrText.length > 0) {
					const wsBeforeFirstChar = parentStartLine.text.substring(0, firstCharOnFirstLine);
					instrText += wsBeforeFirstChar;
				}
				codeAction.edit.insert(document.uri, attrParentRange.start, XSLTCodeActions.inModule(document, instrText));
			}

		}
		codeAction.edit.replace(document.uri, fullRangeWithoutLeadingWS, XSLTCodeActions.inModule(document, replacementAll));

		const functionParamLines = requiredParamNames.map((argName) => {
			let argType = (argName === ExtractFunctionParams.position || argName === ExtractFunctionParams.last) ?
				'xs:integer' :
				argName === ExtractFunctionParams.currentMergeGroupMap ?
					'map(xs:string, item()*)' :
					argName === ExtractFunctionParams.regexGroup ?
						'map(xs:integer, xs:string)' :
						argName.startsWith(ExtractFunctionParams.regexGroup) ?
							'xs:string' :
							'item()*';
			const typeFromMap = varTypeMap.get(argName);
			argType = typeFromMap ? typeFromMap : argType;
			return `\t\t<xsl:param name="${argName}" as="${argType}"/>\n`;
		});

		const allFunctionText = functionHeadText + functionParamLines.join('') + finalCorrectText + functionFootText;
		if (!forXSLTVariable) {
			codeAction.edit.insert(document.uri, targetRange.end, XSLTCodeActions.inModule(document, allFunctionText));
		}
		let fnStartLineIncrement = (replacementIsVariable && forXSLTemplate) || addRegexMapInstruction ? 1 : 0;
		if (addMergeGroupMapInstruction) {
			fnStartLineIncrement++;
		} else if (forXSLTVariable) {
			fnStartLineIncrement = functionBodyLinesCount > 1 ? functionBodyLinesCount + 2 : 1;
		}
		this.executeRenameCommand(fullRange.start.line + fnStartLineIncrement, fnStartCharacter, document.uri);
		return codeAction;
	}

	private getWhitespaceBeforeRangeLine(document: vscode.TextDocument, fullRange: vscode.Range) {
		const expressionLine = document.lineAt(fullRange.start.line);
		const charIndexOfNonWSonLine = expressionLine.firstNonWhitespaceCharacterIndex;
		const prefixWS = expressionLine.text.substring(0, charIndexOfNonWSonLine);
		return prefixWS;
	}

	private getWhitespaceBeforeExpression(document: vscode.TextDocument, fullRange: vscode.Range) {
		const expressionLine = document.lineAt(fullRange.start.line);
		const charIndexOfNonWSonLine = expressionLine.firstNonWhitespaceCharacterIndex;
		const wsCharsBeforeSelection = charIndexOfNonWSonLine - fullRange.start.character;
		const prefixWS = expressionLine.text.substring(0, wsCharsBeforeSelection);
		return prefixWS;
	}

	private fixFunctionBodyProblems(trimmedBodyText: string, targetRange: vscode.Range, quickfixDiagnostics: vscode.Diagnostic[], fixedTrimmedBodyTextLines: string[], addRegexMapInstruction: boolean) {
		const finalTrimmedBodyTextLines = trimmedBodyText.split('\n');
		const firstInsertionLine = targetRange.end.line + 3;
		let currentDiagnosticPos = quickfixDiagnostics.length - 1;
		for (let line = finalTrimmedBodyTextLines.length - 1; line > -1; line--) {
			const absLine = firstInsertionLine + line;
			let currentLine = finalTrimmedBodyTextLines[line];
			while (currentDiagnosticPos > -1) {
				let currentDiagnostic = quickfixDiagnostics[currentDiagnosticPos];
				const rangeStart = currentDiagnostic.range.start.character;
				const rangeEnd = currentDiagnostic.range.end.character;
				const rangeLine = currentDiagnostic.range.start.line;
				if (rangeLine < absLine) {
					// dont goto previous diagnostic rangeLine we need to go back to the previous line
					break;
				} else {
					if (rangeLine === absLine && currentDiagnostic.code) {
						const errCode = <DiagnosticCode>currentDiagnostic.code;
						let substitution: undefined | string;
						switch (errCode) {
							case DiagnosticCode.noContextItem:
								const lineRangeText = currentLine.substring(rangeStart, rangeEnd);
								substitution = '$' + ExtractFunctionParams.context;
								if (lineRangeText === '.') {
									currentLine = currentLine.substring(0, rangeStart) + substitution + currentLine.substring(rangeEnd);
								} else {
									substitution += '/';
									currentLine = currentLine.substring(0, rangeStart) + substitution + currentLine.substring(rangeStart);
								}
								break;
							case DiagnosticCode.rootWithNoContextItem:
								// insert '$__c' before /
								substitution = `root($${ExtractFunctionParams.context})`;
								currentLine = currentLine.substring(0, rangeStart) + substitution + currentLine.substring(rangeStart);
								break;
							case DiagnosticCode.fnWithNoContextItem:
								// add context argument
								substitution = ExtractFunctionParams.context;
								const fnEnd = currentLine.indexOf(')', rangeEnd);
								if (fnEnd > -1) {
									currentLine = currentLine.substring(0, fnEnd) + '$' + substitution + currentLine.substring(fnEnd);
								}
								break;
							case DiagnosticCode.groupOutsideMerge:
								substitution = substitution ? substitution : '$' + ExtractFunctionParams.currentMergeGroupMap;
							case DiagnosticCode.rootOnlyWithNoContextItem:
								// replace
								substitution = substitution ? substitution : `root($${ExtractFunctionParams.context})`;
								currentLine = currentLine.substring(0, rangeStart) + substitution + currentLine.substring(rangeEnd);
								break;
							case DiagnosticCode.instrWithNoContextItem:
								const isXslCopy = currentDiagnostic.message.endsWith('\'xsl:copy\'');
								// append select="..."
								substitution = isXslCopy ? ` select="$${ExtractFunctionParams.context}"` : ` select="$${ExtractFunctionParams.context}/node()"`;
								currentLine = currentLine.substring(0, rangeEnd) + substitution + currentLine.substring(rangeEnd);
								break;
							case DiagnosticCode.groupOutsideForEachGroup:
								const groupRangeText = currentLine.substring(rangeStart, rangeEnd);
								switch (groupRangeText) {
									case 'current-group':
										substitution = ExtractFunctionParams.currentGroup;
										break;
									case 'current-grouping-key':
										substitution = ExtractFunctionParams.currentGroupingKey;
										break;
									case 'current-merge-group':
										substitution = ExtractFunctionParams.currentMergeGroup;
										break;
									case 'current-merge-key':
										substitution = ExtractFunctionParams.currentMergeKey;
										break;
								}
							case DiagnosticCode.currentWithNoContextItem:
								substitution = substitution ? substitution : ExtractFunctionParams.context;
							case DiagnosticCode.lastWithNoContextItem:
								substitution = substitution ? substitution : ExtractFunctionParams.last;
							case DiagnosticCode.positionWithNoContextItem:
								// replace with $var reference or root($context)
								substitution = substitution ? substitution : ExtractFunctionParams.position;
								const pEnd = currentLine.indexOf(')', rangeEnd);
								if (pEnd > -1) {
									currentLine = currentLine.substring(0, rangeStart) + '$' + substitution + currentLine.substring(pEnd + 1);
								}
								break;
							case DiagnosticCode.regexNoContextItem:
								if (currentDiagnostic.relatedInformation && !addRegexMapInstruction) {
									const groupNum = currentDiagnostic.relatedInformation[0].message;
									substitution = '$' + ExtractFunctionParams.regexGroup + '.' + groupNum;
									const fnEnd2 = currentLine.indexOf(')', rangeEnd);
									if (fnEnd2 > -1) {
										currentLine = currentLine.substring(0, rangeStart) + substitution + currentLine.substring(fnEnd2 + 1);
									}
								} else {
									substitution = '$' + ExtractFunctionParams.regexGroup; // $c.regex-group()
									currentLine = currentLine.substring(0, rangeStart) + substitution + currentLine.substring(rangeEnd);
								}
								break;
						}
					} else {
						// rangeLine > line so keep going to previous diagnostic rangeLine
					}
					currentDiagnosticPos--;
				}
			}
			fixedTrimmedBodyTextLines.push(currentLine);
		}
	}

	private findEvalContextErrors(document: vscode.TextDocument, lineCount: number, targetRange: vscode.Range, allFunctionText: string) {
		const virtualTextOriginal = document.getText();
		const virtualInseertPos = document.offsetAt(targetRange.end);
		const virtualTextUpdated = virtualTextOriginal.substring(0, virtualInseertPos) + allFunctionText + virtualTextOriginal.substring(virtualInseertPos);

		const caDocument = new CodeActionDocument(document.uri, virtualTextUpdated);
		const diagnostics = XsltSymbolProvider.instanceForXSLT!.calculateVirtualDiagnostics(caDocument);
		const fnStartLine = targetRange.end.line + 2;

		const requiredParamNames: string[] = [];
		const requiredArgNames: string[] = [];
		const quickfixDiagnostics: vscode.Diagnostic[] = [];

		let hasContextParam = false;
		let hasPosParam = false;
		let hasLastParam = false;
		let hasCurrentGroupParam = false;
		let hasCurrentGroupingKeyParam = false;
		let hasCurrentMergeParam = false;
		let hasCurrentMergeKeyParam = false;
		let addRegexMapInstruction = false;
		let addMergeGroupMapInstruction = false;
		let numberedRegexGroupParams: string[] = [];

		diagnostics.forEach((diagnostic) => {
			const errorLine = diagnostic.range.start.line;
			if (errorLine >= fnStartLine + 1 && errorLine <= fnStartLine + lineCount + 1) {
				switch (diagnostic.code) {
					case DiagnosticCode.unresolvedVariableRef:
						const varNameMatch = diagnostic.message.match(XSLTCodeActions.regexForVariable);
						if (varNameMatch && varNameMatch.length === 1) {
							const varName = varNameMatch[0].substring(1);
							if (requiredParamNames.indexOf(varName) < 0) { requiredParamNames.push(varName); requiredArgNames.push('$' + varName); }
						}
						break;
					case DiagnosticCode.groupOutsideMerge:
						addMergeGroupMapInstruction = true;
						quickfixDiagnostics.push(diagnostic);
						break;
					case DiagnosticCode.instrWithNoContextItem:
					case DiagnosticCode.fnWithNoContextItem:
					case DiagnosticCode.noContextItem:
					case DiagnosticCode.rootWithNoContextItem:
					case DiagnosticCode.rootOnlyWithNoContextItem:
					case DiagnosticCode.currentWithNoContextItem:
						quickfixDiagnostics.push(diagnostic);
						hasContextParam = true;
						break;
					case DiagnosticCode.lastWithNoContextItem:
						quickfixDiagnostics.push(diagnostic);
						hasLastParam = true;
						break;
					case DiagnosticCode.positionWithNoContextItem:
						quickfixDiagnostics.push(diagnostic);
						hasPosParam = true;
						break;
					case DiagnosticCode.groupOutsideForEachGroup:
						quickfixDiagnostics.push(diagnostic);
						const text = caDocument.getText(diagnostic.range);
						if (text === 'current-group') {
							hasCurrentGroupParam = true;
						} else if (text === 'current-grouping-key') {
							hasCurrentGroupingKeyParam = true;
						} else if (text === 'current-merge-group') {
							hasCurrentMergeParam = true;
						} else if (text === 'current-merge-key') {
							hasCurrentMergeKeyParam = true;
						}
						break;
					case DiagnosticCode.regexNoContextItem:
						const regexGroupNum = diagnostic.message.match(XSLTCodeActions.regexForRegexGroup);
						if (regexGroupNum && regexGroupNum.length === 2) {
							const groupNum = regexGroupNum[1];
							if (!numberedRegexGroupParams.includes(groupNum)) numberedRegexGroupParams.push(groupNum);
							if (numberedRegexGroupParams.length > 2) addRegexMapInstruction = true;
							const errData = [new vscode.DiagnosticRelatedInformation(new vscode.Location(document.uri, diagnostic.range), groupNum)];
							diagnostic.relatedInformation = errData;
						} else {
							addRegexMapInstruction = true;
						}
						quickfixDiagnostics.push(diagnostic);
						break;
				}
			}
		});
		// put special params before params needed for variables - unshift:
		if (hasCurrentMergeKeyParam) {
			requiredArgNames.unshift('current-merge-key()');
			requiredParamNames.unshift(ExtractFunctionParams.currentMergeKey);
		}
		if (hasCurrentMergeParam) {
			requiredArgNames.unshift('current-merge-group()');
			requiredParamNames.unshift(ExtractFunctionParams.currentMergeGroup);
		}
		if (!addRegexMapInstruction) {
			numberedRegexGroupParams.reverse().forEach((gp) => {
				requiredArgNames.unshift('regex-group(' + gp + ')');
				requiredParamNames.unshift(ExtractFunctionParams.regexGroup + '.' + gp);
			});
		}
		if (addMergeGroupMapInstruction) {
			requiredArgNames.unshift('$merge-groups');
			requiredParamNames.unshift(ExtractFunctionParams.currentMergeGroupMap);
		}
		if (addRegexMapInstruction) {
			requiredArgNames.unshift('$regex-group');
			requiredParamNames.unshift(ExtractFunctionParams.regexGroup);
		}
		if (hasCurrentGroupingKeyParam) {
			requiredArgNames.unshift('current-grouping-key()');
			requiredParamNames.unshift(ExtractFunctionParams.currentGroupingKey);
		}
		if (hasCurrentGroupParam) {
			requiredArgNames.unshift('current-group()');
			requiredParamNames.unshift(ExtractFunctionParams.currentGroup);
		}
		if (hasLastParam) {
			requiredArgNames.unshift('last()');
			requiredParamNames.unshift(ExtractFunctionParams.last);
		}
		if (hasPosParam) {
			requiredArgNames.unshift('position()');
			requiredParamNames.unshift(ExtractFunctionParams.position);
		}
		if (hasContextParam) {
			requiredArgNames.unshift('.');
			requiredParamNames.unshift(ExtractFunctionParams.context);
		}
		return { requiredArgNames, requiredParamNames, quickfixDiagnostics, addRegexMapInstruction, addMergeGroupMapInstruction };
	}

	private extendRangeToFullLines(range: vscode.Range) {
		return new vscode.Range(range.start.with({ character: 0 }), range.end.with({ line: range.end.line + 1, character: 0 }));
	}

	private executeRenameCommand(lineNumber: number, charNumber: number, uri: vscode.Uri) {
		setTimeout(() => {
			if (vscode.window.activeTextEditor) {
				const position = new vscode.Position(lineNumber, charNumber);
				vscode.window.activeTextEditor.selection = new vscode.Selection(position, position);
				vscode.commands.executeCommand(XSLTCodeActions.COMMAND_RENAME, [
					uri,
					position
				]);
			}
		}, 250);
	}

	private createCommandCodeAction(diagnostic: vscode.Diagnostic): vscode.CodeAction {
		const action = new vscode.CodeAction(`Set 'htmlParserJar' in User Settings...`, vscode.CodeActionKind.QuickFix);
		action.command = { command: XSLTCodeActions.COMMAND_SETTINGS, title: `Add 'htmlParserJar' setting`, tooltip: 'Open user settings' };
		return action;
	}
}