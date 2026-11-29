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
import { IxmlLexer, IxmlToken, IxmlTokenType } from './ixmlLexer';

// semantic highlighting of an Invisible XML grammar (.ixml), from IxmlLexer's tokens - VS Code's standard token types, so
// every theme colors them: a nonterminal's name - and an alias - as a function where it's serialized as an element, a
// property where it's an attribute and a type where it's hidden, with 'declaration' where the rule is defined,
// strings, encoded characters as numbers, a set's character classes as enum members, marks and insertions as keywords,
// repeats, exclusions, ranges and renames as operators, and comments. Punctuation has no token
export class IxmlSemanticTokens implements vscode.DocumentSemanticTokensProvider {
	private static readonly types = ['function', 'property', 'type', 'string', 'number', 'enumMember', 'keyword', 'operator', 'comment'];
	private static readonly modifiers = ['declaration'];
	public static readonly legend = new vscode.SemanticTokensLegend(IxmlSemanticTokens.types, IxmlSemanticTokens.modifiers);

	public static activate(context: vscode.ExtensionContext) {
		context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider({ language: 'ixml' }, new IxmlSemanticTokens(), IxmlSemanticTokens.legend));
	}

	// the token type and modifier of a lexer token - none for punctuation and unknown characters
	public static typeOf(token: IxmlToken): { type: string, declaration?: boolean } | undefined {
		switch (token.type) {
			case IxmlTokenType.Name:
				return { type: token.serialized === 'attribute' ? 'property' : token.serialized === 'hidden' ? 'type' : 'function', declaration: token.role === 'definition' };
			case IxmlTokenType.Keyword: case IxmlTokenType.Mark: case IxmlTokenType.Insertion:
				return { type: 'keyword' };
			case IxmlTokenType.String:
				return { type: 'string' };
			case IxmlTokenType.Hex:
				return { type: 'number' };
			case IxmlTokenType.Class:
				return { type: 'enumMember' };
			case IxmlTokenType.Repeat: case IxmlTokenType.Exclusion: case IxmlTokenType.Range: case IxmlTokenType.Rename:
				return { type: 'operator' };
			case IxmlTokenType.Comment:
				return { type: 'comment' };
			default:
				return undefined;
		}
	}

	public provideDocumentSemanticTokens(document: vscode.TextDocument): vscode.SemanticTokens {
		const builder = new vscode.SemanticTokensBuilder();
		const text = document.getText();
		for (const token of IxmlLexer.tokenize(text)) {
			const kind = IxmlSemanticTokens.typeOf(token);
			if (!kind) {
				continue;
			}
			const type = IxmlSemanticTokens.types.indexOf(kind.type);
			const modifiers = kind.declaration ? 1 : 0;
			// a token on more than one line - a comment - as a token for each line, as VS Code needs
			const start = document.positionAt(token.start);
			const end = document.positionAt(token.end);
			for (let line = start.line; line <= end.line; line++) {
				const from = line === start.line ? start.character : 0;
				const to = line === end.line ? end.character : document.lineAt(line).text.length;
				if (to > from) {
					builder.push(line, from, to - from, type, modifiers);
				}
			}
		}
		return builder.build();
	}
}
