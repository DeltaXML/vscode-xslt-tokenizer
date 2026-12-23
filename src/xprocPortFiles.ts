/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as fs from 'fs';
import * as jsc from 'jsonc-parser';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as vscode from 'vscode';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { XProcConnections } from './xprocConnections';
import { XProcLexing } from './xprocLexing';
import { XProcRun } from './xprocRun';
import { XProcSignatures } from './xprocSignatures';
import { XProcTask, XProcTaskProvider } from './xprocTaskProvider';
import { parseXml } from './xspecXml';

// the files picked in the last run of each task, by the task's label and the value in the task they were picked for,
// e.g. ${command:xslt-xpath.pickResultFile}
export type PickedFiles = { [label: string]: { [value: string]: string } };

export interface PortFiles {
	// of the p:input or p:output
	start: number;
	port: string;
	isInput: boolean;
	// paths, or URIs that aren't of files. A path with %d in its name is of several files, one for each document
	files: string[];
	// it has a file that's picked when the task runs, with none picked yet
	isPicked: boolean;
	task: string;
	// more than one task runs the pipeline
	hasOtherTasks: boolean;
}

// XProc 3: above each input and output port of a pipeline, the file its task has for it, which opens when clicked. The task
// is the one Quick Run uses: the pipeline's only one, or the one picked last
export class XProcPortFiles {
	public static readonly openCommand = 'xslt-xpath.openXProcPortFile';
	private static readonly pickedKey = 'xprocPickedFiles';
	private static readonly changed = new vscode.EventEmitter<void>();
	private static state: vscode.Memento;

	// showTask: shows the first matching task of the workspace folder in tasks.json
	public static register(context: vscode.ExtensionContext, showTask: (folder: vscode.WorkspaceFolder, matches: (definition: vscode.TaskDefinition) => boolean) => void) {
		XProcPortFiles.state = context.workspaceState;
		const refresh = () => XProcPortFiles.changed.fire();
		const watcher = vscode.workspace.createFileSystemWatcher('**/.vscode/tasks.json');
		context.subscriptions.push(XProcPortFiles.changed, watcher, watcher.onDidChange(refresh), watcher.onDidCreate(refresh), watcher.onDidDelete(refresh), XProcRun.taskPicked.event(refresh),
			vscode.languages.registerCodeLensProvider({ language: 'xproc', scheme: 'file' }, {
				onDidChangeCodeLenses: XProcPortFiles.changed.event,
				provideCodeLenses: (document) => XProcPortFiles.codeLenses(document)
			}),
			vscode.commands.registerCommand(XProcPortFiles.openCommand, (ports: PortFiles) => XProcPortFiles.open(ports, (label) =>
				showTask(vscode.workspace.workspaceFolders![0], (definition) => definition.type === XProcTaskProvider.type && definition.label === label))));
	}

	// after a run: the files picked for it. resolve: a value of the task with its variables replaced, if they're known
	public static async ran(definition: vscode.TaskDefinition, resolve: (value: string) => Promise<string | undefined>) {
		const task = definition as XProcTask;
		const picked: { [value: string]: string } = {};
		for (const value of [task.inputPorts, task.outputPorts].flatMap((ports) => Object.values(ports ?? {}).flat())) {
			const file = XProcPortFiles.isPickedValue(value) ? await resolve(value) : undefined;
			if (file) {
				picked[value as string] = file;
			}
		}
		if (Object.keys(picked).length > 0) {
			const all = XProcPortFiles.state.get<PickedFiles>(XProcPortFiles.pickedKey) ?? {};
			await XProcPortFiles.state.update(XProcPortFiles.pickedKey, { ...all, [task.label]: { ...all[task.label], ...picked } });
			XProcPortFiles.changed.fire();
		}
	}

	private static isPickedValue(value: unknown): value is string {
		return typeof value === 'string' && /\$\{(?:command|input):/.test(value);
	}

	// ---------------------------------------------------------------- the files

	// lastPicked: the labels of the tasks picked for the pipeline, the last first
	public static ports(text: string, pipelineFsPath: string, folder: string, allTasks: vscode.TaskDefinition[], picked: PickedFiles, lastPicked: string[]): PortFiles[] {
		const root = parseXml(text);
		const tasks = allTasks.filter((task) => XProcRun.isTaskFor(task, pipelineFsPath, folder)) as XProcTask[];
		if (!root || XProcLexing.isVersion1Root(root) || tasks.length === 0) {
			return [];
		}
		const nodes = XProcSignatures.nodes(root);
		const isLibrary = XProcSignatures.isNamed(root, 'library');
		return XProcRun.steps(nodes).flatMap((step, i) => {
			const { attributes } = step.element;
			// of a library, a task runs one step: by its name or type, or the first
			const own = isLibrary ? tasks.filter((task) => task.step ? [attributes.get('name')?.trim(), attributes.get('type')?.trim()].includes(task.step) : i === 0) : tasks;
			const task = lastPicked.map((label) => own.find((t) => t.label === label)).find((t) => t) ?? own[0];
			return !task ? [] : nodes.filter((node) => node.parent === step).flatMap((node): PortFiles[] => {
				const isInput = XProcConnections.is(node, 'input');
				const port = isInput || XProcConnections.is(node, 'output') ? node.element.attributes.get('port')?.trim() : undefined;
				const values = port ? [(isInput ? task.inputPorts : task.outputPorts)?.[port] ?? []].flat() : [];
				const files = values.flatMap((value) => XProcPortFiles.file(String(value), folder, picked[task.label]) ?? []);
				const isPicked = values.some((value) => XProcPortFiles.isPickedValue(value) && !picked[task.label]?.[value]);
				return files.length > 0 || isPicked ? [{ start: node.element.start, port: port!, isInput, files, isPicked, task: task.label, hasOtherTasks: own.length > 1 }] : [];
			});
		});
	}

	// undefined if it's not a file - '-' is the terminal - or it's not known until the task runs
	private static file(value: string, folder: string, picked: { [value: string]: string } | undefined): string | undefined {
		if (value === '' || value === '-') {
			return undefined;
		} else if (XProcPortFiles.isPickedValue(value)) {
			return picked?.[value];
		} else if (/^file:/i.test(value)) {
			try {
				return fileURLToPath(value);
			} catch {
				return undefined;
			}
		} else if (XProcPortFiles.isUri(value)) {
			return value;
		}
		// not ${file}, which is the file in the active editor when the task runs
		return value === '${file}' ? undefined : XProcTaskProvider.fsPath(value, folder);
	}

	// not a Windows drive
	private static isUri(file: string): boolean {
		return /^[a-z][a-z0-9+.-]+:/i.test(file);
	}

	// ---------------------------------------------------------------- in the editor

	private static async codeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
		const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
		if (!folder) {
			return [];
		}
		const text = document.getText();
		const tasks: unknown = jsc.parse(await SaxonTaskProvider.readTasks(vscode.Uri.joinPath(folder, '.vscode', 'tasks.json')))?.tasks;
		const ports = XProcPortFiles.ports(text, document.fileName, folder.fsPath, Array.isArray(tasks) ? tasks : [], XProcPortFiles.state.get<PickedFiles>(XProcPortFiles.pickedKey) ?? {}, XProcRun.lastPicked(document.fileName));
		return ports.map((port) => {
			const position = document.positionAt(port.start);
			return new vscode.CodeLens(new vscode.Range(position, position), {
				title: XProcPortFiles.title(port, folder.fsPath),
				// with no command, it's only text
				command: port.files.length > 0 ? XProcPortFiles.openCommand : '',
				tooltip: port.files.length > 0 ? `Open ${port.files.length === 1 ? port.files[0] : 'a file'} - the ${port.isInput ? 'input' : 'output'} port '${port.port}' in the task '${port.task}'` : undefined,
				arguments: [port]
			});
		});
	}

	public static title({ files, isPicked, task, hasOtherTasks }: PortFiles, folder: string): string {
		const title = files.length > 1 ? `${files.length} files` : files.length === 1 ? XProcPortFiles.shortPath(files[0], folder) : 'file picked when run';
		return title + (files.length > 0 && isPicked ? ', and one picked when run' : '') + (hasOtherTasks ? ` - ${task}` : '');
	}

	// relative to the workspace folder, if it's in it
	private static shortPath(file: string, folder: string): string {
		return XProcPortFiles.isUri(file) ? file : SaxonTaskProvider.toStoredPath(file, folder).replace(/^\$\{workspaceFolder\}\//, '');
	}

	private static async open(ports: PortFiles, showTask: (label: string) => void) {
		const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
		const files = ports.files.flatMap((file) => ports.isInput ? file : XProcPortFiles.written(file));
		const file = files.length < 2 ? files[0] : (await vscode.window.showQuickPick(files.map((f) => ({ label: path.basename(f), description: XProcPortFiles.shortPath(f, folder), file: f })),
			{ placeHolder: `Select a file of the ${ports.isInput ? 'input' : 'output'} port '${ports.port}' to open` }))?.file;
		if (file === undefined && files.length > 1) {
			return;
		}
		if (file !== undefined && (XProcPortFiles.isUri(file) || fs.existsSync(file))) {
			await vscode.commands.executeCommand('vscode.open', XProcPortFiles.isUri(file) ? vscode.Uri.parse(file) : vscode.Uri.file(file));
		} else if (ports.isInput) {
			const edit = 'Edit Task';
			vscode.window.showErrorMessage(`There's no file ${file} - it's the input port '${ports.port}' in the task '${ports.task}'.`, edit).then((choice) => choice === edit ? showTask(ports.task) : undefined);
		} else {
			vscode.window.showInformationMessage(`${XProcPortFiles.shortPath(file ?? ports.files[0], folder)} hasn't been written yet - run the pipeline first.`);
		}
	}

	// an output file - or for a path with %d in its name, which is each document's number, those there are, in order
	public static written(file: string): string[] {
		const name = path.basename(file);
		const dir = path.dirname(file);
		if (!/%\d*d/.test(name) || !fs.existsSync(dir)) {
			return /%\d*d/.test(name) ? [] : [file];
		}
		const pattern = new RegExp(`^${name.split(/%\d*d/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\d+')}$`);
		return fs.readdirSync(dir).filter((other) => pattern.test(other)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((other) => path.join(dir, other));
	}
}
