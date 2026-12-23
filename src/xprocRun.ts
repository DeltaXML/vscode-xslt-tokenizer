/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import * as jsc from 'jsonc-parser';
import { FileSelection } from './fileSelection';
import { ParameterInput, SaxonTaskProvider } from './saxonTaskProvider';
import { XProcConnections } from './xprocConnections';
import { XProcLexing } from './xprocLexing';
import { XProcNode, XProcSignatures } from './xprocSignatures';
import { XProcTask, XProcTaskProvider } from './xprocTaskProvider';
import { parseXml } from './xspecXml';

// what running a pipeline needs, from its p:declare-step
export interface PipelineSignature {
	name?: string;
	type?: string;
	// hasDefault: with a connection of its own, for when the run gives none
	inputs: { port: string; primary: boolean; sequence: boolean; hasDefault: boolean }[];
	primaryOutput?: string;
	requiredOptions: { name: string; as?: string }[];
	// the namespaces of the prefixes of its type and options, which XML Calabash needs for the names on its command line
	namespaces: { [prefix: string]: string };
}

// a file for an input port - 'none' to run without one, or undefined to stop
export type PickInput = (port: string, canBeNone: boolean) => Promise<string | 'none' | undefined>;

// Quick Run for an XProc 3 pipeline, with XML Calabash. As for a stylesheet, the first run saves a task in tasks.json, for
// its options to be set there, and later runs use it. A task is found by its pipeline alone: a pipeline may have any
// number of inputs, so to run it with other files, the task is copied - with more than one, the user picks
export class XProcRun {
	public static readonly runCommand = 'xslt-xpath.quickRunXProc';
	public static readonly editCommand = 'xslt-xpath.editQuickRunTaskXProc';
	private static readonly downloadUrl = 'https://codeberg.org/xmlcalabash/xmlcalabash3/releases';
	private static readonly inputExtensions = ['xml', 'xhtml', 'html', 'svg', 'xsl', 'xslt', 'xsd', 'sch', 'xspec', 'docbook', 'dita', 'ditamap', 'json', 'csv', 'txt'];
	// the labels of the tasks picked for a pipeline with several, the last picked first
	private static readonly pickedTasks = new Map<string, string[]>();
	public static readonly taskPicked = new vscode.EventEmitter<void>();
	private static showTask: (label: string) => void;
	private static hideTipKey: string;

	// showTask: shows the first matching task of the workspace folder in tasks.json
	public static register(context: vscode.ExtensionContext, showTask: (folder: vscode.WorkspaceFolder, matches: (definition: vscode.TaskDefinition) => boolean) => void, hideTipKey: string) {
		XProcRun.hideTipKey = hideTipKey;
		const show = XProcRun.showTask = (label: string) => showTask(vscode.workspace.workspaceFolders![0], (definition) => definition.type === XProcTaskProvider.type && definition.label === label);
		context.subscriptions.push(vscode.tasks.registerTaskProvider(XProcTaskProvider.type, new XProcTaskProvider()),
			vscode.commands.registerCommand(XProcRun.runCommand, async () => {
				const task = await XProcRun.taskToRun(context, 'Quick Run XProc');
				if (task) {
					await vscode.tasks.executeTask(task);
				}
			}),
			vscode.commands.registerCommand(XProcRun.editCommand, async () => {
				const document = XProcRun.activePipeline('Edit Quick Run Task');
				const found = document ? await XProcRun.taskFor(document, 'Edit Quick Run Task') : undefined;
				if (found) {
					show(found.label);
				}
			}));
	}

	// the task that runs the pipeline in the active editor, saved in tasks.json if it's new - undefined if there's a problem, which
	// is shown, or the user stopped
	public static async taskToRun(context: vscode.ExtensionContext, commandName: string): Promise<vscode.Task | undefined> {
		const { showTask: show, hideTipKey } = XProcRun;
		const document = XProcRun.activePipeline(commandName);
		if (!document) {
			return undefined;
		}
		const found = await XProcRun.taskFor(document, commandName, (definition) => XProcRun.isCalabashFound(commandName, definition, show));
		const task = found ? await XProcRun.savedTask(found.label) : undefined;
		if (!found) {
			return undefined;
		} else if (!task) {
			vscode.window.showErrorMessage(`${commandName}: VS Code hasn't loaded the task '${found.label}' from tasks.json - try again.`);
			return undefined;
		}
		if (found.created && !context.globalState.get(hideTipKey)) {
			const [edit, hide] = ['Edit Task', 'Don\'t Show Again'];
			vscode.window.showInformationMessage(`Quick Run uses the task '${found.label}', saved in tasks.json - edit it to set the pipeline's options, ports and other settings.`, edit, hide)
				.then((choice) => choice === edit ? show(found.label) : choice === hide ? context.globalState.update(hideTipKey, true) : undefined);
		}
		return task;
	}

	private static activePipeline(commandName: string): vscode.TextDocument | undefined {
		const document = vscode.window.activeTextEditor?.document;
		if (document?.languageId !== 'xproc' || document.uri.scheme !== 'file') {
			vscode.window.showErrorMessage(`${commandName}: open an XProc pipeline, saved in a file, in the active editor first.`);
			return undefined;
		}
		// the task is saved in the folder's tasks.json, and VS Code only runs a task with no folder open if it doesn't refer to one
		if (!vscode.workspace.workspaceFolders?.length) {
			const open = 'Open Folder';
			vscode.window.showErrorMessage(`${commandName}: open the folder your pipeline is in first - its task is saved in the folder's .vscode/tasks.json.`, open)
				.then((choice) => choice === open ? vscode.commands.executeCommand('workbench.action.files.openFolder') : undefined);
			return undefined;
		}
		const root = parseXml(document.getText());
		if (root && XProcLexing.isVersion1Root(root)) {
			vscode.window.showErrorMessage(`${commandName}: this is an XProc 1.0 pipeline - XML Calabash 3 runs XProc 3.0 and 3.1.`);
			return undefined;
		}
		return document;
	}

	// the XML Calabash the task runs is there - or it's not known until the task runs, from a variable in its path. If not,
	// says so: for the setting, or for the task's own path
	private static isCalabashFound(commandName: string, task: vscode.TaskDefinition, show: (label: string) => void): boolean {
		const calabashPath = XProcTaskProvider.calabashPath(task, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
		if (XProcTaskProvider.jar(calabashPath) || calabashPath?.includes('${')) {
			return true;
		}
		if (!XProcTaskProvider.usesSetting(task)) {
			const edit = 'Edit Task';
			vscode.window.showErrorMessage(`${commandName}: there's no XML Calabash 3 jar at "${calabashPath}" - see "calabashPath" in the task '${task.label}'.`, edit)
				.then((choice) => choice === edit ? show(task.label) : undefined);
			return false;
		}
		const setting = `${XProcTaskProvider.section}.${XProcTaskProvider.setting}`;
		const [open, download] = ['Open Setting', 'Get XML Calabash'];
		vscode.window.showErrorMessage(calabashPath ? `${commandName}: there's no XML Calabash 3 jar at "${calabashPath}" - see the "${setting}" setting.` :
			`${commandName}: set the "${setting}" setting to the folder XML Calabash 3 is installed in first.`, open, download).then((choice) => {
			if (choice === open) {
				vscode.commands.executeCommand('workbench.action.openSettings', setting);
			} else if (choice === download) {
				vscode.env.openExternal(vscode.Uri.parse(XProcRun.downloadUrl));
			}
		});
		return false;
	}

	// ---------------------------------------------------------------- the pipeline

	// the steps of a file that can be run: its outermost p:declare-step, or those of a p:library
	public static pipelines(text: string): PipelineSignature[] {
		const nodes = XProcSignatures.nodes(parseXml(text));
		return XProcRun.steps(nodes).map((step) => XProcRun.signature(step, nodes.filter((node) => node.parent === step)));
	}

	public static steps(nodes: XProcNode[]): XProcNode[] {
		const root = nodes[0];
		return XProcConnections.is(root, 'library') ? nodes.filter((node) => node.parent === root && XProcConnections.is(node, 'declare-step')) : XProcConnections.is(root, 'declare-step') ? [root] : [];
	}

	// the labels of the tasks picked for a pipeline with several, the last picked first
	public static lastPicked(pipelineFsPath: string): string[] {
		return XProcRun.pickedTasks.get(pipelineFsPath) ?? [];
	}

	private static signature(step: XProcNode, children: XProcNode[]): PipelineSignature {
		const value = (node: XProcNode, name: string) => node.element.attributes.get(name)?.trim() || undefined;
		const isTrue = (node: XProcNode, name: string) => ['true', '1', 'yes'].includes(value(node, name) ?? '');
		const named = (name: string) => children.filter((node) => XProcConnections.is(node, name));
		// the only port is primary, unless it says it isn't
		const primary = (ports: XProcNode[]) => ports.find((port) => isTrue(port, 'primary')) ?? (ports.length === 1 && value(ports[0], 'primary') === undefined ? ports[0] : undefined);
		const inputs = named('input');
		const outputs = named('output');
		const primaryInput = primary(inputs);
		const primaryOutput = primary(outputs);
		const options = named('option').filter((node) => isTrue(node, 'required') && value(node, 'name'));
		const namespaces: { [prefix: string]: string } = {};
		[value(step, 'type'), ...options.map((node) => value(node, 'name'))].forEach((name, i) => {
			const prefix = name && !name.startsWith('Q{') && name.includes(':') ? name.substring(0, name.indexOf(':')) : undefined;
			const namespace = prefix ? XProcSignatures.namespaceOf((i === 0 ? step : options[i - 1]).element, prefix) : undefined;
			if (prefix && namespace) {
				namespaces[prefix] = namespace;
			}
		});
		return {
			name: value(step, 'name'), type: value(step, 'type'), namespaces,
			inputs: inputs.filter((node) => value(node, 'port')).map((node) => ({
				port: value(node, 'port')!, primary: node === primaryInput, sequence: isTrue(node, 'sequence'),
				hasDefault: node.element.attributes.has('href') || node.element.children.some((child) => !XProcSignatures.isNamed(child, 'documentation') && !XProcSignatures.isNamed(child, 'pipeinfo'))
			})),
			primaryOutput: primaryOutput ? value(primaryOutput, 'port') : undefined,
			requiredOptions: options.map((node) => ({ name: value(node, 'name')!, as: value(node, 'as') }))
		};
	}

	// ---------------------------------------------------------------- tasks

	public static isTaskFor(definition: vscode.TaskDefinition, pipelineFsPath: string, workspaceFolder: string): boolean {
		return definition.type === XProcTaskProvider.type && typeof definition.pipelineFile === 'string' && SaxonTaskProvider.resolveStoredPath(definition.pipelineFile, workspaceFolder) === path.normalize(pipelineFsPath);
	}

	// a new task for a pipeline: a file for each input that needs one, one to pick for the primary output's result - other
	// outputs are shown in the terminal - and a value to enter for each required option, when it runs. undefined if a file
	// isn't picked
	public static async createTask(label: string, pipelineFile: string, pipeline: PipelineSignature, isLibrary: boolean, toStoredPath: (fsPath: string) => string, pickInput: PickInput): Promise<{ task: XProcTask; inputs: ParameterInput[] } | undefined> {
		const task: XProcTask = { type: XProcTaskProvider.type, label, calabashPath: XProcTaskProvider.settingVariable, pipelineFile };
		const inputPorts: { [port: string]: string } = {};
		for (const input of pipeline.inputs.filter(({ primary, sequence, hasDefault }) => !hasDefault && (primary || !sequence))) {
			const file = await pickInput(input.port, input.sequence);
			if (file === undefined) {
				return undefined;
			} else if (file !== 'none') {
				inputPorts[input.port] = toStoredPath(file);
			}
		}
		const hasStep = isLibrary && (pipeline.name || pipeline.type);
		const prefixes = new Set([...(hasStep && !pipeline.name ? [pipeline.type!] : []), ...pipeline.requiredOptions.map(({ name }) => name)].map((name) => name.split(':')[0]));
		const namespaces = Object.entries(pipeline.namespaces).filter(([prefix]) => prefixes.has(prefix));
		if (hasStep) {
			task.step = pipeline.name ?? pipeline.type;
		}
		if (namespaces.length > 0) {
			task.namespaces = Object.fromEntries(namespaces);
		}
		if (Object.keys(inputPorts).length > 0) {
			task.inputPorts = inputPorts;
		}
		if (pipeline.primaryOutput) {
			task.outputPorts = { [pipeline.primaryOutput]: '${command:xslt-xpath.pickResultFile}' };
		}
		const inputs: ParameterInput[] = pipeline.requiredOptions.map(({ name, as }) => ({
			// VS Code takes what's after a second ':' as not part of the input's id
			id: `xprocOption-${name.replace(/[^\w.-]/g, '-')}`, type: 'command', command: SaxonTaskProvider.parameterValueCommand,
			args: { name, type: as ?? '', xpath: !SaxonTaskProvider.isPlainValueType(as) }
		}));
		if (inputs.length > 0) {
			// a value that starts with '?' is an XPath expression
			task.pipelineOptions = Object.fromEntries(inputs.map(({ id, args }) => [args.name, `${args.xpath ? '?' : ''}\${input:${id}}`]));
		}
		task.group = { kind: 'build' };
		return { task, inputs };
	}

	// the pipeline to run, of those in a library, if it has more than one
	private static async choosePipeline(document: vscode.TextDocument, commandName: string): Promise<PipelineSignature | undefined> {
		const pipelines = XProcRun.pipelines(document.getText());
		if (pipelines.length === 0) {
			vscode.window.showErrorMessage(`${commandName}: there's no p:declare-step to run in ${path.basename(document.fileName)}.`);
		}
		if (pipelines.length < 2) {
			return pipelines[0];
		}
		const items = pipelines.filter(({ name, type }) => name || type).map((pipeline) => ({ label: pipeline.type ?? pipeline.name!, description: pipeline.type ? pipeline.name : undefined, pipeline }));
		return (await vscode.window.showQuickPick(items, { placeHolder: `Select the step of ${path.basename(document.fileName)} to run` }))?.pipeline;
	}

	private static async pickInputFile(port: string, canBeNone: boolean): Promise<string | 'none' | undefined> {
		const selector = FileSelection.instance;
		const picked = await selector.pickFile({
			label: `Select File for the Pipeline's Input Port '${port}'`, extensions: XProcRun.inputExtensions,
			prevStageLabel: FileSelection.XSLT_CONTEXT_PREVIOIUS_LABEL, prevStageGroup: FileSelection.XSLT_CONTEXT_PREVIOIUS_LABEL,
			noneItemDescription: canBeNone ? 'run the pipeline with no document on this port' : undefined
		});
		// not a task's file, whose result is left unreported when it isn't picked
		selector.completedPick = true;
		return picked === FileSelection.NO_FILE_PICKED ? 'none' : picked;
	}

	// the label of the pipeline's task in the workspace folder's tasks.json, saved there if there's none - undefined if the
	// user stopped, or there's a problem, which is shown. canRun: checks the task found - or before any files are asked for,
	// a new one, which uses the setting's XML Calabash
	public static async taskFor(document: vscode.TextDocument, commandName: string, canRun: (definition: vscode.TaskDefinition) => boolean = () => true, pickInput: PickInput = XProcRun.pickInputFile): Promise<{ label: string; created: boolean } | undefined> {
		const folder = vscode.workspace.workspaceFolders![0].uri;
		const tasksUri = vscode.Uri.joinPath(folder, '.vscode', 'tasks.json');
		const fsPath = document.uri.fsPath;
		try {
			const existing = await SaxonTaskProvider.readTasks(tasksUri);
			const tasks: vscode.TaskDefinition[] = jsc.parse(existing)?.tasks ?? [];
			const matches = tasks.filter((task) => XProcRun.isTaskFor(task, fsPath, folder.fsPath));
			if (matches.length > 0) {
				const recent = XProcRun.pickedTasks.get(fsPath) ?? [];
				const label = matches.length === 1 ? matches[0].label as string : await vscode.window.showQuickPick(SaxonTaskProvider.quickRunTaskChoices(matches, recent),
					{ placeHolder: `${matches.length} tasks run ${path.basename(fsPath)} - pick one` });
				if (label && matches.length > 1) {
					XProcRun.pickedTasks.set(fsPath, [label, ...recent.filter((other) => other !== label)]);
					XProcRun.taskPicked.fire();
				}
				return label && canRun(matches.find((task) => task.label === label)!) ? { label, created: false } : undefined;
			}
			if (!canRun({ type: XProcTaskProvider.type })) {
				return undefined;
			}
			const pipeline = await XProcRun.choosePipeline(document, commandName);
			if (!pipeline) {
				return undefined;
			}
			const isLibrary = XProcRun.isLibrary(document);
			const baseLabel = `${path.basename(fsPath, path.extname(fsPath))}${isLibrary && (pipeline.type ?? pipeline.name) ? ` ${pipeline.type ?? pipeline.name}` : ''} (XML Calabash)`;
			const labels = new Set(tasks.map((task) => task.label));
			let label = baseLabel;
			for (let n = 2; labels.has(label); n++) {
				label = `${baseLabel} ${n}`;
			}
			const toStoredPath = (file: string) => SaxonTaskProvider.toStoredPath(file, folder.fsPath);
			const created = await XProcRun.createTask(label, toStoredPath(fsPath), pipeline, isLibrary, toStoredPath, pickInput);
			if (!created) {
				return undefined;
			}
			// read again: it may have changed while files were picked
			await vscode.workspace.fs.writeFile(tasksUri, Buffer.from(SaxonTaskProvider.withTask(await SaxonTaskProvider.readTasks(tasksUri), created.task, created.inputs), 'utf8'));
			return { label, created: true };
		} catch (e) {
			vscode.window.showErrorMessage(`${commandName}: couldn't read or update tasks.json - ${e instanceof Error ? e.message : e}`);
			return undefined;
		}
	}

	private static isLibrary(document: vscode.TextDocument): boolean {
		const root = parseXml(document.getText());
		return !!root && XProcSignatures.isNamed(root, 'library');
	}

	// a task just saved isn't given by fetchTasks until VS Code has loaded tasks.json again
	private static async savedTask(label: string): Promise<vscode.Task | undefined> {
		for (let attempt = 0; attempt < 15; attempt++) {
			const task = (await vscode.tasks.fetchTasks({ type: XProcTaskProvider.type })).find((t) => t.name === label);
			if (task) {
				return task;
			}
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		return undefined;
	}
}
