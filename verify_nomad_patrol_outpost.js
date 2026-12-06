'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
const root = path.join(__dirname, 'mvp_web');
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
]) {
  const full = path.join(root, file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

function makeWorld() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const tile = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(tile, 'player'));
  const actors = new HedongActors.ActorsManager(sim, null);
  return { sim, actors };
}

// 1. Nomad camp troop recalibration + single raid party cap (18-45 riders) + opportunistic raiding
{
  const { sim, actors } = makeWorld();
  const gaoluo = sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo');
  const weinan = sim.nomadCamps.find((c) => c.id === 'camp_rong_weinan');
  const beiyuan = sim.nomadCamps.find((c) => c.id === 'camp_605');
  if (gaoluo) assert.ok(gaoluo.troops >= 260 && gaoluo.troops <= 340, `Expected gaoluo 260-340, got ${gaoluo.troops}`);
  if (weinan) assert.ok(weinan.troops >= 260 && weinan.troops <= 340, `Expected weinan 260-340, got ${weinan.troops}`);
  if (beiyuan) assert.ok(beiyuan.troops >= 260 && beiyuan.troops <= 340, `Expected beiyuan 260-340, got ${beiyuan.troops}`);
  for (const c of sim.nomadCamps) {
    assert.ok(c.troops <= 360, `No non-royal nomad camp should exceed 360 riders: ${c.id}=${c.troops}`);
  }

  // Single raid party cap <= 45 even if info.men is huge
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.troops >= 100 && c.branch !== 'quanrong');
  assert.ok(camp);
  const raider = actors.spawnNomadRaider({ campId: camp.id, men: 120, isAutumnRaid: true });
  assert.ok(raider, 'Expected raider to spawn');
  assert.ok(raider.hp >= 18 && raider.hp <= 45, `Expected single raid 18-45 riders, got ${raider.hp}`);

  // Opportunistic en-route raid: place raider adjacent to a weak undefended village outside outpost interception zone
  const outpostDanger = new Set();
  for (const op of sim.frontierOutposts) {
    for (const tid of sim.bfsGraphDist([op.anchor_id], false, 4).keys()) outpostDanger.add(tid);
  }
  const weakVillage = sim.settlements.find((s) => (
    !s.is_reserved_slot && s.id !== raider.targetSettlementId && s.kind !== 'bandit'
    && (s.tier || 1) <= 2 && (s.households || 0) >= 5 && !outpostDanger.has(s.anchor_id)
    && !actors.actors.some((u) => (u.hp ?? 0) >= 10 && u.provId === s.anchor_id)
  ));
  assert.ok(weakVillage);
  const adjTile = sim.provById.get(weakVillage.anchor_id)?.neighbors?.find((nb) => sim.provById.get(nb.id)?.passable && !outpostDanger.has(nb.id))?.id;
  assert.ok(adjTile);
  raider.provId = adjTile;
  raider.path = new Array(10).fill(raider.targetSettlementId);
  actors._finishNomadRaiderDay(raider);
  assert.equal(raider.targetSettlementId, weakVillage.id, 'Raider should opportunistically switch to adjacent weak village');
  console.log('[PASS] 1. Nomad camp troop recalibration, 18-45 raid cap, and en-route opportunistic raiding');
}

// 2. Preset AI frontier outposts + outpost interception of passing nomad raider
{
  const { sim, actors } = makeWorld();
  assert.ok(sim.frontierOutposts.length >= 4, `Expected >=4 preset AI outposts, got ${sim.frontierOutposts.length}`);
  const op = sim.frontierOutposts[0];
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.troops >= 60);
  const targetS = sim.settlements.find((s) => !s.is_reserved_slot && s.kind !== 'bandit' && (s.tier || 1) <= 2);
  const mockRaider = {
    id: 'mock_nomad_intercept',
    name: '测试掠骑',
    faction: 'di_tribes',
    role: 'nomad_raider',
    sourceCampId: camp.id,
    provId: op.anchor_id,
    hp: 10,
    maxHp: 22,
    nomadState: 'raiding',
    targetSettlementId: targetS.id,
    targetSettlementUid: targetS.entityUid,
    path: [targetS.anchor_id],
  };
  actors.actors.push(mockRaider);
  const gBefore = op.garrisonMen;
  const intercepted = actors._checkOutpostInterception(mockRaider);
  assert.equal(intercepted, true, 'Outpost must intercept raider inside alertRadius');
  assert.ok(mockRaider.hp < 10 || mockRaider.nomadState === 'returning', 'Raider should take attrition or retreat');
  assert.ok(op.garrisonMen < gBefore, 'Outpost garrison should take light combat loss');
  console.log('[PASS] 2. Preset AI feudal outposts & nomad raider interception');
}

// 3. Player T4 outpost build, garrison, direct mobilize, patrol base, caravan HQ, custom patrol waypoints & save/load
{
  const { sim, actors } = makeWorld();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.resources.wood = 200;
  sim.resources.wealth = 200;

  // Pick a valid passable tile 5 steps away
  const ring = sim.bfsGraphDist([ps.anchor_id], false, 8);
  const occupied = new Set([
    ...sim.settlements.filter((s) => !s.is_reserved_slot).flatMap((s) => [s.anchor_id, ...(s.tiles || [])]),
    ...sim.nomadCamps.map((c) => c.anchor_id),
    ...sim.frontierOutposts.map((o) => o.anchor_id),
  ]);
  const pickTile = [...ring.entries()].find(([tid, d]) => d >= 4 && d <= 7 && !occupied.has(tid) && sim.provById.get(tid)?.passable)?.[0];
  assert.ok(pickTile, 'Expected a valid border tile for outpost');

  // Below T4 must be blocked
  ps.tier = 2;
  assert.equal(sim.canBuildOutpost(pickTile).ok, false);

  // At T4 build succeeds
  ps.tier = 4;
  sim.households.core = 80;
  const built = sim.buildOutpost(pickTile, '河东前哨');
  assert.ok(built.ok, built.msg);
  const op = built.outpost;

  // Assign garrison & mobilize directly from outpost
  const asgn = sim.assignOutpostGarrison(op.id, 10);
  assert.ok(asgn.ok, asgn.msg);
  assert.equal(op.garrisonMen, 10);
  const mob = actors.mobilizeFromOutpost(op.id, 6);
  assert.ok(mob.ok, mob.msg);
  assert.equal(mob.army.provId, op.anchor_id, 'Mobilized army must spawn directly at outpost');
  assert.equal(op.garrisonMen, 4);

  // Set patrol base & caravan HQ to outpost
  assert.ok(sim.setPatrolBaseOutpost(op.id).ok);
  assert.equal(sim.getPatrolBaseAnchorId(), op.anchor_id);
  assert.ok(sim.setCaravanHomeOutpost(op.id).ok);
  assert.equal(sim.getCaravanHomeAnchorId(), op.anchor_id);

  // Manual caravan departs from outpost anchor!
  sim.resources.grain = 500;
  const cDisp = actors.dispatchPlayerCaravan('cap_jieyi', { sellKey: 'grain', buyKey: 'wealth' });
  assert.ok(cDisp.ok, cDisp.msg);
  assert.equal(cDisp.caravan.provId, op.anchor_id, 'Caravan must depart from outpost HQ');

  // Custom patrol waypoints inside patrolRadius + display points
  const opRing = sim.bfsGraphDist([op.anchor_id], false, 8);
  const wpTiles = [...opRing.entries()].filter(([tid, d]) => d >= 2 && d <= 6 && sim.provById.get(tid)?.passable).slice(0, 3).map(([tid]) => tid);
  assert.ok(wpTiles.length >= 2);
  assert.ok(sim.setPlayerPatrolWaypoints(wpTiles).ok);
  const routePts = actors.getPatrolRouteDisplayPoints(ps.id);
  assert.ok(routePts.includes(op.anchor_id) && routePts.includes(wpTiles[0]));

  // Save & load round-trip
  const saved = sim.exportState();
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(saved));
  assert.equal(sim2.patrolBaseOutpostId, op.id);
  assert.equal(sim2.caravanHomeOutpostId, op.id);
  assert.equal(sim2.customPatrolWaypoints.length, wpTiles.length);
  assert.ok(sim2.getPlayerOutposts().some((o) => o.id === op.id && o.garrisonMen === 4));
  console.log('[PASS] 3. T4 player outpost build, garrison, direct mobilize, patrol base, caravan HQ, custom route & save/load');
}

// 4. Hostile outpost assault, retreat, and combat save/load
{
  const { sim, actors } = makeWorld();
  const outpost = sim.frontierOutposts.find((o) => o.owner === 'jieyi');
  assert.ok(outpost);
  sim.revealAroundProvs([outpost.anchor_id], 2, true);
  const near = sim.provById.get(outpost.anchor_id).neighbors.find((edge) => actors._canCrossDryEdge(edge.id, outpost.anchor_id));
  assert.ok(near);
  const army = { id: 'outpost_test_army', name: '前哨验收军', role: 'player_army', faction: 'player',
    unitKey: 'unit_inf_bronze', provId: near.id, hp: 220, maxHp: 220, morale: 95, maxMorale: 95,
    originSettlementId: sim.playerSettlementId, path: [], stepProgress: 0 };
  const village = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.tier < 3);
  const tile = sim.provById.get(outpost.anchor_id);
  Object.assign(village, { anchor_id: tile.id, pos_px: [...tile.centroid_px], pos_200: [...tile.centroid_200] });
  tile.settlement_id = village.id;
  const villageBefore = [village.households, village.owner, village.subType];
  actors.actors = [army];
  assert.equal(actors.orderAttackOutpost(outpost.id, army.id).ok, false, 'Neutral garrisons may not be attacked');
  assert.equal(army.targetOutpostId, undefined);
  sim.diplomacy.jieyi = 'hostile';
  assert.ok(actors.orderAttackOutpost(outpost.id, army.id).ok);
  assert.equal(army.targetOutpostId, outpost.id);
  army.stepProgress = 0.99;
  actors.stepDay();
  const firstBattle = actors.getCombatAtProv(outpost.anchor_id);
  assert.equal(firstBattle?.enemy.role, 'outpost_garrison', JSON.stringify({
    from: near.id, target: outpost.anchor_id, current: army.provId, path: army.path, order: army.targetOutpostId,
  }));
  assert.equal(firstBattle.isVillageAttack, false);
  firstBattle.enemy.hp -= 2;
  assert.ok(actors.retreatFromCombat(firstBattle.id, { bypassLock: true }).ok);
  assert.ok(sim.frontierOutposts.includes(outpost));
  assert.equal(outpost.garrisonMen, firstBattle.enemy.hp);
  assert.ok(!actors.actors.some((a) => a.role === 'outpost_garrison'));
  assert.equal(army.targetOutpostId, undefined);

  sim.totalDays += 2;
  army.provId = outpost.anchor_id;
  assert.ok(actors.orderAttackOutpost(outpost.id, army.id).ok);
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  assert.ok(sim2.importState(sim.exportState()));
  const actors2 = new HedongActors.ActorsManager(sim2, null);
  assert.ok(actors2.importActorsState(actors.exportActorsState()));
  const reopened = actors2.getCombatAtProv(outpost.anchor_id);
  assert.equal(reopened?.enemy.outpostId, outpost.id);
  const woodBefore = sim2.resources.wood;
  const wealthBefore = sim2.resources.wealth;
  reopened.enemy.morale = 1;
  assert.ok(actors2.issueCombatCommand('cmd_all_out', reopened.id).ok);
  actors2._tickCombatDay();
  assert.ok(!sim2.frontierOutposts.some((o) => o.id === outpost.id),
    'A winning assault must dismantle the outpost. Guard: ' + sim2.frontierOutposts.find((o) => o.id === outpost.id)?.garrisonMen);
  assert.equal(sim2.resources.wood, woodBefore + 15);
  assert.equal(sim2.resources.wealth, wealthBefore + 10);
  assert.equal(actors2.pendingConquest, null);
  const sharedTileVillage = sim2.settlementById.get(village.id);
  assert.deepEqual([sharedTileVillage.households, sharedTileVillage.owner, sharedTileVillage.subType], villageBefore);
  assert.equal(actors2.orderAttackOutpost(outpost.id, army.id).ok, false);
  console.log('[PASS] 4. Hostile outpost assault, retreat, battle reload, one-time spoils, and shared village safety');
}

// 5. Empty outpost removal and initialization migration
{
  const { sim, actors } = makeWorld();
  const outpost = sim.frontierOutposts.find((o) => o.owner === 'jieyi');
  sim.frontierOutposts = [outpost];
  sim.diplomacy.jieyi = 'hostile';
  sim.revealAroundProvs([outpost.anchor_id], 1, true);
  outpost.garrisonMen = 0;
  const army = { id: 'outpost_empty_test', name: '前哨验收军', role: 'player_army', faction: 'player',
    unitKey: 'unit_inf_bronze', provId: outpost.anchor_id, hp: 10, maxHp: 10, morale: 80, maxMorale: 80,
    originSettlementId: sim.playerSettlementId, path: [], stepProgress: 0 };
  const relief = { id: 'outpost_old_relief', role: 'outpost_relief', faction: outpost.owner, reliefOutpostId: outpost.id };
  actors.actors = [army, relief];
  const woodBefore = sim.resources.wood;
  assert.ok(actors.orderAttackOutpost(outpost.id, army.id).ok);
  assert.equal(sim.resources.wood, woodBefore + 15);
  assert.equal(actors.combats.length, 0);
  assert.deepEqual(sim.frontierOutposts, []);
  assert.ok(!actors.actors.includes(relief));
  const saved = sim.exportState();
  const restored = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  assert.ok(restored.importState(saved));
  assert.deepEqual(restored.frontierOutposts, [], 'Removed outposts must stay removed after reload');
  delete saved.frontierOutposts;
  delete saved.outpostsInitialized;
  assert.ok(restored.importState(saved));
  assert.ok(restored.frontierOutposts.length > 0, 'Saves predating the feature receive initial outposts');
  console.log('[PASS] 5. Empty outpost removal, defense cleanup, and no respawn after reload');
}

// 6. Multi-origin outpost placement (vassal + ally), tier-scaled cap (T4=2/T5=3/T6=4), and 3-level upgrade ladder
{
  const { sim, actors } = makeWorld();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 160;
  sim.resources.wood = 800;
  sim.resources.wealth = 800;
  sim.resources.copper = 200;

  assert.equal(sim.getMaxPlayerOutposts(), 2, 'T4 max outposts must be 2');
  ps.tier = 5;
  assert.equal(sim.getMaxPlayerOutposts(), 3, 'T5 max outposts must be 3');
  ps.tier = 6;
  assert.equal(sim.getMaxPlayerOutposts(), 4, 'T6 max outposts must be 4');
  ps.tier = 4;

  const mainDist = sim.bfsGraphDist([ps.anchor_id], false, 24);
  const occupied = new Set([
    ...sim.settlements.filter((s) => !s.is_reserved_slot).flatMap((s) => [s.anchor_id, ...(s.tiles || [])]),
    ...sim.nomadCamps.map((c) => c.anchor_id),
    ...sim.frontierOutposts.map((o) => o.anchor_id),
  ]);

  // Pick a distant neutral settlement (>18 tiles from main) to test vassal origin
  const distantNeutral = sim.settlements.find((s) => (
    !s.is_reserved_slot && s.owner === 'neutral' && s.kind !== 'bandit' && !mainDist.has(s.anchor_id)
  ));
  assert.ok(distantNeutral, 'Expected a distant neutral settlement');
  const vassalRing = sim.bfsGraphDist([distantNeutral.anchor_id], false, 6);
  const vassalTile = [...vassalRing.entries()].find(([tid, d]) => d >= 2 && d <= 5 && !occupied.has(tid) && !mainDist.has(tid) && sim.provById.get(tid)?.passable)?.[0];
  assert.ok(vassalTile, 'Expected a valid tile near distant neutral settlement');

  // Cannot build near distant unallied neutral settlement
  assert.equal(sim.canBuildOutpost(vassalTile).ok, false, 'Must reject outpost near distant unallied neutral settlement');

  // Convert to player vassal -> now allowed!
  distantNeutral.owner = 'player';
  distantNeutral.isVassal = true;
  distantNeutral.suzerainId = 'player';
  const vassalBuild = sim.buildOutpost(vassalTile, '附庸边哨');
  assert.ok(vassalBuild.ok, vassalBuild.msg);
  occupied.add(vassalTile);

  // Pick a distant foreign polity settlement (>18 tiles from main & far from vassal) to test ally origin
  const vassalFar = sim.bfsGraphDist([distantNeutral.anchor_id], false, 14);
  const distantForeign = sim.settlements.find((s) => (
    !s.is_reserved_slot && s.owner && s.owner !== 'player' && s.owner !== 'neutral' && s.kind !== 'bandit'
    && sim.isDiplomaticNpc(s) && !sim.isSettlementHostile(s) && !s.protectorId && !s.suzerainId && !s.suzerainSettlementId
    && !mainDist.has(s.anchor_id) && !vassalFar.has(s.anchor_id)
  ));
  assert.ok(distantForeign, 'Expected a distant foreign settlement');
  const allyRing = sim.bfsGraphDist([distantForeign.anchor_id], false, 6);
  const allyTile = [...allyRing.entries()].find(([tid, d]) => d >= 2 && d <= 5 && !occupied.has(tid) && !mainDist.has(tid) && !vassalFar.has(tid) && sim.provById.get(tid)?.passable)?.[0];
  assert.ok(allyTile, 'Expected a valid tile near distant foreign settlement');

  // Before formal alliance -> blocked
  assert.equal(sim.canBuildOutpost(allyTile).ok, false, 'Must reject outpost near non-allied foreign settlement');

  // After formal alliance -> allowed!
  sim.npcAlliances[distantForeign.id] = {
    uid: distantForeign.entityUid || distantForeign.id,
    owner: distantForeign.owner,
    truceUntil: (sim.totalDays || 1) + 600,
    wars: {},
    nextSupportDay: 0,
  };
  const allyBuild = sim.buildOutpost(allyTile, '盟邦协防哨');
  assert.ok(allyBuild.ok, allyBuild.msg);
  occupied.add(allyTile);

  // T4 cap (2) now reached -> 3rd outpost blocked until T5
  const thirdTile = [...vassalRing.entries()].find(([tid, d]) => d >= 2 && d <= 6 && !occupied.has(tid) && sim.provById.get(tid)?.passable)?.[0];
  assert.ok(thirdTile);
  assert.equal(sim.canBuildOutpost(thirdTile).ok, false, '3rd outpost must be blocked at T4');
  ps.tier = 5;
  assert.equal(sim.canBuildOutpost(thirdTile).ok, true, '3rd outpost must be allowed at T5');
  ps.tier = 4;

  // 3-Level Upgrade Ladder: Lv.1 (40/3/12) -> Lv.2 (90/4/16) -> Lv.3 (160/5/20, requires T5)
  const op = vassalBuild.outpost;
  assert.equal(op.level, 1);
  assert.equal(op.maxGarrison, 40);
  assert.equal(op.alertRadius, 3);
  assert.equal(op.patrolRadius, 12);

  const up2 = sim.upgradeOutpost(op.id);
  assert.ok(up2.ok, up2.msg);
  assert.equal(op.level, 2);
  assert.equal(op.maxGarrison, 90);
  assert.equal(op.alertRadius, 4);
  assert.equal(op.patrolRadius, 16);

  // Lv.3 blocked at T4
  assert.equal(sim.canUpgradeOutpost(op.id).ok, false, 'Lv.3 outpost upgrade must require T5 main settlement');
  ps.tier = 5;
  const up3 = sim.upgradeOutpost(op.id);
  assert.ok(up3.ok, up3.msg);
  assert.equal(op.level, 3);
  assert.equal(op.maxGarrison, 160);
  assert.equal(op.alertRadius, 5);
  assert.equal(op.patrolRadius, 20);
  assert.equal(sim.canUpgradeOutpost(op.id).ok, false, 'Max level outpost cannot upgrade further');

  // Dynamic patrol base radius reflects Lv.3 patrolRadius (20)
  assert.ok(sim.setPatrolBaseOutpost(op.id).ok);
  assert.equal(sim.getPatrolBaseRadius(), 20);
  assert.ok(actors.applyPlayerCustomPatrolRoute());

  // Save & load preserves upgraded outpost specs
  const saved = sim.exportState();
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(saved));
  const restoredOp = sim2.getPlayerOutposts().find((o) => o.id === op.id);
  assert.ok(restoredOp);
  assert.equal(restoredOp.level, 3);
  assert.equal(restoredOp.maxGarrison, 160);
  assert.equal(restoredOp.alertRadius, 5);
  assert.equal(restoredOp.patrolRadius, 20);
  console.log('[PASS] 6. Multi-origin outpost placement (vassal + ally), tier-scaled cap (T4=2/T5=3/T6=4), and 3-level upgrade ladder');
}

// 7. Cleared nomad camp must release tribe tile & stay clean after save/load
{
  const { sim } = makeWorld();
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.anchor_id);
  assert.ok(camp);
  const tile = sim.provById.get(camp.anchor_id);
  assert.equal(tile.kind, 'tribe');
  camp.cleared = true;
  camp.troops = 0;
  assert.equal(sim.releaseClearedNomadCampTile(camp), true);
  assert.notEqual(tile.kind, 'tribe', 'Cleared nomad camp tile must no longer have kind=tribe');
  assert.equal(tile.owner, 'unclaimed', 'Cleared nomad camp tile must revert to unclaimed');

  // Save/load must keep cleared camp tile clean (and clean up legacy saves too)
  const saved = sim.exportState();
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(saved));
  const tile2 = sim2.provById.get(camp.anchor_id);
  assert.notEqual(tile2.kind, 'tribe', 'Cleared nomad camp tile must remain non-tribe after reload');
  assert.equal(tile2.owner, 'unclaimed', 'Cleared nomad camp tile must remain unclaimed after reload');
  console.log('[PASS] 7. Cleared nomad camp tile cleanup & save/load hygiene');
}

console.log('ALL NOMAD, PATROL ROUTE & T4 FRONTIER OUTPOST CHECKS PASSED!');
