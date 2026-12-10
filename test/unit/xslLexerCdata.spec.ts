import { expect } from 'chai';
import { XslLexer, XSLTokenLevelState, DocumentTypes, LanguageConfiguration } from '../../src/xslLexer';
import { TokenLevelState } from '../../src/xpLexer';

// The XML lexer and the end of a CDATA section: only ']]>' ends it - a ']]' followed by anything else, as in an
// XPath expression 'a[b[1]] < 2', is part of its content, so the '<' that follows does not start a tag
describe('XslLexer: CDATA section end', () => {
    const config: LanguageConfiguration = {
        expressionAtts: [], variableElementNames: [], nativePrefix: 'qz', tvtAttributes: [], nonNativeAvts: false, docType: DocumentTypes.Other
    };
    // XML token types follow the XPath ones
    const xmlStart = Object.keys(TokenLevelState).length / 2;

    // each token as 'type text'
    const tokens = (xml: string) => new XslLexer(config).analyse(xml).map((t) =>
        `${t.tokenType >= xmlStart ? XSLTokenLevelState[t.tokenType - xmlStart] : TokenLevelState[t.tokenType]} ${xml.substr(t.startCharacter, t.length)}`);

    // the tokens of '<a><![CDATA[...]]></a><b/>', whatever the CDATA section's content
    const expected = ['xmlPunctuation <', 'elementName a', 'xmlPunctuation >', 'xmlPunctuation <![CDATA[',
        'xmlPunctuation ]]>', 'xmlPunctuation </', 'elementName a', 'xmlPunctuation >', 'xmlPunctuation <', 'elementName b', 'xmlPunctuation />'];

    for (const content of ['plain', 'a[b[0]] && 1 < 2', ']] < x', 'x ]]', 'x ]]]', 'x ]]]] <y', '] ]> <z', 'a]]b]]c']) {
        it(`content '${content}'`, () => {
            expect(tokens(`<a><![CDATA[${content}]]></a><b/>`)).to.deep.equal(expected);
        });
    }
});
