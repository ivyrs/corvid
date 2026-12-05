// The precomputed /music data: what scripts/music.ts writes to
// public/_music/ (served as static assets), and how pages read it back.
// Each page needs one or two of these files, small enough to parse well
// inside the free plan's 10ms of CPU.

import type { Step } from "./cal.ts";
import type { Entry, Kind, Play } from "./stats.ts";

export const ROOT = "/_music";

// entity records are sharded by key, ~150 KB a file
export const SHARDS: Record<Kind, number> = {
	artist: 64,
	track: 64,
	album: 64,
};
// entries kept per kind in a period's chart; all time is complete, in pages
export const CHART_CAP = 100;
export const PAGE = 100;

export const paths = {
	meta: () => `${ROOT}/meta.json`,
	search: () => `${ROOT}/search.json`,
	// a year, month or week's charts, or alltime (first page of each kind).
	// a day's are worked out from its month's plays
	chart: (spec: string) => `${ROOT}/charts/${spec}.json`,
	// all time, page >= 2
	page: (kind: Kind, page: number) =>
		`${ROOT}/charts/alltime/${kind}-${page}.json`,
	entity: (kind: Kind, shard: number) => `${ROOT}/${kind}/${shard}.json`,
	// every play in one month, newest first
	month: (month: string) => `${ROOT}/plays/${month}.json`,
};

export function shardOf(kind: Kind, key: string): number {
	let h = 2166136261;
	for (let i = 0; i < key.length; i++)
		h = Math.imul(h ^ key.charCodeAt(i), 16777619);
	return (h >>> 0) % SHARDS[kind];
}

// ---- entries -----------------------------------------------------------------

export interface EntryJson {
	n: string;
	c: number;
	r: number;
	// track: artists; album: artist
	a?: string[] | string;
	// track: album
	al?: string | null;
	cv?: string[];
}

export function encEntry(e: Entry): EntryJson {
	const j: EntryJson = { n: e.name, c: e.count, r: e.rank };
	if (e.kind === "track") {
		j.a = e.artists;
		if (e.album) j.al = e.album;
	} else if (e.kind === "album") j.a = e.artist;
	if (e.covers?.length) j.cv = e.covers.slice(0, 2);
	return j;
}

export function decEntry(kind: Kind, j: EntryJson): Entry {
	const base = { key: "", name: j.n, count: j.c, rank: j.r, covers: j.cv };
	if (kind === "track")
		return {
			...base,
			kind,
			artists: (j.a as string[]) ?? [],
			album: j.al ?? null,
		};
	if (kind === "album")
		return { ...base, kind, artist: (j.a as string) ?? "" };
	return { ...base, kind };
}

export interface ChartJson {
	// how many entries the full chart has (lists stop at CHART_CAP)
	total: Record<Kind, number>;
	artist: EntryJson[];
	track: EntryJson[];
	album: EntryJson[];
}

// ---- plays -------------------------------------------------------------------

/** [title, artists, album, release mbid, origin url, service] */
export type Variant = [
	string,
	string[],
	string | null,
	string | null,
	string | null,
	string | null,
];

/**
 * Plays, newest first. `t` (unix seconds) and `d` (day numbers) are delta
 * encoded: the first is absolute, then each is how much earlier than the one
 * before. `k` indexes `x`.
 */
export interface PlayList {
	x: Variant[];
	t: number[];
	d: number[];
	k: number[];
}

/** a play as pages use it: its london day number attached */
export type DayPlay = Play & { day: number };

export function encPlays(plays: DayPlay[]): PlayList {
	const x: Variant[] = [];
	const ids = new Map<string, number>();
	const out: PlayList = { x, t: [], d: [], k: [] };
	let pt = 0;
	let pd = 0;
	plays.forEach((p, i) => {
		const v: Variant = [
			p.track,
			p.artists,
			p.album,
			p.releaseMbId,
			p.originUrl,
			p.service,
		];
		const key = JSON.stringify(v);
		let k = ids.get(key);
		if (k === undefined) ids.set(key, (k = x.push(v) - 1));
		const t = Math.round(p.time / 1000);
		out.t.push(i ? pt - t : t);
		out.d.push(i ? pd - p.day : p.day);
		out.k.push(k);
		pt = t;
		pd = p.day;
	});
	return out;
}

/** absolute day numbers of every play, newest first */
export function daysOf(list: PlayList): Int32Array {
	const out = new Int32Array(list.d.length);
	let d = 0;
	for (let i = 0; i < out.length; i++)
		out[i] = d = i ? d - list.d[i] : list.d[i];
	return out;
}

/** plays i in [from, to) as objects */
export function playsOf(
	list: PlayList,
	from = 0,
	to = list.t.length,
): DayPlay[] {
	const out: DayPlay[] = [];
	let t = 0;
	let d = 0;
	for (let i = 0; i < Math.min(to, list.t.length); i++) {
		t = i ? t - list.t[i] : list.t[i];
		d = i ? d - list.d[i] : list.d[i];
		if (i < from) continue;
		const [track, artists, album, releaseMbId, originUrl, service] =
			list.x[list.k[i]];
		out.push({
			id: null,
			time: t * 1000,
			day: d,
			track,
			artists,
			album,
			duration: null,
			releaseMbId,
			originUrl,
			service,
		});
	}
	return out;
}

// ---- files -------------------------------------------------------------------

export interface Meta {
	v: 1;
	builtAt: number;
	// play times (ms)
	newest: number;
	oldest: number;
	total: number;
	// seconds, over plays with a known length
	listened: number;
	library: Record<Kind, number>;
	// plays per day from day number `first`
	first: number;
	days: number[];
}

/** [day number of the bucket, rank, plays] where the entity charted */
export type PerfRow = [number, number, number];

export interface EntityJson {
	n: string;
	// track: artists; album: artist
	a?: string[] | string;
	c: number;
	r: number;
	cv?: string[];
	// seconds listened, over plays with a known length
	l: number;
	p: PlayList;
	perf: Partial<Record<Step, PerfRow[]>>;
	// all time: an artist's tracks, albums and the artists it shares tracks
	// with; an album's tracks
	top?: {
		track?: EntryJson[];
		album?: EntryJson[];
		with?: [string, number][];
	};
}

export interface SearchJson {
	artist: [string, number][];
	track: [string, string[], number][];
	album: [string, string, number][];
}
