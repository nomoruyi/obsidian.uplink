import { describe, it, expect } from "vitest";
import { AzureConfig, fetchTickets } from "../src/sync/azure";
import { Http, HttpRequest, HttpResponse } from "../src/sync/http";

const cfg: AzureConfig = {
	orgUrl: "https://dev.azure.com/acme/",
	project: "My Shop",
	team: "Shop Team",
	board: "Stories",
	types: ["User Story", "Bug"],
	firstColumn: "Planned",
	lastColumn: "Implementation",
	widerIterations: false,
};

const ok = (json: unknown): HttpResponse => ({ status: 200, json });

// Returned out of date order on purpose.
const ITERATIONS = ok({
	value: [
		{ path: "Shop\\R4", attributes: { timeFrame: "future", startDate: "2027-01-25T00:00:00Z" } },
		{ path: "Shop\\R1", attributes: { timeFrame: "past", startDate: "2026-08-01T00:00:00Z" } },
		{ path: "Shop\\R3", attributes: { timeFrame: "current", startDate: "2026-12-07T00:00:00Z" } },
		{ path: "Shop\\R5", attributes: { timeFrame: "future", startDate: "2027-03-01T00:00:00Z" } },
		{ path: "Shop\\R2", attributes: { timeFrame: "past", startDate: "2026-10-01T00:00:00Z" } },
	],
});

const COLUMNS = ok({
	value: ["Backlog", "Planned", "Sprint Bugs", "Implementation", "Review", "Done"].map((name) => ({ name })),
});

const workItem = (id: number, type: string, column: string | null, extra: Record<string, unknown> = {}) => ({
	id,
	fields: {
		"System.Id": id,
		"System.TeamProject": "My Shop",
		"System.WorkItemType": type,
		"System.Title": `Item ${id}`,
		"System.State": "Active",
		...(column === null ? {} : { "System.BoardColumn": column }),
		"System.ChangedDate": "2026-12-10T10:00:00Z",
		...extra,
	},
});

function fake(routes: Record<string, HttpResponse>) {
	const requests: HttpRequest[] = [];
	const http: Http = async (req) => {
		requests.push(req);
		for (const [part, res] of Object.entries(routes)) {
			if (req.url.includes(part)) return res;
		}
		return { status: 404, json: undefined };
	};
	const bodyOf = (part: string) => JSON.parse(requests.find((r) => r.url.includes(part))!.body!);
	return { http, requests, bodyOf };
}

const routes = (wiqlIds: number[], batch: unknown[] = []) => ({
	"teamsettings/iterations": ITERATIONS,
	"/columns": COLUMNS,
	"/wiql": ok({ workItems: wiqlIds.map((id) => ({ id })) }),
	workitemsbatch: ok({ value: batch }),
});

describe("fetchTickets", () => {
	it("queries the current iteration and the columns in range", async () => {
		const { http, requests, bodyOf } = fake(routes([101], [workItem(101, "User Story", "Planned")]));
		await fetchTickets(http, cfg, "tok", []);
		const query = bodyOf("/wiql").query;
		expect(query).toContain("[System.AssignedTo] = @Me");
		expect(query).toContain("[System.BoardColumn] IN ('Planned','Sprint Bugs','Implementation')");
		expect(query).toContain("[System.WorkItemType] IN ('User Story','Bug')");
		expect(query).toContain("[System.IterationPath] IN ('Shop\\R3')");
		expect(requests.map((r) => r.url)).toEqual([
			"https://dev.azure.com/acme/My%20Shop/Shop%20Team/_apis/work/teamsettings/iterations?api-version=7.1",
			"https://dev.azure.com/acme/My%20Shop/Shop%20Team/_apis/work/boards/Stories/columns?api-version=7.1",
			"https://dev.azure.com/acme/My%20Shop/_apis/wit/wiql?api-version=7.1",
			"https://dev.azure.com/acme/_apis/wit/workitemsbatch?api-version=7.1",
		]);
		expect(requests[0].headers.Authorization).toBe("Basic " + btoa(":tok"));
	});

	it("adds the previous and the next iteration by date when asked", async () => {
		const { http, bodyOf } = fake(routes([]));
		await fetchTickets(http, { ...cfg, widerIterations: true }, "tok", []);
		expect(bodyOf("/wiql").query).toContain("[System.IterationPath] IN ('Shop\\R2','Shop\\R3','Shop\\R4')");
	});

	it("doubles single quotes in query values", async () => {
		const { http, bodyOf } = fake(routes([]));
		await fetchTickets(http, { ...cfg, types: ["Dev's Task"] }, "tok", []);
		expect(bodyOf("/wiql").query).toContain("IN ('Dev''s Task')");
	});

	it("maps listed, moved-on, moved-back and column-less items", async () => {
		const { http, bodyOf } = fake(
			routes(
				[101],
				[
					workItem(101, "User Story", "Implementation", { "System.Title": "Cart" }),
					workItem(55, "Bug", "Review"),
					workItem(60, "User Story", "Backlog"),
					workItem(61, "Refactoring", null, { "System.State": "Resolved" }),
					null,
				],
			),
		);
		const items = await fetchTickets(http, cfg, "tok", [55, 60, 61, 62]);
		expect(items).toEqual([
			{
				key: "ticket:101",
				tag: "implementation",
				rank: 3,
				done: false,
				listed: true,
				label: "US 101",
				url: "https://dev.azure.com/acme/My%20Shop/_workitems/edit/101",
				title: "Cart",
				updated: Date.parse("2026-12-10T10:00:00Z"),
			},
			expect.objectContaining({ key: "ticket:55", tag: "review", rank: 4, done: true, listed: false, label: "Bug 55" }),
			expect.objectContaining({ key: "ticket:60", tag: "backlog", rank: 0, done: false, listed: false }),
			expect.objectContaining({ key: "ticket:61", tag: "resolved", rank: 6, done: false, listed: false, label: "Refactoring 61" }),
		]);
		expect(bodyOf("workitemsbatch").ids).toEqual([101, 55, 60, 61, 62]);
		expect(bodyOf("workitemsbatch").errorPolicy).toBe("Omit");
	});

	it("returns nothing and skips the batch when there is no id at all", async () => {
		const { http, requests } = fake(routes([]));
		expect(await fetchTickets(http, cfg, "tok", [])).toEqual([]);
		expect(requests.some((r) => r.url.includes("workitemsbatch"))).toBe(false);
	});

	it("reports a rejected token for 401 and for the 203 sign-in page", async () => {
		for (const status of [401, 203]) {
			const { http } = fake({ "teamsettings/iterations": { status, json: undefined }, "/columns": COLUMNS });
			await expect(fetchTickets(http, cfg, "tok", [])).rejects.toMatchObject({ kind: "auth" });
		}
	});

	it("reports a project, team or board that does not exist as a settings problem", async () => {
		const { http } = fake({ "teamsettings/iterations": ITERATIONS });
		await expect(fetchTickets(http, cfg, "tok", [])).rejects.toMatchObject({ kind: "config" });
	});

	it("reports any other failing answer as the service's problem", async () => {
		const { http } = fake({ "teamsettings/iterations": { status: 500, json: undefined }, "/columns": COLUMNS });
		await expect(fetchTickets(http, cfg, "tok", [])).rejects.toMatchObject({
			kind: "network",
			message: "Azure DevOps answered 500.",
		});
	});

	it("names a configured column that is not on the board", async () => {
		const { http } = fake(routes([]));
		await expect(fetchTickets(http, { ...cfg, firstColumn: "Ready" }, "tok", [])).rejects.toMatchObject({
			kind: "config",
			message: 'Column "Ready" is not on board "Stories".',
		});
	});

	it("rejects an incomplete configuration before any request", async () => {
		const { http, requests } = fake(routes([]));
		await expect(fetchTickets(http, { ...cfg, team: " " }, "tok", [])).rejects.toMatchObject({ kind: "config" });
		expect(requests).toHaveLength(0);
	});
});
