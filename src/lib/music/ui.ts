// HTML-string components for /music, rendered on the worker. Every piece of
// record text goes through esc(): play records are written by whatever
// scrobbler I use.

import type { Hue } from "~/lib/pixelField";
import {
	LOCALE,
	TIME_ZONE,
	albumKeyOf,
	artistKey,
	certification,
	trackKeyOf,
	type Bucket,
	type Entry,
	type Index,
	type Kind,
	type PerformanceRow,
	type Play,
	type Step,
	yearOf,
} from "./stats";

export type Param = string | string[] | number | null | undefined;
export type Params = Record<string, Param>;
/** route params as read from the query string: repeated keys become arrays */
export type RouteParams = Record<string, string | string[] | undefined>;

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};
export const esc = (s: unknown) =>
	String(s ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** first value of a route param */
export const one = (v: string | string[] | undefined) =>
	Array.isArray(v) ? v[0] : v;
/** every value of a route param */
export const all = (v: string | string[] | undefined): string[] =>
	v == null ? [] : ([] as string[]).concat(v);

export function href(route: string, params: Params = {}): string {
	const q = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v == null || v === "") continue;
		if (Array.isArray(v)) v.forEach((x) => q.append(k, x));
		else q.set(k, String(v));
	}
	const s = q.toString();
	return "/music" + (route ? "/" + route : "") + (s ? "?" + s : "");
}

/** a URL's query string as route params */
export function paramsOf(search: URLSearchParams): RouteParams {
	const p: RouteParams = {};
	for (const k of new Set(search.keys())) {
		const values = search.getAll(k);
		p[k] = values.length > 1 ? values : values[0];
	}
	return p;
}

const nf = new Intl.NumberFormat(LOCALE);
export const num = (n: number) => nf.format(n);
export const plural = (n: number, w: string) =>
	`${num(n)} ${w}${n === 1 ? "" : "s"}`;

const dtf = new Intl.DateTimeFormat(LOCALE, {
	timeZone: TIME_ZONE,
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
});
const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
export const dateTime = (t: number) => dtf.format(new Date(t));
export function ago(t: number, now = Date.now()): string {
	const s = (now - t) / 1000;
	if (s < 45) return "just now";
	if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
	if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
	if (s < 7 * 86400) return rtf.format(-Math.round(s / 86400), "day");
	return dateTime(t);
}

export function hue(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++)
		h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return (h >>> 0) % 360;
}

const HUE_NAMES: Hue[] = [
	"red",
	"pink",
	"purple",
	"blue",
	"green",
	"yellow",
	"orange",
];
export const hueName = (seed: string): Hue =>
	HUE_NAMES[hue(seed) % HUE_NAMES.length];

const initials = (s: string) =>
	s
		.replace(/^the\s+/i, "")
		.replace(/[^\p{L}\p{N}\s]/gu, " ")
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((w) => [...w][0])
		.join("")
		.toUpperCase();

export const coverUrl = (mbid: string, size: number | string = 250) =>
	`https://coverartarchive.org/release/${mbid}/front-${size}`;

/**
 * Square artwork: a hashed gradient with initials, under cover art archive art
 * when there are mbids. If a cover fails, client.ts falls through the rest of
 * data-rest, then reveals the gradient.
 */
export function art(
	seed: string,
	mbids: string | string[] | null | undefined,
	{ size = 250, cls = "" } = {},
): string {
	const list = ([] as (string | null | undefined)[])
		.concat(mbids)
		.filter((m): m is string => !!m);
	return `<div class="art ${cls}" style="--h:${hue(seed)}" aria-hidden="true"><span>${esc(initials(seed) || "♪")}</span>${
		list.length
			? `<img loading="lazy" alt="" src="${coverUrl(list[0], size)}" data-size="${size}" data-rest="${list.slice(1).join(" ")}">`
			: ""
	}</div>`;
}

// ---- links -------------------------------------------------------------------

export const artistHref = (name: string, extra: Params = {}) =>
	href("artist", { name, ...extra });
export const trackHref = (
	title: string,
	artists: string[],
	extra: Params = {},
) => href("track", { title, artist: artists, ...extra });
export const albumHref = (title: string, artist: string, extra: Params = {}) =>
	href("album", { title, artist, ...extra });

export const artistLink = (name: string) =>
	`<a class="artist" href="${esc(artistHref(name))}">${esc(name)}</a>`;
export const artistLinks = (artists: string[]) =>
	artists.map(artistLink).join('<span class="sep">, </span>');
export const trackLink = (title: string, artists: string[]) =>
	`<a class="track" href="${esc(trackHref(title, artists))}">${esc(title)}</a>`;
export const albumLink = (title: string, artist: string) =>
	`<a class="album" href="${esc(albumHref(title, artist))}">${esc(title)}</a>`;

export function entryHref(e: Entry): string {
	if (e.kind === "artist") return artistHref(e.name);
	if (e.kind === "track") return trackHref(e.name, e.artists);
	return albumHref(e.name, e.artist);
}

export const entrySub = (e: Entry) =>
	e.kind === "track"
		? e.artists.join(", ")
		: e.kind === "album"
			? e.artist
			: "";
export const entrySeed = (e: Entry) =>
	e.kind === "artist" ? e.name : `${e.name} ${entrySub(e)}`;

export function coverFor(idx: Index, e: Entry): string[] | undefined {
	if (e.kind === "artist") return idx.covers.artist.get(e.key);
	if (e.kind === "track")
		return (
			idx.covers.track.get(e.key) ||
			(e.album
				? idx.covers.album.get(albumKeyOf(e.album, e.artists[0]))
				: undefined)
		);
	return idx.covers.album.get(e.key);
}

export const playCover = (idx: Index, p: Play) =>
	[
		p.releaseMbId,
		...(idx.covers.track.get(trackKeyOf(p.track, p.artists)) || []),
	].filter((m): m is string => !!m);

/** `omit`: key of the artist whose page this is; don't repeat "artist –" when it's the only credit. */
export function entryLabel(e: Entry, omit: string | null = null): string {
	if (e.kind === "artist") return artistLink(e.name);
	const credits = e.kind === "track" ? e.artists : [e.artist];
	const link =
		e.kind === "track"
			? trackLink(e.name, e.artists)
			: albumLink(e.name, e.artist);
	if (omit && credits.length === 1 && artistKey(credits[0]) === omit)
		return link;
	return `<span class="by">${artistLinks(credits)}</span> ${link}`;
}

export function certBadge(kind: Kind, count: number, { label = false } = {}) {
	const c = certification(kind, count);
	if (!c) return "";
	return `<span class="cert cert-${c}${label ? " labelled" : ""}" title="${c}: ${plural(count, "scrobble")}">●${label ? ` ${c}` : ""}</span>`;
}

// ---- range selector ----------------------------------------------------------

export const RANGES: [string, string][] = [
	["today", "today"],
	["week", "week"],
	["month", "month"],
	["year", "year"],
	["alltime", "all time"],
];

/** Tabs that rewrite one query param of the current route. */
export function tabs(
	route: string,
	params: Params,
	key: string,
	options: [string, string][],
	current: string,
): string {
	return `<nav class="tabs">${options
		.map(
			([v, label]) =>
				`<a href="${esc(href(route, { ...params, [key]: v }))}"${v === current ? ' class="on" aria-current="true"' : ""}>${esc(label)}</a>`,
		)
		.join("")}</nav>`;
}

// ---- tiles (maloja's start page) ---------------------------------------------

function tile(idx: Index, e: Entry, cls: "big" | "mid" | "small") {
	const sub = entrySub(e);
	return `<a class="tile ${cls}" href="${esc(entryHref(e))}" title="${esc(e.name)}${sub ? " — " + esc(sub) : ""} · ${plural(e.count, "scrobble")}">
		${art(entrySeed(e), coverFor(idx, e), { size: cls === "big" ? 500 : 250 })}
		<span class="tag"><b>#${e.rank}</b> <span class="nm">${esc(e.name)}</span>${cls === "big" && sub ? `<small>${esc(sub)}</small>` : ""}${
			cls === "big" ? `<em>${plural(e.count, "scrobble")}</em>` : ""
		}</span>
	</a>`;
}

export function tiles(idx: Index, entries: Entry[]): string {
	if (!entries.length) return empty("nothing scrobbled in this period.");
	const blank = '<div class="tile blank"></div>';
	const fill = (list: Entry[], n: number, cls: "big" | "mid" | "small") =>
		Array.from({ length: n }, (_, i) =>
			list[i] ? tile(idx, list[i], cls) : blank,
		).join("");
	return `<div class="tiles">
		<div class="tblock b1">${fill(entries.slice(0, 1), 1, "big")}</div>
		<div class="tblock b2">${fill(entries.slice(1, 5), 4, "mid")}</div>
		<div class="tblock b3">${fill(entries.slice(5, 14), 9, "small")}</div>
	</div>`;
}

// ---- tables ------------------------------------------------------------------

export const empty = (msg: string) => `<p class="empty">${esc(msg)}</p>`;

export function chartTable(
	idx: Index,
	entries: Entry[],
	{
		limit = Infinity,
		offset = 0,
		omit = null,
	}: { limit?: number; offset?: number; omit?: string | null } = {},
): string {
	if (!entries.length) return empty("nothing scrobbled in this period.");
	const max = entries[0].count;
	const rows = entries.slice(offset, offset + limit).map((e, i) => {
		const prevRank = offset + i > 0 ? entries[offset + i - 1].rank : null;
		return `<tr>
			<td class="rank">${e.rank === prevRank ? "" : "#" + e.rank}</td>
			<td class="thumb">${art(entrySeed(e), coverFor(idx, e))}</td>
			<td class="label">${entryLabel(e, omit)} ${e.kind !== "artist" ? certBadge(e.kind, e.count) : ""}</td>
			<td class="barcell"><div class="bar" style="--w:${(e.count / max) * 100}%"></div></td>
			<td class="count"><a href="${esc(entryHref(e))}">${num(e.count)}</a></td>
		</tr>`;
	});
	return `<table class="chart">${rows.join("")}</table>`;
}

export function scrobbleTable(
	idx: Index,
	plays: Play[],
	{ limit = Infinity, offset = 0, showAlbum = false } = {},
): string {
	if (!plays.length) return empty("no scrobbles in this period.");
	const now = Date.now();
	return `<table class="scrobbles">${plays
		.slice(offset, offset + limit)
		.map(
			(p) => `<tr>
			<td class="time"><time datetime="${new Date(p.time).toISOString()}" title="${esc(dateTime(p.time))}">${esc(ago(p.time, now))}</time></td>
			<td class="thumb">${art(`${p.track} ${p.artists.join(", ")}`, playCover(idx, p))}</td>
			<td class="label"><span class="by">${artistLinks(p.artists)}</span> ${trackLink(p.track, p.artists)}${
				showAlbum && p.album
					? ` <span class="on">on ${albumLink(p.album, p.artists[0])}</span>`
					: ""
			}${
				p.originUrl
					? ` <a class="ext" href="${esc(p.originUrl)}" target="_blank" rel="noopener" title="open on ${esc(p.service || "source")}">↗</a>`
					: ""
			}</td>
		</tr>`,
		)
		.join("")}</table>`;
}

interface LinkOpts {
	linkParams?: Params;
	route?: string;
}

export function pulseTable(
	buckets: Bucket[],
	{ linkParams = {}, route = "scrobbles" }: LinkOpts = {},
): string {
	if (!buckets.length) return empty("no data.");
	const max = Math.max(1, ...buckets.map((b) => b.count));
	return `<table class="pulse">${[...buckets]
		.reverse()
		.map(
			(b) => `<tr>
			<td class="when"><a href="${esc(href(route, { ...linkParams, in: b.spec }))}">${esc(b.label)}</a></td>
			<td class="barcell">${b.count ? `<div class="bar" style="--w:${(b.count / max) * 100}%"></div>` : ""}</td>
			<td class="count">${num(b.count)}</td>
		</tr>`,
		)
		.join("")}</table>`;
}

const shortFmt = {
	day: new Intl.DateTimeFormat(LOCALE, {
		timeZone: TIME_ZONE,
		weekday: "narrow",
	}),
	week: new Intl.DateTimeFormat(LOCALE, {
		timeZone: TIME_ZONE,
		day: "numeric",
		month: "short",
	}),
	month: new Intl.DateTimeFormat(LOCALE, {
		timeZone: TIME_ZONE,
		month: "short",
	}),
};
const shortLabel = (b: Bucket, step: Step) =>
	step === "year"
		? String(yearOf(b.from))
		: shortFmt[step].format(new Date(b.from));

/** Labelled column chart for a handful of recent buckets. */
export function columns(
	buckets: Bucket[],
	step: Step,
	{ linkParams = {}, route = "scrobbles" }: LinkOpts = {},
): string {
	if (!buckets.length) return empty("no data.");
	const max = Math.max(1, ...buckets.map((b) => b.count));
	const every = step === "week" && buckets.length > 8 ? 2 : 1; // week labels are wide
	return `<div class="cols-chart">${buckets
		.map(
			(b, i) => `
		<a href="${esc(href(route, { ...linkParams, in: b.spec }))}" title="${esc(b.label)}: ${plural(b.count, "scrobble")}">
			<span class="v">${b.count ? num(b.count) : ""}</span>
			<span class="c"><i style="--h:${(b.count / max) * 100}%"></i></span>
			<span class="l">${(buckets.length - 1 - i) % every ? "" : esc(shortLabel(b, step))}</span>
		</a>`,
		)
		.join("")}</div>`;
}

/** Compact vertical bars: the whole history at a glance. */
export function sparkline(
	buckets: Bucket[],
	{ linkParams = {}, route = "scrobbles" }: LinkOpts = {},
): string {
	if (!buckets.length) return "";
	const max = Math.max(1, ...buckets.map((b) => b.count));
	return `<div class="spark">${buckets
		.map(
			(b) =>
				`<a href="${esc(href(route, { ...linkParams, in: b.spec }))}" title="${esc(b.label)}: ${plural(b.count, "scrobble")}" aria-label="${esc(b.label)}: ${plural(b.count, "scrobble")}" style="--h:${(b.count / max) * 100}%"></a>`,
		)
		.join("")}</div>`;
}

export function performanceTable(
	rows: PerformanceRow[],
	{ route }: { route: string },
): string {
	if (!rows.length) return empty("no data.");
	const cls = (r: number | null) =>
		r === 1 ? "r1" : r && r <= 3 ? "r3" : r && r <= 10 ? "r10" : "";
	return `<table class="perf">${[...rows]
		.reverse()
		.map(
			(r) => `<tr>
			<td class="when"><a href="${esc(href(route, { in: r.spec }))}">${esc(r.label)}</a></td>
			<td class="rank ${cls(r.rank)}">${r.rank ? "#" + r.rank : "—"}</td>
			<td class="barcell">${r.rank ? `<div class="bar" style="--w:${Math.max(4, 100 - (r.rank - 1) * 2)}%"></div>` : ""}</td>
		</tr>`,
		)
		.join("")}</table>`;
}

export function pager(
	route: string,
	params: Params,
	page: number,
	total: number,
	per: number,
): string {
	const pages = Math.ceil(total / per);
	if (pages <= 1) return "";
	const link = (p: number, label: string) =>
		`<a href="${esc(href(route, { ...params, page: p }))}">${label}</a>`;
	return `<nav class="pager" aria-label="pages">${page > 1 ? link(page - 1, "← prev") : "<span></span>"}
		<span>page ${num(page)} of ${num(pages)}</span>
		${page < pages ? link(page + 1, "next →") : "<span></span>"}</nav>`;
}

// ---- page head ---------------------------------------------------------------

export interface Crumb {
	label: string;
	href: string;
}

export interface Banner {
	title: string;
	// ancestors, after "ivyro.se /"
	crumbs?: Crumb[];
	// trusted html under the title
	sub?: string;
	hue?: Hue;
	cover?: { seed: string; mbids: string[] | undefined };
	big?: boolean;
}

/**
 * The page head: a pixel field band with the title box cut out of it, the same
 * shape as PageHead.astro. client.ts mounts the field, shaped by `density`:
 * my weekly listening over the page's plays.
 */
export function banner(
	{ title, crumbs = [], sub, hue: h, cover, big }: Banner,
	density: number[] = [],
): string {
	const trail = [{ label: "ivyro.se", href: "/" }, ...crumbs];
	return `<header class="banner ac-${h || "purple"}${big ? " big" : ""}">
		<div class="field" data-music-field${h ? ` data-hue="${h}"` : ""} data-density="${density.map((d) => d.toFixed(2)).join(" ")}" aria-hidden="true"><canvas></canvas></div>
		<div class="titlebox">
			${cover ? art(cover.seed, cover.mbids, { cls: "cover" }) : ""}
			<div>
				<nav aria-label="Breadcrumbs" class="crumbs"><ol>${trail
					.map(
						(c) =>
							`<li><a href="${esc(c.href)}">${esc(c.label)}</a><span aria-hidden="true">/</span></li>`,
					)
					.join("")}</ol></nav>
				<h1 tabindex="-1">${esc(title).replace(/\//g, "/<wbr>")}</h1>
				${sub ? `<p class="sub">${sub}</p>` : ""}
			</div>
		</div>
	</header>`;
}

/** The two-row colour strip from the homepage's /proc block. */
export function swatches(): string {
	const hues = [
		"red",
		"orange",
		"yellow",
		"green",
		"blue",
		"purple",
		"pink",
		"gray",
	];
	return `<div class="swatches" aria-hidden="true">${hues.map((h) => `<i class="sw-${h}"></i>`).join("")}${hues.map((h) => `<i class="sw-${h} lt"></i>`).join("")}</div>`;
}
