// the worker: astro's request handler, plus a cron trigger (wrangler.jsonc)
// that keeps the cached copy of my teal.fm plays current for /music
import { handle } from "@astrojs/cloudflare/handler";
import { syncMusicStore, useMusicKv, type Kv } from "~/lib/music/data";

// just what's used here: `wrangler types` would generate the full set
interface Bindings {
	MUSIC?: Kv;
}
interface Context {
	waitUntil(promise: Promise<unknown>): void;
}

type Handle = (
	request: Request,
	env: Bindings,
	ctx: Context,
) => Promise<Response>;

export default {
	fetch(request: Request, env: Bindings, ctx: Context) {
		useMusicKv(env.MUSIC);
		return (handle as unknown as Handle)(request, env, ctx);
	},
	scheduled(_controller: unknown, env: Bindings, ctx: Context) {
		useMusicKv(env.MUSIC);
		ctx.waitUntil(syncMusicStore());
	},
};
