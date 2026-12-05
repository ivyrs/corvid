// My teal.fm plays, for /music. There are a couple of hundred thousand, far too
// many to walk on every request (that's ~2000 listRecords pages), so a copy
// is kept:
//
// - in KV (the MUSIC binding), as a gzipped, string-deduplicated snapshot.
//   The cron trigger in src/worker.ts keeps it current: every few minutes it
//   picks up new plays, and once a week walks the whole repo again to notice
//   deletions. A walk runs in steps with checkpoints, so the first one (on an
//   empty KV) spreads over a few runs;
// - in this isolate's memory, loaded from KV, topped up with the newest page
//   after rendering (stale-while-revalidate), and reloaded when the cron has
//   written something newer.
//
// Where no cron runs (`astro dev`, preview versions), pages carry an
// unfinished walk forward themselves, a little per request.
//
// Deletions are noticed per page: listRecords returns every record whose rkey
// falls between the page's ends, so anything cached in that span that isn't on
// the page has gone.

import { IVY_DID, IVY_HANDLE, IVY_PDS } from "~/lib/status/atproto";
import { author } from "~/site.config";
import { makeCtx } from "./context";
import * as st from "./stats";
import type { Play } from "./stats";
import type { Ctx } from "./views";

// fm.teal.feed.play is the production lexicon. fm.teal.alpha.feed.play is
// deprecated, but history that was never migrated still lives there, so it's
// read too; copies present in both are deduplicated in buildIndex.
export const COLLECTIONS = ["fm.teal.feed.play", "fm.teal.alpha.feed.play"];

// in memory, check for new plays this often
const TOP_UP_EVERY = 60 * 1000;
// and whether the cron has saved a newer snapshot this often
const RELOAD_CHECK_EVERY = 60 * 1000;
// walk the whole repo again (picks up deletions) this often
const RESYNC_EVERY = 7 * 24 * 60 * 60 * 1000;
// a walk is unfinished and nothing has been saved for this long: no cron is
// running (`astro dev`, or a preview version, which never gets cron calls),
// so pages walk instead
const CRON_QUIET_AFTER = 10 * 60 * 1000;

const KV_SNAPSHOT = "music:snapshot";
const KV_SAVED_AT = "music:saved-at";
const KV_CRON_AT = "music:cron-saved-at";

const USER_AGENT = "corvid (+https://ivyro.se)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- the store ---------------------------------------------------------------

/** walk progress per collection: null = start at the newest, string = cursor, true = done */
type Cursor = string | null | true;
interface Walk {
	startedAt: number;
	cursors: Cursor[];
}

class Store {
	// "<collection index>:<rkey>" → play
	plays = new Map<string, Play>();
	// every cached rkey per collection, newest first (tids sort as strings).
	// a walk's pages arrive in this order, so they mostly just append
	rkeys: string[][] = COLLECTIONS.map(() => []);
	// when the newest plays were last checked
	syncedAt: number | null = null;
	// when the last complete walk started
	fullAt: number | null = null;
	walk: Walk | null = null;
	// bumped on every change to plays
	version = 0;
	// newest snapshot this reflects (KV_SAVED_AT), and `version` as of then
	savedAt = 0;
	savedVersion = 0;
	// when the cron last saved (KV_CRON_AT)
	cronSavedAt = 0;

	get complete() {
		return this.fullAt != null;
	}

	/** first index in rkeys[ci] whose rkey is below rk */
	private below(ci: number, rk: string) {
		const a = this.rkeys[ci];
		let lo = 0;
		let hi = a.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (a[mid] >= rk) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	has(ci: number, rk: string) {
		return this.plays.has(ci + ":" + rk);
	}

	/** add plays not cached yet; `fresh` is newest first */
	private insert(ci: number, fresh: [string, Play][]) {
		if (!fresh.length) return;
		for (const [rk, play] of fresh) this.plays.set(ci + ":" + rk, play);
		const add = fresh.map(([rk]) => rk);
		const a = this.rkeys[ci];
		if (!a.length || add[0] < a[a.length - 1]) {
			for (const rk of add) a.push(rk);
		} else if (add[add.length - 1] > a[0]) {
			this.rkeys[ci] = add.concat(a);
		} else {
			const out: string[] = [];
			let i = 0;
			let j = 0;
			while (i < a.length || j < add.length)
				out.push(
					j >= add.length || (i < a.length && a[i] > add[j])
						? a[i++]
						: add[j++],
				);
			this.rkeys[ci] = out;
		}
		this.version++;
	}

	/** drop cached plays with lower <= rkey < upper (null: unbounded) that aren't in `keep` */
	private prune(
		ci: number,
		lower: string | null,
		upper: string | null,
		keep: Set<string>,
	) {
		const a = this.rkeys[ci];
		const from = upper == null ? 0 : this.below(ci, upper);
		const to = lower == null ? a.length : this.below(ci, lower);
		const gone = a.slice(from, to).filter((rk) => !keep.has(rk));
		if (!gone.length) return 0;
		const goneSet = new Set(gone);
		this.rkeys[ci] = a.filter((rk) => !goneSet.has(rk));
		for (const rk of gone) this.plays.delete(ci + ":" + rk);
		this.version++;
		return gone.length;
	}

	/**
	 * Merge one listRecords page (newest first) that started below `upper`
	 * (null: the top). `last`: there are no more pages after it.
	 */
	applyPage(
		ci: number,
		records: RepoRecord[],
		upper: string | null,
		last: boolean,
	) {
		let known = 0;
		const seen = new Set<string>();
		const fresh: [string, Play][] = [];
		for (const r of records) {
			const rk = r.uri.split("/").pop()!;
			if (seen.has(rk)) continue;
			seen.add(rk);
			if (this.has(ci, rk)) {
				known++;
				continue;
			}
			const play = st.normalizePlay(r.value, ci + ":" + rk);
			if (play) fresh.push([rk, play]);
		}
		// listRecords is newest first already; make sure, the merge relies on it
		fresh.sort((x, y) => (x[0] < y[0] ? 1 : x[0] > y[0] ? -1 : 0));
		this.insert(ci, fresh);
		const lower = last
			? null
			: (records.at(-1)?.uri.split("/").pop() ?? null);
		const removed = this.prune(ci, lower, upper, seen);
		return { fresh: fresh.length, known, removed };
	}
}

// ---- snapshot (de)serialisation ----------------------------------------------

// per play, `STRIDE` numbers in `data`: time, track, artist list, album,
// duration, release mbid, origin url, service. strings are indices into
// `strings` (-1 for null), artist lists into `lists`.
const STRIDE = 8;

interface Snapshot {
	v: 1;
	syncedAt: number | null;
	fullAt: number | null;
	walk: Walk | null;
	strings: string[];
	lists: number[][];
	// per collection, newest first; plays in `data` follow the same order
	rkeys: string[][];
	data: number[];
}

function pack(store: Store): Snapshot {
	const strings: string[] = [];
	const stringIds = new Map<string, number>();
	const str = (s: string | null) => {
		if (s == null) return -1;
		let i = stringIds.get(s);
		if (i === undefined) stringIds.set(s, (i = strings.push(s) - 1));
		return i;
	};
	const lists: number[][] = [];
	const listIds = new Map<string, number>();
	const list = (artists: string[]) => {
		const ids = artists.map(str);
		const key = ids.join(",");
		let i = listIds.get(key);
		if (i === undefined) listIds.set(key, (i = lists.push(ids) - 1));
		return i;
	};
	const data: number[] = [];
	store.rkeys.forEach((rks, ci) => {
		for (const rk of rks) {
			const p = store.plays.get(ci + ":" + rk)!;
			data.push(
				p.time,
				str(p.track),
				list(p.artists),
				str(p.album),
				p.duration ?? 0,
				str(p.releaseMbId),
				str(p.originUrl),
				str(p.service),
			);
		}
	});
	return {
		v: 1,
		syncedAt: store.syncedAt,
		fullAt: store.fullAt,
		walk: store.walk,
		strings,
		lists,
		rkeys: store.rkeys,
		data,
	};
}

function unpack(snap: Snapshot): Store {
	const store = new Store();
	const { strings, data } = snap;
	const str = (i: number) => (i < 0 ? null : strings[i]);
	// shared, so a few hundred thousand plays reuse a few thousand arrays
	const lists = snap.lists.map((ids) => ids.map((i) => strings[i]));
	let o = 0;
	snap.rkeys.forEach((rks, ci) => {
		store.rkeys[ci] = rks;
		for (const rk of rks) {
			store.plays.set(ci + ":" + rk, {
				id: ci + ":" + rk,
				time: data[o],
				track: strings[data[o + 1]],
				artists: lists[data[o + 2]],
				album: str(data[o + 3]),
				duration: data[o + 4] || null,
				releaseMbId: str(data[o + 5]),
				originUrl: str(data[o + 6]),
				service: str(data[o + 7]),
			});
			o += STRIDE;
		}
	});
	store.syncedAt = snap.syncedAt;
	store.fullAt = snap.fullAt;
	store.walk = snap.walk;
	return store;
}

const gzip = (text: string) =>
	new Response(
		new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")),
	).arrayBuffer();
const gunzip = (buf: ArrayBuffer) =>
	new Response(
		new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")),
	).text();

// ---- KV ----------------------------------------------------------------------

export interface Kv {
	get(key: string, type: "text"): Promise<string | null>;
	get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
	put(key: string, value: string | ArrayBuffer): Promise<void>;
}

// the MUSIC namespace, handed over by src/worker.ts on every request and cron
// run. without one (a deployment that lacks it), the copy lives in memory only
let binding: Kv | undefined;
export function useMusicKv(ns: Kv | undefined) {
	binding = ns;
}
const kv = () => binding;

async function numberInKv(key: string): Promise<number> {
	const v = await kv()
		?.get(key, "text")
		.catch(() => null);
	return Number(v) || 0;
}
const savedAtInKv = () => numberInKv(KV_SAVED_AT);

async function loadFromKv(): Promise<Store | null> {
	const ns = kv();
	if (!ns) return null;
	try {
		const [savedAt, cronSavedAt, buf] = await Promise.all([
			savedAtInKv(),
			numberInKv(KV_CRON_AT),
			ns.get(KV_SNAPSHOT, "arrayBuffer"),
		]);
		if (!buf) return null;
		const snap = JSON.parse(await gunzip(buf)) as Snapshot;
		if (snap.v !== 1) return null;
		const store = unpack(snap);
		store.savedAt = savedAt;
		store.cronSavedAt = cronSavedAt;
		return store;
	} catch (error) {
		console.error("music: couldn't load the snapshot from KV:", error);
		return null;
	}
}

async function saveToKv(store: Store, fromCron: boolean) {
	const ns = kv();
	if (!ns) return;
	const savedAt = Date.now();
	const version = store.version;
	await ns.put(KV_SNAPSHOT, await gzip(JSON.stringify(pack(store))));
	await ns.put(KV_SAVED_AT, String(savedAt));
	if (fromCron) {
		await ns.put(KV_CRON_AT, String(savedAt));
		store.cronSavedAt = savedAt;
	}
	store.savedAt = savedAt;
	store.savedVersion = version;
}

// ---- my PDS ------------------------------------------------------------------

interface RepoRecord {
	uri: string;
	value: unknown;
}

interface Page {
	records: RepoRecord[];
	cursor?: string;
}

/** one page of a collection, newest first, below `cursor`. retries 429s, 5xx and network errors */
async function listPage(
	collection: string,
	cursor: string | null,
): Promise<Page> {
	const u = new URL(IVY_PDS + "/xrpc/com.atproto.repo.listRecords");
	u.searchParams.set("repo", IVY_DID);
	u.searchParams.set("collection", collection);
	u.searchParams.set("limit", "100");
	if (cursor) u.searchParams.set("cursor", cursor);
	for (let attempt = 0; ; attempt++) {
		let res: Response | undefined;
		try {
			res = await fetch(u, {
				headers: {
					accept: "application/json",
					"user-agent": USER_AGENT,
				},
				signal: AbortSignal.timeout(10000),
			});
		} catch (error) {
			if (attempt >= 3) throw error;
		}
		if (res) {
			// some PDS implementations 400 an unknown collection
			if (res.status === 400) return { records: [] };
			if (res.ok) {
				const j = (await res.json()) as Page;
				return { records: j.records ?? [], cursor: j.cursor };
			}
			if ((res.status !== 429 && res.status < 500) || attempt >= 3)
				throw new Error(`${res.status} listing ${collection}`);
		}
		const wait =
			Number(res?.headers.get("retry-after")) * 1000 ||
			500 * 2 ** attempt;
		await sleep(Math.min(wait, 10000));
	}
}

// ---- syncing -----------------------------------------------------------------

/**
 * New plays: pages from the top until one has something cached already. If
 * that runs past the deadline there's a gap behind the newest plays, which a
 * walk fills.
 */
async function topUp(store: Store, deadline: number) {
	await Promise.all(
		COLLECTIONS.map(async (col, ci) => {
			// an empty collection is filled by walking, not here
			const empty = !store.rkeys[ci].length;
			let cursor: string | null = null;
			for (;;) {
				const page = await listPage(col, cursor);
				const r = store.applyPage(
					ci,
					page.records,
					cursor,
					!page.cursor,
				);
				if (r.known || !page.cursor || empty) return;
				if (Date.now() > deadline) {
					store.walk ??= {
						startedAt: Date.now(),
						cursors: COLLECTIONS.map(() => null),
					};
					return;
				}
				cursor = page.cursor;
			}
		}),
	);
	store.syncedAt = Date.now();
}

/** Continue (or start, when due) the walk through everything, until `deadline`. */
async function walkOn(store: Store, deadline: number) {
	if (
		!store.walk &&
		(store.fullAt == null || Date.now() - store.fullAt > RESYNC_EVERY)
	)
		store.walk = {
			startedAt: Date.now(),
			cursors: COLLECTIONS.map(() => null),
		};
	const walk = store.walk;
	if (!walk) return false;
	await Promise.all(
		COLLECTIONS.map(async (col, ci) => {
			while (walk.cursors[ci] !== true && Date.now() < deadline) {
				const cursor = walk.cursors[ci] as string | null;
				const page = await listPage(col, cursor);
				store.applyPage(ci, page.records, cursor, !page.cursor);
				walk.cursors[ci] = page.cursor ?? true;
			}
		}),
	);
	if (walk.cursors.every((c) => c === true)) {
		store.fullAt = walk.startedAt;
		store.walk = null;
	}
	return true;
}

// ---- for pages and the cron --------------------------------------------------

let state: Store | null = null;
// a sync is in flight in this isolate. plain state, not a promise: workerd
// won't let one request await another's i/o
let syncing = false;
let reloadCheckedAt = 0;
let view: { version: number; ctx: Ctx } | null = null;

// like the homepage's /proc block: ivy@ivyro.se
const whoami = `${author.name.split(" ")[0]}@${IVY_HANDLE}`;

export interface Music {
	ctx: Ctx;
	// when the newest plays were last checked
	syncedAt: number | null;
	// the first walk through my history hasn't finished: plays are missing
	importing: boolean;
}

async function freshState(): Promise<Store> {
	if (!state) {
		state = (await loadFromKv()) ?? new Store();
		reloadCheckedAt = Date.now();
	} else if (!syncing && Date.now() - reloadCheckedAt > RELOAD_CHECK_EVERY) {
		reloadCheckedAt = Date.now();
		// the cron saved something newer (it might have noticed deletions)
		if ((await savedAtInKv()) > state.savedAt) {
			const loaded = await loadFromKv();
			if (loaded && !syncing) state = loaded;
		}
	}
	return state;
}

async function sync(
	store: Store,
	{ topUpFor = 0, walkFor = 0, save = false, fromCron = false },
) {
	syncing = true;
	const start = Date.now();
	try {
		if (topUpFor) await topUp(store, start + topUpFor);
		const walked = walkFor
			? await walkOn(store, Date.now() + walkFor)
			: false;
		if (save && (walked || store.version !== store.savedVersion))
			await saveToKv(store, fromCron);
	} catch (error) {
		console.error("music: sync failed:", error);
	} finally {
		syncing = false;
	}
}

/**
 * Everything a /music page needs. Renders from what's cached; if that's more
 * than a minute old, checks for new plays after the response (`waitUntil`),
 * or before rendering when there's nothing at all yet.
 */
export async function getMusic(
	waitUntil: (promise: Promise<unknown>) => void,
): Promise<Music> {
	const store = await freshState();
	// the cron does the long walk in production. without one, pages walk (and
	// save) a little each time instead, within waitUntil's 30s
	const noCron =
		import.meta.env.DEV ||
		(!store.complete && Date.now() - store.cronSavedAt > CRON_QUIET_AFTER);
	const walking = noCron && !store.complete;
	const stale = !store.syncedAt || Date.now() - store.syncedAt > TOP_UP_EVERY;
	if ((stale || walking) && !syncing) {
		const job = sync(store, {
			topUpFor: stale ? 3000 : 0,
			walkFor: noCron ? 20000 : 0,
			save: noCron,
		});
		waitUntil(job);
		// with nothing cached at all, wait (a little) for the first page
		if (!store.plays.size) await Promise.race([job, sleep(8000)]);
	}
	if (view?.version !== store.version || !view)
		view = {
			version: store.version,
			ctx: makeCtx(st.buildIndex([...store.plays.values()]), whoami),
		};
	return {
		ctx: view.ctx,
		syncedAt: store.syncedAt,
		importing: !store.complete,
	};
}

/** the cron: new plays, then a few minutes of walking, then a checkpoint in KV */
export async function syncMusicStore(walkFor = 4 * 60 * 1000) {
	// this isolate's copy has the latest top-ups, but another isolate's run
	// may have saved a walk further along since it was loaded
	const newer = !state || (await savedAtInKv()) > state.savedAt;
	const store = (newer && (await loadFromKv())) || state || new Store();
	state = store;
	await sync(store, { topUpFor: 20000, walkFor, save: true, fromCron: true });
}
