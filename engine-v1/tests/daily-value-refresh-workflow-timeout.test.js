import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";

const workflow = fs.readFileSync(new URL("../../.github/workflows/daily-deploy-snapshot.yml", import.meta.url), "utf8");
const step = workflow.split("      - name: Refresh value artifacts after final canonical snapshot\n")[1]?.split("      # Immutable Plan A")[0];
assert.ok(step);
const shell = step.split("        run: |\n")[1].split("\n").map(line => line.replace(/^          /,"")).join("\n");
const fakeNode = [
  "#!/bin/bash",
  'job="${1##*/}"',
  'printf "%s\\n" "$job" >> "$TEST_TRACE"',
  'if [ "$job" = build-details-day.js ] && [ "$TEST_MODE" = repair-failure ]; then exit 7; fi',
  'if [ "$job" != refresh-value-artifacts-day.js ]; then exit 0; fi',
  'if [ "$(grep -c "^refresh-value-artifacts-day.js$" "$TEST_TRACE")" -gt 1 ]; then exit 0; fi',
  'case "$TEST_MODE" in',
  'success) exit 0;;',
  'unknown) echo "unrelated failure"; exit 1;;',
  'esac',
  'echo \'{"reason": "snapshot_fixtures_missing_canonical_rows_full_export_required"}\'',
  'case "$TEST_MODE" in',
  'recover|repair-failure) exit 1;;',
  'signal) exit 137;;',
  'timeout) sleep 10; exit 1;;',
  'esac',
  'exit 3'
].join("\n");

const refresh = "refresh-value-artifacts-day.js";
const cases = [
  ["success",0,[refresh]],
  ["recover",0,[refresh,"build-details-day.js","export-deploy-snapshot-day.js",refresh]],
  ["unknown",1,[refresh]],
  ["repair-failure",7,[refresh,"build-details-day.js"]],
  ["signal",137,[refresh]],
  ["timeout",124,[refresh]]
];
for (const [mode,expected,expectedCalls] of cases) {
  test("daily refresh workflow: "+mode, {skip: process.platform !== "linux"}, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),"daily-refresh-"));
    try {
      const trace = path.join(dir,"trace");
      fs.writeFileSync(trace,"");
      fs.writeFileSync(path.join(dir,"node"),fakeNode,{mode:0o755});
      const script = mode === "timeout" ? shell.replaceAll("run_bounded 30m","run_bounded 0.3s").replace("--kill-after=15s","--kill-after=0.1s") : shell;
      const result = spawnSync("bash",["-c",script],{
        encoding:"utf8",timeout:10000,
        env:{...process.env,PATH:dir+":"+process.env.PATH,TEST_MODE:mode,TEST_TRACE:trace,DAY_KEY:"2026-12-12"}
      });
      assert.ifError(result.error);
      assert.equal(result.status,expected,result.stdout+"\n"+result.stderr);
      assert.deepEqual(fs.readFileSync(trace,"utf8").trim().split("\n"),expectedCalls);
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  });
}
