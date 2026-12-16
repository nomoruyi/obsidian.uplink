import { describe, it, expect } from "vitest";
import { fetchPullRequests, GithubConfig } from "../src/sync/github";
import { Http, HttpRequest, HttpResponse } from "../src/sync/http";

const cfg: GithubConfig = { repos: ["acme/shop"] };

const pr = (number: number, extra: Record<string, unknown> = {}) => ({
	number,
	title: `Pull request ${number}`,
	url: `https://github.com/acme/shop/pull/${number}`,
	isDraft: false,
	state: "OPEN",
	updatedAt: "2026-12-10T10:00:00Z",
	author: { login: "me" },
	repository: { nameWithOwner: "Acme/Shop" },
	commits: { nodes: [{ commit: { statusCheckRollup: null } }] },
	...extra,
});

const checks = (state: string) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { state } } }] } });
const by = (login: string) => ({ author: { login } });

function fake(response: HttpResponse) {
	const requests: HttpRequest[] = [];
	const http: Http = async (req) => {
		requests.push(req);
		return response;
	};
	return { http, requests };
}

const data = (extra: Record<string, unknown> = {}): HttpResponse => ({
	status: 200,
	json: {
		data: {
			viewer: { login: "me" },
			mine: { nodes: [] },
			asked: { nodes: [] },
			r0: { id: "R0" },
			r1: { id: "R1" },
			...extra,
		},
	},
});

describe("fetchPullRequests", () => {
	it("sends one request with both searches and one alias per known pull request", async () => {
		const { http, requests } = fake(data());
		await fetchPullRequests(http, { repos: ["acme/shop", "acme/api"] }, "tok", [
			"pr:acme/shop#15",
			"ticket:1",
			"pr:bad key",
		]);
		expect(requests).toHaveLength(1);
		expect(requests[0].url).toBe("https://api.github.com/graphql");
		expect(requests[0].headers.Authorization).toBe("Bearer tok");
		const body = JSON.parse(requests[0].body!);
		expect(body.variables.mine).toBe("is:pr is:open author:@me repo:acme/shop repo:acme/api");
		expect(body.variables.asked).toBe(
			"is:pr is:open draft:false review-requested:@me repo:acme/shop repo:acme/api",
		);
		expect(body.query).toContain('k0: repository(owner: "acme", name: "shop") { pullRequest(number: 15)');
		expect(body.query).not.toContain("k1:");
	});

	it("classifies every row of the table", async () => {
		const { http } = fake(
			data({
				mine: { nodes: [pr(38, { isDraft: true, ...checks("FAILURE") }), pr(29, checks("SUCCESS"))] },
				asked: { nodes: [pr(32, { ...by("octocat"), ...checks("PENDING") })] },
				k0: { pullRequest: pr(15, { state: "MERGED" }) },
				k1: { pullRequest: pr(16, { state: "CLOSED", ...by("octocat") }) },
				k2: { pullRequest: pr(17, by("octocat")) },
				k3: { pullRequest: pr(18, { isDraft: true }) },
			}),
		);
		const items = await fetchPullRequests(http, cfg, "tok", [
			"pr:acme/shop#15",
			"pr:acme/shop#16",
			"pr:acme/shop#17",
			"pr:acme/shop#18",
		]);
		expect(items.map((i) => [i.key, i.tag, i.rank, i.done, i.listed, i.author, i.ci])).toEqual([
			["pr:acme/shop#38", "test", 0, false, true, undefined, "failure"],
			["pr:acme/shop#29", "waiting", 2, false, true, undefined, "success"],
			["pr:acme/shop#32", "review", 1, false, true, "octocat", "pending"],
			["pr:acme/shop#15", "merged", 4, true, false, undefined, undefined],
			["pr:acme/shop#16", "closed", 5, true, false, "octocat", undefined],
			["pr:acme/shop#17", "reviewed", 3, true, false, "octocat", undefined],
			["pr:acme/shop#18", "test", 0, false, true, undefined, undefined],
		]);
		expect(items[0]).toMatchObject({
			label: "PR 38",
			url: "https://github.com/acme/shop/pull/38",
			title: "Pull request 38",
			updated: Date.parse("2026-12-10T10:00:00Z"),
		});
	});

	it("returns a pull request once when a known one is also in a search", async () => {
		const draft = pr(38, { isDraft: true });
		const { http } = fake(data({ mine: { nodes: [draft] }, k0: { pullRequest: draft } }));
		const items = await fetchPullRequests(http, cfg, "tok", ["pr:acme/shop#38"]);
		expect(items.map((i) => [i.key, i.tag])).toEqual([["pr:acme/shop#38", "test"]]);
	});

	it("keeps going when a known pull request cannot be read", async () => {
		const response = data({ mine: { nodes: [pr(38), null, {}] }, k0: null });
		(response.json as { errors?: unknown }).errors = [{ type: "NOT_FOUND", path: ["k0"] }];
		const { http } = fake(response);
		const items = await fetchPullRequests(http, cfg, "tok", ["pr:acme/gone#1"]);
		expect(items.map((i) => i.key)).toEqual(["pr:acme/shop#38"]);
	});

	it("names a repository that does not exist or that the token cannot read", async () => {
		const { http, requests } = fake(data({ r1: null }));
		await expect(
			fetchPullRequests(http, { repos: ["acme/shop", "acme/typo"] }, "tok", []),
		).rejects.toMatchObject({
			kind: "config",
			message: 'GitHub does not know the repository "acme/typo", or the token cannot read it.',
		});
		expect(JSON.parse(requests[0].body!).query).toContain(
			'r1: repository(owner: "acme", name: "typo") { id }',
		);
	});

	it("reports a rejected token, a failing service and a missing repository", async () => {
		await expect(fetchPullRequests(fake({ status: 401, json: {} }).http, cfg, "tok", [])).rejects.toMatchObject({
			kind: "auth",
		});
		await expect(
			fetchPullRequests(fake({ status: 502, json: undefined }).http, cfg, "tok", []),
		).rejects.toMatchObject({ kind: "network", message: "GitHub answered 502." });
		await expect(
			fetchPullRequests(fake({ status: 200, json: { errors: [{}] } }).http, cfg, "tok", []),
		).rejects.toMatchObject({ kind: "network" });
		const none = fake(data());
		await expect(fetchPullRequests(none.http, { repos: [] }, "tok", [])).rejects.toMatchObject({ kind: "config" });
		expect(none.requests).toHaveLength(0);
	});
});
