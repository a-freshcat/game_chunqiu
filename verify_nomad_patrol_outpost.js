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

console.log('ALL NOMAD, PATROL ROUTE & T4 FRONTIER OUTPOST CHECKS PASSED!');
