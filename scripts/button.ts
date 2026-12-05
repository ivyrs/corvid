// Renders the homepage pixel field as an animated 88x31 button.
//
//   node scripts/button.ts [--light] [--out path] [--preview path]
//
// Reuses the noise and palettes from src/lib/pixelField.ts, one field cell per
// button pixel, with a pixel-font "ivyro.se" plate like the homepage hero.
// The loop is seamless: each frame blends the field at t and t - LOOP so the
// last frame flows back into the first.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import sharp from "sharp";
import {
	BAYER,
	RAINBOW,
	clamp,
	fbm,
	fbm2,
	hash,
	noise,
	stretch,
} from "../src/lib/pixelField.ts";

const W = 88;
const H = 31;
// field cells per button pixel: >1 shows more of the field, like a shrunk hero
const SCALE = 1.6;
const FRAME_MS = 80;
const LOOP_SECONDS = 6;
// the homepage field advances 0.9 time units a second
const SPEED = 0.9;

const { values: args } = parseArgs({
	options: {
		light: { type: "boolean", default: false },
		out: { type: "string" },
		preview: { type: "string" },
	},
});
const dark = !args.light;
const out = args.out ?? `public/img/ivyro.se${dark ? "" : "-light"}.gif`;

// ---- palette -----------------------------------------------------------------

const css = readFileSync(
	new URL("../src/styles/uchu.css", import.meta.url),
	"utf8",
);

type RGB = [number, number, number];

function oklchToRgb(l: number, c: number, h: number): RGB {
	const a = c * Math.cos((h * Math.PI) / 180);
	const b = c * Math.sin((h * Math.PI) / 180);
	const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const linear = [
		4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
		-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
		-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
	];
	return linear.map((v) => {
		const x = clamp(v, 0, 1);
		const srgb =
			x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
		return Math.round(srgb * 255);
	}) as RGB;
}

function colour(name: string): RGB {
	const match = css.match(
		new RegExp(
			`--color-${name}:\\s*oklch\\(([\\d.]+)%\\s+([\\d.]+)\\s+([\\d.]+)\\)`,
		),
	);
	if (!match) throw new Error(`no uchu colour --color-${name}`);
	const [, l, c, h] = match.map(Number);
	return oklchToRgb(l / 100, c, h);
}

const theme = dark ? RAINBOW.dark : RAINBOW.light;
const bg = colour(theme.bg);
const ink = colour(dark ? "yang" : "yin");
// 1px frame so the button keeps its edge on a page of the same colour
const frame = colour(dark ? "yin-7" : "gray-6");
const families = theme.families.map((family) => family.map(colour));
const spark = theme.spark.map(colour);

// ---- field -------------------------------------------------------------------

interface Sample {
	chunk: number;
	hue: number;
	detail: number;
	streak: number;
	voids: number;
}

// where in the field's time the loop starts
const START = 3;

// the raw noise layers of pixelField.ts at one field point
function sample(x: number, y: number, time: number): Sample {
	const t = time + START;
	return {
		chunk: noise(x * 0.035, y * 0.035, t * 0.15 + 40),
		hue: fbm(x * 0.016, y * 0.02, t * 0.08),
		detail: fbm2(x * 0.055, y * 0.05, t * 0.22 + 17),
		streak: noise(x * 0.3, y * 0.025, t * 0.3 + 70),
		voids: noise(x * 0.012, y * 0.014, t * 0.06 + 90),
	};
}

// blend t and t - loop around 0.5, keeping the spread so mid-loop frames are
// as contrasty as the ends
function looped(x: number, y: number, t: number, loop: number): Sample {
	const a = t / loop;
	const now = sample(x, y, t);
	const back = sample(x, y, t - loop);
	const norm = Math.hypot(1 - a, a);
	const mix = (p: number, q: number) =>
		0.5 + ((1 - a) * (p - 0.5) + a * (q - 0.5)) / norm;
	return {
		chunk: mix(now.chunk, back.chunk),
		hue: mix(now.hue, back.hue),
		detail: mix(now.detail, back.detail),
		streak: mix(now.streak, back.streak),
		voids: mix(now.voids, back.voids),
	};
}

function renderField(t: number, loop: number, frame: number): RGB[] {
	const pixels: RGB[] = new Array(W * H);
	const famCount = families.length;
	const cache = new Map<number, Sample>();
	const at = (x: number, y: number) => {
		const key = y * W + x;
		let s = cache.get(key);
		if (!s) cache.set(key, (s = looped(x * SCALE, y * SCALE, t, loop)));
		return s;
	};

	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			const b = BAYER[(y & 3) * 4 + (x & 3)];

			const chunk = at(x & ~3, y & ~3).chunk;
			let sx = x;
			let sy = y;
			if (chunk > 0.64) {
				sx = x & ~3;
				sy = y & ~3;
			} else if (chunk < 0.32) {
				sx = x & ~1;
				sy = y & ~1;
			}

			const s = at(sx, sy);
			const h = stretch(s.hue, 2.4);
			const fam = clamp(
				Math.floor(h * famCount + (b - 0.5) * 0.9),
				0,
				famCount - 1,
			);
			let lum = stretch(s.detail * 0.7 + s.streak * 0.3, 2.6);
			lum -= Math.max(0, 0.38 - at(x, y).voids) * 1.8;
			const shade = Math.floor(lum * 3.4 + 0.4 + (b - 0.5) * 1.1);
			pixels[y * W + x] =
				shade <= 0 ? bg : families[fam][Math.min(shade, 3) - 1];
		}
	}

	// the same sparse twinkle as the homepage
	const sparks = Math.max(2, Math.floor(W * H * 0.0006));
	for (let s = 0; s < sparks; s++) {
		const x = Math.floor(hash(frame, s, 1) * W);
		const y = Math.floor(hash(frame, s, 2) * H);
		if (pixels[y * W + x] !== bg)
			pixels[y * W + x] = spark[s % spark.length];
	}
	return pixels;
}

// ---- lettering ---------------------------------------------------------------

// bold 2px-stroke glyphs: rows from the top of the ascender (3 rows), through
// the x-height (8 rows) to the descender (3 rows)
const ASCENT = 3;
const GLYPHS: Record<string, string[]> = {
	i: ["##", "##", "..", "##", "##", "##", "##", "##", "##", "##", "##"],
	v: [
		"",
		"",
		"",
		"##..##",
		"##..##",
		"##..##",
		"##..##",
		"##..##",
		".####.",
		".####.",
		"..##..",
	],
	y: [
		"",
		"",
		"",
		"##..##",
		"##..##",
		"##..##",
		"##..##",
		"##..##",
		"######",
		".#####",
		"....##",
		"....##",
		"######",
		"#####.",
	],
	r: [
		"",
		"",
		"",
		"##.###",
		"######",
		"###...",
		"##....",
		"##....",
		"##....",
		"##....",
		"##....",
	],
	o: [
		"",
		"",
		"",
		".####.",
		"######",
		"##..##",
		"##..##",
		"##..##",
		"##..##",
		"######",
		".####.",
	],
	".": ["", "", "", "", "", "", "", "", "", "##", "##"],
	s: [
		"",
		"",
		"",
		".#####",
		"######",
		"##....",
		"#####.",
		".#####",
		"....##",
		"######",
		"#####.",
	],
	e: [
		"",
		"",
		"",
		".####.",
		"######",
		"##..##",
		"######",
		"######",
		"##....",
		"######",
		".#####",
	],
};
const GLYPH_ROWS = ASCENT + 8 + 3;
const GAP = 1;
// italic: shift right one pixel for every SLANT rows above the bottom
const SLANT = 5;
const slantOf = (row: number) => Math.floor((GLYPH_ROWS - 1 - row) / SLANT);

function lettering(text: string): { width: number; ink: Set<number> } {
	const dots = new Set<number>();
	let pen = 0;
	const stride = 1000;
	for (const char of text) {
		const glyph = GLYPHS[char];
		if (!glyph) throw new Error(`no glyph for ${JSON.stringify(char)}`);
		const width = Math.max(...glyph.map((row) => row.length));
		glyph.forEach((row, y) => {
			for (let x = 0; x < row.length; x++)
				if (row[x] === "#") dots.add(y * stride + pen + x + slantOf(y));
		});
		pen += width + GAP;
	}
	return { width: pen - GAP + slantOf(0), ink: dots };
}

// ---- compose -----------------------------------------------------------------

const text = lettering("ivyro.se");
const PAD_X = 4;
const PAD_Y = 3;
const plate = {
	x: 4,
	y: Math.floor((H - GLYPH_ROWS - PAD_Y * 2) / 2),
	w: text.width + PAD_X * 2,
	h: GLYPH_ROWS + PAD_Y * 2,
};

function frameAt(index: number, count: number): Buffer {
	const loop = LOOP_SECONDS * SPEED;
	const t = (index / count) * loop;
	const pixels = renderField(t, loop, index);
	const buf = Buffer.alloc(W * H * 3);
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) {
			let rgb = pixels[y * W + x];
			const px = x - plate.x;
			const py = y - plate.y;
			if (px >= 0 && py >= 0 && px < plate.w && py < plate.h) {
				const gx = px - PAD_X;
				const gy = py - PAD_Y;
				rgb = text.ink.has(gy * 1000 + gx) ? ink : bg;
			}
			if (x === 0 || y === 0 || x === W - 1 || y === H - 1) rgb = frame;
			buf.set(rgb, (y * W + x) * 3);
		}
	}
	return buf;
}

const count = Math.round((LOOP_SECONDS * 1000) / FRAME_MS);
const frames = Array.from({ length: count }, (_, i) => frameAt(i, count));
const strip = Buffer.concat(frames);

await sharp(strip, {
	raw: { width: W, height: H * count, channels: 3, pageHeight: H },
})
	.gif({
		delay: Array(count).fill(FRAME_MS),
		loop: 0,
		dither: 0,
		effort: 10,
		interFrameMaxError: 0,
	})
	.toFile(out);

if (args.preview) {
	// a few frames stacked and enlarged, for checking the look
	const picks = [0, Math.floor(count / 3), Math.floor((2 * count) / 3)];
	await sharp(Buffer.concat(picks.map((i) => frames[i])), {
		raw: { width: W, height: H * picks.length, channels: 3 },
	})
		.resize(W * 6, H * picks.length * 6, { kernel: "nearest" })
		.png()
		.toFile(args.preview);
}

console.log(`${out}: ${count} frames at ${FRAME_MS}ms`);
