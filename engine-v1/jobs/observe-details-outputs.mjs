// Read-only CLI. All evidence goes to stdout; no data or repository writes.
import fs from "node:fs";
import path from "node:path";
import { observeDetailsDirectory, compareDetailsOutputObservations } from "../core/details-output-observation.mjs";

function main(args) {
  const [mode,...rest]=args;
  if(mode==="capture" && rest.length===2){
    const [day,directory]=rest;
    const stat=fs.lstatSync(directory);
    if(!stat.isDirectory() || stat.isSymbolicLink()) throw Error("non_regular_directory");
    return {schema:"ai-matchlab.details-output-observation.v1",...observeDetailsDirectory(path.resolve(directory),day)};
  }
  if(mode==="compare" && rest.length===2){
    const read=p=>{
      const stat=fs.lstatSync(p);
      if(!stat.isFile() || stat.isSymbolicLink()) throw Error("non_regular_observation");
      const value=JSON.parse(fs.readFileSync(p,"utf8"));
      if(value.schema!=="ai-matchlab.details-output-observation.v1") throw Error("observation_schema_mismatch");
      return value;
    };
    return {schema:"ai-matchlab.details-output-delta.v1",...compareDetailsOutputObservations(read(rest[0]),read(rest[1]))};
  }
  throw Error("usage: capture DAY DIRECTORY | compare BEFORE_JSON AFTER_JSON");
}
try {
  console.log(JSON.stringify(main(process.argv.slice(2)),null,2));
} catch(error) {
  console.error("[details-observation] "+String(error.message||error));
  process.exitCode=1;
}
