import { SchIncludes } from './schIncludes';
import { SchematronContext } from './schematronContext';
import { XSpecScenario } from './xspecScenario';
import { XSpecLike } from './xspecLike';
import { XSpecVariables } from './xspecVariables';
import { XSpecHrefs } from './xspecHrefs';
import { XSpecPackages } from './xspecPackages';
import * as vscode from 'vscode';
import { PackageScope } from './packageScope';
import { XsltPackages } from './xsltPackages';
import {XslLexer, LanguageConfiguration, GlobalInstructionData, GlobalInstructionType, DocumentTypes} from './xslLexer';
import { ImportPrecedence } from './importPrecedence';
import { ModulePrefixes } from './modulePrefixes';
import {GlobalsProvider} from './globalsProvider';
import * as path from 'path';
import { DefinitionData, DefinitionLocation, XsltTokenDefinitions } from './xsltTokenDefintions';
import { XsltTokenCompletions } from './xsltTokenCompletions';
import { XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { XSLTSchema, SchemaData } from './xsltSchema';
import { SchemaQuery } from './schemaQuery';
import { XsltPackage, XsltSymbolProvider } from './xsltSymbolProvider';
import { BaseToken, ExitCondition, LexPosition, TokenLevelState, XPathLexer } from './xpLexer';
import { XPathSemanticTokensProvider } from './extension';
import { DocumentChangeHandler } from './documentChangeHandler';
import { XMLConfiguration } from './languageConfigurations';
import { ItemTypeSupport } from './itemTypeSupport';
import * as url from 'url';
import { XdocReferences, XdocTarget } from './xdocReferences';
import { RecordTypes } from './recordTypes';
import { XPathQuery } from './xpathQuery';
import { XSpecGlobalParams } from './xspecGlobalParams';
import { XPathVersion } from './xpathVersion';
import { XSpecNodeNames } from './xspecNodeNames';
import { SchReferences } from './schReferences';
import { XSpecSchematron } from './xspecSchematron';
import { DcpParameters } from './dcpParameters';

interface ImportedGlobals {
	href: string;
	data: GlobalInstructionData[];
	error: boolean;
}

interface GlobalsSummary {
	globals: ImportedGlobals[];
	hrefs: string[];
}

export interface ExtractedImportData {
	allTokens: BaseToken[]; 
	globalInstructionData: GlobalInstructionData[]; 
	allImportedGlobals: GlobalInstructionData[]; 
	accumulatedHrefs: string[]; 
}

export class XsltDefinitionProvider implements vscode.DefinitionProvider, vscode.CompletionItemProvider {

	private readonly xslLexer: XslLexer;
	private xpLexer: XPathLexer | null = null;
	private gp = new GlobalsProvider();
	private docType: DocumentTypes;
	private schemaData: SchemaData|undefined;
	private languageConfig: LanguageConfiguration;

	// an XPath document that's XPath 4.0 - not the query file set to XPath 3.1 (see XPathVersion)
	private isXPath40Document(document: vscode.TextDocument) {
		return this.docType === DocumentTypes.XPath && XPathVersion.isXPath40(document);
	}

	public constructor(xsltConfiguration: LanguageConfiguration) {
		this.languageConfig = xsltConfiguration;
		this.xslLexer = new XslLexer(xsltConfiguration);
		this.xslLexer.provideCharLevelState = true;
		this.docType = xsltConfiguration.docType;
		this.schemaData = xsltConfiguration.schemaData;
	}

	private getXPLexer() {
		if (this.xpLexer === null) {
			this.xpLexer = new XPathLexer();
		}
		return this.xpLexer;
	}

	public async provideDefinition(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<DefinitionLocation | undefined> {
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };

		let extractedImportData: ExtractedImportData = await this.getImportedGlobals(document, lexPosition);
		const { allTokens, globalInstructionData, allImportedGlobals, accumulatedHrefs } = extractedImportData;
		// XSLT 4.0: a reference in a documentation note, e.g. @see my:area#2
		const noteReference = this.noteReferenceAt(document, position, globalInstructionData.concat(allImportedGlobals));
		if (noteReference) {
			const location = noteReference.target ? XsltDefinitionProvider.noteTargetLocation(document, noteReference.target) : undefined;
			if (location) {
				location.extractedImportData = extractedImportData;
			}
			return location;
		}
		// XPath 4.0: a record field, e.g. 'r' in $c?r
		const fieldLocation = XsltDefinitionProvider.recordFieldLocation(document, position, globalInstructionData.concat(allImportedGlobals));
		if (fieldLocation) {
			return fieldLocation;
		}
		// XSpec: an x:param of x:description, setting a global parameter of the stylesheet under test
		if (this.docType === DocumentTypes.XSPEC) {
			// a variable the XSpec file declares - x:variable, or x:param of x:description or x:scenario: its own definition
			// provider gives each declaration it may be (see XSpecVariables)
			if (XSpecVariables.definition(document, position)) {
				return undefined;
			}
			// x:like's label: the scenario with it
			const scenarios = XSpecLike.definition(document, position);
			if (scenarios) {
				return scenarios[0];
			}
			// x:helper's package: its file
			const helperPackage = XSpecPackages.definition(document, position);
			if (helperPackage) {
				return helperPackage;
			}
			// a file it refers to, e.g. x:import's
			const href = XSpecHrefs.hrefAt(document, document.offsetAt(position));
			if (href) {
				return new vscode.Location(vscode.Uri.file(href.filePath), new vscode.Position(0, 0));
			}
			const param =XSpecGlobalParams.paramAt(document.getText(), document.offsetAt(position), XsltDefinitionProvider.xspecPrefixOf(document), allImportedGlobals);
			const location = param ? XsltTokenDefinitions.createLocationFromInstruction(param, document) : undefined;
			if (location) {
				return location;
			}
			// an x:param of an x:call of a template it inherits from an enclosing scenario's x:call: the template's xsl:param
			const inherited = XSpecScenario.inheritedParamAt(document.getText(), document.offsetAt(position), XsltDefinitionProvider.xspecPrefixOf(document));
			const template = inherited ? globalInstructionData.concat(allImportedGlobals).find((g) => g.type === GlobalInstructionType.Template && g.name === inherited.template) : undefined;
			const paramIndex = template?.memberNames?.indexOf(inherited!.param) ?? -1;
			const paramToken = paramIndex > -1 ? template!.memberTokens?.[paramIndex] : undefined;
			if (template && paramToken) {
				const uri = template.href ? vscode.Uri.file(template.href) : document.uri;
				return new vscode.Location(uri, XsltTokenDefinitions.createRangeFromTokenVals(paramToken.line, paramToken.startCharacter + 1, paramToken.length - 2));
			}
		}

		// DCP: not in an XPath evaluated on the input documents, where a $name isn't a parameter (see DcpParameters)
		if (this.docType === DocumentTypes.DCP && DcpParameters.isInInputXPath(document.getText(), document.offsetAt(position))) {
			return undefined;
		}
		// DCP: a parameter's name in parameterRef, if or unless - its declaration
		const dcpReference = this.docType === DocumentTypes.DCP ? XsltDefinitionProvider.dcpParameterReference(document, position, globalInstructionData) : undefined;
		if (dcpReference) {
			const dcpLocation = dcpReference.definitionLocation;
			if (dcpLocation) {
				dcpLocation.extractedImportData = extractedImportData;
			}
			return dcpLocation;
		}

		return new Promise((resolve, reject) => {
			let location: DefinitionLocation|undefined = undefined;

			let isXSLT = this.docType === DocumentTypes.XSLT;
			const defnData = XsltTokenDefinitions.findDefinition(isXSLT, document, allTokens, globalInstructionData, allImportedGlobals, position);
			location = defnData.definitionLocation;
			if (location) {
				location.extractedImportData = extractedImportData;
			}

			resolve(location);
		});
	}

	public async seekDefinition(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<DefinitionData | undefined> {
		// extends provideDefinition so, if position within an instruction, it returns the instruction
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };

		let extractedImportData: ExtractedImportData = await this.getImportedGlobals(document, lexPosition);
		const { allTokens, globalInstructionData, allImportedGlobals, accumulatedHrefs } = extractedImportData;
		// XSLT 4.0: a reference in a documentation note, e.g. @see my:area#2 - as for a use of the declaration it refers to
		const noteReference = this.noteReferenceAt(document, position, globalInstructionData.concat(allImportedGlobals));
		if (noteReference) {
			const { reference, target } = noteReference;
			if (!target) {
				return undefined;
			}
			const start = document.positionAt(reference.offset);
			const inputToken: BaseToken = { line: start.line, startCharacter: start.character, length: reference.name.length, value: reference.name, tokenType: TokenLevelState.Unset };
			let defnData: DefinitionData;
			if (target.global) {
				defnData = { definitionLocation: XsltTokenDefinitions.createLocationFromInstruction(target.global, document), inputSymbol: { token: inputToken, type: target.global.type } };
			} else {
				// a parameter of the function or template: as for its declaration
				const paramLocation = XsltDefinitionProvider.noteTargetLocation(document, target)!;
				defnData = XsltTokenDefinitions.findDefinition(this.docType === DocumentTypes.XSLT, document, allTokens, globalInstructionData, allImportedGlobals, paramLocation.range.start);
				defnData.inputSymbol = { token: inputToken, type: GlobalInstructionType.Variable };
			}
			if (defnData.definitionLocation) {
				defnData.definitionLocation.extractedImportData = extractedImportData;
			}
			return defnData;
		}
		// DCP: not in an XPath evaluated on the input documents, where a $name isn't a parameter (see DcpParameters)
		if (this.docType === DocumentTypes.DCP && DcpParameters.isInInputXPath(document.getText(), document.offsetAt(position))) {
			return undefined;
		}
		// DCP: a parameter's name in parameterRef, if or unless - as for $name in its XPath
		const dcpReference = this.docType === DocumentTypes.DCP ? XsltDefinitionProvider.dcpParameterReference(document, position, globalInstructionData) : undefined;
		if (dcpReference) {
			if (dcpReference.definitionLocation) {
				dcpReference.definitionLocation.extractedImportData = extractedImportData;
			}
			return dcpReference;
		}
		// uses, such as an xsl:apply-templates mode, are not declarations
		let matchingGlobal = globalInstructionData.find(global => { 
			return global.type !== GlobalInstructionType.AccumulatorUse && global.type !== GlobalInstructionType.Mode && global.token.line === position.line &&
			position.character >= global.token.startCharacter && 
			position.character <= global.token.startCharacter + global.token.length;
		});

		return new Promise((resolve, reject) => {
			let location: DefinitionLocation|undefined = undefined;
			let defnData: DefinitionData|undefined = undefined;
			let isXSLT = this.docType === DocumentTypes.XSLT;

			if (matchingGlobal) {
				location = XsltTokenDefinitions.createLocationFromInstruction(matchingGlobal, document);
				defnData = { definitionLocation: location };
			} else {
				defnData = XsltTokenDefinitions.findDefinition(isXSLT, document, allTokens, globalInstructionData, allImportedGlobals, position);
				location = defnData.definitionLocation;
			}

			if (location) {
				location.extractedImportData = extractedImportData;
			}
			resolve(defnData);
		});
	}

	// DCP: the parameter whose name is the value of a parameterRef, if or unless attribute at the position - its
	// declaration, with the value as the reference (an XML token: its quotes are left out by Rename)
	public static dcpParameterReference(document: vscode.TextDocument, position: vscode.Position, globals: GlobalInstructionData[]): DefinitionData | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset);
		const tagEnd = text.indexOf('>', tagStart);
		if (tagStart < 0 || tagEnd < offset) {
			return undefined;
		}
		const tag = text.substring(tagStart, tagEnd);
		for (const match of tag.matchAll(/\s(parameterRef|if|unless)\s*=\s*(["'])([^"']*)\2/g)) {
			const valueStart = tagStart + match.index! + match[0].length - match[3].length - 1;
			if (offset < valueStart || offset > valueStart + match[3].length) {
				continue;
			}
			const name = match[3].trim();
			const global = globals.find((g) => (g.type === GlobalInstructionType.Variable || g.type === GlobalInstructionType.Parameter) && g.name === name);
			if (!global) {
				return undefined;
			}
			const start = document.positionAt(valueStart - 1);
			const token: BaseToken = { line: start.line, startCharacter: start.character, length: match[3].length + 2, value: match[2] + match[3] + match[2], tokenType: XsltTokenDefinitions.xsltStartTokenNumber };
			return { definitionLocation: XsltTokenDefinitions.createLocationFromInstruction(global, document), inputSymbol: { token, type: global.type } };
		}
		return undefined;
	}

	private static nameCharRgx = new RegExp(/[A-Z]|[a-z]|_|-|:/);

	// XSLT 4.0: the reference in a documentation note at the position, with what it refers to, if anything
	private noteReferenceAt(document: vscode.TextDocument, position: vscode.Position, globals: GlobalInstructionData[]) {
		if (this.docType !== DocumentTypes.XSLT) {
			return undefined;
		}
		const text = document.getText();
		const reference = XdocReferences.at(text, document.offsetAt(position));
		return reference ? { reference, target: XdocReferences.resolve(reference, globals, text, undefined, reference.inOverride ? PackageScope.overriddenBy(text, globals) : [])[0] } : undefined;
	}

	// the location of the name of the declaration a note's reference refers to
	public static noteTargetLocation(document: vscode.TextDocument, target: XdocTarget): DefinitionLocation | undefined {
		if (target.global) {
			return XsltTokenDefinitions.createLocationFromInstruction(target.global, document);
		}
		const text = document.getText();
		const nameOffset = RecordTypes.attributeValueOffset(text, target.paramOffset + 1, 'name');
		const name = RecordTypes.attributeOfElementAt(text, target.paramOffset + 1, 'name');
		if (nameOffset === undefined || !name) {
			return undefined;
		}
		const start = document.positionAt(nameOffset);
		return new vscode.Location(document.uri, new vscode.Range(start, start.translate(0, name.length)));
	}

	// the declaration of the record field at the position, e.g. on 'r' in $c?r: the field within the record type - or for
	// a record type declared in an imported module, its xsl:item-type declaration
	private static recordFieldLocation(document: vscode.TextDocument, position: vscode.Position, globals: GlobalInstructionData[]): DefinitionLocation | undefined {
		const reference = XsltTokenDiagnostics.recordFieldAt(document, position);
		if (!reference) {
			return undefined;
		} else if (reference.field.nameOffset !== undefined) {
			const start = document.positionAt(reference.field.nameOffset);
			return new vscode.Location(document.uri, new vscode.Range(start, start.translate(0, reference.field.name.length)));
		}
		const itemType = globals.find((g) => g.type === GlobalInstructionType.ItemType && g.name === reference.record.name);
		return itemType ? XsltTokenDefinitions.createLocationFromInstruction(itemType, document) : undefined;
	}

	// the symbols of the XML context file, for element and attribute name completions - computed here if they're not
	// cached yet, e.g. when VS Code restores the context file's editor at startup without its symbols being requested
	public static async contextFileSymbols(uri: vscode.Uri): Promise<vscode.DocumentSymbol[] | undefined> {
		let symbols = XsltSymbolProvider.documentSymbols.get(uri);
		if (!symbols) {
			// the cache is keyed by Uri object: look for another Uri object for the same file
			const uriString = uri.toString();
			for (const [cachedUri, cachedSymbols] of XsltSymbolProvider.documentSymbols) {
				if (cachedUri.toString() === uriString) {
					symbols = cachedSymbols;
					break;
				}
			}
		}
		if (!symbols) {
			try {
				const contextDocument = await vscode.workspace.openTextDocument(uri);
				symbols = await new XsltSymbolProvider(XMLConfiguration.configuration, null).getDocumentSymbols(contextDocument, false);
				if (symbols) {
					XsltSymbolProvider.documentSymbols.set(uri, symbols);
				}
			} catch {
				// e.g. the file no longer exists
			}
		}
		return symbols;
	}

	public static functionInstructionFromDocPosition(document: vscode.TextDocument, position: vscode.Position) {
		let fnName: string | undefined;
		let fnInstruction: GlobalInstructionData | undefined;
		const line = document.lineAt(position.line).text;
		let startIndex = 0;
		for (startIndex = position.character; startIndex > 0; startIndex--) {
			const c = line.charAt(startIndex);
			if (!XsltDefinitionProvider.nameCharRgx.test(c)) {
				break;
			}				
		}
		let endIndex = 0;
		let isFunction = false;
		for (endIndex = position.character + 1; endIndex < line.length; endIndex++) {
			const c = line.charAt(endIndex);
			if (!XsltDefinitionProvider.nameCharRgx.test(c)) {
				if (c === '(') {
					isFunction = true;
				}
				break;
			}				
		}
		if (isFunction) {
			fnName = line.substring(startIndex + 1, endIndex);
			const token: BaseToken = { line: position.line, startCharacter: startIndex + 1, length: endIndex - (startIndex + 1), tokenType: 0, value: fnName};
			fnInstruction = { token: token, idNumber: -1, name: fnName, type: GlobalInstructionType.Function, href: url.fileURLToPath(document.uri.toString())};
		}
		return fnInstruction;
	}

	public async getImportedGlobals(document: vscode.TextDocument, lexPosition: LexPosition) {
		let allTokens: BaseToken[] = [];
		let globalInstructionData: GlobalInstructionData[] = [];
		let prefixBindings: Map<string, string> | undefined;
		if (this.docType === DocumentTypes.XPath) {
			allTokens = this.getXPLexer().analyse(document.getText(), ExitCondition.None, lexPosition);
			globalInstructionData = XPathSemanticTokensProvider.getGlobalInstructionData();
		} else {
			allTokens = this.xslLexer.analyse(document.getText());
			globalInstructionData = this.xslLexer.globalInstructionData;
			prefixBindings = SchIncludes.withContext(document, this.xslLexer.prefixBindings);
		}

		const xsltPackages: XsltPackage[] = XsltPackages.all();

		// Import/include XSLT - ensuring no duplicates
		const localImportedHrefs = XsltSymbolProvider.importSymbolHrefs;
		let { importedGlobals1, accumulatedHrefs }: { importedGlobals1: ImportedGlobals[]; accumulatedHrefs: string[] } =
		 await XsltSymbolProvider.processTopLevelImports(false, this.xslLexer, localImportedHrefs, document, globalInstructionData, xsltPackages);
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

		let allImportedGlobals: GlobalInstructionData[] = [];

		globalsSummary0.globals.forEach((globals) => {
			if (globals.error) {
				// ignore 
			} else {
				globals.data.forEach((global) => {
					global['href'] = globals.href;
					allImportedGlobals.push(global);
				});
			}
		});
		if (this.docType !== DocumentTypes.XPath) {
			allImportedGlobals = XsltSymbolProvider.withPackageComponents(document, globalInstructionData, allImportedGlobals, xsltPackages);
		}
		ModulePrefixes.toModule(allImportedGlobals, prefixBindings);
		// highest import precedence first: the first declaration with a name is the one used
		allImportedGlobals = ImportPrecedence.sort(allImportedGlobals, document.fileName);
		return { allTokens, globalInstructionData, allImportedGlobals, accumulatedHrefs };
	}

	public async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken, context: vscode.CompletionContext): Promise<vscode.CompletionItem[] | vscode.CompletionList | undefined> {
		// an XSpec file with no outermost element yet: x:description
		const xspecRoot = this.docType === DocumentTypes.XSPEC ? XSpecScenario.rootCompletions(document, position) : undefined;
		if (xspecRoot) {
			return xspecRoot;
		}
		// XSpec: in a Schematron test's expectation, the schema's assertion, report or rule ids, roles or contexts
		const schematronIds = this.docType === DocumentTypes.XSPEC ? XSpecSchematron.completions(document, position) : undefined;
		if (schematronIds) {
			return new vscode.CompletionList(schematronIds, false);
		}
		// Schematron: in a reference, e.g. is-a or extends' rule, the ids it can refer to (see SchReferences)
		const schIds = this.docType === DocumentTypes.SCH ? SchReferences.completions(document, position) : undefined;
		if (schIds) {
			return new vscode.CompletionList(schIds, false);
		}
		let result = await this.completionItems(document, position, token, context);
		// in a module whose prefix for XSLT is another, e.g. xslt, the items with that prefix - or in an XSpec file, the items
		// with its prefix for XSpec, e.g. t (see XsltTokenDiagnostics.xsltElementName)
		// - or in a Schematron file, with its prefix for Schematron, or none (see SchSchema)
		const isXSpec = this.docType === DocumentTypes.XSPEC;
		const isSch = this.docType === DocumentTypes.SCH;
		const fromPrefix = isXSpec ? 'x' : isSch ? 'sch' : 'xsl';
		const prefix = isXSpec ? XsltDefinitionProvider.xspecPrefixOf(document) : isSch ? XsltTokenDiagnostics.schPrefixOf(document.getText()) :
			this.docType !== DocumentTypes.XPath ? XsltTokenDiagnostics.xsltPrefixOf(document) : 'xsl';
		if (result && prefix !== fromPrefix) {
			result = Array.isArray(result) ? XsltDefinitionProvider.withXsltPrefix(result, prefix, fromPrefix) :
				new vscode.CompletionList(XsltDefinitionProvider.withXsltPrefix(result.items, prefix, fromPrefix), result.isIncomplete);
		}
		if (result) {
			XsltDefinitionProvider.fitToPrefixedWord(Array.isArray(result) ? result : result.items, document, position);
		}
		return result;
	}

	// the prefix of an XSpec file's x:description, e.g. t for t:description - x if it has none
	public static xspecPrefixOf(document: vscode.TextDocument) {
		return /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*<([\w.-]+):description\b/.exec(document.getText())?.[1] ?? 'x';
	}

	// copies of the items - which may be shared - with each name with the prefix xsl, in the label and the text inserted,
	// with the prefix (see RecordTypes.withXsltPrefix) - no prefix where it's '', e.g. for a Schematron file
	private static withXsltPrefix(items: vscode.CompletionItem[], prefix: string, fromPrefix = 'xsl'): vscode.CompletionItem[] {
		const text = (value: string) => fromPrefix === 'xsl' ? RecordTypes.withXsltPrefix(value, prefix) :
			value.replace(new RegExp(`(?<![\\w.:-])${fromPrefix}:`, 'g'), prefix ? prefix + ':' : '');
		return items.map((item) => {
			const copy: vscode.CompletionItem = Object.assign(new vscode.CompletionItem(''), item);
			copy.label = typeof item.label === 'string' ? text(item.label) : { ...item.label, label: text(item.label.label) };
			if (typeof item.insertText === 'string') {
				copy.insertText = text(item.insertText);
			} else if (item.insertText) {
				copy.insertText = new vscode.SnippetString(text(item.insertText.value));
			}
			if (item.filterText) {
				copy.filterText = text(item.filterText);
			}
			if (item.textEdit) {
				copy.textEdit = new vscode.TextEdit(item.textEdit.range, text(item.textEdit.newText));
			}
			copy.additionalTextEdits = item.additionalTextEdits?.map((edit) => new vscode.TextEdit(edit.range, text(edit.newText)));
			return copy;
		});
	}

	// The language's word pattern takes a QName as one word, prefix and all (e.g. 'fn:co'), and an item without a
	// range of its own is filtered by - and replaces - the word. An item whose label has no prefix (e.g. the
	// built-in function 'count') is given a range of the word's local part, after its ':', instead
	public static fitToPrefixedWord(items: vscode.CompletionItem[], document: vscode.TextDocument, position: vscode.Position) {
		const wordRange = document.getWordRangeAtPosition(position);
		if (!wordRange) {
			return;
		}
		const typed = document.getText(new vscode.Range(wordRange.start, position));
		const colon = typed.lastIndexOf(':');
		if (colon < 1) {
			return;
		}
		const localStart = wordRange.start.translate(0, colon + 1);
		const range = { inserting: new vscode.Range(localStart, position), replacing: new vscode.Range(localStart, wordRange.end) };
		for (const item of items) {
			const label = typeof item.label === 'string' ? item.label : item.label.label;
			if (!item.range && !label.includes(':')) {
				item.range = range;
			}
		}
	}

	private async completionItems(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken, context: vscode.CompletionContext): Promise<vscode.CompletionItem[] | vscode.CompletionList | undefined> {
		const keepNameTests = true;
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		let symbolsForXPath: vscode.DocumentSymbol[] = [];

		let allTokens: BaseToken[] = [];
		let globalInstructionData: GlobalInstructionData[] = [];
		let prefixBindings: Map<string, string> | undefined;
		let uri: vscode.Uri|undefined;
		// this.xslLexer is a single instance shared by every completion request for this language,
		// so any value read off it (or off this.languageConfig) must be captured into a local
		// variable immediately - i.e. before the first `await` below - otherwise an overlapping
		// completion request (fired while this one is still awaiting) can overwrite it first,
		// and this request would read back that other request's data instead of its own.
		let attNames: string[] = [];
		let nodeNames: string[] = [];
		let localLanguageConfig = this.languageConfig;
		let queryContext: typeof XsltSymbolProvider.queryContext;
		const isCommaTrigger = DocumentChangeHandler.consumeCommaTrigger(document, position);
		if (this.docType === DocumentTypes.XPath) {
			// in the 'Find Nodes with XPath' query file, an expression indented under others runs on their results: names in
			// that context. Found as if a character were typed at the cursor - its line may have only the indent so far.
			// Before the expression at the cursor is analysed: the lexer is shared, and its tokens with it
			if (XPathQuery.isQueryFile(document)) {
				const line = document.lineAt(position.line).text;
				const lines = document.getText().split('\n');
				lines[position.line] = line.substring(0, position.character) + 'x' + line.substring(position.character);
				const chain = XPathQuery.chainAt(lines.join('\n'), position.line);
				if (chain && chain.length > 1) {
					const lexer = this.getXPLexer();
					const chainTokens = chain.slice(0, -1).map((e) => lexer.analyse(XPathQuery.withoutProlog(e.text).xpath, ExitCondition.None, { line: 0, startCharacter: 0, documentOffset: 0 }));
					queryContext = XsltSymbolProvider.chainContextTokens(chainTokens, XPathSemanticTokensProvider.getGlobalInstructionData(), XPathVersion.getQueryFileMode() === 'pattern');
				}
			}
			// the expression at the cursor on its own
			const text = XPathQuery.isQueryFile(document) ? XPathQuery.separateBlockAt(document.getText(), position.line) : document.getText();
			allTokens = this.getXPLexer().analyse(text, ExitCondition.None, lexPosition);
			globalInstructionData = XPathSemanticTokensProvider.getGlobalInstructionData();
			// names from the XML file: for the query file, the one it runs on - otherwise the XML context file, as shown
			// in the status bar
			uri = XPathQuery.isQueryFile(document) ? XPathQuery.target : DocumentChangeHandler.lastActiveXMLNonXSLUri ?? undefined;
		} else {
			if (this.docType === DocumentTypes.XSLT || this.docType === DocumentTypes.DCP) {
				if ( DocumentChangeHandler.lastActiveXMLNonXSLUri) {
					uri = DocumentChangeHandler.lastActiveXMLNonXSLUri;
				}
			} else if (this.docType === DocumentTypes.SCH) {
				// Schematron: the names of the data it validates - its schema's XML context file, chosen or inferred (see
				// SchematronContext) - else the last XML file viewed, not a schema
				const schema = SchematronContext.schemaOf(document.uri);
				const dataFile = schema ? SchematronContext.contextFor(schema)?.file : undefined;
				const lastXml = DocumentChangeHandler.lastActiveXMLNonXSLUri;
				uri = dataFile ? vscode.Uri.file(dataFile) : lastXml && !/\.sch$/i.test(lastXml.fsPath) ? lastXml : undefined;
			} else {
				uri = DocumentChangeHandler.lastActiveXMLEditor?.document.uri;
			}
			allTokens = this.xslLexer.analyse(document.getText(), keepNameTests);
			globalInstructionData = this.xslLexer.globalInstructionData;
			prefixBindings = SchIncludes.withContext(document, this.xslLexer.prefixBindings);
			attNames = this.xslLexer.attributeNameTests ? this.xslLexer.attributeNameTests : [];
			nodeNames = this.xslLexer.elementNameTests ? this.xslLexer.elementNameTests : [];
			this.languageConfig['isVersion4'] = this.xslLexer.isXSLT40;
			localLanguageConfig = { ...this.languageConfig };
		}

		if (this.docType === DocumentTypes.XSPEC) {
			// the names of the test data and the documents its hrefs refer to - not XSpec's own (see XSpecNodeNames)
			symbolsForXPath = await XSpecNodeNames.symbols(document, (fileUri) => XsltDefinitionProvider.contextFileSymbols(fileUri));
		} else if (uri) {
			const lastSymbols = await XsltDefinitionProvider.contextFileSymbols(uri);
			if (lastSymbols) {
				symbolsForXPath = lastSymbols;
			}
		}
		
		const xsltPackages: XsltPackage[] = XsltPackages.all();

		// Import/include XSLT - ensuring no duplicates
		const localImportedHrefs = XsltSymbolProvider.importSymbolHrefs;
		let { importedGlobals1, accumulatedHrefs }:
			{ importedGlobals1: ImportedGlobals[]; accumulatedHrefs: string[] }
			= await XsltSymbolProvider.processTopLevelImports(false, this.xslLexer, localImportedHrefs, document, globalInstructionData, xsltPackages);


		let globalsSummary0: GlobalsSummary = {globals: importedGlobals1, hrefs: accumulatedHrefs};
		const maxImportLevel = 20;

		let processNestedGlobals = async () => {
			let level = 0;
			while (globalsSummary0.hrefs.length > 0 && level < maxImportLevel && !token.isCancellationRequested) {
				globalsSummary0 = await XsltSymbolProvider.processImportedGlobals(xsltPackages, globalsSummary0.globals, accumulatedHrefs, level === 0);
				level++;
			}
		};

		await processNestedGlobals();

		if (token.isCancellationRequested) {
			// a newer completion request has superseded this one - don't resolve with a stale result
			return undefined;
		}

		return new Promise((resolve, reject) => {
			let allImportedGlobals: GlobalInstructionData[] = [];

			globalsSummary0.globals.forEach((globals) => {
				if (globals.error) {
					// ignore 
				} else {
					globals.data.forEach((global) => {
						global['href'] = globals.href;
						allImportedGlobals.push(global);
					});
				}		
			});
			if (this.docType !== DocumentTypes.XPath) {
				allImportedGlobals = XsltSymbolProvider.withPackageComponents(document, globalInstructionData, allImportedGlobals, xsltPackages);
			}
			ModulePrefixes.toModule(allImportedGlobals, prefixBindings);
			// highest import precedence first: the first declaration with a name is the one used
			allImportedGlobals = ImportPrecedence.sort(allImportedGlobals, document.fileName);
			// Schematron: sch:let and sch:param too (see SchConfiguration)
			let xslVariable = this.docType === DocumentTypes.SCH ? localLanguageConfig.variableElementNames : ['xsl:variable', 'xsl:param'];

			let completions: vscode.CompletionItem[]|undefined;
			// XSLT 4.0: within a documentation note - an xsl:note with format="xdoc-md" - only its tags and parameter names
			const noteCompletions = this.docType === DocumentTypes.XSLT ? XsltTokenCompletions.getNoteCompletions(document, position, globalInstructionData.concat(allImportedGlobals)) : undefined;
			if (noteCompletions) {
				resolve(noteCompletions.length > 0 ? new vscode.CompletionList(noteCompletions, false) : undefined);
				return;
			}
			const isXSLT40 = localLanguageConfig.isVersion4 && this.docType === DocumentTypes.XSLT;
			// record and enumeration types - also before XSLT 4.0, with the setting (see ItemTypeSupport)
			const hasItemTypes = ItemTypeSupport.isEnabled(!!localLanguageConfig.isVersion4) && this.docType === DocumentTypes.XSLT;
			// XSLT 4.0: within the fixed-namespaces attribute, its tokens
			const fixedNamespaceTokens = this.docType === DocumentTypes.XSLT && localLanguageConfig.isVersion4 ? XsltTokenCompletions.getFixedNamespacesCompletions(document, position) : undefined;
			if (fixedNamespaceTokens) {
				resolve(new vscode.CompletionList(fixedNamespaceTokens, false));
				return;
			}
			// within element(...) or attribute(...): only the names, from the XML context file and the stylesheet
			const kindTestNames = this.docType === DocumentTypes.XSLT || this.docType === DocumentTypes.XPath ?
				XsltTokenCompletions.getKindTestNameCompletions(document, position, symbolsForXPath, nodeNames, attNames, !!localLanguageConfig.isVersion4 || this.isXPath40Document(document)) : undefined;
			if (kindTestNames) {
				resolve(new vscode.CompletionList(kindTestNames, false));
				return;
			}
						// XPath 4.0 record types: the next entry of a map constructor
			// - and the options of a built-in function, e.g. parse-json($json, map { |, in any XSLT version - or a system-property() name
			const recordEntries = XsltTokenCompletions.getRecordEntryCompletions(document, allTokens, position, globalInstructionData, allImportedGlobals) ??
				XsltTokenCompletions.getSystemPropertyCompletions(document, position);
			// an empty select, for an enumeration type or xs:boolean
			// or the test of an xsl:when in an xsl:switch on an enumeration type - xsl:switch is XSLT 4.0
			const selectValues = !recordEntries && hasItemTypes ? XsltTokenCompletions.getSelectValueCompletions(document, position, globalInstructionData, allImportedGlobals) ??
				(isXSLT40 ? XsltTokenCompletions.getSwitchCaseCompletions(document, position, globalInstructionData, allImportedGlobals) : undefined) : undefined;
			// an argument of a user-defined function, or the value of a typed let binding, for an enumeration type or xs:boolean
			const argumentValues = !recordEntries && !selectValues && hasItemTypes ? XsltTokenCompletions.getArgumentValueCompletions(document, allTokens, position, globalInstructionData, allImportedGlobals) : undefined;
			// XPath 4.0 keyword arguments, e.g. ex:area(2, scale := 2) - the names of the called function's parameters
			const keywordArguments = (isXSLT40 || this.isXPath40Document(document)) && !recordEntries && !argumentValues?.inString ?
				XsltTokenCompletions.getKeywordArgumentCompletions(document, allTokens, position, this.docType === DocumentTypes.XPath, globalInstructionData, allImportedGlobals) : undefined;
			// a '{' that starts an attribute or text value template - not an XPath token, as one in an expression is,
			// e.g. of a map constructor - is followed by any XPath expression, so it has all the completions
			const braceStart = position.character > 0 ? position.translate(0, -1) : undefined;
			const isValueTemplateStart = !!braceStart && document.getText(new vscode.Range(braceStart, position)) === '{' &&
				!allTokens.some((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber && t.line === braceStart.line && t.startCharacter === braceStart.character);
			if (recordEntries || selectValues || (isCommaTrigger && !isValueTemplateStart) || argumentValues?.inString) {
				// triggered by a ',', '{', ':' or quote, or within a string literal: only these completions
				const items = recordEntries ?? selectValues ?? (argumentValues?.items ?? []).concat(keywordArguments?.items ?? []);
				resolve(items && items.length > 0 ? new vscode.CompletionList(items, true) : undefined);
				return;
			}
			// XSLT 4.0: an attribute of an xsl:record for a field of its record type, before the other completions
			const recordAttributes = isXSLT40 ? XsltTokenCompletions.getRecordAttributeCompletions(document, position, globalInstructionData, allImportedGlobals) : undefined;
			// the key attribute of an xsl:map-entry for a record type
			const mapEntryKeys = hasItemTypes ? XsltTokenCompletions.getMapEntryKeyCompletions(document, position, globalInstructionData, allImportedGlobals) : undefined;
			if (mapEntryKeys) {
				resolve(mapEntryKeys.length > 0 ? new vscode.CompletionList(mapEntryKeys, true) : undefined);
				return;
			}
			// set only while they're worked out: another request's may come next
			XsltSymbolProvider.queryContext = queryContext;
			try {
				completions = XsltTokenCompletions.getCompletions(localLanguageConfig, symbolsForXPath, xslVariable, attNames, nodeNames, document, allTokens, globalInstructionData, allImportedGlobals, position);
			} finally {
				XsltSymbolProvider.queryContext = undefined;
			}
			if (completions && (this.docType === DocumentTypes.XSLT || this.docType === DocumentTypes.XPath)) {
				// after an operand, only keyword operators - or at the start of an expression, snippets for 'for', 'let' etc. too
				completions = XsltTokenCompletions.adjustExpressionCompletions(document, allTokens, position, !!localLanguageConfig.isVersion4 || this.isXPath40Document(document), completions);
			}
			// xsl:map-entry elements for a record type, before the other element completions
			const mapEntryElements = hasItemTypes ? XsltTokenCompletions.getMapEntryElementCompletions(document, position, globalInstructionData, allImportedGlobals) : undefined;
			if (mapEntryElements && mapEntryElements.length > 0) {
				completions = mapEntryElements.concat(completions ?? []);
			}
			// an xsl:with-param for each parameter of the called template not already passed
			const withParamElements = this.docType === DocumentTypes.XSLT ? XsltTokenCompletions.getWithParamElementCompletions(document, position, globalInstructionData, allImportedGlobals) :
				this.docType === DocumentTypes.XSPEC ? XsltTokenCompletions.getXSpecParamElementCompletions(document, position, XsltDefinitionProvider.xspecPrefixOf(document), globalInstructionData, allImportedGlobals) : undefined;
			if (withParamElements && withParamElements.length > 0) {
				completions = withParamElements.concat(completions ?? []);
			}
			// XSpec: in x:description, an x:param for each global parameter of the stylesheet under test not set yet
			const globalParamElements = this.docType === DocumentTypes.XSPEC ? XSpecGlobalParams.completions(document, position, XsltDefinitionProvider.xspecPrefixOf(document), allImportedGlobals) : undefined;
			if (globalParamElements && globalParamElements.length > 0) {
				completions = globalParamElements.concat(completions ?? []);
			}
			// XSpec: a scenario for each declaration of the module tested that has none yet
			const scenarioElements = this.docType === DocumentTypes.XSPEC ? XSpecScenario.scenarioCompletions(document, position) : undefined;
			if (scenarioElements && scenarioElements.length > 0) {
				completions = scenarioElements.concat(completions ?? []);
			}
			// in an xsl:override, a declaration overriding each component of the package
			const overrides = this.docType === DocumentTypes.XSLT ? XsltTokenCompletions.getOverrideCompletions(document, position) : undefined;
			if (overrides && overrides.length > 0) {
				completions = overrides.concat(completions ?? []);
			}
			if (argumentValues) {
				completions = argumentValues.items.concat(completions ?? []);
			}
			if (keywordArguments && keywordArguments.items.length > 0) {
				// after a keyword argument, only keyword arguments can follow
				completions = keywordArguments.keywordsOnly ? keywordArguments.items : keywordArguments.items.concat(completions ?? []);
			}
			if (recordAttributes && recordAttributes.length > 0) {
				completions = recordAttributes.concat(completions ?? []);
			}
			// an xsl:map or xsl:record for a record type, before the other element completions
			const recordMaps = isXSLT40 ? XsltTokenCompletions.getRecordMapElementCompletions(document, position, globalInstructionData, allImportedGlobals) : undefined;
			if (recordMaps) {
				completions = recordMaps.concat(completions ?? []);
			}
			// mark incomplete: these completions depend on surrounding code (variable scope, node
			// context etc.), not just a static list to prefix-filter, so VS Code must call this
			// provider again for every further keystroke rather than reusing/filtering this list.
			// Safe now that the nodeNameTest completion branch no longer degrades to a near-empty
			// list once more than one character of an identifier has been typed (see the
			// `requiredChar > token.startCharacter` fix in XsltTokenCompletions.getCompletions).
			resolve(completions ? new vscode.CompletionList(completions, true) : undefined);
		});

	}
}