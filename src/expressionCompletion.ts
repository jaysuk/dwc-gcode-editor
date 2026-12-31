/**
 * Completion for everything that is not a G/M-code or a parameter letter: variables (`var.`), globals (`global.` -
 * the ones declared in this file AND the ones that exist on the connected machine right now), macro parameters
 * (`param.`), object-model paths, expression functions and constants, and the meta keywords at the start of a line.
 * `completion.ts` asks this first and falls back to the command/parameter source.
 *
 * Two rules shape when nothing is offered, both to keep Enter meaning "new line":
 *  - a word that already IS one of the options offers nothing (accepting it would change nothing and eat the Enter);
 *  - an empty word offers nothing unless it follows a `.` or the user asked (Ctrl+Space).
 *
 * Cost per keystroke is one line lexed plus a walk back over at most `MAX_SCAN_LINES` lines for declarations.
 */

import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { parseAssignment } from "dwc-gcode-core/meta";
import { EXPRESSION_FUNCTIONS, NAMED_CONSTANTS } from "dwc-gcode-core/expr/tables";
import { OBJECT_MODEL_PATHS, objectModelPath, type ObjectModelPathEntry } from "dwc-gcode-core/objectmodel/schema";

export interface ExpressionCompletionOptions {
	/** The live machine object model, read on each completion. Only `global` (a Map or a plain object) is used. */
	getObjectModel?: () => unknown;
	/** The connected machine's firmware version: object-model paths that release does not have are left out. */
	getFirmwareVersion?: () => string | undefined;
}

/** How many lines are read looking for `var`/`global` declarations. A bigger file only loses the far-off ones. */
const MAX_SCAN_LINES = 20000;

export const KEYWORDS: ReadonlyArray<[string, string]> = [
	["abort", "stop the job or macro with a message"],
	["break", "leave the loop"],
	["continue", "next iteration of the loop"],
	["echo", "print values"],
	["elif", "another condition"],
	["else", "otherwise"],
	["global", "declare a global variable"],
	["if", "conditional block"],
	["set", "assign a variable"],
	["skip", "do nothing"],
	["var", "declare a local variable"],
	["while", "loop while true"],
];

export interface DocumentSymbols {
	/** `var` names visible on the cursor's line. */
	vars: ReadonlyArray<string>;
	/** `global` names declared anywhere in the file. */
	globals: ReadonlyArray<string>;
	/** `param.X` letters the file reads. */
	params: ReadonlyArray<string>;
}

interface LineSource {
	lines: number;
	line(n: number): { text: string };
}

const DECLARATION = /^\s*(?:[Nn]\d+\s*)?(?:var|global)\s/;

function indentOf(text: string): number {
	return /^[ \t]*/.exec(text)![0].length;
}

/**
 * The names the file defines, as seen from line `cursorLine`. A `var` lives until its block ends: walking back from
 * the cursor, it is visible only while no line in between is indented less than the declaration.
 */
export function documentSymbols(doc: LineSource, cursorLine: number): DocumentSymbols {
	const vars = new Set<string>();
	const globals = new Set<string>();
	const params = new Set<string>();

	let minIndent = indentOf(doc.line(cursorLine).text);
	const stop = Math.max(1, cursorLine - MAX_SCAN_LINES);
	for (let n = cursorLine - 1; n >= stop; n--) {
		const text = doc.line(n).text;
		const trimmed = text.trim();
		if (trimmed === "" || trimmed.startsWith(";")) continue;
		const indent = indentOf(text);
		if (indent <= minIndent && DECLARATION.test(text)) {
			const found = parseAssignment(text);
			if (found !== null && found.form === "declare" && found.scope === "local") vars.add(found.name);
		}
		minIndent = Math.min(minIndent, indent);
	}

	const last = Math.min(doc.lines, cursorLine + MAX_SCAN_LINES);
	for (let n = stop; n <= last; n++) {
		const text = doc.line(n).text;
		if (DECLARATION.test(text)) {
			const found = parseAssignment(text);
			if (found !== null && found.form === "declare" && found.scope === "global") globals.add(found.name);
		}
		if (n !== cursorLine && text.includes("param.")) {
			for (const match of text.matchAll(/\bparam\.([A-Za-z])\b/g)) params.add(match[1]!);
		}
	}
	return { vars: [...vars], globals: [...globals], params: [...params].sort() };
}

/** The globals that exist on the machine, from `model.global` (a Map in DWC, a plain object elsewhere). */
export function machineGlobals(model: unknown): ReadonlyArray<readonly [string, unknown]> {
	const globals = (model as { global?: unknown } | null | undefined)?.global;
	if (globals instanceof Map) return [...globals.entries()] as Array<[string, unknown]>;
	if (globals !== null && typeof globals === "object") return Object.entries(globals);
	return [];
}

export function preview(value: unknown): string {
	if (value === null || value === undefined) return "null";
	if (typeof value === "string") return value.length > 24 ? `"${value.slice(0, 24)}…"` : `"${value}"`;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	if (Array.isArray(value)) return `array of ${value.length}`;
	return "object";
}

interface Position {
	inString: boolean;
	inComment: boolean;
	braceDepth: number;
}

export function positionIn(before: string): Position {
	let inString = false;
	let braceDepth = 0;
	for (const ch of before) {
		if (inString) {
			if (ch === "\"") inString = false;
		} else if (ch === "\"") {
			inString = true;
		} else if (ch === ";") {
			return { inString: false, inComment: true, braceDepth };
		} else if (ch === "{") {
			braceDepth++;
		} else if (ch === "}" && braceDepth > 0) {
			braceDepth--;
		}
	}
	return { inString, inComment: false, braceDepth };
}

/** Whether the text before the cursor ends in expression territory: inside braces, or a meta line that takes a bare one. */
function isExpressionPosition(before: string, braceDepth: number): boolean {
	return braceDepth > 0
		|| /^\s*(if|elif|while|echo|abort)[\s{(]/.test(before)
		|| /^\s*(set|var|global)\s+[\w.]+\s*(\[[^\]]*\]\s*)*=/.test(before);
}

/** The path being typed at the end of `before`: `move.axes[0].ho` -> prefix `move.axes[0]`, partial `ho`. */
function pathAtEnd(before: string): { prefix: string; partial: string } | null {
	const match = /(?:[A-Za-z_]\w*(?:\[[^[\]]*\])*\.)*(?:[A-Za-z_]\w*)?$/.exec(before);
	const token = match?.[0] ?? "";
	const preceding = before[before.length - token.length - 1];
	// `1.5`, `0x1F` or the tail of something this pattern cannot read (`a[b[0]].c`): not a name being typed.
	if (preceding !== undefined && /[\w.\]]/.test(preceding)) return null;
	const dot = token.lastIndexOf(".");
	return dot === -1 ? { prefix: "", partial: token } : { prefix: token.slice(0, dot), partial: token.slice(dot + 1) };
}

function available(entry: ObjectModelPathEntry, version: string | undefined): boolean {
	if (entry.deprecated !== undefined) return false;
	if (version !== undefined) {
		try {
			return objectModelPath(entry.path, version).known;
		} catch {
			// A version the schema does not track: fall through to "what the newest tracked release has".
		}
	}
	return entry.until === undefined;
}

let childIndex: Map<string, Array<{ name: string; entry: ObjectModelPathEntry }>> | null = null;

/** Object-model names directly under `parent` (`""` = the roots), `parent` written with `[]` for every index. */
function objectModelChildren(parent: string, version: string | undefined): ReadonlyArray<{ name: string; isArray: boolean }> {
	if (childIndex === null) {
		childIndex = new Map();
		for (const entry of OBJECT_MODEL_PATHS) {
			const dot = entry.path.lastIndexOf(".");
			const key = dot === -1 ? "" : entry.path.slice(0, dot);
			const list = childIndex.get(key);
			const child = { name: entry.path.slice(dot + 1), entry };
			if (list === undefined) childIndex.set(key, [child]);
			else list.push(child);
		}
	}
	return (childIndex.get(parent) ?? [])
		.filter((child) => !child.name.includes("[") && available(child.entry, version))
		.map((child) => ({ name: child.name, isArray: child.entry.array !== undefined }));
}

function variableOptions(scope: "var" | "global", symbols: DocumentSymbols, model: unknown, prefixed: boolean): Array<Completion> {
	const label = (name: string): string => (prefixed ? `${scope}.${name}` : name);
	if (scope === "var") {
		return symbols.vars.map((name) => ({ label: label(name), type: "variable", detail: "local variable", boost: 2 }));
	}
	const options = new Map<string, Completion>();
	for (const [name, value] of machineGlobals(model)) {
		options.set(name, { label: label(name), type: "variable", detail: `global = ${preview(value)}`, boost: 1 });
	}
	for (const name of symbols.globals) {
		if (!options.has(name)) options.set(name, { label: label(name), type: "variable", detail: "global declared in this file", boost: 1 });
	}
	return [...options.values()];
}

/** Nothing to offer, or a word that is already one of the options (see the module comment). */
function result(context: CompletionContext, partial: string, options: ReadonlyArray<Completion>): CompletionResult | null {
	if (options.length === 0) return null;
	if (!context.explicit && options.some((o) => o.label === partial)) return null;
	return { from: context.pos - partial.length, options };
}

/**
 * `undefined` = this is not a position this source knows (the caller carries on to commands and parameters);
 * `null` = it is, and there is nothing to offer.
 */
export function expressionCompletions(context: CompletionContext, options: ExpressionCompletionOptions = {}): CompletionResult | null | undefined {
	const line = context.state.doc.lineAt(context.pos);
	const before = line.text.slice(0, context.pos - line.from);

	const keyword = /^\s*([a-z]{2,})$/.exec(before);
	if (keyword !== null) {
		const partial = keyword[1]!;
		const matches = KEYWORDS.filter(([name]) => name.startsWith(partial))
			.map(([name, detail]): Completion => ({ label: name, type: "keyword", detail }));
		return matches.length === 0 ? undefined : result(context, partial, matches);
	}

	const position = positionIn(before);
	if (position.inComment || position.inString) return null;

	const settingTarget = /^\s*set\s+[\w.]*$/.test(before);
	if (!settingTarget && !isExpressionPosition(before, position.braceDepth)) return undefined;

	const typed = pathAtEnd(before);
	if (typed === null) return null;
	const { prefix, partial } = typed;
	if (prefix === "" && partial === "" && !context.explicit) return null;

	const symbols = documentSymbols(context.state.doc, line.number);
	const model = options.getObjectModel?.();

	if (prefix === "var" || prefix === "global") return result(context, partial, variableOptions(prefix, symbols, model, false));
	if (prefix === "param") {
		return result(context, partial, symbols.params.map((name): Completion => ({ label: name, type: "variable", detail: "macro parameter" })));
	}

	const variables = [...variableOptions("var", symbols, model, true), ...variableOptions("global", symbols, model, true)];
	if (prefix === "") {
		if (settingTarget) return result(context, partial, variables);
		const version = options.getFirmwareVersion?.();
		return result(context, partial, [
			...variables,
			...symbols.params.map((name): Completion => ({ label: `param.${name}`, type: "variable", detail: "macro parameter" })),
			...objectModelChildren("", version).map((c): Completion => ({ label: c.name, type: "property", detail: c.isArray ? "object model (array)" : "object model" })),
			...[...EXPRESSION_FUNCTIONS].map((name): Completion => ({ label: name, apply: `${name}(`, type: "function", detail: "function" })),
			...[...NAMED_CONSTANTS].map((name): Completion => ({ label: name, type: "constant", detail: "constant" })),
		]);
	}

	if (settingTarget) return null;
	const parent = prefix.replace(/\[[^[\]]*\]/g, "[]");
	const children = objectModelChildren(parent, options.getFirmwareVersion?.());
	return result(context, partial, children.map((c): Completion => ({ label: c.name, type: "property", detail: c.isArray ? "array" : "object model" })));
}
