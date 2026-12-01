'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/events_v5_108.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/war_ledger.js',
]) {
  const full = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

function createWorld(opts = {}) {
  let seed = opts.seed ?? 1;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  assert.ok(ps, 'founded player settlement');
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  actors.eventEngine = events;
  if (opts.tier) {
    ps.tier = opts.tier;
    ps.hierarchy = opts.tier >= 6 ? 'capital' : (opts.tier >= 5 ? 'city' : 'town');
  }
  if (opts.households) {
    sim.households = { core: opts.households, inlaw: 0, external: 0, serf: 0 };
    sim.reconcileHouseholdsAndLabor();
  }
  return { sim, actors, events, ledger, ps };
}

// 1. Patrol guard & levy pool curves + clamping + +12/-8 equilibrium bonus
{
  const { sim, actors, ps } = createWorld({ tier: 4, households: 200 });
  assert.equal(sim.getPatrolGuardCapForHouseholds(200), 30);
  assert.equal(sim.getPatrolGuardCapForHouseholds(1200), 150);
  assert.equal(sim.getPatrolGuardCapForHouseholds(10000), 500);
  assert.equal(sim.getPatrolGuardCapForHouseholds(20000), 875);
  assert.equal(sim.getPatrolGuardCapForHouseholds(50000), 2000);

  assert.equal(sim._computeTieredLevyPool(200, 0.5), 100);
  assert.equal(sim._computeTieredLevyPool(1200, 0.5), 450);
  assert.equal(sim._computeTieredLevyPool(10000, 0.5), 1550);
  assert.equal(sim._computeTieredLevyPool(20000, 0.5), 2550);
  assert.equal(sim._computeTieredLevyPool(50000, 0.5), 5250);

  assert.equal(sim.getPatrolRadiusForSettlement({ tier: 4 }), 14);
  assert.equal(sim.getPatrolRadiusForSettlement({ tier: 5 }), 20);
  assert.equal(sim.getPatrolRadiusForSettlement({ tier: 6 }), 25);
  assert.equal(sim.getPatrolRadiusForSettlement({ tier: 7 }), 30);

  const rec = actors.recruitOrUpdatePatrolGuard(50);
  assert.equal(rec.ok, true);
  assert.equal(rec.added, 30, '200 hh clamps patrol guard at 30');
  assert.equal(sim.labor.patrol, 30);
  assert.equal(sim.adjustLabor('patrol', 1), false, 'adjustLabor blocks exceeding cap');
  assert.equal(sim.computeStabilityEquilibrium().patrolBonus, 12, 'full cap gives +12 patrolBonus');

  sim.labor.patrol = 80;
  sim.reconcileHouseholdsAndLabor();
  assert.equal(sim.labor.patrol, 30, 'reconcile clamps over-cap patrol');
  console.log('[PASS] 1. Patrol cap (30/150/500/875/2000), levy pool (100/450/1550/2550/5250), radius & +12/-8 equilibrium');
}

// 2. Single-city patrol marches along official roads, avoids foreign towns, reveals fog (vision=4)
{
  const { sim, actors, ps } = createWorld({ tier: 5, households: 1200 });
  sim.resources.grain = 5000;
  assert.equal(actors.recruitOrUpdatePatrolGuard(100).ok, true);
  const guard = actors.getPatrolGuard();
  assert.ok(guard && guard.patrolTargets.length >= 2, 'single city must generate multi-point road patrol targets');

  const foreignTiles = actors._getForeignTerritoryTilesForPatrol('player');
  for (const tid of guard.patrolTargets) {
    assert.equal(foreignTiles.has(tid), false, `patrol target ${tid} must not enter foreign town`);
  }

  const exploredBefore = sim.exploredProvIds.size;
  const visited = new Set([guard.provId]);
  let roadSteps = 0;
  let totalSteps = 0;
  for (let d = 0; d < 40; d++) {
    sim.totalDays += 1;
    const prev = guard.provId;
    actors.stepDay();
    if (guard.provId !== prev) {
      visited.add(guard.provId);
      totalSteps += 1;
      if (sim.provById.get(guard.provId)?.is_official_road) roadSteps += 1;
    }
    assert.equal(foreignTiles.has(guard.provId), false, 'patrol never steps onto foreign settlement');
  }
  assert.ok(visited.size >= 5, `single-city patrol actively moves along patrol loop (visited=${visited.size})`);
  assert.ok(roadSteps / Math.max(1, totalSteps) >= 0.5, `patrol favors official roads (${roadSteps}/${totalSteps})`);
  assert.ok(sim.exploredProvIds.size > exploredBefore, 'patrol guard acts as scout and reveals fog');
  const dist4 = sim.bfsGraphDist([guard.provId], false, 4);
  for (const [pid] of dist4) {
    assert.ok(sim.visibleProvIds.has(pid), `vision=4 includes tile ${pid}`);
  }
  console.log(`[PASS] 2. Single-city road patrol (${visited.size} tiles, road ${roadSteps}/${totalSteps}), foreign avoidance & 4-tile scout vision`);
}

// 3. Pure headcount retreat (quality ignored) + cluster detection + hold in city + pursuit leash
{
  const { sim, actors, ps } = createWorld({ tier: 4, households: 200 });
  sim.resources.grain = 5000;
  sim.tech.unlocked.push('tech_build_3');
  assert.equal(actors.recruitOrUpdatePatrolGuard(20).ok, true);
  const guard = actors.getPatrolGuard();
  assert.equal(guard.unitKey, 'unit_guard_iron', 'elite iron guards');

  const radius = sim.getPatrolRadiusForSettlement(ps);
  const patZone = actors._getSettlementPatrolZone(ps, 'player', radius);
  const stepTile = [...patZone.entries()].find(([id, dist]) => dist === 4 && id !== ps.anchor_id)?.[0];
  assert.ok(stepTile);
  guard.provId = stepTile;
  guard.path = [];

  // Two weak militia bands clustered within 3 tiles: 12 + 12 = 24 > 20 iron guards -> must retreat!
  const b1 = {
    id: 'test_cluster_1', name: '散匪甲', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', provId: stepTile, hp: 12, maxHp: 12, morale: 45, maxMorale: 45, path: [],
  };
  const adjToStep = sim.provById.get(stepTile).neighbors.find((n) => patZone.has(n.id) && n.crossing !== 'river')?.id || stepTile;
  const b2 = {
    id: 'test_cluster_2', name: '散匪乙', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', provId: adjToStep, hp: 12, maxHp: 12, morale: 45, maxMorale: 45, path: [],
  };
  actors.actors.push(b1, b2);
  actors._stepPatrolGuardAI();
  assert.equal(guard.retreatingToAnchor, ps.anchor_id, '24 wood militia > 20 iron guards triggers retreat');
  assert.equal(guard.targetActorId, null, 'retreat clears targetActorId');
  assert.ok(guard.path.length > 0 && guard.path[guard.path.length - 1] === ps.anchor_id, 'guard paths home to city');

  // When already back at anchor while enemy still present, stepDay must hold inside city (not walk back out)
  guard.provId = ps.anchor_id;
  guard.path = [];
  actors.stepDay();
  assert.equal(guard.provId, ps.anchor_id, 'guard stays inside city while outnumbered threat remains');
  assert.equal(guard.path.length, 0, 'guard holds position inside city');

  // Remove threat -> guard resumes patrol; test pursuit leash when smaller enemy leaves patrol zone
  actors._removeActor(b1.id);
  actors._removeActor(b2.id);
  const smallBandit = {
    id: 'test_small_bandit', name: '小股匪', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', provId: adjToStep, hp: 10, maxHp: 10, morale: 45, maxMorale: 45, path: [],
  };
  actors.actors.push(smallBandit);
  actors._stepPatrolGuardAI();
  assert.equal(guard.targetActorId, smallBandit.id, 'guard intercepts smaller enemy inside zone');

  const outsideTile = [...sim.provById.values()].find((p) => p.passable && !patZone.has(p.id) && !sim.bfsGraphDist([guard.provId], false, 4).has(p.id))?.id;
  assert.ok(outsideTile);
  smallBandit.provId = outsideTile;
  actors._stepPatrolGuardAI();
  assert.equal(guard.targetActorId, null, 'pursuit leash clears targetActorId once enemy leaves patrol zone');
  console.log('[PASS] 3. Pure headcount retreat (elite vs militia), city hold & pursuit leash');
}

// 4. All 14 AI standing patrols: historical strength, new patrol zone, retreat when outnumbered, 45d respawn, save/load
{
  const { sim, actors, events, ledger } = createWorld();
  const specs = actors._getAllStandingPatrolSpecs();
  assert.equal(specs.length, 14, '14 standing AI town patrol specs');
  for (const spec of specs) {
    const u = actors.actors.find((a) => a.id === spec.id);
    const town = sim.settlementById.get(spec.townId);
    assert.ok(u && town, `${spec.id} initialized`);
    const expectedHp = actors._computeStandingPatrolHp(town, spec);
    assert.equal(u.hp, expectedHp, `${spec.id} historical strength hp=${expectedHp}`);
    assert.ok(u.patrolTargets.length >= 2, `${spec.id} has multi-point road patrol route`);
  }
  const luoyiGuard = actors.actors.find((a) => a.id === 'ai_luoyi_guard');
  const yiPatrol = actors.actors.find((a) => a.id === 'ai_yi_patrol');
  const qinPatrol = actors.actors.find((a) => a.id === 'ai_qin_border_patrol');
  assert.ok(luoyiGuard.hp > yiPatrol.hp && yiPatrol.hp > qinPatrol.hp, 'historical hierarchy: Luoyi > Yi > Qin border');

  // Test Luoyi retreat when outnumbered by giant nomad raid, and 45-day respawn
  const luoyi = sim.settlementById.get('cap_luoyi');
  luoyiGuard.provId = luoyiGuard.patrolTargets.find((id) => id !== luoyi.anchor_id) || luoyi.anchor_id;
  const bigRaider = {
    id: 'test_luoyi_big_raider', name: '犬戎大部', faction: 'di_tribes', role: 'nomad_raider',
    unitKey: 'unit_nomad', provId: luoyi.anchor_id, hp: luoyiGuard.hp + 50, maxHp: luoyiGuard.hp + 50, morale: 80, path: [],
  };
  actors.actors.push(bigRaider);
  actors._stepTownPatrolInterceptAI();
  assert.equal(luoyiGuard.retreatingToAnchor, luoyi.anchor_id, 'AI patrol retreats to town when outnumbered');
  actors._removeActor(bigRaider.id);

  actors._recordStandingPatrolLoss(luoyiGuard);
  actors._removeActor(luoyiGuard.id);
  sim.totalDays += 46;
  actors._respawnTownPatrolsIfDue();
  assert.ok(actors.actors.some((a) => a.id === 'ai_luoyi_guard'), 'V9.2 ai_luoyi_guard respawns after 45 days');

  // Save/load round-trip
  const pack = { sim: sim.exportState(), actors: actors.exportActorsState(), events: events.exportState(), warLedger: ledger.export() };
  const sim2 = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  const actors2 = new window.HedongActors.ActorsManager(sim2, null);
  assert.ok(sim2.importState(pack.sim));
  assert.ok(actors2.importActorsState(pack.actors));
  assert.ok(actors2.actors.some((a) => a.id === 'ai_luoyi_guard'));
  console.log('[PASS] 4. All 14 AI patrols historical strength, retreat, 45d respawn & save/load round-trip');
}

console.log('ALL PATROL REWORK & LEVY CURVE VERIFICATION CHECKS PASSED!');
