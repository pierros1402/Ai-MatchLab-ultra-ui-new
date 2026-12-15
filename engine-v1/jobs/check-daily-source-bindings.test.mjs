import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("consolidated daily source bindings pass before production admission", () => {
  const script = fileURLToPath(new URL("./check-daily-source-bindings.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script], {encoding:"utf8", timeout:60000});
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + "\n" + result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.deepEqual(report.results.map(row => row.name),
    ["static_graph_and_census", "artifact_cache", "current_p0c_producers"]);
  assert.ok(report.results.every(row => row.ok === true));
  for (const key of ["repositoryApplicationAuthorized", "productionAuthorized", "resumeAuthorized", "publicationAuthorized"]) {
    assert.equal(report[key], false);
  }
});
