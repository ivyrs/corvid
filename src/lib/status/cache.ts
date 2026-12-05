// every status source is cached, so a busy page doesn't hammer (and get rate
// limited by) the upstream apis. values live in this isolate's memory and in
// the colo's Cache API, which other isolates share. an entry is fresh for
// `ttl` seconds; after that it's refetched, but if the refetch fails the last
// good value is served for up to `STALE_FOR` more seconds.
//
// only plain JSON is shared between requests: workerd won't let one request
// await i/o (like an in-flight fetch) that belongs to another.

const STALE_FOR = 60 * 60;
// the Cache API wants a URL key; nothing is ever routed here
const KEY_PREFIX = "https://ivyro.se/_status-cache/";

interface Entry<T> {
	at: number;
	value: T;
}

const memory = new Map<string, Entry<unknown>>();

async function openCache(): Promise<Cache | undefined> {
	try {
		return await globalThis.caches?.open("corvid-status");
	} catch {
		// workers.dev has no Cache API; memory still works
		return undefined;
	}
}

const isFresh = (entry: Entry<unknown>, ttl: number) =>
	Date.now() - entry.at < ttl * 1000;

export async function cached<T>(
	key: string,
	ttl: number,
	load: () => Promise<T>,
): Promise<T> {
	let stale = memory.get(key) as Entry<T> | undefined;
	if (stale && isFresh(stale, ttl)) return stale.value;

	const cache = await openCache();
	const url = KEY_PREFIX + encodeURIComponent(key);

	const shared = await cache?.match(url).catch(() => undefined);
	if (shared) {
		const entry = (await shared.json()) as Entry<T>;
		if (!stale || entry.at > stale.at) stale = entry;
		if (isFresh(entry, ttl)) {
			memory.set(key, entry);
			return entry.value;
		}
	}

	try {
		const entry: Entry<T> = { at: Date.now(), value: await load() };
		memory.set(key, entry);
		await cache
			?.put(
				url,
				new Response(JSON.stringify(entry), {
					headers: {
						"content-type": "application/json",
						"cache-control": `max-age=${ttl + STALE_FOR}`,
					},
				}),
			)
			.catch(() => undefined);
		return entry.value;
	} catch (error) {
		if (stale && Date.now() - stale.at < (ttl + STALE_FOR) * 1000) {
			console.warn(`status: serving stale ${key}:`, error);
			return stale.value;
		}
		throw error;
	}
}
