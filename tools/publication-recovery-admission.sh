# Read every page, rejecting count drift, duplicates and API search caps.
# A failed or changing inventory never authorizes recovery.
recovery_inventory() (
  local output="$1" endpoint="$2"
  shift 2
  local tmp page=1 total=-1 count expected
  tmp="$(mktemp -d)" || return 1
  trap 'rm -rf -- "$tmp"' EXIT
  while :; do
    curl -fsSL --get -H "Authorization: Bearer ${GITHUB_TOKEN}" \
      -H "Accept: application/vnd.github+json" \
      --data-urlencode "per_page=100" --data-urlencode "page=$page" \
      "$@" "$endpoint" -o "$tmp/$page.json" || return 1
    count="$(node --input-type=module -e '
      import fs from "node:fs";
      const p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
      if(!Number.isSafeInteger(p.total_count)||p.total_count<0||
         p.total_count>=1000||!Array.isArray(p.workflow_runs))process.exit(1);
      console.log(p.total_count);
    ' "$tmp/$page.json")" || return 1
    if [ "$total" -eq -1 ]; then total="$count"; fi
    [ "$total" -eq "$count" ] || return 1
    expected=$((total - (page - 1) * 100))
    if [ "$expected" -gt 100 ]; then expected=100; fi
    node -e 'const p=require(process.argv[1]);if(p.workflow_runs.length!==Number(process.argv[2]))process.exit(1)' \
      "$tmp/$page.json" "$expected" || return 1
    if [ $((page * 100)) -ge "$total" ]; then break; fi
    page=$((page+1))
  done
  node --input-type=module -e '
    import fs from "node:fs";
    import {completeInventory} from "./engine-v1/core/publication-recovery-admission.mjs";
    const [dir,pages,total,output]=process.argv.slice(1);
    const workflow_runs=[];
    for(let i=1;i<=Number(pages);i++)workflow_runs.push(...JSON.parse(fs.readFileSync(dir+"/"+i+".json","utf8")).workflow_runs);
    const payload={total_count:Number(total),workflow_runs};
    completeInventory(payload);
    fs.writeFileSync(output,JSON.stringify(payload));
  ' "$tmp" "$page" "$total" "$output"
)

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
    recovery_inventory "$dir/$state.json" "$api/runs" \
      --data-urlencode "branch=main" --data-urlencode "status=$state" || return 1
  done
  recovery_inventory "$dir/daily.json" "$api/workflows/daily-deploy-snapshot.yml/runs" \
    --data-urlencode "branch=main" --data-urlencode "created=>=$since" || return 1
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
