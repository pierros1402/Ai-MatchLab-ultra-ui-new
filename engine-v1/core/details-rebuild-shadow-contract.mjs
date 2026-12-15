// Advisory only: never permits skipping a production Details invocation.
import { createHash } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const isDigest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const families = Object.freeze(["fixture","value","history","h2h","playerUsage","teamNews","lineups","referee","competition","travel","research","builder"]);
export const requiredDetailsInputFamilies = families;

export function assessDetailsRebuildShadow(previous, current) {
  const reasons = [];
  if (!previous || !current) reasons.push("missing_observation");
  if (typeof current?.fixtureId !== "string" || !current.fixtureId ||
      previous?.fixtureId !== current.fixtureId) reasons.push("fixture_identity_mismatch");
  if (typeof current?.dayKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(current.dayKey) ||
      previous?.dayKey !== current.dayKey) reasons.push("day_scope_mismatch");
  for (const [label, observation] of [["previous",previous],["current",current]]) {
    const inputs = observation?.inputs;
    if (!inputs || Object.keys(inputs).length !== families.length ||
        families.some(key => !Object.hasOwn(inputs,key) || !isDigest(inputs[key]))) {
      reasons.push(label + "_input_set_unqualified");
    }
    if (!isDigest(observation?.outputSha256)) reasons.push(label + "_output_unqualified");
  }
  for (const key of families) {
    if (previous?.inputs?.[key] !== current?.inputs?.[key]) reasons.push("changed:" + key);
  }
  if (previous?.outputSha256 !== current?.outputSha256) reasons.push("output_drift");
  return {classification: reasons.length ? "REBUILD_REQUIRED" : "SHADOW_EQUAL_OBSERVATIONS",
    reasons, reusable:false, skipAuthorized:false, publicationAuthorized:false,
    runtimeCoverageVerified:false};
}

export function digestDetailsObservationBytes(bytes) {
  if (!Buffer.isBuffer(bytes)) throw Error("exact_bytes_required");
  return digest(bytes);
}
