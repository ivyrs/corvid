// The views' queries over one index, memoised. A context lives as long as its
// index (until the plays change), so it's shared between requests: keys are
// resolved time ranges rather than specs like "today", which move.

import * as st from "./stats";
import type { Index, Kind, Step } from "./stats";
import type { Ctx } from "./views";

// enough for every page's queries several times over; cleared when it fills
const MEMO_LIMIT = 400;

export function makeCtx(idx: Index, whoami: string): Ctx {
	const memo = new Map<string, unknown>();
	function cached<T>(key: string, fn: () => T): T {
		if (memo.has(key)) return memo.get(key) as T;
		const value = fn();
		if (memo.size >= MEMO_LIMIT) memo.clear();
		memo.set(key, value);
		return value;
	}
	const rangeKey = (spec: string) => {
		const r = st.parseRange(spec);
		return `${r.from}:${r.to}`;
	};

	const ctx: Ctx = {
		idx,
		whoami,
		plays: (spec) =>
			cached("p:" + rangeKey(spec), () =>
				st.inRange(idx.plays, st.parseRange(spec)),
			),
		top: <K extends Kind>(kind: K, spec: string) =>
			cached(`t:${kind}:${rangeKey(spec)}`, () =>
				st.TOP[kind](ctx.plays(spec)),
			),
		entityPlays: (kind, key) =>
			cached(`e:${kind}:${key}`, () =>
				idx.plays.filter(st.matcher(kind, key)),
			),
		performance: (kind: Kind, key: string, step: Step) =>
			cached(
				`perf:${kind}:${key}:${step}:${+st.startOf(Date.now(), step)}`,
				() => st.performance(idx.plays, kind, key, step),
			),
		// newest first. per year rather than per play: converting 200k
		// timestamps to london time isn't free
		years: () =>
			cached("years:" + rangeKey("year"), () => {
				const { plays } = idx;
				if (!plays.length) return [];
				const out: number[] = [];
				const newest = st.yearOf(plays[0].time);
				const oldest = st.yearOf(plays[plays.length - 1].time);
				for (let y = newest; y >= oldest; y--)
					if (ctx.plays(String(y)).length) out.push(y);
				return out;
			}),
	};
	return ctx;
}
