// Turns every play into the static files pages read (model.ts). Runs in
// node, from scripts/music.ts, before each build.

import { dayOf, specOf, startDay, today, type Step } from "./cal.ts";
import {
	CHART_CAP,
	PAGE,
	SHARDS,
	encEntry,
	encPlays,
	paths,
	shardOf,
	type ChartJson,
	type DayPlay,
	type EntityJson,
	type Meta,
	type PerfRow,
	type SearchJson,
} from "./model.ts";
import {
	albumKey,
	albumKeyOf,
	artistKey,
	buildIndex,
	topAlbums,
	topArtists,
	topTracks,
	trackKey,
	type Entry,
	type Index,
	type Kind,
	type Play,
} from "./stats.ts";

const KINDS: Kind[] = ["artist", "track", "album"];

function coversFor(idx: Index, e: Entry): string[] | undefined {
	if (e.kind === "artist") return idx.covers.artist.get(e.key);
	if (e.kind === "track")
		return (
			idx.covers.track.get(e.key) ??
			(e.album
				? idx.covers.album.get(albumKeyOf(e.album, e.artists[0]))
				: undefined)
		);
	return idx.covers.album.get(e.key);
}

function withCovers<E extends Entry>(idx: Index, list: E[]): E[] {
	for (const e of list) e.covers = coversFor(idx, e)?.slice(0, 2);
	return list;
}

function chartOf(
	idx: Index,
	plays: Play[],
	cap = CHART_CAP,
): { json: ChartJson; full: Record<Kind, Entry[]> } {
	const full = {
		artist: topArtists(plays),
		track: topTracks(plays),
		album: topAlbums(plays),
	} as Record<Kind, Entry[]>;
	const json = { total: { artist: 0, track: 0, album: 0 } } as ChartJson;
	for (const k of KINDS) {
		json.total[k] = full[k].length;
		json[k] = withCovers(idx, full[k].slice(0, cap)).map(encEntry);
	}
	return { json, full };
}

/** every file, by path */
export function precompute(
	raw: Play[],
	builtAt = Date.now(),
): Map<string, unknown> {
	const out = new Map<string, unknown>();
	const idx = buildIndex(raw);
	// newest first, each with its london day
	const plays: DayPlay[] = idx.plays.map((p) => ({
		...p,
		day: dayOf(p.time),
	}));
	// a play's release, or failing that the track's usual one, for its cover
	for (const p of plays)
		p.releaseMbId ??= idx.covers.track.get(trackKey(p))?.[0] ?? null;

	// ---- meta + all time ----
	const first = plays.length ? plays[plays.length - 1].day : today(builtAt);
	const last = Math.max(today(builtAt), plays[0]?.day ?? first);
	const days = new Array<number>(last - first + 1).fill(0);
	for (const p of plays) days[p.day - first]++;

	const all = chartOf(idx, plays);
	const meta: Meta = {
		v: 1,
		builtAt,
		newest: plays[0]?.time ?? 0,
		oldest: plays[plays.length - 1]?.time ?? 0,
		total: plays.length,
		listened: Math.round(plays.reduce((s, p) => s + (p.duration || 0), 0)),
		library: all.json.total,
		first,
		days,
	};
	out.set(paths.meta(), meta);
	out.set(paths.chart("alltime"), all.json);
	for (const k of KINDS) {
		const list = withCovers(idx, all.full[k]);
		for (let page = 2; (page - 1) * PAGE < list.length; page++)
			out.set(
				paths.page(k, page),
				list.slice((page - 1) * PAGE, page * PAGE).map(encEntry),
			);
	}
	const search: SearchJson = {
		artist: all.full.artist.map((e) => [e.name, e.count]),
		track: all.full.track.map((e) => [
			e.name,
			e.kind === "track" ? e.artists : [],
			e.count,
		]),
		album: all.full.album.map((e) => [
			e.name,
			e.kind === "album" ? e.artist : "",
			e.count,
		]),
	};
	out.set(paths.search(), search);

	// ---- periods: charts, plus every entity's rank in each ----
	const perf: Record<Kind, Map<string, Partial<Record<Step, PerfRow[]>>>> = {
		artist: new Map(),
		track: new Map(),
		album: new Map(),
	};
	const groupBy = (step: Step) => {
		const groups = new Map<number, DayPlay[]>();
		for (const p of plays) {
			const dn = startDay(p.day, step);
			let g = groups.get(dn);
			if (!g) groups.set(dn, (g = []));
			g.push(p);
		}
		return groups;
	};
	for (const step of ["year", "month", "week"] as Step[]) {
		for (const [dn, group] of groupBy(step)) {
			const { json, full } = chartOf(idx, group);
			out.set(paths.chart(specOf(dn, step)), json);
			// oldest bucket first, since groups come newest first: unshift later
			for (const k of KINDS)
				for (const e of full[k]) {
					let rec = perf[k].get(e.key);
					if (!rec) perf[k].set(e.key, (rec = {}));
					(rec[step] ??= []).push([dn, e.rank, e.count]);
				}
		}
	}
	for (const k of KINDS)
		for (const rec of perf[k].values())
			for (const rows of Object.values(rec)) rows!.reverse();

	// ---- every play, a file per month ----
	for (const [dn, group] of groupBy("month"))
		out.set(paths.month(specOf(dn, "month")), encPlays(group));

	// ---- entities ----
	const byEntity: Record<Kind, Map<string, DayPlay[]>> = {
		artist: new Map(),
		track: new Map(),
		album: new Map(),
	};
	const push = (k: Kind, key: string, p: DayPlay) => {
		let l = byEntity[k].get(key);
		if (!l) byEntity[k].set(key, (l = []));
		l.push(p);
	};
	for (const p of plays) {
		for (const a of new Set(p.artists.map(artistKey))) push("artist", a, p);
		push("track", trackKey(p), p);
		const ak = albumKey(p);
		if (ak) push("album", ak, p);
	}
	const shards: Record<Kind, Record<string, EntityJson>[]> = {
		artist: Array.from({ length: SHARDS.artist }, () => ({})),
		track: Array.from({ length: SHARDS.track }, () => ({})),
		album: Array.from({ length: SHARDS.album }, () => ({})),
	};
	for (const k of KINDS) {
		for (const e of all.full[k]) {
			const ps = byEntity[k].get(e.key) ?? [];
			const rec: EntityJson = {
				n: e.name,
				c: e.count,
				r: e.rank,
				l: Math.round(ps.reduce((s, p) => s + (p.duration || 0), 0)),
				p: encPlays(ps),
				perf: perf[k].get(e.key) ?? {},
			};
			if (e.kind === "track") rec.a = e.artists;
			if (e.kind === "album") rec.a = e.artist;
			if (e.covers?.length) rec.cv = e.covers.slice(0, 4);
			if (k === "artist") {
				const own = ps.filter((p) => artistKey(p.artists[0]) === e.key);
				rec.top = {
					track: withCovers(idx, topTracks(ps).slice(0, 15)).map(
						encEntry,
					),
					album: withCovers(idx, topAlbums(own).slice(0, 10)).map(
						encEntry,
					),
					with: topArtists(ps)
						.filter((x) => x.key !== e.key)
						.slice(0, 10)
						.map((x) => [x.name, x.count]),
				};
			} else if (k === "album") {
				rec.top = {
					track: withCovers(idx, topTracks(ps)).map(encEntry),
				};
			}
			shards[k][shardOf(k, e.key)][e.key] = rec;
		}
		shards[k].forEach((shard, i) => out.set(paths.entity(k, i), shard));
	}
	return out;
}
