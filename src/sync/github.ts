import { Http, SyncError } from "./http";
import { Ci, PR_TAGS, SyncItem } from "./items";

export interface GithubConfig {
	/** "owner/name" */
	repos: string[];
}

interface PullRequest {
	number?: number;
	title?: string;
	url?: string;
	isDraft?: boolean;
	state?: "OPEN" | "CLOSED" | "MERGED";
	updatedAt?: string;
	author?: { login?: string } | null;
	repository?: { nameWithOwner?: string };
	commits?: { nodes?: ({ commit?: { statusCheckRollup?: { state?: string } | null } } | null)[] };
}

interface Data {
	viewer?: { login?: string };
	mine?: { nodes?: (PullRequest | null)[] };
	asked?: { nodes?: (PullRequest | null)[] };
	[alias: string]: unknown;
}

type Source = "mine" | "asked" | "known";

const REPO = /^[\w.-]+\/[\w.-]+$/;
const KEY = /^pr:([\w.-]+)\/([\w.-]+)#(\d+)$/;
const CI: Record<string, Ci> = {
	SUCCESS: "success",
	FAILURE: "failure",
	ERROR: "failure",
	PENDING: "pending",
	EXPECTED: "pending",
};

const FRAGMENT = `fragment pr on PullRequest {
  number title url isDraft state updatedAt
  author { login }
  repository { nameWithOwner }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}`;

/**
 * The owner's open pull requests and the ready ones asking for his review
 * (`listed`), plus the current state of every pull request in `knownKeys`.
 * One GraphQL request.
 */
export async function fetchPullRequests(
	http: Http,
	cfg: GithubConfig,
	token: string,
	knownKeys: string[],
): Promise<SyncItem[]> {
	const repos = cfg.repos.filter((r) => REPO.test(r));
	if (repos.length === 0) throw new SyncError("config", "No GitHub repository is set.");
	const scope = repos.map((r) => `repo:${r}`).join(" ");

	const known = knownKeys
		.map((key) => KEY.exec(key))
		.filter((m): m is RegExpExecArray => m !== null);
	const aliases = known.map(
		(m, i) =>
			`k${i}: repository(owner: ${JSON.stringify(m[1])}, name: ${JSON.stringify(m[2])}) { pullRequest(number: ${m[3]}) { ...pr } }`,
	);
	const query = [
		"query($mine: String!, $asked: String!) {",
		"  viewer { login }",
		"  mine: search(query: $mine, type: ISSUE, first: 50) { nodes { ...pr } }",
		"  asked: search(query: $asked, type: ISSUE, first: 50) { nodes { ...pr } }",
		...repos.map((repo, i) => {
			const [owner, name] = repo.split("/");
			return `  r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { id }`;
		}),
		...aliases.map((a) => "  " + a),
		"}",
		FRAGMENT,
	].join("\n");

	const res = await http({
		url: "https://api.github.com/graphql",
		method: "POST",
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify({
			query,
			variables: {
				mine: `is:pr is:open author:@me ${scope}`,
				asked: `is:pr is:open draft:false review-requested:@me ${scope}`,
			},
		}),
	});
	if (res.status === 401 || res.status === 403) throw new SyncError("auth", "GitHub rejected the token.");
	// A pull request that cannot be read comes back as a null alias next to
	// `errors`; that is not a failure as long as there is data.
	const data = (res.json as { data?: Data | null } | undefined)?.data;
	if (res.status !== 200 || !data) throw new SyncError("network", `GitHub answered ${res.status}.`);

	// A misspelt repository, or one the token cannot read, would otherwise just
	// look like "no pull requests".
	const missing = repos.find((_, i) => !data[`r${i}`]);
	if (missing !== undefined) {
		throw new SyncError(
			"config",
			`GitHub does not know the repository "${missing}", or the token cannot read it.`,
		);
	}

	const viewer = data.viewer?.login ?? "";
	const items = new Map<string, SyncItem>();
	const add = (pr: PullRequest | null | undefined, source: Source) => {
		if (!pr || typeof pr.number !== "number" || !pr.repository?.nameWithOwner) return;
		const key = `pr:${pr.repository.nameWithOwner.toLowerCase()}#${pr.number}`;
		if (items.has(key)) return;
		const author = pr.author?.login;
		const own = source === "mine" || (author !== undefined && author === viewer);
		let tag: (typeof PR_TAGS)[number];
		if (pr.state === "MERGED") tag = "merged";
		else if (pr.state === "CLOSED") tag = "closed";
		else if (own) tag = pr.isDraft ? "test" : "waiting";
		else if (source === "asked") tag = "review";
		else tag = "reviewed"; // still open, no longer asking for his review
		const open = tag === "test" || tag === "waiting" || tag === "review";
		const ci = CI[pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? ""];
		items.set(key, {
			key,
			tag,
			rank: PR_TAGS.indexOf(tag),
			done: !open,
			listed: open,
			label: `PR ${pr.number}`,
			url: pr.url ?? "",
			title: pr.title ?? "",
			...(author && !own ? { author } : {}),
			...(ci ? { ci } : {}),
			updated: Date.parse(pr.updatedAt ?? ""),
		});
	};

	for (const pr of data.mine?.nodes ?? []) add(pr, "mine");
	for (const pr of data.asked?.nodes ?? []) add(pr, "asked");
	known.forEach((_, i) => {
		const repo = data[`k${i}`] as { pullRequest?: PullRequest | null } | null | undefined;
		add(repo?.pullRequest, "known");
	});
	return Array.from(items.values());
}
