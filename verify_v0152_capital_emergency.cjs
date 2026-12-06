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

function createWorld(seedVal = 145065) {
  let s = seedVal >>> 0;
  Math.random = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'normal');
  const ps = sim.foundSettlement(4545, 'player');
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  return { sim, actors, ledger, ps };
}

function advanceDay(sim, actors) {
  if (actors.pendingThreat) actors.pendingThreat = null;
  sim.totalDays = (sim.totalDays || 1) + 1;
  sim.dayOfSeason = ((sim.dayOfSeason || 1) % 90) + 1;
  actors.stepDay();
  if (actors.pendingThreat) actors.pendingThreat = null;
  if ((actors.combats || []).length > 0) actors._tickCombatDay();
}

function runPlayerAttackJieyi(menCount) {
  const { sim, actors, ps } = createWorld(145065);
  const jieyi = sim.settlementById.get('cap_jieyi');
  ps.tier = 3;
  sim.households.core = Math.max(400, menCount * 3);
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 6000;
  const grainStart = Math.round(sim.ensureSettlementStock(jieyi).grain);

  const atk = actors.mobilizeMilitia(ps.anchor_id, menCount, false, { sourceSettlementId: 'player_main' });
  atk.unitKey = 'unit_inf_bronze';
  atk.archerCount = Math.floor(menCount * 0.2);
  atk.morale = 80;
  atk.maxMorale = 80;
  actors.selectedActorId = atk.id;
  const res = actors.attackVillage(jieyi.id, { mode: 'formal' });
  assert.equal(res.ok, true, res.msg);

  let warnDay = null;
  let warnSrc = null;
  let plannedMuster = 0;
  let siegeStartDay = null;
  let musteredAtSiegeStart = 0;
  let defendersAtSiegeStart = 0;
  let peakDefenders = 0;
  let sortieEver = false;
  let playerKIA = 0;
  let enemyKIA = 0;
  let outcome = 'ongoing';

  for (let d = 1; d <= 75; d++) {
    if (actors.combats.length === 0 && actors.actors.includes(atk) && atk.hp > 0 && atk.provId !== jieyi.anchor_id && (!atk.path || atk.path.length === 0)) {
      actors.selectedActorId = atk.id;
      actors.attackVillage(jieyi.id, { mode: 'formal' });
    }
    advanceDay(sim, actors);
    const em = actors.capitalEmergencies[jieyi.id];
    if (em && warnDay === null) {
      warnDay = em.startedDay;
      warnSrc = em.detectSource;
      plannedMuster = em.plannedMusterTotal;
    }
    if (em && (em.sortieCount || 0) > 0) sortieEver = true;
    const cb = actors.combats.find((c) => c.targetSettlement?.id === jieyi.id);
    if (cb) {
      if (siegeStartDay === null) {
        siegeStartDay = sim.totalDays;
        musteredAtSiegeStart = em ? em.musteredTotal : 0;
        defendersAtSiegeStart = cb.enemy.hp;
      }
      peakDefenders = Math.max(peakDefenders, cb.enemy.hp);
      playerKIA = Math.max(playerKIA, cb.totalPlayerKIA || 0);
      enemyKIA = Math.max(enemyKIA, cb.totalEnemyKIA || 0);
    }
    if (actors.pendingConquest?.settlement?.id === jieyi.id || jieyi.owner === 'player') {
      outcome = 'city_fallen';
      break;
    }
    if (!actors.actors.includes(atk) && actors.combats.length === 0) {
      outcome = 'attacker_repelled';
      break;
    }
  }
  const emFinal = actors.capitalEmergencies[jieyi.id];
  return {
    label: `T3-${menCount}人攻解邑`,
    menCount,
    warnDay,
    warnSrc,
    plannedMuster,
    musteredTotal: emFinal ? emFinal.musteredTotal : musteredAtSiegeStart,
    siegeStartDay,
    musteredAtSiegeStart,
    defendersAtSiegeStart,
    peakDefenders,
    sortieEver,
    outcome,
    playerKIA,
    enemyKIA,
    grainSpent: grainStart - Math.round(sim.ensureSettlementStock(jieyi).grain),
  };
}

function runJieyi580AttackQuwo() {
  const { sim, actors, ledger } = createWorld(145065);
  const jieyi = sim.settlementById.get('cap_jieyi');
  const quwo = sim.settlementById.get('town_quwo');
  // Put Quwo on normal 180-day draft cooldown first to verify survival emergency bypasses normal cooldown!
  sim.recordSettlementDraftSuccess(quwo.id);
  assert.equal(sim.getSettlementDraftCooldown(quwo.id).onCooldown, true);
  jieyi.households = 4200; // allow Jieyi to field exact 580-man expedition
  sim.ensureSettlementStock(jieyi).grain = 12000;
  sim.ensureSettlementStock(jieyi).wealth = 8000;
  const quwoGrainStart = Math.round(sim.ensureSettlementStock(quwo).grain);

  const war = ledger.declareExpansionWar({
    attacker: 'jieyi',
    originId: jieyi.id,
    objectiveIds: [quwo.id],
    summonAllies: false,
    dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 580, minMen: 100, name: '解邑580主力' }),
  });
  assert.ok(war && war.status === 'active');
  // Remove vanguard cav so we measure pure 580-man siege cleanly
  const cav = war.armyIds.map((id) => actors.actors.find((a) => a.id === id)).find((a) => a && actors._isVanguardUnit(a));
  if (cav) {
    actors._removeActor(cav.id);
    war.armyIds = war.armyIds.filter((id) => id !== cav.id);
  }
  const mainArmy = actors.actors.find((a) => a.id === war.armyId);
  assert.equal(mainArmy.hp, 580);

  let warnDay = null;
  let warnSrc = null;
  let plannedMuster = 0;
  let siegeStartDay = null;
  let musteredAtSiegeStart = 0;
  let defendersAtSiegeStart = 0;
  let peakDefenders = 0;
  let sortieEver = false;
  let attackerKIA = 0;
  let defenderKIA = 0;

  for (let d = 1; d <= 120; d++) {
    advanceDay(sim, actors);
    const em = actors.capitalEmergencies[quwo.id];
    if (em && warnDay === null) {
      warnDay = em.startedDay;
      warnSrc = em.detectSource;
      plannedMuster = em.plannedMusterTotal;
    }
    if (em && (em.sortieCount || 0) > 0) sortieEver = true;
    const cb = actors.combats.find((c) => c.historicalWarId === war.id);
    if (cb) {
      if (siegeStartDay === null) {
        siegeStartDay = sim.totalDays;
        musteredAtSiegeStart = em ? em.musteredTotal : 0;
        defendersAtSiegeStart = cb.enemy.hp;
      }
      peakDefenders = Math.max(peakDefenders, cb.enemy.hp);
      attackerKIA = Math.max(attackerKIA, cb.totalPlayerKIA || 0);
      defenderKIA = Math.max(defenderKIA, cb.totalEnemyKIA || 0);
    }
    if (war.status !== 'active') break;
  }
  const emFinal = actors.capitalEmergencies[quwo.id];
  return {
    label: '解邑580人攻曲沃(NPC打NPC)',
    warnDay,
    warnSrc,
    plannedMuster,
    musteredTotal: emFinal ? emFinal.musteredTotal : musteredAtSiegeStart,
    siegeStartDay,
    musteredAtSiegeStart,
    defendersAtSiegeStart,
    peakDefenders,
    sortieEver,
    outcome: quwo.owner === 'quwo' ? 'quwo_held' : 'quwo_fallen',
    attackerKIA,
    defenderKIA,
    grainSpent: quwoGrainStart - Math.round(sim.ensureSettlementStock(quwo).grain),
  };
}

try {
  // =========================================================================
  // 1. Benchmark Suite: T3 123/167 -> Jieyi & Jieyi 580 -> Quwo
  // =========================================================================
  const r123 = runPlayerAttackJieyi(123);
  const r167 = runPlayerAttackJieyi(167);
  const r580 = runJieyi580AttackQuwo();

  console.log('================ v0.1.5.2 主城告急与紧急动员实测复盘表 ================');
  for (const r of [r123, r167]) {
    console.log(`• ${r.label} | 预警=D${r.warnDay}(${r.warnSrc}) | 计划征=${r.plannedMuster}人 | 开战已集结=${r.musteredAtSiegeStart}人 | 开战守军=${r.defendersAtSiegeStart}人(峰值${r.peakDefenders}) | 出城=${r.sortieEver} | 结果=${r.outcome} | 攻损=${r.playerKIA}/守损=${r.enemyKIA} | 耗粮=${r.grainSpent}`);
    assert.ok(r.warnDay !== null, `${r.label} must trigger capital emergency warning`);
    assert.ok(r.plannedMuster >= 200, `${r.label} Jieyi breaks 30% reserve to mobilize full available pool (>=200), got ${r.plannedMuster}`);
    assert.equal(r.outcome, 'attacker_repelled', `${r.label} must NOT take fully mobilized Jieyi`);
  }
  console.log(`• ${r580.label} | 预警=D${r580.warnDay}(${r580.warnSrc}) | 计划征=${r580.plannedMuster}人 | 开战已集结=${r580.musteredAtSiegeStart}人 | 开战守军=${r580.defendersAtSiegeStart}人(峰值${r580.peakDefenders}) | 出城=${r580.sortieEver} | 结果=${r580.outcome} | 攻损=${r580.attackerKIA}/守损=${r580.defenderKIA} | 耗粮=${r580.grainSpent}`);
  assert.ok(r580.warnDay !== null, 'NPC-vs-NPC Jieyi 580 -> Quwo must trigger Quwo capital emergency (bypassing normal 180d cooldown)');
  assert.ok(r580.plannedMuster > 0, 'Quwo emergency mobilization planned real troops');
  assert.equal(r580.outcome, 'quwo_held', 'Mobilized Quwo holds against 580-man expedition');
  console.log('[PASS] 1. T3 123/167 -> Jieyi & Jieyi 580 -> Quwo benchmarks verified');

  // =========================================================================
  // 2. Vanguard Cav Loses First While Main Force Still En Route + Emergency Continuity
  // =========================================================================
  {
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    jieyi.households = 1280;
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.ensureSettlementStock(jieyi).wealth = 5000;
    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [quwo.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 153, minMen: 20, name: '解邑步弓主力' }),
    });
    let cavLostDay = null;
    let mainSiegeDay = null;
    let emPlannedAfterCav = null;
    for (let d = 1; d <= 100; d++) {
      advanceDay(sim, actors);
      if (!cavLostDay && war.battles.some((b) => b.engagementKind === 'vanguard' && b.disposition === '先遣失利')) {
        cavLostDay = d;
        const em = actors.capitalEmergencies[quwo.id];
        if (em) emPlannedAfterCav = em.plannedMusterTotal;
      }
      const cb = actors.combats.find((c) => c.historicalWarId === war.id && !c.isVanguardSkirmish);
      if (cb && !mainSiegeDay) mainSiegeDay = d;
      if (war.status !== 'active') break;
    }
    assert.ok(cavLostDay !== null, '10 vanguard cav lost first');
    assert.ok(mainSiegeDay !== null && mainSiegeDay > cavLostDay, '153 main force continued and fought formal siege');
    assert.equal(war.status, 'closed');
    const emAfter = actors.capitalEmergencies[quwo.id];
    if (emAfter && emPlannedAfterCav != null) {
      assert.equal(emAfter.plannedMusterTotal, emPlannedAfterCav, 'Emergency quota must NOT refresh after vanguard defeat');
    }
    console.log(`[PASS] 2. 10-cav lost on D${cavLostDay}, 153-main reached formal siege on D${mainSiegeDay}; Quwo emergency stayed continuous without refreshing`);
  }

  // =========================================================================
  // 3. Exact 1.5x Sortie Threshold, Immediate Exclusion from Garrison, Dynamic Recall & Panel Split
  // =========================================================================
  {
    const { sim, actors, ps } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    // Verify fog: undiscovered enemy capital shows '守军不明'
    jieyi.discoveredByPlayer = false;
    sim.explored?.delete(jieyi.anchor_id);
    sim.visible?.delete(jieyi.anchor_id);
    const hiddenInfo = actors.getSettlementGarrisonDisplayInfo(jieyi);
    assert.equal(hiddenInfo.known, false);
    assert.equal(hiddenInfo.badgeText, '守军不明');

    // Reveal Jieyi & verify panel split (standing / musteredLevy / enRouteRelief / mustering)
    jieyi.discoveredByPlayer = true;
    const p1 = actors.actors.find((a) => a.id === 'ai_jieyi_patrol');
    const p2 = actors.actors.find((a) => a.id === 'ai_jieyi_patrol_s2');
    // Put p1 at city, p2 5 tiles away
    p1.provId = jieyi.anchor_id; p1.path = [];
    const farTile = [...sim.bfsGraphDist([jieyi.anchor_id], false, 6).entries()].find(([, dist]) => dist === 5)?.[0];
    p2.provId = farTile; p2.path = [];

    // Trigger emergency against 167-man approaching main army
    const atkMain = {
      id: 'test_167_main', name: '测试167主力', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', provId: ps.anchor_id,
      hp: 167, maxHp: 167, morale: 80, maxMorale: 80, targetAttackSettlementId: jieyi.id,
      path: actors.findPathAStar(ps.anchor_id, jieyi.anchor_id, false), stepProgress: 0,
    };
    actors.actors.push(atkMain);
    const trig = actors._triggerCapitalEmergencyMobilization(jieyi, atkMain, [atkMain], { detected: true, source: 'scout' }, 167, 14);
    assert.equal(trig.acted, true);
    const em = actors.capitalEmergencies[jieyi.id];
    const dispDay0 = actors.getSettlementGarrisonDisplayInfo(jieyi);
    assert.equal(dispDay0.totalHp, actors._getSiegeGarrisonSpec(jieyi).expectedHp, 'Panel totalHp matches exact on-site combat spec');
    assert.equal(dispDay0.onSiteLevyHp, em.onSiteLevyMen, 'Day 0 on-site ordinary levy shows in onSiteLevyHp');
    assert.equal(dispDay0.musteredEmergencyHp, 0, 'Day 0 unmustered emergency batches MUST NOT count as on-site garrison');
    assert.equal(dispDay0.enRouteReliefHp, p2.hp + (em.vassalMusterMen || 0), 'Recalled en-route patrol + vassal muster show in enRouteReliefHp, NOT totalHp');
    assert.equal(dispDay0.musteringHp, em.emergencyBatchPlanned, 'Pending emergency batches show in musteringHp');
    assert.equal(em.onSiteLevyMen + em.emergencyBatchPlanned, em.plannedMusterTotal, 'On-site + pending batches conserve total mobilization pool');

    // Now test exact 1.5x sortie math: place 342 on-site defenders vs 167 confirmed enemy -> minStay = 251, maxSortie = 91!
    p2.provId = jieyi.anchor_id; p2.path = [];
    // Adjust on-site unit HP to exact 141 so total on-site = 50 watch + 53 gate + 49 p1 + 49 p2 + 141 = 342
    const onSiteUnit = actors.actors.find((a) => a.id === em.onSiteUnitId);
    assert.ok(onSiteUnit, 'On-site ordinary levy unit must exist');
    onSiteUnit.hp = 141;
    onSiteUnit.maxHp = 141;
    // Expected on-site: 50 watch + 53 gate + 49 p1 + 49 p2 + 141 on-site = 342!
    const beforeSortieHp = actors._getSiegeGarrisonSpec(jieyi).expectedHp;
    assert.equal(beforeSortieHp, 342, `On-site defenders = 342 (got ${beforeSortieHp})`);

    // Add an isolated 25-man vanguard target 3 tiles away -> sortie picks 1 patrol (49 <= 91 maxSortie, 49 >= ceil(25*1.25)=32), leaving 293 > 251!
    const isoTile = [...sim.bfsGraphDist([jieyi.anchor_id], false, 3).entries()].find(([, dist]) => dist === 3)?.[0];
    const isoTarget = {
      id: 'test_iso_cav', name: '落单游骑', faction: 'player', role: 'player_army',
      expeditionRole: 'vanguard', sourceSettlementId: 'player_main', unitKey: 'unit_nomad',
      provId: isoTile, hp: 25, maxHp: 25, morale: 65, maxMorale: 65,
      targetAttackSettlementId: jieyi.id, path: actors.findPathAStar(isoTile, jieyi.anchor_id, false), stepProgress: 0,
    };
    actors.actors.push(isoTarget);
    actors._evaluateCapitalSortie(jieyi, em);
    assert.equal(em.sortieActorIds.length, 1, 'Sortie dispatched 1 squad (49 <= 91 maxSortie)');
    const afterSortieHp = actors._getSiegeGarrisonSpec(jieyi).expectedHp;
    assert.equal(afterSortieHp, 293, 'Sortied patrol (49) immediately excluded from in-city garrison (342 - 49 = 293 > 251)');
    assert.equal(actors.getSettlementGarrisonDisplayInfo(jieyi).totalHp, 293, 'Panel totalHp matches reduced in-city garrison');

    // Now confirm a 100-man player reinforcement -> confirmedEnemy rises to 267 -> minStay = floor(267*1.5)+1 = 401 > 293 -> sortie IMMEDIATELY recalled!
    const reinfAtk = {
      id: 'test_reinf_100', name: '增援主力100', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', provId: isoTile,
      hp: 100, maxHp: 100, morale: 80, maxMorale: 80, targetAttackSettlementId: jieyi.id,
      path: actors.findPathAStar(isoTile, jieyi.anchor_id, false), stepProgress: 0,
    };
    actors.actors.push(reinfAtk);
    const dupRes = actors._triggerCapitalEmergencyMobilization(jieyi, reinfAtk, [reinfAtk], { detected: true, source: 'target_watch' }, 100, 5);
    assert.equal(dupRes.mode, 'capital_emergency_existing', 'Second wave must NOT open a second mobilization round');
    assert.equal(em.sortieActorIds.length, 0, 'Confirmed reinforcement pushing stay below 1.5x MUST immediately recall sortie');
    console.log('[PASS] 3. Panel 4-bucket split, fog guard, 342 vs 167 -> 251 stay / 91 maxSortie, sortie exclusion & reinforcement recall verified');
  }

  // =========================================================================
  // 4. Grain Shortage, Late-Detected Siege, Reload Idempotency, 5d Lift + Phased Demob, Fall Cutoff & Capital Relocation
  // =========================================================================
  {
    // 4a. Grain shortage blocks mobilization cleanly without crashing or breaking grain floor
    const { sim, actors, ps } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    sim.ensureSettlementStock(jieyi).grain = 50; // way below 0.45 season floor
    const atk = {
      id: 'atk_grain_test', name: '攻军', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', provId: ps.anchor_id,
      hp: 120, maxHp: 120, morale: 80, maxMorale: 80, targetAttackSettlementId: jieyi.id,
      path: actors.findPathAStar(ps.anchor_id, jieyi.anchor_id, false), stepProgress: 0,
    };
    actors.actors.push(atk);
    actors._triggerCapitalEmergencyMobilization(jieyi, atk, [atk], { detected: true, source: 'scout' }, 120, 12);
    assert.equal(actors.capitalEmergencies[jieyi.id].plannedMusterTotal, 0, 'Low grain must plan 0 emergency troops');
    assert.equal(sim.ensureSettlementStock(jieyi).grain, 50, 'Zero grain deducted when below floor');

    // 4b. Late-detected siege starts mobilization on siege Day 1 (0 unmustered on Day 1) + joins siege on Day 3 + reload preserves state
    const { sim: sim2, actors: actors2 } = createWorld(145065);
    const jieyi2 = sim2.settlementById.get('cap_jieyi');
    const atkLate = {
      id: 'atk_late_siege', name: '突至围城军', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', provId: jieyi2.anchor_id,
      hp: 260, maxHp: 260, morale: 95, maxMorale: 95, targetAttackSettlementId: jieyi2.id,
      path: [], stepProgress: 0,
    };
    actors2.actors.push(atkLate);
    const specBefore = actors2._getSiegeGarrisonSpec(jieyi2).expectedHp;
    assert.equal(actors2._beginVillageSiege(atkLate, jieyi2), true);
    const cbLate = actors2.combats[0];
    const emLate = actors2.capitalEmergencies[jieyi2.id];
    assert.ok(emLate && emLate.plannedMusterTotal > 0, 'Late siege triggered on-site levy & emergency mobilization');
    assert.equal(cbLate.enemy.hp, specBefore + emLate.onSiteLevyMen, 'Late-detected siege includes settled on-site ordinary levy, while pending emergency batches MUST NOT inflate Day-1 opening siege HP');

    // Save/load round-trip preserves exact emergency state without resetting batch progress or refreshing quota
    actors2._stepCapitalEmergencies(); // progress 1/3 under siege
    const saved = actors2.exportActorsState();
    const actors2b = new window.HedongActors.ActorsManager(sim2, null);
    assert.equal(actors2b.importActorsState(saved), true);
    assert.equal(actors2b.capitalEmergencies[jieyi2.id].batchProgressDays, 1, 'Save/load preserves batch progress');
    assert.equal(actors2b.capitalEmergencies[jieyi2.id].plannedMusterTotal, actors2.capitalEmergencies[jieyi2.id].plannedMusterTotal);

    // 6 more siege days -> Batch 1 completes at 7 days under siege and joins active combat!
    const hpBeforeB1 = actors2b.combats[0].enemy.hp;
    for (let i = 0; i < 6; i++) actors2b._stepCapitalEmergencies();
    assert.ok(actors2b.capitalEmergencies[jieyi2.id].musteredTotal > 0, 'Batch 1 mustered under siege after 7 days');
    assert.ok(actors2b.combats[0].enemy.hp > hpBeforeB1, 'Batch 1 joined ongoing siege combat');

    // 4c. Siege lifted -> 5 clear days -> phased demobilization refunds unused grain; city fall cuts off immediately
    actors2b.combats = [];
    actors2b._removeActor(atkLate.id);
    const grainBeforeDemob = sim2.ensureSettlementStock(jieyi2).grain;
    for (let i = 0; i < 4; i++) {
      sim2.totalDays++;
      actors2b._stepCapitalEmergencies();
    }
    assert.equal(actors2b.capitalEmergencies[jieyi2.id].status, 'active', 'Brief 4-day lull does NOT demobilize yet');
    sim2.totalDays++;
    actors2b._stepCapitalEmergencies(); // 5th clear day -> demobilizing
    assert.equal(actors2b.capitalEmergencies[jieyi2.id].status, 'demobilizing', '5 clear days confirms siege lift -> demobilizing');
    for (let i = 0; i < 8; i++) {
      sim2.totalDays++;
      actors2b._stepCapitalEmergencies();
    }
    assert.equal(actors2b.capitalEmergencies[jieyi2.id], undefined, 'Phased demobilization completed and cleaned up');
    assert.ok(sim2.ensureSettlementStock(jieyi2).grain >= grainBeforeDemob, 'Demobilization refunded unused grain');

    // 4d. City ownership change immediately cancels pending emergency batches
    const { sim: sim3, actors: actors3, ps: ps3 } = createWorld(145065);
    const jieyi3 = sim3.settlementById.get('cap_jieyi');
    const atk3 = {
      id: 'atk_fall_test', name: '破城军', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', provId: ps3.anchor_id,
      hp: 150, maxHp: 150, morale: 80, maxMorale: 80, targetAttackSettlementId: jieyi3.id,
      path: actors3.findPathAStar(ps3.anchor_id, jieyi3.anchor_id, false), stepProgress: 0,
    };
    actors3.actors.push(atk3);
    actors3._triggerCapitalEmergencyMobilization(jieyi3, atk3, [atk3], { detected: true, source: 'scout' }, 150, 10);
    assert.ok(actors3.capitalEmergencies[jieyi3.id]);
    jieyi3.owner = 'player';
    actors3._stepCapitalEmergencies();
    assert.equal(actors3.capitalEmergencies[jieyi3.id], undefined, 'Captured capital immediately terminates original owner emergency mobilization');

    // 4e. Dynamic polity capital detection (not hardcoded to city IDs or tier >= 4)
    const { sim: sim4, actors: actors4 } = createWorld(145065);
    const qinTown = sim4.settlementById.get('town_qin_border'); // T3/T4 capital of state_qin
    assert.equal(actors4.isPolityCurrentCapital(qinTown), true, 'Dynamic capital recognizes state_qin current capital');
    const weiyuan = sim4.settlementById.get('v_weiyuan');
    assert.equal(actors4.isPolityCurrentCapital(weiyuan), false, 'Direct village is NOT a polity capital');
    console.log('[PASS] 4. Grain floor cutoff, late-siege mustering, reload idempotency, 5d lift + phased demob refund, city-fall cutoff & dynamic capital verified');
  }

  console.log('\nALL V0.1.5.2 CAPITAL EMERGENCY MOBILIZATION CHECKS PASSED!');
} catch (err) {
  console.error(err);
  process.exit(1);
}
