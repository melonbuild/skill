#!/usr/bin/env bash
# Succeeds once the @melonbuild/cli version required by SKILL.md can be installed from npm.
# npm can take several minutes to serve a new version, so retry before giving up.
set -euo pipefail
skill=skills/melonbuild-figma-to-code/SKILL.md
range="$(grep -oE '@melonbuild/cli@[\^~]?[0-9]+\.[0-9]+\.[0-9]+' "$skill" | head -1 | sed 's/^@melonbuild\/cli@//')"
[ -n "$range" ] || { echo "::error::No @melonbuild/cli version found in $skill"; exit 1; }
attempts="${ATTEMPTS:-40}"
for ((i = 1; i <= attempts; i++)); do
  if found="$(npm view "@melonbuild/cli@$range" version --prefer-online --registry=https://registry.npmjs.org 2>/dev/null)" && [ -n "$found" ]; then
    echo "@melonbuild/cli@$range is available"; exit 0
  fi
  echo "[$i/$attempts] @melonbuild/cli@$range is not on npm yet"
  if ((i < attempts)); then sleep "${INTERVAL:-30}"; fi
done
echo "::error::@melonbuild/cli@$range is not on npm. Publish the CLI first, then re-run this job."
exit 1
