// Read-only measurement of actual persisted Details bytes. These are output
// observations, NOT complete producer input traces or permission to skip.
import fs from "node:fs";
import path from "node:path";
import { digestDetailsObservationBytes } from "./details-rebuild-shadow-contract.mjs";

export function observeDetailsDirectory(directory, dayKey) {
  if (typeof dayKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey) ||
      !Number.isFinite(Date.parse(dayKey+"T00:00:00Z")) ||
      new Date(dayKey+"T00:00:00Z").toISOString().slice(0,10)!==dayKey) throw Error("invalid_day");
  const rows = [];
  for (const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
    if (!entry.name.endsWith(".json")) continue;
    if (!entry.isFile()) throw Error("non_regular_detail:"+entry.name);
    const bytes=fs.readFileSync(path.join(directory,entry.name));
    const payload=JSON.parse(bytes.toString("utf8"));
    if (!payload || typeof payload!=="object" || Array.isArray(payload)) throw Error("invalid_detail:"+entry.name);
    rows.push({file:entry.name,bytes:bytes.length,outputSha256:digestDetailsObservationBytes(bytes)});
  }
  return {dayKey,rows,outputCount:rows.length,inputCoverageVerified:false,skipAuthorized:false,publicationAuthorized:false};
}

export function compareDetailsOutputObservations(before,after) {
  if (!before || !after || before.dayKey!==after.dayKey) throw Error("day_scope_mismatch");
  const index = observation => {
    if (!Array.isArray(observation.rows) || observation.outputCount!==observation.rows.length) throw Error("invalid_inventory");
    const result=new Map();
    for(const row of observation.rows){
      if(typeof row.file!=="string" || !row.file.endsWith(".json") || path.basename(row.file)!==row.file ||
         row.file.includes("\\") || !Number.isSafeInteger(row.bytes) || row.bytes<0 ||
         typeof row.outputSha256!=="string" || !/^[a-f0-9]{64}$/.test(row.outputSha256) || result.has(row.file)) throw Error("invalid_output_record");
      result.set(row.file,row);
    }
    return result;
  };
  const a=index(before),b=index(after);
  const added=[],removed=[],changed=[],unchanged=[];
  for(const name of [...new Set([...a.keys(),...b.keys()])].sort()){
    if(!a.has(name)) added.push(name);
    else if(!b.has(name)) removed.push(name);
    else if(a.get(name).outputSha256!==b.get(name).outputSha256 || a.get(name).bytes!==b.get(name).bytes) changed.push(name);
    else unchanged.push(name);
  }
  return {dayKey:after.dayKey,added,removed,changed,unchanged,inputCoverageVerified:false,skipAuthorized:false,publicationAuthorized:false};
}
