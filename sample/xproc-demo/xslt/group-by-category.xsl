<?xml version="1.0" encoding="UTF-8"?>
<!-- Step 2: groups the lines of all orders by category, each with its total -->
<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
                xmlns:xs="http://www.w3.org/2001/XMLSchema"
                exclude-result-prefixes="#all"
                version="3.0">

  <xsl:template match="/orders">
    <sales>
      <xsl:for-each-group select="order/line" group-by="@category">
        <xsl:sort select="current-grouping-key()"/>
        <category name="{current-grouping-key()}" total="{sum(current-group()/xs:decimal(@total))}">
          <xsl:for-each select="current-group()">
            <item product="{@product}" customer="{../@customer}" total="{@total}"/>
          </xsl:for-each>
        </category>
      </xsl:for-each-group>
    </sales>
  </xsl:template>

</xsl:stylesheet>
