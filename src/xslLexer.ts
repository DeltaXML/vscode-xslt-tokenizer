/**
 *  Copyright (c) 2025 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd. - XPath/XSLT Lexer/Syntax Highlighter
 */

import { XmlElement as ParsedElement, parseXml } from './xspecXml';
import { BaseToken, TokenLevelState, XPathLexer, LexPosition, ExitCondition, ErrorType, XmlLessThan } from "./xpLexer";
import { SchemaData } from "./xsltSchema";
import { Snippet} from './xsltSnippets';
import { HrefPaths } from './hrefPaths';
import { RecordTypes } from './recordTypes';
import { ModulePrefixes } from './modulePrefixes';
import { StaticHrefs } from './staticHrefs';
import { XProcAttribute, XProcElement, XProcLexing } from './xprocLexing';
import { XProcScope } from './xprocScope';

export enum DocumentTypes {
    XSLT,
    XSLT40,
    XPath,
	DCP,
    SCH,
	Other,
	XSPEC,
	XPROC
}

export enum XMLCharState {
    init,// 0 initial state
    lSt,  // 1 left start tag
    rSt,  // 2 right start tag
    rStNoAtt, // no attribute right start tag
    lComment,  // 3 left comment
    rComment,  // 4 right comment
    lPi, // 5 left processing instruction
    lPi2,
    lPiName,
    rPiName,
    lPiValue,
    rPi, // 6 right processing instruction
    rPiNameOnly,
    lCd, // 7 left cdata
    lCdataEnd,
    rCd, // 8 right cdata
    rCdataEnd,
    awaitingRcdata,
    lSq, // 9 left single quote att
    lDq, // 11 left double quote att
    wsBeforeAttname,
    rSq,
    rDq,
    lExclam, // 8 left dtd declaration
    rDtd, // 10 right dtd declaration
	lWs,  // 13 whitspace char start
    lCt,  // 1 left close tag
    lCt2,
    lCtName,
    rCt,  // 2 right close tag
    rSelfCtNoAtt, // self-close no att
    rSelfCt, // self-close
	lEn,  // left element-name
	rEn,  // right element-name
	lAn,  // left atrribute-name
	rAn,  // right attribute-name  
    eqA,  // attribute = symbol
    lAb,  // left angle-bracket
    sqAvt,
    dqAvt,
    escDqAvt,  // attribute value template
    escSqAvt,
    tvt,
    tvtCdata,
    escTvt,
    escTvtCdata,
    lsElementNameWs,
    wsAfterAttName,
    syntaxError,
    lsEqWs,
    lStEq,
    lEntity,
    rEntity,
    lText
}

export enum EntityPosition {
    text,
    attrDq,
    attrSq
}

// for compatibility with legend - add count of XPath enums to this
export enum XSLTokenLevelState {
    attributeName,
    attributeEquals,
    attributeValue,
    xmlnsName,
    dtd,
    dtdEnd,
    elementName,
    elementValue,
    processingInstrName,
    processingInstrValue,
    entityRef,
    xmlComment,
    xmlPunctuation,
    xslElementName,
    xmlText,
    // within a DOCTYPE: the name an <!ENTITY> declares, and a quoted literal - e.g. an entity's value
    dtdEntityName,
    dtdLiteral
}

enum DtdDeclPhase {
    None,
    Keyword,
    AwaitingEntityName,
    EntityName
}

// at a character in a DOCTYPE: an entity name or a literal starts (before it) or ends (before it for a name, after
// it - its closing quote - for a literal)
enum DtdEvent {
    NameStart,
    NameEnd,
    LiteralStart,
    LiteralEnd
}

export interface XslToken extends BaseToken {
    line: number;
    startCharacter: number;
    length: number;
    value: string;
    charType?: XMLCharState;
    tokenType: TokenLevelState;
    context?: XslToken|null;
    error?: any;
}

interface XmlElement {
    expandText: boolean;
    // Schematron: its text is a message, where text value templates apply - and it's in a message
    schMessage?: boolean;
    inSchMessage?: boolean;
    // text content is an XPath expression (xsl:select)
    xpathText?: boolean;
    // XProc: how the element, and its content, is read
    xproc?: XProcElement;
}

export interface LanguageConfiguration {
    expressionAtts: string[];
    variableElementNames: string[];
    linkElementAttrNames?: [string, string];
    avtAtts?: string[];
    nativePrefix: string;
    tvtAttributes: string[];
    nonNativeAvts: boolean;
    schemaData?: SchemaData;
    docType: DocumentTypes;
    resourceNames?: string[];
    featureNames?: string[];
    propertyNames?: string[];
    rootElementSnippets?: Snippet[];
    isVersion4?: boolean;
    // XSLT within another language, e.g. a Schematron schema's xsl:function: the attributes of its XSLT elements that are
    // XPath expressions and attribute value templates
    embeddedXslt?: { expressionAtts: string[], avtAtts: string[] };
}

export interface GlobalInstructionData {
    name: string;
    type: GlobalInstructionType;
    token: BaseToken;
    idNumber: number;
    memberNames?: string[];
    memberTokens?: BaseToken[];
    memberTypes?: (string|undefined)[];
    // XSLT 4.0: xsl:function parameters with required="no", in parameter order
    memberOptional?: boolean[];
    // a mode named by a [xsl:]default-mode attribute, for templates without a mode attribute
    isDefaultMode?: boolean;
    href?: string;
    version?: string;
    returnType?: string;
    // the 'as' attribute of an xsl:item-type, or of a global xsl:variable or xsl:param
    declaredType?: string;
    defaultSelect?: string;
    // for a name that's a QName: the namespace bindings of the module that declares it (see ModulePrefixes)
    prefixBindings?: Map<string, string>;
    // a declaration's visibility attribute - or an xsl:expose or xsl:accept's, with its component attribute and, as the
    // name, its names attribute (found by XslLexerLight only, see PackageScope)
    visibility?: string;
    component?: string;
    // for an xsl:use-package: its xsl:accept elements, and the declarations in its xsl:override elements
    accepts?: GlobalInstructionData[];
    overrides?: GlobalInstructionData[];
}

export class XslLexer {
    // Schematron: whether xsl:expand-text on a Schematron element - a non-standard extension - enables text value templates
    // in the messages within it, as xslt-resources/schematron/expand-text.xsl rewrites them: the XSLT.schematron.allowExpandText
    // setting. The messages: the text of sch:assert, sch:report, sch:diagnostic and sch:property, and of sch:emph, sch:span
    // and sch:dir within them
    public static schAllowExpandText = false;
    private static readonly schMessages = ['assert', 'report', 'diagnostic', 'property'];
    private static readonly schInMessages = ['emph', 'span', 'dir'];
    // XSLT 4.0 optional function parameter: xsl:param required="no" (the 'required' attribute may come before or after 'name')
    protected static recordParamRequired(gd: GlobalInstructionData | undefined, requiredValue: string, currentParamNamePushed: boolean): boolean | undefined {
        const isOptional = ['no', 'false', '0'].includes(requiredValue.trim());
        if (currentParamNamePushed && gd?.memberOptional && gd.memberOptional.length > 0) {
            gd.memberOptional[gd.memberOptional.length - 1] = isOptional;
            return undefined;
        }
        return isOptional;
    }

    // true if a call with this arity matches the function - which may have XSLT 4.0 optional parameters (a negative idNumber matches any arity)
    public static functionArityMatches(instruction: GlobalInstructionData, arity: number) {
        if (instruction.idNumber < 0) {
            return true;
        }
        const optionalCount = instruction.memberOptional ? instruction.memberOptional.filter((isOptional) => isOptional).length : 0;
        return arity <= instruction.idNumber && arity >= instruction.idNumber - optionalCount;
    }

    // accumulator names (or '#all') in a use-accumulators attribute value - as AccumulatorUse entries, so that the names used
    // in included or imported modules are known
    protected static recordAccumulatorUses(globalInstructionData: GlobalInstructionData[], valueToken: BaseToken, attValue: string) {
        XslLexer.tokensInsideToken(valueToken, attValue).forEach((nameToken) => {
            globalInstructionData.push({ type: GlobalInstructionType.AccumulatorUse, name: nameToken.value, token: nameToken, idNumber: 0 });
        });
    }

    protected static hasDeclaredType(instructionType: GlobalInstructionType) {
        return instructionType === GlobalInstructionType.ItemType || instructionType === GlobalInstructionType.Variable || instructionType === GlobalInstructionType.Parameter;
    }

    protected static pushParamOptional(gd: GlobalInstructionData, pendingParamOptional: boolean | undefined) {
        if (gd.memberOptional) {
            gd.memberOptional.push(!!pendingParamOptional);
        } else {
            gd.memberOptional = [!!pendingParamOptional];
        }
    }

    public debug: boolean = false;
    public flatten: boolean = false;
    public timerOn: boolean = false;
    public provideCharLevelState = false;
    public globalInstructionData: GlobalInstructionData[] = [];
    public attributeNameTests: string[]|undefined;
    public elementNameTests: string[]|undefined;
    public isXSLT40 = false;
    // the namespace bindings for the names of the module's declarations (see ModulePrefixes)
    public prefixBindings: Map<string, string> | undefined;
    protected globalModeData: GlobalInstructionData[] = [];
    private lineNumber: number = 0;
    private charCount = 0;
    private lineCharCount = 0;
    private static xpathLegend = XPathLexer.getTextmateTypeLegend();
    protected static xpathLegendLength = XslLexer.xpathLegend.length;
    private commentCharCount = 0;
    private cdataCharCount = 0;
    protected entityContext = EntityPosition.text;
    protected languageConfiguration: LanguageConfiguration;
    private skipTokenChar = false;
    private nativeTvtAttributes: string[] = [];
    private genericTvtAttributes: string[] = [];
    // the prefix of the XSLT instructions: the configuration's, e.g. xsl - unless the module's outermost element is a
    // stylesheet, transform or package with another, e.g. xslt:stylesheet in some W3C tests (see useRootPrefix)
    public nativePrefix = '';
    private nativePrefixLength = 0;
    // Schematron: the prefix of its XSLT elements, e.g. xsl:function (see schXsltPrefix) - and whether the tag being
    // lexed is one
    private embeddedXsltPrefix = '';
    private tagIsEmbeddedXslt = false;
    // XProc: how the attributes of the file's elements are read
    private xproc: XProcLexing | undefined;

    // the prefix of the XSLT elements within another language, e.g. a Schematron schema - '' when there are none
    public get xsltPrefixWithin() {
        return this.embeddedXsltPrefix;
    }
    private dtdNesting = 0;
    // within a <!...>: its last two characters, the quote of a literal it's in, whether it's in a processing
    // instruction, and whether a comment in a DOCTYPE's internal subset is followed by more of the DOCTYPE
    private exclamPrevChars = '';
    private dtdQuote = '';
    private dtdInPi = false;
    private dtdResumeAfterComment = false;
    // within a <!...> declaration: its keyword (e.g. ENTITY) as far as it's read, and whether it's being read, an
    // ENTITY's name is awaited, or it's being read. And where the last character starts or ends a name or a literal,
    // for its token
    private dtdDeclPhase = DtdDeclPhase.None;
    private dtdDeclKeyword = '';
    private dtdEvents: DtdEvent[] = [];
    private nonNativeAvts = false;
    private docType: DocumentTypes;
    private static splitModesregexp = /([^\s]+)|(\s+)/g;
    // the XSLT instructions whose name attribute is an attribute value template
    private static avtNameElements = ['element', 'attribute', 'processing-instruction', 'namespace'];


    constructor(languageConfiguration: LanguageConfiguration) {
        this.nonNativeAvts = languageConfiguration.nonNativeAvts;
        this.languageConfiguration = languageConfiguration;
        this.setNativePrefix(languageConfiguration.nativePrefix);
        this.genericTvtAttributes = this.languageConfiguration.tvtAttributes;
        this.docType = languageConfiguration.docType;
    }

    protected setNativePrefix(prefix: string) {
        this.nativePrefix = prefix;
        this.nativePrefixLength = prefix.length === 0 ? 0 : prefix.length + 1;
        this.nativeTvtAttributes = this.languageConfiguration.tvtAttributes.map((tvtAttribute) => prefix + ':' + tvtAttribute);
    }

    // for XSLT, whose instructions have the prefix xsl: the prefix of the module's outermost element, when it's a
    // stylesheet, transform or package - as the linter checks, the prefix must be bound to the XSLT namespace. With no
    // prefix, e.g. <stylesheet xmlns="http://www.w3.org/1999/XSL/Transform">, the XSLT elements are those with none
    protected useRootPrefix(rootName: string) {
        if (this.languageConfiguration.nativePrefix === 'xsl') {
            const root = /^(?:([^:]+):)?(stylesheet|transform|package)$/.exec(rootName);
            this.setNativePrefix(root ? root[1] ?? '' : 'xsl');
        } else if (this.languageConfiguration.docType === DocumentTypes.XSPEC) {
            // XSpec: the prefix of x:description, e.g. t:description
            const root = /^([^:]+):description$/.exec(rootName);
            this.setNativePrefix(root ? root[1] : this.languageConfiguration.nativePrefix);
        } else if (this.languageConfiguration.docType === DocumentTypes.SCH) {
            // Schematron: the prefix of sch:schema - often none, with the Schematron namespace as the default - or of the
            // outermost element of a file sch:include includes, e.g. sch:pattern
            const root = /^(?:([^:]+):)?[^:]+$/.exec(rootName);
            this.setNativePrefix(root?.[1] ?? '');
        } else if (this.languageConfiguration.docType === DocumentTypes.XPROC) {
            // XProc: the prefix of p:declare-step or p:library - or none, with XProc as the default namespace
            const root = /^(?:([^:]+):)?(?:declare-step|library|pipeline)$/.exec(rootName);
            this.setNativePrefix(root ? root[1] ?? '' : this.languageConfiguration.nativePrefix);
        }
    }

    public static getTextmateTypeLegend(): string[] {
        // concat xsl legend to xpath legend
        let textmateTypes: string[] = this.xpathLegend.slice(0);
        let keyCount: number = Object.keys(XSLTokenLevelState).length / 2;
        for (let i = 0; i < keyCount; i++) {
            textmateTypes.push(XSLTokenLevelState[i]);
        }
        return textmateTypes;
    }
    
    public static getXsltStartTokenNumber() {
        return this.xpathLegend.length;
    }

    private isWhitespace (isCurrentCharNewLine: boolean, char: string) {
        return isCurrentCharNewLine || char === ' ' || char == '\t' || char === '\r';
    }

    public isAvtAtt(name: string) {
        const avtAtts = this.tagIsEmbeddedXslt ? this.languageConfiguration.embeddedXslt?.avtAtts : this.languageConfiguration.avtAtts;
        return avtAtts ? avtAtts.indexOf(name) > -1 : false;
    }

    public isExpressionAtt(name: string, parentElement: string) {
        if (this.tagIsEmbeddedXslt) {
            // an XSLT element within, e.g., a Schematron schema: XSLT's expressions
            return name === 'use' && (parentElement === 'context-item' || parentElement === 'global-context-item') ? false :
                !!this.languageConfiguration.embeddedXslt?.expressionAtts.includes(name);
        } else if (name === 'use' && (parentElement === 'context-item' || parentElement === 'global-context-item')) {
            return false;
        } else if (this.docType === DocumentTypes.SCH && name === 'value' && parentElement === 'dir') {
            // Schematron: sch:dir's value is ltr or rtl - unlike that of sch:let and sch:param
            return false;
        } else if (this.docType === DocumentTypes.DCP && name === 'literalValue') {
            // DCP: literalValue is XPath for the elements that set the XPath to a referenced image or SVG - else a value
            return parentElement === 'imageXpath' || parentElement === 'xPathToReferencedSVG';
        } else if (parentElement === 'record') {
            // xsl:record: each no-namespace attribute is a map entry expression
            return name === this.nativePrefix + ':duplicates' || name.indexOf(':') === -1;
        } else {
            return this.languageConfiguration.expressionAtts ? this.languageConfiguration.expressionAtts.indexOf(name) > -1 : false;
        }
    }

    protected calcNewState (isCurrentCharNewLine: boolean, char: string, nextChar: string, existing: XMLCharState): XMLCharState {
        let rc: XMLCharState = existing;
        let firstCharOfToken = true;

        switch (existing) {
            case XMLCharState.lCt:
                rc = XMLCharState.lCt2;
                break;
            case XMLCharState.lCt2:
                rc = XMLCharState.lCtName;
                break;
            case XMLCharState.lCtName:
                if (char === '>') {
                    rc = XMLCharState.rCt;
                }
                break;
            case XMLCharState.lPi:
                rc = XMLCharState.lPi2;
                break;
            case XMLCharState.lPi2:
                rc = XMLCharState.lPiName;
                break;
            case XMLCharState.lPiName:
                if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    rc = XMLCharState.rPiName;
                } else if (char === '?' && nextChar === '>') {
                    rc = XMLCharState.rPiNameOnly;
                    this.skipTokenChar = true;
                }
                break;
            case XMLCharState.rPiName:
                if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    // no change
                } else if (char === '?' && nextChar === '>') {
                    rc = XMLCharState.rPi;
                    this.skipTokenChar = true;
                } else {
                    rc = XMLCharState.lPiValue;
                }
                break;
            case XMLCharState.lPiValue:
                if (char === '?' && nextChar === '>') {
                    rc = XMLCharState.rPi;
                    this.skipTokenChar = true;
                }
                break;
            case XMLCharState.rPi:
            case XMLCharState.rPiNameOnly:
            case XMLCharState.rSelfCt:
            case XMLCharState.rSelfCtNoAtt:
                if (this.skipTokenChar) {
                    this.skipTokenChar = false;
                } else {
                    rc = this.testChar(char, nextChar, false);
                }
                break;
            case XMLCharState.lComment:
                if (this.commentCharCount === 0) {
                    // char === '-' we've already processed <!-
                    this.commentCharCount++;
                } else if (this.commentCharCount === 1) {
                    // if commendCharCount === 1 then we're just in the comment value
                    if (char === '-' && nextChar === '-') {
                        this.commentCharCount++;
                    }
                } else if (this.commentCharCount === 2) {
                    // we're on the second '-' at comment end
                    this.commentCharCount++;
                } else if (this.commentCharCount === 3) {
                    // we're expecting the '>' at the comment end
                    if (char === '>') {
                        rc = XMLCharState.rComment;
                        this.commentCharCount = 4;
                    } else if (char === '-' && nextChar === '>') {
                        // '--->': this '-' with the one before it ends the comment (the linter reports the extra '-')
                    } else if (char === '-' && nextChar === '-') {
                        this.commentCharCount = 2;
                    } else {
                        // '--' without '>' isn't allowed in a comment (the linter reports it): the comment still ends at '-->'
                        this.commentCharCount = 1;
                    }
                }
                break;
            case XMLCharState.lExclam: {
                // a <!DOCTYPE ...> - with its internal subset of declarations, each <!...> - a comment or a CDATA section
                const afterLtExclam = this.exclamPrevChars === '<!';
                this.exclamPrevChars = (this.exclamPrevChars + char).slice(-2);
                this.dtdEvents = [];
                if (!this.dtdQuote && !this.dtdInPi) {
                    this.nextDtdDeclPhase(isCurrentCharNewLine, char);
                }
                if (this.dtdQuote) {
                    // a literal, e.g. an entity's value: no markup within it
                    if (char === this.dtdQuote) {
                        this.dtdQuote = '';
                        this.dtdEvents.push(DtdEvent.LiteralEnd);
                    }
                } else if (this.dtdInPi) {
                    if (char === '>' && this.exclamPrevChars === '?>') {
                        this.dtdInPi = false;
                    }
                } else if (char === '[' && nextChar === 'C' && afterLtExclam) {
                    // assume  <![CDATA[
                    this.cdataCharCount = 0;
                    rc = XMLCharState.lCd;
                } else if (char === '-' && nextChar === '-' && afterLtExclam) {
                    rc = XMLCharState.lComment;
                    this.commentCharCount = 0;
                    if (this.dtdNesting > 0) {
                        // a comment in the internal subset: the DTD goes on after it, and its '<' isn't closed by a '>' here
                        this.dtdNesting--;
                        this.dtdResumeAfterComment = true;
                    }
                } else if (char === '"' || char === "'") {
                    this.dtdQuote = char;
                    this.dtdEvents.push(DtdEvent.LiteralStart);
                } else if (char === '>') {
                    this.dtdNesting--;
                    if (this.dtdNesting < 0) {
                        this.dtdNesting = 0;
                        rc = XMLCharState.rDtd;
                    }
                } else if (char === '<') {
                    if (nextChar === '?') {
                        this.dtdInPi = true;
                    } else {
                        this.dtdNesting++;
                        // a declaration, e.g. <!ENTITY - its keyword next
                        this.dtdDeclPhase = DtdDeclPhase.Keyword;
                        this.dtdDeclKeyword = '';
                    }
                }
                break;
            }
            case XMLCharState.rComment:
                if (this.dtdResumeAfterComment) {
                    // the rest of the DOCTYPE, after a comment in its internal subset
                    this.dtdResumeAfterComment = false;
                    this.exclamPrevChars = '';
                    rc = this.calcNewState(isCurrentCharNewLine, char, nextChar, XMLCharState.lExclam);
                } else {
                    rc = this.testChar(char, nextChar, false);
                }
                break;
            case XMLCharState.lCd:
                switch (this.cdataCharCount) {
                    case 0:
                        // [C  of <![CDATA[ already checked
                    case 2:
                        // DA already checked
                    case 4:
                        // TA already checked
                        this.cdataCharCount++;
                        break;
                    case 1:
                        if (char === 'D' && nextChar === 'A') {
                            this.cdataCharCount++;
                        } else {
                            rc = XMLCharState.init;
                        }
                        break;
                    case 3:
                        if (char === 'T' && nextChar === 'A') {
                            this.cdataCharCount++;
                        } else {
                            rc = XMLCharState.init;
                        }
                        break;
                    case 5:
                        if (char === '[') {
                            this.cdataCharCount = 0;
                            rc = XMLCharState.lCdataEnd;
                        } else {
                            rc = XMLCharState.init;
                        }
                        break;                    
                }
                break;
            case XMLCharState.lCdataEnd:
            case XMLCharState.awaitingRcdata:
                if (char === ']' && nextChar === ']') {
                    this.cdataCharCount = 0;
                    rc = XMLCharState.rCd;
                } else if (char === '{') {
                    if (nextChar === '{') {
                        rc = XMLCharState.escTvtCdata;
                    } else {
                        rc = XMLCharState.tvtCdata;
                    }
                }
                break;
                // otherwise continue awaiting ]]>
            case XMLCharState.rCd:
                if (this.cdataCharCount === 0) {
                    this.cdataCharCount++;
                } else if (char === '>') {
                    this.cdataCharCount = 0;
                    rc = XMLCharState.rCdataEnd;
                } else if (char !== ']') {
                    // ']]' not followed by '>' is CDATA content, e.g. 'a[b[1]] < 2': continue awaiting ']]>'
                    // (a further ']' stays in this state, for ']]]>')
                    this.cdataCharCount = 0;
                    rc = char === '{' ? (nextChar === '{' ? XMLCharState.escTvtCdata : XMLCharState.tvtCdata) : XMLCharState.awaitingRcdata;
                }
                break;
            case XMLCharState.lSt:
                if (char === '>') {
                    // error for: '<>'
                    rc = XMLCharState.rSt;
                } else {
                    // TODO: check first char of element name is oK
                    rc = XMLCharState.lEn;
                }
                break;
            // element name started
            case XMLCharState.lEn:
                if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    rc = XMLCharState.lsElementNameWs;
                } else if (char === '>') {
                    rc = XMLCharState.rStNoAtt;                
                } else if (char === '/' && nextChar === '>') {
                    rc = XMLCharState.rSelfCtNoAtt;
                    this.skipTokenChar = true;
                }
                break;
            // whitespace after element name (or after att-value)
            case XMLCharState.lsElementNameWs:
            case XMLCharState.rSq:
            case XMLCharState.rDq:
            case XMLCharState.wsBeforeAttname:
                if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    if (existing !== XMLCharState.lsElementNameWs)  {
                        rc = XMLCharState.wsBeforeAttname;
                    }
                } else if (char === '>') {
                    rc = XMLCharState.rSt;
                } else if (char === '/' && nextChar === '>') {
                    rc = XMLCharState.rSelfCt;
                    this.skipTokenChar = true;
                } else {
                    rc = XMLCharState.lAn;
                }
                break;
            // attribute name started
            case XMLCharState.lAn:
                if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    rc = XMLCharState.wsAfterAttName;
                } else if (char === '=') {
                    rc = XMLCharState.lStEq;
                } else {
                    const charState = this.testAttNameChar(char, nextChar);
                    if (charState !== XMLCharState.lText) {
                        rc = charState;
                    }
                }
                break;
            // whitespace after attribute name
            case XMLCharState.wsAfterAttName:
                if (char === '=') {
                    rc = XMLCharState.lStEq;
                } else if (!this.isWhitespace(isCurrentCharNewLine, char)) {
                    // TODO: force error - guessing intended end of start tag
                    rc = XMLCharState.syntaxError;
                }
                break;
            // '=' char after attribute name or
            // whitespace after attname and '=' char
            case XMLCharState.lStEq:
            case XMLCharState.lsEqWs:
                if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    rc = XMLCharState.lsEqWs;
                } else if (char === '"') {
                    rc = XMLCharState.lDq;
                } else if (char === '\'') {
                    rc = XMLCharState.lSq;
                } else {
                    rc = XMLCharState.syntaxError;
                }
                break;
            case XMLCharState.lDq:
                if (char === '"') {
                    rc = XMLCharState.rDq;
                } else if (char === '{') {
                    if (nextChar === '{') {
                        rc = XMLCharState.escDqAvt;
                    } else {
                        rc = XMLCharState.dqAvt;
                    }
                } else if (char === '&') {
                    rc = XMLCharState.lEntity;
                    this.entityContext = EntityPosition.attrDq;
                } else {
                    const charState = this.testAttValueChar(char, nextChar);
                    if (charState !== XMLCharState.lText) {
                        rc = charState;
                    }
                }
                break; 
            case XMLCharState.lSq:
                if (char === '\'') {
                    rc = XMLCharState.rSq;
                } else if (char === '{') {
                    if (nextChar === '{') {
                        rc = XMLCharState.escSqAvt;
                    } else {
                        rc = XMLCharState.sqAvt;
                    }
                } else if (char === '&') {
                    rc = XMLCharState.lEntity;
                    this.entityContext = EntityPosition.attrSq;
                } else {
                    const charState = this.testAttValueChar(char, nextChar);
                    if (charState !== XMLCharState.lText) {
                        rc = charState;
                    }
                }
                break; 
            case XMLCharState.escDqAvt:
                rc = XMLCharState.lDq;
                break;
            case XMLCharState.escSqAvt:
                rc = XMLCharState.lSq;
                break;
            case XMLCharState.escTvt:
                rc = XMLCharState.init;
                break;
            case XMLCharState.escTvtCdata:
                rc = XMLCharState.awaitingRcdata;
                break;
            case XMLCharState.lEntity:
                 if (char === ';') {
                    rc = XMLCharState.rEntity;
                } else if (this.isWhitespace(isCurrentCharNewLine, char)) {
                    rc = this.testChar(char, nextChar, false);
                }
                break;
            case XMLCharState.lText:
                rc = this.testChar(char, nextChar, true);
                break;
            default:
                // awaiting a new node
                rc = this.testChar(char, nextChar, false);
        }
        return rc;
    }

    // a '<!' - not within a DOCTYPE
    private startExclam(): XMLCharState {
        this.exclamPrevChars = '<';
        this.dtdQuote = '';
        this.dtdInPi = false;
        this.dtdNesting = 0;
        this.dtdResumeAfterComment = false;
        this.dtdDeclPhase = DtdDeclPhase.Keyword;
        this.dtdDeclKeyword = '';
        this.dtdEvents = [];
        return XMLCharState.lExclam;
    }

    // in a declaration, outside a literal: its keyword, then for an ENTITY, the name it declares - after a '%' for a
    // parameter entity - ending at whitespace, a quote or '>'
    private nextDtdDeclPhase(isCurrentCharNewLine: boolean, char: string) {
        const isWhitespace = this.isWhitespace(isCurrentCharNewLine, char);
        switch (this.dtdDeclPhase) {
            case DtdDeclPhase.Keyword:
                if (char === '!' && this.dtdDeclKeyword === '') {
                    // the '!' of '<!'
                } else if (/[A-Za-z]/.test(char)) {
                    this.dtdDeclKeyword += char;
                } else {
                    this.dtdDeclPhase = isWhitespace && this.dtdDeclKeyword === 'ENTITY' ? DtdDeclPhase.AwaitingEntityName : DtdDeclPhase.None;
                }
                break;
            case DtdDeclPhase.AwaitingEntityName:
                if (isWhitespace || char === '%') {
                    // before the name
                } else if (char === '"' || char === "'" || char === '>' || char === '<') {
                    this.dtdDeclPhase = DtdDeclPhase.None;
                } else {
                    this.dtdDeclPhase = DtdDeclPhase.EntityName;
                    this.dtdEvents.push(DtdEvent.NameStart);
                }
                break;
            case DtdDeclPhase.EntityName:
                if (isWhitespace || char === '"' || char === "'" || char === '>' || char === '<') {
                    this.dtdDeclPhase = DtdDeclPhase.None;
                    this.dtdEvents.push(DtdEvent.NameEnd);
                }
                break;
        }
    }

    private testAttNameChar (char: string, nextChar: string): XMLCharState {
        let rc: XMLCharState;

        switch (char) {
            case '<':
                switch (nextChar) {
                    case '?':
                        rc = XMLCharState.lPi;
                        break;
                    case '!':
                        rc = this.startExclam();
                        break;
                    case '/':
                        rc = XMLCharState.lCt;
                        break;
                    default:
                        rc = XMLCharState.lSt;                 
                }
                break;
            case '{':
                if (nextChar === '{') {
                    rc = XMLCharState.escTvt;
                } else {
                    rc = XMLCharState.tvt;
                }
                break;
            case '&':
                // TODO: check next char is not ';'
                rc = XMLCharState.lEntity;
                this.entityContext = EntityPosition.text;
                break;
            case '/':
            case '>':
                rc = XMLCharState.syntaxError;
                break;
            default:
                rc = XMLCharState.lText;
                break;
        }
        return rc;
    }

    private testAttValueChar (char: string, nextChar: string): XMLCharState {
        let rc: XMLCharState;

        switch (char) {
            case '<':
                switch (nextChar) {
                    case '?':
                        rc = XMLCharState.lPi;
                        break;
                    case '!':
                        rc = this.startExclam();
                        break;
                    case '/':
                        rc = XMLCharState.lCt;
                        break;
                    default:
                        rc = XMLCharState.lSt;                 
                }
                break;
            case '/':                
                rc = nextChar === '>'? XMLCharState.syntaxError: XMLCharState.lText;
                break;
            default:
                rc = XMLCharState.lText;
                break;
        }
        return rc;
    }

    private testChar (char: string, nextChar: string, isText: boolean): XMLCharState {
        let rc: XMLCharState;

        switch (char) {
            case ' ':
            case '\t':
            case '\r':
                if (isText) {
                    rc = XMLCharState.lText;
                } else {
                    rc = XMLCharState.lWs;
                }
                break;
            case '\n':
                rc = XMLCharState.lWs;
                break;
            case '<':
                switch (nextChar) {
                    case '?':
                        rc = XMLCharState.lPi;
                        break;
                    case '!':
                        rc = this.startExclam();
                        break;
                    case '/':
                        rc = XMLCharState.lCt;
                        break;
                    default:
                        rc = XMLCharState.lSt;                 
                }
                break;
            case '{':
                if (nextChar === '{') {
                    rc = XMLCharState.escTvt;
                } else {
                    rc = XMLCharState.tvt;
                }
                break;
            case '&':
                // TODO: check next char is not ';'
                rc = XMLCharState.lEntity;
                this.entityContext = EntityPosition.text;
                break;
            default:
                rc = XMLCharState.lText;
                break;
        }
        return rc;
    }

    // the prefix of the XSLT instructions of a stylesheet module's text (see useRootPrefix): lexed only as far as the name
    // of its outermost element
    // Schematron: the namespace bindings of its sch:ns elements - prefix to URI - wherever they are
    public static schNamespaces(text: string): Map<string, string> {
        const root = parseXml(text);
        const bindings = new Map<string, string>();
        if (!root) {
            return bindings;
        }
        const colon = root.name.indexOf(':');
        const prefix = colon > 0 ? root.name.substring(0, colon + 1) : '';
        const visit = (element: ParsedElement) => element.children.forEach((child) => {
            const nsPrefix = child.name === prefix + 'ns' ? child.attributes.get('prefix')?.trim() : undefined;
            const uri = child.attributes.get('uri')?.trim();
            if (nsPrefix && uri !== undefined) {
                bindings.set(nsPrefix, uri);
            }
            visit(child);
        });
        visit(root);
        return bindings;
    }

    // Schematron: the prefix of its XSLT elements - the one the outermost element binds to the XSLT namespace, else xsl
    public static schXsltPrefix(text: string): string {
        const rootTag = /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*(<[^>]*>)/.exec(text)?.[1] ?? '';
        return /\sxmlns:([\w.-]+)\s*=\s*["']http:\/\/www\.w3\.org\/1999\/XSL\/Transform["']/.exec(rootTag)?.[1] ?? 'xsl';
    }

    public static rootPrefix(xsl: string): string {
        const lexer = new XslLexer({ expressionAtts: [], variableElementNames: [], nativePrefix: 'xsl', tvtAttributes: [], nonNativeAvts: false, docType: DocumentTypes.XSLT });
        lexer.analyse(xsl, false, true);
        return lexer.nativePrefix;
    }

    public analyse(xsl: string, keepNameTests?: boolean, rootOnly = false): BaseToken[] {
        if (this.timerOn) {
            console.time('xslLexer.analyse');
        }
        this.globalInstructionData.length = 0;
        this.globalModeData.length = 0;
        this.isXSLT40 = false;
        this.setNativePrefix(this.languageConfiguration.nativePrefix);
        let rootNamed = false;
        this.embeddedXsltPrefix = this.languageConfiguration.embeddedXslt ? XslLexer.schXsltPrefix(xsl) : '';
        this.tagIsEmbeddedXslt = false;
        this.xproc = this.docType === DocumentTypes.XPROC ? new XProcLexing(xsl) : undefined;
        // XProc: the element of the tag being read, its name, and how the attribute being read is read
        let tagXProc: XProcElement | undefined;
        let tagXProcName = '';
        let xprocAttribute = XProcAttribute.Value;
        // the name of the top-level element the lexer is in, when it's native, e.g. phase in a Schematron schema
        let currentRootChildName = '';
        let contextGlobalStart = 0;
        const rootAttributes = new Map<string, string>();
        this.lineNumber = 0;
        this.lineCharCount = -1;
        this.charCount = -1;
        if (keepNameTests) {
            this.attributeNameTests = [];
            this.elementNameTests = [];
        } else {
            this.attributeNameTests = undefined;
            this.elementNameTests = undefined;
        }
        

        let currentState: XMLCharState = XMLCharState.init;
        let currentChar: string = '';
        let tokenChars: string[] = [];
        let result: BaseToken[] = [];
        let attName: string = '';
        let avtExit = false;
        let keepTokenStart = false;

        let xpLexer: XPathLexer = new XPathLexer();
        xpLexer.elementNameTests = this.elementNameTests;
        xpLexer.attributeNameTests = this.attributeNameTests;

        xpLexer.documentText = xsl;
        xpLexer.documentTokens = result;
        xpLexer.debug = this.debug;
        xpLexer.timerOn = this.timerOn;
        let xslLength = xsl.length;
        let storeToken = false;
        let isNativeElement = false;
        let tagElementName = '';
        let tagGlobalInstructionType = GlobalInstructionType.Unknown;
        let tagInstructionNameAdded = false;
        let tagMatchToken: BaseToken|null = null;
        let contextGlobalInstructionType = GlobalInstructionType.Unknown;
        let isGlobalVersion = false;
        let isXPathAttribute = false;
        let isTypeDeclarationAttribute = false;
        let isExpandTextAttribute = false;
        let isGlobalInstructionName = false;
        let isGlobalInstructionMode = false;
        // [xsl:]default-mode: templates without a mode attribute are in this mode
        let isDefaultModeAttribute = false;
        let isGlobalParameterName = false;
        let isGlobalUsePackageVersion = false;
        let isGlobalInstructionMatch = false;
        let isParamDefaultSelectAttribute = false;

        let expandTextValue: boolean|null = false;
        let xmlElementStack: XmlElement[] = [];
        let tokenStartChar = -1;
        let tokenStartLine = -1;
        let attributeNameTokenAdded = false;
        let collectParamName = false;
        let pendingParamType: string|undefined;
        let currentParamNamePushed = false;
        let isParamRequiredAttribute = false;
        let pendingParamOptional: boolean | undefined;
        let pendingDeclaredType: string | undefined;
        let isUseAccumulatorsAttribute = false;
        let pendingParamSelect: string|undefined;
        let topLevelParamNamePushed = false;
        let xpathEnded = false;
        
        if (this.debug) {
            console.log("xsl:\n" + xsl);
        }

        if (xslLength === 0) {
            return [];
        }

        while (this.charCount < xslLength && !(rootOnly && rootNamed)) {
            this.charCount++;
            this.lineCharCount++;
            let nextState: XMLCharState = XMLCharState.init;
            let nextChar: string = xsl.charAt(this.charCount);
            const isLastChar: boolean = this.charCount === xslLength;
            const resultLengthAtLastChar = isLastChar? result.length: -1;

            if (currentChar) {
                let isCurrentCharNewLIne = currentChar === '\n';

                nextState = this.calcNewState(
                    isCurrentCharNewLIne,
                    currentChar,
                    nextChar,
                    currentState,
                );

                if (currentState === XMLCharState.lExclam && nextState === XMLCharState.lExclam && this.dtdEvents.length > 0) {
                    tokenStartChar = this.addDtdEventTokens(tokenStartChar, result);
                }
                if (nextState === currentState) {
                    if (isCurrentCharNewLIne || isLastChar) {
                        // we must split multi-line tokens:
                        let addToken: XSLTokenLevelState|null = null;
                        switch (nextState) {
                            case XMLCharState.lPiValue:
                                addToken = XSLTokenLevelState.processingInstrValue;
                                break;
                            case XMLCharState.lComment:
                                addToken = XSLTokenLevelState.xmlComment;
                                tokenStartChar = tokenStartChar === 0? tokenStartChar: tokenStartChar - 2;
                                break;
                            case XMLCharState.lDq:
                            case XMLCharState.lSq:
                                addToken = XSLTokenLevelState.attributeValue;
                                break;
                            case XMLCharState.lExclam:
                                // the rest of the line - nothing, after a name or literal that ends it
                                if (tokenStartChar < this.lineCharCount - 1) {
                                    addToken = this.dtdQuote ? XSLTokenLevelState.dtdLiteral : XSLTokenLevelState.dtd;
                                }
                                break;
                        }
                        if (addToken !== null) {
                            this.addNewTokenToResult(tokenStartChar, addToken, result, nextState);
                            tokenStartChar = 0;
                        } else if (isLastChar) {
                            let alreadyDone = result.length > 0 && result[result.length - 1].startCharacter === tokenStartChar;
                            if (!alreadyDone) {
                                this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.xmlText, result, nextState);
                            }
                        }
                    } else if (storeToken) {
                        tokenChars.push(currentChar);
                    }
                } else {
                    if (currentState === XMLCharState.lText) {
                        if (nextState === XMLCharState.escTvt) {
                            this.addCharTokenToResult(tokenStartChar, this.lineCharCount - tokenStartChar, XSLTokenLevelState.xmlText, result, currentState);
                        } else {
                            this.addCharTokenToResult(tokenStartChar, (this.lineCharCount - 1) - tokenStartChar, XSLTokenLevelState.xmlText, result, currentState);
                        }
                    } else if (currentState === XMLCharState.escTvt) {
                        this.addCharTokenToResult(tokenStartChar, 2, XSLTokenLevelState.xmlText, result, currentState);
                    }
                    if (currentState === XMLCharState.lEntity && nextState !== XMLCharState.rEntity) {
                        // recover from syntax error:
                        this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.entityRef, result, nextState);
                        switch (this.entityContext) {
                            case EntityPosition.text:
                                nextState = XMLCharState.init;
                                break;
                            case EntityPosition.attrSq:
                                nextState = XMLCharState.lSq;
                                break;
                            case EntityPosition.attrDq:
                                nextState = XMLCharState.lDq;
                                break;
                        }
                    }
                    switch (nextState) {
                        case XMLCharState.lSt:
                            this.addCharTokenToResult(this.lineCharCount - 1, 1, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            break;
                        case XMLCharState.lCtName:
                        case XMLCharState.lEn:
                            expandTextValue = null;
                            if (tokenChars.length < 5) {
                                tokenChars.push(currentChar);
                                storeToken = true;
                            } else {
                                storeToken = false;
                            }
                            break;
                        case XMLCharState.rStNoAtt:
                            expandTextValue = this.addToElementStack(expandTextValue, xmlElementStack);
                            // cascade, so no-break intentional
                        case XMLCharState.lsElementNameWs:
                        case XMLCharState.rSelfCtNoAtt:
                        case XMLCharState.rCt:
                            let isCloseTag = nextState === XMLCharState.rCt;
                            let isRootChildStartTag = !isCloseTag && xmlElementStack.length === 1;
                            if (!rootNamed && !isCloseTag) {
                                rootNamed = true;
                                this.useRootPrefix(tokenChars.join(''));
                            }
                            // the top-level element the tag is in, e.g. a Schematron phase, for its sch:let
                            const rootChildName = !isCloseTag && xmlElementStack.length === 2 ? currentRootChildName : undefined;
                            let elementProperties = this.getElementProperties(tokenChars, isRootChildStartTag, rootChildName);
                            if (isRootChildStartTag) {
                                currentRootChildName = elementProperties.isNative ? elementProperties.nativeName : '';
                            }
                            if (this.xproc) {
                                // in inline content, an element with XProc's prefix isn't a step or an instruction
                                const top = xmlElementStack.length - 1;
                                tagXProc = isCloseTag ? xmlElementStack[top]?.xproc :
                                    XProcLexing.element(xmlElementStack[nextState === XMLCharState.rStNoAtt ? top - 1 : top]?.xproc, elementProperties.isNative, elementProperties.nativeName);
                                if (tagXProc && tagXProc.role !== 'xproc') {
                                    elementProperties = { isNative: false, instructionType: GlobalInstructionType.Unknown, nativeName: '' };
                                }
                                tagXProcName = elementProperties.isNative ? elementProperties.nativeName : tokenChars.join('').trim();
                                if (nextState === XMLCharState.rStNoAtt) {
                                    xmlElementStack[top].xproc = tagXProc;
                                }
                            }
                            isNativeElement = elementProperties.isNative;
                            this.tagIsEmbeddedXslt = !!elementProperties.isEmbeddedXslt;
                            tagGlobalInstructionType = elementProperties.instructionType;
                            tagElementName = elementProperties.nativeName;
                            if (nextState === XMLCharState.rStNoAtt && xmlElementStack.length > 0) {
                                if (isNativeElement && tagElementName === 'note') {
                                    // <xsl:note> - its content is ignored, so it has no text value templates
                                    xmlElementStack[xmlElementStack.length - 1].expandText = false;
                                    expandTextValue = false;
                                }
                                this.markSchMessage(isNativeElement, tagElementName, xmlElementStack);
                            }
                            tagInstructionNameAdded = false;
                            tagMatchToken = null;
                            collectParamName = false;
                            pendingParamType = undefined;
                            pendingParamOptional = undefined;
                            pendingDeclaredType = undefined;
                            currentParamNamePushed = false;
                            pendingParamSelect = undefined;
                            topLevelParamNamePushed = false;
                            if (xmlElementStack.length === 0 && this.docType === DocumentTypes.XSPEC) {
                                // x:description's stylesheet: the stylesheet under test, whose declarations the tests use
                                tagGlobalInstructionType = isNativeElement && tagElementName === 'description' ? GlobalInstructionType.Import : GlobalInstructionType.Unknown;
                            } else if (xmlElementStack.length === 0 && tokenChars.length > 5) {
                                tagGlobalInstructionType = GlobalInstructionType.RootXSLT;
                            } if (xmlElementStack.length === 1) {
                                contextGlobalInstructionType = tagGlobalInstructionType;
                                // the declarations recorded for this top-level element come after this
                                contextGlobalStart = this.globalInstructionData.length;
                            } else if (xmlElementStack.length === 2 
                                && (contextGlobalInstructionType === GlobalInstructionType.Function || contextGlobalInstructionType === GlobalInstructionType.Template)
                                && isNativeElement && elementProperties.nativeName === 'param') {
                                    collectParamName = true;
                            }

                            if (isCloseTag) {
                                if (xmlElementStack.length > 0) {
                                    xmlElementStack.pop();
                                }
                            }

                            storeToken = false;
                            tokenChars = [];

                            let newTokenType = isNativeElement? XSLTokenLevelState.xslElementName: XSLTokenLevelState.elementName;
                            this.addNewTokenToResult(tokenStartChar, newTokenType, result, nextState);
                            if (nextState !== XMLCharState.lsElementNameWs) {
                                let punctuationLength = nextState === XMLCharState.rCt || nextState === XMLCharState.rStNoAtt? 1: 2;
                                this.addCharTokenToResult(this.lineCharCount - 1, punctuationLength, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            }
                            if (nextState === XMLCharState.rStNoAtt && this.isXPathTextElement(isNativeElement, tagElementName)) {
                                xmlElementStack[xmlElementStack.length - 1].xpathText = true;
                                nextChar = this.analyseXPathText(xpLexer, ExitCondition.LessThan, xsl, result);
                            }
                            break;
                        case XMLCharState.lComment:
                            if (currentState === XMLCharState.lExclam) {
                                // the DOCTYPE before a comment in its internal subset, on the comment's line - at the
                                // comment's first '-', its '<' is two characters back
                                const commentStart = this.lineCharCount - 3;
                                if (commentStart > tokenStartChar) {
                                    this.addCharTokenToResult(tokenStartChar, commentStart - tokenStartChar, XSLTokenLevelState.dtd, result, currentState);
                                }
                            }
                            break;
                        case XMLCharState.rDtd:
                            this.addCharTokenToResult(tokenStartChar, this.lineCharCount - tokenStartChar, XSLTokenLevelState.dtdEnd, result, currentState);
                            break;
                        case XMLCharState.rPiName:
                            this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.processingInstrName, result, nextState);
                            break;
                        case XMLCharState.rPi:
                            this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.processingInstrValue, result, currentState);
                            this.addCharTokenToResult(this.lineCharCount - 1, 2, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            break;
                        case XMLCharState.rPiNameOnly:
                            this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.processingInstrName, result, currentState);
                            this.addCharTokenToResult(this.lineCharCount - 1, 2, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            break;
                        case XMLCharState.rComment:
                            let startChar = tokenStartChar > 0? tokenStartChar -2: 0;
                            this.addNewTokenToResult(startChar, XSLTokenLevelState.xmlComment, result, nextState); 
                            break;
                        case XMLCharState.wsAfterAttName:
                        case XMLCharState.syntaxError:
                            storeToken = false;
                            this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.attributeName, result, nextState);
                            attributeNameTokenAdded = true;
                            break;      
                        case XMLCharState.lAn:
                            tokenChars.push(currentChar);
                            storeToken = true;
                            attributeNameTokenAdded = false;
                            break;
                        case XMLCharState.lStEq:
                            let isXMLNSattribute = false;
                            isTypeDeclarationAttribute = false;
                            isParamDefaultSelectAttribute = false;
                            isGlobalInstructionName = false;
                            isGlobalInstructionMode = false;
                            isGlobalParameterName = false;
                            isParamRequiredAttribute = false;
                            isUseAccumulatorsAttribute = false;
                            isGlobalInstructionMatch = false;
                            isGlobalUsePackageVersion = false;
                            isGlobalVersion = false;
                            attName = tokenChars.join('');
                            isDefaultModeAttribute = isNativeElement ? attName === 'default-mode' : attName === this.nativePrefix + ':default-mode';
                            let attributeNameToken = XSLTokenLevelState.attributeName;
                            if (this.xproc && tagXProc) {
                                xprocAttribute = this.xproc.attribute(tagXProc, tagXProcName, attName, this.nativePrefix, xsl.substring(this.charCount, this.charCount + 200));
                                isDefaultModeAttribute = false;
                                isXPathAttribute = xprocAttribute === XProcAttribute.XPath || xprocAttribute === XProcAttribute.Type;
                                isTypeDeclarationAttribute = xprocAttribute === XProcAttribute.Type;
                                isExpandTextAttribute = xprocAttribute === XProcAttribute.ExpandText;
                                isGlobalInstructionName = xprocAttribute === XProcAttribute.Href;
                                if (xprocAttribute === XProcAttribute.Xmlns) {
                                    isXMLNSattribute = true;
                                    attributeNameToken = XSLTokenLevelState.xmlnsName;
                                }
                            } else if (isNativeElement) {
                                if (attName === 'as') {
                                    isXPathAttribute = true;
                                    isExpandTextAttribute = false;
                                    isTypeDeclarationAttribute = true;
                                } else if (attName === 'saxon:options') {
                                    isXPathAttribute = true;
                                } else if (this.genericTvtAttributes.indexOf(attName) > -1) {
                                    isXPathAttribute = false;
                                    isExpandTextAttribute = true;
                                } else if (attName.startsWith('xmlns')) {
                                    isExpandTextAttribute = false;
                                    isXMLNSattribute = true;
                                    attributeNameToken = XSLTokenLevelState.xmlnsName;
                                } else if (tagGlobalInstructionType === GlobalInstructionType.RootXSLT && attName === 'version') {
                                    isExpandTextAttribute = false;
                                    isGlobalVersion = true;
                                } else if (this.docType === DocumentTypes.XSPEC && tagElementName === 'helper' && attName === 'package-name') {
                                    // XSpec's x:helper for a package: in the test runner, an xsl:use-package - its version
                                    // in package-version, after this
                                    isExpandTextAttribute = false;
                                    tagGlobalInstructionType = GlobalInstructionType.UsePackage;
                                    contextGlobalInstructionType = GlobalInstructionType.UsePackage;
                                    isGlobalInstructionName = true;
                                } else if ((tagGlobalInstructionType === GlobalInstructionType.Include || tagGlobalInstructionType === GlobalInstructionType.Import)
                                     && (this.docType === DocumentTypes.XSPEC ? attName === (tagElementName === 'import' ? 'href' : 'stylesheet') :
                                        attName === 'href' || (this.languageConfiguration.docType === DocumentTypes.DCP && this.languageConfiguration.linkElementAttrNames && attName === this.languageConfiguration?.linkElementAttrNames[1]))) {
                                    isExpandTextAttribute = false;
                                    isGlobalInstructionName = true;
                                } else if (tagGlobalInstructionType !== GlobalInstructionType.Unknown && attName === 'name') {
                                    isExpandTextAttribute = false;
                                    isGlobalInstructionName = true;
                                } else if (attName === 'mode') {
                                    isExpandTextAttribute = false;
                                    isGlobalInstructionMode = true;
                                } else if (tagGlobalInstructionType === GlobalInstructionType.Template && attName === 'match') {
                                    isExpandTextAttribute = false;
                                    isGlobalInstructionMatch = true;
                                    isXPathAttribute = true;
                                } else if (collectParamName && attName === 'name') {
                                    isGlobalParameterName = true;
                                } else if (collectParamName && attName === 'required') {
                                    isExpandTextAttribute = false;
                                    isParamRequiredAttribute = true;
                                } else if (attName === 'use-accumulators') {
                                    isExpandTextAttribute = false;
                                    isUseAccumulatorsAttribute = true;
                                } else if (contextGlobalInstructionType === GlobalInstructionType.UsePackage && attName === 'package-version') {
                                    isExpandTextAttribute = false;
                                    isGlobalUsePackageVersion = true;
                                } else if (tagGlobalInstructionType === GlobalInstructionType.Parameter && attName === 'select') {
                                    isExpandTextAttribute = false;
                                    isParamDefaultSelectAttribute = true;
                                    isXPathAttribute = this.isExpressionAtt(attName, tagElementName);
                                } else {
                                    isExpandTextAttribute = false;
                                    // todo: 'as'
                                    isXPathAttribute = this.isExpressionAtt(attName, tagElementName);
                                }
                            } else {
                                if (this.nativeTvtAttributes.indexOf(attName) > -1) {
                                    isExpandTextAttribute = true;
                                } else if (attName.startsWith('xmlns')) {
                                    isExpandTextAttribute = false;
                                    isXMLNSattribute = true;
                                    attributeNameToken = XSLTokenLevelState.xmlnsName;
                                } else {
                                    isExpandTextAttribute = false;
                                }
                            }
                            if (isNativeElement && this.docType === DocumentTypes.SCH && XslLexer.schAllowExpandText && this.embeddedXsltPrefix &&
                                attName === this.embeddedXsltPrefix + ':expand-text') {
                                // Schematron: xsl:expand-text, with the non-standard extension allowed
                                isExpandTextAttribute = true;
                                isXPathAttribute = false;
                            }
                            if (!attributeNameTokenAdded) {
                                this.addNewTokenToResult(tokenStartChar, attributeNameToken, result, nextState);
                            } else if (isXMLNSattribute) {
                                result[result.length - 1].tokenType = XslLexer.xpathLegendLength + attributeNameToken;
                            }
                            this.addCharTokenToResult(this.lineCharCount - 1, 1, XSLTokenLevelState.attributeEquals, result, nextState);
                            tokenChars = [];
                            storeToken = false;
                            break;
                        case XMLCharState.rSt:
                            if (tagGlobalInstructionType === GlobalInstructionType.Template && !tagInstructionNameAdded && tagMatchToken) {
                                this.globalInstructionData.push({type: GlobalInstructionType.TemplateMatch, name: `${tagMatchToken.value}#${this.globalInstructionData.length}`, token: tagMatchToken, idNumber: 0});
                            }
                            // the content of xsl:note (XSLT 4.0) is ignored, so it has no text value templates
                            expandTextValue = this.addToElementStack(isNativeElement && tagElementName === 'note' ? false : expandTextValue, xmlElementStack);
                            this.markSchMessage(isNativeElement, tagElementName, xmlElementStack);
                            xmlElementStack[xmlElementStack.length - 1].xproc = tagXProc;
                            this.addCharTokenToResult(this.lineCharCount - 1, 1, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            storeToken = false;
                            tokenChars = [];
                            if (this.isXPathTextElement(isNativeElement, tagElementName)) {
                                xmlElementStack[xmlElementStack.length - 1].xpathText = true;
                                nextChar = this.analyseXPathText(xpLexer, ExitCondition.LessThan, xsl, result);
                            }
                            break;
                        case XMLCharState.lCt:
                        case XMLCharState.lPi:
                            this.addCharTokenToResult(this.lineCharCount - 1, 2, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            break;
                        case XMLCharState.rSelfCt:
                            this.addCharTokenToResult(this.lineCharCount - 1, 2, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            break;
                        case XMLCharState.lCt2:
                            break;
                        case XMLCharState.rSq:
                        case XMLCharState.rDq:
                        case XMLCharState.escDqAvt:
                        case XMLCharState.escSqAvt:
                            if (isExpandTextAttribute) {
                                let attValue = tokenChars.join('');
                                expandTextValue = attValue === 'yes' || attValue === 'true' || attValue === '1';
                            }
                            if (xmlElementStack.length === 0 && ModulePrefixes.isBindingAttribute(attName)) {
                                rootAttributes.set(attName, tokenChars.join(''));
                            }
                            if (xpathEnded) {
                                tokenStartChar++;
                                xpathEnded = false;
                            }
                            let newToken = this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.attributeValue, result, nextState);
                            if (isDefaultModeAttribute) {
                                const defaultMode = tokenChars.join('').trim();
                                if (defaultMode !== '' && defaultMode !== '#unnamed') {
                                    XslLexer.tokensInsideToken(newToken, tokenChars.join('')).forEach((modeToken) => this.globalModeData.push({type: GlobalInstructionType.ModeTemplate, name: modeToken.value, token: modeToken, idNumber: 0, isDefaultMode: true}));
                                }
                                isDefaultModeAttribute = false;
                            }
                            if (this.xproc && isGlobalInstructionName && tagElementName === 'import-functions' && !XProcScope.isStylesheet(tokenChars.join(''))) {
                                // XProc: the functions of an XQuery module, which isn't read
                                isGlobalInstructionName = false;
                            }
                            if (isGlobalInstructionName || isGlobalInstructionMode) {
                                let attValue = tokenChars.join('');                               
                                let newTokenCopy = Object.assign({}, newToken);
                                const writtenStart = newToken.startCharacter + newToken.length - (attValue.length + 2);
                                if (attValue.includes('&') && writtenStart >= 0) {
                                    // the token is the part of the value after its last reference: the name's token is the value, in quotes
                                    newTokenCopy.startCharacter = writtenStart;
                                    newTokenCopy.length = attValue.length + 2;
                                }
                                let globalType = tagGlobalInstructionType;
                                let targetGlobal;
                                if (isGlobalInstructionMode) {
                                    globalType = (xmlElementStack.length === 1) ? GlobalInstructionType.ModeTemplate : GlobalInstructionType.Mode;
                                    targetGlobal = this.globalModeData;
                                } else {
                                    targetGlobal = this.globalInstructionData;
                                    tagInstructionNameAdded = true;
                                }
                                if (globalType === GlobalInstructionType.ModeTemplate) {
                                    const modeTokens = XslLexer.tokensInsideToken(newToken, attValue);
                                    modeTokens.forEach((modeToken) => targetGlobal.push({type: globalType, name: modeToken.value, token: modeToken, idNumber: 0}));
                                } else {
                                    const idNumber = globalType === GlobalInstructionType.Variable ? result.length : 0;
                                    const newGlobal: GlobalInstructionData = {type: globalType, name: XslLexer.globalName(globalType, attValue), token: newTokenCopy, idNumber: idNumber};
                                    if (pendingDeclaredType !== undefined) {
                                        newGlobal.declaredType = pendingDeclaredType;
                                        pendingDeclaredType = undefined;
                                    }
                                    if (globalType === GlobalInstructionType.Parameter) {
                                        newGlobal.defaultSelect = pendingParamSelect;
                                        pendingParamSelect = undefined;
                                        topLevelParamNamePushed = true;
                                    }
                                    targetGlobal.push(newGlobal);
                                }
                            } else if (isGlobalParameterName) {
                                let attValue = tokenChars.join('');
                                // a parameter of the enclosing function or template, if it's recorded - not one with a shadow
                                // attribute for its name, e.g. _name="{$n}", whose parameters aren't the previous one's
                                if (this.globalInstructionData.length > contextGlobalStart) {
                                    let gd = this.globalInstructionData[this.globalInstructionData.length - 1];
                                    if (gd.memberNames) {
                                        if (gd.memberNames.indexOf(attValue) > -1) {
                                            newToken['error'] = ErrorType.DuplicateParameterName;
                                            newToken.value = attValue;
                                        }
                                        gd.memberNames.push(attValue);
                                        gd.memberTokens?.push({...newToken});
                                        gd.memberTypes?.push(pendingParamType);
                                    } else {
                                        gd['memberNames'] = [attValue];
                                        gd['memberTokens'] = [{...newToken}];
                                        gd['memberTypes'] = [pendingParamType];
                                    }
                                    XslLexer.pushParamOptional(gd, pendingParamOptional);
                                    pendingParamOptional = undefined;
                                    gd.idNumber++;
                                    pendingParamType = undefined;
                                    currentParamNamePushed = true;
                                }
                            } else if (isParamRequiredAttribute) {
                                const gd = this.globalInstructionData.length > 0 ? this.globalInstructionData[this.globalInstructionData.length - 1] : undefined;
                                pendingParamOptional = XslLexer.recordParamRequired(gd, tokenChars.join(''), currentParamNamePushed);
                                isParamRequiredAttribute = false;
                            } else if (isUseAccumulatorsAttribute) {
                                XslLexer.recordAccumulatorUses(this.globalInstructionData, newToken, tokenChars.join(''));
                                isUseAccumulatorsAttribute = false;
                            } else if (isGlobalUsePackageVersion) {
                                let attValue = tokenChars.join('');
                                if (this.globalInstructionData.length > 0) {
                                    let gd = this.globalInstructionData[this.globalInstructionData.length - 1];
                                    gd['version'] = attValue;
                                }
                            } else if (isGlobalInstructionMatch) {
                                let attValue = tokenChars.join('');
                                tagMatchToken = newToken;
                                tagMatchToken.value = attValue;
                            } else if (isGlobalVersion) {
                                let attValue = tokenChars.join('');
                                this.isXSLT40 = attValue === '4.0';
                                isGlobalVersion = false;
                            }
                            tokenChars = [];
                            storeToken = false;
                            break;
                        case XMLCharState.lSq:
                        case XMLCharState.lDq:
                            if (contextGlobalInstructionType === GlobalInstructionType.Function || contextGlobalInstructionType === GlobalInstructionType.Template || contextGlobalInstructionType === GlobalInstructionType.UsePackage || tagGlobalInstructionType === GlobalInstructionType.RootXSLT ||
                                (xmlElementStack.length === 0 && this.docType === DocumentTypes.XSPEC)) {
                                // e.g. the namespace declarations of the outermost element (see rootAttributes)
                                storeToken = true;
                            }
                            if (isExpandTextAttribute || isGlobalInstructionName || isGlobalInstructionMode || isUseAccumulatorsAttribute || isDefaultModeAttribute) {
                                storeToken = true;
                            } else if (isXPathAttribute) {
                                this.addCharTokenToResult(this.lineCharCount - 1, 1, XSLTokenLevelState.attributeValue, result, nextState);
                                let p: LexPosition = {line: this.lineNumber, startCharacter: this.lineCharCount, documentOffset: this.charCount};
                                const typeAttributeStartOffset = this.charCount;

                                let exit: ExitCondition;
                                if (nextState === XMLCharState.lSq) {
                                    exit = ExitCondition.SingleQuote;
                                } else {
                                    exit = ExitCondition.DoubleQuote;
                                }

                                xpLexer.xmlLessThan = XmlLessThan.Error;
                                xpLexer.analyse('', exit, p, isTypeDeclarationAttribute);
                                xpLexer.xmlLessThan = XmlLessThan.Allowed;
                                this.updateNames(result);
                                if (isTypeDeclarationAttribute) {
                                    // 'as' attribute value - captured as raw text (not parsed) for display, e.g. on hover, on one line
                                    const declaredType = RecordTypes.joinLines(xsl.substring(typeAttributeStartOffset, p.documentOffset - 1).trim());
                                    if (tagGlobalInstructionType === GlobalInstructionType.Function && this.globalInstructionData.length > 0) {
                                        this.globalInstructionData[this.globalInstructionData.length - 1]['returnType'] = declaredType;
                                    } else if (XslLexer.hasDeclaredType(tagGlobalInstructionType)) {
                                        if (tagInstructionNameAdded && this.globalInstructionData.length > 0) {
                                            this.globalInstructionData[this.globalInstructionData.length - 1].declaredType = declaredType;
                                        } else {
                                            pendingDeclaredType = declaredType;
                                        }
                                    } else if (collectParamName && this.globalInstructionData.length > 0) {
                                        if (currentParamNamePushed) {
                                            const gd = this.globalInstructionData[this.globalInstructionData.length - 1];
                                            if (gd.memberTypes && gd.memberTypes.length > 0) {
                                                gd.memberTypes[gd.memberTypes.length - 1] = declaredType;
                                            }
                                        } else {
                                            pendingParamType = declaredType;
                                        }
                                    }
                                } else if (isParamDefaultSelectAttribute) {
                                    // top-level xsl:param's 'select' attribute value - captured as raw text (not evaluated), so it
                                    // can be offered back as a Saxon '?param=<xpath>' command-line override with matching semantics
                                    const declaredSelect = xsl.substring(typeAttributeStartOffset, p.documentOffset - 1).trim();
                                    if (topLevelParamNamePushed && this.globalInstructionData.length > 0) {
                                        const gd = this.globalInstructionData[this.globalInstructionData.length - 1];
                                        if (gd.type === GlobalInstructionType.Parameter) {
                                            gd.defaultSelect = declaredSelect;
                                        }
                                    } else {
                                        pendingParamSelect = declaredSelect;
                                    }
                                }
                                // need to process right double-quote/single-quote
                                this.lineNumber = p.line;
                                let newCharCount = p.documentOffset - 1;
                                if (newCharCount > this.charCount) {
                                    this.charCount = newCharCount;
                                }
                                xpathEnded = true;
                                this.lineCharCount = p.startCharacter;
                                nextChar = xsl.charAt(this.charCount);
                                isXPathAttribute = false;
                            }
                           break;
                        case XMLCharState.sqAvt:
                        case XMLCharState.dqAvt:
                            let exit;
                            if (this.xproc && tagXProc) {
                                // XProc: in inline content, only where value templates are expanded
                                const expand = tagXProc.role !== 'inline' || (expandTextValue ?? (xmlElementStack.length > 0 ? xmlElementStack[xmlElementStack.length - 1].expandText : true));
                                exit = xprocAttribute === XProcAttribute.Avt && expand ? ExitCondition.CurlyBrace : ExitCondition.None;
                            } else if (isNativeElement) {
                                if (this.docType === DocumentTypes.DCP) {
                                    exit = ExitCondition.CurlyBrace;
                                } else if (exit = attName.startsWith('_')) {
                                    exit = ExitCondition.CurlyBrace;
                                } else {
                                    if (tagElementName === 'merge-source' || (attName === 'name' && !XslLexer.avtNameElements.includes(tagElementName))) {
                                        // e.g. xsl:variable's name isn't an AVT, so '{' is part of a name, e.g. the EQName Q{}x
                                        exit = ExitCondition.None;
                                    } else {
                                        exit = this.isAvtAtt(attName)? ExitCondition.CurlyBrace: ExitCondition.None;
                                    }
                                }
                            } else if (this.docType === DocumentTypes.XSPEC) {
                                // XSpec user content, e.g. in x:context: an attribute value template where expand-text applies
                                const expandText = expandTextValue ?? (xmlElementStack.length > 0 ? xmlElementStack[xmlElementStack.length - 1].expandText : false);
                                exit = expandText && !attName.startsWith(this.nativePrefix + ':') ? ExitCondition.CurlyBrace : ExitCondition.None;
                            } else if (this.nonNativeAvts && !attName.startsWith(this.nativePrefix + ':')) {
                                // not an XSLT attribute of a literal result element, e.g. xsl:use-attribute-sets, whose value may
                                // have an EQName, e.g. Q{http://example.com/}set1 - an AVT
                                exit = ExitCondition.CurlyBrace;
                            } else {
                                exit =ExitCondition.None;
                            }

                            if (exit !== ExitCondition.None) {
                                this.addNewTokenToResult(tokenStartChar, XSLTokenLevelState.attributeValue, result, nextState);

                                let p: LexPosition = {line: this.lineNumber, startCharacter: this.lineCharCount, documentOffset: this.charCount};
                                
                                xpLexer.xmlLessThan = XmlLessThan.Error;
                                xpLexer.analyse('', exit, p);
                                xpLexer.xmlLessThan = XmlLessThan.Allowed;
                                this.updateNames(result);

                                // need to process right double-quote
                                this.lineNumber = p.line;
                                let newCharCount = p.documentOffset - 1;
                                if (newCharCount > this.charCount) {
                                    this.charCount = newCharCount;
                                }
                                // fix issue with last char of xpath
                                this.lineCharCount = p.startCharacter;
                                nextChar = xsl.charAt(this.charCount);
                                avtExit = true;
                            } else {
                                keepTokenStart = true;
                                if (storeToken) {
                                    tokenChars.push(currentChar);
                                }
                            }
                            nextState = nextState === XMLCharState.sqAvt? XMLCharState.lSq: XMLCharState.lDq;
                            break;
                        case XMLCharState.tvt:
                            this.addCharTokenToResult(this.lineCharCount - 1, 1, XSLTokenLevelState.xmlText, result, currentState);
                        case XMLCharState.tvtCdata:
                            let useTvt = xmlElementStack.length > 0 &&
                            xmlElementStack[xmlElementStack.length - 1].expandText &&
                            // Schematron: only in a message
                            (this.docType !== DocumentTypes.SCH || !!xmlElementStack[xmlElementStack.length - 1].schMessage) &&
                            // XProc: only in inline content
                            (this.docType !== DocumentTypes.XPROC || xmlElementStack[xmlElementStack.length - 1].xproc?.children === 'inline');

                            if (useTvt) {
                                let p: LexPosition = {line: this.lineNumber, startCharacter: this.lineCharCount, documentOffset: this.charCount};
                                
                                // a '<' ends a text value template in element content, but not in a CDATA section
                                xpLexer.xmlLessThan = nextState === XMLCharState.tvtCdata ? XmlLessThan.Allowed : XmlLessThan.Exit;
                                xpLexer.analyse('', ExitCondition.CurlyBrace, p);
                                xpLexer.xmlLessThan = XmlLessThan.Allowed;
                                this.updateNames(result);
                                // need to process right double-quote
                                this.lineNumber = p.line;
                                let newCharCount = p.documentOffset - 1;
                                if (newCharCount > this.charCount) {
                                    this.charCount = newCharCount;
                                }
                                this.lineCharCount = p.startCharacter;
                                nextChar = xsl.charAt(this.charCount);
                                if (nextState === XMLCharState.tvtCdata) {
                                    nextState = XMLCharState.awaitingRcdata;
                                } else {
                                    nextState = XMLCharState.init;
                                }
                            } else if (nextState === XMLCharState.tvtCdata) {
                                nextState = XMLCharState.awaitingRcdata;
                            }
                            break;
                        case XMLCharState.lEntity:
                            if (this.entityContext !== EntityPosition.text) {
                                if (storeToken) {
                                    // the value is kept as it's written, with its references
                                    tokenChars.push(currentChar);
                                }
                                this.addCharTokenToResult(tokenStartChar, (this.lineCharCount - 1) - tokenStartChar,
                                    XSLTokenLevelState.attributeValue, result, nextState);
                            }
                            break;
                        case XMLCharState.rEntity:
                            if (storeToken && this.entityContext !== EntityPosition.text) {
                                tokenChars.push(currentChar);
                            }
                            this.addCharTokenToResult(tokenStartChar, this.lineCharCount - tokenStartChar,
                                                         XSLTokenLevelState.entityRef, result, nextState);
                            switch (this.entityContext) {
                                case EntityPosition.text:
                                    nextState = XMLCharState.init;
                                    break;
                                case EntityPosition.attrSq:
                                    nextState = XMLCharState.lSq;
                                    avtExit = true;
                                    break;
                                case EntityPosition.attrDq:
                                    nextState = XMLCharState.lDq;
                                    avtExit = true;
                                    break;
                            }
                            break;
                        case XMLCharState.lCdataEnd:
                            this.addCharTokenToResult(tokenStartChar - 2, 9, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            if (xmlElementStack.length > 0 && xmlElementStack[xmlElementStack.length - 1].xpathText) {
                                // entity references are not recognised within CDATA sections
                                const entityRefOn = xpLexer.entityRefOn;
                                xpLexer.entityRefOn = false;
                                nextChar = this.analyseXPathText(xpLexer, ExitCondition.CdataEnd, xsl, result);
                                xpLexer.entityRefOn = entityRefOn;
                                nextState = XMLCharState.awaitingRcdata;
                            }
                            break;
                        case XMLCharState.rCdataEnd:
                            // the ']]' just before this '>' - not tokenStartChar, which is the first of a run such as ']]]>'
                            this.addCharTokenToResult(this.lineCharCount - 3, 3, XSLTokenLevelState.xmlPunctuation, result, nextState);
                            break;

                    }
                    if (keepTokenStart) {
                        // a '{' in an attribute value that isn't an AVT, e.g. the EQName in name="Q{}x", is part of the value
                        keepTokenStart = false;
                    } else {
                        tokenStartChar = this.lineCharCount > 0? this.lineCharCount - 1: 0;
                    }
                    if (avtExit) {
                        avtExit = false;
                        tokenStartChar++;
                    }
                    tokenStartLine = this.lineNumber;
                } // else ends
                if (isCurrentCharNewLIne) {
                    tokenStartChar = 0;
                    tokenStartLine = 0;
                    this.lineNumber++;
                    this.lineCharCount = 0;
                } 
                currentState = nextState;
            } 
            currentChar = nextChar;

            if (isLastChar && resultLengthAtLastChar === result.length && !(nextState === XMLCharState.lWs || nextState === XMLCharState.lsEqWs)) {
                let alreadyDone = result.length > 0 && result[result.length - 1].startCharacter === tokenStartChar;
                if (!alreadyDone) {
                    this.addCharTokenToResult(tokenStartChar, this.lineCharCount - tokenStartChar, XSLTokenLevelState.xmlText, result, currentState);                        
                }
            }
        } 
        if (this.timerOn) {
            console.timeEnd('xslLexer.analyse');
        }
        this.globalInstructionData = StaticHrefs.withDeclarations(this.globalInstructionData, xsl).concat(this.globalModeData);
        this.prefixBindings = ModulePrefixes.fromRootAttributes(rootAttributes);
        if (this.docType === DocumentTypes.SCH) {
            // Schematron: the prefixes of its XPath are those of sch:ns, e.g. for an included module's function f:lib
            const bindings = this.prefixBindings;
            XslLexer.schNamespaces(xsl).forEach((uri, prefix) => bindings.set(prefix, uri));
        }
        if (this.xproc && !this.xproc.isVersion1) {
            this.globalInstructionData.push(...XProcScope.stepFunctions(xsl));
        }
        ModulePrefixes.resolve(this.globalInstructionData, this.prefixBindings);
        return result;
    }

    private isXPathTextElement(isNativeElement: boolean, nativeName: string) {
        return isNativeElement && nativeName === 'select' && (this.docType === DocumentTypes.XSLT || this.docType === DocumentTypes.XSLT40);
    }

    // lex text node (or CDATA section) content as XPath, starting at the current char, and return the new nextChar
    private analyseXPathText(xpLexer: XPathLexer, exit: ExitCondition, xsl: string, result: BaseToken[]) {
        let p: LexPosition = {line: this.lineNumber, startCharacter: this.lineCharCount, documentOffset: this.charCount};
        xpLexer.analyse('', exit, p);
        this.updateNames(result);
        this.lineNumber = p.line;
        let newCharCount = p.documentOffset - 1;
        if (newCharCount > this.charCount) {
            this.charCount = newCharCount;
        }
        this.lineCharCount = p.startCharacter;
        return xsl.charAt(this.charCount);
    }

    private updateNames(result: BaseToken[]) {
        if (this.elementNameTests && this.attributeNameTests && result.length > 0) {
            let prevToken = result[result.length - 1];
            if (prevToken.tokenType === TokenLevelState.nodeNameTest) {
                if (this.elementNameTests.indexOf(prevToken.value) < 0) {
                    this.elementNameTests.push(prevToken.value);
                }
            } else if (prevToken.tokenType === TokenLevelState.attributeNameTest) {
                if (this.attributeNameTests.indexOf(prevToken.value) < 0) {
                    this.attributeNameTests.push(prevToken.value);
                }
            }
        }
    }

    // the name of a global instruction from its attribute value, as it's written: an href, of an xsl:import or
    // xsl:include, or a package name, with its references decoded, e.g. a&amp;b.xsl is a&b.xsl
    public static globalName(type: GlobalInstructionType, attValue: string) {
        const isHref = type === GlobalInstructionType.Import || type === GlobalInstructionType.Include || type === GlobalInstructionType.UsePackage;
        // a name may have whitespace around it, e.g. name=" t ", as Saxon allows
        return isHref ? HrefPaths.fromAttribute(attValue) : attValue.trim();
    }

    public static tokensInsideToken(token: BaseToken, attValue: string) {

        const tokenValues = attValue.match(this.splitModesregexp);
        if (!tokenValues) {
            return [];
        }
        const result: BaseToken[] = [];
        const tokenType = -1; // not a standard token

        // attValue startwith a " character so offset by one:
        let partPosition = token.startCharacter + 1;
        tokenValues.forEach((value) => {
            // each part is either a name or a whitespace run, eg: " mode1 mode2" => [" ", "mode1", " ", "mode2"]
            const isWhitespace = /^\s/.test(value);
            const valueLength = value.length;
            if (!isWhitespace) {
                let tkn: BaseToken = {
                    line: token.line,
                    length: valueLength,
                    startCharacter: partPosition,
                    value: value,
                    tokenType: tokenType
                };
                result.push(tkn);
            }
            partPosition += valueLength;
        });
        return result;
    }

    private addNewTokenToResult(tokenStartChar: number, newTokenType: XSLTokenLevelState, result: BaseToken[], charLevelState: XMLCharState): BaseToken {
        let tokenLength = (this.lineCharCount - 1) - tokenStartChar;
        let localTokenStartChar = tokenStartChar;
        if (newTokenType === XSLTokenLevelState.xmlComment || newTokenType === XSLTokenLevelState.attributeValue) {
            tokenLength++;
        }
        let tkn: BaseToken = {
            line: this.lineNumber,
            length: tokenLength,
            startCharacter: localTokenStartChar,
            value: '',
            tokenType: newTokenType + XslLexer.xpathLegendLength
        };
        if (this.provideCharLevelState) {
            tkn['charType'] = charLevelState;
        }
        result.push(tkn);
        return tkn;
    }

    // in a DOCTYPE, at the current character: the tokens up to where an entity name or a literal starts or ends - and
    // where the next token starts
    private addDtdEventTokens(tokenStartChar: number, result: BaseToken[]): number {
        const at = this.lineCharCount - 1;
        for (const event of this.dtdEvents) {
            const end = event === DtdEvent.LiteralEnd ? at + 1 : at;
            const tokenType = event === DtdEvent.NameEnd ? XSLTokenLevelState.dtdEntityName :
                event === DtdEvent.LiteralEnd ? XSLTokenLevelState.dtdLiteral : XSLTokenLevelState.dtd;
            if (end > tokenStartChar) {
                this.addCharTokenToResult(tokenStartChar, end - tokenStartChar, tokenType, result, XMLCharState.lExclam);
            }
            tokenStartChar = end;
        }
        this.dtdEvents = [];
        return tokenStartChar;
    }

    private addCharTokenToResult(tokenStartChar: number, tokenLength: number, newTokenType: XSLTokenLevelState, result: BaseToken[], charLevelState: XMLCharState) {

        let tkn: BaseToken = {
            line: this.lineNumber,
            length: tokenLength,
            startCharacter: tokenStartChar,
            value: '',
            tokenType: newTokenType + XslLexer.xpathLegendLength
        };
        if (this.provideCharLevelState) {
            tkn['charType'] = charLevelState;
        }
        result.push(tkn);
    }

    // Schematron: the element just added to the stack - whether its text is a message, where text value templates apply
    private markSchMessage(isNative: boolean, nativeName: string, xmlElementStack: XmlElement[]) {
        if (this.docType !== DocumentTypes.SCH || xmlElementStack.length === 0) {
            return;
        }
        const element = xmlElementStack[xmlElementStack.length - 1];
        const parent = xmlElementStack.length > 1 ? xmlElementStack[xmlElementStack.length - 2] : undefined;
        element.schMessage = isNative && (XslLexer.schMessages.includes(nativeName) || (!!parent?.inSchMessage && XslLexer.schInMessages.includes(nativeName)));
        element.inSchMessage = element.schMessage || !!parent?.inSchMessage;
    }

    private addToElementStack(expandTextValue: boolean | null, xmlElementStack: XmlElement[]) {
        if (expandTextValue === null) {
            if (xmlElementStack.length > 0) {
                expandTextValue = xmlElementStack[xmlElementStack.length - 1].expandText;
            }
            else {
                // XProc: value templates are expanded in inline content unless they're turned off
                expandTextValue = !!this.xproc && !this.xproc.isVersion1;
            }
        }
        xmlElementStack.push({ "expandText": expandTextValue });
        return expandTextValue;
    }

    protected getElementProperties(tokenChars: string[], isRootChild: boolean, rootChildName?: string): ElementProperties {
        let elementName= tokenChars.join('');
        let isNative = (this.nativePrefixLength === 0 && elementName.indexOf(':') === -1) || (tokenChars.length > this.nativePrefixLength && elementName.startsWith(this.nativePrefix + ':'));
        let instructionType = GlobalInstructionType.Unknown;
        let nativeName = '';

        if (this.embeddedXsltPrefix && elementName.startsWith(this.embeddedXsltPrefix + ':')) {
            // an XSLT element within a Schematron schema - its top-level declarations those SchXslt2 copies into its
            // validation stylesheet: it ignores any other, e.g. xsl:param or xsl:template
            nativeName = elementName.substring(this.embeddedXsltPrefix.length + 1);
            if (isRootChild) {
                const declarations: { [name: string]: GlobalInstructionType } = {
                    'function': GlobalInstructionType.Function, 'key': GlobalInstructionType.Key, 'include': GlobalInstructionType.Include,
                    'import': GlobalInstructionType.Import, 'accumulator': GlobalInstructionType.Accumulator, 'use-package': GlobalInstructionType.UsePackage
                };
                instructionType = declarations[nativeName] ?? GlobalInstructionType.Unknown;
            }
            return { isNative: true, instructionType, nativeName, isEmbeddedXslt: true };
        } else if (this.languageConfiguration.docType === DocumentTypes.DCP) {
            // no namespace: e.g. for imageXpath's literalValue, which is XPath (see isExpressionAtt)
            nativeName = elementName;
            if (this.languageConfiguration.variableElementNames && this.languageConfiguration.variableElementNames.indexOf(elementName) !== -1) {
                instructionType = GlobalInstructionType.Variable;
            }
            if (instructionType === GlobalInstructionType.Unknown && this.languageConfiguration.linkElementAttrNames && this.languageConfiguration.linkElementAttrNames[0] === elementName) {
                instructionType = GlobalInstructionType.Import;
            }
        } else if (isNative && this.languageConfiguration.docType === DocumentTypes.SCH) {
            // Schematron: not XSLT's declarations - e.g. sch:include is replaced by a Schematron element, not imported. Its
            // global variables are those SchXslt2 makes global: the schema's sch:param and sch:let, and a phase's sch:let.
            // A pattern's or rule's sch:let is in scope in the pattern or rule, as a local variable is
            nativeName = elementName.substring(this.nativePrefixLength);
            if (isRootChild && nativeName === 'param') {
                instructionType = GlobalInstructionType.Parameter;
            } else if ((isRootChild || rootChildName === 'phase') && nativeName === 'let') {
                instructionType = GlobalInstructionType.Variable;
            }
        } else if (isNative && this.languageConfiguration.docType === DocumentTypes.XPROC) {
            // XProc: a nested p:declare-step may import too. Its options and variables have local scope (see XProcScope)
            nativeName = elementName.substring(this.nativePrefixLength);
            instructionType = nativeName === 'import' ? GlobalInstructionType.Include : nativeName === 'import-functions' ? GlobalInstructionType.Import : GlobalInstructionType.Unknown;
        } else if (isNative && this.languageConfiguration.docType === DocumentTypes.XSPEC) {
            nativeName = elementName.substring(this.nativePrefixLength);
            if (isRootChild) {
                // global variables and parameters, helper stylesheets, and other XSpec files - whose global variables and
                // parameters are in scope (see GlobalsProvider)
                instructionType = nativeName === 'variable' ? GlobalInstructionType.Variable : nativeName === 'param' ? GlobalInstructionType.Parameter :
                    nativeName === 'helper' ? GlobalInstructionType.Import : nativeName === 'import' ? GlobalInstructionType.Include : GlobalInstructionType.Unknown;
            }
        } else if (isNative) {
            nativeName = elementName.substring(this.nativePrefixLength);
            if (isRootChild) {
                switch (nativeName) {
                    case 'variable':
                        instructionType = GlobalInstructionType.Variable;
                        break;
                    case 'param':
                        instructionType = GlobalInstructionType.Parameter;
                        break;
                    case 'function':
                        instructionType = GlobalInstructionType.Function;
                        break;
                    case 'template':
                        instructionType = GlobalInstructionType.Template;
                        break;
                    case 'key':
                        instructionType = GlobalInstructionType.Key;
                        break;
                    case 'import':
                        instructionType = GlobalInstructionType.Import;
                        break;
                    case 'include':
                        instructionType = GlobalInstructionType.Include;
                        break;
                    case 'accumulator':
                        instructionType = GlobalInstructionType.Accumulator;
                        break;
                    case 'mode':
                        instructionType = GlobalInstructionType.ModeInstruction;
                        break;
                    case 'attribute-set':
                        instructionType = GlobalInstructionType.AttributeSet;
                        break;
                    case 'character-map':
                        instructionType = GlobalInstructionType.CharacterMap;
                        break;
                    case 'use-package':
                        instructionType = GlobalInstructionType.UsePackage;
                        break;
                    case 'item-type':
                        instructionType = GlobalInstructionType.ItemType;
                        break;
                }
            }
        }
        return {isNative: isNative, instructionType: instructionType, nativeName: nativeName};
    }
// class ends
}


export interface ElementProperties {
    isNative: boolean;
    instructionType: GlobalInstructionType;
    nativeName: string;
    // an XSLT element within another language, e.g. a Schematron schema's xsl:function
    isEmbeddedXslt?: boolean;
}

export enum GlobalInstructionType {
    Variable,
    Parameter,
    Function,
    Mode,
    ModeInstruction,
    ModeTemplate,
    Accumulator,
    AttributeSet,
    Key,
    Template,
    TemplateMatch,
    Include,
    Import,
    UsePackage,
    RootXMLNS,
    RootXSLT,
    Unknown,
    ItemType,
    // not a declaration: an accumulator name listed in a use-accumulators attribute, e.g. on xsl:mode
    AccumulatorUse,
    CharacterMap,
    // not declarations: an xsl:expose, in XslLexerLight.exposes, and an xsl:accept, in its xsl:use-package's accepts
    Expose,
    Accept
}



export interface InnerLexerResult {
    charCount: number;
    lineNumber: number;
    tokens: BaseToken[];       
}
