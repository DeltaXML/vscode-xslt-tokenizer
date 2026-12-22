/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import { XProcConfiguration } from './languageConfigurations';
import { XProcLexing } from './xprocLexing';
import { XProcNode, XProcSignature, XProcSignatures } from './xprocSignatures';
import { XProcPort } from './xprocSteps';
import { XslLexer } from './xslLexer';
import { BaseToken, TokenLevelState } from './xpLexer';
import { XmlElement } from './xspecXml';

export interface NameRange { name: string, start: number, end: number }

// what a name in a connection refers to: a step whose outputs can be read, or - for a step that contains the connection -
// its inputs
export interface ReadableStep { node: XProcNode, relation: 'sibling' | 'ancestor' | 'self' }

// a p:pipe, or one of the names in a pipe or depends attribute
export interface StepReference {
	kind: 'pipe' | 'depends';
	// the element with the connection, e.g. p:with-input, or for depends, the step
	from: XProcNode;
	step?: NameRange;
	port?: NameRange;
	// the p:pipe's name, or the text of the reference
	range: NameRange;
}

// a reference to an option or variable in an XPath expression
export interface VariableReference extends NameRange { from: XProcNode, declaration?: XProcNode }

// a function called in an XPath expression, which may be a step (see XProcScope.stepFunctions)
export interface FunctionReference extends NameRange { from: XProcNode }

// the document that a connection has by default: undefined if it isn't known, null if there's none
type DefaultReadable = ReadableStep | null | undefined;

export interface ConnectionProblem { message: string, start: number, end: number }

// XProc 3: the names of a pipeline's steps, ports and variables, as the specification scopes them (sections 7.2.1 and 14.2):
// - a step's name is in scope for its siblings, what it contains, and what its siblings contain - not outside its parent, nor in
//   a nested p:declare-step
// - what can be read is the outputs of a step in scope, or for a step the connection is in, its inputs, e.g. current for
//   p:for-each
// - a connection that's not given is to the default readable port: the primary output of the step before, or for the first
//   step, the primary input of the step it's in
// - an option or variable is in scope for what follows it - only a static option in a nested p:declare-step
// The errors are those that XML Calabash reports, with the same codes. No dependency on vscode
export class XProcConnections {
	public readonly nodes: XProcNode[];
	public readonly references: StepReference[] = [];
	private readonly children = new Map<XProcNode, XProcNode[]>();
	private variables: VariableReference[] | undefined;
	private functions: FunctionReference[] = [];

	constructor(private readonly text: string, root: XmlElement | undefined, public readonly signatures: XProcSignatures) {
		this.nodes = XProcSignatures.nodes(root);
		this.nodes.forEach((node) => {
			if (node.parent) {
				this.children.set(node.parent, [...(this.children.get(node.parent) ?? []), node]);
			}
		});
		this.nodes.forEach((node) => this.addReferences(node));
	}

	// ---------------------------------------------------------------- the pipeline's structure

	public childrenOf(node: XProcNode): XProcNode[] {
		return this.children.get(node) ?? [];
	}

	private named(node: XProcNode, ...names: string[]): XProcNode[] {
		return this.childrenOf(node).filter((child) => XProcConnections.is(child, ...names));
	}

	public static is(node: XProcNode | undefined, ...names: string[]): boolean {
		return node?.item.role === 'xproc' && names.includes(node.localName);
	}

	// an element that runs a step - not one of its alternatives, e.g. p:when
	public static isStep(node: XProcNode): boolean {
		return XProcSignatures.isAtomicStep(node) || XProcConnections.is(node, ...XProcSignatures.compoundSteps);
	}

	private static isBranch(node: XProcNode): boolean {
		return XProcConnections.is(node, 'when', 'otherwise', 'catch', 'finally');
	}

	// the steps an element contains directly
	private stepsOf(node: XProcNode): XProcNode[] {
		return XProcSignatures.isAtomicStep(node) || XProcConnections.is(node, 'run', 'choose', 'library') ? [] : this.childrenOf(node).filter((child) => XProcConnections.isStep(child));
	}

	public static nameOf(node: XProcNode): string | undefined {
		return node.element.attributes.get('name')?.trim() || undefined;
	}

	// an element that can have a step name
	public static hasStepName(node: XProcNode): boolean {
		return XProcConnections.isStep(node) || XProcConnections.isBranch(node) || XProcConnections.is(node, 'declare-step');
	}

	public nodeAt(offset: number): XProcNode | undefined {
		let found: XProcNode | undefined;
		for (const node of this.nodes) {
			if (node.element.start >= offset) {
				break;
			}
			if (offset <= node.element.end) {
				found = node;
			}
		}
		return found;
	}

	// ---------------------------------------------------------------- the names in connections

	// the value of an attribute, without the space around it
	public attributeRange(element: XmlElement, name: string): NameRange | undefined {
		const attribute = XProcSignatures.attributeRanges(this.text, element).find((a) => a.name === name);
		return attribute ? this.tokens(attribute.valueStart, attribute.valueEnd)[0] : undefined;
	}

	private tokens(start: number, end: number): NameRange[] {
		return [...this.text.substring(start, end).matchAll(/\S+/g)].map((m) => ({ name: m[0], start: start + m.index!, end: start + m.index! + m[0].length }));
	}

	private addReferences(node: XProcNode) {
		if (node.item.role !== 'xproc' && node.item.role !== 'step') {
			return;
		}
		const { element } = node;
		if (XProcConnections.is(node, 'pipe') && node.parent) {
			this.references.push({
				kind: 'pipe', from: node.parent, step: this.attributeRange(element, 'step'), port: this.attributeRange(element, 'port'),
				range: { name: element.name, start: element.start + 1, end: element.start + 1 + element.name.length }
			});
			return;
		}
		for (const attribute of XProcSignatures.attributeRanges(this.text, element)) {
			if (attribute.name === 'pipe' && node.item.role === 'xproc' && node.item.children === 'bindings') {
				const tokens = this.tokens(attribute.valueStart, attribute.valueEnd);
				// an empty value is the default readable port
				(tokens.length > 0 ? tokens : [{ name: '', start: attribute.start, end: attribute.start + attribute.name.length }]).forEach((token) => {
					const at = token.name.indexOf('@');
					const port = at < 0 ? token.name : token.name.substring(0, at);
					this.references.push({
						kind: 'pipe', from: node, range: token, port: port ? { name: port, start: token.start, end: token.start + port.length } : undefined,
						step: at < 0 ? undefined : { name: token.name.substring(at + 1), start: token.start + at + 1, end: token.end }
					});
				});
			} else if ((node.isXProc ? attribute.name === 'depends' : /^[^:]+:depends$/.test(attribute.name) && this.isXProcPrefix(node, attribute.name)) && XProcConnections.isStep(node)) {
				this.tokens(attribute.valueStart, attribute.valueEnd).forEach((token) => this.references.push({ kind: 'depends', from: node, step: token, range: token }));
			}
		}
	}

	private isXProcPrefix(node: XProcNode, attribute: string): boolean {
		return XProcSignatures.namespaceOf(node.element, attribute.substring(0, attribute.indexOf(':'))) === XProcLexing.namespace;
	}

	// the steps with names in scope for a connection, or a step's depends - the nearest first
	public stepsInScope(from: XProcNode): ReadableStep[] {
		const found: ReadableStep[] = [];
		const add = (node: XProcNode, relation: ReadableStep['relation']) => XProcConnections.nameOf(node) && found.push({ node, relation });
		let current = from;
		if (!XProcConnections.hasStepName(from) && !XProcConnections.is(from, 'output', 'variable') && from.parent) {
			// p:with-input or p:with-option: of a step
			current = from.parent;
		}
		if (XProcConnections.hasStepName(current)) {
			add(current, 'self');
		}
		for (let parent = current.parent; parent; parent = parent.parent) {
			// the steps of a p:try aren't readable in its p:catch
			if (!XProcConnections.is(current, 'catch', 'finally')) {
				this.stepsOf(parent).filter((step) => step !== current).forEach((step) => add(step, 'sibling'));
			}
			if (XProcConnections.hasStepName(parent)) {
				add(parent, 'ancestor');
			}
			if (XProcConnections.is(parent, 'declare-step')) {
				break;
			}
			current = parent;
		}
		return found;
	}

	// the step a reference is to: by its name, or the one that provides the default readable port
	public target(reference: StepReference): DefaultReadable {
		if (reference.step) {
			return this.stepsInScope(reference.from).find(({ node }) => XProcConnections.nameOf(node) === reference.step!.name) ?? null;
		}
		return this.defaultFor(reference.from);
	}

	private defaultFor(from: XProcNode): DefaultReadable {
		if (XProcConnections.is(from, 'output') && from.parent) {
			// a step's own output: its last step
			const steps = this.stepsOf(from.parent);
			const last = steps[steps.length - 1];
			return !last || last.conditional ? undefined : { node: last, relation: 'sibling' };
		}
		return this.defaultReadable(XProcConnections.is(from, 'variable') || XProcConnections.isStep(from) || !from.parent ? from : from.parent);
	}

	// ---------------------------------------------------------------- ports

	private static primaryOf(ports: XProcPort[]): XProcPort | undefined {
		return ports.find((port) => port.primary);
	}

	private portsDeclared(node: XProcNode, kind: 'input' | 'output'): XProcPort[] {
		const declared = this.named(node, kind);
		return declared.map(({ element }) => ({
			port: element.attributes.get('port')?.trim() || (kind === 'output' ? 'result' : ''),
			primary: ['true', '1'].includes(element.attributes.get('primary')?.trim() ?? '') || (declared.length === 1 && !element.attributes.has('primary'))
		}));
	}

	// the output ports of a step - undefined if they're not known. implicit: it has a primary output, with no name, from its
	// last step
	private outputs(node: XProcNode): { ports: XProcPort[], implicit?: boolean } | undefined {
		if (node.conditional || this.childrenOf(node).some((child) => child.conditional)) {
			return undefined;
		}
		if (XProcSignatures.isAtomicStep(node)) {
			const step = this.signatures.find(node.element);
			return step ? { ports: step.outputs } : undefined;
		}
		if (XProcConnections.is(node, 'viewport')) {
			// always this name, whatever its p:output has
			return { ports: [{ port: 'result', primary: true }] };
		}
		if (XProcConnections.is(node, 'choose', 'try')) {
			const branches = (XProcConnections.is(node, 'try') ? [this.ownOutputs(node)] : []).concat(this.named(node, 'when', 'otherwise', 'catch').map((branch) => this.outputs(branch)));
			const known = branches.filter((branch) => !!branch);
			return known.length < branches.length || known.length === 0 ? undefined :
				{ ports: known.concat(this.named(node, 'finally').map((branch) => ({ ports: this.portsDeclared(branch, 'output') }))).flatMap((branch) => branch.ports), implicit: known.some((branch) => branch.implicit) };
		}
		return this.ownOutputs(node);
	}

	private ownOutputs(node: XProcNode): { ports: XProcPort[], implicit?: boolean } | undefined {
		const ports = this.portsDeclared(node, 'output');
		if (ports.length > 0) {
			return { ports };
		} else if (XProcConnections.is(node, 'run')) {
			return undefined;
		}
		const steps = this.stepsOf(node);
		const last = steps.length > 0 ? this.outputs(steps[steps.length - 1]) : undefined;
		return last ? { ports: [], implicit: last.implicit || !!XProcConnections.primaryOf(last.ports) } : undefined;
	}

	// a step has a primary output port - undefined if it's not known
	private hasPrimaryOutput(node: XProcNode): boolean | undefined {
		const outputs = this.outputs(node);
		return outputs ? outputs.implicit || !!XProcConnections.primaryOf(outputs.ports) : undefined;
	}

	// the inputs that what's in an element can read
	private inputs(node: XProcNode): XProcPort[] {
		return XProcConnections.is(node, 'declare-step') ? this.portsDeclared(node, 'input') :
			XProcConnections.is(node, 'for-each', 'viewport') ? [{ port: 'current', primary: true }] : XProcConnections.is(node, 'catch', 'finally') ? [{ port: 'error', primary: true }] : [];
	}

	// the ports that can be read of a step in scope - undefined if they're not known
	public readablePorts({ node, relation }: ReadableStep): XProcPort[] | undefined {
		return relation === 'ancestor' ? (this.childrenOf(node).some((child) => child.conditional && XProcConnections.is(child, 'input')) ? undefined : this.inputs(node)) : this.outputs(node)?.ports;
	}

	private hasPrimary(step: ReadableStep): boolean | undefined {
		if (step.relation !== 'ancestor') {
			return this.hasPrimaryOutput(step.node);
		}
		const ports = this.readablePorts(step);
		return ports ? !!XProcConnections.primaryOf(ports) : undefined;
	}

	// the default readable port for a step, or a variable
	private defaultReadable(node: XProcNode): DefaultReadable {
		const parent = node.parent;
		if (!parent || XProcConnections.is(parent, 'library')) {
			return null;
		}
		const siblings = XProcConnections.isBranch(node) ? [] : this.stepsOf(parent).filter((step) => step.element.start < node.element.start);
		const previous = siblings[siblings.length - 1];
		if (previous) {
			const isPrimary = this.hasPrimaryOutput(previous);
			return isPrimary === undefined ? undefined : isPrimary ? { node: previous, relation: 'sibling' } : null;
		}
		const container: ReadableStep = { node: parent, relation: 'ancestor' };
		if (XProcConnections.is(parent, 'declare-step') || this.inputs(parent).length > 0) {
			const hasPrimary = this.hasPrimary(container);
			return hasPrimary === undefined ? undefined : hasPrimary ? container : null;
		}
		return this.defaultReadable(parent);
	}

	// ---------------------------------------------------------------- options and variables

	// the option or variable a name refers to at a position in an element - undefined if it's not declared in the file
	public declarationOf(name: string, node: XProcNode, offset: number): XProcNode | undefined {
		let onlyStatic = false;
		for (let scope: XProcNode | undefined = node; scope; scope = scope.parent) {
			if (scope.item.role !== 'inline' && scope.item.role !== 'ignored') {
				const isLibrary = XProcConnections.is(scope, 'library');
				const declared = this.named(scope, 'option', 'variable').filter((child) => child.element.end <= offset && XProcConnections.nameOf(child) === name &&
					(!onlyStatic || isLibrary || ['true', '1'].includes(child.element.attributes.get('static')?.trim() ?? '')));
				if (declared.length > 0) {
					return declared[declared.length - 1];
				}
				onlyStatic = onlyStatic || XProcConnections.is(scope, 'declare-step');
			}
		}
		return undefined;
	}

	// the references to options and variables, and the function calls, in XPath expressions
	public variableReferences(): VariableReference[] {
		if (!this.variables) {
			this.variables = [];
			const lexer = new XslLexer(XProcConfiguration.configuration);
			const tokens = lexer.analyse(this.text);
			const xmlStart = XslLexer.getXsltStartTokenNumber();
			const lineStarts = [0];
			for (let i = this.text.indexOf('\n'); i > -1; i = this.text.indexOf('\n', i + 1)) {
				lineStarts.push(i + 1);
			}
			const offsetOf = (token: BaseToken) => lineStarts[token.line] + token.startCharacter;
			let expression: BaseToken[] = [];
			const end = () => {
				if (expression.length > 0) {
					this.addExpression(expression, offsetOf);
				}
				expression = [];
			};
			tokens.forEach((token) => token.tokenType < xmlStart ? expression.push(token) : end());
			end();
		}
		return this.variables;
	}

	public functionReferences(): FunctionReference[] {
		this.variableReferences();
		return this.functions;
	}

	private addExpression(tokens: BaseToken[], offsetOf: (token: BaseToken) => number) {
		const local = XProcConnections.localVariables(tokens);
		tokens.forEach((token, i) => {
			const isVariable = token.tokenType === TokenLevelState.variable && token.value.startsWith('$') && !local.has(i);
			if (!isVariable && token.tokenType !== TokenLevelState.function) {
				return;
			}
			const start = offsetOf(token) + (isVariable ? 1 : 0);
			const from = this.nodeAt(start);
			const name = isVariable ? token.value.substring(1) : token.value;
			// not where the text is written in another way, e.g. with character references
			if (!from || !name || this.text.substring(start, start + name.length) !== name) {
				return;
			}
			const range = { name, start, end: start + name.length, from };
			if (isVariable) {
				this.variables!.push({ ...range, declaration: this.declarationOf(name, from, from.element.start < start && start < from.element.contentStart ? from.element.start : start) });
			} else {
				this.functions.push(range);
			}
		});
	}

	// the tokens that are variables of the expression itself - of for, let, some and every, and the parameters of an inline
	// function - and the references to them
	public static localVariables(tokens: { value: string, tokenType: number }[]): Set<number> {
		const local = new Set<number>();
		interface Binding { name: string, depth: number, state: 'value' | 'bound' | 'result' | 'parameter' }
		let bindings: Binding[] = [];
		let depth = 0;
		// the parentheses of an inline function's parameters, and whether its body is next
		let parameters = -1;
		let awaitingBody = -1;
		tokens.forEach((token, i) => {
			const value = token.value;
			if (token.tokenType === TokenLevelState.variable) {
				const name = value.substring(1);
				const next = tokens[i + 1]?.value;
				if (parameters === depth) {
					bindings.push({ name, depth: depth - 1, state: 'parameter' });
					local.add(i);
				} else if (next === 'in' || next === ':=' || next === 'at' || next === 'as' && XProcConnections.isTypedBinding(tokens, i) || tokens[i - 1]?.value === 'at') {
					bindings.push({ name, depth, state: 'value' });
					local.add(i);
				} else if (bindings.some((b) => b.name === name && b.state !== 'value')) {
					local.add(i);
				}
			} else if (token.tokenType === TokenLevelState.string) {
				return;
			} else if (/^[([{]$/.test(value)) {
				depth++;
				if (value === '(' && ['function', 'fn'].includes(tokens[i - 1]?.value) && tokens[i - 1].tokenType === TokenLevelState.anonymousFunction) {
					parameters = depth;
				} else if (value === '{' && awaitingBody === depth - 1) {
					awaitingBody = -1;
				}
			} else if (/^[)\]}]$/.test(value)) {
				if (parameters === depth) {
					parameters = -1;
					awaitingBody = depth - 1;
				}
				depth--;
				bindings = bindings.filter((b) => b.depth <= depth && !(b.state === 'parameter' && value === '}' && b.depth === depth));
			} else if (value === ',') {
				// another binding - or after the result, the next item
				bindings = bindings.filter((b) => !(b.state === 'result' && b.depth === depth));
				bindings.filter((b) => b.state === 'value' && b.depth === depth).forEach((b) => b.state = 'bound');
			} else if (value === 'return' || value === 'satisfies') {
				bindings.filter((b) => (b.state === 'value' || b.state === 'bound') && b.depth === depth).forEach((b) => b.state = 'result');
			}
		});
		return local;
	}

	// 'let $a as xs:integer := 1', not '$a as' of an inline function
	private static isTypedBinding(tokens: { value: string }[], variable: number): boolean {
		for (let i = variable + 1; i < tokens.length && i < variable + 40; i++) {
			if (tokens[i].value === ':=' || tokens[i].value === 'in') {
				return true;
			} else if (tokens[i].value.startsWith('$') || tokens[i].value === 'return') {
				return false;
			}
		}
		return false;
	}

	// ---------------------------------------------------------------- problems

	public problems(): ConnectionProblem[] {
		return [...this.nodes.flatMap((node) => node.conditional || node.item.role === 'inline' || node.item.role === 'ignored' ? [] :
			[...this.nameProblems(node), ...this.portProblems(node), ...this.structureProblems(node), ...this.inputProblems(node)]),
			...this.references.filter((reference) => !reference.from.conditional).flatMap((reference) => this.referenceProblems(reference)), ...this.loops()];
	}

	private static nameRange({ element }: XProcNode) {
		return { start: element.start + 1, end: element.start + 1 + element.name.length };
	}

	private nameProblems(node: XProcNode): ConnectionProblem[] {
		const range = XProcConnections.hasStepName(node) ? this.attributeRange(node.element, 'name') : undefined;
		if (!range) {
			return [];
		}
		// the names in scope for it: those before it, so that one of the two is reported
		const parent = node.parent;
		const branches = parent && XProcConnections.is(parent, 'choose', 'try') ? this.childrenOf(parent).filter((child) => XProcConnections.isBranch(child) || XProcConnections.isStep(child)) : [];
		const others = XProcConnections.is(node, 'declare-step') ? [] : [...this.stepsInScope(node).map((step) => step.node), ...branches];
		return others.some((other) => other !== node && !other.conditional && (other.element.start < node.element.start) && XProcConnections.nameOf(other) === range.name) ||
			// or a step within one before it, whose name was in scope there
			this.isUsedWithin(node, range.name) ? [{ message: `XS0002: there's another step named '${range.name}' in scope`, start: range.start, end: range.end }] : [];
	}

	// a step before this one contains one with its name - the scope of this one's name includes it
	private isUsedWithin(node: XProcNode, name: string): boolean {
		if (XProcConnections.is(node, 'declare-step') || !node.parent) {
			return false;
		}
		const within = (parent: XProcNode): boolean => this.childrenOf(parent).some((child) => !XProcConnections.is(child, 'declare-step') && !child.conditional &&
			((XProcConnections.hasStepName(child) && XProcConnections.nameOf(child) === name) || (child.item.role === 'xproc' && within(child))));
		return XProcConnections.isStep(node) && this.stepsOf(node.parent).some((step) => step.element.start < node.element.start && within(step));
	}

	// the ports an element declares
	private portProblems(node: XProcNode): ConnectionProblem[] {
		const problems: ConnectionProblem[] = [];
		const declared = this.named(node, 'input', 'output').filter((port) => !port.conditional);
		declared.forEach((port, i) => {
			const range = this.attributeRange(port.element, 'port');
			if (range && declared.slice(0, i).some((other) => other.element.attributes.get('port')?.trim() === range.name)) {
				problems.push({ message: `XS0011: ${node.element.name} has another port named '${range.name}'`, start: range.start, end: range.end });
			}
		});
		(['input', 'output'] as const).forEach((kind) => declared.filter((port) => port.localName === kind && ['true', '1'].includes(port.element.attributes.get('primary')?.trim() ?? '')).slice(1)
			.forEach((port) => problems.push({ message: `${kind === 'input' ? 'XS0030' : 'XS0014'}: ${node.element.name} has another primary ${kind} port`, ...XProcConnections.nameRange(port) })));
		// a primary output with no connection is the last step's
		const steps = this.stepsOf(node);
		const primary = declared.length > 0 && !XProcConnections.is(node, 'run') ? this.portsDeclared(node, 'output').findIndex((port) => port.primary) : -1;
		const output = primary > -1 ? this.named(node, 'output')[primary] : undefined;
		const hasConnection = output && (['href', 'pipe'].some((name) => output.element.attributes.has(name)) || output.element.text.trim() !== '' || this.childrenOf(output).some((child) => !XProcConnections.is(child, 'documentation', 'pipeinfo')));
		if (output && !output.conditional && !hasConnection && steps.length > 0 && this.hasPrimaryOutput(steps[steps.length - 1]) === false) {
			problems.push({ message: `XS0006: the primary output port of ${node.element.name} isn't connected, and its last step, ${steps[steps.length - 1].element.name}, has no primary output`, ...XProcConnections.nameRange(output) });
		}
		if (XProcConnections.is(node, 'viewport') && !this.named(node, 'output').length && steps.length > 0 && this.hasPrimaryOutput(steps[steps.length - 1]) === false) {
			problems.push({ message: `XS0006: the last step of ${node.element.name}, ${steps[steps.length - 1].element.name}, has no primary output`, ...XProcConnections.nameRange(node) });
		}
		return problems;
	}

	private structureProblems(node: XProcNode): ConnectionProblem[] {
		const range = XProcConnections.nameRange(node);
		const prefix = node.element.name.substring(0, node.element.name.indexOf(':') + 1);
		if (this.childrenOf(node).some((child) => child.conditional)) {
			return [];
		}
		if (XProcConnections.is(node, 'choose')) {
			return this.named(node, 'when', 'otherwise').length === 0 ? [{ message: `XS0074: ${node.element.name} must have a ${prefix}when or ${prefix}otherwise`, ...range }] : [];
		} else if (!XProcConnections.is(node, 'try')) {
			return [];
		}
		const catches = this.named(node, 'catch');
		const finals = this.named(node, 'finally');
		return [
			...(this.stepsOf(node).length === 0 ? [{ message: `XS0075: ${node.element.name} must have a step to try`, ...range }] : []),
			...(catches.length + finals.length === 0 ? [{ message: `XS0075: ${node.element.name} must have a ${prefix}catch or ${prefix}finally`, ...range }] : []),
			...finals.slice(1).map((extra) => ({ message: `XS0075: ${node.element.name} can have only one ${prefix}finally`, ...XProcConnections.nameRange(extra) })),
			...catches.slice(0, -1).filter((c) => !c.element.attributes.has('code')).map((c) => ({ message: `XS0064: only the last ${prefix}catch can have no code attribute`, ...XProcConnections.nameRange(c) }))
		];
	}

	// a primary input that's not connected, where there's no default
	private inputProblems(node: XProcNode): ConnectionProblem[] {
		if (!this.usesDefaultInput(node) || this.defaultReadable(node) !== null) {
			return [];
		}
		const step = this.signatures.find(node.element);
		const what = step && XProcSignatures.isAtomicStep(node) ? `the primary input port '${XProcSignatures.primaryInput(step)!.port}' of ${node.element.name}` : `the input of ${node.element.name}`;
		return [{ message: `XS0032: ${what} isn't connected, and there's no output before it to read`, ...XProcConnections.nameRange(node) }];
	}

	// a step's primary input is connected to the default readable port, as it has no connection
	private usesDefaultInput(node: XProcNode): boolean {
		const step: XProcSignature | undefined = XProcSignatures.isAtomicStep(node) ? this.signatures.find(node.element) : undefined;
		const primary = step ? XProcSignatures.primaryInput(step) : undefined;
		if (node.conditional || !(primary && !primary.hasDefault) && !XProcConnections.is(node, 'for-each', 'viewport')) {
			return false;
		}
		const inputs = this.named(node, 'with-input').filter(({ element }) => !element.attributes.has('port') || element.attributes.get('port')!.trim() === primary?.port);
		return inputs.every((input) => !input.conditional && !input.element.attributes.has('href') && !input.element.attributes.has('pipe') && input.element.text.trim() === '' &&
			this.childrenOf(input).every((child) => XProcConnections.is(child, 'documentation', 'pipeinfo')));
	}

	private referenceProblems(reference: StepReference): ConnectionProblem[] {
		const { step, port, range } = reference;
		const at = (name: NameRange) => ({ start: name.start, end: name.end });
		const inScope = this.stepsInScope(reference.from).filter(({ relation }) => relation !== 'self' && !(reference.kind === 'depends' && relation === 'ancestor')).map(({ node }) => XProcConnections.nameOf(node)!);
		const names = inScope.length > 0 ? ` - those in scope are: ${[...new Set(inScope)].join(', ')}` : '';
		if (reference.kind === 'depends') {
			const target = this.target(reference);
			if (target?.relation === 'ancestor') {
				return [{ message: `XS0022: a step can't depend on ${target.node.element.name} '${step!.name}', which it's in`, ...at(range) }];
			}
			return target ? [] : [{ message: `XS0073: there's no step named '${step!.name}' in scope${names}`, ...at(range) }];
		}
		const isName = (name: string) => /^[\p{L}_][\p{L}\p{N}_.\u00B7-]*$/u.test(name);
		if ((step && !isName(step.name)) || (port && !isName(port.name))) {
			return [{ message: `${range.name.includes('@') || !step ? 'XS0090' : 'XS0099'}: '${step && !isName(step.name) ? step.name : port!.name}' isn't a name`, ...at(range) }];
		}
		const target = this.target(reference);
		if (target === undefined) {
			return [];
		} else if (target === null) {
			return [step ? { message: `XS0022: there's no step named '${step.name}' that can be read here${names}`, ...at(step) } :
				{ message: 'XS0067: there\'s no output before this to read, so it must name a step', ...at(range) }];
		} else if (target.relation === 'self') {
			// reported as a loop
			return [];
		}
		const ports = this.readablePorts(target);
		const what = target.relation === 'ancestor' ? 'input' : 'output';
		const label = `${target.node.element.name}${XProcConnections.nameOf(target.node) ? ` '${XProcConnections.nameOf(target.node)}'` : ''}`;
		if (!port) {
			return this.hasPrimary(target) === false ? [{ message: `XS0068: ${label} has no primary ${what} port, so a port must be given${ports?.length ? `: ${ports.map((p) => p.port).join(', ')}` : ''}`, ...at(step ?? range) }] : [];
		}
		// an output that's its last step's, with no p:output, can't be read by a name
		const isImplicit = target.relation !== 'ancestor' && !!this.outputs(target.node)?.implicit && ports?.length === 0;
		return ports && !ports.some((p) => p.port === port.name) ?
			[{ message: `XS0022: ${label} has no ${what} port '${port.name}' to read${ports.length > 0 ? ` - it has: ${[...new Set(ports.map((p) => p.port))].join(', ')}` : isImplicit ? ' - its output has no name, as it has no p:output' : ''}`, ...at(port) }] : [];
	}

	// ---------------------------------------------------------------- loops

	private loops(): ConnectionProblem[] {
		interface Link { from: XProcNode, to: XProcNode, range?: NameRange, isVariable?: boolean }
		const links: Link[] = [];
		// from the element that's beside the one referred to, as that's what must wait for it
		const add = (from: XProcNode, to: XProcNode, range?: NameRange, isVariable?: boolean) => {
			let beside: XProcNode | undefined = from;
			while (beside && beside.parent !== to.parent) {
				beside = beside.parent;
			}
			if (beside) {
				links.push({ from: beside, to, range, isVariable });
			}
		};
		this.references.filter((reference) => !reference.from.conditional).forEach((reference) => {
			const target = this.target(reference);
			if (target && target.relation !== 'ancestor') {
				add(reference.from, target.node, reference.step ?? reference.range);
			}
		});
		if (links.length === 0) {
			return [];
		}
		this.nodes.filter((node) => XProcConnections.isStep(node) && this.usesDefaultInput(node)).forEach((node) => {
			const target = this.defaultReadable(node);
			if (target && target.relation === 'sibling') {
				add(node, target.node);
			}
		});
		this.variableReferences().filter(({ declaration }) => declaration && XProcConnections.is(declaration, 'variable')).forEach((reference) => add(reference.from, reference.declaration!, reference, true));
		const next = new Map<XProcNode, XProcNode[]>();
		links.forEach(({ from, to }) => next.set(from, [...(next.get(from) ?? []), to]));
		const reaches = (from: XProcNode, to: XProcNode) => {
			const seen = new Set<XProcNode>();
			const queue = [from];
			while (queue.length > 0) {
				const node = queue.pop()!;
				if (node === to) {
					return true;
				}
				if (!seen.has(node)) {
					seen.add(node);
					queue.push(...(next.get(node) ?? []));
				}
			}
			return false;
		};
		return links.filter(({ from, to, range, isVariable }) => range && !isVariable && reaches(to, from)).map(({ from, to, range }) => ({
			message: from === to ? `XS0001: ${to.element.name} is connected to itself` : `XS0001: this is a loop - ${to.element.name}${XProcConnections.nameOf(to) ? ` '${XProcConnections.nameOf(to)}'` : ''} depends on the output of ${from.element.name}${XProcConnections.nameOf(from) ? ` '${XProcConnections.nameOf(from)}'` : ''}`,
			start: range!.start, end: range!.end
		}));
	}
}
