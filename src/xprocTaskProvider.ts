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
import * as path from 'path';
import { pathToFileURL } from 'url';
import * as vscode from 'vscode';
import { CatalogSetting } from './catalogSetting';
import { SaxonJsTaskProvider } from './saxonJsTaskProvider';
import { SaxonTaskProvider } from './saxonTaskProvider';
import { unquotedPath } from './settingPaths';

type Value = string | number | boolean;
type Values = { [name: string]: Value | Value[] };

export interface XProcTask extends vscode.TaskDefinition {
	label: string;
	calabashPath?: string;
	pipelineFile: string;
	step?: string;
	inputPorts?: Values;
	outputPorts?: { [port: string]: string };
	pipelineOptions?: Values;
	serialization?: { [name: string]: Value };
	namespaces?: { [prefix: string]: string };
	configFilename?: string;
	catalogFilenames?: string;
	assertions?: string;
	validationMode?: string;
	verbosity?: string;
	explain?: boolean;
	stacktrace?: boolean;
	lineNumbering?: boolean;
	licensed?: boolean;
	execute?: boolean;
	graphsDirectory?: string;
	traceFilename?: string;
	traceDocumentsDirectory?: string;
	additionalArguments?: string[];
	classPathEntries?: string[];
	javaOptions?: string[];
}

// Tasks of type 'xproc', which run an XProc 3 pipeline with XML Calabash 3 - see XProcRun for Quick Run, which saves them
export class XProcTaskProvider implements vscode.TaskProvider {
	public static readonly type = 'xproc';
	public static readonly section = 'XSLT.tasks';
	public static readonly setting = 'xmlCalabashPath';
	public static readonly settingVariable = `\${config:${XProcTaskProvider.section}.${XProcTaskProvider.setting}}`;
	private static readonly mainClass = 'com.xmlcalabash.app.Main';

	public async provideTasks(): Promise<vscode.Task[]> {
		const { tasks } = await SaxonJsTaskProvider.getTasksObject();
		return ((tasks ?? []) as vscode.TaskDefinition[]).flatMap((task) => XProcTaskProvider.getTask(task) ?? []);
	}

	public resolveTask(task: vscode.Task): vscode.Task | undefined {
		return XProcTaskProvider.getTask(task.definition);
	}

	public static getTask(definition: vscode.TaskDefinition): vscode.Task | undefined {
		if (definition.type !== XProcTaskProvider.type || typeof definition.pipelineFile !== 'string') {
			return undefined;
		}
		const task = <XProcTask>definition;
		const result = new vscode.Task(task, SaxonTaskProvider.taskScope(task.pipelineFile), task.label, XProcTaskProvider.type,
			new vscode.ProcessExecution('java', XProcTaskProvider.javaArguments(task)), '$xml-calabash');
		result.presentationOptions = { clear: false, showReuseMessage: false, echo: true };
		return result;
	}

	// ---------------------------------------------------------------- XML Calabash

	// the path in the setting
	public static settingPath(): string | undefined {
		return unquotedPath(vscode.workspace.getConfiguration(XProcTaskProvider.section).get<string>(XProcTaskProvider.setting)) || undefined;
	}

	// a task uses the setting's path, unless it has its own
	public static usesSetting(task: vscode.TaskDefinition): boolean {
		return typeof task.calabashPath !== 'string' || task.calabashPath === '' || task.calabashPath === XProcTaskProvider.settingVariable;
	}

	// the path a task uses - with its variables, if it has any that aren't known until the task runs
	public static calabashPath(task: vscode.TaskDefinition, workspaceFolder: string | undefined): string | undefined {
		if (XProcTaskProvider.usesSetting(task)) {
			return XProcTaskProvider.settingPath();
		}
		const stored = unquotedPath(task.calabashPath as string);
		return XProcTaskProvider.fsPath(stored, workspaceFolder) ?? stored;
	}

	// XML Calabash's application jar: the path's own, or the one in its folder - the latest, if there are more
	public static jar(calabashPath: string | undefined): string | undefined {
		if (!calabashPath) {
			return undefined;
		}
		const stat = fs.statSync(calabashPath, { throwIfNoEntry: false });
		if (!stat?.isDirectory()) {
			return stat && /\.jar$/i.test(calabashPath) ? calabashPath : undefined;
		}
		const named = (pattern: RegExp) => fs.readdirSync(calabashPath).filter((name) => pattern.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop();
		const name = named(/^xmlcalabash-app-\d.*\.jar$/) ?? named(/^xmlcalabash-\d.*\.jar$/);
		return name ? path.join(calabashPath, name) : undefined;
	}

	// ---------------------------------------------------------------- the command line

	public static javaArguments(task: XProcTask, workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath): string[] {
		const calabashPath = XProcTaskProvider.calabashPath(task, workspaceFolder);
		const jar = XProcTaskProvider.jar(calabashPath) ?? calabashPath ?? 'xmlcalabash-app.jar';
		// the jars in its extra folder, for steps that need other libraries, come first, as its own script has them before
		// those in lib - which its jar's manifest adds
		const extra = path.join(path.dirname(jar), 'extra');
		const extraJars = fs.existsSync(extra) ? fs.readdirSync(extra).filter((name) => /\.jar$/i.test(name)).sort().map((name) => path.join(extra, name)) : [];
		const classPath = [...(task.classPathEntries ?? []), ...extraJars, jar].join(path.delimiter);
		return [...(task.javaOptions ?? []), '-cp', classPath, XProcTaskProvider.mainClass, ...XProcTaskProvider.runArguments(task, workspaceFolder)];
	}

	public static runArguments(task: XProcTask, workspaceFolder: string | undefined, catalogPath = CatalogSetting.catalogPath()): string[] {
		const args = ['run'];
		const uri = (value: string) => XProcTaskProvider.uriArgument(value, workspaceFolder);
		const each = (values: Values | undefined, add: (name: string, value: string) => void) => Object.entries(values ?? {}).forEach(([name, value]) =>
			(Array.isArray(value) ? value : [value]).forEach((item) => add(name, String(item))));
		const option = (name: string, value: Value | undefined) => value !== undefined && value !== '' && args.push(`--${name}:${value}`);
		each(task.namespaces, (prefix, namespace) => args.push(`--namespace:${prefix}=${namespace}`));
		option('step', task.step);
		option('configuration', task.configFilename);
		// as for a Saxon task: its own catalogs, or the setting's
		const catalogs = task.catalogFilenames !== undefined ? task.catalogFilenames.split(';').map((name) => name.trim()).filter((name) => name !== '') : catalogPath !== undefined ? [catalogPath] : [];
		catalogs.forEach((catalog) => args.push(`--catalog:${uri(catalog)}`));
		each(task.inputPorts, (port, value) => args.push(`--input:${port}=${uri(value)}`));
		each(task.outputPorts, (port, value) => args.push(`--output:${port}=${value}`));
		option('assertions', task.assertions);
		option('validation-mode', task.validationMode);
		option('verbosity', task.verbosity);
		option('licensed', task.licensed);
		option('graphs', task.graphsDirectory);
		option('trace', task.traceFilename);
		option('trace-documents', task.traceDocumentsDirectory);
		([['explain', task.explain], ['stacktrace', task.stacktrace], ['line-numbering', task.lineNumbering], ['nogo', task.execute === false]] as [string, boolean | undefined][])
			.forEach(([name, isSet]) => isSet && args.push(`--${name}`));
		args.push(...(task.additionalArguments ?? []), uri(task.pipelineFile));
		each(task.pipelineOptions, (name, value) => args.push(`${name}=${value}`));
		each(task.serialization, (name, value) => args.push(`!${name}=${value}`));
		return args;
	}

	// a path in a task, if it's known before the task runs: not with a variable other than ${workspaceFolder} and ${file}
	public static fsPath(value: string, workspaceFolder: string | undefined): string | undefined {
		if (value === '${file}') {
			return vscode.window.activeTextEditor?.document.uri.fsPath;
		} else if (value.replace(/^\$\{workspaceFolder\}/, '').includes('${') || (!workspaceFolder && !path.isAbsolute(value))) {
			return undefined;
		}
		return SaxonTaskProvider.resolveStoredPath(value, workspaceFolder ?? '');
	}

	// XML Calabash takes the pipeline, inputs and catalogs as URIs: it stops with an exception for a path with a space, say,
	// so that's given as a file URI. A URI is as it is, and '-', for standard input - and a path that isn't known yet
	private static uriArgument(value: string, workspaceFolder: string | undefined): string {
		if (value === '-' || /^[a-z][a-z0-9+.-]+:/i.test(value)) {
			return value;
		}
		const fsPath = XProcTaskProvider.fsPath(value, workspaceFolder);
		return fsPath === undefined ? value : process.platform === 'win32' || /[^\w./~@=+,:()-]/.test(fsPath) ? pathToFileURL(fsPath).href : fsPath;
	}

	// the task's result, as it's in the task: the file of its first output port that has one
	public static resultPath(definition: vscode.TaskDefinition): string | undefined {
		return Object.values((<XProcTask>definition).outputPorts ?? {}).find((value) => typeof value === 'string' && value !== '' && value !== '-');
	}
}
