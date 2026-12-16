import { describe, it, expect } from "vitest";
import { AUTO_INTERVAL, autoRefreshDue, previousName, splitList } from "../src/sync/notes";

describe("previousName", () => {
	const times: Record<string, number> = { W49: 49, W50: 50, W51: 51, W52: 52 };
	const parse = (name: string) => times[name] ?? null;

	it("picks the latest note before the current one", () => {
		expect(previousName(["W52", "Notes", "W49", "W51", "W50"], "W51", parse)).toBe("W50");
	});

	it("is null for the oldest note and for a name that does not parse", () => {
		expect(previousName(["W49", "W50"], "W49", parse)).toBeNull();
		expect(previousName(["W49", "W50"], "Notes", parse)).toBeNull();
	});
});

describe("splitList", () => {
	it("splits on commas and line breaks, trims, drops empties", () => {
		expect(splitList(" User Story, Bug ,\nRefactoring\n\n,")).toEqual(["User Story", "Bug", "Refactoring"]);
		expect(splitList("")).toEqual([]);
	});
});

describe("autoRefreshDue", () => {
	const base = { enabled: true, format: "[W]ww - gggg", noteName: "W51 - 2026", todayName: "W51 - 2026", last: undefined, now: 1_000_000_000 };

	it("is due for the current note that was not refreshed yet", () => {
		expect(autoRefreshDue(base)).toBe(true);
	});

	it("waits for the interval after a refresh", () => {
		expect(autoRefreshDue({ ...base, last: base.now - AUTO_INTERVAL + 1 })).toBe(false);
		expect(autoRefreshDue({ ...base, last: base.now - AUTO_INTERVAL })).toBe(true);
	});

	it("is never due for another note, when switched off, or without a name format", () => {
		expect(autoRefreshDue({ ...base, noteName: "W50 - 2026" })).toBe(false);
		expect(autoRefreshDue({ ...base, enabled: false })).toBe(false);
		expect(autoRefreshDue({ ...base, format: "", noteName: "x", todayName: "x" })).toBe(false);
	});
});
