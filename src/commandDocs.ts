/**
 * What `dwc-gcode-core`'s dictionary says about the command and parameter at a position on a line. Shared by completion,
 * hover (`hoverDocs.ts`) and the parameter hints (`parameterHints.ts`), so all three agree on what a letter means.
 */

import { compareFirmwareVersions, lexLine, parseFirmwareVersion, type LexedCommand } from "dwc-gcode-core";
import { commandSpec } from "dwc-gcode-core/dictionary/commands";
import type { CommandSpec, ParamSpec } from "dwc-gcode-core/dictionary/schema";

/** Whether something dated `since`/`until` (first and last release that has it) exists on `version`. */
export function onFirmware(item: { since?: string; until?: string }, version: string | undefined): boolean {
	if (version === undefined || parseFirmwareVersion(version) === null) return true;
	if (item.since !== undefined && compareFirmwareVersions(version, item.since) < 0) return false;
	return item.until === undefined || compareFirmwareVersions(version, item.until) <= 0;
}

/** Letters that name an axis, for a command whose `axisParameters` covers them without listing each. */
const AXIS_LETTERS = "XYZUVWABCD";

export interface CommandAt {
	cmd: LexedCommand;
	spec: CommandSpec;
}

/** The known command whose code or parameters contain `pos` (an offset into `lineText`), if any. */
export function knownCommandAt(lineText: string, pos: number): CommandAt | null {
	const cmd = lexLine(lineText).commands.find((c) => pos >= c.start && pos <= c.end);
	if (cmd === undefined) return null;
	const spec = commandSpec(cmd.code);
	return spec === null ? null : { cmd, spec };
}

/** The parameters this line's command takes on `version`, including those its selector value brings (`M669 K6`). */
export function paramSpecs({ cmd, spec }: CommandAt, lineText: string, version: string | undefined): ReadonlyArray<ParamSpec> {
	let parameters = spec.parameters;
	const variants = spec.selectorVariants;
	if (variants !== undefined) {
		const selector = cmd.params.find((p) => p.letter.toUpperCase() === variants.selector);
		if (selector !== undefined) {
			const value = lineText.slice(selector.valueStart, selector.end).trim().replace(/^"|"$/g, "");
			const reduced = value.toLowerCase().replace(/[-_]/g, "");
			const variant = variants.variants.find((v) => v.values.some((x) => value !== "" && Number(x) === Number(value))
				|| (v.names ?? []).some((n) => n.toLowerCase().replace(/[-_]/g, "") === reduced));
			if (variant !== undefined) {
				const own = new Set(variant.parameters.map((p) => p.letter));
				parameters = [...variant.parameters, ...spec.parameters.filter((p) => !own.has(p.letter))];
			}
		}
	}
	return parameters.filter((p) => onFirmware(p, version));
}

export interface ParamDoc {
	letter: string;
	description: string;
	/** `"0–5"`, when the dictionary bounds the value. */
	range?: string;
	values: ReadonlyArray<{ value: string; description: string }>;
}

/** What `letter` means on this command, or `null` when the dictionary does not say. */
export function paramDoc(found: CommandAt, lineText: string, letter: string, version: string | undefined): ParamDoc | null {
	const upper = letter.toUpperCase();
	const p = paramSpecs(found, lineText, version).find((x) => x.letter.toUpperCase() === upper);
	if (p !== undefined) {
		return {
			letter: p.letter,
			description: p.description,
			...(p.range === undefined ? {} : { range: `${p.range.min ?? "−∞"}–${p.range.max ?? "∞"}` }),
			values: p.values ?? [],
		};
	}
	const axis = found.spec.axisParameters;
	if (axis !== undefined && AXIS_LETTERS.includes(upper)) return { letter: upper, description: axis.description, values: [] };
	return null;
}
