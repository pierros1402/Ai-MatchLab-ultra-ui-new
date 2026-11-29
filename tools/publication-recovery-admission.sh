# All unattended dispatch paths use identical admission. Query complete
# inventories; truncation is an explicit HOLD, never a partial allow.
recovery_decision() {
  local target="$1"
  local start_day start_epoch since
  start_day="$(TZ=Europe/Athens date -d "$target -1 day" +%F)"
  start_epoch="$(TZ=Europe/Athens date -d "$start_day 00:00:00" +%s)"
  since="$(date -u -d "@$start_epoch" +%Y-%m-%dT%H:%M:%SZ)"
  local api="https://api.github.com/repos/${GITHUB_REPOSITORY}/actions"
  local dir="$RUNNER_TEMP/publication-admission"
  mkdir -p "$dir"
  local state
  for state in queued in_progress requested waiting pending; do
    curl -fsSL --get -H "Authorization: Bearer ${GITHUB_TOKEN}" \
      -H "Accept: application/vnd.github+json" \
      --data-urlencode "branch=main" --data-urlencode "status=$state" \
      --data-urlencode "per_page=100" "$api/runs" -o "$dir/$state.json" || return 1
  done
  curl -fsSL --get -H "Authorization: Bearer ${GITHUB_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    --data-urlencode "branch=main" --data-urlencode "created=>=$since" \
    --data-urlencode "per_page=100" \
    "$api/workflows/daily-deploy-snapshot.yml/runs" -o "$dir/daily.json" || return 1
  node --input-type=module -e '
    import fs from "node:fs";
    import {completeInventory,recoveryAdmission} from "./engine-v1/core/publication-recovery-admission.mjs";
    const [dir,target,start,own]=process.argv.slice(1);
    const read=name=>completeInventory(JSON.parse(fs.readFileSync(dir+"/"+name+".json","utf8")));
    const runs=read("daily");
    // All active non-PR main workflows are treated as potential writers.
    // Exclude only the current watchdog and other runs of its serialized workflow.
    const writers=[...new Map(["queued","in_progress","requested","waiting","pending"].flatMap(read)
      .filter(r=>r.event!=="pull_request" && r.path!==".github/workflows/publication-watchdog.yml" && String(r.id)!==own)
      .map(r=>[r.id,r])).values()];
    process.stdout.write(recoveryAdmission({runs,writers,now:Date.now(),dayStart:Number(start)*1000,targetDay:target}));
  ' "$dir" "$target" "$start_epoch" "$GITHUB_RUN_ID"
}
