#!/usr/bin/env bash
set -euo pipefail
DAY_KEY="${1:?day required}"
REF="${2:?immutable source required}"
[[ "$DAY_KEY" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]
[[ "$REF" =~ ^[a-f0-9]{40}$ ]]
# Retry only the existing verified synchronization protocol, never the repair.
# Each invocation is bounded by the underlying sync client and job timeout.
for attempt in 1 2; do
  test "$(git rev-parse HEAD)" = "$REF"
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$REF"
  echo "BOUNDED_PUBLICATION_ATTEMPT=$attempt"
  if bash tools/sync-public-snapshot.sh "$DAY_KEY" "$REF"; then
    echo "BOUNDED_PUBLICATION_VERIFIED=true"
    exit 0
  fi
  if [ "$attempt" = 1 ]; then sleep 10; fi
done
echo "BOUNDED_PUBLICATION_VERIFIED=false" >&2
exit 1
