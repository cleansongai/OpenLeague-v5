#!/usr/bin/env bash
# Put the current web/dist on the "play" branch, where everyone's play.py looks for updates.
# Run it after the tests pass and main is pushed. Say what's new in web/whats-new.txt first: players see it.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"; remote="${1:-origin}"; work="$(mktemp -d)"; trap 'git -C "$root" worktree remove --force "$work/play" 2>/dev/null || true; rm -rf "$work"' EXIT
[ -z "$(git -C "$root" status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
from="$(git -C "$root" rev-parse --short HEAD)"; (cd "$root/web" && node build.mjs)
if git -C "$root" fetch -q "$remote" play 2>/dev/null; then git -C "$root" worktree add -q --detach "$work/play" FETCH_HEAD
else git -C "$root" worktree add -q --detach "$work/play" HEAD; git -C "$work/play" checkout -q --orphan play-new; fi
cd "$work/play"; git rm -rfq --ignore-unmatch . ; cp -r "$root/web/dist/." .; cp "$root/play.py" "$root/LICENSE" "$root/LICENSE-ASSETS.md" "$root/THIRD_PARTY_NOTICES.md" .
printf '* -text\n' > .gitattributes   # byte for byte, or the checksums won't match
printf '# OpenLeague, built\n\nMade by `web/release.sh` from main at %s. `play.py` downloads the game from here.\nSource code: the main branch.\n' "$from" > README.md
git add -Af .; if git diff --cached --quiet; then echo "Nothing new to release."; exit 0; fi
git commit -qm "Release from $from: $(head -1 "$root/web/whats-new.txt")"; git push -q "$remote" HEAD:refs/heads/play; echo "Released $from"
