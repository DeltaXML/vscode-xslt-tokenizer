/**
 *  Copyright (c) 2025 DeltaXignia Ltd. and others.
 *
 *  Contributors:
 *  DeltaXML Ltd. - xsltTokenDiagnostics
 */
import { XProcCompletions } from './xprocCompletions';
import { xprocFunctionData } from './xprocFunctionDetails';
import { XProcScope } from './xprocScope';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { XSpecScenario } from './xspecScenario';
import { XSpecLike } from './xspecLike';
import { XSpecSourceMap } from './xspecSourceMap';
import { XSpecSnippets } from './xspecSnippets';
import { SchSnippets } from './schSnippets';
import { XslLexerLight } from './xslLexerLight';
import { XslLexer, XMLCharState, XSLTokenLevelState, GlobalInstructionData, GlobalInstructionType, DocumentTypes, LanguageConfiguration } from './xslLexer';
import { CharLevelState, TokenLevelState, BaseToken, Data } from './xpLexer';
import { XPathBranches } from './xpathBranches';
import { FunctionData, XSLTnamespaces } from './functionData';
import { XsltTokenDiagnostics } from './xsltTokenDiagnostics';
import { XPathFunctionDetails } from './xpathFunctionDetails';
import { SchemaQuery } from './schemaQuery';
import { XSLTSnippets, Snippet } from './xsltSnippets';
import { XsltSymbolProvider, XsltPackage } from './xsltSymbolProvider';
import { XsltPackages } from './xsltPackages';
import { XSLTConfiguration } from './languageConfigurations';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { XMLDocumentFormattingProvider } from './xmlDocumentFormattingProvider';
import { RecordField, RecordType, RecordTypes, TemplateParamType } from './recordTypes';
import { FunctionOptions } from './functionOptions';
import { XdocNotes } from './xdocNote';
import { PackageScope } from './packageScope';
import { ItemTypeSupport } from './itemTypeSupport';
import { FixedNamespaces } from './fixedNamespaces';
import { XPathVersion } from './xpathVersion';
import { XmlCompletions } from './xmlCompletions';

enum TagType {
	XSLTstart,
	XMLstart,
	XSLTvar,
	Start,
	NonStart
}

enum AttributeType {
	None,
	Variable,
	InstructionName,
	InstructionMode,
	UseAttributeSets,
	UseAccumulators,
	ExcludeResultPrefixes,
	Xmlns,
	UseCharacterMaps
}

interface XSLTToken extends BaseToken {
	tagType?: TagType;
}

// the tokens of the attribute that sets the context of an element's content: the match of an xsl:template (a pattern), or the
// select of an xsl:for-each or xsl:iterate - as indexes of the start and end tokens of its value
export interface ContextRange {
	start: number;
	end: number;
	isPattern: boolean;
}

export interface ElementData {
	contextRange?: ContextRange;
	variables: VariableData[];
	currentVariable?: VariableData;
	xpathVariableCurrentlyBeingDefined?: boolean;
	identifierToken: XSLTToken;
	symbolName: string;
	symbolID: string;
	childSymbols: vscode.DocumentSymbol[];
	namespacePrefixes: string[];
}
export interface XPathData {
	token: BaseToken;
	variables: VariableData[];
	preXPathVariable: boolean;
	xpathVariableCurrentlyBeingDefined: boolean;
	function?: BaseToken;
	functionArity?: number;
	isRangeVar?: boolean;
	// the exact keyword text ('for'/'let'/'some'/'every') that pushed this range-var scope -
	// captured directly at push time since token.value isn't populated for these keyword tokens
	// (their text has to be read via XsltTokenDiagnostics.getTextForToken(document) instead)
	rangeVarKeyword?: string;
	awaitingArity: boolean;
	tokenIndex?: number;
	// see XPathBranches
	opensBranch?: boolean;
	branch?: string;
}

export interface VariableData {
	token: BaseToken;
	name: string;
	uri?: string;
	index: number;
	// For xsl:variable/xsl:param declarations only: the token index where the
	// bound expression (the select attribute's value) actually begins. This is
	// captured directly while scanning the element's attributes so that
	// fetchXPathVariableTokens doesn't have to guess a fixed offset from the
	// name attribute, which breaks whenever another attribute (e.g. as=) sits
	// between name= and select=. Left undefined for XPath-level let/for/anonymous
	// function range-variable bindings, which continue to use the index+2 offset.
	selectExprStartIndex?: number;
}

export class XsltTokenCompletions {
	static readonly xsltStartTokenNumber = XslLexer.getXsltStartTokenNumber();
	static extXPathVariables: Map<string, string> = new Map();
	private static readonly xslInclude = 'xsl:include';
	private static readonly xslImport = 'xsl:import';
	private static readonly xmlChars = ['lt', 'gt', 'quot', 'apos', 'amp'];


	private static readonly xslFunction = 'xsl:function';

	private static readonly xslNameAtt = 'name';
	private static readonly xslModeAtt = 'mode';
	private static readonly useAttSet = 'use-attribute-sets';
	private static readonly xslUseAttSet = 'xsl:use-attribute-sets';
	private static readonly useAccumulators = 'use-accumulators';
	private static readonly excludePrefixes = 'exclude-result-prefixes';
	private static readonly xslExcludePrefixes = 'xsl:exclude-result-prefixes';
	private static readonly sequenceTypes = FunctionData.simpleTypes.concat(Data.nodeTypesBrackets, Data.nonFunctionTypesBrackets);
	// XPath 3.1 has no jnode() item type
	private static readonly sequenceTypes31 = XsltTokenCompletions.sequenceTypes.filter((t) => t !== 'jnode()');

	// XSLT 4.0 named item types, declared with xsl:item-type - set for each getCompletions call
	private static itemTypeNames: string[] = [];
	// the named item types that may be atomic, for 'cast as' and 'castable as', e.g. as="enum('a', 'b')"
	private static atomicItemTypeNames: string[] = [];

	private static sequenceTypesFor(docType: DocumentTypes) {
		if (docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XPath && !XsltTokenCompletions.xpath31)) {
			return XsltTokenCompletions.itemTypeNames.concat(XsltTokenCompletions.sequenceTypes, ['record()', 'enum()']);
		}
		// before XSLT 4.0, with the setting: the named item types, and record and enumeration types
		return XsltTokenCompletions.hasItemTypes(docType) ? XsltTokenCompletions.itemTypeNames.concat(XsltTokenCompletions.sequenceTypes31, ['record()', 'enum()']) : XsltTokenCompletions.sequenceTypes31;
	}

	private static isXSLTDocType(docType: DocumentTypes) {
		return docType === DocumentTypes.XSLT40 || docType === DocumentTypes.XSLT;
	}

	// XSLT 4.0 named item types, record and enumeration types, and xsl:note - also before 4.0, with the setting
	private static hasItemTypes(docType: DocumentTypes) {
		return docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XSLT && ItemTypeSupport.isEnabledBefore40());
	}

	// the quote character for string literals in the XPath at the completion position - set for each getCompletions call
	private static stringQuote = '\'';

	// XPath 4.0 item types inserted as snippets, with placeholders within the brackets
	private static typeSnippet(name: string): vscode.SnippetString | undefined {
		const q = XsltTokenCompletions.stringQuote;
		switch (name) {
			case 'record()':
				return new vscode.SnippetString('record(${1:field1} as ${2:xs:string}, ${3:field2} as ${4:xs:string})');
			case 'enum()':
				return new vscode.SnippetString(`enum(${q}\${1:value1}${q}, ${q}\${2:value2}${q})`);
			default:
				return undefined;
		}
	}

	private static setItemTypeNames(docType: DocumentTypes, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]) {
		const itemTypes = XsltTokenCompletions.hasItemTypes(docType) ? globalInstructionData.concat(importedInstructionData).filter((g) => g.type === GlobalInstructionType.ItemType) : [];
		const names = (list: GlobalInstructionData[]) => list.map((g) => g.name).filter((name, index, all) => all.indexOf(name) === index);
		XsltTokenCompletions.itemTypeNames = names(itemTypes);
		const nonAtomic = /^\s*\(?\s*(record|map|array|function|fn|element|attribute|document-node|node|item|text|comment|processing-instruction|namespace-node|jnode|gnode)\s*\(/;
		XsltTokenCompletions.atomicItemTypeNames = names(itemTypes.filter((g) => g.declaredType && !nonAtomic.test(g.declaredType)));
	}
	private static readonly doubleParts = ['castable as', 'cast as', 'instance of', 'treat as'];
	private static useIxslFunctions = false;

	public static getCompletions = (languageConfig: LanguageConfiguration, xpathDocSymbols: vscode.DocumentSymbol[], xslVariable: string[], attNameTests: string[], elementNameTests: string[], document: vscode.TextDocument, allTokens: BaseToken[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], position: vscode.Position): vscode.CompletionItem[] | undefined => {
		let schemaQuery: SchemaQuery | undefined;
		let lineNumber = -1;
		let docType = languageConfig.isVersion4 ? DocumentTypes.XSLT40 : languageConfig.docType;
		let isXSLT = docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40;
		XsltTokenCompletions.xspecXPath40 = docType === DocumentTypes.XSPEC && XsltTokenDiagnostics.isXSpecXPath40(document.getText());
		XsltTokenCompletions.xpath31 = docType === DocumentTypes.XPath && !XPathVersion.isXPath40(document);
		// XSpec: the x:variable and x:param elements in scope where the cursor is, as XSpec scopes them - read only if a
		// variable is completed
		// XSpec, run-as="external": the functions and global variables of the stylesheet tested can't be used in XPath
		// expressions, as the linter reports - only called with x:call, so its completion of names has them all
		const xspecCallable = importedInstructionData;
		const xspecExternal = docType === DocumentTypes.XSPEC && document.uri.scheme === 'file' ? XsltTokenDiagnostics.xspecExternalModulesOf(document.getText(), document.fileName) : undefined;
		if (xspecExternal) {
			const usableInXPath = [GlobalInstructionType.Variable, GlobalInstructionType.Parameter, GlobalInstructionType.Function];
			importedInstructionData = importedInstructionData.filter((instruction) => !usableInXPath.includes(instruction.type) || !instruction.href ||
				![...xspecExternal].some((module) => XSpecSourceMap.samePath(module, instruction.href!)));
		}
		XsltTokenCompletions.scopedVariables = docType === DocumentTypes.XSPEC && document.uri.scheme === 'file' ?
			() => XSpecLike.variablesInScope(document.getText(), document.fileName, document.offsetAt(position)) :
			docType === DocumentTypes.XPROC ? () => XProcScope.variablesAt(document.getText(), document.offsetAt(position)) : undefined;
		let resultCompletions: vscode.CompletionItem[] | undefined;
		let inScopeVariablesList: VariableData[] = [];
		let xpathVariableCurrentlyBeingDefined = false;
		let elementStack: ElementData[] = [];
		let inScopeXPathVariablesList: VariableData[] = [];
		let anonymousFunctionParamList: VariableData[] = [];
		let xpathStack: XPathData[] = [];
		let tagType = TagType.NonStart;
		let attType = AttributeType.None;
		// XSpec: the attribute of x:call whose value is a name, 'template' or 'function'
		let xspecCallAttribute: string | undefined;
		let tagElementName = '';
		let startTagToken: XSLTToken | null = null;
		let preXPathVariable = false;
		let anonymousFunctionParams = false;
		let variableData: VariableData | null = null;
		let xsltVariableDeclarations: BaseToken[] = [];
		let prevToken: BaseToken | null = null;
		let includeOrImport = false;
		let tagIdentifierName: string = '';
		let tagAttributeNames: string[] = [];
		let tagXmlnsNames: string[] = [];
		let rootXmlnsBindings: [string, string][] = [];
		let inheritedPrefixes: string[] = [];
		let globalVariableData: VariableData[] = [];
		let incrementFunctionArity = false;
		let onRootStartTag = true;
		let rootXmlnsName: string | null = null;
		let xsltPrefixesToURIs = new Map<string, XSLTnamespaces>();
		let namedTemplates: Map<string, string[]> = new Map();
		let globalModes: string[] = ['#current', '#default'];
		let attNameText: string = '';
		XsltTokenCompletions.useIxslFunctions = false;
		XsltTokenCompletions.setItemTypeNames(docType, globalInstructionData, importedInstructionData);
		XsltTokenCompletions.stringQuote = XsltTokenCompletions.stringLiteralQuote(document.getText(), document.offsetAt(position));

		let tagExcludeResultPrefixes: { token: BaseToken; prefixes: string[] } | null = null;
		let requiredLine = position.line;
		let requiredChar = position.character;
		let isOnRequiredToken = false;
		let awaitingRequiredArity = false;
		let keepProcessing = false;
		let isOnStartOfRequiredToken = false;
		let currentXSLTIterateParams: string[][] = [];
		// see VariableData.selectExprStartIndex: track, while scanning an
		// xsl:variable/xsl:param start-tag's attributes, the token index where the
		// select attribute's embedded XPath expression begins.
		let awaitingSelectExprStart = false;
		let pendingSelectExprIndex: number | undefined = undefined;
		// see ContextRange: the attribute of the start-tag being scanned that sets the context for its content
		let awaitingContextStart: boolean | 'pattern' = false;
		let inContextValue = false;
		let pendingContext: ContextRange | undefined;
		// the elements above the cursor, for the context of a relative path - see XsltSymbolProvider.getCompletionNodeNames
		XsltSymbolProvider.contextElementStack = isXSLT ? elementStack : undefined;
		// don't include imported for path completions:
		let allInstructionData = globalInstructionData;
		const lastTokenIndex = allTokens.length - 1;

		if (languageConfig.isVersion4) {
			schemaQuery = new SchemaQuery(XSLTConfiguration.schemaData4);
		} else if (languageConfig.schemaData) {
			// before XSLT 4.0, with the setting, the schema has xsl:item-type
			schemaQuery = new SchemaQuery(docType === DocumentTypes.XSLT && ItemTypeSupport.isEnabledBefore40() ? ItemTypeSupport.schemaData30() : languageConfig.schemaData);
		}
		let index = -1;
		for (let token of allTokens) {
			index++;
			lineNumber = token.line;
			let isOnRequiredLine = lineNumber === requiredLine;
			if (resultCompletions) {
				return resultCompletions;
			}
			let overranPos = !keepProcessing && (lineNumber > requiredLine || (lineNumber === requiredLine && token.startCharacter > requiredChar));
			if (docType === DocumentTypes.XPath && index === lastTokenIndex && requiredChar > token.startCharacter + token.length) {
				const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
				resultCompletions = XsltTokenCompletions.getXPathCompletions(docType, prevToken, token, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStack);
				if (!XsltTokenCompletions.isKindType(resultCompletions)) {
					resultCompletions = resultCompletions.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
				}
				return resultCompletions;
			}
			if (prevToken) {
				if (overranPos) {
					let treatAsXML = token.tokenType >= XsltTokenCompletions.xsltStartTokenNumber && prevToken.tokenType >= XsltTokenCompletions.xsltStartTokenNumber;
					if (treatAsXML) {
						let prevXmlTokenType = <XSLTokenLevelState>(prevToken.tokenType - XsltTokenCompletions.xsltStartTokenNumber);
						switch (prevXmlTokenType) {
							case XSLTokenLevelState.attributeValue:
								if (prevToken.line === requiredLine && prevToken.startCharacter + prevToken.length > requiredChar) {
									// we're within the attribute value
								} else {
									resultCompletions = XsltTokenCompletions.getXSLTAttributeCompletions(schemaQuery, position, tagElementName, tagAttributeNames, document);
								}
								break;
							case XSLTokenLevelState.elementName:
							case XSLTokenLevelState.xslElementName:
							case XSLTokenLevelState.attributeName:
								resultCompletions = XsltTokenCompletions.getXSLTAttributeCompletions(schemaQuery, position, tagElementName, tagAttributeNames, document);
								break;
						}
					} else {
						let prev2Token = prevToken.tokenType === TokenLevelState.operator ? allTokens[index - 2] : null;
						const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
						resultCompletions = XsltTokenCompletions.getXPathCompletions(docType, prev2Token, prevToken, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStack);
						if (!XsltTokenCompletions.isKindType(resultCompletions)) {
							resultCompletions = resultCompletions.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
						}
					}
				}
			}
			if (overranPos) {
				return resultCompletions;
			}

			isOnRequiredToken = isOnRequiredLine && requiredChar >= token.startCharacter && requiredChar <= (token.startCharacter + token.length);
			isOnStartOfRequiredToken = isOnRequiredToken && requiredChar === token.startCharacter;
			// if (isOnRequiredToken) {
			// 	console.log('--------- on required token ---------');
			// 	console.log('column:' + (position.character + 1) + ' text: ' + token.value + ' prev: ' + prevToken?.value);
			// 	console.log('tokenValue ' + token.value + ' type: ' + TokenLevelState[token.tokenType]);
			// }
			let isXMLToken = token.tokenType >= XsltTokenCompletions.xsltStartTokenNumber;
			if (!isXMLToken && token.tokenType === TokenLevelState.operator && token.value === '=?>' && isOnRequiredLine && requiredChar >= token.startCharacter + token.length &&
				/^\s*$/.test(document.lineAt(lineNumber).text.substring(token.startCharacter + token.length, requiredChar)) &&
				(XsltTokenCompletions.isXPath40(docType) || XsltTokenCompletions.hasItemTypes(docType))) {
				// XPath 4.0: the fields of a record, for a method call on a value declared with a record type, e.g. $c =?>
				const record = XsltTokenCompletions.lookupRecordType(document, allTokens, index, inScopeXPathVariablesList, xpathStack, inScopeVariablesList, elementStack, globalVariableData, globalInstructionData, importedInstructionData);
				if (record) {
					return XsltTokenCompletions.getRecordFieldCompletions(record, XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData));
				}
			}
			if (!isXMLToken && awaitingSelectExprStart) {
				// first embedded-XPath token of the select attribute's value
				pendingSelectExprIndex = index;
				awaitingSelectExprStart = false;
			}
			if (!isXMLToken && awaitingContextStart) {
				pendingContext = { start: index, end: index, isPattern: awaitingContextStart === 'pattern' };
				awaitingContextStart = false;
				inContextValue = true;
			} else if (!isXMLToken && inContextValue && pendingContext) {
				pendingContext.end = index;
			}
			if (isXMLToken) {
				// the end of the value's tokens: its closing quote, or the next attribute
				inContextValue = false;
				inScopeXPathVariablesList = [];
				xpathVariableCurrentlyBeingDefined = false;
				// preserve a reference to the pre-reset xpathStack: the closing quote of an XPath-bearing
				// attribute value is itself an XML token, so by the time its own case below runs,
				// xpathStack has already been wiped - but a value sitting right at that boundary (e.g.
				// "select=\"let $p := 22 |\"", cursor right before the closing quote) still needs it.
				const xpathStackAtValueBoundary = xpathStack;
				xpathStack = [];
				preXPathVariable = false;
				let xmlCharType = <XMLCharState>token.charType;
				let xmlTokenType = <XSLTokenLevelState>(token.tokenType - XsltTokenCompletions.xsltStartTokenNumber);
				switch (xmlTokenType) {
					case XSLTokenLevelState.xslElementName:
						tagElementName = XsltTokenDiagnostics.xsltElementName(XsltTokenDiagnostics.getTextForToken(lineNumber, token, document), document);
						if (tagType === TagType.Start) {
							if (tagElementName === 'xsl:iterate') {
								currentXSLTIterateParams.push([]);
							}
							tagType = (xslVariable.indexOf(tagElementName) > -1) ? TagType.XSLTvar : TagType.XSLTstart;
							let xsltToken: XSLTToken = token;
							xsltToken['tagType'] = tagType;
							startTagToken = token;

							if (!includeOrImport && tagType !== TagType.XSLTvar && elementStack.length === 1) {
								includeOrImport = tagElementName === XsltTokenCompletions.xslImport || tagElementName === XsltTokenCompletions.xslInclude;
							}
						}
						if (isOnRequiredToken) {
							// the tag name itself is still being typed (nothing follows it yet), so the
							// token-scan never reaches an exact match for the '<' punctuation token above -
							// without this, the loop falls through to the "past a complete element name"
							// fallback further down, which wrongly offers attribute completions instead.
							if (elementStack.length === 0) {
								resultCompletions = XsltTokenCompletions.getXSLTSnippetCompletions(languageConfig.rootElementSnippets, true);
							} else {
								const symbolId = elementStack[elementStack.length - 1].symbolID;
								resultCompletions = XsltTokenCompletions.getXSLTTagCompletions(document, docType, languageConfig, schemaQuery, position, elementStack, inScopeVariablesList, symbolId);
							}
						}
						break;
					case XSLTokenLevelState.elementName:
						tagElementName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
						if (tagType === TagType.Start) {
							tagType = TagType.XMLstart;
							startTagToken = token;
						}
						if (isOnRequiredToken) {
							// see the matching comment in the xslElementName case above
							if (elementStack.length === 0) {
								resultCompletions = XsltTokenCompletions.getXSLTSnippetCompletions(languageConfig.rootElementSnippets, true);
							} else {
								const symbolId = elementStack[elementStack.length - 1].symbolID;
								resultCompletions = XsltTokenCompletions.getXSLTTagCompletions(document, docType, languageConfig, schemaQuery, position, elementStack, inScopeVariablesList, symbolId);
							}
						}
						break;
					case XSLTokenLevelState.xmlText:
						if (isOnRequiredToken) {
							const isTVT = !!prevToken && prevToken?.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber;
							if (isTVT) {
								let prev2Token = prevToken?.tokenType === TokenLevelState.operator ? allTokens[index - 2] : null;
								const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
								resultCompletions = XsltTokenCompletions.getXPathCompletions(docType, prev2Token, prevToken, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStack);
								if (!XsltTokenCompletions.isKindType(resultCompletions)) {
									resultCompletions = resultCompletions.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
								}
							} else if (XsltTokenCompletions.isInEmptyBraces(document, position) && (docType === DocumentTypes.XPROC ? XProcCompletions.isExpandText(document, position) : XsltTokenCompletions.isExpandText(document, position))) {
								// the lexer has no tokens for an empty text value template, e.g. <p>{|}</p>
								resultCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData)
									.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
							}
						}
						break;
					case XSLTokenLevelState.xmlPunctuation:
						switch (xmlCharType) {
							case XMLCharState.lSt:
								if (isOnRequiredToken) {
									if (elementStack.length === 0) {
										resultCompletions = XsltTokenCompletions.getXSLTSnippetCompletions(languageConfig.rootElementSnippets, true);
									} else {
										const symbolId = elementStack[elementStack.length - 1].symbolID;
										resultCompletions = XsltTokenCompletions.getXSLTTagCompletions(document, docType, languageConfig, schemaQuery, position, elementStack, inScopeVariablesList, symbolId);
									}
								}
								tagAttributeNames = [];
								tagXmlnsNames = [];
								tagIdentifierName = '';
								variableData = null;
								tagElementName = '';
								tagExcludeResultPrefixes = null;
								tagType = TagType.Start;
								awaitingSelectExprStart = false;
								pendingSelectExprIndex = undefined;
								pendingContext = undefined;
								break;
							case XMLCharState.rStNoAtt:
							case XMLCharState.rSt:
							case XMLCharState.rSelfCt:
							case XMLCharState.rSelfCtNoAtt:
								// start-tag ended, we're now within the new element scope:
								awaitingContextStart = false;
								if (variableData !== null && pendingSelectExprIndex !== undefined) {
									variableData.selectExprStartIndex = pendingSelectExprIndex;
								}
								if (isOnRequiredToken) {
									resultCompletions = XsltTokenCompletions.getXSLTAttributeCompletions(schemaQuery, position, tagElementName, tagAttributeNames, document);
								}
								tagAttributeNames = [];
								if (isXSLT && onRootStartTag) {
									rootXmlnsBindings.forEach((prefixNsPair) => {
										let pfx = prefixNsPair[0];
										let namespaceURI = prefixNsPair[1];
										let xsltType = FunctionData.namespaces.get(namespaceURI);
										if (xsltType !== undefined) {
											xsltPrefixesToURIs.set(pfx, xsltType);
										}
									});
								}
								onRootStartTag = false;
								let orginalPrefixes = inheritedPrefixes.slice();
								tagXmlnsNames.forEach((attName) => {
									// only need 'xmlns:pfx' - not default xmlns
									if (attName.length > 6) {
										let prefix = attName.substring(6);
										if (inheritedPrefixes.indexOf(prefix) < 0) {
											inheritedPrefixes.push(prefix);
										}
									}
								});
								let problem = false;
								if (tagExcludeResultPrefixes) {
									let missingPrefix;
									if (!(tagExcludeResultPrefixes.prefixes.length === 1 && tagExcludeResultPrefixes.prefixes[0] === '#all')) {
										missingPrefix = tagExcludeResultPrefixes.prefixes.find((pfx) => {
											if (pfx !== '#default' && inheritedPrefixes.indexOf(pfx) < 0) return pfx;
										});
									}
								}

								if (xmlCharType === XMLCharState.rStNoAtt || xmlCharType === XMLCharState.rSt) {
									// on a start tag
									if (tagElementName === 'xsl:accumulator') {
										inScopeVariablesList.push({ token: token, name: 'value', index: index });
									} else if (tagElementName === 'xsl:catch') {
										XsltTokenDiagnostics.xsltCatchVariables.forEach((catchVar) => {
											inScopeVariablesList.push({ token: token, name: catchVar, index: index });
										});
									}
									let inheritedPrefixesCopy = inheritedPrefixes.slice();
									// if top-level element add global variables - these include following variables also:
									let newVariablesList = elementStack.length === 0 ? globalVariableData : inScopeVariablesList;
									//let newVariablesList = inScopeVariablesList;
									if (variableData !== null) {
										if (elementStack.length > 1) {
											xsltVariableDeclarations.push(variableData.token);
										}
										if (startTagToken) {
											// if a top-level element, use global variables instad of inScopeVariablesList;
											elementStack.push({
												namespacePrefixes: inheritedPrefixesCopy, currentVariable: variableData, variables: newVariablesList,
												symbolName: tagElementName, symbolID: tagIdentifierName, identifierToken: startTagToken, childSymbols: [], contextRange: pendingContext
											});
										}
									} else if (startTagToken) {
										elementStack.push({ namespacePrefixes: inheritedPrefixesCopy, variables: newVariablesList, symbolName: tagElementName, symbolID: tagIdentifierName, identifierToken: startTagToken, childSymbols: [], contextRange: pendingContext });
									}
									// copy (not reuse) newVariablesList so that variables still in scope (e.g. from
									// an enclosing xsl:template) remain visible for completions inside this element,
									// while leaving the snapshot on elementStack untouched for restoration on close
									inScopeVariablesList = newVariablesList.slice();
									newVariablesList = [];
									tagType = TagType.NonStart;

								} else {
									// self-closed tag: xmlns declarations on this are no longer in scope
									inheritedPrefixes = orginalPrefixes;
									if (variableData !== null) {
										if (elementStack.length > 1) {
											inScopeVariablesList.push(variableData);
											xsltVariableDeclarations.push(variableData.token);
										} else {
											inScopeVariablesList = globalVariableData;
										}
									}
									if (startTagToken) {

									}
								}

								break;
							case XMLCharState.rCt:
								// end of an element close-tag:
								if (elementStack.length > 0) {
									let poppedData = elementStack.pop();
									if (tagElementName === 'xsl:iterate' && currentXSLTIterateParams.length > 0) {
										currentXSLTIterateParams.pop();
									}
									if (poppedData) {
										if (poppedData.symbolName !== tagElementName) {
											// not well-nested
											if (elementStack.length > 0 && elementStack[elementStack.length - 1].symbolName === tagElementName) {
												// recover for benefit of outline view
												poppedData = elementStack.pop();
											}
										}
									}
									if (poppedData) {
										inheritedPrefixes = poppedData.namespacePrefixes.slice();

										inScopeVariablesList = (poppedData) ? poppedData.variables : [];
										if (poppedData.currentVariable) {
											inScopeVariablesList.push(poppedData.currentVariable);
										}
									}
								}
								break;
							case XMLCharState.lPi:
								if (isOnRequiredToken) {
									resultCompletions = XsltTokenCompletions.createPiTypeCompletions();
								}
								break;
						}
						break;

					case XSLTokenLevelState.attributeName:
					case XSLTokenLevelState.xmlnsName:
						rootXmlnsName = null;
						attNameText = XsltTokenDiagnostics.xsltAttributeName(XsltTokenDiagnostics.getTextForToken(lineNumber, token, document), document);
						// track the select attribute of an xsl:variable/xsl:param so its bound
						// expression's start token can be captured precisely (see VariableData.selectExprStartIndex)
						awaitingSelectExprStart = tagType === TagType.XSLTvar && xmlTokenType === XSLTokenLevelState.attributeName && attNameText === 'select';
						awaitingContextStart = false;
						if (isXSLT && xmlTokenType === XSLTokenLevelState.attributeName) {
							if (tagElementName === 'xsl:template' && attNameText === 'match') {
								awaitingContextStart = 'pattern';
							} else if ((tagElementName === 'xsl:for-each' || tagElementName === 'xsl:iterate') && attNameText === 'select') {
								awaitingContextStart = true;
							}
						}
						let problemReported = false;

						if (!problemReported) {
							if (tagAttributeNames.indexOf(attNameText) > -1) {
								//
							} else {
								if (xmlTokenType === XSLTokenLevelState.xmlnsName) {
									tagXmlnsNames.push(attNameText);
									if (onRootStartTag) {
										rootXmlnsName = attNameText;
										if (attNameText === 'xmlns:ixsl' && schemaQuery) {
											schemaQuery.useIxsl = true;
											XsltTokenCompletions.useIxslFunctions = true;
										}
									}
								} else {
									tagAttributeNames.push(attNameText);
								}
							}
						}
						if (xmlTokenType === XSLTokenLevelState.attributeName) {
							if (tagType === TagType.XSLTvar) {
								attType = attNameText === XsltTokenCompletions.xslNameAtt ? AttributeType.Variable : AttributeType.None;
							} else if (tagType === TagType.XSLTstart && isXSLT) {
								if (attNameText === XsltTokenCompletions.xslNameAtt) {
									attType = AttributeType.InstructionName;
								} else if (attNameText === XsltTokenCompletions.xslModeAtt) {
									attType = AttributeType.InstructionMode;
								} else if (attNameText === XsltTokenCompletions.useAttSet) {
									attType = AttributeType.UseAttributeSets;
								} else if (attNameText === XsltTokenCompletions.useAccumulators) {
									attType = AttributeType.UseAccumulators;
								} else if (attNameText === 'use-character-maps') {
									attType = AttributeType.UseCharacterMaps;
								} else if (attNameText === XsltTokenCompletions.excludePrefixes || attNameText === XsltTokenCompletions.xslExcludePrefixes) {
									attType = AttributeType.ExcludeResultPrefixes;
								} else {
									attType = AttributeType.None;
								}
							} else if (attNameText === XsltTokenCompletions.xslUseAttSet) {
								attType = AttributeType.UseAttributeSets;
							} else if (tagType === TagType.XSLTstart && docType === DocumentTypes.XSPEC) {
								// XSpec: the names of the stylesheet under test's templates, functions and modes, and of a called
								// template's parameters
								const isCallName = tagElementName === 'x:call' && (attNameText === 'template' || attNameText === 'function');
								xspecCallAttribute = isCallName ? attNameText : undefined;
								attType = isCallName || (tagElementName === 'x:param' && attNameText === 'name') ? AttributeType.InstructionName :
									tagElementName === 'x:context' && attNameText === 'mode' ? AttributeType.InstructionMode : AttributeType.None;
							}
						} else {
							attType = AttributeType.Xmlns;
						}
						break;
					case XSLTokenLevelState.attributeValue:
						let fullVariableName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
						let variableName = fullVariableName.substring(1, fullVariableName.length - 1);
						if (rootXmlnsName !== null) {
							let prefix = rootXmlnsName.length === 5 ? '' : rootXmlnsName.substr(6);
							rootXmlnsBindings.push([prefix, variableName]);
						}
						switch (attType) {
							case AttributeType.Variable:
								tagIdentifierName = variableName;
								if (elementStack.length > 2) {
									let parentElemmentName = elementStack[elementStack.length - 1].symbolName;
									if (parentElemmentName === 'xsl:iterate' && tagElementName === 'xsl:param') {
										currentXSLTIterateParams[currentXSLTIterateParams.length - 1].push(variableName);
									}
								}
								variableData = { token: token, name: variableName, index: index };
								break;
							case AttributeType.InstructionName:
								let slashPos = variableName.lastIndexOf('/');
								if (slashPos > 0) {
									// package name may be URI
									variableName = variableName.substring(slashPos + 1);
								}
								tagIdentifierName = variableName;

								if (isOnRequiredToken) {
									if (tagElementName === 'xsl:use-package') {
										resultCompletions = XsltTokenCompletions.getPackageNameCompletions(document, position);
									} else if (tagElementName === 'xsl:call-template' || (tagElementName === 'x:call' && xspecCallAttribute === 'template')) {
										resultCompletions = XsltTokenCompletions.getSpecialCompletions(GlobalInstructionType.Template, globalInstructionData, xspecCallable);
									} else if (tagElementName === 'x:call' && xspecCallAttribute === 'function') {
										resultCompletions = XsltTokenCompletions.getSpecialCompletions(GlobalInstructionType.Function, globalInstructionData, xspecCallable);
									} else if ((tagElementName === 'xsl:with-param' || tagElementName === 'x:param') && elementStack.length > 0) {
										// get name attribute of parent
										let parentElemment = elementStack[elementStack.length - 1];
										if (parentElemment.symbolName === 'xsl:next-iteration' && currentXSLTIterateParams.length > 0) {
											resultCompletions = XsltTokenCompletions.getSimpleInsertCompletions(currentXSLTIterateParams[currentXSLTIterateParams.length - 1], vscode.CompletionItemKind.Variable);
										} else {
											let templateName = parentElemment.symbolID;
											resultCompletions = XsltTokenCompletions.getSpecialCompletions(GlobalInstructionType.Template, globalInstructionData, importedInstructionData, templateName);
										}
									} else if (languageConfig.docType === DocumentTypes.DCP && languageConfig.resourceNames && tagElementName === 'resource') {
										let varCompletionStrings = languageConfig.resourceNames;
										resultCompletions = XsltTokenCompletions.getSimpleInsertCompletions(varCompletionStrings, vscode.CompletionItemKind.Variable);
									} else if (languageConfig.docType === DocumentTypes.DCP && languageConfig.featureNames && tagElementName === 'feature') {
										let varCompletionStrings = languageConfig.featureNames;
										resultCompletions = XsltTokenCompletions.getSimpleInsertCompletions(varCompletionStrings, vscode.CompletionItemKind.Variable);
									} else if (languageConfig.docType === DocumentTypes.DCP && languageConfig.propertyNames && tagElementName === 'property') {
										let varCompletionStrings = languageConfig.propertyNames;
										resultCompletions = XsltTokenCompletions.getSimpleInsertCompletions(varCompletionStrings, vscode.CompletionItemKind.Variable);
									} else if (XsltTokenCompletions.isInEmptyBraces(document, position)) {
										// an empty attribute value template, e.g. xsl:element name="{|}"
										resultCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData)
											.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
									} else {
										resultCompletions = [];
									}
								}
								break;
							case AttributeType.InstructionMode:
								if (tagIdentifierName === '') {
									tagIdentifierName = variableName;
								}
								if (isOnRequiredToken) {
									let completionStrings: string[] = [];
									globalInstructionData.forEach((item) => {
										if (item.type === GlobalInstructionType.Mode || item.type === GlobalInstructionType.ModeInstruction || item.type === GlobalInstructionType.ModeTemplate) {
											if (completionStrings.indexOf(item.name) === -1 && item.name.charAt(0) !== '#') {
												completionStrings.push(item.name);
											}
										}
									});
									importedInstructionData.forEach((importItem) => {
										if (importItem.type === GlobalInstructionType.Mode || importItem.type === GlobalInstructionType.ModeInstruction || importItem.type === GlobalInstructionType.ModeTemplate) {
											if (completionStrings.indexOf(importItem.name) === -1 && importItem.name.charAt(0) !== '#') {
												completionStrings.push(importItem.name);
											}
										}
									});
									if (XsltTokenCompletions.useIxslFunctions && tagElementName === 'xsl:template') {
										completionStrings = completionStrings.concat(FunctionData.ixslEventName);
									}
									let allCompletions = XsltTokenCompletions.getSimpleInsertCompletions(completionStrings, vscode.CompletionItemKind.Constant);
									let labels: string[] = tagElementName === 'x:context' ? ['default'] : tagElementName === 'xsl:apply-templates' ? ['default', 'current'] : ['default', 'current', 'all'];
									XsltTokenCompletions.createNonAlphanumericCompletions(document, position, labels, allCompletions);
									resultCompletions = allCompletions;
								}
								break;
							case AttributeType.UseAttributeSets:
								if (isOnRequiredToken) {
									resultCompletions = XsltTokenCompletions.getSpecialCompletions(GlobalInstructionType.AttributeSet, globalInstructionData, importedInstructionData);
								}
								break;
							case AttributeType.UseAccumulators:
								if (isOnRequiredToken) {
									let allCompletions = XsltTokenCompletions.getSpecialCompletions(GlobalInstructionType.Accumulator, globalInstructionData, importedInstructionData);
									XsltTokenCompletions.createNonAlphanumericCompletions(document, position, ['all'], allCompletions);
									resultCompletions = allCompletions;
								}
								break;
							case AttributeType.UseCharacterMaps:
								if (isOnRequiredToken) {
									resultCompletions = XsltTokenCompletions.getSpecialCompletions(GlobalInstructionType.CharacterMap, globalInstructionData, importedInstructionData);
								}
								break;
							case AttributeType.ExcludeResultPrefixes:
								let excludePrefixes = variableName.split(/\s+/);
								tagExcludeResultPrefixes = { token: token, prefixes: excludePrefixes };
								break;
							case AttributeType.Xmlns:
								break;
							default:
								if (isOnRequiredToken) {
									if (tagAttributeNames.length > 0) {
										let attName = tagAttributeNames[tagAttributeNames.length - 1];
										if (languageConfig.docType === DocumentTypes.DCP && (attName === 'parameterRef' || attName === 'if' || attName === 'unless')) {
											let varCompletionStrings: string[] = [];
											globalInstructionData.forEach((instruction) => {
												if (instruction.type === GlobalInstructionType.Variable || instruction.type === GlobalInstructionType.Parameter) {
													if (varCompletionStrings.indexOf(instruction.name) < 0) {
														varCompletionStrings.push(instruction.name);
													}
												}
											});
											resultCompletions = XsltTokenCompletions.getSimpleInsertCompletions(varCompletionStrings, vscode.CompletionItemKind.Variable);
										} else if (
											// XProc: by the element, and for a step, the type of its option
											(docType === DocumentTypes.XPROC && XProcCompletions.isXPathValue(document, position)) ||
											(languageConfig.expressionAtts && languageConfig.expressionAtts.indexOf(attName) !== -1 && !(attName === 'use' && (tagElementName === 'xsl:context-item' || tagElementName === 'xsl:global-context-item'))) ||
											// an attribute value template: the cursor is at its closing '}', after an expression
											(fullVariableName.startsWith('}') && prevToken && prevToken?.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber) ||
											// or within empty braces, which have no tokens - in the attribute of a literal result element, or an
											// attribute value template attribute of an XSLT instruction
											((tagType === TagType.XMLstart || !!languageConfig.avtAtts?.includes(attName)) && XsltTokenCompletions.isInEmptyBraces(document, position))) {
											// this is the closing quote of the attribute's value, i.e. we're right at
											// the end of the XPath expression - xpathStack was already reset to []
											// a few lines up (it's an XML-classified token), so use the preserved
											// pre-reset reference to still see e.g. an enclosing for/let/some/every scope
											let prev2Token = allTokens[index - 2];
											const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStackAtValueBoundary, xpathDocSymbols, elementNameTests, attNameTests);
											resultCompletions = XsltTokenCompletions.getXPathCompletions(docType, prev2Token, prevToken, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStackAtValueBoundary);
											if (!XsltTokenCompletions.isKindType(resultCompletions)) {
												resultCompletions = resultCompletions.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStackAtValueBoundary, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
											}
										} else {
											if (attName === 'as') {
												let completionStrings = XsltTokenCompletions.sequenceTypesFor(docType);
												resultCompletions = XsltTokenCompletions.getSimpleInsertCompletions(completionStrings, vscode.CompletionItemKind.TypeParameter);
											} else if (attName === 'package-version' && tagElementName === 'xsl:use-package') {
												resultCompletions = XsltTokenCompletions.getPackageVersionCompletions(document, position);
											} else {
												resultCompletions = XsltTokenCompletions.getXSLTAttributeValueCompletions(schemaQuery, position, tagElementName, attName);
											}
										}
									}
								}
								break;
						}
						attType = AttributeType.None;
						break;
					case XSLTokenLevelState.dtd:
						if (isOnRequiredToken) {
							resultCompletions = XsltTokenCompletions.createDtdTypeCompletions(document, position);
						}
						break;
				}
			} else if (isOnRequiredToken && tagAttributeNames.length > 0 && tagAttributeNames[tagAttributeNames.length - 1] === 'as') {
				let tokenRange: vscode.Range|undefined;
				if (token.tokenType === TokenLevelState.simpleType || token.tokenType === TokenLevelState.nodeType) {
					const tokenStart = new vscode.Position(token.line, token.startCharacter);
					const tokenEnd = new vscode.Position(token.line, token.startCharacter + token.length);
					tokenRange = new vscode.Range(tokenStart, tokenEnd);
				}
				let completionStrings = XsltTokenCompletions.sequenceTypesFor(docType);
				resultCompletions = XsltTokenCompletions.getRangeInsertCompletions(completionStrings, tokenRange, vscode.CompletionItemKind.TypeParameter);
			} else {
				let xpathCharType = <CharLevelState>token.charType;
				let xpathTokenType = <TokenLevelState>token.tokenType;

				switch (xpathTokenType) {
					case TokenLevelState.string:
						if (xpathStack.length > 0) {
							let xp = xpathStack[xpathStack.length - 1];
							if (isOnRequiredToken && (
								xp.functionArity === 0 && (
									xp.function?.value === 'key' || xp.function?.value.startsWith('accumulator-')
								)
							)) {
								let instrType = xp.function.value === 'key' ? GlobalInstructionType.Key : GlobalInstructionType.Accumulator;
								resultCompletions = XsltTokenCompletions.getTokenSpecialCompletions(token, instrType, globalInstructionData, importedInstructionData);
							}
							preXPathVariable = xp.preXPathVariable;
						}
						if (isOnRequiredToken && XsltTokenCompletions.isInsideString(token, requiredChar)) {
							// only key and accumulator names are completed within a string literal
							if (!resultCompletions) {
								resultCompletions = [];
							}
						} else if (isOnRequiredToken) {
							const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
							resultCompletions = XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList);
							resultCompletions = resultCompletions.concat(XsltTokenCompletions.getAllCompletions(docType, position, elementNames, attrNames, globalInstructionData, importedInstructionData));
						}
						break;
					case TokenLevelState.function:
						if (isOnRequiredToken) {
							awaitingRequiredArity = true;
							keepProcessing = true;
							let fnCompletions = XsltTokenCompletions.getFnCompletions(position, XsltTokenCompletions.internalFunctionCompletions(docType), allTokens[index + 1]);
							let userFnCompletions = XsltTokenCompletions.getUserFnCompletions(position, globalInstructionData, importedInstructionData, allTokens[index + 1]);
							resultCompletions = fnCompletions.concat(userFnCompletions);
						}
						break;
					case TokenLevelState.attributeNameTest:
						if (isOnRequiredToken) {
							const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
							resultCompletions = XsltTokenCompletions.createVariableCompletions(position, '', attrNames, token, vscode.CompletionItemKind.Unit, '@');
						}
						break;
					case TokenLevelState.variable:
						if ((preXPathVariable && !xpathVariableCurrentlyBeingDefined) || anonymousFunctionParams) {
							let fullVariableName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
							let currentVariable = { token: token, name: fullVariableName.substring(1), index: index };
							if (anonymousFunctionParams) {
								anonymousFunctionParamList.push(currentVariable);
								xsltVariableDeclarations.push(token);
							} else {
								inScopeXPathVariablesList.push(currentVariable);
								xpathVariableCurrentlyBeingDefined = true;
								xsltVariableDeclarations.push(token);
							}
						} else {
							// don't include any current pending variable declarations when resolving
							if (isOnRequiredToken) {
								let globalVarName: string | null = null;
								if (tagType === TagType.XSLTvar && elementStack.length === 1) {
									globalVarName = tagIdentifierName;
								}
								resultCompletions = XsltTokenCompletions.getVariableCompletions(position, globalVarName, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList);
							}
						}
						break;
					case TokenLevelState.complexExpression:
						let valueText = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
						switch (valueText) {
							case 'every':
							case 'for':
							case 'let':
							case 'some':
								preXPathVariable = true;
								xpathVariableCurrentlyBeingDefined = false;
								// a copy: the variables it declares are added to the list in scope, not to those before it
								xpathStack.push({ awaitingArity: false, token: token, variables: inScopeXPathVariablesList.slice(), preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined, isRangeVar: true, rangeVarKeyword: valueText, opensBranch: true });
								break;
							case 'key':
							case 'value':
							case 'at':
								// XPath 4.0: the variable after 'value', in for key $k value $v in map-expression, is a new binding, as is
								// the positional variable after 'at', e.g. for $x at $i in $seq
								if (xpathStack.length > 0 && xpathStack[xpathStack.length - 1].isRangeVar) {
									preXPathVariable = xpathStack[xpathStack.length - 1].preXPathVariable;
								}
								xpathVariableCurrentlyBeingDefined = false;
								break;
							case 'then':
								xpathStack.push({ awaitingArity: false, token: token, variables: inScopeXPathVariablesList.slice(), preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined, opensBranch: true });
								inScopeXPathVariablesList = [];
								break;
							case 'return':
							case 'satisfies':
							case 'else':
								// the branch keeps the variables of its for, let, some or every in scope until a ',' or bracket ends it
								({ inScopeXPathVariablesList, preXPathVariable, xpathVariableCurrentlyBeingDefined } = XPathBranches.startBranch(xpathStack, token, valueText,
									{ inScopeXPathVariablesList, preXPathVariable, xpathVariableCurrentlyBeingDefined }));
								break;
						}
						break;
					case TokenLevelState.mapNameLookup:
						if (isOnRequiredToken && requiredChar > token.startCharacter && (prevToken?.value === '?' || prevToken?.value === '=?>')) {
							// XPath 4.0: the fields of a record, for a partly typed lookup, e.g. $c?r, or method call, e.g. $c =?> ar
							const record = XsltTokenCompletions.lookupRecordType(document, allTokens, index - 1, inScopeXPathVariablesList, xpathStack, inScopeVariablesList, elementStack, globalVariableData, globalInstructionData, importedInstructionData);
							if (record) {
								resultCompletions = XsltTokenCompletions.getRecordFieldCompletions(record, XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData));
							}
						}
						break;
					case TokenLevelState.nodeNameTest:
						if (isOnRequiredToken && requiredChar > token.startCharacter) {
							const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
							const stepRecord = prevToken?.tokenType === TokenLevelState.operator && prevToken.value === '/' && (XsltTokenCompletions.isXPath40(docType) || XsltTokenCompletions.hasItemTypes(docType)) ?
								XsltTokenCompletions.lookupRecordType(document, allTokens, index - 1, inScopeXPathVariablesList, xpathStack, inScopeVariablesList, elementStack, globalVariableData, globalInstructionData, importedInstructionData) : undefined;
							if (stepRecord) {
								// XPath 4.0: a partly typed child step on a value with a record type, e.g. $c/r
								resultCompletions = XsltTokenCompletions.getRecordFieldCompletions(stepRecord, XsltTokenCompletions.fieldDocumentation(document, stepRecord, globalInstructionData, importedInstructionData), true);
							} else if (prevToken && (prevToken.tokenType === TokenLevelState.operator && ['/', '//', '::'].indexOf(prevToken.value) !== -1)) {
								resultCompletions = XsltTokenCompletions.getTokenPathCompletions(docType, token, elementNames, attrNames, globalInstructionData, importedInstructionData);
								let axes = XsltTokenCompletions.axisCompletionNames(docType);
								let axisCompletions = XsltTokenCompletions.getTokenCommandCompletions(token, true, axes, vscode.CompletionItemKind.Function);
								resultCompletions = resultCompletions.concat(axisCompletions);
							} else {
								resultCompletions = XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList);
								resultCompletions = resultCompletions.concat(XsltTokenCompletions.getAllTokenCompletions(docType, position, token, elementNames, attrNames, globalInstructionData, importedInstructionData));
								if (XsltTokenCompletions.isValueCompletingToken(prevToken)) {
									// e.g. "$test0 i|" or "book i|" - prevToken already completed a value,
									// so 'instance of'/'castable as'/'return'/'satisfies' may also apply here
									resultCompletions = resultCompletions.concat(XsltTokenCompletions.getTokenCommandCompletions(token, true, XsltTokenCompletions.getValueContinuationKeywords(xpathStack), vscode.CompletionItemKind.Keyword));
								}
							}
						}
						break;
					case TokenLevelState.operator:
						let functionToken: BaseToken | null = null;
						switch (xpathCharType) {
							case CharLevelState.lBr:
								xpathStack.push({ awaitingArity: false, token: token, variables: inScopeXPathVariablesList, preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined });
								if (anonymousFunctionParams) {
									// handle case: function($a) {$a + 8} pass params to inside '{...}'				
									inScopeXPathVariablesList = anonymousFunctionParamList;
									anonymousFunctionParamList = [];
									anonymousFunctionParams = false;
								} else {
									inScopeXPathVariablesList = [];
								}
								preXPathVariable = false;
								xpathVariableCurrentlyBeingDefined = false;
								break;
							case CharLevelState.lB:
								// handle case: function($a)						
								if (!anonymousFunctionParams && prevToken?.tokenType !== TokenLevelState.nodeType) {
									anonymousFunctionParams = prevToken?.tokenType === TokenLevelState.anonymousFunction;
								}
								if (prevToken?.tokenType === TokenLevelState.function) {
									functionToken = prevToken;
								}
								if (isOnRequiredToken) {
									if (isOnStartOfRequiredToken && prevToken) {
										let prev2Token = prevToken.tokenType === TokenLevelState.operator ? allTokens[index - 2] : null;
										const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
										resultCompletions = XsltTokenCompletions.getXPathCompletions(docType, prev2Token, prevToken, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStack);
									} else {
										const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
										resultCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNames, attrNames, globalInstructionData, importedInstructionData);
									}
									if (!XsltTokenCompletions.isKindType(resultCompletions)) {
										resultCompletions = resultCompletions.concat(XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList));
									}

								}
							// intentionally no-break;	
							case CharLevelState.lPr:
								let xpathItem: XPathData = { awaitingArity: awaitingRequiredArity, token: token, variables: inScopeXPathVariablesList, preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined };
								awaitingRequiredArity = false;
								if (functionToken) {
									xpathItem.function = functionToken;
									if (incrementFunctionArity) {
										xpathItem.functionArity = 1;
										incrementFunctionArity = false;
									} else {
										xpathItem.functionArity = 0;
									}
								}
								xpathItem.tokenIndex = index;
								xpathStack.push(xpathItem);
								preXPathVariable = false;
								inScopeXPathVariablesList = [];
								xpathVariableCurrentlyBeingDefined = false;
								if (isOnRequiredToken) {
									if (requiredChar === token.startCharacter + 1 && prevToken) {
										const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
										resultCompletions = XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList);
										resultCompletions = resultCompletions.concat(XsltTokenCompletions.getAllCompletions(docType, position, elementNames, attrNames, globalInstructionData, importedInstructionData));
									}
								}
								break;
							case CharLevelState.rB:
							case CharLevelState.rPr:
							case CharLevelState.rBr:
								if (isOnStartOfRequiredToken && prevToken) {
									let prev2Token = prevToken.tokenType === TokenLevelState.operator ? allTokens[index - 2] : null;
									const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
									resultCompletions = XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList);
									resultCompletions = resultCompletions.concat(XsltTokenCompletions.getXPathCompletions(docType, prev2Token, prevToken, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStack));
								}
								// the bracket ends the branches in it, e.g. (let $v := 1 return $v)
								XPathBranches.endBranches(xpathStack);
								if (xpathStack.length > 0) {
									let poppedData = xpathStack.pop();
									if (poppedData) {
										inScopeXPathVariablesList = poppedData.variables;
										preXPathVariable = poppedData.preXPathVariable;
										xpathVariableCurrentlyBeingDefined = poppedData.xpathVariableCurrentlyBeingDefined;
										if (poppedData.function && poppedData.functionArity !== undefined) {
											if (prevToken?.charType !== CharLevelState.lB) {
												if (poppedData.functionArity !== undefined) {
													poppedData.functionArity++;
												}
											}
											if (poppedData.awaitingArity && prevToken) {
												keepProcessing = false;
												const fnArity = poppedData.functionArity;
												const fnName = poppedData.function.value;
												//let instruction = XsltTokenCompletions.findMatchingDefintion(globalInstructionData, importedInstructionData, fnName, GlobalInstructionType.Function, fnArity);
												//resultCompletions = XsltTokenCompletions.createLocationFromInstrcution(instruction, document);
											}
										}
									} else {
										inScopeXPathVariablesList = [];
										preXPathVariable = false;
										xpathVariableCurrentlyBeingDefined = false;
									}
								}
								break;
							case CharLevelState.sep:
								if (token.value === ',') {
									// the comma ends the branches before it, e.g. the last $v in let $v := 1 return $v, $v is another variable
									({ inScopeXPathVariablesList, preXPathVariable, xpathVariableCurrentlyBeingDefined } = XPathBranches.afterComma(xpathStack,
										{ inScopeXPathVariablesList, preXPathVariable, xpathVariableCurrentlyBeingDefined }));
									if (xpathStack.length > 0) {
										let xp = xpathStack[xpathStack.length - 1];
										if (xp.functionArity !== undefined) {
											xp.functionArity++;
										}
										if (xp.isRangeVar) {
											preXPathVariable = xp.preXPathVariable;
										}
									}
									xpathVariableCurrentlyBeingDefined = false;
								}
								if (isOnRequiredToken) {
									const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
									if (isOnStartOfRequiredToken && prevToken) {
										let prev2Token = prevToken.tokenType === TokenLevelState.operator ? allTokens[index - 2] : null;
										resultCompletions = XsltTokenCompletions.getVariableCompletions(position, null, elementStack, xpathStack, token, globalInstructionData, importedInstructionData, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList, inScopeVariablesList);
										resultCompletions = resultCompletions.concat(XsltTokenCompletions.getXPathCompletions(docType, prev2Token, prevToken, position, elementNames, attrNames, globalInstructionData, importedInstructionData, xpathStack));
									} else if (token.value === '/') {
										// XPath 4.0: a child step on a value with a record type, e.g. $c/ - a JNode for each field
										const record = (XsltTokenCompletions.isXPath40(docType) || XsltTokenCompletions.hasItemTypes(docType)) && requiredChar === token.startCharacter + 1 ?
											XsltTokenCompletions.lookupRecordType(document, allTokens, index, inScopeXPathVariablesList, xpathStack, inScopeVariablesList, elementStack, globalVariableData, globalInstructionData, importedInstructionData) : undefined;
										resultCompletions = record ? XsltTokenCompletions.getRecordFieldCompletions(record, XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData), true) :
											XsltTokenCompletions.getPathCompletions(docType, position, elementNames, attrNames, globalInstructionData, importedInstructionData);
									} else if (token.value === '!') {
										let fnCompletions = XsltTokenCompletions.getFnCompletions(position, XsltTokenCompletions.internalFunctionCompletions(docType));
										let userFnCompletions = XsltTokenCompletions.getUserFnCompletions(position, globalInstructionData, importedInstructionData);
										resultCompletions = fnCompletions.concat(userFnCompletions);
									} else if (token.value === '?' && requiredChar === token.startCharacter + 1) {
										// XPath 4.0: the fields of a record, for a lookup on a variable declared with a record type, e.g. $c?
										const record = XsltTokenCompletions.lookupRecordType(document, allTokens, index, inScopeXPathVariablesList, xpathStack, inScopeVariablesList, elementStack, globalVariableData, globalInstructionData, importedInstructionData);
										if (record) {
											resultCompletions = XsltTokenCompletions.getRecordFieldCompletions(record, XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData));
										}
									}
								}
								break;
							case CharLevelState.dSep:
								if (token.value === '()' && prevToken?.tokenType === TokenLevelState.simpleType) {
									let completionStrings: string[] = [];
									if (isOnRequiredToken && requiredChar === token.startCharacter + 1) {
										if (Data.nonFunctionTypes.indexOf(prevToken.value) !== -1) {
											completionStrings = XsltTokenCompletions.sequenceTypesFor(docType);
										} else if (prevToken.value === 'element') {
											completionStrings = elementNameTests;
										} else if (prevToken.value === 'attribute') {
											completionStrings = attNameTests.map(t => t.substring(1));
										}
										resultCompletions = XsltTokenCompletions.getNormalCompletions(position, completionStrings, vscode.CompletionItemKind.TypeParameter);

									}
								}
								if (token.value === '()' && prevToken?.tokenType === TokenLevelState.function) {
									if (isOnRequiredToken && requiredChar === token.startCharacter + 1) {
										const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
										resultCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNames, attrNames, globalInstructionData, importedInstructionData);
									}
									if (awaitingRequiredArity) {
										const fnArity = incrementFunctionArity ? 1 : 0;
										const fnName = prevToken.value;
										//let instruction = XsltTokenCompletions.findMatchingDefintion(globalInstructionData, importedInstructionData, fnName, GlobalInstructionType.Function, fnArity);
										//resultCompletions = XsltTokenCompletions.createLocationFromInstrcution(instruction, document);
									}
									awaitingRequiredArity = false;
									incrementFunctionArity = false;
								} else if (token.value === '=>' || token.value === '=!>') {
									incrementFunctionArity = true;
								} else if (token.value === '::') {
									if (isOnRequiredToken && prevToken) {
										const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index - 1, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
										switch (prevToken.value) {
											case 'attribute':
												resultCompletions = XsltTokenCompletions.getNormalCompletions(position, attrNames, vscode.CompletionItemKind.Unit);
												break;
											default:
												resultCompletions = XsltTokenCompletions.getNormalCompletions(position, elementNames, vscode.CompletionItemKind.Unit);
												let nodeTypes = Data.cNodeTypes.map(nType => nType + '()');
												let nodeCompletions = XsltTokenCompletions.getNormalCompletions(position, nodeTypes, vscode.CompletionItemKind.Property);

												resultCompletions = resultCompletions.concat(nodeCompletions);
												break;
										}
									}
								} else if (isOnRequiredToken && requiredChar === token.startCharacter + 2 && token.value === '//') {
									const [elementNames, attrNames] = XsltSymbolProvider.getCompletionNodeNames(allTokens, allInstructionData, inScopeVariablesList, inScopeXPathVariablesList, index, xpathStack, xpathDocSymbols, elementNameTests, attNameTests);
									resultCompletions = XsltTokenCompletions.getPathCompletions(docType, position, elementNames, attrNames, globalInstructionData, importedInstructionData);
								}
								break;
						}
						break;

					case TokenLevelState.functionNameTest:
						if (isOnRequiredToken) {
							let { name, arity } = XsltTokenCompletions.resolveFunctionName(inheritedPrefixes, xsltPrefixesToURIs, token);
							//let instruction = XsltTokenCompletions.findMatchingDefintion(globalInstructionData, importedInstructionData, name, GlobalInstructionType.Function, arity);
							//resultCompletions = XsltTokenCompletions.createLocationFromInstrcution(instruction, document);
						}
						break;
					case TokenLevelState.simpleType:
					case TokenLevelState.nodeType:
						// a type name being typed after 'instance of'/'castable as'/'treat as'/'cast as'
						// (the equivalent case for the XML 'as="..."' attribute is handled separately, above,
						// via the isOnRequiredToken && tagAttributeNames[...]==='as' branch)
						if (isOnRequiredToken) {
							const tokenStart = new vscode.Position(token.line, token.startCharacter);
							const tokenEnd = new vscode.Position(token.line, token.startCharacter + token.length);
							const tokenRange = new vscode.Range(tokenStart, tokenEnd);
							resultCompletions = XsltTokenCompletions.getRangeInsertCompletions(XsltTokenCompletions.sequenceTypesFor(docType), tokenRange, vscode.CompletionItemKind.TypeParameter);
						}
						break;
				}
			}
			if (incrementFunctionArity && prevToken?.charType === CharLevelState.dSep && (prevToken.value === '=>' || prevToken.value === '=!>') && token.tokenType !== TokenLevelState.function) {
				// the implicit first argument only applies to a static function call, not to a dynamic call
				incrementFunctionArity = false;
			}
			prevToken = token;
		}

		return resultCompletions;
	};

	private static isKindType(resultCompletions: vscode.CompletionItem[]) {
		if (resultCompletions && resultCompletions.length > 0) {
			resultCompletions[0].kind !== vscode.CompletionItemKind.TypeParameter;
		}
		else {
			return false;
		}
	}

	private static createNonAlphanumericCompletions(doc: vscode.TextDocument, pos: vscode.Position, labels: string[], allCompletions: vscode.CompletionItem[]) {
		let prevText = doc.getText(new vscode.Range(pos.with({ character: pos.character - 1 }), pos));
		const prevTextIsHash = prevText === '#';
		if (prevTextIsHash) {
			allCompletions.length = 0;
		}
		labels.forEach((label) => {
			const newLabel = prevTextIsHash ? label : '#' + label;
			const newItem = new vscode.CompletionItem(newLabel, vscode.CompletionItemKind.Constant);
			//let startPos = replaceCurrentChar? pos.with({ character: pos.character - 1}) : pos;
			//let newRange = new vscode.Range(startPos, pos);
			//newItem.range = newRange;
			allCompletions.push(newItem);
		});
	}

	private static createDtdTypeCompletions(doc: vscode.TextDocument, pos: vscode.Position) {
		const allCompletions: vscode.CompletionItem[] = [];
		let prevText = doc.getText(new vscode.Range(pos.with({ character: pos.character - 1 }), pos));
		const prevTextIsBang = prevText === '!';
		const labelData = [
			{ snippet: '-- ${1} -->${0}', text: '<!-- -->', detail: 'XML comment' },
			{ snippet: '[CDATA[${1}]]>${0}', text: '<![CDATA[]]>', detail: 'CDATA section' }
			// { snippet: `DOCTYPE element-name [\n\t<!ENTITY entity-name "entity-value">\n]>`, text: '<!DOCTYPE...>' },
		];

		labelData.forEach((item) => {
			const { snippet, text, detail } = item;
			const adjustedSnippet = prevTextIsBang ? snippet : '!' + snippet;
			const s = new vscode.SnippetString(adjustedSnippet);
			const newItem = new vscode.CompletionItem(text, vscode.CompletionItemKind.Constant);
			newItem.detail = detail;
			newItem.insertText = s;
			allCompletions.push(newItem);
		});
		return allCompletions;
	}

	private static createPiTypeCompletions() {
		const allCompletions: vscode.CompletionItem[] = [];
		const labelData = [
			{ snippet: '${1:name} ${2:value}?>${0}', text: '<?name value?>', detail: 'XML Processing Instruction' },
			{ snippet: '${1:name}?>${0}', text: '<?name?>', detail: 'XML Processing Instruction - name-only' }
		];

		labelData.forEach((item) => {
			const { snippet, text, detail } = item;
			const s = new vscode.SnippetString(snippet);
			const newItem = new vscode.CompletionItem(text, vscode.CompletionItemKind.Constant);
			newItem.detail = detail;
			newItem.insertText = s;
			allCompletions.push(newItem);
		});
		return allCompletions;
	}

	private static axisCompletionNames(docType: DocumentTypes) {
		const axes = docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XPath && !XsltTokenCompletions.xpath31) ? Data.cAxes40 : Data.cAxes;
		return axes.map(axis => axis + '::');
	}

	private static internalFunctionCompletions(docType: DocumentTypes) {
		if (docType === DocumentTypes.XSLT) {
			return XsltTokenCompletions.useIxslFunctions ? XPathFunctionDetails.dataPlusIxsl : XPathFunctionDetails.data;
		} else if (docType === DocumentTypes.XSLT40) {
			return XsltTokenCompletions.useIxslFunctions ? XPathFunctionDetails.dataPlusIxslPlus40 : XPathFunctionDetails.dataPlus40;
		} else if (docType === DocumentTypes.XPath) {
			// XPath documents use XPath 4.0 - but the query file may be set to XPath 3.1 (see XPathVersion)
			return XsltTokenCompletions.xpath31 ? XPathFunctionDetails.xpathData : XPathFunctionDetails.xpathDataPlus40;
		} else if (docType === DocumentTypes.XPROC) {
			return XPathFunctionDetails.xpathData.concat(xprocFunctionData);
		} else {
			return XPathFunctionDetails.xpathData;
		}
	}

	// true when the character position is after the opening quote of a string literal and before its closing quote, if any
	private static isInsideString(token: BaseToken, character: number): boolean {
		const quote = token.value.startsWith('&') ? token.value.substring(0, token.value.indexOf(';') + 1) : token.value.charAt(0);
		const isClosed = token.value.length >= quote.length * 2 && token.value.endsWith(quote);
		return character >= token.startCharacter + quote.length && (!isClosed || character <= token.startCharacter + token.length - quote.length);
	}

	// 'instance of' and 'castable as' are valid after any completed value (a variable/node-name
	// reference, a lookup, a named function reference, a literal, or a closed predicate/argument-list/
	// parenthesized-expression) -
	// 'return' and 'satisfies' are ALSO only valid there, but additionally only when we're still
	// inside the bound expression of a for/let (-> return) or some/every (-> satisfies) binding.
	private static isValueCompletingToken(token: BaseToken | null): boolean {
		if (!token) {
			return false;
		}
		switch (<TokenLevelState>token.tokenType) {
			case TokenLevelState.variable:
			case TokenLevelState.nodeNameTest:
			case TokenLevelState.attributeNameTest:
			case TokenLevelState.nodeType:
			case TokenLevelState.mapNameLookup:
			case TokenLevelState.functionNameTest:
			case TokenLevelState.string:
			case TokenLevelState.number:
				return true;
			case TokenLevelState.operator:
				// '()' is the empty sequence, or the end of a function call without arguments, e.g. true()
				return token.charType === CharLevelState.rB || token.charType === CharLevelState.rBr || token.charType === CharLevelState.rPr ||
					(token.charType === CharLevelState.dSep && token.value === '()');
			default:
				return false;
		}
	}

	private static getValueContinuationKeywords(xpathStack: XPathData[]): string[] {
		const keywords = ['instance of ', 'castable as '];
		const top = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1] : undefined;
		if (top?.isRangeVar) {
			const introWord = top.rangeVarKeyword;
			if (introWord === 'for' || introWord === 'let') {
				keywords.push('return ');
			} else if (introWord === 'some' || introWord === 'every') {
				keywords.push('satisfies ');
			}
		}
		return keywords;
	}

	// the cursor is within an empty enclosed expression, e.g. {|} or { | } - not escaped braces, e.g. {{|}}
	private static isInEmptyBraces(document: vscode.TextDocument, position: vscode.Position) {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const before = /\{\s*$/.exec(text.substring(Math.max(0, offset - 100), offset));
		const isBraceAfter = /^\s*\}/.test(text.substring(offset, offset + 100));
		return !!before && isBraceAfter && text.charAt(offset - before[0].length - 1) !== '{';
	}

	// text value templates are enabled at the position: by the expand-text attribute of the innermost XSLT element that
	// has one, or the xsl:expand-text attribute of a literal result element
	private static isExpandText(document: vscode.TextDocument, position: vscode.Position) {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, offset)), offset);
		for (let i = ancestors.length - 1; i > -1; i--) {
			const value = RecordTypes.attributeOfElementAt(text, ancestors[i].offset + 1, ancestors[i].name.startsWith('xsl:') ? 'expand-text' : RecordTypes.xsltPrefix(text) + ':expand-text');
			if (value !== undefined) {
				return ['yes', 'true', '1'].includes(value.trim());
			}
		}
		return false;
	}

	private static getXPathCompletions(docType: DocumentTypes, previous2Token: BaseToken | null, previousToken: BaseToken | null, position: vscode.Position, elementNameTests: string[], attNameTests: string[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], xpathStack: XPathData[]) {
		if (!previousToken || previousToken.tokenType >= XsltTokenCompletions.xsltStartTokenNumber) {
			return XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData);
		}
		if (XsltTokenCompletions.isValueCompletingToken(previousToken)) {
			const xpathCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData);
			const keywordCompletions = XsltTokenCompletions.getNormalCompletions(position, XsltTokenCompletions.getValueContinuationKeywords(xpathStack), vscode.CompletionItemKind.Keyword);
			return xpathCompletions.concat(keywordCompletions);
		}
		let xpath2TokenType = <TokenLevelState>previousToken.tokenType;
		let xpath2CharType = <CharLevelState>previousToken.charType;
		let xpathCompletions: vscode.CompletionItem[] | undefined;
		switch (xpath2TokenType) {
			case TokenLevelState.operator:
				switch (xpath2CharType) {
					// rB/rBr/rPr (closing ')'/']'/'}') are handled by the isValueCompletingToken
					// check above, before this switch is reached
					case CharLevelState.lBr:
						// an expression starts after '{': the enclosed expression of a string template, a map key, or the body
						// of an inline function or braced 'if'
						xpathCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData);
						break;
					default:
						let pValue = previousToken.value;
						let isSimpleType = false;
						if (pValue === 'is' || pValue === 'of') {
							// do nothing
						} else if (pValue === 'as') {
							isSimpleType = previous2Token?.value === 'cast' || previous2Token?.value === 'castable';
						} else {
							xpathCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData);
						}
						if (!xpathCompletions) {
							const atomicTypes40 = docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XPath && !XsltTokenCompletions.xpath31) ? XsltTokenCompletions.atomicItemTypeNames.concat(['enum()']) : [];
							let completionStrings = isSimpleType ? atomicTypes40.concat(FunctionData.simpleTypes) : XsltTokenCompletions.sequenceTypesFor(docType);
							xpathCompletions = XsltTokenCompletions.getNormalCompletions(position, completionStrings, vscode.CompletionItemKind.TypeParameter);
						}
						break;
				}
				break;
			case TokenLevelState.complexExpression:
				switch (previousToken?.value) {
					case ':=':
					case 'return':
					case 'satisfies':
					case 'else':
					case 'then':
					case 'in':
						xpathCompletions = XsltTokenCompletions.getAllCompletions(docType, position, elementNameTests, attNameTests, globalInstructionData, importedInstructionData);
						break;
				}
				break;
		}
		if (!xpathCompletions) {
			xpathCompletions = [];
		}
		return xpathCompletions;
	}

	public static resolveFunctionName(xmlnsPrefixes: string[], xmlnsData: Map<string, XSLTnamespaces>, token: BaseToken) {

		let parts = token.value.split('#');
		let arity = Number.parseInt(parts[1]);
		let name = parts[0];

		return { name, arity };
	}

	// the record type for the value before the '?' or '/' at lookupIndex: a variable declared with a record type, e.g. $c?,
	// or a lookup of a field whose type is a record, e.g. $p?address? - for a child step ('/') the value must be a JNode:
	// jtree($c)/, a variable declared as a JNode for a record type, e.g. jnode(*, point), or a child step, e.g.
	// jtree($p)/address/ (Saxon 13 reports XPTY0019 for $c/ when $c has a record type)
	private static lookupRecordType(document: vscode.TextDocument, allTokens: BaseToken[], lookupIndex: number, inScopeXPathVariablesList: VariableData[], xpathStack: XPathData[],
		inScopeVariablesList: VariableData[], elementStack: ElementData[], globalVariableData: VariableData[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): RecordType | undefined {
		const globals = globalInstructionData.concat(importedInstructionData);
		const itemTypes = new Map<string, string>();
		globals.filter((g) => g.type === GlobalInstructionType.ItemType && g.declaredType).forEach((g) => itemTypes.set(g.name, g.declaredType!));
		const isChildStep = allTokens[lookupIndex]?.value === '/';
		let operand = lookupIndex > 0 ? allTokens[lookupIndex - 1] : undefined;
		const isJtree = operand?.charType === CharLevelState.rB && lookupIndex > 3 && allTokens[lookupIndex - 2].tokenType === TokenLevelState.variable &&
			allTokens[lookupIndex - 3].charType === CharLevelState.lB && allTokens[lookupIndex - 4].value === 'jtree';
		if (isJtree) {
			// jtree($c)
			operand = allTokens[lookupIndex - 2];
		} else if (isChildStep && operand?.tokenType !== TokenLevelState.variable && !(operand?.tokenType === TokenLevelState.nodeNameTest && allTokens[lookupIndex - 2]?.value === '/')) {
			// not a JNode
			return undefined;
		} else if (!isChildStep && operand?.tokenType === TokenLevelState.nodeNameTest) {
			// a lookup can't follow a path step, e.g. jtree($p)/address?city is a syntax error
			return undefined;
		}
		const functionCall = !isChildStep && operand ? RecordTypes.functionCallAt(allTokens, lookupIndex - 1) : undefined;
		if (functionCall) {
			// the result of a user-defined function with a record type, e.g. cx:new(1, 2)?
			const fn = globals.find((g) => g.type === GlobalInstructionType.Function && g.name === functionCall.name && XslLexer.functionArityMatches(g, functionCall.arity));
			return fn?.returnType ? RecordTypes.resolve(fn.returnType, itemTypes) : undefined;
		}
		// the declared type of a variable - one declared in the XPath expression, e.g. let $p as person := ..., or
		// function($p as person), the innermost one, else an XSLT variable or parameter - undefined if it has none
		const variableType = (variableToken: BaseToken): string | undefined => {
			const name = variableToken.value.substring(1);
			const xpathVariables = xpathStack.flatMap((x) => x.variables).concat(inScopeXPathVariablesList);
			const xpathVariable = [...xpathVariables].reverse().find((v) => v.name === name);
			if (xpathVariable) {
				const typeRange = RecordTypes.xpathVariableTypeRange(allTokens, xpathVariable.index);
				if (!typeRange) {
					return undefined;
				}
				const first = allTokens[typeRange[0]];
				const last = allTokens[typeRange[1]];
				return document.getText(new vscode.Range(first.line, first.startCharacter, last.line, last.startCharacter + last.length));
			}
			const findIn = (list: VariableData[]) => [...list].reverse().find((v) => v.name === name);
			let localVariable = findIn(inScopeVariablesList);
			for (let i = elementStack.length - 1; !localVariable && i > -1; i--) {
				if (elementStack[i].variables !== globalVariableData) {
					localVariable = findIn(elementStack[i].variables);
				}
			}
			if (localVariable) {
				const token = localVariable.token;
				return RecordTypes.attributeOfElementAt(document.getText(), document.offsetAt(new vscode.Position(token.line, token.startCharacter)), 'as');
			}
			return globals.find((g) => (g.type === GlobalInstructionType.Variable || g.type === GlobalInstructionType.Parameter) && g.name === name)?.declaredType;
		};
		if (operand?.tokenType === TokenLevelState.variable) {
			// a JNode type for a record, e.g. jnode(*, point), is for either '/' or '?' - a record type only for '?', or jtree($c)/
			const recordFor = (typeText: string) => (isJtree ? undefined : RecordTypes.resolveJNode(typeText, itemTypes)) ??
				(isChildStep && !isJtree ? undefined : RecordTypes.resolve(typeText, itemTypes));
			const declaredType = variableType(operand);
			return declaredType ? recordFor(declaredType) : undefined;
		}
		if (operand?.tokenType === TokenLevelState.nodeNameTest && allTokens[lookupIndex - 2]?.value === '/') {
			// e.g. jtree($p)/address/ for record(address as record(...))
			const record = XsltTokenCompletions.lookupRecordType(document, allTokens, lookupIndex - 2, inScopeXPathVariablesList, xpathStack, inScopeVariablesList, elementStack, globalVariableData, globalInstructionData, importedInstructionData);
			const field = record?.fields.find((f) => f.name === operand.value);
			return field ? RecordTypes.fieldRecord(field, itemTypes) : undefined;
		}
		if (!isChildStep && operand) {
			// a lookup chain, e.g. $p?address? for record(address as record(...)), $people?1? for array(person), or
			// $byName?*? for map(xs:string, person) - followed by type, from the chain's first operand: a variable, or a call
			// of a user-defined function
			const operandType = (operandIndex: number) => {
				const first = allTokens[operandIndex];
				if (first?.tokenType === TokenLevelState.variable) {
					return variableType(first);
				}
				const call = RecordTypes.functionCallAt(allTokens, operandIndex);
				return call ? globals.find((g) => g.type === GlobalInstructionType.Function && g.name === call.name && XslLexer.functionArityMatches(g, call.arity))?.returnType : undefined;
			};
			const chainType = RecordTypes.lookupChainType(allTokens, lookupIndex - 1, operandType, itemTypes);
			return chainType ? RecordTypes.resolve(chainType, itemTypes) : undefined;
		}
		return undefined;
	}

	// within the string literal argument of system-property(), e.g. system-property('|'): the system properties in the
	// XSLT namespace, with the document's prefix for it - undefined if it's not such a position
	public static getSystemPropertyCompletions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
		const before = document.lineAt(position.line).text.substring(0, position.character);
		const match = /\bsystem-property\(\s*(['"])([^'"]*)$/.exec(before);
		if (!match) {
			return undefined;
		}
		const prefix = RecordTypes.xsltPrefix(document.getText()) || 'xsl';
		const range = new vscode.Range(position.translate(0, -match[2].length), position);
		return FunctionOptions.systemProperties.map((property, index) => {
			const name = `${prefix}:${property.name}`;
			const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Constant);
			item.range = range;
			item.detail = 'system property';
			item.documentation = new vscode.MarkdownString(FunctionOptions.systemPropertyMarkdown(name, property));
			item.sortText = String(index).padStart(4, '0');
			return item;
		});
	}

	// XPath 4.0: at the start of a new entry in a map constructor, e.g. after '{' or ',', the fields of the record type
	// that aren't yet entries - for the select of an element declared with a record type, such as xsl:variable, or an
	// xsl:sequence that is the result of an xsl:function declared with one - undefined if it's not such a position
	public static getRecordEntryCompletions(document: vscode.TextDocument, allTokens: BaseToken[], position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const isXPathToken = (t: BaseToken) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber;
		const offset = document.offsetAt(position);
		const tokenEnd = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter + t.length));
		let cursorIndex = allTokens.findIndex((t) => tokenEnd(t) > offset);
		if (cursorIndex === -1) {
			cursorIndex = allTokens.length;
		}
		// the XPath tokens of the attribute value at the cursor: tokens[first..last - 1]
		const anchor = cursorIndex < allTokens.length && isXPathToken(allTokens[cursorIndex]) ? cursorIndex : cursorIndex - 1;
		if (anchor < 1 || !isXPathToken(allTokens[anchor])) {
			return undefined;
		}
		let first = anchor;
		while (first > 0 && isXPathToken(allTokens[first - 1])) {
			first--;
		}
		let last = anchor + 1;
		while (last < allTokens.length && isXPathToken(allTokens[last])) {
			last++;
		}
		// the XSLT attribute name token before the attribute value
		const attributeNameToken = [...allTokens.slice(0, first)].reverse().find((t) => t.tokenType === XSLTokenLevelState.attributeName + XsltTokenDiagnostics.xsltStartTokenNumber);
		const attributeName = attributeNameToken ? document.getText(new vscode.Range(attributeNameToken.line, attributeNameToken.startCharacter, attributeNameToken.line, attributeNameToken.startCharacter + attributeNameToken.length)) : '';
		// the XPath is a select attribute, or the content of an XSLT 4.0 xsl:select element
		const firstOffset = document.offsetAt(new vscode.Position(allTokens[first].line, allTokens[first].startCharacter));
		const selectElementStart = document.getText().lastIndexOf('<', firstOffset);
		const isSelectElement = XsltTokenDiagnostics.xsltPatternOf(/^<xsl:select(?:\s[^<>]*)?>\s*$/, document).test(document.getText().substring(selectElementStart, firstOffset));
		// the options of a built-in function, e.g. parse-json($json, {, are completed in any XPath expression - a record
		// type only in a select
		const isSelect = attributeName === 'select' || isSelectElement;
		let xpathTokens = allTokens.slice(first, last);
		let xpathCursor = cursorIndex - first;
		const cursorToken = allTokens[cursorIndex];
		if (cursorToken && cursorToken.value === '{}' && cursorToken.charType === CharLevelState.dSep && document.offsetAt(new vscode.Position(cursorToken.line, cursorToken.startCharacter)) < offset) {
			// an empty map constructor, e.g. {|}
			const openBrace: BaseToken = { ...cursorToken, value: '{', length: 1, charType: CharLevelState.lBr };
			const closeBrace: BaseToken = { ...cursorToken, value: '}', length: 1, startCharacter: cursorToken.startCharacter + 1, charType: CharLevelState.rBr };
			xpathTokens = xpathTokens.slice(0, xpathCursor).concat([openBrace, closeBrace], xpathTokens.slice(xpathCursor + 1));
			xpathCursor++;
		}
		const entryPosition = RecordTypes.mapEntryPosition(xpathTokens, xpathCursor);
		if (!entryPosition) {
			return undefined;
		}
		const text = document.getText();
		const globals = globalInstructionData.concat(importedInstructionData);
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		// a built-in function's options argument, e.g. parse-json($json, { or serialize($x, map { 'method': 'json', |
		const optionsArgument = RecordTypes.callArgument(xpathTokens, entryPosition.outerStart);
		const optionsRecord = optionsArgument ? FunctionOptions.record(optionsArgument.name, optionsArgument.position + (RecordTypes.hasArrowOperand(xpathTokens, entryPosition.outerStart) ? 1 : 0), optionsArgument.keyword) : undefined;
		if (!isSelect && !optionsRecord) {
			return undefined;
		}
		const attributeOffset = isSelectElement ? selectElementStart + 1 : attributeNameToken ? document.offsetAt(new vscode.Position(attributeNameToken.line, attributeNameToken.startCharacter)) : firstOffset;
		let declaredType: string | undefined;
		const beforeMap = xpathTokens[entryPosition.outerStart - 1];
		const letTypeRange = beforeMap?.value === ':=' ? RecordTypes.letBindingTypeRange(xpathTokens, entryPosition.outerStart - 1) : undefined;
		// the operand of an arrow operator, e.g. { ... } => cx:area() - the first argument
		const outerEnd = RecordTypes.mapConstructorEnd(xpathTokens, entryPosition.outerStart);
		const arrowTarget = outerEnd > -1 ? RecordTypes.arrowTarget(xpathTokens, outerEnd) : undefined;
		if (arrowTarget) {
			declaredType = XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Function, arrowTarget.name, arrowTarget.arity, 0);
		} else if (entryPosition.outerStart === 0) {
			declaredType = XsltTokenCompletions.declaredTypeForSelect(text, attributeOffset, itemTypes, XsltTokenCompletions.templateParamTypes(globalInstructionData, importedInstructionData));
		} else if (letTypeRange) {
			// the value of a let binding with a type, e.g. let $p as person := {
			const firstType = xpathTokens[letTypeRange[0]];
			const lastType = xpathTokens[letTypeRange[1]];
			declaredType = document.getText(new vscode.Range(firstType.line, firstType.startCharacter, lastType.line, lastType.startCharacter + lastType.length));
		} else {
			// a function argument, e.g. cx:area({ or cx:area(shape := {
			const argument = RecordTypes.callArgument(xpathTokens, entryPosition.outerStart);
			declaredType = argument ? XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Function, argument.name, argument.arity, argument.position, argument.keyword) : undefined;
		}
		let record = optionsRecord ?? (declaredType ? RecordTypes.resolve(declaredType, itemTypes) : undefined);
		for (const key of entryPosition.keyPath) {
			const field = record?.fields.find((f) => f.name === key);
			// an option whose value is another function's options, e.g. transform's serialization-params
			record = field?.option ? FunctionOptions.nestedRecord(field.option) : field ? RecordTypes.fieldRecord(field, itemTypes) : undefined;
		}
		if (!record) {
			return undefined;
		}
		const charBefore = offset > 0 ? text.charAt(offset - 1) : '';
		// the cursor within a string literal, e.g. '|' after typing a quote that's auto-closed: the completion replaces the string literal
		const cursorTokenStart = cursorToken ? document.offsetAt(new vscode.Position(cursorToken.line, cursorToken.startCharacter)) : offset;
		const cursorString = cursorToken && (cursorToken.tokenType === TokenLevelState.string || cursorToken.tokenType === TokenLevelState.mapKey) && cursorTokenStart < offset ? cursorToken : undefined;
		// an unclosed string literal is replaced up to the cursor
		const isClosedString = !!cursorString && cursorString.value.length > 1 && cursorString.value.endsWith(cursorString.value.charAt(0));
		const stringRange = cursorString ? new vscode.Range(cursorString.line, cursorString.startCharacter, isClosedString ? cursorString.line : position.line, isClosedString ? cursorString.startCharacter + cursorString.length : position.character) : undefined;
		const quote = cursorString ? cursorString.value.charAt(0) : XsltTokenCompletions.stringLiteralQuote(text, offset);
		if (entryPosition.valueKey !== undefined) {
			// the value of an entry, e.g. { 'colour': |
			const field = record.fields.find((f) => f.name === entryPosition.valueKey);
			const values = field?.type ? XsltTokenCompletions.getTypeValueCompletions(field.type, itemTypes, quote, charBefore === ':' ? ' ' : '', stringRange, XsltTokenCompletions.enumValueTexts(field.type, document, globalInstructionData, importedInstructionData)) : [];
			return values.length > 0 ? values : undefined;
		}
		const leadingSpace = charBefore === ',' || charBefore === '{' ? ' ' : '';
		// a key that already has its ':'
		const hasColon = !!cursorString && xpathTokens[xpathCursor + 1]?.charType === CharLevelState.sep && xpathTokens[xpathCursor + 1].value === ':';
		// an empty map constructor: the whole map, with a placeholder for each value
		const wholeMaps: vscode.CompletionItem[] = [];
		const isEmptyMap = xpathTokens[xpathCursor - 1]?.charType === CharLevelState.lBr && xpathTokens[xpathCursor]?.charType === CharLevelState.rBr;
		if (isEmptyMap && record.fields.length > 0 && !record.optionsOf) {
			const hasOptional = record.fields.some((field) => field.optional);
			[false, true].filter((allFields) => !allFields || hasOptional).forEach((allFields) => {
				const tabStop = { next: 1 };
				const entries = XsltTokenCompletions.recordMapEntries(record!, itemTypes, allFields, tabStop, 0);
				const item = new vscode.CompletionItem(`${record!.name}: ${allFields ? 'all fields' : 'required fields'}`, vscode.CompletionItemKind.Snippet);
				// each entry on a new line, indented one step - with the closing '}' on a new line
				item.insertText = new vscode.SnippetString(`\n\t${entries}\n`);
				item.detail = 'map constructor for the record type';
				item.documentation = `Each value is a placeholder, e.g. __TODO.${record!.fields[0].name}, to replace with a value for the field`;
				item.sortText = '!' + (allFields ? '1' : '0');
				item.preselect = !allFields;
				wholeMaps.push(item);
			});
		}
		const recordDocumentation = XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData);
		const documentation = (field: RecordField) => field.option ? new vscode.MarkdownString(FunctionOptions.markdown(field.option.functionName, field.option)) : recordDocumentation(field);
		return wholeMaps.concat(record.fields.filter((field) => !entryPosition.usedKeys.includes(field.name)).map((field, index) => {
			const item = new vscode.CompletionItem(`${quote}${field.name}${quote}`, vscode.CompletionItemKind.Field);
			const key = `${quote}${field.name.replace(/[$}\\]/g, '\\$&')}${quote}`;
			item.insertText = new vscode.SnippetString(stringRange ? (hasColon ? key : `${key}: $0`) : `${leadingSpace}${key}: $0`);
			if (stringRange) {
				item.range = stringRange;
			}
			item.detail = (field.type ?? 'item()*') + (field.option ? (field.option.since === '4.0' ? ' - XPath 4.0' : field.option.since === 'Saxon' ? ' - Saxon' : '') : field.optional ? ' (optional)' : '');
			item.documentation = documentation(field);
			// required fields first, in declaration order
			item.sortText = (field.optional ? '1' : '0') + String(index).padStart(4, '0');
			item.preselect = index === 0 && wholeMaps.length === 0;
			return item;
		}));
	}

	// XPath 4.0: for an argument of a user-defined function call, e.g. cx:fill(| or cx:fill('|, or the value of a typed let
	// binding, e.g. let $c as colour := |, the values of its declared type, if that's an enumeration type or xs:boolean -
	// with inString when the cursor is within a string literal - undefined if it's not such a position
	public static getArgumentValueCompletions(document: vscode.TextDocument, allTokens: BaseToken[], position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): { items: vscode.CompletionItem[], inString: boolean } | undefined {
		const isXPathToken = (t: BaseToken) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber;
		const offset = document.offsetAt(position);
		const text = document.getText();
		const tokenStart = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter));
		let cursorIndex = allTokens.findIndex((t) => tokenStart(t) + t.length > offset);
		if (cursorIndex === -1) {
			cursorIndex = allTokens.length;
		}
		const cursorToken = allTokens[cursorIndex];
		// the cursor within a string literal, e.g. cx:fill('|')
		const cursorString = cursorToken && isXPathToken(cursorToken) && cursorToken.tokenType === TokenLevelState.string && tokenStart(cursorToken) < offset ? cursorToken : undefined;
		let first = cursorIndex;
		while (first > 0 && isXPathToken(allTokens[first - 1])) {
			first--;
		}
		let last = cursorIndex;
		while (last < allTokens.length && isXPathToken(allTokens[last])) {
			last++;
		}
		const xpathTokens = allTokens.slice(first, Math.max(last, cursorIndex + 1)).filter(isXPathToken);
		const argStart = cursorIndex - first;
		const previous = xpathTokens[argStart - 1];
		// the empty argument list of a function call, e.g. cx:fill(|) - '()' is a single token
		const isEmptyCall = cursorToken?.charType === CharLevelState.dSep && cursorToken.value === '()' && tokenStart(cursorToken) < offset && previous?.tokenType === TokenLevelState.function;
		const isArgumentStart = previous && (previous.charType === CharLevelState.lB || previous.value === ':=' || (previous.charType === CharLevelState.sep && previous.value === ','));
		if (!isArgumentStart && !isEmptyCall) {
			return undefined;
		}
		const globals = globalInstructionData.concat(importedInstructionData);
		let declaredType: string | undefined;
		const letTypeRange = previous.value === ':=' && previous.tokenType === TokenLevelState.complexExpression ? RecordTypes.letBindingTypeRange(xpathTokens, argStart - 1) : undefined;
		if (isEmptyCall) {
			declaredType = XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Function, previous.value, 1, 0);
		} else if (letTypeRange) {
			const firstType = xpathTokens[letTypeRange[0]];
			const lastType = xpathTokens[letTypeRange[1]];
			declaredType = document.getText(new vscode.Range(firstType.line, firstType.startCharacter, lastType.line, lastType.startCharacter + lastType.length));
		} else {
			const argument = RecordTypes.callArgument(xpathTokens, argStart);
			declaredType = argument ? XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Function, argument.name, argument.arity, argument.position, argument.keyword) : undefined;
		}
		if (!declaredType) {
			return undefined;
		}
		let range: vscode.Range | undefined;
		if (cursorString) {
			// replace the string literal - an unclosed one up to the cursor
			const isClosed = cursorString.value.length > 1 && cursorString.value.endsWith(cursorString.value.charAt(0));
			range = new vscode.Range(cursorString.line, cursorString.startCharacter, isClosed ? cursorString.line : position.line, isClosed ? cursorString.startCharacter + cursorString.length : position.character);
		}
		const quote = cursorString ? cursorString.value.charAt(0) : XsltTokenCompletions.stringLiteralQuote(text, offset);
		const charBefore = offset > 0 ? text.charAt(offset - 1) : '';
		const prefix = charBefore === ',' || charBefore === '=' ? ' ' : '';
		const items = XsltTokenCompletions.getTypeValueCompletions(declaredType, XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData), quote, prefix, range,
			XsltTokenCompletions.enumValueTexts(declaredType, document, globalInstructionData, importedInstructionData));
		// before other completions
		items.forEach((item) => item.sortText = '!' + (item.sortText ?? ''));
		return items.length > 0 ? { items, inString: !!cursorString } : undefined;
	}

	// the quote character for a string literal in the attribute value at the offset: the one that isn't its delimiter
	private static stringLiteralQuote(text: string, offset: number) {
		const textBefore = text.substring(Math.max(0, offset - 2000), offset);
		return textBefore.lastIndexOf('=\'') > textBefore.lastIndexOf('="') ? '"' : '\'';
	}

	// the values of an enumeration type, e.g. 'red' and 'green' for enum('red', 'green'), or true() and false() for xs:boolean
	// - a range, for a string literal the cursor is within, is replaced by the completion - with the text of each value's
	// @value tag, if any, as its documentation
	private static getTypeValueCompletions(typeText: string, itemTypes: Map<string, string>, quote: string, prefix: string, range?: vscode.Range, valueText?: (value: string) => string | undefined): vscode.CompletionItem[] {
		const enumValues = RecordTypes.resolveEnum(typeText, itemTypes);
		if (enumValues) {
			return enumValues.map((value, index) => {
				const literal = `${quote}${value.split(quote).join(quote + quote)}${quote}`;
				const item = new vscode.CompletionItem(literal, vscode.CompletionItemKind.EnumMember);
				item.insertText = range ? literal : prefix + literal;
				if (range) {
					item.range = range;
				}
				item.filterText = literal;
				item.detail = typeText.trim();
				const text = valueText?.(value);
				if (text) {
					item.documentation = new vscode.MarkdownString(text);
				}
				item.sortText = String(index).padStart(4, '0');
				return item;
			});
		}
		const atomicType = typeText.trim().replace(/[?*+]$/, '').trim();
		const booleanType = atomicType === 'xs:boolean' || RecordTypes.resolveNamedType(atomicType, itemTypes) === 'xs:boolean';
		return booleanType ? ['true()', 'false()'].map((value) => {
			const item = new vscode.CompletionItem(value, vscode.CompletionItemKind.Value);
			item.insertText = range ? value : prefix + value;
			if (range) {
				item.range = range;
			}
			item.filterText = value;
			item.detail = 'xs:boolean';
			return item;
		}) : [];
	}

	// XSLT 4.0: within the fixed-namespaces attribute of the outermost element: #standard, the standard prefixes, and the
	// prefixes declared on the element - not the tokens already in the attribute - undefined if the position isn't there
	public static getFixedNamespacesCompletions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const root = FixedNamespaces.rootOffset(text);
		const valueOffset = root !== undefined ? RecordTypes.attributeValueOffset(text, root + 1, 'fixed-namespaces') : undefined;
		const value = root !== undefined ? RecordTypes.attributeOfElementAt(text, root + 1, 'fixed-namespaces', true) : undefined;
		if (root === undefined || valueOffset === undefined || value === undefined || offset < valueOffset || offset > valueOffset + value.length) {
			return undefined;
		}
		const typed = /[^\s"']*$/.exec(text.substring(valueOffset, offset))![0];
		const used = value.split(/\s+/).filter((token) => token !== typed);
		const range = new vscode.Range(position.translate(0, -typed.length), position);
		const native = FixedNamespaces.declarations(text, root);
		const candidates: [string, string][] = [['#standard', 'the prefixes xsl, xml, xs, xsi, fn, math, map, array and err']];
		FixedNamespaces.standard.filter(([prefix]) => prefix !== 'xml').forEach(([prefix, uri]) => candidates.push([prefix, `standard prefix: ${native.get(prefix) ?? uri}`]));
		native.forEach((uri, prefix) => {
			if (!candidates.some(([name]) => name === prefix)) {
				candidates.push([prefix, `declared on this element: ${uri}`]);
			}
		});
		return candidates.filter(([name]) => !used.includes(name)).map(([name, detail], index) => {
			const item = new vscode.CompletionItem(name, name === '#standard' ? vscode.CompletionItemKind.Keyword : vscode.CompletionItemKind.Module);
			item.detail = detail;
			item.range = range;
			item.sortText = String(index).padStart(4, '0');
			return item;
		});
	}

	// within element(...) or attribute(...) - in an 'as' attribute, an expression, e.g. after 'instance of', or a pattern -
	// the kind test at the position: 'element' or 'attribute', whether it's the type annotation, after the comma, and the
	// partly typed name before the position - undefined if the position isn't within one
	public static kindTestAt(document: vscode.TextDocument, position: vscode.Position): { kind: 'element' | 'attribute', isTypeAnnotation: boolean, typed: string } | undefined {
		const offset = document.offsetAt(position);
		const before = document.getText(new vscode.Range(document.positionAt(Math.max(0, offset - 400)), position));
		const typed = /[\w.:*{}\/-]*$/.exec(before)![0];
		let depth = 0;
		let isTypeAnnotation = false;
		for (let i = before.length - typed.length - 1; i > -1; i--) {
			const ch = before.charAt(i);
			if (ch === ')' || ch === ']') {
				depth++;
			} else if (ch === '(' || ch === '[') {
				if (depth === 0) {
					const kind = ch === '(' ? /(?<![\w.:-])(element|attribute)\s*$/.exec(before.substring(0, i))?.[1] : undefined;
					return kind ? { kind: kind as 'element' | 'attribute', isTypeAnnotation, typed } : undefined;
				}
				depth--;
			} else if (ch === ',' && depth === 0) {
				isTypeAnnotation = true;
			} else if (ch === '"' || ch === '\'' || ch === '<' || ch === '>') {
				// the start of the attribute value, or a string literal: not within a kind test
				return undefined;
			}
		}
		return undefined;
	}

	// within element(...) or attribute(...): the element or attribute names - those of the XML context file, then those
	// used in the stylesheet's name tests - and '*', with, for XPath 4.0, wildcards for the prefixed names' local names and
	// prefixes, e.g. *:note and lib:* for lib:note - and after '*' or '*:', the local names of all the names - or after the comma,
	// the type annotations that don't need a schema, e.g. xs:untyped - undefined if the position isn't within
	// one of them
	public static getKindTestNameCompletions(document: vscode.TextDocument, position: vscode.Position, contextSymbols: vscode.DocumentSymbol[], elementNameTests: string[], attributeNameTests: string[], isVersion4: boolean): vscode.CompletionItem[] | undefined {
		const kindTest = XsltTokenCompletions.kindTestAt(document, position);
		if (!kindTest) {
			return undefined;
		}
		const range = new vscode.Range(position.translate(0, -kindTest.typed.length), position);
		const item = (label: string, detail: string, sortPrefix: string, index: number, kind = vscode.CompletionItemKind.Unit) => {
			const completion = new vscode.CompletionItem(label, kind);
			completion.detail = detail;
			completion.range = range;
			completion.sortText = sortPrefix + String(index).padStart(4, '0');
			return completion;
		};
		if (kindTest.isTypeAnnotation) {
			const annotations = kindTest.kind === 'element' ? ['xs:untyped', 'xs:anyType'] : ['xs:untypedAtomic', 'xs:anySimpleType'];
			return annotations.map((name, index) => item(name, 'type annotation', '0', index, vscode.CompletionItemKind.TypeParameter));
		}
		const isElement = kindTest.kind === 'element';
		// the names in the context file, in document order
		const contextNames: string[] = [];
		const collect = (symbols: vscode.DocumentSymbol[]) => symbols.forEach((symbol) => {
			if (symbol.kind === vscode.SymbolKind.Array && symbol.name === 'attributes') {
				if (!isElement) {
					symbol.children.forEach((attribute) => contextNames.push(attribute.name));
				}
			} else if (symbol.kind !== vscode.SymbolKind.Array) {
				if (isElement) {
					contextNames.push(symbol.name);
				}
				collect(symbol.children);
			}
		});
		collect(contextSymbols);
		const names = [...new Set(contextNames.filter((name) => /^[\w.-]+(:[\w.-]+)?$/.test(name) && !name.startsWith('xmlns')))];
		const stylesheetNames = [...new Set((isElement ? elementNameTests : attributeNameTests.map((name) => name.replace(/^@/, '')))
			.filter((name) => /^[\w.-]+(:[\w.-]+)?$/.test(name) && !names.includes(name)))];
		const what = isElement ? 'element' : 'attribute';
		const wildcard = (localName: string, index: number) => item(`*:${localName}`, `${what} '${localName}' in any namespace`, '3', index, vscode.CompletionItemKind.Operator);
		if (isVersion4 && (kindTest.typed === '*' || kindTest.typed.startsWith('*:'))) {
			// XPath 4.0: after '*' or '*:', the local names of all the names, prefixed or not, e.g. *:book, and *:note for
			// lib:note - the names themselves wouldn't match what's typed - and after '*', '*' and the prefixes too, e.g. lib:*
			const allNames = names.concat(stylesheetNames);
			const wildcards = [...new Set(allNames.map((name) => name.split(':').pop()!))].map(wildcard);
			if (kindTest.typed.startsWith('*:')) {
				return wildcards;
			}
			const prefixes = [...new Set(allNames.filter((name) => name.includes(':')).map((name) => name.split(':')[0]))];
			return [item('*', `any ${what}`, '2', 0, vscode.CompletionItemKind.Operator)].concat(wildcards,
				prefixes.map((prefix, index) => item(`${prefix}:*`, `any ${what} in the namespace for '${prefix}'`, '4', index, vscode.CompletionItemKind.Operator)));
		}
		const items = names.map((name, index) => item(name, `${what} in the XML context file`, '0', index))
			.concat(stylesheetNames.map((name, index) => item(name, `${what} name in the stylesheet`, '1', index)));
		items.push(item('*', `any ${what}`, '2', 0, vscode.CompletionItemKind.Operator));
		if (isVersion4) {
			// XPath 4.0 wildcards: for the local names of the prefixed names, e.g. *:note for lib:note - which matches in any
			// namespace, whatever prefix the stylesheet binds to it - and for their prefixes, e.g. lib:*
			const prefixed = names.concat(stylesheetNames).filter((name) => name.includes(':'));
			const localNames = [...new Set(prefixed.map((name) => name.split(':')[1]))];
			localNames.forEach((localName, index) => items.push(wildcard(localName, index)));
			const prefixes = [...new Set(prefixed.map((name) => name.split(':')[0]))];
			prefixes.forEach((prefix, index) => items.push(item(`${prefix}:*`, `any ${what} in the namespace for '${prefix}'`, '4', index, vscode.CompletionItemKind.Operator)));
		}
		return items;
	}

	// XSLT 4.0: within the content of a documentation note - an xsl:note with format="xdoc-md" - the tag names after '@',
	// and after '@param', '@field' or '@value', the names of the parameters, record fields or enumeration values that aren't documented yet - otherwise there are no completions -
	// undefined if the position isn't within a documentation note
	public static getNoteCompletions(document: vscode.TextDocument, position: vscode.Position, globals: GlobalInstructionData[] = []): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const noteStart = offset > 0 ? text.lastIndexOf(RecordTypes.xsltTag(text, 'note'), offset - 1) : -1;
		const startTagEnd = noteStart > -1 ? text.indexOf('>', noteStart) : -1;
		// the cursor is after the note's start tag, with no other markup since, except CDATA sections - and it may be in one
		const contentBefore = startTagEnd > -1 && startTagEnd < offset ? text.substring(startTagEnd + 1, offset).replace(/<!\[CDATA\[[\s\S]*?(\]\]>|$)/g, '') : '<';
		if (contentBefore.includes('<') || RecordTypes.attributeOfElementAt(text, noteStart + 1, 'format') !== XdocNotes.format) {
			return undefined;
		}
		const lineBefore = document.lineAt(position.line).text.substring(0, position.character);
		const markup = RecordTypes.blankMarkup(text);
		const ancestors = RecordTypes.openElements(markup, noteStart);
		const declaration = ancestors[ancestors.length - 1];
		const param = /@param\s+(\$?[\w.-]*)$/.exec(lineBefore);
		if (param) {
			if (!declaration) {
				return [];
			}
			const note = XdocNotes.parseNote(text, markup, noteStart);
			const documented = (note?.tags ?? []).filter((tag) => tag.name === 'param').map((tag) => tag.paramName);
			const range = new vscode.Range(position.translate(0, -param[1].length), position);
			return XdocNotes.paramNames(text, markup, declaration.offset).filter((name) => !documented.includes(name)).map((name, index) => {
				const item = new vscode.CompletionItem('$' + name, vscode.CompletionItemKind.Variable);
				item.insertText = `$${name} `;
				item.range = range;
				item.sortText = String(index).padStart(4, '0');
				return item;
			});
		}
		// after @variable, in a module note, the global variables
		const variable = /@variable\s+(\$?[\w.-]*)$/.exec(lineBefore);
		if (variable) {
			if (!declaration || !XdocNotes.rootNames.includes(declaration.name)) {
				return [];
			}
			const note = XdocNotes.parseNote(text, markup, noteStart);
			const documented = (note?.tags ?? []).filter((tag) => tag.name === 'variable').map((tag) => tag.paramName);
			const range = new vscode.Range(position.translate(0, -variable[1].length), position);
			return RecordTypes.childElements(text, markup, declaration.offset, 'xsl:variable').map((offset) => RecordTypes.attributeOfElementAt(text, offset + 1, 'name'))
				.filter((name): name is string => !!name && !documented.includes(name)).map((name, index) => {
					const item = new vscode.CompletionItem('$' + name, vscode.CompletionItemKind.Variable);
					item.insertText = `$${name} `;
					item.range = range;
					item.sortText = String(index).padStart(4, '0');
					return item;
				});
		}
		// after @field, the fields of an xsl:item-type's record type - quoted if they're not NCNames
		const field = /@field\s+((?:'[^']*|"[^"]*|[\w.-]*))$/.exec(lineBefore);
		if (field) {
			if (declaration?.name !== 'xsl:item-type') {
				return [];
			}
			const note = XdocNotes.parseNote(text, markup, noteStart);
			const documented = (note?.tags ?? []).filter((tag) => tag.name === 'field').map((tag) => tag.fieldName);
			const range = new vscode.Range(position.translate(0, -field[1].length), position);
			return (XdocNotes.declarationFieldNames(text, declaration.offset) ?? []).filter((name) => !documented.includes(name)).map((name, index) => {
				const label = XdocNotes.fieldLabel(name);
				const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Field);
				item.insertText = `${label} `;
				item.range = range;
				item.sortText = String(index).padStart(4, '0');
				return item;
			});
		}
		// after @value, the values of an xsl:item-type's enumeration type - quoted if they're not NCNames
		const value = /@value\s+((?:'[^']*|"[^"]*|[\w.-]*))$/.exec(lineBefore);
		if (value) {
			if (declaration?.name !== 'xsl:item-type') {
				return [];
			}
			const note = XdocNotes.parseNote(text, markup, noteStart);
			const documented = (note?.tags ?? []).filter((tag) => tag.name === 'value').map((tag) => tag.fieldName);
			const range = new vscode.Range(position.translate(0, -value[1].length), position);
			return (XdocNotes.declarationEnumValues(text, declaration.offset) ?? []).filter((v) => !documented.includes(v)).map((v, index) => {
				const label = XdocNotes.valueLabel(v);
				const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.EnumMember);
				item.insertText = `${XdocNotes.escapeContent(label)} `;
				item.range = range;
				item.sortText = String(index).padStart(4, '0');
				return item;
			});
		}
		// after @see, or in a code span, references to the declarations, e.g. my:area#2
		const see = /^\s*@see[ \t]+((?:template[ \t]+)?[^\s`]*)$/.exec(lineBefore);
		const codeSpan = see ? null : /(?<!`)`(?!`)([^`]*)$/.exec(lineBefore);
		const isOpenSpan = !!codeSpan && (lineBefore.substring(0, codeSpan.index).match(/`/g) ?? []).length % 2 === 0;
		if (see || isOpenSpan) {
			const typed = see ? see[1] : codeSpan![1];
			const range = new vscode.Range(position.translate(0, -typed.length), position);
			// in a code span, the closing backtick, unless it's there already
			const close = isOpenSpan && document.lineAt(position.line).text.charAt(position.character) !== '`' ? '`' : '';
			const own = declaration && (declaration.name === 'xsl:function' || declaration.name === 'xsl:template') ? XdocNotes.paramNames(text, markup, declaration.offset) : [];
			return XsltTokenCompletions.noteReferenceCompletions(globals, document, own, isOpenSpan).map((item, index) => {
				item.range = range;
				item.insertText = (item.insertText as string) + close;
				item.sortText = String(index).padStart(4, '0');
				return item;
			});
		}
		const tag = /@([\w-]*)$/.exec(lineBefore);
		if (tag) {
			const range = new vscode.Range(position.translate(0, -tag[1].length), position);
			// for an xsl:item-type, @field for a record type and @value for an enumeration type
			const itemTypeKind = declaration?.name === 'xsl:item-type' ? XdocNotes.itemTypeKind(text, declaration.offset) : undefined;
			return XdocNotes.tagNamesFor(declaration?.name, itemTypeKind).map((name, index) => {
				const item = new vscode.CompletionItem('@' + name, vscode.CompletionItemKind.Keyword);
				item.insertText = name + ' ';
				item.filterText = name;
				item.range = range;
				item.detail = XdocNotes.tagDescriptions[name];
				item.sortText = String(index).padStart(4, '0');
				if (name === 'param' || name === 'variable' || name === 'field' || name === 'value' || name === 'see') {
					// then the parameter, variable or field names, or the values - or for @see, the declarations
					item.command = { command: 'editor.action.triggerSuggest', title: `${name} names` };
				}
				return item;
			});
		}
		return [];
	}

	// XSLT 4.0: for a reference in a documentation note (see XdocReferences), an item for each declaration, written so
	// that it refers to it: the parameters of the function or template the note documents (own), global params and
	// variables, functions by arity, item types, and named templates - for a code span, only names that are references
	// there, e.g. 'template draw', not 'draw'
	private static noteReferenceCompletions(globals: GlobalInstructionData[], document: vscode.TextDocument, own: string[], inCodeSpan: boolean): vscode.CompletionItem[] {
		const items: vscode.CompletionItem[] = [];
		const labels = new Set<string>();
		const moduleTexts = new Map<string, string | undefined>();
		const moduleText = (href: string | undefined) => {
			if (!href) {
				return document.getText();
			} else if (!moduleTexts.has(href)) {
				try {
					moduleTexts.set(href, fs.readFileSync(href, 'utf8'));
				} catch {
					moduleTexts.set(href, undefined);
				}
			}
			return moduleTexts.get(href);
		};
		// the declaration's documentation note, and where it's declared
		const documentation = (global: GlobalInstructionData) => {
			const text = moduleText(global.href);
			const tagStart = text ? text.lastIndexOf('<', XdocNotes.offsetAt(text, global.token.line, global.token.startCharacter)) : -1;
			const note = text && tagStart > -1 ? XdocNotes.forDeclaration(text, tagStart) : undefined;
			const declared = global.href ? `Declared in ${path.basename(global.href)}` : 'Declared in this stylesheet';
			return new vscode.MarkdownString(note ? `${XdocNotes.toMarkdown(note)}\n\n---\n${declared}` : declared);
		};
		const add = (label: string, kind: vscode.CompletionItemKind, detail: string, global?: GlobalInstructionData) => {
			if (labels.has(label)) {
				return;
			}
			labels.add(label);
			const item = new vscode.CompletionItem(label, kind);
			item.insertText = label;
			item.detail = detail;
			if (global) {
				item.documentation = documentation(global);
			}
			items.push(item);
		};
		const params = (global: GlobalInstructionData, count: number) => (global.memberNames ?? []).slice(0, count).map((name, i) => global.memberTypes?.[i] ? `$${name} as ${global.memberTypes[i]}` : `$${name}`).join(', ');
		own.forEach((name) => add('$' + name, vscode.CompletionItemKind.Variable, 'parameter'));
		globals.filter((g) => g.type === GlobalInstructionType.Parameter || g.type === GlobalInstructionType.Variable).forEach((g) => {
			add('$' + g.name, vscode.CompletionItemKind.Variable, `${g.type === GlobalInstructionType.Parameter ? 'global parameter' : 'global variable'}${g.declaredType ? ' as ' + g.declaredType : ''}`, g);
		});
		const functions = globals.filter((g) => g.type === GlobalInstructionType.Function);
		const itemTypes = globals.filter((g) => g.type === GlobalInstructionType.ItemType);
		functions.forEach((g) => {
			const returnType = g.returnType ? ` as ${g.returnType}` : '';
			if (g.idNumber < 0) {
				add(`${g.name}()`, vscode.CompletionItemKind.Function, 'function', g);
				return;
			}
			// an item for each arity, with optional parameters
			const optional = (g.memberOptional ?? []).filter((isOptional) => isOptional).length;
			for (let arity = g.idNumber - optional; arity <= g.idNumber; arity++) {
				add(`${g.name}#${arity}`, vscode.CompletionItemKind.Function, `${g.name}(${params(g, arity)})${returnType}`, g);
			}
		});
		itemTypes.filter((g) => !inCodeSpan || g.name.includes(':')).forEach((g) => add(g.name, vscode.CompletionItemKind.Struct, `type${g.declaredType ? ' as ' + g.declaredType : ''}`, g));
		globals.filter((g) => g.type === GlobalInstructionType.Template).forEach((g) => {
			// the name alone refers to a function or item type first, and in a code span, an unprefixed one isn't a reference
			const isAmbiguous = inCodeSpan || functions.some((f) => f.name === g.name) || itemTypes.some((t) => t.name === g.name);
			add(isAmbiguous ? `template ${g.name}` : g.name, vscode.CompletionItemKind.Method, `template ${g.name}(${params(g, g.memberNames?.length ?? 0)})`, g);
		});
		return items;
	}

	// XSLT 4.0: in the test of an xsl:when in an xsl:switch whose select has an enumeration type, the values that no
	// xsl:when of the switch tests yet - for an empty test, a string literal being typed, or after a ',' in a sequence
	public static getSwitchCaseCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset - 1);
		const test = RecordTypes.xsltPattern(/^<xsl:when\s(?:[^<>]*\s)?test\s*=\s*(["'])((?:(?!\1)[^<>])*)$/, text).exec(text.substring(tagStart, offset));
		if (tagStart < 0 || !test) {
			return undefined;
		}
		// the value so far: string literals separated by ',', then an empty value or a string literal being typed
		const valueSoFar = test[2];
		const lastComma = valueSoFar.lastIndexOf(',');
		const partial = valueSoFar.substring(lastComma + 1).trimStart();
		const stringQuote = /^(['"])[^'"]*$/.exec(partial)?.[1];
		if (partial !== '' && !stringQuote) {
			return undefined;
		}
		const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text), tagStart);
		const switchElement = ancestors[ancestors.length - 1];
		const declaredType = switchElement?.name === 'xsl:switch' ? XsltTokenDiagnostics.switchTypes.get(document.uri.toString())?.get(switchElement.offset) : undefined;
		if (!declaredType) {
			return undefined;
		}
		// the values tested by the other xsl:when elements, and earlier in this one
		const literals = (value: string) => [...value.matchAll(/(['"])((?:(?!\1).)*)\1/g)].map((m) => m[2].split(m[1] + m[1]).join(m[1]));
		const markup = RecordTypes.blankMarkup(text);
		const used = RecordTypes.childElements(text, markup, switchElement.offset, 'xsl:when').filter((when) => when !== tagStart)
			.flatMap((when) => literals(RecordTypes.attributeOfElementAt(text, when + 1, 'test') ?? '')).concat(literals(valueSoFar.substring(0, lastComma + 1)));
		let range: vscode.Range | undefined;
		if (stringQuote) {
			// replace the string literal, up to and including any closing quote before the end of the attribute value
			const stringStart = offset - partial.length;
			const closing = text.indexOf(stringQuote, offset);
			const attributeEnd = text.indexOf(test[1], offset);
			const stringEnd = closing > -1 && (attributeEnd === -1 || closing < attributeEnd) ? closing + 1 : offset;
			range = new vscode.Range(document.positionAt(stringStart), document.positionAt(stringEnd));
		}
		const quote = stringQuote ?? (test[1] === '\'' ? '"' : '\'');
		const prefix = valueSoFar.trimEnd().endsWith(',') && !valueSoFar.endsWith(' ') ? ' ' : '';
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		const enumValues = RecordTypes.resolveEnum(declaredType, itemTypes) ?? [];
		const items = XsltTokenCompletions.getTypeValueCompletions(declaredType, itemTypes, quote, prefix, range, XsltTokenCompletions.enumValueTexts(declaredType, document, globalInstructionData, importedInstructionData))
			.filter((item, index) => !used.includes(enumValues[index]));
		return items.length > 0 ? items : undefined;
	}

	// in an empty select attribute: the values for its declared type, if that's an enumeration type or xs:boolean - of an
	// xsl:variable etc., an xsl:sequence that is an xsl:function result, or an xsl:map-entry for a record field
	public static getSelectValueCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset - 1);
		// an empty select, or one with a string literal being typed, e.g. select="'|'" - [3] is the string literal's quote -
		// or the content of an XSLT 4.0 xsl:select element, e.g. <xsl:select>|
		const emptySelect = /^<([\w.:-]+)\s(?:[^<>]*\s)?select\s*=\s*(["'])\s*(?:(?!\2)(['"])[^'"<>]*)?$/.exec(text.substring(tagStart, offset)) ??
			RecordTypes.xsltPattern(/^<(xsl:select)(?:\s[^<>]*)?>()\s*(?:(['"])[^'"<>]*)?$/, text).exec(text.substring(tagStart, offset));
		if (tagStart < 0 || !emptySelect) {
			return undefined;
		}
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		const typeText = XsltTokenCompletions.declaredTypeForSelect(text, tagStart + 1, itemTypes, XsltTokenCompletions.templateParamTypes(globalInstructionData, importedInstructionData));
		let range: vscode.Range | undefined;
		const stringQuote = emptySelect[3];
		if (stringQuote) {
			// replace the string literal, up to and including any closing quote before the end of the attribute value
			const stringStart = text.lastIndexOf(stringQuote, offset - 1);
			const closing = text.indexOf(stringQuote, offset);
			const attributeEnd = emptySelect[2] ? text.indexOf(emptySelect[2], offset) : text.indexOf('<', offset);
			const stringEnd = closing > -1 && (attributeEnd === -1 || closing < attributeEnd) ? closing + 1 : offset;
			range = new vscode.Range(document.positionAt(stringStart), document.positionAt(stringEnd));
		}
		// the quote that isn't the attribute's delimiter - an apostrophe in xsl:select content
		const quote = stringQuote ?? (emptySelect[2] === '\'' ? '"' : '\'');
		const values = typeText ? XsltTokenCompletions.getTypeValueCompletions(typeText, itemTypes, quote, '', range, XsltTokenCompletions.enumValueTexts(typeText, document, globalInstructionData, importedInstructionData)) : [];
		return values.length > 0 ? values : undefined;
	}

	// the entries of a map constructor for the record type, e.g. 'r': ${1:__TODO.r}, 'i': ${2:__TODO.i} - a field with
	// a record type has a nested map constructor
	private static recordMapEntries(record: RecordType, itemTypes: Map<string, string>, allFields: boolean, tabStop: { next: number }, depth: number): string {
		// entries at this depth are indented by depth + 1 steps, relative to the line of the outermost map constructor
		const indent = '\t'.repeat(depth + 1);
		return record.fields.filter((field) => allFields || !field.optional).map((field) => {
			const key = XsltTokenCompletions.snippetEscape(`'${field.name}'`);
			const fieldRecord = depth < 5 ? RecordTypes.fieldRecord(field, itemTypes) : undefined;
			if (fieldRecord && fieldRecord.fields.length > 0) {
				return `${key}: {\n${indent}\t${XsltTokenCompletions.recordMapEntries(fieldRecord, itemTypes, allFields, tabStop, depth + 1)}\n${indent}}`;
			}
			const placeholder = XsltTokenDiagnostics.placeholderPrefix + field.name.replace(/[^\w.]/g, '_');
			return `${key}: \${${tabStop.next++}:${XsltTokenCompletions.snippetEscape(placeholder)}}`;
		}).join(`,\n${indent}`);
	}

	// the fields set by the attributes of an xsl:record (XSLT 4.0) - none for an xsl:map
	private static recordAttributeNames(text: string, element: { name: string, offset: number }) {
		return element.name === 'xsl:record' ? RecordTypes.attributesOfElementAt(text, element.offset).map((a) => a.name).filter(RecordTypes.isFieldAttribute) : [];
	}

	// XSLT 4.0: within the start tag of an xsl:record with a record type, where an attribute name can be, e.g.
	// <xsl:record r="1" | - an attribute for each field that isn't yet an attribute or the key of an xsl:map-entry child -
	// undefined if it's not such a position
	public static getRecordAttributeCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset - 1);
		// [1] is the attribute name typed so far
		const namePosition = tagStart > -1 ? RecordTypes.xsltPattern(/^<xsl:record(?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*\s+([\w.-]*)$/, text).exec(text.substring(tagStart, offset)) : null;
		if (!namePosition) {
			return undefined;
		}
		const markup = RecordTypes.blankMarkup(text);
		const ancestors = RecordTypes.openElements(markup, tagStart).concat([{ name: 'xsl:record', offset: tagStart }]);
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		const record = RecordTypes.xslMapRecord(text, ancestors, ancestors.length - 1, itemTypes, XsltTokenCompletions.templateParamTypes(globalInstructionData, importedInstructionData));
		if (!record) {
			return undefined;
		}
		// the attributes before and after the cursor, and the keys of xsl:map-entry children
		const typedName = namePosition[1];
		const tagEnd = new RegExp(RecordTypes.tagPattern, 'y');
		tagEnd.lastIndex = tagStart;
		const tagMatch = tagEnd.exec(markup);
		const after = /^[\w.-]*((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)/.exec(text.substring(offset))![1];
		const usedNames = XsltTokenCompletions.recordAttributeNames(text, { name: 'xsl:record', offset: tagStart })
			.concat([...after.matchAll(/([\w.:-]+)\s*=/g)].map((m) => m[1]).filter(RecordTypes.isFieldAttribute))
			.concat(tagMatch && !tagMatch[3] ? RecordTypes.mapEntryKeys(text, markup, tagStart).map((k) => k.key) : []);
		const range = new vscode.Range(document.positionAt(offset - typedName.length), position);
		const documentation = XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData);
		return record.fields.filter((field) => RecordTypes.isNCName(field.name) && !usedNames.includes(field.name)).map((field, index) => {
			const item = new vscode.CompletionItem(field.name, vscode.CompletionItemKind.Field);
			item.insertText = new vscode.SnippetString(`${field.name}="$1"`);
			item.range = range;
			item.detail = (field.type ?? 'item()*') + (field.optional ? ' (optional)' : '');
			item.documentation = documentation(field);
			// before the standard attributes: required fields first, in declaration order
			item.sortText = '!' + (field.optional ? '1' : '0') + String(index).padStart(4, '0');
			return item;
		});
	}

	// XPath 4.0 record types: within an xsl:map whose result has a record type, an xsl:map-entry for each field that
	// isn't yet an entry - for an element name after '<', e.g. <xsl:map><| - undefined if it's not such a position
	public static getMapEntryElementCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const nameStart = /<([\w.:-]*)$/.exec(text.substring(Math.max(0, offset - 100), offset));
		if (!nameStart) {
			return undefined;
		}
		const tagStart = offset - nameStart[0].length;
		const markup = RecordTypes.blankMarkup(text);
		const ancestors = RecordTypes.openElements(markup, tagStart);
		const mapIndex = ancestors.length - 1;
		if (mapIndex < 0 || !RecordTypes.isMapInstruction(ancestors[mapIndex].name)) {
			return undefined;
		}
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		const record = RecordTypes.xslMapRecord(text, ancestors, mapIndex, itemTypes, XsltTokenCompletions.templateParamTypes(globalInstructionData, importedInstructionData));
		if (!record) {
			return undefined;
		}
		const usedKeys = RecordTypes.mapEntryKeys(text, markup, ancestors[mapIndex].offset).map((k) => k.key).concat(XsltTokenCompletions.recordAttributeNames(text, ancestors[mapIndex]));
		const range = new vscode.Range(document.positionAt(tagStart + 1), position);
		const documentation = XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData);
		return record.fields.filter((field) => !usedKeys.includes(field.name)).map((field, index) => {
			const key = XsltTokenCompletions.snippetEscape(`'${field.name}'`);
			const item = new vscode.CompletionItem(`xsl:map-entry '${field.name}'`, vscode.CompletionItemKind.Field);
			// a field with a record type gets an xsl:map for its value
			item.insertText = new vscode.SnippetString(RecordTypes.fieldRecord(field, itemTypes) ?
				`xsl:map-entry key="${key}">\n\t<xsl:map>\n\t\t$0\n\t</xsl:map>\n</xsl:map-entry>` :
				`xsl:map-entry key="${key}" select="$1"/>$0`);
			item.range = range;
			item.filterText = `xsl:map-entry ${field.name}`;
			item.detail = (field.type ?? 'item()*') + (field.optional ? ' (optional)' : '');
			item.documentation = documentation(field);
			// before other element completions: required fields first, in declaration order
			item.sortText = '!' + (field.optional ? '1' : '0') + String(index).padStart(4, '0');
			return item;
		});
	}

	// XPath 4.0 keyword arguments: at the start of a function call argument, e.g. ex:area(2, |) or ex:area(2, sc|), an
	// item 'name := ' for each parameter of the called function not already supplied, by position or keyword - for
	// user-defined functions, and built-in functions, from their signatures. keywordsOnly is true after a keyword
	// argument, as a positional argument can't follow one - undefined if it's not such a position
	public static getKeywordArgumentCompletions(document: vscode.TextDocument, allTokens: BaseToken[], position: vscode.Position, isXPathDocument: boolean,
		globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): { items: vscode.CompletionItem[], keywordsOnly: boolean } | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const wordStart = offset - /[\w.-]*$/.exec(text.substring(Math.max(0, offset - 100), offset))![0].length;
		const tokenStart = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter));
		const tokenEnd = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter + t.length));
		const tokens = allTokens.filter((t) => t.tokenType < XsltTokenCompletions.xsltStartTokenNumber && t.tokenType !== TokenLevelState.comment);
		const isOpen = (t: BaseToken) => t.charType === CharLevelState.lB || t.charType === CharLevelState.lPr || t.charType === CharLevelState.lBr;
		const isClose = (t: BaseToken) => t.charType === CharLevelState.rB || t.charType === CharLevelState.rPr || t.charType === CharLevelState.rBr;
		let openIndex = -1;
		let currentIndex = -1;
		// an empty argument list, e.g. ex:area(|), is a single '()' token
		const emptyCall = tokens.findIndex((t) => t.value === '()' && tokenStart(t) < offset && offset < tokenEnd(t));
		if (emptyCall > 0 && tokens[emptyCall - 1].tokenType === TokenLevelState.function) {
			openIndex = emptyCall;
		} else {
			let previousIndex = -1;
			for (let i = 0; i < tokens.length && tokenEnd(tokens[i]) <= wordStart; i++) {
				previousIndex = i;
			}
			const previous = tokens[previousIndex];
			const isArgumentStart = !!previous && (previous.charType === CharLevelState.lB || (previous.charType === CharLevelState.sep && previous.value === ','));
			if (!isArgumentStart || !/^\s*$/.test(text.substring(tokenEnd(previous), wordStart))) {
				return undefined;
			}
			// the '(' of the enclosing call
			let depth = 0;
			for (let i = previousIndex; i > -1 && openIndex === -1; i--) {
				if (isClose(tokens[i])) {
					depth++;
				} else if (isOpen(tokens[i])) {
					if (depth-- === 0) {
						openIndex = tokens[i].charType === CharLevelState.lB && tokens[i - 1]?.tokenType === TokenLevelState.function ? i : -2;
					}
				}
			}
			currentIndex = previousIndex + 1;
		}
		if (openIndex < 0) {
			return undefined;
		}
		// the other arguments of the call: positional, or keyword arguments by name
		let positionalCount = 0;
		let keywordsBefore = false;
		const usedKeywords: string[] = [];
		if (currentIndex > -1) {
			let depth = 0;
			let argStart = openIndex + 1;
			for (let i = openIndex + 1; i <= tokens.length; i++) {
				const t = tokens[i];
				const isEnd = !t || (depth === 0 && (isClose(t) || (t.charType === CharLevelState.sep && t.value === ',')));
				if (isEnd) {
					const isKeyword = tokens[argStart]?.tokenType === TokenLevelState.mapKey && tokens[argStart + 1]?.value === ':=';
					if (argStart !== currentIndex && argStart < i) {
						if (isKeyword) {
							usedKeywords.push(tokens[argStart].value);
							keywordsBefore = keywordsBefore || argStart < currentIndex;
						} else if (argStart < currentIndex) {
							positionalCount++;
						}
					}
					if (!t || isClose(t)) {
						break;
					}
					argStart = i + 1;
				} else if (isOpen(t)) {
					depth++;
				} else if (isClose(t)) {
					depth--;
				}
			}
		}
		if (tokens[openIndex - 2]?.value === '=>' || tokens[openIndex - 2]?.value === '=!>') {
			// the first argument is the left-hand side of the arrow operator
			positionalCount++;
		}
		// the parameters of the called function
		const functionName = tokens[openIndex - 1].value;
		const globals = globalInstructionData.concat(importedInstructionData).filter((g) => g.type === GlobalInstructionType.Function && g.name === functionName && g.memberNames);
		const declaration = globals.reduce<GlobalInstructionData | undefined>((best, g) => !best || g.idNumber > best.idNumber ? g : best, undefined);
		let params: { name: string, type?: string, text?: string }[] = [];
		if (declaration) {
			const note = XdocNotes.forGlobal(declaration, text);
			params = declaration.memberNames!.map((name, i) => ({ name, type: declaration.memberTypes?.[i], text: note ? XdocNotes.paramText(note, name) : undefined }));
		} else {
			const builtinName = functionName.startsWith('fn:') ? functionName.substring(3) : functionName;
			const builtin = (isXPathDocument ? XPathFunctionDetails.xpathDataPlus40 : XPathFunctionDetails.dataPlus40).find((f) => f.name === builtinName);
			params = builtin ? XsltTokenCompletions.signatureParams(builtin.signature) : [];
		}
		const range = new vscode.Range(document.positionAt(wordStart), position);
		const items = params.slice(positionalCount).filter((param) => !usedKeywords.includes(param.name)).map((param, index) => {
			const item = new vscode.CompletionItem(`${param.name} :=`, vscode.CompletionItemKind.Property);
			item.insertText = `${param.name} := `;
			item.filterText = param.name;
			item.range = range;
			item.detail = param.type ?? 'item()*';
			if (param.text) {
				item.documentation = new vscode.MarkdownString(param.text);
			}
			// before other completions, in declaration order
			item.sortText = '!' + String(index).padStart(3, '0');
			return item;
		});
		return { items, keywordsOnly: keywordsBefore };
	}

	// the parameters in an XPath 4.0 function signature, e.g. 'format-number($value as xs:numeric?, $picture as
	// xs:string, $options as (xs:string | map(*))? := {}) as xs:string'
	private static signatureParams(signature: string): { name: string, type?: string }[] {
		const open = signature.indexOf('(');
		let depth = 0;
		let close = -1;
		for (let i = open; i < signature.length && close === -1; i++) {
			if ('([{'.includes(signature[i])) {
				depth++;
			} else if (')]}'.includes(signature[i]) && --depth === 0) {
				close = i;
			}
		}
		const params: { name: string, type?: string }[] = [];
		let partStart = open + 1;
		depth = 0;
		for (let i = open + 1; open > -1 && i <= close; i++) {
			if (i === close || (signature[i] === ',' && depth === 0)) {
				const param = /^\s*\$([\w.-]+)(?:\s+as\s+([\s\S]*?))?(?:\s*(?:\.\.\.)?\s*:=[\s\S]*)?\s*$/.exec(signature.substring(partStart, i));
				if (param) {
					params.push({ name: param[1], type: param[2]?.replace(/\s*\.\.\.$/, '') });
				}
				partStart = i + 1;
			} else if ('([{'.includes(signature[i])) {
				depth++;
			} else if (')]}'.includes(signature[i])) {
				depth--;
			}
		}
		return params;
	}

	// keyword operators after an operand, e.g. '1 |' or '$a c|' - operators of 3 characters or fewer, e.g. 'and', 'eq' or
	// 'div', are quicker to type than to choose, so they're not included
	private static readonly operatorKeywords = ['cast as', 'castable as', 'instance of', 'treat as', 'idiv', 'union', 'intersect', 'except'];
	private static readonly operatorKeywords40 = ['otherwise'].concat(Data.nodeComparisons40);
	// snippets for the expressions with several parts, at the start of an expression
	private static readonly expressionSnippets: [string, string][] = [
		['for $x in … return …', 'for $${1:x} in ${2} return ${0}'],
		['let $x := … return …', 'let $${1:x} := ${2} return ${0}'],
		['some $x in … satisfies …', 'some $${1:x} in ${2} satisfies ${0}'],
		['every $x in … satisfies …', 'every $${1:x} in ${2} satisfies ${0}'],
		['if (…) then … else …', 'if (${1}) then ${2} else ${0}'],
		['map { … }', 'map { ${0} }'],
		['array { … }', 'array { ${0} }']
	];
	private static readonly expressionSnippets40: [string, string][] = [
		['if (…) { … }', 'if (${1}) { ${0} }'],
		['for $x at $i in … return …', 'for $${1:x} at $${2:i} in ${3} return ${0}'],
		['for key $k value $v in … return …', 'for key $${1:k} value $${2:v} in ${3} return ${0}']
	];

	// the XPath completions adjusted for the position: after an operand, only keyword operators - including 'return' or
	// 'satisfies' where the completions have them - or at the start of an expression, where the completions include the
	// built-in functions, snippets for the expressions with several parts as well
	public static adjustExpressionCompletions(document: vscode.TextDocument, allTokens: BaseToken[], position: vscode.Position, isVersion4: boolean, completions: vscode.CompletionItem[]): vscode.CompletionItem[] {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const wordStart = offset - /[\w.:-]*$/.exec(text.substring(Math.max(0, offset - 100), offset))![0].length;
		const range = new vscode.Range(document.positionAt(wordStart), position);
		const tokenStart = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter));
		const tokenEnd = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter + t.length));
		// within the text of a string - e.g. the text of a string template after an enclosed expression, `{$a} te|` - the
		// completions are left as they are: none. The text part of a template before a '{' ends at the '{'
		const withinString = allTokens.some((t) => t.tokenType === TokenLevelState.string && tokenStart(t) < offset &&
			(offset < tokenEnd(t) || (offset === tokenEnd(t) && (t.charType === CharLevelState.lBt || t.charType === CharLevelState.mBt))));
		if (withinString) {
			return completions;
		}
		let previous: BaseToken | undefined;
		let previousIndex = -1;
		for (const t of allTokens) {
			if (tokenEnd(t) > wordStart) {
				break;
			}
			previous = t;
			previousIndex++;
		}
		// only whitespace between the operand and the word - not e.g. the end of the attribute value
		const isOperatorPosition = !!previous && previous.tokenType < XsltTokenCompletions.xsltStartTokenNumber &&
			XsltTokenCompletions.isValueCompletingToken(previous) && /^\s+$/.test(text.substring(tokenEnd(previous), wordStart));
		if (isOperatorPosition && XsltTokenCompletions.closesIfCondition(allTokens, previousIndex)) {
			// after the condition of an 'if', e.g. 'if (empty(@a)) |', only 'then' - a braced 'if' in XPath 4.0 has '{' instead
			const item = new vscode.CompletionItem('then', vscode.CompletionItemKind.Keyword);
			item.insertText = 'then ';
			item.range = range;
			return [item];
		}
		if (isOperatorPosition) {
			const keywords = completions.filter((item) => item.kind === vscode.CompletionItemKind.Keyword);
			const labels = keywords.map((item) => (typeof item.label === 'string' ? item.label : item.label.label).trim());
			const elseKeyword = XsltTokenCompletions.isElseAllowed(allTokens, previousIndex, isVersion4) ? ['else'] : [];
			elseKeyword.concat(XsltTokenCompletions.operatorKeywords, isVersion4 ? XsltTokenCompletions.operatorKeywords40 : []).forEach((keyword) => {
				if (!labels.includes(keyword)) {
					const item = new vscode.CompletionItem(keyword, vscode.CompletionItemKind.Keyword);
					item.insertText = keyword + ' ';
					item.range = range;
					keywords.push(item);
				}
			});
			return keywords;
		}
		const isExpressionStart = completions.some((item) => item.kind === vscode.CompletionItemKind.Function && item.label === 'count');
		if (!isExpressionStart) {
			return completions;
		}
		const snippets = XsltTokenCompletions.expressionSnippets.concat(isVersion4 ? XsltTokenCompletions.expressionSnippets40 : []).map(([label, snippet], index) => {
			const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Snippet);
			item.insertText = new vscode.SnippetString(snippet);
			item.filterText = label.split(' ')[0];
			item.range = range;
			// after the other completions, until the start of the keyword is typed
			item.sortText = '~' + String(index).padStart(2, '0');
			return item;
		});
		// xdm:trace, from the xdm-view library bundled with the extension - unless it's included already, when it's one of
		// the stylesheet's functions; if not, the quick fix for its warning includes it
		if (!completions.some((item) => item.label === 'xdm:trace')) {
			const trace = new vscode.CompletionItem(XsltTokenCompletions.xdmTraceSnippetLabel, vscode.CompletionItemKind.Snippet);
			trace.insertText = new vscode.SnippetString("xdm:trace(${1:value}, '${2:label}')$0");
			trace.filterText = 'xdm:trace';
			trace.detail = 'xdm:trace($value, $label?, $useColor?) as item()*';
			trace.documentation = new vscode.MarkdownString('As `trace()`, it returns `$value` unchanged - and writes `label: value` with `xsl:message`, ' +
				'pretty-printed and colored (unless the `NO_COLOR` environment variable is set, or `$useColor` is `false()`). ' +
				'From the xdm-view library bundled with the extension: the quick fix for its warning includes the library\'s module.');
			trace.range = range;
			trace.sortText = '~' + String(snippets.length).padStart(2, '0');
			snippets.push(trace);
		}
		return completions.concat(snippets);
	}

	// the token at index is the ')' that closes the condition of an 'if', e.g. the last ')' of 'if (empty(@a))'
	private static closesIfCondition(allTokens: BaseToken[], index: number) {
		if (index < 0 || allTokens[index].tokenType !== TokenLevelState.operator || allTokens[index].charType !== CharLevelState.rB) {
			return false;
		}
		let depth = 0;
		for (let i = index; i > -1; i--) {
			const t = allTokens[i];
			if (t.tokenType !== TokenLevelState.operator) {
				continue;
			}
			if (t.charType === CharLevelState.rB) {
				depth++;
			} else if (t.charType === CharLevelState.lB && --depth === 0) {
				const before = allTokens[i - 1];
				return before?.tokenType === TokenLevelState.complexExpression && before.value === 'if';
			}
		}
		return false;
	}

	// 'else' may follow the token at index: it ends an operand in the 'then' branch of an 'if' without its 'else' - e.g.
	// 'if (a) then 1 |', not within brackets opened in the branch - or, in XPath 4.0, it closes the braces of a braced 'if',
	// e.g. 'if (a) { 1 } |'
	private static isElseAllowed(allTokens: BaseToken[], index: number, isVersion4: boolean) {
		const isOperator = (t: BaseToken, ...charTypes: CharLevelState[]) => t.tokenType === TokenLevelState.operator && charTypes.includes(<CharLevelState>t.charType);
		if (isOperator(allTokens[index], CharLevelState.rBr)) {
			if (!isVersion4) {
				return false;
			}
			let braceDepth = 0;
			for (let i = index; i > -1; i--) {
				const t = allTokens[i];
				if (t.tokenType >= XsltTokenCompletions.xsltStartTokenNumber) {
					return false;
				}
				if (isOperator(t, CharLevelState.rBr)) {
					braceDepth++;
				} else if (isOperator(t, CharLevelState.lBr) && --braceDepth === 0) {
					return XsltTokenCompletions.closesIfCondition(allTokens, i - 1);
				}
			}
			return false;
		}
		let depth = 0;
		// the 'else' of each nested 'if' passed, still to be matched with its 'then'
		let elses = 0;
		for (let i = index; i > -1; i--) {
			const t = allTokens[i];
			if (t.tokenType >= XsltTokenCompletions.xsltStartTokenNumber) {
				return false;
			}
			if (isOperator(t, CharLevelState.rB, CharLevelState.rBr, CharLevelState.rPr)) {
				depth++;
			} else if (isOperator(t, CharLevelState.lB, CharLevelState.lBr, CharLevelState.lPr)) {
				if (--depth < 0) {
					// within brackets opened before any 'then'
					return false;
				}
			} else if (depth === 0 && isOperator(t, CharLevelState.sep) && t.value === ',') {
				// the 'then' branch is a single expression: a ',' ends it
				return false;
			} else if (depth === 0 && t.tokenType === TokenLevelState.complexExpression) {
				if (t.value === 'else') {
					elses++;
				} else if (t.value === 'then') {
					if (elses === 0) {
						return true;
					}
					elses--;
				}
			}
		}
		return false;
	}

	public static readonly xdmTraceSnippetLabel ='xdm:trace(…, label) - pretty-printed trace';

	// XSpec: an x:param for each parameter not already passed, for an element name after '<' in an x:call - of the template it
	// calls, by name, or of the function, in order, with its type - undefined if it's not such a position. With the prefix
	// x, which is the XSpec file's when they're shown (see XsltDefinitionProvider)
	public static getXSpecParamElementCompletions(document: vscode.TextDocument, position: vscode.Position, prefix: string, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const nameStart = /<([\w.:-]*)$/.exec(text.substring(Math.max(0, offset - 100), offset));
		if (!nameStart) {
			return undefined;
		}
		const tagStart = offset - nameStart[0].length;
		const markup = RecordTypes.blankMarkup(text);
		const parent = RecordTypes.openElements(markup, tagStart).pop();
		if (parent?.name !== `${prefix ? prefix + ':' : ''}call`) {
			return undefined;
		}
		// its own function or template, or one it inherits from an enclosing scenario's x:call
		const target = XSpecScenario.callTarget(text, parent.offset, prefix);
		const templateName = target?.kind === 'template' ? target.name : undefined;
		const functionName = target?.kind === 'function' ? target.name : undefined;
		const all = globalInstructionData.concat(importedInstructionData);
		const declaration = templateName ? all.find((data) => data.type === GlobalInstructionType.Template && data.name === templateName) :
			// the function with the most parameters, of those with the name
			all.filter((data) => data.type === GlobalInstructionType.Function && data.name === functionName)
				.sort((a, b) => (b.memberNames?.length ?? 0) - (a.memberNames?.length ?? 0))[0];
		if (!declaration?.memberNames) {
			return undefined;
		}
		// those passed by it, and those it inherits
		const passed = (target?.params ?? []).map((childOffset) => RecordTypes.attributeOfElementAt(text, childOffset + 1, 'name')?.trim());
		const note = XdocNotes.forGlobal(declaration, text);
		const range = new vscode.Range(document.positionAt(tagStart + 1), position);
		const items: vscode.CompletionItem[] = [];
		declaration.memberNames.forEach((name, index) => {
			// a template's parameters by name - a function's in order, after those passed
			if (templateName ? passed.includes(name) : index < passed.length) {
				return;
			}
			const type = declaration.memberTypes?.[index];
			const as = type ? ` as="${type}"` : '';
			const item = new vscode.CompletionItem(`x:param ${name}`, vscode.CompletionItemKind.Variable);
			item.insertText = new vscode.SnippetString(templateName ? `x:param name="${name}"${as} select="$1"/>$0` : `x:param${as} select="$1"/><!-- \\$${name} -->$0`);
			item.range = range;
			item.detail = type ?? 'item()*';
			const paramText = note ? XdocNotes.paramText(note, name) : undefined;
			item.documentation = new vscode.MarkdownString(`Parameter of the ${templateName ? 'template' : 'function'}: ${templateName ?? functionName}` + (paramText ? `\n\n${paramText}` : ''));
			// before other element completions, in declaration order
			item.sortText = '!' + String(index).padStart(4, '0');
			items.push(item);
		});
		return items;
	}

	// an xsl:with-param for each parameter not already passed, for an element name after '<' in an xsl:call-template - the
	// called template's parameters - or in an xsl:next-iteration - the xsl:iterate's parameters - undefined if it's not such
	// a position
	public static getWithParamElementCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const nameStart = /<([\w.:-]*)$/.exec(text.substring(Math.max(0, offset - 100), offset));
		if (!nameStart) {
			return undefined;
		}
		const tagStart = offset - nameStart[0].length;
		const markup = RecordTypes.blankMarkup(text);
		const ancestors = RecordTypes.openElements(markup, tagStart);
		const parent = ancestors[ancestors.length - 1];
		let params: { name: string, type?: string, text?: string }[];
		let owner: string;
		if (parent?.name === 'xsl:call-template') {
			const templateName = RecordTypes.attributeOfElementAt(text, parent.offset + 1, 'name');
			const isTemplate = (data: GlobalInstructionData) => data.type === GlobalInstructionType.Template && data.name === templateName;
			const template = globalInstructionData.find(isTemplate) ?? importedInstructionData.find(isTemplate);
			if (!template?.memberNames) {
				return undefined;
			}
			const note = XdocNotes.forGlobal(template, text);
			params = template.memberNames.map((name, index) => ({ name, type: template.memberTypes?.[index], text: note ? XdocNotes.paramText(note, name) : undefined }));
			owner = `the template: ${templateName}`;
		} else if (parent?.name === 'xsl:next-iteration') {
			const iterate = ancestors.slice(0, -1).reverse().find((ancestor) => ancestor.name === 'xsl:iterate');
			if (!iterate) {
				return undefined;
			}
			params = RecordTypes.childElements(text, markup, iterate.offset, 'xsl:param').map((paramOffset) => ({
				name: RecordTypes.attributeOfElementAt(text, paramOffset + 1, 'name') ?? '',
				type: RecordTypes.attributeOfElementAt(text, paramOffset + 1, 'as')
			})).filter((param) => param.name !== '');
			owner = 'the xsl:iterate';
		} else {
			return undefined;
		}
		const passed = RecordTypes.childElements(text, markup, parent.offset, 'xsl:with-param')
			.map((childOffset) => RecordTypes.attributeOfElementAt(text, childOffset + 1, 'name'));
		const range = new vscode.Range(document.positionAt(tagStart + 1), position);
		const items: vscode.CompletionItem[] = [];
		params.forEach((param, index) => {
			if (passed.includes(param.name)) {
				return;
			}
			const item = new vscode.CompletionItem(`xsl:with-param ${param.name}`, vscode.CompletionItemKind.Variable);
			item.insertText = new vscode.SnippetString(`xsl:with-param name="${param.name}" select="$1"/>$0`);
			item.range = range;
			item.detail = param.type ?? 'item()*';
			item.documentation = new vscode.MarkdownString(`Parameter of ${owner}` + (param.text ? `\n\n${param.text}` : ''));
			// before other element completions, in declaration order
			item.sortText = '!' + String(index).padStart(4, '0');
			items.push(item);
		});
		return items;
	}

	// in an xsl:override, after '<': a declaration overriding each component of the package that can be overridden and
	// isn't already - its signature, a note, and a body (see PackageScope.overrideSkeleton) - before other element
	// completions, abstract components first
	public static getOverrideCompletions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const nameStart = /<([\w.:-]*)$/.exec(text.substring(Math.max(0, offset - 100), offset));
		if (!nameStart) {
			return undefined;
		}
		const tagStart = offset - nameStart[0].length;
		const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text), tagStart);
		const usePackage = ancestors[ancestors.length - 2];
		if (ancestors[ancestors.length - 1]?.name !== 'xsl:override' || usePackage?.name !== 'xsl:use-package') {
			return undefined;
		}
		const overridable = PackageScope.overridable(text, usePackage.offset);
		if (!overridable) {
			return undefined;
		}
		const range = new vscode.Range(document.positionAt(tagStart + 1), position);
		const indent = PackageScope.lineIndent(text, tagStart);
		const prefix = XsltTokenDiagnostics.xsltPrefixOf(document);
		const items: vscode.CompletionItem[] = [];
		overridable.components.forEach((component, index) => {
			const skeleton = PackageScope.skeleton(text, usePackage.offset, component, overridable.bindings, indent);
			if (!skeleton) {
				return;
			}
			const isAbstract = component.packageVisibility === 'abstract';
			const item = new vscode.CompletionItem(`override ${PackageScope.label(component, overridable.bindings)}`, vscode.CompletionItemKind.Method);
			// after the '<' typed
			item.insertText = RecordTypes.withXsltPrefix(skeleton, prefix).substring(1);
			item.filterText = nameStart[1] + item.label;
			item.range = range;
			item.detail = `${isAbstract ? 'Implements the abstract' : 'Overrides the'} ${PackageScope.componentKind(component.type)} of package ${component.packageName}`;
			const note = XdocNotes.forGlobal(component, text);
			if (note) {
				item.documentation = new vscode.MarkdownString(XdocNotes.toMarkdown(note));
			}
			item.sortText = '!' + (isAbstract ? '0' : '1') + String(index).padStart(4, '0');
			items.push(item);
		});
		return items;
	}

	// XPath 4.0 record types: where an xsl:map would have a record type, e.g. in an xsl:variable declared with one, an
	// xsl:map with an xsl:map-entry for each field, and an xsl:record with an attribute for each field, for an element name
	// after '<' - undefined if it's not such a position
	public static getRecordMapElementCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const nameStart = /<([\w.:-]*)$/.exec(text.substring(Math.max(0, offset - 100), offset));
		if (!nameStart) {
			return undefined;
		}
		const tagStart = offset - nameStart[0].length;
		const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text), tagStart);
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		// the record type of an xsl:map at the cursor
		const record = RecordTypes.xslMapRecord(text, ancestors.concat([{ name: 'xsl:map', offset: tagStart }]), ancestors.length, itemTypes, XsltTokenCompletions.templateParamTypes(globalInstructionData, importedInstructionData));
		if (!record || record.fields.length === 0) {
			return undefined;
		}
		const range = new vscode.Range(document.positionAt(tagStart + 1), position);
		const hasOptional = record.fields.some((field) => field.optional);
		const recordItems = [false, true].filter((allFields) => !allFields || hasOptional).map((allFields) => {
			// XSLT 4.0: an xsl:record, with an attribute for each field - or an xsl:map-entry, for a name that isn't an NCName
			const tabStop = { next: 1 };
			const fields = record.fields.filter((field) => allFields || !field.optional);
			const attributes = fields.filter((field) => RecordTypes.isNCName(field.name)).map((field) =>
				` ${field.name}="\${${tabStop.next++}:${XsltTokenCompletions.snippetEscape(RecordTypes.fieldValueText(field, itemTypes).replace(/"/g, '&quot;'))}}"`).join('');
			const entries = fields.filter((field) => !RecordTypes.isNCName(field.name)).map((field) =>
				`\t<xsl:map-entry key="${XsltTokenCompletions.snippetEscape(`'${field.name}'`)}" select="\${${tabStop.next++}:${XsltTokenCompletions.snippetEscape(RecordTypes.fieldValueText(field, itemTypes))}}"/>`);
			const item = new vscode.CompletionItem(`xsl:record ${record.name}: ${allFields ? 'all fields' : 'required fields'}`, vscode.CompletionItemKind.Snippet);
			item.insertText = new vscode.SnippetString(entries.length > 0 ? `xsl:record${attributes}>\n${entries.join('\n')}\n</xsl:record>$0` : `xsl:record${attributes}/>$0`);
			item.range = range;
			item.filterText = `xsl:record ${record.name}`;
			item.detail = 'xsl:record for the record type';
			item.documentation = `Each value is a placeholder, e.g. __TODO.${record.fields[0].name}, to replace with a value for the field`;
			// after the xsl:map completions
			item.sortText = '!!' + (allFields ? '3' : '2');
			return item;
		});
		return [false, true].filter((allFields) => !allFields || hasOptional).map((allFields) => {
			const tabStop = { next: 1 };
			const item = new vscode.CompletionItem(`xsl:map ${record.name}: ${allFields ? 'all fields' : 'required fields'}`, vscode.CompletionItemKind.Snippet);
			item.insertText = new vscode.SnippetString(`xsl:map>\n${XsltTokenCompletions.recordMapEntryElements(record, itemTypes, allFields, tabStop, 0)}\n</xsl:map>$0`);
			item.range = range;
			item.filterText = `xsl:map ${record.name}`;
			item.detail = 'xsl:map for the record type';
			item.documentation = `Each select is a placeholder, e.g. __TODO.${record.fields[0].name}, to replace with a value for the field`;
			// before other element completions
			item.sortText = '!!' + (allFields ? '1' : '0');
			item.preselect = !allFields;
			return item;
		}).concat(recordItems);
	}

	// the xsl:map-entry elements of an xsl:map for the record type, each indented depth + 1 steps - a field with a record
	// type has a nested xsl:map
	private static recordMapEntryElements(record: RecordType, itemTypes: Map<string, string>, allFields: boolean, tabStop: { next: number }, depth: number): string {
		const indent = '\t'.repeat(depth * 2 + 1);
		return record.fields.filter((field) => allFields || !field.optional).map((field) => {
			const key = XsltTokenCompletions.snippetEscape(`'${field.name}'`);
			const fieldRecord = depth < 5 ? RecordTypes.fieldRecord(field, itemTypes) : undefined;
			if (fieldRecord && fieldRecord.fields.length > 0) {
				const nested = XsltTokenCompletions.recordMapEntryElements(fieldRecord, itemTypes, allFields, tabStop, depth + 1);
				return `${indent}<xsl:map-entry key="${key}">\n${indent}\t<xsl:map>\n${nested}\n${indent}\t</xsl:map>\n${indent}</xsl:map-entry>`;
			}
			const placeholder = XsltTokenDiagnostics.placeholderPrefix + field.name.replace(/[^\w.]/g, '_');
			return `${indent}<xsl:map-entry key="${key}" select="\${${tabStop.next++}:${XsltTokenCompletions.snippetEscape(placeholder)}}"/>`;
		}).join('\n');
	}

	// XPath 4.0 record types: within the key attribute of an xsl:map-entry in an xsl:map whose result has a record type,
	// the fields that aren't yet entries, as string literals - undefined if it's not such a position
	public static getMapEntryKeyCompletions(document: vscode.TextDocument, position: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset - 1);
		const tagText = text.substring(tagStart, offset);
		// the attribute value typed so far may be the start of a string literal, e.g. key="'na
		const keyValue = RecordTypes.xsltPattern(/^<xsl:map-entry\s(?:[^<>]*\s)?key\s*=\s*(["'])((?:(?!\1)[^<>])*)$/, text).exec(tagText);
		if (tagStart < 0 || !keyValue) {
			return undefined;
		}
		const markup = RecordTypes.blankMarkup(text);
		const ancestors = RecordTypes.openElements(markup, tagStart);
		const mapIndex = ancestors.length - 1;
		if (mapIndex < 0 || !RecordTypes.isMapInstruction(ancestors[mapIndex].name)) {
			return undefined;
		}
		const itemTypes = XsltTokenCompletions.itemTypeDeclarations(globalInstructionData, importedInstructionData);
		const record = RecordTypes.xslMapRecord(text, ancestors, mapIndex, itemTypes, XsltTokenCompletions.templateParamTypes(globalInstructionData, importedInstructionData));
		if (!record) {
			return undefined;
		}
		// the keys of the other xsl:map-entry elements
		const usedKeys = RecordTypes.mapEntryKeys(text, markup, ancestors[mapIndex].offset).filter((k) => k.offset !== tagStart).map((k) => k.key)
			.concat(XsltTokenCompletions.recordAttributeNames(text, ancestors[mapIndex]));
		// the string literal's quote is the other quote character from the attribute's
		const quote = keyValue[1] === '"' ? '\'' : '"';
		const range = new vscode.Range(document.positionAt(offset - keyValue[2].length), position);
		const documentation = XsltTokenCompletions.fieldDocumentation(document, record, globalInstructionData, importedInstructionData);
		return record.fields.filter((field) => !usedKeys.includes(field.name)).map((field, index) => {
			const item = new vscode.CompletionItem(`${quote}${field.name}${quote}`, vscode.CompletionItemKind.Field);
			item.range = range;
			item.detail = (field.type ?? 'item()*') + (field.optional ? ' (optional)' : '');
			item.documentation = documentation(field);
			item.sortText = (field.optional ? '1' : '0') + String(index).padStart(4, '0');
			return item;
		});
	}

	// the declared type of a named template's parameter
	private static templateParamTypes(globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): TemplateParamType {
		const globals = globalInstructionData.concat(importedInstructionData);
		return (templateName, paramName) => XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Template, templateName, undefined, -1, paramName);
	}

	// XSLT 4.0: the text of the @value tag of each value of an enumeration type, in the documentation note of the named
	// item type declaring it (see XdocNotes.enumValueTexts)
	private static enumValueTexts(typeText: string, document: vscode.TextDocument, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): (value: string) => string | undefined {
		const itemTypes = globalInstructionData.concat(importedInstructionData).filter((g) => g.type === GlobalInstructionType.ItemType);
		return itemTypes.length === 0 ? () => undefined : XdocNotes.enumValueTexts(typeText, itemTypes, document.getText());
	}

	private static itemTypeDeclarations(globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]) {
		const itemTypes = new Map<string, string>();
		globalInstructionData.concat(importedInstructionData).filter((g) => g.type === GlobalInstructionType.ItemType && g.declaredType).forEach((g) => itemTypes.set(g.name, g.declaredType!));
		return itemTypes;
	}

	private static snippetEscape(text: string) {
		return text.replace(/[$}\\]/g, '\\$&');
	}

	// the 'as' for the select attribute at the offset: the element's own 'as', e.g. on xsl:variable, or for an xsl:sequence,
	// the 'as' of the xsl:function whose result it is - within any xsl:if or xsl:choose etc.
	// - an xsl:with-param without an 'as', within an xsl:call-template, has the type of the called template's parameter
	private static declaredTypeForSelect(text: string, elementOffset: number, itemTypes: Map<string, string>, templateParamType?: TemplateParamType): string | undefined {
		const tagStart = text.lastIndexOf('<', elementOffset);
		const elementName = /^<([\w.:-]+)/.exec(text.substring(tagStart, tagStart + 100))?.[1];
		if (!elementName) {
			return undefined;
		}
		const ancestors = () => RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, tagStart)), tagStart).concat([{ name: elementName, offset: tagStart }]);
		if (elementName === 'xsl:variable' || elementName === 'xsl:param' || elementName === 'xsl:with-param') {
			const ownType = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'as');
			if (ownType || elementName !== 'xsl:with-param') {
				return ownType;
			}
			const elements = ancestors();
			return RecordTypes.withParamType(text, elements, elements.length - 1, templateParamType);
		} else if (elementName === 'xsl:sequence' || elementName === 'xsl:select') {
			// its own 'as', or the type of the value of the containing instruction, e.g. an xsl:param or xsl:function
			const elements = ancestors();
			return RecordTypes.instructionType(text, elements, elements.length - 1, itemTypes, templateParamType);
		} else if (elementName === 'xsl:map-entry') {
			// the type of the record field for the key - as for an instruction within the xsl:map-entry
			const elements = ancestors().concat([{ name: 'xsl:sequence', offset: -1 }]);
			return RecordTypes.contentType(text, elements, elements.length - 1, itemTypes, templateParamType);
		}
		return undefined;
	}

	// an XSpec file whose test runner is XSLT 4.0 (see XsltTokenDiagnostics.isXSpecXPath40)
	private static xspecXPath40 = false;
	// an XPath document that isn't XPath 4.0: the 'Find Nodes with XPath' query file, set to XPath 3.1 (see XPathVersion)
	private static xpath31 = false;

	private static isXPath40(docType: DocumentTypes) {
		return docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XPath && !XsltTokenCompletions.xpath31) || (docType === DocumentTypes.XSPEC && XsltTokenCompletions.xspecXPath40);
	}

	// XSLT 4.0: the documentation of each field of a record type, for its completion - with the text of its @field tag in
	// the documentation note of a named record type
	private static fieldDocumentation(document: vscode.TextDocument, record: RecordType, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): (field: RecordField) => vscode.MarkdownString {
		const itemTypes = globalInstructionData.concat(importedInstructionData).filter((g) => g.type === GlobalInstructionType.ItemType);
		const fieldText = /^record\s*\(/.test(record.name) || itemTypes.length === 0 ? () => undefined : XdocNotes.recordFieldTexts(record.name, itemTypes, document.getText());
		return (field) => {
			const text = fieldText(field.name);
			return new vscode.MarkdownString(`${text ? text + '\n\n---\n' : ''}Field of the record type: \`${record.name}\``);
		};
	}

	private static getRecordFieldCompletions(record: RecordType, documentation: (field: RecordField) => vscode.MarkdownString, isChildStep = false): vscode.CompletionItem[] {
		return record.fields.map((field, index) => {
			// a field name that isn't an NCName is looked up with a string literal, e.g. $p?'first name', or in a child step with get(), e.g. $p/get('first name')
			const isNCName = /^[A-Za-z_][\w.-]*$/.test(field.name);
			const label = isNCName ? field.name : isChildStep ? `get('${field.name}')` : `'${field.name}'`;
			const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Field);
			item.detail = (field.type ?? 'item()*') + (field.optional ? ' (optional)' : '');
			item.documentation = documentation(field);
			// keep the declaration order
			item.sortText = String(index).padStart(4, '0');
			return item;
		});
	}

	private static getVariableCompletions(pos: vscode.Position, globalVarName: string | null, elementStack: ElementData[], xpathStack: XPathData[], token: BaseToken, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[],
		xpathVariableCurrentlyBeingDefined: boolean, inScopeXPathVariablesList: VariableData[], inScopeVariablesList: VariableData[]): vscode.CompletionItem[] {

		let completionStrings: string[] = [];

		globalInstructionData.forEach((instruction) => {
			if (instruction.type === GlobalInstructionType.Variable || instruction.type === GlobalInstructionType.Parameter) {
				if (completionStrings.indexOf(instruction.name) < 0 && globalVarName !== instruction.name) {
					completionStrings.push(instruction.name);
				}
			}

		});

		importedInstructionData.forEach((instruction) => {
			if (instruction.type === GlobalInstructionType.Variable || instruction.type === GlobalInstructionType.Parameter) {
				if (completionStrings.indexOf(instruction.name) < 0) {
					completionStrings.push(instruction.name);
				}
			}

		});
		let lastIndex = inScopeXPathVariablesList.length - 1;
		inScopeXPathVariablesList.forEach((instruction, index) => {
			if (lastIndex === index && xpathVariableCurrentlyBeingDefined) {
				// do not add
			} else if (completionStrings.indexOf(instruction.name) < 0) {
				completionStrings.push(instruction.name);
			}
		});

		inScopeVariablesList.forEach((instruction, index) => {
			if (completionStrings.indexOf(instruction.name) < 0) {
				completionStrings.push(instruction.name);
			}
		});

		XsltTokenCompletions.pushStackVariableNames(0, xpathStack, completionStrings);
		// startIndex = 2 - so we miss out globals
		XsltTokenCompletions.pushStackVariableNames(2, elementStack, completionStrings);
		// XSpec: the variables of the enclosing scenarios, and those x:like brings in - with the type of each declared
		const scopedVariables = XsltTokenCompletions.scopedVariables?.() ?? [];
		scopedVariables.forEach((variable) => {
			if (completionStrings.indexOf(variable.name) < 0) {
				completionStrings.push(variable.name);
			}
		});
		const items = XsltTokenCompletions.createVariableCompletions(pos, '$', completionStrings, token, vscode.CompletionItemKind.Variable);
		scopedVariables.filter((variable) => variable.as).forEach((variable) => {
			const item = items.find((i) => i.label === '$' + variable.name);
			if (item) {
				item.detail = variable.as;
			}
		});
		return items;
	}

	// the variables in scope at the position, for XSpec and XProc, which scope them in their own way
	private static scopedVariables: (() => { name: string, as?: string }[]) | undefined;

	private static getTokenSpecialCompletions(token: BaseToken, type: GlobalInstructionType, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]): vscode.CompletionItem[] {
		let completionStrings: string[] = [];
		const quote = type === GlobalInstructionType.AttributeSet ? '"' : '\'';
		globalInstructionData.forEach((instruction) => {
			const name = quote + instruction.name + quote;
			if (instruction.type === type) {
				if (completionStrings.indexOf(name)) {
					completionStrings.push(name);
				}
			}
		});

		importedInstructionData.forEach((instruction) => {
			const name = quote + instruction.name + quote;
			if (instruction.type === type) {
				if (completionStrings.indexOf(name)) {
					completionStrings.push(name);
				}
			}
		});

		let allCompletions = XsltTokenCompletions.getTokenCompletions(token, completionStrings, vscode.CompletionItemKind.Property);
		return allCompletions;
	}

	private static getSpecialCompletions(type: GlobalInstructionType, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], instrName?: string): vscode.CompletionItem[] {
		let completionStrings: string[] = [];

		if (instrName) {
			let gd = globalInstructionData.find(data => data.type === type && data.name === instrName);
			if (!gd) {
				gd = importedInstructionData.find(data => data.type === type && data.name === instrName);
			}
			if (gd && gd.memberNames) {
				completionStrings = gd.memberNames;
			}
		} else {
			globalInstructionData.forEach((instruction) => {
				const name = instruction.name;
				if (instruction.type === type) {
					if (completionStrings.indexOf(name) === -1) {
						completionStrings.push(name);
					}
				}
			});

			importedInstructionData.forEach((instruction) => {
				const name = instruction.name;
				if (instruction.type === type) {
					if (completionStrings.indexOf(name) === -1) {
						completionStrings.push(name);
					}
				}
			});
		}

		let elementCompletions = XsltTokenCompletions.getSimpleInsertCompletions(completionStrings, vscode.CompletionItemKind.Unit);
		return elementCompletions;
	}

	private static getAllCompletions(docType: DocumentTypes, position: vscode.Position, elementNameTests: string[], attNameTests: string[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]) {
		let resultCompletions: vscode.CompletionItem[] | undefined;
		let elementCompletions = XsltTokenCompletions.getNormalCompletions(position, elementNameTests, vscode.CompletionItemKind.Unit);
		let attnamecompletions = XsltTokenCompletions.getNormalCompletions(position, attNameTests, vscode.CompletionItemKind.Unit);
		let axes = XsltTokenCompletions.axisCompletionNames(docType);
		let axisCompletions = XsltTokenCompletions.getCommandCompletions(position, axes, vscode.CompletionItemKind.Function);
		let nodeTypes = Data.nodeTypes.map(nType => nType + '()');
		let nodeCompletions = XsltTokenCompletions.getNormalCompletions(position, nodeTypes, vscode.CompletionItemKind.Property);
		let fnCompletions = XsltTokenCompletions.getFnCompletions(position, XsltTokenCompletions.internalFunctionCompletions(docType));
		let userFnCompletions = XsltTokenCompletions.getUserFnCompletions(position, globalInstructionData, importedInstructionData);
		resultCompletions = elementCompletions.concat(attnamecompletions, axisCompletions, nodeCompletions, fnCompletions, userFnCompletions);
		return resultCompletions;
	}

	private static getPathCompletions(docType: DocumentTypes, position: vscode.Position, elementNameTests: string[], attNameTests: string[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]) {
		let resultCompletions: vscode.CompletionItem[] | undefined;
		let elementCompletions = XsltTokenCompletions.getNormalCompletions(position, elementNameTests, vscode.CompletionItemKind.Unit);
		let attnamecompletions = XsltTokenCompletions.getNormalCompletions(position, attNameTests, vscode.CompletionItemKind.Unit);
		let axes = XsltTokenCompletions.axisCompletionNames(docType);
		let axisCompletions = XsltTokenCompletions.getNormalCompletions(position, axes, vscode.CompletionItemKind.Function);
		resultCompletions = elementCompletions.concat(attnamecompletions, axisCompletions);
		return resultCompletions;
	}
	private static getTokenPathCompletions(docType: DocumentTypes, token: BaseToken, elementNameTests: string[], attNameTests: string[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]) {
		let resultCompletions: vscode.CompletionItem[] | undefined;
		let elementCompletions = XsltTokenCompletions.getTokenCompletions(token, elementNameTests, vscode.CompletionItemKind.Unit);
		let attnamecompletions = XsltTokenCompletions.getTokenCompletions(token, attNameTests, vscode.CompletionItemKind.Unit);
		resultCompletions = elementCompletions.concat(attnamecompletions);
		return resultCompletions;
	}

	private static getAllTokenCompletions(docType: DocumentTypes, position: vscode.Position, token: BaseToken, elementNameTests: string[], attNameTests: string[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[]) {
		let resultCompletions: vscode.CompletionItem[] | undefined;
		let elementCompletions = XsltTokenCompletions.getTokenCommandCompletions(token, false, elementNameTests, vscode.CompletionItemKind.Unit);
		let attnamecompletions = XsltTokenCompletions.getTokenCommandCompletions(token, false, attNameTests, vscode.CompletionItemKind.Unit);
		let axes = XsltTokenCompletions.axisCompletionNames(docType);
		let axisCompletions = XsltTokenCompletions.getTokenCommandCompletions(token, true, axes, vscode.CompletionItemKind.Function);
		let nodeTypes = Data.nodeTypes.map(axis => axis + '()');
		let nodeCompletions = XsltTokenCompletions.getTokenCompletions(token, nodeTypes, vscode.CompletionItemKind.Property);
		let fnCompletions = XsltTokenCompletions.getFnCompletions(position, XsltTokenCompletions.internalFunctionCompletions(docType), token);
		let userFnCompletions = XsltTokenCompletions.getUserFnCompletions(position, globalInstructionData, importedInstructionData, token);
		resultCompletions = elementCompletions.concat(attnamecompletions, axisCompletions, nodeCompletions, fnCompletions, userFnCompletions);
		return resultCompletions;
	}

	private static createVariableCompletions(pos: vscode.Position, char: string, completionStrings: string[], token: BaseToken, kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];

		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = char + name;
				const newItem = new vscode.CompletionItem(varName, kind);
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static getTokenCommandCompletions(token: BaseToken, addCommand: boolean, completionStrings: string[], kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];
		const startPos = new vscode.Position(token.line, token.startCharacter);
		const endPos = new vscode.Position(token.line, token.startCharacter + token.length);
		const range = new vscode.Range(startPos, endPos);
		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = name;
				const newItem = new vscode.CompletionItem(varName, kind);
				if (addCommand) {
					newItem.command = { command: 'editor.action.triggerSuggest', title: 'Re-trigger completions...' };
				}
				newItem.range = range;
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static getCommandCompletions(pos: vscode.Position, completionStrings: string[], kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];
		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = name;
				const newItem = new vscode.CompletionItem(varName, kind);
				newItem.command = { command: 'editor.action.triggerSuggest', title: 'Re-trigger completions...' };
				newItem.textEdit = vscode.TextEdit.insert(pos, varName);
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static getFnCompletions(pos: vscode.Position, dataItems: FunctionCompletionData[], token?: BaseToken) {
		let completionItems: vscode.CompletionItem[] = [];
		let range: vscode.Range;
		let useRange = false;
		const posImmediatelyBeforeToken = !!(token) && token.length == 1 && pos.line === token.line && pos.character === token.startCharacter;
		if (token && !(posImmediatelyBeforeToken)) {
			const startPos = new vscode.Position(token.line, token.startCharacter);
			const endPos = new vscode.Position(token.line, token.startCharacter + token.length);
			range = new vscode.Range(startPos, endPos);
			useRange = true;
		}

		dataItems.forEach((item) => {
			const noArgs = item.signature.startsWith(item.name + '()');
			let suffixBrackets = noArgs ? '()${0}' : posImmediatelyBeforeToken ? '${0}' : '(${0})';
			const newItem = new vscode.CompletionItem(item.name, vscode.CompletionItemKind.Function);
			newItem.documentation = new vscode.MarkdownString(item.description);
			newItem.detail = item.signature;
			newItem.insertText = new vscode.SnippetString(item.name + suffixBrackets);
			//if (useRange) newItem.range = range;
			if (!noArgs) {
				newItem.command = { command: 'editor.action.triggerParameterHints', title: 'Trigger Parameter Hints' };
			}
			completionItems.push(newItem);
		});
		return completionItems;
	}

	private static getUserFnCompletions(pos: vscode.Position, globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], token?: BaseToken) {
		let completionItems: vscode.CompletionItem[] = [];
		let range: vscode.Range;
		let useRange = false;
		const posImmediatelyBeforeToken = !!(token) && token.length > 1 && pos.line === token.line && pos.character - 1 === token.startCharacter;
		if (token && !(posImmediatelyBeforeToken)) {
			const startPos = new vscode.Position(token.line, token.startCharacter);
			const endPos = new vscode.Position(token.line, token.startCharacter + token.length);
			range = new vscode.Range(startPos, endPos);
			useRange = true;
		}

		let filteredFunctions: GlobalInstructionData[] = [];
		this.pushFunctionsOnMaxArity(filteredFunctions, globalInstructionData);
		this.pushFunctionsOnMaxArity(filteredFunctions, importedInstructionData);

		filteredFunctions.forEach((item) => {
			if (item.type === GlobalInstructionType.Function) {
				const noArgs = !item.idNumber || item.idNumber === 0;
				const suffixBrackets = noArgs ? '()${0}' : '(${0})';
				const newItem = new vscode.CompletionItem(item.name, vscode.CompletionItemKind.Function);
				//newItem.documentation = new vscode.MarkdownString(item.description);
				newItem.detail = item.idNumber === 0 ? item.name + '()' : item.name + '( ' + item.memberNames?.join(', ') + ' )';
				newItem.insertText = new vscode.SnippetString(item.name + suffixBrackets);
				if (useRange) {
					newItem.range = range;
				}
				if (!noArgs) {
					newItem.command = { command: 'editor.action.triggerParameterHints', title: 'Trigger Parameter Hints' };
				}
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static pushFunctionsOnMaxArity(filteredFunctionData: GlobalInstructionData[], instructionData: GlobalInstructionData[]) {
		instructionData.forEach((item) => {
			if (item.type === GlobalInstructionType.Function) {
				let existing = filteredFunctionData.find(pre => pre.name === item.name);
				if (existing && existing.idNumber > item.idNumber) {
					// keep existing data
				} else if (existing) {
					existing.idNumber = item.idNumber;
					existing.memberNames = item.memberNames;
				} else {
					filteredFunctionData.push(item);
				}
			}
		});
		return filteredFunctionData;
	}

	private static getNormalCompletions(pos: vscode.Position, completionStrings: string[], kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];
		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = name;
				const newItem = new vscode.CompletionItem(varName, kind);
				const snippet = XsltTokenCompletions.typeSnippet(name);
				if (snippet) {
					newItem.insertText = snippet;
					newItem.range = new vscode.Range(pos, pos);
				} else {
					newItem.textEdit = vscode.TextEdit.insert(pos, varName);
				}
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	// the attribute value up to the position, from after its opening quote - replaced by a completion, as a package URI
	// isn't a word, e.g. 'http://exa'
	private static attributeValueRange(document: vscode.TextDocument, position: vscode.Position) {
		const before = document.lineAt(position.line).text.substring(0, position.character);
		const quote = Math.max(before.lastIndexOf('"'), before.lastIndexOf("'"));
		return new vscode.Range(position.line, quote + 1, position.line, position.character);
	}

	// for an xsl:use-package name: the packages in the workspace and the XSLT.resources.xsltPackages setting - each once,
	// with its versions
	public static getPackageNameCompletions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
		const range = XsltTokenCompletions.attributeValueRange(document, position);
		const byName = new Map<string, XsltPackage[]>();
		XsltPackages.all().forEach((pkg) => byName.set(pkg.name, (byName.get(pkg.name) ?? []).concat(pkg)));
		return [...byName].map(([name, packages]) => {
			const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Module);
			item.range = range;
			const versions = [...new Set(packages.map((pkg) => pkg.version ?? '1'))].sort((a, b) => XsltPackages.compareVersions(b, a));
			item.detail = `package-version ${versions.join(', ')}`;
			item.documentation = packages.map((pkg) => `${pkg.version ?? '1'}: ${pkg.path}`).join('\n');
			return item;
		});
	}

	// for an xsl:use-package package-version: '*', and the versions of the package it names, highest first
	public static getPackageVersionCompletions(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tag = text.substring(text.lastIndexOf('<', offset), text.indexOf('>', offset) + 1);
		// xsl:use-package's name, or XSpec's x:helper package-name
		const name = tag.match(/(?<![\w.:-])(?:package-)?name\s*=\s*(["'])([^"']*)\1/)?.[2].trim();
		const versions = [...new Set(XsltPackages.all().filter((pkg) => pkg.name === name).map((pkg) => pkg.version ?? '1'))]
			.sort((a, b) => XsltPackages.compareVersions(b, a));
		const range = XsltTokenCompletions.attributeValueRange(document, position);
		return ['*'].concat(versions).map((version, index) => {
			const item = new vscode.CompletionItem(version, vscode.CompletionItemKind.Constant);
			item.range = range;
			item.sortText = String(index).padStart(3, '0');
			item.detail = version === '*' ? 'any version - the highest is used' : `a version of ${name}`;
			return item;
		});
	}

	private static getSimpleInsertCompletions(completionStrings: string[], kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];
		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = name;
				const newItem = new vscode.CompletionItem(varName, kind);
				newItem.insertText = XsltTokenCompletions.typeSnippet(name);
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static getRangeInsertCompletions(completionStrings: string[], range: vscode.Range|undefined, kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];
		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = name;
				const newItem = new vscode.CompletionItem(varName, kind);
				newItem.insertText = XsltTokenCompletions.typeSnippet(name);
				if (range) {
					newItem.range = range;
				}
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static getXSLTTagCompletions(document: vscode.TextDocument, docType: DocumentTypes, languageConfig: LanguageConfiguration, schemaQuery: SchemaQuery | undefined, pos: vscode.Position, elementStack: ElementData[], inScopeVariablesList: VariableData[], symbolId: string) {
		if (!schemaQuery) {
			// an XML file's elements are completed by XmlCompletions
			return [];
		}
		let expectedTags: [string, string][] = [];
		let xsltParent: string | null = null;
		let stackPos = elementStack.length - 1;
		let isXSLT = docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40;
		let isWithinXslIterate = false;
		let isWithinXslNextIteration = false;
		while (stackPos > -1) {
			let elementName = elementStack[stackPos].symbolName;
			if (isXSLT && elementName.startsWith('xsl:')) {
				if (!xsltParent) {
					xsltParent = elementName;
				}
				if (elementName === 'xsl:next-iteration') {
					isWithinXslNextIteration = true;
					break;
				}
				if (!isWithinXslIterate) {
					isWithinXslIterate = elementName === 'xsl:iterate';
				}
			} else if (!isXSLT) {
				xsltParent = elementName;
				break;
			}
			stackPos--;
		}
		expectedTags = xsltParent ? schemaQuery.getExpected(xsltParent).elements : [];
		if (expectedTags.some((tag) => tag[0] === 'xsl:select')) {
			// XSLT 4.0: xsl:select is an alternative to a select attribute, so it's not for an element that has one
			const text = document.getText();
			const tagStart = text.lastIndexOf('<', document.offsetAt(pos) - 1);
			const ancestors = tagStart > -1 ? RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, tagStart)), tagStart) : [];
			const parent = ancestors[ancestors.length - 1];
			if (parent && RecordTypes.attributeOfElementAt(text, parent.offset + 1, 'select') !== undefined) {
				expectedTags = expectedTags.filter((tag) => tag[0] !== 'xsl:select');
			}
		}

		// XSLT 4.0: xsl:note is permitted anywhere - as in Saxon 13, also within an element that's otherwise empty, and a
		// literal result element - but not within another xsl:note, as its content is ignored - and before 4.0, it's
		// offered excluded with use-when
		if (XsltTokenCompletions.isXSLTDocType(docType) && xsltParent && !elementStack.some((element) => element.symbolName === 'xsl:note') && !expectedTags.some((tag) => tag[0] === 'xsl:note')) {
			expectedTags = expectedTags.concat([['xsl:note', '']]);
		}

		let completionItems: vscode.CompletionItem[] = [];
		if (isWithinXslIterate) {
			const newItem = new vscode.CompletionItem('xsl:next-iteration', vscode.CompletionItemKind.Struct);
			newItem.documentation = "start next iteration with provided xsl:param context";
			newItem.insertText = new vscode.SnippetString('xsl:next-iteration>\n\t<xsl:with-param name="$1" select="$2"/>$0\n</xsl:next-iteration>');
			completionItems.push(newItem);
			const newItem1 = new vscode.CompletionItem('xsl:break', vscode.CompletionItemKind.Struct);
			newItem1.documentation = "terminate the iteration without processing further items in the input sequence";
			newItem1.insertText = new vscode.SnippetString('xsl:break/>');
			completionItems.push(newItem1);
		} else if (isWithinXslNextIteration) {
			const newItem = new vscode.CompletionItem('xsl:with-param', vscode.CompletionItemKind.Struct);
			newItem.documentation = "provide xsl:param context for next iteration";
			newItem.insertText = new vscode.SnippetString('xsl:with-param name="$1" select="$2"/>$0');
			completionItems.push(newItem);
		}
		expectedTags.forEach((tagData) => {
			let tagName = tagData[0];
			let tagDetail = tagData[1];
			let snippetAttrs = schemaQuery.getExpected(tagName).foundAttributes;
			let attrText = '';

			let competionName = tagName;
			let description: string | undefined;
			let useCurrent = true;
			if (docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) {
				if (tagName === 'xsl:break' || tagName === 'xsl:next-iteration') {
					useCurrent = false;
				} else if (tagName === 'xsl:template' && xsltParent === 'xsl:mode') {
					// XSLT 4.0 enclosed mode: a template rule has a match attribute, but no mode or name attribute
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName + ' match', vscode.CompletionItemKind.Struct);
					newItem.documentation = "template rule for the enclosing xsl:mode";
					newItem.insertText = new vscode.SnippetString('xsl:template match="$1">\n\t$0\n</xsl:template>');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:template') {
					const newItem = new vscode.CompletionItem(tagName + ' match', vscode.CompletionItemKind.Struct);
					newItem.documentation = "xsl:template with 'match' attribute";
					newItem.insertText = new vscode.SnippetString('xsl:template match="$1" mode="${2:#default}">\n\t$0\n</xsl:template>');
					completionItems.push(newItem);
					competionName = tagName + ' name';
					description = "xsl:template with 'name' attribute";
				} else if (tagName === 'xsl:text') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString(`xsl:text>$1</xsl:text>$0`);
					completionItems.push(newItem);
				} else if (tagName === 'xsl:choose') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:choose>\n\t<xsl:when test="${1:$expr}">\n\t\t$2\n\t</xsl:when>\n</xsl:choose>');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:try') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName + ' select=""', vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:try select="${1:$expr1}">\n\t<xsl:catch select="${2:$expr2}"/>\n</xsl:try>$0');
					completionItems.push(newItem);
					const newItem2 = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem2.insertText = new vscode.SnippetString('xsl:try>\n\t$0\n\t<xsl:catch>\n\t\t\n\t</xsl:catch>\n</xsl:try>');
					completionItems.push(newItem2);
				} else if (tagName === 'xsl:switch') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					// an empty string literal test, for the most likely select: a value with an enumeration type - the values are
					// completed within the quotes (a placeholder name would be selected, and filter out the values)
					newItem.insertText = new vscode.SnippetString('xsl:switch select="${1:$expr}">\n\t<xsl:when test="\'$2\'">\n\t\t$3\n\t</xsl:when>\n</xsl:switch>');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:key') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:key name="${1:name}" match="${2:pattern}" use="${3:xpath}"/>$0');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:note') {
					// a note with any content, and a documentation note, with Markdown text and tags such as @param
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.documentation = 'a note, whose content is ignored';
					// before XSLT 4.0, excluded with use-when, as the processor would report it
					const excluded = XsltTokenCompletions.hasItemTypes(docType) ? '' : ' ' + XdocNotes.excludedAttribute;
					newItem.insertText = new vscode.SnippetString(`xsl:note${excluded}>$1</xsl:note>$0`);
					completionItems.push(newItem);
					// a documentation note only where it's used, e.g. in an xsl:function without one - see XdocNotes
					const text = document.getText();
					const tagStart = text.lastIndexOf('<', document.offsetAt(pos) - 1);
					if (tagStart > -1 && XdocNotes.isDocumentationNoteParent(text, tagStart)) {
						// preselected, and before the note, as it's the one that's likely to be wanted
						const docItem = new vscode.CompletionItem(tagName + ' xdoc-md', vscode.CompletionItemKind.Struct);
						docItem.documentation = 'a documentation note, with Markdown text and tags such as @param, shown in hovers';
						docItem.insertText = new vscode.SnippetString(`xsl:note${excluded} format="xdoc-md">\n\t$0\n</xsl:note>`);
						docItem.sortText = tagName;
						docItem.preselect = true;
						newItem.sortText = tagName + '!';
						completionItems.push(docItem);
					}
				} else if (tagName === 'xsl:sequence') {
					// the 'as' attribute (XSLT 4.0) is rarely used, so it's not included
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:sequence select="$1"/>$0');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:select') {
					// the 'as' attribute is normally redundant, so it's not included - the XPath expression is the content
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:select>$1</xsl:select>$0');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:map') {
					// the select attribute is rarely used, so it's not included
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:map>\n\t$0\n</xsl:map>');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:array') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName + ' select', vscode.CompletionItemKind.Struct);
					newItem.documentation = "xsl:array - each item selected is an array member";
					newItem.insertText = new vscode.SnippetString('xsl:array select="${1:$expr}"/>$0');
					completionItems.push(newItem);
					const newItem2 = new vscode.CompletionItem(tagName + ' members', vscode.CompletionItemKind.Struct);
					newItem2.documentation = "xsl:array - each xsl:array-member is an array member, which may be any sequence";
					newItem2.insertText = new vscode.SnippetString('xsl:array>\n\t<xsl:array-member select="${1:$expr}"/>$0\n</xsl:array>');
					completionItems.push(newItem2);
				} else if (xsltParent === 'xsl:function' && tagName === 'xsl:param') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:param name="$1" as="$2"/>$0');
					completionItems.push(newItem);
					competionName = tagName + ' name';
				} else if (tagName === 'xsl:copy') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:copy>\n\t$0\n</xsl:copy>');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:accumulator-rule') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:accumulator-rule match="${1:pattern}" select="${2:xpath}"/>$0');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:accumulator') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:accumulator name="${1:name}" initial-value="${2:value}">\n\t<xsl:accumulator-rule match="${3:pattern}" select="${4:xpath}"/>$0\n</xsl:accumulator>');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:function') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:function name="${1:prefix:name}" as="${2:xs:string}">\n\t<xsl:param name="${3:name}" as="${4:item()*}"/>\n\t$0\n</xsl:function>');
					completionItems.push(newItem);
				} else if (docType === DocumentTypes.XSLT40 && tagName === 'xsl:if') {
					useCurrent = true;
					const newItem = new vscode.CompletionItem(tagName + ' then else', vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:if test="$1" then="$2" else="$3"/>$0');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:literal-result-element') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem('literal-self-closing-element', vscode.CompletionItemKind.Struct);
					newItem.documentation = "self-closing tag";
					newItem.insertText = new vscode.SnippetString('${1:div} ${2:class}="$3"/>$0');
					completionItems.push(newItem);
					const newItem2 = new vscode.CompletionItem('literal-element (inline)', vscode.CompletionItemKind.Struct);
					newItem2.documentation = "start and close tags";
					newItem2.insertText = new vscode.SnippetString('${1:element}>${0}</element>');
					completionItems.push(newItem2);
					const newItem3 = new vscode.CompletionItem('literal-element (block)', vscode.CompletionItemKind.Struct);
					newItem3.documentation = "start and close tags";
					newItem3.insertText = new vscode.SnippetString('${1:element}>\n\t${0}\n</element>');
					completionItems.push(newItem3);
					// the literal result elements the stylesheet uses
					completionItems.push(...XmlCompletions.literalElementCompletions(document, pos));
				} else if (tagName === 'xsl:expose') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('xsl:expose component="${1:function}" names="${2:f:*}" visibility="${3:public}"/>$0');
					completionItems.push(newItem);
				} else if (tagName === 'xsl:message') {
					useCurrent = false;
					if (inScopeVariablesList.length > 0) {
						const newItem0 = new vscode.CompletionItem(tagName + ' - adaptive serialization', vscode.CompletionItemKind.Struct);
						const newItem2 = new vscode.CompletionItem(tagName + ' - xdm:debug variables', vscode.CompletionItemKind.Struct);
						const newItem3 = new vscode.CompletionItem(tagName + ' - xdm:debug-color variables', vscode.CompletionItemKind.Struct);
						newItem0.documentation = "xsl:message adaptive serialize fn";
						newItem2.documentation = "xsl:message via xdm:debug - labelled variables, one formatted block";
						newItem3.documentation = "xsl:message via xdm:debug-color - as xdm:debug, with ANSI color";
						const scopeVarNames = inScopeVariablesList.map((item) => item.name);
						let maxScopeVarLength = scopeVarNames.reduce((a, b) => a.length > b.length ? a : b).length + 3;
						let currentIndentLength = XMLDocumentFormattingProvider.currentIndentString.length;
						if (currentIndentLength === 0) currentIndentLength = 2;
						const maxScopeLengthRemainder = maxScopeVarLength % currentIndentLength;
						maxScopeVarLength = maxScopeLengthRemainder === 0 ? maxScopeVarLength : maxScopeVarLength + (currentIndentLength - (maxScopeVarLength % currentIndentLength));
						maxScopeVarLength--;
						const debugLabelEntries = scopeVarNames.map((name, index) => {
							const comma = index < scopeVarNames.length - 1 ? ',' : '';
							return '\t\t\'' + name + '\': \\$' + name + comma;
						});
						const title = (symbolId && symbolId.length > 0) ? "Watch: " + symbolId : "Watch Variables";
						const header = '==== ${1:' + title + '} ====\n';
						const titleTabstop = '${1:' + title + '}';

						const scopeVariablesString0 = scopeVarNames.length > 0? scopeVarNames[scopeVarNames.length - 1] : 'variable';
						const debugLabelsMap = 'map {\n' + debugLabelEntries.join('\n') + '\n\t}';
						newItem0.insertText = new vscode.SnippetString(`xsl:message select="serialize($\${1:${scopeVariablesString0}}, map{'method':'adaptive'})"/>$0`);
						newItem2.insertText = new vscode.SnippetString(`xsl:message select="xdm:debug('${titleTabstop}', ${debugLabelsMap})"/>$0`);
						newItem3.insertText = new vscode.SnippetString(`xsl:message select="xdm:debug-color('${titleTabstop}', ${debugLabelsMap})"/>$0`);
						completionItems.push(newItem0);
						completionItems.push(newItem2);
						completionItems.push(newItem3);
					}
					const newItem = new vscode.CompletionItem(tagName + ' (blank)', vscode.CompletionItemKind.Struct);
					newItem.documentation = "xsl:message";
					newItem.insertText = new vscode.SnippetString(`xsl:message select="\${1:'debug message'}"/>$0`);
					completionItems.push(newItem);
				} else if (tagName === 'ixsl:schedule-action') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('ixsl:schedule-action>\n\t<xsl:call-template name="$1">\n\t\t$0\n\t</xsl:call-template>\n</ixsl:schedule-action>');
					completionItems.push(newItem);
				}
			} else if (docType === DocumentTypes.DCP) {
				if (snippetAttrs.length === 1 && snippetAttrs.indexOf('literalValue') !== -1) {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.documentation = tagDetail;
					newItem.command = { command: 'editor.action.triggerSuggest', title: 'Re-trigger completions...' };
					newItem.insertText = new vscode.SnippetString(tagName + ' $0/>');
					completionItems.push(newItem);
				} else if (tagName === 'subtreeProcessingMode') {
					useCurrent = false;
					const newItem = new vscode.CompletionItem(tagName, vscode.CompletionItemKind.Struct);
					newItem.insertText = new vscode.SnippetString('subtreeProcessingMode defaultMode="${1:text}">\n\t<subtrees>\n\t\t<subtree elemXpath="${3:/container}" mode="${4:data}"/>$0\n\t</subtrees>\n</subtreeProcessingMode>');
					completionItems.push(newItem);
				}
			} else if (docType === DocumentTypes.SCH) {
				// each form a Schematron element is written in, with the attributes it needs (see SchSnippets)
				const parent = XsltTokenCompletions.parentInText(document, pos)?.replace(/^.*:/, '');
				const snippets = SchSnippets.forElement(tagName, parent);
				if (snippets) {
					useCurrent = false;
					snippets.forEach((snippet) => {
						const item = new vscode.CompletionItem(snippet.label, vscode.CompletionItemKind.Struct);
						item.documentation = tagDetail.length > 0 ? tagDetail : undefined;
						item.insertText = new vscode.SnippetString(snippet.body);
						completionItems.push(item);
					});
				}
			} else if (docType === DocumentTypes.XSPEC) {
				// each form an XSpec element is written in, with the attributes it needs (see XSpecSnippets)
				const parent = XsltTokenCompletions.parentInText(document, pos)?.replace(/^.*:/, '');
				const snippets = XSpecSnippets.forElement(tagName, parent);
				if (snippets) {
					useCurrent = false;
					snippets.forEach((snippet) => {
						const item = new vscode.CompletionItem(snippet.label, vscode.CompletionItemKind.Struct);
						item.documentation = tagDetail.length > 0 ? tagDetail : undefined;
						item.insertText = new vscode.SnippetString(snippet.body);
						item.detail = snippet.detail;
						if (snippet.suggest) {
							item.command = { command: 'editor.action.triggerSuggest', title: 'Re-trigger completions...' };
						}
						completionItems.push(item);
					});
				}
			}
			if (useCurrent) {
				switch (snippetAttrs.length) {
					case 0:
						break;
					case 1:
						attrText = ' ' + snippetAttrs[0] + '="$1"';
						break;
					default:
						let tabStop = 1;
						schemaQuery.soughtAttributes.forEach((attr) => {
							if (snippetAttrs.indexOf(attr) > -1) {
								attrText += ` ${attr}="$${tabStop++}"`;
							}
						});
						break;
				}

				let selfCloseTag = snippetAttrs.length === 0 ? '/>' : '/>$0';
				let makeEmpty = false;
				if (docType === DocumentTypes.DCP) {
					makeEmpty = (tagName !== 'description' && schemaQuery.getExpected(tagName).elements.length === 0) || schemaQuery.emptyElements.indexOf(tagName) !== -1;
				} else if (docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) {
					makeEmpty = schemaQuery.emptyElements.indexOf(tagName) !== -1 || schemaQuery.getExpected(tagName).elements.length === 0;
				}
				let tagClose = makeEmpty ? selfCloseTag : ">\n\t$0\n</" + tagName + ">";
				const newItem = new vscode.CompletionItem(competionName, vscode.CompletionItemKind.Struct);
				if (tagDetail.length > 0) {
					newItem.documentation = tagDetail;
				}
				newItem.insertText = new vscode.SnippetString(tagName + attrText + tagClose);
				if (description) {
					newItem.documentation = description;
				}
				completionItems.push(newItem);
			} else {
				useCurrent = true;
			}
		});
		return completionItems;
	}

	// the name of the element a '<' just typed is in, from the text before it - the element stack can end before, e.g.
	// with <x:call><</x:call> the '<' is read with the end tag after it
	private static parentInText(document: vscode.TextDocument, pos: vscode.Position): string | null {
		const text = document.getText();
		const tagStart = text.lastIndexOf('<', document.offsetAt(pos) - 1);
		const ancestors = tagStart > -1 ? RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, tagStart)), tagStart) : [];
		return ancestors[ancestors.length - 1]?.name ?? null;
	}

	private static addNewCompletionItem(completionItems: vscode.CompletionItem[], itemLabel: string, documentation: string, snippetString: string) {
		const newItem4 = new vscode.CompletionItem(itemLabel, vscode.CompletionItemKind.Struct);
		newItem4.documentation = documentation;
		newItem4.insertText = new vscode.SnippetString(snippetString);
		completionItems.push(newItem4);
	}

	// with keepOrder, the snippets are listed in their order - e.g. the root elements for XSLT 3.0, then 4.0 - not by name
	private static getXSLTSnippetCompletions(snippets: Snippet[] | undefined, keepOrder = false) {
		if (!snippets) {
			return [];
		}
		let completionItems: vscode.CompletionItem[] = [];
		snippets.forEach((snippet, index) => {
			const label = snippet.labelDetail || snippet.group ? { label: snippet.name, detail: snippet.labelDetail ? ' ' + snippet.labelDetail : undefined, description: snippet.group } : snippet.name;
			// a snippet: VS Code's editor.snippetSuggestions setting places or hides it, as for other snippets
			const newItem = new vscode.CompletionItem(label, vscode.CompletionItemKind.Snippet);
			newItem.insertText = new vscode.SnippetString(snippet.body);
			newItem.documentation = new vscode.MarkdownString(snippet.description);
			if (keepOrder) {
				newItem.sortText = String(index).padStart(4, '0');
			}
			completionItems.push(newItem);
		});
		return completionItems;
	}


	private static getXSLTAttributeCompletions(schemaQuery: SchemaQuery | undefined, pos: vscode.Position, xsltParent: string, existingAttrs: string[], document?: vscode.TextDocument) {
		if (!schemaQuery) {
			// an XML file's attributes are completed by XmlCompletions
			return [];
		}
		let expectedAttributes: string[] = [];

		expectedAttributes = xsltParent ? schemaQuery.getExpected(xsltParent).attrs : [];

		let completionItems: vscode.CompletionItem[] = [];
		expectedAttributes.forEach((attrName) => {
			if (existingAttrs.indexOf(attrName) === -1) {
				let isDCP = schemaQuery.docType === DocumentTypes.DCP;
				let attributeDec = isDCP ? attrName + '="$0"' : `${attrName}="$1"$0`;
				const newItem = new vscode.CompletionItem(attrName, vscode.CompletionItemKind.Reference);
				if (isDCP) {
					newItem.command = { command: 'editor.action.triggerSuggest', title: 'Re-trigger completions...' };
				}

				newItem.insertText = new vscode.SnippetString(attributeDec);
				completionItems.push(newItem);
			}
		});
		let xmlnsCompletions: vscode.CompletionItem[] = [];
		if (schemaQuery.docType === DocumentTypes.XSLT && (xsltParent === 'xsl:stylesheet' || xsltParent === 'xsl:transforrm' || xsltParent === 'xsl:package')) {
			xmlnsCompletions = XsltTokenCompletions.getXSLTSnippetCompletions(XSLTSnippets.xsltXMLNS);
		} else if (schemaQuery.docType === DocumentTypes.XSPEC && xsltParent === 'x:description' && document) {
			xmlnsCompletions = XsltTokenCompletions.getXSpecXmlnsCompletions(document);
		}

		let isXSLT = xsltParent.startsWith('xsl:');
		if (schemaQuery.docType === DocumentTypes.XSLT && !isXSLT) {
			let attributeDec = '${1:name}="$2"$0';
			const newItem = new vscode.CompletionItem('literal-attribute', vscode.CompletionItemKind.Reference);
			newItem.insertText = new vscode.SnippetString(attributeDec);
			completionItems.push(newItem);
			if (document && xsltParent !== '') {
				// the attributes other literal result elements with the name have
				completionItems.push(...XmlCompletions.literalAttributeCompletions(document, pos, xsltParent, existingAttrs));
			}
		}

		return completionItems.concat(xmlnsCompletions);
	}

	// in an XSpec file's x:description: a namespace declaration for each prefix of the stylesheet under test's - first -
	// then XSpec's, if it's not declared, and the common ones offered on a stylesheet's root element - not those declared
	private static getXSpecXmlnsCompletions(document: vscode.TextDocument): vscode.CompletionItem[] {
		const text = document.getText();
		const rootTag = /<(?:[\w.-]+:)?description\b[^>]*>?/.exec(text)?.[0] ?? '';
		const declared = new Set([...rootTag.matchAll(/\sxmlns:([\w.-]+)\s*=/g)].map((m) => m[1]));
		const items: vscode.CompletionItem[] = [];
		const add = (prefix: string, uri: string, description: string, group: string, sortGroup: string) => {
			if (declared.has(prefix)) {
				return;
			}
			declared.add(prefix);
			const item = new vscode.CompletionItem({ label: `xmlns:${prefix}`, description: group }, vscode.CompletionItemKind.Struct);
			item.insertText = new vscode.SnippetString(`xmlns:${prefix}="${uri.replace(/[$}\\]/g, '\\$&').replace(/"/g, '&quot;')}"$0`);
			item.documentation = new vscode.MarkdownString(description);
			item.sortText = `${sortGroup}${prefix}`;
			items.push(item);
		};
		// the stylesheet under test's - or for a package tested with x:helper, the package's
		const tested = document.uri.scheme === 'file' ? XSpecScenario.testedModule(text, document.fileName) : undefined;
		if (tested && fs.existsSync(tested)) {
			const testedText = fs.readFileSync(tested, 'utf8');
			XslLexerLight.prefixBindingsOf(testedText)?.forEach((uri, prefix) => {
				if (prefix && prefix !== 'xsl' && uri !== 'http://www.w3.org/1999/XSL/Transform') {
					add(prefix, uri, `\`${uri}\` - declared by the stylesheet under test, ${path.basename(tested)}`, 'stylesheet under test', '0');
				}
			});
		}
		add('x', 'http://www.jenitennison.com/xslt/xspec', 'The XSpec namespace', 'XSpec', '1');
		for (const snippet of XSLTSnippets.xsltXMLNS) {
			const common = /^xmlns:([\w.-]+)="([^"]*)"/.exec(snippet.body);
			if (common && common[1] !== 'xsl') {
				add(common[1], common[2], snippet.description, 'common', '2');
			}
		}
		return items;
	}

	private static getXSLTAttributeValueCompletions(schemaQuery: SchemaQuery | undefined, pos: vscode.Position, xsltParent: string, currentAttribute: string) {
		if (!schemaQuery) {
			return [];
		}
		let expectedAttrValues: [string, string][] = [];

		expectedAttrValues = schemaQuery.getExpected(xsltParent, currentAttribute).attributeValues;
		if (xsltParent === 'xsl:note' && currentAttribute === 'format') {
			// XSLT 4.0: the format of documentation notes - offered, but not in the schema, as any format is allowed
			expectedAttrValues = [[XdocNotes.format, 'a documentation note: Markdown text with tags such as @param, shown in hovers']];
		}

		let completionItems: vscode.CompletionItem[] = [];
		expectedAttrValues.forEach((attrValueData) => {
			let attrName = attrValueData[0];
			let attrDocs = attrValueData[1];
			const newItem = new vscode.CompletionItem(attrName, vscode.CompletionItemKind.Reference);
			if (attrDocs && attrDocs.length > 0) {
				newItem.documentation = attrDocs;
			}
			newItem.insertText = new vscode.SnippetString(attrName);
			completionItems.push(newItem);
		});
		return completionItems;
	}

	private static getTokenCompletions(token: BaseToken, completionStrings: string[], kind: vscode.CompletionItemKind, excludeChar?: string) {
		let completionItems: vscode.CompletionItem[] = [];
		const startPos = new vscode.Position(token.line, token.startCharacter);
		const endPos = new vscode.Position(token.line, token.startCharacter + token.length);
		const tokenRange = new vscode.Range(startPos, endPos);


		completionStrings.forEach((name) => {
			if (!excludeChar || name !== excludeChar) {
				const varName = name;
				const newItem = new vscode.CompletionItem(varName, kind);
				newItem.textEdit = vscode.TextEdit.replace(tokenRange, varName);
				completionItems.push(newItem);
			}
		});
		return completionItems;
	}

	private static pushStackVariableNames(startIndex: number, elementStack: ElementData[] | XPathData[], varNames: string[]): void {
		elementStack.forEach((element: ElementData | XPathData, index: number) => {
			if (index >= startIndex || (index === 1 && (element as ElementData).symbolName === 'xsl:accumulator')) {
				// we have global variables already
				let inheritedVariables = element.variables;
				inheritedVariables.forEach((varData: VariableData) => {
					const varName = varData.name;
					if (varNames.indexOf(varName) < 0) {
						varNames.push(varName);
					}
				});
			}
		});
	}

}

export interface FunctionCompletionData {
	name: string;
	signature: string;
	description: string;
}

