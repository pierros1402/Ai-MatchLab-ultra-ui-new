// Pure checkpoint evidence validation. Never grants writer or publication authority.
import { createHash } from 'node:crypto';
export const STAGES=Object.freeze(['unified','comparison','finalization']);
const HASH=/^[a-f0-9]{64}$/;
const OID=/^[a-f0-9]{40}$/;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const validDay=d=>typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
const validPath=p=>typeof p==='string' && /^[a-zA-Z0-9_.\/-]+$/.test(p) && p.split('/').every(s=>s && s!=='.' && s!=='..');
const keys=(o,k)=>o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).sort().join(',')===k.slice().sort().join(',');
const hashRecord=(record,expected)=>keys(record,expected) && expected.every(p=>validPath(p)&&typeof record[p]==='string'&&HASH.test(record[p]));
export function validatePublicationCheckpoints({day,sourceCommit,inputDigest,checkpoints,contracts,readBytes}={}) {
  const result={reusableStages:[],nextStage:STAGES[0],reason:'invalid_context',publicationAuthorized:false};
  if(!validDay(day)||typeof sourceCommit!=='string'||!OID.test(sourceCommit)||typeof inputDigest!=='string'||!HASH.test(inputDigest)||!Array.isArray(checkpoints)||!keys(contracts,STAGES)||typeof readBytes!=='function')return result;
  if(checkpoints.length>STAGES.length)return result;
  const seen=new Set();
  for(const stage of STAGES){
    const paths=contracts[stage];
    if(!Array.isArray(paths)||!paths.length||paths.some(p=>!validPath(p)||seen.has(p))||new Set(paths).size!==paths.length)return result;
    paths.forEach(p=>seen.add(p));
  }
  let previousDigest=null;
  for(let i=0;i<STAGES.length;i++){
    const stage=STAGES[i], c=checkpoints[i];
    result.nextStage=stage;
    result.reason='missing_checkpoint';
    if(c===undefined)return result;
    result.reason='invalid_checkpoint';
    if(!keys(c,['schema','day','sourceCommit','inputDigest','stage','previousDigest','outputs'])||c.schema!=='ai-matchlab.publication-checkpoint.v1'||c.day!==day||c.sourceCommit!==sourceCommit||c.inputDigest!==inputDigest||c.stage!==stage||c.previousDigest!==previousDigest||!hashRecord(c.outputs,contracts[stage]))return result;
    try{
      for(const path of contracts[stage]){
        const bytes=readBytes(path);
        if(!(bytes instanceof Uint8Array)||digest(bytes)!==c.outputs[path]){
          result.reason='output_mismatch';return result;
        }
      }
    }catch{result.reason='output_unavailable';return result;}
    previousDigest=digest(JSON.stringify([c.schema,day,sourceCommit,inputDigest,stage,previousDigest,Object.entries(c.outputs).sort(([a],[b])=>a<b?-1:a>b?1:0)]));
    result.reusableStages.push(stage);
  }
  result.nextStage=null;
  result.reason='evidence_valid';
  return result;
}
