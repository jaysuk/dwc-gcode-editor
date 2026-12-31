/**
 * A minimap: the text in miniature down the right-hand side, with the visible part shaded. Click to jump, drag the shade
 * to scroll.
 *
 * Only the lines that fit on the canvas are ever read, so a 200 MB file costs the same as a 20-line one. Like Monaco's,
 * the drawn window slides through the file in proportion to the scroll position.
 *
 * Scrolling sets `scrollDOM.scrollTop` itself: `EditorView.scrollIntoView` also scrolls every ancestor, which moves the
 * page a tile is embedded in (see `currentLine.ts`).
 */

import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

export const MINIMAP_WIDTH = 80;
/** CSS pixels per line and per character. */
const ROW = 2;
const COLUMN = 1;

export interface MinimapWindow {
	/** First line drawn (1-based) and how many. */
	first: number;
	count: number;
	/** The shade over the visible lines, in CSS pixels. */
	sliderTop: number;
	sliderHeight: number;
}

/** Which lines to draw for a canvas `height` tall when `top` is the first of `visible` lines on screen. */
export function minimapWindow(lines: number, height: number, top: number, visible: number): MinimapWindow {
	const rows = Math.max(1, Math.floor(height / ROW));
	const count = Math.min(lines, rows);
	const scrollable = Math.max(1, lines - visible);
	const progress = Math.min(1, Math.max(0, (top - 1) / scrollable));
	const first = 1 + Math.round(progress * (lines - count));
	return { first, count, sliderTop: (top - first) * ROW, sliderHeight: Math.max(8, Math.min(visible, count) * ROW) };
}

export interface MinimapRun {
	column: number;
	length: number;
	kind: "comment" | "command" | "string" | "expression" | "text";
}

/** The inked stretches of one line, capped at the canvas width. */
export function minimapRuns(line: string): ReadonlyArray<MinimapRun> {
	const runs: Array<MinimapRun> = [];
	const text = line.slice(0, MINIMAP_WIDTH).replace(/\t/g, "    ");
	for (const match of text.matchAll(/(;.*)|("[^"]*"?)|(\{[^}]*\}?)|\b([GMT]\d+(?:\.\d+)?)|([^\s;"{]+)/g)) {
		const kind = match[1] !== undefined ? "comment" : match[2] !== undefined ? "string" : match[3] !== undefined ? "expression" : match[4] !== undefined ? "command" : "text";
		runs.push({ column: match.index, length: match[0].length, kind });
	}
	return runs;
}

const COLOURS = {
	light: { comment: "#6a8759", command: "#7a3e9d", string: "#a31515", expression: "#0070c1", text: "#555555", slider: "rgba(100,100,100,0.18)" },
	dark: { comment: "#6a9955", command: "#c678dd", string: "#98c379", expression: "#61afef", text: "#abb2bf", slider: "rgba(200,200,200,0.16)" },
};

class Minimap {
	readonly canvas: HTMLCanvasElement;
	private window: MinimapWindow = { first: 1, count: 0, sliderTop: 0, sliderHeight: 0 };
	/** While dragging: how far below the shade's top the pointer took hold. */
	private grab: number | null = null;
	private readonly redraw = (): void => {
		this.view.requestMeasure({ key: this, read: () => this.measure(), write: (m) => this.draw(m) });
	};

	constructor(private readonly view: EditorView) {
		this.canvas = document.createElement("canvas");
		this.canvas.className = "cm-minimap";
		this.canvas.setAttribute("aria-hidden", "true");
		this.canvas.addEventListener("pointerdown", this.down);
		this.canvas.addEventListener("pointermove", this.move);
		this.canvas.addEventListener("pointerup", this.up);
		this.canvas.addEventListener("pointercancel", this.up);
		view.dom.appendChild(this.canvas);
		view.scrollDOM.addEventListener("scroll", this.redraw, { passive: true });
		this.redraw();
	}

	update(update: ViewUpdate): void {
		if (update.docChanged || update.viewportChanged || update.geometryChanged || update.transactions.some((t) => t.reconfigured)) {
			this.redraw();
		}
	}

	destroy(): void {
		this.view.scrollDOM.removeEventListener("scroll", this.redraw);
		this.canvas.remove();
	}

	private measure() {
		const { view } = this;
		const height = view.scrollDOM.clientHeight;
		const block = view.lineBlockAtHeight(Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top));
		return {
			height,
			top: view.state.doc.lineAt(block.from).number,
			visible: Math.max(1, Math.floor(height / (view.defaultLineHeight || 16))),
		};
	}

	private draw({ height, top, visible }: { height: number; top: number; visible: number }): void {
		const { doc } = this.view.state;
		this.window = minimapWindow(doc.lines, height, top, visible);
		const context = this.canvas.getContext("2d");
		if (context === null) return;
		const scale = globalThis.devicePixelRatio || 1;
		this.canvas.width = MINIMAP_WIDTH * scale;
		this.canvas.height = Math.max(1, height) * scale;
		this.canvas.style.height = `${height}px`;
		context.setTransform(scale, 0, 0, scale, 0, 0);
		const colours = COLOURS[this.view.state.facet(EditorView.darkTheme) ? "dark" : "light"];
		for (let i = 0; i < this.window.count; i++) {
			for (const run of minimapRuns(doc.line(this.window.first + i).text)) {
				context.fillStyle = colours[run.kind];
				context.fillRect(run.column * COLUMN, i * ROW, run.length * COLUMN, ROW - 0.5);
			}
		}
		context.fillStyle = colours.slider;
		context.fillRect(0, this.window.sliderTop, MINIMAP_WIDTH, this.window.sliderHeight);
	}

	private y(event: PointerEvent): number {
		return event.clientY - this.canvas.getBoundingClientRect().top;
	}

	private readonly down = (event: PointerEvent): void => {
		if (event.button !== 0) return;
		event.preventDefault();
		const y = this.y(event);
		const { first, count, sliderTop, sliderHeight } = this.window;
		if (y >= sliderTop && y <= sliderTop + sliderHeight) {
			this.grab = y - sliderTop;
		} else {
			const line = Math.max(1, Math.min(this.view.state.doc.lines, first + Math.min(count - 1, Math.floor(y / ROW))));
			const block = this.view.lineBlockAt(this.view.state.doc.line(line).from);
			this.view.scrollDOM.scrollTop = Math.max(0, block.top - this.view.scrollDOM.clientHeight / 2);
			this.grab = sliderHeight / 2;
		}
		this.canvas.setPointerCapture(event.pointerId);
	};

	private readonly move = (event: PointerEvent): void => {
		if (this.grab === null) return;
		const track = this.window.count * ROW - this.window.sliderHeight;
		if (track <= 0) return;
		const ratio = Math.min(1, Math.max(0, (this.y(event) - this.grab) / track));
		const scroller = this.view.scrollDOM;
		scroller.scrollTop = ratio * (scroller.scrollHeight - scroller.clientHeight);
	};

	private readonly up = (): void => {
		this.grab = null;
	};
}

const theme = EditorView.baseTheme({
	"&.cm-has-minimap .cm-scroller": { marginRight: `${MINIMAP_WIDTH}px` },
	"& canvas.cm-minimap": {
		position: "absolute",
		top: "0",
		right: "0",
		width: `${MINIMAP_WIDTH}px`,
		cursor: "pointer",
		touchAction: "none",
	},
});

export function gcodeMinimap(): Extension {
	return [ViewPlugin.fromClass(Minimap), EditorView.editorAttributes.of({ class: "cm-has-minimap" }), theme];
}
