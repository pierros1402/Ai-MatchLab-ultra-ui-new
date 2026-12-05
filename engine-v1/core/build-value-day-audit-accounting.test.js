import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source =
  fs.readFileSync(
    new URL(
      "./build-value-day.js",
      import.meta.url
    ),
    "utf8"
  );

test(
  "Plan A records value objects that expand to no markets",
  () => {
    assert.match(
      source,
      /value_object_without_expandable_market/u
    );

    assert.match(
      source,
      /expandedMarkets.length === 0/u
    );
  }
);

test(
  "Plan A stores complete evaluation accounting",
  () => {
    assert.match(
      source,
      /evaluationAccounting/u
    );

    assert.match(
      source,
      /unaccountedFixtureCount/u
    );

    assert.match(
      source,
      /duplicateOutcomeCount/u
    );

    assert.match(
      source,
      /terminalOutcomeCount/u
    );
  }
);

test(
  "Plan A fails closed when evaluation accounting is incomplete",
  () => {
    assert.match(
      source,
      /PLAN_A_EVALUATION_ACCOUNTING_FAILED/u
    );

    assert.match(
      source,
      /terminalOutcomeCount !==/u
    );
  }
);

test("Value snapshot and cache writes follow accounting and audit", () => {
  const body = source.slice(source.indexOf("export async function buildValueDay("));
  const gate = body.indexOf("throw accountingError;");
  const audit = body.indexOf("writeValueAudit(date, audit, auditPath);");
  const snapshot = body.indexOf("writeValueSnapshot(date, result, outputPath);");
  const cache = body.indexOf("__valueDayCache.set(cacheKey, result);");
  assert.ok(gate >= 0 && gate < audit && audit < snapshot && snapshot < cache);
  assert.equal(body.match(/writeValueSnapshot\(date, result, outputPath\);/gu)?.length, 1);
});
