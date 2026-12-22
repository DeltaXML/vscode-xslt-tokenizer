/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */

// XProc 3: the steps a pipeline can use, with their ports and options - the standard steps and XML Calabash's extension
// steps (see xprocSteps.ts), and those declared in the file or in what it imports - and the elements of XProc that aren't
// atomic steps. Attributes are as XML Calabash 3.1.4 allows them, e.g. timeout, but not message, on p:when. No dependency
// on vscode
import { HrefPaths } from './hrefPaths';
import { XProcElement, XProcLexing } from './xprocLexing';
import { XProcOption, XProcPort, XProcStep, xprocSteps, xprocStepNamespaces } from './xprocSteps';
import { parseXml, XmlElement } from './xspecXml';

export interface XProcCoreElement { description: string, attributes: string[], required?: string[] }

export interface XProcSignature extends XProcStep {
	// the names of its options that are static, which a pipeline using the step can't set
	staticOptions?: string[];
	// where it's declared, when it's not a standard step
	declaredIn?: string;
	// where its p:declare-step starts, in the file that's declared in
	start?: number;
}

// an element of a pipeline, with its role (see XProcLexing.element)
export interface XProcNode {
	element: XmlElement;
	parent?: XProcNode;
	item: XProcElement;
	// its name's namespace is XProc's
	isXProc: boolean;
	localName: string;
	// it or an element it's in has a use-when, so it may not be part of the pipeline
	conditional: boolean;
}

export interface XProcAttributeRange { name: string, start: number, valueStart: number, valueEnd: number }

const connection = ['href', 'pipe', 'exclude-inline-prefixes'];
const flow = ['name', 'message', 'depends', 'timeout'];
const branch = ['name', 'timeout'];

export class XProcSignatures {
	// the attributes of any XProc element, other than xml:*
	public static readonly commonAttributes = ['use-when', 'expand-text'];
	// the attributes of any XProc step
	public static readonly stepAttributes = flow;

	public static readonly core: { [name: string]: XProcCoreElement } = {
		'declare-step': { description: 'Declares a step: its input ports, output ports and options, and the steps it runs. The outermost element of a pipeline.', attributes: ['name', 'type', 'version', 'visibility', 'psvi-required', 'xpath-version', 'exclude-inline-prefixes'] },
		'library': { description: 'Steps, static options and functions to be imported by pipelines with `p:import`.', attributes: ['version', 'psvi-required', 'xpath-version', 'exclude-inline-prefixes'] },
		'import': { description: 'Imports the steps and static options of a library, or the step a pipeline declares.', attributes: ['href'], required: ['href'] },
		'import-functions': { description: 'Imports the functions of an XSLT stylesheet or XQuery module, to use in XPath expressions.', attributes: ['href', 'content-type', 'namespace'], required: ['href'] },
		'input': { description: 'Declares an input port of the step. Its content is the default input.', attributes: ['port', 'primary', 'sequence', 'content-types', 'select', 'href', 'exclude-inline-prefixes'], required: ['port'] },
		'output': { description: 'Declares an output port. What it\'s connected to is the output - by default, the output of the last step.', attributes: ['port', 'primary', 'sequence', 'content-types', 'serialization', ...connection] },
		'option': { description: 'Declares an option: a value set by whoever runs the step, used as a variable.', attributes: ['name', 'as', 'select', 'required', 'static', 'values', 'visibility'], required: ['name'] },
		'variable': { description: 'Declares a variable, in scope for the elements after it.', attributes: ['name', 'as', 'select', 'collection', ...connection], required: ['name', 'select'] },
		'with-input': { description: 'Connects an input port of the step to documents. Without a `port`, it\'s the primary input port.', attributes: ['port', 'select', ...connection] },
		'with-option': { description: 'Sets an option of the step, with an XPath expression.', attributes: ['name', 'as', 'select', 'collection', ...connection], required: ['name', 'select'] },
		'run': { description: 'Runs the pipeline on its input, e.g. one another step creates.', attributes: flow },
		'run-input': { description: 'Connects an input port of the pipeline that `p:run` runs.', attributes: ['port', 'primary', 'select', ...connection], required: ['port'] },
		'run-option': { description: 'Sets an option of the pipeline that `p:run` runs.', attributes: ['name', 'as', 'select', 'static', 'collection', ...connection], required: ['name', 'select'] },
		'pipe': { description: 'Connects to an output port of a step - or an input port of the pipeline - in scope. By default, the primary port of the preceding step.', attributes: ['step', 'port'] },
		'document': { description: 'Connects to the document at a URI.', attributes: ['href', 'content-type', 'document-properties', 'parameters'], required: ['href'] },
		'inline': { description: 'A document that is the content of the element. In its text and attributes, `{…}` is a value template, unless `expand-text` is false.', attributes: ['content-type', 'document-properties', 'encoding', 'exclude-inline-prefixes'] },
		'empty': { description: 'Connects to no documents: an empty sequence.', attributes: [] },
		'for-each': { description: 'Runs its steps for each document of its input.', attributes: flow },
		'viewport': { description: 'Runs its steps for each part of a document that matches, and puts the results in place of the parts.', attributes: ['match', ...flow], required: ['match'] },
		'choose': { description: 'Runs the steps of the first `p:when` whose test is true, or of the `p:otherwise`.', attributes: flow },
		'when': { description: 'The steps of a `p:choose` to run if the test is true.', attributes: ['test', 'collection', ...branch], required: ['test'] },
		'otherwise': { description: 'The steps of a `p:choose` to run if no test is true.', attributes: branch },
		'if': { description: 'Runs its steps if the test is true. Otherwise, its output is its input.', attributes: ['test', 'collection', ...flow], required: ['test'] },
		'group': { description: 'Groups steps, e.g. to limit the scope of a variable.', attributes: flow },
		'try': { description: 'Runs its steps, and if one fails, those of a `p:catch`.', attributes: flow },
		'catch': { description: 'The steps of a `p:try` to run on an error - only those with the given codes, if any. The error is on the `error` port.', attributes: ['code', ...branch] },
		'finally': { description: 'The steps of a `p:try` to run last, whether or not there was an error.', attributes: branch },
		'documentation': { description: 'Documentation for people, which processors ignore.', attributes: [] },
		'pipeinfo': { description: 'Information for a particular processor.', attributes: [] }
	};
	// the core elements that are steps, wherever a step can be
	public static readonly compoundSteps = ['for-each', 'viewport', 'choose', 'if', 'group', 'try', 'run'];

	private static readonly standard = new Map<string, XProcSignature>();
	private static readonly extension = new Map<string, XProcSignature>();
	// what each imported file declares, while its text is the same
	private static readonly importCache = new Map<string, { text: string, steps: [string, XProcSignature][], options: { name: string, start: number }[], imports: string[] }>();

	// for each step type that's in scope: undefined where it's declared more than once
	private readonly steps = new Map<string, XProcSignature | undefined>();
	// the public static options of the libraries imported, each with its file and where its p:option starts
	public readonly importedOptions = new Map<string, { file: string, start: number }>();
	// false when something imported can't be read, so that a step that's not known may still be declared
	public complete = true;

	static {
		xprocSteps.forEach((step) => {
			const [prefix, localName] = step.type.split(':');
			(prefix === 'p' ? XProcSignatures.standard : XProcSignatures.extension).set(XProcSignatures.key(xprocStepNamespaces[prefix], localName), step);
		});
	}

	// the steps in scope for a file. read: the text of a file, or undefined if it can't be read
	constructor(root: XmlElement | undefined, fileName: string | undefined, read: (fileName: string) => string | undefined) {
		if (!root) {
			return;
		}
		XProcLexing.steps(root).forEach((step) => {
			const signature = XProcSignatures.fromDeclaration(step);
			if (signature) {
				this.steps.set(signature[0], this.steps.has(signature[0]) ? undefined : signature[1]);
			}
		});
		const visited = new Set<string>(fileName ? [fileName] : []);
		const importFrom = (href: string, base: string | undefined) => {
			const path = HrefPaths.toPath(href, base);
			if (path === undefined) {
				// XML Calabash has the libraries of its own steps
				const library = [...XProcSignatures.extension].filter(([, step]) => step.library === href);
				library.forEach(([key, step]) => this.steps.set(key, step));
				this.complete = this.complete && library.length > 0;
				return;
			}
			if (visited.has(path)) {
				return;
			}
			visited.add(path);
			const text = read(path);
			if (text === undefined) {
				this.complete = false;
				return;
			}
			const imported = XProcSignatures.declarations(path, text);
			if (!imported) {
				this.complete = false;
				return;
			}
			// one declared in the file itself is used first
			imported.steps.filter(([key]) => !this.steps.has(key)).forEach(([key, step]) => this.steps.set(key, step));
			imported.options.filter(({ name }) => !this.importedOptions.has(name)).forEach(({ name, start }) => this.importedOptions.set(name, { file: path, start }));
			imported.imports.forEach((nested) => importFrom(nested, path));
		};
		[...new Set([root, ...XProcLexing.steps(root)])].flatMap((element) => XProcSignatures.importHrefs(element)).forEach((href) => importFrom(href, fileName));
	}

	// the step an element runs, by its name - undefined when it's not known
	public find(element: XmlElement, name = element.name): XProcSignature | undefined {
		const key = XProcSignatures.keyOf(element, name);
		return XProcSignatures.standard.get(key) ?? this.steps.get(key);
	}

	// a step with the name of the element is declared, though its signature may not be known
	public isDeclared(element: XmlElement): boolean {
		const key = XProcSignatures.keyOf(element, element.name);
		return XProcSignatures.standard.has(key) || this.steps.has(key);
	}

	// the steps declared in the file or imported, with their namespaces
	public declared(): { namespace: string, step: XProcSignature }[] {
		return [...this.steps].filter(([, step]) => !!step).map(([key, step]) => ({ namespace: key.substring(1, key.indexOf('}')), step: step! }));
	}

	public static standardSteps(): XProcSignature[] {
		return [...XProcSignatures.standard.values()];
	}

	// XML Calabash's and EXProc's extension steps, imported or not
	public static extensionSteps(): { namespace: string, step: XProcSignature }[] {
		return [...XProcSignatures.extension].map(([key, step]) => ({ namespace: key.substring(1, key.indexOf('}')), step }));
	}

	public static extensionStep(element: XmlElement): XProcSignature | undefined {
		return XProcSignatures.extension.get(XProcSignatures.keyOf(element, element.name));
	}

	// the namespace a prefix, or '' for none, is bound to at an element
	public static namespaceOf(element: XmlElement | undefined, prefix: string): string {
		const name = prefix ? 'xmlns:' + prefix : 'xmlns';
		for (let e = element; e; e = e.parent) {
			const uri = e.attributes.get(name);
			if (uri !== undefined) {
				return uri.trim();
			}
		}
		return '';
	}

	// a prefix bound to a namespace at an element, with its colon: '' for the default namespace - undefined if there's none
	public static prefixFor(element: XmlElement | undefined, namespace: string): string | undefined {
		for (let e = element; e; e = e.parent) {
			for (const [name, value] of e.attributes) {
				const prefix = name === 'xmlns' ? '' : name.startsWith('xmlns:') ? name.substring(6) : undefined;
				if (prefix !== undefined && value.trim() === namespace && XProcSignatures.namespaceOf(element, prefix) === namespace) {
					return prefix ? prefix + ':' : '';
				}
			}
		}
		return undefined;
	}

	// the elements of a pipeline, in document order, with the role of each
	public static nodes(root: XmlElement | undefined): XProcNode[] {
		const nodes: XProcNode[] = [];
		const add = (element: XmlElement, parent: XProcNode | undefined) => {
			const node = XProcSignatures.node(element, parent);
			nodes.push(node);
			element.children.forEach((child) => add(child, node));
		};
		if (root) {
			add(root, undefined);
		}
		return nodes;
	}

	public static node(element: XmlElement, parent: XProcNode | undefined): XProcNode {
		const isXProc = XProcSignatures.isXProcElement(element);
		const localName = XProcLexing.localName(element.name);
		const conditional = !!parent?.conditional || element.attributes.has('use-when') || [...element.attributes.keys()].some((name) => name.endsWith(':use-when'));
		return { element, parent, item: XProcLexing.element(parent?.item, isXProc, localName), isXProc, localName, conditional };
	}

	// an element within another is XProc's, with the local name
	public static isNamed(element: XmlElement, localName: string): boolean {
		return XProcLexing.localName(element.name) === localName && XProcSignatures.isXProcElement(element);
	}

	public static isXProcElement(element: XmlElement): boolean {
		return XProcSignatures.namespaceOf(element, element.name.substring(0, Math.max(element.name.indexOf(':'), 0))) === XProcLexing.namespace;
	}

	// the innermost element of a text that's cut off, e.g. at the cursor
	public static openNode(text: string): XProcNode | undefined {
		// an element that's closed ends before the space
		const cut = text + ' ';
		let element = parseXml(cut);
		let node: XProcNode | undefined;
		while (element && element.end === cut.length) {
			node = XProcSignatures.node(element, node);
			element = element.children[element.children.length - 1];
		}
		return node;
	}

	public static coreElement(node: XProcNode): XProcCoreElement | undefined {
		return node.item.role === 'xproc' && Object.prototype.hasOwnProperty.call(XProcSignatures.core, node.localName) ? XProcSignatures.core[node.localName] : undefined;
	}

	// an element that runs an atomic step - or would, if its step were declared
	public static isAtomicStep(node: XProcNode): boolean {
		return !!node.parent && (node.item.role === 'step' || (node.item.role === 'xproc' && !XProcSignatures.coreElement(node)));
	}

	public static primaryInput(step: XProcStep): XProcPort | undefined {
		return step.inputs.find((input) => input.primary);
	}

	// the name of an option as p:with-option gives it, when it's in no namespace: match or Q{}match
	public static plainName(name: string | undefined): string | undefined {
		const plain = name?.trim().replace(/^Q\{\s*\}/, '');
		return plain && !/[:{]/.test(plain) ? plain : undefined;
	}

	// an option's type is a map or an array, so its attribute is an XPath expression, not a value template
	public static isMapOption(option: XProcOption): boolean {
		return /^\s*(?:map|array)\s*\(/.test(option.as ?? '');
	}

	// the values an option can have, where there's a list of them
	public static optionValues(option: XProcOption): string[] | undefined {
		return option.values ?? (/^\s*xs:boolean\s*\??\s*$/.test(option.as ?? '') ? ['true', 'false'] : undefined);
	}

	// the attributes of an element's start tag
	public static attributeRanges(text: string, element: XmlElement): XProcAttributeRange[] {
		const start = element.start + 1 + element.name.length;
		const tag = text.substring(start, element.contentStart);
		return [...tag.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((match) => {
			const valueEnd = start + match.index! + match[0].length - 1;
			return { name: match[1], start: start + match.index!, valueStart: valueEnd - (match[2] ?? match[3]).length, valueEnd };
		});
	}

	private static key(namespace: string, localName: string): string {
		return `{${namespace}}${localName}`;
	}

	private static keyOf(element: XmlElement, name: string): string {
		const qualified = /^Q\{([^}]*)\}(.*)$/.exec(name);
		return qualified ? XProcSignatures.key(qualified[1].trim(), qualified[2]) :
			XProcSignatures.key(XProcSignatures.namespaceOf(element, name.substring(0, Math.max(name.indexOf(':'), 0))), XProcLexing.localName(name));
	}

	private static importHrefs(element: XmlElement): string[] {
		return XProcLexing.childrenNamed(element, 'import').map((child) => child.attributes.get('href')?.trim() ?? '').filter((href) => href !== '');
	}

	// the public steps an imported file declares, and what it imports in turn - undefined if it's not XProc 3
	private static declarations(path: string, text: string) {
		const cached = XProcSignatures.importCache.get(path);
		if (cached?.text === text) {
			return cached;
		}
		const root = parseXml(text);
		const isLibrary = !!root && XProcLexing.localName(root.name) === 'library';
		if (!root || XProcLexing.isVersion1Root(root) || (!isLibrary && XProcLexing.localName(root.name) !== 'declare-step')) {
			return undefined;
		}
		const declared = isLibrary ? XProcLexing.childrenNamed(root, 'declare-step').filter((step) => step.attributes.get('visibility')?.trim() !== 'private') : [root];
		const steps = declared.map((step) => XProcSignatures.fromDeclaration(step)).filter((step) => !!step);
		steps.forEach(([, step]) => step.declaredIn = path);
		const options = !isLibrary ? [] : XProcLexing.childrenNamed(root, 'option').filter((option) => option.attributes.get('visibility')?.trim() !== 'private' && option.attributes.has('name'))
			.map((option) => ({ name: option.attributes.get('name')!.trim(), start: option.start }));
		const result = { text, steps, options, imports: isLibrary ? XProcSignatures.importHrefs(root) : [] };
		XProcSignatures.importCache.set(path, result);
		return result;
	}

	private static fromDeclaration(element: XmlElement): [string, XProcSignature] | undefined {
		const type = element.attributes.get('type')?.trim();
		if (!type) {
			return undefined;
		}
		const isTrue = (value: string | undefined) => ['true', '1'].includes(value?.trim() ?? '');
		const ports = (name: 'input' | 'output') => {
			const declared = XProcLexing.childrenNamed(element, name);
			return declared.map((port): XProcPort => ({
				// an output port's name can be left out: it's then 'result' in XML Calabash
				port: port.attributes.get('port')?.trim() ?? (name === 'output' ? 'result' : ''),
				primary: isTrue(port.attributes.get('primary')) || (declared.length === 1 && !port.attributes.has('primary')),
				sequence: isTrue(port.attributes.get('sequence')), contentTypes: port.attributes.get('content-types')?.trim(),
				hasDefault: port.children.length > 0 || port.attributes.has('href')
			}));
		};
		const options = XProcLexing.childrenNamed(element, 'option').filter((option) => option.attributes.has('name'));
		const documentation = XProcLexing.childrenNamed(element, 'documentation')[0];
		const textOf = (e: XmlElement): string => e.text + e.children.map((child) => ' ' + textOf(child)).join('');
		return [XProcSignatures.keyOf(element, type), {
			type, start: element.start, description: documentation ? textOf(documentation).replace(/\s+/g, ' ').trim() : '', inputs: ports('input'), outputs: ports('output'),
			options: options.map((option): XProcOption => {
				const values = option.attributes.get('values');
				return {
					name: option.attributes.get('name')!.trim().replace(/^Q\{\s*\}/, ''), as: option.attributes.get('as')?.trim(), required: isTrue(option.attributes.get('required')), select: option.attributes.get('select')?.trim(),
					// only a sequence of string literals
					values: values && /^\s*\(?\s*(?:'[^']*'|"[^"]*")(?:\s*,\s*(?:'[^']*'|"[^"]*"))*\s*\)?\s*$/.test(values) ? [...values.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2]) : undefined
				};
			}),
			staticOptions: options.filter((option) => isTrue(option.attributes.get('static'))).map((option) => option.attributes.get('name')!.trim())
		}];
	}
}
