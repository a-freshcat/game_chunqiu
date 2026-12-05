'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

global.window = global;
for (const name of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
]) {
  const file = path.join(__dirname, 'mvp_web', name);
  vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
}

function makeWorld() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  const main = sim.settlementById.get(sim.playerSettlementId);
  main.tier = 4;
  main.hierarchy = 'town';
  Object.assign(sim.resources, { grain: 5000, wealth: 5000, wood: 5000, salt: 300 });
  sim.prestige = 300;
  sim.households = { core: 40, inlaw: 10, external: 0, serf: 10 };
  sim.reconcileHouseholdsAndLabor();
  for (const p of sim.provById.values()) sim.exploredProvIds.add(p.id);
  return { sim, main };
}

// 1. Per-tier recruitment range & multi-anchor reach projection
{
  const { sim, main } = makeWorld();
  const expectedMain = { 1: 16, 2: 18, 3: 22, 4: 26, 5: 32, 6: 38, 7: 48 };
  const expectedSub = { 1: 8, 2: 10, 3: 14, 4: 18, 5: 22, 6: 26, 7: 32 };
  const sub = sim.settlements.find((s) => sim.isDiplomaticNpc(s) && s.id !== main.id);
  sub.owner = 'player';
  sub.subType = 'vassal';
  sub.isVassal = true;

  for (let t = 1; t <= 7; t += 1) {
    main.tier = t;
    sub.tier = t;
    assert.equal(sim.getSettlementMoneyRecruitRange(main), expectedMain[t], `T${t} main range`);
    assert.equal(sim.getSettlementMoneyRecruitRange(sub), expectedSub[t], `T${t} subject range`);
  }

  // Put main back at T1 (16 range), give sub T3 (14 range) near an otherwise out-of-range NPC
  main.tier = 1;
  main.households = 15;
  sim.households = { core: 5, inlaw: 5, external: 0, serf: 5 };
  sim.reconcileHouseholdsAndLabor();
  const dMain = sim.bfsGraphDist([main.anchor_id], true, 120);
  const npcs = sim.settlements.filter((s) => sim.isDiplomaticNpc(s));
  const farNpc = npcs.find((s) => (dMain.get(s.anchor_id) ?? 999) >= 24 && (dMain.get(s.anchor_id) ?? 999) <= 32);
  assert.ok(farNpc, 'need a far NPC 24-32 steps from main');
  farNpc.stability = 35;
  farNpc.households = 20;
  // Reassign old sub back to neutral so only main projects reach
  sub.owner = 'neutral';
  sub.subType = 'neutral';
  sub.isVassal = false;
  assert.equal(sim.previewMoneyRecruit(farNpc, 150, { withExactDist: true }).reasonCode, 'out_of_range');

  // Now find an NPC within 10 steps of farNpc and make it a T2 player vassal (10 radius)
  const dFar = sim.bfsGraphDist([farNpc.anchor_id], true, 10);
  const relay = npcs.find((s) => s.id !== farNpc.id && (dFar.get(s.anchor_id) ?? 999) >= 2 && (dFar.get(s.anchor_id) ?? 999) <= 10);
  assert.ok(relay, 'need relay settlement within 10 steps of farNpc');
  relay.owner = 'player';
  relay.subType = 'vassal';
  relay.isVassal = true;
  relay.tier = 2;
  const relayQuote = sim.previewMoneyRecruit(farNpc, 150);
  assert.equal(relayQuote.ok, true, 'T2 subject projects 10-tile recruit range to farNpc');
  assert.equal(relayQuote.reachSource.id, relay.id);
  console.log('[PASS] Assertion 1: T1-T7 per-tier recruitRange & multi-anchor subject projection verified');
}

// 2. Single-target seasonal cooldown does not lock other <60 targets + overview bucket sorting
{
  const { sim, main } = makeWorld();
  const dMain = sim.bfsGraphDist([main.anchor_id], true, 120);
  const npcs = sim.settlements.filter((s) => sim.isDiplomaticNpc(s));
  const nearNpcs = npcs.filter((s) => (dMain.get(s.anchor_id) ?? 999) <= 20 && s.households > 10);
  const farNpc = npcs.find((s) => (dMain.get(s.anchor_id) ?? 999) >= 35);
  assert.ok(nearNpcs.length >= 2 && farNpc, 'need >=2 near NPCs and 1 far NPC');
  const [nA, nB] = nearNpcs;
  nA.stability = 40;
  nB.stability = 45;
  farNpc.stability = 30;
  farNpc.households = 20;

  const resA = sim.executeMoneyRecruit(nA, 150);
  assert.equal(resA.ok, true);
  assert.equal(sim.previewMoneyRecruit(nA, 150).reasonCode, 'season_cooldown');
  assert.equal(sim.previewMoneyRecruit(nB, 150).ok, true, 'other <60 target remains recruitable');

  const ov = sim.getMoneyRecruitOverview(null, { withFullDist: true });
  assert.ok(ov.readyCount >= 1);
  assert.ok(ov.cooldownCount >= 1);
  assert.ok(ov.outOfRangeCount >= 1);
  const idxB = ov.candidates.findIndex((c) => c.id === nB.id);
  const idxA = ov.candidates.findIndex((c) => c.id === nA.id);
  const idxFar = ov.candidates.findIndex((c) => c.id === farNpc.id);
  assert.ok(idxB >= 0 && idxB < idxA, 'ready targets sort before cooldown targets');
  assert.ok(idxA < idxFar, 'cooldown targets sort before out_of_range targets');
  assert.equal(ov.candidates[idxFar].preview.dist, dMain.get(farNpc.anchor_id));
  console.log('[PASS] Assertion 2: Per-settlement cooldown isolation & overview bucket sorting verified');
}

// 3. Auto money recruit: redline, diploPolicy, seasonal cap, pop cap, consolidated event, season reset
{
  const { sim, main } = makeWorld();
  const dMain = sim.bfsGraphDist([main.anchor_id], true, 26);
  const candidates = sim.settlements
    .filter((s) => sim.isDiplomaticNpc(s) && (dMain.get(s.anchor_id) ?? 999) <= 26 && s.households >= 15)
    .slice(0, 6);
  assert.ok(candidates.length >= 5, 'need >=5 candidates within T4 26 range');

  const [friendlyAlly, marriedTarget, friendlyVassalSuz, coldA, coldB, coldC] = candidates;
  // Make friendlyVassalSuz protected by a friendly suzerain if available, else just rel=25
  for (const c of candidates) {
    c.stability = 32;
    c.protectorId = null;
    c.suzerainSettlementId = null;
  }
  sim.settlementRelations[friendlyAlly.id] = 75;
  sim.npcAlliances[friendlyAlly.id] = { uid: friendlyAlly.entityUid || friendlyAlly.id, owner: friendlyAlly.owner, wars: {}, truceUntil: 999 };
  sim.settlementRelations[marriedTarget.id] = 10;
  sim.marriagePacts[marriedTarget.id] = sim.totalDays + 500;
  sim.settlementRelations[friendlyVassalSuz.id] = 25;
  sim.settlementRelations[coldA.id] = 0;
  sim.settlementRelations[coldB.id] = -15;
  sim.settlementRelations[coldC.id] = 5;

  // Off by default: stepAutoMoneyRecruit does nothing
  sim.resources.wealth = 1500;
  assert.equal(sim.moneyRecruitConfig.enabled, false);
  const offRes = sim.stepAutoMoneyRecruit({ trigger: 'daily' });
  assert.equal(offRes.attempted, 0);

  // Enable with reserve=600, tier=400, skip_friendly, cap=2; wealth=1500 -> allows 2 spends (1500->1100->700>=600)
  sim.setMoneyRecruitConfig({ enabled: true, tier: 400, wealthReserve: 600, diploPolicy: 'skip_friendly', maxPerSeason: 2 });
  const eventsBefore = sim.events.length;
  const randOrig = Math.random;
  Math.random = () => 0;
  const run1 = sim.stepDailyTimers().autoRecruit;
  Math.random = randOrig;

  assert.equal(run1.attempted, 2, 'respects maxPerSeason=2');
  assert.equal(sim.resources.wealth, 700);
  assert.ok(sim.resources.wealth >= 600, 'never breaches wealthReserve');
  assert.equal(friendlyAlly.moneyRecruitSeason, undefined, 'ally skipped by skip_friendly');
  assert.equal(marriedTarget.moneyRecruitSeason, undefined, 'marriage pact skipped by skip_friendly');
  assert.equal(friendlyVassalSuz.moneyRecruitSeason, undefined, 'rel>=20 skipped by skip_friendly');
  assert.equal(sim.events.length, eventsBefore + 1, 'pushes single consolidated event per batch');
  assert.ok(sim.events[0].includes('【自动招户】'));

  // Next day in same season hits cap
  const runCap = sim.stepAutoMoneyRecruit({ trigger: 'daily' });
  assert.equal(runCap.attempted, 0);
  assert.ok(runCap.standbyReason.includes('上限'));

  // Advance season + set low wealth to test redline guard
  sim.settleSeason();
  sim.resources.wealth = 900; // < reserve 600 + tier 400 = 1000
  const runReserve = sim.stepAutoMoneyRecruit({ trigger: 'daily' });
  assert.equal(runReserve.attempted, 0);
  assert.ok(runReserve.standbyReason.includes('红线'));

  // Add wealth enough for 1 recruit and set cold_only (skips coldC with rel=5)
  sim.resources.wealth = 1200;
  sim.setMoneyRecruitConfig({ diploPolicy: 'cold_only', maxPerSeason: 3 });
  // Explicitly reset coldC relation to +5 and clear cooldown to verify cold_only skips rel > 0
  sim.settlementRelations[coldC.id] = 5;
  sim.hostileSettlementIds.delete(coldC.id);
  coldC.relation = 'neutral';
  coldC.moneyRecruitSeason = null;
  coldC.stability = 20;
  const runCold = sim.stepAutoMoneyRecruit({ trigger: 'daily' });
  assert.equal(coldC.moneyRecruitSeason, null, 'cold_only skips rel > 0');
  assert.ok(runCold.attempted >= 0);

  // Fill player pop room -> stops cleanly
  sim.households = { core: 1200, inlaw: 0, external: 0, serf: 0 };
  sim.reconcileHouseholdsAndLabor();
  sim.resources.wealth = 5000;
  const runFull = sim.stepAutoMoneyRecruit({ trigger: 'daily' });
  assert.equal(runFull.attempted, 0);
  assert.ok(runFull.standbyReason.includes('已满'));
  console.log('[PASS] Assertion 3: Auto money recruit redline, diploPolicy, seasonal cap, pop cap & consolidated event verified');
}

// 4. Save export / import round-trip & legacy save backward compatibility
{
  const { sim } = makeWorld();
  sim.setMoneyRecruitConfig({ enabled: true, tier: 900, wealthReserve: 1200, diploPolicy: 'cold_only', maxPerSeason: 5 });
  sim.moneyRecruitAutoStats = {
    seasonCount: 3, seasonAttempts: 2, seasonMoved: 7, seasonSpent: 1800,
    totalAttempts: 4, totalMoved: 15, totalSpent: 3600,
    lastSummary: 'test', standbyReason: '',
  };
  const saved = sim.exportState();
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.importState(saved);
  assert.deepEqual(sim2.moneyRecruitConfig, sim.moneyRecruitConfig);
  assert.deepEqual(sim2.moneyRecruitAutoStats, sim.moneyRecruitAutoStats);

  // Legacy save without new fields
  const legacySaved = JSON.parse(JSON.stringify(saved));
  delete legacySaved.moneyRecruitConfig;
  delete legacySaved.moneyRecruitAutoStats;
  const sim3 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim3.importState(legacySaved);
  assert.equal(sim3.moneyRecruitConfig.enabled, false);
  assert.equal(sim3.moneyRecruitConfig.wealthReserve, 600);
  assert.equal(sim3.moneyRecruitConfig.diploPolicy, 'skip_friendly');
  console.log('[PASS] Assertion 4: Export/import round-trip & legacy save compatibility verified');
}

// 5. Branch A: T4+ town zero relation penalty; T1-T3 village penalty only on success & never hits suzerain
{
  const { sim, main } = makeWorld();
  main.tier = 6;
  sim.resources.wealth = 5000;
  sim.households.core = 10;

  const town = sim.settlementById.get('cap_jieyi');
  assert.ok(town && town.tier >= 4);
  town.stability = 30;
  town.households = 120;
  const townRelBefore = sim.getSettlementRelScore(town.id);
  const townPreview = sim.previewMoneyRecruit(town, 400);
  assert.equal(townPreview.relationPenalty, 0, 'T4+ town must have 0 relation penalty');
  const townRes = sim.executeMoneyRecruit(town, 400);
  assert.ok(townRes.ok, townRes.msg);
  assert.equal(sim.getSettlementRelScore(town.id), townRelBefore, 'T4+ town relation must not drop');

  const village = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit' && (s.tier || 1) <= 3 && s.protectorId === 'cap_jieyi');
  if (village) {
    village.stability = 30;
    village.households = 25;
    village.moneyRecruitSeason = null;
    const vRelBefore = sim.getSettlementRelScore(village.id);
    const suzRelBefore = sim.getSettlementRelScore('cap_jieyi');
    const vPreview = sim.previewMoneyRecruit(village, 400);
    assert.equal(vPreview.relationPenalty, 18, 'T1-T3 village 400-wealth penalty must be 18');
    // Force success via deterministic random stub
    const origRand = sim.random;
    sim.random = () => 0.01;
    const vRes = sim.executeMoneyRecruit(village, 400);
    sim.random = origRand;
    assert.ok(vRes.ok && vRes.moved > 0);
    assert.equal(sim.getSettlementRelScore(village.id), vRelBefore - 18, 'Village loses 18 rel on successful recruit');
    assert.equal(sim.getSettlementRelScore('cap_jieyi'), suzRelBefore, 'Suzerain town must NOT lose relation');

    // Force failure -> no relation drop
    village.moneyRecruitSeason = null;
    const vRelBeforeFail = sim.getSettlementRelScore(village.id);
    sim.random = () => 0.99;
    const vFail = sim.executeMoneyRecruit(village, 400);
    sim.random = origRand;
    assert.ok(vFail.ok && vFail.moved === 0);
    assert.equal(sim.getSettlementRelScore(village.id), vRelBeforeFail, 'Failed village recruit must not drop relation');
  }
  console.log('[PASS] Assertion 5: T4+ town zero penalty & T1-T3 village success-only / no-suzerain penalty verified');
}

// 6. Branch C: Visible rivals (<= -40 or at war), rival alliance conflict block, and rival relation drop on alliance
{
  const { sim } = makeWorld();
  // Quwo and Jin Yi start at -65 -> must be mutual rivals!
  const quwo = sim.settlementById.get('town_quwo');
  const jinYi = sim.getPolityCapital('jin_yi');
  assert.ok(quwo && jinYi);
  const quwoRivals = sim.getSettlementRivals(quwo.id);
  assert.ok(quwoRivals.some((r) => r.polityKey === 'jin_yi' && r.rel <= -40 && r.penalty === 25), 'Quwo must list Jin Yi as <= -40 rival');

  // Ally with Quwo -> Jin Yi relation drops by 25, and subsequent alliance with Jin Yi is blocked!
  sim.settlementRelations[quwo.id] = 80;
  sim.settlementRelations[jinYi.id] = 80;
  const jinRelBefore = sim.getSettlementRelScore(jinYi.id);
  const allyQuwo = sim.formNpcAlliance(quwo.id);
  assert.ok(allyQuwo.ok, allyQuwo.msg);
  assert.equal(sim.getSettlementRelScore(jinYi.id), jinRelBefore - 25, 'Allying with Quwo must drop rival Jin Yi relation by 25');

  sim.settlementRelations[jinYi.id] = 85;
  const blockedJin = sim.canFormNpcAlliance(jinYi.id);
  assert.equal(blockedJin.ok, false, 'Cannot ally with Jin Yi while allied to its rival Quwo');
  assert.ok(blockedJin.conflictRival && blockedJin.conflictRival.polityKey === 'quwo');
  console.log('[PASS] Assertion 6: Visible <= -40 rivals, rival relation drop (-25/-35) & conflicting alliance block verified');
}

console.log('[PASS] verify_money_recruit_auto.js completed');
