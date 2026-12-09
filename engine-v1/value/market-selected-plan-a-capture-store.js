import fs from 'node:fs';
import path from 'node:path';
import { digest } from './unified-shadow.js';
import { validateMarketSelectedPlanAObservation } from './market-selected-plan-a-observation.js';

/** Exclusive immutable candidate capture. Never overwrites existing evidence. */
export function persistMarketSelectedPlanACandidate(root,observation){
  validateMarketSelectedPlanAObservation(observation);
  const day=observation.date;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('market_plan_a_invalid_capture_day');
  const dir=path.resolve(root,'market-selected-plan-a-candidates',day);
  fs.mkdirSync(dir,{recursive:true});
  const bytes=Buffer.from(JSON.stringify(observation,null,2)+'\n','utf8');
  const sha256=digest(bytes);
  const file=path.join(dir,observation.observationSignature+'.json');
  const temp=fs.mkdtempSync(path.join(dir,'.capture-'));
  try{
    const pending=path.join(temp,'observation.json');
    const fd=fs.openSync(pending,'wx',0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    let created=true;
    try{fs.linkSync(pending,file);}catch(e){if(e.code!=='EEXIST')throw e;created=false;}
    if(!fs.readFileSync(file).equals(bytes))throw Error('market_plan_a_existing_capture_conflict');
    return {file,sha256,observationSignature:observation.observationSignature,created,publicationAuthorized:false};
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
export function readMarketSelectedPlanACandidate(file,expectedSha256){
  const bytes=fs.readFileSync(file);
  if(!/^[a-f0-9]{64}$/.test(expectedSha256||'')||digest(bytes)!==expectedSha256)throw Error('market_plan_a_capture_bytes_mismatch');
  const observation=validateMarketSelectedPlanAObservation(JSON.parse(bytes.toString('utf8')));
  if(path.basename(file)!==observation.observationSignature+'.json')throw Error('market_plan_a_capture_filename_mismatch');
  return observation;
}
