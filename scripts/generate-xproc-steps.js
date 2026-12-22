/**
 * Generates src/xprocSteps.ts, the catalogue of XProc steps: the standard steps, and XML Calabash's and EXProc's extension
 * steps - from the p:declare-step on each step's page in XML Calabash's reference documentation. Run with
 * `npm run generate-xproc-steps`, e.g. for a new release of XML Calabash.
 */
const fs = require('fs');
const path = require('path');

const base = 'https://docs.xmlcalabash.com/reference/current/';
const decode = (s) => s.replace(/&(lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (m, r) => ({ lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[r.toLowerCase()] ??
	String.fromCodePoint(/^#x/i.test(r) ? parseInt(r.slice(2), 16) : parseInt(r.slice(1), 10))).replace(/&amp;/g, '&');
const text = (html) => decode(html.replace(/<[^>]+>/g, ''));

async function get(url) {
	const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
	if (!response.ok) {
		throw new Error(`${url}: ${response.status}`);
	}
	return response.text();
}

const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], decode(m[2] ?? m[3]).replace(/\s+/g, ' ').trim()]));

function step(page) {
	const plain = text(page);
	// without the listing's line numbers
	const declaration = [...plain.matchAll(/<p:declare-step\b[\s\S]*?<\/p:declare-step>/g)].map((m) => m[0].replace(/^\s*\d*\s*\|/gm, '')).find((d) => /^<p:declare-step[^>]*\stype=/.test(d));
	if (!declaration) {
		return undefined;
	}
	const root = attributes(/^<[^>]*>/.exec(declaration)[0]);
	const children = [...declaration.matchAll(/<p:(input|output|option)\b((?:"[^"]*"|'[^']*'|[^'">])*?)(?:\/>|>([\s\S]*?)<\/p:\1>)/g)].map((m) => ({ kind: m[1], content: m[3], ...attributes(m[2]) }));
	const ports = (kind) => {
		const all = children.filter((c) => c.kind === kind);
		return all.map((c) => ({
			port: c.port, ...(c.primary === 'true' || (all.length === 1 && c.primary !== 'false') ? { primary: true } : {}), ...(c.sequence === 'true' ? { sequence: true } : {}),
			...(kind === 'input' && (c.content?.trim() || c.href) ? { hasDefault: true } : {}), ...(c['content-types'] ? { contentTypes: c['content-types'] } : {})
		}));
	};
	const options = children.filter((c) => c.kind === 'option').map((c) => {
		const values = c.values ? [...c.values.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2]) : [];
		return { name: c.name, ...(c.as ? { as: c.as } : {}), ...(c.required === 'true' ? { required: true } : {}), ...(c.select ? { select: c.select } : {}), ...(values.length > 0 ? { values } : {}) };
	});
	const synopsis = /<header><h2>Synopsis<\/h2><\/header>\s*<p>([\s\S]*?)<\/p>/.exec(page);
	const paragraph = synopsis ? text(synopsis[1]).replace(/\s+/g, ' ').trim() : '';
	const description = /^[\s\S]*?[^.]\.(?=\s+[A-Z]|$)/.exec(paragraph)?.[0] ?? paragraph;
	const prefix = root.type.split(':')[0];
	const library = prefix === 'p' ? undefined : /<p:import\s+href="([^"]+)"/.exec(plain)?.[1];
	return { type: root.type, namespace: root[`xmlns:${prefix}`], description, inputs: ports('input'), outputs: ports('output'), options, ...(library ? { library } : {}) };
}

(async () => {
	const index = await get(base);
	const pages = [...new Set([...index.matchAll(/href="((?:p|cx|ex)-[^"#]+\.html)"/g)].map((m) => m[1]))];
	const steps = [];
	const skipped = [];
	// 12 at a time
	for (let i = 0; i < pages.length; i += 12) {
		const batch = pages.slice(i, i + 12);
		(await Promise.all(batch.map((page) => get(base + page)))).forEach((html, n) => {
			const found = step(html);
			if (found) {
				steps.push(found);
			} else {
				skipped.push(batch[n]);
			}
		});
	}
	// its other name, the one in the specification, has no page of its own
	const ixml = steps.findIndex((s) => s.type === 'p:ixml');
	if (ixml > -1 && !steps.some((s) => s.type === 'p:invisible-xml')) {
		steps.splice(ixml, 0, { ...steps[ixml], type: 'p:invisible-xml' });
		steps[ixml + 1].description = steps[ixml + 1].description.replace('p:invisible-xml', 'p:ixml');
	}
	const namespaces = {};
	steps.forEach((s) => {
		const prefix = s.type.split(':')[0];
		if (s.namespace && namespaces[prefix] && namespaces[prefix] !== s.namespace) {
			throw new Error(`two namespaces for ${prefix}: ${s.namespace}`);
		}
		namespaces[prefix] = s.namespace ?? namespaces[prefix];
		delete s.namespace;
	});
	if (steps.length < 100 || Object.keys(namespaces).length !== 3) {
		throw new Error(`only ${steps.length} steps found, with ${JSON.stringify(namespaces)}: has the documentation changed?`);
	}
	const literal = (value) => JSON.stringify(value).replace(/([{,])"(\w+)":/g, (m, before, name) => `${before === ',' ? ', ' : before}${name}: `);
	fs.writeFileSync(path.join(__dirname, '..', 'src', 'xprocSteps.ts'), `/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */

/*
 NOTE: this code was auto-generated using scripts/generate-xproc-steps.js
 from XML Calabash's reference documentation, ${base}
*/

export interface XProcPort { port: string, primary?: boolean, sequence?: boolean, hasDefault?: boolean, contentTypes?: string }
export interface XProcOption { name: string, as?: string, required?: boolean, select?: string, values?: string[] }
// library: the URI of the library declaring an extension step, for p:import
export interface XProcStep { type: string, description: string, inputs: XProcPort[], outputs: XProcPort[], options: XProcOption[], library?: string }

export const xprocStepNamespaces: { [prefix: string]: string } = ${literal(namespaces)};

export const xprocSteps: XProcStep[] = [
${steps.map((s) => '\t' + literal(s)).join(',\n')}
];
`);
	console.log(`${steps.length} steps; pages with none: ${skipped.join(', ')}`, namespaces);
})().catch((e) => { console.error(e); process.exit(1); });
