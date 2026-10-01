import { notesFeedResponse, getNoteTagFeedStaticPaths } from "~/lib/feeds";
import { type APIRoute } from "astro";

export const GET: APIRoute = async ({ params }) => {
	return notesFeedResponse("rss", params.tag);
};

export const getStaticPaths = getNoteTagFeedStaticPaths;
