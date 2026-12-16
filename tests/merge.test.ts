import { describe, it, expect } from "vitest";
import { PR_TAGS, prScope, renderLine, SyncItem } from "../src/sync/items";
import { extractCarry, knownKeys, mergeSection } from "../src/sync/merge";

const NOW = Date.UTC(2026, 11, 16);
const opts = { now: NOW, staleDays: 7 };

const t = (id: number, tag: string, rank: number, extra: Partial<SyncItem> = {}): SyncItem => ({
	key: `ticket:${id}`,
	tag,
	rank,
	done: false,
	listed: true,
	label: `US ${id}`,
	url: `https://dev.azure.com/acme/Shop/_workitems/edit/${id}`,
	title: `Ticket ${id}`,
	updated: NOW,
	...extra,
});

const p = (n: number, tag: (typeof PR_TAGS)[number], extra: Partial<SyncItem> = {}): SyncItem => ({
	key: `pr:acme/shop#${n}`,
	tag,
	rank: PR_TAGS.indexOf(tag),
	done: false,
	listed: true,
	label: `PR ${n}`,
	url: `https://github.com/acme/shop/pull/${n}`,
	title: `Pull request ${n}`,
	updated: NOW,
	...extra,
});

const L = (item: SyncItem) => renderLine(item, NOW, 7);

describe("mergeSection", () => {
	it("fills an empty section and keeps the blank line before the next heading", () => {
		const a = t(104, "planned", 3);
		const b = t(101, "implementation", 5);
		expect(mergeSection([""], [b, a], "tickets", opts)).toEqual([L(a), L(b), ""]);
		expect(mergeSection([], [a], "tickets", opts)).toEqual([L(a)]);
	});

	it("removes the empty placeholder of the old template, keeps real unmanaged lines below", () => {
		const a = t(104, "planned", 3);
		expect(
			mergeSection(["- [ ] ", "- [ ] call the dentist", ""], [a], "tickets", opts),
		).toEqual([L(a), "- [ ] call the dentist", ""]);
	});

	it("rewrites a managed line and keeps everything under it byte for byte", () => {
		const before = t(101, "planned", 3);
		const after = t(101, "implementation", 5, { title: "New title" });
		const kids = ["\t- [x] done thing", "\t- [ ] open thing", "\t\t- nested   note  "];
		expect(mergeSection([L(before), ...kids], [after], "tickets", opts)).toEqual([L(after), ...kids]);
	});

	it("ticks a finished item, unticks it again when it comes back", () => {
		const open = t(101, "implementation", 5);
		const done = t(101, "review", 6, { done: true, listed: false });
		expect(mergeSection([L(open)], [done], "tickets", opts)).toEqual([L(done)]);
		expect(mergeSection([L(done)], [open], "tickets", opts)).toEqual([L(open)]);
	});

	it("never inserts an item that is not listed", () => {
		const done = t(101, "review", 6, { done: true, listed: false });
		expect(mergeSection([""], [done], "tickets", opts)).toEqual([""]);
	});

	it("leaves a line alone when its item was not returned", () => {
		const gone = L(t(77, "implementation", 5));
		expect(mergeSection([gone, "\t- [ ] note"], [], "tickets", opts)).toEqual([gone, "\t- [ ] note"]);
	});

	it("sorts by rank, keeps the current order within a rank, appends new ones by number", () => {
		const i9 = t(9, "implementation", 5);
		const i3 = t(3, "implementation", 5);
		const i5 = t(5, "implementation", 5);
		const i1 = t(1, "implementation", 5);
		const p7 = t(7, "planned", 3);
		const r2 = t(2, "review", 6, { done: true, listed: false });
		expect(
			mergeSection([L(r2), L(i9), L(i3)], [i5, r2, i1, i9, p7, i3], "tickets", opts),
		).toEqual([L(p7), L(i9), L(i3), L(i1), L(i5), L(r2)]);
	});

	it("moves a block with its children when the rank changes", () => {
		const a = t(1, "planned", 3);
		const b = t(2, "planned", 3);
		const a2 = t(1, "implementation", 5);
		expect(mergeSection([L(a), "\t- [ ] child", L(b)], [a2, b], "tickets", opts)).toEqual([
			L(b),
			L(a2),
			"\t- [ ] child",
		]);
	});

	it("updates the first of two lines with the same key and leaves the second alone", () => {
		const old = t(101, "planned", 3);
		const now = t(101, "implementation", 5);
		expect(mergeSection([L(old), L(old)], [now], "tickets", opts)).toEqual([L(now), L(old)]);
	});

	it("keeps a preamble above the list and drops blank lines between blocks", () => {
		const a = t(1, "planned", 3);
		const b = t(2, "planned", 3);
		expect(
			mergeSection(["Some text.", "", L(a), "", L(b), "", ""], [a, b], "tickets", opts),
		).toEqual(["Some text.", "", L(a), L(b), "", ""]);
	});

	it("returns an identical body when nothing changed", () => {
		const a = t(1, "planned", 3);
		const body = [L(a), "\t- [ ] child", "- [ ] own line", ""];
		expect(mergeSection(body, [a], "tickets", opts)).toEqual(body);
	});

	it("ignores keys of the other kind", () => {
		const prLine = L(p(38, "test"));
		const a = t(1, "planned", 3);
		expect(mergeSection([prLine], [a], "tickets", opts)).toEqual([L(a), prLine]);
	});

	it("leaves a line of the user alone whose link is outside the scope", () => {
		const own = "- [ ] look at [how they did it](https://github.com/other/lib/pull/12) for our cache";
		const foreign = p(12, "merged", { key: "pr:other/lib#12", done: true, listed: false });
		const inScope = prScope(["acme/shop"]);
		expect(knownKeys([own], "prs", inScope)).toEqual([]);
		expect(mergeSection([own], [foreign], "prs", { ...opts, inScope })).toEqual([own]);
	});

	it("ends the list at the first sub-heading and leaves everything from there untouched", () => {
		const a = t(1, "implementation", 5);
		const b = t(2, "implementation", 5);
		const c = t(3, "planned", 3);
		const aDone = t(1, "review", 6, { done: true, listed: false });
		const below = L(t(9, "planned", 3));
		const rest = ["", "##### Notes", "- my own note", below, "some text", ""];
		expect(mergeSection([L(a), L(b), ...rest], [aDone, b, c], "tickets", opts)).toEqual([
			L(c),
			L(b),
			L(aDone),
			...rest,
		]);
		expect(knownKeys([L(a), ...rest], "tickets")).toEqual(["ticket:1"]);
	});

	it("ends the list at a horizontal rule: the list is filled above it", () => {
		const a = t(1, "planned", 3);
		// the weekly template: heading, blank line, rule, next heading
		expect(mergeSection(["", "---"], [a], "tickets", opts)).toEqual([L(a), "", "---"]);
		expect(mergeSection(["- [ ] ", "", "***"], [a], "tickets", opts)).toEqual([L(a), "", "***"]);
		expect(mergeSection([L(a), "\t- [ ] child", "", "- - -", "- below"], [a], "tickets", opts)).toEqual([
			L(a),
			"\t- [ ] child",
			"",
			"- - -",
			"- below",
		]);
	});

	it("puts carried lines under a new block only", () => {
		const a = t(1, "planned", 3);
		const b = t(2, "planned", 3);
		const carry = new Map([
			["ticket:1", ["\t- [ ] old a"]],
			["ticket:2", ["\t- [ ] old b"]],
		]);
		expect(mergeSection([L(a)], [a, b], "tickets", { ...opts, carry })).toEqual([
			L(a),
			L(b),
			"\t- [ ] old b",
		]);
	});

	it("orders pull requests by their pipeline", () => {
		const items = [p(5, "merged", { done: true, listed: false }), p(4, "waiting"), p(3, "review"), p(2, "test")];
		const body = [L(p(5, "waiting"))];
		expect(mergeSection(body, items, "prs", opts)).toEqual([L(items[3]), L(items[2]), L(items[1]), L(items[0])]);
	});
});

describe("knownKeys", () => {
	it("lists managed top-level keys once, in order", () => {
		const a = L(t(1, "planned", 3));
		const b = L(t(2, "planned", 3));
		expect(
			knownKeys(
				[a, "\t- [ ] [x](https://dev.azure.com/acme/Shop/_workitems/edit/9)", b, a, "- [ ] own"],
				"tickets",
			),
		).toEqual(["ticket:1", "ticket:2"]);
	});
});

describe("extractCarry", () => {
	it("takes unticked checkbox children with what is nested under them, nothing else", () => {
		const body = [
			L(t(1, "implementation", 5)),
			"\t- [x] finished",
			"\t\t- [ ] nested under finished",
			"\t- [ ] open",
			"\t\t- detail of open",
			"\t- plain bullet",
			"",
			"\t- [ ] second open",
			L(t(2, "planned", 3)),
			"- [ ] own line",
			"\t- [ ] not carried, parent is unmanaged",
		];
		expect(extractCarry(body, "tickets")).toEqual(
			new Map([["ticket:1", ["\t- [ ] open", "\t\t- detail of open", "\t- [ ] second open"]]]),
		);
	});
});
