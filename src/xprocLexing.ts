/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */

// XProc 3: which elements of a pipeline are XProc's, and how each attribute is read - as XPath, a sequence type, an
// attribute value template or just a value. From the XProc 3.1 specification, its schema (xproc31.rng) and step library
// (steps.xpl) - and, where it's implementation-defined, as XML Calabash 3 does. No dependency on vscode, as for the lexer
import { parseXml, XmlElement } from './xspecXml';

// an element in the lexer's stack
export interface XProcElement {
	// an XProc element, a step in another namespace, e.g. ex:my-step, inline content - a document, whatever its elements'
	// names - or within p:documentation or p:pipeinfo, which a processor ignores
	role: 'xproc' | 'step' | 'inline' | 'ignored';
	// what its children are - with bindings, as in p:with-input, an element that isn't XProc's is an implicit inline
	children: 'pipeline' | 'bindings' | 'inline' | 'ignored';
}

export enum XProcAttribute {
	Value,
	XPath,
	Type,
	Avt,
	ExpandText,
	Xmlns,
	// the href of p:import or p:import-functions
	Href
}

interface CoreAttributes { xpath?: string[], avt?: string[], type?: string[] }

export class XProcLexing {
	public static readonly namespace = 'http://www.w3.org/ns/xproc';

	private static readonly bindings = ['with-input', 'input', 'output', 'variable', 'with-option', 'run-input', 'run-option'];

	// the elements that aren't atomic steps, with their attributes that aren't just values
	private static readonly core: { [name: string]: CoreAttributes } = {
		'declare-step': {}, 'library': {}, 'pipeline': {}, 'import': {}, 'import-functions': {}, 'pipe': {}, 'empty': {},
		'documentation': {}, 'pipeinfo': {},
		'for-each': { avt: ['message'] }, 'choose': { avt: ['message'] }, 'otherwise': { avt: ['message'] }, 'group': { avt: ['message'] },
		'try': { avt: ['message'] }, 'catch': { avt: ['message'] }, 'finally': { avt: ['message'] },
		'viewport': { xpath: ['match'], avt: ['message'] },
		'when': { xpath: ['test'], avt: ['message'] },
		'if': { xpath: ['test'], avt: ['message'] },
		'input': { xpath: ['select'], avt: ['href'] },
		'with-input': { xpath: ['select'], avt: ['href'] },
		'output': { xpath: ['serialization'], avt: ['href'] },
		'variable': { xpath: ['select'], avt: ['href'], type: ['as'] },
		'with-option': { xpath: ['select'], avt: ['href'], type: ['as'] },
		'run-input': { xpath: ['select'], avt: ['href'] },
		'run-option': { xpath: ['select'], avt: ['href'], type: ['as'] },
		'option': { xpath: ['select', 'values'], type: ['as'] },
		'inline': { xpath: ['document-properties'] },
		'document': { xpath: ['document-properties', 'parameters'], avt: ['href'] }
	};

	// a step's attribute for an option whose type is a map or an array is XPath, not an attribute value template - these are
	// those of the standard steps, with XML Calabash's additions, then its own steps
	private static readonly mapOptions: { [step: string]: string[] } = {
		'archive': ['parameters'], 'archive-manifest': ['override-content-types', 'parameters'], 'cast-content-type': ['parameters'],
		'compare': ['parameters'], 'compress': ['parameters', 'serialization'], 'css-formatter': ['parameters'],
		'dfdl-parse': ['parameters', 'variables'], 'dfdl-unparse': ['parameters', 'variables'], 'directory-list': ['override-content-types'],
		'encode': ['serialization'], 'file-info': ['override-content-types'], 'hash': ['parameters'],
		'http-request': ['auth', 'headers', 'parameters', 'serialization'], 'ixml': ['parameters'], 'invisible-xml': ['parameters'],
		'load': ['document-properties', 'parameters'], 'markdown-to-html': ['parameters'], 'os-exec': ['serialization'], 'pack': ['attributes'],
		'send-mail': ['auth', 'parameters', 'serialization'], 'set-attributes': ['attributes'], 'set-properties': ['properties'],
		'store': ['serialization'], 'unarchive': ['override-content-types', 'parameters'], 'uncompress': ['parameters'], 'uuid': ['parameters'],
		'validate-with-dtd': ['serialization'], 'validate-with-json-schema': ['parameters'], 'validate-with-nvdl': ['parameters'],
		'validate-with-relax-ng': ['parameters'], 'validate-with-schematron': ['parameters'], 'validate-with-xml-schema': ['parameters'],
		'wrap': ['attributes'], 'wrap-sequence': ['attributes'], 'www-form-urlencode': ['parameters'], 'xquery': ['parameters'],
		'xsl-formatter': ['parameters'], 'xslt': ['parameters', 'static-parameters', 'template-parameters', 'template-tunnel-parameters']
	};
	private static readonly calabashMapOptions: { [step: string]: string[] } = {
		'asciidoctor': ['attributes', 'parameters'], 'basex': ['parameters'], 'ditaa': ['parameters'], 'epubcheck': ['parameters'],
		'elemental': ['parameters', 'query-parameters', 'query-properties'], 'exist-db': ['parameters', 'query-parameters', 'query-properties'],
		'expand-templates': ['variables'], 'find': ['override-content-types'], 'javascript': ['options', 'parameters', 'variables'],
		'jsonpath': ['parameters'], 'markup-blitz': ['parameters'], 'mathml-to-svg': ['parameters'], 'metadata-extractor': ['properties'],
		'pebble': ['context'], 'plantuml': ['parameters'], 'polyglot': ['options', 'parameters', 'variables'],
		'python': ['options', 'parameters', 'variables'], 'selenium': ['capabilities'], 'tesseract': ['variables'],
		'trang': ['namespaces', 'result-parameters', 'source-parameters'], 'trang-files': ['namespaces', 'result-parameters', 'source-parameters'],
		'unique-id': ['parameters'], 'xpath': ['parameters']
	};
	private static readonly calabashNamespaces = ['http://xmlcalabash.com/ns/extensions', 'http://exproc.org/proposed/steps', 'http://exproc.org/ns/steps'];

	// XProc's XPath functions, with their numbers of arguments
	public static readonly functions = ['document-properties#1', 'document-property#2', 'function-library-importable#1', 'iteration-position#0',
		'iteration-size#0', 'lookup-uri#1', 'step-available#1', 'system-property#1', 'urify#1', 'urify#2', 'version-available#1',
		'xpath-version-available#1'];

	// XProc 1.0: its attributes and text have no value templates
	public readonly isVersion1: boolean;
	// for each step type declared in the file, as it's written: its options whose type is a map or an array
	private readonly declaredSteps = new Map<string, Set<string>>();
	private readonly calabashPrefixes = new Set<string>();

	constructor(text: string) {
		const root = parseXml(text);
		this.isVersion1 = XProcLexing.isVersion1Root(root);
		root?.attributes.forEach((value, name) => {
			if (name.startsWith('xmlns:') && XProcLexing.calabashNamespaces.includes(value)) {
				this.calabashPrefixes.add(name.substring(6));
			}
		});
		XProcLexing.steps(root).forEach((step) => {
			const type = step.attributes.get('type')?.trim();
			if (type) {
				const isMap = (option: XmlElement) => /^\s*(?:map|array)\s*\(/.test(option.attributes.get('as') ?? '');
				this.declaredSteps.set(type, new Set(XProcLexing.childrenNamed(step, 'option').filter(isMap).map((option) => option.attributes.get('name')?.trim() ?? '')));
			}
		});
	}

	public static isVersion1Root(root: XmlElement | undefined): boolean {
		return /^\s*1(\.\d+)?\s*$/.test(root?.attributes.get('version') ?? '');
	}

	public static localName(name: string): string {
		return name.substring(name.indexOf(':') + 1);
	}

	public static childrenNamed(element: XmlElement, localName: string): XmlElement[] {
		const prefix = element.name.substring(0, element.name.indexOf(':') + 1);
		return element.children.filter((child) => child.name === prefix + localName);
	}

	// the p:declare-step elements of a pipeline or library: the outermost element, and those nested in one
	public static steps(root: XmlElement | undefined): XmlElement[] {
		if (!root) {
			return [];
		}
		const nested = XProcLexing.childrenNamed(root, 'declare-step').flatMap((step) => XProcLexing.steps(step));
		return XProcLexing.localName(root.name) === 'declare-step' ? [root, ...nested] : nested;
	}

	// an element, from its parent. isXProcName: its name has the prefix of the XProc elements
	public static element(parent: XProcElement | undefined, isXProcName: boolean, localName: string): XProcElement {
		const position = parent?.children ?? 'pipeline';
		if (position === 'ignored' || position === 'inline') {
			// in p:inline, an XProc element too is part of the document, e.g. a pipeline for p:run
			return { role: position, children: position };
		} else if (isXProcName) {
			return {
				role: 'xproc', children: localName === 'documentation' || localName === 'pipeinfo' ? 'ignored' :
					localName === 'inline' ? 'inline' : XProcLexing.bindings.includes(localName) ? 'bindings' : 'pipeline'
			};
		}
		return position === 'bindings' ? { role: 'inline', children: 'inline' } : { role: 'step', children: 'pipeline' };
	}

	// how an attribute's value is read. elementName: the local name of an XProc element, or a step's name as it's written.
	// value: the text from the attribute's '=' on
	public attribute(element: XProcElement, elementName: string, attribute: string, prefix: string, value: string): XProcAttribute {
		if (attribute === 'xmlns' || attribute.startsWith('xmlns:')) {
			return XProcAttribute.Xmlns;
		}
		const avt = this.isVersion1 ? XProcAttribute.Value : XProcAttribute.Avt;
		const xprocName = prefix && attribute.startsWith(prefix + ':') ? attribute.substring(prefix.length + 1) : undefined;
		switch (element.role) {
			case 'ignored':
				return XProcAttribute.Value;
			case 'inline':
				return xprocName === 'inline-expand-text' || (attribute === 'inline-expand-text' && prefix !== '' && elementName.startsWith(prefix + ':')) ? XProcAttribute.ExpandText :
					xprocName === 'use-when' ? XProcAttribute.XPath : avt;
			case 'step':
				if (attribute.includes(':')) {
					// not an option: XProc's attributes for any step - or an extension attribute, e.g. cx:assertions
					return xprocName === 'use-when' ? XProcAttribute.XPath : xprocName === 'expand-text' ? XProcAttribute.ExpandText :
						xprocName === 'message' ? avt : XProcAttribute.Value;
				}
				return attribute === 'name' ? XProcAttribute.Value : this.isMapOption(elementName, attribute, value) ? XProcAttribute.XPath : avt;
		}
		if (attribute === 'use-when') {
			return XProcAttribute.XPath;
		} else if (attribute === 'expand-text') {
			return XProcAttribute.ExpandText;
		} else if (attribute === 'name' || attribute.includes(':')) {
			return XProcAttribute.Value;
		} else if (attribute === 'href' && (elementName === 'import' || elementName === 'import-functions')) {
			return XProcAttribute.Href;
		}
		const core = Object.prototype.hasOwnProperty.call(XProcLexing.core, elementName) ? XProcLexing.core[elementName] : undefined;
		if (core) {
			return core.xpath?.includes(attribute) ? XProcAttribute.XPath : core.type?.includes(attribute) ? XProcAttribute.Type :
				core.avt?.includes(attribute) ? avt : XProcAttribute.Value;
		}
		// an atomic step: its options
		return attribute === 'depends' || attribute === 'timeout' ? XProcAttribute.Value :
			XProcLexing.mapOptions[elementName]?.includes(attribute) ? XProcAttribute.XPath : avt;
	}

	private isMapOption(step: string, option: string, value: string): boolean {
		const declared = this.declaredSteps.get(step);
		if (declared) {
			return declared.has(option);
		}
		const colon = step.indexOf(':');
		if (this.calabashPrefixes.has(step.substring(0, colon)) && XProcLexing.calabashMapOptions[step.substring(colon + 1)]) {
			return XProcLexing.calabashMapOptions[step.substring(colon + 1)].includes(option);
		}
		// a step an imported library declares: its option's type isn't known here, so by the value - a map or an array, or
		// only a variable reference, which an attribute value template would have in braces
		return /^\s*=?\s*["']\s*(?:(?:map|array)\s*\{|\$[\w.:-]+\s*["'])/.test(value);
	}
}
