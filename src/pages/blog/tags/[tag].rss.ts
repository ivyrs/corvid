import { blogFeedResponse, getTagFeedStaticPaths } from "~/lib/feeds";
import { type APIRoute } from "astro";

export const GET: APIRoute = async ({ params }) => {
	return blogFeedResponse("rss", params.tag);
};

export const getStaticPaths = getTagFeedStaticPaths;
