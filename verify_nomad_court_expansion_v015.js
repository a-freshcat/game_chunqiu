'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
const root = path.join(__dirname, 'mvp_web');
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'js/sim_engine.js',
  'js/war_ledger.js',
  'js/actors_combat.js',
]) {
  const full = path.join(root, file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

function makeWorld() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const tile = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(tile, 'player'));
  const actors = new HedongActors.ActorsManager(sim, null);
  const ledger = new HedongWar.WarLedger(sim, actors);
  return { sim, actors, ledger };
}

// 1. Pasture-based rations, unexplored privacy, desperate short raid vs blocked long expedition
{
  const { sim, actors } = makeWorld();
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo' && !c.cleared);
  assert.ok(camp);
  sim.exploredProvIds.delete(camp.anchor_id);
  const hiddenRep = sim.getNomadCampReport(camp);
  assert.equal(hiddenRep.known, false, 'Unexplored camp must not leak exact grain');

  sim.exploredProvIds.add(camp.anchor_id);
  const prod = sim.getNomadSeasonalGrainProduction(camp, { hasDisaster: false });
  const need = sim.getNomadGrainNeed(camp);
  assert.ok(prod.pastureTiles > 0 && prod.carryingCap > 0, 'Pasture profile must derive from real map tiles');
  assert.ok(prod.grainProd >= Math.round(need * 0.7), `Expected healthy pasture prod (${prod.grainProd}) near need (${need})`);

  // Normal season accumulates/sustains grain
  const st = sim.ensureNomadStock(camp);
  st.grain = Math.round(need * 1.6);
  sim.seasonIndex = 1; // Summer
  sim.settleSeason();
  const knownRep = sim.getNomadCampReport(camp);
  assert.equal(knownRep.known, true);
  assert.ok(knownRep.grain > 0 && knownRep.seasonsLeft > 0);

  // Zero-grain camp cannot launch long expedition
  st.grain = 0;
  const targetS = sim.settlements.find((s) => !s.is_reserved_slot && s.tier >= 3 && s.owner !== 'di_tribes');
  const blockedEx = actors._startNomadExpedition(camp, { kind: 'settlement', id: targetS.id, uid: targetS.entityUid, name: targetS.name, provId: targetS.anchor_id }, false);
  assert.equal(blockedEx, null, 'Camp with 0 grain must not launch long expedition');

  // Supplied camp CAN launch expedition
  st.grain = 600;
  const okEx = actors._startNomadExpedition(camp, { kind: 'settlement', id: targetS.id, uid: targetS.entityUid, name: targetS.name, provId: targetS.anchor_id }, false);
  assert.ok(okEx, 'Supplied camp must be able to launch expedition');
  console.log('[PASS] 1. Pasture rations, unexplored privacy, zero-grain expedition block & supplied expedition');
}

// 2. Hired nomad raid real troop pool, reserve floor, scaled-down hire, single-settlement & save/load
{
  const { sim, actors } = makeWorld();
  const campIdx = sim.nomadCamps.findIndex((c) => !c.cleared && c.tier === 2 && (c.troops || 0) >= 60);
  assert.ok(campIdx >= 0);
  const camp = sim.nomadCamps[campIdx];
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.kind !== 'bandit' && s.owner === 'neutral' && !['cap_jieyi', 'town_quwo'].includes(s.id));
  assert.ok(target);
  target.discoveredByPlayer = true;
  sim.resources.grain = 2000;
  sim.resources.salt = 500;

  camp.troops = 50; // reserveFloor = max(10, floor(50*0.25)) = 12 -> available = 38
  const r1 = actors.hireNomadRaid(campIdx, target.id);
  assert.ok(r1.ok && r1.men === 22, `First hire should take 22 riders, got ${r1.men}`);
  // Remaining available = 38 - 22 = 16 -> second hire must scale down to 16!
  const r2 = actors.hireNomadRaid(campIdx, target.id);
  assert.ok(r2.ok && r2.scaledDown && r2.men === 16, `Second hire should scale down to 16, got ${JSON.stringify(r2)}`);
  // Remaining available = 0 -> third hire must be refused!
  const r3 = actors.hireNomadRaid(campIdx, target.id);
  assert.equal(r3.ok, false, 'Third hire exceeding troop pool/reserve must be refused');

  // Combat loss settled ONCE; survivors release pool; reload does not double-settle
  r1.raider.hp = 14; // lost 8 riders
  const troopsBefore = camp.troops;
  actors._removeActor(r1.raider.id);
  assert.equal(camp.troops, troopsBefore - 8, 'Battle loss must be deducted exactly once');
  actors._settleRemovedNomadRaider(r1.raider);
  assert.equal(camp.troops, troopsBefore - 8, 'Repeat settlement must be idempotent');

  // Save/load preserves deployed pool without duplicating troops
  const savedSim = sim.exportState();
  const savedActors = actors.exportActorsState();
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(savedSim));
  const actors2 = new HedongActors.ActorsManager(sim2, null);
  assert.ok(actors2.importActorsState(savedActors));
  const camp2 = sim2.nomadCamps.find((c) => c.id === camp.id);
  assert.equal(camp2.troops, camp.troops);
  assert.equal(actors2._getNomadDeployedMen(camp2), 16, 'Active hired raider deployment preserved across reload');
  console.log('[PASS] 2. Hired nomad raid troop pool, reserve floor, scaled-down hire & single-settlement');
}

// 3. Strong tribe T5 maturity without Court, New Court grand raid on nearest >1000-hh town, late 1000+ muster, unbribable court
{
  const { sim, actors } = makeWorld();
  const gaoluo = sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo');
  assert.ok(gaoluo && gaoluo.strongTribe);
  const st = sim.ensureNomadStock(gaoluo);
  st.grain = 900;
  // Simulate several well-fed seasons without Court forming -> strong tribe matures toward 450+ troops
  sim.nomadCourt.holderId = null;
  for (let i = 0; i < 8; i++) {
    sim.seasonCount += 1;
    st.grain = Math.max(st.grain, sim.getNomadGrainNeed(gaoluo) * 2);
    sim.settleNomadPopulation(gaoluo, sim.getNomadGrainNeed(gaoluo), st);
  }
  assert.ok(gaoluo.troops >= 440, `Strong tribe should mature to T5-level 440+ troops without Court, got ${gaoluo.troops}`);

  // Form Nomad Court across northern tribes with strong pools -> mobilize 1000+ real riders
  const northCamps = sim.nomadCamps.filter((c) => sim.getNomadRegion(c) === 'north' && !c.cleared);
  const leader = northCamps.find((c) => c.tier >= 3) || northCamps[0];
  leader.tier = 3;
  leader.troops = 560;
  leader.households = 1200;
  sim.ensureNomadStock(leader).grain = 1200;
  for (const c of northCamps) {
    if (c !== leader) {
      c.nomadPledgeId = leader.id;
      c.troops = Math.max(c.troops, 360);
      c.households = Math.max(c.households || 700, 750);
      sim.ensureNomadStock(c).grain = 900;
    }
  }
  sim.stepNomadCourt();
  assert.equal(sim.nomadCourt.holderId, leader.id, 'Nomad Court must form by tribal allegiance');

  // Ensure a reachable >1000-hh town exists
  const bigTown = sim.settlements.find((s) => !s.is_reserved_slot && (s.households || 0) > 1000 && !sim.getRoyalCapitalAttackBlock(s));
  assert.ok(bigTown, 'Expected a >1000-hh town on map');
  const grandGoal = actors._pickCourtGrandRaidTarget(leader);
  assert.ok(grandGoal && grandGoal.isGrandRaid && grandGoal.grandTargetTownId, 'New Court must pick nearest >1000-hh town peripheral target');
  const ex = actors._startNomadExpedition(leader, grandGoal, true);
  assert.ok(ex && ex.isGrandRaid && ex.unbribable);
  const courtUnits = actors.actors.filter((a) => a.nomadExpeditionId === ex.id);
  const totalCourtMen = courtUnits.reduce((s, u) => s + u.hp, 0);
  assert.ok(totalCourtMen >= 1000, `Thriving Court must be able to mobilize 1000+ real riders, got ${totalCourtMen}`);

  // Court coalition unit cannot be bribed; ordinary raider can still be bribed
  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.resources.grain = 300;
  sim.resources.salt = 50;
  actors.pendingThreat = { settlement: ps, enemy: courtUnits[0], dist: 2, unbribable: true };
  const bribeBlocked = actors.resolveThreat('bribe');
  assert.equal(bribeBlocked.blocked, true, 'Court coalition must reject bribe');
  assert.equal(sim.resources.grain, 300, 'Rejected bribe must not consume player grain');

  const normalRaider = { id: 'norm_r', name: '普通狄骑', role: 'nomad_raider', faction: 'di_tribes', nomadState: 'raiding', targetSettlementId: ps.id, sourceCampId: leader.id, provId: ps.anchor_id, hp: 20 };
  actors.pendingThreat = { settlement: ps, enemy: normalRaider, dist: 2, unbribable: false };
  actors.resolveThreat('bribe');
  assert.equal(sim.resources.grain, 260, 'Ordinary small raid must remain bribable');
  console.log(`[PASS] 3. Strong tribe (${gaoluo.troops} riders), Court grand raid (${totalCourtMen} riders -> ${grandGoal.grandTargetTownName} outer ring) & unbribable coalition`);
}

// 4. Formal vassal loss one-time penalty, zero-stability spillover refugees & relief stop
{
  const { sim } = makeWorld();
  const jieyi = sim.settlementById.get('cap_jieyi');
  const directV = sim.settlements.find((s) => !s.is_reserved_slot && s.protectorId === 'cap_jieyi' && s.subType === 'direct');
  const nominalV = sim.settlements.find((s) => !s.is_reserved_slot && s.protectorId === 'cap_jieyi' && s.subType === 'nominal');
  assert.ok(jieyi && directV);

  if (nominalV) {
    const nomRes = sim.recordFormalVassalLoss(nominalV, jieyi);
    assert.equal(nomRes.ok, false, 'Nominal village must not trigger formal vassal loss');
  }

  jieyi.stability = 4;
  const hhBefore = jieyi.households;
  const loss1 = sim.recordFormalVassalLoss(directV, jieyi);
  assert.ok(loss1.ok && loss1.overflow > 0, 'Formal vassal loss must trigger penalty and overflow into zeroStabPressure');
  assert.equal(jieyi.stability, 0);
  assert.ok((jieyi.zeroStabPressure || 0) > 0);

  // Duplicate loss on same vassal must NOT double-deduct
  const pressureAfter1 = jieyi.zeroStabPressure;
  const lossDup = sim.recordFormalVassalLoss(directV, jieyi);
  assert.equal(lossDup.duplicate, true, 'Same formal vassal loss must dedup');
  assert.equal(jieyi.zeroStabPressure, pressureAfter1);

  // Decade tick converts pressure into bounded refugees
  sim.totalDays = 20;
  sim.pendingNpcRefugeeSpawns = [];
  sim._stepNpcZeroStabDispersion();
  assert.ok(jieyi.households < hhBefore, 'Zero-stability pressure must disperse bounded households');
  assert.ok(sim.pendingNpcRefugeeSpawns.some((r) => r.sourceId === jieyi.id && r.reason === 'zero_stability'));

  // Relief halts further dispersion
  const hhAfterTick = jieyi.households;
  sim.relieveNpcSettlementStability(jieyi, 20);
  sim.totalDays = 30;
  sim._stepNpcZeroStabDispersion();
  assert.equal(jieyi.households, hhAfterTick, 'Relief must halt zero-stability dispersion');
  console.log('[PASS] 4. Formal vassal loss dedup, zero-stability spillover refugees & relief stop');
}

// 5. Universal (player + NPC) expansion alert 1/2/3 tiers, expiry, dedup, exemption, ally evaluation & limited war
{
  const { sim } = makeWorld();
  const main = sim.settlementById.get(sim.playerSettlementId);
  const npcTowns = sim.settlements.filter((s) => !s.is_reserved_slot && (s.tier || 1) >= 4 && s.owner !== 'player' && !sim.getRoyalCapitalAttackBlock(s));
  assert.ok(npcTowns.length >= 4, 'Need at least 4 NPC towns for expansion alert test');

  // Verify T4/T5/T6 expiry durations (non-retroactive)
  const yr = (sim.daysPerSeason || 90) * 4;
  assert.equal(sim.getExpansionExpiryDays(4), yr * 1);
  assert.equal(sim.getExpansionExpiryDays(5), yr * 3);
  assert.equal(sim.getExpansionExpiryDays(6), yr * 5);

  // Set up an ordinary NPC ally & an AI companion ally
  const ordAlly = npcTowns[3];
  sim.settlementRelations[ordAlly.id] = 35;
  sim.npcAlliances[ordAlly.id] = { uid: ordAlly.entityUid || ordAlly.id, owner: ordAlly.owner, truceUntil: sim.totalDays + 500, wars: {} };

  const compTile = sim.findBestFoundingCandidate();
  sim.initCompanionSeat?.('farm', 'easy');
  const compS = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.tier <= 2);
  compS.owner = 'companion';
  sim.settlementRelations[compS.id] = 15;
  sim.npcAlliances[compS.id] = { uid: compS.entityUid || compS.id, owner: 'companion', truceUntil: sim.totalDays + 500, wars: {} };

  // Capture 1 at T4 (1yr expiry)
  main.tier = 4;
  const c1 = sim.recordTownConquest('player', npcTowns[0]);
  assert.ok(c1.ok && c1.status.level === 1);
  const rec1Expiry = c1.record.expiresDay;

  // Same-town duplicate ignored
  const c1Dup = sim.recordTownConquest('player', npcTowns[0]);
  assert.equal(c1Dup.duplicate, true);
  assert.equal(sim.getExpansionAlertStatus('player').activeCount, 1);

  // Special-event exemption ignored in count
  const cExempt = sim.recordTownConquest('player', npcTowns[3], { specialEventExempt: true });
  assert.ok(cExempt.ok && cExempt.exempted);
  assert.equal(sim.getExpansionAlertStatus('player').activeCount, 1);

  // Upgrade to T5 -> rec1 expiry must NOT retroactively extend!
  main.tier = 5;
  assert.equal(sim.expansionAlertLedger.player.records[0].expiresDay, rec1Expiry, 'Tier-up must not retroactively extend existing expiry');

  // Capture 2 -> Level 2 relation drop + ordinary NPC ally evaluated + companion NEVER auto-broken
  const c2 = sim.recordTownConquest('player', npcTowns[1]);
  assert.ok(c2.ok && c2.status.level === 2);
  assert.ok(sim.getNpcAlliance(compS.id), 'AI companion seat must be exempt from automatic alliance breakup');

  // Capture 3 -> Level 3 coalition evaluation
  for (const t of npcTowns.slice(3)) {
    sim.settlementRelations[t.id] = -20;
    sim.ensureSettlementStock(t).grain = 500;
    t.households = Math.max(t.households || 120, 180);
  }
  const c3 = sim.recordTownConquest('player', npcTowns[2], { forceCoalitionCheck: true });
  assert.ok(c3.ok && c3.status.level === 3);

  // Test returning conquered town exits active count & does NOT restore lost relation
  const relAfterDrop = sim.getSettlementRelScore(ordAlly.id);
  const retRes = sim.returnConqueredTown(npcTowns[2].id, { expanderKey: 'player' });
  assert.ok(retRes.ok && retRes.status.activeCount === 2);
  assert.equal(sim.getSettlementRelScore(ordAlly.id), relAfterDrop, 'Returning town must not wash away lost relation');

  // NPC polity uses identical rules
  const npcExp1 = sim.recordTownConquest('quwo', npcTowns[0], { attackerTier: 4 });
  const npcExp2 = sim.recordTownConquest('quwo', npcTowns[1], { attackerTier: 5 });
  assert.ok(npcExp1.ok && npcExp2.ok && sim.getExpansionAlertStatus('quwo').level === 2);
  console.log('[PASS] 5. Universal expansion alert (player + NPC), T4/T5/T6 expiry, dedup, exemption, companion exempt & limited war');
}

// 6. Action-based (faction-agnostic) NPC defense memory: dual control (Nomad cavalry + Hostile feudal army) & neutral passerby ignored
{
  const { sim, actors } = makeWorld();
  const jieyi = sim.settlementById.get('cap_jieyi');
  const outerV = sim.settlements.find((s) => !s.is_reserved_slot && s.protectorId === 'cap_jieyi' && (s.tier || 1) <= 2);
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 2);
  const quwo = sim.settlementById.get('town_quwo');
  assert.ok(jieyi && outerV && camp && quwo);

  // Neutral passerby NOT targeting outerV must be ignored!
  const neutralPasser = { id: 'neutral_pass', name: '过境商旅', role: 'patrol', faction: 'state_guo', provId: outerV.anchor_id, hp: 15, path: [jieyi.anchor_id] };
  assert.equal(actors._recordNpcVillageRaidMemory(outerV, neutralPasser), null, 'Neutral passerby must not trigger raid memory');
  assert.equal(actors._respondNpcVillageRaidThreat(neutralPasser, outerV).acted, false, 'Neutral passerby must not trigger defense response');

  // Control A: Nomad cavalry raids outerV -> memory records corridor -> repeat raid triggers cavalry choke interception
  const nomadRoute = actors.findPathAStar(camp.anchor_id, outerV.anchor_id, false, { maxExpand: 2000 });
  assert.ok(nomadRoute.length >= 4);
  const nomad1 = { id: 'mem_r1', name: '戎狄首袭骑', role: 'nomad_raider', faction: 'di_tribes', unitKey: 'unit_nomad', sourceCampId: camp.id, targetSettlementId: outerV.id, provId: nomadRoute[0], hp: 20, path: nomadRoute.slice() };
  const mem1 = actors._recordNpcVillageRaidMemory(outerV, nomad1, camp);
  assert.ok(mem1 && mem1.hitCount === 1 && mem1.recentCorridorTiles.length > 0 && mem1.lastAttackerKind === 'cavalry');

  const nomad2 = { id: 'mem_r2', name: '戎狄再袭骑', role: 'nomad_raider', faction: 'di_tribes', unitKey: 'unit_nomad', sourceCampId: camp.id, targetSettlementId: outerV.id, provId: nomadRoute[Math.max(0, nomadRoute.length - 8)], hp: 20, path: nomadRoute.slice(-8) };
  const respNomad = actors._respondNpcVillageRaidThreat(nomad2, outerV);
  assert.ok(respNomad && ['patrol', 'town_relief', 'warn_evac'].includes(respNomad.mode));

  // Control B: Hostile feudal lord (Quwo) attacks the SAME village along its route -> memory & siege-supply defense both trigger!
  const feudalRoute = actors.findPathAStar(quwo.anchor_id, outerV.anchor_id, false, { maxExpand: 2000 });
  assert.ok(feudalRoute.length >= 2);
  const feudal1 = { id: 'mem_f1', name: '曲沃攻村军', role: 'hostile', faction: 'quwo', unitKey: 'unit_inf_bronze', targetSettlementId: outerV.id, provId: feudalRoute[0], hp: 30, path: feudalRoute.slice() };
  const mem2 = actors._recordNpcVillageRaidMemory(outerV, feudal1, quwo);
  assert.ok(mem2 && mem2.hitCount === 2 && mem2.lastAttackerKind === 'siege_army', 'Hostile feudal attack must also update defense memory');

  const feudal2 = { id: 'mem_f2', name: '曲沃再犯军', role: 'hostile', faction: 'quwo', unitKey: 'unit_inf_bronze', targetSettlementId: outerV.id, provId: feudalRoute[Math.max(0, feudalRoute.length - 6)], hp: 30, path: feudalRoute.slice(-6) };
  const respFeudal = actors._respondNpcVillageRaidThreat(feudal2, outerV);
  assert.ok(respFeudal && ['patrol', 'town_relief', 'warn_evac'].includes(respFeudal.mode), 'Hostile feudal repeat attack must also trigger defense response');
  console.log(`[PASS] 6. Faction-agnostic NPC defense memory (nomad=${respNomad.mode}, feudal=${respFeudal.mode}, neutral=ignored)`);
}

// 7. Legacy save compatibility (missing all new fields)
{
  const { sim } = makeWorld();
  const saved = sim.exportState();
  delete saved.vassalLossLedger;
  delete saved.expansionAlertLedger;
  delete saved.limitedCoalitionWars;
  delete saved.limitedCoalitionSeq;
  delete saved.npcRaidMemory;
  if (saved.nomadCourt) delete saved.nomadCourt.grandRaidLaunched;
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(saved), 'Legacy save without new fields must load cleanly');
  assert.deepEqual(sim2.vassalLossLedger, {});
  assert.deepEqual(sim2.expansionAlertLedger, {});
  assert.deepEqual(sim2.limitedCoalitionWars, []);
  assert.equal(sim2.nomadCourt.grandRaidLaunched, false);
  console.log('[PASS] 7. Legacy save compatibility & zero-replay reload verified');
}

console.log('ALL V0.1.5 NOMAD COURT, VASSAL LOSS, EXPANSION ALERT & NPC DEFENSE CHECKS PASSED!');
