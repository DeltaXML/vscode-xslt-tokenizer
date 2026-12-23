/**
 *  Copyright (c) 2025 DeltaXignia Ltd. and others.
 *
 *  Contributors:
 *  DeltaXML Ltd. - xsltTokenDiagnostics
 */
import { XProcLexing } from './xprocLexing';
import { XProcHrefs } from './xprocHrefs';
import { XProcProblems } from './xprocProblems';
import { XProcScope } from './xprocScope';
import * as vscode from 'vscode';
import * as path from 'path';
import { XslLexer, XMLCharState, XSLTokenLevelState, GlobalInstructionData, GlobalInstructionType, DocumentTypes, LanguageConfiguration } from './xslLexer';
import { CharLevelState, TokenLevelState, BaseToken, ErrorType, Data, XPathLexer, ExitCondition, RecordFix } from './xpLexer';
import { FunctionData, XSLTnamespaces } from './functionData';
import { SchemaQuery } from './schemaQuery';
import { XSLTConfiguration, XSLTLightConfiguration } from './languageConfigurations';
import { SimpleTypeNames } from './xsltSchema';
import { XPathFunctionDetails } from './xpathFunctionDetails';
import { ImportIndex } from './importIndex';
import { ModulePrefixes } from './modulePrefixes';
import { PackageScope } from './packageScope';
import { XsltPackages } from './xsltPackages';
import { RecordType, RecordTypes, FieldReference, EnumValueReference, ItemTypeAsRange, OptionReference } from './recordTypes';
import { FunctionOptions } from './functionOptions';
import { RecordExtraction } from './recordExtraction';
import { XdocNote, XdocNotes, XdocTag } from './xdocNote';
import { XdocReferences } from './xdocReferences';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { ItemTypeSupport } from './itemTypeSupport';
import { SaxonTypeAliases } from './saxonTypeAliases';
import { FixedNamespaces } from './fixedNamespaces';
import { HrefPaths, ImportProblem } from './hrefPaths';
import * as fs from 'fs';
import { XSpecHrefs } from './xspecHrefs';
import { XSpecGlobalParams } from './xspecGlobalParams';
import { XSpecCompat } from './xspecCompat';
import { XSpecLike } from './xspecLike';
import { XSpecRequired } from './xspecRequired';
import { XSpecCallArity } from './xspecCallArity';
import { XSpecExpectResult } from './xspecExpectResult';
import { SchXslt2Checks } from './schXslt2Checks';
import { XSpecUsePackage } from './xspecUsePackage';
import { SchReferences } from './schReferences';
import { SchRequired } from './schRequired';
import { SchXQueryContext } from './schXQueryContext';
import { DcpValueAttributes } from './dcpValueAttributes';
import { DcpParameters } from './dcpParameters';
import { XSpecSchematron } from './xspecSchematron';
import { SchSchema } from './schSchema';
import { XSpecFocus } from './xspecFocus';
import { XSpecDuplicateLabels } from './xspecDuplicateLabels';
import { XmlElement, parseXml, descendants } from './xspecXml';
import { SchIncludes } from './schIncludes';
import { UnionPatternPriority } from './unionPatternPriority';
import { XslLexerLight } from './xslLexerLight';
import { XSpecSourceMap } from './xspecSourceMap';
import { StaticHrefs } from './staticHrefs';
import { XPathVersion } from './xpathVersion';

enum HasCharacteristic {
	unknown,
	yes,
	no
}

export enum TagType {
	XSLTstart,
	XMLstart,
	XSLTvar,
	Start,
	NonStart
}

export enum AttributeType {
	None,
	Variable,
	VariableRef,
	InstructionName,
	InstructionMode,
	UseAttributeSets,
	// a list of accumulator names, e.g. on xsl:mode or xsl:source-document
	UseAccumulators,
	// [xsl:]default-mode: the mode for templates without a mode attribute
	DefaultMode,
	ExcludeResultPrefixes,
	XPath,
	// a list of character map names, on xsl:output, xsl:result-document or xsl:character-map
	UseCharacterMaps
}

export enum CurlyBraceType {
	None,
	Map,
	Array
}

export interface XSLTToken extends BaseToken {
	tagType?: TagType;
}

export interface ElementData {
	variables: VariableData[];
	currentVariable?: VariableData;
	xpathVariableCurrentlyBeingDefined?: boolean;
	identifierToken: XSLTToken;
	symbolName: string;
	symbolID: string;
	childSymbols: vscode.DocumentSymbol[];
	namespacePrefixes: string[];
	expectedChildElements: string[];
	// the element's effective version: its version attribute (xsl:version for a literal result element), or its parent's
	version?: number;
	// the element's xpath-default-namespace (xsl:xpath-default-namespace for a literal result element), or its parent's
	xpathDefaultNamespace?: string;
	// forwards compatible mode: an XSLT element that isn't known, or not allowed where it is, and which is accepted - at the
	// top level, or with an xsl:fallback child - whose content isn't checked, as it's ignored
	isIgnored?: boolean;
}
// context value set by the pipeline operator '->' or the simple map operator '!' for their right-hand operand
export interface OperandContext {
	hasPipelineContext?: boolean;
	hasSimpleMapContext?: boolean;
}

export interface XPathData extends OperandContext {
	token: BaseToken;
	variables: VariableData[];
	preXPathVariable: boolean;
	xpathVariableCurrentlyBeingDefined: boolean;
	function?: BaseToken;
	functionArity?: number;
	isRangeVar?: boolean;
	awaitingMapKey?: boolean;
	curlyBraceType?: CurlyBraceType;
	hasContextItem?: boolean;
	// XPath 4.0 keyword arguments, e.g. subsequence($s, start := 2)
	keywordNames?: string[];
	// XPath 4.0 map constructor without the 'map' keyword
	isBareMap?: boolean;
	// a map constructor whose '{', or the token before it, has an error - e.g. a bare map before XPath 4.0, or after an
	// 'else' with no 'then' - so what's in it isn't reported as well
	followsError?: boolean;
	anonFnSyntaxErrorReported?: boolean;
}

export interface VariableData {
	token: BaseToken;
	name: string;
	// XPath 4.0: the record type from the declaration's 'as' attribute, for checking lookups such as $c?r
	recordType?: RecordType;
	// XPath 4.0: the 'as' attribute is a JNode type for the record type, e.g. jnode(*, point), for child steps such as $c/r
	isJNode?: boolean;
}

enum NameValidationError {
	None,
	NamespaceError,
	NameError,
	XSLTElementNameError,
	XSLTAttributeNameError
}

export enum ValidationType {
	XMLAttribute,
	AttributeNameTest,
	XMLElement,
	XSLTAttribute,
	PrefixedName,
	Name
}

export enum DiagnosticCode {
	none,
	unresolvedVariableRef,
	unresolvedGenericRef,
	parseHtmlRef,
	xdmDebugRef,
	fnWithNoContextItem,
	currentWithNoContextItem,
	groupOutsideForEachGroup,
	groupOutsideMerge,
	positionWithNoContextItem,
	lastWithNoContextItem,
	rootWithNoContextItem,
	rootOnlyWithNoContextItem,
	instrWithNoContextItem,
	noContextItem,
	regexNoContextItem,
	recordFieldMissing,
	switchCasesMissing,
	noteParamsMissing,
	noteFieldsMissing,
	noteVariablesMissing,
	noteRequiresXSLT40,
	saxonTypeAlias,
	enumValueDuplicate,
	recordFieldUnknown,
	// a function in a namespace with a prefix, e.g. ext:lookup(), not found - see XSLT.validation.externalFunctionPrefixes
	prefixedFunctionNotFound,
	// an xsl:apply-templates without a mode, in a template rule whose modes don't include the default mode
	applyTemplatesDefaultMode,
	// a template rule's mode that no xsl:apply-templates in the stylesheet's modules applies
	modeNotApplied,
	// an xsl:use-package whose package isn't found - in the workspace or the XSLT.resources.xsltPackages setting
	packageNotFound,
	// an abstract component of a used package that isn't overridden - with the fixes in PackageScope.fixes
	abstractNotOverridden,
	// another problem with packages, with fixes in PackageScope.fixes
	packageProblem,
	// Schematron: a prefix not declared with sch:ns - with a quick fix in SchXslt2Checks
	schNsPrefix,
	// XSLT 4.0: a documentation note of an enumeration type without an @value for each value - with a quick fix
	noteValuesMissing
}

export class XsltTokenDiagnostics {
	// the source of the problems this extension reports, shown after each in the Problems view - the extension's name with 'dx.'
	// (as in its publisher's id) before it, so it's recognisable, e.g. in a user's screenshot, as this extension's: so a user -
	// whether in VS Code, Cursor or another editor built on it - can tell which extension a problem comes from
	public static readonly source = 'dx.xslt-xpath';

	// the problems with this extension as their source - unless they have one already, e.g. Schematron's or Saxon's
	public static labelled<T extends { source?: string }>(diagnostics: T[]): T[] {
		diagnostics.forEach((diagnostic) => diagnostic.source ||= XsltTokenDiagnostics.source);
		return diagnostics;
	}

	static oneCharOps = new Set([')', ']', '}', '-', '+', '|', '*', '.', '×', '÷']);
	static twoCharOps = new Set(['as', '//', '{}', '[]', '()', '*:', '::', '<<', '>>', '=>']);
	static threeCharOps = new Set(['div', 'mod', '=!>', '=?>']);
	static otherOps = new Set(['idiv', 'union', 'except', 'intersect', '&lt;&lt;', '&gt;&gt;']);
	static anonFunctionOps = new Set([')', '(', 'as', 'map', 'array', ',']);
	static anonFunctionVarOps = new Set([')','as', ',']);
	static anonFunctionTokenTypes = new Set([TokenLevelState.operator, TokenLevelState.variable, TokenLevelState.simpleType]);
	// operators within a path expression, all other binary operators end the right-hand operand of the simple map operator '!'
	static pathExprOps = new Set(['/', '//', '!', '?', '::', '()', '[]', '{}', '*:', '..']);
	// binary operators with lower precedence than the pipeline operator '->', these end the pipeline's right-hand operand
	// the lexer gives '<' and '>' as written with character references, e.g. &lt;= is '<='
	static operatorsBeforeContextItem = new Set(['*', '+', '-', '=', '!=', '!', '|', '||', '<', '>', '<=', '>=', '×', '÷']);
	static endPipelineOps = new Set([',', '??', '!!', '+', '-', '*', '×', '÷', '|', '||', '=', '!=', '<', '<=', '>', '>=', '<<', '>>',
		'and', 'or', 'div', 'idiv', 'mod', 'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'is', 'to', 'union', 'intersect', 'except', 'otherwise', 'cast', 'castable', 'treat', 'instance'].concat(Data.nodeComparisons40));
	static operators40 = new Set(['×', '÷', '=?>'].concat(Data.nodeComparisons40));
	// a string literal split into tokens - by a reference such as &#xa; or &amp;, or by a newline - continues with an
	// escaped quote, e.g. the '''' after &#xa; in '&#xa;''' - not a new string literal
	private static continuesWithEscapedQuote(prevToken: BaseToken, token: BaseToken) {
		let quote: string | undefined;
		if (prevToken.tokenType === TokenLevelState.entityRef) {
			// a reference within a string literal: the literal's quote is from the reference's state
			quote = prevToken.charType === CharLevelState.lLiteralSqEnt ? '\'' : prevToken.charType === CharLevelState.lLiteralDqEnt ? '"' : undefined;
		} else {
			// the first part of a string literal that's not closed: starts with a quote and has an odd number of them, e.g. 'a or 'a''
			const first = prevToken.value.charAt(0);
			if ((first === '\'' || first === '"') && [...prevToken.value].filter(c => c === first).length % 2 === 1) {
				quote = first;
			}
		}
		return !!quote && token.value.startsWith(quote + quote);
	}

	static checkStringIsExpected(prevToken: BaseToken | null, token: BaseToken, problemTokens: BaseToken[]) {
		if (!prevToken || prevToken.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber ||
			token.charType === CharLevelState.mBt || token.charType === CharLevelState.rBt) {
			// string template middle/closing parts always follow the '}' of a variable part
			return;
		}
		let isXPathError = false;
		const pt = prevToken.value;
		if (prevToken.tokenType === TokenLevelState.operator) {
			// check string is permitted to follow a string - not a node or numeric operator:
			switch (pt.length) {
				case 1:
					isXPathError = XsltTokenDiagnostics.oneCharOps.has(pt);
					break;
				case 2:
					isXPathError = XsltTokenDiagnostics.twoCharOps.has(pt);
					break;
				case 3:
					isXPathError = XsltTokenDiagnostics.threeCharOps.has(pt);
					break;
				default:
					isXPathError = XsltTokenDiagnostics.otherOps.has(pt);
					break;
			}
		} else if (prevToken.tokenType === TokenLevelState.complexExpression) {
			isXPathError = false;
		} else if (prevToken.tokenType === TokenLevelState.string || prevToken.tokenType === TokenLevelState.entityRef) {
			// string tokens may be split by newline characters
			const currentTokenFirstChar = token.value.charAt(0);
			// a template split by newlines continues on a new line, so only a same-line back-tick starts a new template
			const startsTemplate = currentTokenFirstChar === '`' && prevToken.line === token.line && (token.charType === CharLevelState.lBt || token.charType === CharLevelState.sBt);
			isXPathError = startsTemplate || (token.value.length > 1 && (currentTokenFirstChar === '"' || currentTokenFirstChar === '\'') &&
				!XsltTokenDiagnostics.continuesWithEscapedQuote(prevToken, token));
		} else {
			isXPathError = true;
		}
		if (isXPathError) {
			token.error = ErrorType.XPathUnexpected;
			problemTokens.push(token);
		}
	}
	public static readonly xsltStartTokenNumber = XslLexer.getXsltStartTokenNumber();
	// the variables in scope within xsl:catch - err:stack-trace, err:additional and err:map are new in XSLT 4.0, but
	// Saxon 13 also allows them in XSLT 3.0, with or without syntax extensions (Saxon 12 has only err:additional)
	public static readonly xsltCatchVariables = ['err:code', 'err:description', 'err:value', 'err:module', 'err:line-number', 'err:column-number',
		'err:stack-trace', 'err:additional', 'err:map'];
	public static readonly xslInclude = 'xsl:include';

	// with an xsl:import or xsl:include whose _href isn't resolved (see StaticHrefs), a name that isn't found may be declared
	// in the module it imports: a warning, as for a variable - e.g. a named template or a function with a prefix, not a
	// built-in function
	private static allowForUnresolvedImports(diagnostics: vscode.Diagnostic[]) {
		const builtInPrefixes = /^(fn|math|map|array|xs|err|saxon):/;
		const notFound = [/^XSLT: xsl:template with name '.*' not found$/, /^XSLT: xsl:attribute-set with name '.*' not found$/,
			/^XSLT: xsl:character-map with name '.*' not found$/, /^XSLT: xsl:key declaration with name '.*' not found$/,
			/^XSLT: xsl:accumulator with name '.*' not found$/];
		diagnostics.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).forEach((d) => {
			const fn = /^XPath: Function: '(.*)' with \d+ arguments not found$/.exec(d.message);
			if (notFound.some((pattern) => pattern.test(d.message)) || (fn && fn[1].includes(':') && !builtInPrefixes.test(fn[1]))) {
				d.severity = vscode.DiagnosticSeverity.Warning;
				d.message += ' - it may be declared in a module imported or included with _href, which isn\'t resolved';
			}
		});
	}

	// one of xsl:catch's error variables, e.g. $err:code - with the err prefix, or another bound to the namespace of errors
	private static isCatchVariable(reference: string, expandedName: (name: string) => string) {
		const name = reference.replace(/^\$/, '');
		const local = name.substring(name.indexOf(':') + 1);
		return XsltTokenDiagnostics.xsltCatchVariables.includes(name) ||
			(XsltTokenDiagnostics.xsltCatchVariables.includes('err:' + local) && expandedName(name) === `Q{http://www.w3.org/2005/xqt-errors}${local}`);
	}
	public static readonly xslImport = 'xsl:import';
	public static readonly xmlChars = ['lt', 'gt', 'quot', 'apos', 'amp'];
	public static readonly typesWithMaxArity2 = ['map', 'attribute', 'element'];
	public static readonly typesWithMinArity0 = ['element', 'attribute'];
	public static readonly typesWithArity1 = ['array', 'map'];
	public static readonly typesInXPath4_specialArgs = ['record', 'enum', 'tuple'];
	// item types added in XPath 4.0, and obsolete Saxon extension item types (dropped in Saxon 13)
	public static readonly itemTypes40 = ['record', 'enum', 'fn', 'jnode'];
	public static readonly obsoleteItemTypes = ['union', 'type', 'tuple'];


	public static readonly xslFunction = 'xsl:function';

	public static readonly xslNameAtt = 'name';
	public static readonly xslModeAtt = 'mode';
	public static readonly useAttSet = 'use-attribute-sets';
	public static readonly xslUseAttSet = 'xsl:use-attribute-sets';
	public static readonly excludePrefixes = 'exclude-result-prefixes';
	public static readonly xslExcludePrefixes = 'xsl:exclude-result-prefixes';
	public static readonly brackets = [CharLevelState.lB, CharLevelState.lBr, CharLevelState.lPr, CharLevelState.rB, CharLevelState.rBr, CharLevelState.rPr];
	private static isHtmlParserJarSet = false;
	// an XSpec file whose test runner is XSLT 4.0, so its XPath expressions are XPath 4.0 (see xspecXPath40)
	private static xspecXPath40 = false;
	// a Schematron schema with queryBinding="xslt4", e.g. for SchXslt2 with Saxon 13 - its XPath expressions are XPath 4.0
	private static schXPath40 = false;
	// an XPath document that isn't XPath 4.0: the 'Find Nodes with XPath' query file, set to XPath 3.1 (see XPathVersion)
	private static xpath31 = false;
	// the problems with a document's XML, not with its XPath or its vocabulary
	private static readonly xmlErrors = new Set([ErrorType.ElementNesting, ErrorType.ElementNestingX, ErrorType.ParentLessText, ErrorType.ProcessingInstructionName,
		ErrorType.MultiRoot, ErrorType.XMLName, ErrorType.XMLSyntax, ErrorType.XMLDeclaration, ErrorType.EntityName, ErrorType.XMLXMLNS, ErrorType.XMLAttributeName,
		ErrorType.XMLAttributeXMLNS, ErrorType.XMLAttNameSyntax, ErrorType.XMLAttEqualExpected, ErrorType.XMLDupllicateAtt, ErrorType.XMLRootMissing, ErrorType.DTD]);
	// the prefixes of functions that the stylesheet's processing system provides, e.g. Java extension functions: calls
	// of functions with these prefixes aren't checked (the XSLT.validation.externalFunctionPrefixes setting)
	private static externalFunctionPrefixes: string[] = [];
	public static readonly externalFunctionPrefixesSection = 'XSLT.validation';
	public static readonly externalFunctionPrefixesSetting = 'externalFunctionPrefixes';

	// the setting's prefixes for a document, without any ':' after them, e.g. 'ext' for 'ext:'
	public static externalFunctionPrefixesFor(uri?: vscode.Uri): string[] {
		const prefixes = vscode.workspace.getConfiguration(XsltTokenDiagnostics.externalFunctionPrefixesSection, uri).get<string[]>(XsltTokenDiagnostics.externalFunctionPrefixesSetting, []);
		return Array.isArray(prefixes) ? prefixes.filter((p) => typeof p === 'string').map((p) => p.trim().replace(/:$/, '')).filter((p) => p.length > 0) : [];
	}

	public static isBracket(charState: CharLevelState) {
		return XsltTokenDiagnostics.brackets.indexOf(charState) !== -1;
	}

	public static nameStartCharRgx = new RegExp(/[A-Z]|_|[a-z]|[\u00C0-\u00D6]|[\u00D8-\u00F6]|[\u00F8-\u02FF]|[\u0370-\u037D]|[\u037F-\u1FFF]|[\u200C-\u200D]|[\u2070-\u218F]|[\u2C00-\u2FEF]|[\u3001-\uD7FF]|[\uF900-\uFDCF]|[\uFDF0-\uFFFD]/);
	public static nameCharRgx = new RegExp(/-|\.|[0-9]|\u00B7|[\u0300-\u036F]|[\u203F-\u2040]|[A-Z]|_|[a-z]|[\u00C0-\u00D6]|[\u00D8-\u00F6]|[\u00F8-\u02FF]|[\u0370-\u037D]|[\u037F-\u1FFF]|[\u200C-\u200D]|[\u2070-\u218F]|[\u2C00-\u2FEF]|[\u3001-\uD7FF]|[\uF900-\uFDCF]|[\uFDF0-\uFFFD]/);

	private static findInvalidNames(nameListStr: string, docType: DocumentTypes, inheritedPrefixes: string[]) {
		const nameList = nameListStr.split(/\s+/).filter(item => item.length > 0);
		const invalidNames: string[] = [];
		for (let i = 0; i < nameList.length; i++) {
			const elName = nameList[i];
			let validationError = XsltTokenDiagnostics.validateName(elName, ValidationType.PrefixedName, docType, inheritedPrefixes);
			if (validationError !== NameValidationError.None) {
				invalidNames.push(elName);
			}
		}
		return invalidNames;
	}
	// isNative: for an XSpec element name, whether it's XSpec's - not user content with a name that's written, or compared,
	// with the prefix x, e.g. x:doc with t:description, or x:doc where an xmlns binds x to another namespace
	private static validateName(origNname: string, origType: ValidationType, docType: DocumentTypes, xmlnsPrefixes: string[], elementStack?: ElementData[], expectedAttributes?: string[], isNative = true): NameValidationError {
		const type = origType === ValidationType.AttributeNameTest ? ValidationType.PrefixedName : origType;
		const name = origType === ValidationType.AttributeNameTest && origNname.startsWith('@') ? origNname.substring(1) : origNname;
		const isSchematron = docType === DocumentTypes.SCH;
		const isDCP = docType === DocumentTypes.DCP;
		const isXSpec = docType === DocumentTypes.XSPEC;
		let valid = NameValidationError.None;
		if (name.trim().length === 0) {
			return NameValidationError.NameError;
		}
		if (type === ValidationType.XMLAttribute || type === ValidationType.XSLTAttribute || origType === ValidationType.AttributeNameTest) {
			if (name === 'xml:space' || name === 'xml:lang' || name === 'xml:base' || name === 'xml:id') {
				return NameValidationError.None;
			}
		}
		if (/^Q\{[^{}]*\}/.test(name)) {
			// an EQName, e.g. Q{http://example.com/}name - with a URI, not a prefix
			return /^Q\{[^{}]*\}([\p{L}_][\p{L}\p{N}_.-]*|\*)?$/u.test(name) ? NameValidationError.None : NameValidationError.NameError;
		}
		let nameParts = name.split(':');
		if (nameParts.length > 2) {
			return NameValidationError.NameError;
		} else {
			if (nameParts.length === 2) {
				let prefix = nameParts[0];
				let suffix = nameParts[1];
				if (type === ValidationType.XMLElement) {
					// TODO: when within literal result element, iterate up stack until we get to an XSLT instruction:
					const expectedNames: string[] = elementStack && elementStack.length > 0 ? elementStack[elementStack.length - 1].expectedChildElements : ['xsl:transform', 'xsl:stylesheet', 'xsl:package'];
					// XProc: in inline content, an XSLT element is part of a document, e.g. a stylesheet for p:xslt
					if ((prefix === 'xsl' || prefix === 'ixsl') && !isXSpec && docType !== DocumentTypes.XPROC) {
						if (isSchematron) {
							// TODO: check xslt elements within schematron
							valid = NameValidationError.None;
						} else if (name === 'xsl:note' || elementStack?.find(item => item.symbolName === 'xsl:note')) {
							// xsl:note is permitted anywhere and its content is not checked
							valid = NameValidationError.None;
						} else if (expectedNames.length === 0 && elementStack) {
							const withinNextIteration = elementStack[elementStack.length - 1].symbolName === 'xsl:next-iteration';
							valid = name === 'xsl:with-param' && withinNextIteration ? NameValidationError.None : NameValidationError.XSLTElementNameError;
						} else {
							valid = expectedNames.indexOf(name) > -1 ? NameValidationError.None : NameValidationError.XSLTElementNameError;
							if (valid !== NameValidationError.None && (name === 'xsl:next-iteration' || name === 'xsl:break')) {
								const withinIterarator = elementStack?.find(item => item.symbolName === 'xsl:iterate');
								if (withinIterarator) {
									valid = NameValidationError.None;
								}
							}
						}
						return valid;
					} else if (isXSpec && prefix === 'x' && isNative) {
						// an XSpec element - its name as the linter compares it, with the prefix x (see xsltElementName)
						valid = (elementStack?.length === 0 ? ['x:description'] : expectedNames).includes(name) ? NameValidationError.None : NameValidationError.XSLTElementNameError;
						return valid;
					} else if (isSchematron) {
						if (prefix === 'sch') {
							if (elementStack?.length === 0) {
								// any Schematron element: e.g. a pattern, in a file that sch:include includes
								valid = XsltTokenDiagnostics.isSchematronElement(name) ? NameValidationError.None : NameValidationError.XSLTElementNameError;
							} else {
								valid = expectedNames.indexOf(name) > -1 ? NameValidationError.None : NameValidationError.XSLTElementNameError;
							}
						}
					} else {
						valid = (prefix === 'xml' || xmlnsPrefixes.indexOf(prefix) > -1) ? NameValidationError.None : NameValidationError.NamespaceError;
					}
				} else if (type === ValidationType.PrefixedName) {
					if (prefix === '*') {
						nameParts = [suffix];
					} else {
						valid = (prefix === 'xml' || xmlnsPrefixes.indexOf(prefix) > -1) ? NameValidationError.None : NameValidationError.NamespaceError;
						if (suffix === '*') {
							nameParts = [prefix];
						};
					}

				} else if (type === ValidationType.XSLTAttribute && prefix === 'xsl') {
					// TODO: for attributes on non-xsl instructions, check that name is in the attributeGroup: xsl:literal-result-element-attributes (e.g. xsl:expand-text)
					//valid = xmlnsPrefixes.indexOf(prefix) > -1? NameValidationError.None: NameValidationError.NamespaceError;
				} else {
					valid = (prefix === 'xml' || xmlnsPrefixes.indexOf(prefix) > -1) ? NameValidationError.None : NameValidationError.NamespaceError;
				}
			} else if (isSchematron && type === ValidationType.XMLElement) {
				if (elementStack?.length === 0) {
					valid = XsltTokenDiagnostics.isSchematronElement('sch:' + name) ? NameValidationError.None : NameValidationError.XSLTElementNameError;
				} else {
					const expectedNames: string[] = elementStack && elementStack.length > 0 ? elementStack[elementStack.length - 1].expectedChildElements : [];
					valid = expectedNames.indexOf('sch:' + name) > -1 ? NameValidationError.None : NameValidationError.XSLTElementNameError;
				}
			} else if (isDCP && type === ValidationType.XMLElement) {
				if (elementStack?.length === 0) {
					valid = name === 'documentComparator' ? NameValidationError.None : NameValidationError.XSLTElementNameError;
				} else {
					const expectedNames: string[] = elementStack && elementStack.length > 0 ? elementStack[elementStack.length - 1].expectedChildElements : [];
					valid = expectedNames.indexOf(name) > -1 ? NameValidationError.None : NameValidationError.XSLTElementNameError;
				}
			} else if ((type === ValidationType.XSLTAttribute || ((isSchematron || isDCP) && type === ValidationType.XMLAttribute)) && expectedAttributes) {
				// a shadow attribute, e.g. _use-accumulators="{$a}", for any attribute of the XSLT element
				const isShadow = type === ValidationType.XSLTAttribute && name.startsWith('_') && expectedAttributes.indexOf(name.substring(1)) > -1;
				valid = isShadow || expectedAttributes.indexOf(name) > -1 ? NameValidationError.None : NameValidationError.XSLTAttributeNameError;
				return valid;
			}
			if (valid === NameValidationError.None) {
				nameParts.forEach(namePart => {
					if (valid === NameValidationError.None) {
						let charsOK = true;
						let firstChar = true;
						let charExists = false;
						for (let s of namePart) {
							if (firstChar) {
								firstChar = false;
								charExists = true;
								charsOK = XsltTokenDiagnostics.nameStartCharRgx.test(s);
								if (!charsOK) {
									break;
								}
							} else {
								charsOK = XsltTokenDiagnostics.nameCharRgx.test(s);
								if (!charsOK) {
									break;
								}
							}
						}
						valid = charExists && charsOK ? NameValidationError.None : NameValidationError.NameError;
					}
				});
			}
		}
		return valid;
	}

	public static validateSimpleName(name: string) {
		let valid = false;
		const nameParts = name.split(':');
		if (nameParts.length > 2) {
			return false;
		}
		nameParts.forEach(namePart => {
			let charsOK = true;
			let firstChar = true;
			let charExists = false;
			for (let s of namePart) {
				if (firstChar) {
					firstChar = false;
					charExists = true;
					charsOK = XsltTokenDiagnostics.nameStartCharRgx.test(s);
					if (!charsOK) {
						break;
					}
				} else {
					charsOK = XsltTokenDiagnostics.nameCharRgx.test(s);
					if (!charsOK) {
						break;
					}
				}
			}
			valid = charExists && charsOK;
		});
		return valid;
	}

	public static calculateDiagnostics = (languageConfig: LanguageConfiguration, docType: DocumentTypes, document: vscode.TextDocument, allTokens: BaseToken[], globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], symbols: vscode.DocumentSymbol[], testingAsAttribute = false): vscode.Diagnostic[] => {
		let lineNumber = -1;
		let xslVariable = languageConfig.variableElementNames;
		let inScopeVariablesList: VariableData[] = [];
		let xpathVariableCurrentlyBeingDefined: boolean;
		let elementStack: ElementData[] = [];
		let inScopeXPathVariablesList: VariableData[] = [];
		let anonymousFunctionParamList: VariableData[] = [];
		let xpathStack: XPathData[] = [];
		// the operand context when the xpathStack is empty:
		let rootOperandContext: OperandContext = {};
		// XPath 4.0 namespace declarations at the start of an expression: the prefixes are in scope only for that expression
		let prologSavedPrefixes: { prefixes: string[], prefixesToURIs: Map<string, XSLTnamespaces> } | null = null;
		let prologNamespaceDeclared = false;
		let prologUriToken: BaseToken | null = null;
		let tagType = TagType.NonStart;
		let attType = AttributeType.None;
		// an attribute value on more than one line has a token for each line, after the first starting at the line's
		// start: only the first starts with the value's quote, and only the last ends with it - the quote, while the
		// value continues on the next line, and the line of its last part
		let openAttributeQuote: string | undefined;
		let openAttributeLine = -1;
		// a single name within a value on more than one line, e.g. mode="&#10;  m&#10;": its text so far, and the token of
		// the line with the name
		let pendingNameText = '';
		let pendingNameToken: BaseToken | undefined;
		let tagElementName = '';
		// XSpec: the element has the XSpec prefix but, in user content, an xmlns binds it to another namespace
		let tagIsForeignXSpec = false;
		let tagElementId: number = -1;
		let tagElementAttributes: string[] | undefined = [];
		let tagElementChildren: string[] = [];
		let startTagToken: XSLTToken | null = null;
		let preXPathVariable = false;
		let anonymousFunctionParams = false;
		let variableData: VariableData | null = null;
		let xsltVariableDeclarations: BaseToken[] = [];
		let unresolvedXsltVariableReferences: BaseToken[] = [];
		let prevToken: BaseToken | null = null;
		let includeOrImport = false;
		let problemTokens: BaseToken[] = [];
		let topLevelSymbols: vscode.DocumentSymbol[] = symbols;
		let tagIdentifierName: string = '';
		let lastTokenIndex = allTokens.length - 1;
		let tagAttributeNames: string[] = [];
		// as they're written, to validate them: e.g. xslt:use-attribute-sets, for xsl:use-attribute-sets in tagAttributeNames
		let tagWrittenAttributeNames: string[] = [];
		let withinTypeDeclarationAttr = false;
		let isGroupingAttribute = false;
		let isWithinCDATA = false;
		let tagAttributeSymbols: vscode.DocumentSymbol[] = [];
		let tagXmlnsNames: string[] = [];
		let rootXmlnsBindings: [string, string][] = [];
		let inheritedPrefixes: string[] = [];
		let inheritedPrefixesCopy: string[] = [];
		let globalVariableData: VariableData[] = [];
		let checkedGlobalVarNames: string[] = [];
		let checkedGlobalFnNames: string[] = [];
		// parameter names for each declaration of a user-defined function, for XPath 4.0 keyword arguments
		let userFunctionParams = new Map<string, string[][]>();
		let importedGlobalVarNames: string[] = [];
		let importedGlobalFnNames: string[] = [];
		let incrementFunctionArity = false;
		let onRootStartTag = true;
		// the outermost element when it's not an XSLT module: a file that isn't XSLT, e.g. a test suite for another tool
		let nonXsltRootToken: BaseToken | undefined;
		// the prefix of the outermost element, e.g. xsl:stylesheet, which must be bound to the XSLT namespace
		let rootXsltPrefix = 'xsl';
		// XSpec: the prefixes bound to the XSpec namespace on the outermost element, e.g. x - for its variables, e.g. $x:result
		const xspecPrefixes: string[] = [];
		const xspecForeign = docType === DocumentTypes.XSPEC ? XsltTokenDiagnostics.xspecForeignElements(document.getText()) : undefined;
		// Schematron: the elements in another namespace, e.g. Schematron QuickFix's sqf:fix, or data in sch:let, and those
		// within them - not checked against Schematron's schema (their XPath is still checked)
		const schForeign = docType === DocumentTypes.SCH ? XsltTokenDiagnostics.schForeignElements(document.getText()) : undefined;
		let tagIsForeignSch = false;
		const xspecScope = docType === DocumentTypes.XSPEC ? XsltTokenDiagnostics.xspecScope(document.getText(), document.uri.scheme === 'file' ? document.fileName : undefined) : undefined;
		// XSpec: prefixes for XSpec's own namespaces, e.g. for functions of its library that its tests use, which aren't checked
		const xspecLibraryPrefixes: string[] = [];
		// XSLT 1.0 backwards compatible mode, for the version attribute of the outermost element, e.g. version="1.0": XPath
		// 1.0 compatibility mode, in which a string operand is converted to a number, e.g. '6' * 2
		let isBackwardsCompatible = false;
		// the version attribute of the start tag being read - xsl:version for a literal result element
		let tagVersion: number | undefined;
		let tagXPathDefaultNamespace: string | undefined;
		// the markup of the text, for an xsl:fallback child in forwards compatible mode - found when it's needed
		let fallbackMarkup: string | undefined;
		// forwards compatible mode, for an element whose effective version is higher than XSLT 3.0's, or 4.0's in an XSLT 4.0
		// module: an XSLT element that isn't known, or not allowed where it is, and an unknown attribute of an XSLT element,
		// aren't static errors
		const isForwardsCompatible = (version: number | undefined) => version !== undefined && version > (languageConfig.isVersion4 ? 4 : 3);
		let rootXmlnsName: string | null = null;
		// a namespace declaration on an element other than the root, e.g. xmlns:xs on xsl:template
		let innerXmlnsName: string | null = null;
		let xsltPrefixesToURIs = new Map<string, XSLTnamespaces>();
		let isXMLDeclaration = false;
		// XML 1.1 allows character references to control characters, e.g. &#x1;
		const isXML11 = document.lineCount > 0 && /^\s*<\?xml\s+version\s*=\s*["']1\.1["']/.test(document.lineAt(0).text);
		let dtdStarted = false;
		let dtdEnded = false;
		// the entities the DOCTYPE declares - null if it has declarations that can't be seen
		const doctypeEntities: { inSubset: boolean; declared: Set<string> | null } = { inSubset: false, declared: new Set() };
		let namedTemplates: Map<string, string[]> = new Map();
		let globalModes: string[] = ['#current', '#default', '#unnamed'];
		let globalKeys: string[] = [];
		// names declared with xsl:item-type
		let globalItemTypeNames: string[] = [];
		// XPath 4.0 record types: xsl:item-type declarations, and the 'as' of global variables and parameters
		let itemTypeDeclarations = new Map<string, string>();
		const documentText = document.getText();
		// Schematron: an element is compared as sch:rule (see xsltElementName), but shown in the outline as it's written,
		// e.g. rule, with no prefix
		const schPrefix = docType === DocumentTypes.SCH ? XsltTokenDiagnostics.schPrefixOf(documentText) : undefined;
		const symbolName = (name: string) => schPrefix !== undefined && name.startsWith('sch:') ? (schPrefix ? schPrefix + ':' : '') + name.substring(4) : name;
		// an abstract function or template, in an XSLT package: it has no body, and its parameters aren't used
		const attributeOf = (startTag: BaseToken | undefined, attributeName: string) => startTag ?
			RecordTypes.attributeOfElementAt(documentText, document.offsetAt(new vscode.Position(startTag.line, startTag.startCharacter)) + 1, attributeName) : undefined;
		const isAbstract = (startTag: BaseToken | undefined) => attributeOf(startTag, 'visibility')?.trim() === 'abstract';
		// an attribute of the parent element - the top of the element stack
		const parentAttribute = (attributeName: string) => attributeOf(elementStack[elementStack.length - 1]?.identifierToken, attributeName);
		const isAbstractParam = (elementName: string) => elementName === 'xsl:param' && parentAttribute('visibility')?.trim() === 'abstract';
		// Schematron: a parameter of a pattern with is-a gives a value to one of the abstract pattern's - it isn't a variable,
		// so it isn't unused
		const isInstanceParam = (elementName: string) => elementName === 'sch:param' && parentAttribute('is-a') !== undefined;
		// in a package, a global parameter, or a public, final or abstract global variable, is for the stylesheets that
		// use it - so it isn't unused when the package doesn't use it
		const isPackage = ImportIndex.packageDeclaration(documentText) !== undefined;
		const isPackageInterface = (global: GlobalInstructionData) => isPackage && (global.type === GlobalInstructionType.Parameter ||
			['public', 'final', 'abstract'].includes(RecordTypes.attributeOfElementAt(documentText, document.offsetAt(new vscode.Position(global.token.line, Math.max(0, global.token.startCharacter))), 'visibility')?.trim() ?? ''));
		RecordTypes.itemTypeOffsets = new Map<string, number>();
		RecordTypes.fieldReferences = [];
		RecordTypes.enumValueReferences = [];
		RecordTypes.itemTypeAsRanges = [];
		let globalVariableTypes = new Map<string, string>();
		// XPath 4.0: the declared types of variable references that may be function call arguments
		const argumentVariableTypes = new Map<BaseToken, string>();
		// the 'as' and 'select' attributes of the current start tag, as allTokens index ranges
		let currentAttName = '';
		// as it's written, e.g. xslt:expand-text, for xsl:expand-text in currentAttName
		let currentWrittenAttName = '';
		let tagAsRange: [number, number] | null = null;
		let tagSelectRange: [number, number] | null = null;
		// the record type of the current xsl:function, and the 'select' of its last xsl:sequence (a direct child)
		let functionResult: { record: RecordType | undefined, select: [number, number] | null } | null = null;
		// the xsl:function whose content is being read: whether it has content other than its xsl:param and xsl:note
		// children - whitespace and comments aren't content - with the token of its element name
		let functionContent: { token: BaseToken, name: string, hasContent: boolean } | null = null;
		let cdataStart: BaseToken | null = null;
		// lookups and child steps whose value is a record, e.g. $a?b for record(b as record(c)), so $a?b?c can be checked -
		// isJNode is true for a child step, e.g. jtree($a)/b, whose result can be used with '/' again
		let lookupRecords = new Map<BaseToken, { record: RecordType, isJNode: boolean }>();
		let globalAccumulatorNames: string[] = [];
		const globalCharacterMapNames: string[] = [];
		let globalAttributeSetNames: string[] = [];
		// the prefixes, each with the token of the line it's on, for a value on more than one line
		let tagExcludeResultPrefixes: { token: BaseToken; prefixes: string[]; prefixTokens: BaseToken[] } | null = null;
		let ifThenStack: BaseToken[] = [];
		let currentXSLTIterateParams: string[][] = [];
		let schemaQuery: SchemaQuery | undefined;
		let xsltSchemaQuery: SchemaQuery | undefined;
		let insideGlobalFunction = false;
		const isSchematron = docType === DocumentTypes.SCH;
		let pendingTemplateParamErrors: BaseToken[] = [];
		const htmlParserString = <string | undefined>vscode.workspace.getConfiguration('XSLT.tasks').get('htmlParserJar');
		XsltTokenDiagnostics.isHtmlParserJarSet = !!htmlParserString && htmlParserString.trim().length > 0;
		XsltTokenDiagnostics.externalFunctionPrefixes = XsltTokenDiagnostics.externalFunctionPrefixesFor(document.uri);
		if (docType === DocumentTypes.SCH && XsltTokenDiagnostics.schQueryBinding(documentText)?.startsWith('xquery')) {
			// Schematron with XQuery (XQS): its functions, e.g. local:add(), are declared in XQuery, which isn't read
			XsltTokenDiagnostics.externalFunctionPrefixes = XsltTokenDiagnostics.externalFunctionPrefixes.concat(['local']);
		}
		XsltTokenDiagnostics.xspecXPath40 = docType === DocumentTypes.XSPEC && XsltTokenDiagnostics.isXSpecXPath40(document.getText());
		XsltTokenDiagnostics.schXPath40 = docType === DocumentTypes.SCH && XsltTokenDiagnostics.schQueryBinding(document.getText()) === 'xslt4';
		XsltTokenDiagnostics.xpath31 = docType === DocumentTypes.XPath && !XPathVersion.isXPath40(document);
		// 'Find Nodes' query file with XSLT patterns chosen: each expression is checked as a pattern, as an XSLT match is
		const isQueryPattern = docType === DocumentTypes.XPath && XPathVersion.isQueryFile(document) && XPathVersion.getQueryFileMode() === 'pattern';

		if (languageConfig.isVersion4) {
			schemaQuery = new SchemaQuery(XSLTConfiguration.schemaData4);
			docType = DocumentTypes.XSLT40;
		} else if (languageConfig.schemaData) {
			// before XSLT 4.0, with the setting, the schema has xsl:item-type
			schemaQuery = new SchemaQuery(docType === DocumentTypes.XSLT && ItemTypeSupport.isEnabledBefore40() ? ItemTypeSupport.schemaData30() : languageConfig.schemaData);
		}
		// XSLT 4.0 named item types, record and enumeration types, and xsl:note - also before 4.0, with the setting
		const hasItemTypes = docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XSLT && ItemTypeSupport.isEnabledBefore40());

		if (isSchematron && XSLTConfiguration.configuration.schemaData) {
			xsltSchemaQuery = new SchemaQuery(XSLTConfiguration.configuration.schemaData);
		}
		// XSLT 4.0: the fixed-namespaces attribute of the module's outermost element defines all the namespace bindings for
		// XPath expressions, patterns and attributes with QNames - the in-scope namespaces still apply to element names
		const fixedNamespaces = docType === DocumentTypes.XSLT40 ? FixedNamespaces.forModule(documentText, document.uri.scheme === 'file' ? document.fileName : undefined) : undefined;
		const fixedPrefixes = fixedNamespaces ? [...fixedNamespaces.bindings.keys()].concat(['xml']) : undefined;
		// Schematron: SchXslt2 declares only the sch:ns prefixes in its validation stylesheet - so they're the prefixes for the
		// schema's XPath, wherever sch:ns is, and an xmlns declaration doesn't apply. An XSLT element, e.g. xsl:function, is
		// copied as it is, so within one its in-scope namespaces apply too
		// - and in a file sch:include brings in, those of the schemas that include it, with the variables in scope where it's
		// included (see SchIncludes.contextOf)
		const schContext = docType === DocumentTypes.SCH && document.uri.scheme === 'file' ? SchIncludes.instance.contextOf(document.fileName) : undefined;
		const schNamespaces = docType === DocumentTypes.SCH ? new Map([...(schContext?.namespaces ?? []), ...XslLexer.schNamespaces(documentText)]) : undefined;
		if (schNamespaces && XsltTokenDiagnostics.schQueryBinding(documentText)?.startsWith('xquery') && !schNamespaces.has('local')) {
			// Schematron with XQuery (XQS): XQuery's predeclared prefix for a query's own functions
			schNamespaces.set('local', 'http://www.w3.org/2005/xquery-local-functions');
		}
		const schPrefixes = schNamespaces ? [...schNamespaces.keys(), 'xml'] : undefined;
		const withinSchXslt = () => tagElementName.startsWith('xsl:') || elementStack.some((element) => element.symbolName.startsWith('xsl:'));
		// the namespace prefixes for XPath and QNames: the fixed ones, or else the in-scope ones
		const xpathPrefixes = () => fixedPrefixes ?? (schPrefixes ? (withinSchXslt() ? schPrefixes.concat(inheritedPrefixes) : schPrefixes) : inheritedPrefixes);
		fixedNamespaces?.problems.forEach((problem) => {
			const position = document.positionAt(fixedNamespaces.valueOffset + problem.offset);
			problemTokens.push({ line: position.line, startCharacter: position.character, length: problem.token.length, value: problem.token + RecordTypes.valueSeparator + problem.reason, tokenType: 0, error: ErrorType.FixedNamespacesToken });
		});

		globalInstructionData.concat(importedInstructionData).forEach((instruction) => {
			if (instruction.declaredType && (instruction.type === GlobalInstructionType.Variable || instruction.type === GlobalInstructionType.Parameter) && !globalVariableTypes.has(instruction.name)) {
				globalVariableTypes.set(instruction.name, instruction.declaredType);
			}
		});
		// a declaration with use-when may be excluded when the stylesheet is compiled, e.g. one of two with the same name,
		// with use-when="$mode = 'a'" and use-when="$mode = 'b'" - so a duplicate name is reported only where neither the
		// declaration nor the first with the name has use-when (W3C tests accumulator-032, shadow-005, catalog-010)
		const firstDeclarations = new Map<string, GlobalInstructionData>();
		const isConditional = (instruction: GlobalInstructionData) => {
			const offset = document.offsetAt(new vscode.Position(instruction.token.line, instruction.token.startCharacter));
			return ['use-when', '_use-when'].some((name) => RecordTypes.attributeOfElementAt(documentText, offset, name) !== undefined);
		};
		const conditionalDuplicate = (kind: string, name: string, instruction: GlobalInstructionData) => {
			const first = firstDeclarations.get(`${kind} ${name}`);
			if (!first) {
				firstDeclarations.set(`${kind} ${name}`, instruction);
				return false;
			}
			return isConditional(first) || isConditional(instruction);
		};
		globalInstructionData.forEach((instruction) => {
			switch (instruction.type) {
				case GlobalInstructionType.Variable:
				case GlobalInstructionType.Parameter:
					if (checkedGlobalVarNames.indexOf(instruction.name) < 0) {
						checkedGlobalVarNames.push(instruction.name);
						conditionalDuplicate('variable', instruction.name, instruction);
					} else if (!conditionalDuplicate('variable', instruction.name, instruction)) {
						instruction.token['error'] = ErrorType.DuplicateVarName;
						instruction.token.value = instruction.name;
						problemTokens.push(instruction.token);
					}
					globalVariableData.push({ token: instruction.token, name: instruction.name });
					if (!isPackageInterface(instruction)) {
						xsltVariableDeclarations.push(instruction.token);
					}
					break;
				case GlobalInstructionType.Function:
					XsltTokenDiagnostics.checkOptionalParams(instruction, docType, problemTokens);
					XsltTokenDiagnostics.addUserFunctionParams(userFunctionParams, instruction);
					// with XSLT 4.0 optional parameters, a function has an arity range
					for (const functionNameWithArity of XsltTokenDiagnostics.functionNamesWithArity(instruction)) {
						if (checkedGlobalFnNames.indexOf(functionNameWithArity) < 0) {
							checkedGlobalFnNames.push(functionNameWithArity);
							conditionalDuplicate('function', functionNameWithArity, instruction);
						} else if (!conditionalDuplicate('function', functionNameWithArity, instruction)) {
							instruction.token['error'] = ErrorType.DuplicateFnName;
							instruction.token.value = functionNameWithArity;
							problemTokens.push(instruction.token);
							break;
						}
					}
					// XSLT 4.0: a function in no namespace with the name and an arity of a built-in function replaces it in
					// calls without a prefix with that number of arguments, e.g. count((1, 2)) for name="count" with one parameter
					if (XsltTokenDiagnostics.isXPath40(docType) && !instruction.token['error']) {
						const localName = instruction.name.startsWith('Q{}') ? instruction.name.substring(3) : instruction.name;
						const shadowed = localName.includes(':') ? undefined : XsltTokenDiagnostics.functionNamesWithArity(instruction)
							.map((nameWithArity) => localName + nameWithArity.substring(nameWithArity.lastIndexOf('#')))
							.find((nameWithArity) => FunctionData.xpath40.includes(nameWithArity));
						if (shadowed) {
							problemTokens.push({ ...instruction.token, error: ErrorType.XSLTFunctionNameShadowsBuiltin, value: shadowed });
						}
					}
					break;
				case GlobalInstructionType.Template:
					if (namedTemplates.get(instruction.name) && !conditionalDuplicate('template', instruction.name, instruction)) {
						instruction.token['error'] = ErrorType.DuplicateTemplateName;
						instruction.token.value = instruction.name;
						problemTokens.push(instruction.token);
					} else if (!namedTemplates.get(instruction.name)) {
						let members = instruction.memberNames ? instruction.memberNames : [];
						namedTemplates.set(instruction.name, members);
						conditionalDuplicate('template', instruction.name, instruction);
					}
					break;
				case GlobalInstructionType.ModeInstruction:
				case GlobalInstructionType.ModeTemplate:
					globalModes.push(instruction.name);
					break;
				case GlobalInstructionType.Key:
					globalKeys.push(instruction.name);
					break;
				case GlobalInstructionType.ItemType:
					globalItemTypeNames.push(instruction.name);
					if (instruction.declaredType) {
						itemTypeDeclarations.set(instruction.name, instruction.declaredType);
						// the offset of the declaration's 'as' value, for the offsets of record fields
						const asOffset = RecordTypes.attributeValueOffset(documentText, document.offsetAt(new vscode.Position(instruction.token.line, instruction.token.startCharacter)), 'as');
						if (asOffset !== undefined) {
							RecordTypes.itemTypeOffsets.set(instruction.name, asOffset);
						}
					}
					break;
				case GlobalInstructionType.Accumulator:
					if (globalAccumulatorNames.indexOf(instruction.name) < 0) {
						globalAccumulatorNames.push(instruction.name);
						conditionalDuplicate('accumulator', instruction.name, instruction);
					} else if (!conditionalDuplicate('accumulator', instruction.name, instruction)) {
						instruction.token['error'] = ErrorType.DuplicateAccumulatorName;
						instruction.token.value = instruction.name;
						problemTokens.push(instruction.token);
					}
					break;
				case GlobalInstructionType.CharacterMap:
					// in the same module, two with a name have the same import precedence (XTSE1580)
					if (globalCharacterMapNames.indexOf(instruction.name) < 0) {
						globalCharacterMapNames.push(instruction.name);
						conditionalDuplicate('character-map', instruction.name, instruction);
					} else if (!conditionalDuplicate('character-map', instruction.name, instruction)) {
						problemTokens.push({ ...instruction.token, error: ErrorType.DuplicateCharacterMapName, value: instruction.name });
					}
					break;
				case GlobalInstructionType.AttributeSet:
					globalAttributeSetNames.push(instruction.name);
					break;
				case GlobalInstructionType.RootXMLNS:
					if (docType === DocumentTypes.XPath) {
						inheritedPrefixes.push(instruction.name);
					}
					break;
			}
		});

		// XSpec, run-as="external": the stylesheet tested isn't imported into the test runner, so its functions and global
		// variables can't be used in XPath expressions - only with x:call - unlike a helper's
		const xspecExternalModules = xspecScope?.externalModules;
		const isXSpecExternal = (instruction: GlobalInstructionData) => !!xspecExternalModules && !!instruction.href &&
			[...xspecExternalModules].some((module) => XSpecSourceMap.samePath(module, instruction.href!));
		// those functions, which x:call may call
		const xspecExternalFnNames: string[] = [];
		importedInstructionData.forEach((instruction) => {
			if (isXSpecExternal(instruction) && (instruction.type === GlobalInstructionType.Variable || instruction.type === GlobalInstructionType.Parameter)) {
				return;
			}
			if (isXSpecExternal(instruction) && instruction.type === GlobalInstructionType.Function) {
				xspecExternalFnNames.push(...XsltTokenDiagnostics.functionNamesWithArity(instruction));
				return;
			}
			switch (instruction.type) {
				case GlobalInstructionType.Variable:
				case GlobalInstructionType.Parameter:
					if (checkedGlobalVarNames.indexOf(instruction.name) < 0) {
						checkedGlobalVarNames.push(instruction.name);
						importedGlobalVarNames.push(instruction.name);
					}
					break;
				case GlobalInstructionType.Function:
					XsltTokenDiagnostics.addUserFunctionParams(userFunctionParams, instruction);
					for (const functionNameWithArity of XsltTokenDiagnostics.functionNamesWithArity(instruction)) {
						if (checkedGlobalFnNames.indexOf(functionNameWithArity) < 0) {
							checkedGlobalFnNames.push(functionNameWithArity);
							importedGlobalFnNames.push(functionNameWithArity);
						}
					}
					break;
				case GlobalInstructionType.Template:
					let members = instruction.memberNames ? instruction.memberNames : [];
					namedTemplates.set(instruction.name, members);
					break;
				case GlobalInstructionType.ModeInstruction:
				case GlobalInstructionType.ModeTemplate:
					globalModes.push(instruction.name);
					break;
				case GlobalInstructionType.Key:
					globalKeys.push(instruction.name);
					break;
				case GlobalInstructionType.ItemType:
					globalItemTypeNames.push(instruction.name);
					if (instruction.declaredType) {
						itemTypeDeclarations.set(instruction.name, instruction.declaredType);
					}
					break;
				case GlobalInstructionType.Accumulator:
					globalAccumulatorNames.push(instruction.name);
					break;
				case GlobalInstructionType.CharacterMap:
					globalCharacterMapNames.push(instruction.name);
					break;
				case GlobalInstructionType.AttributeSet:
					globalAttributeSetNames.push(instruction.name);
					break;
			}
		});

		// a name is matched by its namespace and local name, as Saxon matches it - not its prefix: a reference not declared
		// as it's written, e.g. woo:a, is looked for by its expanded name, with the bindings in scope where it's written,
		// e.g. xmlns:woo on the root or on the element - and the declarations by theirs, e.g. hoo:a with xmlns:hoo for the
		// same namespace, on the root or on the declaration itself (W3C tests call-template-1701, output-0205). Found only
		// when a reference isn't, so a module's names are expanded once, at most
		let declaredByNamespace: Map<GlobalInstructionType, Set<string>> | undefined;
		const templateParamsByNamespace = new Map<string, Set<string>>();
		let namesMarkup: string | undefined;
		const tokenOffset = (token: BaseToken) => document.offsetAt(new vscode.Position(token.line, token.startCharacter));
		const bindingsAt = (offsets: number[]) => {
			namesMarkup = namesMarkup ?? RecordTypes.blankMarkup(documentText);
			return RecordTypes.namespaceBindingsAt(documentText, namesMarkup, offsets);
		};
		const declarationsByNamespace = () => {
			if (!declaredByNamespace) {
				const declared = new Map<GlobalInstructionType, Set<string>>();
				const add = (instruction: GlobalInstructionData, bindings: Map<string, string> | undefined) => {
					const names = declared.get(instruction.type) ?? new Set<string>();
					// a template's modes may be a list
					instruction.name.split(/\s+/).filter((name) => name.length > 0).forEach((name) => names.add(ModulePrefixes.expandedName(name, bindings)));
					declared.set(instruction.type, names);
					if (instruction.type === GlobalInstructionType.Template) {
						templateParamsByNamespace.set(ModulePrefixes.expandedName(instruction.name, bindings),
							new Set((instruction.memberNames ?? []).map((name) => ModulePrefixes.expandedName(name, bindings))));
					}
				};
				const local = globalInstructionData.filter((instruction) => instruction.token).map((instruction) => ({ instruction, offset: tokenOffset(instruction.token) }))
					.sort((a, b) => a.offset - b.offset);
				const localBindings = bindingsAt(local.map((entry) => entry.offset));
				local.forEach((entry, i) => add(entry.instruction, localBindings[i]));
				// named with this module's prefixes (see ModulePrefixes.toModule)
				importedInstructionData.forEach((instruction) => add(instruction, instruction.prefixBindings));
				declaredByNamespace = declared;
			}
			return declaredByNamespace;
		};
		const expandedNameAt = (name: string, token: BaseToken) => ModulePrefixes.expandedName(name, bindingsAt([tokenOffset(token)])[0]);
		const isDeclaredByNamespace = (types: GlobalInstructionType[], name: string, token: BaseToken) => {
			if (!name.includes(':')) {
				return false;
			}
			const expanded = expandedNameAt(name, token);
			const declared = declarationsByNamespace();
			return types.some((type) => declared.get(type)?.has(expanded));
		};
		// a parameter of a named template, both written where the xsl:with-param is - e.g. P:pvar1 for Q:pvar1, declared
		// with xmlns:Q on the template (call-template-0702)
		const isTemplateParamByNamespace = (templateName: string, paramName: string, token: BaseToken) => {
			declarationsByNamespace();
			return templateParamsByNamespace.get(expandedNameAt(templateName, token))?.has(expandedNameAt(paramName, token)) ?? false;
		};

		if (docType === DocumentTypes.XPath) {
			xsltPrefixesToURIs.set('array', XSLTnamespaces.Array);
			xsltPrefixesToURIs.set('map', XSLTnamespaces.Map);
			xsltPrefixesToURIs.set('math', XSLTnamespaces.Math);
			xsltPrefixesToURIs.set('xs', XSLTnamespaces.XMLSchema);
			xsltPrefixesToURIs.set('fn', XSLTnamespaces.XPath);
			xsltPrefixesToURIs.set('xsl', XSLTnamespaces.XSLT);
			xsltPrefixesToURIs.set('ixsl', XSLTnamespaces.IXSL);
			inheritedPrefixes = inheritedPrefixes.concat(['array', 'map', 'math', 'xs', 'fn', 'xsl', 'ixsl']);
		}

		// the depth of the global declarations: the outermost element's children - XProc has none, as an option or variable of
		// the outermost element too is in scope only in what follows it
		const globalDepth = docType === DocumentTypes.XPROC ? 0 : 1;
		// XProc: the elements whose variables are in scope - of those outside the innermost p:declare-step, only the static options
		const xprocStatics = docType === DocumentTypes.XPROC ? XProcScope.staticOptions(documentText) : undefined;
		const variableStack = (): ElementData[] => {
			if (!xprocStatics) {
				return elementStack;
			}
			let step = elementStack.length - 1;
			while (step > 0 && elementStack[step].symbolName !== 'p:declare-step') {
				step--;
			}
			// one in inline content is part of a document, whose value templates are the outer pipeline's
			const isInline = elementStack.slice(0, Math.max(step, 0)).some((element) => ['p:with-input', 'p:input', 'p:output', 'p:variable', 'p:with-option', 'p:run-input', 'p:run-option'].includes(element.symbolName));
			if (isInline) {
				step = 0;
			}
			return step < 1 ? elementStack : elementStack.map((element, i) => i > step ? element : { ...element, currentVariable: undefined, variables: element.variables.filter((v) => xprocStatics.has(v.name)) });
		};

		// an element popped from elementStack, by its close tag - or by the close tag of an ancestor when it isn't
		// closed itself: the checks of its content, its outline symbol and the variables in scope after it
		const closeElement = (poppedData: ElementData, endToken: BaseToken) => {
			const elementName = poppedData.symbolName;
			if (elementName === 'xsl:function') {
				insideGlobalFunction = false;
				if (functionContent) {
					XsltTokenDiagnostics.checkFunctionContent(functionContent, problemTokens);
					functionContent = null;
				}
				if (functionResult) {
					if (functionResult.record && functionResult.select) {
						RecordTypes.checkMapConstructor(allTokens.slice(functionResult.select[0], functionResult.select[1] + 1), functionResult.record, itemTypeDeclarations, problemTokens);
					}
					functionResult = null;
				}
			} else if (elementName === 'xsl:iterate') {
				currentXSLTIterateParams.pop();
			} else if (insideGlobalFunction) {
				XsltTokenDiagnostics.addProblemIfMissingContext(true, elementName, poppedData, elementStack, xpathStack, problemTokens);
				XsltTokenDiagnostics.addCallTemplateProbIfMissingContext(true, poppedData.identifierToken, elementName, elementStack, xpathStack, problemTokens);
			}
			inheritedPrefixes = poppedData.namespacePrefixes.slice();
			let symbol = XsltTokenDiagnostics.createSymbolFromElementTokens(symbolName(poppedData.symbolName), poppedData.symbolID, poppedData.identifierToken, endToken);
			if (symbol !== null) {
				symbol.children = poppedData.childSymbols;
				// the parent symbol hasn't yet been created, but the elementStack parent is now the top item
				if (elementStack.length > 0) {
					elementStack[elementStack.length - 1].childSymbols.push(symbol);
				} else {
					topLevelSymbols.push(symbol);
				}
			}
			inScopeVariablesList = poppedData.variables;
			if (poppedData.currentVariable) {
				if (docType === DocumentTypes.DCP) {
					importedGlobalVarNames.push(poppedData.currentVariable.name);
					globalVariableData.push(poppedData.currentVariable);
				} else if (elementStack.length > globalDepth) {
					// reset inscope variables - unless at global-variable stack-level
					inScopeVariablesList.push(poppedData.currentVariable);
				}
			}
		};

		const addUnclosedElementProblem = (elementData: ElementData) => {
			let errorToken = Object.assign({}, elementData.identifierToken);
			errorToken['error'] = ErrorType.ElementNesting;
			errorToken['value'] = elementData.symbolName;
			problemTokens.push(errorToken);
		};

		allTokens.forEach((token, index) => {
			lineNumber = token.line;
			let isXMLToken = token.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber;
			if (isXMLToken) {
				if (prologSavedPrefixes) {
					inheritedPrefixes = prologSavedPrefixes.prefixes;
					xsltPrefixesToURIs = prologSavedPrefixes.prefixesToURIs;
					prologSavedPrefixes = null;
				}
				prologNamespaceDeclared = false;
				if (prologUriToken) {
					// expected ';' after the namespace URI
					prologUriToken.error = ErrorType.NamespaceDeclSemicolon;
					problemTokens.push(prologUriToken);
					prologUriToken = null;
				}
				if (ifThenStack.length > 0) {
					let ifToken = ifThenStack[0];
					ifToken['error'] = ErrorType.BracketNesting;
					problemTokens.push(ifToken);
					ifThenStack = [];
				}
				if (prevToken && prevToken.tokenType === TokenLevelState.operator && !prevToken.error) {
					XsltTokenDiagnostics.checkFinalXPathToken(prevToken, allTokens, index, problemTokens);
				} else if (prevToken && prevToken.tokenType === TokenLevelState.complexExpression && !prevToken.error) {
					prevToken['error'] = ErrorType.XPathAwaiting;
					problemTokens.push(prevToken);
				}
				inScopeXPathVariablesList = [];
				xpathVariableCurrentlyBeingDefined = false;
				if (xpathStack.length > 0) {
					// report last issue with nesting in each xpath:
					let errorToken: BaseToken | undefined;
					for (let index = xpathStack.length - 1; index > -1; index--) {
						const trailingToken = xpathStack[index].token;
						const tv = trailingToken.value;
						const allowedToken = (tv === 'return' || tv === 'else' || tv === 'satisfies');
						if (!allowedToken) {
							errorToken = trailingToken;
							break;
						}
					}
					if (errorToken) {
						errorToken['error'] = ErrorType.BracketNesting;
						problemTokens.push(errorToken);
					}
				}
				xpathStack = [];
				rootOperandContext = {};
				preXPathVariable = false;
				let xmlCharType = <XMLCharState>token.charType;
				let xmlTokenType = <XSLTokenLevelState>(token.tokenType - XsltTokenDiagnostics.xsltStartTokenNumber);
				if (!dtdEnded && (xmlTokenType === XSLTokenLevelState.dtd || xmlTokenType === XSLTokenLevelState.dtdEnd ||
					xmlTokenType === XSLTokenLevelState.dtdEntityName || xmlTokenType === XSLTokenLevelState.dtdLiteral)) {
					const prevToken = allTokens[index - 1];
					const prevText = prevToken && prevToken.line === token.line ? XsltTokenDiagnostics.getTextForToken(token.line, prevToken, document) : '';
					XsltTokenDiagnostics.updateDeclaredEntities(xmlTokenType, XsltTokenDiagnostics.getTextForToken(token.line, token, document), prevText, doctypeEntities);
				}

				switch (xmlTokenType) {
					case XSLTokenLevelState.xmlText:
						if (functionContent && !functionContent.hasContent && elementStack.length > 0 && elementStack[elementStack.length - 1].symbolName === 'xsl:function' && token.startCharacter > -1 &&
							XsltTokenDiagnostics.getTextForToken(lineNumber, token, document).trim().length !== 0) {
							functionContent.hasContent = true;
						}
						if ((docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) && elementStack.length > 0 && token.length === 1) {
							// a '{' that isn't followed by XPath: expand-text is off - but the text after it looks like a
							// text value template with a variable reference or a lookup, e.g. {$name} or {?key}
							const nextToken = allTokens[index + 1];
							const isTvt = !!nextToken && nextToken.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber;
							const rest = document.lineAt(lineNumber).text.substring(token.startCharacter);
							if (!isTvt && /^\{\s*[$?][\p{L}_][^{}<]*\}/u.test(rest)) {
								token['error'] = ErrorType.TextLooksLikeTvt;
								token['value'] = rest.substring(0, rest.indexOf('}') + 1);
								problemTokens.push(token);
							}
						}
						if (elementStack.length === 0 && token.startCharacter > -1) {
							const tValue = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
							if (tValue.trim().length !== 0) {
								token['error'] = ErrorType.ParentLessText;
								token['value'] = tValue;
								problemTokens.push(token);
							}
						}
						break;
					case XSLTokenLevelState.xslElementName:
						// this is xslt or schematron element
						incrementFunctionArity = false;
						pendingTemplateParamErrors = [];
						// a close tag's name token includes any whitespace before its '>', e.g. </xsl:stylesheet >
						const writtenElementName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document).trimEnd();
						tagElementName = XsltTokenDiagnostics.xsltElementName(writtenElementName, document);
						tagIsForeignXSpec = !!xspecForeign?.has(document.offsetAt(new vscode.Position(token.line, token.startCharacter)));
						tagIsForeignSch = !!schForeign?.has(document.offsetAt(new vscode.Position(token.line, token.startCharacter)));
						if (onRootStartTag && elementStack.length === 0 && writtenElementName.includes(':')) {
							rootXsltPrefix = writtenElementName.substring(0, writtenElementName.indexOf(':'));
						} else if (onRootStartTag && elementStack.length === 0 && !isSchematron && docType !== DocumentTypes.XSPEC && docType !== DocumentTypes.XPROC) {
							// e.g. <stylesheet xmlns="http://www.w3.org/1999/XSL/Transform">: XSLT is the default namespace
							rootXsltPrefix = '';
						}
						tagElementId++;
						inheritedPrefixesCopy = inheritedPrefixes.slice();
						const isXsltElementName = tagElementName.startsWith('xsl:');
						const isSchElementName = tagElementName.startsWith('sch:');
						const lookupElementName = isSchematron && !isXsltElementName && !isSchElementName ? 'sch:' + tagElementName : tagElementName;
						const realSchemaQuery = xsltSchemaQuery && tagElementName.startsWith('xsl:') ? xsltSchemaQuery : schemaQuery;

						[tagElementChildren, tagElementAttributes] = XsltTokenDiagnostics.getExpectedElementNames(lookupElementName, realSchemaQuery, elementStack);

						if (tagType === TagType.Start) {
							if (tagElementName === 'xsl:iterate') {
								currentXSLTIterateParams.push([]);
							}
							tagType = (xslVariable.indexOf(tagElementName) > -1) ? TagType.XSLTvar : TagType.XSLTstart;
							if (docType === DocumentTypes.XSPEC && tagElementName === 'x:param' && ['x:description', 'x:scenario'].includes(elementStack[elementStack.length - 1]?.symbolName)) {
								// a global parameter - not a parameter of a call, or of the template rules applied by x:context
								tagType = TagType.XSLTvar;
							}
							let xsltToken: XSLTToken = token;
							xsltToken['tagType'] = tagType;
							startTagToken = token;

							if (!includeOrImport && tagType !== TagType.XSLTvar && elementStack.length === 1) {
								includeOrImport = tagElementName === XsltTokenDiagnostics.xslImport || tagElementName === XsltTokenDiagnostics.xslInclude;
							}
							if (!onRootStartTag && elementStack.length === 0) {
								token['error'] = ErrorType.MultiRoot;
								token['value'] = tagElementName;
								problemTokens.push(token);
							}
						}
						break;
					case XSLTokenLevelState.elementName:
						tagElementName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document).trimEnd();
						tagIsForeignXSpec = false;
						tagIsForeignSch = !!schForeign?.has(document.offsetAt(new vscode.Position(token.line, token.startCharacter)));
						tagElementId++;
						inheritedPrefixesCopy = inheritedPrefixes.slice();
						if (isSchematron || tagElementName.startsWith('ixsl:')) {
							// this must be an xsl element
							[tagElementChildren, tagElementAttributes] = XsltTokenDiagnostics.getExpectedElementNames(tagElementName, xsltSchemaQuery, elementStack);
						}
						if (tagType === TagType.Start) {
							tagType = TagType.XMLstart;
							startTagToken = token;
							if (!onRootStartTag && elementStack.length === 0) {
								token['error'] = ErrorType.MultiRoot;
								token['value'] = tagElementName;
								problemTokens.push(token);
							}
						}
						break;
					case XSLTokenLevelState.xmlPunctuation:
						switch (xmlCharType) {
							case XMLCharState.lSt:
								tagVersion = undefined;
								tagXPathDefaultNamespace = undefined;
								tagAttributeNames = [];
								tagWrittenAttributeNames = [];
								withinTypeDeclarationAttr = false;
								currentAttName = '';
								tagAsRange = null;
								tagSelectRange = null;
								tagAttributeSymbols = [];
								tagXmlnsNames = [];
								tagIdentifierName = '';
								variableData = null;
								tagElementName = '';
								tagExcludeResultPrefixes = null;
								tagType = TagType.Start;
								break;
							case XMLCharState.rStNoAtt:
							case XMLCharState.rSt:
							case XMLCharState.rSelfCt:
							case XMLCharState.rSelfCtNoAtt:
								isGroupingAttribute = false;
								const startTagAttributeNames = tagAttributeNames;
								const writtenAttributeNames = tagWrittenAttributeNames;
								tagAttributeNames = [];
								tagWrittenAttributeNames = [];
								withinTypeDeclarationAttr = false;
								// e.g. a text value template in the element's content is not part of the last attribute
								currentAttName = '';
								if (docType === DocumentTypes.SCH && startTagToken && tagType === TagType.XSLTstart && tagElementName.startsWith('sch:')) {
									// Schematron: in the outline, e.g. rule › its context, or assert › its id or test
									const label = XsltTokenDiagnostics.schOutlineLabel(tagElementName, documentText, document.offsetAt(new vscode.Position(startTagToken.line, startTagToken.startCharacter)));
									if (label) {
										tagIdentifierName = label;
									}
								}
								// start-tag ended, we're now within the new element scope:
								if (docType === DocumentTypes.XSPEC && onRootStartTag) {
									// the known namespaces, e.g. xs for xs:integer(...), as in XSLT
									rootXmlnsBindings.forEach(([pfx, namespaceURI]) => {
										const xsltType = FunctionData.namespaceType(namespaceURI);
										if (xsltType !== undefined) {
											xsltPrefixesToURIs.set(pfx, xsltType);
										}
										if (namespaceURI === XsltTokenDiagnostics.xspecNamespace) {
											xspecPrefixes.push(pfx);
										}
										if (namespaceURI === XsltTokenDiagnostics.xspecNamespace || namespaceURI.startsWith('urn:x-xspec:')) {
											xspecLibraryPrefixes.push(pfx);
										} else if (xsltType === undefined && !xspecScope?.testsStylesheet) {
											// the functions of an XQuery module, or a Schematron's, which aren't known
											XsltTokenDiagnostics.externalFunctionPrefixes.push(pfx);
										}
									});
								}
								if (docType === DocumentTypes.XPROC && onRootStartTag) {
									// the known namespaces, and XProc's own - and those whose functions aren't known: XML Calabash's, or
									// any other, when there's a p:import-functions for an XQuery module
									const importsOthers = XProcScope.importsOtherFunctions(documentText);
									rootXmlnsBindings.forEach(([pfx, namespaceURI]) => {
										const xsltType = namespaceURI === XProcLexing.namespace ? XSLTnamespaces.XProc : FunctionData.namespaceType(namespaceURI);
										if (xsltType !== undefined) {
											xsltPrefixesToURIs.set(pfx, xsltType);
										} else if (importsOthers || /^https?:\/\/(xmlcalabash\.com|nineml\.(org|com))\//.test(namespaceURI)) {
											XsltTokenDiagnostics.externalFunctionPrefixes = XsltTokenDiagnostics.externalFunctionPrefixes.concat([pfx]);
										}
									});
								}
								if (docType === DocumentTypes.SCH && onRootStartTag) {
									// the known namespaces, e.g. xs for xs:integer: those of sch:ns, and those declared on the
									// schema for its XSLT elements - whether a prefix applies is checked separately (see xpathPrefixes)
									[...rootXmlnsBindings, ...schNamespaces!].forEach(([pfx, namespaceURI]) => {
										const xsltType = FunctionData.namespaceType(namespaceURI);
										if (xsltType !== undefined) {
											xsltPrefixesToURIs.set(pfx, xsltType);
										}
									});
								}
								if ((docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) && onRootStartTag) {
									rootXmlnsBindings.forEach((prefixNsPair) => {
										let pfx = prefixNsPair[0];
										let namespaceURI = prefixNsPair[1];
										let xsltType = FunctionData.namespaceType(namespaceURI);
										if (xsltType !== undefined) {
											xsltPrefixesToURIs.set(pfx, xsltType);
										}
									});
									if (startTagToken !== null && tagVersion === undefined && !['xsl:stylesheet', 'xsl:transform', 'xsl:package'].includes(tagElementName) &&
										!startTagAttributeNames.some((attName, index) => {
											const written = writtenAttributeNames[index] ?? attName;
											const colon = written.indexOf(':');
											return colon > 0 && (written.startsWith('xsl:') || xsltPrefixesToURIs.get(written.substring(0, colon)) === XSLTnamespaces.XSLT);
										})) {
										// not an XSLT module, nor a simplified stylesheet (a literal result element with xsl:version) - and with no
										// attribute in the XSLT namespace on the root, e.g. xsl:version or xsl:expand-text, to show it's meant to be one
										nonXsltRootToken = startTagToken;
									}
									if (xsltPrefixesToURIs.get(rootXsltPrefix) !== XSLTnamespaces.XSLT) {
										if (startTagToken !== null) {
											startTagToken['error'] = ErrorType.XSLTNamesapce;
											startTagToken['value'] = rootXsltPrefix;
											problemTokens.push(startTagToken);
										}
									}
									if (fixedNamespaces) {
										// the prefixes for the known namespaces, e.g. fn and xs, are those of the fixed bindings
										xsltPrefixesToURIs = new Map();
										fixedNamespaces.bindings.forEach((uri, pfx) => {
											const xsltType = FunctionData.namespaceType(uri);
											if (xsltType !== undefined) {
												xsltPrefixesToURIs.set(pfx, xsltType);
											}
										});
									}
								}
								onRootStartTag = false;
								let problem = false;
								if (tagExcludeResultPrefixes) {
									let missingPrefix;
									if (!(tagExcludeResultPrefixes.prefixes.length === 1 && tagExcludeResultPrefixes.prefixes[0] === '#all')) {
										missingPrefix = tagExcludeResultPrefixes.prefixes.find((pfx) => {
											if (pfx !== '#default' && inheritedPrefixes.indexOf(pfx) < 0) return pfx;
										});
									}
									if (missingPrefix) {
										let xToken = tagExcludeResultPrefixes.prefixTokens[tagExcludeResultPrefixes.prefixes.indexOf(missingPrefix)] ?? tagExcludeResultPrefixes.token;
										xToken['error'] = ErrorType.MissingPrefixInList;
										xToken.value = missingPrefix;
										problemTokens.push(xToken);
										problem = true;
									}
								}
								let attsWithXmlnsErrors: string[] = [];
								let attsWithNameErrors: string[] = [];
								let xsltAttsWithNameErrors: string[] = [];
								// in XSpec, an XSLT element, e.g. in x:context, is user content
								const attrValType = docType === DocumentTypes.XSPEC ? (tagType !== TagType.XMLstart && !tagIsForeignXSpec && tagElementName.startsWith('x:') ? ValidationType.XSLTAttribute : ValidationType.XMLAttribute) :
									tagElementName.startsWith('xsl:') && docType !== DocumentTypes.XPROC ? ValidationType.XSLTAttribute : ValidationType.XMLAttribute;

								let tunnelAttributeFound = false;
								const checkPendingErrors = pendingTemplateParamErrors.length !== 0;
								startTagAttributeNames.forEach((attName, index) => {
									if (checkPendingErrors && !tunnelAttributeFound) {
										tunnelAttributeFound = attName === 'tunnel';
									}
									// Schematron: a foreign element's attributes aren't Schematron's
										let validateResult = XsltTokenDiagnostics.validateName(writtenAttributeNames[index] ?? attName, tagIsForeignSch ? ValidationType.PrefixedName : attrValType, docType, inheritedPrefixes, elementStack, tagIsForeignSch ? undefined : tagElementAttributes);
									if (validateResult === NameValidationError.NameError) {
										attsWithNameErrors.push(attName);
									} else if (validateResult === NameValidationError.NamespaceError) {
										attsWithXmlnsErrors.push(attName);
									} else if (validateResult === NameValidationError.XSLTAttributeNameError) {
										xsltAttsWithNameErrors.push(attName);
									}
								});
								const effectiveVersion = tagVersion ?? (elementStack.length > 0 ? elementStack[elementStack.length - 1].version : undefined);
								// in backwards compatible mode, e.g. version="1.0", a parameter the template doesn't declare is ignored, not
								// an error (XTSE0680) - as many XSLT 1.0 stylesheets rely on (variable-2201, backwards-013)
								const backwardsCompatible = effectiveVersion !== undefined && Number(effectiveVersion) < 2;
								if (checkPendingErrors && !tunnelAttributeFound && !backwardsCompatible) {
									pendingTemplateParamErrors.forEach((item) => problemTokens.push(item));
								}
								pendingTemplateParamErrors = [];

								const xpathDefaultNamespace = tagXPathDefaultNamespace ?? (elementStack.length > 0 ? elementStack[elementStack.length - 1].xpathDefaultNamespace : undefined);
								const forwardsCompatible = isForwardsCompatible(effectiveVersion);
								// within an element that forwards compatible mode accepts and ignores, nothing is checked
								let isIgnored = elementStack.length > 0 && !!elementStack[elementStack.length - 1].isIgnored;
								if (startTagToken && !problem && !startTagToken.error) {
									let validationError = isIgnored || tagIsForeignSch ? NameValidationError.None : XsltTokenDiagnostics.validateName(tagElementName, ValidationType.XMLElement, docType, inheritedPrefixes, elementStack, undefined, tagType !== TagType.XMLstart && !tagIsForeignXSpec);
									if (forwardsCompatible && validationError === NameValidationError.XSLTElementNameError) {
										// an XSLT element that isn't known, or not allowed where it is: ignored at the top level, or else
										// replaced by its xsl:fallback children - without them, it's still an error (XTSE0010)
										const isTopLevel = elementStack.length === 1;
										const tagStart = documentText.lastIndexOf('<', document.offsetAt(new vscode.Position(startTagToken.line, startTagToken.startCharacter)) + 1);
										fallbackMarkup = fallbackMarkup ?? RecordTypes.blankMarkup(documentText);
										if (isTopLevel || RecordTypes.childElements(documentText, fallbackMarkup, tagStart, 'xsl:fallback').length > 0) {
											validationError = NameValidationError.None;
											isIgnored = true;
										}
									}
									if (validationError !== NameValidationError.None) {
										startTagToken['error'] = validationError === NameValidationError.NameError ? ErrorType.XMLName : validationError === NameValidationError.NamespaceError ? ErrorType.XMLXMLNS : ErrorType.XSLTInstrUnexpected;
										startTagToken['value'] = tagElementName;
										problemTokens.push(startTagToken);
									}
									else if (attsWithNameErrors.length > 0) {
										startTagToken['error'] = ErrorType.XMLAttributeName;
										startTagToken['value'] = tagElementName + '\': \'' + attsWithNameErrors.join('\', ');
										problemTokens.push(startTagToken);
									}
									else if (attsWithXmlnsErrors.length > 0) {
										startTagToken['error'] = ErrorType.XMLAttributeXMLNS;
										startTagToken['value'] = tagElementName + '\': \'' + attsWithXmlnsErrors.join('\', ');
										problemTokens.push(startTagToken);
									}
									// an xsl:note may have any attributes, and its content isn't checked - also before XSLT 4.0,
									// as a note is excluded with use-when, or else reported itself
									else if (xsltAttsWithNameErrors.length > 0 && !forwardsCompatible && !isIgnored && tagElementName !== 'xsl:note' && !elementStack.some((element) => element.symbolName === 'xsl:note')) {
										startTagToken['error'] = ErrorType.XSLTAttrUnexpected;
										startTagToken['value'] = tagElementName + '\': \'' + xsltAttsWithNameErrors.join('\', ');
										problemTokens.push(startTagToken);
									}
								}

								if (tagElementName === 'xsl:function' && startTagToken) {
									functionContent = { token: startTagToken, name: tagIdentifierName, hasContent: isAbstract(startTagToken) };
									if (xmlCharType === XMLCharState.rSelfCt || xmlCharType === XMLCharState.rSelfCtNoAtt) {
										XsltTokenDiagnostics.checkFunctionContent(functionContent, problemTokens);
										functionContent = null;
									}
								} else if (functionContent && elementStack.length > 0 && elementStack[elementStack.length - 1].symbolName === 'xsl:function' && tagElementName !== 'xsl:param' && tagElementName !== 'xsl:note') {
									functionContent.hasContent = true;
								}
								const enclosingMode = elementStack.length > 0 && elementStack[elementStack.length - 1].symbolName === 'xsl:mode' ? elementStack[elementStack.length - 1] : undefined;
								if (startTagToken && !problem && !startTagToken.error && enclosingMode && tagElementName === 'xsl:template' && XsltTokenDiagnostics.isXPath40(docType)) {
									// XSLT 4.0 enclosed mode: a template rule within xsl:mode has a match but no mode or name, and the mode must be named
									const disallowedAttribute = ['mode', 'name'].find((attName) => startTagAttributeNames.includes(attName));
									if (disallowedAttribute) {
										startTagToken.error = ErrorType.EnclosedTemplateAttribute;
										startTagToken.value = disallowedAttribute;
										problemTokens.push(startTagToken);
									} else if (!startTagAttributeNames.includes('match')) {
										startTagToken.error = ErrorType.EnclosedTemplateMatch;
										problemTokens.push(startTagToken);
									}
									const modeToken = enclosingMode.identifierToken;
									if (enclosingMode.symbolID === '' && modeToken && !modeToken.error) {
										modeToken.error = ErrorType.EnclosedModeName;
										problemTokens.push(modeToken);
									}
								}

								if (XsltTokenDiagnostics.isXPath40(docType) || hasItemTypes) {
									// XPath 4.0 record types: check a map constructor against the declared record type
									const parentName = elementStack.length > 0 ? elementStack[elementStack.length - 1].symbolName : '';
									let asText = tagAsRange ? XsltTokenDiagnostics.textForTokenRange(document, allTokens, tagAsRange) : undefined;
									// the offset of an inline record type, for the offsets of its fields
									const asOffset = tagAsRange ? document.offsetAt(new vscode.Position(allTokens[tagAsRange[0]].line, allTokens[tagAsRange[0]].startCharacter)) : undefined;
									if (tagElementName === 'xsl:item-type' && tagAsRange && tagIdentifierName !== '') {
										// the tokens of the 'as', e.g. for the enumeration values it declares
										const first = allTokens[tagAsRange[0]];
										const last = allTokens[tagAsRange[1]];
										RecordTypes.itemTypeAsRanges.push({ name: tagIdentifierName, start: { line: first.line, character: first.startCharacter }, end: { line: last.line, character: last.startCharacter + last.length } });
									}
									if (!asText && tagElementName === 'xsl:with-param' && startTagToken && (parentName === 'xsl:call-template' || parentName === 'xsl:next-iteration')) {
										// the type of the parameter it sets: of the called template, or the enclosing xsl:iterate
										const text = document.getText();
										const tagStart = document.offsetAt(new vscode.Position(startTagToken.line, startTagToken.startCharacter)) - 1;
										const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text), tagStart).concat([{ name: tagElementName, offset: tagStart }]);
										const allGlobals = globalInstructionData.concat(importedInstructionData);
										asText = RecordTypes.withParamType(text, ancestors, ancestors.length - 1, (template, param) =>
											XsltTokenDiagnostics.parameterType(allGlobals, GlobalInstructionType.Template, template, undefined, -1, param));
									}
									const record = asText && ['xsl:variable', 'xsl:param', 'xsl:with-param', 'xsl:function'].includes(tagElementName) ? RecordTypes.resolve(asText, itemTypeDeclarations, 0, tagAsRange ? asOffset : undefined) : undefined;
									if (tagElementName === 'xsl:function') {
										functionResult = { record, select: null };
									} else if (functionResult && parentName === 'xsl:function' && tagElementName !== 'xsl:param') {
										// the function result is the last instruction, if it's an xsl:sequence
										functionResult.select = tagElementName === 'xsl:sequence' ? tagSelectRange : null;
									}
									if (record && tagSelectRange && tagElementName !== 'xsl:function') {
										RecordTypes.checkMapConstructor(allTokens.slice(tagSelectRange[0], tagSelectRange[1] + 1), record, itemTypeDeclarations, problemTokens);
									}
									// XPath 4.0 enumeration types: a string literal must be one of the values, e.g. as="enum('a', 'b')" select="'a'"
									const enumValues = asText && tagSelectRange && ['xsl:variable', 'xsl:param', 'xsl:with-param'].includes(tagElementName) ? RecordTypes.resolveEnum(asText, itemTypeDeclarations) : undefined;
									if (enumValues) {
										RecordTypes.checkEnumValue(allTokens.slice(tagSelectRange![0], tagSelectRange![1] + 1), enumValues, asText!, problemTokens);
									}
									if (record && variableData) {
										variableData.recordType = record;
									} else if (asText && variableData && ['xsl:variable', 'xsl:param', 'xsl:with-param'].includes(tagElementName)) {
										// a JNode for a record, e.g. as="jnode(*, point)" select="jtree(...)"
										const jnodeRecord = RecordTypes.resolveJNode(asText, itemTypeDeclarations);
										if (jnodeRecord) {
											variableData.recordType = jnodeRecord;
											variableData.isJNode = true;
										}
									}
								}
								if (xmlCharType === XMLCharState.rStNoAtt || xmlCharType === XMLCharState.rSt) {
									// on a start tag
									if (tagElementName === 'xsl:accumulator') {
										inScopeVariablesList.push({ token: token, name: 'value' });
									} else if (tagElementName === 'xsl:catch') {
										XsltTokenDiagnostics.xsltCatchVariables.forEach((catchVar) => {
											inScopeVariablesList.push({ token: token, name: catchVar });
										});
									}
									// if top-level element add global variables - these include following variables also:
									let newVariablesList = elementStack.length === 0 ? globalVariableData : inScopeVariablesList;
									// a simplified stylesheet, a literal result element with xsl:version, e.g. <html xsl:version="3.0">:
									// its content is a sequence constructor, as for xsl:if
									const isSimplifiedStylesheet = attrValType === ValidationType.XMLAttribute && elementStack.length === 0 && tagVersion !== undefined &&
										(docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40);
									const stackElementChildren = isSchematron || docType === DocumentTypes.DCP ?
										tagElementChildren :
										// XSpec: an element of user content, e.g. in x:context, may only have x:text from XSpec
										docType === DocumentTypes.XSPEC ? (attrValType === ValidationType.XMLAttribute ? ['x:text'] : tagElementChildren) :
										isSimplifiedStylesheet ? XsltTokenDiagnostics.getExpectedElementNames('xsl:if', schemaQuery, elementStack)[0] :
										attrValType === ValidationType.XMLAttribute && elementStack.length > 0 ?
											elementStack[elementStack.length - 1].expectedChildElements :
											tagElementChildren;
									//let newVariablesList = inScopeVariablesList;

									const childSymbols: vscode.DocumentSymbol[] = XsltTokenDiagnostics.initChildrenSymbols(tagAttributeSymbols);

									if (variableData !== null) {
										if (elementStack.length > globalDepth && !isAbstractParam(tagElementName) && !isInstanceParam(tagElementName)) {
											xsltVariableDeclarations.push(variableData.token);
										}
										if (startTagToken) {
											// if a top-level element, use global variables instad of inScopeVariablesList;
											if (tagElementName === 'xsl:function') insideGlobalFunction = true;
											elementStack.push({
												namespacePrefixes: inheritedPrefixesCopy, currentVariable: variableData, variables: newVariablesList,
												symbolName: tagElementName, symbolID: tagIdentifierName, identifierToken: startTagToken, childSymbols: childSymbols, expectedChildElements: stackElementChildren,
												version: effectiveVersion, xpathDefaultNamespace, isIgnored
											});
										}
									} else if (startTagToken) {
										if (tagElementName === 'xsl:function') insideGlobalFunction = true;
										elementStack.push({ namespacePrefixes: inheritedPrefixesCopy, variables: newVariablesList, symbolName: tagElementName, symbolID: tagIdentifierName, identifierToken: startTagToken, childSymbols: childSymbols, expectedChildElements: stackElementChildren, version: effectiveVersion, xpathDefaultNamespace, isIgnored });
									}
									inScopeVariablesList = [];
									newVariablesList = [];
									tagType = TagType.NonStart;

								} else {
									// self-closed tag: xmlns declarations on this are no longer in scope
									inheritedPrefixes = inheritedPrefixesCopy;
									if (variableData !== null) {
										if (elementStack.length > globalDepth) {
											if (docType === DocumentTypes.DCP) {
												importedGlobalVarNames.push(variableData.name);
												globalVariableData.push(variableData);
											} else {
												inScopeVariablesList.push(variableData);
											}
											if (!isAbstractParam(tagElementName) && !isInstanceParam(tagElementName)) {
												xsltVariableDeclarations.push(variableData.token);
											}
										} else {
											inScopeVariablesList = [];
										}
									}
									if (startTagToken) {
										let symbol = XsltTokenDiagnostics.createSymbolFromElementTokens(symbolName(tagElementName), tagIdentifierName, startTagToken, token);
										if (symbol !== null) {
											const childSymbols: vscode.DocumentSymbol[] = XsltTokenDiagnostics.initChildrenSymbols(tagAttributeSymbols);
											symbol.children = childSymbols;
											if (elementStack.length > 0) {
												if (insideGlobalFunction) {
													XsltTokenDiagnostics.addProblemIfMissingContextSC(true, tagElementName, tagAttributeSymbols, elementStack, xpathStack, startTagToken, problemTokens);
													XsltTokenDiagnostics.addCallTemplateProbIfMissingContext(true, startTagToken, tagElementName, elementStack, xpathStack, problemTokens);
												}
												elementStack[elementStack.length - 1].childSymbols.push(symbol);
											} else {
												topLevelSymbols.push(symbol);
											}
										}
									}
								}

								break;
							case XMLCharState.rCt:
								// end of an element close-tag: it closes the nearest open element with its name - the elements
								// still open within that element aren't closed, so they're reported, then closed here too.
								// Without an open element of that name, only the close tag is reported: no open element is
								// closed, so the errors don't cascade to its ancestors
								let matchIndex = elementStack.length - 1;
								while (matchIndex > -1 && elementStack[matchIndex].symbolName !== tagElementName) {
									matchIndex--;
								}
								if (matchIndex > -1) {
									while (elementStack.length > matchIndex + 1) {
										const unclosedData = elementStack.pop()!;
										addUnclosedElementProblem(unclosedData);
										closeElement(unclosedData, token);
									}
									closeElement(elementStack.pop()!, token);
								} else {
									let errToken = (prevToken) ? prevToken : token;
									errToken['error'] = ErrorType.ElementNestingX;
									errToken['value'] = tagElementName;
									problemTokens.push(errToken);
								}
								break;
							case XMLCharState.rPi:
								isXMLDeclaration = false;
								break;
							case XMLCharState.lCdataEnd:
								isWithinCDATA = true;
								// the text of a CDATA section, between its markers, has no tokens of its own
								cdataStart = token;
								break;
							case XMLCharState.rCdataEnd:
								isWithinCDATA = false;
								if (functionContent && !functionContent.hasContent && cdataStart && elementStack.length > 0 && elementStack[elementStack.length - 1].symbolName === 'xsl:function' &&
									document.getText(new vscode.Range(cdataStart.line, cdataStart.startCharacter + cdataStart.length, token.line, token.startCharacter)).trim().length !== 0) {
									functionContent.hasContent = true;
								}
								cdataStart = null;
								break;
						}
						break;

					case XSLTokenLevelState.attributeName:
					case XSLTokenLevelState.xmlnsName:
						rootXmlnsName = null;
						innerXmlnsName = null;
						const writtenAttName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
						let attNameText = XsltTokenDiagnostics.xsltAttributeName(writtenAttName, document);
						// on a literal result element, e.g. <axsl:item-type as="{$type}"/> with xsl:namespace-alias, 'as' is an AVT
						withinTypeDeclarationAttr = attNameText === 'as' && (tagType !== TagType.XMLstart || isSchematron);
						currentAttName = attNameText;
						currentWrittenAttName = writtenAttName;
						let problemReported = false;
						if (prevToken) {
							if (token.line === prevToken.line && token.startCharacter - (prevToken.startCharacter + prevToken.length) === 0) {
								problemReported = true;
								token['error'] = ErrorType.XMLAttNameSyntax;
								token['value'] = attNameText;
								problemTokens.push(token);
							}
						}
						if (!problemReported && token.charType === XMLCharState.syntaxError && prevToken && !prevToken.error) {
							problemReported = true;
							prevToken['error'] = ErrorType.XMLAttEqualExpected;
							prevToken['value'] = XsltTokenDiagnostics.getTextForToken(prevToken.line, prevToken, document);
							problemTokens.push(prevToken);
						}
						if (!problemReported) {
							if (xmlTokenType === XSLTokenLevelState.xmlnsName) {
								if (tagXmlnsNames.indexOf(attNameText) > -1) {
									token['error'] = ErrorType.XMLDupllicateAtt;
									token['value'] = attNameText;
									problemTokens.push(token);
								}
								tagXmlnsNames.push(attNameText);
								if (attNameText.length > 6) {
									let prefix = attNameText.substring(6);
									if (inheritedPrefixes.indexOf(prefix) < 0) {
										// in case xmlns comes after an attribute using the prefix in the same element, e.g. select="$S:v"
										// xmlns:S="…" - remove the problems for it: in the start tag, for a name with the prefix, e.g. S:v,
										// @S:v, $S:v, the function S:f#1 or the type S:t, e.g. as="xs:integer*"
										const usesPrefix = (p: BaseToken) => (p.error === ErrorType.XPathPrefix || p.error === ErrorType.XSLTPrefix || p.error === ErrorType.XPathFunctionNamespace || p.error === ErrorType.XPathTypeName) &&
											new RegExp(`^[@$#~]?${prefix.replace(/[.-]/g, '\\$&')}:`).test(p.value);
										const inStartTag = (p: BaseToken) => p.tagElementId === tagElementId || (!!startTagToken &&
											(p.line > startTagToken.line || (p.line === startTagToken.line && p.startCharacter >= startTagToken.startCharacter)));
										problemTokens = problemTokens.filter(p => !(usesPrefix(p) && inStartTag(p)));
										inheritedPrefixes.push(prefix);
									}
									if (prefix === 'ixsl') {
										if (schemaQuery) {
											schemaQuery.useIxsl = true;
										}
										if (xsltSchemaQuery) {
											xsltSchemaQuery.useIxsl = true;
										}
									}
								}
								if (onRootStartTag) {
									rootXmlnsName = attNameText;
								} else {
									innerXmlnsName = attNameText;
								}
							} else {
								if (tagAttributeNames.indexOf(attNameText) > -1) {
									token['error'] = ErrorType.XMLDupllicateAtt;
									token['value'] = attNameText;
									problemTokens.push(token);
								}
								tagAttributeSymbols.push(XsltTokenDiagnostics.createSymbolForAttribute(token, attNameText));
								// evaluated with a focus of its own: a grouping attribute, or a pattern, e.g. xsl:number's count="*"
								isGroupingAttribute = attNameText === 'group-by' || attNameText === 'group-adjacent' || attNameText === 'group-starting-with' || attNameText === 'group-ending-with' ||
									!!XsltTokenDiagnostics.patternAttributes.get(tagElementName)?.includes(attNameText);
								tagAttributeNames.push(attNameText);
								tagWrittenAttributeNames.push(writtenAttName);
							}
						}
						if (tagType === TagType.XSLTvar) {
							attType = attNameText === XsltTokenDiagnostics.xslNameAtt ? AttributeType.Variable : AttributeType.None;
						} else if (tagType === TagType.XSLTstart && tagElementName === 'xsl:record') {
							// XSLT 4.0: an attribute in no namespace is a record field, e.g. name="'Ann'" - the standard attributes
							// are in the XSLT namespace
							attType = attNameText === XsltTokenDiagnostics.xslExcludePrefixes ? AttributeType.ExcludeResultPrefixes : AttributeType.None;
						} else if (tagType === TagType.XSLTstart) {
							if (docType === DocumentTypes.DCP && (attNameText === 'parameterRef' || attNameText === 'if' || attNameText === 'unless')) {
								attType = AttributeType.VariableRef;
							} else if (attNameText === XsltTokenDiagnostics.xslNameAtt && !(docType === DocumentTypes.SCH && !tagElementName.startsWith('xsl:'))) {
								// not Schematron's - e.g. Schematron 1.5's pattern name, a title
								attType = AttributeType.InstructionName;
							} else if (attNameText === XsltTokenDiagnostics.xslModeAtt) {
								attType = AttributeType.InstructionMode;
							} else if (attNameText === XsltTokenDiagnostics.useAttSet) {
								attType = AttributeType.UseAttributeSets;
							} else if (attNameText === 'use-accumulators') {
								attType = AttributeType.UseAccumulators;
							} else if (attNameText === 'use-character-maps') {
								attType = AttributeType.UseCharacterMaps;
							} else if (attNameText === XsltTokenDiagnostics.excludePrefixes || attNameText === XsltTokenDiagnostics.xslExcludePrefixes) {
								attType = AttributeType.ExcludeResultPrefixes;
							} else {
								attType = AttributeType.None;
							}
						} else if (attNameText === XsltTokenDiagnostics.xslUseAttSet) {
							attType = AttributeType.UseAttributeSets;
						} else {
							// e.g. a literal result element's xmlns="http://a/b" - not the type of an earlier element's attribute
							attType = AttributeType.None;
						}
						break;
					case XSLTokenLevelState.attributeValue:
						let fullVariableName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
						if (tagAttributeSymbols.length > 0) {
							const symbolClone = { ...tagAttributeSymbols[tagAttributeSymbols.length - 1] };
							const extendedRange = symbolClone.range.with({ end: new vscode.Position(token.line, token.startCharacter + token.length) });
							symbolClone.range = extendedRange;
							tagAttributeSymbols[tagAttributeSymbols.length - 1] = symbolClone;
							if (fullVariableName.length !== 1) {
								tagAttributeSymbols[tagAttributeSymbols.length - 1].detail = fullVariableName;
							} else {
								tagAttributeSymbols[tagAttributeSymbols.length - 1].kind = vscode.SymbolKind.Event;
							}
						}
						const isContinuation = openAttributeQuote !== undefined && token.line > openAttributeLine && token.startCharacter === 0;
						const valueQuote = isContinuation ? openAttributeQuote! : fullVariableName.charAt(0);
						const valueStart = isContinuation ? 0 : 1;
						const isLastPart = fullVariableName.length > valueStart && fullVariableName.endsWith(valueQuote);
						let variableName = fullVariableName.substring(valueStart, isLastPart ? fullVariableName.length - 1 : fullVariableName.length);
						openAttributeQuote = isLastPart ? undefined : valueQuote;
						openAttributeLine = token.line;
						// a single name, e.g. a mode or template name, may have whitespace around it, or be on a line of its
						// own within the value: it's checked at the value's last part, as the value's text trimmed - with a
						// problem reported on the line with the name
						const isSingleName = attType === AttributeType.Variable || attType === AttributeType.VariableRef ||
							attType === AttributeType.InstructionName || attType === AttributeType.InstructionMode;
						if (isSingleName && !isLastPart) {
							pendingNameText = (isContinuation ? pendingNameText : '') + variableName;
							if (!isContinuation || variableName.trim() !== '') {
								pendingNameToken = token;
							}
							break;
						}
						if (onRootStartTag && currentAttName === 'version' && isLastPart) {
							isBackwardsCompatible = Number(variableName.trim()) < 2;
						}
						if (isLastPart && ((currentAttName === 'version' && tagElementName.startsWith('xsl:')) || currentAttName === 'xsl:version') && !isNaN(Number(variableName.trim()))) {
							tagVersion = Number(variableName.trim());
						}
						if (isLastPart && ((currentAttName === 'xpath-default-namespace' && tagElementName.startsWith('xsl:')) || currentAttName === 'xsl:xpath-default-namespace')) {
							tagXPathDefaultNamespace = variableName.trim();
						}
						let valueToken = token;
						if (isSingleName && isContinuation) {
							valueToken = variableName.trim() === '' && pendingNameToken ? pendingNameToken : token;
							variableName = pendingNameText + variableName;
						}
						if (isSingleName) {
							variableName = variableName.trim();
						}
						// a list's names, e.g. of use-accumulators, are found within the token, which starts with the value's
						// quote except on a later line
						const namesToken = isContinuation ? { ...valueToken, startCharacter: valueToken.startCharacter - 1 } : valueToken;
						let hasProblem = false;
						if (rootXmlnsName !== null) {
							let prefix = rootXmlnsName.length === 5 ? '' : rootXmlnsName.substr(6);
							rootXmlnsBindings.push([prefix, variableName]);
						} else if (innerXmlnsName !== null && innerXmlnsName.length > 6 && !fixedNamespaces) {
							// a known namespace, e.g. for xs:float('INF') - not scoped to the element: whether the prefix is declared
							// where it's used is checked separately
							const xsltType = FunctionData.namespaceType(variableName);
							if (xsltType !== undefined) {
								xsltPrefixesToURIs.set(innerXmlnsName.substring(6), xsltType);
							}
						}
						switch (attType) {
							case AttributeType.Variable:
								tagIdentifierName = variableName;
								if (elementStack.length > 2) {
									let parentElemmentName = elementStack[elementStack.length - 1].symbolName;
									if (parentElemmentName === 'xsl:iterate') {
										currentXSLTIterateParams[currentXSLTIterateParams.length - 1].push(variableName);
									}
								}
								variableData = { token: valueToken, name: variableName };
								break;
							case AttributeType.VariableRef:
								let unResolvedToken = XsltTokenDiagnostics.resolveXPathVariableReference('', document, importedGlobalVarNames, valueToken, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList,
									xpathStack, inScopeVariablesList, elementStack);
								if (unResolvedToken !== null) {
									unresolvedXsltVariableReferences.push(unResolvedToken);
								}
								break;
							case AttributeType.InstructionName:
								tagIdentifierName = variableName;
								break;
							case AttributeType.InstructionMode:
								if (tagIdentifierName === '') {
									tagIdentifierName = variableName;
								}
								break;
							case AttributeType.ExcludeResultPrefixes:
								let excludePrefixes = variableName.split(/\s+/).filter((prefix) => prefix.length > 0);
								// on more than one line: the prefixes on each line, with that line's token
								const earlierPrefixes = isContinuation && tagExcludeResultPrefixes ? tagExcludeResultPrefixes : { token: valueToken, prefixes: [] as string[], prefixTokens: [] as BaseToken[] };
								tagExcludeResultPrefixes = { token: earlierPrefixes.token, prefixes: earlierPrefixes.prefixes.concat(excludePrefixes),
									prefixTokens: earlierPrefixes.prefixTokens.concat(excludePrefixes.map(() => valueToken)) };
								break;
							case AttributeType.None:
								// the attribute this value is for - not the last in tagAttributeNames, which has no namespace declarations
								const tagAttributeName = currentAttName !== '' ? currentAttName : undefined;
								if (docType === DocumentTypes.XSPEC && tagType === TagType.XSLTstart && isLastPart && ['label', 'function', 'template'].includes(currentAttName)) {
									// in the outline, e.g. x:scenario › the label, or x:call › the function called - and for an
									// x:param in the x:call, the template whose parameter it is
									tagIdentifierName = variableName.trim();
									const callStart = document.offsetAt(new vscode.Position(valueToken.line, valueToken.startCharacter));
									// the whole value - a name on more than one line, or with character references, e.g. &#x20;, isn't checked
									const calledName = RecordTypes.attributeOfElementAt(documentText, callStart, currentWrittenAttName)?.trim() ?? '';
									// call-as="variable", here or inherited from an outer x:call: the function is the value of a variable
									// declared in the file or the stylesheet, not a function declared - an EQName isn't compared with the names declared
									const isChecked = tagElementName === 'x:call' && !!xspecScope?.testsStylesheet && !calledName.includes('&') && !calledName.startsWith('Q{') &&
										RecordTypes.attributeOfElementAt(documentText, callStart, 'call-as')?.trim() !== 'variable' && !xspecScope.declared.has(calledName) &&
										!importedGlobalVarNames.includes(calledName);
									if (isChecked) {
										const packagePublic = xspecScope.isExternal ? xspecScope.packagePublic : undefined;
										if (packagePublic && !packagePublic.has(`${currentAttName} ${ModulePrefixes.expandedName(calledName, new Map(rootXmlnsBindings))}`)) {
											// a package, run externally: only its public components can be called (XTDE0041)
											valueToken['error'] = ErrorType.XSpecNotPublic;
											valueToken.value = `${currentAttName}\u001f${calledName}\u001f${xspecScope.packageName}`;
										} else if (currentAttName === 'template' && !namedTemplates.get(calledName)) {
											valueToken['error'] = ErrorType.TemplateNameUnresolved;
											valueToken.value = calledName;
										} else if (currentAttName === 'function' && !XsltTokenDiagnostics.isXSpecFunctionDeclared(calledName, checkedGlobalFnNames.concat(xspecExternalFnNames), xsltPrefixesToURIs, xspecLibraryPrefixes)) {
											valueToken['error'] = ErrorType.XSpecFunctionUnresolved;
											valueToken.value = calledName;
										}
									}
								}
								let isAVTbracket = valueToken.length === 2 && (fullVariableName.charAt(1) === '{' || fullVariableName.charAt(0) === '}');
								if (!isAVTbracket && schemaQuery && tagAttributeName && variableName.indexOf('{') === -1) {
									const expectedValues = schemaQuery.getExpected(tagElementName, tagAttributeName);
									const expectedSimpleType = schemaQuery.lastEnumSimpleType;
									if (expectedValues.attributeValues && expectedValues.attributeValues.length > 0 && !schemaQuery.isOpenType(expectedSimpleType)) {
										if (SimpleTypeNames.nametests === expectedSimpleType) {
											// a list of names: each part of the value, so that a problem is reported on its line
											const invalidNames = expectedValues.attributeValues.some(arr => arr[0] === variableName) ? [] : XsltTokenDiagnostics.findInvalidNames(variableName, docType, xpathPrefixes());
											if (invalidNames.length > 0) {
												const quotedNames = invalidNames.map((uName) => '\'' + uName + '\'');
												valueToken['error'] = ErrorType.XMLNameList;
												valueToken.value = tagAttributeName + ' ' + quotedNames.join(',');
											}
										} else if (isLastPart) {
											// one of the values: a value on more than one line, or with character references, is in parts - it's
											// checked once, at its last part, as the whole value's text, e.g. ' xml ' for "&#x20;xml&#x20;" - and
											// leading and trailing whitespace is allowed, e.g. disable-output-escaping=" no ", as Saxon allows it
											const wholeValue = RecordTypes.attributeOfElementAt(documentText, document.offsetAt(new vscode.Position(valueToken.line, valueToken.startCharacter)), currentWrittenAttName);
											const trimmedValue = wholeValue?.trim();
											const isExpected = trimmedValue === undefined || trimmedValue.includes('{') || expectedValues.attributeValues.some(arr => arr[0] === trimmedValue);
											const isHashedExpected = expectedValues.attributeValues[0][0].charAt(0) === '#';
											// e.g. a mode name, where #default etc. are also allowed
											const ignoreHashNoMatch = isHashedExpected && trimmedValue?.charAt(0) !== '#';
											if (!isExpected && !ignoreHashNoMatch) {
												valueToken['error'] = ErrorType.XMLAttributeValueUnexpected;
												const expectedNames = expectedValues.attributeValues.map(arr => arr[0]);
												valueToken.value = trimmedValue + '!' + tagAttributeName + '!' + expectedNames.join(', ');
											}
										}
									}
								}
								if (!isContinuation && prevToken && prevToken.length === 1 && prevToken.tokenType === XsltTokenDiagnostics.xsltStartTokenNumber + XSLTokenLevelState.attributeValue) {
									valueToken['error'] = ErrorType.XPathEmpty;
								}
								break;
						}
						// an empty value, e.g. href="" - for an attribute where Saxon reports it as a static error. Not an AVT's
						// part, e.g. the "{ of terminate="{$t}"
						const isEmptyValue = !isContinuation && (fullVariableName === '""' || fullVariableName === '\'\'');
						if (!valueToken.error && isEmptyValue && tagType === TagType.XSLTstart &&
							(docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) && XsltTokenDiagnostics.emptyValueProblem(tagElementName, currentAttName)) {
							valueToken['error'] = ErrorType.XSLTAttributeEmpty;
							valueToken.value = `${tagElementName}!${currentAttName}`;
						}

						if (valueToken.error) {
							problemTokens.push(valueToken);
							hasProblem = true;
						}
						if (!hasProblem && attType === AttributeType.UseAttributeSets) {
							// each name must be a declared attribute set
							XslLexer.tokensInsideToken(namesToken, variableName).forEach((nameToken) => {
								if (!globalAttributeSetNames.includes(nameToken.value) && XsltTokenDiagnostics.xsltAttributeName(nameToken.value, document) !== 'xsl:original' &&
									!isDeclaredByNamespace([GlobalInstructionType.AttributeSet], nameToken.value, nameToken)) {
									problemTokens.push({ ...nameToken, tokenType: valueToken.tokenType, error: ErrorType.AttributeSetUnresolved });
								}
							});
						}
						if (!hasProblem && attType === AttributeType.UseAccumulators) {
							// each name must be a declared accumulator (XTSE3300)
							XslLexer.tokensInsideToken(namesToken, variableName).forEach((nameToken) => {
								if (nameToken.value !== '#all' && !globalAccumulatorNames.includes(nameToken.value) && !isDeclaredByNamespace([GlobalInstructionType.Accumulator], nameToken.value, nameToken)) {
									problemTokens.push({ ...nameToken, tokenType: valueToken.tokenType, error: ErrorType.AccumulatorNameUnresolved });
								}
							});
						}
						if (!hasProblem && attType === AttributeType.UseCharacterMaps) {
							// each name must be a declared character map (XTSE1590)
							XslLexer.tokensInsideToken(namesToken, variableName).forEach((nameToken) => {
								if (!globalCharacterMapNames.includes(nameToken.value) && !isDeclaredByNamespace([GlobalInstructionType.CharacterMap], nameToken.value, nameToken)) {
									problemTokens.push({ ...nameToken, tokenType: valueToken.tokenType, error: ErrorType.CharacterMapNameUnresolved });
								}
							});
						}
						if (!hasProblem && attType === AttributeType.InstructionName && tagElementName === 'xsl:call-template') {
							if (!namedTemplates.get(variableName) && !(XsltTokenDiagnostics.xsltAttributeName(variableName, document) === 'xsl:original' && XsltTokenDiagnostics.isInOverride(elementStack)) &&
								!isDeclaredByNamespace([GlobalInstructionType.Template], variableName, valueToken)) {
								valueToken['error'] = ErrorType.TemplateNameUnresolved;
								valueToken.value = variableName;
								problemTokens.push(valueToken);
								hasProblem = true;
							}
						}
						if (!hasProblem && attType === AttributeType.InstructionName && tagElementName === 'xsl:function') {
							// a function in no namespace, e.g. name="area" or name="Q{}area" - an XSLT 4.0 extension in
							// Saxon 13 (PE or EE) - otherwise its name must have a prefix
							const localName = variableName.startsWith('Q{}') ? variableName.substring(3) : variableName;
							if (!localName.includes(':') && !localName.startsWith('Q{')) {
								const reason = !XsltTokenDiagnostics.isXPath40(docType) ? 'XSLT 4.0' : XsltTokenDiagnostics.isSaxonHEConfigured() ? 'Saxon-HE' : undefined;
								if (reason) {
									valueToken['error'] = ErrorType.XSLTFunctionNamePrefix;
									valueToken.value = variableName + RecordTypes.valueSeparator + reason;
									problemTokens.push(valueToken);
									hasProblem = true;
								}
							}
						}
						// XSpec: the mode of the stylesheet under test whose template rules x:context applies
						const isXSpecContextMode = tagElementName === 'x:context' && !!xspecScope?.testsStylesheet && !variableName.trim().startsWith('Q{') &&
							!RecordTypes.attributeOfElementAt(documentText, document.offsetAt(new vscode.Position(valueToken.line, valueToken.startCharacter)), currentWrittenAttName)?.includes('&');
						// Schematron: not XSLT in a message, e.g. sch:diagnostic, which SchXslt2 copies into the report without
						// running it - reported as such (see SchXslt2Checks), e.g. in a schema written for the ISO skeleton, whose
						// templates have the mode
						const isInSchMessage = isSchematron && elementStack.some((e) => e.symbolName.startsWith('sch:') && SchXslt2Checks.messages.includes(e.symbolName.substring(4)));
						if (!hasProblem && !isInSchMessage && attType === AttributeType.InstructionMode && (tagElementName === 'xsl:apply-templates' || isXSpecContextMode)) {
							if (globalModes.indexOf(variableName) < 0 && !isDeclaredByNamespace([GlobalInstructionType.ModeInstruction, GlobalInstructionType.ModeTemplate], variableName, valueToken)) {
								valueToken['error'] = ErrorType.TemplateModeUnresolved;
								valueToken.value = variableName;
								problemTokens.push(valueToken);
								hasProblem = true;
							}
						}
						// XSpec: a parameter of the template that x:call calls
						const isXSpecCallParam = tagElementName === 'x:param' && elementStack[elementStack.length - 1]?.symbolName === 'x:call' && !!xspecScope?.testsStylesheet;
						if (!hasProblem && attType === AttributeType.InstructionName && elementStack.length > 0 && (tagElementName === 'xsl:with-param' || isXSpecCallParam)) {
							let callTemplateName = elementStack[elementStack.length - 1].symbolID;
							let templateParams = namedTemplates.get(callTemplateName);
							if (templateParams) {
								if (templateParams?.indexOf(variableName) < 0 && !isTemplateParamByNamespace(callTemplateName, variableName, valueToken)) {
									valueToken['error'] = ErrorType.MissingTemplateParam;
									valueToken.value = `${callTemplateName}#${variableName}`;
									pendingTemplateParamErrors.push(valueToken);
								}
							} else if (currentXSLTIterateParams.length > 0 && elementStack.length > 2 && elementStack[elementStack.length - 1].symbolName === 'xsl:next-iteration') {
								const params = currentXSLTIterateParams[currentXSLTIterateParams.length - 1];
								if (params.indexOf(variableName) < 0) {
									valueToken['error'] = ErrorType.IterateParamInvalid;
									valueToken.value = variableName;
									problemTokens.push(valueToken);
									hasProblem = true;
								}
							}
						}

						// the name of a package is a URI, e.g. urn:simple or http://example.com/pkg, not a QName
						// - and in a DCP file, only a parameter's name is a name: e.g. a feature's is a URI, a resource's a path
						const isPackageName = attType === AttributeType.InstructionName && (tagElementName === 'xsl:package' || tagElementName === 'xsl:use-package' ||
							(docType === DocumentTypes.DCP && !languageConfig.variableElementNames.includes(tagElementName)));
						if (!hasProblem && !isPackageName && (attType === AttributeType.Variable || attType === AttributeType.InstructionName)) {
							if (!fullVariableName.includes('{')) {
								let vType = tagElementName.endsWith(':attribute') ? ValidationType.XMLAttribute : ValidationType.PrefixedName;
								const nameToTest = tagElementName === "xsl:namespace" && variableName === '' ? 'empty' : variableName;
								let validateResult = XsltTokenDiagnostics.validateName(nameToTest, vType, docType, xpathPrefixes());
								// xsl:element or xsl:attribute with a namespace attribute: the name's prefix needn't be declared, e.g.
								// name="q:foo" namespace="http://example.com/" - the namespace attribute may come after the name
								if (validateResult === NameValidationError.NamespaceError && (tagElementName === 'xsl:element' || tagElementName === 'xsl:attribute') &&
									RecordTypes.attributeOfElementAt(documentText, document.offsetAt(new vscode.Position(valueToken.line, valueToken.startCharacter)), 'namespace') !== undefined) {
									validateResult = NameValidationError.None;
								}
								if (validateResult !== NameValidationError.None) {
									valueToken['error'] = validateResult === NameValidationError.NameError ? ErrorType.XSLTName : ErrorType.XSLTPrefix;
									valueToken['value'] = variableName;
									valueToken.tagElementId = tagElementId;
									problemTokens.push(valueToken);
								}
							}
						}
						// the list attributes stay so for the rest of a value on more than one line
						if (isLastPart || !(attType === AttributeType.ExcludeResultPrefixes || attType === AttributeType.UseAccumulators || attType === AttributeType.UseAttributeSets ||
							attType === AttributeType.UseCharacterMaps)) {
							attType = AttributeType.None;
						}
						break;
					case XSLTokenLevelState.processingInstrName:
						let piName = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
						let validPiName = true;
						if (piName.toLowerCase() === 'xml') {
							if (lineNumber !== 0) {
								validPiName = false;
							} else {
								isXMLDeclaration = true;
							}
						} else {
							let validateResult = XsltTokenDiagnostics.validateName(piName, ValidationType.Name, docType, inheritedPrefixes);
							validPiName = validateResult === NameValidationError.None;
						}
						if (!validPiName) {
							token['error'] = ErrorType.ProcessingInstructionName;
							token['value'] = piName;
							problemTokens.push(token);
						}
						break;
					case XSLTokenLevelState.entityRef:
						if (token.error) {
							problemTokens.push(token);
						} else {
							const { error, entityName } = XsltTokenDiagnostics.validateEntityRef(XsltTokenDiagnostics.getTextForToken(lineNumber, token, document),
								dtdEnded, inheritedPrefixes, doctypeEntities.declared, isXML11);
							if (error !== undefined) {
								token['error'] = error;
								token['value'] = entityName;
								problemTokens.push(token);
							}
						}
						break;
					case XSLTokenLevelState.xmlComment:
						XsltTokenDiagnostics.checkCommentHyphens(lineNumber, token, document, problemTokens);
						break;
					case XSLTokenLevelState.processingInstrValue:
						if (isXMLDeclaration) {
							XsltTokenDiagnostics.validateXMLDeclaration(lineNumber, token, document, problemTokens);
						}
						break;
					case XSLTokenLevelState.dtdEnd:
						if (dtdEnded) {
							let endDtd = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
							token['error'] = ErrorType.DTD;
							token['value'] = endDtd;
							problemTokens.push(token);
						}
						dtdEnded = true;
						break;
					case XSLTokenLevelState.dtd:
						if (onRootStartTag && !dtdEnded) {
							dtdStarted = true;
						} else {
							let dtdValue = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
							token['error'] = ErrorType.DTD;
							token['value'] = dtdValue;
							problemTokens.push(token);
						}
						break;
				}
				if (index === lastTokenIndex) {
					if (onRootStartTag) {
						let errorToken = Object.assign({}, token);
						errorToken['error'] = ErrorType.XMLRootMissing;
						problemTokens.push(errorToken);
					}
				}

			} else {
				withinTypeDeclarationAttr = testingAsAttribute ? true : withinTypeDeclarationAttr;
				if (isWithinCDATA && !!prevToken) {
					// reset prevToken if this token is preceded by a '{' char that is not in a token
					try {
						const startPos = new vscode.Position(prevToken.line, prevToken.startCharacter + prevToken.length);
						const endPos = new vscode.Position(token.line, token.startCharacter);
						const beteenRange = new vscode.Range(startPos, endPos);
						const betweenText = document.getText(beteenRange).trimRight();
						if (betweenText.endsWith('{')) {
							prevToken = null;
						}
					} catch (e) {
						console.error("betweenText calculation error");
					}
				}
				let xpathCharType = <CharLevelState>token.charType;
				let xpathTokenType = <TokenLevelState>token.tokenType;
				const stackItem: XPathData | undefined = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1] : undefined;
				if (prevToken?.tokenType === TokenLevelState.uriLiteral) {
					// the local name of an EQName, e.g. double in Q{urn:f}double(1)
					token.eqNameUri = prevToken.value;
				}

				if (currentAttName === 'as') {
					tagAsRange = tagAsRange ? [tagAsRange[0], index] : [index, index];
				} else if (currentAttName === 'select') {
					tagSelectRange = tagSelectRange ? [tagSelectRange[0], index] : [index, index];
				}
				const isStepPosition = prevToken?.tokenType === TokenLevelState.operator && (prevToken.value === '/' || prevToken.value === '//' || prevToken.value === '::');
				if (isStepPosition && (xpathTokenType === TokenLevelState.function || xpathTokenType === TokenLevelState.nodeNameTest) && token.value.startsWith('~') && !token.error) {
					// e.g. $tree//~record(a, b) or child::~xs:string - shown in the Saxon 13 JNodes documentation, but rejected by Saxon 13
					token.error = ErrorType.TypeNodeTestNotSupported;
					if (xpathTokenType === TokenLevelState.function) {
						// a name test token's error is reported with the name test checks
						problemTokens.push(token);
					}
				}
				const isRecordStep = xpathTokenType === TokenLevelState.nodeNameTest && prevToken?.tokenType === TokenLevelState.operator && prevToken.value === '/';
				// a lookup with a string literal, e.g. $c?'first name'
				const isStringLookup = xpathTokenType === TokenLevelState.string && prevToken?.value === '?' && token.value.length > 1;
				if ((isRecordStep || isStringLookup || (xpathTokenType === TokenLevelState.mapNameLookup && (prevToken?.value === '?' || prevToken?.value === '=?>'))) && (XsltTokenDiagnostics.isXPath40(docType) || hasItemTypes)) {
					// XPath 4.0: a lookup on a value declared with a record type, e.g. $c?r, or a method call, e.g. $c =?> area(), or a child step on a JNode for one, e.g. jtree($c)/r
					// the record type of a variable, and whether it's declared as a JNode for one, e.g. jnode(*, point)
					const variableRecord = (variableToken: BaseToken): { record: RecordType | undefined, isJNode: boolean } => {
						const fromType = (typeText: string, offset?: number) => {
							const record = RecordTypes.resolve(typeText, itemTypeDeclarations, 0, offset);
							const jnodeRecord = record ? undefined : RecordTypes.resolveJNode(typeText, itemTypeDeclarations);
							return { record: record ?? jnodeRecord, isJNode: !!jnodeRecord };
						};
						const variableName = variableToken.value.substring(1);
						// a variable declared in the XPath expression, e.g. let $p as person := ..., or function($p as person) - the innermost one
						const xpathVariables = xpathStack.flatMap((x) => x.variables).concat(inScopeXPathVariablesList, anonymousFunctionParamList);
						const xpathVariable = [...xpathVariables].reverse().find((v) => v.name === variableName);
						if (xpathVariable) {
							const typeRange = RecordTypes.xpathVariableTypeRange(allTokens, allTokens.indexOf(xpathVariable.token));
							return typeRange ? fromType(XsltTokenDiagnostics.textForTokenRange(document, allTokens, typeRange)) : { record: undefined, isJNode: false };
						}
						const localVariable = XsltTokenDiagnostics.findLocalVariable(variableName, inScopeVariablesList, elementStack, globalVariableData);
						const globalType = globalVariableTypes.get(variableName);
						// the offset of a global variable's 'as' in this document, for the offsets of an inline record type's fields
						const globalDeclaration = globalType ? globalInstructionData.find((g) => (g.type === GlobalInstructionType.Variable || g.type === GlobalInstructionType.Parameter) && g.name === variableName) : undefined;
						const globalTypeOffset = globalDeclaration ? RecordTypes.attributeValueOffset(documentText, document.offsetAt(new vscode.Position(globalDeclaration.token.line, globalDeclaration.token.startCharacter)), 'as') : undefined;
						return localVariable ? { record: localVariable.recordType, isJNode: !!localVariable.isJNode } : globalType ? fromType(globalType, globalTypeOffset) : { record: undefined, isJNode: false };
					};
					const operandIndex = index - 2;
					const operand = operandIndex > -1 ? allTokens[operandIndex] : undefined;
					let operandRecord: { record: RecordType | undefined, isJNode: boolean } | undefined;
					const functionCall = !isRecordStep && operand ? RecordTypes.functionCallAt(allTokens, operandIndex) : undefined;
					if (functionCall) {
						// the result of a user-defined function with a record type, e.g. cx:new(1, 2)?
						const fn = globalInstructionData.concat(importedInstructionData).find((g) => g.type === GlobalInstructionType.Function && g.name === functionCall.name && XslLexer.functionArityMatches(g, functionCall.arity));
						operandRecord = { record: fn?.returnType ? RecordTypes.resolve(fn.returnType, itemTypeDeclarations) : undefined, isJNode: false };
					} else if (operand?.tokenType === TokenLevelState.variable) {
						operandRecord = variableRecord(operand);
					} else if (operand?.charType === CharLevelState.rB && operandIndex > 2 && allTokens[operandIndex - 1].tokenType === TokenLevelState.variable &&
						allTokens[operandIndex - 2].charType === CharLevelState.lB && allTokens[operandIndex - 3].value === 'jtree') {
						// jtree($c)
						operandRecord = { record: variableRecord(allTokens[operandIndex - 1]).record, isJNode: true };
					} else if (operand) {
						operandRecord = lookupRecords.get(operand);
						if (!operandRecord && !isRecordStep) {
							// a lookup chain through arrays and maps of records, e.g. $people?1?name for array(person), or
							// $byName?*?name for map(xs:string, person) - followed by type, from the chain's first operand
							const variableTypeText = (variableToken: BaseToken): string | undefined => {
								const variableName = variableToken.value.substring(1);
								const xpathVariables = xpathStack.flatMap((x) => x.variables).concat(inScopeXPathVariablesList, anonymousFunctionParamList);
								const xpathVariable = [...xpathVariables].reverse().find((v) => v.name === variableName);
								if (xpathVariable) {
									const typeRange = RecordTypes.xpathVariableTypeRange(allTokens, allTokens.indexOf(xpathVariable.token));
									return typeRange ? XsltTokenDiagnostics.textForTokenRange(document, allTokens, typeRange) : undefined;
								}
								const localVariable = XsltTokenDiagnostics.findLocalVariable(variableName, inScopeVariablesList, elementStack, globalVariableData);
								if (localVariable) {
									const declaration = localVariable.token;
									return RecordTypes.attributeOfElementAt(documentText, document.offsetAt(new vscode.Position(declaration.line, declaration.startCharacter)), 'as');
								}
								return globalVariableTypes.get(variableName);
							};
							const operandType = (operandIndex: number) => {
								const first = allTokens[operandIndex];
								if (first?.tokenType === TokenLevelState.variable) {
									return variableTypeText(first);
								}
								const call = RecordTypes.functionCallAt(allTokens, operandIndex);
								return call ? globalInstructionData.concat(importedInstructionData).find((g) => g.type === GlobalInstructionType.Function && g.name === call.name && XslLexer.functionArityMatches(g, call.arity))?.returnType : undefined;
							};
							const chainType = RecordTypes.lookupChainType(allTokens, operandIndex, operandType, itemTypeDeclarations);
							const chainRecord = chainType ? RecordTypes.resolve(chainType, itemTypeDeclarations) : undefined;
							if (chainRecord) {
								operandRecord = { record: chainRecord, isJNode: false };
							}
						}
					}
					const record = operandRecord?.record;
					if (record && isRecordStep && !operandRecord!.isJNode) {
						// Saxon 13 requires a node on the left of '/' when the static type is a record type (XPTY0019)
						problemTokens.push(RecordTypes.problemToken(prevToken!, ErrorType.RecordStepNeedsJtree, record.name));
					} else if (record && isStringLookup) {
						// only recorded for the field, e.g. for rename - a string key isn't checked
						const field = record.fields.find((f) => f.name === token.value.substring(1, token.value.length - 1));
						if (field) {
							RecordTypes.fieldReferences.push({ token, field, record });
							const fieldRecord = RecordTypes.fieldRecord(field, itemTypeDeclarations);
							if (fieldRecord) {
								lookupRecords.set(token, { record: fieldRecord, isJNode: false });
							}
						}
					} else if (record && /^[\w.-]+$/.test(token.value) && !/^\d+$/.test(token.value)) {
						const field = record.fields.find((f) => f.name === token.value);
						if (!field) {
							problemTokens.push(RecordTypes.problemToken(token, isRecordStep ? ErrorType.RecordStepUnknown : ErrorType.RecordLookupUnknown, token.value, record.name));
						} else {
							RecordTypes.fieldReferences.push({ token, field, record });
							const fieldRecord = RecordTypes.fieldRecord(field, itemTypeDeclarations);
							if (fieldRecord) {
								lookupRecords.set(token, { record: fieldRecord, isJNode: isRecordStep });
							}
						}
					}
				}

				if (prologUriToken && xpathTokenType !== TokenLevelState.comment) {
					if (!(xpathCharType === CharLevelState.sep && token.value === ';')) {
						prologUriToken.error = ErrorType.NamespaceDeclSemicolon;
						problemTokens.push(prologUriToken);
					}
					prologUriToken = null;
				} else if (xpathCharType === CharLevelState.sep && token.value === ';') {
					// ';' is only permitted after a namespace declaration
					token.error = ErrorType.XPathUnexpected;
					problemTokens.push(token);
				}
				const isKeywordName = xpathTokenType === TokenLevelState.mapKey && allTokens[index + 1]?.value === ':=';
				if (stackItem?.keywordNames && prevToken?.charType === CharLevelState.sep && prevToken.value === ',' && !isKeywordName && xpathTokenType !== TokenLevelState.comment) {
					token.error = ErrorType.PositionalArgumentAfterKeyword;
					problemTokens.push(token);
				}

				if (stackItem) {
					const tv = stackItem.token.value;
					if (prevToken?.charType === CharLevelState.sep && prevToken.value === ',' && (tv === 'for' || tv === 'let' || tv === 'every' || tv === 'some')) {
						if (xpathTokenType !== TokenLevelState.variable) {
							const realType = (xpathTokenType === TokenLevelState.comment && index + 1 < allTokens.length) ? allTokens[index + 1].tokenType : xpathTokenType;
							if (realType != TokenLevelState.variable) {
								token['error'] = ErrorType.ExpectedDollarAfterComma;
								problemTokens.push(token);
							}
						}
					}
				}
				let isTypeError = false;
				// a '|' within element(...) or attribute(...) is a union of names - see checkKindTestNames
				if (token.choiceSeparator && !XsltTokenDiagnostics.isXPath40(docType) && XsltTokenDiagnostics.kindTestPart(allTokens, index) !== 'name') {
					token.error = ErrorType.ChoiceTypeRequiresXPath40;
					problemTokens.push(token);
				}
				if (withinTypeDeclarationAttr) {
					const tType = token.tokenType;
					if (!(tType === TokenLevelState.nodeType || tType === TokenLevelState.simpleType)) {
						if (token.tokenType === TokenLevelState.nodeNameTest && token.value === 'as') {
								token.error = ErrorType.XPathUnexpected;
								isTypeError = true;
						} else if (!(token.value === 'as' || token.value === ',' || token.charType === CharLevelState.lB || token.charType === CharLevelState.rB)) {
							const lastStackEntry = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1] : undefined;
							const typeName = !lastStackEntry ? undefined : lastStackEntry.function ? lastStackEntry.function.value : undefined;
							const isRecord = typeName === 'record' || typeName === 'tuple';
							const isValidXPath4SpecialArg = (typeName === 'enum' && tType === TokenLevelState.string) ||
								(isRecord && (tType === TokenLevelState.nodeNameTest || tType === TokenLevelState.string)) ||
								(isRecord && XsltTokenDiagnostics.isOptionalFieldMarker(token, prevToken)) ||
								(token.value === '()' && (prevToken?.value === 'record' || (prevToken?.value === 'function' && allTokens[index + 1]?.value === 'as'))) || !!token.choiceSeparator ||
								// an EQName, e.g. Q{urn:x}para in element(Q{urn:x}para) - see checkBracedURILiterals
								tType === TokenLevelState.uriLiteral || tType === TokenLevelState.comment;
							if (!isValidXPath4SpecialArg) {
								token['error'] = ErrorType.XPathUnexpected;
								problemTokens.push(token);
								isTypeError = true;
							}
						}
						if (token.charType === CharLevelState.rB && xpathStack.length > 0) {
							// check arity is true for type: map(xs:integer, xs:integer)
							const lastStackEntry = xpathStack[xpathStack.length - 1];
							if (lastStackEntry.function && lastStackEntry.functionArity !== undefined && lastStackEntry.function.tokenType !== TokenLevelState.function) {
								const typeName = lastStackEntry.function.value;
								if (!this.typesInXPath4_specialArgs.includes(lastStackEntry.function.value)) {
									const maxArityNumber = this.typesWithMaxArity2.includes(typeName) ? 2 : 1;
									const minArityNumber = this.typesWithArity1.includes(typeName) ? 1 : 0;
									const actualArity = (prevToken?.charType !== CharLevelState.lB)? lastStackEntry.functionArity + 1 : 0;
									if ((actualArity > maxArityNumber) || actualArity < minArityNumber ) {
										const arityText = 
											minArityNumber === 0 && maxArityNumber === 1 ? '0 or 1' :
											minArityNumber === 1 && maxArityNumber === 1 ? '1' :
											minArityNumber === 1 && maxArityNumber === 2 ? '1 or 2' : '0 or 1 (or 2 if schema-aware)'; 
										const errToken = lastStackEntry.function;
										errToken.error = ErrorType.XPathTypeFullArity;
										errToken.value = errToken.value + '#' + actualArity + '#' + arityText;
										problemTokens.push(errToken);
									}
								}
							}
						}
					} else {
						const prevType = prevToken?.tokenType;
						if (token.value === '..' || (token.value == '()' && prevToken?.value === '()') ||
							(token.value.length !== 1 && token.value !== '()' && (prevType === TokenLevelState.nodeType || prevType === TokenLevelState.simpleType))) {
							token['error'] = ErrorType.XPathUnexpected;
							problemTokens.push(token);
						}
					}
				} else if (XsltTokenDiagnostics.isAnonymousFunctionParams(stackItem)) {
					let invalidTokenForAnonFunction = !XsltTokenDiagnostics.anonFunctionTokenTypes.has(token.tokenType);
					// nodeType is also permitted except when value is '*' - other than as an occurrence indicator, after
					// a type's brackets, e.g. function($m as map(*)*, $n as node()*)
					const isOccurrenceIndicator = token.value === '*' && (prevToken?.value === ')' || prevToken?.value === '()');
					if (invalidTokenForAnonFunction && token.tokenType === TokenLevelState.nodeType && (token.value !== '*' || isOccurrenceIndicator)) {
						invalidTokenForAnonFunction = false;
					}
					if (invalidTokenForAnonFunction && !stackItem.anonFnSyntaxErrorReported) {
						token.error = ErrorType.AnonymousFunctionSyntax;
						problemTokens.push(token);
						stackItem.anonFnSyntaxErrorReported = true;
					}
				}
				// a placeholder is lexically a name test, but it's not reported as needing a context item
				const isPlaceholder = xpathTokenType === TokenLevelState.nodeNameTest && token.value.startsWith(XsltTokenDiagnostics.placeholderPrefix);
				if (isTypeError || isPlaceholder) {
				} else if (insideGlobalFunction && !isGroupingAttribute) {
					const tv = token.value;
					const isRootSelector = tv === '/' || tv === '//';
					if (prevToken && (tv === '?' && !(prevToken.tokenType === TokenLevelState.variable || prevToken.tokenType === TokenLevelState.mapNameLookup || prevToken.tokenType === TokenLevelState.simpleType || prevToken.charType === CharLevelState.rB || prevToken.charType === CharLevelState.rPr || prevToken.charType === CharLevelState.rBr))) {
						let isNoArgFunctionCall = false;
						if (prevToken.charType == CharLevelState.dSep && prevToken.value == '()' && index > 2) {
							let prevToken2 = allTokens[index - 2];
							isNoArgFunctionCall = prevToken2.tokenType === TokenLevelState.function;
						}
						const parentXPath = xpathStack.length === 0 ? undefined : xpathStack[xpathStack.length - 1];
						let isPartialFunctionArg = !!parentXPath && (
							!!parentXPath.function || 
							(!!parentXPath.token.context && parentXPath.token.context.tokenType === TokenLevelState.variable));
						if (isPartialFunctionArg && allTokens.length > index) {
							const nextToken = allTokens[index + 1];
							isPartialFunctionArg = (nextToken.charType === CharLevelState.rB  || nextToken.value === ',');
						}
						if (!withinTypeDeclarationAttr && !isNoArgFunctionCall && !isPartialFunctionArg && !XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction, false, rootOperandContext)) {
							token.error = ErrorType.MissingContextItemGeneral;
							problemTokens.push(token);
						}
					} else if (prevToken && (isRootSelector || xpathTokenType === TokenLevelState.nodeNameTest || xpathTokenType === TokenLevelState.attributeNameTest || xpathTokenType === TokenLevelState.axisName)) {
						if (!XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction, false, rootOperandContext)) {
							if (isRootSelector) {
								if (!XsltTokenDiagnostics.providesContext(prevToken)) {
									let isRootOnly = true;
									if (index < allTokens.length - 2) {
										const nt = allTokens[index + 1];
										const ntt = <TokenLevelState>nt.tokenType;
										const ntv = nt.value;
										isRootOnly = !(ntt === TokenLevelState.nodeNameTest || ntt === TokenLevelState.anonymousFunction || ntt === TokenLevelState.axisName ||
											ntt === TokenLevelState.function || ntt === TokenLevelState.variable || ntv === '*' || ntv === '()' || ntv === '(' || ntv === '=>' || ntv === '=!>');
									}
									token.error = isRootOnly ? ErrorType.MissingContextItemForRootOnly : ErrorType.MissingContextItemForRoot;
									problemTokens.push(token);
								}
							} else {
								const hasPrecedingSlash = (prevToken.charType === CharLevelState.sep && (prevToken.value === '/' || prevToken.value === '!')) ||
									(prevToken.charType === CharLevelState.dSep && (prevToken.value === '//'));
								let hasContext = hasPrecedingSlash;
								if (!hasContext && xpathTokenType !== TokenLevelState.axisName) {
									hasContext = (prevToken.charType === CharLevelState.dSep && prevToken.value === '::');
								}
								if (!hasContext && !XsltTokenDiagnostics.isWithinKindTest(xpathStack, allTokens, index)) {
									token.error = ErrorType.MissingContextItemGeneral;
								}
							}
						}
					}
				}

				switch (xpathTokenType) {
					case TokenLevelState.string:
						if (token.error && !isTypeError) {
							problemTokens.push(token);
						}
						if (prevToken?.tokenType === TokenLevelState.complexExpression && prevToken.value === 'namespace' && allTokens[index - 2]?.value === 'element') {
							// declare default element namespace 'uri';
							prologUriToken = token;
							break;
						} else if (prevToken?.value === '=' && allTokens[index - 2]?.tokenType === TokenLevelState.mapKey && allTokens[index - 3]?.value === 'namespace' &&
							allTokens[index - 3].tokenType === TokenLevelState.complexExpression) {
							// declare namespace prefix = 'uri';
							const prefix = allTokens[index - 2].value;
							if (!prologSavedPrefixes) {
								prologSavedPrefixes = { prefixes: inheritedPrefixes, prefixesToURIs: xsltPrefixesToURIs };
								xsltPrefixesToURIs = new Map(xsltPrefixesToURIs);
							}
							inheritedPrefixes = inheritedPrefixes.includes(prefix) ? inheritedPrefixes : inheritedPrefixes.concat([prefix]);
							const nsType = FunctionData.namespaceType(token.value.substring(1, token.value.length - 1));
							if (nsType === undefined) {
								xsltPrefixesToURIs.delete(prefix);
							} else {
								xsltPrefixesToURIs.set(prefix, nsType);
							}
							prologUriToken = token;
							break;
						}
						XsltTokenDiagnostics.checkStringIsExpected(prevToken, token, problemTokens);
						if (xpathStack.length > 0 && !isTypeError) {
							let xp = xpathStack[xpathStack.length - 1];
							if (xp.functionArity === 0 && (xp.function?.value === 'key' || xp.function?.value.startsWith('accumulator-'))) {
								let keyVal = token.value.substring(1, token.value.length - 1);
								if (xp.function.value === 'key') {
									// by its namespace, if not as it's written, e.g. key('bar:mykey') for foo:mykey (key-013)
									if (globalKeys.indexOf(keyVal) < 0 && !isDeclaredByNamespace([GlobalInstructionType.Key], keyVal.trim(), token)) {
										token['error'] = ErrorType.XSLTKeyUnresolved;
										problemTokens.push(token);
									}
								} else if (globalAccumulatorNames.indexOf(keyVal) < 0 && !isDeclaredByNamespace([GlobalInstructionType.Accumulator], keyVal.trim(), token)) {
									token['error'] = ErrorType.AccumulatorNameUnresolved;
									problemTokens.push(token);
								}
							}
						}
						break;
					case TokenLevelState.axisName:
						if (!token.error && !withinTypeDeclarationAttr && !XsltTokenDiagnostics.isXPath40(docType) && Data.axes40.includes(token.value)) {
							token.error = ErrorType.AxisRequiresXPath40;
						}
						if (token.error && !withinTypeDeclarationAttr) {
							problemTokens.push(token);
						}
						XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
						break;
					case TokenLevelState.variable:
						if (withinTypeDeclarationAttr) {
						} else if ((preXPathVariable && !xpathVariableCurrentlyBeingDefined) || anonymousFunctionParams) {
							let fullVariableName = token.value;
							let currentVariable = { token: token, name: fullVariableName.substring(1) };
							if (anonymousFunctionParams) {
								anonymousFunctionParamList.push(currentVariable);
								xsltVariableDeclarations.push(token);
							} else {
								inScopeXPathVariablesList.push(currentVariable);
								xpathVariableCurrentlyBeingDefined = true;
								xsltVariableDeclarations.push(token);
							}
						} else {
							// an EQName, e.g. $Q{urn:a}name, has a URI, not a prefix
							let prefixEnd = token.value.startsWith('$Q{') ? -1 : token.value.indexOf(':');
							if (prefixEnd !== -1) {
								let prefix = token.value.substring(1, prefixEnd);
								if (xpathPrefixes().indexOf(prefix) === -1) {
									token['error'] = ErrorType.XPathPrefix;
									problemTokens.push(token);
								}
							}
							// XSLT 4.0: $group and $next are in scope only within the split-when attribute of xsl:for-each-group
							// (and 'break-when', its Saxon 12 name, still accepted by Saxon 13)
							const isSplitWhenVariable = tagElementName === 'xsl:for-each-group' && (currentAttName === 'split-when' || currentAttName === 'break-when') &&
								(token.value === '$group' || token.value === '$next');
							if (isSplitWhenVariable) {
								XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
								break;
							}
							// don't include any current pending variable declarations when resolving
							let globalVarName: string | null = null;
							if (tagType === TagType.XSLTvar && elementStack.length === 1 && docType !== DocumentTypes.XPROC) {
								// XSLT 4.0: a global variable may refer to itself within an inline function, e.g. a recursive
								// function - Saxon 13 also allows it in XSLT 3.0 - elsewhere it's circular, e.g. select="$x + 1"
								globalVarName = XsltTokenDiagnostics.isInInlineFunctionBody(allTokens, index) ? null : tagIdentifierName;
							}
							let unResolvedToken = XsltTokenDiagnostics.resolveXPathVariableReference(globalVarName, document, importedGlobalVarNames, token, xpathVariableCurrentlyBeingDefined, inScopeXPathVariablesList,
								xpathStack, inScopeVariablesList, variableStack());
							// in an attribute of xsl:catch, e.g. select="$err:description": its error variables, which are in scope in its
							// content from the end of its start tag (try-019)
							const isCatchVariable = unResolvedToken !== null && tagElementName === 'xsl:catch' && XsltTokenDiagnostics.isCatchVariable(unResolvedToken.value,
								(name) => expandedNameAt(name, unResolvedToken!));
							const tokenOffset = document.offsetAt(new vscode.Position(token.line, token.startCharacter));
							if (unResolvedToken !== null && !isCatchVariable && !(xspecScope && XsltTokenDiagnostics.isXSpecVariable(token.value, xspecPrefixes, xspecScope, tokenOffset))) {
								unresolvedXsltVariableReferences.push(unResolvedToken);
							} else if (unResolvedToken !== null && xspecScope?.onlyFromMissingImport && !XsltTokenDiagnostics.isXSpecBuiltInVariable(token.value, xspecPrefixes) &&
								xspecScope.onlyFromMissingImport(token.value.substring(1), tokenOffset)) {
								// XSpec: a variable that's not found, unless an x:import that isn't found declares it
								problemTokens.push({ ...token, error: ErrorType.XSpecVariableFromMissingImport });
							} else if (unResolvedToken !== null && xspecScope?.missingFrom) {
								// XSpec: in a shared scenario, a variable only some of the scenarios using it with x:like declare
								const missing = xspecScope.missingFrom(token.value.substring(1), tokenOffset);
								if (missing.length > 0) {
									problemTokens.push({ ...token, error: ErrorType.XSpecVariableNotInEveryCopy, value: `${token.value}\u001f${missing.join('\u001f')}` });
								}
							}
							XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
							const nextValue = allTokens[index + 1]?.value;
							// or the whole attribute value, e.g. the select of an xsl:switch
							const isWholeValue = (!allTokens[index + 1] || allTokens[index + 1].tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber) && !!prevToken && prevToken.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber;
							if (XsltTokenDiagnostics.isXPath40(docType) && (isWholeValue || nextValue === ')' || nextValue === ',' || nextValue === '=>' || nextValue === '=!>')) {
								// XPath 4.0: the declared type of a variable that may be a function call argument, for checking against the parameter type
								const variableName = token.value.substring(1);
								const xpathVariables = xpathStack.flatMap((x) => x.variables).concat(inScopeXPathVariablesList, anonymousFunctionParamList);
								const xpathVariable = [...xpathVariables].reverse().find((v) => v.name === variableName);
								let declaredType: string | undefined;
								if (xpathVariable) {
									const typeRange = RecordTypes.xpathVariableTypeRange(allTokens, allTokens.indexOf(xpathVariable.token));
									declaredType = typeRange ? XsltTokenDiagnostics.textForTokenRange(document, allTokens, typeRange) : undefined;
								} else {
									const localVariable = XsltTokenDiagnostics.findLocalVariable(variableName, inScopeVariablesList, elementStack, globalVariableData);
									declaredType = localVariable ? RecordTypes.attributeOfElementAt(document.getText(), document.offsetAt(new vscode.Position(localVariable.token.line, localVariable.token.startCharacter)), 'as') :
										globalVariableTypes.get(variableName);
								}
								if (declaredType) {
									argumentVariableTypes.set(token, declaredType);
								}
							}
						}
						break;
					case TokenLevelState.complexExpression:
						if (token.value === 'declare' && (allTokens[index + 1]?.value === 'namespace' || allTokens[index + 1]?.value === 'default')) {
							// XPath 4.0 namespace declaration
							const isDefault = allTokens[index + 1].value === 'default';
							if (!XsltTokenDiagnostics.isXPath40(docType)) {
								token.error = ErrorType.NamespaceDeclRequiresXPath40;
								problemTokens.push(token);
							} else if (isDefault && prologNamespaceDeclared) {
								token.error = ErrorType.NamespaceDeclOrder;
								problemTokens.push(token);
							}
							prologNamespaceDeclared = true;
							break;
						} else if (['namespace', 'default', 'element'].includes(token.value) && allTokens[index - 1]?.tokenType === TokenLevelState.complexExpression) {
							break;
						}
						let valueText = withinTypeDeclarationAttr? '' : token.value;
						let testStartOfExpression = false;
						switch (valueText) {
							case '':
								break;
							case 'if':
								ifThenStack.push(token);
								testStartOfExpression = true;
								if (index > 0) {
									XsltTokenDiagnostics.checkTokenIsExpected(prevToken, allTokens[index - 1], problemTokens, TokenLevelState.Unset);
								}
								break;
							case 'every':
							case 'for':
							case 'let':
							case 'some':
							case 'member':
								testStartOfExpression = true;
								if (allTokens.length > index + 2) {
									const nextToken = allTokens[index + 1];
									const isForMember = valueText === 'for' && nextToken.value === 'member';
									// XPath 4.0: for key $k value $v in map-expression
									const isForKeyValue = valueText === 'for' && (nextToken.value === 'key' || nextToken.value === 'value') && nextToken.tokenType === TokenLevelState.complexExpression;
									if (isForKeyValue && !XsltTokenDiagnostics.isXPath40(docType)) {
										nextToken.error = ErrorType.ForKeyValueRequiresXPath40;
										problemTokens.push(nextToken);
									} else if (!isForMember && !isForKeyValue) {
										const opToken = allTokens[index + 2];
										const expectedOp = valueText === 'let' ? ':=' : 'in';
										// the index of the ':=' or 'in' after the variable, or -1 if it's not checked
										let opIndex = index + 2;
										if (opToken.value === 'as' && valueText !== 'member') {
											// XPath 4.0 typed variable binding, e.g. let $x as xs:integer := 3
											if (!XsltTokenDiagnostics.isXPath40(docType)) {
												opToken.error = ErrorType.TypedBindingRequiresXPath40;
												problemTokens.push(opToken);
												opIndex = -1;
											} else {
												// the ':=' or 'in' follows the type
												opIndex = allTokens.findIndex((t, i) => i > index + 2 && t.tokenType === TokenLevelState.complexExpression);
											}
										}
										const positionalToken = opIndex > -1 ? allTokens[opIndex] : undefined;
										if (valueText === 'for' && positionalToken?.value === 'at' && positionalToken.tokenType === TokenLevelState.complexExpression) {
											// XPath 4.0 positional variable, e.g. for $x at $i in $seq - the 'in' follows it
											if (!XsltTokenDiagnostics.isXPath40(docType)) {
												positionalToken.error = ErrorType.PositionalVariableRequiresXPath40;
												problemTokens.push(positionalToken);
												opIndex = -1;
											} else {
												opIndex += 2;
											}
										}
										const afterBinding = opIndex > -1 ? allTokens[opIndex] : undefined;
										if (afterBinding && afterBinding.value !== expectedOp) {
											afterBinding['error'] = ErrorType.XPathExpectedComplex;
											problemTokens.push(afterBinding);
										}
									}
								}
								if (index > 0) {
									XsltTokenDiagnostics.checkTokenIsExpected(prevToken, allTokens[index - 1], problemTokens, TokenLevelState.Unset);
								}
								if (valueText !== 'member') {
									preXPathVariable = true;
									xpathVariableCurrentlyBeingDefined = false;
									xpathStack.push({ token: token, variables: inScopeXPathVariablesList.slice(), preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined, isRangeVar: true });
								}
								break;
							case 'key':
							case 'value':
							case 'at':
								// XPath 4.0: for key $k value $v in map-expression - the variable after 'value' is a new binding, as is
								// the positional variable after 'at', e.g. for $x at $i in $seq
								if (xpathStack.length > 0 && xpathStack[xpathStack.length - 1].isRangeVar) {
									preXPathVariable = xpathStack[xpathStack.length - 1].preXPathVariable;
								}
								xpathVariableCurrentlyBeingDefined = false;
								break;
							case 'then':
								if (ifThenStack.length > 0) {
									if (xpathStack.length > 0) {
										let if1 = ifThenStack[ifThenStack.length - 1];
										let if2 = xpathStack[xpathStack.length - 1].token.context;
										if (if1.startCharacter === if2?.startCharacter && if1.line === if2.line) {
											token.error = ErrorType.XPathUnexpected;
											problemTokens.push(token);
										}
									}
									ifThenStack.pop();
								} else {
									token.error = ErrorType.XPathUnexpected;
									problemTokens.push(token);
								}
								xpathStack.push({ token: token, variables: inScopeXPathVariablesList.slice(), preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined });
								inScopeXPathVariablesList = [];
								break;
							case 'return':
							case 'satisfies':
							case 'else':
								let tokenValBeforeDelete = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1].token.value : '';
								if (xpathStack.length === 0) {
									token['error'] = ErrorType.BracketNesting;
									problemTokens.push(token);
								}
								if (xpathStack.length > 1) {
									let deleteCount = 0;
									for (let i = xpathStack.length - 1; i > -1; i--) {
										const stackItem = xpathStack[i];
										const sv = stackItem.token.value;
										if (sv === 'return' || sv === 'else' || sv === 'satisfies') {
											inScopeXPathVariablesList = stackItem.variables;
											xpathVariableCurrentlyBeingDefined = stackItem.xpathVariableCurrentlyBeingDefined;
											preXPathVariable = stackItem.xpathVariableCurrentlyBeingDefined;
											deleteCount++;
										} else {
											break;
										}
									}
									if (deleteCount > 0) {
										xpathStack.splice(xpathStack.length - deleteCount);
									}
								}

								if (xpathStack.length > 0) {
									let peekedStack = xpathStack[xpathStack.length - 1];
									if (peekedStack) {
										if (valueText === 'else') {
											preXPathVariable = peekedStack.preXPathVariable;
										} else {
											// todo: if after a return AND a ',' prePathVariable = true; see $pos := $c.
											preXPathVariable = false;
										}
										xpathVariableCurrentlyBeingDefined = peekedStack.xpathVariableCurrentlyBeingDefined;
										let matchingToken: string = XsltTokenDiagnostics.getMatchingToken(peekedStack.token.value);
										if (!token.error && matchingToken !== token.value) {
											token['error'] = ErrorType.BracketNesting;
											problemTokens.push(token);
										} else {
											//const ptv = peekedStack.token.value;
											//peekedStack.hasContextItem = ptv === 'for' || ptv === 'every' || ptv === 'some';
											peekedStack.token = token;
											peekedStack.hasPipelineContext = false;
											peekedStack.hasSimpleMapContext = false;
										}
									} else {
										inScopeXPathVariablesList = [];
										preXPathVariable = false;
										xpathVariableCurrentlyBeingDefined = false;
									}
								} else if (tokenValBeforeDelete !== '') {
									let matchingToken: string = XsltTokenDiagnostics.getMatchingToken(tokenValBeforeDelete);
									if (!token.error && matchingToken !== token.value) {
										token['error'] = ErrorType.BracketNesting;
										problemTokens.push(token);
									}
								}
								break;
						}
						if (!token.error && testStartOfExpression && prevToken) {

						}
						break;
					case TokenLevelState.mapKey:
						if (isKeywordName) {
							// XPath 4.0 keyword argument, e.g. subsequence($s, start := 2)
							if (!token.error) {
								XsltTokenDiagnostics.checkKeywordArgument(token, stackItem, docType, userFunctionParams, xsltPrefixesToURIs);
							}
							if (token.error) {
								problemTokens.push(token);
							}
						} else if (prevToken?.tokenType === TokenLevelState.complexExpression && prevToken.value === 'namespace') {
							// namespace prefix in: declare namespace prefix = 'uri';
						} else if (!(prevToken && prevToken.tokenType === TokenLevelState.operator
							&& (prevToken.value === ',' || prevToken.value === '{'))) {
							token['error'] = ErrorType.XPathUnexpected;
							problemTokens.push(token);
						}
						break;
					case TokenLevelState.anonymousFunction:
						if (!XsltTokenDiagnostics.isXPath40(docType)) {
							const isFocusFunction = allTokens[index + 1]?.charType === CharLevelState.lBr;
							if (isFocusFunction || token.value === 'fn') {
								token.error = isFocusFunction ? ErrorType.FocusFunctionRequiresXPath40 : ErrorType.InlineFunctionFnRequiresXPath40;
								problemTokens.push(token);
							}
						}
						break;
					case TokenLevelState.operator:
						let isXPathError = false;
						let tv = token.value;
						// the XPath 4.0 operators: the node comparisons, e.g. is-not, precedes and follows-or-is, '×', '÷' and the
						// method call '=?>'
						// and the mapping arrow '=!>', where the query file is set to XPath 3.1, which Saxon evaluates without syntax
						// extensions - in an XSLT 3.0 stylesheet, Saxon allows it with them, so it isn't reported there
						if (!XsltTokenDiagnostics.isXPath40(docType) && !token.error &&
							(XsltTokenDiagnostics.operators40.has(tv) || (XsltTokenDiagnostics.xpath31 && tv === '=!>'))) {
							token.error = ErrorType.OperatorRequiresXPath40;
							problemTokens.push(token);
						}

						// start checks
						let latestStackItem = stackItem;
						const sv = latestStackItem?.token.value;
						const tokenIsComma = tv === ',';
						const popStackLaterForComma = sv && tokenIsComma && (sv === 'return' || sv === 'else' || sv === 'satisfies');
						if (popStackLaterForComma && xpathStack.length > 1) {
							// the comma ends each 'return', 'else' and 'satisfies' it follows - several, for a cascade, e.g.
							// if (a) then 1 else if (b) then 2 else 3, or let $x := 1 return if (a) then 1 else 2 - so the stack
							// item for the comma is the one below them all, e.g. a map constructor whose next key follows
							let deleteCount = 0;
							for (let i = xpathStack.length - 1; i > -1; i--) {
								const loopStackItem = xpathStack[i];
								const sv = loopStackItem.token.value;
								if (sv === 'return' || sv === 'else' || sv === 'satisfies') {
									inScopeXPathVariablesList = loopStackItem.variables;
									xpathVariableCurrentlyBeingDefined = loopStackItem.xpathVariableCurrentlyBeingDefined;
									preXPathVariable = loopStackItem.xpathVariableCurrentlyBeingDefined;
									deleteCount++;
								} else {
									break;
								}
							}
							if (deleteCount > 0) {
								xpathStack.splice(xpathStack.length - deleteCount);
							}
							latestStackItem = xpathStack[xpathStack.length - 1];
						}
						// XPath 4.0 empty map constructor without the 'map' keyword
						const isBareEmptyMap = tv === '{}' && token.charType === CharLevelState.dSep && XsltTokenDiagnostics.isOperandExpected(prevToken);
						// the pipeline operator '->' and simple map operator '!' set the context value for their right-hand operand
						const operandContext: OperandContext = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1] : rootOperandContext;
						const isBinaryOperator = !!prevToken && XsltTokenDiagnostics.isEndOfOperand(prevToken);
						if (tv === '->' && token.charType === CharLevelState.dSep) {
							operandContext.hasPipelineContext = true;
						} else if (operandContext.hasPipelineContext && isBinaryOperator && XsltTokenDiagnostics.endPipelineOps.has(tv)) {
							operandContext.hasPipelineContext = false;
						}
						if (tv === '!' && token.charType === CharLevelState.sep) {
							operandContext.hasSimpleMapContext = true;
						} else if (operandContext.hasSimpleMapContext && isBinaryOperator && !XsltTokenDiagnostics.pathExprOps.has(tv) && !XsltTokenDiagnostics.isBracket(<CharLevelState>token.charType)) {
							// the right-hand operand of '!' is a path expression, including any predicates, lookups and dynamic function calls
							operandContext.hasSimpleMapContext = false;
						}
						if (latestStackItem && latestStackItem.curlyBraceType === CurlyBraceType.Map) {
							// in XPath 4.0 a map constructor entry without ':' is a sequence of maps to be merged, e.g. { $map1, $map2 }
							const entryEnded = (tokenIsComma || tv === '}') && latestStackItem.awaitingMapKey && prevToken?.value !== '{';
							if (tokenIsComma) {
								if (latestStackItem.awaitingMapKey) {
									isXPathError = !XsltTokenDiagnostics.isXPath40(docType) && !latestStackItem.isBareMap;
								} else {
									latestStackItem.awaitingMapKey = true;
								}
							} else if (tv === '}' && latestStackItem.awaitingMapKey) {
								isXPathError = prevToken?.value !== '{' && !XsltTokenDiagnostics.isXPath40(docType) && !latestStackItem.isBareMap;
							}
							// an entry without ':' must be a map, to merge - so one that's only a string or number literal is a
							// type error (XPTY0004 in Saxon), e.g. a ',' typed for ':' in map { 'a', 'one' }. Not in a pattern,
							// where it's an XSLT 4.0 type pattern's record test, e.g. match="{'id', 'name'}"
							const inPattern = isQueryPattern || !!XsltTokenDiagnostics.patternAttributes.get(tagElementName)?.includes(currentAttName);
							if (entryEnded && !isXPathError && !inPattern && !latestStackItem.followsError && prevToken && !prevToken.error &&
								(prevToken.tokenType === TokenLevelState.string || prevToken.tokenType === TokenLevelState.number)) {
								let prevIndex = index - 1;
								while (prevIndex > 0 && allTokens[prevIndex].tokenType === TokenLevelState.comment) {
									prevIndex--;
								}
								const beforeEntry = XsltTokenDiagnostics.prevNonCommentToken(allTokens, prevIndex);
								if (beforeEntry && (beforeEntry.value === '{' || (beforeEntry.value === ',' && beforeEntry.charType === CharLevelState.sep))) {
									prevToken.error = ErrorType.MapEntryNotMap;
									problemTokens.push(prevToken);
								}
							}
						}
						if (XsltTokenDiagnostics.isAnonymousFunctionParams(latestStackItem)) {
							let isFnError = false;
							if (prevToken?.tokenType === TokenLevelState.variable) {
								isFnError = !XsltTokenDiagnostics.anonFunctionVarOps.has(tv);
							} else {
								isFnError = !XsltTokenDiagnostics.anonFunctionOps.has(tv);
							}
							if (isFnError && !latestStackItem.anonFnSyntaxErrorReported) {
								token.error = ErrorType.AnonymousFunctionSyntax;
								problemTokens.push(token);
								latestStackItem.anonFnSyntaxErrorReported = true;
							}
						}
						if (prevToken?.tokenType === TokenLevelState.complexExpression) {
							let currCharType = <CharLevelState>token.charType;
							if (currCharType === CharLevelState.rB || currCharType === CharLevelState.rBr || currCharType === CharLevelState.rPr) {
								if (prevToken.value === 'return' || prevToken.value === 'satisfies' || prevToken.value === 'else' || prevToken.value === 'then') {
									prevToken['error'] = ErrorType.XPathAwaiting;
									problemTokens.push(prevToken);
								}
							} else if (tokenIsComma) {
								prevToken['error'] = ErrorType.XPathAwaiting;
								problemTokens.push(prevToken);
							}
						} else if (prevToken?.tokenType === TokenLevelState.uriLiteral) {
							token['error'] = ErrorType.XPathUnexpected;
							problemTokens.push(token);
						} else if (prevToken && prevToken.value === '/' && !prevToken.error) {
							let fwdSlashAtEndError = false;
							const preSlashtoken = allTokens[index - 2];
							let slashHasContext = preSlashtoken && XsltTokenDiagnostics.providesContext(preSlashtoken);
							if (slashHasContext) {
								switch (<CharLevelState>token.charType) {
									case CharLevelState.rB:
									case CharLevelState.rBr:
									case CharLevelState.rPr:
									case CharLevelState.sep:
										fwdSlashAtEndError = true;
										break;
									case CharLevelState.dSep:
										if (tv !== '()' && tv !== '[]') {
											fwdSlashAtEndError = true;
										}
										break;
								}
							}
							if (fwdSlashAtEndError) {
								token['error'] = ErrorType.XPathUnexpected;
								problemTokens.push(token);
								isXPathError = true;
							}
						} else if (prevToken && tv !== '/' && prevToken.value !== '/' && !prevToken.error) {
							let isXMLToken = prevToken.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber;
							let currCharType = <CharLevelState>token.charType;
							let nextToken = index + 1 < allTokens.length ? allTokens[index + 1] : undefined;
							if (tv === ':') {
								if (latestStackItem && latestStackItem.curlyBraceType === CurlyBraceType.Map) {
									if (latestStackItem.awaitingMapKey) {
										latestStackItem.awaitingMapKey = false;
									} else {
										isXPathError = true;
									}
								} else if (prevToken.tokenType === TokenLevelState.nodeNameTest || prevToken.tokenType === TokenLevelState.attributeNameTest) {
									isXPathError = !(prevToken.startCharacter + prevToken.length === token.startCharacter && nextToken?.value === '*');
								} else {
									isXPathError = true;
								}
							}
							if (tv === 'map' || tv === 'array') {
								XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens, TokenLevelState.function);
							} else if ((tv === '+' || tv === '-') && nextToken && nextToken.tokenType !== TokenLevelState.string) {
								// either a number of an operator so show no error
							} else if (tv === '?' && XsltTokenDiagnostics.enclosingTypeName(xpathStack) === 'record' && XsltTokenDiagnostics.isOptionalFieldMarker(token, prevToken)) {
								// optional record field, e.g. record(a? as xs:string)
							} else if (tv === '?' && (prevToken.tokenType === TokenLevelState.simpleType || prevToken.tokenType === TokenLevelState.nodeNameTest) &&
								XsltTokenDiagnostics.enclosingTypeName(xpathStack) === 'element' && XsltTokenDiagnostics.kindTestPart(allTokens, index) === 'type') {
								// a nillable element's type annotation, e.g. element(item, xs:untyped?)
							} else if (tv === '?') {
								// the key of a lookup before it, an integer or (XPath 4.0) a string literal, e.g. $data?1?name or $m?'a b'?c
								const isLookupKey = (prevToken.tokenType === TokenLevelState.number || prevToken.tokenType === TokenLevelState.string) &&
									allTokens[index - 2]?.value === '?' && allTokens[index - 2]?.tokenType === TokenLevelState.operator;
								if (isXMLToken || isLookupKey || prevToken.value === '.' || prevToken.tokenType === TokenLevelState.variable || prevToken.tokenType === TokenLevelState.comment || prevToken.tokenType === TokenLevelState.mapNameLookup) {
									// don't check
								} else if (prevToken.tokenType === TokenLevelState.operator) {
									if (prevToken.charType === CharLevelState.sep) {
										const invalidPrevOperators = ['{', '?'];
										isXPathError = invalidPrevOperators.indexOf(prevToken.value) !== -1;
									} else if (prevToken.charType === CharLevelState.dSep) {
										const illegalPrevOperators = ['=>', '=!>', '//', '..', '*:', '::'];
										isXPathError = illegalPrevOperators.indexOf(prevToken.value) !== -1;
									}
								} else {
									isXPathError = true;
								}
							} else if (tv === '::') {
								isXPathError = prevToken.tokenType !== TokenLevelState.axisName;
							} else if (isXMLToken) {
								switch (currCharType) {
									case CharLevelState.rB:
									case CharLevelState.rBr:
									case CharLevelState.rPr:
										isXPathError = true;
										break;
									case CharLevelState.sep:
										if (tv !== '?' && tv !== '/') {
											isXPathError = true;
										}
										break;
									case CharLevelState.dSep:
										if (tv !== '()' && tv !== '[]' && tv !== '//' && tv !== '*:' && tv != '//') {
											isXPathError = true;
										}
										break;
								}
							} else if (tv === '{' && (prevToken.charType === CharLevelState.lBt || prevToken.charType === CharLevelState.mBt)) {
								// string template variable part
							} else if (!isXPathError && prevToken?.tokenType === TokenLevelState.string) {
								// check operator is permitted to follow a string - not a node or numeric operator - a predicate is
								// permitted, as for any primary expression, e.g. 'a'[$show]
								switch (tv.length) {
									case 1:
										isXPathError = (tv === '(' || tv === '{' || tv === '|' || tv === '?' || tv === '.') ||
											(!isBackwardsCompatible && (tv === '-' || tv === '+' || tv === '*'));
										break;
									case 2:
										isXPathError = (tv === 'as' || tv === 'of' || tv === '//' || tv === '{}' || tv === '[]' || tv === '()' || tv === '*:' || tv === '::' || tv === '<<' || tv === '>>');
										if (tv === 'as' && XsltTokenDiagnostics.enclosingTypeName(xpathStack) === 'record') {
											// a quoted record field name with a type, e.g. record('nick name' as xs:string)
											isXPathError = false;
										}
										break;
									case 3:
										isXPathError = !isBackwardsCompatible && (tv === 'div' || tv === 'mod');
										break;
									default:
										isXPathError = (tv === 'idiv' || tv === 'union' || tv === 'except' || tv === 'intersect' || tv === '&lt;&lt;' || tv === '&gt;&gt;');
										break;
								}								
							} else if (prevToken.tokenType === TokenLevelState.operator) {
								// current type is operator and previous type is operator
								let prevCharType = <CharLevelState>prevToken.charType;
								let pv = prevToken.value;

								switch (currCharType) {
									case CharLevelState.rB:
									case CharLevelState.rBr:
									case CharLevelState.rPr:
										if (!XsltTokenDiagnostics.isBracket(prevCharType)) {
											// +) is not ok but )) or ( ) is ok
											if (!(
												(prevToken.charType === CharLevelState.sep && pv === '?' && tv === ')')
												|| (prevToken.charType === CharLevelState.dSep && (pv === '{}' || pv === '()' || pv === '[]')))
											) {
												isXPathError = true;
											}
										}
										break;
									case CharLevelState.dSep:
										if (prevCharType === CharLevelState.rB || prevCharType === CharLevelState.rPr || prevCharType === CharLevelState.rBr ||
											(prevCharType === CharLevelState.dSep && (pv === '()' || pv === '[]' || pv === '{}'))
										) {
											// allow: ) !=
											isXPathError = tv === '*:';
										} else if (tv === '*:' || tv === '//') {
											// no error
										} else if (!((tv === '{}' && (pv === 'map' || pv === 'array')) || tv === '()' || tv === '[]')) {
											isXPathError = true;
										}
										break;
									case CharLevelState.lB:
									case CharLevelState.lBr:
									case CharLevelState.lPr:
										// +( is ok
										break;
									default:
										switch (prevCharType) {
											case CharLevelState.rB:
											case CharLevelState.rBr:
											case CharLevelState.rPr:
												// ), or )+ are ok
												break;
											case CharLevelState.dSep:
												if (!(pv === '()' || pv === '{}' || pv === '[]')) {
													isXPathError = true;
												}
												break;
											default:
												// (+ or ++ are not ok - nor '< =': the lexer gives <= as one token, also as &lt;=
												if (tv === 'as') {
													// also permitted after an optional record field, e.g. record(a? as xs:string)
													isXPathError = pv !== 'castable' && pv !== 'cast' && pv !== 'treat' &&
														!(pv === '?' && XsltTokenDiagnostics.enclosingTypeName(xpathStack) === 'record');
												} else if (tv === 'of') {
													isXPathError = pv !== 'instance';
												} else if (!(
													(pv === '?' && (tv === ',' || tv === ')')) ||
													(tv === '?' && (pv === '(' || pv === ')' || pv === ',')) ||
													(pv === '!' && tv === '?') ||
													(pv === '[' && tv === '?') ||
													// the context item after an operator, e.g. $d*.
													(tv === '.' && XsltTokenDiagnostics.operatorsBeforeContextItem.has(pv))
												)) {
													isXPathError = true;
												}
												break;
										}
								}

							}
							if (isXPathError && !isTypeError && !isBareEmptyMap) {
								token['error'] = ErrorType.XPathUnexpected;
								problemTokens.push(token);
								// token is pushed onto problemTokens later
							}
						} else if (tv === '/' && prevToken && prevToken.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber) {
							const pv = prevToken.value;
							const pt = prevToken.tokenType;
							let fwdSlashError = true;
							switch (pt) {
								case TokenLevelState.operator:
									fwdSlashError = (pv === '//' || pv === '!' || pv === '::');
									break;
								case TokenLevelState.variable:
								case TokenLevelState.axisName:
								case TokenLevelState.comment:
								case TokenLevelState.attributeNameTest:
								case TokenLevelState.nodeNameTest:
								case TokenLevelState.mapNameLookup:
								case TokenLevelState.nodeType:
									fwdSlashError = false;
									break;
							}
							if (fwdSlashError) {
								token['error'] = ErrorType.XPathUnexpected;
								problemTokens.push(token);
							}
						}
						if (isBareEmptyMap && !XsltTokenDiagnostics.isXPath40(docType) && !token.error) {
							token.error = ErrorType.MapConstructorRequiresXPath40;
							problemTokens.push(token);
						}
						if (token.charType === CharLevelState.dSep && (tv === '??' || tv === '!!') && !token.error) {
							// deep lookup '??' and the draft ternary conditional '?? !!' are not supported by Saxon 13
							token.error = ErrorType.OperatorNotSupported;
							problemTokens.push(token);
						}
						// end checks
						let functionToken: BaseToken | null = null;
						const isBrackets = xpathCharType === CharLevelState.lB;
						const isSquareBr = xpathCharType === CharLevelState.lPr;
						switch (xpathCharType) {
							case CharLevelState.lBr:
								let curlyBraceType = CurlyBraceType.None;
								let setContextItemProp = false;
								if (prevToken && prevToken.tokenType === TokenLevelState.operator) {
									if (prevToken.value === 'map') {
										curlyBraceType = CurlyBraceType.Map;
									} else if (prevToken.value === 'array') {
										curlyBraceType = CurlyBraceType.Array;
									}
									if (curlyBraceType === CurlyBraceType.Map || curlyBraceType === CurlyBraceType.Array) {
										const prevToken2Val = index > 2 ? allTokens[index - 2].value : '';
										setContextItemProp = prevToken2Val === '!' || prevToken2Val === '/';
									}
								}
								const isBareMap = curlyBraceType === CurlyBraceType.None && XsltTokenDiagnostics.isOperandExpected(prevToken);
								if (isBareMap) {
									// XPath 4.0 map constructor without the 'map' keyword, e.g. { 'a': 1 }
									curlyBraceType = CurlyBraceType.Map;
									setContextItemProp = !!prevToken && (prevToken.value === '!' || prevToken.value === '/');
									if (!XsltTokenDiagnostics.isXPath40(docType)) {
										token.error = ErrorType.MapConstructorRequiresXPath40;
										problemTokens.push(token);
									}
								}
								const stackItem: XPathData = { token: token, variables: inScopeXPathVariablesList, preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined, curlyBraceType };
								if (curlyBraceType === CurlyBraceType.Map) {
									stackItem.awaitingMapKey = true;
								}
								if (setContextItemProp) {
									stackItem.hasContextItem = true;
								}
								if (curlyBraceType === CurlyBraceType.Map && (token.error || prevToken?.error)) {
									stackItem.followsError = true;
								}
								if (isBareMap) {
									stackItem.isBareMap = true;
								}
								if (prevToken?.tokenType === TokenLevelState.anonymousFunction) {
									// XPath 4.0 focus function, e.g. fn { @code }
									stackItem.hasContextItem = true;
								}
								xpathStack.push(stackItem);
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
								if (prevToken?.tokenType === TokenLevelState.function || (withinTypeDeclarationAttr && prevToken && 
									(this.typesWithMaxArity2.includes(prevToken.value) || this.typesWithArity1.includes(prevToken.value) || this.typesInXPath4_specialArgs.includes(prevToken.value)))) {
									functionToken = prevToken;
								} else if (prevToken?.tokenType === TokenLevelState.variable) {
									// TODO: check arity of variables of type 'function'
									incrementFunctionArity = false;
								}
							// intentionally no-break;	
							case CharLevelState.lPr:
								let hasContextItem = false;
								if (prevToken) {
									if (isBrackets || isSquareBr) {
										// e.g. brackets /div/(@class) or predicate (array constructor) /div![@class]
										hasContextItem = prevToken.charType === CharLevelState.sep && (prevToken.value === '/' || prevToken.value === '!');
										if (!hasContextItem) hasContextItem = prevToken.tokenType === TokenLevelState.simpleType;
										if (!hasContextItem && index > 2 && (prevToken.tokenType === TokenLevelState.function || prevToken.tokenType === TokenLevelState.variable)) {
											const prevToken2 = allTokens[index - 2];
											hasContextItem = prevToken2.charType === CharLevelState.sep && (prevToken2.value === '/' || prevToken2.value === '!');
										}
									}
									if (!isBrackets && !hasContextItem) {
										hasContextItem = XsltTokenDiagnostics.providesContext(prevToken);
									}
								}
								let xpathItem: XPathData = { token: token, variables: inScopeXPathVariablesList, preXPathVariable: preXPathVariable, xpathVariableCurrentlyBeingDefined: xpathVariableCurrentlyBeingDefined, hasContextItem };
								if (functionToken) {
									xpathItem.function = functionToken;
									if (incrementFunctionArity) {
										xpathItem.functionArity = 1;
										incrementFunctionArity = false;
									} else {
										xpathItem.functionArity = 0;
									}
								}
								xpathStack.push(xpathItem);
								preXPathVariable = false;
								inScopeXPathVariablesList = [];
								xpathVariableCurrentlyBeingDefined = false;
								break;
							case CharLevelState.rB:
							case CharLevelState.rPr:
							case CharLevelState.rBr:
								if (xpathCharType === CharLevelState.rB && xpathStack.length > 0) {
									const lastStackToken = xpathStack[xpathStack.length - 1];
									const ctx = lastStackToken.token.context;
									if (ctx) {
										const isIfExpr = ctx.tokenType === TokenLevelState.complexExpression && ctx.value === 'if';
										if (isIfExpr) {
											const tokenAfterIf = XsltTokenDiagnostics.nextNonCommentToken(allTokens, index);
											const isBracedAction = !!tokenAfterIf && (tokenAfterIf.charType === CharLevelState.lBr || (tokenAfterIf.charType === CharLevelState.dSep && tokenAfterIf.value === '{}'));
											if (isBracedAction) {
												// XPath 4.0 braced action: if ($condition) { ... } has no 'then' or 'else'
												ifThenStack.pop();
												if (!XsltTokenDiagnostics.isXPath40(docType)) {
													tokenAfterIf['error'] = ErrorType.BracedIfRequiresXPath40;
													problemTokens.push(tokenAfterIf);
												}
											} else if (tokenAfterIf && tokenAfterIf.value !== 'then') {
												tokenAfterIf['error'] = ErrorType.XPathIfAwaitingThen;
												problemTokens.push(tokenAfterIf);
											}
										}
									}
								}

								if (xpathStack.length > 1) {
									let deleteCount = 0;
									for (let i = xpathStack.length - 1; i > -1; i--) {
										const sv = xpathStack[i].token.value;
										if (sv === 'return' || sv === 'else' || sv === 'satisfies') {
											deleteCount++;
										} else {
											break;
										}
									}
									if (deleteCount > 0) {
										xpathStack.splice(xpathStack.length - deleteCount);
									}
								}

								if (xpathStack.length > 0) {
									let poppedData = xpathStack.pop();
									if (poppedData) {
										if (poppedData.token.value === 'then') {
											poppedData.token['error'] = ErrorType.BracketNesting;
											problemTokens.push(poppedData.token);
										} else if (xpathCharType === CharLevelState.rB && poppedData.token.context?.tokenType !== TokenLevelState.simpleType && poppedData.token.context?.tokenType === TokenLevelState.anonymousFunction) {
											let hasProblem = false;
											if (index === allTokens.length - 1) {
												hasProblem = true;
											} else {
												let foundDeclaration = XsltTokenDiagnostics.findFunctionDeclaration(allTokens, index);
												hasProblem = !foundDeclaration;
											}
											if (hasProblem) {
												const t = poppedData.token.context!;
												t.error = ErrorType.AnonymousFunctionSyntax;
												problemTokens.push(t);
											}
										}

										let regexSpecial = false;
										inScopeXPathVariablesList = poppedData.variables;
										preXPathVariable = poppedData.preXPathVariable;
										xpathVariableCurrentlyBeingDefined = poppedData.xpathVariableCurrentlyBeingDefined;
										if (poppedData.function && poppedData.functionArity !== undefined) {
											if (prevToken?.charType !== CharLevelState.lB) {
												if (poppedData.functionArity !== undefined) {
													poppedData.functionArity++;
													const functionName = poppedData.function.value;
													const isRegexGroup = functionName === 'regex-group';
													if (insideGlobalFunction && (isRegexGroup || functionName === 'current-merge-group') && poppedData.functionArity === 1) {
														const contextInstruction = isRegexGroup ? 'xsl:matching-substring' : 'xsl:merge-action';
														const elementContextOK = elementStack.find((item) => item.symbolName === contextInstruction);
														if (!elementContextOK) {
															poppedData.function.error = isRegexGroup ? ErrorType.MissingContextItemForRegex : ErrorType.MissingContextItemForMerge;
															if (prevToken?.tokenType) {
																const prevToken2 = allTokens[index - 2];
																if (prevToken2.charType === CharLevelState.lB) {
																	poppedData.function.value = functionName + `(${prevToken.value})`;
																} else {
																	const startPos = new vscode.Position(poppedData.function.line, poppedData.function.startCharacter + poppedData.function.length);
																	const endPos = new vscode.Position(token.line, token.startCharacter);
																	const argString = document.getText(new vscode.Range(startPos, endPos));
																	poppedData.function.value = functionName + `(${argString})`;
																}
															}
															regexSpecial = true;
															problemTokens.push(poppedData.function);
														}
													}
												}
											}
											if (!(regexSpecial || withinTypeDeclarationAttr)) {
												let { isValid, qFunctionName, fErrorType } = XsltTokenDiagnostics.isValidFunctionName(docType, xpathPrefixes(), xsltPrefixesToURIs, poppedData.function, checkedGlobalFnNames, poppedData.functionArity, XsltTokenDiagnostics.isInOverride(elementStack));
												if (!isValid) {
													poppedData.function['error'] = fErrorType;
													poppedData.function['value'] = qFunctionName;
													problemTokens.push(poppedData.function);
												}
											}
										}
									} else {
										inScopeXPathVariablesList = [];
										preXPathVariable = false;
										xpathVariableCurrentlyBeingDefined = false;
									}
								}
								if (token.error && !isXPathError) {
									// any error should already have been added by lexer:
									problemTokens.push(token);
								}
								break;
							case CharLevelState.sep:
								if (token.value === ',') {
									if (xpathStack.length > 0) {
										let xp = xpathStack[xpathStack.length - 1];
										if (xp.functionArity !== undefined) {
											xp.functionArity++;
										}
										if (xp.isRangeVar) {
											preXPathVariable = xp.preXPathVariable;
										}
										let nonBracketedThen = -1;
										for (let i = xpathStack.length - 1; i > -1; i--) {
											const xpathItem = xpathStack[i].token;
											const val = xpathItem.value;
											if (!(val === 'return' || val === 'else' || val === 'satisfies' || val === 'then')) {
												break;
											} else if (val === 'then') {
												nonBracketedThen = i;
											}
										}
										if (nonBracketedThen > -1) {
											//xpathStack.splice(nonBracketedThen, 1);
											token['error'] = ErrorType.ExpectedElseAfterThen;
											problemTokens.push(token);
										}
										const sv = xp.token.value;
										if (sv === 'return' || sv === 'else' || sv === 'satisfies') {
											let poppedData = xpathStack.pop();
											if (poppedData) {
												inScopeXPathVariablesList = poppedData.variables;
												if (sv === 'else') {
													preXPathVariable = poppedData.preXPathVariable;
												} else {
													// todo: if after a return AND a ',' prePathVariable = true; see $pos := $c.
													preXPathVariable = false;
												}
												xpathVariableCurrentlyBeingDefined = false;
											}
										}
									}
									xpathVariableCurrentlyBeingDefined = false;
								}
								break;
							case CharLevelState.dSep:
								const isEmptyBracketsToken = token.value === '()';
								// function() is a test for a function with no parameters, when it has a return type, e.g. function() as xs:string
								const isNoParamsFunctionTest = prevToken?.value === 'function' && allTokens[index + 1]?.value === 'as';
								if (withinTypeDeclarationAttr && isEmptyBracketsToken && (prevToken?.value === 'function' || prevToken?.tokenType === TokenLevelState.simpleType) && prevToken?.value !== 'record' && !isNoParamsFunctionTest) {
									prevToken['error'] = ErrorType.XPathTypeEmptyArity;
									problemTokens.push(prevToken);
								} else if (isEmptyBracketsToken && prevToken?.tokenType === TokenLevelState.function) {
									const fnArity = incrementFunctionArity ? 1 : 0;
									incrementFunctionArity = false;
									let { isValid, qFunctionName, fErrorType } = XsltTokenDiagnostics.isValidFunctionName(docType, xpathPrefixes(), xsltPrefixesToURIs, prevToken, checkedGlobalFnNames, fnArity, XsltTokenDiagnostics.isInOverride(elementStack));
									if (!isValid) {
										prevToken['error'] = fErrorType;
										prevToken['value'] = qFunctionName;
										problemTokens.push(prevToken);
									} else if (fnArity === 0) {
										const isCurrentFunction = prevToken.value === 'current';
										if (!isGroupingAttribute && !XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction, isCurrentFunction, rootOperandContext)) {
											if (FunctionData.contextFunctions.indexOf(prevToken.value) > -1) {
												const prevToken2 = allTokens[index - 2];
												if (isCurrentFunction) {
													prevToken.error = ErrorType.MissingContextItemForCurrent;
													prevToken.value += '()';
													problemTokens.push(prevToken);
												} else if (!(prevToken2.value === '/' || prevToken2.value === '!' || prevToken2.value === '//')) {
													let newTokenError = ErrorType.MissingContextItemForFn;
													const fnName = prevToken.value;
													if (fnName === 'position') {
														newTokenError = ErrorType.MissingContextItemForPosition;
													} else if (fnName === 'last') {
														newTokenError = ErrorType.MissingContextItemForLast;
													}
													prevToken.error = newTokenError;
													prevToken.value += '()';
													problemTokens.push(prevToken);
												}
											} else if (FunctionData.contextGroupingFunctions.indexOf(prevToken.value) > -1) {
												prevToken.error = ErrorType.MissingContextItemForGrouping;
												prevToken.value += '()';
												problemTokens.push(prevToken);
											} else if (insideGlobalFunction) {
												if (prevToken.value === 'current-merge-key' || prevToken.value === 'current-merge-key-array' || prevToken.value === 'current-merge-group') {
													if (!elementStack.find((es) => es.symbolName === 'xsl:merge-action')) {
														prevToken.error = ErrorType.MissingContextItemForMerge;
														prevToken.value += '()';
														problemTokens.push(prevToken);
													}
												}
											}
										}
									}
								} else if (isEmptyBracketsToken && prevToken?.tokenType === TokenLevelState.variable) {
									// TODO: check arity of variable of type 'function'
									incrementFunctionArity = false;
								} else if (isEmptyBracketsToken && prevToken?.tokenType === TokenLevelState.complexExpression && prevToken.value === 'if') {
									token.error = ErrorType.XPathConditionExpected;
									problemTokens.push(token);
								} else if (isEmptyBracketsToken && prevToken?.tokenType === TokenLevelState.anonymousFunction) {
									let foundDeclaration = XsltTokenDiagnostics.findFunctionDeclaration(allTokens, index);
									if (!foundDeclaration) {
										prevToken.error = ErrorType.AnonymousFunctionSyntax;
										problemTokens.push(prevToken);
									}
								} else if (isEmptyBracketsToken && prevToken?.charType === CharLevelState.dSep && prevToken.value === '()') {
									const prevToken2 = XsltTokenDiagnostics.prevNonCommentToken(allTokens, index - 1);
									let isError = false;
									if (prevToken2) {
										if (prevToken2.tokenType === TokenLevelState.function) {
											const v2 = prevToken2.value;
											// current() is only built-in fn that may return a function:
											isError = !v2.includes(':') && v2 !== 'current';
										}
									}
									if (isError) {
										token.error = ErrorType.XPathUnexpected;
										problemTokens.push(token);
									}
								} else if (token.value === '=>' || token.value === '=!>') {
									incrementFunctionArity = true;
								}
								break;
						}
						break;
					case TokenLevelState.nodeType:
						if ((token.value === 'fn' || token.value === 'jnode') && XsltTokenDiagnostics.checkItemTypeVersion(token, docType, hasItemTypes)) {
							problemTokens.push(token);
						} else if (token.value === 'get' && !token.error && !XsltTokenDiagnostics.isXPath40(docType)) {
							token.error = ErrorType.NodeTestRequiresXPath40;
							problemTokens.push(token);
						} else if (token.value === '*' && XsltTokenDiagnostics.enclosingTypeName(xpathStack) === 'record' && (prevToken?.value === '(' || prevToken?.value === ',')) {
							// Saxon 13 has dropped extensible record types, e.g. record(*) or record(a, *) - a '*' where a field
							// would be, not an occurrence indicator, e.g. in record(ids as my:id*)
							token.error = ErrorType.ExtensibleRecordType;
							problemTokens.push(token);
						}
						const isChoiceOccurrence = prevToken?.charType === CharLevelState.rB && token.charType === CharLevelState.lName &&
							(token.value === '?' || token.value === '*' || token.value === '+');
						if (token.error) {
							// already reported
						} else if (isChoiceOccurrence && !withinTypeDeclarationAttr) {
							// e.g. castable as (xs:date | xs:time)? - only '?' is permitted for 'cast as' and 'castable as'
							const castOperator = XsltTokenDiagnostics.typeOperatorBeforeParen(allTokens, index - 1);
							if (token.value !== '?' && (castOperator === 'cast' || castOperator === 'castable')) {
								token.error = ErrorType.XPathTypeName;
								problemTokens.push(token);
							}
						} else if (token.value === ':*' && prevToken && !prevToken.error) {
							let pfx = prevToken.tokenType === TokenLevelState.attributeNameTest ? prevToken.value.substring(1) : prevToken.value;
							if (xpathPrefixes().indexOf(pfx) === -1 && pfx !== 'xml') {
								prevToken['error'] = ErrorType.XPathPrefix;
								problemTokens.push(prevToken);
							}
						} else if (!withinTypeDeclarationAttr) {
							XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
						}
						if (prevToken && insideGlobalFunction && !isGroupingAttribute) {
							const prevToken2 = allTokens[index - 2];
							if (!withinTypeDeclarationAttr && !isGroupingAttribute && !XsltTokenDiagnostics.isRequiredNodeTypeContext(prevToken, prevToken2) && !XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction, false, rootOperandContext)) {
								if (!(token.value === '?' || token.value === '+' || (token.value === '*' && prevToken.value === ')' || prevToken.value === '()' || prevToken.value === 'as')) &&
									!XsltTokenDiagnostics.isWithinKindTest(xpathStack, allTokens, index)) {
									token.error = ErrorType.MissingContextItemGeneral;
									problemTokens.push(token);
								}
							}
						}
						break;
					case TokenLevelState.attributeNameTest:
					case TokenLevelState.nodeNameTest:
					case TokenLevelState.mapNameLookup:
						if (isPlaceholder) {
							token.error = ErrorType.Placeholder;
							problemTokens.push(token);
						} else if (token.error && token.error !== ErrorType.XPathIfAwaitingThen) {
							problemTokens.push(token);
						} else {
							let tokenValue;
							let validationType;
							let skipValidation = false;
							if (xpathTokenType !== TokenLevelState.attributeNameTest) {
								// XSLT 4.0: a type pattern's type, e.g. xs:integer in match="~xs:integer"
								tokenValue = token.value.startsWith('~') ? token.value.substring(1) : token.value;
								validationType = ValidationType.PrefixedName;
							} else {
								tokenValue = token.value;
								validationType = ValidationType.AttributeNameTest;
								skipValidation = token.value === '@xml' || token.value === '@*';
							}
							if (!skipValidation) skipValidation = xpathTokenType === TokenLevelState.mapNameLookup && xpathCharType === CharLevelState.sep; // for '*' lookup
							if (!skipValidation) {
								let validateResult = XsltTokenDiagnostics.validateName(tokenValue, validationType, docType, xpathPrefixes());
								if (validateResult !== NameValidationError.None) {
									token['error'] = validateResult === NameValidationError.NameError ? ErrorType.XPathName : ErrorType.XPathPrefix;
									token['value'] = token.value;
									token['tagElementId'] = tagElementId;
									problemTokens.push(token);
								}
							}
						}
						XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
						break;
					case TokenLevelState.functionNameTest:
						if (token.value.startsWith('#')) {
							// XPath 4.0 QName literal, e.g. #xml:lang
							// with a prefix - not an EQName, e.g. #Q{http://example.com/}name
							const qNamePrefixEnd = token.value.startsWith('#Q{') ? -1 : token.value.indexOf(':');
							const qNamePrefix = qNamePrefixEnd === -1 ? '' : token.value.substring(1, qNamePrefixEnd);
							if (!XsltTokenDiagnostics.isXPath40(docType)) {
								token.error = ErrorType.QNameLiteralRequiresXPath40;
								problemTokens.push(token);
							} else if (qNamePrefix !== '' && qNamePrefix !== 'xml' && xpathPrefixes().indexOf(qNamePrefix) === -1) {
								token.error = ErrorType.XPathPrefix;
								problemTokens.push(token);
							} else {
								XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
							}
							break;
						}
						let { isValid, qFunctionName, fErrorType } = XsltTokenDiagnostics.isValidFunctionName(docType, xpathPrefixes(), xsltPrefixesToURIs, token, checkedGlobalFnNames, undefined, XsltTokenDiagnostics.isInOverride(elementStack));
						if (!isValid) {
							token['error'] = fErrorType;
							token['value'] = qFunctionName;
							problemTokens.push(token);
						}
						break;
					case TokenLevelState.function:
						XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
						break;
					case TokenLevelState.number:
						if (!XsltTokenDiagnostics.isXPath40(docType) && XsltTokenDiagnostics.isXPath40Number(token.value)) {
							token.error = ErrorType.NumberRequiresXPath40;
							problemTokens.push(token);
						} else if (XsltTokenDiagnostics.validateNumber(token.value)) {
							XsltTokenDiagnostics.checkTokenIsExpected(prevToken, token, problemTokens);
							XsltTokenDiagnostics.checkCodepointArgument(token, prevToken, allTokens[index - 2], allTokens[index + 1], problemTokens);
						} else {
							token.error = ErrorType.XPathNumber;
							problemTokens.push(token);
						}
						break;
					case TokenLevelState.simpleType:
						let tValue = token.value;
						let tParts = tValue.split(':');
						let isValidType = false;
						// in an 'as' attribute, the name test of element(...) or attribute(...) - a name, a wildcard such as my:* or
						// *:para, or a union of them - or its type annotation, after a comma, e.g. xs:untyped in element(*, xs:untyped)
						const kindTestPart = withinTypeDeclarationAttr ? XsltTokenDiagnostics.kindTestPart(allTokens, index) : undefined;
						const isNodeName = kindTestPart === 'name';
						// the target of processing-instruction(...), e.g. processing-instruction(pi) - an NCName, not a type
						const kindTest = prevToken?.charType === CharLevelState.lB ? allTokens[index - 2] : undefined;
						if (kindTest?.tokenType === TokenLevelState.nodeType && kindTest.value === 'processing-instruction') {
							isValidType = /^[\p{L}_][\p{L}\p{N}._\-·̀-ͯ‿⁀]*$/u.test(tValue);
							if (!isValidType) {
								token['error'] = ErrorType.XMLName;
								problemTokens.push(token);
							}
						} else if (isNodeName) {
							isValidType = true;
							// the prefix of a wildcard, e.g. my:*, must be declared - there's none for *:para, or a local name after Q{...}
							const wildcardPrefix = /^([\w.-]+):\*$/.exec(tValue);
							const nameToCheck = /^\*:[\w.-]+$/.test(tValue) ? tValue.substring(2) : wildcardPrefix ? wildcardPrefix[1] + ':x' : tValue;
							let validationError = XsltTokenDiagnostics.validateName(nameToCheck, ValidationType.Name, docType, xpathPrefixes(), undefined);
							if (validationError !== NameValidationError.None) {
								token['error'] = validationError === NameValidationError.NameError ? ErrorType.XMLName : validationError === NameValidationError.NamespaceError ? ErrorType.XMLXMLNS : ErrorType.XSLTInstrUnexpected;
								token['value'] = tValue;
								problemTokens.push(token);
							}
						} else if ((tValue === '*' || tValue === '?' || tValue === '+') && index > 2 && prevToken?.tokenType === TokenLevelState.simpleType &&
							!(prevToken.value === '*' || prevToken.value === '?' || prevToken.value === '+')) {
							// occurrence indicator on the type in 'treat as', 'instance of', 'cast as' or 'castable as' - e.g. 5 instance of xs:integer+
							// only '?' is permitted for the single type in 'cast as' and 'castable as'
							const typeOperator = allTokens[index - 3].value;
							isValidType = tValue === '?' || !(typeOperator === 'cast' || typeOperator === 'castable');
						} else if ((withinTypeDeclarationAttr || XsltTokenDiagnostics.isAnonymousFunctionParams(stackItem)) && (tValue === '*' || tValue === '?' || tValue === '+' || tValue.startsWith('~'))) {
							// e.g. xs:integer* don't check name - also valid for an anonymous function's inline 'as' type declaration, e.g. function($i as xs:integer*) {...}
							isValidType = true;
						} else if (prevToken?.tokenType === TokenLevelState.uriLiteral) {
							// the local name of an EQName, e.g. Q{http://www.w3.org/2001/XMLSchema}string - not checked
							isValidType = true;
						} else if (tParts.length === 1) {
							let nextToken = allTokens.length > index + 1 ? allTokens[index + 1] : null;

							if (nextToken && (nextToken.charType === CharLevelState.lB || (nextToken.charType === CharLevelState.dSep && nextToken.value === '()'))) {
								isValidType = Data.nodeTypes.indexOf(tParts[0]) > -1;
								if (!isValidType) {
									isValidType = Data.nonFunctionTypes.indexOf(tParts[0]) > -1 || tParts[0] === 'fn';
								}
								if (isValidType && XsltTokenDiagnostics.checkItemTypeVersion(token, docType, hasItemTypes)) {
									problemTokens.push(token);
									isTypeError = true;
								}
							} else {
								// XPath 4.0 named item type, declared with xsl:item-type
								isValidType = (XsltTokenDiagnostics.isXPath40(docType) || hasItemTypes) && globalItemTypeNames.includes(tValue);
								if (!isValidType && (tagXPathDefaultNamespace ?? elementStack[elementStack.length - 1]?.xpathDefaultNamespace) === 'http://www.w3.org/2001/XMLSchema') {
									// an unprefixed type name is in the default namespace for types, e.g. 'string' with
									// xpath-default-namespace="http://www.w3.org/2001/XMLSchema"
									// xs:NOTATION has no constructor function, but is valid in e.g. 'instance of' (Saxon reports a cast to it)
									isValidType = tValue === 'numeric' || tValue === 'anyAtomicType' || tValue === 'NOTATION' || FunctionData.schema.indexOf(tValue + '#1') > -1;
								}
							}
						} else if (tParts.length === 2) {
							// Schematron: a prefix that's known, but doesn't apply here, e.g. xs declared with xmlns, not sch:ns
							let nsType = schPrefixes && !xpathPrefixes().includes(tParts[0]) ? undefined : xsltPrefixesToURIs.get(tParts[0]);
							if (nsType !== undefined) {
								if (nsType === XSLTnamespaces.XMLSchema) {
									const part2 = tParts[1];
									if (part2 === 'numeric' || part2 === 'anyAtomicType' || part2 === 'NOTATION') {
										isValidType = true;
									} else if (kindTestPart === 'type' && (part2 === 'untyped' || part2 === 'anyType' || part2 === 'anySimpleType')) {
										// the type annotation of an element or attribute, e.g. element(*, xs:untyped)
										isValidType = true;
									} else {
										isValidType = FunctionData.schema.indexOf(tParts[1] + '#1') > -1;
									}
								} 
							} else if (xpathPrefixes().indexOf(tParts[0]) !== -1) {
								// the namespace prefix is declared: in XSLT 4.0 the type must be declared with xsl:item-type,
								// except for the type annotation in element(*, my:type) - schema-aware processing is not supported
								const isTypeAnnotation = ['element', 'attribute', 'schema-element', 'schema-attribute'].includes(XsltTokenDiagnostics.enclosingTypeName(xpathStack) ?? '');
								isValidType = !hasItemTypes || isTypeAnnotation || globalItemTypeNames.includes(tValue);
								if (!isValidType) {
									token.error = ErrorType.UndeclaredItemType;
									problemTokens.push(token);
								}
							}
						}
						if (!isValidType && !token.error) {
							token['error'] = ErrorType.XPathTypeName;
							problemTokens.push(token);
						}
						break;
					case TokenLevelState.entityRef:
						if (token.error) {
							problemTokens.push(token);
						} else {
							const { error, entityName } = XsltTokenDiagnostics.validateEntityRef(token.value, dtdEnded, inheritedPrefixes, doctypeEntities.declared, isXML11);
							if (error !== undefined) {
								token['error'] = error;
								token['value'] = entityName;
								problemTokens.push(token);
							}
						}
						break;
				}
				if (index === lastTokenIndex && !token.error) {
					if (token.tokenType === TokenLevelState.operator) {
						XsltTokenDiagnostics.checkFinalXPathToken(token, allTokens, index, problemTokens);
					}
					if (xpathStack.length > 0 && !token.error) {
						let disallowedStackItem: BaseToken | undefined;
						for (let index = xpathStack.length - 1; index > -1; index--) {
							const trailingToken = xpathStack[index].token;
							const tv = trailingToken.value;
							const allowedToken = (tv === 'return' || tv === 'else' || tv === 'satisfies');
							if (!allowedToken) {
								disallowedStackItem = trailingToken;
								break;
							}
						}
						if (disallowedStackItem) {
							disallowedStackItem['error'] = ErrorType.BracketNesting;
							problemTokens.push(disallowedStackItem);
						}
					}
					if (token.tokenType === TokenLevelState.string && !token.error) {
						XPathLexer.checkStringLiteralEnd(token);
						if (token.error) {
							problemTokens.push(token);
						}

					}
				}
				if (!token.error && prevToken?.charType === CharLevelState.dSep && (prevToken.value === '=>' || prevToken.value === '=!>')) {
					let isValid = false;
					// an EQName's URI, before the function's local name, e.g. => Q{http://www.w3.org/2005/xpath-functions/map}find('a')
					const isEQNameFunction = xpathTokenType === TokenLevelState.uriLiteral && allTokens[index + 1]?.tokenType === TokenLevelState.function;
					if (xpathTokenType !== TokenLevelState.function && !isEQNameFunction) {
						// the implicit first argument only applies to a static function call, not to a dynamic call
						incrementFunctionArity = false;
					}
					if (xpathCharType === CharLevelState.lB || xpathTokenType === TokenLevelState.function || isEQNameFunction) {
						isValid = true;
					} else if (xpathTokenType === TokenLevelState.anonymousFunction || xpathTokenType === TokenLevelState.functionNameTest ||
						xpathCharType === CharLevelState.lPr || xpathCharType === CharLevelState.lBr ||
						(xpathTokenType === TokenLevelState.operator && (token.value === 'map' || token.value === 'array'))) {
						// XPath 4.0 dynamic call on an inline function, named function reference, map or array constructor
						isValid = true;
					} else if (xpathTokenType === TokenLevelState.variable) {
						if (allTokens.length > index + 2) {
							const nextToken = allTokens[index + 1];
							isValid = (nextToken.charType === CharLevelState.lB || (nextToken.charType === CharLevelState.dSep) && nextToken.value === '()');
						}
					}
					if (!isValid) {
						token['error'] = ErrorType.FunctionAfterArrowOp;
						problemTokens.push(token);
					}
				}
			}
			prevToken = token.tokenType === TokenLevelState.comment ? prevToken : token;
			if (index === lastTokenIndex) {
				// xml is not well-nested if items still on the stack at the end
				// but report errors and try to keep some part of the tree:
				if (token.tokenType === TokenLevelState.complexExpression) {
					token['error'] = ErrorType.XPathAwaiting;
					problemTokens.push(token);
				}
				if (elementStack.length > 0) {
					let usedtoken = false;
					while (elementStack.length > 0) {
						if (tagElementName === 'xsl:function') insideGlobalFunction = false;
						let poppedData = elementStack.pop()!;
						inheritedPrefixes = poppedData.namespacePrefixes;
						let endToken: BaseToken;
						if (poppedData) {
							if (usedtoken) {
								// use final token as we don't know what the end token is 
								// but reduce lendth by one on each iteration - so its well nested
								endToken = token;
								endToken.length = endToken.length - 1;
							} else {
								endToken = token;
								usedtoken = true;
							}
							addUnclosedElementProblem(poppedData);
							let symbol = XsltTokenDiagnostics.createSymbolFromElementTokens(symbolName(poppedData.symbolName), poppedData.symbolID, poppedData.identifierToken, endToken);
							if (symbol !== null) {
								if (elementStack.length > 0) {
									elementStack[elementStack.length - 1].childSymbols.push(symbol);
								} else {
									topLevelSymbols.push(symbol);
								}
							}
						}
					}
				}
			}
		});
		XsltTokenDiagnostics.checkAccumulatorsApplicable(globalInstructionData, importedInstructionData, problemTokens);
		problemTokens = XsltTokenDiagnostics.withoutGuardedFunctions(problemTokens, document, documentText);
		problemTokens = XsltTokenDiagnostics.withoutStaticallyExcluded(problemTokens, document, documentText);
		// and the variable references that aren't resolved, e.g. one in xsl:value-of select="$v" use-when="false()"
		unresolvedXsltVariableReferences = XsltTokenDiagnostics.withoutStaticallyExcluded(unresolvedXsltVariableReferences, document, documentText);
		// and a variable reference whose expanded name is that of a variable or parameter declared in the module, or imported,
		// with another prefix for the namespace, e.g. $new:me for txt:me (variable-1012) - or as an EQName, e.g. $pvar2 for
		// Q{}pvar2 (call-template-0703) - its scope isn't checked
		if (unresolvedXsltVariableReferences.length > 0) {
			namesMarkup = namesMarkup ?? RecordTypes.blankMarkup(documentText);
			const declarations = [...namesMarkup.matchAll(RecordTypes.xsltPattern(/<xsl:(?:variable|param)\s[^>]*?\bname\s*=\s*("[^"]*"|'[^']*')/g, namesMarkup))]
				.filter((match) => match[1].includes(':') || match[1].includes('{'));
			// inside each start tag, for its own namespace declarations
			const declarationBindings = bindingsAt(declarations.map((match) => match.index! + 1));
			const declared = new Set(declarations.map((match, i) => ModulePrefixes.expandedName(match[1].slice(1, -1).trim(), declarationBindings[i])));
			importedInstructionData.filter((instruction) => instruction.type === GlobalInstructionType.Variable || instruction.type === GlobalInstructionType.Parameter)
				.forEach((instruction) => declared.add(ModulePrefixes.expandedName(instruction.name, instruction.prefixBindings)));
			unresolvedXsltVariableReferences = unresolvedXsltVariableReferences.filter((token) => declared.size === 0 ||
				!declared.has(expandedNameAt(token.value.replace(/^\$/, ''), token)));
		}
		if (hasItemTypes) {
			XsltTokenDiagnostics.checkItemTypeDeclarations(globalInstructionData, importedInstructionData, itemTypeDeclarations, xsltPrefixesToURIs, document.uri.fsPath, problemTokens);
		}
		if (docType === DocumentTypes.SCH && unresolvedXsltVariableReferences.length > 0) {
			// Schematron: an abstract pattern's parameters, e.g. $ctx, and the variables abstract rules and the rules extending
			// them share (see schVariableAllowances)
			const allowances = XsltTokenDiagnostics.schVariableAllowances(documentText);
			// and SchXslt2's own variable $schxslt:phase - the phase it validates with - with the prefix sch:ns declares
			const schxsltPrefixes = [...schNamespaces!].filter(([, uri]) => uri === 'http://dmaus.name/ns/2023/schxslt').map(([prefix]) => `$${prefix}:phase`);
			unresolvedXsltVariableReferences = unresolvedXsltVariableReferences.filter((token) => {
				const offset = document.offsetAt(new vscode.Position(token.line, token.startCharacter));
				const name = token.value.replace(/^\$/, '');
				return !allowances.some(({ start, end, names }) => offset > start && offset < end && (!names || names.has(name))) && !schxsltPrefixes.includes(token.value) &&
					!schContext?.variables.has(name);
			});
		}
		if (docType === DocumentTypes.SCH && document.uri.scheme === 'file' && /<(?:[\w.-]+:)?(?:include|extends)\b/.test(documentText)) {
			// Schematron: a variable used in a file the schema includes isn't unused
			const usedInIncludes = SchIncludes.instance.namesUsedIn(document.fileName);
			xsltVariableDeclarations = xsltVariableDeclarations.filter((token) => !usedInIncludes.has(document.getText(new vscode.Range(token.line, token.startCharacter, token.line, token.startCharacter + token.length)).replace(/^["']|["']$/g, '').trim()));
		}
		if (docType === DocumentTypes.XPROC) {
			const external = XProcScope.externalOptions(documentText);
			// a reference to an option or variable in scope with another prefix for its namespace, or as an EQName, e.g. $m:opt for
			// my:opt - which isn't unused then
			unresolvedXsltVariableReferences = unresolvedXsltVariableReferences.filter((token) => {
				const name = token.value.replace(/^\$/, '');
				const expandedName = /[:{]/.test(name) ? expandedNameAt(name, token) : name;
				const variable = XProcScope.variablesAt(documentText, tokenOffset(token)).find((v) => v.expandedName === expandedName);
				if (variable) {
					external.push({ start: variable.start, end: documentText.indexOf('>', variable.start) });
				}
				return !variable;
			});
			xsltVariableDeclarations = xsltVariableDeclarations.filter((token) => {
				const offset = document.offsetAt(new vscode.Position(token.line, token.startCharacter));
				return !external.some(({ start, end }) => offset > start && offset < end);
			});
			if (XProcLexing.isVersion1Root(parseXml(documentText))) {
				// XProc 1.0 isn't supported: only problems with its XML are reported
				xsltVariableDeclarations = [];
				unresolvedXsltVariableReferences = [];
				problemTokens = problemTokens.filter((token) => XsltTokenDiagnostics.xmlErrors.has(token.error!));
			}
		}
		let variableRefDiagnostics = XsltTokenDiagnostics.getDiagnosticsFromUnusedVariableTokens(document, xsltVariableDeclarations, unresolvedXsltVariableReferences, includeOrImport);
		if (docType === DocumentTypes.XSLT && !hasItemTypes) {
			XsltTokenDiagnostics.checkNotesBeforeXSLT40(document, problemTokens);
		}
		if (docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) {
			XsltTokenDiagnostics.checkSaxonTypeAliases(document, problemTokens);
		}
		if (docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) {
			XsltTokenDiagnostics.checkIterateOrder(document, problemTokens);
			XsltTokenDiagnostics.checkInstructionStructure(document, problemTokens);
			XsltTokenDiagnostics.checkPatternOperators(document, allTokens, problemTokens);
			XsltTokenDiagnostics.checkDocumentationNotes(document, itemTypeDeclarations, problemTokens);
			XsltTokenDiagnostics.checkNoteReferences(document, globalInstructionData.concat(importedInstructionData), problemTokens);
		}
		if (isQueryPattern) {
			// the query file's tokens are those of one expression (see XPathSemanticTokensProvider.expressionTokens)
			XsltTokenDiagnostics.checkPatternTokens(allTokens.filter((t) => t.tokenType !== TokenLevelState.comment), problemTokens);
		}
		if (docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) {
			XsltTokenDiagnostics.checkApplyTemplatesModes(document, problemTokens);
			XsltTokenDiagnostics.checkModesApplied(document, globalInstructionData, importedInstructionData, problemTokens);
		}
		// duplicate literal keys in map constructors, and in the xsl:map-entry children of an xsl:map
		const allXPathTokens = allTokens.filter((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber);
		RecordTypes.checkMapConstructorKeys(allXPathTokens, problemTokens);
		XsltTokenDiagnostics.checkBracedURILiterals(document, allXPathTokens, problemTokens);
		if (!XsltTokenDiagnostics.isXPath40(docType)) {
			XsltTokenDiagnostics.checkKindTestNames(allXPathTokens, problemTokens);
		}
		if (documentText.includes(RecordTypes.xsltTag(documentText, 'map'))) {
			RecordTypes.duplicateMapEntryKeys(documentText, RecordTypes.blankMarkup(documentText)).forEach((duplicate) => {
				const position = document.positionAt(duplicate.offset);
				const error = duplicate.handled ? ErrorType.MapEntryKeyDuplicateHandled : ErrorType.MapEntryKeyDuplicate;
				problemTokens.push({ line: position.line, startCharacter: position.character, length: duplicate.key.length, value: duplicate.key, tokenType: 0, error });
			});
		}
		// the options maps of built-in functions, e.g. parse-json($json, map { 'liberal': true() }), and system-property() names -
		// in any XSLT version. Saxon reports an option it doesn't recognize only with syntax extensions: for XSLT 4.0, or item types
		{
			const xpathTokens = allTokens.filter((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber);
			RecordTypes.optionReferences = [];
			RecordTypes.checkOptionArguments(xpathTokens, XsltTokenDiagnostics.isXPath40(docType) || hasItemTypes, problemTokens);
			XsltTokenDiagnostics.checkSystemPropertyNames(xpathTokens, RecordTypes.xsltPrefix(documentText), problemTokens);
			XsltTokenDiagnostics.optionReferences.set(document.uri.toString(), RecordTypes.optionReferences);
			RecordTypes.optionReferences = [];
		}
		// record and enumeration types - before XSLT 4.0 too, when item types are available
		if (XsltTokenDiagnostics.isXPath40(docType) || hasItemTypes) {
			const xpathTokens = allTokens.filter((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber);
			if (XsltTokenDiagnostics.isXPath40(docType)) {
				// XPath 4.0: the value of a typed let binding, e.g. let $p as person := { ... }
				RecordTypes.checkLetBindings(xpathTokens, (range) => XsltTokenDiagnostics.textForTokenRange(document, xpathTokens, range), itemTypeDeclarations, problemTokens);
			}
			// the arguments of calls of user-defined functions, e.g. cx:area({ ... }) or cx:area(shape := { ... })
			const allGlobals = globalInstructionData.concat(importedInstructionData);
			RecordTypes.checkFunctionArguments(xpathTokens, {
				paramType: (name, arity, position, keyword) => XsltTokenDiagnostics.parameterType(allGlobals, GlobalInstructionType.Function, name, arity, position, keyword),
				variableType: (token) => argumentVariableTypes.get(token),
				returnType: (name, arity) => allGlobals.find((g) => g.type === GlobalInstructionType.Function && g.name === name && XslLexer.functionArityMatches(g, arity))?.returnType
			}, itemTypeDeclarations, problemTokens);
			if (docType !== DocumentTypes.XPath) {
				// the values of XSLT instructions - an XPath document has none
				XsltTokenDiagnostics.checkInstructionValues(document, allTokens, allGlobals, itemTypeDeclarations, problemTokens);
			}
			if (docType === DocumentTypes.XSLT40 && documentText.includes(RecordTypes.xsltTag(documentText, 'record'))) {
				// xsl:record is XSLT 4.0
				XsltTokenDiagnostics.checkRecordInstructions(document, allTokens, allGlobals, itemTypeDeclarations, problemTokens);
			}
			if (XsltTokenDiagnostics.isXPath40(docType)) {
				// xsl:switch is XSLT 4.0
				XsltTokenDiagnostics.checkSwitches(document, allTokens, argumentVariableTypes, allGlobals, itemTypeDeclarations, problemTokens);
			}
			// duplicate record field names and enumeration values
			RecordTypes.checkTypeDuplicates(xpathTokens, problemTokens);
		}
		// the record field references, for hover and go to definition - the offsets only apply to this document
		XsltTokenDiagnostics.recordFieldReferences.set(document.uri.toString(), RecordTypes.fieldReferences);
		RecordTypes.fieldReferences = [];
		XsltTokenDiagnostics.enumValueReferences.set(document.uri.toString(), RecordTypes.enumValueReferences);
		RecordTypes.enumValueReferences = [];
		XsltTokenDiagnostics.itemTypeAsRanges.set(document.uri.toString(), RecordTypes.itemTypeAsRanges);
		RecordTypes.itemTypeAsRanges = [];
		RecordTypes.itemTypeOffsets = new Map<string, number>();
		// a lexical '<' in XPath within XML, marked by the lexer on any type of token
		const reportedTokens = new Set(problemTokens);
		allTokens.forEach((token) => {
			if ((token.error === ErrorType.XPathLessThanInAttribute || token.error === ErrorType.XPathLessThanTagStart) && !reportedTokens.has(token)) {
				problemTokens.push(token);
			}
		});
		problemTokens = XsltTokenDiagnostics.withoutQuoteCascades(allTokens, problemTokens);
		if (schNamespaces) {
			// Schematron: a prefix of a type, function or name that sch:ns doesn't declare - once, e.g. not both as an undeclared
			// prefix and an invalid type for xs:integer(@n), and saying why, as one declared with xmlns doesn't apply
			const prefixErrors = [ErrorType.XPathTypeName, ErrorType.XPathFunctionNamespace, ErrorType.XPathPrefix];
			const reported = new Set<string>();
			problemTokens = problemTokens.filter((token) => {
				const value = token.value.replace(/^@/, '');
				const colon = value.indexOf(':');
				const prefix = colon > 0 && !value.startsWith('Q{') ? value.substring(0, colon) : undefined;
				if (!token.error || !prefixErrors.includes(token.error) || !prefix || prefix === 'xml' || schNamespaces.has(prefix)) {
					return true;
				}
				const position = `${token.line}:${token.startCharacter}`;
				if (reported.has(position)) {
					return false;
				}
				reported.add(position);
				token.error = ErrorType.SchNsPrefix;
				token.value = prefix;
				return true;
			});
		}
		let allDiagnostics = XsltTokenDiagnostics.appendDiagnosticsFromProblemTokens(variableRefDiagnostics, problemTokens);
		if (docType === DocumentTypes.XPROC) {
			// a step type is recorded as the function XML Calabash makes for it (see XProcScope.stepFunctions)
			allDiagnostics.forEach((d) => d.message = d.message.replace(/^XSLT: Duplicate function name and arity: '(.*)#\d+'$/, "XProc: XS0036: the step type '$1' is declared more than once"));
			allDiagnostics = allDiagnostics.filter((d, i) => !d.message.startsWith('XProc: XS0036') || allDiagnostics.findIndex((e) => e.message === d.message && e.range.isEqual(d.range)) === i);
			// how steps are used, compared with their declarations: options and input ports - and other elements' attributes
			allDiagnostics.push(...XProcProblems.problems(document), ...XProcHrefs.problems(document));
		}
		if ((docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) && StaticHrefs.hasUnresolved(documentText)) {
			XsltTokenDiagnostics.allowForUnresolvedImports(allDiagnostics);
		}
		if ((docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40) && !testingAsAttribute) {
			// template rules whose union patterns' branches have different default priorities: XSLT 4.0 changes the rule chosen
			allDiagnostics.push(...UnionPatternPriority.problems(document, docType === DocumentTypes.XSLT40 || !!languageConfig.isVersion4));
		}
		if (docType === DocumentTypes.SCH) {
			// the XSLT SchXslt2 ignores, or doesn't run, e.g. xsl:variable in a rule or xsl:value-of in a message
			allDiagnostics.push(...SchXslt2Checks.problems(document));
			// references to patterns, rules, diagnostics and properties that aren't declared, or aren't of the right kind
			allDiagnostics.push(...SchReferences.problems(document));
			// the attributes ISO Schematron requires that elements are missing, e.g. a rule's context
			allDiagnostics.push(...SchRequired.problems(document));
			// with an XQuery query binding, a rule context that's a relative path: selects from the document node only
			allDiagnostics.push(...SchXQueryContext.problems(document));
		}
		if (docType === DocumentTypes.DCP) {
			// an element with none of literalValue, parameterRef and xpath, or more than one
			allDiagnostics.push(...DcpValueAttributes.problems(document));
			// parameters in an XPath evaluated on the input documents - reported once, by DcpParameters, not also as unresolved -
			// and a booleanParameter's defaultValue that isn't true or false
			const inputXPaths = DcpParameters.inputXPaths(documentText);
			if (inputXPaths.length > 0) {
				allDiagnostics = allDiagnostics.filter((d) => {
					const offset = document.offsetAt(d.range.start);
					return !(documentText.charAt(offset) === '$' && inputXPaths.some((v) => offset >= v.start && offset <= v.end));
				});
			}
			allDiagnostics.push(...DcpParameters.problems(document));
		}
		if (docType === DocumentTypes.XSPEC) {
			// the files it refers to that aren't found
			allDiagnostics.push(...XSpecHrefs.problems(document));
			// the required global parameters of the stylesheet tested that aren't set
			const xspecPrefix = /<(?:([\w.-]+):)?description\b/.exec(document.getText())?.[1] ?? '';
			allDiagnostics.push(...XSpecGlobalParams.problems(document, xspecPrefix, importedInstructionData));
			// x:expect elements XSpec 4 stops the run for, which XSpec before 1.0 ran
			allDiagnostics.push(...XSpecCompat.problems(document));
			// an x:like with no scenario with its label, or more than one, or one enclosing it
			allDiagnostics.push(...XSpecLike.problems(document));
			// the attributes XSpec requires that elements are missing, e.g. x:variable's name
			allDiagnostics.push(...XSpecRequired.problems(document));
			// an x:expect whose select uses $x:result - a test written in select
			allDiagnostics.push(...XSpecExpectResult.problems(document));
			// a Schematron test's expectation for an assertion, report or rule the schema doesn't have
			allDiagnostics.push(...XSpecSchematron.problems(document));
			// a focus attribute: every other scenario in the file is pending
			allDiagnostics.push(...XSpecFocus.problems(document));
			// scenarios, or expectations, with the same label in one scenario - the report shows the same name for both
			allDiagnostics.push(...XSpecDuplicateLabels.problems(document));
			// a function called with a number of parameters it isn't declared with, when the stylesheet tested is known
			if (xspecScope?.testsStylesheet) {
				const arities = new Map<string, number[]>();
				checkedGlobalFnNames.concat(xspecExternalFnNames).forEach((nameWithArity) => {
					const hash = nameWithArity.lastIndexOf('#');
					const name = nameWithArity.substring(0, hash);
					arities.set(name, [...(arities.get(name) ?? []), Number(nameWithArity.substring(hash + 1))]);
				});
				XSpecCallArity.problems(documentText, (name) => arities.get(name)).forEach((problem) => {
					const start = document.positionAt(problem.offset);
					allDiagnostics.push(new vscode.Diagnostic(new vscode.Range(start, start.translate(0, problem.length)), problem.message, vscode.DiagnosticSeverity.Error));
				});
			}
			// with run-as="external", a function of the stylesheet tested called in an XPath expression: why it's not found
			if (xspecExternalFnNames.length > 0) {
				allDiagnostics.forEach((d) => {
					const call = /^XPath: Function: '(.*)' with (\d+) arguments not found$/.exec(d.message);
					if (call && xspecExternalFnNames.includes(`${call[1]}#${call[2]}`)) {
						d.message = `XSpec: with run-as="external", the function '${call[1]}' of the stylesheet tested can't be called in an XPath expression - only with x:call, as the stylesheet isn't imported into the test runner`;
					}
				});
			}
			// a package can't be imported into the test runner, as XSpec imports the stylesheet tested by default
			const stylesheetHref = xspecScope?.packageName && !xspecScope.isExternal ? XSpecHrefs.find(documentText, document.fileName).find((href) => href.element === 'description' && href.attribute === 'stylesheet') : undefined;
			if (stylesheetHref) {
				allDiagnostics.push(new vscode.Diagnostic(new vscode.Range(document.positionAt(stylesheetHref.start), document.positionAt(stylesheetHref.end)),
					`XSpec: '${stylesheetHref.value}' is the package ${xspecScope!.packageName} - XSpec can only test a package with run-as="external" on x:description`, vscode.DiagnosticSeverity.Error));
			}
			// a stylesheet tested, or a helper's, that uses a package: the runner imports it, and xsl:use-package can't be in an imported stylesheet
			if (!xspecScope?.packageName) {
				allDiagnostics.push(...XSpecUsePackage.problems(document));
			}
			// the problems with XSpec's elements and attributes, as XSpec's
			allDiagnostics.forEach((d) => d.message = d.message
				.replace(/^XSLT: instruction: (\S+) not valid in this context/, 'XSpec: element $1 is not allowed here')
				.replace(/^XSLT: Invalid attribute on element/, 'XSpec: Invalid attribute on element')
				.replace(/^XSLT: Invalid XSLT name/, 'XSpec: Invalid name')
				.replace(/^XSLT: xsl:template with name '(.*)' not found$/, "XSpec: template '$1' not found in the stylesheet under test")
				.replace(/^XSLT: xsl:param '(.*)' is not declared for template '(.*)'$/, "XSpec: parameter '$1' is not declared for template '$2'")
				.replace(/^XSLT: No template rule has the mode '(.*)'$/, "XSpec: mode '$1' not found in the stylesheet under test"));
		}
		// the quick fixes for missing record fields
		const recordFixes = new Map<string, RecordFix>();
		problemTokens.forEach((token) => {
			if (token.recordFix) {
				allDiagnostics.filter((d) => (d.code === DiagnosticCode.recordFieldMissing || d.code === DiagnosticCode.recordFieldUnknown || d.code === DiagnosticCode.switchCasesMissing || d.code === DiagnosticCode.noteParamsMissing || d.code === DiagnosticCode.noteFieldsMissing || d.code === DiagnosticCode.noteValuesMissing || d.code === DiagnosticCode.noteVariablesMissing || d.code === DiagnosticCode.noteRequiresXSLT40 || d.code === DiagnosticCode.enumValueDuplicate) && d.range.start.line === token.line && d.range.start.character === token.startCharacter)
					.forEach((d) => recordFixes.set(XsltTokenDiagnostics.recordFixKey(d.range, d.message), token.recordFix!));
			}
		});
		XsltTokenDiagnostics.recordFixes.set(document.uri.toString(), recordFixes);
		if (nonXsltRootToken && (docType === DocumentTypes.XSLT || docType === DocumentTypes.XSLT40)) {
			// its content isn't XSLT, so its xsl: elements and XPath aren't checked as such: one problem, on the root
			const root = nonXsltRootToken;
			const rootName = XsltTokenDiagnostics.getTextForToken(root.line, root, document).trim();
			return [new vscode.Diagnostic(new vscode.Range(root.line, root.startCharacter, root.line, root.startCharacter + root.length),
				`XSLT: The root element '${rootName}' isn't xsl:stylesheet, xsl:transform or xsl:package, or a simplified stylesheet (a literal result element with xsl:version) - the file isn't checked as XSLT`,
				vscode.DiagnosticSeverity.Warning)];
		}
		return allDiagnostics;
	};

	private static findFunctionDeclaration(allTokens: BaseToken[], index: number) {
		const nextToken = XsltTokenDiagnostics.nextNonCommentToken(allTokens, index)?.value;
		let foundDeclaration = (nextToken === '{' || nextToken === '{}');
		if (!foundDeclaration && nextToken === 'as') {
			// crude test to get '{' in next 20 tokens
			// allows for fairly complex types like map{map(xs:string, xs:string)}
			// without texting the type properly
			for (let i = 1; i < 30; i++) {
				const b = XsltTokenDiagnostics.nextNonCommentToken(allTokens, index + i);
				if (!b || b.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber) {
					break;
				}
				const s = b?.value;
				if (s) {
					foundDeclaration = (s === '{' || s === '{}');
					if (foundDeclaration) {
						break;
					}
				} else {
					break;
				}
			}
		}
		return foundDeclaration;
	}

	private static addProblemIfMissingContextSC(insideGlobalFunction: boolean, tagElementName: string, tagAttributeSymbols: vscode.DocumentSymbol[], elementStack: ElementData[], xpathStack: XPathData[], startTagToken: XSLTToken, problemTokens: BaseToken[]) {
		if (insideGlobalFunction && (tagElementName === 'xsl:copy' || tagElementName === 'xsl:apply-templates')) {
			const selectAttr = tagAttributeSymbols.find((item) => item.name === 'select');
			if (!selectAttr && !XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction)) {
				const instrToken = startTagToken;
				instrToken.value = tagElementName;
				instrToken.error = ErrorType.MissingContextItemForInstr;
				problemTokens.push(instrToken);
			}
		}
	}

	private static addProblemIfMissingContext(insideGlobalFunction: boolean, tagElementName: string, poppedData: ElementData, elementStack: ElementData[], xpathStack: XPathData[], problemTokens: BaseToken[]) {
		if (insideGlobalFunction && (tagElementName === 'xsl:copy' || tagElementName === 'xsl:apply-templates')) {
			const attributes = poppedData.childSymbols.find((item) => item.kind === vscode.SymbolKind.Array && item.name === 'attributes');
			const selectAttr = attributes ? attributes.children.find((item) => item.name === 'select') : undefined;
			if (!selectAttr && !XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction)) {
				const instrToken = poppedData.identifierToken;
				instrToken.value = tagElementName;
				instrToken.error = ErrorType.MissingContextItemForInstr;
				problemTokens.push(instrToken);
			}
		}
	}

	private static addCallTemplateProbIfMissingContext(insideGlobalFunction: boolean, instrToken: XSLTToken, tagElementName: string, elementStack: ElementData[], xpathStack: XPathData[], problemTokens: BaseToken[]) {
		if (insideGlobalFunction && tagElementName === 'xsl:call-template') {
			if (!XsltTokenDiagnostics.contextItemExists(elementStack, xpathStack, insideGlobalFunction)) {
				instrToken.value = tagElementName;
				instrToken.error = ErrorType.MissingContextItemForCallTemplate;
				problemTokens.push(instrToken);
			}
		}
	}

	private static contextItemExists(elementStack: ElementData[], xpathStack: XPathData[], insideGlobalFunction: boolean, forFunctionNamedCurrent = false, rootOperandContext: OperandContext = {}) {
		if (!insideGlobalFunction) return true;

		const foundForEach = elementStack.find((item) => item.symbolName === 'xsl:for-each' || item.symbolName === 'xsl:for-each-group' ||
			item.symbolName === 'xsl:source-document' || item.symbolName === 'xsl:merge-source' || item.symbolName === 'xsl:merge-action' ||
			item.symbolName === 'xsl:iterate' || item.symbolName === 'xsl:copy' || item.symbolName === 'xsl:analyze-string' || item.symbolName === 'xsl:perform-sort');
		if (foundForEach) return true;
		let foundContextBracketsOrPredicate: boolean;
		if (forFunctionNamedCurrent) {
			// need to ignore predicates, pipeline and simple map operators from xpath stack
			foundContextBracketsOrPredicate = !!xpathStack.find((item) => item.token.charType !== CharLevelState.lPr && item.hasContextItem === true);
		} else {
			const hasOperandContext = (item: OperandContext) => item.hasPipelineContext === true || item.hasSimpleMapContext === true;
			foundContextBracketsOrPredicate = hasOperandContext(rootOperandContext) || !!xpathStack.find((item) => item.hasContextItem === true || hasOperandContext(item));
		}
		return foundContextBracketsOrPredicate;
	}

	// xsl:item-type declarations in this document:
	// - XTSE4030: no two with the same name and import precedence - i.e. in this document, or in a module it includes (a module it imports
	//   has lower precedence, so a declaration here overrides it). Saxon 13 doesn't report this, and uses the last declaration, so it's a warning
	// - the name must not be in a reserved namespace, e.g. xs:point (Saxon 13 reports XTSE0080)
	// - XTSE4035: a named item type must not refer to itself, directly or through other named item types
	private static checkItemTypeDeclarations(globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], itemTypeDeclarations: Map<string, string>,
		xsltPrefixesToURIs: Map<string, XSLTnamespaces>, documentPath: string, problemTokens: BaseToken[]) {
		const localItemTypes = globalInstructionData.filter((g) => g.type === GlobalInstructionType.ItemType);
		const includedPaths = globalInstructionData.filter((g) => g.type === GlobalInstructionType.Include).map((g) => HrefPaths.toPath(g.name, documentPath)).filter((p) => p !== undefined);
		const includedItemTypeNames = importedInstructionData.filter((g) => g.type === GlobalInstructionType.ItemType && g.href && includedPaths.includes(path.resolve(g.href))).map((g) => g.name);
		const reservedNamespaces = [XSLTnamespaces.XMLSchema, XSLTnamespaces.XPath, XSLTnamespaces.XSLT, XSLTnamespaces.Map, XSLTnamespaces.Array, XSLTnamespaces.Math];
		const seenNames: string[] = [];
		localItemTypes.forEach((itemType) => {
			const prefix = itemType.name.includes(':') ? itemType.name.substring(0, itemType.name.indexOf(':')) : undefined;
			const nsType = prefix ? xsltPrefixesToURIs.get(prefix) : undefined;
			if (nsType !== undefined && reservedNamespaces.includes(nsType)) {
				problemTokens.push({ ...itemType.token, error: ErrorType.ItemTypeReservedNamespace, value: itemType.name });
			} else if (XsltTokenDiagnostics.isCircularItemType(itemType.name, itemTypeDeclarations)) {
				problemTokens.push({ ...itemType.token, error: ErrorType.ItemTypeCircular, value: itemType.name });
			} else if (seenNames.includes(itemType.name) || includedItemTypeNames.includes(itemType.name)) {
				problemTokens.push({ ...itemType.token, error: ErrorType.ItemTypeDuplicate, value: itemType.name });
			}
			seenNames.push(itemType.name);
		});
	}

	// true if the named item type refers to itself, e.g. record(a as t) for t, or through other named item types
	private static isCircularItemType(name: string, itemTypeDeclarations: Map<string, string>) {
		const referencedNames = (typeName: string) => {
			const declaredType = itemTypeDeclarations.get(typeName);
			if (!declaredType) {
				return [];
			}
			// the item type names in the 'as' attribute - lexed as a type declaration, so record field names aren't included
			const tokens = new XPathLexer().analyse(declaredType, ExitCondition.None, { line: 0, startCharacter: 0, documentOffset: 0 }, true);
			return tokens.filter((t) => t.tokenType === TokenLevelState.simpleType && itemTypeDeclarations.has(t.value)).map((t) => t.value);
		};
		const visited = new Set<string>();
		const pending = referencedNames(name);
		while (pending.length > 0) {
			const next = pending.pop()!;
			if (next === name) {
				return true;
			}
			if (!visited.has(next)) {
				visited.add(next);
				pending.push(...referencedNames(next));
			}
		}
		return false;
	}

	// an accumulator is only applicable to the principal source document if it's listed in the initial mode's use-accumulators
	// (otherwise XTDE3362 is raised at run time), or to an xsl:source-document or xsl:merge-source tree if listed there -
	// it's applicable to documents loaded with doc() etc. regardless. So a warning, for accumulators declared in this document
	// that aren't listed in any use-accumulators attribute, here or in an included or imported module
	private static checkAccumulatorsApplicable(globalInstructionData: GlobalInstructionData[], importedInstructionData: GlobalInstructionData[], problemTokens: BaseToken[]) {
		const usedNames = globalInstructionData.concat(importedInstructionData).filter((g) => g.type === GlobalInstructionType.AccumulatorUse).map((g) => g.name);
		if (usedNames.includes('#all')) {
			return;
		}
		globalInstructionData.filter((g) => g.type === GlobalInstructionType.Accumulator && !usedNames.includes(g.name)).forEach((accumulator) => {
			problemTokens.push({ ...accumulator.token, error: ErrorType.AccumulatorNotApplicable, value: accumulator.name });
		});
	}

	// an xsl:function with no content - only xsl:param and xsl:note children, whitespace and comments - always returns an
	// empty sequence: reported whatever its 'as' - when that requires an item, e.g. xs:string, Saxon reports a static
	// type error (XTTE0780)
	private static checkFunctionContent(functionContent: { token: BaseToken, name: string, hasContent: boolean }, problemTokens: BaseToken[]) {
		if (!functionContent.hasContent) {
			problemTokens.push({ ...functionContent.token, value: functionContent.name, error: ErrorType.FunctionResultEmpty });
		}
	}

	private static textForTokenRange(document: vscode.TextDocument, allTokens: BaseToken[], range: [number, number]) {
		const first = allTokens[range[0]];
		const last = allTokens[range[1]];
		return document.getText(new vscode.Range(first.line, first.startCharacter, last.line, last.startCharacter + last.length));
	}

	// the xsl:variable or xsl:param in scope with the name, not including globals - these are resolved from the global instruction data
	private static findLocalVariable(name: string, inScopeVariablesList: VariableData[], elementStack: ElementData[], globalVariableData: VariableData[]) {
		const findIn = (list: VariableData[]) => {
			for (let i = list.length - 1; i > -1; i--) {
				if (list[i].name === name) {
					return list[i];
				}
			}
			return undefined;
		};
		let found = findIn(inScopeVariablesList);
		for (let i = elementStack.length - 1; !found && i > -1; i--) {
			if (elementStack[i].variables !== globalVariableData) {
				found = findIn(elementStack[i].variables);
			}
		}
		return found;
	}

	private static isAnonymousFunctionParams(item: XPathData | undefined): item is XPathData {
		// within the parameter list of an inline function: function($a, $b) or fn($a, $b) - not a function type, e.g.
		// function(*) in function($a) as function(*) { ... }
		const ctx = item?.token.context;
		return !!ctx && item?.token.charType === CharLevelState.lB && (ctx.value === 'function' || ctx.value === 'fn') && ctx.tokenType === TokenLevelState.anonymousFunction;
	}

	private static functionNamesWithArity(instruction: GlobalInstructionData) {
		// e.g. ['f:add#1', 'f:add#2'] for a function with one required and one optional parameter
		const total = instruction.idNumber;
		const optionalCount = instruction.memberOptional ? instruction.memberOptional.filter((o) => o).length : 0;
		const names: string[] = [];
		for (let arity = total - optionalCount; arity <= total; arity++) {
			names.push(instruction.name + '#' + arity);
		}
		return names;
	}

	private static addUserFunctionParams(userFunctionParams: Map<string, string[][]>, instruction: GlobalInstructionData) {
		const paramLists = userFunctionParams.get(instruction.name) ?? [];
		paramLists.push(instruction.memberNames ?? []);
		userFunctionParams.set(instruction.name, paramLists);
	}

	private static checkOptionalParams(instruction: GlobalInstructionData, docType: DocumentTypes, problemTokens: BaseToken[]) {
		// XSLT 4.0: optional function parameters, xsl:param required="no", must follow any required parameters
		const optional = instruction.memberOptional ?? [];
		const tokens = instruction.memberTokens ?? [];
		const names = instruction.memberNames ?? [];
		let optionalFound = false;
		optional.forEach((isOptional, i) => {
			const paramToken = tokens[i];
			if (!paramToken) {
				return;
			}
			paramToken.value = names[i] ?? paramToken.value;
			if (isOptional && docType !== DocumentTypes.XSLT40) {
				paramToken.error = ErrorType.OptionalParamRequiresXSLT40;
				problemTokens.push(paramToken);
			} else if (!isOptional && optionalFound) {
				paramToken.error = ErrorType.RequiredParamAfterOptional;
				problemTokens.push(paramToken);
			}
			optionalFound = optionalFound || isOptional;
		});
	}

	private static builtInParamNamesCache = new Map<typeof XPathFunctionDetails.data, Map<string, string[]>>();

	private static builtInParamNames(docType: DocumentTypes, functionName: string) {
		// parameter names from the function signatures, e.g. subsequence($input as item()*, $start as xs:numeric, ...)
		const data = XsltTokenDiagnostics.isXPath40(docType) ? XPathFunctionDetails.dataPlus40 : XPathFunctionDetails.data;
		let names = XsltTokenDiagnostics.builtInParamNamesCache.get(data);
		if (!names) {
			names = new Map();
			for (const item of data) {
				const params = XsltTokenDiagnostics.signatureParamNames(item.signature);
				names.set(item.name, (names.get(item.name) ?? []).concat(params));
			}
			XsltTokenDiagnostics.builtInParamNamesCache.set(data, names);
		}
		return names.get(functionName);
	}

	private static signatureParamNames(signature: string) {
		// the '$name' of each top-level parameter in the signature's parameter list
		const params: string[] = [];
		let depth = 0;
		for (let i = signature.indexOf('('); i > -1 && i < signature.length; i++) {
			const ch = signature[i];
			if (ch === '(' || ch === '[' || ch === '{') {
				depth++;
			} else if (ch === ')' || ch === ']' || ch === '}') {
				if (--depth === 0) {
					break;
				}
			} else if (ch === '$' && depth === 1) {
				const match = /^\$([\w.-]+)/.exec(signature.substring(i));
				if (match) {
					params.push(match[1]);
				}
			}
		}
		return params;
	}

	private static checkKeywordArgument(token: BaseToken, callItem: XPathData | undefined, docType: DocumentTypes, userFunctionParams: Map<string, string[][]>, xsltPrefixesToURIs: Map<string, XSLTnamespaces>) {
		if (!XsltTokenDiagnostics.isXPath40(docType)) {
			token.error = ErrorType.KeywordArgumentRequiresXPath40;
			return;
		}
		const functionToken = callItem?.function;
		if (!callItem || !functionToken) {
			return;
		}
		const keywordNames = callItem.keywordNames ?? [];
		if (keywordNames.includes(token.value)) {
			token.error = ErrorType.KeywordArgumentDuplicate;
			return;
		}
		callItem.keywordNames = keywordNames.concat([token.value]);
		// the known parameter names for the function, if any
		let paramNames: string[] | undefined;
		const userParams = userFunctionParams.get(functionToken.value);
		if (userParams) {
			paramNames = userParams.flat();
		} else {
			const parts = functionToken.value.split(':');
			const nsType = parts.length === 2 ? xsltPrefixesToURIs.get(parts[0]) : XSLTnamespaces.XPath;
			const prefix = nsType === XSLTnamespaces.Map ? 'map:' : nsType === XSLTnamespaces.Array ? 'array:' : nsType === XSLTnamespaces.Math ? 'math:' : nsType === XSLTnamespaces.XPath ? '' : undefined;
			if (prefix !== undefined) {
				paramNames = XsltTokenDiagnostics.builtInParamNames(docType, prefix + parts[parts.length - 1]);
			}
		}
		if (paramNames && !paramNames.includes(token.value)) {
			token.error = ErrorType.KeywordArgumentUnknown;
			token.value = token.value + '#' + functionToken.value;
		}
	}

	// the item type whose parentheses enclose the current token, e.g. 'record' for record(a as xs:string)
	private static enclosingTypeName(xpathStack: XPathData[]) {
		const lastStackEntry = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1] : undefined;
		if (!lastStackEntry || lastStackEntry.token.charType !== CharLevelState.lB) {
			return undefined;
		}
		return lastStackEntry.function ? lastStackEntry.function.value : lastStackEntry.token.context?.value;
	}

	private static isOptionalFieldMarker(token: BaseToken, prevToken: BaseToken | null) {
		// e.g. record(a? as xs:string, 'b c'? as xs:integer)
		return token.value === '?' && !!prevToken && (prevToken.tokenType === TokenLevelState.nodeNameTest || prevToken.tokenType === TokenLevelState.string);
	}

	// sets an error on an XPath 4.0 item type used with XPath 3.1, or an obsolete Saxon item type, returning true if set -
	// record and enumeration types are available before 4.0 when item types are (see ItemTypeSupport)
	private static checkItemTypeVersion(token: BaseToken, docType: DocumentTypes, hasItemTypes = false) {
		if (XsltTokenDiagnostics.obsoleteItemTypes.includes(token.value)) {
			token.error = ErrorType.ObsoleteItemType;
		} else if (XsltTokenDiagnostics.itemTypes40.includes(token.value) && !XsltTokenDiagnostics.isXPath40(docType) && !(hasItemTypes && (token.value === 'record' || token.value === 'enum'))) {
			token.error = ErrorType.ItemTypeRequiresXPath40;
		}
		return !!token.error;
	}

	// for the ')' at closeIndex, the operator before its '(', e.g. 'castable' for castable as (xs:date | xs:time)
	private static typeOperatorBeforeParen(allTokens: BaseToken[], closeIndex: number) {
		let depth = 0;
		for (let i = closeIndex; i > -1; i--) {
			const t = allTokens[i];
			if (t.charType === CharLevelState.rB) {
				depth++;
			} else if (t.charType === CharLevelState.lB && --depth === 0) {
				return i > 1 && allTokens[i - 1].value === 'as' ? allTokens[i - 2].value : undefined;
			}
		}
		return undefined;
	}

	// XSLT 4.0 stylesheets and XPath documents (e.g. .xpath files) use XPath 4.0
	// the configured Saxon jar is Saxon-HE, which has no XSLT 4.0 extensions
	private static isSaxonHEConfigured() {
		return SaxonTaskProvider.isSaxonHE(vscode.workspace.getConfiguration('XSLT.tasks').get<string>('saxonJar'));
	}

	private static isXPath40(docType: DocumentTypes) {
		return docType === DocumentTypes.XSLT40 || (docType === DocumentTypes.XPath && !XsltTokenDiagnostics.xpath31) || (docType === DocumentTypes.XSPEC && XsltTokenDiagnostics.xspecXPath40) ||
			(docType === DocumentTypes.SCH && XsltTokenDiagnostics.schXPath40);
	}

	// a Schematron schema's queryBinding, e.g. xslt3 - lower-case, as ISO Schematron compares it
	public static schQueryBinding(text: string) {
		return /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*<(?:[\w.-]+:)?(?:schema|library)\b[^>]*?\squeryBinding\s*=\s*(["'])\s*([^"']*?)\s*\1/.exec(text)?.[2]?.toLowerCase();
	}

	// whether an XSpec file's test runner is XSLT 4.0, as XSpec compiles it (x:xslt-version() in
	// src/compiler/base/util/compiler-misc-utils.xsl): x:description's xslt-version - 3.0 without it, whatever the version
	// of the stylesheet tested
	public static isXSpecXPath40(text: string) {
		const version = /<(?:[\w.-]+:)?description\b[^>]*?\sxslt-version\s*=\s*(["'])\s*([\d.]+)\s*\1/.exec(text)?.[2];
		return version !== undefined && parseFloat(version) >= 4;
	}

	private static isOperandExpected(prevToken: BaseToken | null) {
		// true if the previous token cannot end an operand - so a '{' here starts a map constructor rather than an enclosed expression
		// e.g. a function body, as in function($a) as xs:integer* { $a }, or the braced action in if ($a) { 1 }
		if (!prevToken || prevToken.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber || prevToken.tokenType === TokenLevelState.complexExpression) {
			return true;
		}
		if (prevToken.tokenType !== TokenLevelState.operator) {
			return false;
		}
		switch (prevToken.charType) {
			case CharLevelState.lB:
			case CharLevelState.lPr:
			case CharLevelState.lBr:
			case CharLevelState.sep:
				return true;
			case CharLevelState.dSep:
				return !(prevToken.value === '()' || prevToken.value === '[]' || prevToken.value === '{}' || prevToken.value === '..');
			case CharLevelState.lName:
				// e.g. 'and', 'div', 'to' - but not 'map' or 'array' which have their own braces
				return !(prevToken.value === 'map' || prevToken.value === 'array');
			default:
				return false;
		}
	}

	private static isEndOfOperand(token: BaseToken) {
		// used to distinguish a binary operator from a unary operator or wildcard
		if (token.tokenType !== TokenLevelState.operator) {
			return token.tokenType !== TokenLevelState.complexExpression;
		}
		return token.charType === CharLevelState.rB || token.charType === CharLevelState.rPr || token.charType === CharLevelState.rBr ||
			(token.charType === CharLevelState.dSep && (token.value === '()' || token.value === '[]' || token.value === '{}'));
	}

	private static providesContext(token: BaseToken) {
		const result =
			token.tokenType === TokenLevelState.attributeNameTest ||
			token.tokenType === TokenLevelState.nodeNameTest ||
			token.tokenType === TokenLevelState.nodeType ||
			token.tokenType === TokenLevelState.variable ||
			token.tokenType === TokenLevelState.mapNameLookup ||
			token.charType === CharLevelState.rB ||
			token.charType === CharLevelState.rPr ||
			(
				token.charType === CharLevelState.dSep && (token.value === '()' || token.value === '//')
			) ||
			(token.charType === CharLevelState.sep && token.value === '/');
		return result;
	}

	private static isRequiredNodeTypeContext(token: BaseToken, prevToken: BaseToken) {
		let result =
			(token.tokenType === TokenLevelState.nodeType) || // for case of text() - the () is a second nodeType token following the first
			(token.tokenType === TokenLevelState.attributeNameTest && token.value === '@') ||
			(token.charType === CharLevelState.dSep && (token.value === '::' || token.value === '//')) ||
			(token.charType === CharLevelState.sep && (token.value === '/' || token.value === '!'));
		if (!result) result = prevToken.tokenType === TokenLevelState.operator && prevToken.value === 'instance' && token.tokenType === TokenLevelState.operator && token.value === 'of';
		return result;
	}

	public static checkFinalXPathToken(prevToken: BaseToken, allTokens: BaseToken[], index: number, problemTokens: BaseToken[]) {
		let isValid = false;
		switch (prevToken.charType) {
			case CharLevelState.rB:
			case CharLevelState.rBr:
			case CharLevelState.rPr:
				isValid = true;
				break;
			case CharLevelState.dSep:
				isValid = prevToken.value === '()' || prevToken.value === '[]' || prevToken.value === '{}';
				break;
			default:
				if (prevToken.value === '%') {
					isValid = true;
				} else if (prevToken.value === '/' || prevToken.value === '.') {
					// these are ok provided that the previous token was XSLT or previous token was ,;
					let prevToken2 = allTokens[index - 2];
					// or the whole expression, e.g. '.' alone, as in an XPath query file
					let tokenBeforePrevWasXSLT = !prevToken2 || prevToken2.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber;
					isValid = tokenBeforePrevWasXSLT || (
						prevToken2.tokenType === TokenLevelState.operator &&
						prevToken2.charType !== CharLevelState.rB &&
						prevToken2.charType !== CharLevelState.rBr &&
						prevToken2.charType !== CharLevelState.rPr
					);
				}
				break;
		}
		if (!isValid) {
			prevToken['error'] = ErrorType.XPathOperatorUnexpected;
			problemTokens.push(prevToken);
		}
	}

	public static getExpectedElementNames(parentName: string, schemaQuery: SchemaQuery | undefined, elementStack: ElementData[]) {
		let expectedElements: string[] = [];
		let expectedAttributes: string[] | undefined = [];

		if (schemaQuery?.docType === DocumentTypes.DCP ||
			(parentName.startsWith('xsl:') && schemaQuery && schemaQuery.docType === DocumentTypes.XSLT) ||
			(parentName.startsWith('sch:') && schemaQuery && schemaQuery.docType === DocumentTypes.SCH) ||
			(parentName.startsWith('x:') && schemaQuery && schemaQuery.docType === DocumentTypes.XSPEC)) {
			const allExpected = schemaQuery.getExpected(parentName);
			const nameDetailArray = allExpected.elements;
			expectedElements = nameDetailArray.map(item => item[0]);
			// undefined: attribute names are not checked against the schema
			expectedAttributes = allExpected.anyAttribute ? undefined : allExpected.attrs;
		} else if (elementStack.length > 0) {
			expectedElements = elementStack[elementStack.length - 1].expectedChildElements;
		} else {
			expectedElements = [];
		}
		return [expectedElements, expectedAttributes] as [string[], string[] | undefined];
	}

	// an entity reference: a character reference, a predefined entity, or one declared in the DOCTYPE's internal subset
	// - any well-formed name when the DOCTYPE has declarations that can't be seen (declaredEntities null): in an
	// external DTD, or one a parameter entity reference brings in. The error, if any: an invalid name, or one that's
	// not declared
	// the only argument of char() or codepoints-to-string(), as an integer literal, e.g. char(0x1F): it must be a
	// codepoint of an XML character, or the call fails at run time (FOCH0001)
	private static checkCodepointArgument(token: BaseToken, prevToken: BaseToken | null | undefined, fnToken: BaseToken | undefined, nextToken: BaseToken | undefined, problemTokens: BaseToken[]) {
		if (prevToken?.value !== '(' || nextToken?.value !== ')' || fnToken?.tokenType !== TokenLevelState.function) {
			return;
		}
		const fnName = fnToken.value.startsWith('fn:') ? fnToken.value.substring(3) : fnToken.value;
		if (fnName !== 'char' && fnName !== 'codepoints-to-string') {
			return;
		}
		const digits = token.value.replace(/_/g, '');
		let codepoint: number;
		if (/^0[xX][0-9a-fA-F]+$/.test(digits)) {
			codepoint = parseInt(digits.substring(2), 16);
		} else if (/^0[bB][01]+$/.test(digits)) {
			codepoint = parseInt(digits.substring(2), 2);
		} else if (/^[0-9]+$/.test(digits)) {
			codepoint = parseInt(digits, 10);
		} else {
			return;
		}
		if (!XsltTokenDiagnostics.isXMLChar(codepoint, false)) {
			token.error = ErrorType.CodepointNotXMLChar;
			token.value = fnName + '(' + token.value + ')';
			problemTokens.push(token);
		}
	}

	// a comment's line (a multi-line comment has a token per line): '--' isn't allowed within it, nor a '-' just before its '-->'
	private static checkCommentHyphens(lineNumber: number, token: BaseToken, document: vscode.TextDocument, problemTokens: BaseToken[]) {
		const text = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
		const start = text.startsWith('<!--') ? 4 : 0;
		const end = text.endsWith('-->') && text.length - 3 >= start ? text.length - 3 : text.length;
		const body = text.substring(start, end);
		let at = body.indexOf('--');
		if (at < 0 && end < text.length && body.endsWith('-')) {
			at = body.length - 1;
		}
		if (at > -1) {
			problemTokens.push({ line: token.line, startCharacter: token.startCharacter + start + at, length: 2, value: '--', tokenType: token.tokenType, error: ErrorType.CommentDoubleHyphen });
		}
	}

	// a character XML allows: as a character reference, XML 1.1 allows control characters too (all but #x0)
	public static isXMLChar(codepoint: number, isXML11: boolean) {
		return (codepoint >= 0x20 && codepoint <= 0xD7FF) || codepoint === 0x9 || codepoint === 0xA || codepoint === 0xD ||
			(codepoint >= 0xE000 && codepoint <= 0xFFFD) || (codepoint >= 0x10000 && codepoint <= 0x10FFFF) ||
			(isXML11 && codepoint >= 0x1 && codepoint <= 0x1F);
	}

	private static validateEntityRef(entityName: string, dtdEnded: boolean, inheritedPrefixes: string[], declaredEntities: Set<string> | null, isXML11: boolean) {
		let error: ErrorType | undefined;
		if (entityName.length > 2 && entityName.endsWith(';')) {
			entityName = entityName.substring(1, entityName.length - 1);
			if (entityName.length > 1 && entityName.charAt(0) === '#') {
				let validNumber;
				if (entityName.charAt(1).toLocaleLowerCase() === 'x') {
					validNumber = /^#[Xx][0-9a-fA-F]+$/.test(entityName);
				} else {
					validNumber = /^#[0-9]+$/.test(entityName);
				}
				error = validNumber ? undefined : ErrorType.EntityName;
				if (validNumber) {
					const codepoint = parseInt(entityName.charAt(1).toLowerCase() === 'x' ? entityName.substring(2) : entityName.substring(1), entityName.charAt(1).toLowerCase() === 'x' ? 16 : 10);
					if (!XsltTokenDiagnostics.isXMLChar(codepoint, isXML11)) {
						error = ErrorType.CharRefNotXMLChar;
					}
				}
			} else if (XsltTokenDiagnostics.validateName(entityName, ValidationType.Name, DocumentTypes.Other, inheritedPrefixes) !== NameValidationError.None) {
				error = ErrorType.EntityName;
			} else if (XsltTokenDiagnostics.xmlChars.indexOf(entityName) > -1 || (dtdEnded && (declaredEntities === null || declaredEntities.has(entityName)))) {
				error = undefined;
			} else {
				error = dtdEnded ? ErrorType.EntityNotDeclared : ErrorType.EntityNotDeclaredNoDoctype;
			}
		} else {
			error = ErrorType.EntityName;
		}
		return { error, entityName };
	}

	// what a DOCTYPE's token tells of the entities it declares: the names <!ENTITY> declares, except parameter entities -
	// or, null, that there are declarations that can't be seen: an external DTD, named before the internal subset's
	// '[', or a parameter entity reference, e.g. %chars;, in the subset
	private static updateDeclaredEntities(xmlTokenType: XSLTokenLevelState, text: string, prevText: string, doctype: { inSubset: boolean; declared: Set<string> | null }) {
		if (doctype.declared === null) {
			return;
		}
		switch (xmlTokenType) {
			case XSLTokenLevelState.dtd:
			case XSLTokenLevelState.dtdEnd: {
				let subsetText = text;
				if (!doctype.inSubset) {
					const bracket = text.indexOf('[');
					if (bracket < 0) {
						return;
					}
					doctype.inSubset = true;
					subsetText = text.substring(bracket + 1);
				}
				if (/%[^\s%;"']+;/.test(subsetText)) {
					doctype.declared = null;
				}
				break;
			}
			case XSLTokenLevelState.dtdLiteral:
				if (!doctype.inSubset) {
					// a system or public identifier
					doctype.declared = null;
				}
				break;
			case XSLTokenLevelState.dtdEntityName:
				if (!/%\s*$/.test(prevText)) {
					doctype.declared.add(text);
				}
				break;
		}
	}

	// the problems without those for a function that isn't found, in an element - or within one - whose use-when tests that
	// it's available, e.g. use-when="function-available('saxon:line-number')": use-when is evaluated when the stylesheet is
	// compiled, so the call is either removed, or of a function that's available - whatever the processor
	private static withoutGuardedFunctions(problemTokens: BaseToken[], document: vscode.TextDocument, text: string): BaseToken[] {
		const unknownFunctions = problemTokens.filter((p) => p.error === ErrorType.XPathFunction || p.error === ErrorType.XPathFunctionNamespace);
		if (unknownFunctions.length === 0 || !/use-when/.test(text)) {
			return problemTokens;
		}
		const markup = RecordTypes.blankMarkup(text);
		const offsets = unknownFunctions.map((p) => document.offsetAt(new vscode.Position(p.line, p.startCharacter)));
		const sorted = [...offsets].sort((a, b) => a - b);
		const openElements = RecordTypes.openElementsAt(markup, sorted);
		const openAt = new Map(sorted.map((offset, i) => [offset, openElements[i]]));
		const guarded = new Set(unknownFunctions.filter((p, i) => {
			const name = p.value.split('#')[0];
			const guard = new RegExp(`function-available\\(\\s*(["'])${name.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\1`);
			// the element whose attribute or text has the call - a tag starting after its ancestors - and its ancestors
			const tagStart = markup.lastIndexOf('<', offsets[i]);
			const elements = (openAt.get(offsets[i]) ?? []).map((e) => e.offset).concat(tagStart > -1 ? [tagStart] : []);
			return elements.some((offset) => {
				const useWhen = RecordTypes.attributeOfElementAt(text, offset + 1, 'use-when') ?? RecordTypes.attributeOfElementAt(text, offset + 1, RecordTypes.xsltPrefix(text) + ':use-when');
				return useWhen !== undefined && guard.test(useWhen);
			});
		}));
		return problemTokens.filter((p) => !guarded.has(p));
	}

	// the problems without those on or within an element whose use-when is false whatever the processor and the static
	// parameters, e.g. use-when="false()": Saxon excludes the element when the stylesheet is compiled, so what's in it
	// isn't checked - it may be for a later version, or deliberately invalid (W3C tests use-when-0122, version-001)
	private static withoutStaticallyExcluded(problemTokens: BaseToken[], document: vscode.TextDocument, text: string): BaseToken[] {
		if (problemTokens.length === 0 || !/use-when/.test(text)) {
			return problemTokens;
		}
		const markup = RecordTypes.blankMarkup(text);
		const prefix = RecordTypes.xsltPrefix(text);
		const offsets = problemTokens.map((p) => document.offsetAt(new vscode.Position(p.line, p.startCharacter)));
		const sorted = [...new Set(offsets)].sort((a, b) => a - b);
		const openElements = RecordTypes.openElementsAt(markup, sorted);
		const openAt = new Map(sorted.map((offset, i) => [offset, openElements[i]]));
		const excluded = new Map<number, boolean>();
		const isExcluded = (elementOffset: number) => {
			let result = excluded.get(elementOffset);
			if (result === undefined) {
				const useWhen = RecordTypes.attributeOfElementAt(text, elementOffset + 1, 'use-when') ?? RecordTypes.attributeOfElementAt(text, elementOffset + 1, prefix + ':use-when');
				result = useWhen !== undefined && XsltTokenDiagnostics.isStaticallyFalse(useWhen, prefix);
				excluded.set(elementOffset, result);
			}
			return result;
		};
		return problemTokens.filter((p, i) => {
			// the element whose start tag has the problem - a tag starting after its ancestors - and its ancestors
			const tagStart = markup.lastIndexOf('<', offsets[i]);
			const elements = (openAt.get(offsets[i]) ?? []).map((e) => e.offset).concat(tagStart > -1 ? [tagStart] : []);
			return !elements.some(isExcluded);
		});
	}

	// whether a use-when expression is false for any processor and any static parameters: false(), a test for an XSLT
	// version later than 4.0, e.g. number(system-property('xsl:version')) >= 8.5, or element-available() for a name in the
	// XSLT namespace that isn't an XSLT instruction, e.g. element-available('xsl:new-8.5-feature')
	private static isStaticallyFalse(useWhen: string, xsltPrefix: string) {
		const value = useWhen.replace(/\s+/g, ' ').trim();
		if (/^(fn:)?false\(\)$/.test(value)) {
			return true;
		}
		const version = /^(?:number\( ?)?system-property\( ?(["'])[\w.-]+:version\1 ?\)(?: ?\))? ?(>=|>|ge|gt) ?(\d+(?:\.\d+)?)$/.exec(value);
		if (version) {
			const required = Number(version[3]);
			return version[2] === '>=' || version[2] === 'ge' ? required > 4.0 : required >= 4.0;
		}
		const available = /^element-available\( ?(["'])([\w.-]+):([\w.-]+)\1 ?\)$/.exec(value);
		return !!available && available[2] === xsltPrefix && !XsltTokenDiagnostics.xsltElementNames().has(`xsl:${available[3]}`);
	}

	private static xsltElementNamesCache: Set<string> | undefined;

	// the names of the XSLT 4.0 elements: declarations, instructions and the others, e.g. xsl:when
	private static xsltElementNames() {
		if (!XsltTokenDiagnostics.xsltElementNamesCache) {
			const schema = XSLTConfiguration.schemaData4;
			const names = new Set(Object.keys(schema.elements));
			Object.values(schema.substitutionGroups).forEach((group) => Object.keys(group.elements).forEach((name) => names.add(name)));
			XsltTokenDiagnostics.xsltElementNamesCache = names;
		}
		return XsltTokenDiagnostics.xsltElementNamesCache;
	}

	// within the parentheses of a kind test, e.g. the name or '*' in element(*), element(io:x) or attribute(*, xs:string) -
	// a name or wildcard there isn't a step of a path, so it doesn't need a context item
	private static isWithinKindTest(xpathStack: XPathData[], allTokens: BaseToken[], index: number) {
		const bracket = xpathStack.length > 0 ? xpathStack[xpathStack.length - 1].token : undefined;
		if (!bracket || bracket.value !== '(') {
			return false;
		}
		const bracketIndex = allTokens.lastIndexOf(bracket, index);
		const before = bracketIndex > 0 ? allTokens[bracketIndex - 1] : undefined;
		return !!before && before.tokenType === TokenLevelState.nodeType && XsltTokenDiagnostics.namedKindTests.has(before.value);
	}

	private static readonly namedKindTests = new Set(['element', 'attribute', 'schema-element', 'schema-attribute', 'document-node']);

	private static checkTokenIsExpected(prevToken: BaseToken | null, token: BaseToken, problemTokens: BaseToken[], overridType?: TokenLevelState) {
		if (token.error || token.charType === CharLevelState.mBt || token.charType === CharLevelState.rBt) {
			// string template middle/closing parts always follow the '}' of a variable part
			return;
		}
		let tokenType = overridType ? overridType : token.tokenType;
		let errorSingleSeparators: string[];
		if (tokenType === TokenLevelState.number) {
			errorSingleSeparators = ['|'];
		} else if (tokenType === TokenLevelState.string) {
			errorSingleSeparators = ['|', '+', '-', '*', '×', '÷'];
		} else {
			errorSingleSeparators = [];
		}
		let errDoubleSeparators;
		if (tokenType === TokenLevelState.nodeNameTest) {
			errDoubleSeparators = ['{}', '[]', '()'];
		} else if (tokenType === TokenLevelState.number || tokenType === TokenLevelState.string) {
			errDoubleSeparators = ['{}', '[]', '()', '*:', '::', '//'];
		} else if (tokenType === TokenLevelState.nodeType) {
			errDoubleSeparators = ['{}', '[]', '()', '*:'];
		} else {
			errDoubleSeparators = ['{}', '[]', '()', '*:', '::'];
		}
		if (prevToken) {
			let isXMLToken = prevToken.tokenType >= XsltTokenDiagnostics.xsltStartTokenNumber;
			if (!isXMLToken) {
				let isXPathError = false;
				if (prevToken.tokenType === TokenLevelState.complexExpression || prevToken.tokenType === TokenLevelState.entityRef) {
					// no error
				} else if (prevToken.tokenType === TokenLevelState.uriLiteral) {
					// a name test after a braced URI literal - a local name, or '*' for a wildcard, e.g. Q{urn:x}* - or a
					// function name, e.g. Q{urn:f}double(1)
					isXPathError = tokenType !== TokenLevelState.nodeNameTest && tokenType !== TokenLevelState.function &&
						!(token.value === '*' && tokenType === TokenLevelState.nodeType);
				} else if (prevToken.tokenType === TokenLevelState.nodeType) {
					if (token.value === '()') {
						isXPathError = prevToken.value.charAt(0) === '.';
					} else if (prevToken.value === '()' && tokenType === TokenLevelState.nodeType && (token.value === '*' || token.value === '+' || token.value === '?')) {
						// an occurrence indicator on a kind test in a type, e.g. instance of node()* - the lexer labels
						// '*' as an operator elsewhere, e.g. text() * 2
					} else {
						isXPathError = true;
					}
				} else if (prevToken.tokenType === TokenLevelState.operator) {
					if (prevToken.charType === CharLevelState.rB || prevToken.charType === CharLevelState.rPr || prevToken.charType === CharLevelState.rBr) {
						isXPathError = true;
					}
					else if (prevToken.charType === CharLevelState.dSep) {
						if (errDoubleSeparators.indexOf(prevToken.value) !== -1) {
							isXPathError = true;
						}
					} else if (prevToken.charType === CharLevelState.sep) {
						if (errorSingleSeparators.indexOf(prevToken.value) !== -1) {
							isXPathError = true;
						}
					}
				}
				else if (tokenType === TokenLevelState.nodeNameTest && prevToken.tokenType === TokenLevelState.uriLiteral) {
					// no error
				} else if (tokenType === TokenLevelState.string && prevToken.tokenType === TokenLevelState.string) {
					const currentTokenFirstChar = token.value.charAt(0);
					if (currentTokenFirstChar === '"' || currentTokenFirstChar === '\'') {
						isXPathError = true;
					}
				} else {
					isXPathError = true;
				}
				if (isXPathError) {
					let errType: ErrorType = tokenType === TokenLevelState.function ? ErrorType.XPathFunctionUnexpected : ErrorType.XPathUnexpected;
					token.error = errType;
					problemTokens.push(token);
				}
			}
		}
	}

	private static validateNumber(text: string) {
		if (text.startsWith('0x')) {
			return /^0x[0-9a-fA-F]+(_+[0-9a-fA-F]+)*$/.test(text);
		} else if (text.startsWith('0b')) {
			return /^0b[01]+(_+[01]+)*$/.test(text);
		} else if (text.includes('_') && /(^|[^0-9_])_|_($|[^0-9_])/.test(text)) {
			// XPath 4.0 '_' digit separators are only allowed between digits
			return false;
		}
		const number = Number(text.replace(/_/g, ''));
		return !isNaN(number) && isFinite(number);
	}

	// XPath 4.0 hexadecimal and binary integer literals, and '_' digit separators
	private static isXPath40Number(text: string) {
		return text.startsWith('0x') || text.startsWith('0b') || text.includes('_');
	}

	private static validateXMLDeclaration(lineNumber: number, token: BaseToken, document: vscode.TextDocument, problemTokens: BaseToken[]) {
		let piValue = XsltTokenDiagnostics.getTextForToken(lineNumber, token, document);
		let xmlPIrgx = /(=|'|"|\d+\.\d+|[\w|-]+|\s+)/;
		let encodingRgx = /[A-Za-z]([A-Za-z0-9._-])*/;
		let spaceRegx = /\s+/;
		let pState: XMLPIState = XMLPIState.none;
		let pName = XMLPIName.none;
		let names: XMLPIName[] = [];
		let namesWithValues: XMLPIName[] = [];
		let isValid = true;
		let allParts = piValue.split(xmlPIrgx);
		let lastPartIndex = allParts.length - 1;
		allParts.forEach(function (part, index) {
			if (pState !== XMLPIState.invalid && part.length > 0) {
				switch (pState) {
					case XMLPIState.none:
						if (!spaceRegx.test(part)) {
							if (part === 'version' && names.indexOf(XMLPIName.version) < 0) {
								pState = XMLPIState.Name;
								pName = XMLPIName.version;
								names.push(pName);
							}
							else if (part === 'encoding' && names.indexOf(XMLPIName.encoding) < 0) {
								pState = XMLPIState.Name;
								pName = XMLPIName.encoding;
								names.push(pName);
							}
							else if (part === 'standalone' && names.indexOf(XMLPIName.standalone) < 0) {
								pState = XMLPIState.Name;
								pName = XMLPIName.standalone;
								names.push(pName);
							}
							else {
								pState = XMLPIState.invalid;
							}
						}
						break;
					case XMLPIState.Name:
						if (!spaceRegx.test(part)) {
							pState = part === '=' ? XMLPIState.Eq : XMLPIState.invalid;
						}
						break;
					case XMLPIState.Eq:
						if (!spaceRegx.test(part)) {
							pState = part === '"' || part === '\'' ? XMLPIState.Start : XMLPIState.invalid;
						}
						break;
					case XMLPIState.Start:
						switch (pName) {
							case XMLPIName.version:
								pState = part === '1.0' || part === '1.1' ? XMLPIState.End : XMLPIState.invalid;
								break;
							case XMLPIName.encoding:
								pState = encodingRgx.test(part) ? XMLPIState.End : XMLPIState.invalid;
								break;
							case XMLPIName.standalone:
								pState = part === 'yes' || part === 'no' ? XMLPIState.End : XMLPIState.invalid;
								break;
						}
						break;
					case XMLPIState.End:
						pState = part === '"' || part === '\'' ? XMLPIState.none : XMLPIState.invalid;
						namesWithValues.push(pName);
						break;
				}
			}
			if (index === lastPartIndex) {
				if (pState === XMLPIState.invalid) {
					isValid = false;
				}
				else if (isValid) {
					isValid = names.indexOf(XMLPIName.version) > -1 &&
						namesWithValues.indexOf(XMLPIName.version) > -1 &&
						names.indexOf(XMLPIName.encoding) > -1 === namesWithValues.indexOf(XMLPIName.encoding) > -1 &&
						names.indexOf(XMLPIName.standalone) > -1 === namesWithValues.indexOf(XMLPIName.standalone) > -1;
				}
			}
		});

		if (!isValid) {
			token['error'] = ErrorType.XMLDeclaration;
			token['value'] = piValue;
			problemTokens.push(token);
		}
	}

	private static xorInputs(input1: boolean, input2: boolean) {
		if (input1) {
			return input2 === false;
		} else {
			return input2 === true;
		}
	}

	// xsl:original, within an xsl:override, refers to the component it overrides (XSLT 3.0, 3.5.3.3)
	public static isInOverride(elementStack: ElementData[]) {
		return elementStack.some((element) => element.symbolName === 'xsl:override');
	}

	public static isValidFunctionName(docType: DocumentTypes, xmlnsPrefixes: string[], xmlnsData: Map<string, XSLTnamespaces>, token: BaseToken, checkedGlobalFnNames: string[], arity?: number, inOverride = false) {
		const useXPath40 = XsltTokenDiagnostics.isXPath40(docType);
		let isParseHTMLFnWarning = false;
		let tokenValue;
		if (arity === undefined) {
			let parts = token.value.split('#');
			arity = Number.parseInt(parts[1]);
			tokenValue = parts[0];
		} else {
			tokenValue = token.value;
		}
		let qFunctionName = tokenValue + '#' + arity;
		let fNameParts = qFunctionName.split(':');
		let isValid = false;
		let fErrorType = ErrorType.XPathFunction;
		// xsl:original, with any prefix for the XSLT namespace, e.g. t:original
		if (inOverride && (tokenValue === 'xsl:original' || (fNameParts.length === 2 && fNameParts[1].startsWith('original#') && xmlnsData.get(fNameParts[0]) === XSLTnamespaces.XSLT))) {
			return { isValid: true, qFunctionName, fErrorType: ErrorType.None };
		}
		if (token.eqNameUri !== undefined) {
			// e.g. Q{urn:f}double(1): only checked against the stylesheet functions declared with EQNames in its namespace -
			// a function in another namespace, e.g. fn or an extension function's, isn't checked
			const eqName = token.eqNameUri + qFunctionName;
			const uri = token.eqNameUri;
			const isStylesheetNamespace = checkedGlobalFnNames.some((name) => name.startsWith(uri));
			return { isValid: !isStylesheetNamespace || checkedGlobalFnNames.includes(eqName), qFunctionName: eqName, fErrorType };
		}
		// a user-defined function in no namespace, e.g. area(2) for name="area" or name="Q{}area" - an XSLT 4.0 extension
		if (fNameParts.length === 1 && (checkedGlobalFnNames.includes(qFunctionName) || checkedGlobalFnNames.includes('Q{}' + qFunctionName))) {
			isValid = true;
		} else if (fNameParts.length === 1) {
			if (tokenValue.startsWith('~')) {
				// reported as a type node test, e.g. ~record(a, b)
				isValid = true;
			} else if (tokenValue === 'concat') {
				isValid = arity > 0;
			} else if (useXPath40) {
				isValid = FunctionData.xpath40.indexOf(fNameParts[0]) > -1;
				if (isValid) {
					isParseHTMLFnWarning = tokenValue === 'parse-html';
				}
			} else {
				isValid = FunctionData.xpath.indexOf(fNameParts[0]) > -1;
			}
		} else {
			let xsltType = xmlnsData.get(fNameParts[0]);
			if (xmlnsPrefixes.indexOf(fNameParts[0]) < 0) {
				// prefix is not declared
				fErrorType = ErrorType.XPathFunctionNamespace;
				isValid = false;
			} else if (XsltTokenDiagnostics.externalFunctionPrefixes.includes(fNameParts[0]) || xsltType === XSLTnamespaces.Java) {
				// provided by the processing system, e.g. a Java extension function - a 'java:' namespace's always are
				isValid = true;
			} else if (xsltType === XSLTnamespaces.NotDefined || xsltType === undefined) {
				isValid = checkedGlobalFnNames.indexOf(qFunctionName) > -1;
			} else if (useXPath40) {
				switch (xsltType) {
					case XSLTnamespaces.XPath:
						if (tokenValue.endsWith(':concat')) {
							isValid = arity > 0;
						} else {
							isValid = FunctionData.xpath40.indexOf(fNameParts[1]) > -1;
						}
						if (isValid) {
							isParseHTMLFnWarning = tokenValue.endsWith(':parse-html');
						}
						break;
					case XSLTnamespaces.Array:
						isValid = FunctionData.array40.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.Map:
						isValid = FunctionData.map40.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.Math:
						isValid = FunctionData.math40.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.SQL:
						isValid = FunctionData.sql.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.XMLSchema:
						isValid = FunctionData.schema.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.IXSL:
						isValid = FunctionData.ixsl.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.XProc:
						isValid = XProcLexing.functions.includes(fNameParts[1]);
						break;
					case XSLTnamespaces.Saxon:
					case XSLTnamespaces.ExpathArchive:
					case XSLTnamespaces.ExpathBinary:
					case XSLTnamespaces.ExpathFile:
					case XSLTnamespaces.Exslt:
					case XSLTnamespaces.ExsltMath:
					case XSLTnamespaces.ExsltRegex:
					case XSLTnamespaces.ExsltSets:
					case XSLTnamespaces.ExsltStrings:
						isValid = true;
						break;
				}
			} else {
				switch (xsltType) {
					case XSLTnamespaces.XPath:
						if (tokenValue.endsWith(':concat')) {
							isValid = arity > 0;
						} else {
							isValid = FunctionData.xpath.indexOf(fNameParts[1]) > -1;
						}
						break;
					case XSLTnamespaces.Array:
						isValid = FunctionData.array.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.Map:
						isValid = FunctionData.map.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.Math:
						isValid = FunctionData.math.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.SQL:
						isValid = FunctionData.sql.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.XMLSchema:
						isValid = FunctionData.schema.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.IXSL:
						isValid = FunctionData.ixsl.indexOf(fNameParts[1]) > -1;
						break;
					case XSLTnamespaces.XProc:
						isValid = XProcLexing.functions.includes(fNameParts[1]);
						break;
					case XSLTnamespaces.Saxon:
					case XSLTnamespaces.ExpathArchive:
					case XSLTnamespaces.ExpathBinary:
					case XSLTnamespaces.ExpathFile:
					case XSLTnamespaces.Exslt:
					case XSLTnamespaces.ExsltMath:
					case XSLTnamespaces.ExsltRegex:
					case XSLTnamespaces.ExsltSets:
					case XSLTnamespaces.ExsltStrings:
						isValid = true;
						break;
				}
			}
		}
		if (isParseHTMLFnWarning) {
			isParseHTMLFnWarning = !XsltTokenDiagnostics.isHtmlParserJarSet;
			isValid = !isParseHTMLFnWarning;
		}
		fErrorType = isParseHTMLFnWarning ? ErrorType.XPathFunctionParseHtml : isValid ? ErrorType.None : fErrorType;
		// a function of the xdm-view library (bundled with the extension) whose module isn't included - the quick fix includes it
		if (!isValid && (fErrorType === ErrorType.XPathFunction || fErrorType === ErrorType.XPathFunctionNamespace) && (tokenValue.startsWith('xdm:debug') || tokenValue === 'xdm:trace')) {
			fErrorType = ErrorType.XPathFunctionXdmDebug;
		}
		return { isValid, qFunctionName, fErrorType };
	}

	// the name of an XSLT element - an xslElementName token - as it's compared, e.g. with the schema's names: with the
	// prefix xsl, in an XSLT module that uses another prefix for the XSLT namespace, e.g. xslt:template in some W3C tests
	// (see XslLexer.useRootPrefix) - in Schematron, as it's written
	public static readonly xspecNamespace = 'http://www.jenitennison.com/xslt/xspec';
	// the variables that XSpec declares, e.g. $x:result in x:expect, with a prefix for the XSpec namespace, or as an EQName
	private static readonly xspecVariables = ['result', 'context', 'xspec-uri', 'document-properties', 'stylesheet-uri', 'is-external'];

	// an XSpec file: whether it tests a stylesheet, whose declarations are known - not an XQuery module, a Schematron or
	// an XProc step - and the names of the variables and parameters it declares
	// - its declarations are only known when the stylesheet is found: not with an xml:base, which the imports don't use
	private static xspecScope(documentText: string, documentPath: string | undefined) {
		const root = /<([\w.-]+:)?description\b[^>]*>/.exec(documentText)?.[0] ?? '';
		const stylesheet = /\sstylesheet\s*=\s*(["'])(.*?)\1/.exec(root)?.[2];
		const stylesheetPath = stylesheet !== undefined && !/\sxml:base\s*=/.test(root) ? HrefPaths.toPath(stylesheet, documentPath) : undefined;
		// x:variable, and x:param as a global or scenario parameter - not one of x:call or x:context
		const declared = new Set<string>();
		const parents: string[] = [];
		for (const tag of documentText.matchAll(/<(\/?)(?:[\w.-]+:)?([\w.-]+)\b([^>]*?)(\/?)>/g)) {
			const [, close, localName, attributes, selfClosing] = tag;
			if (close) {
				parents.pop();
				continue;
			}
			const isParameter = localName === 'param' && ['description', 'scenario'].includes(parents[parents.length - 1]);
			const name = (localName === 'variable' || isParameter) ? /\sname\s*=\s*(["'])\s*([^"']+?)\s*\1/.exec(attributes)?.[2] : undefined;
			if (name) {
				declared.add(name);
			}
			if (!selfClosing) {
				parents.push(localName);
			}
		}
		// and those of the XSpec files gathered with it - imported, or importing it - as x:like brings a shared scenario's
		// into the scenario using it, where the using scenario's are in scope
		XSpecLike.gatheredVariables(documentText, documentPath).forEach((name) => declared.add(name));
		// for a variable reference: whether one of them is in scope where it is, as XSpec scopes them
		const scopes = documentPath ? XSpecLike.scopes(documentText, documentPath) : undefined;
		const inScope = scopes?.inScope;
		const missingFrom = scopes?.missingFrom;
		const onlyFromMissingImport = scopes?.onlyFromMissingImport;
		const testsStylesheet = !!stylesheetPath && fs.existsSync(stylesheetPath);
		const externalModules = XsltTokenDiagnostics.xspecExternalModulesOf(documentText, documentPath);
		return { testsStylesheet, declared, inScope, missingFrom, onlyFromMissingImport, externalModules, ...XsltTokenDiagnostics.xspecPackage(root, testsStylesheet ? stylesheetPath : undefined) };
	}

	// XSpec, run-as="external": the modules of the stylesheet tested, whose functions and global variables can't be used
	// in XPath expressions, as it isn't imported into the test runner - undefined if it's imported, or isn't found
	public static xspecExternalModulesOf(documentText: string, documentPath: string | undefined): Set<string> | undefined {
		const root = /<([\w.-]+:)?description\b[^>]*>/.exec(documentText)?.[0] ?? '';
		const stylesheet = /\sstylesheet\s*=\s*(["'])(.*?)\1/.exec(root)?.[2];
		const stylesheetPath = stylesheet !== undefined && !/\sxml:base\s*=/.test(root) ? HrefPaths.toPath(stylesheet, documentPath) : undefined;
		if (!stylesheetPath || !fs.existsSync(stylesheetPath) || !XsltTokenDiagnostics.isRunAsExternal(root)) {
			return undefined;
		}
		const helperPaths = [...documentText.matchAll(/<(?:[\w.-]+:)?helper\b[^>]*?\sstylesheet\s*=\s*(["'])(.*?)\1/g)].map((match) => HrefPaths.toPath(match[2], documentPath)).filter((p): p is string => !!p);
		return XsltTokenDiagnostics.xspecExternalModules(stylesheetPath, helperPaths);
	}

	// an XSpec file whose stylesheet is an xsl:package: its name, whether it's run externally - as it must be, as XSpec
	// can't import a package - and the expanded names of its public functions and templates (by PackageScope's rules)
	// as 'function Q{uri}local', when the package is found, e.g. in the workspace
	private static xspecPackage(root: string, stylesheetPath: string | undefined): { packageName?: string, isExternal?: boolean, packagePublic?: Set<string> } {
		const packageText = stylesheetPath ? fs.readFileSync(stylesheetPath, 'utf8') : undefined;
		const declaration = packageText ? ImportIndex.packageDeclaration(packageText) : undefined;
		if (!declaration) {
			return {};
		}
		const usePackage: GlobalInstructionData = { type: GlobalInstructionType.UsePackage, name: declaration.name, version: declaration.version, token: { line: 0, startCharacter: 0, length: 0, value: declaration.name, tokenType: 0 }, idNumber: 0 };
		const components = PackageScope.components([usePackage], XsltPackages.all(), PackageScope.workspaceFolder())
			.filter((component) => component.type === GlobalInstructionType.Function || component.type === GlobalInstructionType.Template);
		const packagePublic = components.length > 0 ? new Set(components.map((component) =>
			`${component.type === GlobalInstructionType.Function ? 'function' : 'template'} ${ModulePrefixes.expandedName(component.name, component.prefixBindings)}`)) : undefined;
		return { packageName: declaration.name, isExternal: XsltTokenDiagnostics.isRunAsExternal(root), packagePublic };
	}

	private static isRunAsExternal(root: string) {
		return /\srun-as\s*=\s*(["'])\s*external\s*\1/.test(root);
	}

	// the modules of the stylesheet tested - it and those it imports or includes - not those of a helper, which are
	// imported into the test runner
	private static xspecExternalModules(stylesheetPath: string, helperPaths: string[]): Set<string> {
		const tree = (start: string) => {
			const modules = new Set<string>();
			const visit = (file: string) => {
				if (modules.has(file) || !fs.existsSync(file)) {
					return;
				}
				modules.add(file);
				const lexer = new XslLexerLight(XSLTLightConfiguration.configuration);
				lexer.analyseLight(fs.readFileSync(file, 'utf8')).filter((g) => g.type === GlobalInstructionType.Import || g.type === GlobalInstructionType.Include)
					.forEach((g) => {
						const reference = HrefPaths.toPath(g.name, file);
						if (reference) {
							visit(path.normalize(reference));
						}
					});
			};
			visit(path.normalize(start));
			return modules;
		};
		const helpers = new Set(helperPaths.flatMap((helper) => [...tree(helper)]));
		return new Set([...tree(stylesheetPath)].filter((module) => !helpers.has(module)));
	}

	// a variable reference that isn't resolved, which XSpec allows: one XSpec declares, e.g. $x:result - or for a module
	// that isn't a stylesheet, any - or one declared elsewhere in the file, e.g. in a shared scenario that x:like uses,
	// whose variables are those of the scenario using it
	private static isXSpecVariable(reference: string, xspecPrefixes: string[], xspecScope: { testsStylesheet: boolean, declared: Set<string>, inScope?: (name: string, offset: number) => boolean }, offset: number) {
		const name = reference.startsWith('$') ? reference.substring(1) : reference;
		if (!xspecScope.testsStylesheet || (xspecScope.inScope ? xspecScope.inScope(name, offset) : xspecScope.declared.has(name))) {
			return true;
		}
		return XsltTokenDiagnostics.isXSpecBuiltInVariable(name, xspecPrefixes);
	}

	// one of XSpec's own variables, e.g. $x:result or $x:xspec-uri - with a prefix for its namespace, or as an EQName
	private static isXSpecBuiltInVariable(reference: string, xspecPrefixes: string[]) {
		const name = reference.startsWith('$') ? reference.substring(1) : reference;
		const eqName = `Q{${XsltTokenDiagnostics.xspecNamespace}}`;
		const colon = name.indexOf(':');
		const localName = name.startsWith(eqName) ? name.substring(eqName.length) : colon > 0 && xspecPrefixes.includes(name.substring(0, colon)) ? name.substring(colon + 1) : undefined;
		return localName !== undefined && XsltTokenDiagnostics.xspecVariables.includes(localName);
	}

	// the function x:call calls: declared with any arity - the arity is the number of x:param elements, which may be in
	// the x:call of an outer scenario - or a built-in function, e.g. fn:concat
	private static isXSpecFunctionDeclared(name: string, functionNames: string[], prefixesToURIs: Map<string, XSLTnamespaces>, uncheckedPrefixes: string[]) {
		const colon = name.indexOf(':');
		const prefix = colon > 0 ? name.substring(0, colon) : undefined;
		const isBuiltIn = prefix ? prefixesToURIs.has(prefix) : FunctionData.xpath40.some((nameWithArity) => nameWithArity.startsWith(name + '#'));
		return isBuiltIn || (!!prefix && uncheckedPrefixes.includes(prefix)) || name.startsWith('Q{') ||
			functionNames.some((nameWithArity) => nameWithArity.substring(0, nameWithArity.lastIndexOf('#')) === name);
	}

	// XSpec: the offsets of the names of the elements written with the XSpec prefix - the outermost element's - where an
	// xmlns binds it to another namespace, e.g. <doc xmlns:x="urn:other"><x:document/></doc> in x:context: user content
	private static schSchema = new SchSchema();
	// a Schematron element, e.g. sch:pattern
	private static isSchematronElement(name: string) {
		return name in XsltTokenDiagnostics.schSchema.elements;
	}

	// Schematron: the offsets of the names of the elements not in the Schematron or XSLT namespace, and of those within them
	public static schForeignElements(text: string): Set<number> {
		const foreign = new Set<number>();
		const root = parseXml(text);
		if (!root) {
			return foreign;
		}
		const known = ['http://purl.oclc.org/dsdl/schematron', 'http://www.w3.org/1999/XSL/Transform'];
		const withDeclarations = (element: XmlElement, bindings: Map<string, string>) => {
			const scope = new Map(bindings);
			element.attributes.forEach((value, name) => {
				if (name === 'xmlns') {
					scope.set('', value);
				} else if (name.startsWith('xmlns:')) {
					scope.set(name.substring(6), value);
				}
			});
			return scope;
		};
		const visit = (element: XmlElement, bindings: Map<string, string>, withinForeign: boolean) => {
			const scope = withDeclarations(element, bindings);
			const colon = element.name.indexOf(':');
			const isForeign = withinForeign || !known.includes(scope.get(colon > 0 ? element.name.substring(0, colon) : '') ?? '');
			if (isForeign) {
				foreign.add(element.start + 1);
			}
			element.children.forEach((child) => visit(child, scope, isForeign));
		};
		// the outermost element is checked as Schematron, whatever its namespace
		const rootScope = withDeclarations(root, new Map());
		// - unless it's in another Schematron namespace, e.g. Schematron 1.5's, reported by SchXslt2Checks: as its content,
		// it's not checked against ISO Schematron's schema, e.g. for a pattern's name - in a file that sch:include includes
		const rootColon = root.name.indexOf(':');
		const rootNamespace = rootScope.get(rootColon > 0 ? root.name.substring(0, rootColon) : '');
		if (rootNamespace && rootNamespace !== known[0] && /schematron/i.test(rootNamespace)) {
			foreign.add(root.start + 1);
		}
		root.children.forEach((child) => visit(child, rootScope, false));
		return foreign;
	}

	public static xspecForeignElements(text: string): Set<number> {
		const foreign = new Set<number>();
		const root = parseXml(text);
		if (!root) {
			return foreign;
		}
		const colon = root.name.indexOf(':');
		const prefix = colon > 0 ? root.name.substring(0, colon) : '';
		const attribute = prefix ? `xmlns:${prefix}` : 'xmlns';
		const visit = (element: XmlElement, uri: string | undefined) => {
			const bound = element.attributes.get(attribute) ?? uri;
			const elementPrefix = element.name.includes(':') ? element.name.substring(0, element.name.indexOf(':')) : '';
			if (elementPrefix === prefix && bound !== XsltTokenDiagnostics.xspecNamespace) {
				foreign.add(element.start + 1);
			}
			element.children.forEach((child) => visit(child, bound));
		};
		root.children.forEach((child) => visit(child, root.attributes.get(attribute)));
		return foreign;
	}

	public static xsltElementName(name: string, document: vscode.TextDocument) {
		const colon = name.indexOf(':');
		if (colon > 0 && document.languageId === 'xspec') {
			// an XSpec element, e.g. t:scenario, is compared as x:scenario
			return 'x' + name.substring(colon);
		}
		if (document.languageId === 'sch') {
			// a Schematron element - with the prefix of sch:schema, or none - is compared as sch:rule (see SchSchema), and an
			// XSLT element, e.g. xsl:function, as xsl:function
			const isXslt = colon > 0 && name.substring(0, colon) === XsltTokenDiagnostics.schXsltPrefixOf(document);
			return (isXslt ? 'xsl:' : 'sch:') + name.substring(colon + 1);
		}
		if (document.languageId === 'xproc') {
			// an XProc element, with the prefix of the outermost element, or none, is compared as p:option
			return 'p:' + name.substring(colon + 1);
		}
		if (document.languageId !== 'xslt') {
			return name;
		}
		// the name of an XSLT element, as the lexer finds them: with no prefix, e.g. <template>, only in a module whose
		// outermost element has none, with XSLT as the default namespace
		return colon < 0 ? 'xsl:' + name : name.startsWith('xsl:') ? name : 'xsl' + name.substring(colon);
	}

	// Schematron: where a variable reference that isn't resolved is allowed - from each start to its end, the names allowed,
	// or all of them:
	// - in an abstract pattern or group, its parameters, e.g. $ctx, replaced by their values as text in each pattern with
	//   is-a - and in an abstract rule, any: its content is copied into each rule that extends it, with that rule's sch:let
	// - in a rule that extends an abstract rule, the sch:let of that rule - and of those it extends, in turn
	public static schVariableAllowances(text: string): { start: number, end: number, names?: Set<string> }[] {
		const root = parseXml(text);
		if (!root) {
			return [];
		}
		const colon = root.name.indexOf(':');
		const prefix = colon > 0 ? root.name.substring(0, colon + 1) : '';
		const isAbstract = (element: XmlElement) => element.attributes.get('abstract')?.trim() === 'true';
		const allowances: { start: number, end: number, names?: Set<string> }[] = [];
		const rules: XmlElement[] = [];
		const visit = (element: XmlElement) => element.children.forEach((child) => {
			if ((child.name === prefix + 'pattern' || child.name === prefix + 'group') && isAbstract(child)) {
				allowances.push({ start: child.start, end: child.end });
			} else if (child.name === prefix + 'rule' && isAbstract(child)) {
				allowances.push({ start: child.start, end: child.end });
				rules.push(child);
			} else {
				if (child.name === prefix + 'rule') {
					rules.push(child);
				}
				visit(child);
			}
		});
		visit(root);
		// an abstract pattern's or group's parameters: those it declares, and those a pattern with is-a for it supplies -
		// SchXslt2 replaces only those, so another name is a variable reference. Any name, where none are known
		const all = [root, ...descendants(root)];
		allowances.filter((a) => !a.names).forEach((allowance) => {
			const pattern = all.find((e) => e.start === allowance.start);
			if (!pattern || (pattern.name !== prefix + 'pattern' && pattern.name !== prefix + 'group')) {
				return;
			}
			const id = pattern.attributes.get('id')?.trim();
			const declared = pattern.children.filter((c) => c.name === prefix + 'param').map((p) => p.attributes.get('name')?.trim() ?? '');
			const supplied = all.filter((e) => e.name === prefix + 'param' && e.parent?.attributes.get('is-a')?.trim() === id).map((p) => p.attributes.get('name')?.trim() ?? '');
			if (declared.length > 0 || supplied.length > 0) {
				allowance.names = new Set([...declared, ...supplied]);
			}
		});
		const abstractRules = new Map(rules.filter(isAbstract).map((rule) => [rule.attributes.get('id')?.trim() ?? '', rule]));
		const extended = (rule: XmlElement) => rule.children.filter((child) => child.name === prefix + 'extends').map((child) => child.attributes.get('rule')?.trim() ?? '');
		// the sch:let names of an abstract rule, and of those it extends
		const lets = (id: string, seen: Set<string>): string[] => {
			const rule = abstractRules.get(id);
			if (!rule || seen.has(id)) {
				return [];
			}
			seen.add(id);
			return rule.children.filter((child) => child.name === prefix + 'let').map((child) => child.attributes.get('name')?.trim() ?? '')
				.concat(extended(rule).flatMap((other) => lets(other, seen)));
		};
		rules.filter((rule) => !isAbstract(rule)).forEach((rule) => {
			const names = extended(rule).flatMap((id) => lets(id, new Set()));
			if (names.length > 0) {
				allowances.push({ start: rule.start, end: rule.end, names: new Set(names) });
			}
		});
		return allowances;
	}

	// Schematron: what identifies an element in the outline - the first of its attributes that it has, on one line
	private static readonly schOutlineAttributes: { [name: string]: string[] } = {
		'sch:pattern': ['id', 'is-a'], 'sch:group': ['id', 'is-a'], 'sch:rule': ['context', 'id'], 'sch:assert': ['id', 'test'], 'sch:report': ['id', 'test'],
		'sch:phase': ['id'], 'sch:active': ['pattern'], 'sch:extends': ['rule', 'href'], 'sch:include': ['href'], 'sch:ns': ['prefix'],
		'sch:diagnostic': ['id'], 'sch:property': ['id']
	};
	private static schOutlineLabel(name: string, text: string, offset: number) {
		for (const attribute of XsltTokenDiagnostics.schOutlineAttributes[name] ?? []) {
			const value = RecordTypes.attributeOfElementAt(text, offset, attribute)?.replace(/\s+/g, ' ').trim();
			if (value) {
				const label = attribute === 'is-a' ? `is-a ${value}` : value;
				return label.length > 60 ? label.substring(0, 59) + '…' : label;
			}
		}
		return undefined;
	}

	// the prefix of a Schematron file's XSLT elements (see XslLexer.schXsltPrefix) - for the document's version
	private static schXsltPrefixCache: { uri: string, version: number, prefix: string } | undefined;
	private static schXsltPrefixOf(document: vscode.TextDocument) {
		const cached = XsltTokenDiagnostics.schXsltPrefixCache;
		if (cached && cached.uri === document.uri.toString() && cached.version === document.version) {
			return cached.prefix;
		}
		const prefix = XslLexer.schXsltPrefix(document.getText());
		XsltTokenDiagnostics.schXsltPrefixCache = { uri: document.uri.toString(), version: document.version, prefix };
		return prefix;
	}

	// the prefix of a Schematron file's sch:schema (or sch:library), e.g. iso for iso:schema - or of the outermost element
	// of a file sch:include includes, e.g. sch:pattern - '' when it has none, with the Schematron namespace as the default,
	// and for a file with no outermost element yet
	public static schPrefixOf(text: string) {
		return /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*<(?:([\w.-]+):)?[\w.-]+[\s/>]/.exec(text)?.[1] ?? '';
	}

	// the name of an attribute, as it's compared: an XSLT attribute with the prefix xsl, e.g. xsl:use-attribute-sets for
	// xslt:use-attribute-sets in a module whose prefix for XSLT is xslt (see xsltElementName)
	public static xsltAttributeName(name: string, document: vscode.TextDocument) {
		if (!name.includes(':') || name.startsWith('xsl:') || name.startsWith('xmlns:') || document.languageId !== 'xslt') {
			return name;
		}
		return RecordTypes.xsltName(name, XsltTokenDiagnostics.xsltPrefixOf(document));
	}

	// the document's prefix for XSLT instructions, usually xsl (see RecordTypes.xsltPrefix) - for part of its text, e.g. a
	// line, which doesn't have the outermost element. It reads the document's text, so it isn't for each token: e.g. once
	// for each prefixed attribute name, or each request
	public static xsltPrefixOf(document: vscode.TextDocument) {
		return document.languageId === 'xslt' ? RecordTypes.xsltPrefix(document.getText()) : 'xsl';
	}

	// a pattern for part of the document's text, as RecordTypes.xsltPattern for its whole text
	public static xsltPatternOf(pattern: RegExp, document: vscode.TextDocument) {
		return RecordTypes.xsltPatternFor(pattern, XsltTokenDiagnostics.xsltPrefixOf(document));
	}

	public static getTextForToken(lineNumber: number, token: BaseToken, document: vscode.TextDocument) {
		let start = token.startCharacter;
		if (start < 0) {
			console.error("ERROR: Found illegal token for document: " + document.fileName);
			console.error("token.startCharacter less than zero: " + token.startCharacter);
			console.error(token);
			start = 0;
		}

		let startPos = new vscode.Position(lineNumber, start);
		let endPos = new vscode.Position(lineNumber, start + token.length);
		const currentLine = document.lineAt(lineNumber);
		let valueRange = currentLine.range.with(startPos, endPos);
		let valueText = document.getText(valueRange);
		return valueText;
	}

	// true if allTokens[index] is within the body of an inline function in the same XPath expression, e.g. $f in
	// fn($n) { $f($n - 1) } - from the tokens: the braces after the anonymousFunction token, e.g. 'fn' or 'function'
	private static isInInlineFunctionBody(allTokens: BaseToken[], index: number) {
		for (let i = index - 1; i > -1 && allTokens[i].tokenType < XsltTokenDiagnostics.xsltStartTokenNumber; i--) {
			if (allTokens[i].tokenType !== TokenLevelState.anonymousFunction) {
				continue;
			}
			let open = i + 1;
			while (open < index && allTokens[open].charType !== CharLevelState.lBr) {
				open++;
			}
			const close = open < index ? RecordTypes.closingTokenIndex(allTokens, open) : -1;
			if (close === -1 || close > index) {
				return open < index;
			}
		}
		return false;
	}

	public static resolveXPathVariableReference(globalVarName: string | null, document: vscode.TextDocument, importedVariables: string[], token: BaseToken, xpathVariableCurrentlyBeingDefined: boolean, inScopeXPathVariablesList: VariableData[],
		xpathStack: XPathData[], inScopeVariablesList: VariableData[], elementStack: ElementData[]): BaseToken | null {
		let fullVarName = XsltTokenDiagnostics.getTextForToken(token.line, token, document);
		let varName = fullVarName.startsWith('$') ? fullVarName.substring(1) : fullVarName.substring(1, fullVarName.length - 1);
		if (XsltTokenDiagnostics.xsltAttributeName(varName, document) === 'xsl:original' && XsltTokenDiagnostics.isInOverride(elementStack)) {
			return null;
		}
		let result: BaseToken | null = null;
		let globalVariable = null;

		let resolved = this.resolveVariableName(inScopeXPathVariablesList, varName, xpathVariableCurrentlyBeingDefined, globalVariable);
		if (!resolved) {
			resolved = this.resolveStackVariableName(xpathStack, varName);
		}
		if (!resolved) {
			resolved = this.resolveVariableName(inScopeVariablesList, varName, false, globalVariable);
		}
		if (!resolved) {
			if (elementStack.length === 1 && globalVarName === varName) {
				// don't asign
			} else {
				resolved = this.resolveStackVariableName(elementStack, varName);
			}
		}
		let importedResolved = false;
		if (!resolved) {
			importedResolved = globalVarName !== varName && importedVariables.indexOf(varName) > -1;
		}
		if (!resolved && !importedResolved) {
			result = token;
		}
		return result;
	}

	public static getXPathVariableDefnToken(globalVarName: string | null, document: vscode.TextDocument, importedVariables: string[], token: BaseToken, xpathVariableCurrentlyBeingDefined: boolean, inScopeXPathVariablesList: VariableData[],
		xpathStack: XPathData[], inScopeVariablesList: VariableData[], elementStack: ElementData[]) {
		let fullVarName = XsltTokenDiagnostics.getTextForToken(token.line, token, document);
		let varName = fullVarName.startsWith('$') ? fullVarName.substring(1) : fullVarName.substring(1, fullVarName.length - 1);
		let result: BaseToken | undefined;
		let globalVariable = null;

		result = this.resolveVariableName(inScopeXPathVariablesList, varName, xpathVariableCurrentlyBeingDefined, globalVariable);
		if (!result) {
			result = this.resolveStackVariableName(xpathStack, varName);
		}
		if (!result) {
			result = this.resolveVariableName(inScopeVariablesList, varName, false, globalVariable);
		}
		if (!result) {
			if (elementStack.length === 1 && globalVarName === varName) {
				// don't assign
			} else {
				result = this.resolveStackVariableName(elementStack, varName);
			}
		}
		return result;
	}



	private static createSymbolFromElementTokens(name: string, id: string, fullStartToken: XSLTToken, fullEndToken: BaseToken, innerToken?: BaseToken) {
		// innerToken to be used if its an attribute-value for example
		let kind: vscode.SymbolKind;
		if (name.trim().length === 0) {
			return null;
		}
		switch (fullStartToken.tagType) {
			case TagType.XSLTvar:
				kind = vscode.SymbolKind.Module;
				break;
			case TagType.XSLTstart:
				switch (name) {
					case 'xsl:package':
					case 'xsl:stylesheet':
					case 'xsl:transform':
						kind = vscode.SymbolKind.Package;
						break;
					case 'xsl:function':
						kind = vscode.SymbolKind.Function;
						break;
					case 'xsl:template':
						kind = vscode.SymbolKind.Interface;
						break;
					case 'xsl:if':
					case 'xsl:when':
					case 'xsl:otherwise':
						kind = vscode.SymbolKind.Namespace;
						break;
					case 'xsl:key':
						kind = vscode.SymbolKind.Key;
						break;
					case 'xsl:sequence':
						kind = vscode.SymbolKind.Object;
						break;
					case 'xsl:value-of':
					case 'xsl:text':
						kind = vscode.SymbolKind.String;
						break;
					case 'xsl:for-each':
					case 'xsl:for-each-group':
					case 'xsl:apply-templates':
					case 'xsl:iterate':
						kind = vscode.SymbolKind.EnumMember;
						break;
					case 'xsl:import':
					case 'xsl:include':
						kind = vscode.SymbolKind.File;
						break;
					case 'xsl:choose':
						kind = vscode.SymbolKind.TypeParameter;
						break;
					default:
						kind = vscode.SymbolKind.Object;
						break;
				}
				break;
			case TagType.XMLstart:
				kind = vscode.SymbolKind.Object;
				break;
			default:
				kind = vscode.SymbolKind.Null;
				break;

		}
		let startCharPos = fullStartToken.startCharacter > 0 ? fullStartToken.startCharacter - 1 : 0;
		let startPos = new vscode.Position(fullStartToken.line, startCharPos);
		let endPos = new vscode.Position(fullEndToken.line, fullEndToken.startCharacter + fullEndToken.length);
		let innerStartPos;
		let innerEndPos;
		if (innerToken) {
			innerStartPos = new vscode.Position(innerToken.line, innerToken.startCharacter);
			innerEndPos = new vscode.Position(innerToken.line, innerToken.startCharacter + innerToken.length);
		} else {
			innerStartPos = new vscode.Position(fullStartToken.line, fullStartToken.startCharacter);
			innerEndPos = new vscode.Position(fullEndToken.line, fullStartToken.startCharacter + fullStartToken.length);
		}
		let fullRange = new vscode.Range(startPos, endPos);
		let innerRange = new vscode.Range(innerStartPos, innerEndPos);
		// check for error!
		if (!fullRange.contains(innerRange)) {
			innerStartPos = new vscode.Position(fullStartToken.line, fullStartToken.startCharacter);
			innerEndPos = new vscode.Position(fullStartToken.line, fullStartToken.startCharacter + fullStartToken.length);
			innerRange = new vscode.Range(innerStartPos, innerEndPos);
		}
		let detail = '';
		let fullSymbolName = id.length > 0 ? name + ' \u203A ' + id : name;

		if (fullRange.contains(innerRange)) {
			return new vscode.DocumentSymbol(fullSymbolName, detail, kind, fullRange, innerRange);
		} else {
			return null;
		}
	}

	public static createSymbolForAttribute(innerToken: BaseToken, attrName: string) {
		const startPos = new vscode.Position(innerToken.line, innerToken.startCharacter);
		const endPos = new vscode.Position(innerToken.line, innerToken.startCharacter + innerToken.length);
		const range = new vscode.Range(startPos, endPos);
		const detail = '';
		return new vscode.DocumentSymbol(attrName, detail, vscode.SymbolKind.Field, range, range);
	}

	public static initChildrenSymbols(attrSymbols: vscode.DocumentSymbol[]) {
		if (attrSymbols.length === 0) {
			return [];
		}
		const startPos = new vscode.Position(attrSymbols[0].range.start.line, attrSymbols[0].range.start.character);
		const endPos = new vscode.Position(attrSymbols[attrSymbols.length - 1].range.end.line, attrSymbols[attrSymbols.length - 1].range.end.character);
		const range = new vscode.Range(startPos, endPos);
		const detail = '';
		const attrSymbol = new vscode.DocumentSymbol('attributes', detail, vscode.SymbolKind.Array, range, range);
		attrSymbol.children = attrSymbols;
		return [attrSymbol];
	}

	public static resolveVariableName(variableList: VariableData[], varName: string, xpathVariableCurrentlyBeingDefined: boolean, globalXsltVariable: VariableData | null) {
		let resolved = false;
		let decrementedLength = variableList.length - 1;
		let globalVariableName = globalXsltVariable?.name;
		let defnData: VariableData | undefined = undefined;
		// last items in list of declared parameters must be resolved first:
		for (let i = decrementedLength; i > -1; i--) {
			let data = variableList[i];
			if (xpathVariableCurrentlyBeingDefined && i === decrementedLength) {
				// do nothing: we skip last item in list as it's currently being defined
			} else if (data.name === varName && globalVariableName !== data.name) {
				defnData = data;
				data.token['referenced'] = true;
				break;
			}
		}
		return defnData?.token;
	}

	public static resolveStackVariableName(elementStack: ElementData[] | XPathData[], varName: string) {
		let resolvedDefnToken: BaseToken | undefined;
		let globalXsltVariable: VariableData | null = null;

		for (let i = elementStack.length - 1; i > -1; i--) {
			let inheritedVariables = elementStack[i].variables;
			let xpathBeingDefinedInit = elementStack[i].xpathVariableCurrentlyBeingDefined;
			let xpathBeingDefined = !(xpathBeingDefinedInit === undefined || xpathBeingDefinedInit === false);
			if (i === 1) {
				// at the level of a global variable declaration
				let elementData: ElementData = <ElementData>elementStack[i];
				let currentVar = elementData.currentVariable;
				if (currentVar) {
					// must be inside a global variable declaration - keep this:
					globalXsltVariable = currentVar;
				}
			}
			resolvedDefnToken = this.resolveVariableName(inheritedVariables, varName, xpathBeingDefined, globalXsltVariable);
			if (resolvedDefnToken) {
				break;
			}
		}
		return resolvedDefnToken;
	}

	private static getDiagnosticsFromUnusedVariableTokens(document: vscode.TextDocument, unusedVariableTokens: BaseToken[], unresolvedVariableTokens: BaseToken[], includeOrImport: boolean): vscode.Diagnostic[] {
		let result = [];
		for (let token of unusedVariableTokens) {
			if (token.referenced === undefined) {
				result.push(this.createUnusedVarDiagnostic(token));
			}
		}
		for (let token of unresolvedVariableTokens) {
			result.push(this.createUnresolvedVarDiagnostic(document, token, includeOrImport));
		}
		return result;
	}

	private static nextNonCommentToken(allTokens: BaseToken[], index: number) {
		let item: BaseToken | undefined;
		for (let i = index + 1; i < allTokens.length; i++) {
			const newItem = allTokens[i];
			if (newItem.tokenType !== TokenLevelState.comment) {
				item = newItem;
				break;
			}
		}
		return item;
	}

	private static prevNonCommentToken(allTokens: BaseToken[], index: number) {
		let item: BaseToken | undefined;
		for (let i = index - 1; i > 0; i--) {
			const newItem = allTokens[i];
			if (newItem.tokenType !== TokenLevelState.comment) {
				item = newItem;
				break;
			}
		}
		return item;
	}

	// A missing quote, e.g. 'A1 for 'A1' in map { 'id': 'A1, 'lines': 2 }: the quotes after it are paired the wrong way,
	// so the literal ends at the next quote and is followed directly by a name - 'A1, 'lines - and each part after it is
	// a problem, with a bracket that has no match. The literal ends with what was between it and the next literal, e.g.
	// ', '. For the XPath expression (a run of XPath tokens) the problem is reported once, at the literal, without those
	// after it in the expression or its brackets' - as for a literal that isn't terminated, whose expression's brackets
	// have no match
	private static readonly literalFollowers = new Set([TokenLevelState.string, TokenLevelState.number, TokenLevelState.nodeNameTest,
		TokenLevelState.attributeNameTest, TokenLevelState.functionNameTest, TokenLevelState.function, TokenLevelState.complexExpression]);

	private static withoutQuoteCascades(allTokens: BaseToken[], problemTokens: BaseToken[]): BaseToken[] {
		const isXPath = (token: BaseToken | undefined) => !!token && token.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber;
		const position = (token: BaseToken) => token.line * 1000000 + token.startCharacter;
		let result = problemTokens;
		let index = 0;
		while (index < allTokens.length) {
			if (!isXPath(allTokens[index])) {
				index++;
				continue;
			}
			// an expression: its first token, the one after its last, and its literal followed directly by a name, if any
			const runStart = index;
			while (index < allTokens.length && isXPath(allTokens[index])) {
				index++;
			}
			const run = allTokens.slice(runStart, index);
			const from = position(run[0]);
			const to = position(run[run.length - 1]);
			const inRun = (token: BaseToken) => position(token) >= from && position(token) <= to;
			const unterminated = result.some((token) => token.error === ErrorType.XPathStringLiteral && inRun(token));
			// ending with what's between a literal and the next, e.g. ', ' in 'A1, ' - not e.g. 'book'any, which is reported as it is
			const literalIndex = run.findIndex((token, i) => {
				const next = run[i + 1];
				return token.tokenType === TokenLevelState.string && !!next && next.line === token.line && next.startCharacter === token.startCharacter + token.length &&
					XsltTokenDiagnostics.literalFollowers.has(next.tokenType) && /[,:(\[{\s]$/.test(token.value.substring(0, token.value.length - 1));
			});
			const literal = literalIndex < 0 ? undefined : run[literalIndex];
			const isCascade = !!literal && result.some((token) => inRun(token) && position(token) > position(literal));
			if (!unterminated && !isCascade) {
				continue;
			}
			result = result.filter((token) => !inRun(token) || (token.error !== ErrorType.BracketNesting && (!isCascade || position(token) < position(literal!))));
			if (isCascade) {
				// the whole literal, from its first part on an earlier line, if it's on more than one
				let first = literalIndex;
				while (first > 0 && run[first - 1].tokenType === TokenLevelState.string && run[first - 1].line < run[first].line) {
					first--;
				}
				const text = run.slice(first, literalIndex + 1).map((part) => part.value).join('\n');
				result.push({ ...run[first], error: ErrorType.XPathStringLiteralQuote, value: text + '\u0001' + run[literalIndex + 1].value });
			}
		}
		return result;
	}

	private static appendDiagnosticsFromProblemTokens(variableRefDiagnostics: vscode.Diagnostic[], tokens: BaseToken[]): vscode.Diagnostic[] {
		tokens.forEach(token => {
			let line = token.line;
			let endChar = token.startCharacter + token.length;
			let tokenValue = token.value;
			let msg: string;
			let diagnosticMetadata: vscode.DiagnosticTag[] = [];
			let severity = vscode.DiagnosticSeverity.Error;
			let errCode = DiagnosticCode.none;
			let isFunctionContextProblem = false;
			switch (token.error) {
				case ErrorType.AxisName:
					msg = `XPath: Invalid axis name: '${tokenValue}'`;
					break;
				case ErrorType.BracketNesting:
					let matchingChar: any = XsltTokenDiagnostics.getMatchingSymbol(tokenValue);
					msg = matchingChar.length === 0 ? `XPath: No match found for '${tokenValue}'` : `'${tokenValue}' has no matching '${matchingChar}'`;
					diagnosticMetadata = [vscode.DiagnosticTag.Unnecessary];
					break;
				case ErrorType.ElementNesting:
					msg = `XML: Start tag '${tokenValue}' has no matching close tag`;
					break;
				case ErrorType.ExpectedElseAfterThen:
					msg = `XML: Expected 'else' but found '${tokenValue}'`;
					break;
				case ErrorType.XPathTypeEmptyArity:
					msg = `XPath Type: Expected type specifier within '${tokenValue}'`;
					break;
				case ErrorType.ExpectedDollarAfterComma:
					msg = `XML: Expected '$' but found '${tokenValue}'`;
					break;
				case ErrorType.EntityName:
					msg = `XML: Invalid entity name '${tokenValue}'`;
					break;
				case ErrorType.EntityNotDeclared:
					msg = `XML: Entity '${tokenValue}' is not declared in the DOCTYPE`;
					break;
				case ErrorType.EntityNotDeclaredNoDoctype:
					msg = `XML: Entity '${tokenValue}' is not declared - only lt, gt, amp, quot and apos are predefined: declare others in a DOCTYPE, or use a character reference, e.g. &#160;`;
					break;
				case ErrorType.CharRefNotXMLChar:
					msg = `XML: Character reference '&${tokenValue};' is to a character that isn't allowed in XML`;
					break;
				case ErrorType.CommentDoubleHyphen:
					msg = `XML: '--' is not allowed inside a comment`;
					break;
				case ErrorType.CodepointNotXMLChar:
					msg = `XPath: ${tokenValue} fails at run time (FOCH0001): the codepoint isn't an XML 1.0 character - unless the processor is set up for XML 1.1`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.OptionUnknown:
				case ErrorType.OptionUnknownIgnored: {
					const [option, functionName] = tokenValue.split(RecordTypes.valueSeparator);
					const isError = token.error === ErrorType.OptionUnknown;
					msg = `XPath: '${option}' is not an option of ${functionName}() - ` + (isError ? 'Saxon raises XPTY0004 for an option it doesn\'t recognize' :
						'Saxon ignores it, but raises XPTY0004 for it with syntax extensions on, as for XSLT 4.0');
					severity = isError ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.recordFieldUnknown;
					break;
				}
				case ErrorType.OptionValueUnknown: {
					const [value, functionName, option, values, code] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: '${value}' is not a value of the ${functionName}() option '${option}' (${code}) - it may be: ${values}`;
					break;
				}
				case ErrorType.OptionValueType: {
					const [option, functionName, optionType] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: The value of the ${functionName}() option '${option}' must be of type ${optionType} (XPTY0004)`;
					break;
				}
				case ErrorType.SystemPropertyUnknown:
					msg = `XPath: '${tokenValue}' is not a system property in the XSLT namespace - system-property() returns an empty string for it`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.TextLooksLikeTvt:
					msg = `XSLT: '${tokenValue}' is output as written: expand-text is off here - for a text value template, add expand-text="yes" to an xsl: element, or xsl:expand-text="yes" to a literal result element`;
					severity = vscode.DiagnosticSeverity.Information;
					break;
				case ErrorType.MultiRoot:
					msg = 'XML: More than one root element';
					break;
				case ErrorType.ProcessingInstructionName:
					msg = `XML: Invalid processing instruction name: '${tokenValue}`;
					break;
				case ErrorType.ElementNestingX:
					msg = `XML: Unexpected close tag '${tokenValue}'`;
					break;
				case ErrorType.XPathKeyword:
					msg = `XPath: Found: '${tokenValue}' expected keyword or operator`;
					break;
				case ErrorType.XMLName:
					msg = `XML: Invalid XML name: '${tokenValue}'`;
					break;
				case ErrorType.XMLNameList:
					let nameParts = tokenValue.split(' ');
					msg = `XSLT: Expected list of valid names (with declared prefixes) in '${nameParts[0]}' but found ${nameParts[1]}`;
					break;
				case ErrorType.XMLRootMissing:
					msg = `XML: Root element is missing`;
					break;
				case ErrorType.XSLTName:
					msg = `XSLT: Invalid XSLT name: '${tokenValue}'`;
					break;
				case ErrorType.XSLTInstrUnexpected:
					msg = `XSLT: instruction: ${tokenValue} not valid in this context`;
					break;
				case ErrorType.DuplicateParameterName:
					msg = `XSLT: Duplicate parameter name: '${tokenValue}'`;
					break;
				case ErrorType.MissingTemplateParam:
					let pParts = tokenValue.split('#');
					msg = `XSLT: xsl:param '${pParts[1]}' is not declared for template '${pParts[0]}'`;
					break;
				case ErrorType.XSLTAttributeEmpty:
					const [emptyElement, emptyAttribute] = tokenValue.split('!');
					const emptyProblem = XsltTokenDiagnostics.emptyValueProblem(emptyElement, emptyAttribute)!;
					msg = `XSLT: The ${emptyAttribute} attribute of ${emptyElement} is empty - ${emptyProblem.reason} (${emptyProblem.code})`;
					break;
				case ErrorType.XMLAttributeValueUnexpected:
					let aParts = tokenValue.split('!');
					msg = `ATTRIBUTE: value '${aParts[0]}' is invalid for attribute '${aParts[1]}' - expected values: ${aParts[2]}`;
					break;
				case ErrorType.IterateParamInvalid:
					msg = `XSLT: param name '${tokenValue}' in xsl:with-param is not declared in parent xsl:instruction:`;
					break;
				case ErrorType.TemplateNameUnresolved:
					msg = `XSLT: xsl:template with name '${tokenValue}' not found`;
					break;
				case ErrorType.XSpecNotPublic: {
					const [kind, name, packageName] = tokenValue.split('\u001f');
					msg = `XSpec: the ${kind} '${name}' isn't public in the package ${packageName} - only its public functions and templates can be called`;
					break;
				}
				case ErrorType.XSpecFunctionUnresolved:
					msg = `XSpec: function '${tokenValue}' not found in the stylesheet under test`;
					break;
				case ErrorType.XSLTFunctionNamePrefix: {
					errCode = DiagnosticCode.unresolvedGenericRef;
					const [functionName, reason] = tokenValue.split(RecordTypes.valueSeparator);
					msg = reason === 'Saxon-HE' ?
						`XSLT: missing namespace prefix in xsl:function name '${functionName}' - a function name without a prefix is an XSLT 4.0 extension, not available in Saxon-HE (XTSE0740)` :
						`XSLT: missing namespace prefix in xsl:function name '${functionName}' - a function name without a prefix requires XSLT 4.0 (XTSE0740)`;
					break;
				}
				case ErrorType.FunctionResultEmpty:
					msg = `XSLT: The function '${tokenValue}' has no content, so it always returns an empty sequence - if its 'as' type doesn't allow an empty sequence, this is a type error (XTTE0780)`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.XSLTFunctionNameShadowsBuiltin: {
					const [shadowedName, shadowedArity] = tokenValue.split('#');
					msg = `XSLT: The function '${shadowedName}' replaces the built-in function fn:${shadowedName}#${shadowedArity} - a call of '${shadowedName}' without a prefix, with ${shadowedArity} argument${shadowedArity === '1' ? '' : 's'}, calls this function instead`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.AttributeSetUnresolved:
					errCode = DiagnosticCode.unresolvedGenericRef;
					msg = `XSLT: xsl:attribute-set with name '${tokenValue}' not found`;
					break;
				case ErrorType.MissingPrefixInList:
					errCode = DiagnosticCode.unresolvedGenericRef;
					msg = `XSLT: Namespace prefix '${tokenValue}' is not declared`;
					break;
				case ErrorType.XSLTKeyUnresolved:
					errCode = DiagnosticCode.unresolvedGenericRef;
					msg = `XSLT: xsl:key declaration with name '${tokenValue}' not found`;
					break;
				case ErrorType.OperatorNotSupported:
					msg = `XPath: The '${tokenValue}' operator is not supported by Saxon 13 - for a conditional use if (...) then ... else ...`;
					break;
				case ErrorType.FixedNamespacesToken: {
					const [fixedToken, reason] = tokenValue.split(RecordTypes.valueSeparator);
					msg = reason === 'xmlns' ? `XSLT: The prefix xmlns can't be bound in fixed-namespaces: '${fixedToken}' (XTSE0122)` :
						reason === 'xml' ? `XSLT: The prefix xml can only be bound to the XML namespace, and no other prefix to it: '${fixedToken}' (XTSE0122)` :
						`XSLT: The fixed-namespaces token '${fixedToken}' isn't #standard, a prefix declared on this element, a standard prefix or prefix=uri - and as a URI, the XML document it refers to can't be read (XTSE0122)`;
					break;
				}
				case ErrorType.KindTestNameRequiresXPath40: {
					const [kind, text, reason] = tokenValue.split(RecordTypes.valueSeparator);
					msg = reason === 'union' ? `XPath: A union of names in ${kind}(...), e.g. ${kind}(a | b), requires XPath 4.0` :
						`XPath: The wildcard '${text}' in ${kind}(...) requires XPath 4.0 - before it, only a name or '*' is allowed`;
					break;
				}
				case ErrorType.NodeTestRequiresXPath40:
					msg = `XPath: The '${tokenValue}(...)' node test requires XPath 4.0`;
					break;
				case ErrorType.TypeNodeTestNotSupported:
					msg = `XPath: Type node tests, e.g. ~record(...) or ~xs:string, are not supported by Saxon 13: '${tokenValue}'`;
					break;
				case ErrorType.RecordStepNeedsJtree:
					msg = `XPath: A value with the record type ${tokenValue} must be converted with jtree() before '/', e.g. jtree($value)/field (Saxon 13 reports XPTY0019)`;
					break;
				case ErrorType.RecordStepUnknown: {
					const [field, recordName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: Child step '${field}' - this is not a field of the record type: ${recordName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.ItemTypeDuplicate:
					msg = `XSLT: Duplicate xsl:item-type name '${tokenValue}' - not allowed for declarations with the same import precedence (XTSE4030). Saxon 13 uses the last declaration`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.ItemTypeReservedNamespace:
					msg = `XSLT: The xsl:item-type name '${tokenValue}' is in a reserved namespace`;
					break;
				case ErrorType.ItemTypeCircular:
					msg = `XSLT: The item type '${tokenValue}' refers to itself, directly or through other named item types (XTSE4035)`;
					break;
				case ErrorType.AccumulatorNotApplicable:
					msg = `XSLT: The accumulator '${tokenValue}' is not listed in any use-accumulators attribute, e.g. on xsl:mode, so it only applies to documents loaded with functions such as doc()`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.AccumulatorNameUnresolved:
					errCode = DiagnosticCode.unresolvedGenericRef;
					msg = `XSLT: xsl:accumulator with name '${tokenValue}' not found`;
					break;
				case ErrorType.CharacterMapNameUnresolved:
					errCode = DiagnosticCode.unresolvedGenericRef;
					msg = `XSLT: xsl:character-map with name '${tokenValue}' not found`;
					break;
				case ErrorType.DuplicateCharacterMapName:
					msg = `XSLT: Duplicate xsl:character-map name '${tokenValue}'`;
					break;
				case ErrorType.TemplateModeUnresolved:
					msg = `XSLT: No template rule has the mode '${tokenValue}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.ParentLessText:
					msg = `XML: Text found outside root element: '${tokenValue}`;
					break;
				case ErrorType.XSLTNamesapce:
					msg = tokenValue ? `Expected on the root element: xmlns:${tokenValue}='http://www.w3.org/1999/XSL/Transform' prefix/namespace-uri binding` :
						`Expected on the root element: xmlns='http://www.w3.org/1999/XSL/Transform' default namespace declaration`;
					break;
				case ErrorType.XSLTPrefix:
					msg = `XSLT: Undeclared prefix in name: '${tokenValue}'`;
					break;
				case ErrorType.XMLDeclaration:
					msg = `XML: Invalid content in XML declaration: '${tokenValue}'`;
					break;
				case ErrorType.XPathUnexpected:
					msg = `XPath: Expression context - unexpected token here: ${tokenValue} `;
					break;
				case ErrorType.XPathFunctionUnexpected:
					msg = `XPath: Unexpected function after expression: '${tokenValue}()' `;
					break;
				case ErrorType.FunctionAfterArrowOp:
					msg = `XPath: Expected function after arrow operator`;
					break;
				case ErrorType.ItemTypeRequiresXPath40:
					msg = `XPath: The '${tokenValue}(...)' item type requires XPath 4.0`;
					break;
				case ErrorType.ChoiceTypeRequiresXPath40:
					msg = `XPath: Choice item types, e.g. (xs:date | xs:time), require XPath 4.0`;
					break;
				case ErrorType.ObsoleteItemType:
					msg = tokenValue === 'union' ? `XPath: 'union(...)' is not supported - use a choice item type instead, e.g. (xs:date | xs:time)` :
						tokenValue === 'type' ? `XPath: 'type(...)' is not supported - use the named item type directly, e.g. my:type instead of type(my:type)` :
						`XPath: '${tokenValue}(...)' is not supported - use 'record(...)' instead`;
					break;
				case ErrorType.InlineFunctionFnRequiresXPath40:
					msg = `XPath: The 'fn' keyword for inline functions requires XPath 4.0 - use 'function' instead`;
					break;
				case ErrorType.FocusFunctionRequiresXPath40:
					msg = `XPath: Focus functions, e.g. ${tokenValue} { . + 1 }, require XPath 4.0`;
					break;
				case ErrorType.KeywordArgumentRequiresXPath40:
					msg = `XPath: Keyword arguments, e.g. ${tokenValue} := value, require XPath 4.0`;
					break;
				case ErrorType.KeywordArgumentUnknown: {
					const [keyword, fnName] = tokenValue.split('#');
					msg = `XPath: The function '${fnName}' has no parameter named '${keyword}'`;
					break;
				}
				case ErrorType.KeywordArgumentDuplicate:
					msg = `XPath: Duplicate keyword argument: '${tokenValue}'`;
					break;
				case ErrorType.PositionalArgumentAfterKeyword:
					msg = `XPath: A positional argument cannot follow a keyword argument`;
					break;
				case ErrorType.NamespaceDeclRequiresXPath40:
					msg = `XPath: Namespace declarations in an XPath expression require XPath 4.0`;
					break;
				case ErrorType.NamespaceDeclOrder:
					msg = `XPath: 'declare default element namespace' must come before any 'declare namespace'`;
					break;
				case ErrorType.NamespaceDeclSemicolon:
					msg = `XPath: Expected ';' after the namespace declaration's URI: ${tokenValue}`;
					break;
				case ErrorType.OptionalParamRequiresXSLT40:
					msg = `XSLT: Optional function parameters, with required="no", require XSLT 4.0: '${tokenValue}'`;
					break;
				case ErrorType.RequiredParamAfterOptional:
					msg = `XSLT: A required function parameter cannot follow an optional parameter: '${tokenValue}'`;
					break;
				case ErrorType.RecordFieldMissing: {
					const [field, recordName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: Record field '${field}' is missing - it's required by the record type: ${recordName}`;
					errCode = DiagnosticCode.recordFieldMissing;
					break;
				}
				case ErrorType.RecordFieldUnknown: {
					const [field, recordName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: '${field}' is not a field of the record type: ${recordName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.recordFieldUnknown;
					break;
				}
				case ErrorType.RecordInstructionFieldMissing: {
					const [field, recordName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: Record field '${field}' is missing from the xsl:record - it's required by the record type: ${recordName}`;
					errCode = DiagnosticCode.recordFieldMissing;
					break;
				}
				case ErrorType.RecordInstructionFieldUnknown: {
					const [field, recordName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: The xsl:record attribute '${field}' is not a field of the record type: ${recordName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.recordFieldUnknown;
					break;
				}
				case ErrorType.SwitchCaseNotEnumValue: {
					const [value, typeText] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: '${value}' is not one of the values of the enumeration type ${typeText}, so this xsl:when never matches it`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.SwitchCaseDuplicate:
					msg = `XPath: '${tokenValue}' is also tested by an earlier xsl:when, so this xsl:when never matches it`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteParamDuplicate:
					msg = `XSLT: The documentation note already has an @param for '$${tokenValue}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteParamsMissing:
					msg = `XSLT: The documentation note has no @param for: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Information;
					errCode = DiagnosticCode.noteParamsMissing;
					break;
				case ErrorType.NoteFieldDuplicate:
					msg = `XSLT: The documentation note already has an @field for '${tokenValue}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteFieldsMissing:
					msg = `XSLT: The documentation note has no @field for: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Information;
					errCode = DiagnosticCode.noteFieldsMissing;
					break;
				case ErrorType.NoteFieldUnknown: {
					const [fieldName, typeName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: The documentation note's @field '${fieldName}' is not a field of the record type ${typeName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.NoteValueDuplicate:
					msg = `XSLT: The documentation note already has an @value for ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteValuesMissing:
					msg = `XSLT: The documentation note has no @value for: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Information;
					errCode = DiagnosticCode.noteValuesMissing;
					break;
				case ErrorType.NoteValueUnknown: {
					const [valueLabel, typeName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: The documentation note's @value ${valueLabel} is not a value of the enumeration type ${typeName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.NoteValueNotApplicable:
					msg = `XSLT: @value is for the values of an enumeration type, declared with xsl:item-type - not for ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteTagNotApplicable: {
					const [tagName, target] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: @${tagName} is not for ${target}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.SaxonTypeAlias:
					msg = `XSLT: ${tokenValue} is ignored by Saxon 12.8 and later - use xsl:item-type: one quick fix converts the type aliases in all the workspace's files`;
					severity = vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.saxonTypeAlias;
					break;
				case ErrorType.NoteRequiresXSLT40:
					msg = 'XSLT: xsl:note is XSLT 4.0 - an XSLT 3.0 processor reports XTSE0010 for it. Use version="4.0", or exclude it with use-when="false()"';
					severity = vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.noteRequiresXSLT40;
					break;
				case ErrorType.NoteVariableUnknown:
					msg = `XSLT: The module note's @variable '$${tokenValue}' is not a global variable of this module`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteVariableDuplicate:
					msg = `XSLT: The module note already has an @variable for '$${tokenValue}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteVariablesMissing:
					msg = `XSLT: The module note has no @variable for: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Information;
					errCode = DiagnosticCode.noteVariablesMissing;
					break;
				case ErrorType.NoteFieldNotApplicable:
					msg = `XSLT: @field is for the fields of a record type, declared with xsl:item-type - not for ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.NoteParamUnknown: {
					const [paramName, declarationName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: The documentation note's @param '$${paramName}' is not a parameter of this ${declarationName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.IterateTailPosition:
					msg = `XSLT: ${tokenValue} must be the last instruction of xsl:iterate - or of an xsl:if, xsl:when, xsl:otherwise, xsl:try or xsl:catch in that position`;
					break;
				case ErrorType.IterateParamOrder:
					msg = `XSLT: xsl:param must come before any other content of xsl:iterate`;
					break;
				case ErrorType.IterateOnCompletionOrder:
					msg = `XSLT: xsl:on-completion must come after any xsl:param and before any other content of xsl:iterate`;
					break;
				case ErrorType.SwitchWithoutWhen:
					msg = `XSLT: xsl:switch must contain at least one xsl:when`;
					break;
				case ErrorType.ChooseWithoutWhen:
					msg = `XSLT: xsl:choose must contain at least one xsl:when (XTSE0010)`;
					break;
				case ErrorType.OtherwiseNotLast:
					msg = `XSLT: xsl:otherwise must come after every xsl:when of xsl:choose (XTSE0010)`;
					break;
				case ErrorType.SortNotFirst:
					msg = `XSLT: xsl:sort must come before any other content of ${tokenValue} (XTSE0010)`;
					break;
				case ErrorType.WithParamDuplicate:
					msg = `XSLT: Duplicate xsl:with-param name: '${tokenValue}' (XTSE0670)`;
					break;
				case ErrorType.SelectAndContent:
					msg = `XSLT: ${tokenValue} has a select attribute, so it must be empty (XTSE0620)`;
					break;
				case ErrorType.TemplateWithoutNameOrMatch:
					msg = `XSLT: xsl:template must have a match or a name attribute (XTSE0500)`;
					break;
				case ErrorType.MissingXsltAttribute:
					msg = `XSLT: missing attribute: '${tokenValue}'`;
					break;
				case ErrorType.TemplateAttributeWithoutMatch:
					msg = `XSLT: xsl:template has a ${tokenValue} attribute, so it must have a match attribute (XTSE0500)`;
					break;
				case ErrorType.ApplyTemplatesDefaultMode: {
					const modes = tokenValue.split(' ');
					msg = `XSLT: xsl:apply-templates without a mode applies the default mode, not the template rule's mode${modes.length > 1 ? 's' : ''} ` +
						`${modes.map((mode: string) => `'${mode}'`).join(', ')} - add mode="#current", or mode="#default" if that's intended`;
					severity = vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.applyTemplatesDefaultMode;
					break;
				}
				case ErrorType.ModeNotApplied:
					msg = `XSLT: no xsl:apply-templates in the stylesheet's modules applies the mode '${tokenValue}' - its template rules run only if it's ` +
						`the initial mode, or a stylesheet that isn't found here applies it. Was a mode added here but not to the xsl:apply-templates meant to reach it?`;
					severity = vscode.DiagnosticSeverity.Hint;
					errCode = DiagnosticCode.modeNotApplied;
					break;
				case ErrorType.SwitchCasesMissing:
					msg = `XSLT: xsl:switch has no xsl:when or xsl:otherwise for the enumeration values: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Information;
					errCode = DiagnosticCode.switchCasesMissing;
					break;
				case ErrorType.ArgumentTypeMismatch: {
					const [argument, argType, paramType, reason] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: The type of '${argument}', ${argType}, doesn't match the parameter type ${paramType} - ${reason}`;
					break;
				}
				case ErrorType.EnumValueUnknown: {
					const [value, typeText] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: '${value}' is not one of the values of the enumeration type: ${typeText}`;
					break;
				}
				case ErrorType.RecordFieldValueType: {
					const [field, fieldType] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: The value for record field '${field}' must be of type: ${fieldType}`;
					break;
				}
				case ErrorType.NoteReferenceUnknown: {
					const [reference, kind] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XSLT: The documentation note's @see '${reference}' is not a ${kind} declared in this stylesheet or the modules it includes or imports`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.RecordLookupUnknown: {
					const [field, recordName] = tokenValue.split(RecordTypes.valueSeparator);
					msg = `XPath: Lookup of '${field}' - this is not a field of the record type: ${recordName}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.UndeclaredItemType:
					msg = `XPath: The item type '${tokenValue}' is not declared - expected an xsl:item-type declaration with this name`;
					break;
				case ErrorType.ExtensibleRecordType:
					msg = `XPath: Extensible record types, e.g. record(*), are not supported by Saxon 13 - use map(*) instead`;
					break;
				case ErrorType.RecordFieldDuplicate:
					msg = `XPath: Duplicate field name in the record type: '${tokenValue}'`;
					break;
				case ErrorType.UriLiteralUnclosed:
					msg = `XPath: The braced URI literal has no closing '}': ${tokenValue}`;
					break;
				case ErrorType.UriLiteralLocalName:
					msg = `XPath: A local name must follow the braced URI literal, with no space between: ${tokenValue}`;
					break;
				case ErrorType.UriLiteralPrefix:
					msg = `XPath: The local name after a braced URI literal cannot have a prefix: ${tokenValue}`;
					break;
				case ErrorType.PatternOperator:
					msg = `XSLT: '${tokenValue}' is not allowed in a pattern, except within a predicate or function call - for either of two patterns, use '|'`;
					break;
				case ErrorType.MapKeyDuplicate:
					msg = `XPath: Duplicate key in the map constructor: ${tokenValue}`;
					break;
				case ErrorType.XSpecVariableFromMissingImport:
					msg = `XSpec: The variable ${tokenValue} isn't declared here - it may be declared in an XSpec file imported with x:import that isn't found`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.XSpecVariableNotInEveryCopy: {
					const [variable, ...labels] = tokenValue.split('\u001f');
					const where = labels.map((label) => `'${label}'`).join(', ');
					msg = `XSpec: ${variable} isn't in scope where ${labels.length === 1 ? 'the scenario' : 'the scenarios'} ${where} ${labels.length === 1 ? 'uses' : 'use'} this with x:like - XSpec fails to compile ${labels.length === 1 ? 'it' : 'them'} (XPST0008)`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				}
				case ErrorType.MapEntryNotMap:
					msg = `XPath: Expected ':' after the map key ${tokenValue} - a map constructor entry without ':' must be a map, to merge`;
					break;
				case ErrorType.MapEntryKeyDuplicate:
					msg = `XSLT: Duplicate key in the xsl:map - an xsl:map-entry has the same key: ${tokenValue}`;
					break;
				case ErrorType.MapEntryKeyDuplicateHandled:
					msg = `XSLT: Duplicate key in the xsl:map, handled by its duplicates attribute - an xsl:map-entry has the same key: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.EnumValueDuplicate:
					msg = `XPath: Duplicate value in the enumeration type: '${tokenValue}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					errCode = DiagnosticCode.enumValueDuplicate;
					break;
				case ErrorType.Placeholder:
					msg = `XPath: Placeholder '${tokenValue}' - replace it with a value for '${tokenValue.substring(XsltTokenDiagnostics.placeholderPrefix.length)}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.XPathLessThanInAttribute:
					msg = `XML: A '<' character is not allowed in an attribute value - use '&lt;' instead: '${tokenValue}'`;
					break;
				case ErrorType.XPathLessThanTagStart:
					msg = `XPath: Expected '}' to end the text value template before '<' - use '&lt;' for the less-than operator`;
					break;
				case ErrorType.EnclosedModeName:
					msg = `XSLT: An xsl:mode with enclosed xsl:template elements must have a name attribute`;
					break;
				case ErrorType.EnclosedTemplateAttribute:
					msg = `XSLT: A template rule enclosed within xsl:mode must not have a '${tokenValue}' attribute`;
					break;
				case ErrorType.EnclosedTemplateMatch:
					msg = `XSLT: A template rule enclosed within xsl:mode must have a match attribute`;
					break;
				case ErrorType.QNameLiteralRequiresXPath40:
					msg = `XPath: The QName literal '${tokenValue}' requires XPath 4.0`;
					break;
				case ErrorType.TypedBindingRequiresXPath40:
					msg = `XPath: A type declaration with 'as' for a variable binding requires XPath 4.0`;
					break;
				case ErrorType.ForKeyValueRequiresXPath40:
					msg = `XPath: 'for ${tokenValue}' map bindings require XPath 4.0`;
					break;
				case ErrorType.NumberRequiresXPath40:
					msg = `XPath: Hexadecimal and binary numeric literals, and '_' digit separators, require XPath 4.0: '${tokenValue}'`;
					break;
				case ErrorType.PositionalVariableRequiresXPath40:
					msg = `XPath: A positional variable, 'at $var', in a for clause requires XPath 4.0`;
					break;
				case ErrorType.OperatorRequiresXPath40:
					msg = `XPath: The '${tokenValue}' operator requires XPath 4.0`;
					break;
				case ErrorType.AxisRequiresXPath40:
					msg = `XPath: The axis '${tokenValue}' requires XPath 4.0`;
					break;
				case ErrorType.MapConstructorRequiresXPath40:
					msg = `XPath: A map constructor without the 'map' keyword requires XPath 4.0`;
					break;
				case ErrorType.BracedIfRequiresXPath40:
					msg = `XPath: An 'if' expression without 'then' and 'else' requires XPath 4.0`;
					break;
				case ErrorType.XPathEmpty:
					msg = 'XSLT: Expected XPath expression';
					break;
				case ErrorType.XPathName:
					msg = `XPath: Invalid name: '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemForFn:
					errCode = DiagnosticCode.fnWithNoContextItem;
					msg = `XPath: Context-item is missing for function: '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemForCurrent:
					errCode = DiagnosticCode.currentWithNoContextItem;
					msg = `XPath: Context-item is missing for: '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemGeneral:
					errCode = DiagnosticCode.noContextItem;
					msg = `XPath: Context-item is missing for: '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemForPosition:
					errCode = DiagnosticCode.positionWithNoContextItem;
					msg = `XPath: Context-item is missing for: ''position()`;
					break;
				case ErrorType.MissingContextItemForGrouping:
					errCode = DiagnosticCode.groupOutsideForEachGroup;
					msg = `XSLT: Outside a 'xsl:for-each-group' - will always return an empty sequence: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.MissingContextItemForMerge:
					errCode = tokenValue.includes('()') ? DiagnosticCode.groupOutsideForEachGroup : DiagnosticCode.groupOutsideMerge;
					msg = `XSLT: Outside a 'xsl:merge-action' - will always return an empty sequence: ${tokenValue}`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.MissingContextItemForLast:
					errCode = DiagnosticCode.lastWithNoContextItem;
					msg = `XPath: Context-item is missing for: 'last(')`;
					break;
				case ErrorType.MissingContextItemForRoot:
					errCode = DiagnosticCode.rootWithNoContextItem;
					msg = `XPath: Context-item is missing for root: '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemForRootOnly:
					errCode = DiagnosticCode.rootOnlyWithNoContextItem;
					msg = `XPath: Context-item is missing for root selector: '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemForInstr:
					errCode = DiagnosticCode.instrWithNoContextItem;
					msg = `XSLT: Context-item is missing ('select' attribute needed here): '${tokenValue}'`;
					break;
				case ErrorType.MissingContextItemForCallTemplate:
					msg = `XSLT: No context-item present for 'xsl:call-template' instruction`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.MissingContextItemForRegex:
					errCode = DiagnosticCode.regexNoContextItem;
					msg = `XSLT: Outside <xsl:matching-substring> will always be empty: '${tokenValue}'`;
					severity = vscode.DiagnosticSeverity.Warning;
					break;
				case ErrorType.XPathOperatorUnexpected:
					msg = `XPath: Operator unexpected at this position: '${tokenValue}'`;
					break;
					break;
				case ErrorType.XPathIfAwaitingThen:
					msg = `XPath: 'then' expected after 'if ($condition)' but found: '${tokenValue}'`;
					break;
				case ErrorType.XPathAwaiting:
					msg = `XPath: Expected expression following: '${tokenValue}'`;
					break;
				case ErrorType.XPathConditionExpected:
					msg = `XPath: Expected '($expression)' but found: '()'`;
					break;
				case ErrorType.DTD:
					msg = `XML: DTD position error: '${tokenValue}'`;
					break;
				case ErrorType.XPathStringLiteralQuote:
					const [literalText, follower] = tokenValue.split('\u0001');
					const quote = literalText.charAt(0);
					const content = literalText.substring(1, literalText.length - 1);
					// the quote is probably missing before the first separator in the literal, e.g. after 'A1 in 'A1, '
					const separator = content.search(/[,:\s)\]}]/);
					const shown = literalText.length > 40 ? literalText.substring(0, 39) + '…' : literalText;
					msg = `XPath: A quote may be missing - the string literal ${shown.replace(/\n\s*/g, ' ')} is followed directly by '${follower}'` +
						(separator > 0 ? `: e.g. a closing ${quote} after ${quote}${content.substring(0, separator)}` : '') +
						'. Other problems in the expression after it are reported once it\'s fixed';
					break;
				case ErrorType.XPathStringLiteral:
					msg = `String literal not terminated properly: ${tokenValue}`;
					break;
				case ErrorType.XPathFunction:
					errCode = DiagnosticCode.unresolvedGenericRef;
					let parts = tokenValue.split('#');
					if (parts[0].includes(':') && !parts[0].startsWith('Q{')) {
						// a prefixed function, e.g. ext:lookup - the quick fix adds the prefix to the setting
						errCode = DiagnosticCode.prefixedFunctionNotFound;
					}
					msg = `XPath: Function: '${parts[0]}' with ${parts[1]} arguments not found`;
					break;
				case ErrorType.XPathTypeFullArity:
					let parts2 = tokenValue.split('#');
					const arityMsg = parts2[2];
					const arityNum = parts2[1];
					const typeName = parts2[0];
					msg = `XPath Type: Expected number of itemType arguments for '${typeName}()' is ${arityMsg} but found: ${arityNum}`;
					break;
				case ErrorType.SchNsPrefix:
					errCode = DiagnosticCode.schNsPrefix;
					msg = `XPath: The prefix '${tokenValue}' isn't declared with sch:ns - SchXslt2 declares only the sch:ns prefixes in its validation stylesheet, not those declared with xmlns`;
					break;
				case ErrorType.XPathFunctionParseHtml:
					errCode = DiagnosticCode.parseHtmlRef;
					severity = vscode.DiagnosticSeverity.Warning;
					msg = `XPath: The 'parse-html' function requires the 'htmlParserJar' setting when invoked from VS Code`;
					break;
				case ErrorType.XPathFunctionXdmDebug:
					errCode = DiagnosticCode.xdmDebugRef;
					severity = vscode.DiagnosticSeverity.Warning;
					msg = `XPath: '${tokenValue.split('#')[0]}' function not defined - use QuickFix to include the xdm-view module`;
					break;
				case ErrorType.XPathTypeName:
					msg = `XPath: Invalid type: '${tokenValue}'`;
					break;
				case ErrorType.XPathNumber:
					msg = `XPath: Invalid numeric literal: '${tokenValue}'`;
					break;
				case ErrorType.XPathFunctionNamespace:
					errCode = DiagnosticCode.unresolvedGenericRef;
					let partsNs = tokenValue.split('#');
					msg = `XPath: Undeclared prefix in function: '${partsNs[0]}'`;
					break;
				case ErrorType.XPathExpectedComplex:
					const expected = tokenValue === ':=' ? 'in' : ':=';
					msg = `XPath: '${tokenValue}' is invalid here, expected  '${expected}'`;
					break;
				case ErrorType.XPathPrefix:
					errCode = DiagnosticCode.unresolvedGenericRef;
					msg = `XPath: Undeclared prefix in name: '${tokenValue}'`;
					break;
				case ErrorType.XMLAttNameSyntax:
					msg = `XML: Missing whitespace before attribute '${tokenValue}'`;
					break;
				case ErrorType.XMLAttEqualExpected:
					msg = `XML: Missing '=' after attribute '${tokenValue}'`;
					break;
				case ErrorType.XMLDupllicateAtt:
					msg = `XML: Attribute '${tokenValue}' is a duplicate`;
					break;
				case ErrorType.XMLXMLNS:
					msg = `XML: Undeclared prefix found for element '${tokenValue}'`;
					break;
				case ErrorType.XMLAttributeName:
					msg = `XML: Invalid attribute names on element '${tokenValue}'`;
					break;
				case ErrorType.AnonymousFunctionSyntax:
					msg = `XPath: Unexpected token '${tokenValue}' - expected syntax: \n'function($v) {expression} or\n'function($v as <TYPE>) as <TYPE> {expression}'`;
					break;
				case ErrorType.XMLAttributeXMLNS:
					msg = `XML: Invalid prefix for attribute on element '${tokenValue}'`;
					break;
				case ErrorType.XSLTAttrUnexpected:
					msg = `XSLT: Invalid attribute on element '${tokenValue}'`;
					break;
				case ErrorType.DuplicateVarName:
					msg = `XSLT: Duplicate global variable/parameter name: '${tokenValue}'`;
					break;
				case ErrorType.DuplicateFnName:
					msg = `XSLT: Duplicate function name and arity: '${tokenValue}'`;
					break;
				case ErrorType.DuplicateTemplateName:
					msg = `XSLT: Duplicate xsl:template name '${tokenValue}'`;
					break;
				case ErrorType.DuplicateAccumulatorName:
					msg = `XSLT: Duplicate xsl:accumulator name '${tokenValue}'`;
					break;
				default:
					msg = 'Unexepected Error';
					break;
			}
			if (token.startCharacter > -1 && endChar > -1) {
				variableRefDiagnostics.push({
					code: errCode,
					message: msg,
					range: new vscode.Range(new vscode.Position(line, token.startCharacter), new vscode.Position(line, endChar)),
					severity: severity,
					tags: diagnosticMetadata,
					source: ''
				});
			}
		});
		return variableRefDiagnostics;
	}

	private static getMatchingSymbol(text: string) {
		let r = '';
		switch (text) {
			case '(':
				r = ')';
				break;
			case '[':
				r = ']';
				break;
			case '{':
				r = '}';
				break;
			case ')':
				r = '(';
				break;
			case ']':
				r = '[';
				break;
			case '}':
				r = '{';
				break;
			case 'if':
				r = 'then';
				break;
			case 'then':
				r = 'else';
				break;
			case 'let':
			case 'for':
				r = 'return';
				break;
			case 'every':
			case 'some':
				r = 'satisfies';
				break;
			case 'else':
				r = 'then';
				break;
			default:
				r = '';
				break;
		}
		return r;
	}

	private static getMatchingToken(text: string) {
		let r = '';
		switch (text) {
			case 'let':
			case 'for':
			case 'member':
				r = 'return';
				break;
			case 'every':
			case 'some':
				r = 'satisfies';
				break;
			case 'then':
				r = 'else';
		}
		return r;
	}


	private static createUnusedVarDiagnostic(token: BaseToken): vscode.Diagnostic {
		let line = token.line;
		let endChar = token.startCharacter + token.length;
		return {
			code: '',
			message: 'variable is unused',
			range: new vscode.Range(new vscode.Position(line, token.startCharacter), new vscode.Position(line, endChar)),
			severity: vscode.DiagnosticSeverity.Hint,
			tags: [vscode.DiagnosticTag.Unnecessary],
			source: '',
		};
	}

	// the problem is why the href has no file path, from HrefPaths.importProblem() - undefined when the file isn't found
	// as Saxon reports it, XTSE3000 - on the xsl:use-package name
	// the name of the element - e.g. xsl:use-package - with the attribute value that's the token: a problem with the
	// element as a whole is shown there, not on a value that's a document link, whose underline hides the problem's -
	// undefined if it isn't found
	public static elementNameRange(text: string, token: BaseToken): vscode.Range | undefined {
		const tagStart = text.lastIndexOf('<', XdocNotes.offsetAt(text, token.line, Math.max(0, token.startCharacter)));
		const name = tagStart > -1 ? /^<([\w.:-]+)/.exec(text.substring(tagStart, tagStart + 100))?.[1] : undefined;
		if (!name) {
			return undefined;
		}
		const lineStart = text.lastIndexOf('\n', tagStart) + 1;
		const line = text.substring(0, lineStart).split('\n').length - 1;
		const character = tagStart + 1 - lineStart;
		return new vscode.Range(line, character, line, character + name.length);
	}

	// on the name of the xsl:use-package, when the document's text is given - else on the package's name
	public static createPackageNotFoundDiagnostic(data: GlobalInstructionData, text?: string): vscode.Diagnostic {
		const token = data.token;
		const range = (text !== undefined ? XsltTokenDiagnostics.elementNameRange(text, token) : undefined) ??
			new vscode.Range(token.line, token.startCharacter, token.line, token.startCharacter + token.length);
		const versionRange = data.version?.replace(/^\s*["']|["']\s*$/g, '').trim();
		const version = versionRange && versionRange !== '*' ? ` with package-version '${versionRange}'` : '';
		const diagnostic = new vscode.Diagnostic(range, `XTSE3000: Package '${data.name}'${version} not found - in the workspace, or the XSLT.resources.xsltPackages setting`, vscode.DiagnosticSeverity.Error);
		diagnostic.code = DiagnosticCode.packageNotFound;
		return diagnostic;
	}

	// on the name of the xsl:import or xsl:include, when the document's text is given - else on its href
	public static createImportDiagnostic(data: GlobalInstructionData, problem?: ImportProblem, text?: string): vscode.Diagnostic {
		let token = data.token;
		let line = token.line;
		let endChar = token.startCharacter + token.length;
		const diagnostic: vscode.Diagnostic = {
			code: '',
			message: problem ? problem.message : `Included/imported file '${data.name}' not found`,
			range: (text !== undefined ? XsltTokenDiagnostics.elementNameRange(text, token) : undefined) ??
				new vscode.Range(new vscode.Position(line, token.startCharacter), new vscode.Position(line, endChar)),
			severity: problem?.warning ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error,
			source: '',
		};
		if (problem?.catalogPath) {
			// in the Problems panel, a link to the catalog
			diagnostic.relatedInformation = [new vscode.DiagnosticRelatedInformation(new vscode.Location(vscode.Uri.file(problem.catalogPath), new vscode.Position(0, 0)), 'The XML catalog of the XSLT.resources.catalog setting')];
		}
		return diagnostic;
	}

	// XSLT 4.0 documentation notes - an xsl:note with format="xdoc-md" - of an xsl:function, xsl:template or
	// xsl:item-type: each @param must name one of its parameters, so an item type's note has none - each @field one of
	// the fields of an item type's record type, and each @value one of the values of its enumeration type
	private static checkDocumentationNotes(document: vscode.TextDocument, itemTypes: Map<string, string>, problemTokens: BaseToken[]) {
		const text = document.getText();
		const noteOffsets = XdocNotes.noteOffsets(text);
		if (noteOffsets.length === 0) {
			return;
		}
		const markup = RecordTypes.blankMarkup(text);
		const openElements = RecordTypes.openElementsAt(markup, noteOffsets);
		noteOffsets.forEach((noteOffset, index) => {
			const ancestors = openElements[index];
			const declaration = ancestors[ancestors.length - 1];
			const isRoot = !!declaration && XdocNotes.rootNames.includes(declaration.name) && ancestors.length === 1;
			const isGlobalVariable = !!declaration && (declaration.name === 'xsl:param' || declaration.name === 'xsl:variable') && ancestors.length === 2 && XdocNotes.rootNames.includes(ancestors[0].name);
			if (!declaration || !(['xsl:function', 'xsl:template', 'xsl:item-type'].includes(declaration.name) || isRoot || isGlobalVariable)) {
				return;
			}
			// for the module, only its note - the first child of the root element with format="xdoc-md" - not another one
			if (isRoot && RecordTypes.childElements(text, markup, declaration.offset, 'xsl:note').find((offset) => RecordTypes.attributeOfElementAt(text, offset + 1, 'format') === XdocNotes.format) !== noteOffset) {
				return;
			}
			const note = XdocNotes.parseNote(text, markup, noteOffset);
			if (!note) {
				return;
			}
			// the tags for another kind of declaration, e.g. @return for an item type, which has no result
			const applicable = XdocNotes.tagNamesFor(declaration.name);
			const target = () => declaration.name === 'xsl:item-type' ? 'an xsl:item-type, which is a type, not a function or template' :
				isRoot ? `the module note of an ${declaration.name}, as a module isn't a function or template` :
				isGlobalVariable ? `the note of a global ${declaration.name} - its own documentation is the note's text` :
				`an ${declaration.name} - it is for a global variable, in the module note`;
			note.tags.filter((tag) => ['return', 'error', 'variable'].concat(isGlobalVariable ? ['param'] : []).includes(tag.name) && !applicable.includes(tag.name)).forEach((tag) => {
				const position = document.positionAt(tag.offset);
				problemTokens.push({ line: position.line, startCharacter: position.character, length: tag.name.length + 1, value: tag.name + RecordTypes.valueSeparator + target(), tokenType: 0, error: ErrorType.NoteTagNotApplicable });
			});
			const namedTags = (tagName: string) => note.tags.filter((tag) => tag.name === tagName && tag.paramName && tag.paramOffset !== undefined).map((tag) => ({ tag, name: tag.paramName!, offset: tag.paramOffset! }));
			if (isRoot) {
				// the global parameters and variables - those with notes of their own needn't be in the module note
				XsltTokenDiagnostics.checkNoteNames(document, text, noteOffset, namedTags('param'), XdocNotes.paramNames(text, markup, declaration.offset), {
					unknown: (name) => ({ value: name + RecordTypes.valueSeparator + 'module', error: ErrorType.NoteParamUnknown }),
					duplicate: ErrorType.NoteParamDuplicate, missing: ErrorType.NoteParamsMissing, label: (name) => '$' + name, line: (name) => `@param $${name} description`
				}, problemTokens, XdocNotes.globalNamesWithoutNotes(text, markup, declaration.offset, 'xsl:param'));
				const variableNames = RecordTypes.childElements(text, markup, declaration.offset, 'xsl:variable').map((offset) => RecordTypes.attributeOfElementAt(text, offset + 1, 'name')).filter((name): name is string => !!name);
				XsltTokenDiagnostics.checkNoteNames(document, text, noteOffset, namedTags('variable'), variableNames, {
					unknown: (name) => ({ value: name, error: ErrorType.NoteVariableUnknown }),
					duplicate: ErrorType.NoteVariableDuplicate, missing: ErrorType.NoteVariablesMissing, label: (name) => '$' + name, line: (name) => `@variable $${name} description`
				}, problemTokens, XdocNotes.globalNamesWithoutNotes(text, markup, declaration.offset, 'xsl:variable'));
			} else if (!isGlobalVariable) {
				XsltTokenDiagnostics.checkNoteNames(document, text, noteOffset, namedTags('param'), XdocNotes.paramNames(text, markup, declaration.offset), {
					unknown: (name) => ({ value: name + RecordTypes.valueSeparator + declaration.name, error: ErrorType.NoteParamUnknown }),
					duplicate: ErrorType.NoteParamDuplicate, missing: ErrorType.NoteParamsMissing, label: (name) => '$' + name, line: (name) => `@param $${name} description`
				}, problemTokens);
			}
			XsltTokenDiagnostics.checkNoteValues(document, text, noteOffset, note, declaration, itemTypes, problemTokens);
			const fieldTags = note.tags.filter((tag) => tag.name === 'field' && tag.fieldName !== undefined && tag.fieldOffset !== undefined);
			if (fieldTags.length === 0) {
				return;
			}
			const typeName = RecordTypes.attributeOfElementAt(text, declaration.offset + 1, 'name') ?? '';
			const asText = RecordTypes.attributeOfElementAt(text, declaration.offset + 1, 'as') ?? '';
			const fieldNames = declaration.name === 'xsl:item-type' ? XdocNotes.declarationFieldNames(text, declaration.offset, itemTypes) : undefined;
			if (!fieldNames) {
				// not a record type - unless it's one that isn't recognised here, e.g. a choice of record types
				if (declaration.name !== 'xsl:item-type' || !/\brecord\s*\(/.test(asText)) {
					const target = declaration.name === 'xsl:item-type' ? `the item type ${typeName}, which is not a record type` : `an ${declaration.name}`;
					fieldTags.forEach((tag) => {
						const tagPosition = document.positionAt(tag.offset);
						problemTokens.push({ line: tagPosition.line, startCharacter: tagPosition.character, length: '@field'.length, value: target, tokenType: 0, error: ErrorType.NoteFieldNotApplicable });
					});
				}
				return;
			}
			XsltTokenDiagnostics.checkNoteNames(document, text, noteOffset, fieldTags.map((tag) => ({ tag, name: tag.fieldName!, offset: tag.fieldOffset! })), fieldNames, {
				unknown: (name) => ({ value: name + RecordTypes.valueSeparator + typeName, error: ErrorType.NoteFieldUnknown }),
				duplicate: ErrorType.NoteFieldDuplicate, missing: ErrorType.NoteFieldsMissing, label: XdocNotes.fieldLabel, line: (name) => `@field ${XdocNotes.fieldLabel(name)} description`
			}, problemTokens);
		});
	}

	// the @value tags of a documentation note: each must be one of the values of an xsl:item-type's enumeration type
	private static checkNoteValues(document: vscode.TextDocument, text: string, noteOffset: number, note: XdocNote, declaration: { name: string, offset: number }, itemTypes: Map<string, string>, problemTokens: BaseToken[]) {
		const valueTags = note.tags.filter((tag) => tag.name === 'value' && tag.fieldName !== undefined && tag.fieldOffset !== undefined);
		if (valueTags.length === 0) {
			return;
		}
		const typeName = RecordTypes.attributeOfElementAt(text, declaration.offset + 1, 'name') ?? '';
		const asText = RecordTypes.attributeOfElementAt(text, declaration.offset + 1, 'as') ?? '';
		const values = declaration.name === 'xsl:item-type' ? XdocNotes.declarationEnumValues(text, declaration.offset, itemTypes) : undefined;
		if (!values) {
			// not an enumeration type - unless it's one that isn't recognised here, e.g. a choice with an imported type
			if (declaration.name !== 'xsl:item-type' || !/\benum\s*\(/.test(asText)) {
				const target = declaration.name === 'xsl:item-type' ? `the item type ${typeName}, which is not an enumeration type` : `an ${declaration.name}`;
				valueTags.forEach((tag) => {
					const tagPosition = document.positionAt(tag.offset);
					problemTokens.push({ line: tagPosition.line, startCharacter: tagPosition.character, length: '@value'.length, value: target, tokenType: 0, error: ErrorType.NoteValueNotApplicable });
				});
			}
			return;
		}
		// the value as written, with its quotes - its length in the document, which may differ from the value's, e.g. with &amp;
		const named = valueTags.map((tag) => ({ tag, name: tag.fieldName!, offset: tag.labelOffset!, length: tag.labelEndOffset! - tag.labelOffset! }));
		XsltTokenDiagnostics.checkNoteNames(document, text, noteOffset, named, values, {
			unknown: (value) => ({ value: XdocNotes.valueLabel(value) + RecordTypes.valueSeparator + typeName, error: ErrorType.NoteValueUnknown }),
			duplicate: ErrorType.NoteValueDuplicate, missing: ErrorType.NoteValuesMissing, label: XdocNotes.valueLabel,
			line: (value) => `@value ${XdocNotes.escapeContent(XdocNotes.valueLabel(value))} description`, duplicateValue: XdocNotes.valueLabel
		}, problemTokens);
	}

	// XSLT 4.0: a reference in a documentation note's @see, e.g. @see my:area#2, must refer to a declaration - not in a
	// code span, which may be other code, nor for a built-in function or type (see XdocReferences.isReported)
	private static checkNoteReferences(document: vscode.TextDocument, globals: GlobalInstructionData[], problemTokens: BaseToken[]) {
		const text = document.getText();
		const markup = RecordTypes.blankMarkup(text);
		XdocReferences.find(text, markup).filter((reference) => XdocReferences.isReported(reference, text) && XdocReferences.resolve(reference, globals, text, markup).length === 0).forEach((reference) => {
			const position = document.positionAt(reference.start);
			problemTokens.push({ line: position.line, startCharacter: position.character, length: reference.end - reference.start, value: text.substring(reference.start, reference.end) + RecordTypes.valueSeparator + XdocReferences.kindLabel(reference), tokenType: 0, error: ErrorType.NoteReferenceUnknown });
		});
	}

	// a saxon:type-alias declaration - Saxon's earlier syntax for named types, ignored by Saxon 12.8 and 13, which only
	// report its uses, e.g. as="~dfx:bounds" - with a fix that converts the workspace's type aliases to xsl:item-type
	private static checkSaxonTypeAliases(document: vscode.TextDocument, problemTokens: BaseToken[]) {
		const text = document.getText();
		if (!text.includes(':type-alias')) {
			return;
		}
		const markup = RecordTypes.blankMarkup(text);
		SaxonTypeAliases.saxonPrefixes(text).forEach((prefix) => {
			const elementName = `${prefix}:type-alias`;
			for (const match of markup.matchAll(new RegExp(`<${elementName.replace(/\./g, '\\.')}[\\s/>]`, 'g'))) {
				const position = document.positionAt(match.index! + 1);
				problemTokens.push({ line: position.line, startCharacter: position.character, length: elementName.length, value: elementName, tokenType: 0, error: ErrorType.SaxonTypeAlias });
			}
		});
	}

	// before XSLT 4.0, e.g. with version="3.0": an xsl:note - not within another one, as its content is ignored - that
	// isn't excluded with a use-when attribute, e.g. use-when="false()" - a processor for XSLT 3.0, or Saxon 13 without
	// XPath 4.0 syntax extensions, reports XTSE0010 for it - with a fix that adds use-when="false()"
	private static checkNotesBeforeXSLT40(document: vscode.TextDocument, problemTokens: BaseToken[]) {
		const text = document.getText();
		if (!text.includes(RecordTypes.xsltTag(text, 'note'))) {
			return;
		}
		const markup = RecordTypes.blankMarkup(text);
		const noteOffsets = [...markup.matchAll(RecordTypes.xsltPattern(/<xsl:note[\s/>]/g, markup))].map((match) => match.index!);
		const openElements = RecordTypes.openElementsAt(markup, noteOffsets);
		noteOffsets.forEach((noteOffset, index) => {
			const isExcluded = RecordTypes.attributeOfElementAt(text, noteOffset + 1, 'use-when') !== undefined || RecordTypes.attributeOfElementAt(text, noteOffset + 1, '_use-when') !== undefined;
			if (isExcluded || openElements[index].some((element) => element.name === 'xsl:note')) {
				return;
			}
			const position = document.positionAt(noteOffset + 1);
			problemTokens.push({ line: position.line, startCharacter: position.character, length: 'xsl:note'.length, value: '', tokenType: 0, error: ErrorType.NoteRequiresXSLT40,
				recordFix: { line: position.line, character: position.character + 'xsl:note'.length, text: ' use-when="false()"' } });
		});
	}

	// the parameter or field names of a note's @param or @field tags: each must be one of the names, and not a duplicate -
	// and when there are any, the names without one are reported, with a fix that adds them after the last - of those
	// that are required, e.g. not a global parameter with a note of its own
	private static checkNoteNames(document: vscode.TextDocument, text: string, noteOffset: number, named: { tag: XdocTag, name: string, offset: number, length?: number }[], names: string[],
		errors: { unknown: (name: string) => { value: string, error: ErrorType }, duplicate: ErrorType, missing: ErrorType, label: (name: string) => string, line: (name: string) => string, duplicateValue?: (name: string) => string }, problemTokens: BaseToken[], required = names) {
		const documented: string[] = [];
		named.forEach(({ name, offset, length }) => {
			const position = document.positionAt(offset);
			if (!names.includes(name)) {
				const { value, error } = errors.unknown(name);
				problemTokens.push({ line: position.line, startCharacter: position.character, length: length ?? name.length, value, tokenType: 0, error });
			} else if (documented.includes(name)) {
				// the first tag for the name is the one used, e.g. for hover
				problemTokens.push({ line: position.line, startCharacter: position.character, length: length ?? name.length, value: errors.duplicateValue ? errors.duplicateValue(name) : name, tokenType: 0, error: errors.duplicate });
			}
			documented.push(name);
		});
		const missing = required.filter((name) => !documented.includes(name));
		if (named.length > 0 && missing.length > 0) {
			const last = named[named.length - 1].tag;
			const lineStart = text.lastIndexOf('\n', last.offset - 1) + 1;
			const indent = /^[ \t]*$/.test(text.substring(lineStart, last.offset)) ? text.substring(lineStart, last.offset) : '';
			const fixPosition = document.positionAt(last.endOffset);
			const lines = missing.map((name) => `\n${indent}${errors.line(name)}`).join('');
			const namePosition = document.positionAt(noteOffset + 1);
			problemTokens.push({ line: namePosition.line, startCharacter: namePosition.character, length: 'xsl:note'.length, value: missing.map(errors.label).join(', '), tokenType: 0,
				error: errors.missing, recordFix: { line: fixPosition.line, character: fixPosition.character, text: lines } });
		}
	}

	// the children of an xsl:iterate are any xsl:param elements, then an optional xsl:on-completion, then the rest -
	// Saxon 13 reports XTSE0010 for an xsl:param or xsl:on-completion out of order (comments are ignored, and so are
	// elements with use-when, as they may be excluded)
	// for a token within element(...) or attribute(...): 'name' if it's in the name test - a name, a wildcard such as
	// my:*, *:para or Q{urn:x}*, or a union of them - or 'type' if it's in the type annotation, after the comma, e.g.
	// xs:untyped in element(*, xs:untyped) - undefined if it's not within one
	public static kindTestPart(tokens: BaseToken[], index: number): 'name' | 'type' | undefined {
		let depth = 0;
		let isAfterComma = false;
		for (let i = index - 1; i > -1 && i > index - 60; i--) {
			const t = tokens[i];
			if (t.charType === CharLevelState.rB || t.charType === CharLevelState.rPr || t.charType === CharLevelState.rBr) {
				depth++;
			} else if (t.charType === CharLevelState.lB || t.charType === CharLevelState.lPr || t.charType === CharLevelState.lBr) {
				if (depth === 0) {
					const kind = tokens[i - 1];
					const isKindTest = t.charType === CharLevelState.lB && !!kind && kind.tokenType === TokenLevelState.nodeType && (kind.value === 'element' || kind.value === 'attribute');
					return isKindTest ? (isAfterComma ? 'type' : 'name') : undefined;
				}
				depth--;
			} else if (depth === 0 && t.value === ',') {
				isAfterComma = true;
			}
		}
		return undefined;
	}

	// before XPath 4.0: the name test of element(...) or attribute(...) can only be a name or '*' - a wildcard such as
	// my:*, *:para or Q{urn:x}*, or a union of names, e.g. element(a | b), requires XPath 4.0 - as in an 'as' attribute,
	// an expression, e.g. after 'instance of', or a pattern
	private static checkKindTestNames(xpathTokens: BaseToken[], problemTokens: BaseToken[]) {
		xpathTokens.forEach((token, index) => {
			if (token.tokenType !== TokenLevelState.nodeType || (token.value !== 'element' && token.value !== 'attribute') || xpathTokens[index + 1]?.charType !== CharLevelState.lB) {
				return;
			}
			let depth = 0;
			for (let i = index + 2; i < xpathTokens.length; i++) {
				const t = xpathTokens[i];
				if (t.charType === CharLevelState.lB || t.charType === CharLevelState.lPr || t.charType === CharLevelState.lBr) {
					depth++;
				} else if (t.charType === CharLevelState.rB || t.charType === CharLevelState.rPr || t.charType === CharLevelState.rBr) {
					if (depth === 0) {
						break;
					}
					depth--;
				}
				if (depth > 0 || t.error) {
					continue;
				}
				if (t.value === ',') {
					break;
				}
				const isWildcard = /^[\w.-]+:\*$|^\*:[\w.-]+$/.test(t.value) || (t.value === '*' && xpathTokens[i - 1]?.tokenType === TokenLevelState.uriLiteral);
				const isUnion = t.value === '|';
				if (isWildcard || isUnion) {
					const text = isWildcard && t.value === '*' ? xpathTokens[i - 1].value + '*' : t.value;
					problemTokens.push({ ...t, error: ErrorType.KindTestNameRequiresXPath40, value: [token.value, text, isUnion ? 'union' : 'wildcard'].join(RecordTypes.valueSeparator) });
					break;
				}
			}
		});
	}

	// the braced URI literal of an EQName, e.g. Q{http://example.com}name: as in Saxon 13, XPST0003 if it's not closed, if
	// a local name without a prefix doesn't follow it immediately, or if it follows an operand, e.g. 'book Q{urn:x}name'
	private static checkBracedURILiterals(document: vscode.TextDocument, xpathTokens: BaseToken[], problemTokens: BaseToken[]) {
		// the tokens are those of all the document's XPath expressions: a token in another attribute value, or in element
		// content, is separated by markup, e.g. '" as="'
		const isInSameExpression = (previous: BaseToken, token: BaseToken) => !/["'<>]/.test(document.getText(new vscode.Range(
			previous.line, previous.startCharacter + previous.length, token.line, token.startCharacter)));
		xpathTokens.forEach((token, index) => {
			if (token.tokenType !== TokenLevelState.uriLiteral || token.error) {
				return;
			}
			const next = xpathTokens[index + 1];
			const previous = xpathTokens[index - 1];
			// a local name - or '*', for a wildcard, e.g. Q{urn:x}*
			const isAdjacentName = !!next && next.line === token.line && next.startCharacter === token.startCharacter + token.length &&
				(/^[A-Za-z_\u00C0-\uFFFF]/.test(next.value) || next.value === '*');
			const previousIsOperand = !!previous && !previous.error && (previous.tokenType === TokenLevelState.number || previous.tokenType === TokenLevelState.string ||
				previous.tokenType === TokenLevelState.variable || previous.tokenType === TokenLevelState.nodeNameTest || previous.tokenType === TokenLevelState.attributeNameTest ||
				previous.charType === CharLevelState.rB || previous.charType === CharLevelState.rPr || previous.charType === CharLevelState.rBr);
			if (!token.value.endsWith('}')) {
				problemTokens.push({ ...token, error: ErrorType.UriLiteralUnclosed });
			} else if (!isAdjacentName) {
				problemTokens.push({ ...token, error: ErrorType.UriLiteralLocalName });
			} else if (/^[^:(]*:/.test(next.value) && !next.error) {
				problemTokens.push({ ...next, error: ErrorType.UriLiteralPrefix });
			} else if (previousIsOperand && isInSameExpression(previous, token)) {
				problemTokens.push({ ...token, error: ErrorType.XPathUnexpected });
			}
		});
	}

	// the attributes whose values are patterns, for each XSLT element
	// the attributes of XSLT instructions and declarations that can't be empty, as Saxon reports them: why, and the error
	// code - by element, and '*' for an attribute of any XSLT element, unless the element's has it as null. Many can be,
	// e.g. xsl:element's namespace, a separator, xsl:result-document's href, or a list such as exclude-result-prefixes; an
	// XPath attribute or pattern is checked as an expression
	private static readonly emptyValueProblems: { [element: string]: { [attribute: string]: [reason: string, code: string] | null } } = (() => {
		const singleCharacter: [string, string] = ['it must be a single character', 'XTSE0020'];
		const yesOrNo: [string, string] = ['it must be yes, no, true, false, 1 or 0', 'XTSE0020'];
		const serialization = {
			'method': ['it must be an output method, e.g. xml', 'XTSE0020'] as [string, string],
			'html-version': ['it must be a decimal number', 'XTSE0020'] as [string, string],
			'normalization-form': ['it must be NFC, NFD, NFKC, NFKD, fully-normalized or none', 'XTSE0020'] as [string, string],
			'standalone': ['it must be yes, no, true, false, 1, 0 or omit', 'XTSE0020'] as [string, string],
			...Object.fromEntries(['allow-duplicate-names', 'build-tree', 'byte-order-mark', 'escape-uri-attributes', 'include-content-type', 'indent',
				'omit-xml-declaration', 'undeclare-prefixes'].map((name) => [name, yesOrNo]))
		};
		return {
			'*': {
				'version': ['it must be a number, e.g. 3.0', 'XTSE0110'],
				'default-mode': ['it must be a mode name or #unnamed', 'XTSE0020'],
				'default-collation': ['it must be a list of collation URIs', 'XTSE0125']
			},
			'xsl:import': { 'href': ['the module imports itself', 'XTSE0210'] },
			'xsl:include': { 'href': ['the module includes itself', 'XTSE0180'] },
			'xsl:use-package': { 'name': ['it must be the name of a package', 'XTSE3000'], 'package-version': ['it must be a version, e.g. 1.0', 'XTSE0020'] },
			'xsl:package': { 'package-version': ['it must be a version, e.g. 1.0', 'XTSE0020'] },
			'xsl:template': { 'mode': ['it must be a list of mode names, or #all', 'XTSE0020'], 'priority': ['it must be a number', 'XTSE0530'] },
			'xsl:apply-templates': { 'mode': ['it must be a mode name, #current, #default or #unnamed', 'XTSE0020'] },
			'xsl:decimal-format': Object.fromEntries(['decimal-separator', 'grouping-separator', 'minus-sign', 'exponent-separator', 'percent', 'per-mille',
				'zero-digit', 'digit', 'pattern-separator'].map((name) => [name, singleCharacter])),
			'xsl:output-character': { 'character': singleCharacter },
			'xsl:element': { 'name': ['it must be a QName', 'XTDE0820'] },
			'xsl:attribute': { 'name': ['it must be a QName', 'XTDE0850'] },
			'xsl:processing-instruction': { 'name': ['it must be an NCName', 'XTDE0890'] },
			'xsl:message': { 'terminate': yesOrNo },
			'xsl:sort': { 'order': ['it must be ascending or descending', 'XTSE0020'], 'case-order': ['it must be upper-first or lower-first', 'XTSE0020'], 'stable': yesOrNo },
			'xsl:number': { 'start-at': ['it must be a list of integers', 'XTSE0020'] },
			// the serialization version, which Saxon only checks when the output is serialized
			'xsl:output': { ...serialization, 'version': null },
			'xsl:result-document': { ...serialization, 'format': ['it must be the name of an xsl:output', 'XTDE1460'] }
		};
	})();

	public static emptyValueProblem(element: string, attribute: string): { reason: string, code: string } | undefined {
		const forElement = XsltTokenDiagnostics.emptyValueProblems[element];
		const problem = forElement && attribute in forElement ? forElement[attribute] : element.startsWith('xsl:') ? XsltTokenDiagnostics.emptyValueProblems['*'][attribute] : undefined;
		return problem ? { reason: problem[0], code: problem[1] } : undefined;
	}

	private static readonly patternAttributes = new Map<string, string[]>([
		['xsl:template', ['match']], ['xsl:key', ['match']], ['xsl:accumulator-rule', ['match']],
		['xsl:number', ['count', 'from']], ['xsl:for-each-group', ['group-starting-with', 'group-ending-with']]
	]);

	// the operators - other than ',' - that are only allowed in a pattern within a predicate etc.: the lexer distinguishes
	// them from element names with the same name, e.g. match="and/eq"
	private static readonly patternOperators = ['or', 'and', 'eq'];

	// a pattern is a union of paths, so 'or', 'and', 'eq' and ',' are only allowed within a predicate, the arguments of a
	// function call or the parentheses of a type, e.g. ~record(a, b) - not at the top level or within other parentheses -
	// as in Saxon 13, XTSE0340 - a common mistake is match="a or b", or match="a, b", for match="a | b"
	private static checkPatternOperators(document: vscode.TextDocument, allTokens: BaseToken[], problemTokens: BaseToken[]) {
		const text = document.getText();
		const markup = RecordTypes.blankMarkup(text);
		const ranges: [number, number][] = [];
		for (const match of markup.matchAll(RecordTypes.xsltPattern(/<(xsl:template|xsl:key|xsl:accumulator-rule|xsl:number|xsl:for-each-group)[\s>\/]/g, markup))) {
			XsltTokenDiagnostics.patternAttributes.get(RecordTypes.xsltName(match[1], RecordTypes.xsltPrefix(markup)))!.forEach((attributeName) => {
				const start = RecordTypes.attributeValueOffset(text, match.index! + 1, attributeName);
				if (start !== undefined) {
					ranges.push([start, text.indexOf(text.charAt(start - 1), start)]);
				}
			});
		}
		if (ranges.length === 0) {
			return;
		}
		const xpathTokens = allTokens.filter((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber && t.tokenType !== TokenLevelState.comment);
		// the tokens' document offsets, in document order - for a binary search for the first token of each pattern
		const offsets = xpathTokens.map((t) => document.offsetAt(new vscode.Position(t.line, t.startCharacter)));
		ranges.forEach(([start, end]) => {
			let low = 0;
			let high = offsets.length;
			while (low < high) {
				const mid = (low + high) >> 1;
				if (offsets[mid] < start) {
					low = mid + 1;
				} else {
					high = mid;
				}
			}
			const patternTokens: BaseToken[] = [];
			for (let i = low; i < offsets.length && offsets[i] < end; i++) {
				patternTokens.push(xpathTokens[i]);
			}
			XsltTokenDiagnostics.checkPatternTokens(patternTokens, problemTokens);
		});
	}

	// a pattern's tokens, without comments: 'or', 'and', 'eq' and ',' outside a predicate, a function call's arguments or
	// a type's parentheses (see checkPatternOperators)
	private static checkPatternTokens(patternTokens: BaseToken[], problemTokens: BaseToken[]) {
		// for each open bracket, whether 'or' and ',' are allowed within it
		const allowed: boolean[] = [];
		let previous: BaseToken | undefined;
		patternTokens.forEach((t) => {
			const isOpen = t.charType === CharLevelState.lB || t.charType === CharLevelState.lPr || t.charType === CharLevelState.lBr;
			const isClose = t.charType === CharLevelState.rB || t.charType === CharLevelState.rPr || t.charType === CharLevelState.rBr;
			if (isOpen) {
				const isCallOrType = t.charType !== CharLevelState.lB || (!!previous && (previous.tokenType === TokenLevelState.function ||
					previous.tokenType === TokenLevelState.nodeType || previous.tokenType === TokenLevelState.simpleType));
				allowed.push(isCallOrType);
			} else if (isClose) {
				allowed.pop();
			} else if (!t.error && !allowed.includes(true) && ((t.tokenType === TokenLevelState.operator && XsltTokenDiagnostics.patternOperators.includes(t.value)) ||
				(t.charType === CharLevelState.sep && t.value === ','))) {
				problemTokens.push({ ...t, error: ErrorType.PatternOperator });
			}
			previous = t;
		});
	}

	private static checkIterateOrder(document: vscode.TextDocument, problemTokens: BaseToken[]) {
		const text = document.getText();
		const iterateStarts = [...text.matchAll(RecordTypes.xsltPattern(/<xsl:iterate[\s>]/g, text))].map((match) => match.index!);
		if (iterateStarts.length === 0) {
			return;
		}
		const markup = RecordTypes.blankMarkup(text);
		const nameToken = (offset: number, name: string, error: ErrorType): BaseToken => {
			const position = document.positionAt(offset + 1);
			return { line: position.line, startCharacter: position.character, length: name.length, value: name, tokenType: 0, error };
		};
		XsltTokenDiagnostics.checkIterateTailPositions(document, text, markup, problemTokens);
		iterateStarts.forEach((iterateStart) => {
			const tagRgx = new RegExp(RecordTypes.tagPattern, 'g');
			tagRgx.lastIndex = iterateStart;
			const iterateTag = tagRgx.exec(markup);
			if (!iterateTag || iterateTag[3]) {
				return;
			}
			// 0: xsl:param elements, 1: after xsl:on-completion, 2: after other content
			let phase = 0;
			let depth = 1;
			let previousEnd = tagRgx.lastIndex;
			let match: RegExpExecArray | null;
			while (depth > 0 && (match = tagRgx.exec(markup)) !== null) {
				if (depth === 1 && markup.substring(previousEnd, match.index).trim() !== '') {
					// text content
					phase = 2;
				}
				if (match[1]) {
					depth--;
				} else {
					if (depth === 1) {
						// the problem is reported for the name as it's written, e.g. xslt:param
						const written = match[2];
						const name = RecordTypes.xsltName(written, RecordTypes.xsltPrefix(markup));
						if (name === 'xsl:param') {
							if (phase > 0) {
								problemTokens.push(nameToken(match.index, written, ErrorType.IterateParamOrder));
							}
						} else if (name === 'xsl:on-completion') {
							if (phase > 0) {
								problemTokens.push(nameToken(match.index, written, ErrorType.IterateOnCompletionOrder));
							}
							phase = Math.max(phase, 1);
						} else if (!RecordTypes.xsltPattern(/\s(?:xsl:)?use-when\s*=/, markup).test(match[0])) {
							// an instruction with use-when may be excluded at compile time, so it doesn't affect the order
							phase = 2;
						}
					}
					if (!match[3]) {
						depth++;
					}
				}
				previousEnd = tagRgx.lastIndex;
			}
		});
	}

	// static errors in the structure of XSLT instructions, which Saxon reports when it compiles: xsl:choose without
	// xsl:when, or with xsl:otherwise before an xsl:when; xsl:sort after other content of xsl:for-each, xsl:for-each-group
	// or xsl:perform-sort; sibling xsl:with-param elements with the same name; xsl:variable, xsl:param or xsl:with-param
	// with both select and content; and xsl:template without match, but with mode or priority, or without name too - an
	// element with use-when may be excluded at compile time, so it isn't counted where order or duplicates matter
	private static checkInstructionStructure(document: vscode.TextDocument, problemTokens: BaseToken[]) {
		const text = document.getText();
		const markup = RecordTypes.blankMarkup(text);
		// the name with the prefix xsl, for an XSLT instruction (see RecordTypes.xsltName), and the length of its name as written
		type Element = { name: string, nameLength: number, offset: number, tag: string, children: Element[], hasText: boolean, textBefore: boolean, parent?: Element };
		const prefix = RecordTypes.xsltPrefix(markup);
		const problem = (offset: number, length: number, value: string, error: ErrorType) => {
			const position = document.positionAt(offset);
			problemTokens.push({ line: position.line, startCharacter: position.character, length, value, tokenType: 0, error });
		};
		const elementProblem = (element: Element, error: ErrorType, value = element.name) => problem(element.offset + 1, element.nameLength, value, error);
		const hasAttribute = (element: Element, name: string) => hasAttribute1(element, name) || hasAttribute1(element, '_' + name);
		const hasAttribute1 = (element: Element, name: string) => new RegExp(`\\s_?${name}\\s*=`).test(element.tag);
		const getFirstMissingName = (element: Element, names: string[]) => names.find((name) => !hasAttribute(element, name)) ?? null;
		const isConditional = (element: Element) => hasAttribute(element, 'use-when');
		const isChild = (element: Element, name: string) => element.name === name && !isConditional(element);
		const missingAttributeProblem = (element: Element, attributeName: string) =>
			problem(
				element.offset + 1,
				element.nameLength,
				attributeName,
				ErrorType.MissingXsltAttribute
    );

		const check = (element: Element) => {
			switch (element.name) {
				case 'xsl:choose': {
					const whens = element.children.filter((c) => c.name === 'xsl:when');
					if (whens.length === 0) {
						elementProblem(element, ErrorType.ChooseWithoutWhen);
					}
					const otherwise = element.children.find((c) => c.name === 'xsl:otherwise');
					if (otherwise && whens.some((w) => w.offset > otherwise.offset)) {
						elementProblem(otherwise, ErrorType.OtherwiseNotLast);
					}
					break;
				}
				case 'xsl:for-each':
				case 'xsl:for-each-group':
				case 'xsl:perform-sort': {
					let otherContent = false;
					element.children.forEach((child) => {
						if (child.name === 'xsl:sort') {
							if (otherContent || child.textBefore) {
								elementProblem(child, ErrorType.SortNotFirst, element.name);
							}
						} else if (!isConditional(child)) {
							otherContent = true;
						}
					});
					break;
				}
				case 'xsl:template':
					// a template rule of an XSLT 4.0 enclosed mode has its own error: EnclosedTemplateMatch
					if (!hasAttribute(element, 'match') && element.parent?.name !== 'xsl:mode') {
						const attribute = ['mode', 'priority'].find((name) => hasAttribute(element, name));
						if (!hasAttribute(element, 'name')) {
							elementProblem(element, ErrorType.TemplateWithoutNameOrMatch);
						} else if (attribute) {
							elementProblem(element, ErrorType.TemplateAttributeWithoutMatch, attribute);
						}
					}
					break;
				case 'xsl:expose':
					{
						const missingName = getFirstMissingName(element, ['component','names','visibility']);
						if (missingName) {
							missingAttributeProblem(element, missingName);
						}
					}
					break;
				case 'xsl:include':
				case 'xsl:import':
					if (!hasAttribute(element, 'href')) {
						missingAttributeProblem(element, 'href');
					}
					break;
				case 'xsl:attribute':
				case 'xsl:call-template':
				case 'xsl:element':
				case 'xsl:key':
				case 'xsl:function':
				case 'xsl:param':
				case 'xsl:processing-instruction':
				case 'xsl:variable':
				case 'xsl:with-param':
					if (!hasAttribute(element, 'name')) {
						missingAttributeProblem(element, 'name');
					}
					break;
			}
			if ((element.name === 'xsl:variable' || element.name === 'xsl:param' || element.name === 'xsl:with-param') &&
				hasAttribute(element, 'select') && (element.children.length > 0 || element.hasText)) {
				elementProblem(element, ErrorType.SelectAndContent);
			}
			const withParamNames: string[] = [];
			element.children.filter((c) => isChild(c, 'xsl:with-param')).forEach((withParam) => {
				const name = /\sname\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(withParam.tag);
				if (name) {
					const value = name[1] ?? name[2];
					if (withParamNames.includes(value)) {
						problem(withParam.offset + name.index + name[0].length - value.length - 1, value.length, value, ErrorType.WithParamDuplicate);
					}
					withParamNames.push(value);
				}
			});
		};

		const tagRgx = new RegExp(RecordTypes.tagPattern, 'g');
		const stack: Element[] = [];
		let previousEnd = 0;
		let match: RegExpExecArray | null;
		while ((match = tagRgx.exec(markup)) !== null) {
			const parent = stack.length > 0 ? stack[stack.length - 1] : undefined;
			if (parent && markup.substring(previousEnd, match.index).trim() !== '') {
				parent.hasText = true;
			}
			previousEnd = tagRgx.lastIndex;
			if (match[1]) {
				// an end tag: the elements not closed before it, if any, are checked too
				const index = stack.map((e) => e.name).lastIndexOf(RecordTypes.xsltName(match[2], prefix));
				while (index > -1 && stack.length > index) {
					check(stack.pop()!);
				}
			} else {
				const element: Element = { name: RecordTypes.xsltName(match[2], prefix), nameLength: match[2].length, offset: match.index, tag: match[0], children: [], hasText: false, textBefore: !!parent?.hasText, parent };
				if (element.name !== 'xsl:note') {
					// an XSLT 4.0 documentation note isn't content, e.g. of an xsl:param with a select attribute
					parent?.children.push(element);
				}
				if (match[3]) {
					check(element);
				} else {
					stack.push(element);
				}
			}
		}
	}

	// xsl:next-iteration and xsl:break must be in a tail position of the xsl:iterate: its last instruction, or the last in an
	// xsl:if, xsl:when or xsl:otherwise (of xsl:choose or xsl:switch), xsl:try or xsl:catch that is in a tail position -
	// Saxon 13 reports XTSE3120 - comments, and xsl:fallback after the instruction, are ignored
	private static checkIterateTailPositions(document: vscode.TextDocument, text: string, markup: string, problemTokens: BaseToken[]) {
		const candidates = [...markup.matchAll(RecordTypes.xsltPattern(/<(xsl:next-iteration|xsl:break)[\s/>]/g, markup))].map((match) => ({ offset: match.index!, name: RecordTypes.xsltName(match[1], RecordTypes.xsltPrefix(markup)) }));
		if (candidates.length === 0) {
			return;
		}
		// true if only whitespace, xsl:fallback (or xsl:catch, for the content of xsl:try) follows the element in its parent
		const isLast = (elementOffset: number, parentOffset: number, allowCatch: boolean) => {
			const parentEnd = RecordExtraction.elementEnd(markup, parentOffset);
			const endTagStart = markup.lastIndexOf('<', parentEnd - 1);
			const tagRgx = new RegExp(RecordTypes.tagPattern, 'g');
			let position = RecordExtraction.elementEnd(markup, elementOffset);
			while (position > -1 && position < endTagStart) {
				tagRgx.lastIndex = position;
				const next = tagRgx.exec(markup);
				const nextStart = next && next.index < endTagStart ? next.index : endTagStart;
				if (markup.substring(position, nextStart).trim() !== '') {
					return false;
				} else if (nextStart === endTagStart) {
					return true;
				} else if (next![1] || !(next![2] === 'xsl:fallback' || (allowCatch && next![2] === 'xsl:catch'))) {
					return false;
				}
				position = RecordExtraction.elementEnd(markup, next!.index);
			}
			return true;
		};
		const openElements = RecordTypes.openElementsAt(markup, candidates.map((c) => c.offset));
		candidates.forEach((candidate, index) => {
			const ancestors = openElements[index];
			if (!ancestors.some((a) => a.name === 'xsl:iterate')) {
				return;
			}
			let current = candidate.offset;
			let i = ancestors.length - 1;
			let inTailPosition = false;
			while (i > -1) {
				const parent = ancestors[i];
				if (!isLast(current, parent.offset, parent.name === 'xsl:try')) {
					break;
				} else if (parent.name === 'xsl:iterate') {
					inTailPosition = true;
					break;
				} else if (parent.name === 'xsl:if' || parent.name === 'xsl:try') {
					current = parent.offset;
					i--;
				} else if ((parent.name === 'xsl:when' || parent.name === 'xsl:otherwise' || parent.name === 'xsl:catch') && i > 0) {
					// a branch of an xsl:choose, xsl:switch or xsl:try: that must be in a tail position
					current = ancestors[i - 1].offset;
					i -= 2;
				} else {
					break;
				}
			}
			if (!inTailPosition) {
				const position = document.positionAt(candidate.offset + 1);
				problemTokens.push({ line: position.line, startCharacter: position.character, length: candidate.name.length, value: candidate.name, tokenType: 0, error: ErrorType.IterateTailPosition });
			}
		});
	}

	// an xsl:apply-templates without a mode, in a template rule with a mode, applies the default mode - rarely what's
	// meant, e.g. when mode="#current" is forgotten in a template rule for a new mode. Not when the template rule's modes
	// include the default mode, or #all - nor in a template rule within an XSLT 4.0 xsl:mode, where the default is the
	// enclosing mode (as in Saxon 13). The default mode is that of the innermost [xsl:]default-mode, else the unnamed mode
	private static checkApplyTemplatesModes(document: vscode.TextDocument, problemTokens: BaseToken[]) {
		const text = document.getText();
		if (!text.includes(RecordTypes.xsltTag(text, 'apply-templates'))) {
			return;
		}
		const markup = RecordTypes.blankMarkup(text);
		const elementName = 'xsl:apply-templates';
		const starts: number[] = [];
		const startRgx = RecordTypes.xsltPattern(/<xsl:apply-templates(?=[\s/>])/g, text);
		for (let m = startRgx.exec(markup); m; m = startRgx.exec(markup)) {
			starts.push(m.index);
		}
		const attribute = (offset: number, name: string) => RecordTypes.attributeOfElementAt(text, offset + 1, name);
		const ancestorsAt = RecordTypes.openElementsAt(markup, starts);
		starts.forEach((start, i) => {
			const ancestors = ancestorsAt[i];
			const template = ancestors.find((a) => a.name === 'xsl:template');
			if (attribute(start, 'mode') !== undefined || !template || ancestors.some((a) => a.name === 'xsl:mode')) {
				return;
			}
			const modeValue = attribute(template.offset, 'mode');
			if (modeValue === undefined || attribute(template.offset, 'match') === undefined) {
				return;
			}
			let defaultMode = '#unnamed';
			for (const element of [{ name: elementName, offset: start }, ...ancestors.slice().reverse()]) {
				const value = attribute(element.offset, element.name.startsWith('xsl:') ? 'default-mode' : RecordTypes.xsltPrefix(text) + ':default-mode');
				if (value !== undefined) {
					defaultMode = value.trim();
					break;
				}
			}
			const modes = modeValue.trim().split(/\s+/);
			if (modes.some((mode) => mode === '#all' || mode === '#default' || mode === defaultMode)) {
				return;
			}
			const position = document.positionAt(start + 1);
			const token: BaseToken = { line: position.line, startCharacter: position.character, length: elementName.length, value: elementName, tokenType: XsltTokenDiagnostics.xsltStartTokenNumber + XSLTokenLevelState.xslElementName };
			problemTokens.push(RecordTypes.problemToken(token, ErrorType.ApplyTemplatesDefaultMode, modes.join(' ')));
		});
	}

	// a template rule's mode that no xsl:apply-templates in the stylesheet's modules applies - by mode="..." with its name -
	// nor a default-mode names, which makes it the mode xsl:apply-templates without a mode applies, and the initial mode: e.g.
	// a mode added to a template rule but not to the xsl:apply-templates meant to reach it, so the built-in rules run instead.
	// The modules: this one, those it imports or includes, and the top-level stylesheet that imports or includes it, with
	// theirs (see XsltSymbolProvider) - a module checked alone, e.g. a library, may have its modes applied by a stylesheet
	// that isn't found, so it's a hint. Not a mode with a template rule for the document node (match="/"), which is the
	// initial mode a run starts in, as a rule; nor a package's public or final mode - by its xsl:mode's visibility, or the
	// package's xsl:expose - which the stylesheets that use the package may apply (a private one is checked: only the
	// package can apply it); nor where a _mode shadow attribute sets a mode by a static expression. Import precedence
	// doesn't matter: it decides which rule of a mode is used, not whether the mode is applied
	private static checkModesApplied(document: vscode.TextDocument, own: GlobalInstructionData[], imported: GlobalInstructionData[], problemTokens: BaseToken[]) {
		const templateModes = own.filter((g) => g.type === GlobalInstructionType.ModeTemplate && !g.isDefaultMode && !g.name.startsWith('#'));
		if (templateModes.length === 0) {
			return;
		}
		const text = document.getText();
		if (/\s_mode\s*=/.test(text)) {
			return;
		}
		const bindings = XslLexerLight.prefixBindingsOf(text);
		const expanded = (name: string) => ModulePrefixes.expandedName(name, bindings);
		const applied = new Set<string>();
		for (const g of own.concat(imported)) {
			if (g.type === GlobalInstructionType.Mode || (g.type === GlobalInstructionType.ModeTemplate && g.isDefaultMode)) {
				g.name.trim().split(/\s+/).forEach((name) => applied.add(expanded(name)));
			}
		}
		// an xsl:package: also the modes its xsl:expose elements make public or final, as Saxon applies the visibility rules
		const pkg = ImportIndex.packageDeclaration(text);
		if (pkg && document.uri.scheme === 'file') {
			try {
				PackageScope.entryPoints(document.uri.fsPath, pkg.name, pkg.version).modes.forEach((name) => applied.add(expanded(name)));
			} catch {
				// as if none were public: the hint is only a hint
			}
		}
		if (templateModes.every((g) => applied.has(expanded(g.name)))) {
			return;
		}
		// a mode with a template rule for the document node is the initial mode a run starts in, as a rule - in any of the
		// modules: this one's text, and the others' files - and so is a mode a package makes public or final (below)
		const texts = [text];
		for (const href of new Set(imported.map((g) => (g as { href?: string }).href).filter((h): h is string => !!h))) {
			try {
				texts.push(fs.readFileSync(href, 'utf8'));
			} catch {
				// not readable: its modes count as not applied
			}
		}
		const initial = new Set<string>();
		for (const moduleText of texts) {
			const moduleBindings = moduleText === text ? bindings : XslLexerLight.prefixBindingsOf(moduleText);
			const markup = RecordTypes.blankMarkup(moduleText);
			const templateRgx = RecordTypes.xsltPattern(/<xsl:template(?=[\s/>])/g, moduleText);
			for (let m = templateRgx.exec(markup); m; m = templateRgx.exec(markup)) {
				const match = RecordTypes.attributeOfElementAt(moduleText, m.index + 1, 'match');
				const mode = RecordTypes.attributeOfElementAt(moduleText, m.index + 1, 'mode');
				if (match !== undefined && mode !== undefined && match.split('|').some((p) => p.trim() === '/' || /^document-node\s*\(/.test(p.trim()))) {
					// by expanded name, as this module would write it: another module may use another prefix
					mode.trim().split(/\s+/).forEach((name) => initial.add(ModulePrefixes.expandedName(name, moduleBindings)));
				}
			}
			// a package's public or final mode, by its xsl:mode's visibility: the stylesheets that use the package may apply it -
			// a private one only the package itself, so it's checked
			const modeRgx = RecordTypes.xsltPattern(/<xsl:mode(?=[\s/>])/g, moduleText);
			for (let m = modeRgx.exec(markup); m; m = modeRgx.exec(markup)) {
				const name = RecordTypes.attributeOfElementAt(moduleText, m.index + 1, 'name');
				const visibility = RecordTypes.attributeOfElementAt(moduleText, m.index + 1, 'visibility')?.trim();
				if (name !== undefined && (visibility === 'public' || visibility === 'final')) {
					initial.add(ModulePrefixes.expandedName(name.trim(), moduleBindings));
				}
			}
		}
		for (const g of templateModes) {
			const name = expanded(g.name);
			if (!applied.has(name) && !initial.has(name)) {
				problemTokens.push(RecordTypes.problemToken(g.token, ErrorType.ModeNotApplied, g.name));
			}
		}
	}

	// XSLT 4.0: for each xsl:switch whose select has an enumeration type, the declared type, by the offset of its start tag
	public static readonly switchTypes = new Map<string, Map<number, string>>();

	// XSLT 4.0: checks each xsl:switch whose select has an enumeration type - a variable, function call or record field
	// lookup with a declared type: an xsl:when test with a string literal that isn't one of the values, or that's also
	// in an earlier xsl:when, never matches - and without an xsl:otherwise, the values that no xsl:when tests are reported
	private static checkSwitches(document: vscode.TextDocument, allTokens: BaseToken[], variableTypes: Map<BaseToken, string>, globals: GlobalInstructionData[], itemTypes: Map<string, string>, problemTokens: BaseToken[]) {
		const text = document.getText();
		const switchTypes = new Map<number, string>();
		XsltTokenDiagnostics.switchTypes.set(document.uri.toString(), switchTypes);
		const switchStarts = [...text.matchAll(RecordTypes.xsltPattern(/<xsl:switch[\s>]/g, text))].map((match) => match.index!);
		if (switchStarts.length === 0) {
			return;
		}
		const markup = RecordTypes.blankMarkup(text);
		const tokenOffset = (t: BaseToken) => document.offsetAt(new vscode.Position(t.line, t.startCharacter));
		// the XPath tokens of the attribute value starting at the offset
		const valueTokens = (valueStart: number) => {
			const first = allTokens.findIndex((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber && tokenOffset(t) >= valueStart);
			const tokens: BaseToken[] = [];
			for (let i = first; i > -1 && i < allTokens.length && allTokens[i].tokenType < XsltTokenDiagnostics.xsltStartTokenNumber; i++) {
				if (allTokens[i].tokenType !== TokenLevelState.comment) {
					tokens.push(allTokens[i]);
				}
			}
			return first > -1 && text.substring(valueStart, tokenOffset(allTokens[first])).trim() === '' ? tokens : [];
		};
		switchStarts.forEach((switchStart) => {
			if (RecordTypes.childElements(text, markup, switchStart, 'xsl:when').length === 0) {
				// Saxon 13: XTSE0010
				const namePosition = document.positionAt(switchStart + 1);
				problemTokens.push({ line: namePosition.line, startCharacter: namePosition.character, length: 'xsl:switch'.length, value: '', tokenType: 0, error: ErrorType.SwitchWithoutWhen });
			}
			const selectStart = RecordTypes.attributeValueOffset(text, switchStart + 1, 'select');
			const select = selectStart !== undefined ? valueTokens(selectStart) : [];
			// the declared type of the select: a variable, a user-defined function call or a record field lookup
			let declaredType: string | undefined;
			if (select.length === 1 && select[0].tokenType === TokenLevelState.variable) {
				declaredType = variableTypes.get(select[0]);
			} else if (select.length > 1 && select[0].tokenType === TokenLevelState.function) {
				const call = RecordTypes.functionCallAt(select, select.length - 1);
				declaredType = call && call.name === select[0].value ? globals.find((g) => g.type === GlobalInstructionType.Function && g.name === call.name && XslLexer.functionArityMatches(g, call.arity))?.returnType : undefined;
			} else if (select.length > 2) {
				declaredType = RecordTypes.fieldReferences.find((ref) => ref.token === select[select.length - 1])?.field.type;
			}
			const enumValues = declaredType ? RecordTypes.resolveEnum(declaredType, itemTypes) : undefined;
			if (!enumValues) {
				return;
			}
			switchTypes.set(switchStart, declaredType!);
			const tested: string[] = [];
			let allLiterals = true;
			let lastWhen = -1;
			RecordTypes.childElements(text, markup, switchStart, 'xsl:when').forEach((whenStart) => {
				lastWhen = whenStart;
				const testStart = RecordTypes.attributeValueOffset(text, whenStart + 1, 'test');
				const test = testStart !== undefined ? valueTokens(testStart) : [];
				// a string literal, or a sequence of them, e.g. 'red', 'green'
				const literals = test.filter((t, i) => i % 2 === 0);
				const isLiteralSequence = test.length > 0 && literals.every((t) => t.tokenType === TokenLevelState.string) && test.every((t, i) => i % 2 === 0 || (t.charType === CharLevelState.sep && t.value === ','));
				if (!isLiteralSequence) {
					allLiterals = false;
					return;
				}
				literals.forEach((literal) => {
					const quote = literal.value.charAt(0);
					const value = literal.value.substring(1, literal.value.length - 1).split(quote + quote).join(quote);
					if (!enumValues.includes(value)) {
						problemTokens.push(RecordTypes.problemToken(literal, ErrorType.SwitchCaseNotEnumValue, value, declaredType!.trim()));
					} else if (tested.includes(value)) {
						problemTokens.push(RecordTypes.problemToken(literal, ErrorType.SwitchCaseDuplicate, value));
					} else {
						tested.push(value);
					}
					if (enumValues.includes(value)) {
						RecordTypes.enumValueReferences.push({ token: literal, value, type: declaredType! });
					}
				});
			});
			const hasOtherwise = RecordTypes.childElements(text, markup, switchStart, 'xsl:otherwise').length > 0;
			const missing = enumValues.filter((value) => !tested.includes(value));
			if (allLiterals && !hasOtherwise && missing.length > 0) {
				// on the element name, with a quick fix that adds an xsl:when for each value after the last one
				const namePosition = document.positionAt(switchStart + 1);
				const token: BaseToken = { line: namePosition.line, startCharacter: namePosition.character, length: 'xsl:switch'.length, value: '', tokenType: 0 };
				// two forms of fix, with the same edit position: xsl:when elements with a select attribute, or with content
				let recordFix: RecordFix | undefined;
				const lineIndent = (offset: number) => {
					const lineStart = text.lastIndexOf('\n', offset) + 1;
					return /^[ \t]*$/.test(text.substring(lineStart, offset)) ? text.substring(lineStart, offset) : undefined;
				};
				const switchIndent = lineIndent(switchStart) ?? '';
				// the indentation step: from an xsl:when's line and the xsl:switch's, or the xsl:switch's and its parent's
				const stepFrom = (inner: string | undefined, outer: string | undefined) => inner !== undefined && outer !== undefined && inner.length > outer.length && inner.startsWith(outer) ? inner.substring(outer.length) : undefined;
				const ancestors = RecordTypes.openElements(markup, switchStart);
				const parentIndent = ancestors.length > 0 ? lineIndent(ancestors[ancestors.length - 1].offset) : undefined;
				const lastWhenIndent = lastWhen > -1 ? lineIndent(lastWhen) : undefined;
				const step = stepFrom(lastWhenIndent, switchIndent) ?? stepFrom(switchIndent, parentIndent) ?? (switchIndent.includes('\t') ? '\t' : '  ');
				// the xsl:when elements' indentation, undefined if they're on the same line as the previous one
				const whenIndent = lastWhen > -1 ? lastWhenIndent : switchIndent + step;
				const whenFor = (value: string, withSelect: boolean) => {
					const startTag = `<xsl:when test="'${value.replace(/'/g, '\'\'')}'"`;
					return withSelect ? `${startTag} select=""/>` : whenIndent !== undefined ? `${startTag}>\n${whenIndent}${step}\n${whenIndent}</xsl:when>` : `${startTag}></xsl:when>`;
				};
				const whens = (withSelect: boolean) => missing.map((value) => `${whenIndent !== undefined ? '\n' + whenIndent : ''}${whenFor(value, withSelect)}`).join('');
				// replaces whitespace up to the end tag, so no empty line is left before it
				const endTagStart = text.lastIndexOf('<', RecordExtraction.elementEnd(markup, switchStart) - 1);
				const toEndTag = (from: number, withSelect: boolean) => {
					const between = text.substring(from, endTagStart);
					const isWhitespace = endTagStart > from && between.trim() === '';
					const endTagLine = whenIndent !== undefined || between.includes('\n') ? `\n${switchIndent}` : between;
					return isWhitespace ? { text: whens(withSelect) + endTagLine, end: document.positionAt(endTagStart) } : { text: whens(withSelect), end: undefined };
				};
				if (lastWhen > -1) {
					// after the last xsl:when
					const whenEnd = RecordExtraction.elementEnd(markup, lastWhen);
					const fixPosition = document.positionAt(whenEnd);
					const withSelect = toEndTag(whenEnd, true);
					recordFix = { line: fixPosition.line, character: fixPosition.character, text: withSelect.text, altText: toEndTag(whenEnd, false).text, end: withSelect.end };
				} else {
					// no xsl:when: after the start tag, indented one step more than the xsl:switch
					const tagRgx = new RegExp(RecordTypes.tagPattern, 'y');
					tagRgx.lastIndex = switchStart;
					const tag = tagRgx.exec(markup)!;
					const tagEnd = switchStart + tag[0].length;
					if (tag[3]) {
						// an empty element, e.g. <xsl:switch select="$c"/>: replace '/>' with the xsl:when elements and an end tag
						const fixPosition = document.positionAt(tagEnd - 2);
						const withEndTag = (withSelect: boolean) => `>${whens(withSelect)}\n${switchIndent}</xsl:switch>`;
						recordFix = { line: fixPosition.line, character: fixPosition.character, text: withEndTag(true), altText: withEndTag(false), replaceLength: 2 };
					} else {
						// with the end tag on its own line
						const fixPosition = document.positionAt(tagEnd);
						const between = text.substring(tagEnd, endTagStart);
						const isWhitespace = between.trim() === '';
						const endTagLine = `\n${switchIndent}`;
						recordFix = { line: fixPosition.line, character: fixPosition.character, text: whens(true) + endTagLine, altText: whens(false) + endTagLine,
							end: isWhitespace ? document.positionAt(endTagStart) : undefined };
					}
				}
				problemTokens.push({ ...RecordTypes.problemToken(token, ErrorType.SwitchCasesMissing, missing.map((value) => `'${value}'`).join(', ')), recordFix });
			}
		});
	}

	// XPath 4.0: checks the select of an xsl:sequence or xsl:map-entry, or the content of an xsl:select, when it's a map
	// constructor or a single string literal, against the declared type of the value - from the containing instruction,
	// e.g. an xsl:param with an 'as' - an xsl:sequence that is an xsl:function's result is checked separately
	private static checkInstructionValues(document: vscode.TextDocument, allTokens: BaseToken[], globals: GlobalInstructionData[], itemTypes: Map<string, string>, problemTokens: BaseToken[]) {
		const text = document.getText();
		const candidates: { tokens: BaseToken[], isLiteral: boolean, name: string, tagStart: number }[] = [];
		let runStart = -1;
		for (let i = 0; i <= allTokens.length; i++) {
			const isXPath = i < allTokens.length && allTokens[i].tokenType < XsltTokenDiagnostics.xsltStartTokenNumber;
			if (isXPath && runStart === -1) {
				runStart = i;
			} else if (!isXPath && runStart > -1) {
				const run = allTokens.slice(runStart, i).filter((t) => t.tokenType !== TokenLevelState.comment);
				runStart = -1;
				const isLiteral = run.length === 1 && run[0].tokenType === TokenLevelState.string;
				if (run.length === 0 || !(isLiteral || RecordTypes.mapConstructorEnd(run, 0) === run.length - 1)) {
					continue;
				}
				const offset = document.offsetAt(new vscode.Position(run[0].line, run[0].startCharacter));
				const tagStart = text.lastIndexOf('<', offset);
				const tagText = text.substring(tagStart, offset);
				const writtenSelectElement = RecordTypes.xsltPattern(/^<(xsl:sequence|xsl:map-entry)\s(?:[^<>]*\s)?select\s*=\s*["']\s*$/, text).exec(tagText)?.[1];
				const selectElement = writtenSelectElement ? RecordTypes.xsltName(writtenSelectElement, RecordTypes.xsltPrefix(text)) :
					RecordTypes.xsltPattern(/^<xsl:select(?:\s[^<>]*)?>\s*$/, text).test(tagText) ? 'xsl:select' : undefined;
				// the key of an xsl:map-entry, for a reference to a record field
				const isMapEntryKey = isLiteral && RecordTypes.xsltPattern(/^<xsl:map-entry\s(?:[^<>]*\s)?key\s*=\s*["']\s*$/, text).test(tagText);
				if (selectElement || isMapEntryKey) {
					candidates.push({ tokens: run, isLiteral, name: selectElement ?? 'key', tagStart });
				}
			}
		}
		if (candidates.length === 0) {
			return;
		}
		const templateParamType = (template: string, param: string) => XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Template, template, undefined, -1, param);
		const openElements = RecordTypes.openElementsAt(RecordTypes.blankMarkup(text), candidates.map((c) => c.tagStart));
		candidates.forEach((candidate, index) => {
			if (candidate.name === 'key') {
				// the record field for an xsl:map-entry key in an xsl:map or xsl:record with a record type
				const mapAncestors = openElements[index];
				const mapIndex = mapAncestors.length - 1;
				const record = mapIndex > -1 && RecordTypes.isMapInstruction(mapAncestors[mapIndex].name) ? RecordTypes.xslMapRecord(text, mapAncestors, mapIndex, itemTypes, templateParamType) : undefined;
				const keyToken = candidate.tokens[0];
				const field = record?.fields.find((f) => f.name === keyToken.value.substring(1, keyToken.value.length - 1));
				if (record && field) {
					RecordTypes.fieldReferences.push({ token: keyToken, field, record });
				}
				return;
			}
			const ancestors = openElements[index].concat([{ name: candidate.name, offset: candidate.tagStart }]);
			const ownType = candidate.name === 'xsl:map-entry' ? undefined : RecordTypes.attributeOfElementAt(text, candidate.tagStart + 1, 'as');
			if (!ownType && candidate.name === 'xsl:sequence' && ancestors[ancestors.length - 2]?.name === 'xsl:function') {
				return;
			}
			if (candidate.name === 'xsl:map-entry') {
				// the type of the record field for the key - as for an instruction within the xsl:map-entry
				ancestors.push({ name: 'xsl:sequence', offset: -1 });
			}
			const declaredType = ownType ?? RecordTypes.contentType(text, ancestors, ancestors.length - 1, itemTypes, templateParamType);
			if (declaredType) {
				RecordTypes.checkValue(candidate.tokens, 0, candidate.isLiteral ? 0 : -1, declaredType, itemTypes, problemTokens, candidate.tokens.length - 1);
			}
		});
	}

	// XSLT 4.0: checks each xsl:record against its record type - its xsl:as, or the declared type of its value from the
	// containing instruction, e.g. an xsl:variable with an 'as'. Each attribute in no namespace is a field: it must be a
	// field of the record type, and a literal value must suit the field's type. Each required field must be an attribute
	// or the literal key of an xsl:map-entry child - unless other content may add entries
	private static checkRecordInstructions(document: vscode.TextDocument, allTokens: BaseToken[], globals: GlobalInstructionData[], itemTypes: Map<string, string>, problemTokens: BaseToken[]) {
		const text = document.getText();
		const markup = RecordTypes.blankMarkup(text);
		const instructions = RecordTypes.recordInstructions(text, markup);
		if (instructions.length === 0) {
			return;
		}
		const templateParamType = (template: string, param: string) => XsltTokenDiagnostics.parameterType(globals, GlobalInstructionType.Template, template, undefined, -1, param);
		const openElements = RecordTypes.openElementsAt(markup, instructions.map((instruction) => instruction.offset));
		// the XPath tokens, for the values of the attributes - by their offsets, in ascending order
		const xpathTokens = allTokens.filter((t) => t.tokenType < XsltTokenDiagnostics.xsltStartTokenNumber && t.tokenType !== TokenLevelState.comment);
		const tokenOffsets = xpathTokens.map((t) => document.offsetAt(new vscode.Position(t.line, t.startCharacter)));
		const firstTokenFrom = (offset: number) => {
			let low = 0;
			let high = tokenOffsets.length;
			while (low < high) {
				const mid = (low + high) >> 1;
				if (tokenOffsets[mid] < offset) {
					low = mid + 1;
				} else {
					high = mid;
				}
			}
			return low;
		};
		const nameToken = (offset: number, name: string): BaseToken => {
			const position = document.positionAt(offset);
			return { line: position.line, startCharacter: position.character, length: name.length, value: name, tokenType: 0 };
		};
		instructions.forEach((instruction, index) => {
			const ancestors = openElements[index].concat([{ name: 'xsl:record', offset: instruction.offset }]);
			const record = RecordTypes.xslMapRecord(text, ancestors, ancestors.length - 1, itemTypes, templateParamType);
			if (!record) {
				return;
			}
			const fieldAttributes = instruction.attributes.filter((attribute) => RecordTypes.isFieldAttribute(attribute.name));
			const entryKeys = instruction.isEmpty ? [] : RecordTypes.mapEntryKeys(text, markup, instruction.offset).map((k) => k.key);
			const usedNames = fieldAttributes.map((attribute) => attribute.name).concat(entryKeys);
			fieldAttributes.forEach((attribute) => {
				const token = nameToken(attribute.nameOffset, attribute.name);
				const field = record.fields.find((f) => f.name === attribute.name);
				if (!field) {
					// the fix replaces the attribute's name with the name of a field not yet used
					const alternatives = RecordTypes.closestNames(attribute.name, record.fields.map((f) => f.name).filter((name) => RecordTypes.isNCName(name) && !usedNames.includes(name)));
					const recordFix = alternatives.length > 0 ? { line: token.line, character: token.startCharacter, text: '', end: { line: token.line, character: token.startCharacter + token.length }, alternatives, isMarkup: true } : undefined;
					problemTokens.push({ ...RecordTypes.problemToken(token, ErrorType.RecordInstructionFieldUnknown, attribute.name, record.name), recordFix });
					return;
				}
				RecordTypes.fieldReferences.push({ token, field, record });
				const valueStart = firstTokenFrom(attribute.valueOffset);
				const valueEnd = firstTokenFrom(attribute.valueOffset + attribute.value.length) - 1;
				if (valueStart <= valueEnd) {
					RecordTypes.checkFieldValue(xpathTokens, valueStart, valueEnd, field, itemTypes, problemTokens);
				}
			});
			// content other than xsl:map-entry elements with literal keys may add any entries
			const childNames = instruction.isEmpty ? [] : RecordTypes.childElementNames(markup, instruction.offset);
			if (childNames.some((name) => name !== 'xsl:map-entry') || childNames.length > entryKeys.length) {
				return;
			}
			const missingFields = record.fields.filter((field) => !field.optional && !usedNames.includes(field.name));
			if (missingFields.length === 0) {
				return;
			}
			// the fix adds the fields whose names are NCNames as attributes, after the last attribute
			const lastAttribute = instruction.attributes[instruction.attributes.length - 1];
			const insertOffset = lastAttribute ? lastAttribute.valueOffset + lastAttribute.value.length + 1 : instruction.offset + RecordTypes.xsltTag(text, 'record').length;
			const insertPosition = document.positionAt(insertOffset);
			const attributeFields = missingFields.filter((field) => RecordTypes.isNCName(field.name));
			const recordFix = attributeFields.length > 0 ? { line: insertPosition.line, character: insertPosition.character, text: RecordTypes.fieldAttributesText(attributeFields, itemTypes), isMarkup: true } : undefined;
			const token = nameToken(instruction.offset + 1, 'xsl:record');
			missingFields.forEach((field) => {
				problemTokens.push({ ...RecordTypes.problemToken(token, ErrorType.RecordInstructionFieldMissing, field.name, record.name), recordFix });
			});
		});
	}

	// the declared type of a parameter of a user-defined function (with the arity) or a named template, by keyword or position
	public static parameterType(globals: GlobalInstructionData[], type: GlobalInstructionType, name: string, arity: number | undefined, position: number, keyword?: string) {
		const declaration = globals.find((g) => g.type === type && g.name === name && (arity === undefined || type !== GlobalInstructionType.Function || XslLexer.functionArityMatches(g, arity)));
		const index = keyword !== undefined ? declaration?.memberNames?.indexOf(keyword) ?? -1 : position;
		return index > -1 ? declaration?.memberTypes?.[index] : undefined;
	}

	// a placeholder for a value, e.g. __TODO.city - inserted by the completion for a map constructor with a record type
	public static readonly placeholderPrefix = RecordTypes.placeholderPrefix;
	// XPath 4.0 record types: the quick fixes for missing fields, for each document - by the diagnostic's position and message
	public static readonly recordFixes = new Map<string, Map<string, RecordFix>>();

	// XPath 4.0 record types: the tokens that refer to record fields, for each document
	public static readonly recordFieldReferences = new Map<string, FieldReference[]>();
	// XPath 4.0 enumeration types: the string literals that are enumeration values, for each document
	public static readonly enumValueReferences = new Map<string, EnumValueReference[]>();
	// the keys of built-in functions' options maps, and system-property() names, for each document - for hover
	public static readonly optionReferences = new Map<string, OptionReference[]>();

	// each string literal that's the argument of system-property(), e.g. system-property('xsl:version'): a name in the XSLT
	// namespace that isn't a system property is reported, as the function returns '' for it
	private static checkSystemPropertyNames(tokens: BaseToken[], xsltPrefix: string, problemTokens: BaseToken[]) {
		tokens.forEach((token, index) => {
			if (token.tokenType !== TokenLevelState.string || tokens[index - 1]?.charType !== CharLevelState.lB || tokens[index + 1]?.charType !== CharLevelState.rB ||
				tokens[index - 2]?.tokenType !== TokenLevelState.function || !FunctionOptions.isSystemPropertyFunction(tokens[index - 2].value)) {
				return;
			}
			const literal = RecordTypes.decodeReferences(token.value).text;
			const name = /^(['"])(.*)\1$/.exec(literal)?.[2].trim();
			const found = name ? FunctionOptions.systemProperty(name, xsltPrefix) : undefined;
			if (found?.property) {
				RecordTypes.optionReferences.push({ token, markdown: FunctionOptions.systemPropertyMarkdown(name!, found.property) });
			} else if (found?.unknown) {
				problemTokens.push({ ...token, error: ErrorType.SystemPropertyUnknown, value: name! });
			}
		});
	}
	// the 'as' attributes of the xsl:item-type declarations, for each document
	public static readonly itemTypeAsRanges = new Map<string, ItemTypeAsRange[]>();

	// a closed document's entries, for its URI: it may be another document's next, e.g. Untitled-1 for a new document,
	// which would have this one's references until it's checked
	public static forgetDocument(uri: vscode.Uri) {
		const key = uri.toString();
		[XsltTokenDiagnostics.recordFixes, XsltTokenDiagnostics.recordFieldReferences, XsltTokenDiagnostics.enumValueReferences, XsltTokenDiagnostics.itemTypeAsRanges, XsltTokenDiagnostics.optionReferences]
			.forEach((byDocument: Map<string, unknown>) => byDocument.delete(key));
	}

	// the record field reference at the position, e.g. on 'r' in $c?r
	public static recordFieldAt(document: vscode.TextDocument, position: vscode.Position): FieldReference | undefined {
		return XsltTokenDiagnostics.recordFieldReferences.get(document.uri.toString())?.find((ref) => ref.token.line === position.line &&
			position.character >= ref.token.startCharacter && position.character <= ref.token.startCharacter + ref.token.length);
	}

	// XPath 4.0: the string literal at the position that the linter matched to a value of an enumeration type
	public static enumValueAt(document: vscode.TextDocument, position: vscode.Position): EnumValueReference | undefined {
		return XsltTokenDiagnostics.enumValueReferences.get(document.uri.toString())?.find((ref) => ref.token.line === position.line &&
			position.character >= ref.token.startCharacter && position.character <= ref.token.startCharacter + ref.token.length);
	}

	public static recordFixKey(range: vscode.Range, message: string) {
		return `${range.start.line}:${range.start.character}:${message}`;
	}

	private static createUnresolvedVarDiagnostic(document: vscode.TextDocument, token: BaseToken, includeOrImport: boolean): vscode.Diagnostic {
		let line = token.line;
		const endChar = token.startCharacter + token.length;
		const errRange = new vscode.Range(new vscode.Position(line, token.startCharacter), new vscode.Position(line, endChar));
		const errCode = DiagnosticCode.unresolvedVariableRef;
		if (includeOrImport) {
			return {
				code: errCode,
				message: `XPath: The variable/parameter: ${token.value} cannot be resolved here, but it may be defined in an external module.`,
				range: errRange,
				severity: vscode.DiagnosticSeverity.Warning,

			};
		} else {
			return {
				code: errCode,
				message: `XPath: The variable/parameter ${token.value} cannot be resolved`,
				range: errRange,
				severity: vscode.DiagnosticSeverity.Error,
			};
		}
	}
}

enum XMLPIState {
	none,
	invalid,
	Name,
	Eq,
	Start,
	End,
}

enum XMLPIName {
	none,
	version,
	encoding,
	standalone
}
