'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const webDir = path.join(__dirname, 'mvp_web');
global.window = globalThis;

function loadScript(rel) {
  const full = path.join(webDir, rel);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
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

function createGame(route = 'farm', difficulty = 'easy') {
  const sim = new SimEngine(global.BALANCE_CONFIG_V5, global.PROVINCES_V5_META);
  sim.initCampaign(route, difficulty);
  const actorsMgr = new ActorsManager(sim, null);
  const eventEngine = new EventEngine(sim, actorsMgr, null);
  actorsMgr.eventEngine = eventEngine;
  return { sim, actorsMgr, eventEngine };
}

function testProof1ConquestGhostCleanup() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const created = sim.foundSettlement(cand, 'player');
  assert.ok(created, 'found player settlement');
  sim.revealAroundProvs([...sim.provById.keys()].slice(0, 120), 6, false);

  const targets = sim.settlements.filter((s) => !s.is_reserved_slot && s.subType === 'neutral');
  assert.ok(targets.length >= 3, 'need >=3 neutral villages');

  const army = actorsMgr.mobilizeMilitia(created.anchor_id, 45, false);

  // 1) Defeat via morale collapse while enemy hp > 0, then resolve via 'vassal' (and check 'enslave' on second)
  const t1 = targets[0];
  actorsMgr.ensureVillageHunterScout(t1.id);
  army.provId = t1.anchor_id;
  actorsMgr._beginVillageSiege(army, t1);
  assert.ok(actorsMgr.combat, 'combat started');
  const enemyId = actorsMgr.combat.enemy.id;
  // Morale collapse while soldiers remain > 0
  actorsMgr.combat.enemy.hp = 7;
  actorsMgr.combat.enemy.morale = 0;
  actorsMgr._tickCombatDay();
  assert.ok(actorsMgr.pendingConquest && actorsMgr.pendingConquest.settlement.id === t1.id, 'pendingConquest opened on morale victory');
  assert.strictEqual(actorsMgr.resolvePendingConquest('vassal').ok, true, 'vassal choice ok');

  const remGarrison1 = actorsMgr.actors.filter((a) => a.id === enemyId || (a.faction !== 'player' && (a.homeSettlementId === t1.id || a.ownerVillageId === t1.id || (a.role === 'village_defender' && t1.tiles.includes(a.provId)))));
  const remScouts1 = actorsMgr.actors.filter((a) => a.faction !== 'player' && a.role === 'hunter_scout' && a.homeSettlementId === t1.id);
  assert.strictEqual(remGarrison1.length, 0, '0 hostile garrison remaining after morale victory + vassal');
  assert.strictEqual(remScouts1.length, 0, '0 hostile hunter_scout remaining after vassal');

  // 2) Defeat via morale collapse -> resolvePendingConquest('enslave') -> verify 0 ghosts & 0 threats for 10 days
  const t2 = targets[1];
  actorsMgr.ensureVillageHunterScout(t2.id);
  army.provId = t2.anchor_id;
  actorsMgr._beginVillageSiege(army, t2);
  actorsMgr.combat.enemy.hp = 6;
  actorsMgr.combat.enemy.morale = 0;
  actorsMgr._tickCombatDay();
  assert.strictEqual(actorsMgr.resolvePendingConquest('enslave').ok, true, 'enslave choice ok');
  const remAny2 = actorsMgr.actors.filter((a) => a.faction !== 'player' && (a.homeSettlementId === t2.id || a.ownerVillageId === t2.id || (a.role === 'village_defender' && t2.tiles.includes(a.provId))));
  assert.strictEqual(remAny2.length, 0, '0 ghost defenders/scouts remaining after enslave');

  for (let d = 0; d < 10; d++) {
    sim.totalDays += 1;
    actorsMgr.stepDay();
  }
  assert.strictEqual(actorsMgr.pendingThreat, null, 'no ghost pendingThreat after conquering villages');
  console.log('[PASS] Proof 1 Conquest Ghost Cleanup: morale-collapse conquest (enemy.hp=7>0) leaves 0 hostile garrison/scouts & 0 ghost threats');
}

function testProof2VassalLoyaltyAndComfort() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  sim.foundSettlement(cand, 'player');
  sim.households.core = 18;
  sim.households.serf = 8;
  sim.resources.grain = 1000;
  sim.resources.wealth = 500;
  sim.resources.wood = 500;
  sim.resources.salt = 100;
  sim.prestige = 80; // +1 prestige loyalty bonus

  const v = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  v.owner = 'player';
  v.relation = 'player';
  v.subType = 'vassal';
  v.isVassal = true;
  v.tributeToPlayer = true;
  v.tributeLevel = 'normal';
  v.buildFocus = 'agri';
  v.vassalLoyalty = 72;

  const d1 = sim.getVassalLoyaltyDetail(v);
  assert.strictEqual(d1.loyalty, 72);
  assert.strictEqual(d1.delta, 1); // normal 0 + pres>=60 (+1)

  sim.setVassalTributeLevel(v.id, 'heavy');
  const dHeavy = sim.getVassalLoyaltyDetail(v);
  assert.strictEqual(dHeavy.delta, -3); // heavy -4 + pres +1 = -3
  sim.settleSeason();
  assert.strictEqual(v.vassalLoyalty, 69, 'heavy tribute drops loyalty 72->69');

  const comfRes = sim.comfortVassal(v.id);
  assert.strictEqual(comfRes.ok, true, 'comfortVassal succeeds');
  assert.strictEqual(v.vassalLoyalty, 81, 'comfortVassal adds +12 loyalty (69->81)');
  assert.strictEqual(sim.comfortVassal(v.id).ok, false, 'same-season comfort blocked by cooldown');

  // Drop loyalty < 40 -> half tribute & refuse levy
  v.vassalLoyalty = 35;
  const dWarn = sim.getVassalLoyaltyDetail(v);
  assert.strictEqual(dWarn.tributePenaltyHalf, true, '<40 halves tribute');
  assert.strictEqual(dWarn.refuseLevy, true, '<40 refuses levy');
  assert.strictEqual(actorsMgr.levyVassalMilitia(v.id).ok, false, 'levyVassalMilitia refuses when loyalty < 40');

  // Kin branch ambition warning when generation >= 2 and >= 3 kin branches
  sim.generation = 2;
  for (let bi = 0; bi < 3; bi++) {
    const sl = sim.settlements.find((s) => s.is_reserved_slot && sim.validateFoundingTile(s.anchor_id, true).ok)
      || [...sim.provById.values()].find((p) => sim.validateFoundingTile(p.id, false).ok);
    assert.ok(sl, `need valid candidate #${bi + 1} for kin branch`);
    const tid = sl.anchor_id || sl.id;
    assert.strictEqual(sim.foundKinBranchVillage(tid).ok, true, 'found kin branch');
  }
  const kb = sim.getKinBranches()[0];
  const dKin = sim.getVassalLoyaltyDetail(kb);
  assert.strictEqual(dKin.ambitionActive, true, 'gen-2 with >=3 kin branches raises ambition warning');

  console.log(`[PASS] Proof 2 Vassal Loyalty & Comfort: 72 -heavy-> 69 -comfort(+12)-> 81, <40 half-tribute & refuse-levy OK, kin ambition="${dKin.ambitionLabel}"`);
}

function testProof3EventPacingAndExpeditions() {
  const { sim, actorsMgr, eventEngine } = createGame();
  const cand = sim.findBestFoundingCandidate();
  sim.foundSettlement(cand, 'player');
  const scout = actorsMgr.ensurePlayerStarterScout();
  actorsMgr.autoExploreWithScout(false);

  const triggered = [];
  for (let d = 1; d <= 360; d++) {
    sim.day += 1;
    sim.totalDays += 1;
    if (sim.day > (sim.daysPerSeason || 90)) {
      sim.day = 1;
      sim.settleSeason();
    }
    const tm = sim.stepDailyTimers();
    if (tm.completedExpedition) {
      eventEngine.resolveScoutExpedition(tm.completedExpedition.type);
    }
    actorsMgr.stepDay();
    const evRes = eventEngine.stepDay();
    if (evRes && evRes.event) {
      triggered.push({ day: sim.totalDays, id: evRes.event.id, title: evRes.event.title, category: evRes.event.category, pureBenefit: eventEngine.isPureBenefitEvent(evRes.event) });
      eventEngine.resolveChoice(0);
    }
  }
  const nonCrisisCount = triggered.filter((e) => e.category !== 'crisis').length;
  assert.ok(nonCrisisCount <= 4, `expected <= 4 random events in 360 days, got ${nonCrisisCount}`);
  assert.strictEqual(triggered.some((e) => e.day <= 60 && e.pureBenefit), false, '0 pure-benefit events allowed in days 1..60');
  for (const gated of ['EVT_AGR_01', 'EVT_TECH_01', 'EVT_TECH_02', 'EVT_TECH_03', 'EVT_TECH_05']) {
    assert.strictEqual(triggered.some((e) => e.id === gated), false, `action-gated ${gated} must NOT auto-fire`);
  }

  // Test strict no-fallback when triggers are all unmet/on cooldown
  for (const e of eventEngine.events) eventEngine.lastFiredDay[e.id] = sim.totalDays;
  assert.strictEqual(eventEngine.triggerRandomEvent(), null, 'triggerRandomEvent must return null (0 fallback) when no event qualifies');

  // Test 0.5x scaling + caps on normal benefit choice (EVT_AGR_05 wealth: 45 -> 22 <= 30)
  const agr05 = eventEngine.events.find((e) => e.id === 'EVT_AGR_05');
  const scaledAgr05 = eventEngine.getEffectiveChoiceEffects(agr05, agr05.choices[0]);
  assert.strictEqual(scaledAgr05.wealth, 22, `EVT_AGR_05 wealth 45 must scale 0.5x floor -> 22, got ${scaledAgr05.wealth}`);
  const agr01 = eventEngine.events.find((e) => e.id === 'EVT_AGR_01');
  const scaledAgr01 = eventEngine.getEffectiveChoiceEffects(agr01, agr01.choices[2]);
  assert.strictEqual(scaledAgr01.salt, 10, `EVT_AGR_01 salt 25 -> floor(12.5) capped at 10, got ${scaledAgr01.salt}`);

  // Test active Salt Expedition (0.15 -> EVT_AGR_01, 0.40 -> +3 salt, 0.75 -> nothing) & 200-trial check
  const { sim: simE, actorsMgr: amE, eventEngine: eeE } = createGame();
  const c2 = simE.findBestFoundingCandidate();
  simE.foundSettlement(c2, 'player');
  const sc2 = amE.ensurePlayerStarterScout();
  const gBefore = simE.resources.grain;
  const startSalt = simE.startScoutExpedition('salt', sc2);
  assert.strictEqual(startSalt.ok, true, 'salt expedition starts');
  assert.strictEqual(simE.resources.grain, gBefore - 10, 'salt expedition deducts 10 grain');

  // Fast-forward 15 days
  for (let i = 0; i < 15; i++) simE.totalDays += 1;
  const tmE = simE.stepDailyTimers();
  assert.strictEqual(tmE.completedExpedition && tmE.completedExpedition.type, 'salt', 'expedition completes at day +15');

  const r1 = eeE.resolveScoutExpedition('salt', 0.15);
  assert.strictEqual(r1.eventId, 'EVT_AGR_01', 'roll 0.15 triggers EVT_AGR_01');
  assert.strictEqual(eeE.resolveChoice(0).ok, true);
  assert.strictEqual(simE.bitterSaltUnlocked, true, 'EVT_AGR_01 choice unlocks bitter salt');

  const sBefore = simE.resources.salt;
  const r2 = eeE.resolveScoutExpedition('salt', 0.40);
  assert.strictEqual(r2.outcome, 'coarse_salt');
  assert.strictEqual(simE.resources.salt, sBefore + 3, 'roll 0.40 yields +3 coarse salt');

  const r3 = eeE.resolveScoutExpedition('salt', 0.75);
  assert.strictEqual(r3.outcome, 'nothing', 'roll 0.75 yields empty-handed');

  // Mountain expedition prerequisite check with deterministic flat-only tile fixture
  simE.exploredProvIds.clear();
  const flatOnly = [...simE.provById.values()].find((p) => p.passable && p.terrain_id <= 2 && p.kind !== 'mine_copper' && p.kind !== 'mine_iron');
  assert.ok(flatOnly, 'deterministic flat tile fixture exists');
  simE.exploredProvIds.add(flatOnly.id);
  assert.strictEqual(simE.getExpeditionStatus('mine', sc2).ok, false, 'mine status blocked before mountains explored');
  assert.strictEqual(simE.startScoutExpedition('mine', sc2).ok, false, 'mine blocked before mountain foothills explored');
  const mtnProv = [...simE.provById.values()].find((p) => p.terrain_id === 4);
  assert.ok(mtnProv, 'deterministic mountain foothill tile exists');
  simE.exploredProvIds.add(mtnProv.id);
  simE.scoutExpedition = null;
  assert.strictEqual(simE.startScoutExpedition('mine', sc2).ok, true, 'mine allowed after mountain foothills explored');
  const mr1 = eeE.resolveScoutExpedition('mine', 0.15);
  assert.strictEqual(mr1.eventId, 'EVT_TECH_05', 'mine roll 0.15 triggers EVT_TECH_05');
  eeE.resolveChoice(0);
  const mr2 = eeE.resolveScoutExpedition('mine', 0.75);
  assert.strictEqual(mr2.outcome, 'nothing', 'mine roll 0.75 yields nothing');

  console.log(`[PASS] Proof 3 360d Pacing & Active Expeditions: randomEventsIn360Days=${nonCrisisCount} (${triggered.map((x) => `${x.id}@d${x.day}`).join(', ') || '0'}), salt rolls (0.15->EVT_AGR_01, 0.40->+3salt, 0.75->nothing) OK`);
}

function testProof4PolicyDisclosureAndDamping() {
  const { sim } = createGame();
  const cand = sim.findBestFoundingCandidate();
  sim.foundSettlement(cand, 'player');
  sim.seasonIndex = 2; // 秋
  sim.resources.grain = 600;
  sim.resources.salt = 40;
  sim.resources.wealth = 200;

  // Low prestige (18): +3
  sim.prestige = 18;
  const stLow = sim.getSacrificeStatus();
  assert.ok(stLow.descHtml.includes('稳定 +3') && stLow.descHtml.includes('威望 +3') && !stLow.prestigeDamped, 'low prestige shows +3');
  const resLow = sim.applyPolicy('sacrifice');
  assert.strictEqual(resLow.ok, true);
  assert.strictEqual(sim.prestige, 21, 'prestige 18 -> 21 after sacrifice');

  // Mid prestige (150): +2
  sim.year += 1;
  sim.prestige = 150;
  const stMid = sim.getSacrificeStatus();
  assert.ok(stMid.descHtml.includes('威望 +2') && !stMid.prestigeDamped, 'mid prestige shows +2');
  sim.applyPolicy('sacrifice');
  assert.strictEqual(sim.prestige, 152, 'prestige 150 -> 152 after sacrifice');

  // High prestige (350): +0 with gray damping explanation
  sim.year += 1;
  sim.prestige = 350;
  const stHigh = sim.getSacrificeStatus();
  assert.ok(stHigh.prestigeDamped && stHigh.descHtml.includes('威望 +0') && stHigh.descHtml.includes('高阶钝化，须凭征战/立邑提升'), 'high prestige shows +0 and damping hint');
  sim.applyPolicy('sacrifice');
  assert.strictEqual(sim.prestige, 350, 'prestige stays 350 under high-tier damping');

  // Check relief disclosure too
  const relHigh = sim.getReliefStatus();
  assert.ok(relHigh.prestigeDamped && relHigh.descHtml.includes('威望 +0') && relHigh.descHtml.includes('高阶钝化'), 'relief also shows high-tier damping');

  console.log(`[PASS] Proof 4 Policy Disclosure: Low("${stLow.hoverText}"), High("${stHigh.hoverText}")`);
}

function testProof5TrueRandomTwoRunsTable() {
  const { sim: s1 } = createGame();
  const { sim: s2 } = createGame();

  const validateAndList = (sim) => {
    const jCap = sim.settlementById.get('cap_jieyi');
    const qTown = sim.settlementById.get('town_quwo');
    const jDist = sim.bfsGraphDist([jCap.anchor_id], false, 60);
    const qDist = sim.bfsGraphDist([qTown.anchor_id], false, 60);

    const list = sim.settlements.filter(
      (s) => !s.is_reserved_slot && !s.isExpansion && s.hierarchy !== 'city' && s.hierarchy !== 'capital' && s.hierarchy !== 'town' && s.kind !== 'bandit' && s.id !== 'v_maojin'
    );
    assert.strictEqual(list.length, 22, `expected 22 legacy Hedong agrarian villages, got ${list.length}`);

    for (const s of list) {
      const ap = sim.provById.get(s.anchor_id);
      assert.ok(sim.getProvWaterDist(ap) <= 5, `${s.name} water_dist=${sim.getProvWaterDist(ap)} > 5`);
      assert.ok(s.tiles.length >= 4, `${s.name} tiles=${s.tiles.length} < 4`);
      const dj = jDist.get(s.anchor_id) ?? 99;
      const dq = qDist.get(s.anchor_id) ?? 99;
      if (s.subType === 'direct' && s.protectorId === 'cap_jieyi') assert.ok(dj >= 4 && dj <= 7, `J-dir ${s.name} dj=${dj}`);
      else if (s.subType === 'nominal' && s.protectorId === 'cap_jieyi') assert.ok(dj >= 8 && dj <= 12, `J-nom ${s.name} dj=${dj}`);
      else if (s.subType === 'direct' && s.protectorId === 'town_quwo') assert.ok(dq >= 4 && dq <= 7, `Q-dir ${s.name} dq=${dq}`);
      else if (s.subType === 'nominal' && s.protectorId === 'town_quwo') assert.ok(dq >= 8 && dq <= 11, `Q-nom ${s.name} dq=${dq}`);
      else if (s.subType === 'stronghold') assert.ok(dj >= 13 && dq >= 11, `stronghold ${s.name}`);
      else assert.ok(dj >= 16 && dq >= 16, `neutral ${s.name} dj=${dj}, dq=${dq}`);
    }
    return list;
  };

  const l1 = validateAndList(s1);
  const l2 = validateAndList(s2);
  let diffCount = 0;
  const rows = [];
  for (let i = 0; i < l1.length; i++) {
    const a = l1[i];
    const b = l2.find((x) => x.id === a.id);
    if (a.anchor_id !== b.anchor_id) diffCount += 1;
    const role = a.subType === 'stronghold' ? '垒壁大鄙' : (`${a.protectorId === 'cap_jieyi' ? '解邑' : (a.protectorId === 'town_quwo' ? '曲沃' : '远方')}${a.subType}`);
    rows.push(`| ${String(i + 1).padStart(2, '0')} | ${a.name} | ${role} | #${a.anchor_id} (${Math.round(a.pos_px[0])},${Math.round(a.pos_px[1])}) [${a.tiles.length}地] | #${b.anchor_id} (${Math.round(b.pos_px[0])},${Math.round(b.pos_px[1])}) [${b.tiles.length}地] |`);
  }
  assert.ok(diffCount >= 18, `expected >= 18/22 distinct anchor tiles across 2 fresh games, got ${diffCount}/22`);

  console.log(`[PASS] Proof 5 True-Random 22-Village Distribution (${diffCount}/22 distinct anchors across Run 1 vs Run 2):`);
  console.log('| # | 村名 | 归属层级 | 第1局核心格 (像素坐标) [地数] | 第2局核心格 (像素坐标) [地数] |');
  console.log('|---|------|----------|-------------------------------|-------------------------------|');
  console.log(rows.join('\n'));
}

function testProof6ModuleSixPostConquestAndKinTransfer() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const created = sim.foundSettlement(cand, 'player');
  created.tier = 2;
  sim.households.core = 12;
  sim.households.inlaw = 4;
  sim.households.external = 0;
  sim.households.serf = 6; // total = 22
  sim.resources.grain = 600;
  sim.resources.wood = 400;
  sim.resources.salt = 80;
  sim.resources.wealth = 300;
  actorsMgr.ensurePlayerStarterScout();
  const army = actorsMgr.mobilizeMilitia(created.anchor_id, 40, false);

  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  army.provId = target.anchor_id;
  actorsMgr._beginVillageSiege(army, target);
  actorsMgr.combat.enemy.hp = 0;
  actorsMgr._tickCombatDay();

  // Strictly reject kin_branch on conquered village
  assert.strictEqual(actorsMgr.resolvePendingConquest('kin_branch').ok, false, 'conquered village rejects kin_branch');

  const countBefore = sim.activeVillageCount();
  const serfBefore = sim.households.serf;
  const razePreview = sim.computeRazePlunderPreview(actorsMgr.pendingConquest.settlement);
  const ensRes = actorsMgr.resolvePendingConquest('enslave');
  assert.strictEqual(ensRes.ok, true, 'enslave succeeds');
  assert.strictEqual(sim.activeVillageCount(), countBefore - 1, 'village razed (-1)');
  assert.strictEqual(sim.households.serf, serfBefore + razePreview.admittedSerfs, 'serfs match preview');
  assert.strictEqual(sim.concubineGrowthPool, razePreview.capturedConcubinePool, 'concubineGrowthPool matches preview');

  const freeBefore = sim.households.core + sim.households.inlaw;
  const poolBefore = sim.concubineGrowthPool;
  const prevInfo = sim.getConcubineGrowthPreview();
  assert.strictEqual(prevInfo.active, true);
  sim.settleSeason();
  const freeAfter1 = sim.households.core + sim.households.inlaw;
  assert.ok(freeAfter1 > freeBefore && sim.concubineGrowthPool < poolBefore, 'concubine pool grew core/inlaw next season');

  // Found pure-blood kin branch on the just-razed ruin or valid reserved slot
  const ruinSlot = sim.settlements.find((s) => s.is_reserved_slot && sim.validateFoundingTile(s.anchor_id, true).ok);
  const fkRes = sim.foundKinBranchVillage(ruinSlot.anchor_id);
  assert.strictEqual(fkRes.ok, true, `foundKinBranchVillage ok: ${fkRes.msg}`);
  const branch = fkRes.settlement;
  assert.strictEqual(branch.households, fkRes.sentTotal, 'branch households equals exact sent total');
  assert.ok(sim.totalHouseholds() > branch.households, `main total (${sim.totalHouseholds()}) > branch (${branch.households})`);

  // Push 2-3 households to branch, settle 1 season, then pull back to main
  const main0 = sim.totalHouseholds();
  const br0 = branch.households;
  const pushRes = sim.transferKinPopulation(branch.id, 'to_branch', 'free');
  assert.strictEqual(pushRes.ok, true, `to_branch failed: ${pushRes.msg}`);
  assert.strictEqual(sim.totalHouseholds(), main0 - pushRes.count);
  assert.strictEqual(branch.households, br0 + pushRes.count);
  assert.strictEqual(sim.transferKinPopulation(branch.id, 'to_main', 'free').ok, false, 'same-season cooldown blocks repeat');

  sim.settleSeason(); // cooldown expires & concubine grows
  const main1 = sim.totalHouseholds();
  const br1 = branch.households;
  const pullRes = sim.transferKinPopulation(branch.id, 'to_main', 'free');
  assert.strictEqual(pullRes.ok, true, `to_main failed: ${pullRes.msg}`);
  assert.strictEqual(sim.totalHouseholds(), main1 + pullRes.count);
  assert.strictEqual(branch.households, br1 - pullRes.count);
  assert.ok(branch.households >= 4, 'branch keeps >= 4 households');
  assert.ok(sim.totalHouseholds() > branch.households, 'main strictly dominates branch');

  console.log(`[PASS] Proof 6 Module VI (2-Choice Conquest + Concubine Pool + Pure Kin + Transfer): pool ${poolBefore}->${sim.concubineGrowthPool}, branch=${branch.households}, main=${sim.totalHouseholds()}`);
}

testProof1ConquestGhostCleanup();
testProof2VassalLoyaltyAndComfort();
testProof3EventPacingAndExpeditions();
testProof4PolicyDisclosureAndDamping();
testProof5TrueRandomTwoRunsTable();
testProof6ModuleSixPostConquestAndKinTransfer();
console.log('ALL V6.3 PROOFS 1-6 PASSED!');
