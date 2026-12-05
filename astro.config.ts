// @ts-check
import { defineConfig, envField } from "astro/config";

import tailwindcss from "@tailwindcss/vite";
import svelte from "@astrojs/svelte";
import mdx from "@astrojs/mdx";
import icon from "astro-icon";

import { unified } from "@astrojs/markdown-remark";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";

import { codeBlockUi, uchuDark } from "./src/lib/shiki";
import { rehypeCorvidImages } from "./src/lib/rehype-images";

import cloudflare from "@astrojs/cloudflare";
import { execFileSync } from "node:child_process";

// the footer links the commit a build came from. resolve it here, in node:
// pages render inside workerd (dev and prerender), where child_process and the
// build's environment variables aren't available.
function commitSha() {
	const injected =
		process.env.GIT_COMMIT_SHA ?? // forgejo deploy workflow
		process.env.WORKERS_CI_COMMIT_SHA; // cloudflare workers builds
	if (injected?.trim()) return injected.trim();

	try {
		return (
			execFileSync("git", ["rev-parse", "HEAD"], {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "ignore"],
			}).trim() || "unknown"
		);
	} catch {
		return "unknown";
	}
}

export default defineConfig({
	site: "https://ivyro.se",
	integrations: [svelte(), mdx(), icon()],

	// pages prerender by default. routes with live data (the homepage, /status)
	// opt out with `export const prerender = false` and render on the worker
	output: "static",

	env: {
		schema: {
			// optional: lifts github's 60 requests/hour unauthenticated limit for
			// the commit list. a fine-grained token with no permissions is enough.
			// `wrangler secret put GITHUB_TOKEN`, or .dev.vars locally
			GITHUB_TOKEN: envField.string({
				context: "server",
				access: "secret",
				optional: true,
			}),
		},
	},

	vite: {
		define: {
			__COMMIT_SHA__: JSON.stringify(commitSha()),
			__BUILD_TIME__: JSON.stringify(new Date().toISOString()),
		},
		plugins: [tailwindcss()],
		server: {
			allowedHosts: ["aspen", "alder", "alder.ocelot-perch.ts.net"], // so i can use tailscale magicDNS
			watch: {
				ignored: ["**/.devenv/**"],
			},
		},
	},

	trailingSlash: "never",

	// short links. 302 rather than astro's default 301: browsers cache 301s
	// forever, and these targets may move
	redirects: {
		"/flake": { status: 302, destination: "https://github.com/ivyrs/nix" },
		// omg.lol keeps the current signal username link
		"/signal": { status: 302, destination: "https://ivy.url.lol/signal" },
		"/@ivy": { status: 302, destination: "https://fedi.ivy.rs/@ivy" },
		"/keyboard": {
			status: 302,
			destination:
				"https://configure.zsa.io/moonlander/layouts/gm9Qe/latest/0",
		},
	},

	markdown: {
		processor: unified({
			remarkRehype: {
				footnoteLabel: "footnotes",
				footnoteLabelTagName: "h2",
				footnoteBackLabel: "Back to reference 1",
			},
			rehypePlugins: [
				rehypeSlug,
				rehypeCorvidImages,
				// rehypeFootnoteHr,
				[
					rehypeAutolinkHeadings,
					{
						behavior: "append",
						content: {
							type: "element",
							tagName: "i",
							properties: {
								className: ["fa-solid", "fa-link"],
								ariaHidden: "true",
							},
							children: [],
						},
						headingProperties: {
							className: ["anchor", "group"],
						},
						properties: {
							ariaLabel: "Link to this section",
							className: [
								"ml-3",
								"text-base",
								"anchor-link",
								"opacity-0",
								"group-hover:opacity-100",
								"focus:opacity-100",
								"transition-opacity",
								"duration-100",
							],
						},
					},
				],
			],
		}),
		shikiConfig: {
			theme: uchuDark,
			transformers: [codeBlockUi],
		},
	},

	experimental: {
		contentIntellisense: true,
	},

	adapter: cloudflare(),
});
