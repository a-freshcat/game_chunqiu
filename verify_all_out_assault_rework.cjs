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
  sim.random = () => 0.5; // deterministic mid-roll for clean math comparison
  return { sim, actors, ledger, ps };
}

function makeFieldBattle(seedVal = 145065, { pHp = 100, pArchers = 20, pMorale = 75, eHp = 100, eArchers = 20, eMorale = 75 } = {}) {
  const ctx = createWorld(seedVal);
  const { sim, actors, ps } = ctx;
  const provId = ps.anchor_id;
  const pUnit = {
    id: 'test_p_main',
    name: '我军步弓',
    faction: 'player',
    role: 'player_army',
    sourceSettlementId: 'player_main',
    originSettlementId: 'player_main',
    unitKey: 'unit_inf_bronze',
    spriteType: 'unit_inf_bronze',
    provId,
    hp: pHp,
    maxHp: pHp,
    archerCount: pArchers,
    morale: pMorale,
    maxMorale: Math.max(85, pMorale),
    facing: 1,
    path: [],
    stepProgress: 0,
  };
  const eUnit = {
    id: 'test_e_main',
    name: '敌军步弓',
    faction: 'jieyi',
    role: 'hostile',
    sourceSettlementId: 'cap_jieyi',
    unitKey: 'unit_inf_bronze',
    spriteType: 'unit_inf_bronze',
    provId,
    hp: eHp,
    maxHp: eHp,
    archerCount: eArchers,
    morale: eMorale,
    maxMorale: Math.max(85, eMorale),
    facing: -1,
    path: [],
    stepProgress: 0,
  };
  actors.actors.push(pUnit, eUnit);
  assert.equal(actors._startCombat(pUnit, eUnit, { isVillageAttack: false }), true);
  const cb = actors.combats[0];
  return { ...ctx, cb, pUnit, eUnit };
}

function runQuwo580Scenario(mode) {
  const { sim, actors } = createWorld(145065);
  const quwo = sim.settlementById.get('town_quwo');
  // Ensure Quwo's defenders are stationed in full (typical intact city defense)
  for (const a of actors.actors) {
    if (a.sourceSettlementId === 'town_quwo' && a.role === 'patrol') {
      a.provId = quwo.anchor_id;
      a.path = [];
    }
  }
  const atk = {
    id: 'player_580_army',
    name: '我军攻曲沃主力',
    faction: 'player',
    role: 'player_army',
    sourceSettlementId: 'player_main',
    originSettlementId: 'player_main',
    unitKey: 'unit_inf_bronze',
    spriteType: 'unit_inf_bronze',
    provId: quwo.anchor_id,
    hp: 580,
    maxHp: 580,
    archerCount: 110,
    morale: 85,
    maxMorale: 85,
    facing: 1,
    path: [],
    stepProgress: 0,
  };
  actors.actors.push(atk);
  assert.equal(actors._beginVillageSiege(atk, quwo), true, 'Siege on Quwo must start');
  const cb = actors.combats[0];
  const initDefHp = cb.enemy.hp;
  const initDefMor = cb.enemy.morale;

  let assaultDay = null;
  let assaultExtraMor = 0;
  let assaultFortIntact = null;
  let outcome = 'ongoing';
  let days = 0;

  for (let d = 1; d <= 60; d++) {
    if (!actors.combats.includes(cb)) break;
    if (mode === 'day1_assault' && d === 1) {
      const r = actors.issueCombatCommand('cmd_all_out', cb.id);
      assert.equal(r.ok, true, `Day 1 assault should trigger: ${r.msg}`);
      assaultDay = d;
    } else if (mode === 'shaken_assault' && !cb.assaultState.player.used && cb.enemy.morale <= 45) {
      const st = actors.getAllOutAssaultStatus(cb, 'player');
      if (st.ok) {
        const r = actors.issueCombatCommand('cmd_all_out', cb.id);
        assert.equal(r.ok, true);
        assaultDay = d;
      }
    }
    actors._tickSingleCombatDay(cb);
    days = d;
    if (cb.lastRoundSummary?.playerAssault) {
      assaultExtraMor = cb.lastRoundSummary.pAssaultExtraMor;
      assaultFortIntact = cb.lastRoundSummary.enemyFortIntact;
    }
    if (!actors.combats.includes(cb)) {
      outcome = cb.enemy.hp <= 0 || cb.enemy.morale <= 0 ? (cb.player.hp <= 0 || cb.player.morale <= 0 ? 'mutual_wipe' : 'win') : 'lose';
      break;
    }
  }
  return {
    mode,
    outcome,
    days,
    playerKIA: cb.totalPlayerKIA || 0,
    enemyKIA: cb.totalEnemyKIA || 0,
    initDefHp,
    initDefMor,
    assaultDay,
    assaultExtraMor,
    assaultFortIntact,
  };
}

try {
  // =========================================================================
  // 1. Conditions (morale >= 60, front >= 50%), permanent stance removal & no-refresh
  // =========================================================================
  {
    const { sim, actors, cb, pUnit } = makeFieldBattle(145065, { pHp: 100, pArchers: 20, pMorale: 59, eHp: 100, eArchers: 20, eMorale: 75 });
    // setCombatStance('assault') must be rejected
    const badStance = actors.setCombatStance('assault', cb.id);
    assert.equal(badStance.ok, false, 'Permanent assault stance must be removed');
    assert.equal(cb.stance, 'steady');

    // Morale 59 < 60 => rejected, zero cost
    const lowMor = actors.issueCombatCommand('cmd_all_out', cb.id);
    assert.equal(lowMor.ok, false);
    assert.equal(lowMor.reasonCode, 'low_morale');
    assert.equal(cb.player.morale, 59, 'Failed assault must not deduct morale');
    assert.equal(cb.assaultState.player.used, false);

    // Raise morale to 70, lock initialFrontHp = 80, drop front below 40 (50% of 80) => rejected
    cb.player.morale = 70;
    actors._ensureCombatAssaultState(cb, { lockInitial: true });
    assert.equal(cb.assaultState.player.initialFrontHp, 80);
    // Simulate front reduced to 39 (total 59 = 39 front + 20 back)
    cb.player.hp = 59;
    cb.playerUnits[0].liveHp = 59;
    cb.playerUnits[0].liveArchers = 20;
    const lowFront = actors.issueCombatCommand('cmd_all_out', cb.id);
    assert.equal(lowFront.ok, false);
    assert.equal(lowFront.reasonCode, 'front_depleted');
    assert.equal(cb.player.morale, 70);

    // Restore front to 40 (exact 50% of 80) + set hold stance -> succeeds, deducts 8 morale, overrides hold -> steady
    cb.player.hp = 60;
    cb.playerUnits[0].liveHp = 60;
    actors.setCombatStance('hold', cb.id);
    assert.equal(cb.stance, 'hold');
    const okRes = actors.issueCombatCommand('cmd_all_out', cb.id);
    assert.equal(okRes.ok, true, `Exact 50% front & morale>=60 must succeed: ${okRes.msg}`);
    assert.equal(cb.player.morale, 62, 'Must immediately deduct 8 morale upfront (70 -> 62)');
    assert.equal(cb.stance, 'steady', 'Issuing assault breaks hold stance so hold cannot stack');
    assert.equal(cb.assaultState.player.used, true);
    assert.equal(cb.assaultState.player.queued, true);

    // Tick 1 round -> assault executes and expires after 1 round
    actors._tickSingleCombatDay(cb);
    assert.equal(cb.lastRoundSummary.playerAssault, true);
    assert.equal(cb.assaultState.player.queued, false, 'Must only last 1 round');
    assert.equal(cb.assaultState.player.used, true, 'Must stay used');

    // Attempt refresh via: leader swap, reinforcement joining, stance switching, and save/load
    cb.player.morale = 95;
    cb.playerUnits[0].leaderId = 'leader_lord';
    actors.setCombatStance('hold', cb.id);
    actors.setCombatStance('steady', cb.id);
    const reinf = {
      id: 'test_reinf', name: '援军', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: cb.prov.id, hp: 60, maxHp: 60, archerCount: 0, morale: 90, maxMorale: 90, facing: 1, path: [], stepProgress: 0,
    };
    actors.actors.push(reinf);
    assert.equal(actors._joinExistingCombat(cb, reinf, true), true);
    assert.equal(cb.assaultState.player.used, true, 'Reinforcement must NOT refresh assault usage');
    assert.equal(cb.assaultState.player.initialFrontHp, 80, 'Reinforcement must NOT reset initialFrontHp');
    const retry1 = actors.issueCombatCommand('cmd_all_out', cb.id);
    assert.equal(retry1.ok, false);
    assert.equal(retry1.reasonCode, 'already_used');

    // Save/load round-trip must preserve used=true and initialFrontHp=80
    const exported = actors.exportActorsState();
    const restored = new window.HedongActors.ActorsManager(sim, null);
    assert.equal(restored.importActorsState(exported), true);
    const cb2 = restored.combats[0];
    assert.equal(cb2.assaultState.player.used, true, 'Save/load must preserve used=true');
    assert.equal(cb2.assaultState.player.initialFrontHp, 80, 'Save/load must preserve initialFrontHp');
    const retry2 = restored.issueCombatCommand('cmd_all_out', cb2.id);
    assert.equal(retry2.ok, false);
    assert.equal(retry2.reasonCode, 'already_used');
    console.log('[PASS] 1. Conditions (>=60 morale, >=50% front), hold override, 1-round expiry, and zero refresh across leader swap/reinforce/stance/reload');
  }

  // =========================================================================
  // 2. NPC Same Rules: condition check, upfront -8 morale, once per battle
  // =========================================================================
  {
    const { actors, cb } = makeFieldBattle(145065, { pHp: 100, pArchers: 20, pMorale: 50, eHp: 100, eArchers: 20, eMorale: 75 });
    // Player morale is 50 (<= 55 shaken) and NPC enemy morale is 75 (>= 60) with full front => NPC auto-triggers ONCE!
    actors._tickSingleCombatDay(cb);
    assert.equal(cb.lastRoundSummary.enemyAssault, true, 'NPC triggers All-Out Assault when enemy is shaken and conditions met');
    assert.equal(cb.assaultState.enemy.used, true);
    assert.equal(cb.assaultState.enemy.queued, false, 'NPC assault lasts strictly 1 round');
    assert.ok(cb.lastRoundSummary.eAssaultExtraMor >= 1 && cb.lastRoundSummary.eAssaultExtraMor <= 8, 'NPC assault extra morale capped at <=8');

    // Next round even with high morale, NPC cannot trigger a second time
    cb.enemy.morale = 90;
    cb.player.morale = 40;
    actors._tickSingleCombatDay(cb);
    assert.equal(cb.lastRoundSummary.enemyAssault, false, 'NPC cannot trigger assault a second time in the same battle');

    // Also verify NPC with morale < 60 cannot trigger
    const { actors: a2, cb: cbLow } = makeFieldBattle(145065, { pHp: 100, pArchers: 0, pMorale: 40, eHp: 100, eArchers: 0, eMorale: 58 });
    a2._tickSingleCombatDay(cbLow);
    assert.equal(cbLow.lastRoundSummary.enemyAssault, false, 'NPC with morale < 60 cannot trigger assault');
    assert.equal(cbLow.assaultState.enemy.used, false);
    console.log('[PASS] 2. NPC strictly obeys identical rules (>=60 morale, >=50% front, -8 morale, 1-round, once per battle)');
  }

  // =========================================================================
  // 3. +20% Attack & +25% FRONT-ONLY Damage Taken + Simultaneous Counterattack When Enemy Routs
  // =========================================================================
  {
    // Compare steady vs assault on identical round-1 setup where enemy starts with low morale (22) so enemy routs THIS round,
    // yet has enough melee power (240 men) to inflict clear integer front casualties so +25% front damage shows unmistakably!
    const steadyRun = makeFieldBattle(145065, { pHp: 180, pArchers: 40, pMorale: 75, eHp: 240, eArchers: 20, eMorale: 22 });
    steadyRun.cb.combatWidth = 100;
    steadyRun.actors._tickSingleCombatDay(steadyRun.cb);
    const sSum = steadyRun.cb.lastRoundSummary;

    const assaultRun = makeFieldBattle(145065, { pHp: 180, pArchers: 40, pMorale: 83, eHp: 240, eArchers: 20, eMorale: 22 });
    assaultRun.cb.combatWidth = 100;
    // Note: pMorale=83 -> after upfront -8 morale cost => 75 (identical morale bracket to steadyRun so we isolate +20% atk & +25% front dmg!)
    const trig = assaultRun.actors.issueCombatCommand('cmd_all_out', assaultRun.cb.id);
    assert.equal(trig.ok, true);
    assert.equal(assaultRun.cb.player.morale, 75);
    assaultRun.actors._tickSingleCombatDay(assaultRun.cb);
    const aSum = assaultRun.cb.lastRoundSummary;

    assert.equal(assaultRun.cb.enemy.morale, 0, 'Enemy routed on this round');
    assert.ok(aSum.eLoss > sSum.eLoss, `Assault +20% attack must deal more enemy casualties (${aSum.eLoss} > ${sSum.eLoss})`);
    assert.ok(aSum.pFrontLoss > sSum.pFrontLoss, `Even when enemy routs this round, attacker MUST take full +25% front-line counterattack loss (${aSum.pFrontLoss} > ${sSum.pFrontLoss})`);
    assert.equal(aSum.pBackLoss, sSum.pBackLoss, `Backline damage must NOT suffer +25% front penalty (${aSum.pBackLoss} === ${sSum.pBackLoss})`);
    assert.ok(assaultRun.cb.totalPlayerKIA >= aSum.pLoss && aSum.pLoss > 0, 'Cannot skip counterattack by zeroing enemy morale');
    console.log(`[PASS] 3. Simultaneous counterattack & +25% front-only penalty verified (enemy routed same round: steady pFront=${sSum.pFrontLoss}/eLoss=${sSum.eLoss} vs assault pFront=${aSum.pFrontLoss}/eLoss=${aSum.eLoss}, back=${aSum.pBackLoss})`);
  }

  // =========================================================================
  // 4. Siege Extra Morale Pressure Cap: Intact Fort <= 4 vs Breached/Field <= 8
  // =========================================================================
  {
    // 4a. Intact Quwo fortification -> cap <= 4
    const { sim, actors } = createWorld(145065);
    const quwo = sim.settlementById.get('town_quwo');
    const atk = {
      id: 'p_intact_test', name: '测试攻城军', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: quwo.anchor_id, hp: 300, maxHp: 300, archerCount: 40, morale: 85, maxMorale: 85, facing: 1, path: [], stepProgress: 0,
    };
    actors.actors.push(atk);
    actors._beginVillageSiege(atk, quwo);
    const cbIntact = actors.combats[0];
    const stIntact = actors.getAllOutAssaultStatus(cbIntact, 'player');
    assert.equal(stIntact.fortIntact, true, 'Full Quwo fortification with 0 debuff must be intact');
    assert.equal(stIntact.extraMoraleCap, 4, 'Intact city fortification extra morale cap must be 4');
    actors.issueCombatCommand('cmd_all_out', cbIntact.id);
    actors._tickSingleCombatDay(cbIntact);
    assert.equal(cbIntact.lastRoundSummary.enemyFortIntact, true);
    assert.ok(cbIntact.lastRoundSummary.pAssaultExtraMor <= 4, `Intact fort extra morale hit must be <=4, got ${cbIntact.lastRoundSummary.pAssaultExtraMor}`);

    // 4b. Weakened/debuffed Quwo fortification -> cap <= 8
    const { sim: sim2, actors: actors2 } = createWorld(145065);
    const quwo2 = sim2.settlementById.get('town_quwo');
    sim2.applyMercDefenseDebuff(quwo2.id, 0.15); // city defense weakened!
    const atk2 = {
      id: 'p_breached_test', name: '测试破防军', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: quwo2.anchor_id, hp: 400, maxHp: 400, archerCount: 40, morale: 85, maxMorale: 85, facing: 1, path: [], stepProgress: 0,
    };
    actors2.actors.push(atk2);
    actors2._beginVillageSiege(atk2, quwo2);
    const cbBreached = actors2.combats[0];
    const stBreached = actors2.getAllOutAssaultStatus(cbBreached, 'player');
    assert.equal(stBreached.fortIntact, false, 'Debuffed fortification must not be intact');
    assert.equal(stBreached.extraMoraleCap, 8, 'Breached fortification extra morale cap must be 8');
    actors2.issueCombatCommand('cmd_all_out', cbBreached.id);
    actors2._tickSingleCombatDay(cbBreached);
    assert.ok(cbBreached.lastRoundSummary.pAssaultExtraMor <= 8 && cbBreached.lastRoundSummary.pAssaultExtraMor > 4,
      `Breached siege strong hit should yield 5..8 extra morale pressure, got ${cbBreached.lastRoundSummary.pAssaultExtraMor}`);
    console.log(`[PASS] 4. Siege extra morale pressure cap verified (intact fort=${cbIntact.lastRoundSummary.pAssaultExtraMor}<=4 vs weakened fort=${cbBreached.lastRoundSummary.pAssaultExtraMor}<=8)`);
  }

  // =========================================================================
  // 5. Legacy Save Normalization (stance === 'assault' -> 'steady')
  // =========================================================================
  {
    const { sim, actors } = makeFieldBattle(145065);
    const saved = actors.exportActorsState();
    const savedCb = saved.combatState;
    assert.ok(savedCb, 'Exported state must include serialized combat');
    savedCb.stance = 'assault';
    delete savedCb.assaultState;
    const restored = new window.HedongActors.ActorsManager(sim, null);
    assert.equal(restored.importActorsState(saved), true);
    assert.equal(restored.combats[0].stance, 'steady', 'Legacy assault stance must normalize to steady');
    assert.equal(restored.combats[0].assaultState.player.used, false);
    console.log('[PASS] 5. Legacy save with stance=assault cleanly migrated to steady');
  }

  // =========================================================================
  // 6. Quwo 580-Man Siege Benchmark Comparison (Steady vs Day-1 Assault vs Shaken Assault)
  // =========================================================================
  {
    const steady = runQuwo580Scenario('steady');
    const day1 = runQuwo580Scenario('day1_assault');
    const shaken = runQuwo580Scenario('shaken_assault');
    console.log('[BENCHMARK] 曲沃 580 人攻城三方案实测对照：');
    for (const r of [steady, day1, shaken]) {
      console.log(`  • ${r.mode.padEnd(14)} | 结局=${r.outcome.padEnd(5)} | 天数=${String(r.days).padStart(2)}d | 我军阵亡=${String(r.playerKIA).padStart(3)} | 敌军阵亡=${String(r.enemyKIA).padStart(3)} | 突击日=${r.assaultDay ?? '无'} | 额外压士气=${r.assaultExtraMor} (城防完整=${r.assaultFortIntact})`);
    }
    assert.equal(day1.assaultFortIntact, true, 'Day-1 Quwo assault hits intact fortification');
    assert.ok(day1.assaultExtraMor <= 4, 'Day-1 Quwo assault extra morale capped at <=4');
    // Day-1 assault MUST NOT cheese Quwo with ~30 KIA while being safer than steady!
    assert.ok(!(day1.outcome === 'win' && day1.playerKIA < steady.playerKIA * 0.5),
      `Day-1 assault must NOT be vastly safer than steady (day1 KIA=${day1.playerKIA}, steady KIA=${steady.playerKIA})`);
    console.log('[PASS] 6. Quwo 580-man benchmark confirms Day-1 assault no longer cheeses the city safer than steady');
  }

  console.log('\nALL ALL-OUT ASSAULT REWORK VERIFICATION CHECKS PASSED!');
} catch (err) {
  console.error(err);
  process.exit(1);
}
