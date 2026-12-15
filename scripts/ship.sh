#!/usr/bin/env bash
# Usage (from the PR's worktree): scripts/ship.sh <pr-number> [--no-merge]
# Merges origin/main into the branch, runs tests + build, pushes, merges the PR (squash) and waits for the deploy.
# Prints one line per step and stops at the first problem (merge conflicts, failing tests, failed deploy).
set -euo pipefail
PR="${1:?pr number}"; NOMERGE="${2:-}"
REPO=thewensen/liftcycle
step() { printf '%s\n' "$*"; }
git fetch -q origin +refs/heads/main:refs/remotes/origin/main
if ! git merge-base --is-ancestor origin/main HEAD; then
  git merge origin/main -m "Merge main into $(git branch --show-current)" >/dev/null 2>&1 || {
    step "CONFLICT in: $(git diff --name-only --diff-filter=U | tr '\n' ' ')"; exit 2; }
  step "merged main"
fi
npm test --silent 2>&1 | grep -E "Test Files|Tests |FAIL" || true
npm test --silent >/dev/null 2>&1 || { step "TESTS FAILED"; exit 3; }
npm run build --silent >/dev/null 2>&1 || { step "BUILD FAILED"; exit 4; }
step "tests + build ok"
BR=$(git branch --show-current); [ -n "$BR" ] || { step "DETACHED HEAD: check out the PR branch first"; exit 6; }
git -c push.negotiate=true push -q origin "$BR" >/dev/null 2>&1 || { step "PUSH FAILED"; exit 7; }
[ "$NOMERGE" = "--no-merge" ] && { step "pushed (not merged)"; exit 0; }
# Wait for the PR's CI (unit tests, build and the full e2e suite) before merging.
HEAD_SHA=$(git rev-parse HEAD)
for i in $(seq 1 90); do
  sleep 20
  RUNS=$(gh api "repos/$REPO/commits/$HEAD_SHA/check-runs" --jq '[.check_runs[] | select(.name=="check")] | if length==0 then "none" else (.[0].status + ":" + (.[0].conclusion // "")) end')
  case "$RUNS" in
    completed:success) step "CI passed"; break ;;
    completed:*) step "CI FAILED ($RUNS): see the PR's checks"; exit 8 ;;
  esac
  [ "$i" = 90 ] && { step "CI TIMEOUT"; exit 9; }
done
SHA=$(gh api -X PUT "repos/$REPO/pulls/$PR/merge" -f merge_method=squash --jq '.sha[0:7]') || { step "MERGE REFUSED"; exit 5; }
step "merged $SHA"
until [ "$(gh api "repos/$REPO/actions/runs?per_page=1&branch=main" --jq ".workflow_runs[0] | select(.head_sha|startswith(\"$SHA\")) | .status")" = completed ]; do sleep 10; done
step "deploy: $(gh api "repos/$REPO/actions/runs?per_page=1&branch=main" --jq '.workflow_runs[0].conclusion')"
