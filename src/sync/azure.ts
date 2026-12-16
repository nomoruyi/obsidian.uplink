import { Http, SyncError } from "./http";
import { slug, SyncItem } from "./items";

export interface AzureConfig {
	orgUrl: string;
	project: string;
	team: string;
	board: string;
	types: string[];
	firstColumn: string;
	lastColumn: string;
	/** Also the last past and the first future iteration of the team. */
	widerIterations: boolean;
}

interface Iteration {
	path: string;
	attributes?: { timeFrame?: string; startDate?: string };
}

interface WorkItem {
	id: number;
	fields?: Record<string, unknown>;
}

const API = "api-version=7.1";
const BATCH = 200;
const FIELDS = [
	"System.Id",
	"System.TeamProject",
	"System.WorkItemType",
	"System.Title",
	"System.State",
	"System.BoardColumn",
	"System.ChangedDate",
];

/** Path segment; parentheses too, they would end a Markdown link. */
const seg = (s: string) =>
	encodeURIComponent(s.trim()).replace(/[()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
const inList = (values: string[]) => values.map(quote).join(",");
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The owner's tickets in the configured columns and iterations (`listed`),
 * plus the current state of every ticket in `knownIds`.
 */
export async function fetchTickets(
	http: Http,
	cfg: AzureConfig,
	token: string,
	knownIds: number[],
): Promise<SyncItem[]> {
	if (!cfg.orgUrl.trim() || !cfg.project.trim() || !cfg.team.trim()) {
		throw new SyncError("config", "Azure DevOps organisation, project and team are not set.");
	}
	const org = cfg.orgUrl.trim().replace(/\/+$/, "");
	const headers = {
		Authorization: "Basic " + btoa(":" + token),
		"Content-Type": "application/json",
	};

	const call = async <T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> => {
		const res = await http({
			url,
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		// A rejected token is answered with 401, or with 203 and an HTML sign-in page.
		if ([401, 403, 203].includes(res.status) || (res.status === 200 && res.json === undefined)) {
			throw new SyncError("auth", "Azure DevOps rejected the token.");
		}
		if (res.status === 404) {
			throw new SyncError("config", "Azure DevOps does not know this project, team or board. Check the settings.");
		}
		if (res.status !== 200) throw new SyncError("network", `Azure DevOps answered ${res.status}.`);
		return res.json as T;
	};

	const teamApi = `${org}/${seg(cfg.project)}/${seg(cfg.team)}/_apis/work`;
	const [iterationList, columnList] = await Promise.all([
		call<{ value?: Iteration[] }>("GET", `${teamApi}/teamsettings/iterations?${API}`),
		call<{ value?: { name: string }[] }>("GET", `${teamApi}/boards/${seg(cfg.board)}/columns?${API}`),
	]);

	const columns = (columnList.value ?? []).map((c) => c.name);
	const columnIndex = (name: string) => {
		const i = columns.findIndex((c) => sameName(c, name));
		if (i < 0) throw new SyncError("config", `Column "${name}" is not on board "${cfg.board}".`);
		return i;
	};
	const a = columnIndex(cfg.firstColumn);
	const b = columnIndex(cfg.lastColumn);
	const first = Math.min(a, b);
	const last = Math.max(a, b);

	const startOf = (i: Iteration) => Date.parse(i.attributes?.startDate ?? "");
	const iterations = (iterationList.value ?? []).slice().sort((x, y) => startOf(x) - startOf(y) || 0);
	const inFrame = (frame: string) => iterations.filter((i) => i.attributes?.timeFrame === frame);
	const paths = inFrame("current").map((i) => i.path);
	if (cfg.widerIterations) {
		const past = inFrame("past");
		const future = inFrame("future");
		if (past.length > 0) paths.unshift(past[past.length - 1].path);
		if (future.length > 0) paths.push(future[0].path);
	}

	let listedIds: number[] = [];
	if (paths.length > 0 && cfg.types.length > 0) {
		const query =
			"SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project" +
			" AND [System.AssignedTo] = @Me" +
			` AND [System.WorkItemType] IN (${inList(cfg.types)})` +
			` AND [System.BoardColumn] IN (${inList(columns.slice(first, last + 1))})` +
			` AND [System.IterationPath] IN (${inList(paths)})`;
		const result = await call<{ workItems?: { id: number }[] }>(
			"POST",
			`${org}/${seg(cfg.project)}/_apis/wit/wiql?${API}`,
			{ query },
		);
		listedIds = (result.workItems ?? []).map((w) => w.id);
	}

	const listed = new Set(listedIds);
	const ids = Array.from(new Set([...listedIds, ...knownIds]));
	const found = new Map<number, SyncItem>();
	for (let i = 0; i < ids.length; i += BATCH) {
		const batch = await call<{ value?: (WorkItem | null)[] }>(
			"POST",
			`${org}/_apis/wit/workitemsbatch?${API}`,
			{ ids: ids.slice(i, i + BATCH), fields: FIELDS, errorPolicy: "Omit" },
		);
		for (const item of batch.value ?? []) {
			if (!item || !item.fields) continue;
			const field = (name: string) => String(item.fields?.[name] ?? "");
			const column = field("System.BoardColumn");
			const index = column ? columns.indexOf(column) : -1;
			const type = field("System.WorkItemType");
			found.set(item.id, {
				key: `ticket:${item.id}`,
				// The board column; for an item without one its state is the only true thing left.
				tag: slug(column || field("System.State")),
				rank: index >= 0 ? index : columns.length,
				done: index > last,
				listed: listed.has(item.id),
				label: `${type === "User Story" ? "US" : type} ${item.id}`,
				url: `${org}/${seg(field("System.TeamProject") || cfg.project)}/_workitems/edit/${item.id}`,
				title: field("System.Title"),
				updated: Date.parse(field("System.ChangedDate")),
			});
		}
	}
	return ids.map((id) => found.get(id)).filter((item): item is SyncItem => item !== undefined);
}
