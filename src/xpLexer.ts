/**
 *  Copyright (c) 2025 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd. - XPath/XSLT Lexer/Syntax Highlighter
 */

import { Debug } from "./diagnostics";
import { timeStamp } from "console";
import { FunctionData } from "./functionData";
import { isMainThread } from "worker_threads";

export enum CharLevelState {
    init,// 0 initial state
    lB,  // 1 left bracket
    rB,  // 2 right bracket
    lC,  // 3 left comment
    rC,  // 4 right comment
    lSq, // 5 left single quote
    rSq, // 6 right single quote
    lDq, // 7 left double quote
    rDq, // 8 right double quote
    lBr, // 8 left brace
    rBr, // 10 right brace
    lPr, // 11 left predicate
    rPr, // 12 right predicate
    lWs,  // 13 whitspace char start
    escSq,  // 14 escaped single quote
    escDq,   // 15 escaped double quote
    sep,    // 16 separator
    lUri,    // 17 left braced URI literal
    rUri,   // 18 right braced URI literal
    lNl,    // 20 left numeric literal
    rNl,    // 21 right numeric literal
    dSep,    // 22 first char of double char separator
    lVar,    // 23 variable start: $var
    exp,     // 24 exponent in numeric literal - allow + or - or digit after it
    lName,   // 25 node-name, function-name or operator like 'is' etc
    lAttr,   // 26 attribute-name
    dSep2,   // 27 2nd char of double char separator
    lEnt,    // 28 left entity ref
    rEnt,    // 29 right entity ref
    lSqEnt,  // 30 left single quote entity
    rSqEnt,  // 31
    lDqEnt,  // 33
    rDqEnt,  // 34
    lLiteralSqEnt,
    rLiteralSqEnt,
    lLiteralDqEnt,
    rLiteralDqEnt,
    dot,
    // string template (back-tick) fixed parts - also used as token charTypes:
    lBt,    // opening part: from '`' to the first '{'
    mBt,    // middle part: from '}' to '{'
    rBt,    // closing part: from '}' to '`' (also the char state for the closing '`')
    sBt,    // whole template without variable parts: from '`' to '`'
    escBt,  // escape within a fixed part: '``', '{{' or '}}'
    // triple char separator (the mapping arrow '=!>') - the token charType is dSep:
    tSep,   // 1st char of triple char separator
    tSep2   // 2nd char of triple char separator (3rd char uses dSep2)
}

/*
    Enum for Token Types.
    Note that these names correspond either directly
    to Semantic Token types or they are mapped to
    Semantic Tokens types via semanticTokenStyleDefaults
    property in package.json
*/
export enum TokenLevelState {
    attributeNameTest,    // struct
    comment,
    number,
    Unset,       // macro
    operator,
    variable,   // (xsl)
    Whitespace, // not used
    string,
    uriLiteral, // constant
    nodeType,   // parameter      
    simpleType, // parameterType
    axisName,       // label
    nodeNameTest,        // (xsl) class
    functionNameTest,
    complexExpression, // (xsl) keyword
    function,
    entityRef, // same name as xslLexer entity reference
    anonymousFunction,
    mapKey,
    mapNameLookup,
}

enum PrologState {
    Start,
    Declare,
    Namespace,
    Prefix,
    Equals,
    Default,
    DefaultElement,
    DefaultNamespace,
    Uri,
    Done
}

export enum ExitCondition {
    None,
    SingleQuote,
    DoubleQuote,
    CurlyBrace,
    // text node content: exit on a lexical '<' (a character reference such as '&lt;' does not qualify)
    LessThan,
    // CDATA section content: exit on ']]>'
    CdataEnd
}

// how a lexical '<' is treated in XPath embedded within XML - standalone XPath allows it as an operator
export enum XmlLessThan {
    Allowed,
    // an attribute value: '<' makes the XML not well-formed, it must be written as '&lt;'
    Error,
    // element content: '<' starts a tag, ending the XPath, e.g. an unterminated text value template
    Exit
}

export interface LexPosition {
    line: number;
    startCharacter: number;
    documentOffset: number;
}

export type TokenTypeStrings = keyof typeof TokenLevelState;

export enum ModifierState {
    UnusedVar = 0,     // declaration
    UnresolvedRef = 1, // documentation
}

export class Data {
    // the operators < and > written as numeric character references, e.g. 1&#60;2 - typed text that triggers completion
    public static numericLtGt = ['&#60;', '&#x3C;', '&#x3c;', '&#62;', '&#x3E;', '&#x3e;'];
    // ';' ends an XPath 4.0 namespace declaration, e.g. declare namespace p = 'uri'; - '×' and '÷' are XPath 4.0's
    // multiplication and division operators
    public static separators = ['!', '*', '+', ',', '-', '.', '/', ':', '<', '=', '>', '?', '|', '%', ';', '×', '÷'];
    public static completionTriggers = ['"', '!', '*', '+', ',', '/', '=', '|', '(', '[', '{'];
    public static estimatorSeparators = Data.separators.concat(['(',')','[',']','{', '}','\'', '"']);
    public static readonly fnTypes = ['map', 'array', 'function', 'record'];

    public static doubleSeps = ['!=', '*:', '..', '//', '::', ':=', '->', '<<', '<=', '=>', '>=', '>>', '||', '!!', '??'];
    // the mapping arrow, and XPath 4.0's method call, e.g. $r =?> area()
    public static tripleSeps = ['=!>', '=?>'];
    public static anySeps = ['=', ':', '.', '/', '=', '<', '>', '|', '!', '*', '+', ',', '-', '.', '?', '['];
    // XPath 4.0 node comparisons, as well as 'is', '<<' and '>>' - operators after an operand
    public static nodeComparisons40 = ["is-not", "precedes", "follows", "precedes-or-is", "follows-or-is"];

    public static triggerWords = ["and", "andAlso", "array", "as", "div",
        "else", "eq", "except",
        "ge", "gt", "idiv", "if", "in", "intersect", "is", "le",
        "lt", "mod", "ne", "of", "or", "orElse", "otherwise", "return", "satisfies",
        "then", "to", "union", "&lt;", "&gt;", ...Data.numericLtGt].concat(Data.nodeComparisons40);


    // axes added in XPath 4.0:
    public static axes40 = ["following-or-self", "following-sibling-or-self", "preceding-or-self", "preceding-sibling-or-self"];

    public static axes = ["ancestor", "ancestor-or-self", "attribute", "child", "descendant", "descendant-or-self",
        "following", "following-sibling", "namespace", "parent", "preceding", "preceding-sibling", "self"].concat(Data.axes40);

    // axes for completions
    public static cAxes = ["ancestor", "ancestor-or-self", "descendant", "descendant-or-self",
        "following", "following-sibling", "parent", "preceding", "preceding-sibling", "self"];
    public static cAxes40 = Data.cAxes.concat(Data.axes40).sort();

    // 'jnode' is an XPath 4.0 item type, e.g. jnode(), jnode(name)
    public static nodeTypes = ["jnode", "attribute",
        "comment", "document-node", "element", "empty-sequence", "item", "namespace-node", "node",
        "processing-instruction",
        "schema-attribute", "schema-element", "text"];

    public static nodeTypesBrackets = Data.nodeTypes.map(t => t + '()');

    public static cNodeTypes = ["attribute", "comment", "element", "item", "namespace-node", "node",
        "processing-instruction", "text"];

    // note: 'otherwise' is a Saxon extension operator:
    public static keywords = ["and", "andAlso", "array", "as", "div",
        "else", "eq", "except",
        "function", "ge", "gt", "idiv", "if", "in", "intersect", "is", "le",
        "lt", "map", "mod", "ne", "of", "or", "orElse", "otherwise", "return", "satisfies",
        "then", "to", "treat", "union"].concat(Data.nodeComparisons40);

    // note: 'member' is a proposed Saxon extension: for member $a in array-expression:
    // 'key' and 'value' are for XPath 4.0 map bindings: for key $k value $v in map-expression
    // 'at' is for a positional variable, e.g. for $x at $i in $seq
    public static rangeVars = ["every", "for", "let", "member", "some", "return", "key", "value", "at"];
    public static firstParts = ["cast", "castable", "instance", "treat"];
    public static secondParts = ["as", "of"];

    public static nonFunctionConditional = ["if", "then", "else"];
    // 'type', 'union' and 'tuple' are obsolete Saxon extensions (dropped in Saxon 13) - recognised so they can be reported
    public static nonFunctionTypes = ["atomic", "type", "map", "array", "function", "enum", "union", "record", "tuple"];
    public static nonFunctionTypesBrackets = ["map", "array", "function"].map(t => t + '(*)');

    public static setAsOperatorIfKeyword(token: Token) {
        if (token.value === 'return' || token.value === 'satisfies' || token.value === 'in' ||
            Data.nonFunctionConditional.indexOf(token.value) > -1) {
            token.tokenType = TokenLevelState.complexExpression;
        } else if (Data.keywords.indexOf(token.value) > -1) {
            token.tokenType = TokenLevelState.operator;
        } else {
            // token['error'] = ErrorType.XPathKeyword;
        }
    }

    public static isPart2andMatchesPart1(part1Token: Token, part2Token: Token): [boolean, boolean] {
        let p1 = part1Token.value;
        let p2 = part2Token.value;
        let isPart2: boolean;
        let matchesPart1: boolean;

        switch (p2) {
            case "else":
                isPart2 = true;
                matchesPart1 = p1 === 'then';
                break;
            case ",":
                matchesPart1 = p1 === 'in' || p1 === ':=';
                // 'then' added here as it must not appear in an if expr:
                isPart2 = p1 === 'then', p1 === 'in' || p1 === ':=';
                break;
            default:
                isPart2 = false;
                matchesPart1 = false;
                break;
        }
        return [isPart2, matchesPart1];
    }
}

export class XPathLexer {

    public debug: boolean = false;
    public timerOn: boolean = false;
    public entityRefOn: boolean = true;
    // the characters of a reference that may end a string literal started with one, e.g. '&#3' of &#39;
    private closingReference = '';

    // the quote of a reference to one in an attribute value - '"' for &quot;, &#34; or &#x22;, and "'" for &apos;, &#39;
    // or &#x27;, with any leading zeros - undefined for another reference - XML only allows a lower-case 'x'
    public static quoteReference(reference: string): string | undefined {
        if (reference === '&quot;') {
            return '"';
        } else if (reference === '&apos;') {
            return '\'';
        }
        const numeric = /^&#(?:x([0-9a-fA-F]+)|([0-9]+));$/.exec(reference);
        const code = numeric ? (numeric[1] !== undefined ? parseInt(numeric[1], 16) : parseInt(numeric[2], 10)) : undefined;
        return code === 34 ? '"' : code === 39 ? '\'' : undefined;
    }

    // a character reference to whitespace - a space, tab, newline or carriage return, e.g. &#xA; or &#10; - which, as the
    // XML parser replaces it, is whitespace in the XPath expression
    public static isWhitespaceReference(reference: string): boolean {
        const numeric = /^&#(?:x([0-9a-fA-F]+)|([0-9]+));$/.exec(reference);
        const code = numeric ? (numeric[1] !== undefined ? parseInt(numeric[1], 16) : parseInt(numeric[2], 10)) : undefined;
        return code === 9 || code === 10 || code === 13 || code === 32;
    }

    // the text so far of a reference may be the start of one to the quote
    private static isQuoteReferencePrefix(text: string, quote: string): boolean {
        if ((quote === '"' ? '&quot;' : '&apos;').startsWith(text)) {
            return true;
        }
        const numeric = /^&#(?:(x)0*([0-9a-fA-F]*)|0*([0-9]*))$/.exec(text);
        if (!numeric) {
            return false;
        }
        const digits = numeric[1] !== undefined ? numeric[2].toLowerCase() : numeric[3];
        return (numeric[1] !== undefined ? (quote === '"' ? '22' : '27') : (quote === '"' ? '34' : '39')).startsWith(digits);
    }

    // the quote of a reference to one at the start, or at the end, of a token's text, e.g. &quot;a&quot;
    public static startQuoteReference(text: string): string | undefined {
        const reference = /^&(?:quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/.exec(text);
        return reference ? XPathLexer.quoteReference(reference[0]) : undefined;
    }

    public static endQuoteReference(text: string): string | undefined {
        const reference = /&(?:quot|apos|#x[0-9a-fA-F]+|#[0-9]+);$/.exec(text);
        return reference ? XPathLexer.quoteReference(reference[0]) : undefined;
    }
    public documentText: string = '';
    public documentTokens: BaseToken[] = [];
    // set by the XSLT lexer for XPath within XML
    public xmlLessThan = XmlLessThan.Allowed;
    public attributeNameTests: string[] | undefined;
    public elementNameTests: string[] | undefined;
    private latestRealToken: Token | null = null;
    // XPath 4.0 namespace declarations at the start of an expression, e.g. declare namespace p = 'uri';
    private prologState = PrologState.Start;
    private lineNumber: number = 0;
    private wsCharNumber: number = 0;
    private tokenCharNumber: number = 0;
    private wsNewLine = false;
    private deferWsNewLine = false;

    public reset() {
        this.documentText = '';
        this.documentTokens = [];
        this.attributeNameTests = undefined;
        this.elementNameTests = undefined;
        this.latestRealToken = null;
        this.lineNumber = 0;
        this.wsCharNumber = 0;
        this.tokenCharNumber = 0;
        this.wsNewLine = false;
        this.deferWsNewLine = false;
    }

    public static getTextmateTypeLegend(): string[] {
        let textmateTypes: string[] = [];
        let keyCount: number = Object.keys(TokenLevelState).length / 2;
        for (let i = 0; i < keyCount; i++) {
            textmateTypes.push(TokenLevelState[i]);
        }
        return textmateTypes;
    }

    // '<' or '>' as a character reference: &lt; &gt; &#60; &#62; &#x3C; &#x3E;
    private static readonly ltGtReference = /&(?:(lt|gt)|#0*(60|62)|#x0*(3[cCeE]));/y;
    // the operators that contain '<' or '>', longest first
    private static readonly ltGtOperators = ['=!>', '=?>', '=>', '->', '<=', '>=', '<<', '>>', '<', '>'];

    /**
     * An operator at the index containing '<' or '>' written as a character reference, e.g. =&gt; &lt;= or &#62;:
     * the operator and the length of its text - a raw '<' doesn't qualify, as it isn't allowed in an attribute and
     * ends XPath in text
     */
    public static referenceOperatorAt(xpath: string, index: number): { value: string, length: number } | null {
        let chars = '';
        let length = 0;
        let hasReference = false;
        const lengths: number[] = [];
        while (chars.length < 3) {
            const at = index + length;
            const char = xpath.charAt(at);
            if (char === '&') {
                XPathLexer.ltGtReference.lastIndex = at;
                const match = XPathLexer.ltGtReference.exec(xpath);
                if (!match) {
                    break;
                }
                const isLt = match[1] === 'lt' || match[2] === '60' || (match[3] !== undefined && match[3].toLowerCase() === '3c');
                chars += isLt ? '<' : '>';
                length += match[0].length;
                hasReference = true;
            } else if (char === '=' || char === '!' || char === '?' || char === '-' || char === '>') {
                chars += char;
                length++;
            } else {
                break;
            }
            lengths.push(length);
        }
        if (!hasReference) {
            return null;
        }
        const operator = XPathLexer.ltGtOperators.find((op) => chars.startsWith(op));
        if (!operator) {
            return null;
        }
        const operatorLength = lengths[operator.length - 1];
        // the operator itself must include a reference, e.g. not '=' in =&lt;
        return xpath.substring(index, index + operatorLength).includes('&') ? { value: operator, length: operatorLength } : null;
    }

    // whether the char can start an operator, given the state of the char before it: not within a string literal, a
    // comment, a string template's fixed part, a braced URI or an entity reference, nor the 2nd or 3rd char of a
    // separator - and '-' in a name is part of it, e.g. $a-&gt; is $a- then &gt;, as with $a->
    private static canStartReferenceOperator(state: CharLevelState, char: string, inVarUri: boolean): boolean {
        if (inVarUri) {
            return false;
        }
        switch (state) {
            case CharLevelState.lC:
            case CharLevelState.lSq:
            case CharLevelState.lDq:
            case CharLevelState.escSq:
            case CharLevelState.escDq:
            case CharLevelState.lSqEnt:
            case CharLevelState.rSqEnt:
            case CharLevelState.lDqEnt:
            case CharLevelState.rDqEnt:
            case CharLevelState.lLiteralSqEnt:
            case CharLevelState.rLiteralSqEnt:
            case CharLevelState.lLiteralDqEnt:
            case CharLevelState.rLiteralDqEnt:
            case CharLevelState.lBt:
            case CharLevelState.mBt:
            case CharLevelState.escBt:
            case CharLevelState.lUri:
            case CharLevelState.lEnt:
            case CharLevelState.dSep:
            case CharLevelState.tSep:
            case CharLevelState.tSep2:
                return false;
            case CharLevelState.lName:
            case CharLevelState.lVar:
            case CharLevelState.lAttr:
            case CharLevelState.exp:
                return char !== '-';
            default:
                return true;
        }
    }

    private static isPartOperator(firstPart: string, secondPart: string): boolean {
        let result = false;
        switch (firstPart) {
            case "cast":
            case "castable":
            case "treat":
                result = secondPart === "as";
                break;
            case "instance":
                result = secondPart === "of";
                break;
        }
        return result;
    }

    // the characters of the current token, for XPath 4.0 numeric literals and EQName variables
    private numberChars: string[] = [];
    // within the Q{...} of a variable's EQName
    private inVarUri = false;

    private calcNewState(isFirstChar: boolean, nesting: number, char: string, nextChar: string, existing: CharLevelState): [CharLevelState, number] {
        let rv: CharLevelState;
        let firstCharOfToken = true;
        let resolvedEarly = false;

         switch (existing) {
            case CharLevelState.lNl:
                let charCode = char.charCodeAt(0);
                let nextCharCode = (nextChar) ? nextChar.charCodeAt(0) : -1;
                // XPath 4.0 hexadecimal and binary integer literals, e.g. 0x1F and 0b101, and '_' digit separators, e.g. 1_000
                const numberSoFar = this.numberChars.join('');
                const isHexOrBinary = numberSoFar.startsWith('0x') || numberSoFar.startsWith('0b');
                if (XPathLexer.isDigit(charCode) || char === '.') {
                    rv = existing;
                } else if ((char === 'x' || char === 'b') && numberSoFar === '0' && /[0-9a-fA-F_]/.test(nextChar)) {
                    rv = existing;
                } else if (numberSoFar.startsWith('0x') && /[a-fA-F]/.test(char)) {
                    rv = existing;
                } else if (char === '_' && /[0-9a-fA-F_]/.test(nextChar)) {
                    rv = existing;
                } else if (isHexOrBinary && /[a-zA-Z_]/.test(char)) {
                    // an invalid digit - keep it within the number token, to be reported as an invalid numeric literal
                    rv = existing;
                } else if (char === 'e' || char === 'E') {
                    if (nextChar === '-' || nextChar === '+' || XPathLexer.isDigit(nextCharCode)) {
                        rv = CharLevelState.exp;
                    } else {
                        rv = existing;
                    }
                } else {
                    ({ rv, nesting } = this.testChar(existing, firstCharOfToken, char, nextChar, nesting));
                }
                break;
            case CharLevelState.exp:
                rv = CharLevelState.lNl;
                break;
            case CharLevelState.rDqEnt:
            case CharLevelState.rSqEnt: {
                // a reference that may end a string literal started with a reference to the same quote, e.g. &quot; or
                // &#34; - otherwise the string literal continues
                const quote = existing === CharLevelState.rDqEnt ? '"' : '\'';
                this.closingReference += char;
                if (char === ';' && XPathLexer.quoteReference(this.closingReference) === quote) {
                    rv = quote === '"' ? CharLevelState.rDq : CharLevelState.rSq;
                } else if (XPathLexer.isQuoteReferencePrefix(this.closingReference, quote)) {
                    rv = existing;
                } else {
                    rv = quote === '"' ? CharLevelState.lDqEnt : CharLevelState.lSqEnt;
                }
                nesting = 0;
                break;
            }
            case CharLevelState.lWs:
                if (char === ' ' || char === '\t') {
                    rv = existing;
                    this.wsCharNumber++;
                } else if (char === '\n') {
                    rv = existing;
                    this.wsCharNumber = 0;
                    this.wsNewLine = true;
                    this.lineNumber++;
                } else {
                    // we must switch to the new state, depending on the char/nextChar
                    ({ rv, nesting } = this.testChar(existing, firstCharOfToken, char, nextChar, nesting));
                }
                break;
            case CharLevelState.lAttr:
                if (this.numberChars.length > 1 && this.numberChars[this.numberChars.length - 1] === '*' && char !== ':') {
                    // a wildcard ends the name - e.g. @*-5 is @* minus 5 - but not @*:name
                    ({ rv, nesting } = this.testChar(existing, isFirstChar, char, nextChar, nesting));
                    break;
                }
                if (char === '*' && nextChar === ':') {
                    nesting = 0;
                    resolvedEarly = true;
                } else if (nesting < 0 && char === '*') {
                    nesting = 0;
                    resolvedEarly = true;
                } else if (char === '*' && this.numberChars[this.numberChars.length - 1] === '}') {
                    // the wildcard of an EQName, e.g. @Q{urn:a}*
                    resolvedEarly = true;
                }
            // no-break intentional
            case CharLevelState.lName:
                if (nesting > 0) {
                    nesting = 0;
                    resolvedEarly = true;
                } else if (char === ':' && nextChar === '*') {
                    resolvedEarly = true;
                    nesting++;
                }
            // no-break intentional
            case CharLevelState.lVar:
                if (this.inVarUri) {
                    // the URI of an EQName variable, e.g. $Q{urn:a}name
                    rv = existing;
                    this.inVarUri = char !== '}';
                } else if (char === 'Q' && nextChar === '{' && this.numberChars.length === 1 &&
                    (existing === CharLevelState.lVar || existing === CharLevelState.lAttr || (existing === CharLevelState.lName && this.numberChars[0] === '#'))) {
                    // an EQName after $, @ or # (an XPath 4.0 QName literal), e.g. $Q{urn:a}name, @Q{urn:a}name or #Q{urn:a}name
                    rv = existing;
                    this.inVarUri = true;
                } else if (resolvedEarly) {
                    rv = existing;
                } else if (char === '-' || char === '.' ||
                    (char === ':' && !(nextChar === ':' || nextChar === '=' || nextChar === '*' || nextChar === ' ' || nextChar === '\n' || nextChar === '\r' || nextChar === '\t'))) {
                    rv = existing;
                } else {
                    // we must switch to the new state, depending on the char/nextChar
                    ({ rv, nesting } = this.testChar(existing, isFirstChar, char, nextChar, nesting));
                }
                break;
            case CharLevelState.dSep:
                rv = CharLevelState.dSep2;
                break;
            case CharLevelState.tSep:
                rv = CharLevelState.tSep2;
                break;
            case CharLevelState.tSep2:
                rv = CharLevelState.dSep2;
                break;
            case CharLevelState.lUri:
                rv = (char === '}') ? CharLevelState.rUri : existing;
                break;
            case CharLevelState.lSqEnt:
            case CharLevelState.lDqEnt:
                // the start of a reference that may end the string literal, e.g. &apos; or &#39;
                if (char === '&' && (nextChar === (existing === CharLevelState.lSqEnt ? 'a' : 'q') || nextChar === '#')) {
                    rv = existing === CharLevelState.lSqEnt ? CharLevelState.rSqEnt : CharLevelState.rDqEnt;
                    this.closingReference = '&';
                } else {
                    rv = existing;
                }
                break;
            case CharLevelState.lSq:
            case CharLevelState.rLiteralSqEnt:
                if (char === '\'') {
                    if (nextChar === '\'') {
                        rv = CharLevelState.escSq;
                    } else {
                        rv = CharLevelState.rSq;
                    }
                } else if (char === '&' && this.entityRefOn) {
                    rv = CharLevelState.lLiteralSqEnt;
                } else {
                    rv = CharLevelState.lSq;
                }
                break;
            case CharLevelState.lLiteralSqEnt:
                if (char === '\'') {
                    if (nextChar === '\'') {
                        rv = CharLevelState.escSq;
                    } else {
                        rv = CharLevelState.rSq;
                    }
                } else if (char === ';') {
                    rv = CharLevelState.rLiteralSqEnt;
                } else {
                    rv = existing;
                }
                break;
            case CharLevelState.escSq:
                rv = CharLevelState.lSq;
                break;
            case CharLevelState.escDq:
                rv = CharLevelState.lDq;
                break;
            case CharLevelState.lDq:
            case CharLevelState.rLiteralDqEnt:
                if (char === '\"') {
                    if (nextChar === '\"') {
                        rv = CharLevelState.escDq;
                    } else {
                        rv = CharLevelState.rDq;
                    }
                } else if (char === '&' && this.entityRefOn) {
                    rv = CharLevelState.lLiteralDqEnt;
                } else {
                    rv = CharLevelState.lDq;
                }
                break;
            case CharLevelState.lLiteralDqEnt:
                if (char === '"') {
                    if (nextChar === '"') {
                        rv = CharLevelState.escDq;
                    } else {
                        rv = CharLevelState.rDq;
                    }
                } else if (char === ';') {
                    rv = CharLevelState.rLiteralDqEnt;
                } else {
                    rv = existing;
                }
                break;
            case CharLevelState.lC:
                if (char === ':' && nextChar === ')') {
                    rv = (nesting === 1) ? CharLevelState.rC : existing;
                    nesting--;
                } else if (char === '(' && nextChar === ':') {
                    rv = existing;
                    nesting++;
                } else {
                    rv = existing;
                }
                break;
            case CharLevelState.lEnt:
                rv = (char === ';') ? CharLevelState.rEnt : existing;
                break;
            case CharLevelState.lBt:
            case CharLevelState.mBt:
                if (char === '`') {
                    rv = nextChar === '`' ? CharLevelState.escBt : CharLevelState.rBt;
                } else if (char === '{') {
                    // '{' starts a variable part
                    rv = nextChar === '{' ? CharLevelState.escBt : CharLevelState.lBr;
                } else if (char === '}' && nextChar === '}') {
                    rv = CharLevelState.escBt;
                } else {
                    rv = existing;
                }
                if (rv === CharLevelState.escBt) {
                    // remember which fixed part to resume
                    nesting = existing === CharLevelState.mBt ? 1 : 0;
                }
                break;
            case CharLevelState.escBt:
                rv = nesting === 1 ? CharLevelState.mBt : CharLevelState.lBt;
                nesting = 0;
                break;
            default:
                ({ rv, nesting } = this.testChar(existing, isFirstChar, char, nextChar, nesting));
        }
        return [rv, nesting];
    }



    public analyse(xpathArg: string, exitCondition: ExitCondition | null, position: LexPosition, isTypeDeclaration = false): Token[] {

        if (this.timerOn) {
            console.time('xplexer.analyse');
        }
        this.latestRealToken = null;
        this.inVarUri = false;
        this.prologState = PrologState.Start;
        this.lineNumber = position.line;
        this.wsCharNumber = 0;
        this.tokenCharNumber = position.startCharacter;
        this.wsNewLine = false;
        this.deferWsNewLine = false;
        let xpath = xpathArg.length === 0 ? this.documentText : xpathArg;

        let currentState: [CharLevelState, number] = [CharLevelState.init, 0];
        let currentChar: string = '';
        let tokenChars: string[] = [];
        if (exitCondition === ExitCondition.None) {
            this.documentTokens.length = 0;
        }
        let result = this.documentTokens;
        const firstResultIndex = result.length;
        let nestedTokenStack: Token[] = [];
        // nestedTokenStack lengths at which a string template variable part '{' was pushed
        let templateBraceLevels: number[] = [];
        let poppedContext: Token | undefined | null = null;

        if (this.debug) {
            console.log("xpath:\n" + xpath);
            Debug.debugHeading();
        }

        if (xpath.length === 0) {
            return [];
        }

        // in a text value template, the end of a comment or processing instruction within it - an XML parser removes it
        // from the text before the template is read, e.g. {str<!--x-->ing($p)} is {string($p)}
        let skippedMarkupEnd = -1;
        const isTextValueTemplate = exitCondition === ExitCondition.CurlyBrace && this.xmlLessThan === XmlLessThan.Exit;

        for (let i = position.documentOffset; i < xpath.length + 1; i++) {
            let nextChar: string = xpath.charAt(i);
            if (isTextValueTemplate) {
                if (i >= skippedMarkupEnd && nextChar === '<' && (xpath.startsWith('<!--', i) || xpath.startsWith('<?', i))) {
                    const end = xpath.startsWith('<!--', i) ? xpath.indexOf('-->', i + 4) : xpath.indexOf('?>', i + 2);
                    skippedMarkupEnd = end < 0 ? -1 : end + (xpath.startsWith('<!--', i) ? 3 : 2);
                }
                // read as whitespace, keeping its line breaks, so the tokens after it keep their positions
                if (i < skippedMarkupEnd && nextChar !== '\n' && nextChar !== '\r') {
                    nextChar = ' ';
                }
            }

            // deconstruct state:
            let [currentLabelState, nestingState] = currentState;
            let nextState: [CharLevelState, number];
            let isFirstTokenChar = tokenChars.length === 0;

            if (currentChar) {
                let exitAnalysis = false;
                switch (exitCondition) {
                    case ExitCondition.None:
                        exitAnalysis = false;
                        break;
                    case ExitCondition.CurlyBrace:
                        if (currentLabelState !== CharLevelState.lDq &&
                            currentLabelState !== CharLevelState.lSq &&
                            currentLabelState !== CharLevelState.lC &&
                            currentLabelState !== CharLevelState.lBt &&
                            currentLabelState !== CharLevelState.mBt &&
                            currentLabelState !== CharLevelState.escBt &&
                            // the end of a braced URI literal, e.g. Q{urn:a}b, $Q{urn:a}v or @Q{urn:a}b
                            currentLabelState !== CharLevelState.lUri && !this.inVarUri &&
                            currentChar === "}") {
                            let isNestedOk = false;
                            for (var x = 0; x < nestedTokenStack.length; x++) {
                                if (nestedTokenStack[x].value === '{') {
                                    isNestedOk = true;
                                    break;
                                }
                            }
                            exitAnalysis = !isNestedOk;
                        }

                        break;
                    case ExitCondition.DoubleQuote:
                        exitAnalysis = currentChar === "\"";
                        break;
                    case ExitCondition.SingleQuote:
                        exitAnalysis = currentChar === "'";
                        break;
                    case ExitCondition.LessThan:
                        exitAnalysis = currentChar === "<";
                        break;
                    case ExitCondition.CdataEnd:
                        exitAnalysis = currentChar === "]" && nextChar === "]" && xpath.charAt(i + 1) === ">";
                        break;
                }
                const isTagStart = !exitAnalysis && currentChar === '<' && this.xmlLessThan === XmlLessThan.Exit;
                if (isTagStart) {
                    exitAnalysis = true;
                }
                if (exitAnalysis) {
                    this.update(poppedContext, result, tokenChars, currentLabelState, isTypeDeclaration);
                    if (isTagStart && result.length > firstResultIndex) {
                        result[result.length - 1]['error'] = ErrorType.XPathLessThanTagStart;
                    } else if (this.xmlLessThan === XmlLessThan.Error) {
                        for (let t = firstResultIndex; t < result.length; t++) {
                            if (result[t].value.includes('<') && !result[t].fromReference) {
                                result[t]['error'] = ErrorType.XPathLessThanInAttribute;
                            }
                        }
                    }
                    if (result.length > 0) {
                        let lastToken = result[result.length - 1];
                        if (XPathLexer.isWithinTemplateFixedPart(currentLabelState)) {
                            XPathLexer.markUnterminatedTemplate(result);
                        } else if (lastToken.tokenType === TokenLevelState.string) {
                            XPathLexer.checkExitStringLiteralEnd(lastToken, result);
                        } else if (lastToken.tokenType === TokenLevelState.entityRef) {
                            if (result.length > 1) {
                                const nextLastToken = result[result.length - 2];
                                if (nextLastToken.tokenType === TokenLevelState.string) {
                                    if (XPathLexer.endQuoteReference(lastToken.value) !== '"' && XPathLexer.startQuoteReference(lastToken.value) !== '\'') {
                                        lastToken['error'] = ErrorType.XPathStringLiteral;
                                    }
                                }
                            }
                        }
                    }
                    position.line = this.lineNumber;
                    position.startCharacter = this.tokenCharNumber;
                    position.documentOffset = i;
                    return result;
                }

                const referenceOperator = this.entityRefOn && (currentChar === '&' || currentChar === '=' || currentChar === '-' || currentChar === '>') &&
                    XPathLexer.canStartReferenceOperator(currentLabelState, currentChar, this.inVarUri) ? XPathLexer.referenceOperatorAt(xpath, i - 1) : null;
                if (referenceOperator) {
                    // one operator token, e.g. '=>' for =&gt; - rather than '=' and a name '&gt;'
                    this.update(poppedContext, result, tokenChars, currentLabelState, isTypeDeclaration);
                    const operatorToken = new BasicToken(referenceOperator.value, referenceOperator.value.length === 1 ? CharLevelState.sep : CharLevelState.dSep, isTypeDeclaration);
                    operatorToken.fromReference = true;
                    operatorToken.length = referenceOperator.length;
                    this.updateResult(poppedContext, result, operatorToken, isTypeDeclaration);
                    currentState = [CharLevelState.sep, 0];
                    // continue after the operator's text: the loop's next char is the one after that
                    i = i - 1 + referenceOperator.length;
                    currentChar = xpath.charAt(i);
                    if (!currentChar) {
                        break;
                    }
                    continue;
                }

                this.numberChars = tokenChars;
                nextState = this.calcNewState(
                    isFirstTokenChar,
                    nestingState,
                    currentChar,
                    nextChar,
                    currentLabelState
                );
                if (nextState[0] === CharLevelState.sep && Data.tripleSeps.includes(currentChar + nextChar + xpath.charAt(i + 1))) {
                    nextState[0] = CharLevelState.tSep;
                }
                let [nextLabelState] = nextState;
                if (
                    (nextLabelState === currentLabelState
                        && !(this.unChangedStateSignificant(currentLabelState))
                    )
                    || (currentLabelState === CharLevelState.rLiteralSqEnt && nextLabelState == CharLevelState.lSq)
                    || (currentLabelState === CharLevelState.rLiteralDqEnt && nextLabelState == CharLevelState.lDq)
                    || (currentLabelState === CharLevelState.exp && nextLabelState == CharLevelState.lNl)) {
                    // do nothing if state has not changed
                    // or we're within a number with an exponent
                    if (currentChar == '\n' && (currentLabelState === CharLevelState.lSq || currentLabelState === CharLevelState.lDq || currentLabelState === CharLevelState.lBt || currentLabelState === CharLevelState.mBt ||
                        currentLabelState === CharLevelState.rLiteralSqEnt || currentLabelState === CharLevelState.rLiteralDqEnt ||
                        currentLabelState === CharLevelState.lC || currentLabelState === CharLevelState.lSqEnt || currentLabelState === CharLevelState.lDqEnt)) {
                        // split multi-line strings or comments - don't include newline char
                        this.update(poppedContext, result, tokenChars, currentLabelState);
                        this.lineNumber++;
                        this.tokenCharNumber = 0;
                    } else {
                        tokenChars.push(currentChar);
                    }
                } else {
                    // state has changed, so save token and start new token
                    switch (nextLabelState) {
                        case CharLevelState.lNl:
                        case CharLevelState.lVar:
                        case CharLevelState.lName:
                        case CharLevelState.lEnt:
                        case CharLevelState.lLiteralSqEnt:
                        case CharLevelState.lLiteralDqEnt:
                            this.update(poppedContext, result, tokenChars, currentLabelState);
                            tokenChars = [];
                            tokenChars.push(currentChar);
                            break;
                        case CharLevelState.exp:
                        case CharLevelState.rSqEnt:
                        case CharLevelState.rDqEnt:
                            tokenChars.push(currentChar);
                            break;
                        case CharLevelState.dSep:
                            this.update(poppedContext, result, tokenChars, currentLabelState);
                            let bothChars = currentChar + nextChar;
                            this.updateResult(poppedContext, result, new BasicToken(bothChars, nextLabelState), isTypeDeclaration);
                            break;
                        case CharLevelState.tSep:
                            this.update(poppedContext, result, tokenChars, currentLabelState);
                            const tripleChars = currentChar + nextChar + xpath.charAt(i + 1);
                            this.updateResult(poppedContext, result, new BasicToken(tripleChars, CharLevelState.dSep), isTypeDeclaration);
                            break;
                        case CharLevelState.dSep2:
                        case CharLevelState.tSep2:
                            break;
                        case CharLevelState.sep:
                        case CharLevelState.dot:
                            this.update(poppedContext, result, tokenChars, currentLabelState, isTypeDeclaration);
                            this.updateResult(poppedContext, result, new BasicToken(currentChar, nextLabelState, isTypeDeclaration), isTypeDeclaration);
                            break;
                        case CharLevelState.escSq:
                        case CharLevelState.escDq:
                        case CharLevelState.escBt:
                            tokenChars.push(currentChar);
                            break;
                        case CharLevelState.rC:
                            tokenChars.push(':)');
                            this.update(poppedContext, result, tokenChars, currentLabelState);
                            break;
                        case CharLevelState.lB:
                        case CharLevelState.lBr:
                        case CharLevelState.lPr:
                            this.update(poppedContext, result, tokenChars, currentLabelState);
                            let currentToken: Token;
                            currentToken = new FlattenedToken(currentChar, nextLabelState, this.latestRealToken);

                            this.updateResult(poppedContext, result, currentToken, isTypeDeclaration);
                            // add to nesting level
                            nestedTokenStack.push(currentToken);
                            if (currentLabelState === CharLevelState.lBt || currentLabelState === CharLevelState.mBt) {
                                templateBraceLevels.push(nestedTokenStack.length);
                            }
                            this.latestRealToken = null;
                            break;
                        case CharLevelState.rB:
                        case CharLevelState.rBr:
                        case CharLevelState.rPr:
                            if (currentLabelState !== CharLevelState.rC) {
                                let prevToken: Token = new BasicToken(tokenChars.join(''), currentLabelState, isTypeDeclaration);
                                this.updateResult(poppedContext, result, prevToken, isTypeDeclaration);
                                let newToken: Token = new BasicToken(currentChar, nextLabelState, isTypeDeclaration);
                                this.updateResult(poppedContext, result, newToken, isTypeDeclaration);
                                if (nestedTokenStack.length > 0) {
                                    // remove from nesting level
                                    if (XPathLexer.closeMatchesOpen(nextLabelState, nestedTokenStack)) {
                                        const closesTemplateBrace = templateBraceLevels.length > 0 && templateBraceLevels[templateBraceLevels.length - 1] === nestedTokenStack.length;
                                        poppedContext = nestedTokenStack.pop()?.context;
                                        if (closesTemplateBrace) {
                                            templateBraceLevels.pop();
                                            nextState = [CharLevelState.mBt, 0];
                                        }
                                    } else {
                                        newToken['error'] = ErrorType.BracketNesting;
                                    }
                                } else {
                                    newToken['error'] = ErrorType.BracketNesting;
                                }
                                tokenChars = [];
                            }
                            break;
                        case CharLevelState.rEnt:
                            tokenChars.push(currentChar);
                            let ent = tokenChars.join('');
                            const entQuote = XPathLexer.quoteReference(ent);
                            if (entQuote === '"') {
                                nextState = [CharLevelState.lDqEnt, 0];
                            } else if (entQuote === '\'') {
                                nextState = [CharLevelState.lSqEnt, 0];
                            } else if (XPathLexer.isWhitespaceReference(ent)) {
                                // e.g. 'a,&#xA;b' - whitespace, which isn't a token, but takes up its characters on the line
                                this.update(poppedContext, result, tokenChars, CharLevelState.lWs, isTypeDeclaration);
                            } else {
                                let entToken: Token = new BasicToken(ent, CharLevelState.lName);
                                this.updateResult(poppedContext, result, entToken, isTypeDeclaration);
                                tokenChars.length = 0;
                            }
                            break;
                        case CharLevelState.rBt:
                            tokenChars.push(currentChar);
                            this.update(poppedContext, result, tokenChars, currentLabelState === CharLevelState.mBt ? CharLevelState.rBt : CharLevelState.sBt);
                            break;
                        case CharLevelState.rSq:
                        case CharLevelState.rDq:
                        case CharLevelState.rUri:
                        case CharLevelState.rLiteralSqEnt:
                        case CharLevelState.rLiteralDqEnt:
                            tokenChars.push(currentChar);
                            this.update(poppedContext, result, tokenChars, currentLabelState);
                            break;
                        case CharLevelState.lSq:
                        case CharLevelState.lDq:
                        case CharLevelState.lBt:
                        case CharLevelState.mBt:
                        case CharLevelState.lC:
                        case CharLevelState.lWs:
                        case CharLevelState.lUri:
                            if (currentLabelState !== CharLevelState.escSq && currentLabelState !== CharLevelState.escDq && currentLabelState !== CharLevelState.escBt) {
                                // in a type declaration, a name ended by whitespace and then an occurrence indicator is a type, e.g.
                                // xs:integer in 'xs:integer *' - or by whitespace to the end of the value, e.g. as=" xs:integer "
                                const isTypeWithIndicator = isTypeDeclaration && nextLabelState === CharLevelState.lWs &&
                                    (XPathLexer.isOccurrenceIndicatorAfter(xpath, i - 1) || XPathLexer.isValueEndAfter(xpath, i - 1));
                                this.update(poppedContext, result, tokenChars, currentLabelState, isTypeWithIndicator);
                            }
                            tokenChars.push(currentChar);
                            break;
                        default:
                            if (currentLabelState === CharLevelState.rC) {
                                // in this case, don't include ')' as it is part of last token
                                tokenChars = [];
                            } else if (currentLabelState === CharLevelState.lWs) {
                                // set whitespace token and then initial with currentChar
                                this.update(poppedContext, result, tokenChars, currentLabelState);
                                tokenChars.push(currentChar);
                            }
                            else {
                                tokenChars.push(currentChar);
                            }
                            break;
                    }
                }
                if (!nextChar && tokenChars.length > 0) {
                    this.update(poppedContext, result, tokenChars, nextLabelState, isTypeDeclaration);
                    if (XPathLexer.isWithinTemplateFixedPart(nextLabelState)) {
                        XPathLexer.markUnterminatedTemplate(result);
                    }
                }
                currentState = nextState;
            } // end if(currentChar)
            currentChar = nextChar;
        } // end iteration over chars
        if (this.timerOn) {
            console.timeEnd('xplexer.analyse');
        }
        return result;
    }

    public static checkExitStringLiteralEnd(lastToken: BaseToken, result: BaseToken[]) {
        let followsEntityRef = false;
        let followsString = false;
        if (result.length > 1) {
            const nextLastToken = result[result.length - 2];
            followsEntityRef = nextLastToken.tokenType === TokenLevelState.entityRef;
            followsString = nextLastToken.tokenType === TokenLevelState.string;
        }
        if (followsEntityRef) {
            let lastChar = lastToken.value.charAt(lastToken.value.length - 1);
            const lastCharIsSingleQuote = lastChar === "'";
            if (lastChar !== '"' && !lastCharIsSingleQuote && XPathLexer.endQuoteReference(lastToken.value) !== '"' && XPathLexer.startQuoteReference(lastToken.value) !== '\'') {
                lastToken['error'] = ErrorType.XPathStringLiteral;
            } else if (lastChar === '"' || lastChar === "'" && lastToken.length > 1) {
                const mod2Chars = [...lastToken.value].filter(l => l === lastChar).length % 2;
                if (mod2Chars === 0) {
                    lastToken['error'] = ErrorType.XPathStringLiteral;
                }
            }
        } else if (!followsString) {
            this.checkStringLiteralEnd(lastToken);
        }
    }

    public static isTemplateFixedPart(charType: number | undefined) {
        return charType === CharLevelState.lBt || charType === CharLevelState.mBt || charType === CharLevelState.rBt || charType === CharLevelState.sBt;
    }

    private static isWithinTemplateFixedPart(charType: CharLevelState) {
        return charType === CharLevelState.lBt || charType === CharLevelState.mBt || charType === CharLevelState.escBt;
    }

    private static markUnterminatedTemplate(result: BaseToken[]) {
        for (let i = result.length - 1; i > -1; i--) {
            if (XPathLexer.isTemplateFixedPart(result[i].charType)) {
                result[i]['error'] = ErrorType.XPathStringLiteral;
                break;
            }
        }
    }

    public static checkStringLiteralEnd(lastToken: BaseToken) {
        if (XPathLexer.isTemplateFixedPart(lastToken.charType)) {
            // an unterminated string template is flagged by the lexer
            return;
        }
        let lastChar = lastToken.value.charAt(lastToken.value.length - 1);
        let firstChar = lastToken.value.charAt(0);
        // a string literal may start and end with references to the same quote, e.g. &quot; or &#34;
        const startReference = /^&(?:quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/.exec(lastToken.value)?.[0];
        const endReference = /&(?:quot|apos|#x[0-9a-fA-F]+|#[0-9]+);$/.exec(lastToken.value)?.[0];
        const isReferenceQuoted = !!startReference && !!endReference && startReference.length + endReference.length <= lastToken.value.length &&
            XPathLexer.quoteReference(startReference) !== undefined && XPathLexer.quoteReference(startReference) === XPathLexer.quoteReference(endReference);
        if (!((lastChar === firstChar && lastToken.value.length > 1) || isReferenceQuoted)) {
            lastToken['error'] = ErrorType.XPathStringLiteral;
        } else if (lastToken.value.match(`[^'](('')|(''''))$`)) {
            lastToken['error'] = ErrorType.XPathStringLiteral;
        }
    }

    private static closeMatchesOpen(close: CharLevelState, stack: Token[]): boolean {
        let open: CharLevelState | undefined = stack[stack.length - 1].charType;
        let result: boolean = false;
        switch (close) {
            case CharLevelState.rB:
                result = open === CharLevelState.lB;
                break;
            case CharLevelState.rBr:
                result = open === CharLevelState.lBr;
                break;
            case CharLevelState.rPr:
                result = open === CharLevelState.lPr;
        }
        return result;
    }

    // whether the first character from the offset that isn't whitespace is an occurrence indicator: '*', '+' or '?'
    private static isOccurrenceIndicatorAfter(xpath: string, offset: number) {
        const following = /\s*([*+?])/y;
        following.lastIndex = offset;
        return following.test(xpath);
    }

    // only whitespace before the quote that ends an attribute value, or the end of the expression
    private static isValueEndAfter(xpath: string, offset: number) {
        const following = /\s*(["']|$)/y;
        following.lastIndex = offset;
        return following.test(xpath);
    }

    private update(poppedContext: Token | null | undefined, result: Token[], tokenChars: string[], charState: CharLevelState, isTypeDeclaration = false) {
        if (tokenChars.length > 0) {
            this.updateResult(poppedContext, result, new BasicToken(tokenChars.join(''), charState, isTypeDeclaration));
        }
        tokenChars.length = 0;
    }

    private unChangedStateSignificant(charState: CharLevelState): boolean {
        let
            result: boolean = false;
        switch (charState) {
            case CharLevelState.lB:
            case CharLevelState.lBr:
            case CharLevelState.lPr:
            case CharLevelState.rB:
            case CharLevelState.rBr:
            case CharLevelState.rPr:
            case CharLevelState.sep:
            case CharLevelState.dot:
                result = true;
        }
        return result;
    }

    private updateResult(poppedContext: Token | null | undefined, result: Token[], newToken: Token, isTypeDeclaration = false) {
        let cachedRealToken = this.latestRealToken;
        let state = newToken.charType;
        let newTokenValue = newToken.value;

        if (newTokenValue !== '') {

            // an operator written with a character reference has the length of its text, e.g. 5 for =&gt;
            const textLength = newToken.fromReference ? newToken.length : newTokenValue.length;
            newToken.length = textLength;
            newToken.line = this.lineNumber;
            newToken.startCharacter = this.tokenCharNumber;
            if (newToken.tokenType === TokenLevelState.nodeNameTest) {
                if (newTokenValue.includes('#')) {
                    newToken.tokenType = TokenLevelState.functionNameTest;
                }
            }

            let isWhitespace = newToken.charType === CharLevelState.lWs;

            if (this.deferWsNewLine) {
                if (isWhitespace) {
                    this.lineNumber++;
                    newToken.line = this.lineNumber;
                    this.tokenCharNumber = this.wsCharNumber;
                } else {
                    this.tokenCharNumber = 0;
                    this.lineNumber++;
                    this.wsNewLine = true;
                }
                this.deferWsNewLine = false;
            } else if (this.wsNewLine) {
                if (isWhitespace) {
                    this.tokenCharNumber = this.wsCharNumber;
                } else {
                    this.tokenCharNumber += textLength;
                }

                this.wsNewLine = false;
            } else {
                this.tokenCharNumber += textLength;
            }
            if (!isWhitespace) {
                this.wsCharNumber = 0;
            }

            const actualLastToken = result.length > 0 ? result[result.length - 1] : null;

            if (!isWhitespace) {
                result.push(newToken);
            }

            let prevToken = this.latestRealToken;
            // try to ensure 'function' token type is set to nodeType (not anonymousFunction) if within type declaration
            if (!isTypeDeclaration && prevToken?.tokenType === TokenLevelState.nodeNameTest && prevToken.value === 'function' && result.length > 4) {
                const lastToken = result[result.length - 3];
                const lastToken2 = result[result.length - 4];
                // best endevour without a tree to detect if this is within a type declaration
                if (lastToken.charType === CharLevelState.lB) {
                    isTypeDeclaration = lastToken2.value === 'of' || lastToken2.value === 'as' || lastToken2.value === 'array' || lastToken2.value === 'map';
                } else  if (lastToken.value === 'of' || lastToken.value === 'as') {
                    isTypeDeclaration = true;
                } else if (lastToken.value === ',') {
                    isTypeDeclaration = lastToken2.tokenType === TokenLevelState.simpleType || lastToken2.tokenType === TokenLevelState.nodeType;
                }
            }
            if (prevToken?.tokenType === TokenLevelState.uriLiteral && newToken.charType === CharLevelState.lName) {
                // the local name of an EQName, e.g. attribute in Q{f}attribute('x')
                newToken.eqNameUri = prevToken.value;
            }
            this.setLabelForLastTokenOnly(prevToken, newToken, isTypeDeclaration);
            this.setLabelsUsingCurrentToken(poppedContext, prevToken, newToken, isTypeDeclaration, result);
            if (prevToken?.tokenType === TokenLevelState.attributeNameTest && prevToken.value === '@' &&
                (newToken.charType === CharLevelState.lName || newToken.value === '*')) {
                // '@' and its name test with whitespace between them, e.g. @ * or @ name: the name test is the attribute's -
                // a wildcard as in a path, e.g. child::*
                prevToken.tokenType = TokenLevelState.operator;
                if (newToken.value !== '*') {
                    newToken.tokenType = TokenLevelState.attributeNameTest;
                    newToken.charType = CharLevelState.lAttr;
                }
            }
            if (prevToken && newToken.charType === CharLevelState.sep && newToken.value === '|' && XPathLexer.isChoiceSeparator(result, prevToken, poppedContext, isTypeDeclaration)) {
                // XPath 4.0 choice item type, e.g. (xs:date | xs:time) - the item type before '|' may have been labelled as a name test
                newToken.choiceSeparator = true;
                if (prevToken.tokenType === TokenLevelState.nodeNameTest) {
                    prevToken.tokenType = TokenLevelState.simpleType;
                }
            } else if (prevToken?.choiceSeparator && newToken.tokenType === TokenLevelState.nodeNameTest) {
                newToken.tokenType = TokenLevelState.simpleType;
            } else if (newToken.charType === CharLevelState.lName && prevToken) {
                XPathLexer.setLabelWithinTypeParen(result, result.length - 1, prevToken);
            }
            if (prevToken && newToken.charType === CharLevelState.dSep && newToken.value === ':=') {
                XPathLexer.setLabelsForKeywordArgument(result, prevToken, newToken);
            }
            if (prevToken?.value === 'get' && prevToken.tokenType === TokenLevelState.function && result.length > 2 &&
                (newToken.charType === CharLevelState.lB || (newToken.charType === CharLevelState.dSep && newToken.value === '()'))) {
                // XPath 4.0 JNode node test, e.g. $tree/get('a b') or $array/child::get(1), rather than a function call
                const beforeGet = result[result.length - 3];
                if (beforeGet.tokenType === TokenLevelState.operator && (beforeGet.value === '/' || beforeGet.value === '//' || beforeGet.value === '::')) {
                    prevToken.tokenType = TokenLevelState.nodeType;
                }
            }
            if (this.prologState !== PrologState.Done && !isWhitespace && newToken.tokenType !== TokenLevelState.comment) {
                this.prologState = XPathLexer.setLabelsForProlog(this.prologState, prevToken, newToken);
            }
            // the label for a name token is only final once the following token is known
            const prevIndex = result.length - 2;
            if (prevIndex > 0 && result[prevIndex] === prevToken && prevToken.charType === CharLevelState.lName && !prevToken.choiceSeparator) {
                const prevTokenType = prevToken.tokenType;
                XPathLexer.setLabelWithinTypeParen(result, prevIndex, result[prevIndex - 1]);
                if (prevTokenType !== prevToken.tokenType && prevToken.tokenType === TokenLevelState.simpleType && newToken.charType === CharLevelState.sep &&
                    (newToken.value === '?' || newToken.value === '*' || newToken.value === '+')) {
                    // occurrence indicator, e.g. xs:numeric?
                    newToken.charType = CharLevelState.lName;
                    newToken.tokenType = TokenLevelState.simpleType;
                }
            }
            if (newToken.tokenType === TokenLevelState.nodeNameTest && 
                (actualLastToken?.charType === CharLevelState.lB || actualLastToken?.value === ',')) {
                const isValidType = newToken.value.length > 3 && newTokenValue.startsWith('xs:') && FunctionData.schema.indexOf(newToken.value.substring(3) + '#1') > -1;
                if (isValidType) {
                    newToken.tokenType = TokenLevelState.simpleType;
                }
            }

            if (prevToken && !isWhitespace && this.elementNameTests && this.attributeNameTests) {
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

            if (!(state === CharLevelState.lC || state === CharLevelState.lWs)) {
                this.latestRealToken = newToken;
            }

            if (this.debug) {
                Debug.printDebugOutput(cachedRealToken, newToken, newToken.line, newToken.startCharacter);
            }
        }
    }

    private static isChoiceSeparator(result: Token[], prevToken: Token, poppedContext: Token | undefined | null, isTypeDeclaration: boolean) {
        // prevToken is the token before '|', result ends with the '|' token
        if (prevToken.choiceSeparator) {
            return false;
        }
        if (prevToken.tokenType === TokenLevelState.simpleType || (prevToken.tokenType === TokenLevelState.nodeType && prevToken.charType !== CharLevelState.dot)) {
            // e.g. xs:date | or node() | or xs:integer* |
            return isTypeDeclaration || XPathLexer.isInTypeParen(result);
        }
        if (prevToken.charType === CharLevelState.rB) {
            // e.g. map(*) | or enum('a') |
            return !!poppedContext && (poppedContext.tokenType === TokenLevelState.simpleType || poppedContext.tokenType === TokenLevelState.nodeType) &&
                (isTypeDeclaration || XPathLexer.isInTypeParen(result));
        }
        if (prevToken.tokenType === TokenLevelState.nodeNameTest) {
            // e.g. a prefixed named item type straight after the '(': (ct:complex | xs:string)
            const beforeName = result.length > 2 ? result[result.length - 3] : undefined;
            return !!beforeName && beforeName.charType === CharLevelState.lB && (isTypeDeclaration || XPathLexer.isTypeParen(beforeName));
        }
        return false;
    }

    private static setLabelsForKeywordArgument(result: Token[], prevToken: Token, newToken: Token) {
        // XPath 4.0 keyword argument in a static function call, e.g. subsequence($s, start := 2)
        const nameIndex = result.length - 2;
        if (nameIndex < 1 || result[nameIndex] !== prevToken || prevToken.charType !== CharLevelState.lName) {
            return;
        }
        const beforeName = result[nameIndex - 1];
        if (!(beforeName.charType === CharLevelState.lB || beforeName.value === ',')) {
            return;
        }
        const parenIndex = XPathLexer.enclosingParenIndex(result, nameIndex);
        const callToken = parenIndex > -1 ? result[parenIndex].context : undefined;
        if (callToken && callToken.tokenType === TokenLevelState.function) {
            prevToken.tokenType = TokenLevelState.mapKey;
            newToken.tokenType = TokenLevelState.operator;
        }
    }

    private static setLabelsForProlog(state: PrologState, prevToken: Token | null, newToken: Token) {
        // labels are set on prevToken once newToken confirms the declaration, as 'declare' could also be a name test
        const v = newToken.value;
        const isName = newToken.charType === CharLevelState.lName;
        const confirm = (tokenType: TokenLevelState) => { if (prevToken) prevToken.tokenType = tokenType; };
        switch (state) {
            case PrologState.Start:
                return isName && v === 'declare' ? PrologState.Declare : PrologState.Done;
            case PrologState.Declare:
                if (isName && (v === 'namespace' || v === 'default')) {
                    confirm(TokenLevelState.complexExpression);
                    return v === 'namespace' ? PrologState.Namespace : PrologState.Default;
                }
                return PrologState.Done;
            case PrologState.Default:
                if (isName && v === 'element') {
                    confirm(TokenLevelState.complexExpression);
                    return PrologState.DefaultElement;
                }
                return PrologState.Done;
            case PrologState.DefaultElement:
                if (isName && v === 'namespace') {
                    confirm(TokenLevelState.complexExpression);
                    return PrologState.DefaultNamespace;
                }
                return PrologState.Done;
            case PrologState.DefaultNamespace:
                if (newToken.tokenType === TokenLevelState.string) {
                    confirm(TokenLevelState.complexExpression);
                    return PrologState.Uri;
                }
                return PrologState.Done;
            case PrologState.Namespace:
                if (isName) {
                    confirm(TokenLevelState.complexExpression);
                    return PrologState.Prefix;
                }
                return PrologState.Done;
            case PrologState.Prefix:
                if (v === '=') {
                    confirm(TokenLevelState.mapKey);
                    return PrologState.Equals;
                }
                return PrologState.Done;
            case PrologState.Equals:
                return newToken.tokenType === TokenLevelState.string ? PrologState.Uri : PrologState.Done;
            case PrologState.Uri:
                if (v === ';') {
                    newToken.tokenType = TokenLevelState.operator;
                    return PrologState.Start;
                }
                return PrologState.Done;
            default:
                return PrologState.Done;
        }
    }

    private static isTypeParen(token: Token) {
        // the '(' of a choice item type that follows 'instance of', 'treat as', 'cast as', 'castable as' or a parameter's 'as'
        const ctx = token.context;
        return !!ctx && ctx.tokenType === TokenLevelState.operator && (ctx.value === 'as' || ctx.value === 'of');
    }

    private static isKindTestInType(result: Token[], isTypeDeclaration: boolean) {
        // the kind test before the '*', '+' or '?' at the end of result, e.g. node() - in a sequence type: in an 'as'
        // attribute, after 'as' or 'of' (e.g. instance of, or an inline function's parameter or return type), in a
        // choice item type, or within the brackets of a map, array or function type
        if (isTypeDeclaration) {
            return true;
        }
        const beforeKindTest = result[result.length - 4];
        if (beforeKindTest && ((beforeKindTest.tokenType === TokenLevelState.operator && (beforeKindTest.value === 'as' || beforeKindTest.value === 'of')) || beforeKindTest.choiceSeparator)) {
            return true;
        }
        const index = XPathLexer.enclosingParenIndex(result);
        if (index < 0) {
            return false;
        }
        const typeToken = result[index].context;
        return XPathLexer.isTypeParen(result[index]) || !!result[index - 1]?.choiceSeparator ||
            (!!typeToken && (typeToken.tokenType === TokenLevelState.simpleType || typeToken.tokenType === TokenLevelState.nodeType));
    }

    private static isInTypeParen(result: Token[]) {
        // the unclosed '(' before the '|' at the end of result
        const index = XPathLexer.enclosingParenIndex(result);
        return index > -1 && (XPathLexer.isTypeParen(result[index]) || !!result[index - 1]?.choiceSeparator);
    }

    private static enclosingParenIndex(result: Token[], tokenIndex = result.length - 1) {
        // index of the unclosed '(' enclosing the token at tokenIndex
        let depth = 0;
        for (let i = tokenIndex - 1; i > -1; i--) {
            const t = result[i];
            if (t.charType === CharLevelState.rB) {
                depth++;
            } else if (t.charType === CharLevelState.lB) {
                if (depth === 0) {
                    return i;
                }
                depth--;
            }
        }
        return -1;
    }

    private static setLabelWithinTypeParen(result: Token[], tokenIndex: number, prevToken: Token) {
        // names within the parentheses of a record type, e.g. record(a? as xs:string), or of a map, array or function type
        const newToken = result[tokenIndex];
        const actualLastToken = tokenIndex > 0 ? result[tokenIndex - 1] : null;
        const index = XPathLexer.enclosingParenIndex(result, tokenIndex);
        const typeToken = index > -1 ? result[index].context : undefined;
        if (!typeToken || !(typeToken.tokenType === TokenLevelState.simpleType || typeToken.tokenType === TokenLevelState.nodeType)) {
            return;
        }
        const isFirstInParam = actualLastToken?.charType === CharLevelState.lB || actualLastToken?.value === ',';
        if (typeToken.value === 'record') {
            if (isFirstInParam && newToken.value !== '*') {
                // field name
                newToken.tokenType = TokenLevelState.nodeNameTest;
            } else if (newToken.value === 'as' && prevToken.value === '?' && prevToken.tokenType === TokenLevelState.operator) {
                // after an optional field name: a? as xs:string
                newToken.tokenType = TokenLevelState.operator;
            }
        } else if (isFirstInParam && newToken.tokenType === TokenLevelState.nodeNameTest &&
            (typeToken.value === 'map' || typeToken.value === 'array' || typeToken.value === 'function' || typeToken.value === 'fn')) {
            // e.g. instance of function(xs:numeric?) as xs:numeric?
            newToken.tokenType = TokenLevelState.simpleType;
        }
    }

    private conditionallyPopStack(stack: Token[], token: Token) {
        if (stack.length > 0) {
            let [isPart2, matchesPart1] = Data.isPart2andMatchesPart1(stack[stack.length - 1], token);
            const initStackVal = stack.length > 0 ? stack[stack.length - 1].value : '';
            if ((initStackVal === 'return' || initStackVal === 'satisfies') && token.value === ',') {
                stack.pop();
                let validStackValue = null;
                let init = true;
                while (stack.length > 0) {
                    if (init) {
                        init = false;
                        let v = stack[stack.length - 1].value;
                        if (v === ':=' || v === 'in') {
                            validStackValue = v;
                            stack.pop();
                        }
                    } else if (stack[stack.length - 1].value === validStackValue) {
                        stack.pop();
                    } else {
                        break;
                    }
                }
            } else if (isPart2) { if (matchesPart1) { stack.pop(); } else token['error'] = ErrorType.XPathUnexpected; }
        }
    }

    private updateTokenBeforeBrackets(prevToken: Token, isTypeDeclaration = false) {
        if (prevToken.eqNameUri !== undefined && (prevToken.tokenType === TokenLevelState.nodeNameTest || prevToken.tokenType === TokenLevelState.nodeType)) {
            // a function whose name is an EQName, even with the local name of a kind test, e.g. Q{f}attribute('x')
            prevToken.tokenType = TokenLevelState.function;
        } else if (prevToken.tokenType === TokenLevelState.nodeNameTest) {
            if (Data.nodeTypes.indexOf(prevToken.value) > -1) {
                prevToken.tokenType = TokenLevelState.nodeType;
            } else if (Data.nonFunctionConditional.indexOf(prevToken.value) > -1) {
                prevToken.tokenType = TokenLevelState.complexExpression;
            } else if (prevToken.value === 'function') {
                prevToken.tokenType = isTypeDeclaration? TokenLevelState.nodeType : TokenLevelState.anonymousFunction;
            } else if (prevToken.value === 'fn') {
                // XPath 4.0: function type, e.g. fn(xs:string) as xs:integer, or inline function, e.g. fn($a) { $a + 1 }
                prevToken.tokenType = isTypeDeclaration ? TokenLevelState.nodeType : TokenLevelState.anonymousFunction;
            } else if (Data.nonFunctionTypes.includes(prevToken.value)) {
                prevToken.tokenType = TokenLevelState.simpleType;
            } else {
                prevToken.tokenType = TokenLevelState.function;
            }
        } else if (prevToken.tokenType === TokenLevelState.simpleType && (Data.nodeTypes.indexOf(prevToken.value) > -1)) {
            prevToken.tokenType = TokenLevelState.nodeType;
        }
    }

    private setLabelForLastTokenOnly(prevToken: Token | null, currentToken: Token, isTypeDeclaration = false) {
        let currentState = currentToken.charType;

        if (prevToken) {
            if (prevToken.charType === CharLevelState.lName) {
                switch (currentState) {
                    case CharLevelState.lVar:
                        if (Data.rangeVars.indexOf(prevToken.value) > -1) {
                            // every, for, let, some
                            prevToken.tokenType = TokenLevelState.complexExpression;
                        }
                        break;
                    case CharLevelState.lB:
                        this.updateTokenBeforeBrackets(prevToken, isTypeDeclaration);
                        break;
                    case CharLevelState.dSep:
                        if (currentToken.value === '::') {
                            const prevIsLookup = prevToken.tokenType === TokenLevelState.mapNameLookup;
                            if (!prevIsLookup) {
                                if (Data.axes.indexOf(prevToken.value) < 0) {
                                    prevToken['error'] = ErrorType.AxisName;
                                }
                                prevToken.tokenType = TokenLevelState.axisName;
                            }
                        } else if (currentToken.value === '()') {
                            this.updateTokenBeforeBrackets(prevToken, isTypeDeclaration);
                        } else if (currentToken.value === '{}' &&
                            (prevToken.value === 'map' || prevToken.value === 'array')) {
                            prevToken.tokenType = TokenLevelState.operator;
                        }
                        break;
                    case CharLevelState.lBr:
                        if (prevToken.value === 'map' || prevToken.value === 'array') {
                            prevToken.tokenType = TokenLevelState.operator;
                        } else if (!isTypeDeclaration && prevToken.tokenType === TokenLevelState.nodeNameTest && (prevToken.value === 'fn' || prevToken.value === 'function')) {
                            // XPath 4.0 focus function, e.g. fn { @code }
                            prevToken.tokenType = TokenLevelState.anonymousFunction;
                        }
                        break;
                    case CharLevelState.lName:
                        if ((currentToken.value === 'member' || currentToken.value === 'key' || currentToken.value === 'value') && prevToken.value === 'for') {
                            prevToken.tokenType = TokenLevelState.complexExpression;
                        }
                        break;
                }
            } else if (currentState === CharLevelState.sep &&
                prevToken.tokenType === TokenLevelState.string && currentToken.value === ':') {
                prevToken.tokenType = TokenLevelState.mapKey;
            }
        }
    }

    private setLabelsUsingCurrentToken(poppedContext: Token | null | undefined, prevToken: Token | null, currentToken: Token, isTypeDeclaration: boolean, result: Token[]) {
        if (!(prevToken)) {
            prevToken = new BasicToken(',', CharLevelState.sep);
            prevToken.tokenType = TokenLevelState.operator;
        }
        let currentValue = currentToken.value;

        switch (currentToken.charType) {
            case CharLevelState.lName:
                // token is a 'name' that needs resolving:
                // a Name cannot follow a Name -- unless it's like 'instance of'
                switch (prevToken.charType) {
                    case CharLevelState.lName:
                        // previous token was lName and current token is lName
                        if (Data.secondParts.indexOf(currentValue) > -1 && XPathLexer.isPartOperator(prevToken.value, currentValue)) {
                            // castable as etc.
                            prevToken.tokenType = TokenLevelState.operator;
                            currentToken.tokenType = TokenLevelState.operator;
                        } else if (XPathLexer.isTokenTypeEqual(prevToken, TokenLevelState.operator)) {
                            // don't set to name because it may be a function etc.
                            //currentToken.tokenType = TokenLevelState.Name;
                            if (prevToken.value === 'as' || prevToken.value === 'of') {
                                // e.g. castable as xs:integer
                                // TODO: check if value equals xs:integer or element?
                                currentToken.tokenType = TokenLevelState.simpleType;
                            }
                        } else if (prevToken.tokenType === TokenLevelState.nodeNameTest || prevToken.tokenType === TokenLevelState.mapNameLookup || prevToken.tokenType === TokenLevelState.functionNameTest || XPathLexer.isTokenTypeAType(prevToken)) {
                            Data.setAsOperatorIfKeyword(currentToken);
                        }
                        break;
                    case CharLevelState.rB:
                    case CharLevelState.rBr:
                    case CharLevelState.rPr:
                    case CharLevelState.lAttr:
                    case CharLevelState.lNl:
                    case CharLevelState.lVar:
                    case CharLevelState.lSq:
                    case CharLevelState.lDq:
                    case CharLevelState.rBt:
                    case CharLevelState.sBt:
                    case CharLevelState.rLiteralSqEnt:
                    case CharLevelState.rLiteralDqEnt:
                    case CharLevelState.rDqEnt:
                    case CharLevelState.rSqEnt:
                    case CharLevelState.dot:
                        Data.setAsOperatorIfKeyword(currentToken);
                        break;
                    case CharLevelState.dSep:
                        if (prevToken.value === '()' || prevToken.value === '..' || prevToken.value === '[]' || prevToken.value === '{}') {
                            Data.setAsOperatorIfKeyword(currentToken);
                        } else if (prevToken.value === '=?>') {
                            // XPath 4.0 method call: the name is a key of the map, as after '?'
                            currentToken.tokenType = TokenLevelState.mapNameLookup;
                        }
                        break;
                    default: // current token is an lName but previous token was not
                        if (prevToken.tokenType === TokenLevelState.operator && prevToken.value === '?') {
                            currentToken.tokenType = TokenLevelState.mapNameLookup;
                        } else if (prevToken.tokenType === TokenLevelState.mapNameLookup) {
                            // after a wildcard lookup, e.g. every $a in $b?* satisfies ...
                            Data.setAsOperatorIfKeyword(currentToken);
                        } else if (XPathLexer.isTokenTypeUnset(prevToken)
                            && Data.keywords.indexOf(currentValue) > -1) {
                            currentToken.tokenType = TokenLevelState.operator;
                        } else if (XPathLexer.isCharTypeEqual(prevToken, CharLevelState.dSep)
                            && prevToken.value === '()'
                            && Data.keywords.indexOf(currentValue) > -1) {
                            currentToken.tokenType = TokenLevelState.operator;
                        } else if (XPathLexer.isTokenTypeEqual(prevToken, TokenLevelState.operator) &&
                            (prevToken.value === 'as' || prevToken.value === 'of')) {
                            currentToken.tokenType = TokenLevelState.simpleType;
                        }
                        break;
                }
                break;
            case CharLevelState.sep:
                let prevTokenT = prevToken.tokenType;
                let isStar = currentToken.value === '*';
                // after a kind test, e.g. node(): an occurrence indicator in a type, e.g. instance of node()*, otherwise
                // an operator, e.g. text() * 2
                const afterKindTest = prevTokenT === TokenLevelState.nodeType && prevToken.value === '()';
                if (afterKindTest && (isStar || currentToken.value === '?' || currentToken.value === '+')) {
                    if (XPathLexer.isKindTestInType(result, isTypeDeclaration)) {
                        currentToken.charType = CharLevelState.lName;
                        currentToken.tokenType = TokenLevelState.nodeType;
                    }
                } else if (isStar && (
                    (prevTokenT === TokenLevelState.attributeNameTest && (prevToken.value === '@' || prevToken.value.endsWith('*'))) ||
                    prevTokenT === TokenLevelState.uriLiteral)
                ) {
                    // @* (or @ *) or {example.com}* - not after an attribute's name, e.g. @price * @qty, a multiplication
                    currentToken.charType = CharLevelState.lName;
                    currentToken.tokenType = TokenLevelState.nodeType;
                } else if (isStar && prevTokenT === TokenLevelState.operator && prevToken.value === '?') {
                    currentToken.tokenType = TokenLevelState.mapNameLookup;                   
                } else {
                    let possOccurrentIndicator = currentToken.value === '?' || currentToken.value === '+' || isStar;
                    if (possOccurrentIndicator) {
                        if (prevTokenT === TokenLevelState.simpleType && prevToken.length > 1) {
                            // xs:integer? etc
                            currentToken.charType = CharLevelState.lName;
                            currentToken.tokenType = TokenLevelState.simpleType;
                        } else if (prevTokenT === TokenLevelState.operator && (prevToken.value === ')') || prevToken.value === ']') {
                            // ($a) * 9 or count($a) * 8 or abc as map(*)* or $item as node()+
                            if (isTypeDeclaration && prevToken.value === ')' || (
                                // not after a constructor function call, e.g. (xs:dayTimeDuration('P1D')*.)
                                poppedContext && ((poppedContext.tokenType === TokenLevelState.simpleType && !poppedContext.value.includes(':')) || poppedContext.tokenType === TokenLevelState.nodeType ||
                                    (poppedContext.tokenType === TokenLevelState.operator && (poppedContext.value === 'as' || poppedContext.value === 'of'))))) {
                                currentToken.charType = CharLevelState.lName;
                                currentToken.tokenType = TokenLevelState.nodeType;
                            }
                        } else if (isStar && (prevTokenT === TokenLevelState.operator || prevTokenT === TokenLevelState.complexExpression)) {
                            // $a and * or if ($a) then * else book
                            if (prevTokenT === TokenLevelState.operator && prevToken.charType === CharLevelState.dSep && prevToken.value === '()') {
                                // keep the same
                            } else {
                                currentToken.charType = CharLevelState.lName;
                                currentToken.tokenType = TokenLevelState.nodeType;
                            }
                        } else if (prevTokenT === TokenLevelState.nodeType && prevToken.length > 1) {
                            currentToken.charType = CharLevelState.lName;
                            currentToken.tokenType = TokenLevelState.nodeType;
                        }
                    }
                }
                break;
            case CharLevelState.dSep:
                if (currentToken.value === ':*' || currentToken.value === '..') {
                    currentToken.charType = CharLevelState.lName;
                    currentToken.tokenType = TokenLevelState.nodeType;
                } else if (currentToken.value === '()' && prevToken.tokenType === TokenLevelState.nodeType && !Data.fnTypes.includes(prevToken.value) &&
                    // not after the context item: .() is a dynamic call of it, e.g. a function item
                    prevToken.charType !== CharLevelState.dot) {
                    currentToken.charType = CharLevelState.lName;
                    currentToken.tokenType = TokenLevelState.nodeType;
                }
                break;
        }
    }

    testChar(existingState: CharLevelState, isFirstChar: boolean, char: string, nextChar: string, nesting: number) {
        let rv: CharLevelState;

        if (isFirstChar && char === 'Q' && nextChar === '{') {
            rv = CharLevelState.lUri;
            return { rv, nesting };
        }
        switch (char) {
            case '(':
                if (nextChar === ':') {
                    rv = CharLevelState.lC;
                    nesting++;
                } else if (nextChar == ')') {
                    rv = CharLevelState.dSep;
                }
                else {
                    rv = CharLevelState.lB;
                }
                break;
            case '{':
                if (nextChar === '}') {
                    rv = CharLevelState.dSep;
                } else {
                    rv = CharLevelState.lBr;
                }
                break;
            case '[':
                if (nextChar === ']') {
                    rv = CharLevelState.dSep;
                } else {
                    rv = CharLevelState.lPr;
                }
                break;
            case ')':
                rv = CharLevelState.rB;
                break;
            case ']':
                rv = CharLevelState.rPr;
                break;
            case '}':
                rv = CharLevelState.rBr;
                break;
            case '\'':
                rv = CharLevelState.lSq;
                break;
            case '\"':
                rv = CharLevelState.lDq;
                break;
            case '`':
                rv = CharLevelState.lBt;
                break;
            case ' ':
            case '\t':
                rv = CharLevelState.lWs;
                this.wsCharNumber++;
                break;
            case '\r':
                rv = CharLevelState.lWs;
                break;
            case '\n':
                this.deferWsNewLine = true;
                rv = CharLevelState.lWs;
                break;
            case '+':
                rv = CharLevelState.sep;
                break;
            case '&':
                rv = (this.entityRefOn) ? CharLevelState.lEnt : existingState;
                break;
            default:
                let doubleChar = char + nextChar;
                if (doubleChar === '*:') {
                    rv = CharLevelState.lName;
                } else if ((nextChar) && Data.doubleSeps.indexOf(doubleChar) > -1) {
                    rv = CharLevelState.dSep;
                    break;
                } else if (Data.separators.indexOf(char) > -1) {
                    let isDot = char === '.';
                    if (isDot && !!(nextChar) && XPathLexer.isDigit(nextChar.charCodeAt(0))) {
                        rv = CharLevelState.lNl;
                    } else if (isDot) {
                        rv = CharLevelState.dot;
                    } else {
                        rv = CharLevelState.sep;
                    }
                } else if (isFirstChar) {
                    let charCode = char.charCodeAt(0);
                    let nextCharCode = (nextChar) ? nextChar.charCodeAt(0) : -1;
                    // check 'dot' char:
                    if (charCode === 46) {
                        if (nextCharCode === 46) {
                            // '..' parent axis
                            rv = CharLevelState.dSep;
                        } else {
                            rv = XPathLexer.isDigit(nextCharCode) ? CharLevelState.lNl : CharLevelState.dot;
                        }
                    } else if (XPathLexer.isDigit(charCode)) {
                        rv = CharLevelState.lNl;
                    } else if (char === '$') {
                        rv = CharLevelState.lVar;
                    } else if (char === '@') {
                        if (nextChar === '*') nesting = -1;
                        rv = CharLevelState.lAttr;
                    } else {
                        rv = CharLevelState.lName;
                    }
                } else {
                    rv = existingState;
                }
        }
        return { rv, nesting };
    }

    private static isDigit(charCode: number) {
        return charCode > 47 && charCode < 58;
    }

    public static isCharTypeEqual(token: Token | null, type2: CharLevelState): boolean {
        return token ? token.charType === type2 : false;
    }

    private static isTokenTypeEqual(token: Token, type2: TokenLevelState): boolean {
        return token.tokenType === type2;
    }

    private static isTokenTypeAType(token: Token): boolean {
        return token.tokenType === TokenLevelState.simpleType ||
            token.tokenType === TokenLevelState.nodeType;
    }

    private static isTokenTypeUnset(token: Token): boolean {
        return token.tokenType.valueOf() === TokenLevelState.Unset.valueOf();
    }
}

export enum ErrorType {
    None,
    AxisName,
    UnusedVariable,
    UnresolvedVarReference,
    DuplicateVarName,
    DuplicateFnName,
    DuplicateParameterName,
    DuplicateTemplateName,
    DuplicateAccumulatorName,
    ElementNesting,
    ElementNestingX,
    ParentLessText,
    ProcessingInstructionName,
    MultiRoot,
    XMLName,
    XMLNameList,
    XMLSyntax,
    XSLTName,
    XSLTInstrUnexpected,
    XSLTAttrUnexpected,
    XPathTypeName,
    XPathNumber,
    XSLTPrefix,
    MissingTemplateParam,
    IterateParamInvalid,
    MissingPrefixInList,
    AnonymousFunctionSyntax,
    TemplateNameUnresolved,
    XSpecFunctionUnresolved,
    XSpecNotPublic,
    TemplateModeUnresolved,
    AttributeSetUnresolved,
    AccumulatorNameUnresolved,
    XMLDeclaration,
    XPathName,
    EntityName,
    XPathFunction,
    XPathTypeFullArity,
    XPathTypeEmptyArity,
    XPathFunctionParseHtml,
    XPathFunctionXdmDebug,
    XSLTFunctionNamePrefix,
    XSLTFunctionNameShadowsBuiltin,
    FunctionResultEmpty,
    XPathEmpty,
    XPathFunctionNamespace,
    XPathFunctionUnexpected,
    XPathOperatorUnexpected,
    XPathPrefix,
    XPathKeyword,
    XPathExpectedComplex,
    XMLXMLNS,
    XMLAttributeName,
    XMLAttributeValueUnexpected,
    XSLTAttributeEmpty,
    XSLTNamesapce,
    XMLAttributeXMLNS,
    XMLAttNameSyntax,
    XMLAttEqualExpected,
    XMLDupllicateAtt,
    XPathUnexpected,
    XPathConditionExpected,
    XPathIfAwaitingThen,
    XPathAwaiting,
    XPathStringLiteral,
    XPathStringLiteralQuote,
    BracketNesting,
    ExpectedElseAfterThen,
    ExpectedDollarAfterComma,
    PopNesting,
    XSLTKeyUnresolved,
    XMLRootMissing,
    DTD,
    FunctionAfterArrowOp,
    MapConstructorRequiresXPath40,
    AxisRequiresXPath40,
    NumberRequiresXPath40,
    TypedBindingRequiresXPath40,
    ForKeyValueRequiresXPath40,
    QNameLiteralRequiresXPath40,
    EnclosedModeName,
    XPathLessThanInAttribute,
    Placeholder,
    XPathLessThanTagStart,
    EnclosedTemplateAttribute,
    EnclosedTemplateMatch,
    ItemTypeRequiresXPath40,
    ChoiceTypeRequiresXPath40,
    ObsoleteItemType,
    ExtensibleRecordType,
    RecordFieldDuplicate,
    EnumValueDuplicate,
    MapKeyDuplicate,
    MapEntryKeyDuplicate,
    PatternOperator,
    UriLiteralUnclosed,
    UriLiteralLocalName,
    UriLiteralPrefix,
    UndeclaredItemType,
    InlineFunctionFnRequiresXPath40,
    FocusFunctionRequiresXPath40,
    KeywordArgumentRequiresXPath40,
    KeywordArgumentUnknown,
    KeywordArgumentDuplicate,
    PositionalArgumentAfterKeyword,
    NamespaceDeclRequiresXPath40,
    NamespaceDeclOrder,
    NamespaceDeclSemicolon,
    OptionalParamRequiresXSLT40,
    RequiredParamAfterOptional,
    RecordFieldMissing,
    EnumValueUnknown,
    ArgumentTypeMismatch,
    SwitchCaseNotEnumValue,
    SwitchCaseDuplicate,
    SwitchCasesMissing,
    SwitchWithoutWhen,
    IterateParamOrder,
    IterateOnCompletionOrder,
    IterateTailPosition,
    ChooseWithoutWhen,
    OtherwiseNotLast,
    SortNotFirst,
    WithParamDuplicate,
    SelectAndContent,
    TemplateWithoutNameOrMatch,
    TemplateAttributeWithoutMatch,
    NoteParamUnknown,
    NoteParamsMissing,
    NoteParamDuplicate,
    NoteFieldUnknown,
    NoteFieldsMissing,
    NoteFieldDuplicate,
    NoteFieldNotApplicable,
    NoteValueUnknown,
    NoteValuesMissing,
    NoteValueDuplicate,
    NoteValueNotApplicable,
    NoteTagNotApplicable,
    NoteVariableUnknown,
    NoteVariablesMissing,
    NoteVariableDuplicate,
    NoteReferenceUnknown,
    NoteRequiresXSLT40,
    SaxonTypeAlias,
    OperatorRequiresXPath40,
    PositionalVariableRequiresXPath40,
    KindTestNameRequiresXPath40,
    FixedNamespacesToken,
    RecordFieldUnknown,
    RecordFieldValueType,
    RecordInstructionFieldMissing,
    RecordInstructionFieldUnknown,
    RecordLookupUnknown,
    AccumulatorNotApplicable,
    ItemTypeDuplicate,
    ItemTypeReservedNamespace,
    ItemTypeCircular,
    OperatorNotSupported,
    NodeTestRequiresXPath40,
    TypeNodeTestNotSupported,
    RecordStepUnknown,
    RecordStepNeedsJtree,
    BracedIfRequiresXPath40,
    MissingContextItemForFn,
    MissingContextItemForPosition,
    MissingContextItemForLast,
    MissingContextItemForInstr,
    MissingContextItemForCallTemplate,
    MissingContextItemGeneral,
    MissingContextItemForCurrent,
    MissingContextItemForRoot,
    MissingContextItemForRootOnly,
    MissingContextItemForGrouping,
    MissingContextItemForMerge,
    MissingContextItemForRegex,
    // a duplicate xsl:map-entry key in an xsl:map with a duplicates attribute
    MapEntryKeyDuplicateHandled,
    // an entity reference to an entity that isn't declared: with no DOCTYPE, or not in its internal subset
    EntityNotDeclared,
    EntityNotDeclaredNoDoctype,
    // a character reference to a character XML doesn't allow, e.g. &#x1; (XML 1.0) or &#0;
    CharRefNotXMLChar,
    // '--' inside an XML comment
    CommentDoubleHyphen,
    // in text, with expand-text off: what looks like a text value template, e.g. {$name}
    TextLooksLikeTvt,
    // the integer literal argument of char() or codepoints-to-string() isn't an XML character, e.g. char(0x1F)
    CodepointNotXMLChar,
    // a key of a built-in function's options map that isn't one of its options: an error (syntax extensions on), or
    // ignored by Saxon
    OptionUnknown,
    OptionUnknownIgnored,
    // an option's value that isn't allowed, or a literal of the wrong type
    OptionValueUnknown,
    OptionValueType,
    // a system-property() name in the XSLT namespace that isn't a system property
    SystemPropertyUnknown,
    // a name in use-character-maps that no xsl:character-map declares, and an xsl:character-map name declared twice
    CharacterMapNameUnresolved,
    DuplicateCharacterMapName,
    // an xsl:apply-templates without a mode, in a template rule whose modes don't include the default mode
    ApplyTemplatesDefaultMode,
    // a template rule's mode that no xsl:apply-templates in the stylesheet's modules applies
    ModeNotApplied,
	MissingXsltAttribute,
    MapEntryNotMap,
    // XSpec: a variable in scope in some of the copies of a shared scenario that x:like makes, not all
    XSpecVariableNotInEveryCopy,
    // XSpec: a variable in scope only as an x:import that isn't found may declare it
    XSpecVariableFromMissingImport,
    // Schematron: a prefix in XPath that isn't declared with sch:ns - the only prefixes SchXslt2 declares
    SchNsPrefix
}

export interface BaseToken {
    line: number;
    startCharacter: number;
    length: number;
    value: string;
    charType?: number;
    tokenType: number;
    context?: BaseToken | null;
    error?: ErrorType;
    nesting?: number;
    referenced?: boolean;
    tagElementId?: number;
    // XPath 4.0: the '|' separating the item types of a choice item type, e.g. (xs:date | xs:time)
    choiceSeparator?: boolean;
    // XPath 4.0 record types: for a quick fix, the text that adds the missing fields to a map constructor
    recordFix?: RecordFix;
    // the local name of an EQName: the Q{...} part before it, e.g. Q{urn:f} for Q{urn:f}double
    eqNameUri?: string;
    // an operator with '<' or '>' written as a character reference, e.g. =&gt; or &lt;= - the value is the operator
    // ('=>' or '<='), the length that of the text as written
    fromReference?: boolean;
}

// a quick fix's edit: inserting the text at the position, or replacing the text up to the end, or replaceLength characters
// - altText is the text for an alternative fix, and alternatives the texts for a fix each, e.g. a field name for an unknown
// one - isMarkup is true for XSLT markup, e.g. attributes, whose quotes are not adjusted for an enclosing attribute value
export interface RecordFix {
    line: number;
    character: number;
    text: string;
    replaceLength?: number;
    altText?: string;
    end?: { line: number, character: number };
    alternatives?: string[];
    isMarkup?: boolean;
}

export interface Token extends BaseToken {
    charType?: CharLevelState;
    tokenType: TokenLevelState;
    context?: Token | null;
    children?: Token[];
    error?: ErrorType;
}

export class Utilities {

    public static minimiseTokens(tokens: Token[]): Token[] {
        let r: Token[] = new Array();
        for (let token of tokens) {
            if (token.charType !== CharLevelState.lWs) {
                delete token.charType;
                delete token.context;
                // delete token.line;
                // delete token.length;
                // delete token.startCharacter;
                r.push(token);
            }
            if (token.children) {
                token.children = this.minimiseTokens(token.children);
            }
        }
        return r;
    }

    public static minimiseTokens2(tokens: Token[]): Token[] {
        let r: Token[] = new Array();
        for (let token of tokens) {
            if (token.charType !== CharLevelState.lWs) {
                delete token.charType;
                delete token.context;
                r.push(token);
            }
            if (token.children) {
                token.children = this.minimiseTokens2(token.children);
            }
        }
        return r;
    }
}

class BasicToken implements Token {
    line = 0;
    startCharacter = 0;
    length = 0;
    value: string;
    charType: CharLevelState;
    tokenType: TokenLevelState;
    fromReference?: boolean;

    constructor(value: string, type: CharLevelState, isTypeDeclaration = false) {
        this.value = value;
        this.charType = type;
        switch (type) {
            case CharLevelState.lWs:
                this.tokenType = TokenLevelState.Whitespace;
                break;
            case CharLevelState.lName:
                if (isTypeDeclaration) {
                    this.tokenType = TokenLevelState.simpleType;
                } else {
                    this.tokenType = TokenLevelState.nodeNameTest;
                }
                break;
            case CharLevelState.dSep:
                this.tokenType = value === ':=' ? TokenLevelState.complexExpression : TokenLevelState.operator;
                break;
            case CharLevelState.dot:
                this.tokenType = TokenLevelState.nodeType;
                break;
            case CharLevelState.sep:
            case CharLevelState.lB:
            case CharLevelState.lBr:
            case CharLevelState.lPr:
            case CharLevelState.rB:
            case CharLevelState.rBr:
            case CharLevelState.rPr:
                this.tokenType = TokenLevelState.operator;
                break;
            case CharLevelState.lAttr:
                this.tokenType = TokenLevelState.attributeNameTest;
                break;
            case CharLevelState.lNl:
                this.tokenType = TokenLevelState.number;
                break;
            case CharLevelState.lVar:
                this.tokenType = TokenLevelState.variable;
                break;
            case CharLevelState.lSq:
            case CharLevelState.lDq:
            case CharLevelState.lBt:
            case CharLevelState.mBt:
            case CharLevelState.rBt:
            case CharLevelState.sBt:
            case CharLevelState.lSqEnt:
            case CharLevelState.lDqEnt:
            case CharLevelState.rDqEnt:
            case CharLevelState.rSqEnt:
            case CharLevelState.rLiteralSqEnt:
            case CharLevelState.rLiteralDqEnt:
                this.tokenType = TokenLevelState.string;
                break;
            case CharLevelState.lUri:
                this.tokenType = TokenLevelState.uriLiteral;
                break;
            case CharLevelState.lC:
                this.tokenType = TokenLevelState.comment;
                break;
            case CharLevelState.lLiteralSqEnt:
            case CharLevelState.lLiteralDqEnt:
                this.tokenType = TokenLevelState.entityRef;
                break;
            default:
                this.tokenType = TokenLevelState.Unset;
                break;
        }
    }
}

class FlattenedToken implements Token {
    line = 0;
    startCharacter = 0;
    length = 0;
    value: string;
    charType: CharLevelState;
    tokenType: TokenLevelState;
    context: Token | null;

    constructor(value: string, type: CharLevelState, context: Token | null) {
        this.value = value;
        this.charType = type;
        this.tokenType = TokenLevelState.operator;
        this.context = context;
    }
}
