'use strict';

const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function world() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  let seed = 9714;
  sim.randomSource = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  const actors = new HedongActors.ActorsManager(sim, null);
  sim.warLedger = new HedongWar.WarLedger(sim, actors);
  return { sim, actors, player: sim.settlementById.get(sim.playerSettlementId) };
}

function restore(saved) {
  const { sim, actors } = world();
  sim.importState(saved.sim);
  actors.importActorsState(saved.actors);
  return { sim, actors };
}

function save(sim, actors) {
  return JSON.parse(JSON.stringify({ sim: sim.exportState(), actors: actors.exportActorsState() }));
}

{
  const { sim, actors, player } = world();
  for (const [tier, cap] of [[4, 3], [5, 6], [6, 12]]) {
    player.tier = tier;
    assert.equal(sim.getNominalProtectionCap(), cap);
  }
  const village = sim.settlements.find((s) => s.owner === 'neutral' && s.subType === 'neutral'
    && !s.is_reserved_slot && s.households > 0 && s.tier <= 3);
  assert.ok(village);
  const rival = sim.settlementById.get('town_liang');
  const op = { id: 'verify_post', name: '验收关戍', owner: 'player', homeSettlementId: player.id,
    anchor_id: village.anchor_id, pos_px: [...village.pos_px], garrisonMen: 24, maxGarrison: 24 };
  sim.frontierOutposts = [op];
  const threat = { id: 'verify_raider', name: '来袭掠队', role: 'nomad_raider', faction: 'di_tribes',
    provId: village.anchor_id, hp: 12, maxHp: 12, targetSettlementId: village.id, nomadState: 'raiding', path: [] };
  assert.equal(actors._interceptProtectedRaid(threat, village), false);
  assert.equal(op.garrisonMen, 24);
  assert.ok(sim._assignNominalProtection(village, rival));
  assert.equal(actors._interceptProtectedRaid(threat, village), false);
  assert.equal(op.garrisonMen, 24);
  assert.ok(sim._assignNominalProtection(village, player));
  assert.equal(actors._interceptProtectedRaid(threat, village), true);
  assert.equal(threat.hp, 0);
  assert.equal(op.garrisonMen, 22);
  assert.equal(actors.actors.filter((a) => a.role === 'outpost_relief').length, 0);
  op.garrisonMen = 0;
  assert.equal(actors.getVillageOutpostSupport(village), '暂无驻军可驰援');
  const restored = restore(save(sim, actors));
  const restoredVillage = restored.sim.settlementById.get(village.id);
  assert.equal(restored.sim.getNominalProtector(restoredVillage)?.key, 'player');
  assert.equal(restored.actors.getVillageOutpostSupport(restoredVillage), '暂无驻军可驰援');
  const laterSeat = { ...player, id: 'verify_new_seat', entityUid: 'verify_new_seat', tier: 4 };
  sim.settlements.push(laterSeat);
  assert.equal(sim.getNominalProtectionCap(), 13);
  laterSeat.isVassal = true;
  assert.equal(sim.getNominalProtectionCap(), 12);
  assert.equal(sim.getNominalProtectionCap('seat:' + laterSeat.id), 3);

  const near = sim.provById.get(village.anchor_id).neighbors.find((edge) => actors._canCrossDryEdge(edge.id, village.anchor_id));
  assert.ok(near);
  op.anchor_id = near.id;
  op.garrisonMen = 24;
  threat.hp = 12;
  assert.equal(actors._interceptProtectedRaid(threat, village), false, 'adjacent troops cannot appear instantly');
  threat.provId = near.id;
  threat.path = Array(20).fill(village.anchor_id);
  actors._sendOutpostRelief(village, threat);
  actors._sendOutpostRelief(village, threat);
  const detachment = actors.actors.find((a) => a.role === 'outpost_relief');
  assert.deepEqual(detachment.path, [village.anchor_id]);
  assert.equal(actors.actors.filter((a) => a.role === 'outpost_relief').length, 1);
  assert.equal(op.garrisonMen, 0);
}

{
  const { sim, actors, player } = world();
  const village = sim.settlements.find((s) => s.owner === 'neutral' && s.subType === 'neutral'
    && !s.is_reserved_slot && s.households > 0);
  const sponsor = sim.settlementById.get('town_liang');
  assert.ok(sim._assignNominalProtection(village, sponsor));
  const op = { id: 'verify_siege_post', name: '验收木楼', owner: sponsor.owner, homeSettlementId: sponsor.id,
    anchor_id: village.anchor_id, pos_px: [...village.pos_px], garrisonMen: 15, maxGarrison: 24 };
  sim.frontierOutposts = [op];
  const army = { id: 'verify_siege_assault', role: 'player_army', faction: 'player', name: '来犯军',
    provId: village.anchor_id, hp: 30, maxHp: 30, path: [], unitKey: 'unit_inf_bronze', originSettlementId: player.id };
  actors.actors.push(army);
  assert.equal(actors._beginVillageSiege(army, village, null, { warId: 'verify_local_war' }), true);
  const battle = actors.getCombatAtProv(village.anchor_id);
  assert.equal(battle.enemyUnits.filter((u) => u.id === 'outpost_relief_' + op.id).length, 1);
  assert.equal(op.garrisonMen, 0);
  actors._concludeCombat(battle, 'lose');
  assert.equal(op.garrisonMen, 15);
  assert.equal(actors.actors.some((a) => a.reliefOutpostId === op.id), false);
}

{
  const { sim, actors, player } = world();
  const from = [...sim.provById.values()].find((p) => p.passable && actors.getFordCrossingAt(p.id)
    .some((b) => b.crossing === 'river'));
  const to = actors.getFordCrossingAt(from.id).find((b) => b.crossing === 'river').provB;
  const ford = [...sim.provById.values()].find((p) => p.passable && actors.getFordCrossingAt(p.id)
    .some((b) => b.crossing === 'ford'));
  const fordTo = actors.getFordCrossingAt(ford.id).find((b) => b.crossing === 'ford').provB;
  const unit = { id: 'bridge_army_test', role: 'player_army', faction: 'player', name: '工兵',
    provId: from.id, hp: 10, maxHp: 10, path: [], unitKey: 'unit_inf_bronze', originSettlementId: player.id };
  actors.actors.push(unit);
  const key = sim.bridgeEdgeKey(from.id, to);
  sim.builtBridges[key] = { resistance: 2, owner: 'jieyi' };
  sim.diplomacy.jieyi = 'hostile';
  const guard = { id: 'enemy_bridge_guard', faction: 'jieyi', role: 'patrol', hp: 8, provId: to, path: [] };
  actors.actors.push(guard);
  assert.equal(actors.captureBridge(unit.id, to).ok, false, 'far bank still guarded');
  assert.equal(actors.getBridgeOperation(unit.id, to).canDemolish, true, 'enemy bridge may be destroyed from controlled bank');
  actors._removeActor(guard.id);
  assert.equal(actors.captureBridge(unit.id, to).ok, true);
  assert.equal(sim.getBridgeOwner(from.id, to), 'player');
  const result = actors.startBridgeDemolition(unit.id, to);
  assert.equal(result.ok, true);
  assert.equal(result.project.totalDays, 3);
  actors.stepBridgeProjectsDay();
  unit.deployedInCombatId = 'mock_battle';
  actors.stepBridgeProjectsDay();
  assert.equal(result.project.progress, 1);
  assert.equal(result.project.paused, true);
  unit.deployedInCombatId = null;
  const restored = restore(save(sim, actors));
  assert.equal(restored.sim.bridgeProjects[0].progress, 1);
  restored.actors.stepBridgeProjectsDay();
  restored.actors.stepBridgeProjectsDay();
  assert.equal(restored.sim.hasBridgeBetween(from.id, to), false);
  assert.equal(restored.actors._canCrossDryEdge(from.id, to), false);
  const restoredUnit = restored.actors.actors.find((a) => a.id === unit.id);
  restoredUnit.provId = ford.id;
  restored.sim.builtBridges[sim.bridgeEdgeKey(ford.id, fordTo)] = true;
  assert.equal(restored.sim.getBridgeOwner(ford.id, fordTo), 'player');
  assert.equal(restored.actors.startBridgeDemolition(unit.id, fordTo).project.totalDays, 1);
  restored.actors.stepBridgeProjectsDay();
  assert.equal(restored.sim.hasBridgeBetween(ford.id, fordTo), false);
  assert.equal(restored.actors._canCrossDryEdge(ford.id, fordTo), true);
}

{
  const { sim, actors, player } = world();
  const peers = sim.settlements.filter((s) => s.owner === 'neutral' && !s.is_reserved_slot && s.households > 0
    && s.subType === 'neutral' && s.kind !== 'bandit').slice(0, 2);
  assert.equal(peers.length, 2);
  const [known, unknown] = peers;
  known.discoveredByPlayer = true;
  unknown.discoveredByPlayer = false;
  assert.ok(actors.canHireNomadRaidAgainst(known));
  assert.equal(actors.canHireNomadRaidAgainst(unknown), false);
  const camp = sim.nomadCamps.find((c) => !c.cleared);
  const resources = { ...sim.resources };
  const count = actors.actors.length;
  assert.equal(actors.hireNomadRaid(camp.id, unknown.id).ok, false);
  assert.deepEqual(sim.resources, resources);
  assert.equal(actors.actors.length, count);

  const unit = (id) => ({ id, faction: 'player', role: 'player_army', name: id, hp: 8, maxHp: 8,
    provId: player.anchor_id, path: [], corpsId: 'corps_levy_1', sourceSettlementId: player.id, originSettlementId: player.id });
  const first = unit('verify_disband_first');
  const second = unit('verify_disband_second');
  actors.actors.push(first, second);
  second.deployedInCombatId = 'field_battle';
  assert.equal(actors.disbandMilitia(second.id), false);
  second.deployedInCombatId = null;
  assert.equal(actors.disbandMilitia(first.id), true);
  assert.ok(actors.actors.includes(second));
  assert.ok(!actors.actors.includes(first));
}

{
  const { sim, actors, player } = world();
  const ally = sim.settlementById.get('cap_jieyi');
  sim.npcAlliances[ally.id] = { uid: ally.entityUid, owner: ally.owner, wars: {}, truceUntil: sim.totalDays + 500 };
  sim.resources.grain = 999;
  sim.resources.wealth = 999;
  sim.resources.salt = 999;
  const request = actors.requestNpcAllySupport(ally.id, null, 'aid');
  assert.equal(request.ok, true, request.msg);
  const army = request.army;
  const formerSubject = { ...army, id: 'verify_former_subject', alliedDeployment: null, path: [] };
  army.provId = player.anchor_id;
  army.path = [];
  actors.actors.push(formerSubject);
  sim.totalDays++;
  actors.stepDay();
  assert.equal(army.faction, 'player');
  assert.equal(army.role, 'player_army');
  assert.equal(formerSubject.faction, 'rebel');
  const move = actors.orderMove(army.id, player.anchor_id, { singleOnly: true, quiet: true });
  assert.equal(move.ok, true, move.reason || move.msg);
  sim.totalDays = army.alliedDeployment.expires;
  army.provId = player.anchor_id;
  actors._stepNpcAllyDeployments();
  assert.equal(army.alliedDeployment.returning, true);
}

console.log('PASS: v0.1.4 outpost protection, bridges, unit orders and peaceful allied reinforcements');
