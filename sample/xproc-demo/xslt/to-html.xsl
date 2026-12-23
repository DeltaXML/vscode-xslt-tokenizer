<?xml version="1.0" encoding="UTF-8"?>
<!-- Step 3: an HTML page, with a table for each category -->
<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
                xmlns:xs="http://www.w3.org/2001/XMLSchema"
                exclude-result-prefixes="#all"
                expand-text="yes"
                version="3.0">

  <!-- set by the pipeline, from its own option -->
  <xsl:param name="title" as="xs:string" select="'Sales'"/>

  <xsl:template match="/sales">
    <html lang="en">
      <head>
        <title>{$title}</title>
        <style xsl:expand-text="no">
          body { font-family: sans-serif; margin: 2em; }
          table { border-collapse: collapse; width: 28em; }
          th, td { border-bottom: 1px solid #ccc; padding: 0.4em; text-align: left; }
          .total { text-align: right; }
        </style>
      </head>
      <body>
        <h1>{$title}</h1>
        <xsl:apply-templates select="category"/>
      </body>
    </html>
  </xsl:template>

  <xsl:template match="category">
    <h2>{@name}: {format-number(@total, '0.00')}</h2>
    <table>
      <tr>
        <th>Product</th>
        <th>Customer</th>
        <th class="total">Total</th>
      </tr>
      <xsl:apply-templates select="item"/>
    </table>
  </xsl:template>

  <xsl:template match="item">
    <tr>
      <td>{@product}</td>
      <td>{@customer}</td>
      <td class="total">{format-number(@total, '0.00')}</td>
    </tr>
  </xsl:template>

</xsl:stylesheet>
