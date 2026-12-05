// Fetches every teal.fm play from my PDS and writes the precomputed /music
// data to public/_music/ (gitignored), which the build ships as static
// assets. `pnpm build` runs it first; run it alone with `pnpm music`.
//
//   node scripts/music.ts [--full]
//
// listRecords pages through a collection 100 records at a time, newest
// first, so ~2000 sequential requests. Record keys are TIDs (timestamps), so
// the walk is split into time slices that run in parallel, each starting from
// a cursor at its upper end. Normalised plays are cached in
// node_modules/.cache: within CACHE_FOR of a full walk, a run only picks up
// what's new (--full forces a fresh walk).

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { precompute } from "../src/lib/music/precompute.ts";
import { normalizePlay, type Play } from "../src/lib/music/stats.ts";

const PDS = "https://pds.houseplants.cloud";
const DID = "did:plc:rndwtx2r3tgd6avvc3ix6clz";
// fm.teal.alpha.feed.play is deprecated, but unmigrated history lives there
const COLLECTIONS = ["fm.teal.feed.play", "fm.teal.alpha.feed.play"];
const SLICES = 16;
const CACHE = "node_modules/.cache/corvid-music/plays.json";
const CACHE_FOR = 6 * 60 * 60 * 1000;
const OUT = "public/_music";
const USER_AGENT = "corvid build (+https://ivyro.se)";

const { values: args } = parseArgs({
	options: { full: { type: "boolean", default: false } },
});

interface RepoRecord {
	uri: string;
	value: unknown;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let requests = 0;

async function listPage(
	collection: string,
	{
		cursor,
		reverse = false,
		limit = 100,
	}: { cursor?: string; reverse?: boolean; limit?: number } = {},
): Promise<{ records: RepoRecord[]; cursor?: string }> {
	const u = new URL(PDS + "/xrpc/com.atproto.repo.listRecords");
	u.searchParams.set("repo", DID);
	u.searchParams.set("collection", collection);
	u.searchParams.set("limit", String(limit));
	if (cursor) u.searchParams.set("cursor", cursor);
	if (reverse) u.searchParams.set("reverse", "true");
	for (let attempt = 0; ; attempt++) {
		requests++;
		try {
			const res = await fetch(u, {
				headers: {
					accept: "application/json",
					"user-agent": USER_AGENT,
				},
				signal: AbortSignal.timeout(30000),
			});
			if (res.status === 400) return { records: [] };
			if (res.ok) {
				const j = (await res.json()) as {
					records?: RepoRecord[];
					cursor?: string;
				};
				return { records: j.records ?? [], cursor: j.cursor };
			}
			if (res.status !== 429 && res.status < 500)
				throw new Error(`${res.status} listing ${collection}`);
			if (attempt >= 5)
				throw new Error(`${res.status} listing ${collection}`);
			await sleep(
				Number(res.headers.get("retry-after")) * 1000 ||
					1000 * 2 ** attempt,
			);
		} catch (error) {
			if (attempt >= 5) throw error;
			await sleep(1000 * 2 ** attempt);
		}
	}
}

// ---- tids --------------------------------------------------------------------

const B32 = "234567abcdefghijklmnopqrstuvwxyz";
const TID_RE = /^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/;
const rkeyOf = (uri: string) => uri.split("/").pop()!;

function tidMicros(tid: string): bigint {
	let v = 0n;
	for (const c of tid) v = v * 32n + BigInt(B32.indexOf(c));
	return v >> 10n;
}
function tidAt(micros: bigint): string {
	let v = micros << 10n;
	let s = "";
	for (let i = 0; i < 13; i++) {
		s = B32[Number(v % 32n)] + s;
		v /= 32n;
	}
	return s;
}

// ---- walking -----------------------------------------------------------------

/** records with rkeys in [lower, upper), newest first (null: unbounded) */
async function walk(
	collection: string,
	upper: string | null,
	lower: string | null,
): Promise<RepoRecord[]> {
	const out: RepoRecord[] = [];
	let cursor = upper ?? undefined;
	for (;;) {
		const page = await listPage(collection, { cursor });
		for (const r of page.records) {
			if (lower && rkeyOf(r.uri) < lower) return out;
			out.push(r);
		}
		if (!page.cursor || !page.records.length) return out;
		cursor = page.cursor;
	}
}

async function walkAll(collection: string): Promise<RepoRecord[]> {
	const [newest, oldest] = await Promise.all([
		listPage(collection, { limit: 1 }),
		listPage(collection, { limit: 1, reverse: true }),
	]);
	const hi = newest.records[0] && rkeyOf(newest.records[0].uri);
	const lo = oldest.records[0] && rkeyOf(oldest.records[0].uri);
	if (!hi || !lo) return [];
	if (!TID_RE.test(hi) || !TID_RE.test(lo) || hi === lo)
		return walk(collection, null, null);
	const a = tidMicros(lo);
	const b = tidMicros(hi) + 1n;
	const step = (b - a) / BigInt(SLICES) + 1n;
	// slice i covers [a + i*step, a + (i+1)*step); the top one is open-ended, the bottom one runs to the end
	const bounds = Array.from({ length: SLICES }, (_, i) => ({
		upper: i === SLICES - 1 ? null : tidAt(a + BigInt(i + 1) * step),
		lower: i === 0 ? null : tidAt(a + BigInt(i) * step),
	}));
	const parts = await Promise.all(
		bounds.map((s) => walk(collection, s.upper, s.lower)),
	);
	return parts.reverse().flat();
}

/** newest records down to the first already cached one */
async function topUp(
	collection: string,
	known: Set<string>,
): Promise<RepoRecord[]> {
	const out: RepoRecord[] = [];
	let cursor: string | undefined;
	for (;;) {
		const page = await listPage(collection, { cursor });
		for (const r of page.records) {
			if (known.has(collection + "/" + rkeyOf(r.uri))) return out;
			out.push(r);
		}
		if (!page.cursor || !page.records.length) return out;
		cursor = page.cursor;
	}
}

// ---- main --------------------------------------------------------------------

interface Cache {
	walkedAt: number;
	plays: Play[];
}

function readCache(): Cache | null {
	try {
		return JSON.parse(readFileSync(CACHE, "utf8")) as Cache;
	} catch {
		return null;
	}
}

const started = Date.now();
let cache = args.full ? null : readCache();
if (cache && started - cache.walkedAt > CACHE_FOR) cache = null;

let plays: Play[];
if (cache) {
	const known = new Set(cache.plays.map((p) => p.id!));
	const fresh = (
		await Promise.all(
			COLLECTIONS.map(async (col) =>
				(await topUp(col, known)).map((r) =>
					normalizePlay(r.value, col + "/" + rkeyOf(r.uri)),
				),
			),
		)
	).flat();
	plays = [...fresh.filter((p): p is Play => !!p), ...cache.plays];
	console.log(
		`music: ${fresh.length} new plays on top of the cache (${requests} requests)`,
	);
} else {
	const records = await Promise.all(
		COLLECTIONS.map(async (col) => ({ col, records: await walkAll(col) })),
	);
	plays = records.flatMap(({ col, records }) =>
		records
			.map((r) => normalizePlay(r.value, col + "/" + rkeyOf(r.uri)))
			.filter((p): p is Play => !!p),
	);
	console.log(
		`music: walked ${records.map((r) => `${r.records.length} ${r.col}`).join(", ")} in ${((Date.now() - started) / 1000).toFixed(1)}s (${requests} requests)`,
	);
	mkdirSync(dirname(CACHE), { recursive: true });
	writeFileSync(
		CACHE,
		JSON.stringify({ walkedAt: started, plays } satisfies Cache),
	);
}

const t0 = Date.now();
const out = precompute(plays);
rmSync(OUT, { recursive: true, force: true });
let bytes = 0;
for (const [path, value] of out) {
	const file = join("public", path);
	mkdirSync(dirname(file), { recursive: true });
	const json = JSON.stringify(value);
	bytes += json.length;
	writeFileSync(file, json);
}
console.log(
	`music: wrote ${out.size} files (${(bytes / 1e6).toFixed(1)} MB) to ${OUT} in ${((Date.now() - t0) / 1000).toFixed(1)}s`,
);
