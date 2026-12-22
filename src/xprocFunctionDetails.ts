/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import { FunctionCompletionData } from './xsltTokenCompletions';

// XProc 3's XPath functions, for completion and hover - those in XProcLexing.functions
export const xprocFunctionData: FunctionCompletionData[] = [
	{ name: 'p:document-properties', signature: 'p:document-properties( $doc as item() ) as map(xs:QName, item()*)', description: 'Returns the properties of a document, e.g. its `base-uri` and `content-type`.' },
	{ name: 'p:document-property', signature: 'p:document-property( $doc as item(), $key as item() ) as item()*', description: 'Returns the value of a property of a document, or an empty sequence if it has none with that name.' },
	{ name: 'p:function-library-importable', signature: 'p:function-library-importable( $library-type as xs:string ) as xs:boolean', description: 'Returns true if functions can be imported, with `p:import-functions`, from a library of the content type.' },
	{ name: 'p:iteration-position', signature: 'p:iteration-position( ) as xs:integer', description: 'Returns the position of the current document in the sequence that a `p:for-each` or `p:viewport` processes.' },
	{ name: 'p:iteration-size', signature: 'p:iteration-size( ) as xs:integer', description: 'Returns the number of documents that a `p:for-each` or `p:viewport` processes.' },
	{ name: 'p:lookup-uri', signature: 'p:lookup-uri( $href as xs:anyURI ) as xs:anyURI', description: 'Returns the URI the processor would read for a URI, e.g. as an XML catalog maps it.' },
	{ name: 'p:step-available', signature: 'p:step-available( $step-type as xs:string ) as xs:boolean', description: 'Returns true if the processor can run the step.' },
	{ name: 'p:system-property', signature: 'p:system-property( $property as xs:string ) as xs:string', description: 'Returns the value of a system property, e.g. `p:version`, `p:product-name`, `p:product-version`, `p:episode` or `p:locale`.' },
	{ name: 'p:urify', signature: 'p:urify( $filepath as xs:string, $basedir as xs:string? ) as xs:string', description: 'Returns the URI for a file path, resolved against the base directory if it\'s relative.\n\nOptional argument: basedir' },
	{ name: 'p:version-available', signature: 'p:version-available( $version as xs:string ) as xs:boolean', description: 'Returns true if the processor supports the version of XProc.' },
	{ name: 'p:xpath-version-available', signature: 'p:xpath-version-available( $version as xs:string ) as xs:boolean', description: 'Returns true if the processor supports the version of XPath.' }
];
