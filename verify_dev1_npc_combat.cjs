'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const { loadHeadlessHud, loadGameScripts } = require(path.join(root, 'regression/headless.js'));
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);
global.__HEDONG_HEADLESS_TEST__ = true;

const fixturesDir = path.join(root, 'test-fixtures');
const manifest = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'manifest.json'), 'utf8'));
const ruiBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['rui-t3-before-hire'].file), 'utf8');
const zhouBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['zhou-coalition-before-dispatch'].file), 'utf8');

const realRandom = Math.random;
const realNow = Date.now;

function loadFixture(bytes, seed) {
  let randomState = seed >>> 0;
  const random = () => ((randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0) / 0x100000000);
  let clock = 1784000000000;
  Math.random = random;
  Date.now = () => ++clock;
  const save = JSON.parse(bytes);
  const game = HedongHUD.createGameController('farm', save.sim.difficulty, 'solo');
  assert.equal(game.sim.importState(save.sim), true);
  assert.notEqual(game.actorsMgr.importActorsState(save.actors), false);
  assert.notEqual(game.eventEngine.importState(save.events), false);
  game.ledger.reset(save.warLedger);
  game.sim.randomSource = random;
  return game;
}

function advance(game, days, opts = {}) {
  const { sim, actorsMgr: actors, eventEngine: events } = game;
  for (let day = 0; day < days; day++) {
    if (sim.pendingFloodWarning) sim.pendingFloodWarning = null;
    if (actors.pendingThreat) actors.resolveThreat('fortify');
    if (actors.pendingProtectorEvent) actors.resolveProtectorEvent('refuse');
    if (actors.getProtectedAttackNotice()) actors.resolveProtectedAttack('claim');
    if (actors.getBanditExtortionNotice()) actors.resolveBanditExtortion('fight');
    if (opts.autoConquest && actors.pendingConquest) {
      actors.pendingConquest = null;
    }
    if (opts.autoConquest && actors.pendingMajorVictory) {
      actors.pendingMajorVictory = null;
    }
    while (events.pendingEvent) {
      const event = events.pendingEvent.event;
      const choice = event.choices.findIndex((item) => events.checkChoiceReq(item).ok && events.checkChoiceAffordable(event, item).ok);
      if (choice >= 0) events.resolveChoice(choice);
      else events.pendingEvent = null;
    }
    if (opts.stopOn && opts.stopOn(game)) break;
    game.advanceOneDay({ suppressSeasonAudio: true });
  }
}

try {
  // =========================================================================
  // 1. Legacy save migration & independent merc debuff + 60d recovery + 30d alert
  // =========================================================================
  {
    const saveObj = JSON.parse(ruiBytes);
    saveObj.sim.flags = { ...(saveObj.sim.flags || {}), targetDefenseDebuff: { town_rui: 0.45 } };
    delete saveObj.sim.flags.mercDefenseDebuff;
    const game = loadFixture(JSON.stringify(saveObj), manifest.replaySeeds[0]);
    const { sim } = game;
    assert.equal(sim.getLegacyDefenseDebuff('town_rui'), 0.45, 'Legacy 45% debuff must stay 45% on load');
    assert.equal(sim.getMercDefenseDebuff('town_rui'), 0, 'New merc debuff must start at 0 on legacy load');
    assert.equal(sim.getEffectiveDefenseDebuff('town_rui'), 0.45, 'Effective debuff capped at 45%');

    // Separate test on clean target for 25% cap, 30d alert, day 20/40/60 segmented recovery
    delete sim.flags.targetDefenseDebuff.town_rui;
    const d1 = sim.applyMercDefenseDebuff('town_rui', 0.14);
    assert.equal(d1.value, 0.14);
    assert.equal(sim.isSettlementUnderMercAlert('town_rui'), true);
    assert.equal(sim.getSettlementMercAlertRemainingDays('town_rui'), 30);
    const d2 = sim.applyMercDefenseDebuff('town_rui', 0.14);
    assert.equal(d2.value, 0.25, 'Merc debuff must cap at 25%');

    advance(game, 20);
    const at20 = sim.getMercDefenseDebuff('town_rui');
    assert.ok(at20 > 0.15 && at20 < 0.19, `Expected ~16.7% at day 20, got ${at20}`);
    assert.equal(sim.isSettlementUnderMercAlert('town_rui'), true, 'Alert still active at day 20');

    advance(game, 11);
    assert.equal(sim.isSettlementUnderMercAlert('town_rui'), false, 'Alert expires after 30 days');

    advance(game, 9); // day 40
    const at40 = sim.getMercDefenseDebuff('town_rui');
    assert.ok(at40 > 0.06 && at40 < 0.10, `Expected ~8.3% at day 40, got ${at40}`);

    advance(game, 20); // day 60
    assert.equal(sim.getMercDefenseDebuff('town_rui'), 0, 'Merc debuff fully recovered at day 60');
    console.log('[PASS] 1. Legacy 45% debuff migration, 25% merc cap, 30d alert & 20/40/60d segmented recovery');
  }

  // =========================================================================
  // 2. Captive intel probabilities (25% / 50% / 0%) & incident dedup
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    const target = sim.settlementById.get('town_rui');
    const mockRaider = {
      id: 'merc_test_1',
      raidIncidentId: 'inc_dedup_1',
      hiredByPlayer: true,
      employerFaction: 'player',
      sourceCampId: 'camp_rong_dali',
      hp: 0,
    };
    const wipedRes = actors._resolveMercCaptiveIntel(mockRaider, target, 'wiped', false);
    assert.equal(wipedRes.triggered, false);
    assert.equal(wipedRes.chance, 0);

    // Deterministic roll < 0.25 triggers retreat intel once, second call deduplicated
    sim.randomSource = () => 0.10;
    mockRaider.hp = 10;
    const r1 = actors._resolveMercCaptiveIntel(mockRaider, target, 'retreat', true);
    assert.equal(r1.triggered, true);
    assert.equal(r1.chance, 0.25);
    const suzState = sim.ensureAiSuzerainState(r1.victimSeatId);
    assert.ok(suzState.cbAgainstPlayer && suzState.cbAgainstPlayer.source === 'merc_raid_intel', 'Victim gains casus belli');
    const r2 = actors._resolveMercCaptiveIntel(mockRaider, target, 'retreat', true);
    assert.equal(r2.triggered, false);
    assert.equal(r2.duplicate, true, 'Same incident intel must deduplicate');

    // Rout uses 50%
    sim.randomSource = () => 0.40;
    const r3 = actors._resolveMercCaptiveIntel({ ...mockRaider, raidIncidentId: 'inc_rout_1' }, target, 'rout', true);
    assert.equal(r3.triggered, true);
    assert.equal(r3.chance, 0.50);
    console.log('[PASS] 2. Captive intel (0% wiped / 25% retreat / 50% rout), casus belli & dedup');
  }

  // =========================================================================
  // 3. Hired raid 4 outcomes + 5-seed x 360-day T4 comparison on rui-t3-before-hire
  // =========================================================================
  {
    let soloFullBreaches = 0;
    let regWeakBreaches = 0;
    let combWeakBreaches = 0;

    for (const seed of manifest.replaySeeds) {
      // 3a. Solo merc assault vs FULL-garrison T4 town_rui
      {
        const game = loadFixture(ruiBytes, seed);
        const { sim, actorsMgr: actors } = game;
        const campIdx = sim.nomadCamps.findIndex((c) => c.id === 'camp_rong_dali');
        const target = sim.settlementById.get('town_rui');
        sim.resources.grain += 500;
        sim.resources.salt += 100;
        const beforeEvents = (sim.events || []).length;
        const h = actors.hireNomadRaid(campIdx, target.id, { mode: 'assault' });
        assert.ok(h.ok, h.msg);
        advance(game, 120, { autoConquest: true });
        const breached = (sim.events || []).some((e) => String(e).includes('雇骑破城掠返'));
        if (breached) soloFullBreaches += 1;
      }

      // 3b. Regular-only vs WEAK-defense T4 town_rui (patrols away, 50 watch vs 52 regular army)
      {
        const game = loadFixture(ruiBytes, seed);
        const { sim, actorsMgr: actors } = game;
        const target = sim.settlementById.get('town_rui');
        // Make T4 weak-defense: remove its defending patrols & place ordinary draft on cooldown so only 50 city watch remain
        actors.actors = actors.actors.filter((a) => !(a.role === 'patrol' && a.sourceSettlementId === target.id));
        sim.recordSettlementDraftSuccess(target.id);
        const reg = {
          id: `test_reg_${seed}`, name: '我方步卒', faction: 'player', role: 'player_army',
          unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: target.anchor_id,
          hp: 55, maxHp: 55, archerCount: 12, morale: 79, maxMorale: 79, chariot: false,
          ambush: false, ambushDaysLeft: 0, facing: 1, path: [], stepProgress: 0,
        };
        actors.actors.push(reg);
        actors._beginVillageSiege(reg, target);
        advance(game, 60);
        if (actors.pendingConquest?.settlement?.id === target.id || target.owner === 'player') {
          regWeakBreaches += 1;
        }
      }

      // 3c. Combined merc + regular army vs same WEAK-defense T4 town_rui
      {
        const game = loadFixture(ruiBytes, seed);
        const { sim, actorsMgr: actors } = game;
        const target = sim.settlementById.get('town_rui');
        actors.actors = actors.actors.filter((a) => !(a.role === 'patrol' && a.sourceSettlementId === target.id));
        sim.recordSettlementDraftSuccess(target.id);
        const campIdx = sim.nomadCamps.findIndex((c) => c.id === 'camp_rong_dali');
        sim.resources.grain += 500;
        sim.resources.salt += 100;
        // Pre-apply 1 merc harass debuff + merc assault reinforcement arriving alongside 52 regular army
        sim.applyMercDefenseDebuff(target.id, 0.14);
        const h = actors.hireNomadRaid(campIdx, target.id, { mode: 'assault' });
        assert.ok(h.ok);
        h.raider.provId = target.anchor_id;
        h.raider.path = [];
        const reg = {
          id: `test_reg_comb_${seed}`, name: '我方步卒', faction: 'player', role: 'player_army',
          unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: target.anchor_id,
          hp: 55, maxHp: 55, archerCount: 12, morale: 79, maxMorale: 79, chariot: false,
          ambush: false, ambushDaysLeft: 0, facing: 1, path: [], stepProgress: 0,
        };
        actors.actors.push(reg);
        actors._beginVillageSiege(reg, target);
        actors._stepMercenaryRaider(h.raider);
        advance(game, 60);
        if (actors.pendingConquest?.settlement?.id === target.id || target.owner === 'player') {
          combWeakBreaches += 1;
        }
      }
    }
    assert.ok(soloFullBreaches <= 1, `Solo merc vs full T4 must breach <= 1/5, got ${soloFullBreaches}/5`);
    assert.ok(combWeakBreaches >= 2, `Combined vs weak T4 must breach >= 2/5, got ${combWeakBreaches}/5`);
    assert.ok(combWeakBreaches >= regWeakBreaches + 1 || (combWeakBreaches === 5 && regWeakBreaches < 5),
      `Combined (${combWeakBreaches}/5) must beat regular-only (${regWeakBreaches}/5) by >= 1`);
    console.log(`[PASS] 3. 5-seed T4 comparison: soloMercFull=${soloFullBreaches}/5, regWeak=${regWeakBreaches}/5, combinedWeak=${combWeakBreaches}/5`);
  }

  // =========================================================================
  // 4. All-faction raid memory (180d window, route switch, expiry) & unified dutyTask
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    // Find a direct NPC village protected by a town
    const village = sim.settlements.find((s) => s && !s.is_reserved_slot && (s.tier || 1) <= 3 && actors._getProtectingNpcTown(s));
    assert.ok(village, 'Need a protected NPC village');
    const town = actors._getProtectingNpcTown(village);
    const neighbors = [...sim.bfsGraphDist([village.anchor_id], false, 2).keys()].filter((id) => id !== village.anchor_id);
    const routeA = [neighbors[0], village.anchor_id];
    const routeB = [neighbors[neighbors.length - 1], village.anchor_id];

    // Round 1: player attack recorded
    const pAttacker = { id: 'p_att_1', faction: 'player', role: 'player_army', targetAttackSettlementId: village.id, provId: neighbors[0], path: routeA, hp: 40 };
    const rec1 = actors._recordNpcVillageRaidMemory(village, pAttacker);
    assert.equal(rec1.hitCount, 1);
    assert.equal(rec1.sameRouteCount, 1);

    // Round 2: same route within 180d -> sameRouteCount === 2, adjusts patrol/outpost
    sim.totalDays += 30;
    const rec2 = actors._recordNpcVillageRaidMemory(village, pAttacker);
    assert.equal(rec2.sameRouteCount, 2);
    assert.ok(town.priorityGuardTileId === neighbors[0] || (sim.events || []).some((e) => String(e).includes('边防补戍')));

    // Round 3: switched route -> updates priorityGuardTileId
    sim.totalDays += 15;
    const pSwitch = { ...pAttacker, provId: routeB[0], path: routeB };
    const rec3 = actors._recordNpcVillageRaidMemory(village, pSwitch);
    assert.equal(rec3.sameRouteCount, 1);
    assert.equal(town.priorityGuardTileId, routeB[0]);

    // Round 4: >180 days later -> old strikes expire
    sim.totalDays += 190;
    const rec4 = actors._recordNpcVillageRaidMemory(village, pAttacker);
    assert.equal(rec4.hitCount, 1, 'Strikes older than 180 days must expire');

    // Unified dutyTask: single occupation + single idempotent outpost refill
    const testOp = { id: 'op_test_duty', name: '测试前哨', owner: town.owner, homeSettlementId: town.id, anchor_id: town.anchor_id, garrisonMen: 10, maxGarrison: 40, alertRadius: 3 };
    sim.frontierOutposts.push(testOp);
    const unit = { id: 'duty_u_1', role: 'outpost_relief', faction: town.owner, hp: 12, sourceSettlementId: town.id };
    assert.equal(actors.assignActorDutyTask(unit, { type: 'outpost_relief', taskId: 't1', outpostId: testOp.id, men: 12 }), true);
    assert.equal(actors.assignActorDutyTask(unit, { type: 'rally', taskId: 't2', men: 12 }), false, 'Cannot double-occupy a unit');
    assert.equal(actors.releaseActorDutyTask(unit, { survivingMen: 10, refillOutpost: true }), true);
    assert.equal(testOp.garrisonMen, 20);
    assert.equal(actors.releaseActorDutyTask(unit, { survivingMen: 10, refillOutpost: true }), false, 'Second release must be no-op');
    assert.equal(testOp.garrisonMen, 20, 'Outpost must only refill once');
    console.log('[PASS] 4. All-faction raid memory (180d window, route switch, expiry) & unified dutyTask single-refill');
  }

  // =========================================================================
  // 5. Strength-scaled punitive rallying, rations, 1500-man starvation, 7-state & vassal stock
  // =========================================================================
  {
    const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;

    // 5a. Piecewise linear rally table exact anchors
    assert.equal(sim.computePunitiveRallyDays(80), 10);
    assert.equal(sim.computePunitiveRallyDays(100), 10);
    assert.equal(sim.computePunitiveRallyDays(200), 20);
    assert.equal(sim.computePunitiveRallyDays(350), 30);
    assert.equal(sim.computePunitiveRallyDays(700), 45);
    assert.equal(sim.computePunitiveRallyDays(1000), 60);
    assert.equal(sim.computePunitiveRallyDays(1200), 72);
    assert.equal(sim.computePunitiveRallyDays(1500), 90);
    assert.equal(sim.computePunitiveRallyDays(2200), 90);

    // 5b. 350-man rally early launch when arrived men + grain meet requirement
    const quwo = sim.settlementById.get('town_quwo');
    const target = sim.settlementById.get('v_henei_zhiguan');
    sim.ensureSettlementStock(quwo).grain = 2000;
    // Remove standing off-site patrol so main punitive force spawns cleanly at town_quwo with 120 men
    actors.actors = actors.actors.filter((a) => a.id !== 'ai_quwo_patrol');
    const dispatched350 = actors.dispatchAiSuzerainExpedition({
      suzerainId: quwo.id,
      targetSettlementId: target.id,
      overrideDeployableMen: 350,
      overrideMainHp: 120,
      requiredLaunchMen: 100,
      force: true,
    });
    assert.ok(dispatched350.length > 0);
    const startDay = sim.totalDays;
    assert.equal(dispatched350[0].rallyMaxDays, 30, '350-man rally cap must be 30d');
    advance(game, 18, { stopOn: () => dispatched350[0].rallyId === null });
    assert.equal(dispatched350[0].rallyId, null, '350-man rally must launch early once arrived troops & grain satisfy threshold');
    assert.ok(sim.totalDays - startDay <= 18, 'Launched on or before day 18 (well before day 30 deadline)');

    // 5c. 1500-man cross-season rally & mid-rally starvation handling
    const jieyi = sim.settlementById.get('cap_jieyi');
    sim.ensureSettlementStock(jieyi).grain = 50; // tight grain
    const d1500 = actors.dispatchAiSuzerainExpedition({
      suzerainId: jieyi.id,
      targetSettlementId: target.id,
      overrideDeployableMen: 1500,
      overrideMainHp: 120,
      requiredLaunchMen: 900,
      force: true,
    });
    assert.ok(d1500.length > 0);
    assert.equal(d1500[0].rallyMaxDays, 90, '1500-man rally cap must be 90d');
    // Drain marchGrain to trigger mid-rally starvation -> stops summoning & withdraws/pivots cleanly
    for (const u of d1500) u.marchGrain = 5;
    advance(game, 10);
    assert.ok(d1500.every((u) => u.rallyStopSummoning || u.rallyWithdrawing || !u.rallyId), 'Starvation must stop summoning and pivot/withdraw');

    // 5d. Target-accurate vassal looting: hitting a player vassal hits local stock, NOT main resources.grain
    const vassal = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== sim.playerSettlementId && s.owner === 'player');
    if (vassal) {
      const mainBefore = sim.resources.grain;
      const vst = sim.ensureSettlementStock(vassal);
      vst.grain = 200;
      const beforeLoy = vassal.vassalLoyalty ?? 70;
      vassal.isVassal = true;
      const raider = {
        id: 'test_hostile_vassal_hit', name: '敌军测试队', faction: 'quwo', role: 'hostile',
        provId: vassal.anchor_id, hp: 30, maxHp: 30, morale: 80, maxMorale: 80,
        targetSettlementId: vassal.id, isPunitiveExpedition: true, path: [], stepProgress: 0,
      };
      actors.actors.push(raider);
      // Ensure no player army on vassal tile
      actors.actors = actors.actors.filter((a) => !(a.role === 'player_army' && a.provId === vassal.anchor_id));
      advance(game, 1);
      assert.equal(sim.resources.grain, mainBefore, 'Hitting player vassal must NOT deduct main granary');
      assert.ok(vst.grain < 200, 'Vassal local granary must be looted');
      assert.ok((vassal.vassalLoyalty ?? 70) <= beforeLoy, 'Vassal loyalty drops');
    }

    // 5e. 7-state coalition replay on clean zhou-coalition-before-dispatch
    const game7 = loadFixture(zhouBytes, manifest.replaySeeds[0]);
    advance(game7, 35);
    const factions7 = [...new Set(game7.actorsMgr.actors
      .filter((u) => u.isPunitiveExpedition && u.targetSettlementId === 'v_henei_zhiguan')
      .map((u) => u.faction))].sort();
    assert.equal(factions7.length, 7, `Expected 7 coalition states, got ${factions7.length}`);
    console.log('[PASS] 5. Scaled punitive rallying (100–1500), early launch, 1500 starvation, vassal stock & 7-state coalition');
  }

  // =========================================================================
  // 6. Save/Load round-trip with active merc raider, debuff recovery, raid memory & rally
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors, eventEngine: events, ledger } = game;
    const campIdx = sim.nomadCamps.findIndex((c) => c.id === 'camp_rong_dali');
    const target = sim.settlementById.get('town_rui');
    sim.resources.grain += 300;
    sim.resources.salt += 50;
    sim.applyMercDefenseDebuff(target.id, 0.13);
    const h = actors.hireNomadRaid(campIdx, target.id, { mode: 'assault' });
    assert.ok(h.ok);
    const saved = {
      sim: sim.exportState(),
      actors: actors.exportActorsState(),
      events: events.exportState(),
      warLedger: ledger.export(),
    };
    const reloaded = loadFixture(JSON.stringify(saved), manifest.replaySeeds[0]);
    assert.equal(reloaded.sim.getMercDefenseDebuff(target.id), 0.13);
    assert.equal(reloaded.sim.getSettlementMercAlertRemainingDays(target.id), 30);
    const loadedRaider = reloaded.actorsMgr.actors.find((a) => a.id === h.raider.id);
    assert.ok(loadedRaider && loadedRaider.raidMode === 'assault' && loadedRaider.targetSettlementUid === target.entityUid);
    console.log('[PASS] 6. Save/load round-trip preserves merc raider, debuff recovery, alert & target UID');
  }

  // =========================================================================
  // 7. Part 4: Frontier nomad heat (180d escalate/cool), organized warning, retarget & reload dedup
  // =========================================================================
  {
    const northBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['north-frontier-day1'].file), 'utf8');
    const dongBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['dongshan-frontier-day1'].file), 'utf8');
    const hexiBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['hexi-frontier-day1'].file), 'utf8');
    for (const [label, bytes] of [['north', northBytes], ['dongshan', dongBytes], ['hexi', hexiBytes]]) {
      const g = loadFixture(bytes, manifest.replaySeeds[0]);
      assert.equal(g.sim.totalDays, 1, `${label} fixture loaded`);
    }

    const game = loadFixture(northBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors, eventEngine: events, ledger } = game;

    // 7a. Heat escalation: empty run does NOT count; 2 effective plunders within 180d escalate; 2 repels cool down
    sim.recordFrontierNomadOutcome('north', { kind: 'plunder', raidId: 'empty_1', grain: 0, wealth: 0, hh: 0 });
    assert.equal(sim.getFrontierNomadHeat('north').effectivePlunderCount, 0, 'Empty plunder must not count');
    sim.recordFrontierNomadOutcome('north', { kind: 'plunder', raidId: 'eff_1', grain: 25, wealth: 10, hh: 2 });
    sim.recordFrontierNomadOutcome('north', { kind: 'plunder', raidId: 'eff_1', grain: 25, wealth: 10, hh: 2 }); // duplicate
    assert.equal(sim.getFrontierNomadHeat('north').effectivePlunderCount, 1, 'Duplicate raidId must not double-count');
    assert.equal(sim.getFrontierNomadHeat('north').escalated, false);
    sim.recordFrontierNomadOutcome('north', { kind: 'plunder', raidId: 'eff_2', grain: 30, wealth: 0, hh: 1 });
    assert.equal(sim.getFrontierNomadHeat('north').escalated, true, '2 effective plunders within 180d must escalate');
    sim.recordFrontierNomadOutcome('north', { kind: 'repel', raidId: 'rep_1' });
    sim.recordFrontierNomadOutcome('north', { kind: 'repel', raidId: 'rep_2' });
    assert.equal(sim.getFrontierNomadHeat('north').escalated, false, '2 repels within 180d must cool down');

    // 7b. Organized cavalry warning: recon coverage -> advance warning, retarget update, strength surge, zero-replay on reload
    const ps = sim.settlementById.get(sim.playerSettlementId);
    const farPath = [...sim.bfsGraphDist([ps.anchor_id], false, 8).entries()].filter(([, d]) => d === 8).map(([id]) => id);
    const startTile = farPath[0];
    const pathToHome = actors.findPathAStar(startTile, ps.anchor_id, false, { maxExpand: 1200 });
    assert.ok(pathToHome.length >= 6);
    // Ensure player recon covers startTile
    sim.visibleProvIds.add(startTile);
    const expId = 'exp_warn_test';
    sim.nomadExpeditions.push({
      id: expId,
      campId: sim.nomadCamps[0].id,
      phase: 'march',
      courtCall: true,
      goal: { kind: 'settlement', id: ps.id, uid: ps.entityUid, name: ps.name },
      marchUntil: sim.totalDays + 60,
    });
    const cav = {
      id: 'cav_warn_1', name: '王庭精骑', faction: 'di_tribes', role: 'nomad_raider',
      nomadExpeditionId: expId, nomadState: 'raiding', sourceCampId: sim.nomadCamps[0].id,
      unitKey: 'unit_nomad', spriteType: 'unit_nomad', provId: startTile,
      hp: 80, maxHp: 80, morale: 90, maxMorale: 90, path: pathToHome, stepProgress: 0,
    };
    actors.actors.push(cav);
    const topBefore = (sim.events || [])[0] || '';
    actors._stepOrganizedNomadWarnings();
    const w1 = sim.activeNomadWarnings[`exp_${expId}`];
    assert.ok(w1 && w1.targetId === ps.id && w1.unbribable === true && w1.etaDays >= 5, `Expected 5+ day warning, got ${JSON.stringify(w1)}`);
    assert.ok((sim.events || [])[0] !== topBefore && String(sim.events[0]).includes('成编骑军预警') && String(sim.events[0]).includes('不可赎买'));

    // Strength surge update
    cav.hp = 140;
    const topBeforeSurge = (sim.events || [])[0] || '';
    actors._stepOrganizedNomadWarnings();
    assert.ok((sim.events || [])[0] !== topBeforeSurge && String(sim.events[0]).includes('敌骑增兵预警'));

    // Save/load: warning must NOT replay duplicate alert
    const saved = {
      sim: sim.exportState(),
      actors: actors.exportActorsState(),
      events: events.exportState(),
      warLedger: ledger.export(),
    };
    const reloaded = loadFixture(JSON.stringify(saved), manifest.replaySeeds[0]);
    const topReloadBefore = (reloaded.sim.events || [])[0] || '';
    reloaded.actorsMgr._stepOrganizedNomadWarnings();
    assert.equal((reloaded.sim.events || [])[0] || '', topReloadBefore, 'Reload must not replay already-issued warning');
    console.log('[PASS] 7. Part 4 frontier nomad heat (180d escalate/cool), organized warning, surge & reload zero-replay');
  }

  console.log('\nALL DEV1 (PARTS 1–4) NPC COMBAT & DEFENSE CHECKS PASSED!');
} finally {
  Math.random = realRandom;
  Date.now = realNow;
}
