'use strict';
const assert = require('node:assert/strict');
const {loadHeadlessHud,loadGameScripts}=require('./regression/headless');
loadHeadlessHud(); loadGameScripts(['js/war_ledger.js']);
const {sim,actorsMgr:a}=HedongHUD.createGameController('farm','normal','spectator');
sim.totalDays=369;
const site=sim.getPolityCapital('state_huo'), cap=sim.getPolityCapital('state_wei');
assert.ok(site&&cap);
assert.ok(sim.formPolityAlliance('state_huo','state_wei'));
const stock = sim.ensureSettlementStock(cap);
Object.assign(stock,{wood:500,wealth:500,grain:10000});
const camp=sim.nomadCamps.find(c=>c.id==='camp_605');
assert.ok(camp);
// Relocate the lending capital on the actual map to isolate the legal approach from intervening neutral cities.
const realLongRoute = a._npcResponseRoute(cap.anchor_id, site.anchor_id);
cap.anchor_id=realLongRoute.at(-10);
const dt = a._npcResponseRoute(cap.anchor_id, site.anchor_id);
assert.ok(dt?.length > 3, 'fixture has genuinely distant towns');
const directEta = a._estimateActorEtaDays({provId:cap.anchor_id, path:dt, role:'town_purge', unitKey:'unit_inf_bronze'});
const beforeDeployed=a.getDeployedMenForSettlement(cap.id);
const savedMats={wood:stock.wood,wealth:stock.wealth};
const beforePosts=sim.frontierOutposts.length;
const first={polity:'state_huo',cap,site,expedition:{id:'first_war',campId:camp.id},need:40,timelyDays:directEta-1,coverDays:directEta+5};
assert.equal(a._tryNpcAlliedReliefOutpost({...first,coverDays:1}),null,'no useful point in the allowed window');
const choice = a._tryNpcAlliedReliefOutpost(first);
assert.ok(choice,'find a valid actual-map tile for a distant ally');
assert.ok(choice.anchorId!==site.anchor_id && choice.anchorId!==cap.anchor_id);
const party = a.actors.find(u=>u.id===choice.unitId);
assert.ok(party && party.provId===cap.anchor_id && party.path.at(-1)===choice.anchorId);
assert.equal(sim.frontierOutposts.length,beforePosts,'nothing is built before arrival');
assert.equal(a.getDeployedMenForSettlement(cap.id),beforeDeployed+choice.men);
assert.notEqual(stock.grain,10000,'dispatch pays real grain');
assert.equal(a._tryNpcAlliedReliefOutpost({...first,expedition:{id:'competing_order',campId:camp.id}}),null);
assert.deepEqual({wood:stock.wood,wealth:stock.wealth},savedMats);
function marchOneDay(unit) {
  if (!unit.path?.length) return;
  unit.stepProgress += a._getActorDailyStep(unit,sim.provById.get(unit.provId));
  if (unit.stepProgress<1) return;
  unit.stepProgress-=1;
  assert.ok(a._canCrossDryEdge(unit.provId,unit.path[0]),'each traversed edge is legal');
  unit.provId=unit.path.shift();
}
for(let d=0;d<choice.eta && a.actors.includes(party);d++){
  sim.totalDays++;
  marchOneDay(party);
  a._stepNpcResponses();
}
const post=sim.frontierOutposts.find(o=>o.reliefTargetSiteId===site.id);
assert.ok(post && post.anchor_id===choice.anchorId && post.garrisonMen===choice.men);
assert.ok(!a.actors.includes(party));
assert.equal(a.getDeployedMenForSettlement(cap.id),beforeDeployed+choice.men);
assert.equal(stock.wood,savedMats.wood-40);
assert.equal(stock.wealth,savedMats.wealth-30);
assert.equal(a._tryNpcAlliedReliefOutpost({...first,expedition:{id:'another_war',campId:camp.id}}),null,'duplicate coverage is declined');
const war={id:'independent_exp',campId:camp.id,phase:'march',goal:{id:site.id,uid:site.entityUid,kind:'settlement'}};
sim.nomadExpeditions.push(war);
const reach=a._npcResponseRoute(camp.anchor_id,site.anchor_id);
assert.ok(reach?.length>5);
const rev=reach.findLastIndex(id=>sim._getLocalStaticRing(post.anchor_id,false,4).has(id));
assert.ok(rev>=0);
const threat={id:'only_next_war_raider',role:'nomad_raider',nomadState:'expedition',nomadExpeditionId:war.id,faction:'di_tribes',
  hp:100,maxHp:100,provId:reach[rev],path:reach.slice(rev+1),unitKey:'unit_nomad'};
a.actors.push(threat);
const directReliefRoute = a._outpostReliefRoute(post.anchor_id,site.anchor_id,post.alertRadius);
assert.ok(directReliefRoute?.length);
const days = a._estimateActorEtaDays({provId:post.anchor_id,path:directReliefRoute,unitKey:'unit_inf_bronze'});
if (a._estimateActorEtaDays(threat)<=days) {
  // Begin on the first earlier spot actually seen by the post or allied city.
  const i = reach.findIndex((id,k)=>(sim._getLocalStaticRing(post.anchor_id,false,4).has(id)
    ||sim._getLocalStaticRing(site.anchor_id,false,4).has(id)) && a._estimateActorEtaDays({...threat,provId:id,path:reach.slice(k+1)})>days);
  assert.ok(i>=0,'real map has a spot that can be seen before relief arrives');
  threat.provId=reach[i]; threat.path=reach.slice(i+1);
}
a._stepOutpostRelief();
const aid=a.actors.find(u=>u.id==='outpost_relief_'+post.id);
assert.ok(aid && aid.reliefThreatId===threat.id,'actual later independent war dispatches');
assert.equal(aid.provId,post.anchor_id);
assert.equal(aid.path.at(-1),site.anchor_id);
assert.equal(post.garrisonMen,4);
assert.equal(aid.hp,choice.men-4);
assert.equal(a.getDeployedMenForSettlement(cap.id),beforeDeployed+choice.men);
assert.equal(a._getArrivedOutpostRelief(site,threat),undefined,'not a town reinforcement until arrival');
a._stepOutpostRelief();
assert.equal(a.actors.filter(u=>u.id===aid.id).length,1);
for(let d=0;d<days;d++) marchOneDay(aid);
assert.equal(a._getArrivedOutpostRelief(site,threat),aid);
a._returnOutpostRelief(aid,aid.hp-2);
for(let d=0;d<50&&a.actors.includes(aid);d++) { marchOneDay(aid); a._stepOutpostReliefUnit(aid); }
assert.equal(post.garrisonMen,choice.men-2,'only survivors return to permanent outpost');
assert.equal(a.getDeployedMenForSettlement(cap.id),beforeDeployed+choice.men-2);
const saved=JSON.parse(JSON.stringify(sim.exportState()));
assert.equal(sim.importState(saved),true);
const restored=sim.frontierOutposts.find(o=>o.id===post.id);
assert.equal(restored.reliefForPolity,'state_huo');
assert.equal(restored.garrisonMen,choice.men-2,'loading or raising the allowed limit never fills a post for free');
assert.equal(restored.maxGarrison,sim.getOutpostLevelSpec(1).maxGarrison);
console.log('PASS distant paid ally builds on arrival and later independent raid draws actual outpost troops, leaves guards and refunds survivors');


