/**
 * Test suite for the links above the steps of an XProc pipeline, to the documents they read and wrote in a run (see
 * src/xprocTrace.ts and src/xprocStepDocuments.ts). The files in test/xproc-trace are those XML Calabash 3.1.4 wrote for
 * steps.xpl, with shorter names. A test that runs XML Calabash is in xprocRun.test.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { assert } from 'chai';
import { StepLink, XProcStepDocuments } from '../../src/xprocStepDocuments';
import { TracedFile, XProcTrace } from '../../src/xprocTrace';

const folder = path.join(__dirname, '..', '..', '..', 'test', 'xproc-trace');
const read = (name: string) => fs.readFileSync(path.join(folder, name), 'utf8');

suite('XProc: the documents of each step', () => {
	const pipeline = read('steps.xpl');
	const description = read('description.xml').split('FOLDER').join(pathToFileURL(folder).href);
	const traced = (texts: { [name: string]: string } = {}) => XProcTrace.read(description, read('trace.xml'), (file) => texts[path.basename(file)] ?? fs.readFileSync(file, 'utf8'));
	const links = (text: string, file: TracedFile) => XProcStepDocuments.links(text, file)?.map(({ start, links: stepLinks }) => ({
		line: text.substring(0, start).split('\n').length, step: /^<([^\s>]+)/.exec(text.substring(start))![1], links: stepLinks
	}));
	const shown = (stepLinks: StepLink[]) => stepLinks.map(({ title }) => title).join(' | ');
	const files = (stepLinks: StepLink[], title: string) => stepLinks.find((link) => link.title.startsWith(title))?.choices.map(({ file, other }) => path.basename(file, '.xml') + (other ? ` > ${path.basename(other, '.xml')}` : ''));
	const file = (all: Map<string, TracedFile>, name: string) => [...all].find(([f]) => path.basename(f) === name)![1];
	const at = (found: ReturnType<typeof links>, line: number, step: string) => found!.find((link) => link.line === line && link.step.replace('/', '') === step)!.links;
	const all = links(pipeline, file(traced(), 'steps.xpl'));

	test('a step\'s input, output and the two to compare', () => {
		const late = at(all, 11, 'p:add-attribute');
		assert.strictEqual(shown(late), 'input: source | output: result | compare input with output');
		assert.deepEqual([files(late, 'input'), files(late, 'output'), files(late, 'compare')], [['inline'], ['late'], ['inline > late']]);
	});

	test('steps without a name, after one that\'s left out by its use-when and before the step they read', () => {
		assert.deepEqual(files(at(all, 8, 'p:add-attribute'), 'compare'), ['late > add-attribute_2']);
		assert.isUndefined(all!.find(({ line }) => line === 9));
	});

	test('calls of a declared step: each by what it reads, as they don\'t run in the order they\'re written', () => {
		assert.deepEqual(files(at(all, 10, 'my:mark'), 'compare'), ['add-attribute_3 > add-attribute_3.2']);
		assert.deepEqual(files(at(all, 12, 'my:mark'), 'compare'), ['late > add-attribute_3']);
		// and the step in it, for every call
		const inner = at(all, 6, 'p:add-attribute');
		assert.strictEqual(shown(inner), 'input: source (6) | output: result (6) | compare input with output');
		assert.deepEqual(inner[2].choices.map(({ label }) => label), [1, 2, 3, 4, 5, 6].map((n) => `run ${n}`));
	});

	test('a loop: all it read and wrote - and each run of the steps in it', () => {
		const loop = at(all, 13, 'p:for-each');
		assert.strictEqual(shown(loop), 'input: source (2) | output: result (2) | compare input with output');
		assert.deepEqual(loop[2].choices.map(({ label }) => label), ['document 1', 'document 2']);
		assert.deepEqual(files(loop, 'compare'), ['select_IC1946 > add-attribute', 'select_IC1946-2 > add-attribute-2']);
		assert.deepEqual(files(at(all, 15, 'my:mark'), 'compare'), ['select_IC1946 > add-attribute_3.3', 'select_IC1946-2 > add-attribute_3.3-2']);
		assert.deepEqual(files(at(all, 16, 'my:mark'), 'compare'), ['add-attribute_3.3 > add-attribute_3.4', 'add-attribute_3.3-2 > add-attribute_3.4-2']);
		// two documents read, one written: that one with each
		assert.deepEqual(files(at(all, 20, 'p:wrap-sequence'), 'compare'), ['add-attribute > wrap-sequence', 'add-attribute-2 > wrap-sequence']);
	});

	test('a step that passes its input on, in a p:if - which was true in one run of the loop', () => {
		const identity = at(all, 18, 'p:identity');
		assert.strictEqual(shown(identity), 'input: source | output: result | output is the input, unchanged');
		assert.deepEqual(files(identity, 'input'), ['add-attribute-2']);
		assert.deepEqual(identity[2].choices, []);
	});

	test('p:viewport, and p:try with a step that failed', () => {
		assert.deepEqual(files(at(all, 21, 'p:viewport'), 'compare'), ['wrap-sequence > viewport_foot']);
		assert.lengthOf(files(at(all, 21, 'p:add-attribute'), 'compare')!, 2);
		assert.strictEqual(shown(at(all, 22, 'p:error')), 'failed: e | input: source');
		assert.strictEqual(shown(at(all, 22, 'p:catch')), 'output: result');
	});

	test('the steps of a library the pipeline imports', () => {
		const library = links(read('lib.xpl'), file(traced(), 'lib.xpl'));
		assert.deepEqual(library!.map(({ step, links: stepLinks }) => [step, shown(stepLinks)]), [
			['p:add-attribute', 'input: source (2) | output: result (2) | compare input with output'], ['p:identity/', 'input: source (2) | output: result (2) | output is the input, unchanged']]);
	});

	test('after an edit: the links move with their steps, but aren\'t shown for other steps than those that ran', () => {
		const ran = file(traced(), 'steps.xpl');
		const moved = links(pipeline.replace('  <p:wrap-sequence wrapper="all"/>', '\n\n  <p:wrap-sequence wrapper="other"/>'), ran);
		assert.deepEqual(files(at(moved, 22, 'p:wrap-sequence'), 'output'), ['wrap-sequence']);
		assert.isUndefined(links(pipeline.replace('  <p:wrap-sequence', '  <p:identity/><p:wrap-sequence'), ran));
	});

	test('steps that can\'t be matched have no links', () => {
		// not the file that ran: another p:add-attribute, so which of those without a name is which isn't known
		const other = pipeline.replace('  <p:wrap-sequence', '  <p:add-attribute match="/*" attribute-name="x" attribute-value="1"/><p:wrap-sequence');
		const found = links(other, file(traced({ 'steps.xpl': other }), 'steps.xpl'))!;
		assert.isUndefined(found.find(({ line }) => line === 8));
		assert.deepEqual(files(at(found, 11, 'p:add-attribute'), 'output'), ['late']);
		assert.strictEqual(XProcTrace.read('', '', () => undefined).size, 0);
		assert.strictEqual([...traced()].length, 2);
	});
});
