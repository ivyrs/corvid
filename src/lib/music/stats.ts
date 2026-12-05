// Pure aggregation over teal.fm play records: no DOM, no network.
// Ported from teal-ui, my maloja-style stats dashboard.

export const DAY = 86400000;

export type Kind = "artist" | "track" | "album";
export type Step = "day" | "week" | "month" | "year";

export interface Play {
	id: string | null;
	time: number;
	track: string;
	artists: string[];
	album: string | null;
	duration: number | null;
	releaseMbId: string | null;
	originUrl: string | null;
	service: string | null;
}

interface EntryBase {
	key: string;
	name: string;
	count: number;
	rank: number;
}
export interface ArtistEntry extends EntryBase {
	kind: "artist";
}
export interface TrackEntry extends EntryBase {
	kind: "track";
	artists: string[];
	album: string | null;
}
export interface AlbumEntry extends EntryBase {
	kind: "album";
	artist: string;
}
export type Entry = ArtistEntry | TrackEntry | AlbumEntry;
export type EntryOf<K extends Kind> = Extract<Entry, { kind: K }>;

export interface Range {
	spec: string;
	from: number;
	to: number;
	step: Step | null;
	label: string;
}

export interface Bucket {
	from: number;
	to: number;
	count: number;
	spec: string;
	label: string;
}

export interface PerformanceRow extends Bucket {
	rank: number | null;
}

export interface Index {
	// newest first
	plays: Play[];
	// candidate release mbids per entity key, most-played first
	covers: Record<Kind, Map<string, string[]>>;
}

const MBID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function cleanMbid(s: unknown): string | null {
	if (typeof s !== "string") return null;
	const m = s.match(MBID_RE);
	return m ? m[0].toLowerCase() : null;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function hostOf(uri: string): string | null {
	try {
		return new URL(uri).hostname.replace(/^www\./, "");
	} catch {
		return null;
	}
}

/**
 * Turn a raw fm.teal.feed.play record value into a compact play, or null if
 * unusable. Also accepts the deprecated fm.teal.alpha.feed.play shape
 * (originUrl, musicServiceBaseDomain).
 */
export function normalizePlay(value: unknown, id?: string | null): Play | null {
	if (!value || typeof value !== "object") return null;
	const v = value as Record<string, unknown>;
	const track = str(v.trackName);
	if (!track) return null;
	const time = Date.parse(str(v.playedTime));
	if (!Number.isFinite(time)) return null;

	let artists: string[] = [];
	if (Array.isArray(v.artists))
		artists = v.artists
			.map((a: unknown) =>
				str(a && (a as Record<string, unknown>).artistName),
			)
			.filter(Boolean);
	if (!artists.length && Array.isArray(v.artistNames))
		artists = v.artistNames.map(str).filter(Boolean);
	if (!artists.length) artists = ["Unknown Artist"];
	artists = [...new Map(artists.map((a) => [norm(a), a])).values()];

	const origin = str(v.originUri) || str(v.originUrl);
	const duration = v.duration;
	return {
		id: id ?? null,
		time,
		track,
		artists,
		album: str(v.releaseName) || null,
		duration:
			typeof duration === "number" &&
			Number.isFinite(duration) &&
			duration > 0
				? duration
				: null,
		releaseMbId: cleanMbid(v.releaseMbId),
		originUrl: /^https?:\/\//i.test(origin) ? origin : null,
		service:
			hostOf(str(v.musicServiceUri)) ||
			str(v.musicServiceBaseDomain) ||
			hostOf(origin) ||
			null,
	};
}

// ---- identity keys -----------------------------------------------------------

// called for every play's artists and title, again and again: memoised
// (bounded) since the same few thousand names come round constantly
const normed = new Map<string, string>();
export function norm(s: string): string {
	let n = normed.get(s);
	if (n === undefined) {
		n = String(s)
			.normalize("NFKC")
			.toLowerCase()
			.replace(/\s+/g, " ")
			.trim();
		if (normed.size > 200000) normed.clear();
		normed.set(s, n);
	}
	return n;
}
export const artistKey = (name: string) => norm(name);
export const trackKeyOf = (title: string, artists: string[]) =>
	artists.map(norm).sort().join("\u001f") + "\u001e" + norm(title);
export const trackKey = (p: Play) => trackKeyOf(p.track, p.artists);
export const albumKeyOf = (title: string, artist: string) =>
	norm(artist) + "\u001e" + norm(title);
export const albumKey = (p: Play) =>
	p.album ? albumKeyOf(p.album, p.artists[0]) : null;

export const hasArtist = (p: Play, key: string) =>
	p.artists.some((a) => artistKey(a) === key);

// ---- time --------------------------------------------------------------------

// pages render on the worker, which runs in UTC: days, weeks and years are
// mine, in London. offsets only change on the hour, so they're memoised per
// quarter hour (bounded; cleared when it fills up)
export const TIME_ZONE = "Europe/London";
export const LOCALE = "en-GB";

const partsFmt = new Intl.DateTimeFormat("en-US", {
	timeZone: TIME_ZONE,
	hourCycle: "h23",
	year: "numeric",
	month: "numeric",
	day: "numeric",
	hour: "numeric",
	minute: "numeric",
	second: "numeric",
});
const offsets = new Map<number, number>();

/** ms to add to an instant to read TIME_ZONE's wall clock in UTC fields */
function offsetAt(t: number): number {
	const slot = Math.floor(t / 900000);
	let off = offsets.get(slot);
	if (off === undefined) {
		const at = slot * 900000;
		const f: Record<string, number> = {};
		for (const p of partsFmt.formatToParts(at))
			if (p.type !== "literal") f[p.type] = +p.value;
		off =
			Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second) -
			at;
		if (offsets.size > 5000) offsets.clear();
		offsets.set(slot, off);
	}
	return off;
}

/** TIME_ZONE's wall clock at `t`, as a Date to read with getUTC* */
export const wall = (t: number) => new Date(t + offsetAt(t));
/** the instant a wall clock Date (UTC fields) names */
export function fromWall(w: Date): number {
	const guess = +w - offsetAt(+w);
	return +w - offsetAt(guess);
}

export function startOf(d: Date | number, step: Step, weekStart = 1): Date {
	const x = wall(+d);
	x.setUTCHours(0, 0, 0, 0);
	if (step === "week")
		x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() - weekStart + 7) % 7));
	else if (step === "month") x.setUTCDate(1);
	else if (step === "year") x.setUTCMonth(0, 1);
	return new Date(fromWall(x));
}

export function addStep(d: Date | number, step: Step, n = 1): Date {
	const x = wall(+d);
	if (step === "day") x.setUTCDate(x.getUTCDate() + n);
	else if (step === "week") x.setUTCDate(x.getUTCDate() + 7 * n);
	else if (step === "month") x.setUTCMonth(x.getUTCMonth() + n);
	else x.setUTCFullYear(x.getUTCFullYear() + n);
	return new Date(fromWall(x));
}

/** midnight at the start of a calendar date, in TIME_ZONE */
const dateAt = (y: number, m: number, d = 1) =>
	new Date(fromWall(new Date(Date.UTC(y, m, d))));

/** calendar year of an instant, in TIME_ZONE */
export const yearOf = (t: number) => wall(t).getUTCFullYear();

const pad = (n: number) => String(n).padStart(2, "0");
export function ymd(d: Date | number): string {
	const w = wall(+d);
	return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
}

const fmt = (opts: Intl.DateTimeFormatOptions) => {
	const f = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, ...opts });
	return (d: Date) => f.format(d);
};
const fmtDay = fmt({
	weekday: "short",
	day: "numeric",
	month: "short",
	year: "numeric",
});
const fmtShortDay = fmt({ day: "numeric", month: "short", year: "numeric" });
const fmtMonth = fmt({ month: "long", year: "numeric" });

/** Spec string for the bucket of `step` starting at `from` (used in links). */
export function bucketSpec(from: number, step: Step): string {
	if (step === "day") return ymd(from);
	if (step === "week") return "w" + ymd(from);
	if (step === "month") return ymd(from).slice(0, 7);
	return String(yearOf(from));
}

export function bucketLabel(from: number, step: Step): string {
	const d = new Date(from);
	if (step === "day") return fmtDay(d);
	if (step === "week") return "week of " + fmtShortDay(d);
	if (step === "month") return fmtMonth(d);
	return String(yearOf(from));
}

/**
 * Parse a range spec: today | week | month | year | alltime | YYYY | YYYY-MM |
 * YYYY-MM-DD | wYYYY-MM-DD. from/to are epoch ms (half-open).
 */
export function parseRange(spec: string | undefined, now = new Date()): Range {
	const mk = (
		from: Date,
		step: Step,
		label: string | null,
		s: string,
	): Range => ({
		spec: s,
		from: +from,
		to: +addStep(from, step),
		step,
		label: label ?? bucketLabel(+from, step),
	});
	switch (spec) {
		case "today":
			return mk(startOf(now, "day"), "day", "today", spec);
		case "week":
			return mk(startOf(now, "week"), "week", "this week", spec);
		case "month":
			return mk(startOf(now, "month"), "month", "this month", spec);
		case "year":
			return mk(startOf(now, "year"), "year", "this year", spec);
	}
	let m: RegExpExecArray | null;
	if (spec && (m = /^(w)?(\d{4})-(\d{2})-(\d{2})$/.exec(spec))) {
		const d = dateAt(+m[2], +m[3] - 1, +m[4]);
		return m[1]
			? mk(startOf(d, "week"), "week", null, spec)
			: mk(d, "day", null, spec);
	}
	if (spec && (m = /^(\d{4})-(\d{2})$/.exec(spec)))
		return mk(dateAt(+m[1], +m[2] - 1), "month", null, spec);
	if (spec && (m = /^(\d{4})$/.exec(spec)))
		return mk(dateAt(+m[1], 0), "year", null, spec);
	return {
		spec: "alltime",
		from: -Infinity,
		to: Infinity,
		step: null,
		label: "all time",
	};
}

/** plays must be sorted newest first. */
export function inRange(plays: Play[], range: Range): Play[] {
	if (range.from === -Infinity && range.to === Infinity) return plays;
	// first index whose play is older than t
	const olderThan = (t: number) => {
		let lo = 0;
		let hi = plays.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (plays[mid].time >= t) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	};
	return plays.slice(olderThan(range.to), olderThan(range.from));
}

// ---- charts ------------------------------------------------------------------

/** Sort by count desc and assign competition ranks (ties share a rank, like Maloja). */
export function rank<E extends Entry>(entries: E[]): E[] {
	entries.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
	let r = 0;
	let prev: number | null = null;
	entries.forEach((e, i) => {
		if (e.count !== prev) {
			r = i + 1;
			prev = e.count;
		}
		e.rank = r;
	});
	return entries;
}

export function topArtists(plays: Play[]): ArtistEntry[] {
	const m = new Map<string, ArtistEntry>();
	for (const p of plays) {
		for (const a of p.artists) {
			const key = artistKey(a);
			let e = m.get(key);
			if (!e)
				m.set(
					key,
					(e = { kind: "artist", key, name: a, count: 0, rank: 0 }),
				);
			e.count++;
		}
	}
	return rank([...m.values()]);
}

export function topTracks(plays: Play[]): TrackEntry[] {
	const m = new Map<string, TrackEntry>();
	for (const p of plays) {
		const key = trackKey(p);
		let e = m.get(key);
		if (!e)
			m.set(
				key,
				(e = {
					kind: "track",
					key,
					name: p.track,
					artists: p.artists,
					album: p.album,
					count: 0,
					rank: 0,
				}),
			);
		e.count++;
	}
	return rank([...m.values()]);
}

export function topAlbums(plays: Play[]): AlbumEntry[] {
	const m = new Map<string, AlbumEntry>();
	for (const p of plays) {
		const key = albumKey(p);
		if (!key || !p.album) continue;
		let e = m.get(key);
		if (!e)
			m.set(
				key,
				(e = {
					kind: "album",
					key,
					name: p.album,
					artist: p.artists[0],
					count: 0,
					rank: 0,
				}),
			);
		e.count++;
	}
	return rank([...m.values()]);
}

export const TOP: { [K in Kind]: (plays: Play[]) => EntryOf<K>[] } = {
	artist: topArtists,
	track: topTracks,
	album: topAlbums,
};

export function matcher(kind: Kind, key: string): (p: Play) => boolean {
	if (kind === "artist") return (p) => hasArtist(p, key);
	if (kind === "track") return (p) => trackKey(p) === key;
	return (p) => albumKey(p) === key;
}

// ---- pulse & performance -----------------------------------------------------

interface Span {
	from: number;
	to: number;
	count: number;
}

function emptyBuckets(step: Step, firstFrom: Date, lastFrom: Date): Span[] {
	const out: Span[] = [];
	for (let f = new Date(firstFrom); +f <= +lastFrom; f = addStep(f, step)) {
		out.push({ from: +f, to: +addStep(f, step), count: 0 });
		if (out.length > 20000) break; // safety
	}
	return out;
}

function bucketIndex(buckets: Span[], t: number): number {
	let lo = 0;
	let hi = buckets.length - 1;
	if (!buckets.length || t < buckets[0].from || t >= buckets[hi].to)
		return -1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (buckets[mid].from <= t) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

/**
 * Bucket plays by step. With `count`, return the last `count` buckets ending
 * at the one containing `end`; without, cover from `start` (or the oldest
 * play) to `end`.
 */
export function pulse(
	plays: Play[],
	step: Step,
	{
		count = null,
		end = new Date(),
		start = null,
	}: {
		count?: number | null;
		end?: Date;
		start?: Date | number | null;
	} = {},
): Bucket[] {
	const last = startOf(end, step);
	let first: Date;
	if (count) first = addStep(last, step, -(count - 1));
	else if (start != null) first = startOf(new Date(start), step);
	else
		first = startOf(
			new Date(plays.length ? plays[plays.length - 1].time : +end),
			step,
		);
	if (+first > +last) first = last;
	const buckets = emptyBuckets(step, first, last);
	for (const p of plays) {
		const i = bucketIndex(buckets, p.time);
		if (i >= 0) buckets[i].count++;
	}
	return buckets.map((b) => ({
		...b,
		spec: bucketSpec(b.from, step),
		label: bucketLabel(b.from, step),
	}));
}

/** Chart position of one entity in each bucket, from its first play up to `end`. */
export function performance(
	plays: Play[],
	kind: Kind,
	key: string,
	step: Step,
	{ end = new Date() }: { end?: Date } = {},
): PerformanceRow[] {
	const match = matcher(kind, key);
	let firstTime: number | null = null;
	for (let i = plays.length - 1; i >= 0; i--)
		if (match(plays[i])) {
			firstTime = plays[i].time;
			break;
		}
	if (firstTime == null) return [];
	const buckets = emptyBuckets(
		step,
		startOf(new Date(firstTime), step),
		startOf(end, step),
	);
	const groups: Play[][] = buckets.map(() => []);
	for (const p of plays) {
		if (p.time < buckets[0].from) break;
		const i = bucketIndex(buckets, p.time);
		if (i >= 0) groups[i].push(p);
	}
	const top = TOP[kind];
	return buckets.map((b, i) => {
		const e = groups[i].length
			? (top(groups[i]) as Entry[]).find((x) => x.key === key)
			: undefined;
		return {
			...b,
			spec: bucketSpec(b.from, step),
			label: bucketLabel(b.from, step),
			rank: e ? e.rank : null,
			count: e ? e.count : 0,
		};
	});
}

// ---- certifications ----------------------------------------------------------

export type Certification = "gold" | "platinum" | "diamond";

export const CERTS: Record<"track" | "album", [number, Certification][]> = {
	track: [
		[1000, "diamond"],
		[500, "platinum"],
		[250, "gold"],
	],
	album: [
		[1500, "diamond"],
		[1000, "platinum"],
		[500, "gold"],
	],
};

export function certification(kind: Kind, count: number): Certification | null {
	if (kind === "artist") return null;
	for (const [n, name] of CERTS[kind]) if (count >= n) return name;
	return null;
}

// ---- index -------------------------------------------------------------------

/**
 * Dedupe (same moment + same track, e.g. written to both NSIDs), sort newest
 * first, and pick cover art candidates.
 */
export function buildIndex(raw: Play[]): Index {
	const seen = new Set<string>();
	const plays: Play[] = [];
	for (const p of raw) {
		const k = Math.round(p.time / 1000) + "\u001d" + trackKey(p);
		if (seen.has(k)) continue;
		seen.add(k);
		plays.push(p);
	}
	plays.sort((a, b) => b.time - a.time);

	const votes: Record<Kind, Map<string, Map<string, number>>> = {
		artist: new Map(),
		track: new Map(),
		album: new Map(),
	};
	const vote = (kind: Kind, key: string, mbid: string) => {
		let m = votes[kind].get(key);
		if (!m) votes[kind].set(key, (m = new Map()));
		m.set(mbid, (m.get(mbid) || 0) + 1);
	};
	for (const p of plays) {
		if (!p.releaseMbId) continue;
		vote("track", trackKey(p), p.releaseMbId);
		const ak = albumKey(p);
		if (ak) vote("album", ak, p.releaseMbId);
		for (const a of p.artists) vote("artist", artistKey(a), p.releaseMbId);
	}
	// a few candidates, most-played first: the top release may have no art on
	// the cover art archive
	const pick = (m: Map<string, Map<string, number>>) =>
		new Map(
			[...m].map(([key, mbids]) => [
				key,
				[...mbids]
					.sort((a, b) => b[1] - a[1])
					.slice(0, 4)
					.map(([mbid]) => mbid),
			]),
		);
	return {
		plays,
		covers: {
			artist: pick(votes.artist),
			track: pick(votes.track),
			album: pick(votes.album),
		},
	};
}
