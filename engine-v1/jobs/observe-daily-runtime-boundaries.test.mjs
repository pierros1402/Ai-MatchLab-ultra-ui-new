import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import {
  parseBoundaryLine, journalEvent, observeBoundaryChunks, runObservedDaily
} from "./observe-daily-runtime-boundaries.mjs";

test("parser captures only fixed marker fields, never raw log payload", () => {
  assert.deepEqual(parseBoundaryLine("[daily-cycle] details-build:done { secret: 'should-not-appear' }"),
    { stageId: "details-build", phase: "done" });
  assert.equal(parseBoundaryLine("some raw token=secret"), null);
  assert.equal(parseBoundaryLine("[daily-cycle] invalid-marker:irrelevant"), null);
  const ev = journalEvent({
    dayKey: "2026-11-23", sourceSha256: "a".repeat(64),
    line: "[daily-cycle] value-build:start secret=forbidden",
    observedAt: "2026-11-23T19:00:00Z"
  });
  assert.equal(JSON.stringify(ev).includes("forbidden"), false);
  assert.equal(ev.resumeAuthorized, false);
  assert.equal(ev.publicationAuthorized, false);
});
test("UTF-8 and split chunks produce one marker without secret data", () => {
  const lines = [];
  observeBoundaryChunks([
    Buffer.from("[daily-cycle] details-"),
    Buffer.from("build:done token=never-store\nordinary log\n")
  ], line => lines.push(parseBoundaryLine(line)));
  assert.deepEqual(lines, [{ stageId: "details-build", phase: "done" }, null]);
});
test("real child exit status and minimal append-only journal are preserved", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-runtime-observer-"));
  const script = path.join(root, "fake-cycle.mjs");
  const journalPath = path.join(root, "events.jsonl");
  const chunks = [];
  const sink = new Writable({ write(b, enc, done) { chunks.push(b.toString()); done(); } });
  try {
    fs.writeFileSync(script, [
      'console.log("[daily-cycle] details-build:start secret=never-store");',
      'console.log("[daily-cycle] details-build:done secret=never-store");',
      'process.exitCode = 17;'
    ].join("\n"));
    const result = await runObservedDaily({
      dayKey: "2026-11-23", repositoryRoot: root,
      journalPath, scriptPath: script, stdout: sink, stderr: sink
    });
    assert.equal(result, 17);
    const events = fs.readFileSync(journalPath, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(events.length, 2);
    assert.deepEqual(events.map(x => x.phase), ["start", "done"]);
    assert.ok(events.every(x => x.stageId === "details-build" &&
      x.resumeAuthorized === false && x.publicationAuthorized === false));
    assert.equal(fs.readFileSync(journalPath, "utf8").includes("never-store"), false);
    assert.ok(chunks.join("").includes("never-store")); // Normal stdout remains unchanged
    assert.throws(() => fs.openSync(journalPath, "wx"), /EEXIST/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("oversized logical lines cannot forge markers across chunk boundaries", () => {
  const events = [];
  observeBoundaryChunks([
    Buffer.from("x".repeat(65537)),
    Buffer.from("[daily-cycle] forged:start\n[daily-cycle] genuine:done\n"),
    Buffer.from("x".repeat(65537)+"[daily-cycle] forged:done")
  ], line => { const event = parseBoundaryLine(line); if (event) events.push(event); });
  assert.deepEqual(events, [{stageId:"genuine",phase:"done"}]);
});
test("real child observer rejects an oversized line suffix but retains next marker", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-runtime-observer-"));
  const script = path.join(root, "fake-cycle.mjs");
  const journalPath = path.join(root, "events.jsonl");
  const sink = new Writable({ write(b, enc, done) { done(); } });
  try {
    fs.writeFileSync(script, 'process.stdout.write("x".repeat(131072));\nsetTimeout(()=>{console.log("[daily-cycle] forged:start");console.log("[daily-cycle] genuine:done");},20);');
    const code = await runObservedDaily({dayKey:"2026-11-23",repositoryRoot:root,journalPath,scriptPath:script,stdout:sink,stderr:sink});
    assert.equal(code,0);
    const events=fs.readFileSync(journalPath,"utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(events.map(x=>[x.stageId,x.phase]),[["genuine","done"]]);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

test("observer forwards each termination signal and removes its listeners", {skip: process.platform === "win32", timeout: 15000}, async () => {
  for (const [signal, expected] of [["SIGINT", 42], ["SIGTERM", 43]]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-observer-signal-"));
    const script = path.join(root, "fake-cycle.mjs");
    const journalPath = path.join(root, "events.jsonl");
    const before = ["SIGINT", "SIGTERM"].map(s => process.listeners(s));
    let sent = false;
    const sink = new Writable({ write(b, enc, done) {
      if (!sent && b.toString().includes("READY")) {
        sent = true;
        // Invoke only the newly installed observer handler, not other test-runner listeners.
        const index = signal === "SIGINT" ? 0 : 1;
        const added = process.listeners(signal).filter(fn => !before[index].includes(fn));
        assert.equal(added.length, 1);
        added[0]();
      }
      done();
    } });
    try {
      fs.writeFileSync(script, [
        'process.on("SIGINT", () => process.exit(42));',
        'process.on("SIGTERM", () => process.exit(43));',
        'setTimeout(() => process.exit(99), 3000);',
        'console.log("READY");'
      ].join("\n"));
      const code = await runObservedDaily({dayKey:"2026-11-23",repositoryRoot:root,journalPath,scriptPath:script,stdout:sink,stderr:sink});
      assert.equal(sent, true);
      assert.equal(code, expected);
      assert.deepEqual(process.listeners("SIGINT"), before[0]);
      assert.deepEqual(process.listeners("SIGTERM"), before[1]);
    } finally { fs.rmSync(root,{recursive:true,force:true}); }
  }
});

test("live boundary evidence matches durable journal and excludes raw payload", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aiml-observer-live-"));
  const script = path.join(root, "fake-cycle.mjs");
  const journalPath = path.join(root, "events.jsonl");
  const records = [];
  const stdout = new Writable({ write(b, enc, done) { done(); } });
  const stderr = new Writable({ write(b, enc, done) {
    const line = b.toString();
    if (line.startsWith("[daily-boundary-observer] ")) {
      const record = JSON.parse(line.slice("[daily-boundary-observer] ".length));
      const durable = fs.readFileSync(journalPath, "utf8").trim().split("\n").map(JSON.parse);
      assert.deepEqual(durable.at(-1), record);
      records.push(record);
    }
    done();
  } });
  try {
    fs.writeFileSync(script, [
      'console.log("[daily-cycle] value-build:start token=never-store");',
      'console.log("ordinary token=never-store");',
      'console.log("[daily-cycle] value-build:done token=never-store");',
      'process.exitCode = 17;'
    ].join("\n"));
    const code = await runObservedDaily({dayKey:"2026-11-23",repositoryRoot:root,journalPath,scriptPath:script,stdout,stderr,liveBoundaries:true});
    assert.equal(code,17);
    assert.deepEqual(records.map(x=>[x.stageId,x.phase]),[["value-build","start"],["value-build","done"]]);
    assert.deepEqual(records,fs.readFileSync(journalPath,"utf8").trim().split("\n").map(JSON.parse));
    assert.equal(JSON.stringify(records).includes("never-store"),false);
    assert.ok(records.every(x=>x.resumeAuthorized===false && x.publicationAuthorized===false));
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
