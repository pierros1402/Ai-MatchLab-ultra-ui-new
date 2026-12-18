#!/usr/bin/env bash
# Push local commits, surviving non-fast-forward races against other workflows.
#
# Tracked dirty files are handled by rebase.autoStash. Generated untracked files
# are backed up outside the worktree before rebase, then restored only when the
# rebased tree does not already contain an equal path.
#
# Safety rule:
#   - every differing untracked collision remains fail-closed by default;
#   - ONLY the two explicitly derived/non-canonical day-cache files
#       data/deploy-snapshots/YYYY-MM-DD/odds.json
#       data/deploy-snapshots/YYYY-MM-DD/fixtures-all.json
#     may accept the already-published remote version after a rebase.
#
# This narrow remote-wins exception prevents a concurrent odds/cache writer from
# aborting a long Daily truth checkpoint. It never applies to canonical fixtures,
# history, final results, Value Plan A, details, manifests, latest.json, or any
# other source-of-truth/publication artifact.
set -euo pipefail

BRANCH="${GITHUB_REF_NAME:-main}"
ATTEMPTS="${PUSH_RETRY_ATTEMPTS:-5}"
BACKUP_ROOT=""
UNTRACKED_LIST=""

# Exact derived-cache paths only. Callers may override this with a stricter
# expression (including an empty value to disable the exception).
if [[ -v PUSH_RETRY_REMOTE_WINS_UNTRACKED_REGEX ]]; then
  REMOTE_WINS_UNTRACKED_REGEX="${PUSH_RETRY_REMOTE_WINS_UNTRACKED_REGEX}"
else
  REMOTE_WINS_UNTRACKED_REGEX='^data/deploy-snapshots/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/(odds\.json|fixtures-all\.json)$'
fi

cleanup_backup() {
  if [[ -n "${BACKUP_ROOT}" && -d "${BACKUP_ROOT}" ]]; then
    rm -rf "${BACKUP_ROOT}"
  fi
}

trap cleanup_backup EXIT

backup_untracked() {
  local count

  BACKUP_ROOT="$(mktemp -d "${RUNNER_TEMP:-/tmp}/aiml-push-retry-untracked.XXXXXX")"
  UNTRACKED_LIST="${BACKUP_ROOT}/paths.zlist"

  git ls-files --others --exclude-standard -z > "${UNTRACKED_LIST}"
  count="$(python3 - "${UNTRACKED_LIST}" <<'PY'
import pathlib, sys
raw = pathlib.Path(sys.argv[1]).read_bytes()
print(sum(1 for item in raw.split(b"\0") if item))
PY
)"

  echo "push-retry untracked backup count=${count} root=${BACKUP_ROOT}"

  if [[ "${count}" == "0" ]]; then
    return 0
  fi

  mkdir -p "${BACKUP_ROOT}/files"

  python3 - "${UNTRACKED_LIST}" "${BACKUP_ROOT}/files" <<'PY'
import os
import pathlib
import shutil
import sys

list_path = pathlib.Path(sys.argv[1])
backup_root = pathlib.Path(sys.argv[2])

for raw in list_path.read_bytes().split(b"\0"):
    if not raw:
        continue
    rel = os.fsdecode(raw)
    source = pathlib.Path(rel)
    destination = backup_root / rel
    destination.parent.mkdir(parents=True, exist_ok=True)
    if source.is_symlink():
        destination.symlink_to(os.readlink(source))
    elif source.is_dir():
        shutil.copytree(source, destination, symlinks=True, dirs_exist_ok=True)
    else:
        shutil.copy2(source, destination)

# Remove only paths proven untracked by git. Process deepest paths first so
# nested files disappear before their now-empty parent directories.
paths = [os.fsdecode(raw) for raw in list_path.read_bytes().split(b"\0") if raw]
for rel in sorted(paths, key=lambda value: (value.count(os.sep), len(value)), reverse=True):
    source = pathlib.Path(rel)
    if source.is_symlink() or source.is_file():
        source.unlink(missing_ok=True)
    elif source.is_dir():
        shutil.rmtree(source)
PY
}

restore_untracked() {
  local conflict_root="${GITHUB_WORKSPACE:-$PWD}/.git/aiml-push-retry-untracked-conflicts/$(date -u +%Y%m%dT%H%M%SZ)"

  if [[ -z "${UNTRACKED_LIST}" || ! -s "${UNTRACKED_LIST}" ]]; then
    return 0
  fi

  python3 - "${UNTRACKED_LIST}" "${BACKUP_ROOT}/files" "${conflict_root}" "${REMOTE_WINS_UNTRACKED_REGEX}" <<'PY'
import filecmp
import os
import pathlib
import re
import shutil
import sys

list_path = pathlib.Path(sys.argv[1])
backup_root = pathlib.Path(sys.argv[2])
conflict_root = pathlib.Path(sys.argv[3])
remote_wins_regex = sys.argv[4]
remote_wins_pattern = re.compile(remote_wins_regex) if remote_wins_regex else None

conflicts = []
remote_wins = []
restored = 0
identical = 0

def equal(a: pathlib.Path, b: pathlib.Path) -> bool:
    if a.is_symlink() or b.is_symlink():
        return a.is_symlink() and b.is_symlink() and os.readlink(a) == os.readlink(b)
    if a.is_dir() or b.is_dir():
        return a.is_dir() and b.is_dir() and filecmp.dircmp(a, b).diff_files == []
    return filecmp.cmp(a, b, shallow=False)

for raw in list_path.read_bytes().split(b"\0"):
    if not raw:
        continue
    rel = os.fsdecode(raw)
    saved = backup_root / rel
    target = pathlib.Path(rel)

    if not target.exists() and not target.is_symlink():
        target.parent.mkdir(parents=True, exist_ok=True)
        if saved.is_symlink():
            target.symlink_to(os.readlink(saved))
        elif saved.is_dir():
            shutil.copytree(saved, target, symlinks=True)
        else:
            shutil.copy2(saved, target)
        restored += 1
        continue

    if equal(saved, target):
        identical += 1
        continue

    # Remote-wins is intentionally restricted to explicitly allow-listed,
    # derived deploy-cache paths. Keep the remote tracked copy produced by the
    # successful rebase and discard the runner's stale/untracked copy.
    if remote_wins_pattern and remote_wins_pattern.fullmatch(rel):
        remote_wins.append(rel)
        continue

    preserved = conflict_root / rel
    preserved.parent.mkdir(parents=True, exist_ok=True)
    if saved.is_symlink():
        preserved.symlink_to(os.readlink(saved))
    elif saved.is_dir():
        shutil.copytree(saved, preserved, symlinks=True, dirs_exist_ok=True)
    else:
        shutil.copy2(saved, preserved)
    conflicts.append(rel)

print(
    "push-retry untracked "
    f"restored={restored} "
    f"identical_after_rebase={identical} "
    f"remote_wins={len(remote_wins)} "
    f"conflicts={len(conflicts)}"
)
for rel in remote_wins:
    print(f"REMOTE_WINS_UNTRACKED={rel}")

if conflicts:
    print(f"ERROR: differing untracked files preserved under {conflict_root}")
    for rel in conflicts:
        print(f"UNTRACKED_RESTORE_CONFLICT={rel}")
    raise SystemExit(1)
PY
}

# A private occurrence proof is not a production authorization. Reject both
# tracked and stray local activation material before any ordinary release push,
# including retries after remote updates. Never silently remove or merge it.
guard_private_occurrence_material() {
  local p committed indexed
  for p in data/fixture-occurrence-admission-lease.json \
           data/fixture-occurrence-supersessions.json \
           data/fixture-occurrence-supersessions.json.private-activation-tmp; do
    committed="$(git ls-tree HEAD -- "$p")" || return 1
    indexed="$(git ls-files -- "$p")" || return 1
    if [[ -n "$committed" || -n "$indexed" || -e "$p" || -L "$p" ]]; then
      echo "ERROR: OCCURRENCE_PRIVATE_MATERIAL_PUBLICATION_HOLD path=$p" >&2
      return 1
    fi
  done
}

# Read-only entry points for direct pushes and immutable release promotion.
# A missing or ambiguous Git object is never evidence of a clean release.
guard_private_occurrence_ref() {
  local ref="$1" resolved p committed
  if ! [[ "$ref" =~ ^[0-9a-f]{40}$ ]]; then
    echo "ERROR: OCCURRENCE_PUBLICATION_IMMUTABLE_REF_REQUIRED" >&2
    return 1
  fi
  resolved="$(GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1 git rev-parse --verify "${ref}^{commit}")" || return 1
  [[ "$resolved" == "$ref" ]] || return 1
  for p in data/fixture-occurrence-admission-lease.json \
           data/fixture-occurrence-supersessions.json \
           data/fixture-occurrence-supersessions.json.private-activation-tmp; do
    committed="$(GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1 git ls-tree "$ref" -- "$p")" || return 1
    if [[ -n "$committed" ]]; then
      echo "ERROR: OCCURRENCE_PRIVATE_MATERIAL_PUBLICATION_HOLD path=$p ref=$ref" >&2
      return 1
    fi
  done
}

case "${1:-}" in
  --guard-only)
    [[ "$#" == 1 ]] || exit 2
    guard_private_occurrence_material
    exit 0
    ;;
  --guard-ref)
    [[ "$#" == 2 ]] || exit 2
    guard_private_occurrence_ref "$2"
    exit 0
    ;;
  "")
    [[ "$#" == 0 ]] || exit 2
    ;;
  *)
    echo "ERROR: unsupported push helper argument" >&2
    exit 2
    ;;
esac

for i in $(seq 1 "${ATTEMPTS}"); do
  guard_private_occurrence_material
  if git push origin "HEAD:${BRANCH}"; then
    exit 0
  fi

  # Plan C settlement and shadow artifacts are an atomic derived data family.
  # A textual rebase can merge incompatible snapshots and leave accounting
  # from one generation with terminal records from another. Never rebase them.
  if git diff-tree --no-commit-id --name-only -r HEAD | grep -Eq '^data/plan-c-shadow/'; then
    # No generic rebase of Plan C truth/prediction data. The opt-in exception
    # accepts ONLY concurrent, explicitly named read-only audit code; no other
    # production file may change remotely. Revalidate release after replay.
    if [[ "${PUSH_RETRY_PLAN_C_AUDIT_ONLY:-0}" != "1" || -z "${DAY_KEY:-}" ]]; then
      echo "ERROR: plan_c_snapshot_rebase_forbidden_after_push_rejection"
      exit 1
    fi
    git fetch --no-tags origin "${BRANCH}"
    REMOTE_REF="refs/remotes/origin/${BRANCH}"
    MERGE_BASE="$(git merge-base HEAD "${REMOTE_REF}")"
    if ! git merge-base --is-ancestor "${MERGE_BASE}" HEAD ||
       ! git merge-base --is-ancestor "${MERGE_BASE}" "${REMOTE_REF}"; then
      echo "ERROR: plan_c_remote_ancestry_invalid"
      exit 1
    fi
    if ! git diff --name-only -z "${MERGE_BASE}" "${REMOTE_REF}" |
         node tools/plan-c-audit-only-push-admission.mjs; then
      echo "ERROR: plan_c_remote_diff_not_audit_only"
      exit 1
    fi
    backup_untracked
    if ! git -c rebase.autoStash=true rebase "${REMOTE_REF}"; then
      git rebase --abort || true
      restore_untracked || true
      echo "ERROR: plan_c_audit_only_rebase_failed"
      exit 1
    fi
    restore_untracked
    cleanup_backup
    BACKUP_ROOT=""
    UNTRACKED_LIST=""
    # All gates must still pass on the rebased tree; the prior approval is
    # not portable to a new Git commit. Never publish on partial success.
    node ./engine-v1/jobs/run-snapshot-invariant-check.js "${DAY_KEY}" --gate
    node ./engine-v1/jobs/verify-details-value-mirror-day.js --date="${DAY_KEY}" --gate
    node ./engine-v1/jobs/check-publication-ft.mjs --day="${DAY_KEY}" --root="$PWD"
    node ./engine-v1/jobs/verify-daily-publish-contract.js --date="${DAY_KEY}" --prepublish --gate
    node ./engine-v1/jobs/verify-daily-publish-contract.js --date="${DAY_KEY}" --gate
    echo "PLAN_C_AUDIT_ONLY_REBASE_REVALIDATED=true"
    # Even on the last configured attempt, submit the validated commit once.
    guard_private_occurrence_material
    if git push origin "HEAD:${BRANCH}"; then
      exit 0
    fi
    echo "Plan C audit-only safe push raced again; next attempt must re-admit remote changes."
    continue
  fi

  echo "git push rejected (attempt ${i}/${ATTEMPTS}) — rebasing onto latest origin/${BRANCH}"

  backup_untracked

  if git -c rebase.autoStash=true pull --rebase -X theirs origin "${BRANCH}"; then
    restore_untracked
    cleanup_backup
    BACKUP_ROOT=""
    UNTRACKED_LIST=""
    guard_private_occurrence_material
  else
    git rebase --abort || true
    restore_untracked || true
    echo "rebase failed; retrying after backoff"
  fi

  sleep $((5 * i))
done

echo "ERROR: git push still rejected after ${ATTEMPTS} attempts"
exit 1

