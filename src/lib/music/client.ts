// The little /music still does in the browser: pages arrive rendered from the
// worker (src/pages/music/[...path].astro). This mounts the head's pixel
// field, falls back through cover art candidates, runs the search box's
// dropdown over the precomputed index, and forwards old #/ links.

import { startPixelField, type Hue } from "~/lib/pixelField";

const coverUrl = (mbid: string, size: string | undefined) =>
	`https://coverartarchive.org/release/${mbid}/front-${size || 250}`;

/** links from when /music rendered in the browser: /music#/artist?name=x → /music/artist?name=x */
export function forwardHashRoute() {
	const h = location.hash;
	if (!h.startsWith("#/")) return;
	const [path, qs] = h.slice(2).split("?");
	const clean = path.replace(/^\/+|\/+$/g, "");
	location.replace(
		"/music" + (clean ? "/" + clean : "") + (qs ? "?" + qs : ""),
	);
}

/** a cover failed: try the next candidate release, then show the gradient underneath */
function nextCover(img: HTMLImageElement) {
	const [next, ...rest] = (img.dataset.rest || "").split(" ").filter(Boolean);
	if (!next) return img.remove();
	img.dataset.rest = rest.join(" ");
	img.src = coverUrl(next, img.dataset.size);
}

function mountField(root: HTMLElement) {
	const host = root.querySelector<HTMLElement>("[data-music-field]");
	const canvas = host?.querySelector("canvas");
	if (!host || !canvas) return;
	const density = (host.dataset.density || "")
		.split(" ")
		.filter(Boolean)
		.map(Number);
	startPixelField(canvas, {
		hue: host.dataset.hue as Hue | undefined,
		fps: 12,
		density,
	});
}

function covers(root: HTMLElement) {
	root.addEventListener(
		"error",
		(e) => {
			if (
				e.target instanceof HTMLImageElement &&
				e.target.closest(".art")
			)
				nextCover(e.target);
		},
		true,
	);
	// any that failed before this script ran
	for (const img of root.querySelectorAll<HTMLImageElement>(".art img"))
		if (img.complete && !img.naturalWidth) nextCover(img);
}

// the search index ships as a static file (scripts/music.ts); it's fetched
// once, on the first keystroke
type SearchIndex = {
	artist: [string, number][];
	track: [string, string[], number][];
	album: [string, string, number][];
};
let index: Promise<SearchIndex | null> | undefined;
const loadIndex = () =>
	(index ??= fetch("/_music/search.json")
		.then((r) => (r.ok ? (r.json() as Promise<SearchIndex>) : null))
		.catch(() => null));

const escapeHtml = (s: string) =>
	s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (path: string, params: [string, string][]) =>
	"/music/" + path + "?" + new URLSearchParams(params).toString();

function results(idx: SearchIndex, q: string): string {
	const needle = q.toLowerCase();
	const row = (href: string, name: string, sub: string, count: number) =>
		`<a href="${escapeHtml(href)}"><span><b>${escapeHtml(name)}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ""}</span><em>${count.toLocaleString("en-GB")}</em></a>`;
	const groups: [string, string[]][] = [
		[
			"artists",
			idx.artist
				.filter(([n]) => n.toLowerCase().includes(needle))
				.slice(0, 6)
				.map(([n, c]) => row(link("artist", [["name", n]]), n, "", c)),
		],
		[
			"tracks",
			idx.track
				.filter(([n]) => n.toLowerCase().includes(needle))
				.slice(0, 6)
				.map(([n, a, c]) =>
					row(
						link("track", [
							["title", n],
							...a.map((x): [string, string] => ["artist", x]),
						]),
						n,
						a.join(", "),
						c,
					),
				),
		],
		[
			"albums",
			idx.album
				.filter(([n]) => n.toLowerCase().includes(needle))
				.slice(0, 4)
				.map(([n, a, c]) =>
					row(
						link("album", [
							["title", n],
							["artist", a],
						]),
						n,
						a,
						c,
					),
				),
		],
	];
	const html = groups
		.filter(([, rows]) => rows.length)
		.map(
			([title, rows]) =>
				`<div class="grp">${title}</div>${rows.join("")}`,
		)
		.join("");
	return html || '<div class="grp">no matches</div>';
}

function search(root: HTMLElement) {
	const form = root.querySelector<HTMLFormElement>("[data-music-search]");
	const input = form?.querySelector("input");
	const box = form?.querySelector<HTMLElement>(".results");
	if (!form || !input || !box) return;

	let sel = -1;
	const close = () => {
		box.hidden = true;
		sel = -1;
		input.setAttribute("aria-expanded", "false");
	};

	input.addEventListener("input", async () => {
		const q = input.value.trim();
		if (!q) return close();
		const idx = await loadIndex();
		// no index (offline, say): enter still goes to the search page
		if (!idx || input.value.trim() !== q) return;
		box.innerHTML = results(idx, q);
		box.hidden = false;
		input.setAttribute("aria-expanded", "true");
		sel = -1;
	});

	input.addEventListener("keydown", (e) => {
		const links = box.hidden ? [] : [...box.querySelectorAll("a")];
		if ((e.key === "ArrowDown" || e.key === "ArrowUp") && links.length) {
			e.preventDefault();
			sel =
				(sel + (e.key === "ArrowDown" ? 1 : -1) + links.length) %
				links.length;
			links.forEach((l, i) => l.classList.toggle("sel", i === sel));
		} else if (e.key === "Enter" && links[sel]) {
			// otherwise enter submits the form: the full results page
			e.preventDefault();
			location.href = links[sel].href;
		} else if (e.key === "Escape") {
			close();
			input.blur();
		}
	});

	document.addEventListener("click", (e) => {
		if (!form.contains(e.target as Node)) close();
	});
	document.addEventListener("keydown", (e) => {
		if (e.key === "/" && document.activeElement === document.body) {
			e.preventDefault();
			input.focus();
		}
	});
}

export function startMusic(root: HTMLElement) {
	mountField(root);
	covers(root);
	search(root);
}
