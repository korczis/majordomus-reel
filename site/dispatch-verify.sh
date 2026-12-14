#!/usr/bin/env bash
# Run by site/deploy.sh after a successful push: dispatches the Verify production job
# (.github/workflows/verify-production.yml) when what was deployed is origin/main's head, and
# prints the run's URL. Otherwise it says why no check was dispatched. It never fails the deploy:
# the site is already published, and a check that was not dispatched is reported, not fatal.
#
# GH overrides the gh binary; LIST_ATTEMPTS and LIST_INTERVAL bound the search for the run.
set -uo pipefail
GH="${GH:-gh}"
LIST_ATTEMPTS="${LIST_ATTEMPTS:-5}"
LIST_INTERVAL="${LIST_INTERVAL:-3}"
manual="gh workflow run verify-production.yml --ref main"

head=$(git rev-parse HEAD)
trunk=$(git ls-remote origin refs/heads/main 2>/dev/null | cut -f1)
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "no Verify production dispatched: the deployed tree has uncommitted changes, so production" \
    "is not ${head:0:7}; commit, merge to main and deploy again"
  exit 0
fi
if [ -z "$trunk" ]; then
  echo "no Verify production dispatched: cannot read origin/main"
  exit 0
fi
if [ "$head" != "$trunk" ]; then
  echo "no Verify production dispatched: the deployed source ${head:0:7} is not origin/main's" \
    "head ${trunk:0:7}; production is checked on the trunk only"
  exit 0
fi
if ! command -v "$GH" >/dev/null 2>&1; then
  echo "no Verify production dispatched: gh is not installed; run it by hand: $manual"
  exit 0
fi
if ! out=$("$GH" workflow run verify-production.yml --ref main 2>&1); then
  echo "no Verify production dispatched: gh workflow run failed ($out); run it by hand: $manual"
  exit 0
fi
url=""
for ((i = 1; i <= LIST_ATTEMPTS; i++)); do
  url=$("$GH" run list --workflow verify-production.yml --branch main --event workflow_dispatch \
    --limit 5 --json url,headSha --jq "[.[] | select(.headSha == \"$head\")][0].url // empty" 2>/dev/null)
  [ -n "$url" ] && break
  sleep "$LIST_INTERVAL"
done
echo "Verify production dispatched for ${head:0:7}: ${url:-the run is not listed yet; gh run list --workflow verify-production.yml}"
