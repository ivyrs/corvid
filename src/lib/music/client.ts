// The little /music still does in the browser: pages arrive rendered from the
// worker (src/pages/music/[...path].astro). This mounts the head's pixel
// field, falls back through cover art candidates, runs the search box's
// dropdown, and forwards old #/ links.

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

function search(root: HTMLElement) {
	const form = root.querySelector<HTMLFormElement>("[data-music-search]");
	const input = form?.querySelector("input");
	const box = form?.querySelector<HTMLElement>(".results");
	if (!form || !input || !box) return;

	let sel = -1;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let pending: AbortController | undefined;
	const close = () => {
		box.hidden = true;
		sel = -1;
		input.setAttribute("aria-expanded", "false");
	};

	input.addEventListener("input", () => {
		clearTimeout(timer);
		pending?.abort();
		const q = input.value.trim();
		if (!q) return close();
		timer = setTimeout(async () => {
			pending = new AbortController();
			try {
				const res = await fetch(
					`/music/search?fragment&q=${encodeURIComponent(q)}`,
					{ signal: pending.signal },
				);
				if (!res.ok || input.value.trim() !== q) return;
				box.innerHTML = await res.text();
				box.hidden = false;
				input.setAttribute("aria-expanded", "true");
				sel = -1;
			} catch {
				// aborted by the next keystroke, or offline: enter still searches
			}
		}, 120);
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
