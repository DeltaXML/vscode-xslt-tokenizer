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
import * as vscode from 'vscode';
import { XProcRun } from './xprocRun';
import { XProcTask, XProcTaskProvider } from './xprocTaskProvider';
import { StepRun, TracedDocument, TracedFile, XProcTrace } from './xprocTrace';
import { parseXml } from './xspecXml';

// a document to open - or with another, to compare
interface Choice { label: string; file: string; other?: string }
export interface StepLink { title: string; tooltip?: string; editorTitle?: string; choices: Choice[] }

// XProc 3: runs a pipeline as Quick Run does, and then shows links above each of its steps, to the documents the step read and
// wrote, and to compare them - also in the libraries it imports. The documents are copies XML Calabash makes as it runs (see
// XProcTrace), kept until the next run of the pipeline, or until VS Code is closed
export class XProcStepDocuments {
	public static readonly runCommand = 'xslt-xpath.runXProcStepDocuments';
	private static readonly openCommand = 'xslt-xpath.openXProcStepDocument';
	private static readonly clearCommand = 'xslt-xpath.clearXProcStepDocuments';
	private static readonly changed = new vscode.EventEmitter<void>();
	// the last run of each pipeline
	private static readonly runs = new Map<string, { folder: string; time?: string; files: Map<string, TracedFile> }>();

	public static register(context: vscode.ExtensionContext) {
		const storage = context.storageUri ? path.join(context.storageUri.fsPath, 'xprocStepDocuments') : undefined;
		const remove = (folder: string) => fs.promises.rm(folder, { recursive: true, force: true }).catch(() => undefined);
		if (storage) {
			// those of an earlier session
			remove(storage);
		}
		const clear = async (pipeline: string) => {
			const run = XProcStepDocuments.runs.get(pipeline);
			XProcStepDocuments.runs.delete(pipeline);
			XProcStepDocuments.changed.fire();
			await (run && remove(run.folder));
		};
		context.subscriptions.push(XProcStepDocuments.changed,
			vscode.commands.registerCommand(XProcStepDocuments.runCommand, async () => {
				const commandName = 'Run and Show Step Documents';
				const pipeline = vscode.window.activeTextEditor?.document.fileName;
				const task = await XProcRun.taskToRun(context, commandName);
				if (!task || !pipeline || !storage) {
					return;
				}
				await clear(pipeline);
				const folder = path.join(storage, `${Date.now()}`);
				await fs.promises.mkdir(folder, { recursive: true });
				const run = XProcTaskProvider.getTask(XProcStepDocuments.tracedTask(task.definition as XProcTask, folder));
				if (run) {
					XProcStepDocuments.runs.set(pipeline, { folder, files: new Map() });
					await vscode.tasks.executeTask(run);
				}
			}),
			vscode.commands.registerCommand(XProcStepDocuments.openCommand, (link: StepLink) => XProcStepDocuments.open(link)),
			vscode.commands.registerCommand(XProcStepDocuments.clearCommand, clear),
			vscode.tasks.onDidEndTaskProcess(({ execution }) => {
				const { definition } = execution.task;
				const run = [...XProcStepDocuments.runs.values()].find(({ folder }) => definition.type === XProcTaskProvider.type && definition.graphsDirectory === path.join(folder, 'graphs'));
				if (run) {
					run.files = XProcStepDocuments.load(run.folder);
					run.time = new Date().toLocaleTimeString();
					XProcStepDocuments.changed.fire();
					if (![...run.files.values()].some(({ steps }) => steps.size > 0)) {
						vscode.window.showWarningMessage('There are no step documents to show: none of the pipeline\'s steps ran - see the terminal.');
					}
				}
			}),
			vscode.languages.registerCodeLensProvider({ language: 'xproc', scheme: 'file' }, {
				onDidChangeCodeLenses: XProcStepDocuments.changed.event,
				provideCodeLenses: (document) => XProcStepDocuments.codeLenses(document)
			}));
	}

	// the same task, with the files XProcTrace needs written to the folder - the description in one of its own, as XML Calabash
	// deletes what's in it. A pipeline that's only checked has none
	public static tracedTask(task: XProcTask, folder: string): XProcTask {
		return { ...task, execute: undefined, traceFilename: path.join(folder, 'trace.xml'), traceDocumentsDirectory: path.join(folder, 'documents'), graphsDirectory: path.join(folder, 'graphs') };
	}

	public static load(folder: string): Map<string, TracedFile> {
		const read = (file: string) => {
			try {
				return fs.readFileSync(file, 'utf8');
			} catch {
				return undefined;
			}
		};
		const [description, trace] = [path.join('graphs', 'pipeline.xml'), 'trace.xml'].map((name) => read(path.join(folder, name)));
		const files = description && trace ? XProcTrace.read(description, trace, read) : new Map<string, TracedFile>();
		return new Map([...files].map(([file, traced]) => [XProcStepDocuments.key(file), traced]));
	}

	// a file's path as XML Calabash has it may be through a link, or on Windows, with another case for the drive
	private static key(file: string): string {
		try {
			return fs.realpathSync.native(file);
		} catch {
			return path.normalize(file);
		}
	}

	// ---------------------------------------------------------------- the links

	private static codeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
		const at = (offset: number, command: vscode.Command) => new vscode.CodeLens(new vscode.Range(document.positionAt(offset), document.positionAt(offset)), command);
		const file = XProcStepDocuments.runs.size > 0 ? XProcStepDocuments.key(document.fileName) : '';
		// a library may be used by more than one pipeline that was run: the last
		const [pipeline, run] = [...XProcStepDocuments.runs].reverse().find(([, { files }]) => files.get(file)?.steps.size) ?? [];
		if (!pipeline || !run) {
			return [];
		}
		const root = parseXml(document.getText());
		const links = XProcStepDocuments.links(document.getText(), run.files.get(file)!);
		const title = `Step documents of the run at ${run.time}${pipeline === document.fileName ? '' : ` of ${path.basename(pipeline)}`}`;
		return [
			...(root ? [at(root.start, { title: links ? title : `${title} - not shown, as the steps have changed since`, command: '' }),
				at(root.start, { title: 'clear', command: XProcStepDocuments.clearCommand, arguments: [pipeline] })] : []),
			...(links ?? []).flatMap(({ start, links: stepLinks }) => stepLinks.map((link) =>
				at(start, { title: link.title, tooltip: link.tooltip, command: link.choices.length > 0 ? XProcStepDocuments.openCommand : '', arguments: [link] })))
		];
	}

	// undefined if the file's steps aren't those that ran
	public static links(text: string, traced: TracedFile): { start: number; links: StepLink[] }[] | undefined {
		const steps = XProcTrace.steps(parseXml(text));
		return XProcTrace.structure(steps) !== traced.structure ? undefined : [...traced.steps].sort(([a], [b]) => a - b)
			.map(([index, runs]) => ({ start: steps[index].element.start, links: XProcStepDocuments.stepLinks(steps[index].element.attributes.get('name')?.trim() || steps[index].element.name, runs) }));
	}

	private static stepLinks(step: string, runs: StepRun[]): StepLink[] {
		const error = runs.find((run) => run.error)?.error;
		const several = runs.length > 1;
		const label = (run: number, document: number, count: number) => [...(several ? [`run ${run + 1}`] : []), ...(count > 1 ? [`document ${document + 1}`] : [])].join(', ') || step;
		const ports = (kind: 'inputs' | 'outputs') => [...new Set(runs.flatMap((run) => run[kind].map(({ port }) => port)))].sort((a, b) => Number(b === 'source') - Number(a === 'source')).map((port): StepLink => {
			const choices = runs.flatMap((run, r) => {
				const documents = run[kind].filter((document) => document.port === port);
				return documents.map(({ file }, i) => ({ label: label(r, i, documents.length), file }));
			});
			const name = kind === 'inputs' ? 'input' : 'output';
			return { title: `${name}: ${port}${choices.length > 1 ? ` (${choices.length})` : ''}`, tooltip: `Open what ${step} ${kind === 'inputs' ? 'read' : 'wrote'} on its ${name} port '${port}'`, choices };
		});
		const pairs = runs.flatMap((run, r) => {
			const [inputs, outputs] = [XProcStepDocuments.main(run.inputs, 'source'), XProcStepDocuments.main(run.outputs, 'result')];
			// each with the one in the same place - or one with each of the others, e.g. for a step that splits its input
			const count = inputs.length === 0 || outputs.length === 0 ? 0 : inputs.length === 1 || outputs.length === 1 ? Math.max(inputs.length, outputs.length) : Math.min(inputs.length, outputs.length);
			return Array.from({ length: count }, (_, i): Choice & { other: string } => ({
				label: label(r, i, count), file: inputs[Math.min(i, inputs.length - 1)].file, other: outputs[Math.min(i, outputs.length - 1)].file
			}));
		});
		// XML Calabash writes a document once, so one that a step passes on is the same file
		const changed = pairs.filter(({ file, other }) => file !== other);
		return [
			...(error ? [{ title: `failed: ${error}`, choices: [] }] : []), ...ports('inputs'), ...ports('outputs'),
			...(changed.length > 0 ? [{ title: 'compare input with output', tooltip: `Compare what ${step} read with what it wrote`, editorTitle: `${step}: input ↔ output`, choices: changed }] :
				pairs.length > 0 ? [{ title: 'output is the input, unchanged', choices: [] }] : [])
		];
	}

	// the documents of the port named, or of the only one
	private static main(documents: TracedDocument[], port: string): TracedDocument[] {
		const found = documents.filter((document) => document.port === port);
		return found.length > 0 || new Set(documents.map((document) => document.port)).size > 1 ? found : documents;
	}

	private static async open(link: StepLink) {
		const choice = link.choices.length < 2 ? link.choices[0] : await vscode.window.showQuickPick(link.choices, { placeHolder: `${link.editorTitle ?? link.title}: select one` });
		if (choice?.other) {
			await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(choice.file), vscode.Uri.file(choice.other), `${link.editorTitle}${link.choices.length > 1 ? ` (${choice.label})` : ''}`);
		} else if (choice) {
			await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(choice.file));
		}
	}
}
