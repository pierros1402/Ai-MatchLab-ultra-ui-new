import test from 'node:test';
import assert from 'node:assert/strict';
import { isHistoryEvidencePath } from '../storage/history-preservation.js';

const day='2026-12-07',id='a'.repeat(64);
test('history preservation admits exact Plan A candidate and checkpoint evidence paths',()=>{
 assert.equal(isHistoryEvidencePath('data/market-selected-plan-a-candidates/'+day+'/'+id+'.json'),true);
 assert.equal(isHistoryEvidencePath('data/market-selected-plan-a-checkpoints/'+day+'/0000000001.json'),true);
});
test('history preservation rejects temporary, foreign and malformed Plan A evidence paths',()=>{
 for(const p of [
  'data/market-selected-plan-a-candidates/'+day+'/.capture-x/observation.json',
  'data/market-selected-plan-a-candidates/'+day+'/summary.json',
  'data/market-selected-plan-a-candidates/'+day+'/'+id+'.csv',
  'data/market-selected-plan-a-candidates/../'+id+'.json',
  'data/market-selected-plan-a-checkpoints/'+day+'/.writer-lock/pending.json',
  'data/market-selected-plan-a-checkpoints/'+day+'/1.json',
  'data/market-selected-plan-a-checkpoints/'+day+'/0000000001.json.bak',
  'other/market-selected-plan-a-candidates/'+day+'/'+id+'.json'
 ])assert.equal(isHistoryEvidencePath(p),false,p);
});
