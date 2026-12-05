import { getPosts, type Post } from "./bluesky";
import { getCommits, type Commit } from "./commits";
import { getDiscord, type Discord } from "./discord";
import { settle } from "./fetch";
import { getListening, type Listening } from "./music";

export type { Commit, Discord, Listening, Post };
export { getCommits, getDiscord, getListening, getPosts, settle };

// null means that source couldn't be reached
export interface Status {
	discord: Discord | null;
	listening: Listening | null;
	commits: Commit[] | null;
	posts: Post[] | null;
}

export async function getStatus(): Promise<Status> {
	const [discord, listening, commits, posts] = await Promise.all([
		settle(getDiscord()),
		settle(getListening()),
		settle(getCommits()),
		settle(getPosts()),
	]);
	return { discord, listening, commits, posts };
}

// what the homepage shows: the /proc/ivy rows plus the little feeds.
// /status/live renders the same, so LiveRefresh can swap them in place
export async function getHomeStatus() {
	const [discord, listening, commits, posts] = await Promise.all([
		settle(getDiscord()),
		settle(getListening()),
		settle(getCommits(5)),
		settle(getPosts(3)),
	]);
	return { discord, listening, commits, posts };
}
