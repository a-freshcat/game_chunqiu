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
}

function findTileAtDist(sim, anchorId, exactDist) {
  const dMap = sim.bfsGraphDist([anchorId], false, exactDist);
  for (const [pid, d] of dMap.entries()) {
    if (d !== exactDist) continue;
    const p = sim.provById.get(pid);
    if (p && p.passable && !p.isFloodedNow) return pid;
  }
  return null;
}

// =========================================================================
// Mirror Group A: Royal Court attacking prepared T4 / T5 + Ordinary Raider Divert + Relief Intercept
// =========================================================================
{
  // A1: Royal Court (260 cav) approaches prepared T5 Jieyi -> forecasts on-site/emergency/relief at ETA -> diverts to peripheral village!
  {
    const { sim, actors, ledger } = createWorld(145065);
    const courtCamp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    sim.nomadCourt.holderId = courtCamp.id;
    const jieyi = sim.settlementById.get('cap_jieyi');
    const startTile = findTileAtDist(sim, jieyi.anchor_id, 5);
    assert.ok(startTile);

    const exp = {
      id: 'nomad_exp_test_t5',
      campId: courtCamp.id,
      courtCall: true,
      unbribable: true,
      isGrandRaid: true,
      grandTargetTownId: jieyi.id,
      grandTargetTownUid: jieyi.entityUid,
      grandTargetTownName: jieyi.name,
      peripheralQueue: [],
      goal: { kind: 'settlement', id: jieyi.id, uid: jieyi.entityUid, name: jieyi.name, provId: jieyi.anchor_id },
      rallyId: startTile,
      phase: 'march',
      assemblyUntil: 1,
      marchUntil: 80,
      warId: null,
    };
    const u1 = {
      id: 'court_u1_t5', name: '北原王庭主力', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: courtCamp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: startTile, hp: 260, maxHp: 260, morale: 75, maxMorale: 75, chariot: false,
      nomadState: 'expedition', nomadExpeditionId: exp.id, nomadDeployed: 260, nomadMarchFood: 80,
      courtExpedition: true, unbribable: true, targetSettlementId: jieyi.id,
      path: actors.findPathAStar(startTile, jieyi.anchor_id, false), stepProgress: 0, facing: 1,
    };
    actors.actors.push(u1);
    sim.nomadExpeditions.push(exp);
    const war = ledger.openNomadExpedition(exp, courtCamp, { provId: jieyi.anchor_id, site: jieyi, men: 200 });
    exp.warId = war?.id || null;

    // Pre-check ETA forecast before stepping
    const evalT5 = actors._estimateNomadTargetDefenseAtEta(jieyi, startTile, [u1]);
    assert.ok(evalT5.expectedOnSiteHp + evalT5.expectedEmergencyHp > 0, 'Must forecast capital on-site/emergency muster at ETA');
    assert.ok(evalT5.requiredMen > 260, `Prepared T5 Jieyi ETA requiredMen (${evalT5.requiredMen}) must exceed 260 cav`);

    actors._stepNomadExpeditions();
    assert.ok(exp.lastDecision, 'Expedition must record its tactical decision');
    assert.equal(exp.lastDecision.decision, 'divert_peripheral', `260-cav Court must divert from prepared T5 Jieyi to peripheral village, got ${exp.lastDecision.decision}`);
    assert.notEqual(exp.goal.id, jieyi.id, 'Expedition goal must switch to peripheral village');
    console.log(`[REPORT] 镜像A1: 王庭260骑攻有备T5【${jieyi.name}】 | 预计抵城=${evalT5.etaDays}日 | 侦知守军预计=${evalT5.totalEstimatedDefense}人(城内${evalT5.visibleInCity}/在途援军${evalT5.expectedReliefHp}/预期现场征${evalT5.expectedOnSiteHp}/预期紧急批次${evalT5.expectedEmergencyHp}) | 门槛=${evalT5.requiredMen} | 决策=${exp.lastDecision.decision} -> 改打外围【${exp.lastDecision.divertedToName}】`);
  }

  // A2: Strong Royal Court (680 cav) approaches prepared T4 town_huo -> ETA defense within threshold -> proceeds with formal assault!
  {
    const { sim, actors, ledger } = createWorld(145065);
    const courtCamp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    sim.nomadCourt.holderId = courtCamp.id;
    const huo = sim.settlementById.get('town_huo');
    const startTile = findTileAtDist(sim, huo.anchor_id, 2);
    assert.ok(startTile);

    const exp = {
      id: 'nomad_exp_test_t4',
      campId: courtCamp.id,
      courtCall: true,
      unbribable: true,
      goal: { kind: 'settlement', id: huo.id, uid: huo.entityUid, name: huo.name, provId: huo.anchor_id },
      rallyId: startTile,
      phase: 'march',
      assemblyUntil: 1,
      marchUntil: 80,
      warId: null,
    };
    const u1 = {
      id: 'court_u1_t4', name: '北原王庭左翼', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: courtCamp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: startTile, hp: 340, maxHp: 340, morale: 75, maxMorale: 75, chariot: false,
      nomadState: 'expedition', nomadExpeditionId: exp.id, nomadDeployed: 340, nomadMarchFood: 90,
      courtExpedition: true, unbribable: true, targetSettlementId: huo.id,
      path: actors.findPathAStar(startTile, huo.anchor_id, false), stepProgress: 0, facing: 1,
    };
    const u2 = {
      ...u1, id: 'court_u2_t4', name: '北原王庭右翼', path: actors.findPathAStar(startTile, huo.anchor_id, false),
    };
    actors.actors.push(u1, u2);
    sim.nomadExpeditions.push(exp);
    const war = ledger.openNomadExpedition(exp, courtCamp, { provId: huo.anchor_id, site: huo, men: 300 });
    exp.warId = war?.id || null;

    const evalT4 = actors._estimateNomadTargetDefenseAtEta(huo, startTile, [u1, u2]);
    assert.ok(680 >= evalT4.requiredMen, `680-cav Court must exceed prepared T4 Huo ETA threshold (${evalT4.requiredMen})`);

    let startedBattle = null;
    for (let d = 1; d <= 15; d++) {
      advanceDay(sim, actors);
      const cb = actors.combats.find((c) => c.historicalWarId === exp.warId);
      if (cb) { startedBattle = cb; break; }
    }
    assert.ok(startedBattle, '680-cav Royal Court must converge and launch formal assault on T4 Huo');
    assert.equal(exp.lastDecision.decision, 'assault');
    console.log(`[REPORT] 镜像A2: 王庭680骑攻有备T4【${huo.name}】 | 预计抵城=${evalT4.etaDays}日 | 侦知守军预计=${evalT4.totalEstimatedDefense}人(城内${evalT4.visibleInCity}/在途援军${evalT4.expectedReliefHp}/预期征召动员${evalT4.expectedOnSiteHp + evalT4.expectedEmergencyHp}) | 门槛=${evalT4.requiredMen} | 决策=继续攻坚(开战守军=${startedBattle.enemy.hp})`);
  }

  // A3: Grand Camp intercepts spotted isolated relief unit before deciding siege; Ordinary Raider diverts on strong relief
  {
    const { sim, actors, ledger } = createWorld(145065);
    const courtCamp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    const jieyi = sim.settlementById.get('cap_jieyi');
    const tile4 = findTileAtDist(sim, jieyi.anchor_id, 4);
    const tile3 = findTileAtDist(sim, jieyi.anchor_id, 3);
    // Spawn an isolated 55-man relief unit heading into Jieyi 1 tile away from the nomad army
    const isoRelief = {
      id: 'iso_relief_test', name: '解邑落单援军', faction: 'jieyi', role: 'town_purge',
      sourceSettlementId: jieyi.id, unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: tile3, hp: 55, maxHp: 55, morale: 75, maxMorale: 75, chariot: false,
      nomadResponse: { id: 'test_rel', kind: 'town_defense', isTownDefense: true, polity: 'jieyi', townId: jieyi.id, targetSiteId: jieyi.id, dest: jieyi.anchor_id, state: 'march', grain: 50, due: 100 },
      path: actors.findPathAStar(tile3, jieyi.anchor_id, false), stepProgress: 0, facing: 1,
    };
    actors.actors.push(isoRelief);
    const exp = {
      id: 'nomad_exp_iso', campId: courtCamp.id, courtCall: false,
      goal: { kind: 'settlement', id: jieyi.id, uid: jieyi.entityUid, name: jieyi.name, provId: jieyi.anchor_id },
      rallyId: tile4, phase: 'march', assemblyUntil: 1, marchUntil: 80, warId: null,
    };
    const uIso = {
      id: 'grand_iso_u1', name: '北原大帐主力', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: courtCamp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: tile4, hp: 260, maxHp: 260, morale: 75, maxMorale: 75, chariot: false,
      nomadState: 'expedition', nomadExpeditionId: exp.id, nomadDeployed: 260, nomadMarchFood: 80,
      targetSettlementId: jieyi.id, path: actors.findPathAStar(tile4, jieyi.anchor_id, false), stepProgress: 0, facing: 1,
    };
    actors.actors.push(uIso);
    sim.nomadExpeditions.push(exp);
    exp.warId = ledger.openNomadExpedition(exp, courtCamp, { provId: jieyi.anchor_id, site: jieyi, men: 200 })?.id || null;
    actors._stepNomadExpeditions();
    assert.equal(exp.lastDecision?.decision, 'intercept_relief', 'Grand Camp should intercept spotted isolated relief unit first');
    assert.equal(exp.interceptTargetId, isoRelief.id);

    // Ordinary raider seeing strong defenders on target -> diverts to weaker village
    const weakTarget = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== jieyi.id && s.tier <= 2 && (s.households || 0) >= 8 && sim.bfsGraphDist([jieyi.anchor_id], false, 8).has(s.anchor_id));
    assert.ok(weakTarget);
    const raider = {
      id: 'ord_raider_divert', name: '试探掠骑', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: courtCamp.id, tier: 2, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: tile4, hp: 28, maxHp: 28, morale: 70, maxMorale: 70, chariot: false,
      nomadState: 'raiding', nomadDeployed: 28, nomadMarchFood: 20,
      targetSettlementId: jieyi.id, targetSettlementUid: jieyi.entityUid,
      path: actors.findPathAStar(tile4, jieyi.anchor_id, false), stepProgress: 0, facing: 1,
    };
    actors.actors.push(raider);
    actors._finishNomadRaiderDay(raider);
    assert.notEqual(raider.targetSettlementId, jieyi.id, 'Ordinary raider seeing strong defense must divert from Jieyi');
    assert.equal(raider._divertedForStrongRelief, true);
    console.log(`[PASS] Check A3: Grand Camp intercepts isolated relief (${isoRelief.name}) & ordinary raider diverts to weaker village (${raider.targetSettlementId})`);
  }
}

// =========================================================================
// Mirror Group B: Equal NPC Force (90 men) Purging Small Camp vs Grand Camp & Royal Court
// =========================================================================
{
  // B1: Small Camp (camp_21, T2, 80 in-camp troops) vs 90-man NPC purge -> fast shortcut (NO formal combat!)
  {
    const { sim, actors } = createWorld(145065);
    const smallCamp = sim.nomadCamps.find((c) => c.id === 'camp_21');
    assert.equal(actors.isNomadGrandOrCourtCamp(smallCamp), false, 'camp_21 must be small camp');
    smallCamp.troops = 80;
    const quwo = sim.settlementById.get('town_quwo');
    const purgeSmall = {
      id: 'purge_small_90', name: '曲沃围剿小营军', faction: 'quwo', role: 'town_purge',
      sourceSettlementId: quwo.id, homeSettlementId: quwo.id, unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: smallCamp.anchor_id, hp: 90, maxHp: 90, archerCount: 18, morale: 78, maxMorale: 78, chariot: false,
      nomadResponse: { id: 'ord_small', kind: 'camp', polity: 'quwo', campId: smallCamp.id, dest: smallCamp.anchor_id, state: 'march', grain: 80, due: 100 },
      path: [], stepProgress: 0, facing: 1,
    };
    actors.actors.push(purgeSmall);
    const defSmall = actors._nomadCampDefense(smallCamp);
    assert.equal(defSmall, Math.round(80 * 0.68), 'Small camp retains ×0.68 shortcut defense formula');
    actors._stepNpcResponses();
    assert.equal(actors.combats.length, 0, 'Small camp purge must use fast shortcut without opening formal combat');
    assert.equal(purgeSmall.nomadResponse.state, 'return', 'Small camp purge completes immediately and turns home');
    assert.ok(smallCamp.cleared || (smallCamp.suppressedUntilDay || 0) > sim.totalDays, 'Small camp breached via fast shortcut');
    console.log(`[REPORT] 镜像B1: 90人围剿小营【${smallCamp.name}】(T${smallCamp.tier}, 营内80骑) | 快捷守备=${defSmall} | 正式战斗=否(快捷破营) | 破营后余兵=${smallCamp.troops}/清营=${Boolean(smallCamp.cleared)}`);
  }

  // B2: Grand Camp (camp_605, T3, 80 in-camp troops + 35 reachable cav 3 tiles out + 30 far cav 25 tiles out) vs SAME 90-man NPC purge
  {
    const { sim, actors } = createWorld(145065);
    const grandCamp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    assert.equal(actors.isNomadGrandOrCourtCamp(grandCamp), true, 'camp_605 must be grand camp');
    // Total camp.troops = 80 in-camp + 35 near field cav + 30 far field cav = 145
    grandCamp.troops = 145;
    const nearCavTile = findTileAtDist(sim, grandCamp.anchor_id, 2);
    const farCavTile = findTileAtDist(sim, grandCamp.anchor_id, 22) || findTileAtDist(sim, grandCamp.anchor_id, 18);
    assert.ok(nearCavTile && farCavTile);

    const nearCav = {
      id: 'grand_near_cav', name: '北原大帐外巡骑', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: grandCamp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: nearCavTile, hp: 35, maxHp: 35, morale: 72, maxMorale: 72, chariot: false,
      nomadState: 'raiding', nomadDeployed: 35, nomadMarchFood: 30, path: [], stepProgress: 0, facing: 1,
    };
    const farCav = {
      id: 'grand_far_cav', name: '北原大帐远掠骑', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: grandCamp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: farCavTile, hp: 30, maxHp: 30, morale: 72, maxMorale: 72, chariot: false,
      nomadState: 'raiding', nomadDeployed: 30, nomadMarchFood: 30, path: [], stepProgress: 0, facing: 1,
    };
    const quwo = sim.settlementById.get('town_quwo');
    const purgeGrand = {
      id: 'purge_grand_90', name: '曲沃围剿大帐军', faction: 'quwo', role: 'town_purge',
      sourceSettlementId: quwo.id, homeSettlementId: quwo.id, unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: grandCamp.anchor_id, hp: 90, maxHp: 90, archerCount: 18, morale: 78, maxMorale: 78, chariot: false,
      nomadResponse: { id: 'ord_grand', kind: 'camp', polity: 'quwo', campId: grandCamp.id, dest: grandCamp.anchor_id, state: 'march', grain: 80, due: 100 },
      path: [], stepProgress: 0, facing: 1,
    };
    actors.actors.push(nearCav, farCav, purgeGrand);

    // Step responses -> MUST open formal battle (NO 0.68 shortcut, NO walls, NO city levy!)
    actors._stepNpcResponses();
    const cb = actors.getCombatAtProv(grandCamp.anchor_id);
    assert.ok(cb && cb.isNomadCampBattle && cb.targetNomadCampId === grandCamp.id, 'Grand camp purge MUST open formal full battle');
    assert.equal(cb.isVillageAttack, false, 'Grand camp has NO city siege tag');
    assert.equal(cb.enemy.fortMult || 1.0, 1.0, 'Grand camp has NO city walls (fortMult=1.0)');
    assert.equal(actors.capitalEmergencies[grandCamp.id], undefined, 'Grand camp does NOT use city mobilization');
    assert.equal(cb.enemy.hp, 80, `Opening camp defenders must be exact in-camp 80 (excluding unarrived 35+30 cav), got ${cb.enemy.hp}`);
    assert.equal(nearCav.nomadState, 'camp_defense', 'Reachable 3-tile same-camp cavalry MUST be recalled');
    assert.notEqual(farCav.nomadState, 'camp_defense', 'Unreachable distant cavalry must NOT be recalled/teleported');

    // Verify save/load mid-battle preserves isNomadCampBattle & nomadCampDefenses cleanly
    const saved = actors.exportActorsState();
    const actors2 = new window.HedongActors.ActorsManager(sim, null);
    assert.equal(actors2.importActorsState(saved), true);
    const cb2 = actors2.getCombatAtProv(grandCamp.anchor_id);
    assert.ok(cb2 && cb2.isNomadCampBattle && cb2.targetNomadCampId === grandCamp.id);
    assert.ok(actors2.nomadCampDefenses[grandCamp.id]?.active);

    // Advance days until formal battle ends & verify returning cavalry joins mid-battle with arrival day logged!
    let arrivalLog = null;
    let battleEndDays = 0;
    let arrivedRec = [];
    for (let d = 1; d <= 20; d++) {
      advanceDay(sim, actors2);
      const evHit = (sim.events || []).find((e) => String(e.text || e).includes('【回援骑兵抵营】'));
      if (evHit && !arrivalLog) arrivalLog = String(evHit.text || evHit);
      const curArr = actors2.nomadCampDefenses[grandCamp.id]?.arrivedReinforcements;
      if (Array.isArray(curArr) && curArr.length > arrivedRec.length) arrivedRec = [...curArr];
      const active = actors2.getCombatAtProv(grandCamp.anchor_id);
      if (active) battleEndDays = active.day;
      else break;
    }
    assert.ok(arrivalLog, 'Returning cavalry arrival day MUST appear in battle/event log');
    assert.ok(arrivedRec.length >= 1, 'Arrived cavalry must be recorded in nomadCampDefenses');
    console.log(`[REPORT] 镜像B2: 90人围剿大帐【${grandCamp.name}】(营内80+2格回援35+远方30) | 正式战斗=是(无城墙fort=1.0) | 开战守军=80(未计在途) | 回援日志="${arrivalLog}" | 激战=${battleEndDays}日 | 战后大帐余骑=${grandCamp.troops}/清营=${Boolean(grandCamp.cleared)}`);
  }

  // B3: Royal Court conditional vassal-camp relief (unattacked vassal sends real troops/grain; attacked vassal does NOT)
  {
    const { sim, actors } = createWorld(145065);
    const court = sim.nomadCamps.find((c) => c.id === 'camp_605');
    court.troops = 760;
    court.households = 1500;
    for (const c of sim.nomadCamps) {
      if (sim.getNomadRegion(c) === 'north' && c.id !== court.id) c.nomadPledgeId = court.id;
    }
    sim.stepNomadCourt();
    assert.equal(sim.nomadCourt.holderId, court.id);
    sim.nomadCourt.challengeUntilDay = 0;
    const standing = sim.getNomadCourtStanding(court);
    const vassals = (standing?.loyal || [])
      .filter((m) => m && !m.cleared && m.id !== court.id)
      .map((m) => {
        const route = actors.findPathAStar(m.anchor_id, court.anchor_id, false, { maxExpand: 1800 }) || [];
        const eta = route.length ? actors._estimateActorEtaDays({ provId: m.anchor_id, unitKey: 'unit_nomad', path: route }) : 999;
        return { m, eta };
      })
      .filter((x) => x.eta < 999)
      .sort((a, b) => a.eta - b.eta)
      .map((x) => x.m);
    assert.ok(vassals.length >= 2, 'Royal Court must have >= 2 reachable loyal vassal camps to test conditional relief');
    const vFree = vassals[0];
    const vBusy = vassals[1];
    vFree.troops = 140;
    sim.ensureNomadStock(vFree).grain = 500;
    vBusy.troops = 140;
    sim.ensureNomadStock(vBusy).grain = 500;
    // Mark vBusy as itself under attack -> must NOT dispatch relief to court!
    actors.nomadCampDefenses[vBusy.id] = { campId: vBusy.id, active: true, startedDay: 1 };
    const grainBeforeFree = sim.ensureNomadStock(vFree).grain;
    const grainBeforeBusy = sim.ensureNomadStock(vBusy).grain;
    const atkDummy = { id: 'dummy_atk_court', hp: 200, provId: court.anchor_id };
    // Approaching punitive expedition detected ~30 days out -> nearest unattacked vassal (camp_22, eta ~37 <= 42) dispatches relief!
    const rec = actors._triggerNomadCampDefenseRecall(court, [atkDummy], 30);
    assert.ok(rec.vassalReliefCampIds.includes(vFree.id), 'Unattacked loyal vassal camp with troops & grain must dispatch relief');
    assert.ok(!rec.vassalReliefCampIds.includes(vBusy.id), 'Vassal camp under attack itself must NOT dispatch relief');
    assert.ok(sim.ensureNomadStock(vFree).grain < grainBeforeFree, 'Vassal relief must deduct real grain');
    assert.equal(sim.ensureNomadStock(vBusy).grain, grainBeforeBusy, 'Busy vassal camp grain untouched');
    console.log(`[PASS] Check B3: Royal Court conditional vassal relief verified (${vFree.name} dispatched, attacked ${vBusy.name} held back)`);
  }
}

// =========================================================================
// Group C: Shared Town Alert & Single Defense Ledger (Zero Double-Levying!)
// =========================================================================
{
  // C1: Ordinary nomad raider approaching T5 Jieyi -> patrol response ONLY, NO capital mobilization!
  {
    const { sim, actors } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const t3 = findTileAtDist(sim, jieyi.anchor_id, 3);
    const raider = {
      id: 'ord_nomad_t5', name: '普通掠骑', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: 'camp_22', tier: 2, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: t3, hp: 35, maxHp: 35, morale: 70, maxMorale: 70, chariot: false,
      nomadState: 'raiding', nomadDeployed: 35, nomadMarchFood: 20,
      targetSettlementId: jieyi.id, targetSettlementUid: jieyi.entityUid,
      path: actors.findPathAStar(t3, jieyi.anchor_id, false), stepProgress: 0, facing: 1,
    };
    actors.actors.push(raider);
    const res = actors._respondNpcVillageRaidThreat(raider, jieyi);
    assert.equal(res.mode, 'patrol_only_nomad_raid', 'Ordinary nomad raider on T5 town must trigger patrol-only response');
    assert.equal(actors.capitalEmergencies[jieyi.id], undefined, 'Ordinary nomad raider must NEVER trigger capital emergency mobilization');
  }

  // C2: Formal Royal Court expedition attacking capital (town_huo) -> single shared capital ledger, ZERO duplicate local levy!
  {
    const { sim, actors, ledger } = createWorld(145065);
    const courtCamp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    sim.nomadCourt.holderId = courtCamp.id;
    const huo = sim.settlementById.get('town_huo');
    const t4 = findTileAtDist(sim, huo.anchor_id, 4);
    const exp = {
      id: 'nomad_exp_shared_ledger', campId: courtCamp.id, courtCall: true, unbribable: true,
      goal: { kind: 'settlement', id: huo.id, uid: huo.entityUid, name: huo.name, provId: huo.anchor_id },
      rallyId: t4, phase: 'march', assemblyUntil: 1, marchUntil: 80, warId: null,
    };
    const u = {
      id: 'court_shared_u1', name: '王庭攻霍军', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: courtCamp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
      provId: t4, hp: 420, maxHp: 420, morale: 75, maxMorale: 75, chariot: false,
      nomadState: 'expedition', nomadExpeditionId: exp.id, nomadDeployed: 420, nomadMarchFood: 90,
      courtExpedition: true, unbribable: true, targetSettlementId: huo.id,
      path: actors.findPathAStar(t4, huo.anchor_id, false), stepProgress: 0, facing: 1,
    };
    actors.actors.push(u);
    sim.nomadExpeditions.push(exp);
    exp.warId = ledger.openNomadExpedition(exp, courtCamp, { provId: huo.anchor_id, site: huo, men: 300 })?.id || null;

    const target = actors._nomadExpeditionTarget(exp, [u]);
    actors._stepNpcNomadDefense(exp, target, [u]);
    const em = actors.capitalEmergencies[huo.id];
    assert.ok(em && em.onSiteLevyMen > 0, 'Formal nomad expedition must activate shared capital emergency ledger');
    const grainAfterFirst = sim.ensureSettlementStock(huo).grain;
    // Check ZERO duplicate local non-capital-emergency relief units from state_huo!
    const dupLocalRelief = actors.actors.filter((a) => (
      a.nomadResponse?.id === exp.id && a.nomadResponse.kind === 'relief' && !a.nomadResponse.patrol
      && a.nomadResponse.polity === 'state_huo'
    ));
    assert.equal(dupLocalRelief.length, 0, 'Old nomad relief logic must NOT levy a second local army when capital emergency owns the ledger');

    // Run _stepNpcNomadDefense a second time 4 days later -> zero re-levy and zero extra grain deduction from huo
    sim.totalDays += 5;
    actors._stepNpcNomadDefense(exp, target, [u]);
    assert.equal(sim.ensureSettlementStock(huo).grain, grainAfterFirst, 'Repeated _stepNpcNomadDefense must NOT double-deduct Huo grain');
    console.log(`[PASS] Check C1 & C2: Ordinary raid=patrol-only; Formal expedition shares single capital defense ledger (onSite=${em.onSiteLevyMen}, pending=${em.emergencyBatchPlanned}, dupLocalRelief=0)`);
  }
}

console.log('ALL NOMAD OFFENSE & DEFENSE REINFORCEMENT CHECKS PASSED!');
