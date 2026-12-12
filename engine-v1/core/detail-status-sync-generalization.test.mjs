import test from "node:test";
import assert from "node:assert/strict";
import { synchronizeDetailStatusState } from "./detail-status-sync.js";

// Generated identities are deliberately unrelated to any historical club or provider.
const states=[
 {status:"LIVE",rawStatus:"LIVE",minute:"27",scoreHome:0,scoreAway:1},
 {status:"LIVE",rawStatus:"LIVE",minute:"90+3",scoreHome:2,scoreAway:2},
 {status:"FT",rawStatus:"FT",minute:"FT",scoreHome:3,scoreAway:2},
 {status:"FT",rawStatus:"FT",minute:"FT",scoreHome:0,scoreAway:0}
];
const stamp="2026-12-12T12:00:00.000Z";
test("status synchronization is identity independent, preserves analytics and is idempotent",()=>{
 for(let i=0;i<120;i++){
  const id="generated-fixture-"+i;
  const initial={status:"SCHEDULED",rawStatus:"SCHEDULED",minute:null,scoreHome:null,scoreAway:null};
  const detail={basic:{...initial,canonicalId:id,homeTeam:"Home "+i,awayTeam:"Away "+i},meta:{signature:JSON.stringify(initial)},analytics:{form:[i,2,3],value:{p:0.6}},history:[{id:"historical-"+i}]};
  const protectedFields=JSON.stringify({analytics:detail.analytics,history:detail.history});
  for(const state of states){
   const row={...state,canonicalId:id,homeTeam:"Home "+i,awayTeam:"Away "+i};
   const result=synchronizeDetailStatusState(detail,row,{patchedAt:stamp});
   assert.equal(result.ok,true);
   for(const [key,value] of Object.entries(state)) assert.deepEqual(detail.basic[key],key==="minute"&&state.status==="FT"?"90+3":value);
   assert.equal(detail.basic.canonicalId,id);
   assert.equal(detail.basic.homeTeam,"Home "+i);
   assert.equal(detail.basic.awayTeam,"Away "+i);
   assert.equal(JSON.stringify({analytics:detail.analytics,history:detail.history}),protectedFields);
   const signature=JSON.parse(detail.meta.signature);
   for(const [key,value] of Object.entries(state)) assert.deepEqual(signature[key],key==="minute"&&state.status==="FT"?"90+3":value);
   const snapshot=JSON.stringify(detail);
   assert.equal(synchronizeDetailStatusState(detail,row,{patchedAt:"2026-12-13T12:00:00.000Z"}).changed,false);
   assert.equal(JSON.stringify(detail),snapshot);
  }
 }
});
test("malformed signatures fail without mutating details across identities",()=>{
 for(const signature of [null,"","{","[]","null"]){
  const detail={basic:{status:"SCHEDULED",canonicalId:"arbitrary-id"},meta:{signature},analytics:{x:1}};
  const before=JSON.stringify(detail);
  const result=synchronizeDetailStatusState(detail,states[2],{patchedAt:stamp});
  assert.equal(result.ok,false);assert.equal(result.changed,false);
  assert.equal(JSON.stringify(detail),before);
 }
});

test("terminal clock equivalence never excuses incorrect score or nonterminal status",()=>{
 for(const minute of ["27","89","90+3","FT"]){
  const basic={status:"LIVE",rawStatus:"LIVE",minute,scoreHome:1,scoreAway:1};
  const detail={basic:{...basic},meta:{signature:JSON.stringify(basic)}};
  const result=synchronizeDetailStatusState(detail,states[2],{patchedAt:stamp});
  assert.equal(result.ok,true);
  assert.equal(detail.basic.status,"FT");
  assert.equal(detail.basic.rawStatus,"FT");
  assert.equal(detail.basic.scoreHome,3);
  assert.equal(detail.basic.scoreAway,2);
  assert.equal(detail.basic.minute,minute==="90+3"?"90+3":"FT");
  assert.deepEqual(JSON.parse(detail.meta.signature),Object.fromEntries(Object.keys(basic).map(k=>[k,detail.basic[k]])));
 }
});
