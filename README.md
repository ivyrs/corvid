```
⠀⠀⢸⡿⢦⣄⠀⢀⣠⣴⣶⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠘⣷⠀⠉⠛⠛⠉⢰⡇⠀⠀⠘⣷⣦⣾⡇⠀⠀⠀⠀⠀⠀⠀
⠀⢀⣰⠿⠀⠀⠀⠀⠀⢿⡁⠀⢀⣴⣿⣿⣿⣶⡄⠀⠀⠀⠀⠀⠀
⣴⣿⣁⡀⠀⠀⠀⠀⠀⠀⠻⣦⡀⠀⠀⢿⠃⠀⢀⣤⡀⠀⠀⠀⠀
⠀⠈⠉⠛⣿⡀⠀⣰⠟⠛⠛⠛⠛⠀⠀⠀⠀⣠⡾⢻⡇⠀⠀⠀⠀
⠀⠀⠀⠀⠈⣷⣼⠏⠀⠀⠀⢻⣟⠻⠿⢶⡾⠋⠀⢸⡇⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠘⠃⠀⣴⠀⠀⠈⢻⣆⠀⠀⠀⠀⠀⠀⠻⢶⣤⣀⠀
⠀⠀⠀⠀⠀⠘⢷⣾⣿⣤⣄⠀⢈⣿⠀⠀⠀⠀⠀⠀⠀⢀⣉⣿⠿
⠀⠀⠀⠀⠀⢀⣾⠿⣿⡏⠉⢠⣾⠃⠀⠀⠀⠀⠀⢀⣾⠛⠋⠁⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠙⠃⠀⣿⡷⠿⠟⠛⢿⣦⡀⢸⡇⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⠙⢿⣿⠃⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀ ⠉⠀⠀⠀⠀⠀
```

# corvid

ivy's website source code. built using astro.

## licensing

this repository is dual licensed:

- code is licensed under the Opinionated Queer License version 1.4 ([full text here](LICENSE.md))
- blog posts ([`content/blog`](content/blog)) are licensed under a custom Non-Commercial No-Derivatives license ([full text here](CONTENT-LICENSE.md))

## content

Shared title, description (`desc`), icon, tags, and related metadata live in
`src/content.config.ts`. Collection helpers live in `src/lib/content.ts`;
tag queries default to blog and accept `"notes"` for note tags.

Notes are Markdown or MDX files under `content/notes`, including subdirectories,
and render at `/notes/<id>`. Titles fall back to the filename. Notes publish by
default; `publish: false` hides them from production pages, tags, feeds, and
related links while keeping them available in development. Notes without either
`created` or `updated` still render but are omitted from feeds, which require a date.

Optional note metadata includes `created`, `updated`, `aliases`, and
`status` (`seedling`, `growing`, or `evergreen`). Aliases are metadata only.
For example:

```yaml
---
title: Garden notes
tags: [gardening]
related: [about, notes/plants, blog/my-post]
status: growing
---
```

On notes, related IDs use `notes/<id>`, `blog/<id>`, or `pages/<id>`;
bare IDs refer to pages. Missing or unpublished targets are omitted.
Existing pages retain their page-only related links. Wikilinks, backlinks,
alias redirects, and a graph are not implemented.
