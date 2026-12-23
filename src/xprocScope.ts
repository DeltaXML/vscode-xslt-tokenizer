/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */

// XProc 3: the declarations of a pipeline or library that XPath expressions use, other than its local variables
import { GlobalInstructionData, GlobalInstructionType } from './xslLexer';
import { ModulePrefixes } from './modulePrefixes';
import { XProcLexing } from './xprocLexing';
import { XProcSignatures } from './xprocSignatures';
import { parseXml, XmlElement } from './xspecXml';

export class XProcScope {
	private static readonly isTrue = (value: string | undefined) => ['true', '1', 'yes'].includes(value?.trim() ?? '');
	private static readonly isPrivate = (element: XmlElement) => element.attributes.get('visibility')?.trim() === 'private';

	// XML Calabash: a step with a type is also a function of that name - its arguments are the documents for each input, and
	// optionally a map of its options
	public static stepFunctions(text: string, onlyPublic = false): GlobalInstructionData[] {
		const root = parseXml(text);
		const steps = !root ? [] : !onlyPublic ? XProcLexing.steps(root) :
			XProcLexing.localName(root.name) === 'declare-step' ? [root] : XProcLexing.childrenNamed(root, 'declare-step').filter((step) => !XProcScope.isPrivate(step));
		return steps.flatMap((step) => {
			const name = step.attributes.get('type')?.trim();
			if (!name) {
				return [];
			}
			const inputs = XProcLexing.childrenNamed(step, 'input').length;
			const arities = XProcLexing.childrenNamed(step, 'option').length > 0 ? [inputs, inputs + 1] : [inputs];
			return arities.map((arity) => XProcScope.declaration(text, step, GlobalInstructionType.Function, name, arity));
		});
	}

	// what a file that's imported with p:import declares: the public static options and step types of a library, and of the
	// libraries it imports, or the step type of a pipeline. Its p:import-functions isn't included, as it isn't transitive
	public static importedDeclarations(text: string): GlobalInstructionData[] {
		const root = parseXml(text);
		if (!root) {
			return [];
		}
		const declarations = XProcScope.stepFunctions(text, true);
		if (XProcLexing.localName(root.name) === 'library') {
			XProcLexing.childrenNamed(root, 'option').filter((option) => !XProcScope.isPrivate(option) && option.attributes.has('name'))
				.forEach((option) => declarations.push(XProcScope.declaration(text, option, GlobalInstructionType.Variable, option.attributes.get('name')!.trim())));
			XProcLexing.childrenNamed(root, 'import').filter((element) => element.attributes.has('href'))
				.forEach((element) => declarations.push(XProcScope.declaration(text, element, GlobalInstructionType.Include, element.attributes.get('href')!.trim())));
		}
		ModulePrefixes.resolve(declarations, ModulePrefixes.fromRootAttributes(root.attributes));
		return declarations;
	}

	// the names of the static options of the file: in scope in nested p:declare-step elements too, as other options aren't
	public static staticOptions(text: string): Set<string> {
		const root = parseXml(text);
		const isLibrary = !!root && XProcLexing.localName(root.name) === 'library';
		const libraryOptions = root && isLibrary ? XProcLexing.childrenNamed(root, 'option') : [];
		const stepOptions = XProcLexing.steps(root).flatMap((step) => XProcLexing.childrenNamed(step, 'option')).filter((option) => XProcScope.isTrue(option.attributes.get('static')));
		return new Set([...libraryOptions, ...stepOptions].map((option) => option.attributes.get('name')?.trim() ?? ''));
	}

	// the options and variables in scope at a position: those before it, in the elements it's in - but of those outside the
	// innermost p:declare-step, only the static options. Those imported aren't included. expandedName: the name with its
	// namespace in place of a prefix, e.g. Q{urn:a}b, by the bindings of the element that declares it; start: that element's offset
	public static variablesAt(text: string, offset: number): { name: string, expandedName: string, start: number, as?: string }[] {
		// the element whose start tag the position is in isn't in scope for itself
		const tagStart = text.lastIndexOf('<', offset - 1);
		const inTag = tagStart > -1 && !/^<(?:[!?/]|(?:[^"'>]|"[^"]*"|'[^']*')*>)/.test(text.substring(tagStart, offset));
		const variables = new Map<string, { name: string, expandedName: string, start: number, as?: string }>();
		let onlyStatic = false;
		for (let node = XProcSignatures.openNode(text.substring(0, inTag ? tagStart : offset)); node; node = node.parent) {
			const isLibrary = node.localName === 'library';
			if (node.item.role === 'inline') {
				// a pipeline that's a document, e.g. for p:run
				continue;
			}
			[...node.element.children].reverse().filter((child) => ['option', 'variable'].some((name) => XProcLexing.childrenNamed(node!.element, name).includes(child))).forEach((child) => {
				const name = child.attributes.get('name')?.trim();
				const expandedName = name ? ModulePrefixes.expandedName(name, XProcScope.bindingsOf(child)) : '';
				if (name && !variables.has(expandedName) && (!onlyStatic || isLibrary || XProcScope.isTrue(child.attributes.get('static')))) {
					variables.set(expandedName, { name, expandedName, start: child.start, as: child.attributes.get('as')?.trim() });
				}
			});
			onlyStatic = onlyStatic || node.localName === 'declare-step';
		}
		return [...variables.values()];
	}

	// the namespace bindings in scope for an element
	private static bindingsOf(element: XmlElement | undefined): Map<string, string> {
		return element ? new Map([...XProcScope.bindingsOf(element.parent), ...ModulePrefixes.fromRootAttributes(element.attributes)]) : new Map();
	}

	// the ranges of the options that aren't unused when nothing in the file uses them: a library's public options, for the
	// pipelines that import it - and those of a step with no subpipeline, which declares a step implemented elsewhere
	public static externalOptions(text: string): { start: number, end: number }[] {
		const root = parseXml(text);
		const prologue = ['input', 'output', 'option', 'documentation', 'pipeinfo', 'import', 'import-functions', 'declare-step'];
		const external = XProcLexing.steps(root).filter((step) => step.children.every((child) => XProcLexing.childrenNamed(step, XProcLexing.localName(child.name)).includes(child) &&
			prologue.includes(XProcLexing.localName(child.name))));
		const options = external.flatMap((step) => XProcLexing.childrenNamed(step, 'option'));
		if (root && XProcLexing.localName(root.name) === 'library') {
			options.push(...XProcLexing.childrenNamed(root, 'option').filter((option) => !XProcScope.isPrivate(option)));
		}
		return options.map(({ start, end }) => ({ start, end }));
	}

	// whether the file imports functions that can't be read here: those of an XQuery module
	public static importsOtherFunctions(text: string): boolean {
		const root = parseXml(text);
		return [...XProcLexing.steps(root), ...(root ? [root] : [])].some((element) => XProcLexing.childrenNamed(element, 'import-functions')
			.some((imported) => !XProcScope.isStylesheet(imported.attributes.get('href') ?? '')));
	}

	public static isStylesheet(href: string): boolean {
		return /\.xslt?\s*$/i.test(href);
	}

	private static declaration(text: string, element: XmlElement, type: GlobalInstructionType, name: string, arity = 0): GlobalInstructionData {
		const before = text.substring(0, element.start + 1);
		const line = before.split('\n').length - 1;
		const token = { line, startCharacter: before.length - (before.lastIndexOf('\n') + 1), length: element.name.length, value: name, tokenType: 0 };
		return { type, name, token, idNumber: arity };
	}
}
