import { getCollection, type CollectionEntry } from "astro:content";

export async function getBlogPosts(
	tag?: string,
): Promise<CollectionEntry<"blog">[]> {
	const posts = await getCollection("blog", ({ data }) => {
		const isPublished = import.meta.env.PROD
			? data.publish !== false
			: true;
		const matchesTag = tag ? data.tags?.includes(tag) : true;
		return isPublished && matchesTag;
	});
	return posts.sort(
		(a, b) =>
			new Date(b.data.date).getTime() - new Date(a.data.date).getTime(),
	);
}

export async function getLatestPost(
	tag?: string,
): Promise<CollectionEntry<"blog">> {
	const posts = await getBlogPosts(tag);
	return posts[0] ?? null;
}

export async function getAllTags(): Promise<string[]> {
	const posts = await getBlogPosts();
	return [...new Set(posts.map((post) => post.data.tags ?? []).flat())];
}
