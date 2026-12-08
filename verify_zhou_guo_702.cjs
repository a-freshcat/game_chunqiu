'use strict';
const assert=require('node:assert/strict');
const {loadHeadlessHud,loadGameScripts}=require('./regression/headless');
loadHeadlessHud();loadGameScripts(['js/war_ledger.js']);
function boot(){const g=HedongHUD.createGameController('farm','normal','spectator');Object.assign(g.sim,{year:29,totalDays:10081,seasonIndex:0,floodActive:false});return g;}
function drive(g,days,halt){for(let i=0;i<days;i++){g.sim.totalDays++;g.actorsMgr.stepDay();g.ledger.stepHistorical();if(halt?.())return;}}
const guo=g=>g.sim.settlementById.get('town_guo');
const war=g=>g.ledger.wars.find(w=>w.campaignKey==='HIST_702_ZHOU_ATTACKS_GUO');
function removeYu(g){for(const s of g.sim.getPolitySeats('state_yu')){s.owner='quwo';s.protectorId=null;s.suzerainSettlementId=null;s.suzerainEntityUid=null;}assert.equal(g.sim.getPolityCapital('state_yu'),null);}
for(const branch of ['return','yu_lost_before','yu_lost_during','third_party','short_grain']){
 const g=boot();
 if(branch==='short_grain')g.sim.ensureSettlementStock(g.sim.settlementById.get('cap_luoyi')).grain=0;
 if(branch==='yu_lost_before')removeYu(g);
 drive(g,200,()=>Boolean(g.sim.flags.guo702Appeal));
 const event=g.sim.flags.guo702Appeal;
 assert.equal(g.sim.flags.rui702Restoration,undefined);
 assert.ok(war(g));
 assert.ok(!Object.hasOwn(war(g).participants,'state_yu'));
 if(branch==='short_grain'){
   assert.equal(war(g).status,'cancelled');assert.equal(event,undefined);assert.equal(guo(g).owner,'state_guo');
 }else{
   assert.ok(war(g).battles.length>0);assert.equal(guo(g).owner,'state_zhou');
   if(branch==='yu_lost_during')removeYu(g);
   if(branch==='third_party')guo(g).owner='quwo';
 }
 g.sim.seasonIndex=2;
 const rui=g.sim.settlementById.get('town_rui');
 const pre=g.sim.getNpcStability(rui);
 drive(g,40);
 assert.equal(g.sim.flags.rui702Restoration.status,'returned');
 assert.equal(g.sim.getNpcStability(rui),Math.min(100,pre+10));
 assert.equal(rui.owner,'state_rui');
 assert.equal(g.ledger.wars.filter(w=>w.campaignKey==='HIST_702_ZHOU_ATTACKS_GUO').length,1);
 if(branch==='return'){
  assert.equal(event.status,'returned');assert.equal(guo(g).owner,'state_guo');
  assert.ok(war(g).targets[0].returnedByRoyalOrder);
 }else if(branch.startsWith('yu_lost')){
  assert.equal(event.status,'no_refuge');assert.equal(guo(g).owner,'state_zhou');
  assert.ok(!war(g).talks.some(t=>t.reason.includes('【虢公申诉】')));
 }else if(branch==='third_party'){
  assert.equal(event.status,'occupation_changed');assert.equal(guo(g).owner,'quwo');
 }
}
console.log('PASS: real Zhou siege, neutral Yu, appeal only while Yu survives, no territory rewind, and independent Rui event');
