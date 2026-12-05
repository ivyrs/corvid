// /music in the browser: loads my teal.fm plays straight from my PDS (cached
// in IndexedDB), then renders hash routes (#/charts/artists, #/artist?name=…)
// into the page that music.astro prerendered.

import { startPixelField, type PixelField } from "~/lib/pixelField";
import { COLLECTIONS, listRecords, resolvePds } from "./repo";
import * as st from "./stats";
import type { Index, Kind, Play, Step } from "./stats";
import { dropCache, loadCache, saveCache } from "./store";
import * as ui from "./ui";
import type { RouteParams } from "./ui";
import * as views from "./views";
import type { Ctx, View } from "./views";

const { esc, num } = ui;

// while the page is open, check for new plays this often
const REFRESH_EVERY = 5 * 60 * 1000;
const PDS_KEY = "music:pds";

const ROUTES: Record<string, (S: Ctx, p: RouteParams) => View> = {
	"": views.home,
	"charts/artists": (S, p) => views.charts(S, p, "artists"),
	"charts/tracks": (S, p) => views.charts(S, p, "tracks"),
	"charts/albums": (S, p) => views.charts(S, p, "albums"),
	scrobbles: views.scrobbles,
	pulse: views.pulsePage,
	artist: views.artist,
	track: views.track,
	album: views.album,
};

/** "#/artist?name=x" → { path: "artist", p: { name: "x" } }; null for other hashes (#content) */
function parseHash(): { path: string; p: RouteParams } | null {
	const h = location.hash;
	if (h && !h.startsWith("#/")) return null;
	const [path, qs] = h.replace(/^#\/?/, "").split("?");
	const q = new URLSearchParams(qs || "");
	const p: RouteParams = {};
	for (const k of new Set(q.keys())) {
		const values = q.getAll(k);
		p[k] = values.length > 1 ? values : values[0];
	}
	return { path: path.replace(/\/+$/, ""), p };
}

/** run fn at most every `ms` while plays stream in */
function throttle(fn: () => void, ms: number) {
	let last = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;
	const fire = () => {
		last = Date.now();
		timer = null;
		fn();
	};
	const t = () => {
		if (timer) return;
		timer = setTimeout(fire, Math.max(0, last + ms - Date.now()));
	};
	t.flush = () => {
		if (timer) {
			clearTimeout(timer);
			fire();
		}
	};
	return t;
}

export function startMusic(root: HTMLElement) {
	const did = root.dataset.did!;
	const whoami = root.dataset.whoami || did;
	const $ = <T extends Element = HTMLElement>(sel: string) =>
		root.querySelector<T>(sel)!;
	const head = $("[data-music-head]");
	const body = $("[data-music-body]");
	const status = $("[data-music-status]");
	const nav = $("[data-music-nav]");
	const search = $("[data-music-search]");
	const baseTitle = document.title;

	// ---- state -------------------------------------------------------------

	let idx: Index | null = null;
	let syncing = false;
	let progress = 0;
	let error: string | null = null;
	let syncedAt: number | null = null;
	const memo = new Map<string, unknown>();

	function setPlays(plays: Play[]) {
		idx = st.buildIndex(plays);
		memo.clear();
	}
	function cached<T>(key: string, fn: () => T): T {
		if (!memo.has(key)) memo.set(key, fn());
		return memo.get(key) as T;
	}

	const ctx: Ctx = {
		get idx() {
			return idx!;
		},
		whoami,
		plays: (spec) =>
			cached("p:" + spec, () =>
				st.inRange(idx!.plays, st.parseRange(spec)),
			),
		top: <K extends Kind>(kind: K, spec: string) =>
			cached(`t:${kind}:${spec}`, () => st.TOP[kind](ctx.plays(spec))),
		entityPlays: (kind, key) =>
			cached(`e:${kind}:${key}`, () =>
				idx!.plays.filter(st.matcher(kind, key)),
			),
		performance: (kind: Kind, key: string, step: Step) =>
			cached(`perf:${kind}:${key}:${step}`, () =>
				st.performance(idx!.plays, kind, key, step),
			),
		years: () =>
			cached("years", () =>
				[
					...new Set(
						idx!.plays.map((p) => new Date(p.time).getFullYear()),
					),
				].sort((a, b) => b - a),
			),
	};

	// ---- loading & sync ----------------------------------------------------

	async function pds(): Promise<string> {
		try {
			const url = await resolvePds(did);
			localStorage.setItem(PDS_KEY, JSON.stringify({ did, url }));
			return url;
		} catch (err) {
			// plc.directory hiccup: the last known PDS is almost certainly still right
			const known = JSON.parse(localStorage.getItem(PDS_KEY) || "null");
			if (known?.did === did) return known.url as string;
			throw err;
		}
	}

	/**
	 * Fetch plays newest first, calling onPage after every page so the page
	 * fills in while the rest streams. With stopAtKnown, stops at the first
	 * record that's already cached.
	 */
	async function syncPlays(
		url: string,
		known: Set<string>,
		stopAtKnown: boolean,
		onPage: (fresh: Play[]) => Promise<void>,
	) {
		for (const col of COLLECTIONS) {
			for await (const records of listRecords(url, did, col)) {
				let hitKnown = false;
				const fresh: Play[] = [];
				for (const r of records) {
					const id = col + "/" + r.uri.split("/").pop();
					if (known.has(id)) {
						hitKnown = true;
						continue;
					}
					known.add(id);
					const p = st.normalizePlay(r.value, id);
					if (p) fresh.push(p);
				}
				await onPage(fresh);
				// listRecords is newest first: the rest is cached
				if (hitKnown && stopAtKnown) break;
			}
		}
	}

	async function load({ full = false } = {}) {
		if (syncing) return;
		error = null;

		// 1. whatever's cached, on screen immediately
		const cache = full ? undefined : await loadCache(did);
		let plays = cache ? cache.plays : [];
		if (cache) {
			setPlays(plays);
			syncedAt = cache.syncedAt;
		}
		syncing = true;
		progress = 0;
		render(true);

		// 2. then whatever's new, shown as each page arrives
		try {
			const url = await pds();
			// an interrupted first download leaves a gap behind the newest
			// records: walk everything again
			const stopAtKnown = !!cache && cache.complete !== false;
			const known = new Set(plays.map((p) => p.id!));
			const redraw = throttle(
				() => {
					setPlays(plays);
					render(true);
				},
				plays.length ? 400 : 1200,
			);
			let lastSave = Date.now();
			await syncPlays(url, known, stopAtKnown, async (fresh) => {
				progress += fresh.length;
				if (fresh.length) {
					plays = plays.concat(fresh);
					redraw();
				}
				renderStatus();
				// checkpoint long first loads
				if (Date.now() - lastSave > 10000) {
					lastSave = Date.now();
					await saveCache({ did, plays, syncedAt, complete: false });
				}
			});
			redraw.flush();
			syncedAt = Date.now();
			await saveCache({ did, plays, syncedAt, complete: true });
		} catch (err) {
			console.error(err);
			error = err instanceof Error ? err.message : String(err);
		} finally {
			syncing = false;
			if (!idx) setPlays(plays);
			render(true);
		}
	}

	// ---- page head ---------------------------------------------------------

	// music.astro prerenders the home banner
	let headKey = ui.banner(views.homeBanner);
	let field: PixelField | null = null;

	function mountField(density: number[]) {
		field?.stop();
		field = null;
		const host = head.querySelector<HTMLElement>("[data-music-field]");
		const canvas = host?.querySelector("canvas");
		if (!host || !canvas) return;
		field = startPixelField(canvas, {
			hue: host.dataset.hue as views.View["banner"]["hue"],
			fps: 12,
			density,
		});
	}

	/** swap the head only when it changes; streaming plays just reshape the field */
	function setHead(view: Pick<View, "banner" | "density">) {
		const html = ui.banner(view.banner);
		if (html === headKey && field) return field.setDensity(view.density);
		headKey = html;
		head.innerHTML = html;
		mountField(view.density);
	}

	// ---- rendering ---------------------------------------------------------

	let lastPath: string | null = null;

	function render(keepScroll = false, fromNav = false) {
		renderChrome();
		if (!idx || (!idx.plays.length && syncing)) {
			body.innerHTML = loadingView();
			renderStatus();
			return;
		}
		if (!idx.plays.length) {
			body.innerHTML = `<div class="loading"><h2>no plays yet</h2><p>no <code>fm.teal.feed.play</code> records in my repo.</p></div>`;
			return;
		}
		const route = parseHash() ?? { path: "", p: {} };
		const t0 = performance.now();
		const view = (ROUTES[route.path] ?? (() => views.notFound()))(
			ctx,
			route.p,
		);
		setHead(view);
		body.innerHTML = view.body;
		if (performance.now() - t0 > 200)
			console.debug(
				`music: rendered ${route.path || "/"} in ${Math.round(performance.now() - t0)} ms`,
			);
		if (route.path !== lastPath && !keepScroll) {
			window.scrollTo(0, 0);
			// the link that was clicked is gone; land on the new page's title
			if (fromNav)
				head.querySelector<HTMLElement>("h1")?.focus({
					preventScroll: true,
				});
		}
		lastPath = route.path;
		document.title = route.path
			? `${view.title} · ${baseTitle}`
			: baseTitle;
	}

	function renderChrome() {
		const path = parseHash()?.path ?? "";
		for (const a of nav.querySelectorAll<HTMLAnchorElement>("a")) {
			const on = a.getAttribute("href") === "#/" + path;
			a.classList.toggle("on", on);
			if (on) a.setAttribute("aria-current", "page");
			else a.removeAttribute("aria-current");
		}
		search.hidden = !idx;
		renderStatus();
	}

	function renderStatus() {
		const parts: string[] = [];
		if (idx) parts.push(`${num(idx.plays.length)} scrobbles`);
		if (syncing)
			parts.push(
				`<span class="spin" aria-hidden="true"></span>${syncedAt ? "checking for new plays" : "loading history"}${progress ? ` · ${num(progress)} new` : ""}`,
			);
		else if (syncedAt) parts.push(`synced ${esc(ui.ago(syncedAt))}`);
		if (error) parts.push(`<span class="err">⚠ ${esc(error)}</span>`);
		status.innerHTML = `<span>${parts.join(" · ")}</span><span class="acts">
			<button type="button" data-act="refresh" ${syncing ? "disabled" : ""}>refresh</button>
			<button type="button" data-act="full" ${syncing ? "disabled" : ""} title="re-download everything (picks up deleted records)">full resync</button>
		</span>`;
		const lp = body.querySelector("[data-load-progress]");
		if (lp)
			lp.innerHTML = error
				? `<span class="err">⚠ ${esc(error)}</span>`
				: progress
					? `${num(progress)} plays fetched…`
					: "finding my PDS…";
	}

	const loadingView = () => `<div class="loading">
		<div class="spin big" aria-hidden="true"></div>
		<h2>loading my scrobbles</h2>
		<p data-load-progress role="status">finding my PDS…</p>
	</div>`;

	status.addEventListener("click", async (e) => {
		const b = (e.target as Element).closest<HTMLButtonElement>(
			"[data-act]",
		);
		if (!b || b.disabled) return;
		if (b.dataset.act === "refresh") load();
		else if (b.dataset.act === "full") {
			await dropCache(did);
			idx = null;
			syncedAt = null;
			load({ full: true });
		}
	});

	// covers fall through candidate releases, then back to the gradient
	root.addEventListener(
		"error",
		(e) => {
			if (
				e.target instanceof HTMLImageElement &&
				e.target.closest(".art")
			)
				ui.nextCover(e.target);
		},
		true,
	);

	// ---- search ------------------------------------------------------------

	const input = search.querySelector("input")!;
	const box = search.querySelector<HTMLElement>(".results")!;
	let sel = -1;
	const close = () => {
		box.hidden = true;
		sel = -1;
		input.setAttribute("aria-expanded", "false");
	};
	input.addEventListener("input", () => {
		const q = st.norm(input.value);
		if (!q || !idx) return close();
		const find = (kind: Kind, n: number) =>
			(ctx.top(kind, "alltime") as st.Entry[])
				.filter((e) => st.norm(e.name).includes(q))
				.slice(0, n);
		const groups = (
			[
				["artists", find("artist", 6)],
				["tracks", find("track", 6)],
				["albums", find("album", 4)],
			] as const
		).filter(([, l]) => l.length);
		box.innerHTML = groups.length
			? groups
					.map(
						([title, list]) =>
							`<div class="grp">${title}</div>` +
							list
								.map((e) => {
									const sub = ui.entrySub(e);
									return `<a href="${esc(ui.entryHref(e))}">${ui.art(ui.entrySeed(e), ui.coverFor(idx!, e))}
									<span><b>${esc(e.name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>
									<em>${num(e.count)}</em></a>`;
								})
								.join(""),
					)
					.join("")
			: '<div class="grp">no matches</div>';
		box.hidden = false;
		input.setAttribute("aria-expanded", "true");
		sel = -1;
	});
	input.addEventListener("keydown", (e) => {
		const links = [...box.querySelectorAll("a")];
		if ((e.key === "ArrowDown" || e.key === "ArrowUp") && links.length) {
			e.preventDefault();
			sel =
				(sel + (e.key === "ArrowDown" ? 1 : -1) + links.length) %
				links.length;
			links.forEach((l, i) => l.classList.toggle("sel", i === sel));
		} else if (e.key === "Enter") {
			const l = links[sel] || links[0];
			if (l) {
				location.hash = l.getAttribute("href")!;
				input.value = "";
				close();
				input.blur();
			}
		} else if (e.key === "Escape") {
			close();
			input.blur();
		}
	});
	box.addEventListener("click", () => {
		input.value = "";
		close();
	});
	document.addEventListener("click", (e) => {
		if (!search.contains(e.target as Node)) close();
	});
	document.addEventListener("keydown", (e) => {
		if (e.key === "/" && document.activeElement === document.body && idx) {
			e.preventDefault();
			input.focus();
		}
	});

	// ---- boot --------------------------------------------------------------

	window.addEventListener("hashchange", () => {
		// in-page anchors like the skip link aren't routes
		if (parseHash()) render(false, true);
	});
	mountField([]);
	setInterval(() => {
		if (!syncing) renderStatus();
	}, 30000);
	setInterval(() => {
		if (document.visibilityState === "visible") load();
	}, REFRESH_EVERY);
	load();
}
