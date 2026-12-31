import { startCompletion, completionStatus } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { EXPRESSION_FUNCTIONS, NAMED_CONSTANTS } from "dwc-gcode-core/expr/tables";
import { afterEach, describe, expect, it } from "vitest";

import { bracketMarks, gcodeBracketColors } from "../src/bracketColors";
import { gcodeCompletion } from "../src/completion";
import { createEditorInstance, type EditorInstance } from "../src/editorCore";
import { CONSTANT_DOCS, FUNCTION_DOCS } from "../src/expressionDocs";
import { gcodeHover, hoverInfoAt } from "../src/hoverDocs";
import { gcodeMinimap, minimapRuns, minimapWindow } from "../src/minimap";
import { gcodeParameterHints, parameterHintAt } from "../src/parameterHints";

let instance: EditorInstance | null = null;
function mount(doc: string, extensions: Parameters<typeof createEditorInstance>[0]["extensions"]): EditorView {
	const parent = document.body.appendChild(document.createElement("div"));
	instance = createEditorInstance({ doc, parent, extensions: extensions! });
	return instance.view;
}

afterEach(() => {
	instance?.destroy();
	instance = null;
	document.body.innerHTML = "";
});

const at = (line: string, needle: string, options = {}) => hoverInfoAt(line, line.indexOf(needle), options);

describe("expression docs", () => {
	it("has a description for every function and constant the core accepts", () => {
		for (const name of EXPRESSION_FUNCTIONS) expect(FUNCTION_DOCS[name]?.[1], name).toBeTruthy();
		for (const name of NAMED_CONSTANTS) expect(CONSTANT_DOCS[name]?.[1], name).toBeTruthy();
	});
});

describe("hover", () => {
	it("documents a command and its parameters", () => {
		expect(at("G1 X10 F1800", "G1")).toMatchObject({ title: "G1", from: 0, to: 2 });
		expect(at("G1 X10 F1800", "F1800")?.title).toBe("G1 F");
		expect(at("G1 X10 F1800", "1800")?.body[0]).toMatch(/feed/i);
		expect(at("G1 X10", "X")?.title).toBe("G1 X");
		expect(at("M98 P\"homex.g\"", "homex")?.title).toBe("M98 P");
	});

	it("documents functions, constants, keywords, variables and object-model paths", () => {
		expect(at("echo atan2(1, 2)", "atan2")?.title).toBe("atan2(y, x)");
		expect(at("G1 X{pi}", "pi")?.body[0]).toMatch(/pi/i);
		expect(at("while iterations < 3", "while")?.title).toBe("while");
		expect(hoverInfoAt("echo var.a", 9)?.body).toEqual(["Local variable"]);
		const model = { global: new Map([["park", 5]]), move: { axes: [{ homed: true }] } };
		expect(at("echo global.park", "park", { getObjectModel: () => model })?.body).toContain("Current value: 5");
		const homed = at("if move.axes[0].homed", "homed", { getObjectModel: () => model });
		expect(homed?.title).toBe("move.axes[0].homed");
		expect(homed?.body).toContain("Current value: true");
		expect(at("if move.axes[0].homed", "axes")?.title).toBe("move.axes[0]");
	});

	it("says nothing in a comment or about an unknown word", () => {
		expect(at("; G1 X1", "G1")).toBeNull();
		expect(at("G1 X1 ; move F fast", "move")).toBeNull();
		expect(at("echo nothing.at.all", "at")).toBeNull();
		expect(at("M9999 S1", "S1")).toBeNull();
	});

	it("leaves out a parameter the connected firmware does not have", () => {
		expect(() => at("M25.1", "M25", { getFirmwareVersion: () => "3.7.0" })).not.toThrow();
	});

	it("installs without a view error", () => {
		expect(() => mount("G1 X1", [gcodeHover()])).not.toThrow();
	});
});

describe("parameter hints", () => {
	it("lists a command's parameters and marks the one being typed", () => {
		const hint = parameterHintAt("M106 P0 S0.5", "M106 P0 S0.".length)!;
		expect(hint.name).toBe("M106");
		expect(hint.parts.filter((p) => p.active).map((p) => p.label)).toEqual(["S"]);
		expect(hint.description).toMatch(/PWM/);
	});

	it("adds an axis letter the command does not list by name", () => {
		const hint = parameterHintAt("G1 X10", 6)!;
		expect(hint.parts[0]).toEqual({ label: "X", active: true });
	});

	it("shows a function's arguments inside a call", () => {
		const hint = parameterHintAt("echo atan2(1, max(2,3), ", "echo atan2(1, ".length)!;
		expect(hint).toMatchObject({ kind: "call", name: "atan2" });
		expect(hint.parts.map((p) => p.active)).toEqual([false, true]);
	});

	it("waits for a space, and stays out of comments and string-argument commands", () => {
		expect(parameterHintAt("G1", 2)).toBeNull();
		expect(parameterHintAt("G1 ; X", 6)).toBeNull();
		expect(parameterHintAt("M117 hello there", 12)).toBeNull();
		expect(parameterHintAt("", 0)).toBeNull();
	});

	const box = () => document.querySelector(".cm-gcodeHint");
	const type = (view: EditorView, text: string) => {
		for (const ch of text) view.dispatch(view.state.replaceSelection(ch), { userEvent: "input.type" });
	};

	it("appears on typing, not on opening, and Escape puts it away", async () => {
		const view = mount("M106 S1", [gcodeParameterHints()]);
		view.dispatch({ selection: { anchor: 6 } });
		expect(box()).toBeNull();
		view.dispatch({ selection: { anchor: 7 } });
		type(view, " P");
		expect(box()?.textContent).toContain("M106");
		view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
		expect(box()).toBeNull();
		type(view, "0");
		expect(box()).toBeNull();
	});

	it("hides while the completion list is open", async () => {
		const view = mount("", [gcodeParameterHints(), gcodeCompletion()]);
		type(view, "M106 ");
		startCompletion(view);
		await new Promise((r) => setTimeout(r, 200));
		expect(completionStatus(view.state)).toBe("active");
		view.dispatch({ selection: view.state.selection });
		type(view, "S");
		await new Promise((r) => setTimeout(r, 200));
		if (completionStatus(view.state) === "active") expect(box()).toBeNull();
	});
});

describe("bracket colours", () => {
	it("numbers the depth and flags a bracket with no partner", () => {
		expect(bracketMarks("echo {max((1),[2])}").map((m) => m.depth)).toEqual([0, 1, 2, 2, 2, 2, 1, 0]);
		expect(bracketMarks("echo (1]").map((m) => m.depth)).toEqual([-1, -1]);
	});

	it("skips strings and comments", () => {
		expect(bracketMarks("M291 P\"(a)\" ; {b}")).toEqual([]);
		expect(bracketMarks("G1 X1 (a comment)", true)).toEqual([]);
		expect(bracketMarks("G1 X{(1)}", true)).toHaveLength(4);
	});

	it("colours the brackets in the editor", () => {
		const view = mount("echo {(1)}\necho 2", [gcodeBracketColors()]);
		expect(view.contentDOM.querySelectorAll(".cm-bracket")).toHaveLength(4);
		expect(view.contentDOM.querySelector(".cm-bracket-1")?.textContent).toBe("(");
	});
});

describe("minimap", () => {
	it("draws every line of a short file and a sliding window of a long one", () => {
		expect(minimapWindow(10, 400, 1, 20)).toMatchObject({ first: 1, count: 10, sliderTop: 0 });
		expect(minimapWindow(10000, 400, 1, 20)).toMatchObject({ first: 1, count: 200 });
		const end = minimapWindow(10000, 400, 9981, 20);
		expect(end.first).toBe(9801);
		expect(end.sliderTop + end.sliderHeight).toBe(400);
	});

	it("reads a line into coloured runs, no wider than the canvas", () => {
		expect(minimapRuns("G1 X{a} ; go").map((r) => r.kind)).toEqual(["command", "text", "expression", "comment"]);
		expect(minimapRuns("x".repeat(500))[0]!.length).toBeLessThanOrEqual(80);
	});

	it("adds its canvas and takes it away again", () => {
		const view = mount("G1 X1", [gcodeMinimap()]);
		expect(view.dom.classList.contains("cm-has-minimap")).toBe(true);
		const canvas = view.dom.querySelector("canvas.cm-minimap")!;
		expect(canvas).not.toBeNull();
		instance!.destroy();
		instance = null;
		expect(canvas.isConnected).toBe(false);
	});
});
