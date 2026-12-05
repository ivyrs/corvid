// Calendar maths for /music on "day numbers": days since 1970-01-01 on my
// calendar, in London. Plays carry their day number from the precompute
// step, so pages bucket, filter and label by day with plain integer and UTC
// arithmetic: no time zone conversions per play, which the worker's 10ms of
// CPU couldn't afford.

export const TIME_ZONE = "Europe/London";
export const LOCALE = "en-GB";
export const DAY = 86400000;

export type Step = "day" | "week" | "month" | "year";

// ---- instants → day numbers --------------------------------------------------

const partsFmt = new Intl.DateTimeFormat("en-US", {
	timeZone: TIME_ZONE,
	hourCycle: "h23",
	year: "numeric",
	month: "numeric",
	day: "numeric",
	hour: "numeric",
	minute: "numeric",
	second: "numeric",
});
const offsets = new Map<number, number>();

/** ms to add to an instant to read TIME_ZONE's wall clock in UTC fields.
 * offsets only change on the hour, so memoised per quarter hour (bounded) */
export function offsetAt(t: number): number {
	const slot = Math.floor(t / 900000);
	let off = offsets.get(slot);
	if (off === undefined) {
		const at = slot * 900000;
		const f: Record<string, number> = {};
		for (const p of partsFmt.formatToParts(at))
			if (p.type !== "literal") f[p.type] = +p.value;
		off =
			Date.UTC(f.year, f.month - 1, f.day, f.hour, f.minute, f.second) -
			at;
		if (offsets.size > 5000) offsets.clear();
		offsets.set(slot, off);
	}
	return off;
}

/** the London calendar day an instant falls on */
export const dayOf = (t: number) => Math.floor((t + offsetAt(t)) / DAY);
export const today = (now = Date.now()) => dayOf(now);

// ---- day numbers -------------------------------------------------------------

export const dayNum = (y: number, m: number, d = 1) =>
	Math.floor(Date.UTC(y, m, d) / DAY);
const fields = (dn: number) => {
	const x = new Date(dn * DAY);
	return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() };
};
/** 0 = sunday */
const weekday = (dn: number) => (((dn + 4) % 7) + 7) % 7;

export const yearOfDay = (dn: number) => fields(dn).y;

export function startDay(dn: number, step: Step): number {
	if (step === "day") return dn;
	if (step === "week") return dn - ((weekday(dn) + 6) % 7); // mondays
	const { y, m } = fields(dn);
	return step === "month" ? dayNum(y, m) : dayNum(y, 0);
}

export function addSteps(dn: number, step: Step, n = 1): number {
	if (step === "day") return dn + n;
	if (step === "week") return dn + 7 * n;
	const { y, m, d } = fields(dn);
	return step === "month" ? dayNum(y, m + n, d) : dayNum(y + n, m, d);
}

const pad = (n: number) => String(n).padStart(2, "0");
export function ymd(dn: number): string {
	const { y, m, d } = fields(dn);
	return `${y}-${pad(m + 1)}-${pad(d)}`;
}

/** spec of the `step` bucket starting on dn (used in links and file names) */
export function specOf(dn: number, step: Step): string {
	if (step === "day") return ymd(dn);
	if (step === "week") return "w" + ymd(dn);
	if (step === "month") return ymd(dn).slice(0, 7);
	return String(yearOfDay(dn));
}

const MONTHS =
	"January February March April May June July August September October November December".split(
		" ",
	);
const WEEKDAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" ");
const short = (s: string) => s.slice(0, 3);

export function labelOf(dn: number, step: Step): string {
	const { y, m, d } = fields(dn);
	if (step === "day")
		return `${WEEKDAYS[weekday(dn)]}, ${d} ${short(MONTHS[m])} ${y}`;
	if (step === "week") return `week of ${d} ${short(MONTHS[m])} ${y}`;
	if (step === "month") return `${MONTHS[m]} ${y}`;
	return String(y);
}

/** a column chart's axis label */
export function shortOf(dn: number, step: Step): string {
	const { y, m, d } = fields(dn);
	if (step === "day") return WEEKDAYS[weekday(dn)][0];
	if (step === "week") return `${d} ${short(MONTHS[m])}`;
	if (step === "month") return short(MONTHS[m]);
	return String(y);
}

// ---- ranges ------------------------------------------------------------------

export interface Range {
	spec: string;
	// day numbers, half-open; ±Infinity for all time
	from: number;
	to: number;
	step: Step | null;
	label: string;
}

/**
 * today | week | month | year | alltime | YYYY | YYYY-MM | YYYY-MM-DD |
 * wYYYY-MM-DD, relative to the day `now`.
 */
export function parseRange(spec: string | undefined, now = today()): Range {
	const mk = (
		from: number,
		step: Step,
		label: string | null,
		s: string,
	): Range => ({
		spec: s,
		from,
		to: addSteps(from, step),
		step,
		label: label ?? labelOf(from, step),
	});
	switch (spec) {
		case "today":
			return mk(now, "day", "today", spec);
		case "week":
			return mk(startDay(now, "week"), "week", "this week", spec);
		case "month":
			return mk(startDay(now, "month"), "month", "this month", spec);
		case "year":
			return mk(startDay(now, "year"), "year", "this year", spec);
	}
	let m: RegExpExecArray | null;
	if (spec && (m = /^(w)?(\d{4})-(\d{2})-(\d{2})$/.exec(spec))) {
		const d = dayNum(+m[2], +m[3] - 1, +m[4]);
		return m[1]
			? mk(startDay(d, "week"), "week", null, spec)
			: mk(d, "day", null, spec);
	}
	if (spec && (m = /^(\d{4})-(\d{2})$/.exec(spec)))
		return mk(dayNum(+m[1], +m[2] - 1), "month", null, spec);
	if (spec && (m = /^(\d{4})$/.exec(spec)))
		return mk(dayNum(+m[1], 0), "year", null, spec);
	return {
		spec: "alltime",
		from: -Infinity,
		to: Infinity,
		step: null,
		label: "all time",
	};
}

/** the canonical spec of a range's period (for file names): "month" → "2026-12" */
export const periodSpec = (r: Range) =>
	r.step ? specOf(r.from, r.step) : "alltime";

// ---- day series --------------------------------------------------------------

/** plays per day, densely from `first` */
export interface Series {
	first: number;
	counts: number[];
}

/** a dense series from day numbers (any order) */
export function seriesOf(days: Iterable<number>): Series {
	let min = Infinity;
	let max = -Infinity;
	const list = [...days];
	for (const d of list) {
		if (d < min) min = d;
		if (d > max) max = d;
	}
	if (!list.length) return { first: 0, counts: [] };
	const counts = new Array<number>(max - min + 1).fill(0);
	for (const d of list) counts[d - min]++;
	return { first: min, counts };
}

/** plays in [from, to) */
export function sum(s: Series, from: number, to: number): number {
	const a = Math.max(0, from - s.first);
	const b = Math.min(s.counts.length, to - s.first);
	let n = 0;
	for (let i = a; i < b; i++) n += s.counts[i];
	return n;
}

export const lastDay = (s: Series) => s.first + s.counts.length - 1;

export interface Bucket {
	// first day
	dn: number;
	to: number;
	count: number;
	spec: string;
	label: string;
	short: string;
}

export interface PerformanceRow extends Bucket {
	rank: number | null;
}

/** the `step` buckets from the one containing `from` to the one containing `to` (inclusive) */
export function bucketsBetween(step: Step, from: number, to: number): Bucket[] {
	const out: Bucket[] = [];
	for (let dn = startDay(from, step); dn <= to && out.length < 5000;) {
		const next = addSteps(dn, step);
		out.push({
			dn,
			to: next,
			count: 0,
			spec: specOf(dn, step),
			label: labelOf(dn, step),
			short: shortOf(dn, step),
		});
		dn = next;
	}
	return out;
}

/**
 * Plays per bucket. With `count`, the last `count` buckets ending at the one
 * containing `end`; otherwise from `start` (or the series' first day) to `end`.
 */
export function pulse(
	s: Series,
	step: Step,
	{
		count = null,
		end = today(),
		start = null,
	}: { count?: number | null; end?: number; start?: number | null } = {},
): Bucket[] {
	const last = startDay(end, step);
	let first = count
		? addSteps(last, step, -(count - 1))
		: (start ?? (s.counts.length ? s.first : end));
	if (first > last) first = last;
	const out = bucketsBetween(step, first, last);
	for (const b of out) b.count = sum(s, b.dn, b.to);
	return out;
}
