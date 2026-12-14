#!/usr/bin/env bash
set -euo pipefail
DAY_KEY="${1:?day required}"
REF="${2:?immutable source required}"
[[ "$DAY_KEY" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]
[[ "$REF" =~ ^[a-f0-9]{40}$ ]]
# Reconcile only the exact immutable day release. A public manifest match alone
# is insufficient: require the generation's source ref as well.
verify_existing_publication() {
  local manifest latest snapshot health expected_hash
  manifest="$(git show "$REF:data/deploy-snapshots/$DAY_KEY/manifest.json")" || return 1
  latest="$(git show "$REF:data/deploy-snapshots/latest.json")" || return 1
  expected_hash="$(printf '%s' "$manifest" | node -e '
    let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
      const m=JSON.parse(s);if(m.ok!==true||m.date!==process.argv[1]||!/^[a-f0-9]{64}$/.test(m.hash))process.exit(1);process.stdout.write(m.hash)
    })' "$DAY_KEY")" || return 1
  local base="${ENGINE_BASE:-https://ai-matchlab-engine.onrender.com}"
  health="$(curl -fsS --connect-timeout 10 --max-time 30 "${base%/}/health")" || return 1
  snapshot="$(curl -fsS --connect-timeout 10 --max-time 30 "${base%/}/deploy-snapshot?date=$DAY_KEY")" || return 1
  printf '%s' "$health" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{if(JSON.parse(s).ok!==true)process.exit(1)})' || return 1
  printf '%s' "$snapshot" | node -e '
    let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
      const p=JSON.parse(s);const [d,r,h]=process.argv.slice(1);
      if(p.ok!==true||p.date!==d||p.manifest?.hash!==h||p.runtimeGeneration?.ref!==r||typeof p.runtimeGeneration?.generation!=="string"||!p.runtimeGeneration.generation)process.exit(1)
    })' "$DAY_KEY" "$REF" "$expected_hash" || return 1
  local active_day
  active_day="$(printf '%s' "$latest" | node -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{const p=JSON.parse(s);if(p.ok!==true||!/^\d{4}-\d{2}-\d{2}$/.test(p.date))process.exit(1);process.stdout.write(p.date)})')" || return 1
  if [[ "$active_day" == "$DAY_KEY" ]]; then
    curl -fsS --connect-timeout 10 --max-time 30 "${base%/}/deploy-snapshot/latest" | node -e '
      let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{
        const p=JSON.parse(s);const [d,r,h]=process.argv.slice(1);
        if(p.ok!==true||p.date!==d||p.hash!==h||p.runtimeGeneration?.ref!==r||p.runtimeGeneration?.day!==d)process.exit(1)
      })' "$DAY_KEY" "$REF" "$expected_hash" || return 1
  elif [[ "$active_day" < "$DAY_KEY" ]]; then
    return 1
  fi
}
# Read-only completion gate: never issue a POST on this path.
if [[ "${3:-}" == "--verify-only" ]]; then
  test "$(git rev-parse HEAD)" = "$REF"
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$REF"
  verify_existing_publication
  exit $?
fi
test "$#" -eq 2
# Retry only the existing verified synchronization protocol, never the repair.
# Each invocation is bounded by the underlying sync client and job timeout.
for attempt in 1 2; do
  test "$(git rev-parse HEAD)" = "$REF"
  test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$REF"
  if verify_existing_publication; then
    echo "BOUNDED_PUBLICATION_ALREADY_VERIFIED=true"
    exit 0
  fi
  echo "BOUNDED_PUBLICATION_ATTEMPT=$attempt"
  if bash tools/sync-public-snapshot.sh "$DAY_KEY" "$REF"; then
    echo "BOUNDED_PUBLICATION_VERIFIED=true"
    exit 0
  fi
  if [ "$attempt" = 1 ]; then sleep 10; fi
done
echo "BOUNDED_PUBLICATION_VERIFIED=false" >&2
exit 1
