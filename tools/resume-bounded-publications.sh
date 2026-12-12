#!/usr/bin/env bash
set -euo pipefail
# Caller must hold the shared data-writer concurrency slot.
# A failure on one day is retained and does not prevent independent days.
test "${GITHUB_REF:-}" = refs/heads/main
test -z "$(git status --porcelain --untracked-files=all)"
git fetch --no-tags origin refs/heads/main
git checkout --detach FETCH_HEAD
inventory="$(node tools/bounded-publication-intent.mjs list)"
failed=0
while IFS= read -r day; do
  [[ -n "$day" ]] || continue
  ref="$(git rev-parse HEAD)"
  if ! node tools/bounded-publication-intent.mjs inspect "$day"; then failed=1; continue; fi
  # The existing publication protocol is bounded and reconciles prior success.
  if ! bash tools/retry-bounded-value-publication.sh "$day" "$ref"; then failed=1; continue; fi
  if ! node tools/bounded-publication-intent.mjs complete "$day"; then
    # Never discard an uncertain staged receipt or continue on a dirty tree.
    test -z "$(git status --porcelain --untracked-files=all)" || exit 1
    failed=1
    continue
  fi
  expected="data/bounded-publication-intents/$day.json"
  test "$(git diff --cached --name-only)" = "$expected"
  test -z "$(git diff --name-only)"
  git commit -m "Confirm bounded snapshot publication for $day"
  # Normal fast-forward only. A competing writer leaves remote intent pending.
  # Resolve a lost Git push acknowledgement by reading the actual remote.
  # Never force-push or overwrite a competing writer.
  closed="$(git rev-parse HEAD)"
  if ! git push origin HEAD:refs/heads/main; then
    echo "PUBLICATION_RECEIPT_PUSH_UNCERTAIN=$day" >&2
  fi
  git fetch --no-tags origin refs/heads/main
  remote="$(git rev-parse FETCH_HEAD)"
  if ! git merge-base --is-ancestor "$closed" "$remote"; then
    echo "PUBLICATION_RECEIPT_NOT_CONFIRMED=$day" >&2
    exit 1
  fi
  # The exact receipt must survive any subsequent remote advancement.
  test "$(git rev-parse "$closed:$expected")" = "$(git rev-parse "$remote:$expected")"
  # Do not keep processing a stale inventory after another writer advanced.
  if [[ "$remote" != "$closed" ]]; then
    echo "PUBLICATION_RECEIPT_CONFIRMED_REMOTE_ADVANCED=$day"
    exit "$failed"
  fi
done <<< "$inventory"
exit "$failed"
