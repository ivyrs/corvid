// /music pages, rendered on the worker from the precomputed files (data.ts,
// model.ts). Each takes the data source and the route's query params and
// returns the page head, a density for its pixel field, and the body html.
// Visual language follows the rest of the site: path-like section headings
// over a dashed rule in the section's accent, mono key/value lists, and
// dithered pixel bands.

import type { Hue } from "~/lib/pixelField";
import * as cal from "./cal";
import type { Range, Series, Step } from "./cal";
import type { MusicData } from "./data";
import {
  CHART_CAP,
  PAGE,
  daysOf,
  decEntry,
  playsOf,
  type ChartJson,
  type EntityJson,
  type Meta,
} from "./model";
import * as st from "./stats";
import type { Entry, Kind, Play } from "./stats";
import * as ui from "./ui";
import type { Banner, Crumb, Params, RouteParams } from "./ui";

const { esc, href, num, plural, one, all } = ui;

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
const ACCENT: Record<Kind, Hue> = {
  artist: "purple",
  track: "blue",
  album: "red",
};
const MUSIC: Crumb = { label: "music", href: href("") };

const isStep = (v: unknown, from: readonly Step[] = ["day", "week", "month", "year"]): v is Step =>
  typeof v === "string" && (from as string[]).includes(v);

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
const pageOf = (n: string | string[] | undefined) => Math.max(1, parseInt(one(n) ?? "", 10) || 1);
const rangeOf = (p: RouteParams, key = "in", fallback = "alltime") =>
  cal.parseRange(one(p[key]) || fallback);
const seriesOfMeta = (m: Meta): Series => ({ first: m.first, counts: m.days });

/** weekly listening over a range of a series, squeezed into `n` columns (0..1) */
function densityOf(s: Series, range?: Range, n = 96): number[] {
  if (!s.counts.length) return [];
  const from = Math.max(s.first, range?.from ?? -Infinity);
  const to = Math.min(cal.lastDay(s), (range?.to ?? Infinity) - 1, cal.today());
  if (from > to) return [];
  const weeks = cal.pulse(s, "week", { start: from, end: to }).map((b) => b.count);
  const cols = Math.min(n, weeks.length);
  const out = Array.from({ length: cols }, (_, i) => {
    const a = Math.floor((i * weeks.length) / cols);
    const z = Math.max(a + 1, Math.floor(((i + 1) * weeks.length) / cols));
    let sum = 0;
    for (let k = a; k < z; k++) sum += weeks[k];
    return sum / (z - a);
  });
  const max = Math.max(1, ...out);
  return out.map((c) => Math.sqrt(c / max));
}

/** years with plays, newest first */
function yearsOf(s: Series): number[] {
  if (!s.counts.length) return [];
  const out: number[] = [];
  for (let y = cal.yearOfDay(cal.lastDay(s)); y >= cal.yearOfDay(s.first); y--)
    if (cal.sum(s, cal.dayNum(y, 0), cal.dayNum(y + 1, 0))) out.push(y);
  return out;
}

function rangeBar(
  years: number[],
  route: string,
  params: Params,
  range: Range,
  accent: string,
): string {
  const cur = range.spec;
  let stepper = "";
  if (range.step) {
    const prev = cal.specOf(cal.addSteps(range.from, range.step, -1), range.step);
    const nextFrom = cal.addSteps(range.from, range.step, 1);
    const next = nextFrom <= cal.today() ? cal.specOf(nextFrom, range.step) : null;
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

// ---- charts from plays -------------------------------------------------------

/** covers for entries worked out from a handful of plays */
function coverFromPlays<E extends Entry>(list: E[], plays: Play[]): E[] {
  const byTrack = new Map<string, string>();
  const byAlbum = new Map<string, string>();
  const byArtist = new Map<string, string>();
  for (const p of plays) {
    if (!p.releaseMbId) continue;
    if (!byTrack.has(st.trackKey(p))) byTrack.set(st.trackKey(p), p.releaseMbId);
    const ak = st.albumKey(p);
    if (ak && !byAlbum.has(ak)) byAlbum.set(ak, p.releaseMbId);
    for (const a of p.artists)
      if (!byArtist.has(st.artistKey(a))) byArtist.set(st.artistKey(a), p.releaseMbId);
  }
  const pick = { track: byTrack, album: byAlbum, artist: byArtist };
  for (const e of list) {
    const mbid = pick[e.kind].get(e.key);
    if (mbid) e.covers = [mbid];
  }
  return list;
}

interface Chart {
  total: Record<Kind, number>;
  lists: Record<Kind, Entry[]>;
}

const decChart = (j: ChartJson): Chart => ({
  total: j.total,
  lists: {
    artist: j.artist.map((e) => decEntry("artist", e)),
    track: j.track.map((e) => decEntry("track", e)),
    album: j.album.map((e) => decEntry("album", e)),
  },
});

function chartOfPlays(plays: Play[]): Chart {
  const lists = {
    artist: coverFromPlays(st.topArtists(plays), plays),
    track: coverFromPlays(st.topTracks(plays), plays),
    album: coverFromPlays(st.topAlbums(plays), plays),
  } as Record<Kind, Entry[]>;
  return {
    total: {
      artist: lists.artist.length,
      track: lists.track.length,
      album: lists.album.length,
    },
    lists,
  };
}

/** a period's chart: precomputed, except days, which come from their month's plays */
async function chartFor(M: MusicData, range: Range): Promise<Chart | null> {
  if (range.step === "day") {
    const list = await M.month(cal.specOf(range.from, "month"));
    if (!list) return null;
    const days = daysOf(list);
    const first = days.indexOf(range.from);
    if (first < 0) return chartOfPlays([]);
    let end = first;
    while (end < days.length && days[end] === range.from) end++;
    return chartOfPlays(playsOf(list, first, end));
  }
  const j = await M.chart(cal.periodSpec(range));
  return j ? decChart(j) : chartOfPlays([]);
}

// ---- pages -------------------------------------------------------------------

export const homeBanner: Banner = {
  title: "music",
  sub: "what i’ve been listening to",
  big: true,
};

const noData = (): View => ({
  title: "music",
  banner: homeBanner,
  density: [],
  body: `<div class="loading"><h2>no scrobbles here yet</h2><p>the precomputed listening data is missing from this build (<code>pnpm music</code> makes it). the last few plays are on <a href="/">the homepage</a>.</p></div>`,
});

export async function home(M: MusicData, p: RouteParams, whoami: string): Promise<View> {
  const meta = await M.meta();
  if (!meta) return noData();
  const series = seriesOfMeta(meta);
  const T = cal.today();
  const r = (k: string) => rangeOf(p, k, "month");
  const ranges = {
    artist: r("artists"),
    track: r("tracks"),
    album: r("albums"),
  };
  const pulseStep = one(p.pulse);
  const step: Step = isStep(pulseStep) ? pulseStep : "week";

  const [recentLive, ...charts] = await Promise.all([
    M.recent(),
    ...(["artist", "track", "album"] as Kind[]).map((k) => chartFor(M, ranges[k])),
  ]);
  // plays since this build, which the precomputed counts don't have yet
  const live = recentLive.filter((x) => x.time > meta.newest);
  let recent: Play[] = recentLive;
  if (!recent.length) {
    const latest = await M.month(cal.specOf(cal.lastDay(series), "month"));
    recent = latest ? playsOf(latest, 0, 10) : [];
  }
  const last = recent[0];

  const countIn = (spec: string) => {
    if (spec === "alltime") return meta.total + live.length;
    const rg = cal.parseRange(spec, T);
    return (
      cal.sum(series, rg.from, rg.to) + live.filter((x) => x.day >= rg.from && x.day < rg.to).length
    );
  };

  const topSection = (
    title: string,
    kind: Kind,
    key: string,
    range: Range,
    chart: Chart | null,
    route: string,
  ) =>
    section(title, ui.tiles(chart?.lists[kind] ?? []), {
      tools: ui.tabs("", p, key, ui.RANGES, range.spec),
      more: arrow(href(route, { in: range.spec }), "/" + route.replace("charts/", "")),
      accent: ACCENT[kind],
      cls: "top",
    });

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
        `<dt>${label}</dt><dd><a href="${esc(href("scrobbles", { in: spec }))}">${num(countIn(spec))}</a></dd>`,
    )
    .join("");
  const playing = last && Date.now() - last.time < 15 * 60000;
  const proc = `<div class="proc">
			<p class="whoami">${esc(whoami)}</p>
			<p class="rule" aria-hidden="true">${"-".repeat(Math.min(28, whoami.length))}</p>
			<dl>
				${
          last
            ? `<dt>${playing ? "playing" : "music"}</dt><dd>${playing ? "listening to" : "last listened to"}
					${ui.trackLink(last.track, last.artists)} <span class="muted">by</span> ${last.artists.map(ui.artistLink).join(" &amp; ")}
					<span class="muted">(${esc(ui.ago(last.time))})</span></dd>`
            : ""
        }
				${counts}
				<dt>library</dt><dd>${num(meta.library.artist)} <span class="muted">artists</span>, ${num(meta.library.track)} <span class="muted">tracks</span>, ${num(meta.library.album)} <span class="muted">albums</span></dd>
				${meta.listened ? `<dt>listened</dt><dd>${num(Math.round(meta.listened / 3600))} <span class="muted">hours with known length</span></dd>` : ""}
				${meta.total ? `<dt>since</dt><dd>${cal.ymd(meta.first)}</dd>` : ""}
			</dl>
			${ui.swatches()}
		</div>`;

  const years = yearsOf(series);
  const yearList = years.length
    ? `<dl class="kv">${years
        .map(
          (y) =>
            `<dt><a href="${esc(href("charts/artists", { in: String(y) }))}">${y}</a></dt><dd>${num(cal.sum(series, cal.dayNum(y, 0), cal.dayNum(y + 1, 0)))}</dd>`,
        )
        .join("")}</dl>`
    : "";

  return {
    title: "music",
    banner: homeBanner,
    density: densityOf(series),
    body: `
		<div class="grid">
			<div class="span4">${section("/var/log/scrobbles", ui.scrobbleTable(recent, { limit: 10 }), { more: arrow(href("scrobbles"), "/scrobbles"), accent: "green" })}</div>
			<div class="span2">${section("/proc/" + esc(whoami.split("@")[0]), proc, { accent: "yin" })}</div>
		</div>
		${topSection("/top/artists", "artist", "artists", ranges.artist, charts[0], "charts/artists")}
		${topSection("/top/tracks", "track", "tracks", ranges.track, charts[1], "charts/tracks")}
		${topSection("/top/albums", "album", "albums", ranges.album, charts[2], "charts/albums")}
		<div class="grid">
			<div class="span4">${section(
        "how much i’ve been listening /pulse",
        ui.columns(cal.pulse(series, step, { count: 16, end: T }), step),
        {
          tools: ui.tabs("", p, "pulse", STEPS, step),
          more: arrow(href("pulse", { step }), "/pulse"),
          accent: "orange",
        },
      )}</div>
			<div class="span2">${section("every month", ui.sparkline(cal.pulse(series, "month", { end: T })) + yearList, { accent: "pink" })}</div>
		</div>`,
  };
}

// ---- charts ------------------------------------------------------------------

const KIND_OF = {
  artists: "artist",
  tracks: "track",
  albums: "album",
} as const;
export type ChartKind = keyof typeof KIND_OF;

export async function charts(M: MusicData, p: RouteParams, which: ChartKind): Promise<View> {
  const meta = await M.meta();
  if (!meta) return noData();
  const kind = KIND_OF[which];
  const range = rangeOf(p);
  const pg = pageOf(p.page);
  const route = "charts/" + which;
  const chart = await chartFor(M, range);
  const total = chart?.total[kind] ?? 0;
  let list: Entry[] = chart?.lists[kind] ?? [];
  // all time is complete, a page per file; other periods keep their top CHART_CAP
  const available =
    range.step === "day" || range.spec === "alltime" ? total : Math.min(total, CHART_CAP);
  if (range.spec === "alltime" && pg > 1) {
    const page = await M.page(kind, pg);
    list = page?.map((e) => decEntry(kind, e)) ?? [];
  } else list = list.slice((pg - 1) * PAGE, pg * PAGE);
  const series = seriesOfMeta(meta);
  return {
    title: `top ${which}`,
    banner: {
      title: `top ${which}`,
      crumbs: [MUSIC],
      sub: esc(range.label),
      hue: ACCENT[kind],
    },
    density: densityOf(series, range),
    body: `
		${rangeBar(yearsOf(series), route, p, range, ACCENT[kind])}
		${pg === 1 ? section(`/top/${which}`, ui.tiles(list), { accent: ACCENT[kind], cls: "top" }) : ""}
		${section(
      plural(total, kind) +
        (available < total ? ` <span class="muted">(top ${num(available)} shown)</span>` : ""),
      ui.chartTable(list, { limit: PAGE }) + ui.pager(route, p, pg, available, PAGE),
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
  if (track && artists.length)
    return {
      kind: "track",
      key: st.trackKeyOf(track, artists),
      params: { artist: artists, track },
      label: `${ui.trackLink(track, artists)} <span class="muted">by</span> ${ui.artistLinks(artists)}`,
    };
  if (album && artists.length)
    return {
      kind: "album",
      key: st.albumKeyOf(album, artists[0]),
      params: { artist: artists[0], album },
      label: `${ui.albumLink(album, artists[0])} <span class="muted">by</span> ${ui.artistLink(artists[0])}`,
    };
  if (artists.length)
    return {
      kind: "artist",
      key: st.artistKey(artists[0]),
      params: { artist: artists[0] },
      label: ui.artistLink(artists[0]),
    };
  return null;
}

const filterLine = (f: Filter, clear: string) =>
  `<p class="filter">only ${f.label} <a href="${esc(clear)}" class="x" title="clear filter" aria-label="clear filter">[x]</a></p>`;

/** [first, end) indices of the plays (newest first) whose days fall in range */
function indicesIn(days: Int32Array, range: Range): [number, number] {
  let a = 0;
  while (a < days.length && days[a] >= range.to) a++;
  let b = a;
  while (b < days.length && days[b] >= range.from) b++;
  return [a, b];
}

/** one page of every play in a range, newest first, from the month files */
async function pageOfPlays(
  M: MusicData,
  s: Series,
  range: Range,
  offset: number,
  limit: number,
): Promise<Play[]> {
  const out: Play[] = [];
  const from = Math.max(range.from, s.first);
  const to = Math.min(range.to, cal.lastDay(s) + 1);
  let skip = offset;
  for (
    let m = cal.startDay(to - 1, "month");
    m >= cal.startDay(from, "month") && out.length < limit;
    m = cal.addSteps(m, "month", -1)
  ) {
    const inMonth = cal.sum(s, Math.max(m, from), Math.min(cal.addSteps(m, "month"), to));
    if (skip >= inMonth) {
      skip -= inMonth;
      continue;
    }
    const list = await M.month(cal.specOf(m, "month"));
    if (!list) continue;
    const [a, b] = indicesIn(daysOf(list), range);
    out.push(...playsOf(list, a + skip, Math.min(b, a + skip + limit - out.length)));
    skip = 0;
  }
  return out;
}

interface Filtered {
  rec: EntityJson | null;
  series: Series;
}

async function filtered(M: MusicData, meta: Meta, f: Filter | null): Promise<Filtered> {
  if (!f) return { rec: null, series: seriesOfMeta(meta) };
  const rec = await M.entity(f.kind, f.key);
  return { rec, series: cal.seriesOf(rec ? daysOf(rec.p) : []) };
}

export async function scrobbles(M: MusicData, p: RouteParams): Promise<View> {
  const meta = await M.meta();
  if (!meta) return noData();
  const range = rangeOf(p);
  const f = filterOf(p);
  const pg = pageOf(p.page);
  const { rec, series } = await filtered(M, meta, f);
  let total: number;
  let plays: Play[];
  if (f) {
    const [a, b] = rec ? indicesIn(daysOf(rec.p), range) : [0, 0];
    total = b - a;
    plays = rec ? playsOf(rec.p, a + (pg - 1) * PAGE, Math.min(b, a + pg * PAGE)) : [];
  } else {
    total = range.spec === "alltime" ? meta.total : cal.sum(series, range.from, range.to);
    plays = await pageOfPlays(M, series, range, (pg - 1) * PAGE, PAGE);
  }
  return {
    title: "scrobbles",
    banner: {
      title: "scrobbles",
      crumbs: [MUSIC],
      sub: esc(range.label),
      hue: "green",
    },
    density: densityOf(series, range),
    body: `
		${f ? filterLine(f, href("scrobbles", { in: one(p.in) })) : ""}
		${rangeBar(yearsOf(seriesOfMeta(meta)), "scrobbles", p, range, "green")}
		${section(
      plural(total, "scrobble"),
      ui.scrobbleTable(plays, { showAlbum: true }) + ui.pager("scrobbles", p, pg, total, PAGE),
      { accent: "green" },
    )}`,
  };
}

export async function pulsePage(M: MusicData, p: RouteParams): Promise<View> {
  const meta = await M.meta();
  if (!meta) return noData();
  const range = rangeOf(p);
  const stepParam = one(p.step);
  const step: Step = isStep(stepParam) ? stepParam : "month";
  const f = filterOf(p);
  const { series } = await filtered(M, meta, f);
  const T = cal.today();
  const total = cal.sum(series, range.from, range.to);
  // years of days would be thousands of rows: keep the latest of them
  const MAX_BUCKETS = 400;
  const end = range.step ? Math.min(range.to - 1, T) : T;
  const want = range.step ? range.from : series.first;
  const earliest = cal.addSteps(cal.startDay(end, step), step, -(MAX_BUCKETS - 1));
  const clipped = cal.startDay(want, step) < earliest;
  const buckets =
    range.step || total ? cal.pulse(series, step, { start: Math.max(want, earliest), end }) : [];
  const linkParams = f ? f.params : {};
  return {
    title: "pulse",
    banner: {
      title: "pulse",
      crumbs: [MUSIC],
      sub: esc(range.label),
      hue: "orange",
    },
    density: densityOf(series, range),
    body: `
		${f ? filterLine(f, href("pulse", { in: one(p.in), step })) : ""}
		${rangeBar(yearsOf(seriesOfMeta(meta)), "pulse", p, range, "orange")}
		${section(
      plural(total, "scrobble") +
        (clipped ? ` <span class="muted">(the last ${MAX_BUCKETS} ${step}s)</span>` : ""),
      (buckets.length <= 24
        ? ui.columns(buckets, step, { linkParams })
        : ui.sparkline(buckets, { linkParams })) + ui.pulseTable(buckets, { linkParams }),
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
  rec: EntityJson;
  days: Int32Array;
  series: Series;
}

function subjectOf(kind: Kind, key: string, rec: EntityJson): Subject {
  const days = daysOf(rec.p);
  const artists =
    kind === "artist" ? [rec.n] : kind === "track" ? (rec.a as string[]) : [rec.a as string];
  return {
    kind,
    key,
    title: rec.n,
    artists,
    rec,
    days,
    series: cal.seriesOf(days),
  };
}

function scrobbleParams(e: Subject): Params {
  if (e.kind === "artist") return { artist: e.title };
  if (e.kind === "track") return { artist: e.artists, track: e.title };
  return { artist: e.artists[0], album: e.title };
}

function entityHead(e: Subject, sub: string, artSeed: string): Omit<View, "body"> {
  return {
    title: e.title,
    banner: {
      title: e.title,
      crumbs: [MUSIC, { label: e.kind + "s", href: href("charts/" + e.kind + "s") }],
      sub,
      hue: ui.hueName(artSeed),
      cover: { seed: artSeed, mbids: e.rec.cv },
    },
    density: densityOf(e.series),
  };
}

function facts(e: Subject): string {
  const { kind, rec, days } = e;
  const n = days.length;
  const thisYear = cal.sum(e.series, cal.startDay(cal.today(), "year"), Infinity);
  const [newest] = playsOf(rec.p, 0, 1);
  return `<div class="facts ac-${ACCENT[kind]}">
			<dl>
				<dt>rank</dt><dd><a href="${esc(href("charts/" + kind + "s"))}">#${rec.r}</a> <span class="muted">all time</span> ${kind !== "artist" ? ui.certBadge(kind, rec.c, { label: true }) : ""}</dd>
				<dt>plays</dt><dd><a href="${esc(href("scrobbles", scrobbleParams(e)))}">${num(rec.c)}</a>${thisYear ? ` <span class="muted">(${num(thisYear)} this year)</span>` : ""}</dd>
				${rec.l ? `<dt>listened</dt><dd>${rec.l >= 3600 ? num(Math.round(rec.l / 3600)) + ' <span class="muted">hours</span>' : Math.round(rec.l / 60) + ' <span class="muted">minutes</span>'}</dd>` : ""}
				${
          n
            ? `<dt>first</dt><dd>${cal.ymd(days[n - 1])}</dd><dt>last</dt><dd>${cal.ymd(days[0])}${
                newest && Date.now() - newest.time < 7 * 86400000
                  ? ` <span class="muted">(${esc(ui.ago(newest.time))})</span>`
                  : ""
              }</dd>`
            : ""
        }
			</dl>
		</div>`;
}

function performanceRows(e: Subject, step: Step): cal.PerformanceRow[] {
  const ranked = e.rec.perf[step] ?? [];
  if (!ranked.length) return [];
  const lastDn = ranked[ranked.length - 1][0];
  const firstPlay = e.days[e.days.length - 1];
  const from = Math.max(cal.addSteps(lastDn, step, -11), cal.startDay(firstPlay, step));
  const byDn = new Map(ranked.map(([dn, rank, count]) => [dn, { rank, count }]));
  return cal.bucketsBetween(step, from, lastDn).map((b) => {
    const r = byDn.get(b.dn);
    return { ...b, rank: r?.rank ?? null, count: r?.count ?? 0 };
  });
}

function entitySections(
  p: RouteParams,
  params: Params,
  route: string,
  e: Subject,
  extraTop = "",
): string {
  const pulseParam = one(p.pulse);
  const perfParam = one(p.perf);
  const pstep: Step = isStep(pulseParam) ? pulseParam : "month";
  const perfStep: Step = isStep(perfParam, ["week", "month", "year"]) ? perfParam : "month";
  // an artist i stopped playing in 2021 should show 2021, not twelve empty recent months
  const end = e.days.length ? Math.min(cal.today(), e.days[0]) : cal.today();
  const linkParams = scrobbleParams(e);
  return `
		${facts(e)}
		${extraTop}
		<div class="grid">
			<div class="span3">${section(
        "/pulse",
        ui.columns(cal.pulse(e.series, pstep, { count: 12, end }), pstep, { linkParams }) +
          `<h3 class="minor">all time</h3>` +
          ui.sparkline(
            cal.pulse(e.series, pstep === "day" ? "week" : pstep, {
              end: cal.today(),
            }),
            { linkParams },
          ),
        {
          tools: ui.tabs(route, params, "pulse", STEPS, pstep),
          more: arrow(href("pulse", { ...linkParams, step: pstep }), "/pulse"),
          accent: "orange",
        },
      )}</div>
			<div class="span3">${section(
        "/performance",
        ui.performanceTable(performanceRows(e, perfStep), {
          route: "charts/" + e.kind + "s",
        }),
        {
          tools: ui.tabs(route, params, "perf", STEPS.slice(1), perfStep),
          accent: "pink",
        },
      )}</div>
		</div>
		${section(
      "/var/log/scrobbles",
      ui.scrobbleTable(playsOf(e.rec.p, 0, 15), {
        showAlbum: e.kind !== "album",
      }),
      {
        more: arrow(href("scrobbles", linkParams), `all ${plural(e.rec.c, "scrobble")}`),
        accent: "green",
      },
    )}`;
}

export async function artist(M: MusicData, p: RouteParams): Promise<View> {
  const name = one(p.name) || "";
  const key = st.artistKey(name);
  const rec = await M.entity("artist", key);
  if (!rec) return notFound(`no scrobbles by “${name}”.`);
  const e = subjectOf("artist", key, rec);
  const params: Params = {
    name: rec.n,
    in: one(p.in),
    pulse: one(p.pulse),
    perf: one(p.perf),
  };
  const range = rangeOf(p);
  let tracks: Entry[];
  let albums: Entry[];
  let collab: [string, number][];
  let trackTotal: number;
  if (range.spec === "alltime") {
    tracks = (rec.top?.track ?? []).map((x) => decEntry("track", x));
    albums = (rec.top?.album ?? []).map((x) => decEntry("album", x));
    collab = rec.top?.with ?? [];
    trackTotal = new Set(rec.p.x.map((v) => st.trackKeyOf(v[0], v[1]))).size;
  } else {
    const [a, b] = indicesIn(e.days, range);
    const plays = playsOf(rec.p, a, b);
    const all = coverFromPlays(st.topTracks(plays), plays);
    trackTotal = all.length;
    tracks = all.slice(0, 15);
    albums = coverFromPlays(
      st.topAlbums(plays.filter((x) => st.artistKey(x.artists[0]) === key)),
      plays,
    ).slice(0, 10);
    collab = st
      .topArtists(plays)
      .filter((x) => x.key !== key)
      .slice(0, 10)
      .map((x) => [x.name, x.count]);
  }
  const top = `
		<div class="rangebar ac-purple">${ui.tabs("artist", params, "in", ui.RANGES, range.spec)}</div>
		<div class="grid">
			<div class="span3">${section("/tracks", ui.chartTable(tracks, { limit: 15, omit: key }), {
        more:
          trackTotal > 15
            ? `<span class="muted">${plural(trackTotal, "track")} in total</span>`
            : "",
        accent: "blue",
      })}</div>
			<div class="span3">
				${section("/albums", ui.chartTable(albums, { limit: 10, omit: key }), { accent: "red" })}
				${
          collab.length
            ? section(
                "appears with",
                `<dl class="kv">${collab
                  .map(
                    ([n, c]) =>
                      `<dt><a href="${esc(ui.artistHref(n))}">${esc(n)}</a></dt><dd>${num(c)}</dd>`,
                  )
                  .join("")}</dl>`,
                { accent: "purple" },
              )
            : ""
        }
			</div>
		</div>`;
  return {
    ...entityHead(e, "", rec.n),
    body: entitySections(p, params, "artist", e, top),
  };
}

export async function track(M: MusicData, p: RouteParams): Promise<View> {
  const title = one(p.title) || "";
  const key = st.trackKeyOf(title, all(p.artist));
  const rec = await M.entity("track", key);
  if (!rec) return notFound(`no scrobbles of “${title}”.`);
  const e = subjectOf("track", key, rec);
  const albums = [...new Set(rec.p.x.map((v) => v[2]).filter((a): a is string => !!a))];
  const origin = rec.p.x.find((v) => v[4]);
  const params: Params = {
    title: rec.n,
    artist: e.artists,
    pulse: one(p.pulse),
    perf: one(p.perf),
  };
  const sub = `<span class="muted">by</span> ${ui.artistLinks(e.artists)}${
    albums.length
      ? ` <span class="muted">on</span> ${albums
          .slice(0, 3)
          .map((a) => ui.albumLink(a, e.artists[0]))
          .join(", ")}`
      : ""
  }${
    origin?.[4]
      ? ` <a class="ext" href="${esc(origin[4])}" target="_blank" rel="noopener">${esc(origin[5] || "source")} ↗</a>`
      : ""
  }`;
  return {
    ...entityHead(e, sub, `${rec.n} ${e.artists.join(", ")}`),
    body: entitySections(p, params, "track", e),
  };
}

export async function album(M: MusicData, p: RouteParams): Promise<View> {
  const artistName = one(p.artist) || "";
  const title = one(p.title) || "";
  const key = st.albumKeyOf(title, artistName);
  const rec = await M.entity("album", key);
  if (!rec) return notFound(`no scrobbles of “${title}”.`);
  const e = subjectOf("album", key, rec);
  const params: Params = {
    title: rec.n,
    artist: e.artists[0],
    pulse: one(p.pulse),
    perf: one(p.perf),
  };
  const top = section(
    "/tracks",
    ui.chartTable(
      (rec.top?.track ?? []).map((x) => decEntry("track", x)),
      {
        omit: st.artistKey(e.artists[0]),
      },
    ),
    { accent: "blue" },
  );
  return {
    ...entityHead(
      e,
      `<span class="muted">by</span> ${ui.artistLink(e.artists[0])}`,
      `${rec.n} ${e.artists[0]}`,
    ),
    body: entitySections(p, params, "album", e, top),
  };
}

export const notFound = (msg = "nothing here."): View => ({
  title: "404",
  banner: { title: "404", crumbs: [MUSIC], hue: "red" },
  density: [],
  body: `<div class="notfound"><p>${esc(msg)}</p><p>${arrow(href(""), "/music")}</p></div>`,
});

// ---- search ------------------------------------------------------------------

/** /music/search?q=…: where the search box goes without javascript, or on enter */
export async function search(M: MusicData, p: RouteParams): Promise<View> {
  const q = (one(p.q) || "").trim();
  const idx = q ? await M.search() : null;
  const needle = q.toLowerCase();
  const ranked = <E extends Entry>(list: E[]) => {
    let prev = -1;
    let r = 0;
    list.forEach((e, i) => {
      if (e.count !== prev) {
        r = i + 1;
        prev = e.count;
      }
      e.rank = r;
    });
    return list;
  };
  const find = <T extends unknown[]>(rows: T[] | undefined, mk: (row: T) => Entry) =>
    ranked((rows ?? []).map(mk)).filter((e) => e.name.toLowerCase().includes(needle));
  const m = {
    artist: find(idx?.artist, ([n, c]) => ({
      kind: "artist",
      key: "",
      name: n,
      count: c,
      rank: 0,
    })),
    track: find(idx?.track, ([n, a, c]) => ({
      kind: "track",
      key: "",
      name: n,
      artists: a,
      album: null,
      count: c,
      rank: 0,
    })),
    album: find(idx?.album, ([n, a, c]) => ({
      kind: "album",
      key: "",
      name: n,
      artist: a,
      count: c,
      rank: 0,
    })),
  };
  const list = (title: string, kind: Kind, entries: Entry[]) =>
    entries.length
      ? section(
          `${title} <span class="muted">(${num(entries.length)})</span>`,
          ui.chartTable(entries, { limit: 50 }),
          { accent: ACCENT[kind] },
        )
      : "";
  const found = m.artist.length + m.track.length + m.album.length;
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
        ? list("/artists", "artist", m.artist) +
          list("/tracks", "track", m.track) +
          list("/albums", "album", m.album)
        : ui.empty(`nothing matches “${q}”.`),
  };
}
