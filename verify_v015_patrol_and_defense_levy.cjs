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

function createSeededWorld(seedInit = 145065, difficulty = 'normal', startProvId = 4545) {
  let state = seedInit >>> 0;
  const rng = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000);
  let clock = 1785000000000;
  Math.random = rng;
  Date.now = () => ++clock;

  const game = HedongHUD.createGameController('farm', difficulty, 'solo');
  const { sim, actorsMgr: actors, eventEngine: events, ledger } = game;
  sim.randomSource = rng;
  const ps = sim.foundSettlement(startProvId, 'player');
  // Re-init actors cleanly after founding on startProvId
  actors.actors = [];
  actors.combats = [];
  actors.townPatrolRecovery = {};
  actors._initWorldActors();
  actors._ensureExpansionActorsOnce();
  return { sim, actors, events, ledger, ps, rng };
}

function advanceDay(sim, actors) {
  if (actors.pendingThreat) actors.pendingThreat = null;
  sim.totalDays = (sim.totalDays || 1) + 1;
  sim.dayOfSeason = ((sim.dayOfSeason || 1) % 90) + 1;
  actors.stepDay();
  if (actors.pendingThreat) actors.pendingThreat = null;
  if ((actors.combats || []).length > 0) {
    actors._tickCombatDay();
  }
}

try {
  // =========================================================================
  // 1. Standing Patrol Migration, Gate/Field Separate Accounting, Levy Decoupling & Reload Idempotency
  // =========================================================================
  {
    const { sim, actors, events, ledger } = createSeededWorld(145065, 'normal', 4545);
    const jieyi = sim.settlementById.get('cap_jieyi');
    assert.equal(jieyi.households, 1219, 'Seed 145065 Jieyi must start at 1,219 households');
    const jieyiSpec = actors._getAllStandingPatrolSpecs().find((s) => s.id === 'ai_jieyi_patrol');
    assert.equal(jieyiSpec.capRatio, undefined, 'Fixed capRatio removed from standing patrol spec');

    const totalPatHp = actors._computeStandingPatrolHp(jieyi, jieyiSpec);
    assert.equal(totalPatHp, 151, `1,219-hh Jieyi standing patrol cap must be 151, got ${totalPatHp}`);
    assert.equal(jieyi.gateGarrisonHp, 53, `Jieyi gate reserve must be 53, got ${jieyi.gateGarrisonHp}`);
    const jSquads = actors.actors.filter((a) => a.sourceSettlementId === 'cap_jieyi' && a.role === 'patrol');
    assert.equal(jSquads.length, 2, 'Jieyi splits into 2 field squads');
    assert.deepEqual(jSquads.map((u) => u.hp).sort((a, b) => a - b), [49, 49], 'Two field squads each 49 men');
    assert.equal(actors.getDeployedMenForSettlement('cap_jieyi'), 151, 'Gate(53) + Field(49+49) = 151 deployed (separate accounting, zero double-count)');

    // Levy debuffs (Yi turmoil, Luoyi 0.38, Qin 1.45) affect levy cap ONLY, decoupled from standing patrol
    const yi = sim.settlementById.get('cap_yi');
    const yiSpec = actors._getAllStandingPatrolSpecs().find((s) => s.id === 'ai_yi_patrol');
    sim.jinStrife.yiTurmoilLevel = 0;
    const yiLevyClean = sim.getSettlementMaxArmyCap(yi);
    const yiPatClean = actors._computeStandingPatrolHp(yi, yiSpec);
    sim.jinStrife.yiTurmoilLevel = 3;
    const yiLevyDebuffed = sim.getSettlementMaxArmyCap(yi);
    const yiPatDebuffed = actors._computeStandingPatrolHp(yi, yiSpec);
    assert.ok(yiLevyDebuffed < yiLevyClean, 'Yi turmoil still reduces levy pool');
    assert.equal(yiPatDebuffed, yiPatClean, 'Yi turmoil does NOT reduce standing patrol cap');

    const luoyi = sim.settlementById.get('cap_luoyi');
    const qin = sim.settlementById.get('town_qin_border');
    assert.equal(sim.getSettlementMobilizationMult(luoyi), 0.50, 'Luoyi opening persistent crisis (3-layer -50%)');
    assert.equal(sim.getSettlementMobilizationMult(qin), 1.0, 'Qin border fixed 1.45 removed -> baseline 1.00');
    assert.equal(actors._computeStandingPatrolHp(luoyi, {}), sim.getPatrolGuardCapForHouseholds(luoyi.households));
    assert.equal(actors._computeStandingPatrolHp(qin, {}), sim.getPatrolGuardCapForHouseholds(qin.households));

    // Old save repeated reload check: strip gateGarrisonHp & expansionActorsInitialized, reload 3x => zero duplicate actors
    const pack1 = { sim: sim.exportState(), actors: actors.exportActorsState(), events: events.exportState(), warLedger: ledger.export() };
    delete pack1.actors.expansionActorsInitialized;
    for (const st of pack1.sim.settlementsState) delete st.gateGarrisonHp;
    const initCount = pack1.actors.actors.length;

    let curPack = pack1;
    for (let round = 0; round < 3; round++) {
      const simR = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
      assert.equal(simR.importState(curPack.sim), true);
      const actorsR = new window.HedongActors.ActorsManager(simR, null);
      assert.equal(actorsR.importActorsState(curPack.actors), true);
      assert.equal(actorsR.actors.length, initCount, `Reload round ${round + 1}: actor count stays ${initCount}`);
      assert.equal(simR.settlementById.get('cap_jieyi').gateGarrisonHp, 53, `Reload round ${round + 1}: gateGarrisonHp stays 53`);
      assert.equal(actorsR.getDeployedMenForSettlement('cap_jieyi'), 151, `Reload round ${round + 1}: deployed stays 151`);
      curPack = { sim: simR.exportState(), actors: actorsR.exportActorsState(), events: curPack.events, warLedger: curPack.warLedger };
    }
    console.log('[PASS] 1. Standing patrol migration (1,219hh Jieyi: 53 gate + 49 + 49 = 151), levy decoupling & 3x old-save reload idempotency');
  }

  // =========================================================================
  // 2. Normal Attack March Recon, Town Self-Defense Levy, Dedup & Refusal Reasons
  // =========================================================================
  {
    const { sim, actors, ps } = createSeededWorld(145065, 'normal', 4545);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const yishi = sim.settlementById.get('v_yishi');
    // Stock Jieyi & direct villages with realistic mid-game grain so levy is feasible
    sim.ensureSettlementStock(jieyi).grain = 5000;
    for (const sub of sim.settlements) {
      if (sub && !sub.is_reserved_slot && sub.id !== jieyi.id && sub.owner === 'jieyi') sim.ensureSettlementStock(sub).grain = 600;
    }

    // 2a. Undetected ambushing player army far from Jieyi does NOT trigger levy
    ps.tier = 4;
    sim.households.core = 600;
    sim.reconcileHouseholdsAndLabor();
    sim.resources.grain = 5000;
    // Move Jieyi scout & patrols away from 4545 so initial tile is undetected
    for (const u of actors.actors) {
      if (u.faction === 'jieyi') {
        u.provId = jieyi.anchor_id;
        u.path = [];
      }
    }
    const farTile = [...sim.provById.values()].find((p) => (
      p.passable && p.id !== 4545
      && !sim.bfsGraphDist([jieyi.anchor_id, yishi.anchor_id], false, 6).has(p.id)
      && actors.findPathAStar(p.id, jieyi.anchor_id, false).length >= 7
    ));
    assert.ok(farTile, 'Found distant undetected tile');
    const atk1 = actors.mobilizeMilitia(farTile.id, 140, false, { sourceSettlementId: 'player_main' });
    atk1.unitKey = 'unit_inf_bronze';
    atk1.ambush = true;
    atk1.ambushDaysLeft = 10;
    atk1.targetAttackSettlementId = jieyi.id;
    atk1.path = actors.findPathAStar(farTile.id, jieyi.anchor_id, false);
    const undetRes = actors._respondNpcVillageRaidThreat(atk1, jieyi);
    assert.equal(undetRes.mode, 'undetected', 'Far ambushing army must remain undetected');
    assert.equal(sim.getSettlementDraftCooldown(jieyi.id).onCooldown, false, 'Undetected army must not burn cooldown');

    // 2b. Formal attack on direct village (v_yishi) & detected march triggers town levy once, dedups second army
    atk1.ambush = false;
    atk1.provId = ps.anchor_id;
    atk1.targetAttackSettlementId = null;
    atk1.path = [];
    // Add a second player army on an adjacent tile in same wave to verify zero duplicate grain/cooldown/dispatch
    const adjToPs = [...sim.bfsGraphDist([ps.anchor_id], false, 1).keys()].find((id) => id !== ps.anchor_id);
    const atk2 = actors.mobilizeMilitia(adjToPs, 40, false, { sourceSettlementId: 'player_main' });
    atk2.unitKey = 'unit_inf_bronze';
    atk2.targetAttackSettlementId = yishi.id;
    atk2.path = actors.findPathAStar(adjToPs, yishi.anchor_id, false);
    // Move Jieyi patrols far away so standing patrols alone are insufficient for 180 men attacking v_yishi
    for (const u of actors.actors) {
      if (u.faction === 'jieyi' && u.role === 'patrol') u.provId = jieyi.anchor_id;
    }
    const grainBeforeYishi = sim.ensureSettlementStock(jieyi).grain;
    actors.selectedActorId = atk1.id;
    const attackYishiRes = actors.attackVillage(yishi.id, { mode: 'formal' });
    assert.equal(attackYishiRes.ok, true, attackYishiRes.msg);
    // Advance until recon detects the marching wave and Jieyi levies relief
    let yishiLevyDay = null;
    for (let d = 0; d < 40; d++) {
      advanceDay(sim, actors);
      const relief = actors.actors.find((a) => a.nomadResponse?.isTownDefense && a.sourceSettlementId === jieyi.id);
      if (relief && !yishiLevyDay) yishiLevyDay = sim.totalDays;
      if (yishiLevyDay && d >= 5) break;
    }
    assert.ok(yishiLevyDay !== null, 'Marching attack on direct village v_yishi must trigger Jieyi defense levy');
    const grainAfterYishi = sim.ensureSettlementStock(jieyi).grain;
    assert.ok(grainAfterYishi < grainBeforeYishi, 'Jieyi spent grain once for village defense levy');
    const townReliefUnits = actors.actors.filter((a) => a.nomadResponse?.isTownDefense && a.sourceSettlementId === jieyi.id && !a.isSuzerainVassalLevy);
    assert.equal(townReliefUnits.length, 1, 'Same threat wave must dispatch only ONE town levy unit (no dup)');
    assert.equal(sim.getSettlementDraftCooldown(jieyi.id).onCooldown, true, 'Jieyi entered 180-day cooldown');

    // Calling _respondNpcVillageRaidThreat again on atk2 (same threat) must NOT deduct grain or dispatch again
    const grainSnap = sim.ensureSettlementStock(jieyi).grain;
    const cdSnap = sim.getSettlementDraftCooldown(jieyi.id).remainingDays;
    const dupRes = actors._respondNpcVillageRaidThreat(atk2, yishi);
    assert.equal(dupRes.acted, false, 'Duplicate threat call must not re-act');
    assert.equal(sim.ensureSettlementStock(jieyi).grain, grainSnap, 'Zero duplicate grain deduction');
    assert.equal(sim.getSettlementDraftCooldown(jieyi.id).remainingDays, cdSnap, 'Zero duplicate cooldown refresh');

    // 2c. Direct attack on cap_jieyi itself: test cooldown block, insufficient_grain block, too_late block, and valid self-defense levy!
    const evalCd = actors._evaluateTownDefenseLevy(jieyi, jieyi, jieyi.anchor_id, 80, 5);
    assert.equal(evalCd.ok, false);
    assert.equal(evalCd.reason, 'cooldown', 'Town on 180d cooldown reports cooldown');

    // Clear cooldown, test insufficient_grain (below urban homeGrain ~330)
    sim.settlementDraftCooldowns[jieyi.id] = -999;
    sim.ensureSettlementStock(jieyi).grain = 200;
    const evalGrain = actors._evaluateTownDefenseLevy(jieyi, jieyi, jieyi.anchor_id, 80, 5);
    assert.equal(evalGrain.ok, false);
    assert.equal(evalGrain.reason, 'insufficient_grain', 'Low granary reports insufficient_grain');

    // Restore grain, test too_late (maxDays = 0)
    sim.ensureSettlementStock(jieyi).grain = 5000;
    const evalLate = actors._evaluateTownDefenseLevy(jieyi, jieyi, jieyi.anchor_id, 80, 0);
    assert.equal(evalLate.ok, false);
    assert.equal(evalLate.reason, 'too_late', 'Zero lead time reports too_late');

    // Valid self-defense levy on cap_jieyi itself (respecting real remaining manpower cap after the 102-man relief army!)
    const evalOk = actors._evaluateTownDefenseLevy(jieyi, jieyi, jieyi.anchor_id, 80, 5);
    assert.equal(evalOk.ok, true, `Jieyi self-defense levy should succeed: ${evalOk.detail}`);
    assert.equal(evalOk.selfDefend, true);
    assert.equal(evalOk.men, Math.min(80, evalOk.available));
    const actualStanding = (jieyi.gateGarrisonHp || 0)
      + actors.actors.filter((a) => a.faction === 'jieyi' && a.sourceSettlementId === jieyi.id && a.id.startsWith('ai_jieyi_patrol'))
        .reduce((s, a) => s + Math.max(0, Math.ceil(a.hp || 0)), 0);
    const actualRelief = townReliefUnits.reduce((s, a) => s + Math.max(0, Math.ceil(a.hp || 0)), 0);
    const expectedAvail = Math.max(0, evalOk.cap - evalOk.reserve - actualStanding - actualRelief);
    assert.equal(evalOk.men, Math.min(80, expectedAvail), `Real manpower conservation: ${evalOk.cap} cap - ${evalOk.reserve} reserve - ${actualStanding} standing - ${actualRelief} active relief = ${expectedAvail}`);
    console.log('[PASS] 2. March recon, direct village & town self-defense levy, dedup, and cooldown/grain/too_late refusal reasons');
  }

  // =========================================================================
  // 3. Direct Vassal Militia Assembly: 3+3+3=9 Launch, 3+4=7 Wait/Withdraw, and Town Independent Fallback
  // =========================================================================
  {
    const { sim, actors } = createSeededWorld(145065, 'normal', 4545);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const subs = ['v_sangquan', 'v_xuncheng', 'v_yishi', 'v_linjin', 'v_pingyang'].map((id) => sim.settlementById.get(id));
    for (const s of [jieyi, ...subs]) sim.ensureSettlementStock(s).grain = 1200;
    // Set exact capacities: sangquan/xuncheng/pingyang each hh=15 => cap=6 => sendCap=3, reserve=3
    subs[0].households = 15; // 桑泉: cap=6 -> send=3, reserve=3
    subs[1].households = 15; // 郇城: cap=6 -> send=3, reserve=3
    subs[2].households = 15; // 猗氏: cap=6 -> send=3, reserve=3
    // Put linjin & pingyang on cooldown so only the first 3 villages participate
    sim.recordSettlementDraftSuccess(subs[3].id);
    sim.recordSettlementDraftSuccess(subs[4].id);

    // 3a. Three villages each send 3 men => 9 >= 8 => merge at safe muster (cap_jieyi) and launch auxiliary corps!
    const plan9 = actors._planVassalMuster(jieyi, jieyi, jieyi.anchor_id, 9, 25);
    assert.equal(plan9.ok, true, `3x3 muster plan must succeed: ${plan9.reason}`);
    assert.equal(plan9.entries.length, 3, 'Exactly 3 villages selected');
    assert.deepEqual(plan9.entries.map((e) => e.men), [3, 3, 3], 'Each village sends 3 men');
    assert.deepEqual(plan9.entries.map((e) => e.homeReserve), [3, 3, 3], 'Each village keeps 3 local reserve');

    const grainBefore3 = Object.fromEntries(plan9.entries.map((e) => [e.seat.id, sim.ensureSettlementStock(e.seat).grain]));
    const disp9 = actors._dispatchVassalMuster(jieyi, jieyi, jieyi.anchor_id, plan9, { attackerEta: 18 });
    assert.equal(disp9.units.length, 3);
    for (const vRec of disp9.villages) {
      assert.equal(vRec.men, 3);
      assert.equal(vRec.homeReserve, 3);
      assert.ok(vRec.grainPaid > 0 && vRec.grainRemaining < grainBefore3[vRec.id], `${vRec.name} paid own grain`);
      assert.equal(vRec.cooldownRemaining, 180, `${vRec.name} entered 180d cooldown`);
      assert.equal(actors.getDeployedMenForSettlement(vRec.id), 3, `${vRec.name} deployed=3`);
    }
    // Step days until all 3 arrive at muster point and form auxiliary corps
    let formedCorps = null;
    for (let d = 0; d < 25; d++) {
      advanceDay(sim, actors);
      formedCorps = actors.actors.find((a) => a.id === `${disp9.musterId}_corps`);
      if (formedCorps) break;
    }
    assert.ok(formedCorps, '3 villages x 3 men (=9) must merge into auxiliary corps on arrival');
    assert.equal(formedCorps.hp, 9, 'Formed auxiliary corps has 9 men');
    for (const vRec of disp9.villages) {
      assert.equal(actors.getDeployedMenForSettlement(vRec.id), 3, `${vRec.name} still accounts 3 men after merge`);
    }
    console.log(`[PASS] 3a. 3-village muster (3+3+3=9) merged into auxiliary corps (${disp9.villages.map((v) => `${v.name}:出${v.men}/留${v.homeReserve}/粮-${v.grainPaid}/冷${v.cooldownRemaining}d`).join(' | ')})`);

    // 3b. Two villages arrive with 3 + 4 = 7 men (< 8) => MUST wait while feasible, then withdraw home without launching!
    sim.settlementDraftCooldowns[subs[3].id] = -999;
    sim.settlementDraftCooldowns[subs[4].id] = -999;
    subs[3].households = 15; // cap=6 -> send=3, reserve=3
    subs[4].households = 18; // cap=8 -> send=4, reserve=4
    const plan7 = actors._planVassalMuster(jieyi, jieyi, jieyi.anchor_id, 10, 25, { allowUnderThreshold: true });
    assert.equal(plan7.totalPlannedMen, 7, `Remaining 2 villages total 7 men, got ${plan7.totalPlannedMen}`);
    const disp7 = actors._dispatchVassalMuster(jieyi, jieyi, jieyi.anchor_id, plan7, { attackerEta: 18, deadlineDay: sim.totalDays + 15 });
    // Place them at muster point one by one and verify they NEVER launch as a 7-man corps, and withdraw home
    for (const u of disp7.units) { u.provId = plan7.musterProvId; u.path = []; }
    actors._stepVassalMusters(disp7.musterId);
    assert.equal(actors.actors.some((a) => a.id === `${disp7.musterId}_corps`), false, '7 men (<8) MUST NOT launch as auxiliary corps');
    assert.ok(disp7.units.every((u) => u.vassalMuster?.state === 'returning_home'), '7-man muster with no remaining reinforcements withdraws home');
    console.log('[PASS] 3b. 2-village muster (3+4=7 < 8) held/withdrew home without launching auxiliary corps');

    // 3c. When vassals cannot arrive in time (maxDays=1), town still independently evaluates & levies its own defense!
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.settlementDraftCooldowns[jieyi.id] = -999;
    for (const s of subs) sim.settlementDraftCooldowns[s.id] = -999;
    const planTooLate = actors._planVassalMuster(jieyi, jieyi, jieyi.anchor_id, 20, 1);
    assert.equal(planTooLate.ok, false, 'Vassals too far for 1-day window');
    const townSolo = actors._evaluateTownDefenseLevy(jieyi, jieyi, jieyi.anchor_id, 80, 1);
    assert.equal(townSolo.ok, true, 'Town independently levies own defense even when vassals cannot arrive in time');
    assert.equal(townSolo.men, 80);
    console.log('[PASS] 3c. Vassals unable to make muster => town independently levies 80 men');
  }

  // =========================================================================
  // 4a. Normal Battle Defeat of BOTH Patrol Squads => Dual Respawn Registration, Siege Pause & Post-Siege Recovery
  // =========================================================================
  {
    const { sim, actors, ps } = createSeededWorld(145065, 'normal', 4545);
    const jieyi = sim.settlementById.get('cap_jieyi');
    sim.ensureSettlementStock(jieyi).grain = 6000;
    ps.tier = 4;
    sim.households.core = 500;
    sim.reconcileHouseholdsAndLabor();
    sim.resources.grain = 8000;
    sim.diplomacy.jieyi = 'hostile';

    const p1 = actors.actors.find((a) => a.id === 'ai_jieyi_patrol');
    const p2 = actors.actors.find((a) => a.id === 'ai_jieyi_patrol_s2');
    assert.ok(p1 && p2, 'Both Jieyi standing patrol squads exist');

    // Defeat p1 and p2 via real _startCombat + _tickCombatDay
    const fieldTile = [...sim.provById.values()].find((p) => p.passable && p.id !== jieyi.anchor_id && p.id !== ps.anchor_id);
    const killer = actors.mobilizeMilitia(fieldTile.id, 260, false, { sourceSettlementId: 'player_main' });
    killer.unitKey = 'unit_guard_iron';
    killer.morale = 100;
    killer.maxMorale = 100;
    p1.provId = fieldTile.id; p1.path = []; p1.role = 'hostile';
    p2.provId = fieldTile.id; p2.path = []; p2.role = 'hostile';
    actors._startCombat(killer, p1, { _fromStep: true });
    const cb = actors.getCombatAtProv(fieldTile.id);
    actors._joinExistingCombat(cb, p2, false);
    for (let d = 0; d < 60 && actors.combats.length > 0; d++) {
      actors._tickCombatDay();
    }
    assert.equal(actors.actors.some((a) => a.id === 'ai_jieyi_patrol'), false, 'Squad 1 defeated in normal battle');
    assert.equal(actors.actors.some((a) => a.id === 'ai_jieyi_patrol_s2'), false, 'Squad 2 defeated in normal battle');
    assert.ok((actors.townPatrolRecovery?.ai_jieyi_patrol || 0) > sim.totalDays, 'Squad 1 registered for respawn');
    assert.ok((actors.townPatrolRecovery?.ai_jieyi_patrol_s2 || 0) > sim.totalDays, 'Squad 2 (_s2) registered for respawn');

    // Jump past 45d due day while under active siege => MUST pause, preserving both recovery keys
    sim.totalDays = Math.max(actors.townPatrolRecovery.ai_jieyi_patrol, actors.townPatrolRecovery.ai_jieyi_patrol_s2) + 1;
    actors.combats.push({ id: 'cb_siege_pause_test', targetSettlement: jieyi, prov: sim.provById.get(jieyi.anchor_id), player: { id: 'x', hp: 10 }, enemy: { id: 'y', hp: 10 }, playerUnits: [], enemyUnits: [] });
    actors._respawnTownPatrolsIfDue();
    assert.equal(actors.actors.some((a) => a.id === 'ai_jieyi_patrol'), false, 'Squad 1 paused during siege');
    assert.equal(actors.actors.some((a) => a.id === 'ai_jieyi_patrol_s2'), false, 'Squad 2 paused during siege');
    assert.ok(actors.townPatrolRecovery.ai_jieyi_patrol > 0 && actors.townPatrolRecovery.ai_jieyi_patrol_s2 > 0, 'Both eligibility keys preserved');

    // Lift siege => BOTH squads respawn and refill cleanly up to their live plan.squadHps caps (never 151!)
    actors.combats = actors.combats.filter((c) => c.id !== 'cb_siege_pause_test');
    actors._respawnTownPatrolsIfDue();
    const r1 = actors.actors.find((a) => a.id === 'ai_jieyi_patrol');
    const r2 = actors.actors.find((a) => a.id === 'ai_jieyi_patrol_s2');
    assert.ok(r1 && r2, 'Both squads respawned after siege lifted');
    const jSpecLive = actors._getAllStandingPatrolSpecs().find((s) => s.id === 'ai_jieyi_patrol');
    const livePlan = actors._getTownPatrolDivisionPlan(jieyi, actors._computeStandingPatrolHp(jieyi, jSpecLive), jSpecLive);
    assert.equal(r1.maxHp, livePlan.squadHps[0], `Squad 1 cap matches live plan (${livePlan.squadHps[0]}, not 151)`);
    assert.equal(r2.maxHp, livePlan.squadHps[1], `Squad 2 cap matches live plan (${livePlan.squadHps[1]}, not 151)`);
    for (let step = 0; step < 6; step++) {
      sim.totalDays += 15;
      r1.provId = jieyi.anchor_id; r2.provId = jieyi.anchor_id;
      actors._respawnTownPatrolsIfDue();
    }
    assert.equal(r1.hp, livePlan.squadHps[0], 'Squad 1 refilled to exact squad cap');
    assert.equal(r2.hp, livePlan.squadHps[1], 'Squad 2 refilled to exact squad cap');
    console.log(`[PASS] 4a. Normal battle loss of both patrol squads -> dual registration, siege pause & post-siege recovery to ${r1.hp}/${r2.hp}`);
  }

  // =========================================================================
  // 4b & 4c. Day-by-Day Jieyi Battle Benchmarks (Normal, Seed 145065, Start 4545, T4 250hh & 550hh, Main Army Only, No Alliance)
  // =========================================================================
  function runJieyiBattleBenchmark(playerHh, label, includePatrolCampaign = true) {
    const { sim, actors, ps } = createSeededWorld(145065, 'normal', 4545);
    const jieyi = sim.settlementById.get('cap_jieyi');
    // Settle 2 seasons (to autumn harvest) so Jieyi & villages hold normal harvest granaries while keeping Jieyi at 1,219 hh
    for (let s = 0; s < 2; s++) sim.settleSeason();
    jieyi.households = 1219;
    const jieyiGrainStart = Math.round(sim.ensureSettlementStock(jieyi).grain);
    const subNames = ['v_yishi', 'v_sangquan', 'v_xuncheng', 'v_linjin', 'v_pingyang'];
    const subGrainStart = Object.fromEntries(subNames.map((id) => [id, Math.round(sim.ensureSettlementStock(sim.settlementById.get(id)).grain)]));

    // Setup T4 player at 解西南台地 (4545) with playerHh households, bronze infantry + archers, main seat army only, no alliance
    ps.tier = 4;
    ps.hierarchy = 'town';
    sim.households.core = Math.round(playerHh * 0.7);
    sim.households.inlaw = Math.round(playerHh * 0.15);
    sim.households.external = playerHh - sim.households.core - sim.households.inlaw;
    sim.households.serf = 0;
    sim.reconcileHouseholdsAndLabor();
    sim.tech.tech_build_2 = true;
    sim.resources.grain = 8000;
    sim.resources.wood = 1000;
    sim.resources.wealth = 1000;
    sim.resources.copper = 400;
    sim.stability = 85;
    sim.polityAlliances = {};
    sim.npcAlliances = {};

    const playerCap = sim.getMainLevyCap();
    const playerArmyMen = Math.max(20, Math.floor(playerCap * 0.90));
    const playerArmy = actors.mobilizeMilitia(ps.anchor_id, playerArmyMen, false, { sourceSettlementId: 'player_main' });
    playerArmy.unitKey = 'unit_inf_bronze';
    playerArmy.spriteType = 'unit_inf_bronze';
    playerArmy.archerCount = Math.floor(playerArmyMen * 0.25);
    playerArmy.morale = 90;
    playerArmy.maxMorale = 90;

    let patrolMen = 0;
    if (includePatrolCampaign) {
      patrolMen = sim.getPatrolGuardCap(ps);
      sim.labor.patrol = patrolMen;
      actors.syncPatrolGuardFromLabor();
      actors.setPatrolGuardMode('campaign', { targetCorpsId: playerArmy.corpsId || 'corps_levy_1', quiet: true });
      for (const pg of actors.getPlayerPatrolGuards()) {
        pg.provId = ps.anchor_id;
        pg.path = [];
        pg.morale = 90;
        pg.maxMorale = 90;
      }
    }
    actors.selectedCorpsId = playerArmy.corpsId || 'corps_levy_1';
    actors.selectedActorId = playerArmy.id;

    const totalPlayerMen = playerArmyMen + patrolMen;
    const startDay = sim.totalDays;
    const atkRes = actors.attackVillage(jieyi.id, { mode: 'formal' });
    assert.equal(atkRes.ok, true, `${label}: attackVillage failed: ${atkRes.msg}`);

    const logLines = [];
    let detectDay = null;
    let detectSource = null;
    let levyDay = null;
    let levyMen = 0;
    let levyReason = null;
    let musterLaunchDay = null;
    let musterMen = 0;
    let reliefArriveDay = null;
    let siegeStartDay = null;
    let siegePeakDefHp = 0;
    let outcome = 'ongoing';

    for (let step = 0; step < 90; step++) {
      // 若途中遭遇解邑巡军野战并击退之，玩家部队会清空行军指令，此处模拟玩家继续推进攻城
      if (actors.combats.length === 0) {
        const idlePlayer = actors.actors.filter((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && a.provId !== jieyi.anchor_id && (!a.path || a.path.length === 0));
        if (idlePlayer.length > 0 && !actors.pendingConquest) {
          actors.selectedCorpsId = idlePlayer[0].corpsId || 'corps_levy_1';
          actors.selectedActorId = idlePlayer[0].id;
          actors.attackVillage(jieyi.id, { mode: 'formal' });
        }
      }
      advanceDay(sim, actors);
      const day = sim.totalDays;
      const relDay = day - startDay;
      const evalRec = sim.flags?.npcDefenseThreats?.[`${jieyi.id}::${jieyi.id}`];
      if (evalRec && detectDay === null) {
        detectDay = evalRec.day;
        detectSource = evalRec.detectSource;
        levyReason = evalRec.townLevy?.reason || evalRec.reason;
        if (evalRec.townLevy?.acted) {
          levyDay = evalRec.day;
          levyMen = evalRec.townLevy.men;
        }
      }
      const townRelief = actors.actors.find((a) => a.nomadResponse?.isTownDefense && a.sourceSettlementId === jieyi.id && !a.isSuzerainVassalLevy);
      const musterCorps = actors.actors.find((a) => a.nomadResponse?.isMusteredCorps && a.nomadResponse?.townId === jieyi.id);
      if (musterCorps && musterLaunchDay === null) {
        musterLaunchDay = day;
        musterMen = musterCorps.maxHp;
      }
      if ((townRelief && townRelief.provId === jieyi.anchor_id) || (musterCorps && musterCorps.provId === jieyi.anchor_id)) {
        if (reliefArriveDay === null) reliefArriveDay = day;
      }
      const siegeCb = actors.combats.find((c) => c.targetSettlement?.id === jieyi.id);
      if (siegeCb) {
        if (siegeStartDay === null) siegeStartDay = day;
        siegePeakDefHp = Math.max(siegePeakDefHp, siegeCb.enemy.hp);
      }

      const pLiveList = actors.actors.filter((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      const pHp = siegeCb
        ? siegeCb.player.hp
        : pLiveList.reduce((s, u) => s + Math.round(u.hp || 0), 0);
      const leadProv = pLiveList[0]?.provId ?? '亡';
      const jSpec = actors._getSiegeGarrisonSpec(jieyi);
      const jPatField = actors.actors
        .filter((a) => a.sourceSettlementId === jieyi.id && (a.patrolSpecId === 'ai_jieyi_patrol' || a.role === 'patrol'))
        .reduce((s, a) => s + Math.round(a.hp || 0), 0);
      const jGrain = Math.round(sim.ensureSettlementStock(jieyi).grain);

      if (relDay <= 25 || siegeCb || actors.pendingConquest?.settlement?.id === jieyi.id || pHp <= 0) {
        logLines.push(
          `D+${String(relDay).padStart(2, '0')}(总D${day}): 我军${pHp}人@${leadProv} | 解邑城守=${siegeCb ? `围城中(敌${siegeCb.enemy.hp}/我${siegeCb.player.hp})` : `${jSpec.expectedHp}(城卒50+留守${jSpec.gateReserveHp}+巡${jSpec.patrolHp}+援${jSpec.garrisonHp})`} | 巡野=${jPatField} | 邑粮=${jGrain}`
        );
      }

      if (actors.pendingConquest?.settlement?.id === jieyi.id || jieyi.owner === 'player') {
        outcome = 'player_captured_jieyi';
        break;
      }
      if (pHp <= 0 && actors.combats.length === 0) {
        outcome = 'player_defeated';
        break;
      }
    }

    const jieyiGrainEnd = Math.round(sim.ensureSettlementStock(jieyi).grain);
    const gateEnd = jieyi.gateGarrisonHp;
    return {
      label,
      playerHh,
      playerArmyMen: totalPlayerMen,
      levyPart: playerArmyMen,
      patrolPart: patrolMen,
      startDay,
      detectDay,
      detectSource,
      levyDay,
      levyMen,
      levyReason,
      musterLaunchDay,
      musterMen,
      reliefArriveDay,
      siegeStartDay,
      siegePeakDefHp,
      jieyiGrainStart,
      jieyiGrainEnd,
      gateEnd,
      subGrainStart,
      outcome,
      logLines,
    };
  }

  const res250 = runJieyiBattleBenchmark(250, 'T4-250户主邑军攻解邑（征兵+巡卫出征）', true);
  const res550 = runJieyiBattleBenchmark(550, 'T4-550户主邑军攻解邑（征兵+巡卫出征）', true);

  console.log('\n================ 解邑逐日复测报告（普通难度 · 种子 145065 · 解西南台地 4545） ================');
  for (const r of [res250, res550]) {
    console.log(`\n--- ${r.label} (我军 ${r.playerArmyMen} 人 = 征兵${r.levyPart} + 巡卫${r.patrolPart}) ---`);
    console.log(`开战日=D${r.startDay} | 侦察日=${r.detectDay ? `D${r.detectDay}(${r.detectSource})` : '未触发'} | 本城征援=${r.levyMen}人(${r.levyDay ? `D${r.levyDay}` : r.levyReason}) | 属村合编=${r.musterMen}人(${r.musterLaunchDay ? `D${r.musterLaunchDay}` : '未合编'}) | 援军到位=${r.reliefArriveDay ? `D${r.reliefArriveDay}` : '无'} | 围城日=${r.siegeStartDay ? `D${r.siegeStartDay}` : '未接城'} | 守城峰值=${r.siegePeakDefHp}人 | 战后留守=${r.gateEnd}人 | 解邑粮=${r.jieyiGrainStart}->${r.jieyiGrainEnd} | 战果=${r.outcome}`);
    for (const line of r.logLines.slice(0, 35)) console.log('  ' + line);
  }

  assert.ok(res250.detectDay !== null, '250hh attack must be detected by Jieyi recon');
  assert.ok(res550.detectDay !== null, '550hh attack must be detected by Jieyi recon');
  assert.ok(res550.levyMen > 0, '550hh T4 main army must trigger Jieyi self-defense levy');
  assert.equal(res250.outcome, 'player_defeated', '250hh T4 main army alone must NOT easily take 1,219hh T5 Jieyi');
  assert.ok(res250.gateEnd > 0, 'Gate garrison must retain surviving men when player is defeated');

  console.log('\nALL V0.1.5 PATROL & DEFENSE LEVY VERIFICATION CHECKS PASSED!');
} finally {
  Math.random = realRandom;
  Date.now = realNow;
}
