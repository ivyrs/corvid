import { notesFeedResponse, getNoteTagFeedStaticPaths } from "~/lib/feeds";
import { type APIRoute } from "astro";

export const GET: APIRoute = async ({ params }) => {
	return notesFeedResponse("atom", params.tag);
};

export const getStaticPaths = getNoteTagFeedStaticPaths;
