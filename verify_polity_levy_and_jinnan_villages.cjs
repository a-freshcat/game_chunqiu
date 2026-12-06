'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const root = __dirname;
const { loadHeadlessHud, loadGameScripts } = require(path.join(root, 'regression/headless.js'));
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);
global.__HEDONG_HEADLESS_TEST__ = true;

const realRandom = Math.random;
const realNow = Date.now;

function createSeededWorld(seedInit = 145065, difficulty = 'normal') {
  let state = seedInit >>> 0;
  const rng = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000);
  let clock = 1786000000000;
  Math.random = rng;
  Date.now = () => ++clock;

  const game = HedongHUD.createGameController('farm', difficulty, 'solo');
  const { sim, actorsMgr: actors, eventEngine: events, ledger } = game;
  sim.randomSource = rng;
  const ps = sim.foundSettlement(4545, 'player');
  actors.actors = [];
  actors.combats = [];
  actors.townPatrolRecovery = {};
  actors._initWorldActors();
  actors._ensureExpansionActorsOnce();
  return { sim, actors, events, ledger, ps };
}

try {
  // =========================================================================
  // 1. Multi-seed Levy Multiplier Migration, Short-term Expiry, Persistent Recovery & Patrol Independence
  // =========================================================================
  const SEEDS = [11, 145065, 145061];
  const openingAudit = [];
  for (const seed of SEEDS) {
    const { sim, actors } = createSeededWorld(seed, 'normal');
    const row = { seed };
    for (const sid of ['cap_yi', 'town_quwo', 'cap_luoyi', 'town_qin_border']) {
      const s = sim.settlementById.get(sid);
      const bd = sim.getSettlementLevyModifierBreakdown(s);
      const spec = actors._getAllStandingPatrolSpecs().find((x) => x.townId === sid);
      row[sid] = {
        hh: s.households,
        levyMult: bd.mult,
        persistentDelta: bd.persistentDelta,
        shortTermDelta: bd.shortTermDelta,
        levyCap: sim.getSettlementMaxArmyCap(s),
        patrolCap: actors._computeStandingPatrolHp(s, spec),
        grain: Math.round(sim.ensureSettlementStock(s).grain),
      };
    }
    assert.equal(row.cap_yi.levyMult, 0.65, `Seed ${seed}: Yi opening = 1 - 0.20(persistent) - 0.15(shortTerm) = 0.65`);
    assert.equal(row.town_quwo.levyMult, 1.0, `Seed ${seed}: Quwo baseline 1.00`);
    assert.equal(row.cap_luoyi.levyMult, 0.50, `Seed ${seed}: Luoyi opening persistent crisis 0.50 (no fixed 0.38)`);
    assert.equal(row.town_qin_border.levyMult, 1.0, `Seed ${seed}: Qin border baseline 1.00 (no fixed 1.45)`);
    openingAudit.push(row);
  }
  console.log('[AUDIT-1] Multi-seed opening baseline (11 / 145065 / 145061):');
  for (const r of openingAudit) {
    console.log(
      `  seed=${r.seed}: 翼城(${r.cap_yi.hh}户, 征召${r.cap_yi.levyCap}@×${r.cap_yi.levyMult}, 巡防${r.cap_yi.patrolCap}, 粮${r.cap_yi.grain}) | ` +
      `曲沃(${r.town_quwo.hh}户, 征召${r.town_quwo.levyCap}@×${r.town_quwo.levyMult}, 巡防${r.town_quwo.patrolCap}, 粮${r.town_quwo.grain}) | ` +
      `洛邑(${r.cap_luoyi.hh}户, 征召${r.cap_luoyi.levyCap}@×${r.cap_luoyi.levyMult}, 巡防${r.cap_luoyi.patrolCap}) | ` +
      `彭衙秦(${r.town_qin_border.hh}户, 征召${r.town_qin_border.levyCap}@×${r.town_qin_border.levyMult}, 巡防${r.town_qin_border.patrolCap})`
    );
  }

  // Test short-term shock expiry, persistent crisis recovery, trait display, and standing patrol immunity
  {
    const { sim, actors, events } = createSeededWorld(145065, 'normal');
    const yi = sim.settlementById.get('cap_yi');
    const luoyi = sim.settlementById.get('cap_luoyi');
    const qin = sim.settlementById.get('town_qin_border');
    const yiPatBefore = actors._computeStandingPatrolHp(yi, {});

    // Traits separately show persistent crisis & short-term shock with basis & clearance condition
    const yiTraits = sim.getSettlementTraits(yi);
    assert.ok(yiTraits.some((t) => t.id === 'yi_turmoil' && /持续危机/.test(t.name) && /解除条件/.test(t.detail)), 'Yi persistent crisis displayed separately');
    assert.ok(yiTraits.some((t) => t.id === 'yi_regicide_shock' && /短期冲击/.test(t.name) && /到期自动消退/.test(t.detail)), 'Yi short-term shock displayed separately');

    // Day 181: Yi opening short-term shock (-15%) expires automatically -> mult recovers 0.65 -> 0.80
    sim.totalDays = 181;
    sim.tickSettlementLevyModifiers({ seasonal: false });
    assert.equal(sim.getSettlementMobilizationMult(yi), 0.80, 'Yi short-term shock expires after 180d -> 0.80');
    assert.equal(actors._computeStandingPatrolHp(yi, {}), yiPatBefore, 'Standing patrol unaffected by levy recovery');

    // Qin eastward event adds short-term +20% (360d) and expires cleanly at +360d
    events._applyChronicleAction('y704_trade_qin', {});
    assert.equal(sim.getSettlementMobilizationMult(qin), 1.20, 'Qin event adds short-term +20%');
    sim.totalDays += 360;
    sim.tickSettlementLevyModifiers({ seasonal: false });
    assert.equal(sim.getSettlementMobilizationMult(qin), 1.0, 'Qin short-term muster expires after 360d -> 1.00');

    // Persistent crisis recovery: when Yi is stable (>=70), well-fed (>=600), no recent battle loss -> 4 seasons relieves 1 level -> 1.00!
    yi.stability = 78;
    sim.ensureSettlementStock(yi).grain = 2500;
    yi.lastBattleLossDay = -999;
    for (let s = 0; s < 4; s++) sim.tickSettlementLevyModifiers({ seasonal: true });
    assert.equal(sim.jinStrife.yiTurmoilLevel, 0, 'Yi persistent crisis relieves from 1 -> 0 after 4 stable peaceful seasons');
    assert.equal(sim.getSettlementMobilizationMult(yi), 1.0, 'Yi levy mult recovers to 1.00 once persistent crisis clears');

    // Luoyi persistent crisis steps down -50% -> -35% -> -20% -> 0% over 12 peaceful stable seasons
    luoyi.stability = 85;
    sim.ensureSettlementStock(luoyi).grain = 5000;
    luoyi.lastBattleLossDay = -999;
    for (let s = 0; s < 4; s++) sim.tickSettlementLevyModifiers({ seasonal: true });
    assert.equal(sim.getSettlementMobilizationMult(luoyi), 0.65, 'Luoyi steps down lv3 -> lv2 (0.65)');
    for (let s = 0; s < 8; s++) sim.tickSettlementLevyModifiers({ seasonal: true });
    assert.equal(sim.getSettlementMobilizationMult(luoyi), 1.0, 'Luoyi fully recovers to 1.00 after prolonged peace & stability');
    console.log('[PASS] 1. Fixed multipliers migrated; short-term expiry, persistent recovery, traits & patrol independence verified');
  }

  // =========================================================================
  // 2. Historical Progression (Unintervened 3 Seeds) & 3 Intervention Classes + Scoped Story Troops + 180d Cooldown
  // =========================================================================
  for (const seed of SEEDS) {
    const { sim, actors, events } = createSeededWorld(seed, 'normal');
    const quwo = sim.settlementById.get('town_quwo');
    const yi = sim.settlementById.get('cap_yi');
    sim.ensureSettlementStock(quwo).grain = 6000;
    sim.ensureSettlementStock(sim.settlementById.get('town_guo')).grain = 4000;

    // 724 BCE raid: real levy, grain deduction, 180d cooldown, scoped story troops (no dup!)
    sim.year = 7; // 724 BCE
    const qGrainBefore = sim.ensureSettlementStock(quwo).grain;
    events._applyChronicleAction('y724_neutral', {});
    const raid724 = actors.actors.find((a) => a.role === 'jin_strife_quwo');
    assert.ok(raid724, `Seed ${seed}: 724 BCE Quwo raid launched`);
    assert.ok(raid724.regularHp > 0 && raid724.storyTroops?.quota === 30, 'Raid uses real regular levy + 30 scoped story troops');
    assert.ok(sim.ensureSettlementStock(quwo).grain < qGrainBefore, 'Quwo paid real grain');
    assert.equal(sim.getSettlementDraftCooldown(quwo.id).onCooldown, true, 'Quwo entered 180d draft cooldown');

    // Attempt to re-issue story troops for same campaignKey => strictly deduplicated (never spawned twice!)
    actors.actors = actors.actors.filter((a) => a.id !== raid724.id);
    sim.settlementDraftCooldowns[quwo.id] = -999;
    const dupRaid = actors.launchQuwoRaidOnYi({ campaignKey: 'HIST_724_ZHUANGBO_SLAYS_XIAOHU', storyQuota: 30, quiet: true });
    assert.equal(dupRaid.storyTroops, null, 'Same campaignKey story troops MUST NOT spawn twice');
    actors._settleStoryTroopsAfterCampaign(raid724);
    assert.ok(sim.flags.storyTroopsSettled['HIST_724_ZHUANGBO_SLAYS_XIAOHU::town_quwo'], 'Story troops settled post-campaign');
    actors.actors = actors.actors.filter((a) => a.role !== 'jin_strife_quwo');

    // 718 BCE & 705 BCE -> 679 BCE military annexation -> 678 BCE royal investiture
    sim.totalDays += 200;
    sim.year = 13; // 718 BCE
    events._applyChronicleAction('y718_neutral', {});
    const relief718 = actors.actors.find((a) => a.role === 'jin_strife_relief');
    assert.ok(relief718 && relief718.storyTroops?.quota === 30, '718 BCE relief uses real levy + 30 story guard');
    actors._settleStoryTroopsAfterCampaign(relief718);
    actors.actors = actors.actors.filter((a) => a.role !== 'jin_strife_quwo' && a.role !== 'jin_strife_relief');

    sim.totalDays += 200;
    sim.year = 26; // 705 BCE
    events._applyChronicleAction('y705_neutral', {});
    actors.actors = actors.actors.filter((a) => a.role !== 'jin_strife_quwo');

    // 679 BCE: Military annexation & dynamic transfer (defer investiture to 678 BCE!)
    sim.totalDays += 360;
    sim.year = 52; // 679 BCE
    events._applyChronicleAction('y679_unify_accept', { chronicleScheduled: true, deferInvestitureTo678: true });
    assert.equal(yi.owner, 'quwo', `Seed ${seed}: 679 BCE military annexation takes cap_yi`);
    assert.equal(sim.jinStrife.militaryAnnexed, true);
    assert.equal(sim.jinStrife.militaryAnnexYearBce, 679);
    assert.equal(sim.jinStrife.quwoLegitimized, false, '679 BCE military annexation separate from 678 BCE royal investiture');
    assert.equal(sim.settlementById.get('v_tianma_qucun').owner, 'quwo', 'Actual jin_yi subject transferred');
    assert.equal(sim.settlementById.get('v_baishe').owner, 'neutral', 'Neutral village NOT mistakenly transferred');

    // 678 BCE: Separate Zhou royal investiture step
    sim.year = 53; // 678 BCE
    sim.stepJinStrifeSeason();
    assert.equal(sim.jinStrife.quwoLegitimized, true, `Seed ${seed}: 678 BCE Zhou royal investiture granted`);
    assert.equal(sim.jinStrife.royalInvestitureYearBce, 678);
    assert.equal(sim.jinStrife.outcome, 'quwo_unified');
    assert.equal(sim.jinStrife.alteredHistory, false);
  }
  console.log('[PASS] 2a. Unintervened seeds (11 / 145065 / 145061) complete 724->718->705->679 annexation->678 investiture with real levy, 180d cooldown & deduplicated story troops');

  // Class B (earlier direct delay, but Quwo still wins later -> historical quwo_unified) vs Class C (direct battle holds Yi -> altered history yi_revived)
  {
    // Class B: Player directly repels 718 BCE raid, then stops; Quwo conquers cap_yi by 679 BCE
    const { sim, events } = createSeededWorld(145065, 'normal');
    sim.year = 13; // 718 BCE
    sim.recordPlayerJinStrifeIntervention({ kind: 'direct_relief_yi', side: 'yi', repelledQuwo: true, battleId: 'b_718_delay' });
    // Later Quwo still conquers cap_yi
    sim.year = 52; // 679 BCE
    sim.transferDefeatedPolitySubjects('jin_yi', 'quwo', 'town_quwo', { fromCapitalId: 'cap_yi' });
    sim.jinStrife.militaryAnnexed = true;
    sim.jinStrife.militaryAnnexYearBce = 679;
    const fDelay = sim.evaluateJinStrifeFinale();
    assert.equal(fDelay.branch, 'quwo_unified', 'Earlier delay recorded, but actual battlefield conquest still gives quwo_unified');
    assert.equal(fDelay.hadEarlierDelay, true, 'Earlier player delay preserved in record');
    assert.equal(fDelay.altered, false);

    // Class C: Player directly fights AND cap_yi remains held by jin_yi at finale => altered history yi_revived!
    const { sim: simC, events: eventsC } = createSeededWorld(145065, 'normal');
    simC.year = 13;
    simC.recordPlayerJinStrifeIntervention({ kind: 'direct_relief_yi', side: 'yi', repelledQuwo: true, battleId: 'b_718_save' });
    simC.year = 52;
    eventsC._applyChronicleAction('y679_unify_accept', {});
    assert.equal(simC.settlementById.get('cap_yi').owner, 'jin_yi', 'Class C: Yi stays intact');
    assert.equal(simC.jinStrife.outcome, 'yi_revived', 'Class C: Enters altered history yi_revived');
    assert.equal(simC.jinStrife.alteredHistory, true);
    assert.equal(simC.jinStrife.yiTurmoilLevel, 0, 'Class C: Yi turmoil cleared');
    console.log('[PASS] 2b. Intervention contrast verified: spectator vs short-term delay (quwo_unified) vs decisive direct battle (yi_revived)');
  }

  // =========================================================================
  // 3. Jinnan Villages Audit, Generic T3 Real Labels, Dual Transfer Paths & Save/Load Preservation
  // =========================================================================
  {
    const { sim, actors, events, ledger } = createSeededWorld(145065, 'normal');
    // 3a. Opening ownerships of Jinnan adjusted settlements
    for (const id of ['v_baishe', 'v_hanpo', 'v_anyi', 'v_yuqiu']) {
      const s = sim.settlementById.get(id);
      assert.equal(s.owner, 'neutral', `${s.name} opens neutral`);
      assert.equal(s.protectorId, null, `${s.name} has no forced opening protector`);
    }
    for (const id of ['v_gujiang', 'v_weiyuan', 'v_ruijin']) {
      const s = sim.settlementById.get(id);
      assert.equal(s.owner, 'quwo', `${s.name} stays Quwo direct`);
      assert.equal(s.subType, 'direct');
    }

    // 3b. All 15 T3 strongholds display their ACTUAL name and zero anti-Quwo hardcoded text!
    const t3List = sim.settlements.filter((s) => s && !s.is_reserved_slot && (s.tier === 3 || s.hierarchy === 'stronghold'));
    assert.equal(t3List.length, 15, 'All 15 T3 strongholds present');
    for (const s of t3List) {
      const lbl = sim.getSettlementStance(s).label;
      assert.ok(lbl.includes(s.name), `T3 ${s.id} label must include actual name ${s.name}, got: ${lbl}`);
      assert.equal(/抗衡曲沃/.test(lbl), false, `T3 ${s.id} must NOT contain legacy anti-Quwo label: ${lbl}`);
    }

    // 3c. Dynamic relationship formed during normal play is preserved across save/load, AND neutral villages are NEVER swept into transfers!
    const baishe = sim.settlementById.get('v_baishe');
    const jieyi = sim.settlementById.get('cap_jieyi');
    sim._assignNominalProtection(baishe, jieyi);
    assert.equal(baishe.protectorId, 'cap_jieyi');

    // Make v_fushan genuinely independent neutral before testing BOTH transfer paths
    const fushan = sim.settlementById.get('v_fushan');
    fushan.owner = 'neutral';
    fushan.subType = 'neutral';
    fushan.protectorId = null;
    fushan.nominalProtectorKey = null;

    // Save & reload => baishe keeps its organically formed jieyi protection, fushan stays neutral
    const pack = { sim: sim.exportState(), actors: actors.exportActorsState(), events: events.exportState(), warLedger: ledger.export() };
    const simR = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
    assert.equal(simR.importState(pack.sim), true);
    assert.equal(simR.settlementById.get('v_baishe').protectorId, 'cap_jieyi', 'Organic protection preserved across save/load');
    assert.equal(simR.settlementById.get('v_fushan').owner, 'neutral', 'Neutral status preserved across save/load');

    // Path 1: Military transfer (transferDefeatedPolitySubjects)
    const movedMil = simR.transferDefeatedPolitySubjects('jin_yi', 'quwo', 'town_quwo', { fromCapitalId: 'cap_yi' });
    assert.ok(movedMil.includes('cap_yi') && movedMil.includes('v_tianma_qucun') && movedMil.includes('v_jiangyi'));
    assert.equal(movedMil.includes('v_fushan'), false, 'Military transfer must NOT grab independent neutral v_fushan');
    assert.equal(simR.settlementById.get('v_baishe').protectorId, 'cap_jieyi', 'Military transfer must NOT overwrite v_baishe');

    // Path 2: Historical event transfer (y679_unify_accept) on fresh world with v_fushan neutral
    const w2 = createSeededWorld(145065, 'normal');
    const f2 = w2.sim.settlementById.get('v_fushan');
    f2.owner = 'neutral'; f2.subType = 'neutral'; f2.protectorId = null; f2.nominalProtectorKey = null;
    w2.events._applyChronicleAction('y679_unify_accept', {});
    assert.equal(w2.sim.settlementById.get('cap_yi').owner, 'quwo');
    assert.equal(w2.sim.settlementById.get('v_tianma_qucun').owner, 'quwo');
    assert.equal(w2.sim.settlementById.get('v_fushan').owner, 'neutral', 'Event transfer must NOT grab independent neutral v_fushan');
    console.log('[PASS] 3. All 15 T3 real labels, Jinnan neutral openings, dual transfer paths & save/load preservation verified');
  }

  console.log('\nALL POLITY EVENT LEVY, JINNAN SETTLEMENT & HISTORICAL CAMPAIGN CHECKS PASSED!');
} finally {
  Math.random = realRandom;
  Date.now = realNow;
}
