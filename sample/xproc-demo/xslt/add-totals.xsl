<?xml version="1.0" encoding="UTF-8"?>
<!-- Step 1: adds a total to each order line -->
<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
                xmlns:xs="http://www.w3.org/2001/XMLSchema"
                exclude-result-prefixes="#all"
                version="3.0">

  <xsl:mode on-no-match="shallow-copy"/>

  <xsl:template match="line">
    <xsl:copy>
      <xsl:copy-of select="@*"/>
      <xsl:attribute name="total" select="xs:decimal(@price) * xs:integer(@qty)"/>
    </xsl:copy>
  </xsl:template>

</xsl:stylesheet>
