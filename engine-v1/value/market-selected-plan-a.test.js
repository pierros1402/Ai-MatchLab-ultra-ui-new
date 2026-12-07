import test from 'node:test';
import assert from 'node:assert/strict';
import { routeMarketSelectedPlanA } from './market-selected-plan-a.js';
const day='2026-12-07';
const row=(market,pick,id='cid_test_20261207')=>({canonicalMatchId:id,market,pick});
const source=(picks)=>({date:day,ok:true,count:picks.length,picks});
test('route only approved markets, preserve input and prohibit publication',()=>{
  const sources={B:source([row('OU25','over'),row('BTTS','yes'),row('1X2','HOME'),row('OU25','under','cid_other_20261207')]),
    A2:source([row('1X2','AWAY'),row('Over / Under 2.5','Over 2.5'),row('BTTS','NO')])};
  const before=JSON.stringify(sources);
  const out=routeMarketSelectedPlanA({day,sources});
  assert.equal(out.publicLabel,'Plan A');
  assert.equal(out.publicationAuthorized,false);
  assert.equal(out.count,3);
  assert.deepEqual(out.selections.map(x=>[x.market,x.pick,x.source]),[['1X2','away','A2'],['BTTS','yes','B'],['OU25','over','B']]);
  assert.equal(JSON.stringify(sources),before);
});
test('missing source, wrong day, count mismatch and noncanonical identity fail closed',()=>{
  const B=source([]), A2=source([]);
  for(const sources of [{B},{B,A2:{...A2,date:'2026-12-06'}},{B:{...B,count:1},A2},{B:source([row('OU25','over','123')]),A2}])
    assert.throws(()=>routeMarketSelectedPlanA({day,sources}),/market_plan_a_invalid/);
});
test('duplicate and opposing same-market picks are excluded, other markets retained',()=>{
  const B=source([row('BTTS','yes'),row('BTTS','no'),row('OU25','over'),row('OU25','over')]);
  const A2=source([row('1X2','DRAW')]);
  const out=routeMarketSelectedPlanA({day,sources:{B,A2}});
  assert.equal(out.count,1);
  assert.equal(out.selections[0].pick,'draw');
  assert.equal(out.decisions.filter(x=>!x.accepted).length,2);
});
test('valid empty sources are not missing sources',()=>{
  assert.equal(routeMarketSelectedPlanA({day,sources:{B:source([]),A2:source([])}}).count,0);
});
