/**
 * Test suite for running XProc 3 pipelines with XML Calabash: the command line for an 'xproc' task, the task Quick Run saves
 * for a pipeline, and the problem matcher (see src/xprocTaskProvider.ts and src/xprocRun.ts). The last tests run XML
 * Calabash, when XPROC_CALABASH is set to its folder and the test window has a folder open, as Quick Run needs one
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { assert } from 'chai';
import * as vscode from 'vscode';
import { FileSelection } from '../../src/fileSelection';
import { SaxonTaskProvider } from '../../src/saxonTaskProvider';
import { XProcPortFiles } from '../../src/xprocPortFiles';
import { XProcRun } from '../../src/xprocRun';
import { XProcStepDocuments } from '../../src/xprocStepDocuments';
import { XProcTask, XProcTaskProvider } from '../../src/xprocTaskProvider';

suite('XProc: running pipelines', () => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'xproc-run-')));
	suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));
	const folder = path.resolve('/work/project');
	const xmlns = 'xmlns:p="http://www.w3.org/ns/xproc" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:ex="urn:ex" version="3.1"';
	const task = (properties: Partial<XProcTask>): XProcTask => ({ type: 'xproc', label: 't', pipelineFile: '${workspaceFolder}/p.xpl', ...properties });
	const args = (properties: Partial<XProcTask>, catalog?: string) => XProcTaskProvider.runArguments(task(properties), folder, catalog);

	suite('the command line', () => {
		// on Windows, every path is given as a URI
		const plain = (...names: string[]) => process.platform === 'win32' ? pathToFileURL(path.join(folder, ...names)).href : path.join(folder, ...names);

		test('ports, options and serialization parameters - the options after the pipeline', () => {
			assert.deepEqual(args({
				inputPorts: { source: '${workspaceFolder}/in.xml', more: ['a.xml', 'http://example.com/b.xml'] }, outputPorts: { result: '${command:xslt-xpath.pickResultFile}' },
				pipelineOptions: { size: 3, names: ['a', 'b'], map: '?map{}', wanted: '${input:x}' }, serialization: { indent: true, 'two::method': 'text' }, namespaces: { ex: 'urn:ex' }, step: 'ex:s'
			}), ['run', '--namespace:ex=urn:ex', '--step:ex:s', `--input:source=${plain('in.xml')}`, `--input:more=${plain('a.xml')}`, '--input:more=http://example.com/b.xml', '--output:result=${command:xslt-xpath.pickResultFile}',
				plain('p.xpl'), 'size=3', 'names=a', 'names=b', 'map=?map{}', 'wanted=${input:x}', '!indent=true', '!two::method=text']);
		});

		test('a path with a space or another character not allowed in a URI is given as a URI - but not an output or configuration file', () => {
			const found = args({ pipelineFile: 'my pipes/é.xpl', inputPorts: { source: 'a#b.xml' }, outputPorts: { result: 'my results/r.xml' }, configFilename: 'my config.xml', catalogFilenames: 'one.xml; my cat.xml' });
			assert.deepEqual(found, ['run', '--configuration:my config.xml', `--catalog:${plain('one.xml')}`, `--catalog:${pathToFileURL(path.join(folder, 'my cat.xml')).href}`,
				`--input:source=${pathToFileURL(path.join(folder, 'a#b.xml')).href}`, '--output:result=my results/r.xml', pathToFileURL(path.join(folder, 'my pipes', 'é.xpl')).href]);
			assert.match(found[found.length - 1], /my%20pipes\/%C3%A9\.xpl$/);
		});

		test('a path that isn\'t known until the task runs is as it is', () => {
			assert.include(args({ inputPorts: { source: '${command:xslt-xpath.pickXmlSourceFile}', other: '-' } }), '--input:source=${command:xslt-xpath.pickXmlSourceFile}');
			assert.include(args({ inputPorts: { source: '-' } }), '--input:source=-');
		});

		test('the catalog setting, unless the task has its own', () => {
			assert.include(args({}, path.join(folder, 'c.xml')), `--catalog:${plain('c.xml')}`);
			assert.isUndefined(args({ catalogFilenames: '' }, path.join(folder, 'c.xml')).find((arg) => arg.startsWith('--catalog')));
		});

		test('other options - and those set to false', () => {
			assert.deepEqual(args({ assertions: 'error', verbosity: 'warn', explain: true, stacktrace: false, licensed: false, execute: false, graphsDirectory: 'g', additionalArguments: ['--visualizer:plain'] }),
				['run', '--assertions:error', '--verbosity:warn', '--licensed:false', '--graphs:g', '--explain', '--nogo', '--visualizer:plain', plain('p.xpl')]);
			assert.deepEqual(args({ execute: true }), ['run', plain('p.xpl')]);
		});

		test('XML Calabash\'s jar: found in its folder, after the jars in its extra folder', () => {
			const install = path.join(dir, 'calabash');
			fs.mkdirSync(path.join(install, 'extra'), { recursive: true });
			['xmlcalabash-app-3.1.4.jar', 'xmlcalabash-app-3.1.10.jar', 'extra/step.jar', 'extra/README.md'].forEach((name) => fs.writeFileSync(path.join(install, name), ''));
			const jar = path.join(install, 'xmlcalabash-app-3.1.10.jar');
			assert.strictEqual(XProcTaskProvider.jar(install), jar);
			assert.strictEqual(XProcTaskProvider.jar(jar), jar);
			assert.isUndefined(XProcTaskProvider.jar(path.join(install, 'none')));
			assert.isUndefined(XProcTaskProvider.jar(path.join(install, 'extra')));
			assert.deepEqual(XProcTaskProvider.javaArguments(task({ calabashPath: install, javaOptions: ['-Xmx1g'], classPathEntries: ['my.jar'] }), folder).slice(0, 5),
				['-Xmx1g', '-cp', ['my.jar', path.join(install, 'extra', 'step.jar'), jar].join(path.delimiter), 'com.xmlcalabash.app.Main', 'run']);
		});
	});

	suite('the task for a pipeline', () => {
		const create = async (pipeline: string, picked: { [port: string]: string } = {}, index = 0) => {
			const asked: string[] = [];
			const created = await XProcRun.createTask('t', '${workspaceFolder}/p.xpl', XProcRun.pipelines(pipeline)[index], pipeline.includes('p:library'), (file) => SaxonTaskProvider.toStoredPath(file, folder), async (port, canBeNone) => {
				asked.push(port + (canBeNone ? '?' : ''));
				return picked[port];
			});
			return { asked, created };
		};

		test('a file for each input that needs one, a result file for the primary output, and a value for each required option', async () => {
			const { asked, created } = await create(`<p:declare-step ${xmlns}><p:input port="source" primary="true"/><p:input port="more"/><p:input port="all" sequence="true"/><p:input port="own"><p:documentation/><a/></p:input>
<p:input port="doc"><p:documentation>x</p:documentation></p:input><p:output port="result" primary="true"/><p:output port="report"/>
<p:option name="size" as="xs:integer" required="true"/><p:option name="ex:map" as="map(*)" required="true"/><p:option name="other" select="1"/><p:identity/></p:declare-step>`,
			{ source: path.join(folder, 'data', 'in.xml'), more: path.resolve('/elsewhere/m.xml'), doc: path.join(folder, 'd.xml') });
			assert.deepEqual(asked, ['source', 'more', 'doc']);
			assert.deepEqual(created!.task, {
				type: 'xproc', label: 't', calabashPath: '${config:XSLT.tasks.xmlCalabashPath}', pipelineFile: '${workspaceFolder}/p.xpl', namespaces: { ex: 'urn:ex' },
				inputPorts: { source: '${workspaceFolder}/data/in.xml', more: path.resolve('/elsewhere/m.xml'), doc: '${workspaceFolder}/d.xml' }, outputPorts: { result: '${command:xslt-xpath.pickResultFile}' },
				pipelineOptions: { size: '${input:xprocOption-size}', 'ex:map': '?${input:xprocOption-ex-map}' }, group: { kind: 'build' }
			});
			assert.deepEqual(created!.inputs.map(({ args: { name, xpath } }) => [name, xpath]), [['size', false], ['ex:map', true]]);
		});

		test('no file for a primary input that takes a sequence - and no task if one that\'s needed isn\'t picked', async () => {
			const sequence = await create(`<p:declare-step ${xmlns}><p:input port="source" sequence="true"/><p:identity/></p:declare-step>`, { source: 'none' });
			assert.deepEqual(sequence.asked, ['source?']);
			assert.isUndefined(sequence.created!.task.inputPorts);
			assert.isUndefined(sequence.created!.task.outputPorts);
			assert.isUndefined((await create(`<p:declare-step ${xmlns}><p:input port="source"/><p:identity/></p:declare-step>`)).created);
		});

		test('a step of a library: by its name, or its type with its namespace', async () => {
			const library = `<p:library ${xmlns}><p:declare-step type="ex:one"><p:declare-step type="ex:inner"/><p:identity/></p:declare-step><p:declare-step type="ex:two" name="second"><p:identity/></p:declare-step></p:library>`;
			assert.deepEqual(XProcRun.pipelines(library).map(({ type }) => type), ['ex:one', 'ex:two']);
			const one = (await create(library)).created!.task;
			assert.deepEqual([one.step, one.namespaces], ['ex:one', { ex: 'urn:ex' }]);
			const two = (await create(library, {}, 1)).created!.task;
			assert.deepEqual([two.step, two.namespaces], ['second', undefined]);
		});

		test('found again by its pipeline, whatever its label', () => {
			assert.isTrue(XProcRun.isTaskFor(task({ label: 'other' }), path.join(folder, 'p.xpl'), folder));
			assert.isTrue(XProcRun.isTaskFor(task({ pipelineFile: 'p.xpl' }), path.join(folder, 'p.xpl'), folder));
			assert.isFalse(XProcRun.isTaskFor(task({}), path.join(folder, 'q.xpl'), folder));
			assert.isFalse(XProcRun.isTaskFor({ ...task({}), type: 'xslt' }, path.join(folder, 'p.xpl'), folder));
		});

		test('added to tasks.json: keeping its comments, and with each input once', async () => {
			const { created } = await create(`<p:declare-step ${xmlns}><p:option name="size" required="true"/><p:identity/></p:declare-step>`);
			const once = SaxonTaskProvider.withTask('{\n\t// mine\n\t"tasks": []\n}', created!.task, created!.inputs);
			assert.include(once, '// mine');
			const twice = JSON.parse(SaxonTaskProvider.withTask(once, { ...created!.task, label: 'u' }, created!.inputs).replace('// mine', ''));
			assert.deepEqual([twice.version, twice.tasks.map((t: { label: string }) => t.label), twice.inputs.length], ['2.0.0', ['t', 'u'], 1]);
		});

		test('its result: the first output port\'s file', () => {
			assert.strictEqual(XProcTaskProvider.resultPath(task({ outputPorts: { a: '-', b: 'r.xml', c: 's.xml' } })), 'r.xml');
			assert.isUndefined(XProcTaskProvider.resultPath(task({})));
		});
	});

	test('with no folder open: a message, and nothing is run', async function () {
		if (vscode.workspace.workspaceFolders) {
			this.skip();
		}
		await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
		const file = path.join(dir, 'alone.xpl');
		fs.writeFileSync(file, `<p:declare-step ${xmlns}><p:identity><p:with-input><a/></p:with-input></p:identity></p:declare-step>`);
		await vscode.window.showTextDocument(vscode.Uri.file(file));
		const messages: string[] = [];
		const { showErrorMessage } = vscode.window;
		(vscode.window as { showErrorMessage: unknown }).showErrorMessage = async (message: string) => { messages.push(message); };
		try {
			await vscode.commands.executeCommand(XProcRun.runCommand);
			await vscode.commands.executeCommand(XProcRun.editCommand);
		} finally {
			(vscode.window as { showErrorMessage: unknown }).showErrorMessage = showErrorMessage;
			await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
		}
		assert.lengthOf(messages, 2);
		messages.forEach((message) => assert.include(message, 'open the folder your pipeline is in first'));
	});

	suite('the files of a pipeline\'s ports, shown above them', () => {
		const pick = '${command:xslt-xpath.pickResultFile}';
		const pipeline = `<p:declare-step ${xmlns}><p:input port="source"/><p:input port="more" sequence="true"/><p:output port="result" primary="true"/><p:output port="report"/>
<p:declare-step type="ex:inner"><p:input port="source"/><p:identity/></p:declare-step><p:identity/></p:declare-step>`;
		const titles = (tasks: XProcTask[], picked = {}, lastPicked: string[] = [], text = pipeline) => {
			const ports = XProcPortFiles.ports(text, path.join(folder, 'p.xpl'), folder, tasks, picked, lastPicked);
			// each is at the element of its port
			ports.forEach(({ start, port, isInput }) => assert.isTrue(text.substring(start).startsWith(`<p:${isInput ? 'input' : 'output'} port="${port}"`)));
			return ports.map((port) => `${port.port}: ${XProcPortFiles.title(port, folder)}`);
		};

		test('a file, several, a URI, and one elsewhere - not the terminal, a port of an inner step, or one the task doesn\'t have', () => {
			assert.deepEqual(titles([task({ inputPorts: { source: '${workspaceFolder}/data/in.xml', more: ['a.xml', 'http://example.com/b.xml'] }, outputPorts: { result: '-' } })]), ['source: data/in.xml', 'more: 2 files']);
			const elsewhere = path.resolve('/elsewhere/r.html');
			assert.deepEqual(titles([task({ inputPorts: { source: 'http://example.com/b.xml', more: pathToFileURL(path.join(folder, 'my file.xml')).href }, outputPorts: { result: elsewhere, report: 'out/r.xml' } })]),
				['source: http://example.com/b.xml', 'more: my file.xml', `result: ${elsewhere}`, 'report: out/r.xml']);
			assert.deepEqual(titles([task({ inputPorts: { source: '${file}', more: '${env:HOME}/a.xml' } })]), []);
		});

		test('no task for the pipeline, or an XProc 1.0 pipeline', () => {
			assert.deepEqual(titles([task({ pipelineFile: 'other.xpl', inputPorts: { source: 'a.xml' } })]), []);
			assert.deepEqual(titles([task({ inputPorts: { source: 'a.xml' } })], {}, [], pipeline.replace('version="3.1"', 'version="1.0"')), []);
		});

		test('a file picked when the task runs: the last one picked for that task', () => {
			const one = task({ outputPorts: { result: pick } });
			assert.deepEqual(titles([one]), ['result: file picked when run']);
			assert.deepEqual(titles([one], { t: { [pick]: path.join(folder, 'out.xml') } }), ['result: out.xml']);
			assert.deepEqual(titles([one], { other: { [pick]: path.join(folder, 'out.xml') } }), ['result: file picked when run']);
			assert.deepEqual(titles([task({ inputPorts: { more: ['a.xml', '${input:b}'] } })]), ['more: a.xml, and one picked when run']);
		});

		test('several tasks: the one picked last, with its name', () => {
			const tasks = [task({ label: 'one', inputPorts: { source: '1.xml' } }), task({ label: 'two', inputPorts: { source: '2.xml' } })];
			assert.deepEqual(titles(tasks), ['source: 1.xml - one']);
			assert.deepEqual(titles(tasks, {}, ['deleted', 'two', 'one']), ['source: 2.xml - two']);
		});

		test('the steps of a library, each with the task that runs it', () => {
			const step = (attributes: string) => `<p:declare-step ${attributes}><p:input port="source"/><p:identity/></p:declare-step>`;
			const library = `<p:library ${xmlns}>${step('type="ex:one"')}${step('type="ex:two" name="second"')}${step('type="ex:three"')}</p:library>`;
			assert.deepEqual(titles([task({ inputPorts: { source: '1.xml' } }), task({ label: 'u', step: 'second', inputPorts: { source: '2.xml' } })], {}, [], library), ['source: 1.xml', 'source: 2.xml']);
			assert.deepEqual(titles([task({ step: 'ex:three', inputPorts: { source: '3.xml' } })], {}, [], library), ['source: 3.xml']);
		});

		test('an output of several documents: the files written, in order', () => {
			const out = path.join(dir, 'pages');
			assert.deepEqual(XProcPortFiles.written(path.join(out, 'p%d.xml')), []);
			fs.mkdirSync(out);
			['p10.xml', 'p2.xml', 'p.xml', 'p1.xmlx', 'pa.xml'].forEach((name) => fs.writeFileSync(path.join(out, name), ''));
			assert.deepEqual(XProcPortFiles.written(path.join(out, 'p%d.xml')).map((file) => path.basename(file)), ['p2.xml', 'p10.xml']);
			assert.deepEqual(XProcPortFiles.written(path.join(out, 'none.xml')), [path.join(out, 'none.xml')]);
		});
	});

	suite('Quick Run checks the XML Calabash its task uses', () => {
		// in a workspace folder, so skipped without one
		const run = async (name: string, calabashPath?: string) => {
			const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
			const tasksFile = path.join(root, '.vscode', 'tasks.json');
			const before = fs.existsSync(tasksFile) ? fs.readFileSync(tasksFile, 'utf8') : undefined;
			const pipelineFile = path.join(dir, `${name}.xpl`);
			fs.writeFileSync(pipelineFile, `<p:declare-step ${xmlns}><p:input port="source"/><p:identity/></p:declare-step>`);
			fs.mkdirSync(path.dirname(tasksFile), { recursive: true });
			fs.writeFileSync(tasksFile, JSON.stringify({ version: '2.0.0', tasks: name === 'new' ? [] : [{ type: 'xproc', label: name, pipelineFile, ...(calabashPath ? { calabashPath } : {}) }] }));
			const checked: string[] = [];
			const { showErrorMessage } = vscode.window;
			const { executeTask } = vscode.tasks;
			(vscode.window as { showErrorMessage: unknown }).showErrorMessage = async (message: string) => { checked.push(message); };
			(vscode.tasks as { executeTask: unknown }).executeTask = async (t: vscode.Task) => { checked.push(`run ${t.name}`); };
			// no file should be asked for - if one is, the test fails, rather than waiting for an answer
			const { pickFile } = FileSelection.instance;
			FileSelection.instance.pickFile = async ({ label }) => { checked.push(`asked: ${label}`); return undefined; };
			try {
				await vscode.window.showTextDocument(vscode.Uri.file(pipelineFile));
				await vscode.commands.executeCommand(XProcRun.runCommand);
				return checked;
			} finally {
				(vscode.window as { showErrorMessage: unknown }).showErrorMessage = showErrorMessage;
				(vscode.tasks as { executeTask: unknown }).executeTask = executeTask;
				FileSelection.instance.pickFile = pickFile;
				await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
				before === undefined ? fs.rmSync(tasksFile) : fs.writeFileSync(tasksFile, before);
			}
		};
		const config = () => vscode.workspace.getConfiguration('XSLT.tasks');
		let setting: string | undefined;
		const good = path.join(dir, 'good');
		suiteSetup(async function () {
			if (!vscode.workspace.workspaceFolders) {
				this.skip();
			}
			await vscode.extensions.getExtension('deltaxml.xslt-xpath')?.activate();
			fs.mkdirSync(good);
			fs.writeFileSync(path.join(good, 'xmlcalabash-app-3.1.4.jar'), '');
			setting = config().inspect<string>('xmlCalabashPath')?.globalValue;
		});
		suiteTeardown(async () => {
			if (vscode.workspace.workspaceFolders) {
				await config().update('xmlCalabashPath', setting, vscode.ConfigurationTarget.Global);
			}
		});

		test('the task\'s own path, whatever the setting is', async () => {
			await config().update('xmlCalabashPath', undefined, vscode.ConfigurationTarget.Global);
			assert.deepEqual(await run('own', good), ['run own']);
			await config().update('xmlCalabashPath', good, vscode.ConfigurationTarget.Global);
			const wrong = await run('wrong', path.join(dir, 'none'));
			assert.lengthOf(wrong, 1);
			assert.include(wrong[0], 'see "calabashPath" in the task \'wrong\'');
		});

		test('the setting, for a task with no path or the setting\'s variable - and before a new task\'s files are asked for', async () => {
			await config().update('xmlCalabashPath', good, vscode.ConfigurationTarget.Global);
			assert.deepEqual(await run('none'), ['run none']);
			assert.deepEqual(await run('variable', XProcTaskProvider.settingVariable), ['run variable']);
			await config().update('xmlCalabashPath', undefined, vscode.ConfigurationTarget.Global);
			for (const name of ['none', 'new']) {
				const messages = await run(name);
				assert.lengthOf(messages, 1);
				assert.include(messages[0], 'set the "XSLT.tasks.xmlCalabashPath" setting');
			}
		});
	});

	test('the problem matcher: an error\'s file, line, column, code and message', () => {
		const matchers = vscode.extensions.getExtension('deltaxml.xslt-xpath')!.packageJSON.contributes.problemMatchers as { name: string; pattern: { regexp: string }[] }[];
		const regexp = new RegExp(matchers.find(({ name }) => name === 'xml-calabash')!.pattern[0].regexp);
		const match = (line: string) => regexp.exec(line)?.slice(1);
		assert.deepEqual(match('Error: err:XS0022 at static.xpl:4:27: Cannot connect to port on unknown step “no”.'), ['Error', 'err:XS0022', 'static.xpl', '4', '27', 'Cannot connect to port on unknown step “no”.']);
		assert.deepEqual(match('Error: xs:foo at dyn.xpl:3:24 (in dyn.xpl): boom'), ['Error', 'xs:foo', 'dyn.xpl', '3', '24', 'boom']);
		assert.deepEqual(match('Error: err:XD0049 in file:/a/wf.xpl:4:3: Document is not well formed.')?.slice(2, 5), ['/a/wf.xpl', '4', '3']);
		assert.strictEqual(match('Error: err:XD0049 in file:///a/wf.xpl:4:3: x')?.[2], '/a/wf.xpl');
		assert.strictEqual(match('Error: err:XD0049 in file:/C:/a/wf.xpl:4:3: x')?.[2], 'C:/a/wf.xpl');
		assert.isUndefined(match('Error: err:XS0018: Required option “n” has not been provided.'));
	});

	suite('with XML Calabash', function () {
		this.timeout(20000);
		const calabash = process.env.XPROC_CALABASH;
		const runTask = async (properties: Partial<XProcTask>) => {
			const vscodeTask = XProcTaskProvider.getTask(task({ calabashPath: calabash, ...properties }))!;
			return new Promise<number | undefined>((resolve, reject) => {
				const ended = vscode.tasks.onDidEndTaskProcess((e) => {
					if (e.execution.task.name === vscodeTask.name) {
						ended.dispose();
						resolve(e.exitCode);
					}
				});
				vscode.tasks.executeTask(vscodeTask).then(undefined, reject);
			});
		};
		setup(function () {
			if (!calabash || !vscode.workspace.workspaceFolders) {
				this.skip();
			}
		});

		test('a pipeline in a folder with a space in its name writes its result, with its options and serialization', async () => {
			const spaced = path.join(dir, 'my pipelines');
			fs.mkdirSync(spaced);
			fs.writeFileSync(path.join(spaced, 'in put.xml'), '<doc/>');
			fs.writeFileSync(path.join(spaced, 'p.xpl'), `<p:declare-step ${xmlns}><p:input port="source"/><p:output port="result"/><p:option name="n" as="xs:integer" required="true"/><p:add-attribute match="/*" attribute-name="n" attribute-value="{$n}"/></p:declare-step>`);
			const result = path.join(spaced, 'the result.xml');
			assert.strictEqual(await runTask({ label: 'runs', pipelineFile: path.join(spaced, 'p.xpl'), inputPorts: { source: path.join(spaced, 'in put.xml') }, outputPorts: { result }, pipelineOptions: { n: '?1 + 2' }, serialization: { 'omit-xml-declaration': true } }), 0);
			assert.strictEqual(fs.readFileSync(result, 'utf8').trim(), '<doc n="3"/>');
		});

		test('the ports\' files above them: picked in the run, and opened from there', async () => {
			const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
			const tasksFile = path.join(root, '.vscode', 'tasks.json');
			const before = fs.existsSync(tasksFile) ? fs.readFileSync(tasksFile, 'utf8') : undefined;
			const [pipelineFile, input, result] = ['ports.xpl', 'ports in.xml', 'ports out.xml'].map((name) => path.join(dir, name));
			const label = `ports ${Date.now()}`;
			fs.writeFileSync(input, '<doc/>');
			fs.writeFileSync(pipelineFile, `<p:declare-step ${xmlns}>\n<p:input port="source"/>\n<p:output port="result"/>\n<p:identity/>\n</p:declare-step>`);
			fs.mkdirSync(path.dirname(tasksFile), { recursive: true });
			fs.writeFileSync(tasksFile, JSON.stringify({ version: '2.0.0', tasks: [{ type: 'xproc', label, calabashPath: calabash, pipelineFile, inputPorts: { source: input }, outputPorts: { result: '${command:xslt-xpath.pickResultFile}' } }] }));
			const { pickResultFile } = FileSelection.instance;
			FileSelection.instance.pickResultFile = async () => { FileSelection.instance.completedPick = true; FileSelection.instance.pickedValues.set(FileSelection.RESULT_LABEL, result); return result; };
			const { showInformationMessage } = vscode.window;
			const messages: string[] = [];
			(vscode.window as { showInformationMessage: unknown }).showInformationMessage = async (message: string) => { messages.push(message); };
			const lenses = async () => (await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', vscode.Uri.file(pipelineFile), 10)).map(({ range, command }) => ({ line: range.start.line, command: command! }));
			try {
				await vscode.window.showTextDocument(vscode.Uri.file(pipelineFile));
				assert.deepEqual((await lenses()).map(({ line, command }) => [line, command.title]), [[1, input], [2, 'file picked when run']]);
				await vscode.commands.executeCommand(XProcRun.runCommand);
				let found = await lenses();
				for (let i = 0; i < 100 && found[1].command.title !== result; i++) {
					await new Promise((resolve) => setTimeout(resolve, 100));
					found = await lenses();
				}
				assert.strictEqual(found[1].command.title, result);
				for (const [i, file] of [input, result].entries()) {
					await vscode.commands.executeCommand(found[i].command.command, ...found[i].command.arguments!);
					assert.strictEqual(vscode.window.activeTextEditor?.document.fileName, file);
					await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
				}
				fs.rmSync(result);
				await vscode.commands.executeCommand(found[1].command.command, ...found[1].command.arguments!);
				assert.include(messages[messages.length - 1], 'hasn\'t been written yet');
			} finally {
				FileSelection.instance.pickResultFile = pickResultFile;
				(vscode.window as { showInformationMessage: unknown }).showInformationMessage = showInformationMessage;
				before === undefined ? fs.rmSync(tasksFile) : fs.writeFileSync(tasksFile, before);
			}
		});

		test('the documents of each step: links above the steps, to open and compare them, until they\'re cleared', async () => {
			const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
			const tasksFile = path.join(root, '.vscode', 'tasks.json');
			const before = fs.existsSync(tasksFile) ? fs.readFileSync(tasksFile, 'utf8') : undefined;
			const [pipelineFile, input, result] = ['step documents.xpl', 'step in.xml', 'step out.xml'].map((name) => path.join(dir, name));
			fs.writeFileSync(input, '<doc/>');
			fs.writeFileSync(pipelineFile, `<p:declare-step ${xmlns}>\n<p:input port="source"/>\n<p:output port="result"/>\n<p:option name="n" required="true"/>\n<p:add-attribute match="/*" attribute-name="n" attribute-value="{$n}"/>\n</p:declare-step>`);
			fs.mkdirSync(path.dirname(tasksFile), { recursive: true });
			// with an input of tasks.json, as Quick Run saves for a required option
			fs.writeFileSync(tasksFile, JSON.stringify({ version: '2.0.0', inputs: [{ id: 'n', type: 'command', command: 'xslt-xpath.testValue' }],
				tasks: [{ type: 'xproc', label: `steps ${Date.now()}`, calabashPath: calabash, pipelineFile, inputPorts: { source: input }, outputPorts: { result }, pipelineOptions: { n: '${input:n}' } }] }));
			const value = vscode.commands.registerCommand('xslt-xpath.testValue', () => 'seven');
			const lenses = async () => (await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', vscode.Uri.file(pipelineFile), 20)).map(({ range, command }) => ({ line: range.start.line, command: command! }));
			const until = async (isDone: (found: { line: number; command: vscode.Command }[]) => boolean) => {
				let found = await lenses();
				for (let i = 0; i < 150 && !isDone(found); i++) {
					await new Promise((resolve) => setTimeout(resolve, 100));
					found = await lenses();
				}
				return found;
			};
			try {
				await vscode.window.showTextDocument(vscode.Uri.file(pipelineFile));
				await vscode.commands.executeCommand(XProcStepDocuments.runCommand);
				const found = await until((all) => all.some(({ line }) => line === 4));
				const step = found.filter(({ line }) => line === 4).map(({ command }) => command);
				assert.deepEqual(step.map(({ title }) => title), ['input: source', 'output: result', 'compare input with output']);
				assert.include(fs.readFileSync(result, 'utf8'), '<doc n="seven"/>');
				await vscode.commands.executeCommand(step[1].command, ...step[1].arguments!);
				assert.include(vscode.window.activeTextEditor!.document.getText(), '<doc n="seven"/>');
				await vscode.commands.executeCommand(step[2].command, ...step[2].arguments!);
				const tab = vscode.window.tabGroups.activeTabGroup.activeTab!;
				assert.instanceOf(tab.input, vscode.TabInputTextDiff);
				assert.strictEqual(tab.label, 'p:add-attribute: input ↔ output');
				const clear = found.find(({ line, command }) => line === 0 && command.title === 'clear')!.command;
				await vscode.commands.executeCommand(clear.command, ...clear.arguments!);
				assert.isFalse((await until((all) => all.every(({ line }) => line !== 4))).some(({ line }) => line === 4 || line === 0));
				assert.isFalse(fs.existsSync((step[1].arguments![0] as { choices: { file: string }[] }).choices[0].file));
			} finally {
				value.dispose();
				await vscode.commands.executeCommand('workbench.action.closeAllEditors');
				before === undefined ? fs.rmSync(tasksFile) : fs.writeFileSync(tasksFile, before);
			}
		});

		test('a pipeline with an error: a failed run, and a problem at its line', async () => {
			const file = path.join(dir, 'wrong.xpl');
			fs.writeFileSync(file, `<p:declare-step ${xmlns}>\n<p:output port="result"/>\n<p:error code="ex:no"><p:with-input><m>stopped</m></p:with-input></p:error>\n</p:declare-step>`);
			assert.strictEqual(await runTask({ label: 'fails', pipelineFile: file }), 1);
			let found: vscode.Diagnostic[] = [];
			for (let i = 0; i < 50 && found.length === 0; i++) {
				await new Promise((resolve) => setTimeout(resolve, 100));
				found = vscode.languages.getDiagnostics(vscode.Uri.file(file)).filter((d) => d.message.includes('stopped'));
			}
			assert.deepEqual(found.map((d) => [d.range.start.line, d.severity]), [[2, vscode.DiagnosticSeverity.Error]]);
		});
	});
});
