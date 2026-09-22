import { getCollection } from "astro:content";

export async function getNowPosts() {
	const posts = await getCollection("now");

	return posts.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}
