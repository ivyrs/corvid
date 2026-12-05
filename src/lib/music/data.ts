// What /music pages read: the precomputed files scripts/music.ts writes into
// the static assets (model.ts), plus my newest plays live from my PDS. The
// whole history would never fit a request's 10ms of CPU on the free plan;
// these files are each small, and parsed ones are kept in memory for the
// life of the isolate (they only change with a deploy).

import { cached } from "~/lib/status/cache";
import { listRecords } from "~/lib/status/atproto";
import { settle } from "~/lib/status/fetch";
import { dayOf } from "./cal";
import {
	paths,
	shardOf,
	type ChartJson,
	type DayPlay,
	type EntityJson,
	type EntryJson,
	type Meta,
	type PlayList,
	type SearchJson,
} from "./model";
import { normalizePlay, type Kind } from "./stats";

interface Assets {
	fetch(request: Request): Promise<Response>;
}

// the ASSETS binding, handed over by src/worker.ts. without it (astro dev),
// files are fetched over http from the dev server, which serves public/
let assets: Assets | undefined;
export function useAssets(binding: Assets | undefined) {
	assets = binding;
}

// parsed files, least recently used first; bounded by count and source size
const MAX_FILES = 32;
const MAX_BYTES = 6_000_000;
const memory = new Map<string, { value: unknown; bytes: number }>();
let bytesHeld = 0;

function remember(path: string, value: unknown, bytes: number) {
	memory.set(path, { value, bytes });
	bytesHeld += bytes;
	for (const [p, e] of memory) {
		if (memory.size <= MAX_FILES && bytesHeld <= MAX_BYTES) break;
		memory.delete(p);
		bytesHeld -= e.bytes;
	}
}

export class MusicData {
	constructor(private origin: string) {}

	private async file<T>(path: string): Promise<T | null> {
		const hit = memory.get(path);
		if (hit) {
			memory.delete(path);
			memory.set(path, hit);
			return hit.value as T | null;
		}
		const url = new URL(path, this.origin);
		const res = await (
			assets ? assets.fetch(new Request(url)) : fetch(url)
		).catch(() => null);
		if (!res?.ok) {
			// in dev the files may just not be generated yet
			if (!import.meta.env.DEV) remember(path, null, 0);
			return null;
		}
		const text = await res.text();
		let value: T | null = null;
		try {
			value = JSON.parse(text) as T;
		} catch {
			// an html 404 page from a dev server, say
		}
		remember(path, value, text.length);
		return value;
	}

	meta = () => this.file<Meta>(paths.meta());
	chart = (spec: string) => this.file<ChartJson>(paths.chart(spec));
	page = (kind: Kind, page: number) =>
		this.file<EntryJson[]>(paths.page(kind, page));
	month = (month: string) => this.file<PlayList>(paths.month(month));
	search = () => this.file<SearchJson>(paths.search());

	async entity(kind: Kind, key: string): Promise<EntityJson | null> {
		const shard = await this.file<Record<string, EntityJson>>(
			paths.entity(kind, shardOf(kind, key)),
		);
		return shard?.[key] ?? null;
	}

	/** my newest plays, straight from my PDS (cached for a minute) */
	async recent(): Promise<DayPlay[]> {
		const plays = await settle(
			cached("music:recent", 60, async () => {
				const records = await listRecords<unknown>(
					"fm.teal.feed.play",
					{ limit: 30 },
				);
				return records
					.map((r) => normalizePlay(r.value))
					.filter((p) => !!p)
					.sort((a, b) => b!.time - a!.time);
			}),
			3000,
		);
		return (plays ?? []).map((p) => ({ ...p!, day: dayOf(p!.time) }));
	}
}
