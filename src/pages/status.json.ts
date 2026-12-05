import type { APIRoute } from "astro";
import { getStatus } from "~/lib/status";

export const prerender = false;

// every status source (discord, music, commits, bluesky) as json, for
// anything else that wants it
export const GET: APIRoute = async () =>
	Response.json(await getStatus(), {
		headers: {
			"access-control-allow-origin": "*",
			"cache-control": "public, max-age=30",
		},
	});
