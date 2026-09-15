runner := if env_var_or_default("DEVENV_ROOT", "") == justfile_directory() { "" } else { "devenv shell --" }

dev:
	{{runner}} dev

build:
	{{runner}} build

preview:
	{{runner}} preview

# runs the astro cli
@astro *args:
	{{runner}} astro {{args}}

# new /now post
[group('content')]
@new-note:
	{{runner}} new-note

# new /blog post
[group('content')]
@new-post:
	{{runner}} new-post

[group('format')]
fmt:
	{{runner}} fmt

# dry run formatter
[group('format')]
fmt-dry:
	{{runner}} fmt-check

[group('lint')]
lint:
	{{runner}} lint

# host the dev server via tailscale funnel
[group('net')]
funnel:
	{{runner}} funnel

# stop the funnel
[group('net')]
funnel-off:
	{{runner}} funnel-off

# sync fa pro icons (src/icons/fa-pro/**/*.svg, gitignored) to webserver
sync-icons:
	{{runner}} sync-icons
