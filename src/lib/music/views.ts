// /music pages, rendered on the worker. Each takes the context and the route's
// query params and returns the page head, a density for its pixel field, and
// the body html.
// Visual language follows the rest of the site: path-like section headings
// over a dashed rule in the section's accent, mono key/value lists, and
// dithered pixel bands.

import type { Hue } from "~/lib/pixelField";
import * as st from "./stats";
import type {
	Entry,
	EntryOf,
	Index,
	Kind,
	Play,
	PerformanceRow,
	Step,
} from "./stats";
import * as ui from "./ui";
import type { Banner, Crumb, Params, RouteParams } from "./ui";

const { esc, href, num, plural, one, all } = ui;

/** what the views need: the index plus memoised queries over it (context.ts) */
export interface Ctx {
	idx: Index;
	whoami: string;
	plays(spec: string): Play[];
	top<K extends Kind>(kind: K, spec: string): EntryOf<K>[];
	entityPlays(kind: Kind, key: string): Play[];
	performance(kind: Kind, key: string, step: Step): PerformanceRow[];
	years(): number[];
}

export interface View {
	// document title
	title: string;
	banner: Banner;
	// weekly listening across the page's plays, 0..1 per column
	density: number[];
	body: string;
}

const STEPS: [Step, string][] = [
	["day", "days"],
	["week", "weeks"],
	["month", "months"],
	["year", "years"],
];
const PER_PAGE = 100;
const ACCENT: Record<Kind, Hue> = {
	artist: "purple",
	track: "blue",
	album: "red",
};
const MUSIC: Crumb = { label: "music", href: href("") };

const isStep = (
	v: unknown,
	from: readonly Step[] = ["day", "week", "month", "year"],
): v is Step => typeof v === "string" && (from as string[]).includes(v);

/** A section: accent-coloured path heading over a dashed rule. */
const section = (
	title: string,
	body: string,
	{ tools = "", more = "", accent = "yin", cls = "" } = {},
) =>
	`<section class="ac-${accent} ${cls}"><header class="sh"><h2>${title}</h2>${tools}</header><hr>${body}${
		more ? `<p class="more">${more}</p>` : ""
	}</section>`;

const arrow = (url: string, label: string) =>
	`<a class="arrow" href="${esc(url)}">→ ${esc(label)}</a>`;
const pageOf = (n: string | string[] | undefined) =>
	Math.max(1, parseInt(one(n) ?? "", 10) || 1);
const isoDate = (t: number) => st.ymd(t);

/** Weekly listening across the plays' whole span, squeezed into `n` columns (0..1). */
function densityOf(plays: Play[], n = 96): number[] {
	if (!plays.length) return [];
	const weeks = st
		.pulse(plays, "week", { end: new Date(plays[0].time) })
		.map((b) => b.count);
	const cols = Math.min(n, weeks.length);
	const out = Array.from({ length: cols }, (_, i) => {
		const a = Math.floor((i * weeks.length) / cols);
		const z = Math.max(a + 1, Math.floor(((i + 1) * weeks.length) / cols));
		let s = 0;
		for (let k = a; k < z; k++) s += weeks[k];
		return s / (z - a);
	});
	const max = Math.max(1, ...out);
	return out.map((c) => Math.sqrt(c / max));
}

function rangeBar(
	S: Ctx,
	route: string,
	params: Params,
	range: st.Range,
	accent: string,
): string {
	const years = S.years();
	const cur = range.spec;
	let stepper = "";
	if (range.step) {
		const prev = st.bucketSpec(
			+st.addStep(range.from, range.step, -1),
			range.step,
		);
		const nextFrom = +st.addStep(range.from, range.step, 1);
		const next =
			nextFrom <= Date.now() ? st.bucketSpec(nextFrom, range.step) : null;
		stepper = `<nav class="stepper" aria-label="step through time">
			<a href="${esc(href(route, { ...params, in: prev, page: null }))}" title="previous" aria-label="previous">←</a>
			<span>${esc(range.label)}</span>
			${
				next
					? `<a href="${esc(href(route, { ...params, in: next, page: null }))}" title="next" aria-label="next">→</a>`
					: '<span class="dim" aria-hidden="true">→</span>'
			}
		</nav>`;
	}
	return `<div class="rangebar ac-${accent}">
		${ui.tabs(route, { ...params, page: null }, "in", ui.RANGES, cur)}
		${
			years.length > 1
				? `<nav class="tabs years">${years
						.map(
							(y) =>
								`<a href="${esc(href(route, { ...params, in: String(y), page: null }))}"${cur === String(y) ? ' class="on" aria-current="true"' : ""}>${y}</a>`,
						)
						.join("")}</nav>`
				: ""
		}
		${stepper}
	</div>`;
}

// ---- start page --------------------------------------------------------------

export function home(S: Ctx, p: RouteParams): View {
	const r = (k: string) => st.parseRange(one(p[k]) || "month");
	const ar = r("artists");
	const tr = r("tracks");
	const al = r("albums");
	const pulseStep = one(p.pulse);
	const step: Step = isStep(pulseStep) ? pulseStep : "week";
	const plays = S.idx.plays;
	const last = plays[0];

	const topSection = (
		title: string,
		kind: Kind,
		key: string,
		range: st.Range,
		chart: string,
	) =>
		section(title, ui.tiles(S.idx, S.top(kind, range.spec)), {
			tools: ui.tabs("", p, key, ui.RANGES, range.spec),
			more: arrow(
				href(chart, { in: range.spec }),
				"/" + chart.replace("charts/", ""),
			),
			accent: ACCENT[kind],
			cls: "top",
		});

	const listened = plays.reduce((s, x) => s + (x.duration || 0), 0);
	const who = S.whoami;
	const counts = (
		[
			["today", "today"],
			["week", "week"],
			["month", "month"],
			["year", "year"],
			["alltime", "total"],
		] as const
	)
		.map(
			([spec, label]) =>
				`<dt>${label}</dt><dd><a href="${esc(href("scrobbles", { in: spec }))}">${num(S.plays(spec).length)}</a></dd>`,
		)
		.join("");
	const recent = last && Date.now() - last.time < 15 * 60000;
	const proc = `<div class="proc">
			<p class="whoami">${esc(who)}</p>
			<p class="rule" aria-hidden="true">${"-".repeat(Math.min(28, who.length))}</p>
			<dl>
				${
					last
						? `<dt>${recent ? "playing" : "music"}</dt><dd>${recent ? "listening to" : "last listened to"}
					${ui.trackLink(last.track, last.artists)} <span class="muted">by</span> ${last.artists.map(ui.artistLink).join(" &amp; ")}
					<span class="muted">(${esc(ui.ago(last.time))})</span></dd>`
						: ""
				}
				${counts}
				<dt>library</dt><dd>${num(S.top("artist", "alltime").length)} <span class="muted">artists</span>, ${num(S.top("track", "alltime").length)} <span class="muted">tracks</span>, ${num(S.top("album", "alltime").length)} <span class="muted">albums</span></dd>
				${listened ? `<dt>listened</dt><dd>${num(Math.round(listened / 3600))} <span class="muted">hours with known length</span></dd>` : ""}
				${plays.length ? `<dt>since</dt><dd>${isoDate(plays[plays.length - 1].time)}</dd>` : ""}
			</dl>
			${ui.swatches()}
		</div>`;

	return {
		title: "music",
		banner: homeBanner,
		density: densityOf(plays),
		body: `
		<div class="grid">
			<div class="span4">${section("/var/log/scrobbles", ui.scrobbleTable(S.idx, plays, { limit: 10 }), { more: arrow(href("scrobbles"), "/scrobbles"), accent: "green" })}</div>
			<div class="span2">${section("/proc/" + esc(who.split("@")[0]), proc, { accent: "yin" })}</div>
		</div>
		${topSection("/top/artists", "artist", "artists", ar, "charts/artists")}
		${topSection("/top/tracks", "track", "tracks", tr, "charts/tracks")}
		${topSection("/top/albums", "album", "albums", al, "charts/albums")}
		<div class="grid">
			<div class="span4">${section(
				"how much i’ve been listening /pulse",
				ui.columns(st.pulse(plays, step, { count: 16 }), step),
				{
					tools: ui.tabs("", p, "pulse", STEPS, step),
					more: arrow(href("pulse", { step }), "/pulse"),
					accent: "orange",
				},
			)}</div>
			<div class="span2">${section("every month", ui.sparkline(st.pulse(plays, "month")) + yearList(S), { accent: "pink" })}</div>
		</div>`,
	};
}

export const homeBanner: Banner = {
	title: "music",
	sub: 'what i’ve been listening to, scrobbled to <a href="https://teal.fm">teal.fm</a>',
	big: true,
};

function yearList(S: Ctx): string {
	const years = S.years();
	if (!years.length) return "";
	const counts = years.map((y) => [y, S.plays(String(y)).length] as const);
	return `<dl class="kv">${counts
		.map(
			([y, n]) =>
				`<dt><a href="${esc(href("charts/artists", { in: String(y) }))}">${y}</a></dt><dd>${num(n)}</dd>`,
		)
		.join("")}</dl>`;
}

// ---- charts ------------------------------------------------------------------

const KIND_OF = {
	artists: "artist",
	tracks: "track",
	albums: "album",
} as const;
export type ChartKind = keyof typeof KIND_OF;

export function charts(S: Ctx, p: RouteParams, which: ChartKind): View {
	const kind = KIND_OF[which];
	const range = st.parseRange(one(p.in) || "alltime");
	const list: Entry[] = S.top(kind, range.spec);
	const pg = pageOf(p.page);
	const route = "charts/" + which;
	return {
		title: `top ${which}`,
		banner: {
			title: `top ${which}`,
			crumbs: [MUSIC],
			sub: esc(range.label),
			hue: ACCENT[kind],
		},
		density: densityOf(S.plays(range.spec)),
		body: `
		${rangeBar(S, route, p, range, ACCENT[kind])}
		${pg === 1 ? section(`/top/${which}`, ui.tiles(S.idx, list), { accent: ACCENT[kind], cls: "top" }) : ""}
		${section(
			plural(list.length, kind),
			ui.chartTable(S.idx, list, {
				offset: (pg - 1) * PER_PAGE,
				limit: PER_PAGE,
			}) + ui.pager(route, p, pg, list.length, PER_PAGE),
			{ accent: ACCENT[kind] },
		)}`,
	};
}

// ---- filters shared by scrobbles & pulse -------------------------------------

interface Filter {
	kind: Kind;
	key: string;
	params: Params;
	label: string;
}

function filterOf(p: RouteParams): Filter | null {
	const artists = all(p.artist);
	const track = one(p.track);
	const album = one(p.album);
	if (track && artists.length) {
		return {
			kind: "track",
			key: st.trackKeyOf(track, artists),
			params: { artist: artists, track },
			label: `${ui.trackLink(track, artists)} <span class="muted">by</span> ${ui.artistLinks(artists)}`,
		};
	}
	if (album && artists.length) {
		return {
			kind: "album",
			key: st.albumKeyOf(album, artists[0]),
			params: { artist: artists[0], album },
			label: `${ui.albumLink(album, artists[0])} <span class="muted">by</span> ${ui.artistLink(artists[0])}`,
		};
	}
	if (artists.length)
		return {
			kind: "artist",
			key: st.artistKey(artists[0]),
			params: { artist: artists[0] },
			label: ui.artistLink(artists[0]),
		};
	return null;
}

const filteredPlays = (S: Ctx, f: Filter | null) =>
	f ? S.entityPlays(f.kind, f.key) : S.idx.plays;

const filterLine = (f: Filter, clear: string) =>
	`<p class="filter">only ${f.label} <a href="${esc(clear)}" class="x" title="clear filter" aria-label="clear filter">[x]</a></p>`;

export function scrobbles(S: Ctx, p: RouteParams): View {
	const range = st.parseRange(one(p.in) || "alltime");
	const f = filterOf(p);
	const plays = st.inRange(filteredPlays(S, f), range);
	const pg = pageOf(p.page);
	return {
		title: "scrobbles",
		banner: {
			title: "scrobbles",
			crumbs: [MUSIC],
			sub: esc(range.label),
			hue: "green",
		},
		density: densityOf(plays),
		body: `
		${f ? filterLine(f, href("scrobbles", { in: one(p.in) })) : ""}
		${rangeBar(S, "scrobbles", p, range, "green")}
		${section(
			plural(plays.length, "scrobble"),
			ui.scrobbleTable(S.idx, plays, {
				offset: (pg - 1) * PER_PAGE,
				limit: PER_PAGE,
				showAlbum: true,
			}) + ui.pager("scrobbles", p, pg, plays.length, PER_PAGE),
			{ accent: "green" },
		)}`,
	};
}

export function pulsePage(S: Ctx, p: RouteParams): View {
	const range = st.parseRange(one(p.in) || "alltime");
	const stepParam = one(p.step);
	const step: Step = isStep(stepParam) ? stepParam : "month";
	const f = filterOf(p);
	const plays = st.inRange(filteredPlays(S, f), range);
	const opts = range.step
		? {
				start: range.from,
				end: new Date(Math.min(range.to - 1, Date.now())),
			}
		: {};
	const buckets =
		plays.length || range.step ? st.pulse(plays, step, opts) : [];
	const linkParams = f ? f.params : {};
	return {
		title: "pulse",
		banner: {
			title: "pulse",
			crumbs: [MUSIC],
			sub: esc(range.label),
			hue: "orange",
		},
		density: densityOf(plays),
		body: `
		${f ? filterLine(f, href("pulse", { in: one(p.in), step })) : ""}
		${rangeBar(S, "pulse", p, range, "orange")}
		${section(
			plural(plays.length, "scrobble"),
			(buckets.length <= 24
				? ui.columns(buckets, step, { linkParams })
				: ui.sparkline(buckets, { linkParams })) +
				ui.pulseTable(buckets, { linkParams }),
			{
				tools: ui.tabs("pulse", p, "step", STEPS, step),
				accent: "orange",
			},
		)}`,
	};
}

// ---- entity pages ------------------------------------------------------------

interface Subject {
	kind: Kind;
	key: string;
	title: string;
	artists: string[];
}

function scrobbleParams(e: Subject): Params {
	if (e.kind === "artist") return { artist: e.title };
	if (e.kind === "track") return { artist: e.artists, track: e.title };
	return { artist: e.artists[0], album: e.title };
}

function entityHead(
	S: Ctx,
	e: Subject,
	sub: string,
	artSeed: string,
): Omit<View, "body"> {
	return {
		title: e.title,
		banner: {
			title: e.title,
			crumbs: [
				MUSIC,
				{ label: e.kind + "s", href: href("charts/" + e.kind + "s") },
			],
			sub,
			hue: ui.hueName(artSeed),
			cover: { seed: artSeed, mbids: S.idx.covers[e.kind].get(e.key) },
		},
		density: densityOf(S.entityPlays(e.kind, e.key)),
	};
}

function facts(S: Ctx, e: Subject): string {
	const { kind, key } = e;
	const plays = S.entityPlays(kind, key);
	const entry = (S.top(kind, "alltime") as Entry[]).find(
		(x) => x.key === key,
	);
	const listened = plays.reduce((s, x) => s + (x.duration || 0), 0);
	const thisYear = st.inRange(plays, st.parseRange("year")).length;
	return `<div class="facts ac-${ACCENT[kind]}">
			<dl>
				${entry ? `<dt>rank</dt><dd><a href="${esc(href("charts/" + kind + "s"))}">#${entry.rank}</a> <span class="muted">all time</span> ${kind !== "artist" ? ui.certBadge(kind, entry.count, { label: true }) : ""}</dd>` : ""}
				<dt>plays</dt><dd><a href="${esc(href("scrobbles", scrobbleParams(e)))}">${num(plays.length)}</a>${thisYear ? ` <span class="muted">(${num(thisYear)} this year)</span>` : ""}</dd>
				${listened ? `<dt>listened</dt><dd>${listened >= 3600 ? num(Math.round(listened / 3600)) + ' <span class="muted">hours</span>' : Math.round(listened / 60) + ' <span class="muted">minutes</span>'}</dd>` : ""}
				${
					plays.length
						? `<dt>first</dt><dd>${isoDate(plays[plays.length - 1].time)}</dd><dt>last</dt><dd>${isoDate(plays[0].time)}${
								Date.now() - plays[0].time < 7 * 86400000
									? ` <span class="muted">(${esc(ui.ago(plays[0].time))})</span>`
									: ""
							}</dd>`
						: ""
				}
			</dl>
		</div>`;
}

function entitySections(
	S: Ctx,
	p: RouteParams,
	params: Params,
	route: string,
	e: Subject,
	extraTop = "",
): string {
	const plays = S.entityPlays(e.kind, e.key);
	const pulseParam = one(p.pulse);
	const perfParam = one(p.perf);
	const pstep: Step = isStep(pulseParam) ? pulseParam : "month";
	const perfStep: Step = isStep(perfParam, ["week", "month", "year"])
		? perfParam
		: "month";
	const perfAll = S.performance(e.kind, e.key, perfStep);
	let lastRanked = perfAll.length - 1;
	while (lastRanked > 0 && perfAll[lastRanked].rank == null) lastRanked--;
	const perf = perfAll.slice(Math.max(0, lastRanked - 11), lastRanked + 1);
	// an artist i stopped playing in 2021 should show 2021, not twelve empty recent months
	const end = new Date(
		plays.length ? Math.min(Date.now(), plays[0].time) : Date.now(),
	);
	const linkParams = scrobbleParams(e);
	return `
		${facts(S, e)}
		${extraTop}
		<div class="grid">
			<div class="span3">${section(
				"/pulse",
				ui.columns(st.pulse(plays, pstep, { count: 12, end }), pstep, {
					linkParams,
				}) +
					`<h3 class="minor">all time</h3>` +
					ui.sparkline(
						st.pulse(plays, pstep === "day" ? "week" : pstep),
						{ linkParams },
					),
				{
					tools: ui.tabs(route, params, "pulse", STEPS, pstep),
					more: arrow(
						href("pulse", { ...linkParams, step: pstep }),
						"/pulse",
					),
					accent: "orange",
				},
			)}</div>
			<div class="span3">${section(
				"/performance",
				ui.performanceTable(perf, { route: "charts/" + e.kind + "s" }),
				{
					tools: ui.tabs(
						route,
						params,
						"perf",
						STEPS.slice(1),
						perfStep,
					),
					accent: "pink",
				},
			)}</div>
		</div>
		${section(
			"/var/log/scrobbles",
			ui.scrobbleTable(S.idx, plays, {
				limit: 15,
				showAlbum: e.kind !== "album",
			}),
			{
				more: arrow(
					href("scrobbles", linkParams),
					`all ${plural(plays.length, "scrobble")}`,
				),
				accent: "green",
			},
		)}`;
}

export function artist(S: Ctx, p: RouteParams): View {
	const name = one(p.name) || "";
	const key = st.artistKey(name);
	const entry = S.top("artist", "alltime").find((e) => e.key === key);
	if (!entry) return notFound(`no scrobbles by “${name}”.`);
	const subject: Subject = {
		kind: "artist",
		key,
		title: entry.name,
		artists: [entry.name],
	};
	const params: Params = {
		name: entry.name,
		in: one(p.in),
		pulse: one(p.pulse),
		perf: one(p.perf),
	};
	const range = st.parseRange(one(p.in) || "alltime");
	const plays = st.inRange(S.entityPlays("artist", key), range);
	const tracks = st.topTracks(plays);
	const albums = st.topAlbums(
		plays.filter((x) => st.artistKey(x.artists[0]) === key),
	);
	const collab = st
		.topArtists(plays)
		.filter((e) => e.key !== key)
		.slice(0, 10);
	const top = `
		<div class="rangebar ac-purple">${ui.tabs("artist", params, "in", ui.RANGES, range.spec)}</div>
		<div class="grid">
			<div class="span3">${section(
				"/tracks",
				ui.chartTable(S.idx, tracks, { limit: 15, omit: key }),
				{
					more:
						tracks.length > 15
							? `<span class="muted">${plural(tracks.length, "track")} in total</span>`
							: "",
					accent: "blue",
				},
			)}</div>
			<div class="span3">
				${section("/albums", ui.chartTable(S.idx, albums, { limit: 10, omit: key }), { accent: "red" })}
				${
					collab.length
						? section(
								"appears with",
								`<dl class="kv">${collab
									.map(
										(c) =>
											`<dt><a href="${esc(ui.artistHref(c.name))}">${esc(c.name)}</a></dt><dd>${num(c.count)}</dd>`,
									)
									.join("")}</dl>`,
								{ accent: "purple" },
							)
						: ""
				}
			</div>
		</div>`;
	return {
		...entityHead(S, subject, "", entry.name),
		body: entitySections(S, p, params, "artist", subject, top),
	};
}

export function track(S: Ctx, p: RouteParams): View {
	const title = one(p.title) || "";
	const key = st.trackKeyOf(title, all(p.artist));
	const entry = S.top("track", "alltime").find((e) => e.key === key);
	if (!entry) return notFound(`no scrobbles of “${title}”.`);
	const subject: Subject = {
		kind: "track",
		key,
		title: entry.name,
		artists: entry.artists,
	};
	const plays = S.entityPlays("track", key);
	const albums = [
		...new Set(plays.map((x) => x.album).filter((a): a is string => !!a)),
	];
	const origin = plays.find((x) => x.originUrl);
	const params: Params = {
		title: entry.name,
		artist: entry.artists,
		pulse: one(p.pulse),
		perf: one(p.perf),
	};
	const sub = `<span class="muted">by</span> ${ui.artistLinks(entry.artists)}${
		albums.length
			? ` <span class="muted">on</span> ${albums
					.slice(0, 3)
					.map((a) => ui.albumLink(a, entry.artists[0]))
					.join(", ")}`
			: ""
	}${
		origin?.originUrl
			? ` <a class="ext" href="${esc(origin.originUrl)}" target="_blank" rel="noopener">${esc(origin.service || "source")} ↗</a>`
			: ""
	}`;
	return {
		...entityHead(
			S,
			subject,
			sub,
			`${entry.name} ${entry.artists.join(", ")}`,
		),
		body: entitySections(S, p, params, "track", subject),
	};
}

export function album(S: Ctx, p: RouteParams): View {
	const artistName = one(p.artist) || "";
	const title = one(p.title) || "";
	const key = st.albumKeyOf(title, artistName);
	const entry = S.top("album", "alltime").find((e) => e.key === key);
	if (!entry) return notFound(`no scrobbles of “${title}”.`);
	const subject: Subject = {
		kind: "album",
		key,
		title: entry.name,
		artists: [entry.artist],
	};
	const plays = S.entityPlays("album", key);
	const params: Params = {
		title: entry.name,
		artist: entry.artist,
		pulse: one(p.pulse),
		perf: one(p.perf),
	};
	const top = section(
		"/tracks",
		ui.chartTable(S.idx, st.topTracks(plays), {
			omit: st.artistKey(entry.artist),
		}),
		{ accent: "blue" },
	);
	return {
		...entityHead(
			S,
			subject,
			`<span class="muted">by</span> ${ui.artistLink(entry.artist)}`,
			`${entry.name} ${entry.artist}`,
		),
		body: entitySections(S, p, params, "album", subject, top),
	};
}

export const notFound = (msg = "nothing here."): View => ({
	title: "404",
	banner: { title: "404", crumbs: [MUSIC], hue: "red" },
	density: [],
	body: `<div class="notfound"><p>${esc(msg)}</p><p>${arrow(href(""), "/music")}</p></div>`,
});

// ---- search ------------------------------------------------------------------

function matches(S: Ctx, q: string) {
	const needle = st.norm(q);
	const find = <K extends Kind>(kind: K) =>
		needle
			? S.top(kind, "alltime").filter((e) =>
					st.norm(e.name).includes(needle),
				)
			: [];
	return {
		artists: find("artist"),
		tracks: find("track"),
		albums: find("album"),
	};
}

/** the search box's dropdown: a few of each, fetched by client.ts as you type */
export function searchResults(S: Ctx, q: string): string {
	const m = matches(S, q);
	const groups = (
		[
			["artists", m.artists.slice(0, 6)],
			["tracks", m.tracks.slice(0, 6)],
			["albums", m.albums.slice(0, 4)],
		] as const
	).filter(([, l]) => l.length);
	if (!groups.length) return '<div class="grp">no matches</div>';
	return groups
		.map(
			([title, list]) =>
				`<div class="grp">${title}</div>` +
				(list as readonly Entry[])
					.map((e) => {
						const sub = ui.entrySub(e);
						return `<a href="${esc(ui.entryHref(e))}">${ui.art(ui.entrySeed(e), ui.coverFor(S.idx, e))}
						<span><b>${esc(e.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>
						<em>${num(e.count)}</em></a>`;
					})
					.join(""),
		)
		.join("");
}

/** /music/search?q=…: where the search box goes without javascript, or on enter */
export function search(S: Ctx, p: RouteParams): View {
	const q = (one(p.q) || "").trim();
	const m = matches(S, q);
	const list = (title: string, kind: Kind, entries: Entry[]) =>
		entries.length
			? section(
					`${title} <span class="muted">(${num(entries.length)})</span>`,
					ui.chartTable(S.idx, entries, { limit: 50 }),
					{ accent: ACCENT[kind] },
				)
			: "";
	const found = m.artists.length + m.tracks.length + m.albums.length;
	return {
		title: q ? `search: ${q}` : "search",
		banner: {
			title: "search",
			crumbs: [MUSIC],
			sub: q ? `“${esc(q)}”` : undefined,
			hue: "blue",
		},
		density: [],
		body: !q
			? ui.empty("search for an artist, track or album.")
			: found
				? list("/artists", "artist", m.artists) +
					list("/tracks", "track", m.tracks) +
					list("/albums", "album", m.albums)
				: ui.empty(`nothing matches “${q}”.`),
	};
}
