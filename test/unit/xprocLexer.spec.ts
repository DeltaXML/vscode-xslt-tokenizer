import { expect } from 'chai';
import { XslLexer, GlobalInstructionType } from '../../src/xslLexer';
import { TokenLevelState } from '../../src/xpLexer';
import { XProcConfiguration } from '../../src/languageConfigurations';

// The lexer and XProc 3: which attributes are XPath, or attribute value templates - and value templates in inline content
describe('XslLexer: XProc', () => {
    const xmlStart = Object.keys(TokenLevelState).length / 2;
    const lex = (xpl: string) => {
        const lexer = new XslLexer(XProcConfiguration.configuration);
        return { lexer, tokens: lexer.analyse(xpl) };
    };
    const variables = (xpl: string) => lex(xpl).tokens.filter((t) => t.tokenType === TokenLevelState.variable)
        .map((t) => xpl.split('\n')[t.line].substr(t.startCharacter, t.length));
    const xpathCount = (xpl: string) => lex(xpl).tokens.filter((t) => t.tokenType < xmlStart).length;
    const pipeline = (body: string, attributes = ' version="3.1"') => `<p:declare-step xmlns:p="http://www.w3.org/ns/xproc" xmlns:ex="urn:ex" xmlns:cx="http://xmlcalabash.com/ns/extensions"${attributes}>${body}</p:declare-step>`;

    it('XPath: select, test, match, values and use-when', () => {
        expect(variables(pipeline(`<p:variable name="a" select="$b"/><p:if test="$c" use-when="$d"/><p:viewport match="x[$e]"/><p:option name="o" values="($f)"/>`)))
            .to.deep.equal(['$b', '$c', '$d', '$e', '$f']);
    });

    it('a step\'s options are attribute value templates, but one that\'s a map is XPath', () => {
        expect(variables(pipeline('<p:delete match="{$a}" name="{$n}"/><p:delete match="$b"/><p:xslt parameters="map{\'x\': $c}" message="{$d}"/>'))).to.deep.equal(['$a', '$c', '$d']);
    });

    it('a step in another namespace: by the type its declaration gives each option', () => {
        const declaration = '<p:declare-step type="ex:s"><p:option name="m" as="map(*)?"/><p:option name="t" as="xs:string"/></p:declare-step>';
        expect(variables(pipeline(declaration + '<ex:s m="$a" t="$b"/><ex:s t="{$c}" p:message="{$d}" cx:x="{$e}"/>'))).to.deep.equal(['$a', '$c', '$d']);
        expect(variables(pipeline('<cx:python variables="$a" args="$b"/><ex:imported m="map{1:$c}" t="v{$d}"/>'))).to.deep.equal(['$a', '$c', '$d']);
    });

    it('inline content: value templates, unless they\'re turned off', () => {
        const inline = (attributes: string, content: string) => pipeline(`<p:identity><p:with-input><p:inline${attributes}>${content}</p:inline></p:with-input></p:identity>`);
        expect(variables(inline('', '<d a="{$a}">{$b}</d>'))).to.deep.equal(['$a', '$b']);
        expect(variables(inline(' expand-text="false"', '<d a="{$a}">{$b}<e p:inline-expand-text="true" f="{$c}">{$d}</e></d>'))).to.deep.equal(['$c', '$d']);
        expect(variables(inline('', '<d p:inline-expand-text="false">{$a}</d>{$b}'))).to.deep.equal(['$b']);
    });

    it('an implicit inline, whose elements aren\'t steps - and a pipeline as a document', () => {
        expect(variables(pipeline('<p:identity><p:with-input><ex:doc name="{$a}">{$b}</ex:doc></p:with-input></p:identity>'))).to.deep.equal(['$a', '$b']);
        expect(variables(pipeline('<p:run><p:with-input><p:inline expand-text="false"><p:variable name="x" select="$a"/></p:inline></p:with-input></p:run><p:if test="$b"/>'))).to.deep.equal(['$b']);
    });

    it('nothing in p:documentation, p:pipeinfo or XProc 1.0 value templates', () => {
        expect(xpathCount(pipeline('<p:documentation><d a="{$a}">{$b}</d></p:documentation><p:pipeinfo><p:if test="$c"/></p:pipeinfo>'))).to.equal(0);
        expect(xpathCount(pipeline('<p:delete match="{$a}"/><p:identity><p:input port="source"><p:inline><d>{$b}</d></p:inline></p:input></p:identity>', ' version="1.0"'))).to.equal(0);
    });

    it('with another prefix, or none', () => {
        expect(variables('<declare-step xmlns="http://www.w3.org/ns/xproc" version="3.0"><if test="$a"/></declare-step>')).to.deep.equal(['$a']);
        expect(variables('<xp:library xmlns:xp="http://www.w3.org/ns/xproc" version="3.0"><xp:option name="o" select="$a"/></xp:library>')).to.deep.equal(['$a']);
    });

    it('imports, and XML Calabash\'s functions for step types', () => {
        const { lexer } = lex(pipeline('<p:import href="lib.xpl"/><p:import-functions href="f.xsl"/><p:import-functions href="f.xqy"/><p:input port="source"/><p:option name="o"/>', ' type="ex:main" version="3.1"'));
        expect(lexer.globalInstructionData.map((g) => `${GlobalInstructionType[g.type]} ${g.name} ${g.idNumber}`)).to.deep.equal(['Include lib.xpl 0', 'Import f.xsl 0', 'Function ex:main 1', 'Function ex:main 2']);
    });
});
