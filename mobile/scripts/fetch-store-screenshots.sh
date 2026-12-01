#!/usr/bin/env bash
# Download the PNGs from a store-screenshots.yml run into store-screenshots/
# (gitignored): 6.9/ as taken (1320×2868), and 6.5/ scaled to 1284 wide with
# the bottom 12 px (home indicator) cropped to 1284×2778, and 6.3/ scaled to
# fill 1206×2622 with the overflow cropped evenly top and bottom: the iPhone
# sizes App Store Connect asks for. Needs EXPO_TOKEN (e.g. `set -a; . .env.eas.local;
# set +a`), installed node_modules and ImageMagick. Run from mobile/:
#
#   scripts/fetch-store-screenshots.sh <workflow run id>
set -euo pipefail
run=${1:?usage: $0 <workflow run id>}
out=store-screenshots
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

url=$(npx eas-cli workflow:view "$run" --json --non-interactive 2>/dev/null | python3 -c '
import json, sys
t = sys.stdin.read(); run = json.loads(t[t.find("{"):])
job = next(j for j in run["jobs"] if j["name"] == "screenshots")
print(next(a for a in job["artifacts"] if a["name"] == "Maestro Test Results")["downloadUrl"])')
curl -fsS -o "$tmp/results.tgz" "$url"
tar xzf "$tmp/results.tgz" -C "$tmp" --warning=no-unknown-keyword
rm -rf "$out" && mkdir -p "$out/6.9" "$out/6.5" "$out/6.3"
find "$tmp" -path "*/takeScreenshot/*.png" -exec cp {} "$out/6.9/" \;
for f in "$out"/6.9/*.png; do
  magick "$f" -resize 1284x -gravity north -crop 1284x2778+0+0 +repage "$out/6.5/$(basename "$f")"
  magick "$f" -resize 1206x2622^ -gravity center -extent 1206x2622 "$out/6.3/$(basename "$f")"
done
magick identify -format "%d/%f %wx%h\n" "$out"/6.9/*.png "$out"/6.5/*.png "$out"/6.3/*.png
