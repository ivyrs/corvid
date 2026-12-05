import { GITHUB_TOKEN } from "astro:env/server";
import { IVY_HANDLE, listRecords, resolveService } from "./atproto";
import { cached } from "./cache";
import { getJson } from "./fetch";

const CODEBERG_USER = "ivyrs";
const GITHUB_USER = "ivyrs";

export interface Commit {
	sha: string;
	// first line of the message. github's events api no longer includes
	// commits, so this is missing if the follow-up lookup fails
	message?: string;
	repo: string;
	repoUrl: string;
	url: string;
	date: string;
	forge: "codeberg" | "tangled" | "github";
}

const firstLine = (message: string) => message.trim().split("\n")[0].trim();

// codeberg (forgejo): push activities carry their commits as a json string

interface ForgejoActivity {
	op_type: string;
	content: string;
	created: string;
	repo: { full_name: string; html_url: string; private: boolean } | null;
}

interface ForgejoPush {
	Commits?: { Sha1: string; Message: string; Timestamp?: string }[];
}

async function codebergCommits(): Promise<Commit[]> {
	const activities = await getJson<ForgejoActivity[]>(
		`https://codeberg.org/api/v1/users/${CODEBERG_USER}/activities/feeds?only-performed-by=true&limit=30`,
	);

	return activities.flatMap((activity) => {
		const repo = activity.repo;
		if (activity.op_type !== "commit_repo" || !repo || repo.private)
			return [];
		if (!activity.content) return [];

		let push: ForgejoPush;
		try {
			push = JSON.parse(activity.content) as ForgejoPush;
		} catch {
			return [];
		}

		return (push.Commits ?? []).map((commit) => ({
			sha: commit.Sha1,
			message: firstLine(commit.Message),
			repo: repo.full_name,
			repoUrl: repo.html_url,
			url: `${repo.html_url}/commit/${commit.Sha1}`,
			date: commit.Timestamp?.startsWith("0001")
				? activity.created
				: (commit.Timestamp ?? activity.created),
			forge: "codeberg" as const,
		}));
	});
}

// tangled: each repo is declared in my atproto repo and has its own did,
// whose document points at the knot that hosts it. knots serve the git log

interface TangledDeclaration {
	repo: string;
}

interface TangledCommit {
	hash: string;
	message: string;
	author: { when: string };
}

const COMMITS_PER_TANGLED_REPO = 5;

async function tangledRepoCommits(name: string, repoDid: string) {
	const knot = new URL(await resolveService(repoDid, "#tangled_knot")).origin;
	const { commits } = await getJson<{ commits: TangledCommit[] }>(
		`${knot}/xrpc/org.tangled.git.listCommits?repo=${repoDid}&ref=HEAD&limit=${COMMITS_PER_TANGLED_REPO}`,
	);
	const repoUrl = `https://tangled.org/${IVY_HANDLE}/${name}`;
	return commits.map((commit): Commit => ({
		sha: commit.hash,
		message: firstLine(commit.message),
		repo: `${IVY_HANDLE}/${name}`,
		repoUrl,
		url: `${repoUrl}/commit/${commit.hash}`,
		date: commit.author.when,
		forge: "tangled",
	}));
}

async function tangledCommits(): Promise<Commit[]> {
	const declarations = await listRecords<TangledDeclaration>(
		"org.tangled.repo.declaration",
	);
	// one empty or unreachable repo shouldn't hide the rest
	const results = await Promise.allSettled(
		declarations.map(({ uri, value }) =>
			tangledRepoCommits(uri.split("/").pop() ?? value.repo, value.repo),
		),
	);
	if (results.length && results.every((r) => r.status === "rejected")) {
		throw new Error("no tangled repo answered");
	}
	return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

// github: push events only name the head and the previous head now, so the
// commits come from a compare (or a single commit lookup for new branches)

interface GithubPushEvent {
	type: string;
	created_at: string;
	repo: { name: string };
	payload: { head?: string; before?: string };
}

interface GithubCommit {
	sha: string;
	html_url: string;
	commit: { message: string; author: { date: string } | null };
}

const PUSHES_TO_EXPAND = 3;
const NO_COMMIT = /^0+$/;

function githubHeaders(): Record<string, string> {
	return {
		accept: "application/vnd.github+json",
		"x-github-api-version": "2022-11-28",
		// unauthenticated requests share a 60/hour limit per ip, and workers
		// share ips. set the GITHUB_TOKEN secret (no scopes needed) to avoid it
		...(GITHUB_TOKEN ? { authorization: `Bearer ${GITHUB_TOKEN}` } : {}),
	};
}

async function expandPush(event: GithubPushEvent): Promise<Commit[]> {
	const api = `https://api.github.com/repos/${event.repo.name}`;
	const repoUrl = `https://github.com/${event.repo.name}`;
	const { head, before } = event.payload;
	if (!head) return [];

	const toCommit = (commit: GithubCommit): Commit => ({
		sha: commit.sha,
		message: firstLine(commit.commit.message),
		repo: event.repo.name,
		repoUrl,
		url: commit.html_url,
		date: commit.commit.author?.date ?? event.created_at,
		forge: "github",
	});

	try {
		if (before && !NO_COMMIT.test(before)) {
			const compare = await getJson<{ commits: GithubCommit[] }>(
				`${api}/compare/${before}...${head}`,
				{ headers: githubHeaders() },
			);
			return compare.commits.slice(-5).map(toCommit);
		}
		const commit = await getJson<GithubCommit>(`${api}/commits/${head}`, {
			headers: githubHeaders(),
		});
		return [toCommit(commit)];
	} catch {
		// still worth showing that something was pushed
		return [
			{
				sha: head,
				repo: event.repo.name,
				repoUrl,
				url: `${repoUrl}/commit/${head}`,
				date: event.created_at,
				forge: "github",
			},
		];
	}
}

async function githubCommits(): Promise<Commit[]> {
	const events = await getJson<GithubPushEvent[]>(
		`https://api.github.com/users/${GITHUB_USER}/events/public?per_page=50`,
		{ headers: githubHeaders() },
	);
	const pushes = events
		.filter((event) => event.type === "PushEvent")
		.slice(0, PUSHES_TO_EXPAND);
	return (await Promise.all(pushes.map(expandPush))).flat();
}

export async function getCommits(limit = 10): Promise<Commit[]> {
	const results = await Promise.allSettled([
		cached("commits:codeberg", 5 * 60, codebergCommits),
		cached("commits:tangled", 5 * 60, tangledCommits),
		cached("commits:github", 10 * 60, githubCommits),
	]);
	const failed = results.filter((r) => r.status === "rejected");
	if (failed.length === results.length) {
		throw new Error("no forge answered", { cause: failed });
	}

	// mirrored repos push the same commits to several forges; keep the first
	// seen, in the order above
	const bySha = new Map<string, Commit>();
	for (const result of results) {
		if (result.status !== "fulfilled") continue;
		for (const commit of result.value) {
			if (!bySha.has(commit.sha)) bySha.set(commit.sha, commit);
		}
	}
	return [...bySha.values()]
		.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
		.slice(0, limit);
}
