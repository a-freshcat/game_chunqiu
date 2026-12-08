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

function createSim(seedInit = 7) {
  let seed = seedInit;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const index = sim._getTerritoryIndex();
  const roadCand = [...sim.provById.values()].find((p) => {
    if (!p || !p.passable || !p.is_official_road) return false;
    return sim.previewSettlementFounding(p.id, true, { index, main: true }).ok;
  })?.id || [...sim.provById.values()].find((p) => {
    if (!p || !p.passable) return false;
    if (!sim.previewSettlementFounding(p.id, true, { index, main: true }).ok) return false;
    const z = sim.bfsGraphDist([p.id], false, 2);
    return [...z.keys()].some((id) => sim.provById.get(id)?.is_official_road);
  })?.id || sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(roadCand, 'player');
  assert.ok(ps, 'founded player settlement');
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  actors.eventEngine = events;
  ps.tier = 5;
  ps.hierarchy = 'city';
  sim.households = { core: 1400, inlaw: 0, external: 0, serf: 0 };
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 8000;
  return { sim, actors, ps };
}

// 1. Peacetime T5 split patrol prioritizes official roads, fords/bridges, and trade corridors
{
  const { sim, actors, ps } = createSim(19);
  // 清除巡区内游骑，测纯平时巡线
  actors.actors = actors.actors.filter((a) => !['nomad_raider', 'roaming_bandit', 'bandit_raider'].includes(a.role));
  const rec = actors.recruitOrUpdatePatrolGuard(120);
  assert.equal(rec.ok, true);
  const guards = actors.getPlayerPatrolGuards();
  assert.equal(guards.length, 2, 'T5 120 patrol men splits into 2 squads');

  const zone = actors._getSettlementPatrolZone(ps, 'player', sim.getPatrolRadiusForSettlement(ps), { avoidForeign: true });
  const traffic = actors._collectPatrolTrafficSets(ps, 'player', zone, false);
  assert.ok(traffic.roadSet.size > 0, 'patrol zone contains official roads');
  assert.ok(traffic.crossingSet.size + traffic.tradeSet.size > 0, 'patrol zone detects fords/bridges or trade corridors');

  const stepsByGuard = new Map(guards.map((g) => [g.id, { total: 0, traffic: 0, road: 0 }]));
  for (let d = 0; d < 25; d++) {
    const prevMap = new Map(guards.map((g) => [g.id, g.provId]));
    sim.totalDays += 1;
    actors.stepDay();
    for (const g of guards) {
      const prev = prevMap.get(g.id);
      if (g.provId !== prev) {
        const st = stepsByGuard.get(g.id);
        st.total += 1;
        if (sim.provById.get(g.provId)?.is_official_road) st.road += 1;
        if (traffic.roadSet.has(g.provId) || traffic.crossingSet.has(g.provId) || traffic.tradeSet.has(g.provId)) {
          st.traffic += 1;
        }
      }
    }
  }
  const g0 = stepsByGuard.get(guards[0].id);
  const g1 = stepsByGuard.get(guards[1].id);
  assert.ok(g0.total >= 6 && g1.total >= 6, `both T5 squads patrol actively (g0=${g0.total}, g1=${g1.total})`);
  assert.ok(g0.traffic / g0.total >= 0.55, `squad 1 covers traffic corridors (${g0.traffic}/${g0.total})`);
  assert.ok(g1.traffic / g1.total >= 0.55, `squad 2 covers traffic corridors (${g1.traffic}/${g1.total})`);
  console.log(`[PASS] 1. T5 peacetime corridor patrol (g0 traffic ${g0.traffic}/${g0.total} road ${g0.road}/${g0.total}; g1 traffic ${g1.traffic}/${g1.total} road ${g1.road}/${g1.total})`);
}

// 2. Temporary intercept off-route and immediate return to original route once threat clears
{
  const { sim, actors, ps } = createSim(23);
  actors.actors = actors.actors.filter((a) => !['nomad_raider', 'roaming_bandit', 'bandit_raider'].includes(a.role));
  actors.recruitOrUpdatePatrolGuard(120);
  const guard = actors.getPlayerPatrolGuards()[0];
  sim.totalDays += 1;
  actors.stepDay();
  const origTargets = [...guard.patrolTargets];

  const zone = actors._getSettlementPatrolZone(ps, 'player', sim.getPatrolRadiusForSettlement(ps), { avoidForeign: true });
  const offTile = [...zone.entries()].find(([pid, dist]) => dist === 3 && !origTargets.includes(pid) && sim.provById.get(pid)?.passable)?.[0];
  assert.ok(offTile, 'found off-route threat tile within 3 hops');
  const enemy = {
    id: 'test_bandit_intercept',
    name: '流寇前哨',
    faction: 'bandit',
    role: 'roaming_bandit',
    unitKey: 'unit_nomad',
    provId: offTile,
    hp: 10,
    maxHp: 10,
    morale: 55,
    maxMorale: 55,
    chariot: false,
    facing: 1,
    path: [],
    stepProgress: 0,
    banditTruces: {},
    banditRaidCooldowns: {},
    carryingLoot: { grain: 0, wealth: 0 },
  };
  actors.actors.push(enemy);
  sim.totalDays += 1;
  actors.stepDay();
  assert.equal(guard.targetActorId, enemy.id, 'guard leaves patrol route to intercept threat');
  assert.ok(guard.path.length > 0 && guard.path.at(-1) === offTile, 'guard path targets off-route enemy');

  // Enemy leaves / is cleared mid-pursuit before guard arrives
  actors.actors = actors.actors.filter((a) => a.id !== enemy.id);
  sim.totalDays += 1;
  actors.stepDay();
  assert.equal(guard.targetActorId, null, 'intercept lock cleared immediately when threat clears');
  assert.deepEqual(guard.patrolTargets, origTargets, 'original patrol route preserved');
  assert.ok(guard.path.length > 0 && origTargets.includes(guard.path.at(-1)), `guard immediately plots path back to original route waypoint (dest=${guard.path.at(-1)})`);
  console.log('[PASS] 2. Off-route threat interception and immediate return to original route');
}

// 3. Player custom waypoints override T5 default sector split routes and survive rebuilds
{
  const { sim, actors, ps } = createSim(31);
  actors.actors = actors.actors.filter((a) => !['nomad_raider', 'roaming_bandit', 'bandit_raider'].includes(a.role));
  actors.recruitOrUpdatePatrolGuard(120);
  const zone = actors._getSettlementPatrolZone(ps, 'player', sim.getPatrolRadiusForSettlement(ps), { avoidForeign: true });
  const wps = [...zone.entries()]
    .filter(([pid, d]) => d >= 3 && d <= 8 && pid !== ps.anchor_id && sim.provById.get(pid)?.passable)
    .slice(0, 3)
    .map(([pid]) => pid);
  assert.equal(wps.length, 3, 'selected 3 custom waypoints');
  sim.customPatrolWaypoints = [...wps];
  assert.equal(actors.applyPlayerCustomPatrolRoute(), true);

  const expected = [ps.anchor_id, ...wps];
  for (const g of actors.getPlayerPatrolGuards()) {
    assert.deepEqual(g.patrolTargets, expected, 'custom waypoints keep exact manual order on T5 split squad');
  }

  // Trigger rebuild via passability version bump and syncPatrolGuardFromLabor
  sim._passabilityVersion = (sim._passabilityVersion || 0) + 1;
  actors.syncPatrolGuardFromLabor();
  sim.totalDays += 1;
  actors.stepDay();
  for (const g of actors.getPlayerPatrolGuards()) {
    assert.deepEqual(g.patrolTargets, expected, 'custom waypoints preserved across split rebuild and stepDay');
  }

  // Resetting manual route restores distinct T5 sector routes
  sim.customPatrolWaypoints = [];
  actors.applyPlayerCustomPatrolRoute();
  const sigs = new Set(actors.getPlayerPatrolGuards().map((g) => g.patrolTargets.join(',')));
  assert.equal(sigs.size, 2, 'resetting manual route restores distinct T5 sector corridor routes');
  console.log('[PASS] 3. Manual custom waypoints priority on T5 split squads and clean reset');
}

// 4. Even on an off-road T5 founding site (cand=8228), non-anchor stops prefer traffic corridors
{
  let seed = 19;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const offSite = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(offSite, 'player');
  assert.ok(ps);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  ps.tier = 5;
  ps.hierarchy = 'city';
  sim.households = { core: 1400, inlaw: 0, external: 0, serf: 0 };
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 5000;
  actors.recruitOrUpdatePatrolGuard(120);
  const zone = actors._getSettlementPatrolZone(ps, 'player', sim.getPatrolRadiusForSettlement(ps), { avoidForeign: true });
  const traffic = actors._collectPatrolTrafficSets(ps, 'player', zone, false);
  for (const g of actors.getPlayerPatrolGuards()) {
    const nonAnchor = g.patrolTargets.filter((t) => t !== ps.anchor_id);
    assert.ok(nonAnchor.length >= 1);
    for (const stopId of nonAnchor) {
      assert.ok(
        traffic.roadSet.has(stopId) || traffic.crossingSet.has(stopId) || traffic.tradeSet.has(stopId),
        `off-road base stop ${stopId} still targets road/crossing/trade corridor`
      );
    }
  }
  console.log('[PASS] 4. Off-road T5 settlement non-anchor patrol stops all target traffic corridors');
}

console.log('verify_dev5_t5_patrol_routes: ALL PASS');
