/**
 * Bracket colouring by nesting depth, plus the matching-bracket highlight - Monaco's `bracketPairColorization`.
 *
 * Nesting never crosses a line in RRF, so each visible line is coloured on its own and the cost does not grow with the
 * file. Brackets inside `"strings"` and comments are left alone.
 */

import { bracketMatching } from "@codemirror/language";
import { type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/** Longer lines are not hand-written code and are left uncoloured. */
const MAX_LINE = 2000;
const DEPTHS = 3;

export interface BracketMark {
	/** Offset into the line. */
	at: number;
	/** 0, 1, 2, then round again; `-1` for a bracket with no partner. */
	depth: number;
}

export function bracketMarks(line: string, cncComments = false): ReadonlyArray<BracketMark> {
	const marks: Array<BracketMark> = [];
	const open: Array<{ ch: string; index: number }> = [];
	let inString = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!;
		if (inString) {
			if (ch === "\"") inString = false;
		} else if (ch === "\"") {
			inString = true;
		} else if (ch === ";") {
			break;
		} else if (cncComments && ch === "(" && open.length === 0) {
			const end = line.indexOf(")", i);
			if (end === -1) break;
			i = end;
		} else if (ch === "(" || ch === "[" || ch === "{") {
			open.push({ ch, index: marks.length });
			marks.push({ at: i, depth: (open.length - 1) % DEPTHS });
		} else if (ch === ")" || ch === "]" || ch === "}") {
			const top = open[open.length - 1];
			const matches = top !== undefined && top.ch === (ch === ")" ? "(" : ch === "]" ? "[" : "{");
			if (matches) {
				open.pop();
				marks.push({ at: i, depth: open.length % DEPTHS });
			} else {
				marks.push({ at: i, depth: -1 });
			}
		}
	}
	for (const unclosed of open) marks[unclosed.index]!.depth = -1;
	return marks;
}

const decorations = [0, 1, 2].map((depth) => Decoration.mark({ class: `cm-bracket cm-bracket-${depth}` }));
const unmatched = Decoration.mark({ class: "cm-bracket cm-bracket-unmatched" });

function build(view: EditorView, cncComments: () => boolean): DecorationSet {
	const ranges: Array<Range<Decoration>> = [];
	const cnc = cncComments();
	let done = 0;
	for (const { from, to } of view.visibleRanges) {
		for (let pos = from; pos <= to;) {
			const line = view.state.doc.lineAt(pos);
			if (line.number > done && line.length <= MAX_LINE) {
				for (const mark of bracketMarks(line.text, cnc)) {
					const decoration = mark.depth < 0 ? unmatched : decorations[mark.depth]!;
					ranges.push(decoration.range(line.from + mark.at, line.from + mark.at + 1));
				}
			}
			done = line.number;
			pos = line.to + 1;
		}
	}
	return Decoration.set(ranges, true);
}

// The syntax highlighter's own span sits inside ours, so the colour has to reach it too.
const colour = (value: string) => ({ color: value, "& *": { color: value } });

const theme = EditorView.baseTheme({
	"&light .cm-bracket-0": colour("#0431fa"),
	"&light .cm-bracket-1": colour("#319331"),
	"&light .cm-bracket-2": colour("#7b3814"),
	"&dark .cm-bracket-0": colour("#ffd700"),
	"&dark .cm-bracket-1": colour("#da70d6"),
	"&dark .cm-bracket-2": colour("#179fff"),
	".cm-bracket-unmatched": colour("#e51400"),
});

export function gcodeBracketColors(options: { cncComments?: () => boolean } = {}): Extension {
	const cncComments = options.cncComments ?? (() => false);
	const plugin = ViewPlugin.fromClass(class {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = build(view, cncComments);
		}
		update(update: ViewUpdate): void {
			if (update.docChanged || update.viewportChanged) this.decorations = build(update.view, cncComments);
		}
	}, { decorations: (v) => v.decorations });
	return [plugin, bracketMatching(), theme];
}
