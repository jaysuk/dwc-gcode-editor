/**
 * Parameter hints, the CodeMirror counterpart of Monaco's signature help in DWC: while a command's parameters are being
 * typed, a small box ABOVE the line shows the letters it takes with the current one described; inside a function call
 * in an expression it shows the function's arguments.
 *
 * It stays out of the completion list's way (that box was once two overlapping popups): nothing is shown while the list
 * is open. It appears once the user types, follows the cursor along the line, and Escape puts it away until the cursor
 * moves to another line.
 */

import { completionStatus } from "@codemirror/autocomplete";
import { Prec, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";

import { knownCommandAt, paramDoc, paramSpecs } from "./commandDocs.js";
import { positionIn } from "./expressionCompletion.js";
import { FUNCTION_DOCS } from "./expressionDocs.js";
import { isInsideExpression } from "./quickSearchData.js";

export interface ParameterHintOptions {
	getFirmwareVersion?: () => string | undefined;
}

export interface ParameterHint {
	/** Offset into the line the box is anchored at. */
	anchor: number;
	name: string;
	parts: ReadonlyArray<{ label: string; active: boolean }>;
	/** `"call"` draws the parts as `name(a, b)`, `"command"` as `name a b`. */
	kind: "command" | "call";
	description?: string;
}

/** The function call the cursor is inside, and which argument it is on. */
function enclosingCall(before: string): { name: string; at: number; argument: number } | null {
	let depth = 0;
	let commas = 0;
	let inString = false;
	for (let i = before.length - 1; i >= 0; i--) {
		const ch = before[i]!;
		if (inString) {
			if (ch === "\"") inString = false;
		} else if (ch === "\"") {
			inString = true;
		} else if (ch === ")" || ch === "]") {
			depth++;
		} else if (ch === "[" && depth > 0) {
			depth--;
		} else if (ch === "(") {
			if (depth > 0) {
				depth--;
				continue;
			}
			const name = /[A-Za-z_]\w*$/.exec(before.slice(0, i))?.[0];
			return name === undefined ? null : { name, at: i - name.length, argument: commas };
		} else if (ch === "," && depth === 0) {
			commas++;
		}
	}
	return null;
}

export function parameterHintAt(line: string, pos: number, options: ParameterHintOptions = {}): ParameterHint | null {
	const before = line.slice(0, pos);
	const position = positionIn(before);
	if (position.inComment) return null;

	if (position.braceDepth > 0 || isInsideExpression(before)) {
		const call = enclosingCall(before);
		if (call === null || !Object.prototype.hasOwnProperty.call(FUNCTION_DOCS, call.name)) return null;
		const [syntax, description] = FUNCTION_DOCS[call.name]!;
		const inner = /\((.*)\)/.exec(syntax)?.[1] ?? "";
		const labels = inner.trim() === "" ? [] : inner.split(/\s*,\s*/);
		const active = Math.min(call.argument, labels.length - 1);
		return { kind: "call", anchor: call.at, name: call.name, description, parts: labels.map((label, i) => ({ label, active: i === active })) };
	}

	const found = knownCommandAt(line, pos);
	if (found === null) return null;
	const { cmd, spec } = found;
	// Not until there is a space after the code, and never for a command whose argument is one bare string.
	if (spec.stringArgument === true || !/\s/.test(line.slice(cmd.start + cmd.code.length, pos))) return null;
	const version = options.getFirmwareVersion?.();
	const specs = paramSpecs(found, line, version);
	if (specs.length === 0 && spec.axisParameters === undefined) return null;

	const current = cmd.params.find((p) => pos > p.start && pos <= p.end);
	const letter = current?.letter.toUpperCase();
	const doc = current === undefined ? null : paramDoc(found, line, current.letter, version);
	const letters = specs.map((p) => p.letter);
	// An axis letter is not listed by name, so it is added for the parameter being typed.
	if (doc !== null && !letters.some((l) => l.toUpperCase() === letter)) letters.unshift(doc.letter);
	return {
		kind: "command",
		anchor: cmd.start,
		name: spec.code,
		parts: letters.map((label) => ({ label, active: label.toUpperCase() === letter })),
		description: doc === null ? spec.summary : doc.range === undefined ? doc.description : `${doc.description} (${doc.range})`,
	};
}

const dismiss = StateEffect.define<null>();

interface HintState {
	/** Line start the box belongs to; `-1` while nothing has been typed yet. */
	line: number;
	dismissed: boolean;
	tooltip: Tooltip | null;
}

const IDLE: HintState = { line: -1, dismissed: false, tooltip: null };

function render(hint: ParameterHint): HTMLElement {
	const dom = document.createElement("div");
	dom.className = "cm-gcodeHint";
	const signature = dom.appendChild(document.createElement("div"));
	const add = (text: string, className?: string): void => {
		const span = signature.appendChild(document.createElement("span"));
		span.textContent = text;
		if (className !== undefined) span.className = className;
	};
	add(hint.kind === "call" ? `${hint.name}(` : `${hint.name} `);
	hint.parts.forEach((part, i) => {
		if (i > 0) add(hint.kind === "call" ? ", " : " ");
		add(part.label, part.active ? "cm-gcodeHint-active" : undefined);
	});
	if (hint.kind === "call") add(")");
	if (hint.description !== undefined) {
		const description = dom.appendChild(document.createElement("div"));
		description.className = "cm-gcodeHint-description";
		description.textContent = hint.description;
	}
	return dom;
}

function tooltipFor(state: EditorState, options: ParameterHintOptions): Tooltip | null {
	const range = state.selection.main;
	if (!range.empty || completionStatus(state) === "active") return null;
	const line = state.doc.lineAt(range.head);
	const hint = parameterHintAt(line.text, range.head - line.from, options);
	if (hint === null) return null;
	return { pos: line.from + hint.anchor, above: true, create: () => ({ dom: render(hint) }) };
}

const hintTheme = EditorView.baseTheme({
	".cm-gcodeHint": { padding: "2px 8px", maxWidth: "min(90vw, 40em)", lineHeight: "1.35" },
	"&light .cm-gcodeHint": { color: "#1f1f1f" },
	"&dark .cm-gcodeHint": { color: "#e6e6e6" },
	".cm-gcodeHint-active": { fontWeight: "bold", textDecoration: "underline" },
	".cm-gcodeHint-description": { opacity: "0.8", fontSize: "0.92em" },
});

export function gcodeParameterHints(options: ParameterHintOptions = {}): Extension {
	const field = StateField.define<HintState>({
		create: () => IDLE,
		update(value, tr) {
			const line = tr.state.doc.lineAt(tr.state.selection.main.head).from;
			const typed = tr.docChanged && (tr.isUserEvent("input") || tr.isUserEvent("delete"));
			const sameLine = value.line !== -1 && tr.changes.mapPos(value.line) === line;
			// A file load or a programmatic change is not the user typing: start over.
			if (!typed && !sameLine) return IDLE;
			const dismissed = tr.effects.some((e) => e.is(dismiss)) || (sameLine && value.dismissed);
			return { line, dismissed, tooltip: dismissed ? null : tooltipFor(tr.state, options) };
		},
		provide: (f) => showTooltip.from(f, (v) => v.tooltip),
	});

	const escape = Prec.high(keymap.of([{
		key: "Escape",
		run: (view) => {
			if (view.state.field(field).tooltip === null) return false;
			view.dispatch({ effects: dismiss.of(null) });
			return true;
		},
	}]));

	// Clicking away from the editor takes the box with it (it is mounted on <body>).
	const blur = EditorView.domEventHandlers({
		blur: (_event, view) => {
			if (view.state.field(field).tooltip !== null) view.dispatch({ effects: dismiss.of(null) });
			return false;
		},
	});

	return [field, escape, blur, hintTheme];
}
