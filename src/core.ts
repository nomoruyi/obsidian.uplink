const HEADING_RE = /^(#{1,6})\s/;
const CHECKBOX_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)[^ \]](\])/;

export interface SectionRange {
	/** 0-based index of the heading line. */
	heading: number;
	/** 0-based index of the first body line (inclusive). */
	start: number;
	/** 0-based index one past the last body line (exclusive). */
	end: number;
}

export function headingLevel(line: string): number | null {
	const m = HEADING_RE.exec(line);
	return m ? m[1].length : null;
}

export function markerRegex(token: string): RegExp {
	const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`%%\\s*${escaped}\\s*%%`);
}

export function isMarkedHeading(line: string, token: string): boolean {
	return headingLevel(line) !== null && markerRegex(token).test(line);
}

export function resolveRange(lines: string[], headingIdx: number): SectionRange {
	const level = headingLevel(lines[headingIdx]);
	if (level === null) {
		throw new Error(`Line ${headingIdx} is not a heading`);
	}
	let end = lines.length;
	for (let i = headingIdx + 1; i < lines.length; i++) {
		const l = headingLevel(lines[i]);
		if (l !== null && l <= level) {
			end = i;
			break;
		}
	}
	return { heading: headingIdx, start: headingIdx + 1, end };
}

export function resetCheckboxLine(line: string): string {
	return line.replace(CHECKBOX_RE, "$1 $2");
}

export function resetCheckboxes(lines: string[], range: SectionRange): string[] {
	const out = lines.slice();
	for (let i = range.start; i < range.end; i++) {
		out[i] = resetCheckboxLine(out[i]);
	}
	return out;
}

export function addMarker(line: string, token: string): string {
	if (headingLevel(line) === null || isMarkedHeading(line, token)) {
		return line;
	}
	return `${line.replace(/\s+$/, "")} %%${token}%%`;
}

export function removeMarker(line: string, token: string): string {
	const pattern = new RegExp(`\\s*${markerRegex(token).source}`);
	return line.replace(pattern, "").replace(/\s+$/, "");
}

export function relocateHeading(
	lines: string[],
	hint: number,
	token: string,
): number | null {
	if (hint >= 0 && hint < lines.length && isMarkedHeading(lines[hint], token)) {
		return hint;
	}
	let best: number | null = null;
	let bestDist = Infinity;
	for (let i = 0; i < lines.length; i++) {
		if (isMarkedHeading(lines[i], token)) {
			const dist = Math.abs(i - hint);
			if (dist < bestDist) {
				bestDist = dist;
				best = i;
			}
		}
	}
	return best;
}

export type MarkerKind = "reset" | "tickets" | "prs" | "sync";

/** Fixed marker tokens of the two synced lists. */
export const SYNC_TOKENS = { tickets: "tickets", prs: "prs" } as const;

/** Marker of a heading whose button refreshes every synced list in its section. */
export const SYNC_ALL_TOKEN = "sync";

export function headingMarker(
	line: string,
	resetToken: string,
): { kind: MarkerKind; token: string } | null {
	const candidates: [MarkerKind, string][] = [
		["tickets", SYNC_TOKENS.tickets],
		["prs", SYNC_TOKENS.prs],
		["sync", SYNC_ALL_TOKEN],
		["reset", resetToken],
	];
	for (const [kind, token] of candidates) {
		if (isMarkedHeading(line, token)) return { kind, token };
	}
	return null;
}

export interface LineChange {
	from: { line: number; ch: number };
	to: { line: number; ch: number };
	text: string;
}

/**
 * Editor changes that turn the section body into `newBody`. Same length:
 * only the differing lines (keeps the cursor where it is). Different length:
 * one change from the end of the heading line to the end of the body.
 */
export function sectionChanges(
	lines: string[],
	range: SectionRange,
	newBody: string[],
): LineChange[] {
	const body = lines.slice(range.start, range.end);
	if (body.length === newBody.length) {
		const changes: LineChange[] = [];
		for (let i = 0; i < body.length; i++) {
			if (body[i] !== newBody[i]) {
				const line = range.start + i;
				changes.push({
					from: { line, ch: 0 },
					to: { line, ch: body[i].length },
					text: newBody[i],
				});
			}
		}
		return changes;
	}
	// Lines were added or removed: replace only what lies between the first and
	// the last difference, so a cursor elsewhere in the section stays where it is.
	// ponytail: one change for that span; a line diff if cursors inside it matter.
	const shorter = Math.min(body.length, newBody.length);
	let same = 0;
	while (same < shorter && body[same] === newBody[same]) same++;
	let tail = 0;
	while (
		tail < shorter - same &&
		body[body.length - 1 - tail] === newBody[newBody.length - 1 - tail]
	) {
		tail++;
	}
	// Anchored at the end of the line above (the heading when the section has no
	// body), so inserting and removing whole lines is the same kind of change.
	const anchor = range.start + same - 1;
	const last = range.end - tail - 1;
	return [
		{
			from: { line: anchor, ch: lines[anchor].length },
			to: { line: last, ch: lines[last].length },
			text: newBody
				.slice(same, newBody.length - tail)
				.map((l) => "\n" + l)
				.join(""),
		},
	];
}
