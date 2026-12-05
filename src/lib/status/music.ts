import { getRecord, listRecords } from "./atproto";
import { cached } from "./cache";

// teal.fm keeps scrobbles as records in my own atproto repo

export interface Listen {
	track: string;
	artist: string;
	// unix seconds; absent for the track playing right now
	at?: number;
}

export interface Listening {
	playing: Listen | null;
	recent: Listen[];
}

interface TealPlay {
	trackName: string;
	artists?: { artistName: string }[];
	playedTime?: string;
}

interface TealStatus {
	expiry?: string;
	item: TealPlay;
}

const toListen = (play: TealPlay): Listen => ({
	track: play.trackName,
	artist: (play.artists ?? []).map((a) => a.artistName).join(", ") || "?",
	at: play.playedTime
		? Math.floor(Date.parse(play.playedTime) / 1000)
		: undefined,
});

// several scrobblers can log the same play; they agree on the track and
// (to the second) when it was played
const playKey = (listen: Listen) =>
	`${listen.track.toLowerCase()}@${listen.at ?? ""}`;

export function getListening(): Promise<Listening> {
	return cached("listening", 30, async () => {
		const [status, plays] = await Promise.all([
			getRecord<TealStatus>("fm.teal.actor.status", "self"),
			listRecords<TealPlay>("fm.teal.feed.play", { limit: 25 }),
		]);

		const nowPlaying =
			status?.expiry && Date.parse(status.expiry) > Date.now()
				? toListen(status.item)
				: null;

		const seen = new Set(nowPlaying ? [playKey(nowPlaying)] : []);
		const recent = plays
			.map(({ value }) => toListen(value))
			.filter((listen) => listen.at !== undefined)
			.sort((a, b) => b.at! - a.at!)
			.filter((listen) => {
				const key = playKey(listen);
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			})
			.slice(0, 5);

		// the track that's playing is shown without a time
		const playing = nowPlaying && { ...nowPlaying, at: undefined };
		return { playing, recent };
	});
}
