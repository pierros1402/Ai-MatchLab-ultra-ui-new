import path from 'node:path';
import { captureMarketSelectedPlanAFromProducer } from './market-selected-plan-a-producer.js';
import { readMarketSelectedPlanACandidate } from './market-selected-plan-a-capture-store.js';
import { persistCommonMatchPlanBFromSharedCandidate } from './common-match-plan-b-capture-store.js';
import { persistShadowPlanCFromSharedCandidate } from './shadow-plan-c-capture-store.js';
import { athensDayKey,shiftDay } from '../core/daykey.js';

export function marketSelectedPlanAStartDay(env=process.env){
 if(env.AIML_MARKET_SELECTED_PLAN_A_ENABLED!=='1')return null;
 const day=env.AIML_MARKET_SELECTED_PLAN_A_START_DAY;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('market_plan_a_activation_day_required');
 return day;
}
/** Explicitly opt-in common producer adapter; no publication or Git mutation.
 * The workflow must separately establish durable custody before settlement. */
export function bindMarketSelectedPlanACapture({buildCombined,root,startDay,clock=()=>new Date().toISOString()}){
 if(typeof buildCombined!=='function'||typeof root!=='string'||!root.trim())throw Error('market_plan_a_cycle_configuration_invalid');
 if(startDay!==null)marketSelectedPlanAStartDay({AIML_MARKET_SELECTED_PLAN_A_ENABLED:'1',AIML_MARKET_SELECTED_PLAN_A_START_DAY:startDay});
 return async function(day,options={}){
  if(startDay===null||day<startDay||options.capture===false)return buildCombined(day,options);
  const today=athensDayKey(new Date(clock()));
  if(day<today||day>shiftDay(today,1))throw Error('market_plan_a_cycle_outside_prospective_window');
  if(options.onMarketSelectedPlanACandidate!=null)throw Error('market_plan_a_cycle_sink_conflict');
  return buildCombined(day,{...options,onMarketSelectedPlanACandidate:input=>{
   if(input.day!==day)throw Error('market_plan_a_cycle_day_mismatch');
   const receipt=captureMarketSelectedPlanAFromProducer({...input,root:path.resolve(root,'data')});
   const saved=readMarketSelectedPlanACandidate(receipt.file,receipt.sha256);
   if(saved.date!==day||saved.observationSignature!==receipt.observationSignature)throw Error('market_plan_a_cycle_receipt_mismatch');
   // B is a separate research receipt. A remains valid even when B is held.
   let commonMatchPlanB;
   try{
    const b=persistCommonMatchPlanBFromSharedCandidate({root:path.resolve(root,'data'),sourceFile:receipt.file,sourceSha256:receipt.sha256});
    commonMatchPlanB={status:'CAPTURED',publicationAuthorized:false,receipt:b};
   }catch(error){commonMatchPlanB={status:'HOLD',publicationAuthorized:false,reason:String(error?.message||error)};}
   let shadowPlanC;
   try{
    const c=persistShadowPlanCFromSharedCandidate({root:path.resolve(root,'data'),sourceFile:receipt.file,sourceSha256:receipt.sha256});
    shadowPlanC={status:'CAPTURED',publicationAuthorized:false,receipt:c};
   }catch(error){shadowPlanC={status:'HOLD',publicationAuthorized:false,reason:String(error?.message||error)};}
   return {...receipt,commonMatchPlanB,shadowPlanC};
  }});
 };
}
