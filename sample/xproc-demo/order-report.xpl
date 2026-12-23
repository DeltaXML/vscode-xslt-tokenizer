<?xml version="1.0" encoding="UTF-8"?>
<!-- Orders to an HTML report, with three stylesheets: the result of each is the source of the next -->
<p:declare-step xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema" name="order-report" version="3.1">
  <p:input port="source"/>
  <p:output port="result" serialization="map { 'method': 'html', 'version': '5' }"/>
  <p:option name="title" as="xs:string" select="'Sales by category'"/>

  <!-- 1: a total for each order line -->
  <p:xslt name="add-totals">
    <p:with-input port="stylesheet" href="xslt/add-totals.xsl"/>
  </p:xslt>

  <!-- 2: the lines of all orders, grouped by category -->
  <p:xslt name="group-lines">
    <p:with-input port="stylesheet" href="xslt/group-by-category.xsl"/>
  </p:xslt>

  <!-- 3: a table for each category -->
  <p:xslt name="to-html" parameters="map { 'title': $title }">
    <p:with-input port="stylesheet" href="xslt/to-html.xsl"/>
  </p:xslt>
</p:declare-step>
