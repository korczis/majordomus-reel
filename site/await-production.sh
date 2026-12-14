#!/usr/bin/env bash
# Waits until production serves a trunk commit, for the Verify production job
# (.github/workflows/verify-production.yml, project.reel-site-is-derived):
#   1. the gh-pages head is a deploy of it: site/deploy.sh writes "deploy: site from <short sha>",
#      and that short sha is a prefix of the commit (at least 7 hex digits);
#   2. GitHub Pages' latest build is `built` for that gh-pages commit (a build of the videos takes
#      minutes, and until it ends the previous deploy is what a reader gets).
# Bounded: ATTEMPTS polls INTERVAL seconds apart (default 60 x 30 s = 30 min). A Pages build that
# errored fails at once. With PAGES_SHA set it checks once that production has not moved from that
# gh-pages commit since (run after the checks: a redeploy during them voids them).
#
#   site/await-production.sh <commit>                 -> waits; prints pages_sha=<gh-pages commit>
#   PAGES_SHA=<sha> site/await-production.sh <commit> -> fails if production moved
#
# Reads the GitHub API through gh (GH_TOKEN). REPO overrides the repository; GH the gh binary.
set -uo pipefail
commit="${1:?usage: site/await-production.sh <commit>}"
REPO="${REPO:-korczis/majordomus-reel}"
GH="${GH:-gh}"
ATTEMPTS="${ATTEMPTS:-60}"
INTERVAL="${INTERVAL:-30}"
[ -n "${PAGES_SHA:-}" ] && ATTEMPTS=1

state=""
for ((i = 1; i <= ATTEMPTS; i++)); do
  [ "$i" -gt 1 ] && sleep "$INTERVAL"
  head=$("$GH" api "repos/$REPO/commits/gh-pages" --jq '.sha + " " + (.commit.message | split("\n")[0])' 2>&1) \
    || { state="cannot read gh-pages: $head"; echo "[$i/$ATTEMPTS] $state"; continue; }
  pages_sha=${head%% *}
  message=${head#* }
  if [ -n "${PAGES_SHA:-}" ] && [ "$pages_sha" != "$PAGES_SHA" ]; then
    echo "production moved during the check: gh-pages is $pages_sha ($message), the check ran on" \
      "$PAGES_SHA; the check is void, run it again" >&2
    exit 1
  fi
  named=$(printf '%s' "$message" | sed -n 's/^deploy: site from \([0-9a-f]\{7,40\}\)$/\1/p')
  if [ -z "$named" ] || [ "${commit#"$named"}" = "$commit" ]; then
    state="production names ${named:-no commit} (gh-pages $pages_sha: \"$message\"), not $commit"
    echo "[$i/$ATTEMPTS] $state"
    continue
  fi
  build=$("$GH" api "repos/$REPO/pages/builds/latest" --jq '.status + " " + .commit' 2>&1) \
    || { state="cannot read the Pages build: $build"; echo "[$i/$ATTEMPTS] $state"; continue; }
  status=${build%% *}
  built=${build#* }
  if [ "$status" = errored ]; then
    echo "the Pages build of gh-pages $built errored: production does not serve $commit" >&2
    exit 1
  fi
  if [ "$status" = built ] && [ "$built" = "$pages_sha" ]; then
    echo "production serves $commit: gh-pages $pages_sha (\"$message\"), Pages build built"
    echo "pages_sha=$pages_sha"
    [ -n "${GITHUB_OUTPUT:-}" ] && echo "pages_sha=$pages_sha" >> "$GITHUB_OUTPUT"
    exit 0
  fi
  state="gh-pages $pages_sha names $commit; the Pages build is $status for ${built:-nothing}"
  echo "[$i/$ATTEMPTS] $state"
done
echo "production does not serve $commit after $ATTEMPTS attempt(s): $state" >&2
exit 1
