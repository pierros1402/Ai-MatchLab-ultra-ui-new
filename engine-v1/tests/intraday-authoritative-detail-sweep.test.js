import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  applyMutableStatusFields,
  authoritativePreKickoffNonPlayedRows
} from "../jobs/run-intraday-snapshot-refresh.js";

test("authoritative selector keeps only pre-kickoff non-played rows", () => {
  const rows = [
    {
      canonicalId: "postponed",
      status: "SPECIAL",
      rawStatus: "STATUS_POSTPONED",
      minute: 0,
      scoreHome: 0,
      scoreAway: 0
    },
    {
      canonicalId: "cancelled",
      status: "SPECIAL",
      rawStatus: "STATUS_CANCELLED",
      minute: "0'",
      scoreHome: 0,
      scoreAway: 0
    },
    {
      canonicalId: "scheduled",
      status: "PRE",
      rawStatus: "STATUS_SCHEDULED",
      scoreHome: 0,
      scoreAway: 0
    },
    {
      canonicalId: "final",
      status: "FT",
      rawStatus: "STATUS_FINAL",
      minute: "FT",
      scoreHome: 0,
      scoreAway: 0
    },
    {
      canonicalId: "interrupted",
      status: "SPECIAL",
      rawStatus: "STATUS_INTERRUPTED",
      minute: "64'",
      scoreHome: 2,
      scoreAway: 1
    },
    {
      canonicalId: "delayed",
      status: "SPECIAL",
      rawStatus: "STATUS_DELAYED",
      minute: null,
      scoreHome: null,
      scoreAway: null
    },
    {
      canonicalId: "void",
      status: "SPECIAL",
      rawStatus: "STATUS_VOID",
      minute: "FT",
      scoreHome: 2,
      scoreAway: 1
    },
    {
      canonicalId: "conflict",
      status: "FT",
      rawStatus: "STATUS_POSTPONED",
      statusType: "STATUS_FINAL",
      minute: "FT",
      scoreHome: 1,
      scoreAway: 0
    }
  ];

  const selected =
    authoritativePreKickoffNonPlayedRows(rows);

  assert.deepEqual(
    selected.map(row => row.canonicalId),
    ["postponed", "cancelled"]
  );

  for (const row of selected) {
    assert.equal(row.scoreHome, null);
    assert.equal(row.scoreAway, null);
    assert.equal(row.minute, null);
    assert.equal(row.isDisplayFinal, false);
  }

  assert.equal(rows[0].scoreHome, 0);
  assert.equal(rows[1].scoreAway, 0);
});

test("authoritative postponed state clears stale detail scores", () => {
  const basic = {
    status: "SPECIAL",
    rawStatus: "STATUS_POSTPONED",
    statusType: null,
    minute: null,
    scoreHome: 0,
    scoreAway: 0
  };

  const [canonical] =
    authoritativePreKickoffNonPlayedRows([
      {
        status: "SPECIAL",
        rawStatus: "STATUS_POSTPONED",
        statusType: null,
        minute: null,
        scoreHome: 0,
        scoreAway: 0
      }
    ]);

  const changed = applyMutableStatusFields(
    basic,
    canonical
  );

  assert.equal(changed, true);

  assert.deepEqual(basic, {
    status: "SPECIAL",
    rawStatus: "STATUS_POSTPONED",
    statusType: null,
    minute: null,
    scoreHome: null,
    scoreAway: null
  });
});

test("ordinary live patch still preserves real zero-zero final scores", () => {
  const basic = {
    status: "PRE",
    rawStatus: "STATUS_SCHEDULED",
    statusType: "PRE",
    minute: null,
    scoreHome: null,
    scoreAway: null
  };

  const changed = applyMutableStatusFields(
    basic,
    {
      status: "FT",
      rawStatus: "STATUS_FINAL",
      statusType: "FT",
      minute: 90,
      scoreHome: 0,
      scoreAway: 0
    }
  );

  assert.equal(changed, true);
  assert.equal(basic.status, "FT");
  assert.equal(basic.minute, 90);
  assert.equal(basic.scoreHome, 0);
  assert.equal(basic.scoreAway, 0);
});

test("intraday applies the publishable fixture detail sweep before export", () => {
  const source = fs.readFileSync(
    new URL(
      "../jobs/run-intraday-snapshot-refresh.js",
      import.meta.url
    ),
    "utf8"
  ).replace(/\r\n/g, "\n");

  const reconciliationIndex = source.indexOf(
    "rebuild-reconciled-fixtures:done"
  );

  const publishableRowsIndex = source.indexOf(
    "const publishableStatusRows ="
  );

  const fixtureProjectionIndex = source.indexOf(
    "fixturesForSnapshotDay("
  );

  const lockedRowsIndex = source.indexOf(
    "const lockedPublishableStatusRows ="
  );

  const patchIndex = source.indexOf(
    "patchDetailsBasic(\n      safeDayKey,\n      lockedPublishableStatusRows"
  );

  const logIndex = source.indexOf(
    "patch-details-basic-publishable-fixtures:done"
  );

  const exportIndex = source.indexOf(
    "export-snapshot:start"
  );

  assert.ok(reconciliationIndex >= 0);
  assert.ok(publishableRowsIndex > reconciliationIndex);
  assert.ok(fixtureProjectionIndex >= 0);
  assert.ok(fixtureProjectionIndex >= publishableRowsIndex);
  assert.ok(lockedRowsIndex > publishableRowsIndex);
  assert.ok(patchIndex > lockedRowsIndex);
  assert.ok(logIndex > patchIndex);
  assert.ok(exportIndex > logIndex);

  assert.match(
    source,
    /fixturesForSnapshotDay\(\s*safeDayKey\s*\)\.fixtures/
  );

  assert.match(
    source,
    /patchDetailsBasic\(\s*safeDayKey,\s*lockedPublishableStatusRows/
  );

  assert.doesNotMatch(
    source,
    /patchDetailsBasic\(\s*safeDayKey,\s*canonicalStatusRows/
  );

  assert.doesNotMatch(
    source,
    /patchDetailsBasic\(\s*safeDayKey,\s*authoritativeNonPlayedRows/
  );
});
test("intraday detail patch synchronizes basic state and signature before export", () => {
  const source = fs.readFileSync(
    new URL(
      "../jobs/run-intraday-snapshot-refresh.js",
      import.meta.url
    ),
    "utf8"
  ).replace(/\r\n/g, "\n");

  assert.match(
    source,
    /synchronizeDetailStatusState\(\s*detail,\s*row\s*\)/
  );

  assert.doesNotMatch(
    source,
    /detail\.basic\.lastStatusPatchedAt\s*=\s*new Date\(\)\.toISOString\(\)/
  );

  const patchIndex = source.indexOf("synchronizeDetailStatusState(");
  const exportIndex = source.indexOf("export-snapshot:start");
  assert.ok(patchIndex >= 0);
  assert.ok(exportIndex > patchIndex);
});


test("intraday full export requires absent publication or guarded current-day detail-ready expansion", () => {
  const source = fs.readFileSync(
    new URL("../jobs/run-intraday-snapshot-refresh.js", import.meta.url),
    "utf8"
  );
  assert.match(source, /canBootstrapIntradayPublication\(previousSnapshot, publicationLock\)/);
  assert.match(source, /if \(!publicationLock\.ok && !bootstrapPublication\)/);
  assert.match(source, /const expandPublication = shouldExpandIntradayPublication\(\{\s*dayKey: safeDayKey, todayDayKey: athensDayKey\(\), publicationLock\s*\}\)/);
  assert.match(source, /const fullPublication = bootstrapPublication \|\| expandPublication/);
  assert.ok(source.indexOf("if (!publicationLock.ok && !bootstrapPublication)") < source.indexOf("const expandPublication ="));
  assert.equal([...source.matchAll(/fullPublication \? "full_current_universe" : "intraday_status_only"/g)].length, 2);
  assert.equal([...source.matchAll(/buildMissingDetails: fullPublication/g)].length, 2);
  assert.match(source, /failOnMissingDetails: true/);
  assert.equal([...source.matchAll(/fullPublication \? undefined : publicationLock\.allowedFixtureIds/g)].length, 2);
  assert.equal([...source.matchAll(/preserveValue: true/g)].length, 2);
});
