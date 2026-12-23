<p:library xmlns:p="http://www.w3.org/ns/xproc" xmlns:my="urn:my" version="3.1">
  <p:declare-step type="my:lib"><p:input port="source"/><p:output port="result"/><p:add-attribute match="/*" attribute-name="lib" attribute-value="1"/><p:identity/></p:declare-step>
</p:library>
