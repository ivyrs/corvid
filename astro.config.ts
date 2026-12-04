// @ts-check
import { defineConfig } from "astro/config";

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

export default defineConfig({
  site: "https://ivyro.se",
  integrations: [svelte(), mdx(), icon()],

  vite: {
      plugins: [tailwindcss()],
      server: {
          allowedHosts: ["aspen", "alder", "alder.ocelot-perch.ts.net"], // so i can use tailscale magicDNS
          watch: {
              ignored: ["**/.devenv/**"],
          },
      },
	},

  trailingSlash: "never",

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