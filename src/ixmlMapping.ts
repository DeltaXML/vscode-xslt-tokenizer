/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */

// an element or attribute of the grammar builder's result, as the adapter gives it (see IxmlParse.java): its rule, and
// the input it matched - in characters, not UTF-16 units
export interface IxmlNode {
	kind: 'element' | 'attribute';
	name: string;
	rule: string;
	start: number;
	end: number;
}

// a node mapped: where it is in the input - as UTF-16 offsets - and in the result's text: all of it, and its name
export interface IxmlMappedNode extends IxmlNode {
	inputStart: number;
	inputEnd: number;
	resultStart: number;
	resultEnd: number;
	nameStart: number;
	nameEnd: number;
	// what's highlighted for it in the result: an attribute, all of it - name="value"; an element, its start tag and
	// its end tag, if it has one
	highlights: [number, number][];
	// for paths: the element it's in
	parent?: IxmlMappedNode;
}

// an element of the result's text: its name; from its start tag's '<' to its end tag's '>'; where its start tag ends,
// and where its end tag starts, if it has one; and its attributes, each from its name to its value's closing quote
export interface IxmlResultElement {
	name: string;
	start: number;
	end: number;
	tagEnd: number;
	closeStart?: number;
	attributes: { name: string; start: number; end: number }[];
}

// the mapping between the grammar builder's input, result and rules: the result's elements are paired, in document
// order, with the adapter's - and each element's attributes by name. Undefined if they don't match, e.g. when the
// adapter walked another tree of an ambiguous parse than the one serialized
export class IxmlMapping {

	public static map(nodes: IxmlNode[], input: string, result: string): IxmlMappedNode[] | undefined {
		const tags = IxmlMapping.elements(result);
		const elements = nodes.filter((n) => n.kind === 'element');
		if (tags.length !== elements.length || tags.some((tag, i) => tag.name !== elements[i].name)) {
			return undefined;
		}
		const utf16 = IxmlMapping.utf16Offsets(input);
		const mapped: IxmlMappedNode[] = [];
		const stack: IxmlMappedNode[] = [];
		let element = -1;
		for (const node of nodes) {
			const inputStart = utf16(node.start);
			const inputEnd = utf16(node.end);
			if (node.kind === 'element') {
				const tag = tags[++element];
				while (stack.length > 0 && stack[stack.length - 1].resultEnd <= tag.start) {
					stack.pop();
				}
				const highlights: [number, number][] = [[tag.start, tag.tagEnd], ...(tag.closeStart !== undefined ? [[tag.closeStart, tag.end] as [number, number]] : [])];
				const m: IxmlMappedNode = { ...node, inputStart, inputEnd, resultStart: tag.start, resultEnd: tag.end, nameStart: tag.start + 1, nameEnd: tag.start + 1 + tag.name.length,
					highlights, parent: stack[stack.length - 1] };
				mapped.push(m);
				stack.push(m);
			} else {
				const tag = tags[element];
				const attribute = tag?.attributes.find((a) => a.name === node.name);
				if (!attribute) {
					return undefined;
				}
				mapped.push({ ...node, inputStart, inputEnd, resultStart: attribute.start, resultEnd: attribute.end, nameStart: attribute.start, nameEnd: attribute.start + node.name.length,
					highlights: [[attribute.start, attribute.end]], parent: mapped.find((m) => m.kind === 'element' && m.resultStart === tag.start) });
			}
		}
		return mapped;
	}

	// the innermost node at an offset in the result's text - an attribute, where it's in one
	public static atResult(nodes: IxmlMappedNode[], offset: number): IxmlMappedNode | undefined {
		return IxmlMapping.innermost(nodes.filter((n) => n.resultStart <= offset && offset < n.resultEnd), (n) => n.resultEnd - n.resultStart);
	}

	// the innermost node at an offset in the input - an attribute, where it matched the same input as its element
	public static atInput(nodes: IxmlMappedNode[], offset: number): IxmlMappedNode | undefined {
		return IxmlMapping.innermost(nodes.filter((n) => n.inputStart <= offset && (offset < n.inputEnd || (offset === n.inputEnd && n.inputStart === n.inputEnd))),
			(n) => n.inputEnd - n.inputStart);
	}

	// the path to a node, e.g. dates › date › @day
	public static path(node: IxmlMappedNode): string {
		const names: string[] = [];
		for (let n: IxmlMappedNode | undefined = node; n; n = n.parent) {
			names.unshift(n.kind === 'attribute' ? `@${n.name}` : n.name);
		}
		return names.join(' › ');
	}

	private static innermost(nodes: IxmlMappedNode[], size: (n: IxmlMappedNode) => number): IxmlMappedNode | undefined {
		// the smallest - of the same size, the last: within the others, or an attribute after its element
		return nodes.reduce<IxmlMappedNode | undefined>((best, n) => !best || size(n) <= size(best) ? n : best, undefined);
	}

	// a character offset as a UTF-16 one
	private static utf16Offsets(input: string): (offset: number) => number {
		if (!/[\uD800-\uDBFF]/.test(input)) {
			return (offset) => Math.min(offset, input.length);
		}
		const offsets: number[] = [];
		let utf16 = 0;
		for (const ch of input) {
			offsets.push(utf16);
			utf16 += ch.length;
		}
		offsets.push(utf16);
		return (offset) => offsets[Math.min(offset, offsets.length - 1)];
	}

	// the result's elements, in document order: the name, from the start tag's '<' to the end tag's '>', and each
	// attribute from its name to its value's closing quote - not in comments or processing instructions
	public static elements(xml: string): IxmlResultElement[] {
		const elements: IxmlResultElement[] = [];
		const open: number[] = [];
		let pos = 0;
		while (pos < xml.length) {
			const lt = xml.indexOf('<', pos);
			if (lt < 0) {
				break;
			}
			if (xml.startsWith('<!--', lt)) {
				const end = xml.indexOf('-->', lt + 4);
				pos = end < 0 ? xml.length : end + 3;
				continue;
			}
			if (xml.startsWith('<?', lt) || xml.startsWith('<!', lt)) {
				const end = xml.indexOf('>', lt);
				pos = end < 0 ? xml.length : end + 1;
				continue;
			}
			// the tag's end: its '>' outside quotes
			let end = lt + 1;
			let quote: string | undefined;
			for (; end < xml.length; end++) {
				const ch = xml[end];
				if (quote) {
					if (ch === quote) {
						quote = undefined;
					}
				} else if (ch === '"' || ch === '\'') {
					quote = ch;
				} else if (ch === '>') {
					break;
				}
			}
			const tag = xml.substring(lt, end + 1);
			if (tag.startsWith('</')) {
				const index = open.pop();
				if (index !== undefined) {
					elements[index].end = end + 1;
					elements[index].closeStart = lt;
				}
			} else {
				const name = /^<([^\s/>]+)/.exec(tag)?.[1] ?? '';
				const attributes: { name: string; start: number; end: number }[] = [];
				const attributePattern = /\s([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/g;
				for (let m = attributePattern.exec(tag); m; m = attributePattern.exec(tag)) {
					const start = lt + m.index + 1;
					attributes.push({ name: m[1], start, end: lt + m.index + m[0].length });
				}
				elements.push({ name, start: lt, end: end + 1, tagEnd: end + 1, attributes });
				if (!tag.endsWith('/>')) {
					open.push(elements.length - 1);
				}
			}
			pos = end + 1;
		}
		return elements;
	}
}
