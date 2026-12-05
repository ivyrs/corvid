// upstream apis for the live status bits. these only run on the worker
// (on-demand routes), never in the browser.

const USER_AGENT = "corvid (+https://ivyro.se)";

export async function getJson<T>(
	url: string,
	{
		headers = {},
		timeout = 2500,
	}: { headers?: Record<string, string>; timeout?: number } = {},
): Promise<T> {
	const res = await fetch(url, {
		headers: {
			accept: "application/json",
			"user-agent": USER_AGENT,
			...headers,
		},
		signal: AbortSignal.timeout(timeout),
	});
	if (!res.ok) throw new Error(`${url} responded ${res.status}`);
	return (await res.json()) as T;
}

// a source that fails or takes too long renders as "couldn't load" rather
// than breaking (or stalling) the whole page
export async function settle<T>(
	promise: Promise<T>,
	timeout = 4000,
): Promise<T | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), timeout);
	});
	try {
		return await Promise.race([promise, expired]);
	} catch (error) {
		console.error("status source failed:", error);
		return null;
	} finally {
		clearTimeout(timer);
	}
}
