import { cached } from "./cache";
import { getJson } from "./fetch";

// my atproto identity: bluesky, teal.fm and tangled all hang off it
export const IVY_DID = "did:plc:rndwtx2r3tgd6avvc3ix6clz";
export const IVY_HANDLE = "ivyro.se";
// where my repo lives. hardcoded rather than resolved through plc.directory on
// every cold start; update it if the repo ever moves
export const IVY_PDS = "https://pds.houseplants.cloud";

interface DidDocument {
	service?: { id: string; serviceEndpoint: string }[];
}

// service endpoints by fragment, e.g. "#atproto_pds" or "#tangled_knot".
// these rarely change, so they're cached for a day
export async function resolveService(did: string, id: string): Promise<string> {
	const services = await cached(`did:${did}`, 24 * 60 * 60, async () => {
		const doc = await getJson<DidDocument>(`https://plc.directory/${did}`);
		return Object.fromEntries(
			(doc.service ?? []).map((s) => [s.id, s.serviceEndpoint]),
		);
	});
	const endpoint = services[id];
	if (!endpoint) throw new Error(`${did} has no ${id} service`);
	return endpoint;
}

export interface AtRecord<T> {
	uri: string;
	value: T;
}

const pdsOf = (did: string) =>
	did === IVY_DID
		? Promise.resolve(IVY_PDS)
		: resolveService(did, "#atproto_pds");

export async function listRecords<T>(
	collection: string,
	{ did = IVY_DID, limit = 50 }: { did?: string; limit?: number } = {},
): Promise<AtRecord<T>[]> {
	const pds = await pdsOf(did);
	const { records } = await getJson<{ records: AtRecord<T>[] }>(
		`${pds}/xrpc/com.atproto.repo.listRecords?repo=${did}&collection=${collection}&limit=${limit}`,
	);
	return records;
}

export async function getRecord<T>(
	collection: string,
	rkey: string,
	did = IVY_DID,
): Promise<T | null> {
	const pds = await pdsOf(did);
	try {
		const { value } = await getJson<{ value: T }>(
			`${pds}/xrpc/com.atproto.repo.getRecord?repo=${did}&collection=${collection}&rkey=${rkey}`,
		);
		return value;
	} catch {
		// most likely the record doesn't exist (yet)
		return null;
	}
}
