'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');

global.window = global;
for (const file of ['data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'js/sim_engine.js', 'js/actors_combat.js']) {
  const absolute = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(absolute, 'utf8'), { filename: absolute });
}

function world() {
  let seed = 722;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  Object.assign(sim.resources, { wealth: 5000, grain: 5000, salt: 500, wood: 5000 });
  const neutrals = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  const target = neutrals[0];
  sim.exploredProvIds.add(target.anchor_id);
  return { sim, actors, target, neutrals };
}

{
  const {sim, actors, target} = world();
  const dist = sim.bfsGraphDist([target.anchor_id], false, 8);
  const owned = new Set(sim.settlementById.get(sim.playerSettlementId).tiles);
  const tile = (d) => [...dist].find(([id, hops]) => hops === d && !owned.has(id))[0];
  const far = tile(6);
  const near = tile(5);
  const army = { id:'watch-army', faction:'player', role:'player_army', hp:24, provId:far, path:[] };
  target.tiles.push(far);
  sim.settlements = [target];
  actors.actors = [army];
  let notices = 0;
  sim.emitToast = () => { notices++; };
  const step = () => { sim.totalDays++; actors._stepBorderLoiterAlertDay(); };
  step();
  step();
  assert.equal(target.alertedUntilDay, 0, 'Six hops from the core stays quiet even inside an extensive border');
  army.provId = near;
  army.path = [far];
  step();
  step();
  assert.equal(target.alertedUntilDay, 0, 'Through traffic does not set off the alarm');
  army.path = [];
  army.targetAttackSettlementId = 'other-village';
  step();
  step();
  assert.equal(target.alertedUntilDay, 0, 'Attack orders for other villages do not trigger the alarm');
  army.targetAttackSettlementId = null;
  army.hp = 20;
  step();
  step();
  assert.equal(target.alertedUntilDay, 0, 'Light forces may pass or stop unnoticed');
  army.hp = 24;
  step();
  assert.equal(target.alertedUntilDay, 0);
  step();
  assert.ok(target.alertedUntilDay > sim.totalDays, 'A nearby large force loitering for two days raises readiness');
  assert.equal(notices, 1);
  for (let i = 0; i < 35; i++) step();
  assert.equal(notices, 1, 'One notice for a continuous threat, including after the defense timer expires');
}

{
  const {sim, actors, target, neutrals} = world();
  const player = sim.settlementById.get(sim.playerSettlementId);
  player.tier = 3;
  for (const s of neutrals.slice(1, 3)) {
    Object.assign(s, { households: 46, vassalLoyalty: 95 });
    assert.ok(sim.resolveConquestChoice(s.id, 'vassal').ok);
    s.vassalLoyalty = 95;
  }
  target.households = 18;
  assert.ok(actors.startCampaign(target.id).ok);
  const c = actors.campaign;
  assert.equal(c.members.length, 2);
  assert.ok(actors._campaignRallyDistance(target, c.rallyId) >= 6);
  const [first, late] = c.members.map((member) => actors.actors.find((a) => a.id === member.actorId));
  const defense = actors._getSiegeGarrisonSpec(target).expectedHp;
  assert.notEqual(late.provId, c.rallyId);
  first.provId = c.rallyId;
  first.path = [];
  first.hp = defense;
  actors._stepCampaign();
  assert.equal(c.phase, 'rally', 'Matching the enemy headcount is insufficient');
  first.hp = defense + 1;
  actors._stepCampaign();
  assert.equal(c.phase, 'march');
  assert.deepEqual(c.vanguardIds, [first.id], 'The superior vanguard leaves while reinforcements are still gathering');
  assert.equal(first.path.at(-1), target.anchor_id);
  assert.notEqual(late.path.at(-1), target.anchor_id);
  first.provId = target.anchor_id;
  first.path = [];
  actors._stepCampaign();
  assert.equal(c.phase, 'siege');
  late.provId = c.rallyId;
  late.path = [];
  actors._stepCampaign();
  assert.equal(late.path.at(-1), target.anchor_id, 'Late arrivals reinforce the established siege');
  late.provId = target.anchor_id;
  late.path = [];
  actors._stepCampaign();
  const battle = actors.combats.find((b) => b.campaignId === c.id);
  assert.ok(battle.playerUnits.some((a) => a.id === late.id));
}

{
  const {sim, actors, target, neutrals} = world();
  const allies = neutrals.slice(1, 3);
  target.households = 40;
  assert.ok(sim.declareNpcWar(target.id).ok);
  for (const s of allies) {
    s.households = 55;
    sim.settlementRelations[s.id] = 95;
    assert.ok(sim.formNpcAlliance(s.id).ok);
    assert.ok(sim.inviteNpcAlly(s.id, target.id).ok);
  }
  const defense = actors._getSiegeGarrisonSpec(target).expectedHp;
  const orderA = actors.requestNpcAllySupport(allies[0].id, target.id, 'attack');
  assert.ok(orderA.ok, orderA.msg);
  const first = orderA.army;
  const rally = first.alliedDeployment.rallyId;
  assert.ok(actors._campaignRallyDistance(target, rally) >= 6);
  assert.ok(first.hp < defense);
  first.provId = rally;
  first.path = [];
  actors._stepNpcAllyDeployments();
  assert.equal(first.alliedDeployment.marching, false, 'An understrength ally waits instead of attacking alone');
  const orderB = actors.requestNpcAllySupport(allies[1].id, target.id, 'attack');
  assert.ok(orderB.ok, orderB.msg);
  const second = orderB.army;
  assert.equal(second.alliedDeployment.rallyId, rally);
  second.provId = rally;
  second.path = [];
  actors._stepNpcAllyDeployments();
  assert.ok(first.alliedDeployment.marching && second.alliedDeployment.marching);
  assert.ok(first.hp + second.hp > defense);
  first.provId = target.anchor_id;
  first.path = [];
  actors._stepNpcAllyDeployments();
  assert.equal(actors.getCombatAtProv(target.anchor_id), null, 'The first arriving allied detachment cannot attack understrength');
  second.provId = target.anchor_id;
  second.path = [];
  actors._stepNpcAllyDeployments();
  assert.ok(actors.getCombatAtProv(target.anchor_id));
  assert.equal(actors.getCombatAtProv(target.anchor_id).playerUnits.length, 2);
}


{
  const {sim, actors, target, neutrals} = world();
  sim.settlementById.get(sim.playerSettlementId).tier = 3;
  const [subject, ally] = neutrals.slice(1, 3);
  subject.households = 55;
  assert.ok(sim.resolveConquestChoice(subject.id, 'vassal').ok);
  subject.vassalLoyalty = 95;
  ally.households = 55;
  sim.settlementRelations[ally.id] = 95;
  assert.ok(sim.formNpcAlliance(ally.id).ok);
  target.households = 40;
  assert.ok(actors.startCampaign(target.id).ok);
  assert.ok(sim.inviteNpcAlly(ally.id, target.id).ok);
  const support = actors.requestNpcAllySupport(ally.id, target.id, 'attack');
  assert.ok(support.ok, support.msg);
  const c = actors.campaign;
  assert.equal(c.rallyId, support.army.alliedDeployment.rallyId);
  const foot = actors.actors.find((a) => a.id === c.members[0].actorId);
  const defense = actors._getSiegeGarrisonSpec(target).expectedHp;
  foot.hp = defense;
  foot.provId = c.rallyId;
  foot.path = [];
  actors._stepCampaign();
  assert.equal(c.phase, 'rally');
  support.army.provId = c.rallyId;
  support.army.path = [];
  actors._stepCampaign();
  assert.equal(c.phase, 'march');
  assert.ok(c.vanguardIds.includes(support.army.id));
}

console.log('[PASS] core-five scouting, non-threatening movement, repeat warnings, early vassal vanguard, standalone and mixed allied rallies');

