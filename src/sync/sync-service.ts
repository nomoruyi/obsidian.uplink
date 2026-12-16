import { App, moment, Notice, requestUrl, RequestUrlResponse, TFile } from "obsidian";
import {
	headingMarker,
	relocateHeading,
	resolveRange,
	SYNC_ALL_TOKEN,
	SYNC_TOKENS,
} from "../core";
import { applyToSection, currentLines } from "../section-edit";
import type { UplinkSettings } from "../settings";
import { fetchTickets } from "./azure";
import { fetchPullRequests } from "./github";
import { Http, SyncError } from "./http";
import { InScope, ListKind, prScope, SyncItem, ticketScope } from "./items";
import { extractCarry, knownKeys, mergeSection } from "./merge";
import { autoRefreshDue, previousName, splitList } from "./notes";

const SERVICE: Record<ListKind, string> = { tickets: "Azure DevOps", prs: "GitHub" };

/** Fetches a list's items and merges them into its marked section. */
export class SyncService {
	private readonly busy = new Set<string>();
	private readonly lastAuto = new Map<string, number>();
	/** Problems already reported for automatic refreshes in this session. */
	private readonly warned = new Set<string>();

	constructor(
		private readonly app: App,
		private readonly settings: () => UplinkSettings,
	) {}

	/** Resolves to false when the list could not be refreshed. */
	async refreshSection(
		file: TFile,
		headingLine: number,
		kind: ListKind,
		manual: boolean,
	): Promise<boolean> {
		const token = this.token(kind);
		if (!token) {
			if (manual) {
				new Notice(`Uplink: no ${SERVICE[kind]} token on this device. Add it in the plugin settings.`);
			}
			return false;
		}
		const job = `${file.path}|${kind}|${headingLine}`;
		if (this.busy.has(job)) return true;
		this.busy.add(job);
		try {
			const settings = this.settings();
			const marker = SYNC_TOKENS[kind];
			const inScope = this.scope(kind);
			const lines = await this.lines(file, manual);
			const heading = relocateHeading(lines, headingLine, marker);
			if (heading === null) return true;
			const range = resolveRange(lines, heading);
			const known = knownKeys(lines.slice(range.start, range.end), kind, inScope);

			const items = await this.fetch(kind, token, known);
			const carry = await this.carryOver(file, kind, items, known, inScope);
			// Re-reads the note: what was typed while fetching is not overwritten.
			await applyToSection(this.app, file, heading, marker, (body) =>
				mergeSection(body, items, kind, {
					now: Date.now(),
					staleDays: settings.staleDays,
					carry,
					inScope,
				}),
			);
			return true;
		} catch (error) {
			this.report(error, kind, manual);
			return false;
		} finally {
			this.busy.delete(job);
		}
	}

	/**
	 * Every tickets / pull request list of the note; with `syncLine`, only those
	 * in the section of the %%sync%% heading on (or moved from) that line.
	 * Resolves to false when one could not be refreshed.
	 */
	async refreshNote(file: TFile, manual: boolean, syncLine?: number): Promise<boolean> {
		const lines = await this.lines(file, manual);
		let within = { start: 0, end: lines.length };
		if (syncLine !== undefined) {
			const heading = relocateHeading(lines, syncLine, SYNC_ALL_TOKEN);
			if (heading === null) return true;
			within = resolveRange(lines, heading);
		}
		const resetToken = this.settings().markerToken;
		const jobs: Promise<boolean>[] = [];
		lines.forEach((line, index) => {
			if (index < within.start || index >= within.end) return;
			const kind = headingMarker(line, resetToken)?.kind;
			if (kind === "tickets" || kind === "prs") {
				jobs.push(this.refreshSection(file, index, kind, manual));
			}
		});
		if (manual && jobs.length === 0) {
			const where = syncLine === undefined ? "note" : "section";
			new Notice(`Uplink: no heading marked %%tickets%% or %%prs%% in this ${where}.`);
		}
		return (await Promise.all(jobs)).every((ok) => ok);
	}

	/** Called when a note opens: refreshes the current note, not more often than every 30 minutes. */
	async maybeAutoRefresh(file: TFile | null): Promise<void> {
		const settings = this.settings();
		if (!file || file.extension !== "md") return;
		const now = Date.now();
		const due = autoRefreshDue({
			enabled: settings.autoRefresh,
			format: settings.noteNameFormat,
			noteName: file.basename,
			todayName: moment().format(settings.noteNameFormat),
			last: this.lastAuto.get(file.path),
			now,
		});
		if (!due) return;
		// Stamped first, so a second open while this one runs does not start another.
		this.lastAuto.set(file.path, now);
		// Offline or not set up yet: the next open tries again.
		if (!(await this.refreshNote(file, false))) this.lastAuto.delete(file.path);
	}

	/**
	 * The note's lines. An automatic refresh starts while the note is still
	 * opening, when the editor can hold the text of the note shown before it,
	 * so it reads the file; at that moment there is nothing unsaved.
	 */
	private async lines(file: TFile, manual: boolean): Promise<string[]> {
		return manual
			? currentLines(this.app, file)
			: (await this.app.vault.read(file)).split("\n");
	}

	/** Which links are this list's: the configured organisation or repositories. */
	private scope(kind: ListKind): InScope {
		const settings = this.settings();
		return kind === "tickets"
			? ticketScope(settings.azureOrgUrl)
			: prScope(splitList(settings.githubRepos));
	}

	private token(kind: ListKind): string | null {
		const settings = this.settings();
		const name = kind === "tickets" ? settings.azureSecret : settings.githubSecret;
		if (!name) return null;
		try {
			return this.app.secretStorage.getSecret(name);
		} catch {
			return null;
		}
	}

	private fetch(kind: ListKind, token: string, known: string[]): Promise<SyncItem[]> {
		const settings = this.settings();
		if (kind === "prs") {
			return fetchPullRequests(
				this.http(SERVICE.prs),
				{ repos: splitList(settings.githubRepos) },
				token,
				known,
			);
		}
		return fetchTickets(
			this.http(SERVICE.tickets),
			{
				orgUrl: settings.azureOrgUrl,
				project: settings.azureProject,
				team: settings.azureTeam,
				board: settings.azureBoard,
				types: splitList(settings.workItemTypes),
				firstColumn: settings.firstColumn,
				lastColumn: settings.lastColumn,
				widerIterations: settings.widerIterations,
			},
			token,
			known.map((key) => Number(key.slice("ticket:".length))),
		);
	}

	private http(service: string): Http {
		return async (req) => {
			let res: RequestUrlResponse;
			try {
				res = await requestUrl({ ...req, throw: false });
			} catch {
				throw new SyncError("network", `${service} is not reachable.`);
			}
			let json: unknown;
			try {
				json = res.json;
			} catch {
				json = undefined; // not JSON, e.g. a sign-in page
			}
			return { status: res.status, json };
		};
	}

	/**
	 * For items about to be inserted: the unfinished sub-items they had in the
	 * previous note (the note before this one by the note name format).
	 */
	private async carryOver(
		file: TFile,
		kind: ListKind,
		items: SyncItem[],
		known: string[],
		inScope: InScope,
	): Promise<Map<string, string[]> | undefined> {
		const { noteNameFormat: format, markerToken } = this.settings();
		const have = new Set(known);
		if (!format || !items.some((item) => item.listed && !have.has(item.key))) return undefined;

		const siblings = (file.parent?.children ?? []).filter(
			(f): f is TFile => f instanceof TFile && f.extension === "md",
		);
		const parse = (name: string) => {
			const date = moment(name, format, true);
			return date.isValid() ? date.valueOf() : null;
		};
		const name = previousName(siblings.map((f) => f.basename), file.basename, parse);
		const previous = siblings.find((f) => f.basename === name);
		if (!previous) return undefined;

		const lines = (await this.app.vault.cachedRead(previous)).split("\n");
		const carry = new Map<string, string[]>();
		lines.forEach((line, index) => {
			if (headingMarker(line, markerToken)?.kind !== kind) return;
			const range = resolveRange(lines, index);
			extractCarry(lines.slice(range.start, range.end), kind, inScope).forEach((kept, key) => {
				if (!carry.has(key)) carry.set(key, kept);
			});
		});
		return carry;
	}

	private report(error: unknown, kind: ListKind, manual: boolean): void {
		let problem: SyncError;
		if (error instanceof SyncError) {
			problem = error;
		} else {
			console.error("Uplink", error);
			problem = new SyncError("network", `${SERVICE[kind]} refresh failed.`);
		}
		if (!manual) {
			// Offline is normal; a rejected token or wrong settings are said once.
			if (problem.kind === "network") return;
			const once = `${kind}|${problem.kind}`;
			if (this.warned.has(once)) return;
			this.warned.add(once);
		}
		new Notice(`Uplink: ${problem.message}`);
	}
}
