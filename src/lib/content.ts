import { getCollection, type CollectionEntry } from "astro:content";

export async function getBlogPosts(
	tag?: string,
): Promise<CollectionEntry<"blog">[]> {
	const posts = await getCollection("blog", ({ data }) => {
		const isPublished = import.meta.env.PROD
			? data.publish !== false
			: true;

		const matchesTag = tag ? data.tags.includes(tag) : true;

		return isPublished && matchesTag;
	});

	return posts.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export async function getLatestPost(
	tag?: string,
): Promise<CollectionEntry<"blog"> | null> {
	const posts = await getBlogPosts(tag);
	return posts[0] ?? null;
}

export async function getNotes(
	tag?: string,
): Promise<CollectionEntry<"notes">[]> {
	return getCollection("notes", ({ data }) => {
		const isPublished = import.meta.env.PROD
			? data.publish !== false
			: true;

		const matchesTag = tag ? data.tags.includes(tag) : true;

		return isPublished && matchesTag;
	});
}

export async function getAllTags(
	collection: "blog" | "notes" = "blog",
): Promise<string[]> {
	const entries =
		collection === "blog" ? await getBlogPosts() : await getNotes();
	return [...new Set(entries.flatMap(({ data }) => data.tags))];
}

export type ContentEntry = CollectionEntry<"blog" | "pages" | "notes">;

export function contentTitle(entry: ContentEntry): string {
	return entry.data.title || entry.id.split("/").pop() || entry.id;
}

export function contentUrl(entry: ContentEntry): string {
	const id = entry.id.split("/").map(encodeURIComponent).join("/");
	return entry.collection === "pages"
		? `/${id}`
		: `/${entry.collection}/${id}`;
}

// Bare related IDs retain the existing pages convention. Prefix other
// collections explicitly, for example "notes/gardening" or "blog/hello".
export async function getRelatedContent(
	ids: string[],
): Promise<ContentEntry[]> {
	if (!ids.length) return [];
	const entries: ContentEntry[] = [
		...(await getCollection("pages")),
		...(await getBlogPosts()),
		...(await getNotes()),
	];
	return ids
		.map((id) => {
			const match = /^(blog|pages|notes)\/(.+)$/.exec(id);
			const collection = match?.[1] ?? "pages";
			const entryId = match?.[2] ?? id;
			return entries.find(
				(entry) =>
					entry.collection === collection && entry.id === entryId,
			);
		})
		.filter((entry): entry is ContentEntry => entry !== undefined);
}
