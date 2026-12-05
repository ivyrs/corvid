// Pure aggregation over teal.fm play records: no DOM, no network. Runs in
// the precompute step (scripts/music.ts) and, for small slices, in pages.
// Ported from teal-ui, my maloja-style stats dashboard.

export type Kind = "artist" | "track" | "album";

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
	// cover art archive release mbids to try, best first
	covers?: string[];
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
