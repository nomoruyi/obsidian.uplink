export type ListKind = "tickets" | "prs";
export type Ci = "success" | "failure" | "pending";

/** One ticket or pull request, as the fetchers return it and the merge renders it. */
export interface SyncItem {
	/** "ticket:101" | "pr:acme/shop#38" (owner/repo lower case). */
	key: string;
	/** Without "#": "implementation", "test", "merged" ... */
	tag: string;
	/** Sort position: board column index, or index in PR_TAGS. */
	rank: number;
	/** Checkbox: finished upstream. */
	done: boolean;
	/** true: belongs in the list now, insert if absent. false: only update an existing line. */
	listed: boolean;
	/** Link text: "US 101" | "PR 38". */
	label: string;
	url: string;
	title: string;
	/** Only on pull requests by someone else. */
	author?: string;
	ci?: Ci;
	/** Epoch ms of the last upstream update. */
	updated: number;
}

/** Pull request tags in pipeline order. */
export const PR_TAGS = ["test", "review", "waiting", "reviewed", "merged", "closed"] as const;

const DAY = 86_400_000;
const CI_ICON: Record<Ci, string> = { success: "✅", failure: "❌", pending: "⏳" };

/** Board column or state name as an Obsidian tag: "Sprint Bugs" -> "sprint-bugs". */
export function slug(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/[^\p{L}\p{N}_/-]+/gu, "-")
		.replace(/^-+|-+$/g, "");
}

/** Title as plain text: nothing in it may turn into a tag, link, comment or HTML. */
export function escapeTitle(title: string): string {
	return title
		.replace(/\s+/g, " ")
		.trim()
		.replace(/#(?=[\p{L}_/-]|\d+[\p{L}_/-])/gu, "\\#")
		.replace(/\[\[/g, "\\[[")
		.replace(/%%/g, "\\%\\%")
		.replace(/</g, "\\<");
}

export function renderLine(item: SyncItem, now: number, staleDays: number): string {
	let line = `- [${item.done ? "x" : " "}] #${item.tag} [${item.label}](${item.url}) · ${escapeTitle(item.title)}`;
	if (item.author) line += ` · ${item.author}`;
	if (!item.done) {
		if (item.ci) line += ` ${CI_ICON[item.ci]}`;
		const age = now - item.updated;
		if (staleDays > 0 && age > staleDays * DAY) line += ` · ${Math.floor(age / DAY)}d`;
	}
	return line;
}

const FIRST_LINK = /\[[^\]]*\]\(([^)\s]+)\)/;
const TICKET_URL = /\/_workitems\/edit\/(\d+)/;
const PR_URL = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/i;

/** Whether a link belongs to what the plugin syncs; a line with any other link is the user's. */
export type InScope = (url: string) => boolean;

/** Work items of this organisation; their ids are unique across its projects. */
export function ticketScope(orgUrl: string): InScope {
	const base = orgUrl.trim().replace(/\/+$/, "").toLowerCase() + "/";
	return (url) => url.toLowerCase().startsWith(base);
}

/** Pull requests of these repositories ("owner/name"). */
export function prScope(repos: string[]): InScope {
	const bases = repos.map((repo) => `https://github.com/${repo.trim().toLowerCase()}/pull/`);
	return (url) => bases.some((base) => url.toLowerCase().startsWith(base));
}

/** Identity of a list line: the item its first link points to, or null. */
export function keyOfLine(line: string, kind: ListKind, inScope?: InScope): string | null {
	const url = FIRST_LINK.exec(line)?.[1];
	if (!url || (inScope && !inScope(url))) return null;
	if (kind === "tickets") {
		const m = TICKET_URL.exec(url);
		return m ? `ticket:${m[1]}` : null;
	}
	const m = PR_URL.exec(url);
	return m ? `pr:${m[1].toLowerCase()}/${m[2].toLowerCase()}#${m[3]}` : null;
}
