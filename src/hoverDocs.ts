/**
 * Hover documentation, the CodeMirror counterpart of Monaco's G-code hover in DWC: a command's summary, a parameter's
 * meaning, an expression function or constant, a variable's live value, an object-model path, a meta keyword.
 *
 * `hoverInfoAt` is pure (one line of text in, plain strings out); `gcodeHover` draws it. All text is set with
 * `textContent`, never as HTML - variable values come from the machine.
 */

import type { Extension } from "@codemirror/state";
import { EditorView, hoverTooltip } from "@codemirror/view";
import { OBJECT_MODEL_PATHS, type ObjectModelPathEntry } from "dwc-gcode-core/objectmodel/schema";

import { knownCommandAt, paramDoc, paramSpecs } from "./commandDocs.js";
import { KEYWORDS, machineGlobals, positionIn, preview } from "./expressionCompletion.js";
import { CONSTANT_DOCS, FUNCTION_DOCS } from "./expressionDocs.js";
import { isInsideExpression } from "./quickSearchData.js";

export interface HoverDocsOptions {
	/** The live machine object model, for current values. */
	getObjectModel?: () => unknown;
	/** The connected machine's firmware version: parameters that release does not have are left out. */
	getFirmwareVersion?: () => string | undefined;
}

export interface HoverInfo {
	/** Offsets into the line of the word being documented. */
	from: number;
	to: number;
	title: string;
	body: ReadonlyArray<string>;
}

let pathIndex: Map<string, ObjectModelPathEntry> | null = null;

function modelEntry(path: string): ObjectModelPathEntry | undefined {
	pathIndex ??= new Map(OBJECT_MODEL_PATHS.map((e) => [e.path, e]));
	return pathIndex.get(path);
}

function liveValue(model: unknown, path: string): unknown {
	let current: unknown = model;
	for (const token of path.match(/[A-Za-z_]\w*|\[\d+\]/g) ?? []) {
		if (current === null || typeof current !== "object") return undefined;
		const key = token.startsWith("[") ? token.slice(1, -1) : token;
		current = current instanceof Map ? current.get(key) : (current as Record<string, unknown>)[key];
	}
	return current;
}

/** The dotted/indexed name around `pos`, cut after the segment `pos` is in. */
function chainAt(line: string, pos: number): { from: number; to: number; path: string } | null {
	for (const match of line.matchAll(/[A-Za-z_]\w*(?:\[[^[\]]*\])*(?:\.[A-Za-z_]\w*(?:\[[^[\]]*\])*)*/g)) {
		const start = match.index;
		if (pos < start || pos > start + match[0].length) continue;
		let end = 0;
		for (const segment of match[0].split(/(?<=[\w\]])\.(?=[A-Za-z_])/)) {
			const segmentStart = end === 0 ? 0 : end + 1;
			end = segmentStart + segment.length;
			if (pos <= start + end) return { from: start + segmentStart, to: start + end, path: match[0].slice(0, end) };
		}
	}
	return null;
}

function expressionInfo(line: string, pos: number, options: HoverDocsOptions): HoverInfo | null {
	const found = chainAt(line, pos);
	if (found === null) return null;
	const { from, to, path } = found;

	const call = /^\s*\(/.test(line.slice(to));
	const fn = call && Object.prototype.hasOwnProperty.call(FUNCTION_DOCS, path) ? FUNCTION_DOCS[path] : undefined;
	if (fn !== undefined) return { from, to, title: fn[0], body: [fn[1]] };
	const constant = Object.prototype.hasOwnProperty.call(CONSTANT_DOCS, path) ? CONSTANT_DOCS[path] : undefined;
	if (constant !== undefined) return { from, to, title: constant[0], body: [constant[1]] };

	const root = /^[A-Za-z_]\w*/.exec(path)![0];
	if (path === root && (root === "var" || root === "global" || root === "param")) return null;
	if (root === "var") return { from, to, title: path, body: ["Local variable"] };
	if (root === "param") return { from, to, title: path, body: ["Macro parameter"] };
	const model = options.getObjectModel?.();
	if (root === "global") {
		const name = path.slice("global.".length);
		const entry = machineGlobals(model).find(([n]) => n === name);
		return { from, to, title: path, body: entry === undefined ? ["Global variable"] : ["Global variable", `Current value: ${preview(entry[1])}`] };
	}

	const entry = modelEntry(path.replace(/\[[^[\]]*\]/g, "[]").replace(/(\[\])+$/, ""));
	if (entry === undefined) return null;
	const body = ["Object model"];
	const value = liveValue(model, path);
	if (value !== undefined) body.push(`Current value: ${preview(value)}`);
	if (entry.deprecated !== undefined) body.push(`Deprecated since ${entry.deprecated.since}: ${entry.deprecated.message}`);
	if (entry.since !== undefined) body.push(`Added in ${entry.since}`);
	if (entry.until !== undefined) body.push(`Last present in ${entry.until}${entry.note === undefined ? "" : `: ${entry.note}`}`);
	return { from, to, title: path, body };
}

function commandInfo(line: string, pos: number, options: HoverDocsOptions): HoverInfo | null {
	const found = knownCommandAt(line, pos);
	if (found === null) return null;
	const { cmd, spec } = found;
	const version = options.getFirmwareVersion?.();

	if (pos <= cmd.start + cmd.code.length) {
		const body = [spec.summary];
		if (spec.deprecated !== undefined) {
			body.push(spec.deprecated.replacement === undefined ? "Deprecated" : `Deprecated, use ${spec.deprecated.replacement}`);
		}
		const letters = paramSpecs(found, line, version).map((p) => p.letter);
		if (letters.length > 0) body.push(`Parameters: ${letters.join(" ")}`);
		return { from: cmd.start, to: cmd.start + cmd.code.length, title: spec.code, body };
	}

	const param = cmd.params.find((p) => pos >= p.start && pos <= p.end);
	if (param === undefined) return null;
	const doc = paramDoc(found, line, param.letter, version);
	if (doc === null) return null;
	const body = [doc.description];
	if (doc.range !== undefined) body.push(`Range: ${doc.range}`);
	for (const v of doc.values) body.push(`${v.value}: ${v.description}`);
	return { from: param.start, to: param.end, title: `${spec.code} ${doc.letter}`, body };
}

/** The documentation for whatever is at `pos` (an offset into `line`), or `null`. */
export function hoverInfoAt(line: string, pos: number, options: HoverDocsOptions = {}): HoverInfo | null {
	const before = line.slice(0, pos);
	const position = positionIn(before);
	if (position.inComment) return null;
	// A quoted string is a value of its parameter, so it documents as that parameter.
	if (position.inString) return commandInfo(line, pos, options);

	const meta = /^(\s*)([a-z]+)\b/.exec(line);
	if (meta !== null && pos >= meta[1]!.length && pos <= meta[0].length) {
		const keyword = KEYWORDS.find(([name]) => name === meta[2]);
		if (keyword !== undefined) return { from: meta[1]!.length, to: meta[0].length, title: keyword[0], body: [keyword[1]] };
	}

	// The position is judged at the end of the hovered word, so `if foo` counts from anywhere in `foo`.
	const wordEnd = pos + /^\w*/.exec(line.slice(pos))![0].length;
	if (position.braceDepth > 0 || isInsideExpression(line.slice(0, wordEnd))) return expressionInfo(line, pos, options);
	return commandInfo(line, pos, options);
}

const hoverTheme = EditorView.baseTheme({
	".cm-gcodeHover": { padding: "4px 8px", maxWidth: "min(90vw, 36em)", maxHeight: "40vh", overflowY: "auto", lineHeight: "1.4" },
	"&light .cm-gcodeHover": { color: "#1f1f1f" },
	"&dark .cm-gcodeHover": { color: "#e6e6e6" },
	".cm-gcodeHover-title": { fontWeight: "bold" },
});

export function gcodeHover(options: HoverDocsOptions = {}): Extension {
	return [
		hoverTooltip((view, pos, side) => {
			const line = view.state.doc.lineAt(pos);
			const info = hoverInfoAt(line.text, pos - line.from, options);
			if (info === null) return null;
			const from = line.from + info.from;
			const to = line.from + info.to;
			// The edges of the range belong to whatever is next to it, not to this word.
			if ((pos === from && side < 0) || (pos === to && side > 0)) return null;
			return {
				pos: from,
				end: to,
				create: () => {
					const dom = document.createElement("div");
					dom.className = "cm-gcodeHover";
					const title = dom.appendChild(document.createElement("div"));
					title.className = "cm-gcodeHover-title";
					title.textContent = info.title;
					for (const text of info.body) dom.appendChild(document.createElement("div")).textContent = text;
					return { dom };
				},
			};
		}),
		hoverTheme,
	];
}
