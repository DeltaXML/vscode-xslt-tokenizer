/**
 *  Copyright (c) 2026 DeltaXignia Ltd. and others.
 *  All rights reserved. This program and the accompanying materials
 *  are made available under the terms of the MIT license
 *  which accompanies this distribution.
 *
 *  Contributors:
 *  DeltaXML Ltd.
 */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

// the grammar builder's own documents - each input, and each grammar not yet saved as a file - e.g.
// ixml-builder:/example-dates/(ixml input) dates: names no file in the workspace has, so the builder's editors aren't
// confused with others. Kept in the extension's storage, a file for each, so they're there after a reload
export class IxmlBuilderFiles implements vscode.FileSystemProvider {
	public static readonly scheme = 'ixml-builder';
	private readonly changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
	public readonly onDidChangeFile = this.changed.event;

	constructor(private readonly folder: string) { }

	public static register(context: vscode.ExtensionContext): IxmlBuilderFiles {
		const folder = path.join((context.storageUri ?? context.globalStorageUri).fsPath, 'ixml-builder');
		const files = new IxmlBuilderFiles(folder);
		context.subscriptions.push(files.changed, vscode.workspace.registerFileSystemProvider(IxmlBuilderFiles.scheme, files, { isCaseSensitive: true }));
		return files;
	}

	// the document's file in the storage folder
	private fileOf(uri: vscode.Uri): string {
		return path.join(this.folder, encodeURIComponent(uri.path));
	}

	public exists(uri: vscode.Uri): boolean {
		return fs.existsSync(this.fileOf(uri));
	}

	public read(uri: vscode.Uri): string {
		return this.exists(uri) ? fs.readFileSync(this.fileOf(uri), 'utf8') : '';
	}

	public write(uri: vscode.Uri, text: string) {
		this.writeFile(uri, Buffer.from(text, 'utf8'), { create: true, overwrite: true });
	}

	public watch(): vscode.Disposable {
		return new vscode.Disposable(() => undefined);
	}

	public stat(uri: vscode.Uri): vscode.FileStat {
		// the root and the folder for each grammar: /key
		if (uri.path.split('/').filter((p) => p).length < 2) {
			return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 };
		}
		const file = this.fileOf(uri);
		if (!fs.existsSync(file)) {
			throw vscode.FileSystemError.FileNotFound(uri);
		}
		const stat = fs.statSync(file);
		return { type: vscode.FileType.File, ctime: stat.ctimeMs, mtime: stat.mtimeMs, size: stat.size };
	}

	public readDirectory(uri: vscode.Uri): [string, vscode.FileType][] {
		const prefix = uri.path.endsWith('/') ? uri.path : `${uri.path}/`;
		return (fs.existsSync(this.folder) ? fs.readdirSync(this.folder) : []).map((f) => decodeURIComponent(f))
			.filter((p) => p.startsWith(prefix) && !p.substring(prefix.length).includes('/')).map((p) => [p.substring(prefix.length), vscode.FileType.File]);
	}

	public createDirectory(): void {
		// folders are only in the paths
	}

	public readFile(uri: vscode.Uri): Uint8Array {
		const file = this.fileOf(uri);
		if (!fs.existsSync(file)) {
			throw vscode.FileSystemError.FileNotFound(uri);
		}
		return fs.readFileSync(file);
	}

	public writeFile(uri: vscode.Uri, content: Uint8Array, options: { create: boolean; overwrite: boolean }): void {
		const file = this.fileOf(uri);
		const existed = fs.existsSync(file);
		if (!existed && !options.create) {
			throw vscode.FileSystemError.FileNotFound(uri);
		}
		if (existed && !options.overwrite) {
			throw vscode.FileSystemError.FileExists(uri);
		}
		fs.mkdirSync(this.folder, { recursive: true });
		fs.writeFileSync(file, content);
		this.changed.fire([{ type: existed ? vscode.FileChangeType.Changed : vscode.FileChangeType.Created, uri }]);
	}

	public delete(uri: vscode.Uri): void {
		const file = this.fileOf(uri);
		if (fs.existsSync(file)) {
			fs.rmSync(file);
			this.changed.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
		}
	}

	public rename(oldUri: vscode.Uri, newUri: vscode.Uri, options: { overwrite: boolean }): void {
		if (fs.existsSync(this.fileOf(newUri)) && !options.overwrite) {
			throw vscode.FileSystemError.FileExists(newUri);
		}
		fs.renameSync(this.fileOf(oldUri), this.fileOf(newUri));
		this.changed.fire([{ type: vscode.FileChangeType.Deleted, uri: oldUri }, { type: vscode.FileChangeType.Created, uri: newUri }]);
	}
}
