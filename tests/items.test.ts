import { describe, it, expect } from "vitest";
import {
	escapeTitle,
	keyOfLine,
	prScope,
	renderLine,
	slug,
	SyncItem,
	ticketScope,
} from "../src/sync/items";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 16);

const ticket: SyncItem = {
	key: "ticket:101",
	tag: "implementation",
	rank: 5,
	done: false,
	listed: true,
	label: "US 101",
	url: "https://dev.azure.com/acme/Shop/_workitems/edit/101",
	title: "Cart – remember the filter",
	updated: NOW,
};

const pr: SyncItem = {
	key: "pr:acme/shop#38",
	tag: "test",
	rank: 0,
	done: false,
	listed: true,
	label: "PR 38",
	url: "https://github.com/acme/shop/pull/38",
	title: "feat(cart): remember the filter",
	updated: NOW,
};

describe("slug", () => {
	it("lower-cases and joins words with a dash", () => {
		expect(slug("Sprint Bugs")).toBe("sprint-bugs");
		expect(slug("Implementation")).toBe("implementation");
		expect(slug(" Ready for Dev ")).toBe("ready-for-dev");
	});
});

describe("escapeTitle", () => {
	it("escapes what Obsidian would interpret", () => {
		expect(escapeTitle("Fix #login bug")).toBe("Fix \\#login bug");
		expect(escapeTitle("use [[wiki]] link")).toBe("use \\[[wiki]] link");
		expect(escapeTitle("100%% done")).toBe("100\\%\\% done");
		expect(escapeTitle("a <b> c")).toBe("a \\<b> c");
	});

	it("leaves numbers after # and AB#id alone, and flattens whitespace", () => {
		expect(escapeTitle("chore (#123) for AB#101")).toBe("chore (#123) for AB#101");
		expect(escapeTitle("  two\nlines\there ")).toBe("two lines here");
	});
});

describe("renderLine", () => {
	it("renders an open ticket", () => {
		expect(renderLine(ticket, NOW, 7)).toBe(
			"- [ ] #implementation [US 101](https://dev.azure.com/acme/Shop/_workitems/edit/101) · Cart – remember the filter",
		);
	});

	it("adds the stale marker only past the threshold", () => {
		expect(renderLine({ ...ticket, updated: NOW - 7 * DAY }, NOW, 7).endsWith("the filter")).toBe(true);
		expect(renderLine({ ...ticket, updated: NOW - 9 * DAY - 1000 }, NOW, 7).endsWith("the filter · 9d")).toBe(true);
		expect(renderLine({ ...ticket, updated: NOW - 90 * DAY }, NOW, 0).endsWith("the filter")).toBe(true);
	});

	it("renders author, CI and stale marker in that order", () => {
		expect(
			renderLine({ ...pr, tag: "review", author: "octocat", ci: "success", updated: NOW - 10 * DAY - 1 }, NOW, 7),
		).toBe(
			"- [ ] #review [PR 38](https://github.com/acme/shop/pull/38) · feat(cart): remember the filter · octocat ✅ · 10d",
		);
		expect(renderLine({ ...pr, ci: "failure" }, NOW, 7).endsWith("the filter ❌")).toBe(true);
		expect(renderLine({ ...pr, ci: "pending" }, NOW, 7).endsWith("the filter ⏳")).toBe(true);
	});

	it("renders a finished line ticked, without CI and stale marker", () => {
		expect(
			renderLine({ ...pr, tag: "merged", done: true, ci: "success", updated: NOW - 30 * DAY }, NOW, 7),
		).toBe("- [x] #merged [PR 38](https://github.com/acme/shop/pull/38) · feat(cart): remember the filter");
	});
});

describe("keyOfLine", () => {
	it("reads a ticket key from the first link", () => {
		expect(keyOfLine(renderLine(ticket, NOW, 7), "tickets")).toBe("ticket:101");
	});

	it("reads a pull request key, owner and repo lower-cased", () => {
		expect(keyOfLine("- [ ] #test [PR 38](https://github.com/Acme/Shop/pull/38) · x", "prs")).toBe("pr:acme/shop#38");
	});

	it("is null for the other kind, for no link, and when another link comes first", () => {
		expect(keyOfLine(renderLine(ticket, NOW, 7), "prs")).toBeNull();
		expect(keyOfLine("- [ ] call the dentist", "tickets")).toBeNull();
		expect(
			keyOfLine("- [ ] [docs](https://example.com) see https://github.com/acme/shop/pull/38", "prs"),
		).toBeNull();
	});
});

describe("scope", () => {
	const ticket = "- [ ] [US 5](https://dev.azure.com/acme/Shop/_workitems/edit/5) · x";
	const pr = "- [ ] [PR 5](https://github.com/Acme/Shop/pull/5) · x";

	it("keeps a ticket link of the configured organisation, whatever the project", () => {
		const inScope = ticketScope(" https://dev.azure.com/ACME/ ");
		expect(keyOfLine(ticket, "tickets", inScope)).toBe("ticket:5");
		expect(keyOfLine(ticket.replace("/Shop/", "/Other%20Project/"), "tickets", inScope)).toBe("ticket:5");
	});

	it("drops a ticket link of another organisation", () => {
		const inScope = ticketScope("https://dev.azure.com/acme");
		expect(keyOfLine(ticket.replace("/acme/", "/acme-labs/"), "tickets", inScope)).toBeNull();
		expect(keyOfLine(ticket.replace("dev.azure.com", "example.org"), "tickets", inScope)).toBeNull();
	});

	it("keeps a pull request link of a configured repository only", () => {
		const inScope = prScope(["acme/api", " acme/shop "]);
		expect(keyOfLine(pr, "prs", inScope)).toBe("pr:acme/shop#5");
		expect(keyOfLine(pr.replace("/Shop/", "/shop-tools/"), "prs", inScope)).toBeNull();
		expect(keyOfLine(pr.replace("/Acme/", "/other/"), "prs", inScope)).toBeNull();
	});
});
