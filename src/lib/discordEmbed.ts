import { author, site } from "~/site.config";
import type { Commit, Discord, Listening, Post } from "~/lib/status";
import { ago } from "~/lib/status/format";

// discord's component embeds: a link preview built from the same components
// bots use in messages, read from a json block in <head> when someone pastes
// a link. https://docs.discord.com/developers/link-previews/component-embeds
// only link buttons are allowed, discord doesn't run any code, and an invalid
// payload drops the whole thing back to the open graph preview

interface TextDisplay {
	type: 10;
	content: string;
}

interface Thumbnail {
	type: 11;
	media: { url: string };
	description?: string;
}

interface LinkButton {
	type: 2;
	style: 5;
	label: string;
	url: string;
}

interface Section {
	type: 9;
	components: TextDisplay[];
	accessory: Thumbnail | LinkButton;
}

interface Separator {
	type: 14;
	divider?: boolean;
	spacing?: 1 | 2;
}

interface ActionRow {
	type: 1;
	components: LinkButton[];
}

type Child = TextDisplay | Section | Separator | ActionRow;

export interface ComponentEmbed {
	component: {
		type: 17;
		accent_color?: number;
		components: Child[];
	};
}

// discord rejects anything over 3,000 bytes, counting escapes like \u003c
// at their full length
export const MAX_EMBED_BYTES = 3000;

// uchu pink-5, oklch(82.23% 0.112 355.33) as srgb
const ACCENT = 0xffa6c8;

// for inside <script type="application/json">: a "<" could close the
// element early, so it goes out as \u003c (which discord counts in full)
export function serializeEmbed(embed: ComponentEmbed): string {
	return JSON.stringify(embed).replaceAll("<", "\\u003c");
}

export const embedBytes = (embed: ComponentEmbed) =>
	new TextEncoder().encode(serializeEmbed(embed)).length;

// text from elsewhere (track names, commit messages, posts) shouldn't turn
// into discord markdown, masked links or <…> tags. it never starts a
// line, so headings, lists and quotes can't happen
export function escapeMarkdown(text: string): string {
	return text.replace(/[\\*_~`|[\]<]/g, "\\$&");
}

function oneLine(text: string, max: number): string {
	// by code point, so an emoji is never cut in half
	const chars = Array.from(text.replace(/\s+/g, " ").trim());
	return chars.length > max
		? `${chars
				.slice(0, max - 1)
				.join("")
				.trimEnd()}…`
		: chars.join("");
}

const link = (text: string, url: string) => `[${escapeMarkdown(text)}](${url})`;

// link previews don't render <t:…:R> timestamps, so this is as of when
// discord fetched the page (like the homepage feeds before LiveRefresh)
const relative = (date: string | number) => ago(date);

// the same colours as the dot next to my status on the homepage
const PRESENCE: Record<Discord["status"], [dot: string, label: string]> = {
	online: ["🟢", "online"],
	idle: ["🟡", "idle"],
	dnd: ["🔴", "do not disturb"],
	offline: ["⚫", "offline"],
};

function listenLine(listening: Listening | null): string | undefined {
	if (listening?.playing) {
		const { track, artist } = listening.playing;
		return `**now playing** ${escapeMarkdown(oneLine(track, 80))} — ${escapeMarkdown(oneLine(artist, 60))}`;
	}
	const last = listening?.recent[0];
	if (!last?.at) return undefined;
	return `**last played** ${escapeMarkdown(oneLine(last.track, 80))} — ${escapeMarkdown(oneLine(last.artist, 60))} · ${relative(last.at * 1000)}`;
}

function discordLine(discord: Discord | null): string | undefined {
	if (!discord) return undefined;
	const text =
		discord.text && discord.text !== discord.status
			? ` · ${escapeMarkdown(oneLine(discord.text, 80))}`
			: "";
	const [dot, label] = PRESENCE[discord.status];
	return `${dot} **${label}**${text}`;
}

function commitLine(commit: Commit | undefined): string | undefined {
	if (!commit) return undefined;
	const message = commit.message
		? ` ${escapeMarkdown(oneLine(commit.message, 90))}`
		: "";
	return `**git log** ${link(commit.repo.split("/").pop() ?? commit.repo, commit.url)}${message} · ${relative(commit.date)}`;
}

function postLine(post: Post | undefined, max: number): string | undefined {
	if (!post) return undefined;
	const text = post.text
		? escapeMarkdown(oneLine(post.text, max))
		: "(media)";
	return `**${link("on bluesky", post.url)}** ${text} · ${relative(post.date)}`;
}

export interface HomeStatus {
	discord: Discord | null;
	listening: Listening | null;
	commits: Commit[] | null;
	posts: Post[] | null;
}

// the homepage card: who i am, what i'm up to right now, and where to go
export function homeEmbed(status: HomeStatus): ComponentEmbed {
	const build = (postLength: number, withPost: boolean): ComponentEmbed => {
		const lines = [
			discordLine(status.discord),
			listenLine(status.listening),
			commitLine(status.commits?.[0]),
			withPost ? postLine(status.posts?.[0], postLength) : undefined,
		].filter((line) => line !== undefined);

		return {
			component: {
				type: 17,
				accent_color: ACCENT,
				components: [
					{
						type: 9,
						components: [
							{
								type: 10,
								content: `# ${link(site.title, site.url)}\n${escapeMarkdown(site.desc)}`,
							},
						],
						accessory: {
							type: 11,
							media: { url: author.photo },
							description: author.name,
						},
					},
					...(lines.length
						? [
								{
									type: 14,
									divider: true,
									spacing: 1,
								} as const,
								// a single newline inside one text display renders as
								// a space in link previews, so each line gets its own
								...lines.map(
									(content) =>
										({ type: 10, content }) as const,
								),
							]
						: []),
					{
						type: 1,
						components: [
							{
								type: 2,
								style: 5,
								label: "blog",
								url: `${site.url}/blog`,
							},
							{
								type: 2,
								style: 5,
								label: "now",
								url: `${site.url}/now`,
							},
							{
								type: 2,
								style: 5,
								label: "music",
								url: `${site.url}/music`,
							},
						],
					},
				],
			},
		};
	};

	// the live lines are short already; if a long post (full of escapes)
	// pushes the card over the limit, shorten the post, then drop it
	for (const postLength of [160, 80]) {
		const embed = build(postLength, true);
		if (embedBytes(embed) <= MAX_EMBED_BYTES) return embed;
	}
	return build(0, false);
}
