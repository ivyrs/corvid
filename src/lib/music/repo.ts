// Browser-side atproto reads for /music: find my PDS and page through the
// teal.fm play records in my repo, newest first.

// fm.teal.feed.play is the production lexicon. fm.teal.alpha.feed.play is
// deprecated, but history that was never migrated still lives there, so it's
// read too; copies present in both are deduplicated in buildIndex.
export const PLAY = "fm.teal.feed.play";
export const LEGACY_PLAY = "fm.teal.alpha.feed.play";
export const COLLECTIONS = [PLAY, LEGACY_PLAY];

export interface RepoRecord {
	uri: string;
	value: unknown;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// retries network errors, 429s and 5xx with backoff (honouring retry-after)
async function fetchRetry(url: string | URL, tries = 5): Promise<Response> {
	for (let i = 0; ; i++) {
		let res: Response | undefined;
		try {
			res = await fetch(url);
		} catch (err) {
			if (i >= tries - 1) throw err;
		}
		if (res && res.status !== 429 && res.status < 500) return res;
		if (res && i >= tries - 1) return res;
		const wait =
			Number(res?.headers.get("retry-after")) * 1000 || 500 * 2 ** i;
		await sleep(Math.min(wait, 15000));
	}
}

interface DidDocument {
	alsoKnownAs?: string[];
	service?: { id: string; serviceEndpoint: string }[];
}

/** did:plc → the PDS that hosts the repo */
export async function resolvePds(did: string): Promise<string> {
	const res = await fetchRetry(`https://plc.directory/${did}`);
	if (!res.ok) throw new Error(`${res.status} from plc.directory`);
	const doc = (await res.json()) as DidDocument;
	const svc = (doc.service ?? []).find(
		(s) => s.id === "#atproto_pds" || s.id === `${did}#atproto_pds`,
	);
	if (!svc) throw new Error("no PDS listed in the DID document");
	return String(svc.serviceEndpoint).replace(/\/+$/, "");
}

/** Yields pages (arrays of records), newest first. */
export async function* listRecords(
	pds: string,
	did: string,
	collection: string,
): AsyncGenerator<RepoRecord[]> {
	let cursor: string | undefined;
	for (;;) {
		const u = new URL(pds + "/xrpc/com.atproto.repo.listRecords");
		u.searchParams.set("repo", did);
		u.searchParams.set("collection", collection);
		u.searchParams.set("limit", "100");
		if (cursor) u.searchParams.set("cursor", cursor);
		const res = await fetchRetry(u);
		if (res.status === 400) return; // unknown collection on some PDS implementations
		if (!res.ok) throw new Error(`${res.status} listing ${collection}`);
		const j = (await res.json()) as {
			records?: RepoRecord[];
			cursor?: string;
		};
		const records = j.records ?? [];
		if (records.length) yield records;
		if (!j.cursor || !records.length || j.cursor === cursor) return;
		cursor = j.cursor;
	}
}
