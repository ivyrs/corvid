// the worker: astro's request handler, plus three things for /music: its
// ASSETS binding, through which pages read the precomputed listening data;
// an edge cache in front of its pages, so a page viewed twice is only
// rendered once (the free plan allows 10ms of CPU a request); and a cron
// that rebuilds the site, which re-runs that precompute with my latest plays
import { handle } from "@astrojs/cloudflare/handler";
import { useAssets } from "~/lib/music/data";

// just what's used here: `wrangler types` would generate the full set
interface Bindings {
	ASSETS?: { fetch(request: Request): Promise<Response> };
	// a Workers Builds deploy hook url for main (Settings → Builds → Deploy
	// Hooks): `wrangler secret put MUSIC_DEPLOY_HOOK`. unset, the cron idles
	MUSIC_DEPLOY_HOOK?: string;
}
interface Context {
	waitUntil(promise: Promise<unknown>): void;
}

type Handle = (
	request: Request,
	env: Bindings,
	ctx: Context,
) => Promise<Response>;

// seconds a rendered page is reused. the homepage has live plays in it;
// everything else only changes with a deploy (or at midnight, for "today")
const cacheFor = (path: string) => (path === "/music" ? 60 : 600);

async function music(request: Request, env: Bindings, ctx: Context) {
	const cache = await globalThis.caches
		?.open("corvid-music")
		.catch(() => undefined);
	const hit = await cache?.match(request).catch(() => undefined);
	if (hit) {
		const fresh = new Response(hit.body, hit);
		fresh.headers.delete("cache-control");
		return fresh;
	}
	const res = await (handle as unknown as Handle)(request, env, ctx);
	if (cache && (res.status === 200 || res.status === 404)) {
		const copy = new Response(res.clone().body, res);
		copy.headers.set(
			"cache-control",
			`max-age=${cacheFor(new URL(request.url).pathname)}`,
		);
		ctx.waitUntil(cache.put(request, copy).catch(() => undefined));
	}
	return res;
}

export default {
	fetch(request: Request, env: Bindings, ctx: Context) {
		useAssets(env.ASSETS);
		const { pathname } = new URL(request.url);
		if (
			request.method === "GET" &&
			(pathname === "/music" || pathname.startsWith("/music/"))
		)
			return music(request, env, ctx);
		return (handle as unknown as Handle)(request, env, ctx);
	},
	async scheduled(_controller: unknown, env: Bindings) {
		if (!env.MUSIC_DEPLOY_HOOK) return;
		const res = await fetch(env.MUSIC_DEPLOY_HOOK, { method: "POST" });
		if (!res.ok) throw new Error(`deploy hook responded ${res.status}`);
	},
};
