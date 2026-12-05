import { IVY_HANDLE } from "./atproto";
import { cached } from "./cache";
import { getJson } from "./fetch";

export const BLUESKY_HANDLE = IVY_HANDLE;

export interface Post {
	text: string;
	// true when the post has images, a video, a link card or a quote
	embed: boolean;
	url: string;
	date: string;
}

interface AuthorFeed {
	feed: {
		post: {
			uri: string;
			record: { text?: string; createdAt: string; embed?: unknown };
		};
		// set on reposts
		reason?: unknown;
	}[];
}

// newest first, own posts only (no replies or reposts)
export async function getPosts(limit = 3): Promise<Post[]> {
	const posts = await cached("bluesky", 5 * 60, async () => {
		const { feed } = await getJson<AuthorFeed>(
			`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${BLUESKY_HANDLE}&filter=posts_no_replies&limit=20`,
		);
		return feed
			.filter((entry) => !entry.reason)
			.map(({ post }) => ({
				text: post.record.text ?? "",
				embed: post.record.embed !== undefined,
				url: `https://bsky.app/profile/${BLUESKY_HANDLE}/post/${post.uri.split("/").pop()}`,
				date: post.record.createdAt,
			}));
	});
	return posts.slice(0, limit);
}
