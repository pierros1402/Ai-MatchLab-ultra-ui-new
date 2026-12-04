import {pathToFileURL} from "node:url";
import {athensDayKey} from "../core/daykey.js";
import {recoverIntradayDiscoveryDay} from "./recover-intraday-discovery-day.js";
import {recoverBrokenLeaguesDay} from "./recover-broken-leagues-day.js";

// Current-day only: historical live offsets are not historical evidence.
export async function recoverIntradayCoverageDay(day, {
  now = () => new Date(),
  discover = recoverIntradayDiscoveryDay,
  recover = recoverBrokenLeaguesDay
} = {}) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day) {
    throw Error("intraday_coverage_invalid_day");
  }
  if (day !== athensDayKey(now())) {
    return {ok:false, skipped:true, reason:"historical_or_future_day_not_authorized"};
  }
  const discovery = await discover(day, {now});
  if (!["existing_discovery_retained","current_day_discovery_recovered"].includes(discovery?.reason)) {
    return {ok:false, skipped:true, reason:"independent_discovery_unavailable", discovery};
  }
  if (day !== athensDayKey(now())) {
    return {ok:false, skipped:true, reason:"coverage_day_rolled_over", discovery};
  }
  const recovery = await recover(day, {
    refreshDownstreamAfterCanonicalChange:false,
    writeLeagueAdmission:false,
    updateLatest:false
  });
  return {ok:recovery?.ok === true, skipped:false, discovery, recovery};
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const report = await recoverIntradayCoverageDay(process.argv[2]);
    console.log(JSON.stringify(report,null,2));
    // Residual deficits remain visible in coverage readiness; do not prevent
    // independent exact live/FT truth checkpointing for other fixtures.
    if (!report.ok) console.warn("[intraday-coverage] incomplete or skipped", report.reason || "coverage_residual");
  } catch (error) {
    console.error("[intraday-coverage] unexpected failure", error);
    process.exitCode = 1;
  }
}
