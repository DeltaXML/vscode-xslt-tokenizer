import { xprocFunctionData } from './xprocFunctionDetails';
import * as path from "path";
import * as fs from "fs";
import { CancellationToken, Hover, HoverProvider, MarkdownString, Position, ProviderResult, TextDocument, Uri, workspace } from "vscode";
import { XPathFunctionDetails } from "./xpathFunctionDetails";
import { XsltDefinitionProvider } from "./xsltDefinitionProvider";
import { DocumentTypes, GlobalInstructionData, GlobalInstructionType, LanguageConfiguration, XslLexer } from "./xslLexer";
import { LexPosition } from "./xpLexer";
import { XsltTokenDiagnostics } from "./xsltTokenDiagnostics";
import { XdocNotes } from "./xdocNote";
import { RecordTypes } from "./recordTypes";
import { declarationParamLabels } from "./declarationParams";
import { XsltTokenDefinitions } from "./xsltTokenDefintions";
import { HrefPaths } from './hrefPaths';
import { XdocReferences } from './xdocReferences';
import { ModeHover } from './xsltModeHover';
import { PackageScope, PackageComponent, OverridingDeclaration } from './packageScope';
import { XsltPackages } from './xsltPackages';
import { ModulePrefixes } from './modulePrefixes';
import { XSpecHrefs } from './xspecHrefs';
import { XSpecScenario } from './xspecScenario';
import { XSpecLike } from './xspecLike';
import { XSpecGlobalParams } from './xspecGlobalParams';
import { XPathVersion } from './xpathVersion';

enum CharType {
	none,
	alphaNumeric,
	whitespace,
	openBracket,
	colon,
	other
}

export class XSLTHoverProvider implements HoverProvider {

	constructor(private definitionProvider?: XsltDefinitionProvider, private languageConfiguration?: LanguageConfiguration) {
	}

	// isVersion4 is set on the shared language configuration each time the document symbols are updated
	private getFunctionData(document: TextDocument) {
		if (this.languageConfiguration?.docType === DocumentTypes.XPath) {
			// 4.0 - but the query file may be set to XPath 3.1 (see XPathVersion)
			return XPathVersion.isXPath40(document) ? XPathFunctionDetails.xpathDataPlus40 : XPathFunctionDetails.xpathData;
		}
		if (this.languageConfiguration?.docType === DocumentTypes.XPROC) {
			return XPathFunctionDetails.xpathData.concat(xprocFunctionData);
		}
		return this.languageConfiguration?.isVersion4 ? XPathFunctionDetails.dataPlusIxslPlus40 : XPathFunctionDetails.dataPlusIxsl;
	}

	async provideHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		if (this.languageConfiguration?.docType === DocumentTypes.XSPEC) {
			// an x:call that inherits what it calls: what, before XSpec's description of x:call
			const elementHover = (await this.xspecInheritedCallHover(document, position, token)) ?? this.xspecElementHover(document, position) ??
				this.xspecStylesheetHover(document, position) ?? await this.xspecCallHover(document, position, token);
			if (elementHover) {
				return elementHover;
			}
		}
		// XPath 4.0: a record field, e.g. 'r' in $c?r
		const fieldReference = XsltTokenDiagnostics.recordFieldAt(document, position);
		if (fieldReference) {
			const { field, record } = fieldReference;
			const quotedName = /^[A-Za-z_][\w.-]*$/.test(field.name) ? field.name : `'${field.name}'`;
			// the type as written in an attribute value, with its references replaced, e.g. &quot;
			const declaration = `${quotedName}${field.optional ? '?' : ''}${field.type ? ' as ' + RecordTypes.decodeReferences(field.type).text : ''}`;
			const markdown = new MarkdownString();
			markdown.appendCodeblock(RecordTypes.joinLines(declaration), XSLTHoverProvider.signatureLanguage);
			const itemTypes = await this.itemTypeGlobals(document, token);
			const fieldText = /^record\s*\(/.test(record.name) ? undefined : XdocNotes.recordFieldTexts(record.name, itemTypes, document.getText())(field.name);
			// the values of a field with an enumeration type
			const enumValues = field.type ? RecordTypes.resolveEnum(field.type, XSLTHoverProvider.itemTypeMap(itemTypes)) : undefined;
			const details = [fieldText, enumValues ? XSLTHoverProvider.enumValuesMarkdown(enumValues, XdocNotes.enumValueTexts(field.type!, itemTypes, document.getText())) : undefined].filter((part) => !!part).join('\n\n');
			markdown.appendMarkdown(`${details ? details + '\n\n---\n' : ''}${field.optional ? 'Optional field' : 'Field'} of the record type: \`${record.name}\``);
			return new Hover(markdown);
		}
		// XPath 4.0: a string literal that's a value of an enumeration type, e.g. 'red' in select="'red'" - with the text of
		// its @value tag, in the documentation note of the item type declaring it
		const enumReference = XsltTokenDiagnostics.enumValueAt(document, position);
		if (enumReference) {
			const itemTypes = await this.itemTypeGlobals(document, token);
			const valueText = XdocNotes.enumValueTexts(enumReference.type, itemTypes, document.getText())(enumReference.value);
			const typeName = RecordTypes.enumSource(enumReference.type, enumReference.value, XSLTHoverProvider.itemTypeMap(itemTypes))?.typeName ?? RecordTypes.decodeReferences(enumReference.type).text.trim();
			return this.createHover(XSLTHoverProvider.enumLiteral(enumReference.value), `${valueText ? valueText + '\n\n---\n' : ''}Value of the enumeration type: \`${typeName}\``);
		}
		// XSLT 4.0: a reference in a documentation note, e.g. @see my:area#2 - null if it refers to nothing
		const noteHover = await this.findNoteReferenceHover(document, position, token);
		if (noteHover !== undefined) {
			return noteHover ?? undefined;
		}
		const line = document.lineAt(position.line);
		const rawFnName = this.getFunctionName(line.text, position.character);

		if (!rawFnName) {
			// XSLT 4.0: the name of a called template, or of a parameter it's passed, or of a named item type - with its
			// documentation note
			if (!this.definitionProvider) {
				return undefined;
			}
			return this.findModuleNoteHover(document, position) ?? await this.findVariableHover(document, position, token) ?? await this.findModuleHover(document, position) ?? this.findPackageHover(document, position) ??
				await this.findDeclarationHover(document, position, token) ?? await this.findTemplateHover(document, position, token) ??
				await ModeHover.hover(document, position, token) ?? await this.findItemTypeHover(document, position, token);
		}

		const trimmedFnName = rawFnName.trimRight();
		// the built-in function list stores names without their standard 'fn:' prefix
		const builtinLookupName = trimmedFnName.startsWith('fn:') ? trimmedFnName.substring(3) : trimmedFnName;
		const matchingData = this.getFunctionData(document).find((item) => {
			return item.name === builtinLookupName;
		});

		if (matchingData) {
			const link = this.specificationLink(builtinLookupName);
			return this.createHover(matchingData.signature, matchingData.description + (link ? `\n\n${link}` : ''));
		}

		if (this.definitionProvider) {
			// a user-defined xsl:function keeps whatever prefix it was declared with (which may itself
			// be bound to a namespace other than the standard fn: one), so match on the name as written
			const userFunction = await this.findUserFunctionHover(document, trimmedFnName, token);
			if (userFunction) {
				return userFunction;
			}
		}

		return undefined;
	}

	// an XSpec element's name, e.g. x:expect: its description in the XSpec schema
	private xspecElementHover(document: TextDocument, position: Position): Hover | undefined {
		const range = document.getWordRangeAtPosition(position, /<\/?[\w.-]+:[\w.-]+/);
		const prefix = XsltDefinitionProvider.xspecPrefixOf(document);
		const name = range ? document.getText(range).replace(/^<\/?/, '') : undefined;
		if (!name?.startsWith(prefix + ':')) {
			return undefined;
		}
		const detail = this.languageConfiguration?.schemaData?.elements['x:' + name.substring(prefix.length + 1)]?.detail;
		if (!detail) {
			return undefined;
		}
		// x:scenario: a summary of the scenario, before the description
		if (name === `${prefix}:scenario`) {
			const summary = XSpecLike.scenarioHover(document, position, 'name', detail);
			if (summary) {
				return summary;
			}
		}
		const markdown = new MarkdownString();
		markdown.appendCodeblock(`<${name}>`, 'xml');
		markdown.appendMarkdown(XSpecLike.escapeMarkdown(detail));
		return new Hover(markdown, range);
	}

	// in an XSpec file: x:description's stylesheet - the stylesheet or package tested - or an x:helper's: its module note,
	// where it is and, for the one tested, the functions and templates that have no scenario yet
	private xspecStylesheetHover(document: TextDocument, position: Position): Hover | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const href = document.uri.scheme === 'file' ? XSpecHrefs.find(text, document.fileName).find((h) => h.attribute === 'stylesheet' && offset >= h.start && offset <= h.end) : undefined;
		const modulePath = href ? HrefPaths.toPath(href.value, href.basePath) : undefined;
		if (!href || modulePath === undefined) {
			return undefined;
		}
		const open = workspace.textDocuments.find((d) => d.fileName === modulePath);
		let moduleText: string;
		try {
			moduleText = open ? open.getText() : fs.readFileSync(modulePath, 'utf8');
		} catch {
			return this.createHover(`module ${path.basename(modulePath)}`, `Stylesheet: ${modulePath} (not found)`);
		}
		const tested = href.element === 'description';
		const packageTag = /<(?:[\w.-]+:)?package\b[^>]*>/.exec(moduleText)?.[0];
		const packageName = packageTag ? /\sname\s*=\s*(["'])(.*?)\1/.exec(packageTag)?.[2] : undefined;
		const packageVersion = packageTag ? /\spackage-version\s*=\s*(["'])(.*?)\1/.exec(packageTag)?.[2] : undefined;
		const signature = packageName ? `package ${packageName}${packageVersion ? ' ' + packageVersion : ''}` : `module ${path.basename(modulePath)}`;
		const parts: string[] = [];
		const note = XdocNotes.moduleNote(moduleText);
		if (note) {
			parts.push(XdocNotes.toMarkdown(note), '---');
		}
		parts.push(`${tested ? (packageName ? 'Package' : 'Stylesheet') + ' under test' : 'Helper stylesheet'}: ${modulePath}`);
		if (tested) {
			// for a package, its public and final components, which are all its tests can use
			const declarations = XSpecScenario.declarationsOf(moduleText, modulePath);
			const untested = XSpecScenario.untested(text, document.fileName)?.declarations ?? [];
			const name = (d: { kind: string, name: string }) => d.kind === 'function' ? `\`${d.name}\`` : d.kind === 'template' ? `template \`${d.name}\`` : `template rule \`${d.name}\``;
			if (declarations.length > 0) {
				parts.push(`${declarations.length - untested.length} of its ${declarations.length} functions and templates have a scenario` +
					(untested.length > 0 ? ` - not: ${untested.slice(0, 10).map(name).join(', ')}${untested.length > 10 ? `, and ${untested.length - 10} more` : ''}` : ''));
			}
		}
		return this.createHover(signature, parts.join('\n\n'));
	}

	// the name of an x:call without a function or template, which it inherits from an enclosing scenario's x:call: the
	// hover of what it calls, saying where it's from - then XSpec's description of x:call
	private async xspecInheritedCallHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		const prefix = XsltDefinitionProvider.xspecPrefixOf(document);
		const x = prefix ? prefix + ':' : '';
		const range = document.getWordRangeAtPosition(position, /<[\w.-]+:[\w.-]+/);
		if (!this.definitionProvider || !range || document.getText(range) !== `<${x}call`) {
			return undefined;
		}
		const text = document.getText();
		const target = XSpecScenario.callTarget(text, document.offsetAt(range.start), prefix);
		if (target?.from === undefined) {
			return undefined;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return undefined;
		}
		const type = target.kind === 'function' ? GlobalInstructionType.Function : GlobalInstructionType.Template;
		const candidates = globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === type && g.name === target.name);
		const declared = target.kind === 'template' ? candidates[0] : candidates.find((g) => XslLexer.functionArityMatches(g, target.params.length)) ?? candidates[0];
		const markdown = new MarkdownString();
		markdown.appendMarkdown(`Calls the ${target.kind} \`${target.name}\`, as the \`${x}call\` of the enclosing scenario '${target.from.replace(/[\\`*_[\]<>]/g, '\\$&')}' does\n\n---\n`);
		const calledHover = declared ? (target.kind === 'function' ? this.functionHover(document, declared) : this.templateHover(document, declared)) : undefined;
		const detail = this.languageConfiguration?.schemaData?.elements['x:call']?.detail;
		return new Hover([markdown, ...(calledHover?.contents ?? []), ...(detail ? [new MarkdownString(XSpecLike.escapeMarkdown(detail))] : [])], range);
	}

	// in an XSpec file: x:call's function or template, the declaration's signature and documentation note, as for a call
	// of it in the stylesheet - or the name of an x:param of an x:call of a template, the parameter's documentation
	private async xspecCallHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		if (!this.definitionProvider) {
			return undefined;
		}
		// an x:param of x:description: the global parameter of the stylesheet under test it sets
		if (/<(?:[\w.-]+:)?param\s[^<>]*$/.test(document.getText().substring(Math.max(0, document.offsetAt(position) - 300), document.offsetAt(position)))) {
			const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
			const { globalInstructionData, allImportedGlobals } = await this.definitionProvider.getImportedGlobals(document, lexPosition);
			const param = XSpecGlobalParams.paramAt(document.getText(), document.offsetAt(position), XsltDefinitionProvider.xspecPrefixOf(document), allImportedGlobals);
			const declaration = param ? XSpecGlobalParams.declaration(param) : undefined;
			if (param && declaration) {
				const itemTypes = globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === GlobalInstructionType.ItemType);
				return this.globalVariableHover(declaration.text, declaration.tagStart, param.href, itemTypes, document.getText());
			}
		}
		const text = document.getText();
		const offset = document.offsetAt(position);
		const prefix = XsltDefinitionProvider.xspecPrefixOf(document);
		const tagStart = text.lastIndexOf('<', offset);
		const tagName = /^<([\w.-]+:)?([\w.-]+)\s/.exec(text.substring(tagStart, tagStart + 60));
		if (!tagName || (tagName[1] ?? '') !== (prefix ? prefix + ':' : '') || (tagName[2] !== 'call' && tagName[2] !== 'param')) {
			return undefined;
		}
		const on = (attribute: string) => {
			const valueStart = RecordTypes.attributeValueOffset(text, tagStart + 1, attribute);
			const value = RecordTypes.attributeOfElementAt(text, tagStart + 1, attribute);
			return valueStart !== undefined && value && offset >= valueStart && offset <= valueStart + value.length ? value.trim() : undefined;
		};
		let call: { kind: 'function' | 'template', name: string, offset: number } | undefined;
		let paramName: string | undefined;
		if (tagName[2] === 'call') {
			const fn = on('function');
			const template = fn ? undefined : on('template');
			call = fn ? { kind: 'function', name: fn, offset: tagStart } : template ? { kind: 'template', name: template, offset: tagStart } : undefined;
		} else {
			// an x:param of an x:call of a template - its own, or one it inherits
			paramName = on('name');
			const parent = paramName ? RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, tagStart)), tagStart).pop() : undefined;
			const target = parent && parent.name === `${prefix ? prefix + ':' : ''}call` ? XSpecScenario.callTarget(text, parent.offset, prefix) : undefined;
			call = target?.kind === 'template' ? { kind: 'template', name: target.name, offset: parent!.offset } : undefined;
		}
		if (!call) {
			return undefined;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return undefined;
		}
		const type = call.kind === 'function' ? GlobalInstructionType.Function : GlobalInstructionType.Template;
		const candidates = globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === type && g.name === call!.name);
		if (candidates.length === 0) {
			return undefined;
		} else if (paramName) {
			return this.paramHover(document, candidates[0], paramName);
		} else if (call.kind === 'template') {
			return this.templateHover(document, candidates[0]);
		}
		// the function with as many parameters as the x:call passes, with those it inherits, if there's one - else the one
		// with the most
		const passed = XSpecScenario.callTarget(text, call.offset, prefix)?.params.length ?? 0;
		const fn = candidates.find((g) => XslLexer.functionArityMatches(g, passed)) ?? candidates.reduce((best, current) => current.idNumber > best.idNumber ? current : best);
		return this.functionHover(document, fn);
	}

	private async findUserFunctionHover(document: TextDocument, fnName: string, token: CancellationToken): Promise<Hover | undefined> {
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider!.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return undefined;
		}

		const candidates: GlobalInstructionData[] = globalInstructionData.concat(allImportedGlobals).filter(
			(item) => item.type === GlobalInstructionType.Function && item.name === fnName
		);
		if (candidates.length === 0) {
			return undefined;
		}

		// functions with the same name can be declared with different arities (overloads) - prefer the richest one
		const bestMatch = candidates.reduce((best, current) => current.idNumber > best.idNumber ? current : best);
		return this.functionHover(document, bestMatch);
	}

	// XSLT 4.0: for a reference in a documentation note, e.g. @see my:area#2 or `$scale`, the hover of the declaration it
	// refers to, as for a use of it - or for a built-in function, its signature - null for a reference to nothing, and
	// undefined if the position isn't on a reference
	private async findNoteReferenceHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | null | undefined> {
		if (!this.definitionProvider || this.languageConfiguration?.docType !== DocumentTypes.XSLT) {
			return undefined;
		}
		const text = document.getText();
		const reference = XdocReferences.at(text, document.offsetAt(position));
		if (!reference) {
			return undefined;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return null;
		}
		const globals = globalInstructionData.concat(allImportedGlobals);
		const itemTypes = globals.filter((g) => g.type === GlobalInstructionType.ItemType);
		const markup = RecordTypes.blankMarkup(text);
		const target = XdocReferences.resolve(reference, globals, text, markup, reference.inOverride ? PackageScope.overriddenBy(text, globals) : [])[0];
		if (target?.paramOffset !== undefined) {
			return this.localParamHover(text, markup, target.paramOffset, itemTypes, document.getText()) ?? null;
		} else if (!target) {
			// a built-in function, e.g. fn:sum#1
			const builtinName = reference.name.startsWith('fn:') ? reference.name.substring(3) : reference.name;
			const builtin = reference.kind === 'function' || reference.kind === 'name' ? this.getFunctionData(document).find((item) => item.name === builtinName) : undefined;
			return builtin ? this.createHover(builtin.signature, builtin.description) : null;
		}
		const global = target.global;
		switch (global.type) {
			case GlobalInstructionType.Function:
				return this.functionHover(document, global);
			case GlobalInstructionType.Template:
				return this.templateHover(document, global);
			case GlobalInstructionType.ItemType:
				return this.itemTypeHover(document, global, itemTypes);
			default: {
				// a global xsl:param or xsl:variable, in this document or the module declaring it
				let moduleText = text;
				try {
					moduleText = global.href ? fs.readFileSync(global.href, 'utf8') : text;
				} catch {
					return null;
				}
				const tagStart = moduleText.lastIndexOf('<', XdocNotes.offsetAt(moduleText, global.token.line, global.token.startCharacter));
				return tagStart > -1 ? this.globalVariableHover(moduleText, tagStart, global.href, itemTypes, document.getText()) : null;
			}
		}
	}

	// a user-defined function's signature and documentation note
	private functionHover(document: TextDocument, fn: GlobalInstructionData) {
		// with the defaults of optional parameters, e.g. $scale as xs:double := 1
		const paramList = declarationParamLabels(fn, document.getText()).join(', ');
		const returnType = fn.returnType ? ` as ${fn.returnType}` : '';
		const signature = `${fn.name}(${paramList})${returnType}`;
		const overriding = XSLTHoverProvider.overridingNote(document, fn, 'function');
		const description = overriding?.description ?? XSLTHoverProvider.packageDescription(fn, 'function') ?? (fn.href ? `User-defined function, declared in ${path.basename(fn.href)}` : 'User-defined function, declared in this stylesheet');
		const note = overriding ? overriding.note : XSLTHoverProvider.declarationNote(document, fn);
		return this.createHover(signature, note ? `${XdocNotes.toMarkdown(note)}\n\n---\n${description}` : description);
	}

	// a named template's signature and documentation note
	private templateHover(document: TextDocument, template: GlobalInstructionData) {
		const overriding = XSLTHoverProvider.overridingNote(document, template, 'template');
		const note = overriding ? overriding.note : XSLTHoverProvider.declarationNote(document, template);
		const params = declarationParamLabels(template, document.getText()).join(', ');
		const description = overriding?.description ?? XSLTHoverProvider.packageDescription(template, 'template') ?? (template.href ? `Named template, declared in ${path.basename(template.href)}` : 'Named template, declared in this stylesheet');
		return this.createHover(`template ${template.name}(${params})`, note ? `${XdocNotes.toMarkdown(note)}\n\n---\n${description}` : description);
	}

	// a parameter of a function or template, with the text of its @param tag - undefined if it's not one of its parameters
	private paramHover(document: TextDocument, declaration: GlobalInstructionData, paramName: string) {
		const paramIndex = declaration.memberNames?.indexOf(paramName) ?? -1;
		if (paramIndex === -1) {
			return undefined;
		}
		const note = XSLTHoverProvider.declarationNote(document, declaration);
		const paramText = note ? XdocNotes.paramText(note, paramName) : undefined;
		const kind = declaration.type === GlobalInstructionType.Function ? 'function' : 'template';
		return this.createHover(declarationParamLabels(declaration, document.getText())[paramIndex], `${paramText ? paramText + '\n\n---\n' : ''}Parameter of the ${kind}: \`${declaration.name}\``);
	}

	// XSLT 4.0: for a variable reference, e.g. $scale: for a global xsl:param or xsl:variable, its type and documentation -
	// its own note, or its @param or @variable in the module note - or for a parameter of a function or template, its
	// @param in the declaration's note - not for other variables, which have no documentation
	private async findVariableHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		const wordRange = document.getWordRangeAtPosition(position, /\$[\w.:-]+/);
		if (!wordRange) {
			return undefined;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { allTokens, globalInstructionData, allImportedGlobals } = await this.definitionProvider!.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return undefined;
		}
		const isXSLT = this.languageConfiguration?.docType !== DocumentTypes.XPath;
		const location = XsltTokenDefinitions.findDefinition(isXSLT, document, allTokens, globalInstructionData, allImportedGlobals, position).definitionLocation;
		if (!location) {
			return undefined;
		}
		let declarationDocument: TextDocument;
		try {
			declarationDocument = location.uri.toString() === document.uri.toString() ? document : await workspace.openTextDocument(location.uri);
		} catch {
			return undefined;
		}
		const text = declarationDocument.getText();
		const nameOffset = declarationDocument.offsetAt(location.range.start);
		const tagStart = text.lastIndexOf('<', nameOffset);
		const element = RecordTypes.xsltNameIn(text, RecordTypes.xsltPattern(/^<(xsl:param|xsl:variable)\s/, text).exec(text.substring(tagStart, tagStart + 40))?.[1]);
		const nameStart = element ? RecordTypes.attributeValueOffset(text, tagStart + 1, 'name') : undefined;
		// the declaration's name attribute, not e.g. a variable declared in an XPath expression within it
		if (!element || nameStart === undefined || nameOffset < nameStart || nameOffset > nameStart + (RecordTypes.attributeOfElementAt(text, tagStart + 1, 'name')?.length ?? 0)) {
			return undefined;
		}
		const markup = RecordTypes.blankMarkup(text);
		const href = declarationDocument === document ? undefined : declarationDocument.fileName;
		const itemTypes = globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === GlobalInstructionType.ItemType);
		if (XdocNotes.isGlobal(markup, tagStart)) {
			return this.globalVariableHover(text, tagStart, href, itemTypes, document.getText());
		}
		return element === 'xsl:param' ? this.localParamHover(text, markup, tagStart, itemTypes, document.getText()) : undefined;
	}

	// for the xsl:param of a function or template at tagStart, its type and the text of its @param tag
	// documentText: the text of the hovered document, in which the item types without an href are declared
	private localParamHover(text: string, markup: string, tagStart: number, itemTypes: GlobalInstructionData[], documentText: string) {
		const ancestors = RecordTypes.openElements(markup, tagStart);
		const parent = ancestors[ancestors.length - 1];
		const parentName = parent && (parent.name === 'xsl:function' || parent.name === 'xsl:template') ? RecordTypes.attributeOfElementAt(text, parent.offset + 1, 'name') : undefined;
		if (!parent || !parentName) {
			return undefined;
		}
		const name = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'name')!;
		const asText = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'as');
		const note = XdocNotes.forDeclaration(text, parent.offset, markup);
		const paramText = note ? XdocNotes.paramText(note, name) : undefined;
		const enumValues = asText ? RecordTypes.resolveEnum(asText, XSLTHoverProvider.itemTypeMap(itemTypes)) : undefined;
		const details = [paramText, enumValues ? XSLTHoverProvider.enumValuesMarkdown(enumValues, XdocNotes.enumValueTexts(asText!, itemTypes, documentText)) : undefined].filter((part) => !!part).join('\n\n');
		const kind = parent.name === 'xsl:function' ? 'function' : 'template';
		return this.createHover(`$${name}${asText ? ' as ' + asText : ''}`, `${details ? details + '\n\n---\n' : ''}Parameter of the ${kind}: \`${parentName}\``);
	}

	// a global xsl:param or xsl:variable: its declared type, its documentation - its own note, or its @param or @variable
	// in the module note - and for an enumeration type, its values - with the module declaring it (href), if it's another
	private globalVariableHover(text: string, tagStart: number, href: string | undefined, itemTypes: GlobalInstructionData[], documentText: string) {
		const isParam = text.startsWith(RecordTypes.xsltTag(text, 'param'), tagStart);
		const name = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'name') ?? '';
		const asText = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'as');
		const documentation = XdocNotes.globalDocumentation(text, tagStart);
		const enumValues = asText ? RecordTypes.resolveEnum(asText, XSLTHoverProvider.itemTypeMap(itemTypes)) : undefined;
		const details = [documentation, enumValues ? XSLTHoverProvider.enumValuesMarkdown(enumValues, XdocNotes.enumValueTexts(asText!, itemTypes, documentText)) : undefined].filter((part) => !!part).join('\n\n');
		const kind = isParam ? 'Global parameter' : 'Global variable';
		const description = href ? `${kind}, declared in ${path.basename(href)}` : `${kind}, declared in this stylesheet`;
		return this.createHover(`$${name}${asText ? ' as ' + asText : ''}`, details ? `${details}\n\n---\n${description}` : description);
	}

	// XSLT 4.0: for the href of an xsl:import or xsl:include, the module's note - the first child of its root element
	private async findModuleHover(document: TextDocument, position: Position): Promise<Hover | undefined> {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset);
		if (tagStart < 0 || !RecordTypes.xsltPattern(/^<xsl:(import|include)\s/, text).test(text.substring(tagStart, tagStart + 40))) {
			return undefined;
		}
		const hrefStart = RecordTypes.attributeValueOffset(text, tagStart + 1, 'href');
		const href = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'href');
		if (hrefStart === undefined || !href || offset < hrefStart || offset > hrefStart + href.length || document.uri.scheme !== 'file' || href.includes('{')) {
			return undefined;
		}
		const modulePath = HrefPaths.toPath(href, document.fileName);
		if (modulePath === undefined) {
			return undefined;
		}
		const open = workspace.textDocuments.find((d) => d.fileName === modulePath);
		const catalogText = XSLTHoverProvider.catalogResolutionMarkdown(href, document.fileName);
		let moduleText: string;
		try {
			moduleText = open ? open.getText() : fs.readFileSync(modulePath, 'utf8');
		} catch {
			// for an href resolved by the XML catalog, how it was resolved, to a file that isn't found
			return catalogText ? this.createHover(`module ${path.basename(modulePath)}`, `Stylesheet module: ${modulePath} (not found)\n\n${catalogText}`) : undefined;
		}
		const note = XdocNotes.moduleNote(moduleText);
		return this.createHover(`module ${path.basename(modulePath)}`, `${note ? XdocNotes.toMarkdown(note) + '\n\n---\n' : ''}Stylesheet module: ${modulePath}${catalogText ? '\n\n' + catalogText : ''}`);
	}

	// for a component of a used package, e.g. 'Public function of package urn:shapes 1.2, declared in shapes.xsl'
	private static packageDescription(global: GlobalInstructionData, kind: string) {
		const component = global as Partial<PackageComponent>;
		if (!component.packageName) {
			return undefined;
		}
		const visibility = component.visibility ?? 'public';
		const version = component.packageVersion ? ` ${component.packageVersion}` : '';
		const declaredIn = global.href ? `, declared in ${path.basename(global.href)}` : '';
		return `${visibility.charAt(0).toUpperCase()}${visibility.substring(1)} ${kind} of package \`${component.packageName}\`${version}${declaredIn}`;
	}

	// for the name of an xsl:use-package: the package's note, where it's found, and the components it gives the
	// stylesheet - after the xsl:accept elements, and without those the xsl:override replaces
	private findPackageHover(document: TextDocument, position: Position): Hover | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset);
		if (tagStart < 0 || !RecordTypes.xsltPattern(/^<xsl:use-package\s/, text).test(text.substring(tagStart, tagStart + 40))) {
			return undefined;
		}
		const nameStart = RecordTypes.attributeValueOffset(text, tagStart + 1, 'name');
		const name = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'name');
		if (nameStart === undefined || !name || offset < nameStart || offset > nameStart + name.length) {
			return undefined;
		}
		const { documentUsePackages, documentBindings } = PackageScope.usePackagesOf(text, [{ type: GlobalInstructionType.UsePackage, name, token: { line: 0, startCharacter: 0, length: 0, value: '', tokenType: 0 }, idNumber: 0 }], []);
		const nameLine = document.positionAt(nameStart).line;
		const usePackage = documentUsePackages.find((u) => u.name === name.trim() && u.token.line === nameLine) ?? documentUsePackages.find((u) => u.name === name.trim());
		const used = usePackage ? PackageScope.usedBy(usePackage, XsltPackages.all(), PackageScope.workspaceFolder()) : undefined;
		if (!used || !used.path) {
			return undefined;
		}
		let packageText = '';
		try {
			packageText = workspace.textDocuments.find((d) => d.fileName === used.path)?.getText() ?? fs.readFileSync(used.path, 'utf8');
		} catch {
			packageText = '';
		}
		const note = packageText ? XdocNotes.moduleNote(packageText) : undefined;
		const from = used.pkg.fromSetting ? 'the XSLT.resources.xsltPackages setting' : 'the workspace';
		const version = used.pkg.version ?? '1';
		const location = `Package \`${used.pkg.name}\` version ${version}, from ${from}: [${workspace.asRelativePath(used.path)}](${Uri.file(used.path).toString()})`;
		const components = XSLTHoverProvider.componentsMarkdown(ModulePrefixes.inModule(used.available, documentBindings));
		return this.createHover(`package ${used.pkg.name} ${version}`, `${note ? XdocNotes.toMarkdown(note) + '\n\n---\n' : ''}${location}\n\n${components}`);
	}

	// the components available from a package, by kind - at most a few of each, in name order
	public static componentsMarkdown(components: GlobalInstructionData[]) {
		const maxShown = 12;
		const kinds: [GlobalInstructionType[], string, (g: GlobalInstructionData) => string][] = [
			[[GlobalInstructionType.Function], 'Functions', (g) => `${g.name}#${g.idNumber}`],
			[[GlobalInstructionType.Template], 'Named templates', (g) => g.name],
			[[GlobalInstructionType.Variable, GlobalInstructionType.Parameter], 'Variables and parameters', (g) => '$' + g.name],
			[[GlobalInstructionType.ModeInstruction], 'Modes', (g) => g.name],
			[[GlobalInstructionType.AttributeSet], 'Attribute sets', (g) => g.name],
			[[GlobalInstructionType.ItemType], 'Item types', (g) => g.name]
		];
		const lines: string[] = [];
		for (const [types, label, display] of kinds) {
			const names = [...new Set(components.filter((c) => types.includes(c.type)).map(display))].sort();
			if (names.length > 0) {
				const shown = names.slice(0, maxShown).map((n) => `\`${n}\``).join(', ');
				lines.push(`**${label}** (${names.length}): ${shown}${names.length > maxShown ? ', …' : ''}`);
			}
		}
		return lines.length > 0 ? lines.join('\n\n') : 'No public components';
	}

	// how the XML catalog resolved an href, e.g. 'Resolved by the uri entry in catalogs/libraries.xml, via catalog.xml'
	// with links to the catalog files - undefined if the catalog didn't resolve it
	public static catalogResolutionMarkdown(href: string, documentPath: string) {
		const resolution = HrefPaths.catalogResolution(href, documentPath);
		if (!resolution) {
			return undefined;
		}
		const link = (file: string) => `[${workspace.asRelativePath(file)}](${Uri.file(file).toString()})`;
		const entry = resolution.entry;
		const matched = entry.kind === 'uri' ? `the \`uri\` entry for \`${entry.name}\`` :
			entry.kind === 'rewriteURI' ? `the \`rewriteURI\` entry for \`${entry.uriStartString}\`` : `the \`uriSuffix\` entry for \`${entry.uriSuffix}\``;
		const via = resolution.chain.length > 1 ? `, via ${resolution.chain.slice(0, -1).map(link).join(' → ')}` : '';
		return `Resolved by the XML catalog: ${matched} in ${link(resolution.catalogPath)}${via}`;
	}

	// XSLT 4.0: for the start tag of the module note, a preview of the note, as it's shown for an xsl:import or
	// xsl:include of the module - not for other notes, which are shown where their declarations are used
	private findModuleNoteHover(document: TextDocument, position: Position): Hover | undefined {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset);
		if (tagStart < 0 || !RecordTypes.xsltPattern(/^<xsl:note[\s>]/, text).test(text.substring(tagStart, tagStart + 40))) {
			return undefined;
		}
		const markup = RecordTypes.blankMarkup(text);
		const startTag = new RegExp(RecordTypes.tagPattern, 'y');
		startTag.lastIndex = tagStart;
		const match = startTag.exec(markup);
		const root = XdocNotes.rootOffset(markup);
		const moduleNoteOffset = root === undefined ? undefined : RecordTypes.childElements(text, markup, root, 'xsl:note')
			.find((noteOffset) => RecordTypes.attributeOfElementAt(text, noteOffset + 1, 'format') === XdocNotes.format);
		if (!match || offset >= tagStart + match[0].length || moduleNoteOffset !== tagStart) {
			return undefined;
		}
		const note = XdocNotes.parseNote(text, markup, tagStart);
		return note ? this.createHover(`module ${path.basename(document.fileName)}`, `${XdocNotes.toMarkdown(note)}\n\n---\nPreview of the module note, as shown for an xsl:import or xsl:include of this module`) : undefined;
	}

	// a named item type's declaration and documentation note - and for an enumeration type, its values, resolved from
	// the item types, e.g. for one declared as another, or as a choice of enumeration types
	private itemTypeHover(document: TextDocument, itemType: GlobalInstructionData, itemTypes: GlobalInstructionData[]) {
		const note = XSLTHoverProvider.declarationNote(document, itemType);
		const enumValues = itemType.declaredType ? RecordTypes.resolveEnum(itemType.declaredType, XSLTHoverProvider.itemTypeMap(itemTypes)) : undefined;
		// the text of each @value tag is shown with the value, not with the note's other tags
		const noteMarkdown = note ? XdocNotes.toMarkdown(enumValues ? { ...note, tags: note.tags.filter((tag) => tag.name !== 'value') } : note) : undefined;
		const details = [noteMarkdown, enumValues ? XSLTHoverProvider.enumValuesMarkdown(enumValues, XdocNotes.enumValueTexts(itemType.name, itemTypes, document.getText())) : undefined].filter((part) => !!part).join('\n\n');
		const description = itemType.href ? `Named item type, declared in ${path.basename(itemType.href)}` : 'Named item type, declared in this stylesheet';
		const declaredType = itemType.declaredType ? RecordTypes.decodeReferences(itemType.declaredType).text : undefined;
		return this.createHover(`type ${itemType.name}${declaredType ? ' as ' + declaredType : ''}`, details ? `${details}\n\n---\n${description}` : description);
	}

	// the values of an enumeration type, as XPath string literals in their declaration order, without duplicates: on one
	// line for a few values, otherwise as a list - not numbered, as the order has no meaning - and as a list with the
	// text of each value's @value tag, if any has one
	public static enumValuesMarkdown(values: string[], valueText?: (value: string) => string | undefined) {
		const unique = [...new Set(values)];
		const literals = unique.map((value) => {
			const literal = XSLTHoverProvider.enumLiteral(value);
			// a code span with a backtick in it is delimited by two
			return literal.includes('`') ? `\`\` ${literal} \`\`` : `\`${literal}\``;
		});
		if (literals.length === 0) {
			return 'Values: none';
		}
		const texts = unique.map((value) => valueText?.(value)?.replace(/\s*\n\s*/g, ' '));
		if (texts.some((text) => !!text)) {
			return `Values:\n\n${literals.map((literal, index) => `- ${literal}${texts[index] ? ' — ' + texts[index] : ''}`).join('\n')}`;
		}
		return literals.length < XSLTHoverProvider.enumListThreshold ? `Values: ${literals.join(', ')}` : `Values:\n\n${literals.map((literal) => `- ${literal}`).join('\n')}`;
	}

	// an enumeration value as an XPath string literal
	private static enumLiteral(value: string) {
		return value.includes('\'') && !value.includes('"') ? `"${value}"` : `'${value.replace(/'/g, "''")}'`;
	}

	// the number of enumeration values from which they're shown as a list
	private static readonly enumListThreshold = 5;

	// the xsl:item-type declarations, by name, with their 'as' values
	private static itemTypeMap(itemTypes: GlobalInstructionData[]) {
		return new Map(itemTypes.filter((g) => g.declaredType).map((g) => [g.name, g.declaredType!]));
	}

	// the xsl:item-type declarations of the document and the modules it includes or imports
	private async itemTypeGlobals(document: TextDocument, token: CancellationToken): Promise<GlobalInstructionData[]> {
		if (!this.definitionProvider) {
			return [];
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider.getImportedGlobals(document, lexPosition);
		return token.isCancellationRequested ? [] : globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === GlobalInstructionType.ItemType);
	}

	// for the name of a declaration - an xsl:function, a named xsl:template or an xsl:item-type - its signature and
	// documentation note, as for a use of it - or for the name of an xsl:param of a function or template, the parameter's
	// documentation
	private async findDeclarationHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const nameAt = (tagStart: number) => {
			const nameStart = RecordTypes.attributeValueOffset(text, tagStart + 1, 'name');
			const name = RecordTypes.attributeOfElementAt(text, tagStart + 1, 'name');
			return nameStart !== undefined && name ? { nameStart, name } : undefined;
		};
		const tagStart = text.lastIndexOf('<', offset);
		const element = RecordTypes.xsltNameIn(text, RecordTypes.xsltPattern(/^<(xsl:function|xsl:template|xsl:item-type|xsl:param|xsl:variable)\s/, text).exec(text.substring(tagStart, tagStart + 40))?.[1]);
		const own = element ? nameAt(tagStart) : undefined;
		if (!own || offset < own.nameStart || offset > own.nameStart + own.name.length) {
			return undefined;
		}
		// a global xsl:param or xsl:variable
		if ((element === 'xsl:param' || element === 'xsl:variable') && XdocNotes.isGlobal(RecordTypes.blankMarkup(text), tagStart)) {
			return this.globalVariableHover(text, tagStart, undefined, await this.itemTypeGlobals(document, token), text);
		} else if (element === 'xsl:variable') {
			return undefined;
		}
		// for an xsl:param, the function or template declaring it
		let declarationName = own;
		if (element === 'xsl:param') {
			const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, tagStart)), tagStart);
			const parent = ancestors[ancestors.length - 1];
			const parentName = parent && (parent.name === 'xsl:function' || parent.name === 'xsl:template') ? nameAt(parent.offset) : undefined;
			if (!parentName) {
				return undefined;
			}
			declarationName = parentName;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider!.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return undefined;
		}
		// the declaration in this document whose name is at that position - or in its xsl:override, which is added to
		// those imported (see XsltSymbolProvider.withPackageComponents)
		const namePosition = document.positionAt(declarationName.nameStart);
		const declaration = globalInstructionData.concat(allImportedGlobals.filter((g) => g.href === document.fileName)).find((g) => (g.type === GlobalInstructionType.Function || g.type === GlobalInstructionType.Template || g.type === GlobalInstructionType.ItemType) &&
			g.name === declarationName.name && g.token.line === namePosition.line && namePosition.character >= g.token.startCharacter && namePosition.character <= g.token.startCharacter + g.token.length);
		if (!declaration) {
			return undefined;
		} else if (element === 'xsl:param') {
			return this.paramHover(document, declaration, own.name);
		}
		return declaration.type === GlobalInstructionType.Function ? this.functionHover(document, declaration) :
			declaration.type === GlobalInstructionType.Template ? this.templateHover(document, declaration) :
			this.itemTypeHover(document, declaration, globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === GlobalInstructionType.ItemType));
	}

	// the documentation note - an xsl:note with format="xdoc-md" - of a function, template or item type declaration, in
	// this document or the module declaring it
	// a declaration's note - for one in the document, from its text, which may have unsaved changes
	public static declarationNote(document: TextDocument, declaration: GlobalInstructionData) {
		return XdocNotes.forGlobal(declaration.href === document.fileName ? { ...declaration, href: undefined } : declaration, document.getText());
	}

	// for a declaration in xsl:override, its note - or if it has none, that of the component it overrides, as Java's
	// overriding methods inherit their documentation - and what it overrides
	private static overridingNote(document: TextDocument, declaration: GlobalInstructionData, kind: string) {
		const overridden = (declaration as OverridingDeclaration).overridden;
		if (!overridden) {
			return undefined;
		}
		const visibility = overridden.packageVisibility;
		return {
			note: XSLTHoverProvider.declarationNote(document, declaration) ?? XSLTHoverProvider.declarationNote(document, overridden),
			description: `Overrides the ${visibility} ${kind} of package \`${overridden.packageName}\`${overridden.packageVersion ? ' ' + overridden.packageVersion : ''}, declared in ${path.basename(overridden.href ?? '')}`
		};
	}

	// for the name of an xsl:call-template, the template's signature and documentation note - or for the name of an
	// xsl:with-param within it, the parameter's documentation
	private async findTemplateHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		const text = document.getText();
		const offset = document.offsetAt(position);
		const tagStart = text.lastIndexOf('<', offset);
		const element = RecordTypes.xsltNameIn(text, RecordTypes.xsltPattern(/^<(xsl:call-template|xsl:with-param)\s/, text).exec(text.substring(tagStart, tagStart + 40))?.[1]);
		const nameStart = element ? RecordTypes.attributeValueOffset(text, tagStart + 1, 'name') : undefined;
		const name = element ? RecordTypes.attributeOfElementAt(text, tagStart + 1, 'name') : undefined;
		if (nameStart === undefined || !name || offset < nameStart || offset > nameStart + name.length) {
			return undefined;
		}
		let templateName = name;
		if (element === 'xsl:with-param') {
			const ancestors = RecordTypes.openElements(RecordTypes.blankMarkup(text.substring(0, tagStart)), tagStart);
			const callTemplate = ancestors[ancestors.length - 1];
			const calledName = callTemplate?.name === 'xsl:call-template' ? RecordTypes.attributeOfElementAt(text, callTemplate.offset + 1, 'name') : undefined;
			if (!calledName) {
				return undefined;
			}
			templateName = calledName;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { globalInstructionData, allImportedGlobals } = await this.definitionProvider!.getImportedGlobals(document, lexPosition);
		if (token.isCancellationRequested) {
			return undefined;
		}
		const template = globalInstructionData.concat(allImportedGlobals).find((g) => g.type === GlobalInstructionType.Template && g.name === templateName);
		if (!template) {
			return undefined;
		}
		return element === 'xsl:with-param' ? this.paramHover(document, template, name) : this.templateHover(document, template);
	}

	// XSLT 4.0: for the name of a named item type where it's used, e.g. cx:point in as="cx:point?", its declaration and
	// documentation note
	private async findItemTypeHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
		const wordRange = document.getWordRangeAtPosition(position, /[\w.:-]+/);
		const word = wordRange ? document.getText(wordRange) : undefined;
		if (!word) {
			return undefined;
		}
		const lexPosition: LexPosition = { line: 0, startCharacter: 0, documentOffset: 0 };
		const { allTokens, globalInstructionData, allImportedGlobals } = await this.definitionProvider!.getImportedGlobals(document, lexPosition);
		// the tokens are only searched when an item type has a name that could be at the position
		if (token.isCancellationRequested || !globalInstructionData.concat(allImportedGlobals).some((g) => g.type === GlobalInstructionType.ItemType && word.includes(g.name))) {
			return undefined;
		}
		const isXSLT = this.languageConfiguration?.docType !== DocumentTypes.XPath;
		const itemType = XsltTokenDefinitions.findDefinition(isXSLT, document, allTokens, globalInstructionData, allImportedGlobals, position).definitionLocation?.instruction;
		return itemType?.type === GlobalInstructionType.ItemType ?
			this.itemTypeHover(document, itemType, globalInstructionData.concat(allImportedGlobals).filter((g) => g.type === GlobalInstructionType.ItemType)) : undefined;
	}

	// XPath 4.0: 'current' is in the functions specification, and these aren't in either 4.0 specification
	private static readonly functions40 = ['current'];
	private static readonly unspecified40 = ['function-identity', 'jposition'];

	// a link to the definition of a built-in function in the specification for the version: the W3C recommendations for
	// XPath 3.1 and XSLT 3.0, or the drafts for 4.0 - undefined for other functions, e.g. ixsl:page() or xs:integer()
	private specificationLink(name: string) {
		const isVersion4 = this.languageConfiguration?.docType === DocumentTypes.XPath || !!this.languageConfiguration?.isVersion4;
		const parts = /^(?:(math|map|array):)?([\w-]+)$/.exec(name);
		if (!parts || (isVersion4 && XSLTHoverProvider.unspecified40.includes(name))) {
			return undefined;
		}
		const isXSLT = (XPathFunctionDetails.xsltData.some((item) => item.name === name) && !(isVersion4 && XSLTHoverProvider.functions40.includes(name))) ||
			(isVersion4 && XPathFunctionDetails.xslt40Data.some((item) => item.name === name));
		const [title, url] = isXSLT ?
			(isVersion4 ? ['XSLT 4.0', 'https://qt4cg.org/specifications/xslt-40/Overview.html'] : ['XSLT 3.0', 'https://www.w3.org/TR/xslt-30/']) :
			(isVersion4 ? ['XPath Functions 4.0', 'https://qt4cg.org/specifications/xpath-functions-40/Overview.html'] : ['XPath Functions 3.1', 'https://www.w3.org/TR/xpath-functions-31/']);
		return `[${title} specification](${url}#func-${parts[1] ? parts[1] + '-' : ''}${parts[2]})`;
	}

	// the language of the signatures' code blocks, for their highlighting: the grammar syntaxes/xpath-signature.tmLanguage.json,
	// with the types from syntaxes/xpath-type.tmLanguage.json
	public static readonly signatureLanguage = 'xpath-signature';

	private createHover(signature: string, description: string) {
		return new Hover(new MarkdownString().appendCodeblock(RecordTypes.joinLines(signature), XSLTHoverProvider.signatureLanguage).appendMarkdown('\n' + description));
	}


	private getFunctionName(line: string, char: number) {
		// track forwards to get end of potential function name
    let endChar = char;
		let findFirstEndSpace = true;
		let charType = CharType.none;

		while (endChar < line.length) {
			charType = this.classifyCharAtPos(line, endChar);
			if (charType !== CharType.alphaNumeric) {
				if (charType === CharType.colon) {
					//
				} else if (findFirstEndSpace) {
					if (charType === CharType.whitespace) {
						findFirstEndSpace = false;
					} else {
						break;
					}
				} else {
					if (charType !== CharType.whitespace) {
						break;
					}
				}
			} else {
				// is alphaNumeric
				if (!findFirstEndSpace) {
					break;
				}
			}
			endChar++;
		}

		if (charType !== CharType.openBracket) {
			return null;
		}

		let startChar = char -1;
		let findFirstStartColon = true;

		while (startChar > -1) {
			charType = this.classifyCharAtPos(line, startChar);
			if (charType !== CharType.alphaNumeric) {
				if (findFirstStartColon) {
					if (charType === CharType.colon) {
						findFirstStartColon = false;
					} else {
						break;
					}
				} else {
						break;
				}
			}
			startChar--;
		}

		startChar++;

		const result = line.substring(startChar, endChar);
		return result;

	}



	classifyCharAtPos(line: string, charPos: number) {
		const CHAR_CODE_A = 65;
		const CHAR_CODE_Z = 90;
		const CHAR_CODE_AS = 97;
		const CHAR_CODE_ZS = 122;
		const CHAR_CODE_0 = 48;
		const CHAR_CODE_9 = 57;
		const CHAR_CODE_DASH = 45;
		const CHAR_CODE_UNDERSCORE = 95;
	
		let code = line.charCodeAt(charPos);

		if (code === 9 || code === 10 || code === 12 || code === 32 ) {
			return CharType.whitespace;
		} else if (code === 35 || code === 40) {
			// the '#' char or '(' char
			return CharType.openBracket;
		} else if (code === 58) {
			return CharType.colon;
		} else {
			const isAlphaNumeric = (
				(code >= CHAR_CODE_A && code <= CHAR_CODE_Z) ||
				(code >= CHAR_CODE_AS && code <= CHAR_CODE_ZS) ||
				(code >= CHAR_CODE_0 && code <= CHAR_CODE_9) || 
				(code === CHAR_CODE_DASH || code === CHAR_CODE_UNDERSCORE )
			);
			const result = isAlphaNumeric? CharType.alphaNumeric : CharType.other;
			return result;
		}



	
	}
	
}