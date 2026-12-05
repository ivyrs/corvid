# Working on corvid

corvid is ivy's personal website, https://ivyro.se. It uses Astro, MDX,
TypeScript (strict), Svelte, and Tailwind CSS v4. Keep changes focused and
preserve the site's personal voice rather than rewriting copy incidentally.

## Setup and commands

Use pnpm; keep `pnpm-lock.yaml` in sync with intentional dependency changes.
`devenv.nix` provides Node.js 26 and pnpm. Enter with `devenv shell`, or use
`just dev`, `just build`, and `just preview`, which enter devenv as needed.
With the tools already available:

- `pnpm install --frozen-lockfile` — install dependencies.
- `pnpm dev` — start the Astro development server.
- `pnpm check` — run Astro/TypeScript diagnostics.
- `pnpm lint` — run oxlint.
- `pnpm music` — fetch my teal.fm plays and precompute `/music`'s data into
  `public/_music/` (gitignored). `pnpm build` runs it first; dev needs it run once.
- `pnpm build` — generate the production site in `dist/`.
- `pnpm preview` — serve the production build locally.
- `pnpm exec prettier --check <files>` — check formatting of changed files.
- `pnpm exec prettier --write <files>` — format only the files being changed.

`pnpm fmt` prints formatted output; it is not a formatting check.
`pnpm fmt:write` formats the entire repository, so avoid it for narrow changes.

## Where things live

- `src/pages/` — Astro routes and JSON/Atom/RSS feed endpoints.
- `src/layouts/` — shared page shells; `src/components/` — UI, content,
  homepage sections, and widgets. Reuse these before adding parallel markup.
- `src/lib/` — content queries, feeds, metadata, themes, Markdown image
  processing, and syntax highlighting.
- `src/content.config.ts` — collection loaders and frontmatter schemas.
- `content/` — MD/MDX blog posts, now updates, and pages.
  `content/index.mdx` is also used by the homepage.
- `src/site.config.ts` — author/site metadata; `astro.config.ts` — site URL,
  integrations, and Markdown pipeline. Keep URL changes consistent across both.
- `src/styles/` — global styles, fonts, and the uchu palette.
- `src/assets/` — imported assets; `public/` — files served as-is.
- `src/data/` — site data (including `places.ts`, the contact/profile list) and
  neofetch fixtures.

Import aliases from `tsconfig.json`: `~/` → `src/`, `c#` → `content/`,
`p#` → `public/`. Match nearby code and let the configured Prettier plugins
handle formatting and Tailwind class ordering. Dark mode uses the `.dark`
class, not just the OS preference; reuse the existing palette and section
accent variables.

## Content and routing invariants

Read `src/content.config.ts` before changing frontmatter. Blog entries require
`title` and `date`, and default to `publish: false`.
Development includes drafts, but production queries filter unpublished blog
posts. Reuse `src/lib/content.ts` helpers so listings, related content,
tags, routes, and feeds agree about visibility and URLs.

Pages map to root URLs and blog entries to `/blog/<id>`. Bare `related` IDs
refer to pages; blog posts use a prefix such as `blog/im-back`. Preserve existing slugs and the
`trailingSlash: "never"` policy unless a URL change is explicitly intended.
Feed rendering lives in `src/lib/feeds.ts`; retain its HTML sanitization.

Keep personal writing, dates, publication flags, and licensing unchanged unless
they are part of the request. Code is under `LICENSE.md`; blog posts have a
separate license in `CONTENT-LICENSE.md`.

## Assets and validation

Font Awesome Pro SVGs under `src/icons/fa-pro/` are licensed, local, and
intentionally gitignored. See that directory's README and reuse
`src/components/ui/Icon.astro`. If a build lacks a Pro icon, report the missing
asset rather than committing licensed SVGs or silently replacing the icon.
Do not hand-edit or commit generated `dist/`, `.astro/`, `public/_music/`, or
`node_modules/`.

There is no dedicated test script in `package.json`. For code/content changes,
run `pnpm check`, `pnpm lint`, and `pnpm build`; report actual results and
separate existing failures from regressions. Check formatting on changed files
rather than reformatting unrelated files. For UI changes, also inspect affected
routes at narrow and wide widths, in light and dark mode, including keyboard
focus. For content/routing changes, check relevant listings, tags, related links,
and feed output in the production build: dev mode alone will not catch draft
visibility issues. Live widgets use external services, so distinguish service
failures from local regressions.

Do not run `just funnel` or `just sync-icons` as validation: they expose the dev
server publicly or copy assets to a remote host.
