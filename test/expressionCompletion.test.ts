import { CompletionContext, startCompletion, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { createGcodeCompletionSource, gcodeCompletion } from "../src/completion.js";
import { documentSymbols, machineGlobals } from "../src/expressionCompletion.js";
import { flattenObjectModel } from "../src/quickSearchData.js";

/** `text` with `|` where the cursor is. */
function at(text: string, options: { explicit?: boolean; model?: unknown; version?: string } = {}): CompletionResult | null {
	const pos = text.indexOf("|");
	const doc = text.slice(0, pos) + text.slice(pos + 1);
	const source = createGcodeCompletionSource({ getObjectModel: () => options.model, getFirmwareVersion: () => options.version });
	return source(new CompletionContext(EditorState.create({ doc }), pos, options.explicit ?? false)) as CompletionResult | null;
}

const labels = (text: string, options?: Parameters<typeof at>[1]): Array<string> => at(text, options)?.options.map((o) => o.label) ?? [];

const model = { global: new Map<string, unknown>([["parkX", 10], ["spoolName", "PLA black"]]) };

describe("variables", () => {
	it("offers the locals declared above, but not one whose block has ended", () => {
		const file = [
			"var outer = 1",
			"if true",
			"  var inner = 2",
			"  echo var.outer",
			"var after = 3",
			"echo {var.|}",
			"var later = 4",
		].join("\n");
		expect(labels(file).sort()).toEqual(["after", "outer"]);
	});

	it("offers a block's own locals inside it", () => {
		expect(labels("while iterations < 3\n  var step = 1\n  echo {var.|}")).toEqual(["step"]);
	});

	it("does not offer a variable in its own declaration", () => {
		expect(labels("var a = 1\nvar b = {var.|}")).toEqual(["a"]);
	});

	it("offers the machine's globals with their values, and the file's own", () => {
		const result = at("global homedOnce = true\nif global.|", { model });
		expect(result!.options.map((o) => o.label).sort()).toEqual(["homedOnce", "parkX", "spoolName"]);
		expect(result!.options.find((o) => o.label === "parkX")!.detail).toBe("global = 10");
		expect(result!.options.find((o) => o.label === "spoolName")!.detail).toBe("global = \"PLA black\"");
	});

	it("finds a variable by part of its name, as var./global. text", () => {
		expect(labels("var liftHeight = 5\nG1 Z{lift|}", { model })).toContain("var.liftHeight");
		expect(labels("G1 X{park|}", { model })).toContain("global.parkX");
	});

	it("offers what can be assigned after `set`", () => {
		expect(labels("var a = 1\nset |", { model, explicit: true })).toEqual(["var.a", "global.parkX", "global.spoolName"]);
		expect(labels("var a = 1\nset var.|")).toEqual(["a"]);
	});

	it("offers the parameters the file reads", () => {
		expect(labels("var h = param.H\nvar s = exists(param.S)\necho {param.|}")).toEqual(["H", "S"]);
	});

	it("scopes by indentation and reads a plain-object `global` too", () => {
		const lines = ["var a = 1", ""];
		const doc = { lines: 2, line: (n: number) => ({ text: lines[n - 1]! }) };
		expect(documentSymbols(doc, 2).vars).toEqual(["a"]);
		expect(machineGlobals({ global: { x: 1 } })).toEqual([["x", 1]]);
		expect(machineGlobals(undefined)).toEqual([]);
	});

	it("lets the F4 search see globals kept in a Map", () => {
		expect(flattenObjectModel(model)).toContain("global.parkX");
	});
});

describe("the popup", () => {
	it("is one list with its own text colour, whatever the page's is", async () => {
		const host = document.createElement("div");
		document.body.style.color = "white";
		document.body.appendChild(host);
		const view = new EditorView({ parent: host, state: EditorState.create({ doc: "G1 ", selection: { anchor: 3 }, extensions: [gcodeCompletion()] }) });
		startCompletion(view);
		await new Promise((resolve) => setTimeout(resolve, 150));
		const tooltip = view.dom.querySelector(".cm-tooltip-autocomplete");
		expect(tooltip?.classList.contains("cm-gcodeCompletion")).toBe(true);
		expect(document.querySelector(".cm-completionInfo")).toBeNull();
		view.destroy();
		host.remove();
		document.body.style.color = "";
	});
});

describe("object model, functions and keywords", () => {
	it("completes a path one level at a time, through indexes", () => {
		expect(labels("if move.axes[0].ho|")).toContain("homed");
		expect(labels("echo {heat.heaters[var.i].|}")).toContain("current");
		expect(labels("echo {mo|}")).toContain("move");
	});

	it("offers functions with their bracket", () => {
		const sqrt = at("var x = sq|")!.options.find((o) => o.label === "sqrt")!;
		expect(sqrt.apply).toBe("sqrt(");
	});

	it("leaves out paths the machine's firmware does not have", () => {
		expect(labels("echo {move.axes[0].|}", { version: "3.7.1-rc.1" })).toContain("state");
		expect(labels("echo {move.axes[0].|}", { version: "3.7.0" })).not.toContain("state");
	});

	it("offers keywords at the start of a line", () => {
		expect(labels("  wh|")).toEqual(["while"]);
		expect(labels("gl|")).toEqual(["global"]);
	});

	it("offers nothing for a word that is already complete, so Enter stays a new line", () => {
		expect(at("else|")).toBeNull();
		expect(at("if move.axes[0].homed|")).toBeNull();
		expect(at("var a = 1\necho var.a|")).toBeNull();
		expect(at("var a = 1\necho var.a|", { explicit: true })).not.toBeNull();
	});

	it("stays out of comments, strings, numbers and new names", () => {
		expect(at("G1 X10 ; move.|")).toBeNull();
		expect(at("M291 P\"set the var.|")).toBeNull();
		expect(at("var x = 1.|")).toBeNull();
		expect(at("if {|")).toBeNull();
		expect(at("var myNa|")).toBeNull();
	});

	it("leaves parameter letters to the command source once the braces close", () => {
		expect(labels("G1 X{move.axes[0].min} |")).toContain("F");
	});
});
