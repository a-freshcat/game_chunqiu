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
  'data/events_v5_108.js',
  'data/companion_start.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/war_ledger.js',
  'js/companion_campaign.js',
  'js/companion_agent.js',
]) {
  const full = path.join(root, file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

function createMockTransport() {
  const store = { state: null, command: null, receipt: null };
  const transport = async (url, opts = {}) => {
    const m = String(url).match(/\/api\/bridge\/(state|command|receipt|ping)$/);
    if (!m) return { ok: false, status: 404, text: async () => '' };
    const ch = m[1];
    const method = (opts.method || 'GET').toUpperCase();
    if (method === 'GET') {
      if (store[ch] === null) return { ok: true, status: 204, text: async () => '' };
      return { ok: true, status: 200, text: async () => JSON.stringify(store[ch]) };
    }
    if (method === 'POST' || method === 'PUT') {
      store[ch] = opts.body ? JSON.parse(opts.body) : null;
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    }
    if (method === 'DELETE') {
      store[ch] = null;
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    }
    return { ok: false, status: 405, text: async () => '' };
  };
  return { store, transport };
}

const FIXTURE_SEED = Number(process.env.HEDONG_DEV3_TEST_SEED ?? 20261205);
assert.ok(Number.isInteger(FIXTURE_SEED) && FIXTURE_SEED >= 0 && FIXTURE_SEED <= 0xffffffff);

function makeWorld() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  let rng = FIXTURE_SEED;
  sim.randomSource = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 0x100000000;
  };
  sim.initCampaign('farm', 'easy', { companionSandbox: true, companionRoute: 'farm' });
  const playerTile = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(playerTile, 'player'));
  const actors = new HedongActors.ActorsManager(sim, null);
  const events = new HedongEvents.EventEngine(sim, actors, null);
  const ledger = new HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  const camp = new HedongCompanion.SandboxCompanionCampaign(sim, actors, events, ledger, {
    personaCard: { name: '艾豆', style: '稳健经营', confirmed: true },
    controlMode: 'bridge',
  });
  const { store, transport } = createMockTransport();
  const agent = new HedongCompanionAgent.ExternalBridgeAgent(camp, () => {}, transport, 60000);
  // Found companion seat
  const cands = sim.getSeatFoundingCandidates('companion', { limit: 6 });
  assert.ok(cands.length > 0);
  const placed = camp.execute('companion', { id: 'found_settlement', target: cands[0].tileId, name: '艾豆邑' });
  assert.ok(placed.ok, placed.message);
  sim.setSpeed(1);
  return { sim, actors, events, ledger, camp, agent, store };
}

(async () => {
  // 1. Directional scouting: compass + distance + ETA, discovery vs no-discovery, blocked, lastSeen, save/load dedup
  {
    const { sim, actors, camp } = makeWorld();
    // Human player directional scout
    sim.labor.recon = 1;
    actors.syncPlayerReconUnits({ quiet: true });
    const playerScout = actors.actors.find((a) => a.faction === 'player' && a.role === 'player_scout' && a.hp > 0);
    assert.ok(playerScout, 'Expected a player scout after assigning recon labor');
    const directions = Object.entries({ E: '东', SE: '东南', S: '南', SW: '西南', W: '西', NW: '西北', N: '北', NE: '东北' });
    const maxDist = Number.isFinite(playerScout.maxExploreRadius)
      ? Math.min(12, Math.max(5, playerScout.maxExploreRadius)) : 12;
    const reachable = directions.find(([key]) => actors.findDirectionalScoutTarget(playerScout, key, {
      exploredSet: sim.exploredProvIds, maxDist, minDist: 3,
    }));
    assert.ok(reachable, 'Fixture must have a reachable scouting direction');
    const [dirKey, dirLabel] = reachable;
    const pDir = actors.dispatchDirectionalScout(dirKey, playerScout.id);
    assert.ok(pDir.ok, pDir.msg);
    assert.equal(pDir.target.direction, dirLabel);
    assert.ok(pDir.target.distance >= 1);

    // Companion scout: allocate 1 recon
    assert.ok(sim.shiftSeatLabor('companion', 'farm', 'recon', 1).ok);
    camp.syncCompanionScout();
    const scoutActions = camp.actions('companion').filter((a) => a.id === 'scout_move');
    assert.ok(scoutActions.length > 0, 'Expected directional scout_move actions');
    for (const a of scoutActions) {
      assert.match(a.label, /^向(东|东南|南|西南|西|西北|北|东北)探查，约 \d+ 格，预计 \d+ 日/);
      assert.ok(!/#\d+/.test(a.label), `Label must not use raw tile ID as direction: ${a.label}`);
    }

    // Dispatch 1: WITH discovery (place a visible foreign unit at target & move scout there)
    const act1 = scoutActions[0];
    const r1 = camp.execute('companion', act1);
    assert.ok(r1.ok, r1.message);
    assert.ok(camp.state.structuredEvents.some((e) => e.type === 'scout_departed'));
    const sc = actors.actors.find((u) => u.id === 'sandbox_companion_scout');
    assert.ok(sc);
    const foreignUnit = {
      id: 'test_foreign_unit_1',
      name: '河东游骑',
      faction: 'enemy',
      role: 'raider',
      provId: act1.target,
      hp: 10,
      maxHp: 10,
    };
    actors.actors.push(foreignUnit);
    sc.provId = act1.target;
    sc.path = [];
    camp.step();
    const discEvents = camp.state.structuredEvents.filter((e) => e.type === 'scout_discovered' && e.detail?.id === 'test_foreign_unit_1');
    assert.equal(discEvents.length, 1);
    const arr1 = camp.state.structuredEvents.findLast((e) => e.type === 'scout_arrived');
    assert.ok(arr1 && arr1.summary.includes('河东游骑'));

    // Foreign unit leaves vision -> lastSeenUnits preserves lastPlace & lastDay, does NOT leak new location
    const farProv = [...sim.provById.values()].find((p) => p.passable && !camp.visible.has(p.id) && p.id !== act1.target);
    assert.ok(farProv);
    const seenDay = sim.totalDays;
    sim.totalDays += 5;
    foreignUnit.provId = farProv.id;
    camp.updateSight(true);
    const obsAfterLeave = camp.observe('companion', true);
    const lastSeen = obsAfterLeave.lastSeenUnits.find((u) => u.id === 'test_foreign_unit_1');
    assert.ok(lastSeen, 'Expected unit in lastSeenUnits');
    assert.equal(lastSeen.lastDay, seenDay, 'lastDay must stay frozen after leaving vision');

    // Dispatch 2: NO discovery -> reports empty arrival
    const scoutActions2 = camp.actions('companion').filter((a) => a.id === 'scout_move');
    assert.ok(scoutActions2.length > 0);
    const act2 = scoutActions2[0];
    // Establish a previously surveyed destination using the same seat vision rules as arrival.
    // Revisiting that surveyed area must not report a new settlement OR a new unit.
    const r2 = camp.execute('companion', act2);
    assert.ok(r2.ok, r2.message);
    const mission2 = camp.state.scoutMission;
    assert.ok(mission2, 'Expected a second scouting mission');
    // Seed the previously surveyed area without logging discoveries on this mission.
    camp.state.scoutMission = null;
    const previousProv = sc.provId;
    sc.provId = act2.target;
    camp.updateSight(false);
    sc.provId = previousProv;
    camp.updateSight(false);
    camp.state.scoutMission = mission2;
    const arrivalCount = camp.state.structuredEvents.filter((e) => e.type === 'scout_arrived').length;
    sc.provId = act2.target;
    sc.path = [];
    camp.step();
    assert.equal(camp.state.structuredEvents.filter((e) => e.type === 'scout_arrived').length, arrivalCount + 1);
    const arr2 = camp.state.structuredEvents.findLast((e) => e.type === 'scout_arrived');
    assert.ok(arr2 && arr2.summary.includes('在本次可见范围内未发现新聚落或部队'));

    // Blocked mid-way -> reports scout_blocked, NEVER misreports scout_arrived
    const arrCountBefore = camp.state.structuredEvents.filter((e) => e.type === 'scout_arrived').length;
    camp.state.scoutMission = {
      unitId: sc.id,
      targetId: -99999,
      dirKey: 'E',
      direction: '东',
      distance: 6,
      etaDays: 8,
      startDay: sim.totalDays,
      discoveredDuringMission: [],
    };
    sc.path = [];
    camp.step();
    assert.equal(camp.state.structuredEvents.filter((e) => e.type === 'scout_arrived').length, arrCountBefore);
    assert.ok(camp.state.structuredEvents.some((e) => e.type === 'scout_blocked'));

    // Save & reload -> must NOT re-emit discovery for test_foreign_unit_1
    const savedCamp = camp.export();
    camp.reset(savedCamp);
    foreignUnit.provId = sc.provId;
    camp.updateSight(true);
    const discAfterReload = camp.state.structuredEvents.filter((e) => e.type === 'scout_discovered' && e.detail?.id === 'test_foreign_unit_1');
    assert.equal(discAfterReload.length, 1, 'Reload must not duplicate discovery event');
    console.log('[PASS] 1. Directional scout (player + companion), discovery/empty/blocked, lastSeen, reload dedup');
  }

  // 2. Split state_update vs non-blocking turn vs blocking turn + supersede + skip + expired action rejection
  {
    const { sim, camp, agent, store } = makeWorld();
    sim.setSpeed(2);
    // As in play, acknowledge any genuine discoveries made during initial founding
    // before testing a quiet cadence. They must be a non-blocking event, not silence.
    if (camp.state.pendingNonBlockingReasons.length) {
      await agent.tick(false);
      const foundingDiscovery = camp.state.bridge.pendingTurn;
      assert.ok(foundingDiscovery && !foundingDiscovery.blocking);
      assert.equal(foundingDiscovery.reason, 'scout_discovered');
      assert.equal(sim.speed, 2);
      const ack = await agent.submitCommand({
        sessionId: camp.state.bridge.sessionId,
        turnId: foundingDiscovery.turnId,
        action: null,
      });
      assert.ok(ack.ok);
    }
    // Routine review #1 & #2 with no major event -> must NOT pause, must NOT create pendingTurn
    sim.totalDays += 35;
    await agent.tick(false);
    assert.equal(sim.speed, 2, 'Routine review 1 must NOT pause player');
    assert.equal(camp.state.bridge.pendingTurn, null);
    assert.equal(store.state.kind, 'state_update');
    assert.equal(store.state.turnId, null);

    sim.seasonCount += 1;
    await agent.tick(false);
    assert.equal(sim.speed, 2, 'Routine review 2 must NOT pause player');
    assert.equal(camp.state.bridge.pendingTurn, null);

    // A fresh visible encounter should enqueue a real non-blocking turn just once.
    const { anchor_id: homeTile } = camp.getAiSettlement();
    camp.actors.actors.push({
      id: 'test_bridge_foreign_unit', name: '测试来骑', faction: 'enemy',
      role: 'raider', provId: homeTile, hp: 10, maxHp: 10,
    });
    camp.updateSight(true);
    await agent.tick(false);
    const discovered = camp.state.bridge.pendingTurn;
    assert.ok(discovered && !discovered.blocking);
    assert.equal(discovered.reason, 'scout_discovered');
    assert.equal(sim.speed, 2);
    const seen = await agent.submitCommand({
      sessionId: camp.state.bridge.sessionId,
      turnId: discovered.turnId,
      action: null,
    });
    assert.ok(seen.ok);
    camp.updateSight(true);
    await agent.tick(false);
    assert.equal(camp.state.bridge.pendingTurn, null, 'Already-seen unit must not open another turn');

    // Player sends normal chat message -> non-blocking turn, player still NOT paused
    camp.establishContact();
    assert.ok(camp.post('player', '你好艾豆，先稳粮。').ok);
    await agent.tick(false);
    assert.equal(sim.speed, 2, 'Normal player message must NOT pause player');
    assert.ok(camp.state.bridge.pendingTurn, 'Expected non-blocking pendingTurn');
    assert.equal(camp.state.bridge.pendingTurn.blocking, false);
    const nonBlockTurnId = camp.state.bridge.pendingTurn.turnId;

    // Blocking event (player clicks '等外部陪玩行动') supersedes non-blocking turn & pauses
    await agent.requestTurn('manual_wait', { blocking: true });
    assert.equal(sim.speed, 0, 'Manual wait MUST pause clock');
    const blockTurnId = camp.state.bridge.pendingTurn.turnId;
    assert.ok(blockTurnId > nonBlockTurnId, 'Blocking turn must supersede old non-blocking turn');

    // Late reply to superseded turn MUST be rejected
    const lateSup = await agent.submitCommand({
      sessionId: camp.state.bridge.sessionId,
      turnId: nonBlockTurnId,
      action: null,
      message: '迟到回复',
    });
    assert.equal(lateSup.ok, false);
    assert.equal(lateSup.code, 'superseded_turn');

    // Player clicks Skip/Continue -> resumes speed=2, late reply rejected with skipped_turn
    const skipRes = await agent.skipTurn('player_skipped');
    assert.ok(skipRes.ok);
    assert.equal(sim.speed, 2, 'Skip must restore previous speed');
    const lateSkip = await agent.submitCommand({
      sessionId: camp.state.bridge.sessionId,
      turnId: blockTurnId,
      action: null,
    });
    assert.equal(lateSkip.ok, false);
    assert.equal(lateSkip.code, 'skipped_turn');

    // Action expires while waiting in non-blocking turn -> MUST be rejected with action_expired, never run another action!
    assert.ok(camp.post('player', '帮我调整税率。').ok);
    await agent.tick(false);
    const pt = camp.state.bridge.pendingTurn;
    assert.ok(pt && !pt.blocking);
    const taxIdx = pt.actions.findIndex((a) => a.id === 'set_tax');
    assert.ok(taxIdx >= 0);
    const chosenTaxRate = pt.actions[taxIdx].target;
    // Mutate live state so that tax rate is ALREADY set (action expired!)
    sim.companionSeat.taxRate = chosenTaxRate;
    const expRes = await agent.submitCommand({
      sessionId: camp.state.bridge.sessionId,
      turnId: pt.turnId,
      action: taxIdx,
    });
    assert.equal(expRes.ok, false);
    assert.equal(expRes.code, 'action_expired');
    console.log('[PASS] 2. Routine state_update (no pause), non-blocking chat, blocking upgrade/skip, expired action rejection');
  }

  // 3. Selectable road routes + engine road events (stalled / cancelled / completed) + reload dedup
  {
    const { sim, camp, agent } = makeWorld();
    sim.setSpeed(1);
    sim.companionSeat.resources.wood = 200;
    const roadOpts = sim.getRoadConstructionOptions('companion', { limit: 4 });
    assert.ok(roadOpts.length > 0, 'Expected at least 1 road route option for companion');

    // Start road #1 with 0 road labor -> step day -> triggers ONE road_stalled event (no pause)
    const start1 = sim.executeSeatConstruction('companion', 'start_road', { targetKey: roadOpts[0].key });
    assert.ok(start1.ok, start1.msg);
    sim.stepSeatRoadProjectDay('companion');
    camp.step();
    sim.stepSeatRoadProjectDay('companion');
    camp.step();
    const stalledEvts = camp.state.structuredEvents.filter((e) => e.type === 'road_stalled');
    assert.equal(stalledEvts.length, 1, 'Stalled event must fire once, not spam daily');
    assert.equal(sim.speed, 1, 'Road stall must not force pause');

    // Cancel road #1 with 1 road labor -> labor returns to farm + road_cancelled emitted
    const farmBeforeCancel = sim.companionSeat.labor.farm;
    assert.ok(sim.shiftSeatLabor('companion', 'farm', 'road', 1).ok);
    const cancelRes = sim.executeSeatConstruction('companion', 'cancel_road');
    assert.ok(cancelRes.ok, cancelRes.msg);
    camp.step();
    assert.equal(sim.companionSeat.labor.road, 0);
    assert.equal(sim.companionSeat.labor.farm, farmBeforeCancel);
    const cancelEvt = camp.state.structuredEvents.findLast((e) => e.type === 'road_cancelled');
    assert.ok(cancelEvt && cancelEvt.summary.includes('1 户修路劳力已归农'));

    // Start road #2 and complete it -> road_completed emitted once with confirmed labor destination, no pause, reload dedup
    const start2 = sim.executeSeatConstruction('companion', 'start_road', { targetKey: roadOpts[0].key });
    assert.ok(start2.ok, start2.msg);
    const farmBeforeBuild = sim.companionSeat.labor.farm;
    assert.ok(sim.shiftSeatLabor('companion', 'farm', 'road', 2).ok);
    let safety = 0;
    while (sim.companionSeat.roadProject && safety < 500) {
      sim.stepSeatRoadProjectDay('companion');
      camp.step();
      safety++;
    }
    assert.equal(sim.companionSeat.roadProject, null, 'Road project should complete');
    assert.equal(sim.companionSeat.labor.road, 0);
    assert.equal(sim.companionSeat.labor.farm, farmBeforeBuild);
    const doneEvts = camp.state.structuredEvents.filter((e) => e.type === 'road_completed');
    assert.equal(doneEvts.length, 1);
    assert.ok(doneEvts[0].summary.includes('已通'));
    assert.ok(doneEvts[0].summary.includes('2 户修路劳力已归农'));
    await agent.tick(false);
    assert.equal(sim.speed, 1, 'Road completion must NOT force pause');

    // Reload save -> completion event must NOT duplicate
    const saved = camp.export();
    camp.reset(saved);
    camp.step();
    assert.equal(camp.state.structuredEvents.filter((e) => e.type === 'road_completed').length, 1);
    console.log('[PASS] 3. Selectable road routes + engine road_stalled/road_cancelled/road_completed + reload dedup');
  }

  console.log('ALL DEV3 BRIDGE, SCOUT & ROAD VERIFICATION CHECKS PASSED!');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
