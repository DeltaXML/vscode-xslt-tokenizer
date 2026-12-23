/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import { fileURLToPath } from 'url';
import { XProcConnections } from './xprocConnections';
import { XProcLexing } from './xprocLexing';
import { XProcNode, XProcSignatures } from './xprocSignatures';
import { localName, parseXml, XmlElement } from './xspecXml';

export interface TracedDocument { port: string; file: string }

// one run of a step - a step in a loop, or in a step called more than once, has several
export interface StepRun {
	inputs: TracedDocument[];
	outputs: TracedDocument[];
	// the code of the error it stopped with
	error?: string;
}

// a file's steps that ran, by their position in XProcTrace.steps - as long as those are the ones of the structure
export interface TracedFile { structure: string; steps: Map<number, StepRun[]> }

// a p:declare-step in XML Calabash's description of the compiled pipeline, with the element each of its steps is from
interface Declaration {
	element: XmlElement;
	name: string;
	file: string;
	nodes: Map<string, XProcNode>;
	// its steps that call a declared step: the step's description, and the name of the compound step it's in
	calls: { element: XmlElement; name: string; parent: string }[];
	// for the id of an input port, the names of the steps connected to it
	sources: Map<string, string[]>;
}

interface TracedStep { id: string; name: string; type: string; parent?: TracedStep; declaration?: Declaration; index: number; error?: string }
// by the id of a step, as a loop may repeat its steps many times
interface TraceIndex { steps: Map<string, TracedStep[]>; to: Map<string, Passed[]>; from: Map<string, Passed[]> }
interface Passed { from: string; fromPort: string; to: string; toPort: string; file?: string; index: number }

// The documents passed between the steps of a pipeline, from the files XML Calabash writes with --trace, --trace-documents and
// --graphs. Its trace has a step's name or, for one without a name, one it makes, e.g. !identity_2, but not where the step is in the
// pipeline. The description of the compiled pipeline lists the steps by those names, in document order, with others it adds
export class XProcTrace {
	private static readonly xproc = `Q{${XProcLexing.namespace}}`;

	// the elements that are steps, or contain them, in document order
	public static steps(root: XmlElement | undefined): XProcNode[] {
		return XProcSignatures.nodes(root).filter((node) => XProcConnections.hasStepName(node));
	}

	// the same for two versions of a file that have the same steps
	public static structure(steps: XProcNode[]): string {
		return steps.map((node) => [steps.indexOf(node.parent!), node.element.name, XProcConnections.nameOf(node) ?? ''].join(' ')).join('\n');
	}

	// by the path of each file, as written in the description. read: the text of a file, if it's there
	public static read(description: string, trace: string, read: (file: string) => string | undefined): Map<string, TracedFile> {
		const files = new Map<string, { nodes: XProcNode[]; traced: TracedFile }>();
		const declarations = (parseXml(description)?.children ?? []).filter((child) => localName(child.name) === 'declare-step').flatMap((element) => {
			const file = XProcTrace.path(element.attributes.get('base-uri'));
			const text = file && !files.has(file) ? read(file) : undefined;
			if (file && text !== undefined) {
				const nodes = XProcTrace.steps(parseXml(text));
				files.set(file, { nodes, traced: { structure: XProcTrace.structure(nodes), steps: new Map() } });
			}
			const nodes = file ? files.get(file)?.nodes : undefined;
			return file && nodes ? XProcTrace.declaration(element, file, nodes) : [];
		});
		const { steps, passed } = XProcTrace.events(parseXml(trace));
		const index: TraceIndex = { steps: XProcTrace.groupBy(steps, ({ id }) => id), to: XProcTrace.groupBy(passed, ({ to }) => to), from: XProcTrace.groupBy(passed, ({ from }) => from) };
		const calls = XProcTrace.resolve(steps, passed, declarations);
		const add = (step: TracedStep, declaration: Declaration, name: string) => {
			const node = declaration.nodes.get(name);
			const file = files.get(declaration.file)!;
			if (node) {
				const position = file.nodes.indexOf(node);
				const runs = file.traced.steps.get(position) ?? [];
				runs.push(XProcTrace.run(step, index));
				file.traced.steps.set(position, runs);
			}
		};
		steps.forEach((step) => {
			const container = step.parent?.declaration;
			const name = step.type === 'p:declare-step' ? calls.get(step.id) : step.name;
			if (container && name) {
				add(step, container, name);
			}
		});
		return new Map([...files].map(([file, { traced }]) => [file, traced]));
	}

	private static groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
		const groups = new Map<string, T[]>();
		items.forEach((item) => {
			const group = groups.get(key(item));
			group ? group.push(item) : groups.set(key(item), [item]);
		});
		return groups;
	}

	private static path(uri: string | undefined): string | undefined {
		try {
			return uri?.startsWith('file:') ? fileURLToPath(uri.replace(/^file:\/(?!\/)/, 'file:///')) : undefined;
		} catch {
			return undefined;
		}
	}

	// ---------------------------------------------------------------- the description

	private static declaration(element: XmlElement, file: string, nodes: XProcNode[]): Declaration[] {
		const name = element.attributes.get('name') ?? '';
		const type = element.attributes.get('type');
		const declared = nodes.filter((node) => XProcConnections.is(node, 'declare-step') &&
			(type ? node.element.attributes.get('type')?.trim() === type : name.startsWith('!') ? !node.parent && !XProcConnections.nameOf(node) : XProcConnections.nameOf(node) === name));
		if (declared.length !== 1) {
			return [];
		}
		const found: Declaration = { element, name, file, nodes: new Map(), calls: [], sources: new Map() };
		XProcTrace.match(XProcTrace.nodesIn(declared[0], nodes), XProcTrace.descriptionsIn(element), nodes, found.nodes);
		// the step each output port is of, by the port's id. What a compound step gives its content is from its head
		const owners = new Map<string, string>();
		const edges: XmlElement[] = [];
		const visit = (step: XmlElement) => {
			const stepName = step.attributes.get('name') ?? '';
			const ports = (part: XmlElement, owner: string) => part.children.filter((child) => localName(child.name) === 'outputs').flatMap((child) => child.children)
				.forEach((port) => owners.set(port.attributes.get('id') ?? '', owner));
			ports(step, stepName);
			step.children.forEach((child) => {
				const local = localName(child.name);
				if (local === 'head' || local === 'foot') {
					ports(child, `${stepName}/${local}`);
				} else if (local === 'edge') {
					edges.push(child);
				} else if (local.endsWith('-step')) {
					visit(child);
					if (local === 'atomic-step' && child.attributes.has('filename')) {
						found.calls.push({ element: child, name: child.attributes.get('name') ?? '', parent: stepName });
					}
				}
			});
		};
		visit(element);
		edges.forEach((edge) => {
			const [from, to] = [owners.get(edge.attributes.get('from') ?? ''), edge.attributes.get('to') ?? ''];
			if (from !== undefined) {
				found.sources.set(to, [...found.sources.get(to) ?? [], from]);
			}
		});
		return [found];
	}

	private static nodesIn(node: XProcNode, nodes: XProcNode[]): XProcNode[] {
		return XProcSignatures.isAtomicStep(node) || XProcConnections.is(node, 'run') ? [] : nodes.filter((child) => child.parent === node && !XProcConnections.is(child, 'declare-step'));
	}

	// the steps in a compound step, as they're written: XML Calabash puts those of a p:try in a p:group, and of a p:if in a p:when
	private static descriptionsIn(step: XmlElement): XmlElement[] {
		const steps = step.children.filter((child) => localName(child.name).endsWith('-step'));
		const type = localName(step.name) === 'compound-step' ? step.attributes.get('type') : undefined;
		const wrapper = type === 'p:try' ? 'p:group' : type === 'p:if' ? 'p:when' : undefined;
		const wrapped = wrapper ? steps.find((child) => child.attributes.get('type') === wrapper) : undefined;
		return wrapped ? [...XProcTrace.descriptionsIn(wrapped), ...(type === 'p:try' ? steps.filter((child) => child !== wrapped) : [])] : steps;
	}

	private static match(written: XProcNode[], described: XmlElement[], nodes: XProcNode[], found: Map<string, XProcNode>) {
		const typeOf = ({ element }: XProcNode) => `Q{${XProcSignatures.namespaceOf(element, element.name.substring(0, Math.max(element.name.indexOf(':'), 0)))}}${localName(element.name)}`;
		const describedType = (step: XmlElement) => step.attributes.get('etype') ?? step.attributes.get('type')?.replace(/^p:/, XProcTrace.xproc) ?? '';
		const pair = (node: XProcNode, step: XmlElement) => {
			found.set(step.attributes.get('name') ?? '', node);
			XProcTrace.match(XProcTrace.nodesIn(node, nodes), XProcTrace.descriptionsIn(step), nodes, found);
		};
		new Set(written.map(typeOf)).forEach((type) => {
			const steps = described.filter((step) => describedType(step) === type);
			const ofType = written.filter((node) => typeOf(node) === type);
			ofType.filter((node) => XProcConnections.nameOf(node)).forEach((node) => {
				const step = steps.find((s) => s.attributes.get('name') === XProcConnections.nameOf(node));
				if (step) {
					pair(node, step);
				}
			});
			// those without a name are in the same order - if none is missing, or only those with a use-when are
			const unnamed = steps.filter((step) => step.attributes.get('name')?.startsWith('!'));
			const all = ofType.filter((node) => !XProcConnections.nameOf(node));
			const unconditional = all.filter((node) => !node.conditional);
			// a p:choose may have a p:otherwise that isn't written
			const same = [all, unconditional].find((candidates) => candidates.length === unnamed.length);
			same?.forEach((node, i) => pair(node, unnamed[i]));
		});
	}

	// ---------------------------------------------------------------- the trace

	private static events(root: XmlElement | undefined): { steps: TracedStep[]; passed: Passed[] } {
		const steps: TracedStep[] = [];
		const passed: Passed[] = [];
		let index = 0;
		const visit = (element: XmlElement, parent: TracedStep | undefined) => element.children.forEach((child) => {
			const local = localName(child.name);
			if (local === 'step') {
				const value = (name: string) => child.attributes.get(name) ?? '';
				const error = child.attributes.get('error')?.replace(/^Q\{.*\}/, '');
				const step: TracedStep = { id: value('id'), name: value('name'), type: value('type'), parent, index: index++, error };
				steps.push(step);
				visit(child, step);
			} else if (local === 'document') {
				const part = (name: string) => child.children.find((c) => localName(c.name) === name)?.attributes;
				const [from, to] = [part('from'), part('to')];
				passed.push({
					from: from?.get('id') ?? '', fromPort: from?.get('port') ?? '', to: to?.get('id') ?? '', toPort: to?.get('port') ?? '',
					file: part('location')?.get('filename'), index: index++
				});
			} else {
				visit(child, parent);
			}
		});
		if (root) {
			visit(root, undefined);
		}
		return { steps, passed };
	}

	// the id of the head or foot of a compound or declared step, e.g. inner_head.2 for inner.2, the second use of 'inner'
	private static partId({ id, name }: TracedStep, part: 'head' | 'foot'): string {
		const base = name.replace(/^!/, '');
		return id.startsWith(base) ? `${base}_${part}${id.substring(base.length)}` : `${id}_${part}`;
	}

	// finds the declaration each traced step is in - and for one that's a call of a declared step, which is traced as that step,
	// the name of the step that calls it, by the call's id. They're numbered in the order they run, so where there are several
	// calls in one place, each is known by the steps its input is from. One that isn't known is left out
	private static resolve(steps: TracedStep[], passed: Passed[], declarations: Declaration[]): Map<string, string> {
		const calls = new Map<string, string>();
		const byId = new Map(steps.map((step) => [step.id, step]));
		steps.forEach((step) => {
			const container = step.parent?.declaration;
			if (step.type === 'p:declare-step') {
				const named = declarations.filter(({ name }) => name === step.name);
				// two libraries may use the same name
				const called = named.length > 1 ? named.filter(({ element }) => container?.calls.some((call) => call.element.attributes.get('filename') === element.attributes.get('filename'))) : named;
				step.declaration = called.length === 1 ? called[0] : undefined;
			} else {
				step.declaration = container;
			}
		});
		const origins = (step: TracedStep): string[] | undefined => {
			const found = passed.filter(({ to }) => to === XProcTrace.partId(step, 'head')).map((document) => {
				let from = document.from;
				for (let i = 0; i < 20 && byId.get(from)?.type === 'cx:splitter'; i++) {
					from = passed.find(({ to }) => to === from)?.from ?? '';
				}
				const source = byId.get(from);
				const caller = source?.type === 'cx:foot' && source.parent?.type === 'p:declare-step' ? source.parent : undefined;
				return caller ? calls.get(caller.id) : source?.name;
			});
			return found.length === 0 || found.includes(undefined) ? undefined : found as string[];
		};
		const waiting = [...new Map(steps.filter((step) => step.type === 'p:declare-step' && step.declaration && step.parent?.declaration).map((step) => [step.id, step])).values()];
		for (let found = true; found;) {
			found = false;
			for (const step of waiting.filter(({ id }) => !calls.has(id))) {
				const { parent } = step;
				const all = parent!.declaration!.calls.filter((call) => call.parent === parent!.name && call.element.attributes.get('filename') === step.declaration!.element.attributes.get('filename'));
				const siblings = waiting.filter((other) => other.parent!.id === parent!.id).map(({ id }) => calls.get(id));
				const free = all.filter(({ name }) => !siblings.includes(name));
				const from = all.length > 1 ? origins(step) : undefined;
				const matching = all.length === 1 ? all : !from ? [] : free.filter(({ element }) => {
					const inputs = element.children.filter((child) => localName(child.name) === 'inputs').flatMap((child) => child.children).map((port) => port.attributes.get('id') ?? '');
					const sources = inputs.flatMap((id) => parent!.declaration!.sources.get(id) ?? []);
					// a compound step's result is from its foot
					return from.every((origin) => sources.includes(origin) || sources.includes(origin.replace(/\/foot$/, '')));
				});
				if (matching.length === 1) {
					calls.set(step.id, matching[0].name);
					found = true;
				}
			}
		}
		return calls;
	}

	// the documents a step read and wrote in one run. An id is used again each time a loop is repeated
	private static run(step: TracedStep, index: TraceIndex): StepRun {
		const same = index.steps.get(step.id)!;
		const i = same.indexOf(step);
		const next = same[i + 1]?.index ?? Infinity;
		// a step reads what's passed in this run of the step it's in, from when its head starts - what was passed before may be for a
		// p:when that didn't run
		const containerHead = step.parent ? XProcTrace.partId(step.parent, 'head') : undefined;
		const start = Math.max(same[i - 1]?.index ?? -1, (index.steps.get(containerHead ?? '') ?? []).reduce((last, head) => head.index < step.index ? head.index : last, -1));
		const [head, foot] = [XProcTrace.partId(step, 'head'), XProcTrace.partId(step, 'foot')];
		const documents = (found: Passed[], port: (document: Passed) => string) => {
			const seen = new Set<string>();
			return found.flatMap((document) => {
				const name = port(document).replace(/^!/, '');
				// not an option, nor what XML Calabash keeps for the steps in a compound step
				if (!document.file || /^Q\{|^cache_/.test(name) || seen.has(`${name} ${document.file}`)) {
					return [];
				}
				seen.add(`${name} ${document.file}`);
				return [{ port: name, file: document.file }];
			});
		};
		const passed = (by: Map<string, Passed[]>, part: string) => [step.id, part].flatMap((id) => by.get(id) ?? []);
		const isFile = ({ from }: Passed) => index.steps.get(from)?.[0].type === 'cx:document';
		const read = passed(index.to, head).filter((document) => document.index > start && (same.length === 1 || document.index < step.index));
		const written = passed(index.from, foot).filter((document) => same.length === 1 || (document.index > step.index && document.index < next));
		// a file that's read for a port other than the main one, e.g. a stylesheet, is there to open from its href
		const inputs = documents(read.filter((document) => /^!?source$/.test(document.toPort) || !isFile(document)), ({ toPort }) => toPort);
		return { inputs, outputs: documents(written, ({ fromPort }) => fromPort), ...(step.error ? { error: step.error } : {}) };
	}
}
