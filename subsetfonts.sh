#!/usr/bin/env nix-shell
#!nix-shell -i bash -p "python3.withPackages (ps: [ ps.fonttools ps.brotli ])"
# Subset the Aporetic fonts down to the glyphs the site actually uses.
#
# Full-size originals live in fonts-src/ (outside public/, so they're never deployed);
# the subsets are written to public/. The first run moves the originals into fonts-src/.
# After that it's safe to re-run (e.g. after adding glyphs to UNICODES).
#
# usage: ./scripts/subset-fonts.sh [src-dir] [out-dir]
set -euo pipefail

SRC="${1:-fonts-src/aporetic}"
OUT="${2:-public/fonts/aporetic}"

# Basic Latin + Latin-1, common typographic bits, general punctuation,
# arrows (→ ←), box drawing (TUI rules), braille (neofetch/README art), € ™ −
UNICODES="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,\
U+2000-206F,U+2190-21FF,U+2500-257F,U+2800-28FF,U+20AC,U+2122,U+2212,U+FEFF,U+FFFD"

# First run: move the original fonts out of public/ so they become the source.
if [[ ! -d "$SRC" ]]; then
	echo "no $SRC yet, moving originals from $OUT"
	mkdir -p "$SRC"
	mv "$OUT"/*.woff2 "$SRC"/
fi

mkdir -p "$OUT"
shopt -s nullglob
fonts=("$SRC"/*.woff2)
((${#fonts[@]})) || { echo "no .woff2 files in $SRC" >&2; exit 1; }

for f in "${fonts[@]}"; do
	name="$(basename "$f")"
	pyftsubset "$f" \
		--unicodes="$UNICODES" \
		--layout-features='*' \
		--flavor=woff2 \
		--output-file="$OUT/$name"
	printf '%-45s %6s KB -> %5s KB\n' "$name" \
		"$(($(stat -c%s "$f") / 1024))" "$(($(stat -c%s "$OUT/$name") / 1024))"
done
