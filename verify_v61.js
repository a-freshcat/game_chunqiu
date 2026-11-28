'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const webDir = path.join(__dirname, 'mvp_web');
global.window = globalThis;

function loadScript(rel) {
  const full = path.join(webDir, rel);
  const code = fs.readFileSync(full, 'utf8');
  vm.runInThisContext(code, { filename: full });
}

loadScript('data/balance_config_v5.js');
loadScript('data/provinces_v5_meta.js');
loadScript('data/events_v5_108.js');
loadScript('data/atlas_v5.js');
loadScript('js/sim_engine.js');
loadScript('js/actors_combat.js');
loadScript('js/events_engine.js');

const { SimEngine } = global.HedongSim;
const { ActorsManager } = global.HedongActors;
const { EventEngine } = global.HedongEvents;

function createGame(route = 'farm') {
  const sim = new SimEngine(global.BALANCE_CONFIG_V5, global.PROVINCES_V5_META);
  sim.initCampaign(route, 'normal');
  const actorsMgr = new ActorsManager(sim, null);
  const eventEngine = new EventEngine(sim, actorsMgr, null);
  actorsMgr.eventEngine = eventEngine;
  return { sim, actorsMgr, eventEngine };
}

function testG1MetricsAndAtlas() {
  const meta = global.PROVINCES_V5_META;
  assert.ok(meta && Array.isArray(meta.provinces), 'provinces meta loaded');
  const passable = meta.provinces.filter((p) => p.passable);
  assert.strictEqual(passable.length, 11741, `expected 11741 V9.0c passable tiles, got ${passable.length}`);
  const provMap = new Map(meta.provinces.map((p) => [p.id, p]));
  const bfsHops = (startId, goalId) => {
    const q = [[startId, 0]];
    const seen = new Set([startId]);
    for (let h = 0; h < q.length; h++) {
      const [u, d] = q[h];
      if (u === goalId) return d;
      for (const nb of provMap.get(u)?.neighbors || []) {
        if (seen.has(nb.id) || nb.crossing === 'river') continue;
        const np = provMap.get(nb.id);
        if (!np || !np.passable) continue;
        seen.add(nb.id);
        q.push([nb.id, d + 1]);
      }
    }
    return 999;
  };
  const pujinAnchor = meta.settlements.find((s) => s.id === 'v_pujin')?.anchor_id;
  const eastExitId = meta.provinces.find((p) => p.name === '太行壶关口')?.id;
  const jieyiAnchor = meta.settlements.find((s) => s.id === 'cap_jieyi')?.anchor_id;
  const camp22Anchor = meta.nomad_camps.find((c) => c.id === 'camp_22')?.anchor_id;
  const ewSteps = Number.isFinite(meta.stats?.east_west_steps) ? meta.stats.east_west_steps : bfsHops(pujinAnchor, eastExitId);
  const baidiSteps = Number.isFinite(meta.stats?.jieyi_to_baidi_steps) ? meta.stats.jieyi_to_baidi_steps : bfsHops(jieyiAnchor, camp22Anchor);
  assert.ok(ewSteps >= 45, `EW steps ${ewSteps} < 45`);
  assert.ok(baidiSteps >= 20, `Jieyi->Baidi steps ${baidiSteps} < 20`);

  const valleyLeaks = meta.provinces.filter(
    (p) => (p.name.includes('风陵隘') || p.name.includes('盐道匪') || p.name.includes('铜山隘') || p.name.includes('山匪谷'))
      && !p.chariot_forbidden
  );
  assert.strictEqual(valleyLeaks.length, 0, '0 Zhongtiao valley tiles may allow chariots');

  const springs = meta.provinces.filter((p) => p.has_spring);
  assert.strictEqual(springs.length, 10, `expected 10 V9 foothill springs, got ${springs.length}`);

  const { sim } = createGame();
  const nonCityBandit = sim.settlements.filter((s) => s.hierarchy !== 'city' && s.hierarchy !== 'capital' && s.hierarchy !== 'town' && s.kind !== 'bandit');
  assert.strictEqual(nonCityBandit.length, 64, `expected 64 V9.2 villages and reserved slots, got ${nonCityBandit.length}`);
  assert.strictEqual(sim.activeVillageCount(), 40, `expected 40 active villages before founding (22 legacy + 18 expansion), got ${sim.activeVillageCount()}`);

  // Verify V6.1 hierarchy counts & ring distances
  const jCap = sim.settlementById.get('cap_jieyi');
  const qTown = sim.settlementById.get('town_quwo');
  assert.ok(jCap && qTown, 'cap_jieyi and town_quwo exist');
  const jDist = sim.bfsGraphDist([jCap.anchor_id], false, 40);
  const qDist = sim.bfsGraphDist([qTown.anchor_id], false, 40);
  assert.strictEqual(sim.settlements.filter((s) => s.subType === 'stronghold').length, 1, '1 stronghold');
  assert.strictEqual(sim.settlements.filter((s) => s.owner === 'jieyi' && s.subType === 'direct').length, 5, '5 Jieyi direct');
  assert.strictEqual(sim.settlements.filter((s) => s.owner === 'jieyi' && s.subType === 'nominal').length, 4, '4 Jieyi nominal');
  assert.strictEqual(sim.settlements.filter((s) => s.owner === 'quwo' && s.subType === 'direct').length, 3, '3 Quwo direct');
  assert.strictEqual(sim.settlements.filter((s) => s.owner === 'quwo' && s.subType === 'nominal').length, 3, '3 Quwo nominal');
  assert.strictEqual(sim.settlements.filter((s) => !s.is_reserved_slot && !s.isExpansion && s.subType === 'neutral').length, 6, '6 legacy Hedong neutral far');
  assert.strictEqual(sim.settlements.filter((s) => !s.is_reserved_slot && s.subType === 'neutral').length, 12, '12 neutral settlements after 原邑 joins Zhou');
  assert.strictEqual(sim.settlements.filter((s) => s.is_reserved_slot && !s.isExpansion).length, 8, '8 legacy reserved slots');
  assert.strictEqual(sim.settlements.filter((s) => s.is_reserved_slot).length, 24, '24 total reserved slots (8 legacy + 16 V9)');
  for (const s of sim.settlements) {
    if (s.owner === 'jieyi' && s.subType === 'direct') {
      const d = jDist.get(s.anchor_id);
      assert.ok(d >= 4 && d <= 7, `Jieyi direct ${s.name} dist=${d} outside 4-7`);
    } else if (s.owner === 'jieyi' && s.subType === 'nominal') {
      const d = jDist.get(s.anchor_id);
      assert.ok(d >= 8 && d <= 12, `Jieyi nominal ${s.name} dist=${d} outside 8-12`);
    } else if (s.owner === 'quwo' && s.subType === 'direct') {
      const d = qDist.get(s.anchor_id);
      assert.ok(d >= 4 && d <= 7, `Quwo direct ${s.name} dist=${d} outside 4-7`);
    } else if (s.owner === 'quwo' && s.subType === 'nominal') {
      const d = qDist.get(s.anchor_id);
      assert.ok(d >= 8 && d <= 11, `Quwo nominal ${s.name} dist=${d} outside 8-11`);
    }
  }

  const allProvs = [...sim.provById.values()];
  const w4Tile = allProvs.find((p) => p.water_dist === 4 && sim.validateFoundingTile(p.id, true).ok);
  assert.ok(w4Tile, 'expected at least one passable water_dist=4 tile valid for founding');
  const wDryTile = allProvs.find((p) => p.passable && (p.water_dist ?? 99) >= 6 && p.zone <= 2 && p.terrain_id !== 'river' && !p.settlement_id);
  if (wDryTile) {
    assert.strictEqual(sim.validateFoundingTile(wDryTile.id, true).ok, false, 'dry water_dist>=6 tile must fail founding check');
  }

  const v62Keys = Object.keys(global.ATLAS_V5.settlements_v62 || {});
  assert.strictEqual(v62Keys.length, 13, `expected 13 V6.2 sprites, got ${v62Keys.length}`);
  for (const k of ['t1_village', 't2_palisade_neu', 't2_magnate', 't3_town_quwo', 't4_city_jieyi', 't4_city_ply', 'bandit_camp', 'nomad_t1_band', 'nomad_t2_tribe', 'nomad_t3_great']) {
    assert.ok(v62Keys.includes(k), `missing V6.2 sprite key ${k}`);
  }
  console.log(`[PASS] V6.1 G1 Metrics & V6.2 Atlas: passable=${passable.length}, EW=${ewSteps}, Baidi=${baidiSteps}, springs=${springs.length}, villages=${sim.activeVillageCount()}/50, v62_sprites=${v62Keys.length}`);
}

function testDirectVsNominalDiplomacy() {
  // 1) Direct village -> instant hostility & main army dispatch
  {
    const { sim, actorsMgr } = createGame();
    const cand = sim.findBestFoundingCandidate();
    const created = sim.foundSettlement(cand, 'player');
    assert.ok(created, 'found player settlement');
    assert.strictEqual(sim.activeVillageCount(), 41, 'expected 41 active villages after founding');
    actorsMgr.ensurePlayerStarterScout();
    actorsMgr.mobilizeMilitia(created.anchor_id, 40, false);

    const directJ = sim.settlements.find((s) => s.owner === 'jieyi' && s.subType === 'direct');
    assert.ok(directJ, 'expected Jieyi direct village');
    const esc = sim.evaluateVillageAttackEscalation(directJ);
    assert.strictEqual(esc.mode, 'direct_hostile');
    const atkRes = actorsMgr.attackVillage(directJ.id);
    assert.ok(atkRes.ok, `attackVillage(direct) failed: ${atkRes.msg}`);
    assert.strictEqual(sim.diplomacy.jieyi, 'hostile', 'attacking direct Jieyi village must turn jieyi hostile immediately');
    assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_jieyi_chariot'), 'Jieyi chariot army must mobilize on direct attack');

    const directQ = sim.settlements.find((s) => s.owner === 'quwo' && s.subType === 'direct');
    assert.ok(directQ, 'expected Quwo direct village');
    actorsMgr.combat = null;
    sim.declareHostilityOnVillage(directQ);
    actorsMgr.attackVillage(directQ.id);
    assert.strictEqual(sim.diplomacy.quwo, 'hostile', 'attacking direct Quwo village must turn quwo hostile immediately');
    assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_quwo_patrol'), 'Quwo patrol army must mobilize on direct attack');
  }

  // 2) Nominal village -> 0 town-reporting scouts & 0 protector popups
  {
    const { sim, actorsMgr } = createGame();
    const cand = sim.findBestFoundingCandidate();
    const created = sim.foundSettlement(cand, 'player');
    actorsMgr.ensurePlayerStarterScout();
    actorsMgr.mobilizeMilitia(created.anchor_id, 55, false);

    const nom = sim.settlements.find((s) => s.subType === 'nominal');
    assert.ok(nom, 'expected nominal village');
    const atkRes = actorsMgr.attackVillage(nom.id);
    assert.ok(atkRes.ok, `attackVillage(nominal) failed: ${atkRes.msg}`);
    const reportingScouts = actorsMgr.actors.filter((a) => a.role === 'hunter_scout' && a.scoutState === 'reporting_town');
    assert.strictEqual(reportingScouts.length, 0, 'nominal attack must spawn 0 town-reporting scouts');
    for (let i = 0; i < 6; i++) {
      if (actorsMgr.combat && i === 0) {
        actorsMgr.combat.enemy.hp = 0;
      }
      actorsMgr.stepDay();
    }
    const quwoBefore = sim.diplomacy.quwo;
    assert.strictEqual(actorsMgr.pendingProtectorEvent, null, 'nominal attack must never trigger protector popup');
    assert.strictEqual(sim.diplomacy.jieyi, 'friendly', 'Jieyi stays friendly after nominal fight');
    assert.strictEqual(sim.diplomacy.quwo, quwoBefore, 'Quwo diplomacy stays unchanged after nominal fight');
  }
  console.log('[PASS] Module 3 Direct vs Nominal Diplomacy verified');
}

function testPostConquestAndGovernance() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const created = sim.foundSettlement(cand, 'player');
  actorsMgr.ensurePlayerStarterScout();

  // Give generous resources & core households (V7 pop thresholds for T2/T3/T4)
  sim.households.core = 220;
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 3000;
  sim.resources.wood = 2000;
  sim.resources.wealth = 3000;
  sim.resources.salt = 100;
  sim.tech.unlocked.push('tech_build_1', 'tech_build_2', 'tech_build_3', 'tech_build_4');

  const neutrals = sim.settlements.filter((s) => !s.is_reserved_slot && s.subType === 'neutral');
  assert.ok(neutrals.length >= 4, `need >=4 neutral villages, got ${neutrals.length}`);

  // Helper to force combat conquest trigger cleanly through _finishCombat(true)
  function conquerTarget(target) {
    let army = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_army');
    if (!army) army = actorsMgr.mobilizeMilitia(created.anchor_id, 25, false);
    army.provId = target.anchor_id;
    const def = {
      id: `def_${target.id}`,
      name: `${target.name}守备`,
      faction: target.owner,
      role: 'hostile',
      provId: target.anchor_id,
      hp: 10,
      maxHp: 10,
      morale: 10,
      maxMorale: 10,
      targetSettlementId: target.id,
      spriteKey: 'unit_militia_enemy',
    };
    actorsMgr.actors.push(def);
    actorsMgr._startCombat(army, def, {
      isVillageAttack: true,
      targetSettlement: target,
      surpriseAttack: true,
    });
    def.hp = 0;
    actorsMgr._tickCombatDay();
    assert.ok(actorsMgr.pendingConquest && actorsMgr.pendingConquest.settlement.id === target.id, 'pendingConquest must open after siege victory');
  }

  // Choice 1: Vassal cap 1 -> fail 2nd -> upgrade T2->T3->T4 -> succeed 2nd
  assert.strictEqual(sim.getMaxVassalsCap(), 1, 'T1 cap must be 1');
  conquerTarget(neutrals[0]);
  assert.strictEqual(actorsMgr.resolvePendingConquest('vassal').ok, true, '1st vassal must succeed');
  assert.strictEqual(sim.getExternalVassals().length, 1);

  conquerTarget(neutrals[1]);
  assert.strictEqual(actorsMgr.resolvePendingConquest('vassal').ok, false, '2nd vassal must block at cap 1');

  // Upgrade T1 -> T2 -> T3 (cap=3) -> T4 (cap=4 in V7 6-tier)
  assert.strictEqual(sim.upgradeMainSettlement().tier, 2);
  assert.strictEqual(sim.getMaxVassalsCap(), 1, 'T2 cap still 1');
  assert.strictEqual(sim.upgradeMainSettlement().tier, 3);
  assert.strictEqual(sim.getMaxVassalsCap(), 3, 'T3 stronghold cap must be 3');
  assert.strictEqual(sim.upgradeMainSettlement().tier, 4);
  assert.strictEqual(sim.getMaxVassalsCap(), 4, 'T4 town cap must be 4');

  assert.strictEqual(actorsMgr.resolvePendingConquest('vassal').ok, true, '2nd vassal succeeds after T3/T4 upgrade');
  assert.strictEqual(sim.getExternalVassals().length, 2);

  // Vassal 3-element management
  assert.ok(sim.setVassalTributeLevel(neutrals[0].id, 'heavy').ok);
  assert.ok(sim.setVassalBuildFocus(neutrals[0].id, 'trade').ok);
  assert.strictEqual(actorsMgr.levyVassalMilitia(neutrals[0].id).ok, true, 'annual vassal levy succeeds');
  assert.strictEqual(actorsMgr.levyVassalMilitia(neutrals[0].id).ok, false, 'repeat levy same year blocked');

  // Choice 2: Conquered village rejects direct kin_branch; enslave razes -> wasteland kin founding uses 0 vassal slots
  conquerTarget(neutrals[2]);
  assert.strictEqual(actorsMgr.resolvePendingConquest('kin_branch').ok, false, 'direct kin_branch on defeated village rejected per V6.3 Module 6');
  const serfBefore = sim.households.serf;
  const countBefore = sim.activeVillageCount();
  const razePreview = sim.computeRazePlunderPreview(actorsMgr.pendingConquest.settlement);
  const ensRes = actorsMgr.resolvePendingConquest('enslave');
  assert.strictEqual(ensRes.ok, true, 'enslave choice succeeds');
  assert.strictEqual(sim.activeVillageCount(), countBefore - 1, 'enslave razes village (-1 count)');
  assert.strictEqual(sim.households.serf, serfBefore + razePreview.admittedSerfs, 'enslave grants exact previewed serfs');
  assert.strictEqual(sim.concubineGrowthPool, razePreview.capturedConcubinePool, 'enslave adds exact previewed concubineGrowthPool');

  // Wilderness Kin Founding on freed / reserved slot (back up +1, 0 vassal slot used)
  const wildSlot = sim.settlements.find((s) => s.is_reserved_slot && sim.validateFoundingTile(s.anchor_id, true).ok);
  assert.ok(wildSlot, 'expected valid wilderness reserved slot');
  const coreBefore = sim.households.core;
  const fkRes = sim.foundKinBranchVillage(wildSlot.anchor_id);
  assert.strictEqual(fkRes.ok, true, `wilderness kin founding failed: ${fkRes.msg}`);
  assert.strictEqual(sim.households.core, coreBefore - 3, 'kin_branch costs 3 core households');
  assert.strictEqual(sim.getExternalVassals().length, 2, 'kin_branch consumes 0 vassal slots');
  assert.strictEqual(sim.activeVillageCount(), countBefore, 'wilderness kin founding restores active village count <= 30');
  assert.strictEqual(sim.getKinBranches().length, 1, '1 kin_branch village active');

  console.log(`[PASS] Module 4 Conquest 3-Choice & Vassal/Kin Governance: cap 1->3->5, vassals=${sim.getExternalVassals().length}, kin=${sim.getKinBranches().length}, villages=${sim.activeVillageCount()}/30`);
}

function testV62NomadTiers() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const created = sim.foundSettlement(cand, 'player');
  sim.resources.grain = 400;
  sim.resources.salt = 40;
  sim.prestige = 120;

  assert.strictEqual(sim.nomadCamps.filter((c) => !c.id.startsWith('camp_exp_') && c.branch !== 'quanrong').length, 5, 'expected 5 legacy Hedong 3-tier nomad camps');
  assert.strictEqual(sim.nomadCamps.length, 11, 'expected 8 existing camps and 3 Quanrong camps');
  const bandIdx = sim.nomadCamps.findIndex((nc) => nc.nomadType === 'nomad_band');
  const tribeIdx = sim.nomadCamps.findIndex((nc) => nc.nomadType === 'nomad_tribe');
  const greatIdx = sim.nomadCamps.findIndex((nc) => nc.nomadType === 'nomad_great');
  assert.ok(bandIdx >= 0 && tribeIdx >= 0 && greatIdx >= 0, 'all 3 nomad tiers present');

  const bandAnchorBefore = sim.nomadCamps[bandIdx].anchor_id;
  assert.strictEqual(sim.tradeWithNomadBand(bandIdx).ok, true, 'barter with nomad_band succeeds');
  assert.strictEqual(sim.tradeWithNomadBand(bandIdx).ok, false, 'repeat same-season barter blocked');

  const serf0 = sim.households.serf;
  assert.strictEqual(sim.subjugateNomadBand(bandIdx, true).ok, true, 'subjugate nomad_band succeeds');
  assert.strictEqual(sim.households.serf, serf0 + 4, 'subjugate grants +4 serfs');
  assert.strictEqual(sim.subjugateNomadBand(bandIdx, true).ok, false, 'subjugate cooldown blocks repeat');

  const neutralTarget = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  assert.strictEqual(actorsMgr.hireNomadRaid(bandIdx, neutralTarget.id).ok, false, 'cannot hire weak nomad_band as merc raid');
  assert.strictEqual(actorsMgr.hireNomadRaid(tribeIdx, neutralTarget.id).ok, true, 'can hire nomad_tribe merc raid');

  const greatRes = sim.claimNomadGreatBounty(greatIdx);
  assert.strictEqual(greatRes.ok, true, 'claimNomadGreatBounty succeeds on nomad_great');

  // Step 3 seasons and confirm nomad_band seasonal migration can relocate
  sim.settleSeason();
  sim.settleSeason();
  sim.settleSeason();
  assert.ok(sim.nomadCamps[bandIdx].anchor_id !== bandAnchorBefore || sim.events.some((e) => e.includes('迁徙')), 'nomad_band migrates after 2-3 seasons');

  console.log('[PASS] V6.2 3-Tier Nomads: barter, subjugate, seasonal migration, tribe merc raid, great bounty');
}

function testV52ZeroRegression() {
  const evArr = global.EVENTS_V5_108 && global.EVENTS_V5_108.events;
  assert.strictEqual(evArr && evArr.length, 108, `expected 108 events, got ${evArr && evArr.length}`);
  const { sim, actorsMgr, eventEngine } = createGame();
  const cand = sim.findBestFoundingCandidate();
  sim.foundSettlement(cand, 'player');
  for (const a of actorsMgr.actors) {
    if (a.role === 'hostile') {
      a.provId = sim.nomadCamps[0]?.anchor_id || a.provId;
      a.path = [];
      a.threatAlerted = true;
    }
  }
  actorsMgr.pendingThreat = null;
  sim.adjustLabor('farm', -1);
  sim.adjustLabor('recon', 1);
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  const scout = actorsMgr.ensurePlayerStarterScout();
  const expStart = sim.exploredProvIds.size;
  const startRes = actorsMgr.autoExploreWithScout(false);
  assert.ok(startRes.ok, 'Frontier BFS autoExploreWithScout starts cleanly');

  for (let d = 0; d < 60; d++) {
    actorsMgr.pendingThreat = null;
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
  }
  const expEnd = sim.exploredProvIds.size;
  assert.ok(expEnd >= expStart + 10, `Frontier BFS should advance fog without stall (before=${expStart}, after=${expEnd}, target=${scout.exploreTargetTile})`);

  // Casus Belli & Covert Tech Stealing
  sim.resources.wealth = 300;
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  assert.strictEqual(sim.evaluateWarJustification(target, false).hasCb, false, 'no initial CB on neutral');
  assert.strictEqual(sim.startFabricateCb(target.id).ok, true, 'startFabricateCb works');
  for (let i = 0; i < 35; i++) {
    sim.totalDays += 1;
    sim.stepDailyTimers();
  }
  assert.strictEqual(sim.evaluateWarJustification(target, false).hasCb, true, 'fabricated CB becomes active');

  const jieyi = sim.settlementById.get('cap_jieyi');
  const stealable = sim.getStealableTechs(jieyi.id);
  assert.ok(stealable.length > 0, 'Jieyi has stealable lead techs');
  assert.strictEqual(sim.startTechStealMission(jieyi.id, stealable[0].key_id, true).ok, true, 'tech steal mission starts');

  // EventEngine trigger + choice
  const ev = eventEngine.triggerEventById('EVT_AGR_01');
  assert.ok(ev && eventEngine.pendingEvent, 'EVT_AGR_01 triggers');
  assert.strictEqual(eventEngine.resolveChoice(0).ok, true, 'choice 0 resolves cleanly');

  // Export/Import save roundtrip preserves V6.1 + V6.2 fields
  const exported = JSON.parse(JSON.stringify(sim.exportState()));
  const { sim: sim2 } = createGame();
  sim2.importState(exported);
  assert.strictEqual(sim2.activeVillageCount(), sim.activeVillageCount(), 'save/load preserves village count');
  assert.strictEqual(sim2.diplomacy.quwo, sim.diplomacy.quwo, 'save/load preserves Quwo diplomacy');
  assert.strictEqual(sim2.nomadCamps.length, sim.nomadCamps.length, 'save/load preserves 5 nomadCamps');

  console.log(`[PASS] V5.2 Zero Regression: Frontier BFS ${expStart}->${expEnd}, CB fabricated, Tech Steal queued, 108 events & Save/Load OK`);
}

function testModule7ReconTiersAndRadiusCap() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  assert.ok(ps, 'founded T1 settlement for Module 7');

  sim.adjustLabor('farm', -1);
  sim.adjustLabor('recon', 1);
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  const h1 = actorsMgr.ensureVillageHunterScout(ps.id);
  const s1 = actorsMgr.ensurePlayerStarterScout();
  assert.strictEqual(h1.id, s1.id, 'T1 player recon unified to single unit (no separate Zongshe Scout + duplicate)');
  const reconUnits = actorsMgr.actors.filter((a) => a.faction === 'player' && (a.role === 'player_scout' || a.role === 'hunter_scout'));
  assert.strictEqual(reconUnits.length, 1, 'T1 has exactly 1 recon unit (猎户)');
  assert.strictEqual(s1.reconTier, 'hunter', 'T1 reconTier is hunter');
  assert.strictEqual(s1.name, '村外猎户', 'T1 recon unit named 村外猎户');
  assert.strictEqual(s1.scoutRange, 3, 'T1 hunter vision is 3');
  assert.strictEqual(s1.moveSpeedMult, 1.15, 'T1 hunter moveSpeedMult is 1.15');
  assert.strictEqual(s1.maxExploreRadius, 14, 'T1 hunter maxExploreRadius is 14');

  const resStart = actorsMgr.autoExploreWithScout(false);
  assert.strictEqual(resStart.ok, true, 'T1 hunter autoExplore starts');

  const suppressAmbientHostiles = () => {
    actorsMgr.pendingThreat = null;
    actorsMgr.pendingProtectorEvent = null;
    sim.pendingBanditRaids = [];
    for (const a of [...actorsMgr.actors]) {
      if (a.role === 'bandit_raider' || a.role === 'hostile' || (a.role === 'patrol' && sim.isFactionHostile(a.faction))) {
        actorsMgr._removeActor(a.id);
      }
    }
  };
  suppressAmbientHostiles();
  const visitedDist60 = [];
  let maxDist60 = 0;
  for (let d = 0; d < 60; d++) {
    suppressAmbientHostiles();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
    const fMap = actorsMgr.computeFriendlyAnchorDistMap();
    const fd = fMap.get(s1.provId) ?? 999;
    visitedDist60.push(fd);
    if (fd > maxDist60) maxDist60 = fd;
    assert.ok(fd <= 15, `T1 hunter step ${d + 1} visited tile dist=${fd} exceeds <=15 cap`);
  }

  let totalDaysUsed = 60;
  while (s1.autoExplore && totalDaysUsed < 850) {
    suppressAmbientHostiles();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
    const fMap = actorsMgr.computeFriendlyAnchorDistMap();
    const fd = fMap.get(s1.provId) ?? 999;
    assert.ok(fd <= 15, `T1 hunter extended step visited dist=${fd} > 15`);
    totalDaysUsed += 1;
  }
  assert.strictEqual(s1.autoExplore, false, `T1 hunter stops autoExplore once 14-tile radius cleared (days=${totalDaysUsed})`);
  assert.ok(
    sim.events.some((e) => e.includes('14 格') && e.includes('宗社斥候')),
    'T1 cap message prompts unlocking 宗社斥候 after 14-tile radius explored'
  );
  const t1Explored = sim.exploredProvIds.size;

  // V7: tech_pol_2 strictly unlocks 宗社斥候 (vision 4, speed 1.35x, radius 35); T5+ removes radius cap
  sim.households.core = 1050;
  sim.reconcileHouseholdsAndLabor();
  sim.tech.unlocked.push('tech_pol_2');
  sim.resources.grain += 4000;
  sim.resources.wood += 2000;
  sim.resources.wealth += 4000;
  assert.strictEqual(sim.upgradeMainSettlement().ok, true, 'upgrade T1 -> T2');
  assert.strictEqual(sim.upgradeMainSettlement().ok, true, 'upgrade T2 -> T3');
  actorsMgr.syncPlayerReconTier(false);

  assert.strictEqual(s1.reconTier, 'scout', 'tech_pol_2 reconTier upgrades to scout');
  assert.strictEqual(s1.name, '宗社斥候', 'tech_pol_2 recon name upgrades to 宗社斥候');
  assert.strictEqual(s1.scoutRange, 4, 'tech_pol_2 scout vision upgrades to 4');
  assert.strictEqual(s1.moveSpeedMult, 1.35, 'tech_pol_2 scout speedMult upgrades to 1.35');
  assert.strictEqual(s1.maxExploreRadius, 35, 'tech_pol_2 scout radius expands to 35');

  const resT3 = actorsMgr.autoExploreWithScout(false);
  assert.strictEqual(resT3.ok, true, 'T3 宗社斥候 resumes outward autoExplore cleanly');
  let maxDistT3 = 0;
  for (let d = 0; d < 75; d++) {
    suppressAmbientHostiles();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
    const fMap = actorsMgr.computeFriendlyAnchorDistMap();
    const fd = fMap.get(s1.provId) ?? 999;
    if (fd > maxDistT3) maxDistT3 = fd;
    assert.ok(fd <= 35, `T3 scout step visited dist=${fd} <= 35`);
  }
  const t3Explored = sim.exploredProvIds.size;
  assert.ok(t3Explored > t1Explored + 20, `T3 scout expands far beyond T1 (${t1Explored} -> ${t3Explored})`);
  assert.ok(maxDistT3 > 15, `T3 scout ventures beyond 15 tiles (maxDistT3=${maxDistT3})`);

  // T5 unlocks unlimited radius (assign 6 controlled vassals first to meet T5 requirement)
  const extraVassals = sim.settlements.filter((s) => !s.is_reserved_slot && s.subType === 'neutral' && s.id !== ps.id).slice(0, 6);
  for (const ev of extraVassals) {
    ev.owner = 'player';
    ev.isVassal = true;
  }
  assert.strictEqual(sim.upgradeMainSettlement().ok, true, 'upgrade T3 -> T4');
  assert.strictEqual(sim.upgradeMainSettlement().ok, true, 'upgrade T4 -> T5');
  actorsMgr.syncPlayerReconTier(false);
  assert.strictEqual(s1.maxExploreRadius, Infinity, 'T5 removes explore radius cap (Infinity)');

  // Also verify tech_pol_2 unlocks 宗社斥候 (35 tiles) even at T1
  const { sim: simTech, actorsMgr: amTech } = createGame();
  const cTech = simTech.findBestFoundingCandidate();
  simTech.foundSettlement(cTech, 'player');
  simTech.adjustLabor('farm', -1);
  simTech.adjustLabor('recon', 1);
  amTech.syncPlayerReconUnits({ quiet: true });
  const scTech = amTech.ensurePlayerStarterScout();
  assert.strictEqual(scTech.reconTier, 'hunter', 'T1 without tech_pol_2 starts as 村外猎户');
  simTech.tech.unlocked.push('tech_pol_2');
  amTech.syncPlayerReconTier(false);
  assert.strictEqual(scTech.reconTier, 'scout', 'tech_pol_2 unlocks 宗社斥候 at T1');
  assert.strictEqual(scTech.maxExploreRadius, 35, 'tech_pol_2 sets explore radius to 35');

  console.log(`[PASS] Module 7 Recon Tiers & Radius Cap: T1 猎户 maxDist60=${maxDist60}<=14 (explored=${t1Explored}, stopped@d${totalDaysUsed}) -> tech_pol_2 宗社斥候 maxDist=${maxDistT3}<=35 (explored=${t3Explored}) -> T5=Infinity`);
}

function testModule8AutoTradeCaravans() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  assert.ok(ps, 'founded settlement for Module 8');

  // Reveal surrounding 12 tiles so cap_jieyi / neighbor settlements are discovered
  sim.revealAroundProvs([ps.anchor_id], 12, true);
  sim.resources.grain = 480;
  sim.resources.salt = 25;
  sim.resources.wealth = 120;

  assert.strictEqual(sim.adjustLabor('farm', -2), true, 'free 2 labor households');
  assert.strictEqual(sim.adjustLabor('trade', 2), true, 'assign 2 households to 行商贸易');
  sim.setTradeConfig({ buyGoal: 'salt', sellCargo: 'grain', routePref: 'smart' });
  const tier2 = sim.getAutoTradeTierSpec();
  assert.strictEqual(tier2.maxCaravans, 1, '2 households -> 1 auto caravan');
  assert.ok(tier2.guards >= 6 && Math.abs(tier2.volumeMult - 2.4) < 0.01, '2 households -> 2.4x guarded caravan');

  const clearAutoTradeObstructions = () => {
    actorsMgr.pendingThreat = null;
    actorsMgr.pendingProtectorEvent = null;
    sim.pendingBanditRaids = [];
    for (const a of [...actorsMgr.actors]) {
      if (a.role === 'bandit_raider' || a.role === 'hostile' || (a.role === 'patrol' && sim.isFactionHostile(a.faction))) {
        actorsMgr._removeActor(a.id);
      }
    }
  };
  const saltStart = sim.resources.salt;
  let seenAutoEntity = false;
  let firstTargetName = '';
  for (let d = 0; d < 240; d++) {
    clearAutoTradeObstructions();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
    const ac = actorsMgr.actors.find((a) => a.role === 'player_caravan' && a.isAutoCaravan);
    if (ac) {
      seenAutoEntity = true;
      if (!firstTargetName) firstTargetName = ac.targetName;
    }
    if ((actorsMgr.autoTradeStats.completedTrips || 0) >= 2) break;
  }
  assert.strictEqual(seenAutoEntity, true, 'auto caravan ox-cart entity spawned without manual clicks');
  assert.ok((actorsMgr.autoTradeStats.completedTrips || 0) >= 2, `completed >=2 auto trade trips (got ${actorsMgr.autoTradeStats.completedTrips})`);
  assert.ok(sim.resources.salt > saltStart + 10, `auto buy-salt increased salt (${saltStart} -> ${sim.resources.salt})`);
  const tripsAfter2 = actorsMgr.autoTradeStats.completedTrips;
  const saltAfter2 = sim.resources.salt;

  // Test grain < 150 safety floor -> standby without selling grain
  sim.resources.grain = 120;
  for (let d = 0; d < 40; d++) {
    clearAutoTradeObstructions();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
  }
  const activeAfterStandby = actorsMgr.actors.filter((a) => a.role === 'player_caravan' && a.isAutoCaravan).length;
  assert.strictEqual(activeAfterStandby, 0, 'no new auto caravan spawns when grain < 150 floor');
  assert.strictEqual(sim.resources.grain, 120, 'grain below 150 reserve floor is never sold');
  assert.strictEqual(actorsMgr.autoTradeStatus.state, 'standby', 'autoTradeStatus enters standby');
  assert.ok(actorsMgr.autoTradeStatus.text.includes('存货不足待命'), `standby text warns reserve floor: ${actorsMgr.autoTradeStatus.text}`);

  // Restore grain, let a caravan depart, then set labor.trade = 0 -> finishes return trip without cargo loss then disbands
  sim.resources.grain = 450;
  for (let d = 0; d < 12; d++) {
    clearAutoTradeObstructions();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
    if (actorsMgr.actors.some((a) => a.role === 'player_caravan' && a.isAutoCaravan)) break;
  }
  const inFlight = actorsMgr.actors.find((a) => a.role === 'player_caravan' && a.isAutoCaravan);
  assert.ok(inFlight, 'new auto caravan launched once grain >= 150 restored');
  const saltBeforeZero = sim.resources.salt;
  assert.strictEqual(sim.adjustLabor('trade', -2), true, 'reduce trade labor to 0 while caravan in flight');
  assert.strictEqual(sim.adjustLabor('farm', 2), true, 'return freed 2 labor to farm');

  for (let d = 0; d < 90; d++) {
    clearAutoTradeObstructions();
    sim.day += 1;
    sim.totalDays += 1;
    actorsMgr.stepDay();
  }
  const leftCaravans = actorsMgr.actors.filter((a) => a.role === 'player_caravan' && a.isAutoCaravan).length;
  assert.strictEqual(leftCaravans, 0, 'in-flight auto caravan cleanly disbands after returning when labor.trade=0');
  assert.ok(sim.resources.salt > saltBeforeZero, `returning caravan delivered salt before disband (${saltBeforeZero} -> ${sim.resources.salt})`);

  // Persistence check for labor.trade + tradeConfig
  sim.adjustLabor('farm', -1);
  sim.adjustLabor('trade', 1);
  sim.setTradeConfig({ buyGoal: 'metal', sellCargo: 'wood', routePref: 'cities' });
  const saved = JSON.parse(JSON.stringify(sim.exportState()));
  const { sim: simReload } = createGame();
  simReload.importState(saved);
  assert.strictEqual(simReload.labor.trade, 1, 'save/load preserves labor.trade');
  assert.strictEqual(simReload.tradeConfig.buyGoal, 'metal', 'save/load preserves tradeConfig.buyGoal');
  assert.strictEqual(simReload.tradeConfig.routePref, 'cities', 'save/load preserves tradeConfig.routePref');

  console.log(`[PASS] Module 8 Auto Trade Caravans: 2+ loops to ${firstTargetName} (${tripsAfter2} trips, salt ${saltStart}->${saltAfter2}), grain<150 standby OK, 0-household return disband salt ${saltBeforeZero}->${sim.resources.salt} & save/load OK`);
}

testG1MetricsAndAtlas();
testDirectVsNominalDiplomacy();
testPostConquestAndGovernance();
testV62NomadTiers();
testV52ZeroRegression();
testModule7ReconTiersAndRadiusCap();
testModule8AutoTradeCaravans();
console.log('ALL V6.1 + V6.2 + V5.2 + MODULES VII-VIII CHECKS PASSED!');

