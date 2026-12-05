// where to find ivy: the homepage "other places" block and the /contact table
// both read this, so a handle only needs changing here
export interface Place {
	service: string;
	handle: string;
	href: string;
	icon: string;
	// profile links that point back here, for fediverse/IndieWeb verification
	me?: boolean;
}

export const places: Place[] = [
	{
		service: "mastodon",
		handle: "@ivy@ivy.rs",
		href: "https://fedi.ivy.rs/@ivy",
		icon: "fa-brands fa-mastodon",
		me: true,
	},
	{
		service: "atproto",
		handle: "@ivyro.se",
		href: "https://bsky.app/profile/ivyro.se",
		icon: "fa-brands fa-bluesky",
		me: true,
	},
	{
		service: "email",
		handle: "ivy@ivy.rs",
		href: "mailto:ivy@ivy.rs",
		icon: "fa-solid fa-envelope",
	},
	{
		service: "signal",
		handle: "@ivyrs.78",
		href: "/signal",
		icon: "fa-brands fa-signal-messenger",
	},
	{
		service: "codeberg",
		handle: "ivyrs",
		href: "https://codeberg.org/ivyrs",
		icon: "fa-brands fa-codeberg",
		me: true,
	},
	{
		service: "github",
		handle: "ivyrs",
		href: "https://github.com/ivyrs",
		icon: "fa-brands fa-github",
		me: true,
	},
];
