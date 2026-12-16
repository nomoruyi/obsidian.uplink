import { headingLevel } from "../core";
import { InScope, keyOfLine, ListKind, renderLine, SyncItem } from "./items";

export interface MergeOptions {
	now: number;
	staleDays: number;
	/** Lines to put under a newly inserted item, by key (carry-over from the previous note). */
	carry?: Map<string, string[]>;
	/** Only lines whose link is in scope are the plugin's. Default: every ticket / pull request link. */
	inScope?: InScope;
}

const TOP_ITEM = /^(?:[-*+]|\d+\.)(?:\s|$)/;
const EMPTY_ITEM = /^[-*+]\s*(?:\[.\])?\s*$/;
/** A horizontal rule: ---, ***, ___, also spaced out. */
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const OPEN_CHILD = /^\s+[-*+]\s+\[ \]\s/;

const isBlank = (line: string) => line.trim() === "";
const indentOf = (line: string) => /^\s*/.exec(line)![0].length;
const concat = (parts: string[][]) => ([] as string[]).concat(...parts);

interface Parsed {
	/** Lines above the first list item. */
	preamble: string[];
	/** A top-level list item with everything up to the next one. */
	blocks: string[][];
	/** Blank lines at the end of the list, and everything from the first sub-heading or horizontal rule on. */
	tail: string[];
}

function parse(body: string[]): Parsed {
	// The list ends at a sub-heading or a horizontal rule; what is below is not the list's.
	const stop = body.findIndex((line) => headingLevel(line) !== null || RULE.test(line));
	let end = stop < 0 ? body.length : stop;
	while (end > 0 && isBlank(body[end - 1])) end--;
	const preamble: string[] = [];
	const blocks: string[][] = [];
	for (const line of body.slice(0, end)) {
		if (TOP_ITEM.test(line)) blocks.push([line]);
		else if (blocks.length > 0) blocks[blocks.length - 1].push(line);
		else preamble.push(line);
	}
	for (const block of blocks) {
		while (block.length > 1 && isBlank(block[block.length - 1])) block.pop();
	}
	return { preamble, blocks, tail: body.slice(end) };
}

/** Keys of the list's managed top-level lines, in order, each once. */
export function knownKeys(body: string[], kind: ListKind, inScope?: InScope): string[] {
	const keys = new Set<string>();
	for (const block of parse(body).blocks) {
		const key = keyOfLine(block[0], kind, inScope);
		if (key !== null) keys.add(key);
	}
	return Array.from(keys);
}

/**
 * The section body after a refresh. Lines of returned items are rewritten and
 * sorted, listed items without a line are inserted, everything else stays:
 * children, the user's own lines, lines whose item was not returned.
 */
export function mergeSection(
	body: string[],
	items: SyncItem[],
	kind: ListKind,
	opts: MergeOptions,
): string[] {
	const { preamble, blocks, tail } = parse(body);
	const byKey = new Map(items.map((i): [string, SyncItem] => [i.key, i]));
	const render = (item: SyncItem) => renderLine(item, opts.now, opts.staleDays);

	const seen = new Set<string>();
	const managed: { item: SyncItem; lines: string[]; isNew: boolean; seq: number }[] = [];
	const unmanaged: string[][] = [];

	blocks.forEach((block, index) => {
		const key = keyOfLine(block[0], kind, opts.inScope);
		// Only the first line with a key is the item's line; a duplicate is left alone.
		const item = key !== null && !seen.has(key) ? byKey.get(key) : undefined;
		if (key !== null) seen.add(key);
		if (item) {
			managed.push({ item, lines: [render(item), ...block.slice(1)], isNew: false, seq: index });
		} else if (!(block.length === 1 && EMPTY_ITEM.test(block[0]))) {
			unmanaged.push(block);
		}
	});

	for (const item of items) {
		if (!item.listed || seen.has(item.key)) continue;
		seen.add(item.key);
		managed.push({
			item,
			lines: [render(item), ...(opts.carry?.get(item.key) ?? [])],
			isNew: true,
			seq: Number(/(\d+)$/.exec(item.key)?.[1] ?? 0),
		});
	}

	// Pipeline order; within a rank the lines already there keep their order,
	// new ones follow, lowest number first.
	managed.sort(
		(a, b) =>
			a.item.rank - b.item.rank ||
			Number(a.isNew) - Number(b.isNew) ||
			a.seq - b.seq,
	);

	return [...preamble, ...concat(managed.map((m) => m.lines)), ...concat(unmanaged), ...tail];
}

/**
 * What a new note takes over from this (previous) note's list: per item, its
 * unticked checkbox children with everything nested under them.
 */
export function extractCarry(
	body: string[],
	kind: ListKind,
	inScope?: InScope,
): Map<string, string[]> {
	const carry = new Map<string, string[]>();
	for (const block of parse(body).blocks) {
		const key = keyOfLine(block[0], kind, inScope);
		if (key === null || carry.has(key)) continue;
		const children = block.slice(1).filter((line) => !isBlank(line));
		if (children.length === 0) continue;
		const direct = Math.min(...children.map(indentOf));
		const kept: string[] = [];
		let keep = false;
		for (const line of children) {
			if (indentOf(line) === direct) keep = OPEN_CHILD.test(line);
			if (keep) kept.push(line);
		}
		if (kept.length > 0) carry.set(key, kept);
	}
	return carry;
}
