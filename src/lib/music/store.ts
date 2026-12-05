// IndexedDB cache of normalised plays, one entry per DID, so return visits
// render instantly and only fetch what's new.

import type { Play } from "./stats";

export interface CacheEntry {
	did: string;
	plays: Play[];
	syncedAt: number | null;
	// false while a first download is still being checkpointed
	complete: boolean;
}

const DB = "music";
const STORE = "repos";

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () =>
			req.result.createObjectStore(STORE, { keyPath: "did" });
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

async function tx<T>(
	mode: IDBTransactionMode,
	fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	const db = await open();
	return new Promise<T>((resolve, reject) => {
		const t = db.transaction(STORE, mode);
		const req = fn(t.objectStore(STORE));
		t.oncomplete = () => {
			db.close();
			resolve(req.result);
		};
		t.onerror = () => {
			db.close();
			reject(t.error);
		};
	});
}

export const loadCache = (did: string) =>
	tx<CacheEntry | undefined>("readonly", (s) => s.get(did)).catch(
		() => undefined,
	);

export const saveCache = (entry: CacheEntry) =>
	tx("readwrite", (s) => s.put(entry)).catch((e) =>
		console.warn("music: cache save failed", e),
	);

export const dropCache = (did: string) =>
	tx("readwrite", (s) => s.delete(did)).catch(() => undefined);
