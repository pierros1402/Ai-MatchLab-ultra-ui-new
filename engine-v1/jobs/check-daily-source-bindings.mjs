// Read-only consolidated preflight. Never updates pins or authorizes production.
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { verifyRepositoryGraph } from "../core/daily-resume-static-import-graph.mjs";
import { sourcePins, verifyArtifactSources } from "../core/daily-resume-artifact-cache-contract.mjs";
import * as adapters from "./p0c-p4-family-adapter-contract.js";

const read = p => fs.readFileSync(new URL("../../" + p, import.meta.url));
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const versions = Object.keys(adapters)
  .map(k => /^getP0CP4DailyP0V(\d+)ProducerBinding$/.exec(k))
  .filter(Boolean).map(m => Number(m[1])).sort((a,b) => b-a);
const version = versions[0];
if (!Number.isSafeInteger(version)) throw Error("missing_current_producer_binding");
const binding = adapters["getP0CP4DailyP0V" + version + "ProducerBinding"]();
const validate = adapters["validateP0CP4DailyP0V" + version + "ProducerEvidence"];
const checks = [
  ["static_graph_and_census", () => verifyRepositoryGraph()],
  ["artifact_cache", () => verifyArtifactSources(Object.fromEntries(
    Object.keys(sourcePins).map(p => [p, read(p).toString("utf8")])
  ))],
  ["current_p0c_producers", () => validate({sourceRecords: Object.values(binding.sourceBindings).map(row => {
    const bytes = read(row.path);
    const raw = sha256(bytes);
    return {path: row.path, sha256: raw === row.sha256 ? raw :
      sha256(Buffer.from(bytes.toString("utf8").replaceAll("\r\n","\n"),"utf8"))};
  })})]
];
const results = checks.map(([name, run]) => {
  try { return {name, ok: true, result: run()}; }
  catch (error) { return {name, ok: false, error: String(error.message || error)}; }
});
const ok = results.every(row => row.ok);
console.log(JSON.stringify({ok, version, results, repositoryApplicationAuthorized:false,
  productionAuthorized:false, resumeAuthorized:false, publicationAuthorized:false}, null, 2));
if (!ok) process.exitCode = 1;
