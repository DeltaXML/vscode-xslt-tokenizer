<p:declare-step xmlns:p="http://www.w3.org/ns/xproc" xmlns:my="urn:my" xmlns:cx="http://xmlcalabash.com/ns/extensions" version="3.1">
  <p:import href="lib.xpl"/>
  <p:output port="result" sequence="true"/>
  <p:declare-step type="my:mark" name="inner">
    <p:input port="source"/><p:output port="result"/>
    <p:add-attribute match="/*" attribute-name="m" attribute-value="1"/>
  </p:declare-step>
  <p:add-attribute match="/*" attribute-name="one" attribute-value="1"><p:with-input pipe="result@late"/></p:add-attribute>
  <p:add-attribute match="/*" attribute-name="skipped" attribute-value="1" use-when="false()"/>
  <my:mark><p:with-input pipe="@late2"/></my:mark>
  <p:add-attribute name="late" match="/*" attribute-name="two" attribute-value="1"><p:with-input><p:inline><z><b/><b/></z></p:inline></p:with-input></p:add-attribute>
  <my:mark name="late2"><p:with-input pipe="@late"/></my:mark>
  <p:for-each>
    <p:with-input select="//b"/>
    <my:mark/>
    <my:mark/>
    <my:lib/>
    <p:if test="p:iteration-position() = 2"><p:identity/></p:if>
  </p:for-each>
  <p:wrap-sequence wrapper="all"/>
  <p:viewport match="b"><p:add-attribute match="/*" attribute-name="v" attribute-value="1"/></p:viewport>
  <p:try><p:error code="my:e"><p:with-input><e/></p:with-input></p:error><p:catch><p:identity><p:with-input><c/></p:with-input></p:identity></p:catch><p:finally><p:identity><p:with-input><f/></p:with-input></p:identity><p:sink/></p:finally></p:try>
</p:declare-step>
