import { beforeEach, describe, it, expect } from "vitest";
import { App, moment, TFile } from "obsidian";
import { DEFAULT_SETTINGS, UplinkSettings } from "../src/settings";
import { SyncService } from "../src/sync/sync-service";
import { MarkdownView, net, notices } from "./obsidian-stub";

const FORMAT = "[W]ww - gggg";
const settings: UplinkSettings = {
	...DEFAULT_SETTINGS,
	githubRepos: "acme/shop",
	githubSecret: "github",
	noteNameFormat: FORMAT,
};

const PR = {
	number: 38,
	title: "Save cart",
	url: "https://github.com/acme/shop/pull/38",
	isDraft: true,
	state: "OPEN",
	updatedAt: new Date().toISOString(),
	author: { login: "me" },
	repository: { nameWithOwner: "acme/shop" },
	commits: { nodes: [] },
};
const ANSWER = {
	status: 200,
	json: { data: { viewer: { login: "me" }, mine: { nodes: [PR] }, asked: { nodes: [] }, r0: { id: "R" } } },
};
const LINE = "- [ ] #test [PR 38](https://github.com/acme/shop/pull/38) · Save cart";

/** A vault with one note, optionally shown in an editor whose text can differ from the file. */
function setup(disk: string, editorText?: () => string) {
	const file = Object.assign(new TFile(), {
		path: `${moment().format(FORMAT)}.md`,
		basename: moment().format(FORMAT),
	});
	const state = { disk, transactions: [] as unknown[] };
	const view =
		editorText &&
		Object.assign(new MarkdownView(), {
			file,
			getMode: () => "source",
			editor: { getValue: editorText, transaction: (tx: unknown) => state.transactions.push(tx) },
		});
	const app = {
		workspace: { getActiveViewOfType: () => view ?? null },
		vault: {
			read: async () => state.disk,
			cachedRead: async () => state.disk,
			process: async (_file: unknown, fn: (data: string) => string) => (state.disk = fn(state.disk)),
		},
		secretStorage: { getSecret: () => "tok" },
	} as unknown as App;
	return { file: file as unknown as TFile, state, service: new SyncService(app, () => settings) };
}

let requests = 0;
beforeEach(() => {
	requests = 0;
	notices.length = 0;
	net.handler = async () => {
		requests++;
		return ANSWER;
	};
});

describe("SyncService", () => {
	const NOTE = "# Development\n#### PR’s %%prs%%\n\n# Notes";

	it("fills the list of a note that is not open in an editor", async () => {
		const { file, state, service } = setup(NOTE);
		await service.refreshNote(file, true);
		expect(state.disk).toBe(`# Development\n#### PR’s %%prs%%\n${LINE}\n\n# Notes`);
	});

	it("refreshes only the lists inside the section of a %%sync%% heading", async () => {
		const other = "# Elsewhere\n#### PR’s %%prs%%\n";
		const { file, state, service } = setup(`intro\n# Development %%sync%%\n#### PR’s %%prs%%\n\n${other}`);
		// the heading moved down one line since the button was drawn
		expect(await service.refreshNote(file, true, 0)).toBe(true);
		expect(state.disk).toBe(`intro\n# Development %%sync%%\n#### PR’s %%prs%%\n${LINE}\n\n${other}`);
		expect(requests).toBe(1);
	});

	it("says so when a %%sync%% section has no list", async () => {
		const { file, service } = setup("# Development %%sync%%\ntext\n# Elsewhere\n#### PR’s %%prs%%\n");
		await service.refreshNote(file, true, 0);
		expect(requests).toBe(0);
		expect(notices).toEqual(["Uplink: no heading marked %%tickets%% or %%prs%% in this section."]);
	});

	it("reads the file on an automatic refresh: the editor may still show the note opened before", async () => {
		let loaded = false;
		const { file, state, service } = setup(NOTE, () => (loaded ? NOTE : "# Some other note"));
		net.handler = async () => {
			requests++;
			loaded = true; // the editor has the note long before the service answers
			return ANSWER;
		};
		await service.maybeAutoRefresh(file);
		expect(requests).toBe(1);
		expect(state.transactions).toHaveLength(1);
	});

	it("refreshes the current note once, then waits", async () => {
		const { file, service } = setup(NOTE);
		await service.maybeAutoRefresh(file);
		await service.maybeAutoRefresh(file);
		expect(requests).toBe(1);
	});

	it("tries again on the next open when an automatic refresh failed, without a notice", async () => {
		const { file, state, service } = setup(NOTE);
		net.handler = async () => {
			requests++;
			throw new Error("offline");
		};
		await service.maybeAutoRefresh(file);
		await service.maybeAutoRefresh(file);
		expect(requests).toBe(2);
		expect(notices).toEqual([]);
		expect(state.disk).toBe(NOTE);
	});

	it("leaves a line of the user alone that links a pull request of another repository", async () => {
		const own = "- [ ] see [this](https://github.com/other/lib/pull/12) for the cache";
		const { file, state, service } = setup(`#### PR’s %%prs%%\n${own}`);
		let query = "";
		net.handler = async (req) => {
			query = JSON.parse(req.body!).query;
			return ANSWER;
		};
		await service.refreshNote(file, true);
		expect(query).not.toContain("other");
		expect(state.disk).toBe(`#### PR’s %%prs%%\n${LINE}\n${own}`);
	});
});
