import { cached } from "./cache";
import { getJson } from "./fetch";

const DISCORD_USER_ID = "295975431058751498";

export type DiscordPresence = "online" | "idle" | "dnd" | "offline";

export interface Discord {
	status: DiscordPresence;
	emoji?: { name: string; url?: string };
	text: string;
}

interface LanyardActivity {
	type: number;
	name: string;
	state?: string;
	emoji?: { id?: string; name?: string };
}

interface Lanyard {
	success: boolean;
	data: { discord_status: DiscordPresence; activities?: LanyardActivity[] };
}

const ACTIVITY_VERBS: Record<number, string> = {
	0: "playing",
	1: "streaming",
	2: "listening to",
	3: "watching",
	5: "competing in",
};

const CUSTOM_STATUS = 4;

export function getDiscord(): Promise<Discord> {
	return cached("discord", 20, async () => {
		const { success, data } = await getJson<Lanyard>(
			`https://api.lanyard.rest/v1/users/${DISCORD_USER_ID}`,
		);
		if (!success) throw new Error("lanyard lookup failed");

		const status = data.discord_status;
		const activities = data.activities ?? [];

		const custom = activities.find((a) => a.type === CUSTOM_STATUS);
		if (custom && (custom.state || custom.emoji?.name)) {
			const emoji = custom.emoji?.name
				? {
						name: custom.emoji.name,
						url: custom.emoji.id
							? `https://cdn.discordapp.com/emojis/${custom.emoji.id}.png`
							: undefined,
					}
				: undefined;
			return { status, emoji, text: custom.state ?? "" };
		}

		const activity = activities.find((a) => a.type !== CUSTOM_STATUS);
		if (activity) {
			const verb = ACTIVITY_VERBS[activity.type] ?? "doing";
			return { status, text: `${verb} ${activity.name}` };
		}

		return { status, text: status };
	});
}
