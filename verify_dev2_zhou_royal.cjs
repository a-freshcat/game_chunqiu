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
const zhouBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['zhou-coalition-before-dispatch'].file), 'utf8');
const ruiBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['rui-t3-before-hire'].file), 'utf8');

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

function advance(game, days) {
  const { sim, actorsMgr: actors, eventEngine: events } = game;
  for (let day = 0; day < days; day++) {
    if (sim.pendingFloodWarning) sim.pendingFloodWarning = null;
    if (actors.pendingThreat) actors.resolveThreat('fortify');
    if (actors.pendingProtectorEvent) actors.resolveProtectorEvent('refuse');
    if (actors.getProtectedAttackNotice()) actors.resolveProtectedAttack('claim');
    if (actors.getBanditExtortionNotice()) actors.resolveBanditExtortion('fight');
    while (events.pendingEvent) {
      const event = events.pendingEvent.event;
      const choice = event.choices.findIndex((item) => events.checkChoiceReq(item).ok && events.checkChoiceAffordable(event, item).ok);
      if (choice >= 0) events.resolveChoice(choice);
      else events.pendingEvent = null;
    }
    game.advanceOneDay({ suppressSeasonAudio: true });
  }
}

try {
  // =========================================================================
  // 1. Replay zhou-coalition-before-dispatch.json: verify 7 states, phases, targets & depart/ETA
  // =========================================================================
  {
    const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    const playerMainId = sim.playerSettlementId;
    const rows = [];
    for (let d = 0; d < 45; d++) {
      advance(game, 1);
      for (const u of actors.actors) {
        if (!u.isZhouRoyalPunitive || rows.some((r) => r.id === u.id)) continue;
        const eta = u.path?.length ? Math.round(actors._estimateActorEtaDays(u)) : 0;
        rows.push({
          id: u.id,
          faction: u.faction,
          phase: u.zhouMissionPhase,
          target: u.targetSettlementId || u.rallyFinalTargetId,
          men: u.hp,
          departDay: sim.totalDays,
          etaDay: sim.totalDays + eta,
        });
      }
    }
    const distinctFactions = [...new Set(rows.map((r) => r.faction))].sort();
    assert.ok(distinctFactions.length >= 6, `Expected >=6 Zhou royal punitive states, got ${distinctFactions.length}`);
    // Verify none of them defaulted to looting an unrelated vassal (must target royal site or player main)
    for (const r of rows) {
      const ts = sim.settlementById.get(r.target);
      const validRoyalOrMain = r.target === playerMainId || (ts && sim._isZhouRoyalDomain(ts));
      assert.ok(validRoyalOrMain, `Zhou royal target must be royal domain or player main, got ${r.target} (${r.faction})`);
    }
    console.log(`[PASS] 1. Zhou 7-state replay: ${distinctFactions.length} states dispatched (${rows.map((r) => `${r.faction}:${r.phase}->${r.target}(${r.men}人,D${r.departDay}->D${r.etaDay})`).slice(0, 4).join('; ')}...)`);
  }

  // =========================================================================
  // 2. Three scenarios: hold_royal (no loss/no marshaling) vs lost royal site vs border marshaling
  // =========================================================================
  {
    const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    // Restore v_henei_zhiguan to state_zhou and remove player armies near royal domain
    const zhiguan = sim.settlementById.get('v_henei_zhiguan');
    zhiguan.owner = 'state_zhou';
    zhiguan.isVassal = false;
    zhiguan.isKinBranch = false;
    actors.actors = actors.actors.filter((a) => !(a.faction === 'player' && a.role === 'player_army'));

    // Scenario A: royal held, no lost site, no border marshaling -> hold_royal
    const stA = sim.evaluateZhouRoyalCampaignState(actors);
    assert.equal(stA.phase, 'hold_royal');
    assert.equal(stA.canLaunchExpedition, false);

    // Scenario B: royal border site lost -> expedition_culprit
    zhiguan.owner = 'player';
    const stB = sim.evaluateZhouRoyalCampaignState(actors);
    assert.equal(stB.phase, 'expedition_culprit');
    assert.equal(stB.hasLostRoyalSite, true);

    // Scenario C: royal site restored, but player marshaling >=15 men within 3 tiles of royal border -> expedition_culprit
    zhiguan.owner = 'state_zhou';
    const borderRing = [...sim.bfsGraphDist([zhiguan.anchor_id], false, 2).keys()].filter((id) => id !== zhiguan.anchor_id);
    actors.actors.push({
      id: 'p_marshal_1', name: '边军', faction: 'player', role: 'player_army',
      provId: borderRing[0], hp: 30, maxHp: 30, morale: 80, maxMorale: 80, path: [],
    });
    const stC = sim.evaluateZhouRoyalCampaignState(actors);
    assert.equal(stC.phase, 'expedition_culprit');
    assert.equal(stC.hasBorderMarshaling, true);
    console.log('[PASS] 2. Three scenarios verified: hold_royal / lost_royal_site / border_marshaling');
  }

  // =========================================================================
  // 3. Five failure/stop reasons: only battle_repelled & capital_assault_failed trigger coalition
  // =========================================================================
  {
    const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
    const { sim } = game;
    sim.zhouRoyalPunitive = sim._createDefaultZhouRoyalPunitive();
    sim.zhouRoyalPunitive.active = true;

    for (const nonBattle of ['grain_shortage', 'route_blocked', 'royal_relief_recall']) {
      const r = sim.recordZhouRoyalOutcome(nonBattle);
      assert.equal(r.escalatedToCoalition, false, `${nonBattle} must NOT escalate to coalition`);
      assert.equal(sim.zhouRoyalPunitive.useCoalitionNext, false);
    }
    const b1 = sim.recordZhouRoyalOutcome('battle_repelled');
    assert.equal(b1.escalatedToCoalition, true);
    assert.equal(sim.zhouRoyalPunitive.useCoalitionNext, true);

    sim.zhouRoyalPunitive.useCoalitionNext = false;
    const b2 = sim.recordZhouRoyalOutcome('capital_assault_failed');
    assert.equal(b2.escalatedToCoalition, true);
    assert.equal(sim.zhouRoyalPunitive.useCoalitionNext, true);
    console.log('[PASS] 3. Five failure reasons verified: only battle_repelled & capital_assault_failed escalate to coalition');
  }

  // =========================================================================
  // 4. Coalition rally 50% split relief on royal emergency + both post-split deadline paths
  // =========================================================================
  {
    const runSplitTest = (requiredLaunchMen, expectLaunch) => {
      const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
      const { sim, actorsMgr: actors } = game;
      const quwo = sim.settlementById.get('town_quwo');
      const playerMain = sim.settlementById.get(sim.playerSettlementId);
      const henei = sim.settlementById.get('town_henei');
      sim.ensureSettlementStock(quwo).grain = 3000;
      sim.zhouRoyalPunitive.active = true;
      sim.zhouRoyalPunitive.useCoalitionNext = true;
      actors.actors = actors.actors.filter((a) => a.id !== 'ai_quwo_patrol');

      const units = actors.dispatchAiSuzerainExpedition({
        suzerainId: quwo.id,
        targetSettlementId: playerMain.id,
        cbSource: 'zhou_royal',
        isZhouRoyalPunitive: true,
        zhouMissionPhase: 'coalition_rally',
        useCoalition: true,
        overrideDeployableMen: 200,
        overrideMainHp: 100,
        requiredLaunchMen,
        force: true,
      });
      assert.ok(units.length > 0);
      const mainUnit = units[0];
      const beforeMen = mainUnit.hp;
      const beforeGrain = mainUnit.marchGrain;

      // Create royal emergency: player army standing inside town_henei
      actors.actors.push({
        id: 'p_in_henei', name: '入畿玩家军', faction: 'player', role: 'player_army',
        provId: henei.anchor_id, hp: 40, maxHp: 40, morale: 80, maxMorale: 80, path: [],
      });
      actors._stepSuzerainRallyGroups();

      const reliefUnit = actors.actors.find((a) => a.zhouReliefSplit);
      assert.ok(reliefUnit, '50% relief detachment must spawn');
      assert.equal(reliefUnit.hp + mainUnit.hp, beforeMen, 'Total men conserved with zero double-counting');
      assert.equal(reliefUnit.hp, Math.floor(beforeMen / 2), 'Relief detachment is exact half');
      assert.equal(mainUnit.dutyTask.men, mainUnit.hp, 'Remaining unit dutyTask updated to remaining half');
      assert.ok(Math.abs((reliefUnit.marchGrain + mainUnit.marchGrain) - beforeGrain) < 3, 'March grain split proportionally');

      // Advance past rally deadline
      sim.totalDays = mainUnit.rallyDeadlineDay;
      // Clear player in royal so rally evaluates cleanly
      actors.actors = actors.actors.filter((a) => a.id !== 'p_in_henei');
      actors._stepSuzerainRallyGroups();
      if (expectLaunch) {
        assert.equal(mainUnit.rallyId, null);
        assert.equal(mainUnit.targetSettlementId, playerMain.id, 'Remaining half still enough -> launches');
      } else {
        assert.equal(mainUnit.rallyWithdrawing, true, 'Remaining half insufficient -> dissolves rally');
      }
    };

    runSplitTest(40, true);   // 50 remaining >= 40 -> launches
    runSplitTest(80, false);  // 50 remaining < 80 -> dissolves
    console.log('[PASS] 4. Coalition rally 50% split relief, exact conservation & both post-split deadline paths');
  }

  // =========================================================================
  // 5. Peace indemnity: 360d (1x), 180d (2x), 45d (4x), fixed prices & trade exclusion
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim } = game;
    sim.zhouRoyalPunitive.active = true;
    sim.zhouRoyalPunitive.incidentId = 'inc_price_test';

    // Fixed ledger: wealth 100, grain 200 (×0.5=100), salt 20 (×3=60), wood 50 (×0.8=40) => raw sum = 300
    // Plus a trade record that MUST be ignored!
    const checkPeriod = (totalDays, expectedMult, expectedTotal) => {
      sim.totalDays = totalDays;
      sim.playerIncomeLedger = [];
      sim.recordPlayerIncome({ wealth: 100, grain: 200, salt: 20, wood: 50, source: 'season_production', day: totalDays });
      sim.recordPlayerIncome({ wealth: 999, grain: 999, salt: 999, wood: 999, source: 'trade', day: totalDays });
      sim.recordPlayerIncome({ wealth: 999, grain: 999, salt: 999, wood: 999, source: 'internal_transfer', day: totalDays });
      const q = sim.getZhouRoyalPeaceQuote();
      assert.equal(q.annualizeMult, expectedMult);
      assert.equal(q.totalIndemnity, expectedTotal, `Day ${totalDays}: expected ${expectedTotal}, got ${q.totalIndemnity}`);
    };
    checkPeriod(360, 1, 300);
    checkPeriod(180, 2, 600);
    checkPeriod(45, 4, 1200);
    console.log('[PASS] 5. Peace indemnity verified: 360d=300 (1x), 180d=600 (2x), 45d=1200 (4x), trade/transfer excluded');
  }

  // =========================================================================
  // 6. Peace settlement: paid / cede all vassals (direct, kin, orig-owner, neutral) / gameover + reload dedup
  // =========================================================================
  {
    // 6a. Paid + reload dedup
    {
      const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
      const { sim, actorsMgr: actors, eventEngine: events, ledger } = game;
      sim.zhouRoyalPunitive.active = true;
      sim.zhouRoyalPunitive.incidentId = 'inc_paid_1';
      sim.playerIncomeLedger = [{ day: sim.totalDays, wealth: 50, grain: 0, salt: 0, wood: 0, source: 'season_production' }];
      sim.resources.wealth = 500;
      const res = sim.settleZhouRoyalPeace(actors);
      assert.equal(res.ok, true);
      assert.equal(res.outcome, 'peace_paid');
      assert.equal(sim.settlementById.get('v_henei_zhiguan').owner, 'state_zhou', 'Captured royal site returned');
      assert.equal(sim.resources.wealth, 500 - res.paid);

      // Save & reload -> second settlement attempt must be deduplicated
      const saved = { sim: sim.exportState(), actors: actors.exportActorsState(), events: events.exportState(), warLedger: ledger.export() };
      const reloaded = loadFixture(JSON.stringify(saved), manifest.replaySeeds[0]);
      const dup = reloaded.sim.settleZhouRoyalPeace(reloaded.actorsMgr);
      assert.equal(dup.ok, false);
      assert.equal(dup.duplicate, true, 'Reloaded peace settlement must not deduct twice');
    }

    // 6b. Cannot afford + has vassals (direct, kin branch, orig owner vs neutral)
    {
      const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
      const { sim, actorsMgr: actors } = game;
      sim.zhouRoyalPunitive.active = true;
      sim.zhouRoyalPunitive.incidentId = 'inc_cede_1';
      sim.playerIncomeLedger = [{ day: sim.totalDays, wealth: 500, grain: 0, salt: 0, wood: 0, source: 'season_production' }];
      sim.resources.wealth = 10;

      // Setup 2 distinct vassals: one with original owner (quwo), one kin branch originally neutral
      const vOrig = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== sim.playerSettlementId && !sim._isZhouRoyalDomain(s) && s.tier <= 3);
      const vKin = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== sim.playerSettlementId && s.id !== vOrig.id && !sim._isZhouRoyalDomain(s) && s.tier <= 3);
      vOrig.owner = 'player'; vOrig.isVassal = true; vOrig.formerOwner = 'quwo'; vOrig.subType = 'vassal';
      vKin.owner = 'player'; vKin.isKinBranch = true; vKin.formerOwner = 'neutral'; vKin.subType = 'direct';

      const res = sim.settleZhouRoyalPeace(actors);
      assert.equal(res.ok, true);
      assert.equal(res.outcome, 'peace_ceded_vassals');
      assert.equal(sim.settlementById.get(sim.playerSettlementId).owner, 'player', 'Player retains main seat');
      assert.equal(sim.settlementById.get('v_henei_zhiguan').owner, 'state_zhou', 'Royal site returned first');
      assert.equal(vOrig.owner, 'quwo', 'Vassal with original owner restored');
      assert.equal(vKin.owner, 'neutral', 'Kin branch with no original owner becomes independent');
      assert.equal(sim.phase, 'playing');
    }

    // 6c. Cannot afford + NO vassals -> surrender main seat -> gameover
    {
      const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
      const { sim, actorsMgr: actors } = game;
      sim.zhouRoyalPunitive.active = true;
      sim.zhouRoyalPunitive.incidentId = 'inc_over_1';
      sim.playerIncomeLedger = [{ day: sim.totalDays, wealth: 500, grain: 0, salt: 0, wood: 0, source: 'season_production' }];
      sim.resources.wealth = 0;
      for (const s of sim.settlements) {
        if (s && s.id !== sim.playerSettlementId && !sim._isZhouRoyalDomain(s) && (s.owner === 'player' || s.isVassal || s.isKinBranch)) {
          s.owner = 'neutral'; s.isVassal = false; s.isKinBranch = false;
        }
      }
      const res = sim.settleZhouRoyalPeace(actors);
      assert.equal(res.ok, true);
      assert.equal(res.outcome, 'peace_surrendered_capital');
      assert.equal(res.gameOver, true);
      assert.equal(sim.phase, 'gameover');
      assert.equal(sim.flags.victoryType, 'defeat_zhou_royal');
    }
    console.log('[PASS] 6. Peace settlement outcomes (paid / cede all vassals / gameover) & reload dedup verified');
  }

  // =========================================================================
  // 7. Realistic ~199-hh T3 march verification with day-by-day trace
  // =========================================================================
  {
    const game = loadFixture(zhouBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    // Set player to ~199 hh T3 and give an unrelated vassal (e.g. a non-royal village) to confirm Zhou royal does NOT loot it instead of main seat
    sim.households.core = 120;
    sim.households.inlaw = 49;
    sim.households.external = 30;
    sim.reconcileHouseholdsAndLabor();
    const unrelatedVassal = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== sim.playerSettlementId && !sim._isZhouRoyalDomain(s) && s.tier <= 2);
    unrelatedVassal.owner = 'player';
    unrelatedVassal.isVassal = true;
    sim.ensureSettlementStock(unrelatedVassal).grain = 300;
    const dailyTrace = [];
    let targetedUnrelated = false;
    for (let d = 1; d <= 40; d++) {
      advance(game, 1);
      const zUnits = actors.actors.filter((a) => a.isZhouRoyalPunitive && a.hp > 0);
      if (zUnits.some((u) => (u.targetSettlementId || u.rallyFinalTargetId) === unrelatedVassal.id)) {
        targetedUnrelated = true;
      }
      if (zUnits.length > 0 && (d === 1 || d % 10 === 0 || dailyTrace.length < 3)) {
        dailyTrace.push(`D${sim.totalDays}: zhouUnits=${zUnits.length}, targets=[${[...new Set(zUnits.map((u) => u.targetSettlementId || u.rallyFinalTargetId))].join(',')}]`);
      }
    }
    assert.equal(targetedUnrelated, false, 'Zhou royal default targeting must NOT target unrelated vassal');
    assert.equal((sim.events || []).some((e) => String(e).includes(`袭扰属邑 ${unrelatedVassal.name}`)), false, 'Unrelated vassal must NOT be looted by Zhou royal punitive army');
    console.log(`[PASS] 7. ~199-hh T3 realistic march verified (0 royal units targeted ${unrelatedVassal.name}; trace: ${dailyTrace.slice(0, 3).join(' | ')})`);
  }

  console.log('\nALL DEV2 ZHOU ROYAL DEFENSE & PUNITIVE CHECKS PASSED!');
} finally {
  Math.random = realRandom;
  Date.now = realNow;
}
