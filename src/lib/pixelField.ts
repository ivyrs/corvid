// Dithered, generative pixel field for the homepage header.
// Renders a low-resolution canvas (one canvas pixel per CELL css px, scaled up
// with image-rendering: pixelated) from layered value noise, quantised into
// uchu palette families with a 4x4 Bayer matrix so colour boundaries break up
// into checkerboard dither. Pointer movement knocks cells loose as particles,
// clicks scatter a burst, and scrolling drifts the field.

const CELL = 5;
const DEFAULT_FPS = 24;
// recompute the base field on every INTERLACE-th row per frame
const INTERLACE = 3;
// low-frequency fields are sampled every COARSE cells and interpolated
const COARSE = 4;
const MAX_PARTICLES = 2400;

export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
	(v) => (v + 0.5) / 16,
);

// palette families, each [dim, mid, bright] as uchu colour variable names
export interface PaletteSpec {
	bg: string;
	families: readonly (readonly string[])[];
	spark: readonly string[];
}

export const RAINBOW = {
	dark: {
		bg: "yin",
		families: [
			["blue-9", "blue-5", "blue-3"],
			["purple-9", "purple-4", "purple-2"],
			["red-9", "red-5", "red-3"],
			["blue-8", "purple-5", "blue-2"],
			["pink-9", "red-4", "pink-4"],
			["green-9", "green-6", "green-3"],
			["purple-8", "blue-6", "purple-3"],
		],
		spark: ["yang", "green-3", "pink-2", "yellow-3"],
	},
	light: {
		bg: "yang",
		families: [
			["blue-1", "blue-3", "blue-6"],
			["purple-1", "purple-3", "purple-6"],
			["red-1", "red-3", "red-6"],
			["blue-2", "purple-4", "blue-7"],
			["pink-2", "pink-5", "red-4"],
			["green-1", "green-4", "green-8"],
			["purple-2", "blue-4", "purple-7"],
		],
		spark: ["yin", "green-8", "red-5", "yellow-7"],
	},
} as const satisfies { dark: PaletteSpec; light: PaletteSpec };

export type Hue =
	| "red"
	| "pink"
	| "purple"
	| "blue"
	| "green"
	| "yellow"
	| "orange"
	| "gray"
	| "yin";

// each section hue borrows two neighbours so tinted fields still have depth
const NEIGHBOURS: Record<Hue, [Hue, Hue]> = {
	red: ["pink", "orange"],
	pink: ["red", "purple"],
	purple: ["blue", "pink"],
	blue: ["purple", "green"],
	green: ["blue", "yellow"],
	yellow: ["orange", "green"],
	orange: ["red", "yellow"],
	gray: ["yin", "purple"],
	yin: ["gray", "gray"],
};

function shades(hue: Hue, dark: boolean): string[] {
	if (hue === "yin")
		return dark
			? ["yin-8", "yin-6", "yin-3"]
			: ["gray-2", "gray-5", "yin-6"];
	if (hue === "gray")
		return dark
			? ["gray-9", "gray-7", "gray-4"]
			: ["gray-1", "gray-4", "gray-8"];
	if (hue === "yellow" && !dark) return ["yellow-2", "yellow-5", "yellow-8"];
	return dark
		? [`${hue}-9`, `${hue}-5`, `${hue}-3`]
		: [`${hue}-1`, `${hue}-3`, `${hue}-6`];
}

function tinted(hue: Hue, dark: boolean): PaletteSpec {
	const [a, b] = NEIGHBOURS[hue];
	const main = shades(hue, dark);
	// the section hue takes the middle bands, neighbours only the edges
	return {
		bg: dark ? "yin" : "yang",
		families: [
			shades(a, dark),
			main,
			main,
			main,
			main,
			main,
			shades(b, dark),
		],
		spark: dark ? ["yang", main[2]] : ["yin", main[2]],
	};
}

interface Palette {
	bg: number;
	families: number[][];
	spark: number[];
}

interface Particle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	colour: number;
	life: number;
}

// ---- noise -----------------------------------------------------------------

export function hash(x: number, y: number, z: number): number {
	let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function noise(x: number, y: number, z: number): number {
	const xi = Math.floor(x);
	const yi = Math.floor(y);
	const zi = Math.floor(z);
	const xf = smooth(x - xi);
	const yf = smooth(y - yi);
	const zf = smooth(z - zi);
	const x1 = xi + 1;
	const y1 = yi + 1;
	const z1 = zi + 1;
	return lerp(
		lerp(
			lerp(hash(xi, yi, zi), hash(x1, yi, zi), xf),
			lerp(hash(xi, y1, zi), hash(x1, y1, zi), xf),
			yf,
		),
		lerp(
			lerp(hash(xi, yi, z1), hash(x1, yi, z1), xf),
			lerp(hash(xi, y1, z1), hash(x1, y1, z1), xf),
			yf,
		),
		zf,
	);
}

export function fbm2(x: number, y: number, z: number): number {
	return noise(x, y, z) * 0.65 + noise(x * 2.03, y * 2.03, z * 1.3) * 0.35;
}

export function fbm(x: number, y: number, z: number): number {
	return (
		noise(x, y, z) * 0.55 +
		noise(x * 2.03, y * 2.03, z * 1.3) * 0.3 +
		noise(x * 4.1, y * 4.1, z * 1.7) * 0.15
	);
}

// value-noise fbm bunches up around 0.5; spread it back out to roughly 0..1
export const stretch = (v: number, k: number) => (v - 0.5) * k + 0.5;
export const clamp = (v: number, lo: number, hi: number) =>
	v < lo ? lo : v > hi ? hi : v;

// ---- colour ----------------------------------------------------------------

function cssColourToABGR(ctx: CanvasRenderingContext2D, value: string): number {
	ctx.clearRect(0, 0, 1, 1);
	ctx.fillStyle = "#000";
	ctx.fillStyle = value;
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
	// ImageData is RGBA bytes; on little-endian a Uint32 view reads ABGR
	return (255 << 24) | (b << 16) | (g << 8) | r;
}

function readPalette(hue?: Hue): Palette {
	const style = getComputedStyle(document.documentElement);
	const probe = document.createElement("canvas");
	probe.width = probe.height = 1;
	const ctx = probe.getContext("2d", { willReadFrequently: true })!;
	const dark = document.documentElement.classList.contains("dark");
	const theme: PaletteSpec = hue
		? tinted(hue, dark)
		: dark
			? RAINBOW.dark
			: RAINBOW.light;
	const read = (name: string) =>
		cssColourToABGR(ctx, style.getPropertyValue(`--color-${name}`).trim());
	return {
		bg: read(theme.bg),
		families: theme.families.map((family) => family.map(read)),
		spark: theme.spark.map(read),
	};
}

// ---- field -----------------------------------------------------------------

export interface PixelFieldOptions {
	// tint the field towards one section hue; omit for the full rainbow
	hue?: Hue;
	// animation rate; the field drifts at the same speed whatever this is
	fps?: number;
	// draw one frame and never animate or react (like reduced motion)
	still?: boolean;
	// 0..1 per column band, left to right: brightens or thins the field so it
	// doubles as a chart (/music feeds it weekly listening)
	density?: readonly number[];
}

export interface PixelField {
	setDensity(density: readonly number[] | undefined): void;
	stop(): void;
}

export function startPixelField(
	canvas: HTMLCanvasElement,
	{ hue, fps = DEFAULT_FPS, still = false, density }: PixelFieldOptions = {},
): PixelField {
	const ctx = canvas.getContext("2d")!;
	const host = canvas.parentElement!;
	const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

	let palette = readPalette(hue);
	let cols = 0;
	let rows = 0;
	let image: ImageData;
	let pixels: Uint32Array;
	let base: Uint32Array;
	let coarseCols = 0;
	let coarseRows = 0;
	let chunkField: Float32Array;
	let hueField: Float32Array;
	let voidField: Float32Array;
	let disturbance: Float32Array;
	let particles: Particle[] = [];
	let time = Math.random() * 100;
	let scrollDrift = 0;
	let frame = 0;
	let last = 0;
	let running = false;
	let visible = true;
	let pointer: { x: number; y: number; vx: number; vy: number } | null = null;

	function resize() {
		const rect = host.getBoundingClientRect();
		cols = Math.max(1, Math.ceil(rect.width / CELL));
		rows = Math.max(1, Math.ceil(rect.height / CELL));
		canvas.width = cols;
		canvas.height = rows;
		canvas.style.width = `${cols * CELL}px`;
		canvas.style.height = `${rows * CELL}px`;
		image = ctx.createImageData(cols, rows);
		pixels = new Uint32Array(image.data.buffer);
		disturbance = new Float32Array(cols * rows);
		base = new Uint32Array(cols * rows);
		// +2 so bilinear sampling of the last cell has a right/bottom neighbour
		coarseCols = Math.ceil(cols / COARSE) + 2;
		coarseRows = Math.ceil(rows / COARSE) + 2;
		chunkField = new Float32Array(coarseCols * coarseRows);
		hueField = new Float32Array(coarseCols * coarseRows);
		voidField = new Float32Array(coarseCols * coarseRows);
		particles = [];
		draw();
	}

	function sampleCoarse(field: Float32Array, x: number, y: number): number {
		const gx = x / COARSE;
		const gy = y / COARSE;
		const x0 = Math.floor(gx);
		const y0 = Math.floor(gy);
		const fx = gx - x0;
		const fy = gy - y0;
		const i = y0 * coarseCols + x0;
		const top = field[i] + (field[i + 1] - field[i]) * fx;
		const bottom =
			field[i + coarseCols] +
			(field[i + coarseCols + 1] - field[i + coarseCols]) * fx;
		return top + (bottom - top) * fy;
	}

	function computeCoarse(t: number) {
		for (let gy = 0; gy < coarseRows; gy++) {
			for (let gx = 0; gx < coarseCols; gx++) {
				const x = gx * COARSE;
				const y = gy * COARSE;
				const i = gy * coarseCols + gx;
				chunkField[i] = noise(x * 0.035, y * 0.035, t * 0.15 + 40);
				hueField[i] = stretch(fbm(x * 0.016, y * 0.02, t * 0.08), 2.4);
				voidField[i] = noise(x * 0.012, y * 0.014, t * 0.06 + 90);
			}
		}
	}

	function computeRows(t: number, phase: number, step: number) {
		const { bg, families } = palette;
		const famCount = families.length;

		for (let y = phase; y < rows; y += step) {
			for (let x = 0; x < cols; x++) {
				const b = BAYER[(y & 3) * 4 + (x & 3)];

				// some regions render as chunky 2x2 or 4x4 blocks
				const chunk = chunkField[(y >> 2) * coarseCols + (x >> 2)];
				let sx = x;
				let sy = y;
				if (chunk > 0.64) {
					sx = x & ~3;
					sy = y & ~3;
				} else if (chunk < 0.32) {
					sx = x & ~1;
					sy = y & ~1;
				}

				// which colour family: broad, slow regions with dithered seams
				const h = sampleCoarse(hueField, sx, sy);
				const fam = clamp(
					Math.floor(h * famCount + (b - 0.5) * 0.9),
					0,
					famCount - 1,
				);

				// brightness: finer detail plus vertical streaks, dark voids
				const detail = fbm2(sx * 0.055, sy * 0.05, t * 0.22 + 17);
				const streak = noise(sx * 0.3, sy * 0.025, t * 0.3 + 70);
				const voids = sampleCoarse(voidField, x, y);
				let lum = stretch(detail * 0.7 + streak * 0.3, 2.6);
				lum -= Math.max(0, 0.38 - voids) * 1.8;
				if (density?.length)
					lum +=
						(density[
							Math.min(
								density.length - 1,
								Math.floor((x / cols) * density.length),
							)
						] -
							0.5) *
						0.7;
				const shade = Math.floor(lum * 3.4 + 0.4 + (b - 0.5) * 1.1);

				base[y * cols + x] =
					shade <= 0 ? bg : families[fam][Math.min(shade, 3) - 1];
			}
		}
	}

	function composite() {
		const { bg, spark } = palette;

		// pointer/click damage: dithered holes that heal over time
		for (let i = 0; i < base.length; i++) {
			const d = disturbance[i];
			if (d > 0) {
				const x = i % cols;
				const y = (i / cols) | 0;
				pixels[i] = d > BAYER[(y & 3) * 4 + (x & 3)] ? bg : base[i];
				disturbance[i] = d < 0.01 ? 0 : d * 0.94;
			} else {
				pixels[i] = base[i];
			}
		}

		// a few twinkling bright cells
		const sparks = Math.floor(cols * rows * 0.0006);
		for (let s = 0; s < sparks; s++) {
			const x = Math.floor(hash(frame, s, 1) * cols);
			const y = Math.floor(hash(frame, s, 2) * rows);
			if (pixels[y * cols + x] !== bg)
				pixels[y * cols + x] = spark[s % spark.length];
		}

		// loose particles
		let alive = 0;
		for (const p of particles) {
			p.x += p.vx;
			p.y += p.vy;
			p.vx *= 0.96;
			p.vy = p.vy * 0.96 + 0.025;
			p.life--;
			const px = Math.round(p.x);
			const py = Math.round(p.y);
			if (p.life <= 0 || px < 0 || py < 0 || px >= cols || py >= rows)
				continue;
			pixels[py * cols + px] = p.colour;
			particles[alive++] = p;
		}
		particles.length = alive;

		ctx.putImageData(image, 0, 0);
	}

	// full redraw: used for the first frame, resizes, theme changes and
	// reduced motion
	function draw() {
		const t = time + scrollDrift;
		computeCoarse(t);
		computeRows(t, 0, 1);
		composite();
	}

	function loose(x: number, y: number, vx: number, vy: number, life: number) {
		if (particles.length >= MAX_PARTICLES) return;
		if (x < 0 || y < 0 || x >= cols || y >= rows) return;
		const colour = pixels[y * cols + x];
		if (colour === palette.bg) return;
		particles.push({ x, y, vx, vy, colour, life });
	}

	function disturb(cx: number, cy: number, radius: number, strength: number) {
		const r2 = radius * radius;
		for (
			let y = Math.max(0, cy - radius);
			y <= Math.min(rows - 1, cy + radius);
			y++
		) {
			for (
				let x = Math.max(0, cx - radius);
				x <= Math.min(cols - 1, cx + radius);
				x++
			) {
				const dx = x - cx;
				const dy = y - cy;
				const dist2 = dx * dx + dy * dy;
				if (dist2 > r2) continue;
				const i = y * cols + x;
				const amount = strength * (1 - dist2 / r2);
				if (amount > disturbance[i]) disturbance[i] = amount;
			}
		}
	}

	function tick(now: number) {
		if (!running) return;
		requestAnimationFrame(tick);
		if (now - last < 1000 / fps) return;
		last = now;
		frame++;
		time += 0.9 / fps;

		if (pointer) {
			const speed = Math.hypot(pointer.vx, pointer.vy);
			if (speed > 0.2) {
				const cx = Math.round(pointer.x);
				const cy = Math.round(pointer.y);
				const count = Math.min(40, Math.ceil(speed * 6));
				for (let k = 0; k < count; k++) {
					const a = Math.random() * Math.PI * 2;
					const r = Math.random() * 7;
					const x = Math.round(cx + Math.cos(a) * r);
					const y = Math.round(cy + Math.sin(a) * r);
					const push = 0.4 + Math.random() * 0.8;
					loose(
						x,
						y,
						Math.cos(a) * push + pointer.vx * 0.35,
						Math.sin(a) * push + pointer.vy * 0.35,
						20 + Math.random() * 40,
					);
				}
				disturb(cx, cy, 6, 0.9);
			}
			pointer.vx *= 0.5;
			pointer.vy *= 0.5;
		}

		const t = time + scrollDrift;
		computeCoarse(t);
		computeRows(t, frame % INTERLACE, INTERLACE);
		composite();
	}

	function setRunning() {
		const should =
			!still && visible && !document.hidden && !reducedMotion.matches;
		if (should && !running) {
			running = true;
			requestAnimationFrame(tick);
		} else if (!should) {
			running = false;
		}
	}

	const toCell = (e: PointerEvent) => {
		const rect = canvas.getBoundingClientRect();
		return {
			x: (e.clientX - rect.left) / CELL,
			y: (e.clientY - rect.top) / CELL,
		};
	};

	function onMove(e: PointerEvent) {
		if (!running) return;
		const { x, y } = toCell(e);
		if (pointer) {
			pointer.vx += x - pointer.x;
			pointer.vy += y - pointer.y;
			pointer.x = x;
			pointer.y = y;
		} else {
			pointer = { x, y, vx: 0, vy: 0 };
		}
	}

	function onLeave() {
		pointer = null;
	}

	function onClick(e: PointerEvent) {
		if (!running) return;
		const { x, y } = toCell(e);
		const cx = Math.round(x);
		const cy = Math.round(y);
		const radius = 16;
		for (let dy = -radius; dy <= radius; dy++) {
			for (let dx = -radius; dx <= radius; dx++) {
				const dist = Math.hypot(dx, dy);
				if (dist > radius || Math.random() > 0.55) continue;
				const a = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.6;
				const push = (1 - dist / radius) * 2.4 + Math.random() * 0.8;
				loose(
					cx + dx,
					cy + dy,
					Math.cos(a) * push,
					Math.sin(a) * push - 0.6,
					30 + Math.random() * 50,
				);
			}
		}
		disturb(cx, cy, radius, 1);
	}

	function onScroll() {
		if (still || reducedMotion.matches) return;
		scrollDrift = window.scrollY * 0.004;
	}

	const resizeObserver = new ResizeObserver(resize);
	resizeObserver.observe(host);

	const intersection = new IntersectionObserver(([entry]) => {
		visible = entry.isIntersecting;
		setRunning();
	});
	intersection.observe(host);

	const themeObserver = new MutationObserver(() => {
		palette = readPalette(hue);
		particles = [];
		draw();
	});
	themeObserver.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["class"],
	});

	host.addEventListener("pointermove", onMove);
	host.addEventListener("pointerleave", onLeave);
	host.addEventListener("pointerdown", onClick);
	window.addEventListener("scroll", onScroll, { passive: true });
	document.addEventListener("visibilitychange", setRunning);
	reducedMotion.addEventListener("change", setRunning);

	resize();
	setRunning();

	return {
		setDensity(next) {
			density = next;
			if (!running) draw();
		},
		stop,
	};

	function stop() {
		running = false;
		resizeObserver.disconnect();
		intersection.disconnect();
		themeObserver.disconnect();
		host.removeEventListener("pointermove", onMove);
		host.removeEventListener("pointerleave", onLeave);
		host.removeEventListener("pointerdown", onClick);
		window.removeEventListener("scroll", onScroll);
		document.removeEventListener("visibilitychange", setRunning);
		reducedMotion.removeEventListener("change", setRunning);
	}
}

// start every [data-pixel-field] host on the page once; data-hue tints it
export function startPixelFields(root: ParentNode = document): void {
	for (const host of root.querySelectorAll<HTMLElement>(
		"[data-pixel-field]",
	)) {
		if (host.dataset.pixelFieldStarted) continue;
		const canvas = host.querySelector("canvas");
		if (!canvas) continue;
		host.dataset.pixelFieldStarted = "true";
		startPixelField(canvas, {
			hue: host.dataset.hue as Hue | undefined,
			fps: host.dataset.fps ? Number(host.dataset.fps) : undefined,
			still: host.dataset.still === "true",
		});
	}
}
