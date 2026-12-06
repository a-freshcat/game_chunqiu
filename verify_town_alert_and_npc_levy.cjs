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
  let ps = sim.foundSettlement(4545, 'player') || sim.settlementById.get(sim.playerSettlementId);
  if (!ps) {
    const fallback = [...sim.provById.values()].find((p) => p && p.passable && !p.isFloodedNow && !p.settlement_id);
    ps = sim.foundSettlement(fallback.id, 'player');
  }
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

function makeArmed(id, faction, provId, hp, opts = {}) {
  return {
    id,
    name: opts.name || id,
    faction,
    role: opts.role || (faction === 'player' ? 'player_army' : 'historical_army'),
    sourceSettlementId: opts.sourceSettlementId || (faction === 'player' ? 'player_main' : null),
    unitKey: opts.unitKey || 'unit_inf_bronze',
    spriteType: opts.unitKey || 'unit_inf_bronze',
    provId,
    hp,
    maxHp: hp,
    archerCount: opts.archerCount ?? 0,
    morale: opts.morale ?? 80,
    maxMorale: opts.morale ?? 80,
    chariot: false,
    ambush: Boolean(opts.ambush),
    ambushDaysLeft: opts.ambush ? 10 : 0,
    path: opts.path || [],
    stepProgress: 0,
    facing: 1,
    ...opts.extra,
  };
}

// =========================================================================
// Check 1: Tier Thresholds (T4=3/30, T5=4/50, T6=5/50, T7=5/50), Split Sum,
//          Undetected, Passing-By, Scout/Caravan, Dedup & No Auto-War/Draft
// =========================================================================
{
  const tierCases = [
    { id: 'town_huo', tier: 4, radius: 3, minMen: 30 },
    { id: 'cap_jieyi', tier: 5, radius: 4, minMen: 50 },
    { id: 'cap_yi', tier: 6, radius: 5, minMen: 50 },
    { id: 'cap_luoyi', tier: 7, radius: 5, minMen: 50 },
  ];

  for (const tc of tierCases) {
    // Below threshold at max radius -> NO alert
    {
      const { sim, actors } = createWorld(100 + tc.tier);
      const town = sim.settlementById.get(tc.id);
      assert.equal(town.tier, tc.tier, `${tc.id} must be T${tc.tier}`);
      const rule = actors.getTownProximityAlertRule(town);
      assert.equal(rule.radius, tc.radius);
      assert.equal(rule.minMen, tc.minMen);
      const tileAtR = findTileAtDist(sim, town.anchor_id, tc.radius);
      assert.ok(tileAtR, `Tile at dist ${tc.radius} from ${tc.id} must exist`);
      actors.actors.push(makeArmed('u_below', 'player', tileAtR, tc.minMen - 1));
      actors._stepTownProximityAlerts();
      assert.equal(actors.townProximityAlerts[tc.id], undefined, `T${tc.tier} at dist ${tc.radius} with ${tc.minMen - 1} men must NOT alert`);
    }

    // Exact threshold at max radius -> ALERT!
    {
      const { sim, actors } = createWorld(200 + tc.tier);
      const town = sim.settlementById.get(tc.id);
      const tileAtR = findTileAtDist(sim, town.anchor_id, tc.radius);
      actors.actors.push(makeArmed('u_exact', 'player', tileAtR, tc.minMen));
      actors._stepTownProximityAlerts();
      const alert = actors.townProximityAlerts[tc.id];
      assert.ok(alert && alert.active, `T${tc.tier} at dist ${tc.radius} with ${tc.minMen} men MUST alert`);
      assert.equal(alert.detectedMen, tc.minMen);
      assert.equal(alert.nearestDist, tc.radius);
      // Must NOT auto-declare war or trigger capital emergency/draft
      assert.equal(actors.capitalEmergencies[tc.id], undefined, 'Proximity alert alone must NOT trigger capital emergency/draft');
      assert.equal(actors.combats.length, 0, 'Proximity alert alone must NOT auto-start combat');
    }

    // Outside radius (radius + 1) even with huge army -> NO alert
    {
      const { sim, actors } = createWorld(300 + tc.tier);
      const town = sim.settlementById.get(tc.id);
      const tileOut = findTileAtDist(sim, town.anchor_id, tc.radius + 1);
      assert.ok(tileOut);
      actors.actors.push(makeArmed('u_out', 'player', tileOut, 120));
      actors._stepTownProximityAlerts();
      assert.equal(actors.townProximityAlerts[tc.id], undefined, `T${tc.tier} at dist ${tc.radius + 1} must NOT alert`);
    }
  }

  // Split-squad sum on T4: 15 + 15 = 30 triggers; 14 + 15 = 29 does not!
  {
    const { sim, actors } = createWorld(401);
    const huo = sim.settlementById.get('town_huo');
    const tile3 = findTileAtDist(sim, huo.anchor_id, 3);
    const s1 = makeArmed('split_1', 'player', tile3, 14);
    const s2 = makeArmed('split_2', 'player', tile3, 15);
    actors.actors.push(s1, s2);
    actors._stepTownProximityAlerts();
    assert.equal(actors.townProximityAlerts[huo.id], undefined, '14+15=29 must NOT trigger T4');
    s1.hp = 15;
    actors._stepTownProximityAlerts();
    assert.ok(actors.townProximityAlerts[huo.id]?.active, '15+15=30 MUST trigger T4 (cannot bypass via split squads)');
    assert.equal(actors.townProximityAlerts[huo.id].detectedMen, 30);
  }

  // Undetected (ambush), passing-by, scout, caravan, allied -> NO alert; same-wave no spam
  {
    const { sim, actors } = createWorld(402);
    const jieyi = sim.settlementById.get('cap_jieyi');
    jieyi.discoveredByPlayer = true;
    const tile3 = findTileAtDist(sim, jieyi.anchor_id, 3);
    const tileFar = findTileAtDist(sim, jieyi.anchor_id, 8);
    // Keep jieyi patrols away so they don't spot ambush at dist 1
    for (const p of actors.actors) {
      if (p.sourceSettlementId === jieyi.id && p.role === 'patrol') {
        p.provId = tileFar;
        p.path = [];
      }
    }
    // 1) Ambush concealed unit (80 men at dist 3) -> undetected -> NO alert
    const hidden = makeArmed('u_hidden', 'player', tile3, 80, { ambush: true });
    actors.actors.push(hidden);
    actors._stepTownProximityAlerts();
    assert.equal(actors.townProximityAlerts[jieyi.id], undefined, 'Concealed/ambushing undetected force must NOT trigger alert');
    actors._removeActor(hidden.id);

    // 2) Passing-by unit (80 men at dist 3 whose path goes to tileFar dist 8) -> NO alert
    const passer = makeArmed('u_pass', 'player', tile3, 80, { path: [tileFar] });
    actors.actors.push(passer);
    actors._stepTownProximityAlerts();
    assert.equal(actors.townProximityAlerts[jieyi.id], undefined, 'Passing-by unit heading outside alert radius must NOT trigger alert');
    actors._removeActor(passer.id);

    // 3) Scout & Caravan -> NO alert
    actors.actors.push(
      makeArmed('u_scout', 'player', tile3, 60, { role: 'player_scout' }),
      makeArmed('u_caravan', 'player', tile3, 60, { role: 'player_caravan' }),
    );
    actors._stepTownProximityAlerts();
    assert.equal(actors.townProximityAlerts[jieyi.id], undefined, 'Scouts and caravans must NOT trigger alert');

    // 4) Same-wave dedup + silent update (no repeated popups/events)
    const staging = makeArmed('u_stage', 'player', tile3, 60);
    actors.actors.push(staging);
    const countAlertEvents = () => (sim.events || []).filter((e) => String(e.text || e).includes('【城镇预警】')).length;
    const beforeEv = countAlertEvents();
    actors._stepTownProximityAlerts();
    assert.equal(countAlertEvents(), beforeEv + 1, 'First wave triggers exactly 1 alert event');
    const tile2 = findTileAtDist(sim, jieyi.anchor_id, 2);
    staging.hp = 85;
    staging.provId = tile2;
    sim.totalDays += 1;
    actors._stepTownProximityAlerts();
    sim.totalDays += 1;
    actors._stepTownProximityAlerts();
    assert.equal(countAlertEvents(), beforeEv + 1, 'Same wave must NOT spam repeated alerts');
    assert.equal(actors.townProximityAlerts[jieyi.id].detectedMen, 85, 'Same wave updates strength silently');
    assert.equal(actors.townProximityAlerts[jieyi.id].nearestDist, 2, 'Same wave updates distance silently');
  }

  console.log('[PASS] Check 1: T4(3/30), T5(4/50), T6-T7(5/50) thresholds, split sum, undetected, pass-through & wave dedup verified');
}

// =========================================================================
// Check 2: Re-run 90-man attack on Jieyi — declare war ONLY at 1 tile away
// =========================================================================
{
  const { sim, actors, ps } = createWorld(145065);
  const jieyi = sim.settlementById.get('cap_jieyi');
  jieyi.discoveredByPlayer = true;
  ps.tier = 3;
  sim.households.core = 300;
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 6000;

  // Move Jieyi patrols out to 3-4 tiles on patrol (realistic active patrolling)
  const patTile = findTileAtDist(sim, jieyi.anchor_id, 4);
  const jieyiPatrols = actors.actors.filter((a) => a.sourceSettlementId === jieyi.id && a.role === 'patrol');
  for (const p of jieyiPatrols) {
    p.provId = patTile;
    p.path = [];
  }

  const atk = actors.mobilizeMilitia(ps.anchor_id, 90, false, { sourceSettlementId: 'player_main' });
  atk.unitKey = 'unit_inf_bronze';
  atk.archerCount = 18;
  atk.morale = 80;
  atk.maxMorale = 80;

  // March toward a tile 1 hop away from Jieyi WITHOUT declaring war!
  const fullPath = actors.findPathAStar(ps.anchor_id, jieyi.anchor_id, false);
  assert.ok(fullPath.length >= 2);
  const stagingTile = fullPath[fullPath.length - 2];
  atk.path = fullPath.slice(0, -1); // stop 1 tile away!

  let preWarAlertDay = null;
  let preWarAlertDist = null;
  let patrolArrivedDays = {};
  let declareDay = null;
  let onSiteLevied = 0;
  let emergPlanned = 0;
  let panelOnDeclare = null;
  let siegeStartDay = null;
  let openingDefHp = 0;
  let trackedCb = null;
  let outcome = 'ongoing';

  for (let d = 1; d <= 60; d++) {
    advanceDay(sim, actors);
    for (const p of jieyiPatrols) {
      if (p.provId === jieyi.anchor_id && patrolArrivedDays[p.id] == null) {
        patrolArrivedDays[p.id] = sim.totalDays;
      }
    }
    const prox = actors.townProximityAlerts[jieyi.id];
    if (prox?.active && preWarAlertDay === null && declareDay === null) {
      preWarAlertDay = prox.firstAlertDay;
      preWarAlertDist = prox.nearestDist;
      // Before war is declared, NO capital emergency or on-site draft yet!
      assert.equal(actors.capitalEmergencies[jieyi.id], undefined, 'Before war declaration, Jieyi must NOT run emergency draft yet');
    }

    // Once 90-man army arrives 1 tile from Jieyi -> declare formal war!
    if (declareDay === null && atk.provId === stagingTile) {
      declareDay = sim.totalDays;
      actors.selectedActorId = atk.id;
      const res = actors.attackVillage(jieyi.id, { mode: 'formal' });
      assert.equal(res.ok, true, res.msg);
      const em = actors.capitalEmergencies[jieyi.id];
      assert.ok(em, 'Formal war declaration at 1 tile away MUST trigger on-site levy + emergency immediately');
      onSiteLevied = em.onSiteLevyMen;
      emergPlanned = em.emergencyBatchPlanned;
      assert.ok(onSiteLevied > 0, `Jieyi must levy on-site troops on declaration day, got ${onSiteLevied}`);
      assert.ok(emergPlanned > 0, `Remaining manpower must enter phased emergency batches, got ${emergPlanned}`);
      panelOnDeclare = actors.getSettlementGarrisonDisplayInfo(jieyi);
      assert.equal(panelOnDeclare.onSiteLevyHp, onSiteLevied, 'Panel must show onSiteLevyHp separately');
      assert.equal(panelOnDeclare.musteringHp + panelOnDeclare.musteredEmergencyHp, emergPlanned, 'Panel musteringHp + musteredEmergencyHp must equal planned emergency total');
      assert.ok(em.startedDay < declareDay, `Pre-war readiness must have started before 1-tile declaration (start=D${em.startedDay} < declare=D${declareDay})`);
      assert.equal(panelOnDeclare.totalHp, panelOnDeclare.standingHp + panelOnDeclare.onSiteLevyHp + panelOnDeclare.musteredEmergencyHp,
        'Panel totalHp must ONLY include physically in-city defenders (never musteringHp or enRouteReliefHp)');
    }

    const cb = actors.combats.find((c) => c.targetSettlement?.id === jieyi.id);
    if (cb) {
      if (!trackedCb) {
        trackedCb = cb;
        siegeStartDay = sim.totalDays;
        openingDefHp = cb.enemy.hp;
      }
    }
    if (jieyi.owner === 'player') { outcome = 'player_win'; break; }
    if (siegeStartDay !== null && !cb) {
      const alive = actors.actors.find((a) => a.id === atk.id && a.hp > 0);
      outcome = alive ? 'attacker_repelled' : 'attacker_wiped';
      break;
    }
  }

  assert.ok(preWarAlertDay !== null && preWarAlertDay < declareDay, 'Pre-war proximity alert MUST fire before 1-tile declaration');
  assert.ok(siegeStartDay !== null, '90-man army must engage Jieyi');
  const patTimes = Object.values(patrolArrivedDays).map((day) => `D${day}`).join(',') || '未抵';
  console.log(`[REPORT] 90人离城1格才宣战攻解邑 | 宣战前预警=D${preWarAlertDay}(距${preWarAlertDist}格) | 巡卫抵城=${patTimes} | 宣战日=D${declareDay} 当天现场征=${onSiteLevied}人 / 剩余紧急集结中=${emergPlanned}人 | 宣战面板=${panelOnDeclare.detailText} | 开战日=D${siegeStartDay} 开战守军=${openingDefHp}人 | 结果=${outcome} | 战损: 攻${trackedCb?.totalPlayerKIA ?? '?'}/守${trackedCb?.totalEnemyKIA ?? '?'}`);
}

// =========================================================================
// Check 3: Far Declaration (from home 4545) vs Late Discovery (on siege Day 1)
// =========================================================================
{
  // 3a. Far declaration from home (4545) gives defender more prep time
  const { sim: simFar, actors: actorsFar, ps: psFar } = createWorld(145065);
  const jieyiFar = simFar.settlementById.get('cap_jieyi');
  psFar.tier = 3;
  simFar.households.core = 300;
  simFar.reconcileHouseholdsAndLabor();
  simFar.resources.grain = 6000;
  const atkFar = actorsFar.mobilizeMilitia(psFar.anchor_id, 90, false, { sourceSettlementId: 'player_main' });
  atkFar.unitKey = 'unit_inf_bronze';
  atkFar.archerCount = 18;
  atkFar.morale = 80;
  atkFar.maxMorale = 80;
  actorsFar.selectedActorId = atkFar.id;
  assert.equal(actorsFar.attackVillage(jieyiFar.id, { mode: 'formal' }).ok, true);
  let farWarnDay = null;
  let farSiegeDay = null;
  let farOpeningHp = 0;
  let farMusteredBySiege = 0;
  let farCb = null;
  for (let d = 1; d <= 40; d++) {
    advanceDay(simFar, actorsFar);
    const em = actorsFar.capitalEmergencies[jieyiFar.id];
    if (em && farWarnDay === null) farWarnDay = em.startedDay;
    const cb = actorsFar.combats.find((c) => c.targetSettlement?.id === jieyiFar.id);
    if (cb && farSiegeDay === null) {
      farSiegeDay = simFar.totalDays;
      farOpeningHp = cb.enemy.hp;
      farMusteredBySiege = em ? em.musteredTotal : 0;
      farCb = cb;
      break;
    }
  }
  assert.ok(farWarnDay !== null && farSiegeDay !== null && (farSiegeDay - farWarnDay) >= 4, 'Far declaration must give >= 4 prep days');
  console.log(`[REPORT] 远宣(90人从4545宣战解邑) | 预警动员=D${farWarnDay} | 开战=D${farSiegeDay} (备战${farSiegeDay - farWarnDay}日) | 开战已到位动员=${farMusteredBySiege}人 | 开战守军=${farOpeningHp}人`);

  // 3b. Late discovery (discovered ONLY on siege opening day at anchor_id, patrols 6 tiles away!)
  const { sim: simLate, actors: actorsLate } = createWorld(145065);
  const jieyiLate = simLate.settlementById.get('cap_jieyi');
  const farTile6 = findTileAtDist(simLate, jieyiLate.anchor_id, 6);
  for (const p of actorsLate.actors) {
    if (p.sourceSettlementId === jieyiLate.id && p.role === 'patrol') {
      p.provId = farTile6;
      p.path = [];
    }
  }
  const standingBefore = actorsLate._getSiegeGarrisonSpec(jieyiLate).expectedHp; // 50 watch + 58 gate = 108 (patrols at dist 6 excluded!)
  assert.equal(standingBefore, 50 + Math.round(jieyiLate.gateGarrisonHp || 0), 'Distant patrols must NOT be counted as in-city standing');
  const atkLate = makeArmed('atk_late_90', 'player', jieyiLate.anchor_id, 90, { archerCount: 18, morale: 80 });
  actorsLate.actors.push(atkLate);
  assert.equal(actorsLate._beginVillageSiege(atkLate, jieyiLate), true);
  const emLate = actorsLate.capitalEmergencies[jieyiLate.id];
  const cbLate = actorsLate.getCombatAtProv(jieyiLate.anchor_id);
  assert.ok(emLate && emLate.onSiteLevyMen > 0, 'Late-discovered siege must settle on-site ordinary levy BEFORE generating opening garrison');
  assert.ok(emLate.emergencyBatchPlanned > 0, 'Remaining pool must be scheduled into pending batches');
  assert.equal(cbLate.enemy.hp, standingBefore + emLate.onSiteLevyMen,
    `Late discovery opening defenders (${cbLate.enemy.hp}) must equal standing (${standingBefore}) + on-site (${emLate.onSiteLevyMen}), excluding pending batches (${emLate.emergencyBatchPlanned}) & en-route patrols`);
  // Verify patrols did NOT teleport onto anchor_id
  for (const p of actorsLate.actors) {
    if (p.sourceSettlementId === jieyiLate.id && p.role === 'patrol') {
      assert.notEqual(p.provId, jieyiLate.anchor_id, 'Distant patrols must march, NEVER teleport to siege');
    }
  }
  console.log(`[REPORT] 晚发现(90人贴城开战当天才发觉) | 城内常备=${standingBefore} | 当天现场征=${emLate.onSiteLevyMen} | 开战实际守军=${cbLate.enemy.hp} | 集结中=${emLate.emergencyBatchPlanned}(未计入) | 在途巡卫未瞬移`);
}

// =========================================================================
// Check 4: Boundaries — Grain Shortage, Exhausted Pool, 180d Draft Cooldown,
//          Split Waves, Save/Load, City Fall Cutoff, and NPC-vs-NPC
// =========================================================================
{
  // 4a. Grain shortage -> 0 on-site, 0 emergency, 0 grain deducted
  {
    const { sim, actors, ps } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    sim.ensureSettlementStock(jieyi).grain = 50;
    const atk = makeArmed('atk_g', 'player', ps.anchor_id, 100, { extra: { targetAttackSettlementId: jieyi.id } });
    actors.actors.push(atk);
    actors._triggerCapitalEmergencyMobilization(jieyi, atk, [atk], { detected: true, source: 'scout' }, 100, 10);
    const em = actors.capitalEmergencies[jieyi.id];
    assert.equal(em.onSiteLevyMen, 0);
    assert.equal(em.emergencyBatchPlanned, 0);
    assert.equal(sim.ensureSettlementStock(jieyi).grain, 50);
  }

  // 4b. Exhausted manpower pool -> 0 on-site, 0 emergency
  {
    const { sim, actors, ps } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const remCap = Math.max(0, sim.getSettlementMaxArmyCap(jieyi) - Math.ceil(actors.getDeployedMenForSettlement(jieyi.id)));
    actors.actors.push(makeArmed('jieyi_out_all', 'jieyi', ps.anchor_id, remCap + 20, { role: 'historical_army', sourceSettlementId: jieyi.id }));
    const atk = makeArmed('atk_m', 'player', ps.anchor_id, 100, { extra: { targetAttackSettlementId: jieyi.id } });
    actors.actors.push(atk);
    actors._triggerCapitalEmergencyMobilization(jieyi, atk, [atk], { detected: true, source: 'scout' }, 100, 10);
    const em = actors.capitalEmergencies[jieyi.id];
    assert.equal(em.onSiteLevyMen, 0);
    assert.equal(em.emergencyBatchPlanned, 0);
  }

  // 4c. Ordinary 180d draft cooldown -> 0 instant on-site levy, emergency STILL plans phased batches (no bypass instant!)
  {
    const { sim, actors } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    sim.recordSettlementDraftSuccess(jieyi.id);
    assert.equal(sim.getSettlementDraftCooldown(jieyi.id).onCooldown, true);
    const grainBefore = sim.ensureSettlementStock(jieyi).grain;
    const atk = makeArmed('atk_cd', 'player', jieyi.anchor_id, 100);
    actors.actors.push(atk);
    const standingBefore = actors._getSiegeGarrisonSpec(jieyi).expectedHp;
    assert.equal(actors._beginVillageSiege(atk, jieyi), true);
    const em = actors.capitalEmergencies[jieyi.id];
    const cb = actors.getCombatAtProv(jieyi.anchor_id);
    assert.equal(em.onSiteLevyMen, 0, 'Ordinary cooldown MUST block on-site instant levy');
    assert.equal(em.onSiteLevyReason, 'cooldown');
    assert.ok(em.emergencyBatchPlanned > 0, 'Emergency mobilization still schedules phased batches when ordinary draft is on cooldown');
    assert.equal(cb.enemy.hp, standingBefore, 'Zero instant troops spawned when ordinary draft is on cooldown');
    assert.equal(sim.ensureSettlementStock(jieyi).grain, grainBefore, 'Zero upfront grain deducted while batches are pending');
  }

  // 4d. Split enemy waves + Save/Load + City fall cutoff -> zero duplicate levy/grain
  {
    const { sim, actors, ps } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const t2 = findTileAtDist(sim, jieyi.anchor_id, 2);
    const w1 = makeArmed('wave1', 'player', t2, 60, { extra: { targetAttackSettlementId: jieyi.id } });
    const w2 = makeArmed('wave2', 'player', ps.anchor_id, 70, { extra: { targetAttackSettlementId: jieyi.id } });
    actors.actors.push(w1, w2);
    actors._stepTownProximityAlerts();
    assert.ok(actors.townProximityAlerts[jieyi.id]?.active);
    actors._triggerCapitalEmergencyMobilization(jieyi, w1, [w1], { detected: true, source: 'target_watch' }, 60, 2);
    const grainAfterFirst = sim.ensureSettlementStock(jieyi).grain;
    const onSiteFirst = actors.capitalEmergencies[jieyi.id].onSiteLevyMen;
    const plannedFirst = actors.capitalEmergencies[jieyi.id].plannedMusterTotal;

    // Second wave arrives -> MUST NOT re-trigger on-site levy or deduct grain again
    const res2 = actors._triggerCapitalEmergencyMobilization(jieyi, w2, [w2], { detected: true, source: 'scout' }, 70, 5);
    assert.equal(res2.mode, 'capital_emergency_existing');
    assert.equal(sim.ensureSettlementStock(jieyi).grain, grainAfterFirst, 'Second wave must NOT double-deduct grain');
    assert.equal(actors.capitalEmergencies[jieyi.id].onSiteLevyMen, onSiteFirst);
    assert.equal(actors.capitalEmergencies[jieyi.id].plannedMusterTotal, plannedFirst);

    // Save & load preserves both townProximityAlerts and capitalEmergencies with zero re-trigger
    const saved = actors.exportActorsState();
    const actors2 = new window.HedongActors.ActorsManager(sim, null);
    assert.equal(actors2.importActorsState(saved), true);
    assert.equal(actors2.townProximityAlerts[jieyi.id]?.active, true);
    assert.equal(actors2.capitalEmergencies[jieyi.id]?.onSiteLevyAttempted, true);
    const res3 = actors2._triggerCapitalEmergencyMobilization(jieyi, w2, [w2], { detected: true, source: 'scout' }, 70, 5);
    assert.equal(res3.mode, 'capital_emergency_existing');
    assert.equal(sim.ensureSettlementStock(jieyi).grain, grainAfterFirst, 'Reload must NOT double-deduct grain');

    // City fall immediately cancels pending batches and stops mobilization
    jieyi.owner = 'player';
    actors2._stepCapitalEmergencies();
    assert.equal(actors2.capitalEmergencies[jieyi.id], undefined, 'City fall must terminate original mobilization');
  }

  // 4e. NPC vs NPC (Jieyi attacking Quwo) uses identical proximity alert + on-site levy + remaining phased batches
  {
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    jieyi.households = 3000;
    sim.ensureSettlementStock(jieyi).grain = 9000;
    sim.ensureSettlementStock(jieyi).wealth = 6000;
    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [quwo.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 220, minMen: 80, name: '解邑征曲沃军' }),
    });
    assert.ok(war && war.status === 'active');
    let quwoEm = null;
    for (let d = 1; d <= 50; d++) {
      advanceDay(sim, actors);
      if (actors.capitalEmergencies[quwo.id]) {
        quwoEm = actors.capitalEmergencies[quwo.id];
        break;
      }
    }
    assert.ok(quwoEm, 'NPC-vs-NPC war must trigger Quwo capital on-site levy & emergency');
    assert.ok(quwoEm.onSiteLevyMen > 0, `Quwo NPC-vs-NPC must levy on-site when off cooldown (got ${quwoEm.onSiteLevyMen})`);
    assert.ok(quwoEm.emergencyBatchPlanned > 0, `Quwo NPC-vs-NPC must schedule remaining pool into batches (got ${quwoEm.emergencyBatchPlanned})`);
  }

  console.log('[PASS] Check 4: Grain floor, exhausted pool, 180d cooldown, split waves, save/load, city-fall cutoff & NPC-vs-NPC verified');
}

// =========================================================================
// Check 5: Multi-Stack Siege Mobilization Anti-Bypass (v0.1.5.3 Bugfix)
//   - Same-tile multi-stack attack order sums actual participating troops BEFORE siege start
//   - Staggered reinforcement joining active siege re-checks threshold & triggers ONCE (no double levy)
//   - Idle non-participating unit on same tile does NOT trigger prematurely
// =========================================================================
{
  // 5a. Exact reproduction: 12 borrowed Shaoliang troops FIRST + 112 Iron Guards + 55 Archers (= 179) on Jieyi's tile
  {
    const { sim, actors } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    // Put Jieyi's patrols inside city or away consistently so we know exact standing count
    const standingBefore = actors._getSiegeGarrisonSpec(jieyi).expectedHp;
    const grainBefore = sim.ensureSettlementStock(jieyi).grain;

    const corpsId = 'corps_1';
    const shaoliang12 = makeArmed('loan_shaoliang_12', 'player', jieyi.anchor_id, 12, {
      unitKey: 'unit_militia_wood',
      extra: {
        name: '少梁援军',
        corpsId,
        attachedArmyId: corpsId,
        alliedDeployment: { allyId: 'v_shaoliang', mode: 'support', peacetimeAid: true, marching: false, returning: false, fought: false },
      },
    });
    const iron112 = makeArmed('iron_112', 'player', jieyi.anchor_id, 112, {
      unitKey: 'unit_inf_iron',
      extra: { name: '铁卫主力', corpsId, attachedArmyId: corpsId },
    });
    const archer55 = makeArmed('archer_55', 'player', jieyi.anchor_id, 55, {
      unitKey: 'unit_archer',
      archerCount: 55,
      extra: { name: '弓手营', corpsId, attachedArmyId: corpsId },
    });
    // Explicitly push the 12-man borrowed unit FIRST!
    actors.actors.push(shaoliang12, iron112, archer55);
    const selRes = actors.selectCorps(corpsId);
    assert.equal(selRes.ok, true, 'Corps selection must succeed');
    assert.equal(selRes.count, 3, 'Corps must contain all 3 units');
    assert.equal(actors.selectedActorId, shaoliang12.id, '12-man borrowed Shaoliang unit must be FIRST in corps order');

    const atkRes = actors.attackVillage(jieyi.id, { mode: 'formal' });
    assert.equal(atkRes.ok, true, 'Multi-stack attack on Jieyi must succeed');

    const em = actors.capitalEmergencies[jieyi.id];
    const cb = actors.getCombatAtProv(jieyi.anchor_id);
    assert.ok(cb && cb.isVillageAttack, 'Siege combat must have started');
    assert.ok(em && em.onSiteLevyAttempted, '12-man lead squad MUST NOT bypass capital emergency mobilization when same-tile siege order totals 179');
    assert.ok(em.onSiteLevyMen > 0, `Jieyi must execute on-site ordinary levy when 12+112+55=179 attack (got ${em.onSiteLevyMen})`);
    assert.equal(em.confirmedEnemyMen, 179, `Confirmed enemy men must sum all 3 co-attackers (expected 179, got ${em.confirmedEnemyMen})`);
    assert.equal(cb.player.hp, 179, 'All 3 attacking squads must have joined the siege');
    assert.equal(cb.enemy.hp, standingBefore + em.onSiteLevyMen,
      `Opening siege defenders (${cb.enemy.hp}) must equal standing (${standingBefore}) + on-site levy (${em.onSiteLevyMen}) with zero double levy`);
    assert.ok(sim.ensureSettlementStock(jieyi).grain < grainBefore, 'Grain must be deducted for the real on-site levy');
    const onSiteUnits = actors.actors.filter((a) => a.isCapitalOnSiteLevy && a.sourceSettlementId === jieyi.id);
    assert.equal(onSiteUnits.length, 1, 'Exactly ONE on-site levy unit must be spawned (zero duplicate levy when 112 & 55 join)');
    console.log(`[PASS] Check 5a: 12借兵排首位+112铁卫+55弓手同格攻解邑 -> 合计179人未绕过门槛，解邑开战即现场征召 ${em.onSiteLevyMen} 人（开战守军 ${cb.enemy.hp} 人，零重复征兵）`);
  }

  // 5b. Staggered reinforcement: 12-man solo opens siege (<25 -> no levy), then Day 2 112 Iron Guards join (triggers ONCE), then 55 Archers join (no duplicate!)
  {
    const { sim, actors } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const farTile = findTileAtDist(sim, jieyi.anchor_id, 6);
    for (const p of actors.actors) {
      if (p.sourceSettlementId === jieyi.id && p.role === 'patrol') {
        p.provId = farTile;
        p.path = [];
      }
    }
    const shaoliang12 = makeArmed('stagger_loan_12', 'player', jieyi.anchor_id, 12, { unitKey: 'unit_militia_wood' });
    const iron112 = makeArmed('stagger_iron_112', 'player', farTile, 112, { unitKey: 'unit_inf_iron' });
    const archer55 = makeArmed('stagger_archer_55', 'player', farTile, 55, { unitKey: 'unit_archer', archerCount: 55 });
    actors.actors.push(shaoliang12, iron112, archer55);

    assert.equal(actors._beginVillageSiege(shaoliang12, jieyi), true);
    assert.equal(actors.capitalEmergencies[jieyi.id], undefined, '12-man solo probe (<25) must NOT trigger capital mobilization yet');

    const cb = actors.getCombatAtProv(jieyi.anchor_id);
    const defHpBeforeJoin = cb.enemy.hp;
    // Now 112 Iron Guards arrive and join the active siege -> crosses threshold -> triggers ONCE and levied defenders join immediately!
    iron112.provId = jieyi.anchor_id;
    assert.equal(actors._joinExistingCombat(cb, iron112, true), true);
    const em = actors.capitalEmergencies[jieyi.id];
    assert.ok(em && em.onSiteLevyAttempted && em.onSiteLevyMen > 0,
      `Subsequent main force joining siege must re-check threshold and trigger on-site levy ONCE (got ${em?.onSiteLevyMen})`);
    const levyMen = em.onSiteLevyMen;
    const grainAfterLevy = sim.ensureSettlementStock(jieyi).grain;
    assert.equal(cb.enemy.hp, defHpBeforeJoin + levyMen,
      `On-site levy (${levyMen}) must immediately join the active siege defenders (${defHpBeforeJoin} -> ${cb.enemy.hp})`);

    // Now 55 Archers ALSO join -> MUST NOT trigger a second levy or deduct grain again!
    archer55.provId = jieyi.anchor_id;
    assert.equal(actors._joinExistingCombat(cb, archer55, true), true);
    assert.equal(em.onSiteLevyMen, levyMen, 'Third squad joining must NOT re-trigger on-site levy');
    assert.equal(sim.ensureSettlementStock(jieyi).grain, grainAfterLevy, 'Third squad joining must NOT double-deduct grain');
    assert.equal(cb.enemy.hp, defHpBeforeJoin + levyMen, 'Defender HP must not gain phantom duplicate levies');
    assert.ok(em.confirmedEnemyMen >= 179 - 12, 'Confirmed enemy men must update as archers join');
    const onSiteUnits = actors.actors.filter((a) => a.isCapitalOnSiteLevy && a.sourceSettlementId === jieyi.id);
    assert.equal(onSiteUnits.length, 1, 'Exactly ONE on-site levy unit across the entire siege');
    console.log(`[PASS] Check 5b: 12人先单攻不触发 -> 112铁卫后续合流跨门槛补触发1次(当场征${levyMen}人立入战局) -> 55弓手再合流零重复征兵`);
  }

  // 5c. Idle bystander unit on same tile WITHOUT the same siege order must NOT prematurely trigger mobilization
  {
    const { sim, actors } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const probe12 = makeArmed('probe_12', 'player', jieyi.anchor_id, 12, { extra: { targetAttackSettlementId: jieyi.id } });
    const idle112 = makeArmed('idle_112', 'player', jieyi.anchor_id, 112); // NO targetAttackSettlementId!
    actors.actors.push(probe12, idle112);

    assert.equal(actors._beginVillageSiege(probe12, jieyi), true);
    assert.equal(actors.capitalEmergencies[jieyi.id], undefined, 'Idle non-attacking unit on same tile must NOT be counted until it actually joins the siege');

    // Only when idle112 actually joins the siege does mobilization trigger!
    const cb = actors.getCombatAtProv(jieyi.anchor_id);
    assert.equal(actors._joinExistingCombat(cb, idle112, true), true);
    assert.ok(actors.capitalEmergencies[jieyi.id]?.onSiteLevyMen > 0, 'Once bystander actually joins siege, mobilization triggers');
    console.log('[PASS] Check 5c: 同格未领攻城令的闲置部队不误计；实际入战后立刻复核补触发');
  }
}

// =========================================================================
// Check 6: Pre-War Capital Readiness Mobilization Integration Regression (v0.1.5.3)
//   6a. 148-man (99 Iron + 49 Archers) + 42 patrol neutral day-by-day march to T5 Jieyi
//       (+ beyond-ring waypoint cutting past Jieyi)
//   6b. Split neutral squads summed together (25+25=50 on T5, 15+15=30 on T4)
//   6c. Same wave withdraw + save/load + re-enter + subsequent war declaration (at most 1 levy)
//   6d. Grain shortage & 180-day draft cooldown respected during pre-war readiness
//   6e. Exclusions: truly passing-through, scout/caravan, undetected, ally, ordinary nomad raid
//   6f. NPC-vs-NPC symmetry (neutral NPC force approaching Quwo capital)
// =========================================================================
{
  // 6a. Exact 148-man neutral march day-by-day to T5 Jieyi + beyond-ring waypoint variant
  {
    const { sim, actors, ps } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    jieyi.discoveredByPlayer = true;
    ps.tier = 4;
    sim.households.core = 300;
    sim.reconcileHouseholdsAndLabor();
    sim.resources.grain = 8000;
    sim.resources.wealth = 3000;
    const distMap = sim.bfsGraphDist([jieyi.anchor_id], false, 25);

    const iron99 = actors.mobilizeMilitia(ps.anchor_id, 99, false, { sourceSettlementId: 'player_main', corpsId: 'corps_1', separate: true, keepPos: true });
    iron99.name = '铁卫99'; iron99.unitKey = 'unit_inf_iron'; iron99.spriteType = 'unit_inf_iron'; iron99.archerCount = 0; iron99.corpsId = 'corps_1';
    const arch49 = actors.mobilizeMilitia(ps.anchor_id, 49, false, { sourceSettlementId: 'player_main', corpsId: 'corps_1', separate: true, keepPos: true });
    arch49.name = '弓手49'; arch49.unitKey = 'unit_archer'; arch49.spriteType = 'unit_archer'; arch49.archerCount = 49; arch49.corpsId = 'corps_1';
    const pat42 = makeArmed('player_patrol_42', 'player', ps.anchor_id, 42, {
      extra: { corpsId: 'corps_patrol', isPatrolGuard: true, patrolMode: 'patrol' },
    });
    actors.actors.push(pat42);

    const jieyiPatrols = actors.actors.filter((a) => a.sourceSettlementId === jieyi.id && a.role === 'patrol');
    const nearPatrol = jieyiPatrols.find((p) => p.id === 'ai_jieyi_patrol');
    const farPatrol = jieyiPatrols.find((p) => p.id === 'ai_jieyi_patrol_s2');

    actors.orderMove(iron99.id, jieyi.anchor_id, { singleOnly: true, quiet: true });
    actors.orderMove(arch49.id, jieyi.anchor_id, { singleOnly: true, quiet: true });

    let alertDay = null;
    let preWarEmDay = null;
    let nearPatrolRecallDay = null;
    let nearPatrolArriveDay = null;
    let declareDay = null;
    let grainBeforeDeclare = null;
    let onSiteBeforeDeclare = 0;
    let openingDefHp = 0;
    let openingPanel = null;

    for (let d = 1; d <= 25; d++) {
      advanceDay(sim, actors);
      const alert = actors.townProximityAlerts[jieyi.id];
      const em = actors.capitalEmergencies[jieyi.id];
      if (alert?.active && alertDay === null) alertDay = sim.totalDays;
      if (nearPatrol?.dutyTask && !nearPatrol.dutyTask.released && nearPatrolRecallDay === null) {
        nearPatrolRecallDay = sim.totalDays;
      }
      if (nearPatrolRecallDay !== null && nearPatrol?.provId === jieyi.anchor_id && nearPatrolArriveDay === null) {
        nearPatrolArriveDay = sim.totalDays;
      }
      const jieyiCombats = actors.combats.filter((c) => (
        c.targetSettlement?.id === jieyi.id
        || c.player?.faction === 'jieyi'
        || c.enemy?.faction === 'jieyi'
      ));
      if (em && preWarEmDay === null) {
        preWarEmDay = sim.totalDays;
        assert.equal(em.isPreWarReadiness, true, 'Mobilization before war must be marked isPreWarReadiness');
        assert.equal(sim.isSettlementHostile(jieyi), false, 'Pre-war readiness MUST NOT auto-declare war');
        assert.equal(jieyiCombats.length, 0, 'Pre-war readiness MUST NOT auto-start combat or sortie with Jieyi');
        assert.equal(em.sortieActorIds.length, 0, 'Pre-war readiness MUST NOT launch sorties against neutral army');
      }
      // Verify neutral throughout entire march until reaching city tile
      if (declareDay === null) {
        assert.equal(sim.isSettlementHostile(jieyi), false, `Jieyi must stay neutral during approach on D${sim.totalDays}`);
        assert.equal(jieyiCombats.length, 0, `No Jieyi combat before player declares war on D${sim.totalDays}`);
      }
      if (declareDay === null && iron99.provId === jieyi.anchor_id && arch49.provId === jieyi.anchor_id) {
        declareDay = sim.totalDays;
        grainBeforeDeclare = sim.ensureSettlementStock(jieyi).grain;
        onSiteBeforeDeclare = em?.onSiteLevyMen || 0;
        openingPanel = actors.getSettlementGarrisonDisplayInfo(jieyi);
        actors.selectCorps('corps_1');
        const atkRes = actors.attackVillage(jieyi.id, { mode: 'formal' });
        assert.equal(atkRes.ok, true, atkRes.msg);
        const cb = actors.getCombatAtProv(jieyi.anchor_id);
        assert.ok(cb && cb.isVillageAttack, 'Formal attack on Jieyi city tile must start siege');
        openingDefHp = cb.enemy.hp;
        const emAfter = actors.capitalEmergencies[jieyi.id];
        assert.equal(emAfter.isPreWarReadiness, false, 'Formal attack must upgrade pre-war readiness to formal emergency');
        assert.equal(emAfter.startedDay, preWarEmDay, 'Formal attack must reuse the SAME pre-war mobilization ledger');
        assert.equal(emAfter.onSiteLevyMen, onSiteBeforeDeclare, 'Formal attack MUST NOT trigger a second on-site levy');
        assert.equal(sim.ensureSettlementStock(jieyi).grain, grainBeforeDeclare, 'Formal attack MUST NOT double-deduct grain');
        const onSiteUnits = actors.actors.filter((a) => a.isCapitalOnSiteLevy && a.sourceSettlementId === jieyi.id);
        assert.equal(onSiteUnits.length, 1, 'At most ONE on-site levy unit across pre-war readiness + siege');
        assert.equal(openingDefHp, openingPanel.totalHp, 'Opening siege defenders must match physically in-city defenders (zero teleport)');
        assert.notEqual(farPatrol.provId, jieyi.anchor_id, 'Distant patrol s2 must NOT teleport to city');
        break;
      }
    }
    assert.ok(alertDay !== null && alertDay < declareDay, `Alert must fire before declaration (D${alertDay} < D${declareDay})`);
    assert.ok(preWarEmDay !== null && preWarEmDay < declareDay, `Pre-war readiness must trigger before declaration (D${preWarEmDay} < D${declareDay})`);
    assert.ok(nearPatrolArriveDay !== null && nearPatrolArriveDay <= declareDay, `Recalled near patrol must physically arrive by declaration (D${nearPatrolArriveDay} <= D${declareDay})`);
    assert.ok(openingDefHp > 103 + onSiteBeforeDeclare, `Opening defenders (${openingDefHp}) must exceed bare standing+onSite (${103 + onSiteBeforeDeclare}) thanks to pre-war prep`);
    console.log(`[PASS] Check 6a-1: 148人中立逐日行军攻解邑 | 预警=D${alertDay} 召回=D${nearPatrolRecallDay} 巡卫抵城=D${nearPatrolArriveDay} 临战备防=D${preWarEmDay}(征${onSiteBeforeDeclare}) 宣战=D${declareDay} 开战实到守军=${openingDefHp}(无自动开战/无瞬移/零重征)`);

    // 6a-2: Waypoint outside ring (dist 5 far side) whose route passes through Jieyi (dist <= 1) MUST still alert & mobilize!
    const w2 = createWorld(145065);
    const j2 = w2.sim.settlementById.get('cap_jieyi');
    const dm2 = w2.sim.bfsGraphDist([j2.anchor_id], false, 20);
    let farWaypoint = null;
    for (const [tid, d] of dm2.entries()) {
      if (d === 5) {
        const p = w2.actors.findPathAStar(w2.ps.anchor_id, tid, false, { maxExpand: 2000 });
        if (p && p.some((x) => (dm2.get(x) ?? 99) <= 1)) { farWaypoint = tid; break; }
      }
    }
    assert.ok(farWaypoint, 'Must find a dist-5 far-side waypoint passing within 1 tile of Jieyi');
    const fArmy = makeArmed('beyond_ring_148', 'player', w2.ps.anchor_id, 148);
    w2.actors.actors.push(fArmy);
    w2.actors.orderMove(fArmy.id, farWaypoint, { singleOnly: true, quiet: true });
    let w2AlertDay = null;
    let w2EmDay = null;
    for (let d = 1; d <= 15; d++) {
      advanceDay(w2.sim, w2.actors);
      if (w2.actors.townProximityAlerts[j2.id]?.active && w2AlertDay === null) w2AlertDay = w2.sim.totalDays;
      if (w2.actors.capitalEmergencies[j2.id] && w2EmDay === null) { w2EmDay = w2.sim.totalDays; break; }
    }
    assert.ok(w2AlertDay !== null && w2EmDay !== null, `Beyond-ring waypoint cutting through Jieyi MUST alert (D${w2AlertDay}) and mobilize (D${w2EmDay})`);
    console.log(`[PASS] Check 6a-2: 最终落点在圈外(d=5)但路线贴城穿行 -> 仍于 D${w2AlertDay} 预警、D${w2EmDay} 启动临战备防`);
  }

  // 6b. Split neutral squads summed together (25+25=50 on T5 Jieyi, 15+15=30 on T4 capital)
  {
    const { sim, actors } = createWorld(602);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const d4 = findTileAtDist(sim, jieyi.anchor_id, 4);
    const d2 = findTileAtDist(sim, jieyi.anchor_id, 2);
    const sp1 = makeArmed('neut_sp1', 'player', d4, 25, { path: [d2] });
    const sp2 = makeArmed('neut_sp2', 'player', d4, 25, { path: [d2] });
    actors.actors.push(sp1, sp2);
    actors._stepTownProximityAlerts();
    assert.ok(actors.townProximityAlerts[jieyi.id]?.active, '25+25=50 neutral squads must alert T5');
    // Step closer to d=2 -> crosses escalation threshold together!
    sp1.provId = d2; sp1.path = [];
    sp2.provId = d2; sp2.path = [];
    sim.totalDays += 1;
    actors._stepTownProximityAlerts();
    const em = actors.capitalEmergencies[jieyi.id];
    assert.ok(em && em.isPreWarReadiness && em.onSiteLevyMen > 0, '25+25=50 neutral squads closing in must trigger T5 pre-war levy');
    assert.equal(em.confirmedEnemyMen, 50);

    // T4 capital (Huo) with 15+15=30 neutral squads staging at dist 2
    const w4 = createWorld(603);
    const huo = w4.sim.settlementById.get('town_huo');
    assert.equal(huo.tier, 4);
    assert.equal(w4.actors.isPolityCurrentCapital(huo), true);
    const h2 = findTileAtDist(w4.sim, huo.anchor_id, 2);
    w4.actors.actors.push(makeArmed('h_sp1', 'player', h2, 15), makeArmed('h_sp2', 'player', h2, 15));
    w4.actors._stepTownProximityAlerts();
    const hEm = w4.actors.capitalEmergencies[huo.id];
    assert.ok(hEm && hEm.isPreWarReadiness && hEm.onSiteLevyMen > 0, '15+15=30 neutral squads at dist 2 must trigger T4 capital pre-war levy');
    console.log('[PASS] Check 6b: 中立分队合计（T5 25+25=50、T4 15+15=30）均正常触发临战备防');
  }

  // 6c. Same wave withdraw + save/load + re-enter + subsequent war declaration -> zero duplicate levy
  {
    const { sim, actors, ps } = createWorld(604);
    ps.tier = 4;
    sim.households.core = 300;
    sim.reconcileHouseholdsAndLabor();
    sim.resources.grain = 6000;
    const jieyi = sim.settlementById.get('cap_jieyi');
    const d2 = findTileAtDist(sim, jieyi.anchor_id, 2);
    const d6 = findTileAtDist(sim, jieyi.anchor_id, 6);
    const u = makeArmed('reenter_100', 'player', d2, 100);
    actors.actors.push(u);
    actors._stepTownProximityAlerts();
    const em1 = actors.capitalEmergencies[jieyi.id];
    assert.ok(em1 && em1.onSiteLevyMen > 0);
    const levy1 = em1.onSiteLevyMen;
    const grain1 = sim.ensureSettlementStock(jieyi).grain;

    // Withdraw to d6 for 2 days
    u.provId = d6;
    advanceDay(sim, actors);
    advanceDay(sim, actors);

    // Save & load
    const savedSim = sim.exportState();
    const savedAct = actors.exportActorsState();
    const wReload = createWorld(604);
    assert.equal(wReload.sim.importState(savedSim), true);
    assert.equal(wReload.actors.importActorsState(savedAct), true);
    const jR = wReload.sim.settlementById.get('cap_jieyi');
    const uR = wReload.actors.actors.find((a) => a.id === 'reenter_100');
    const grainReload = wReload.sim.ensureSettlementStock(jR).grain;

    // Re-enter d2 -> zero duplicate levy!
    uR.provId = d2;
    wReload.sim.totalDays += 1;
    wReload.actors._stepTownProximityAlerts();
    const emR = wReload.actors.capitalEmergencies[jR.id];
    assert.equal(emR.onSiteLevyMen, levy1, 'Withdraw + reload + re-enter MUST NOT duplicate ordinary levy');
    assert.equal(wReload.sim.ensureSettlementStock(jR).grain, grainReload, 'Withdraw + reload + re-enter MUST NOT double-deduct grain');

    // Now declare formal siege at city tile -> still zero duplicate levy!
    uR.provId = jR.anchor_id;
    assert.equal(wReload.actors._beginVillageSiege(uR, jR), true);
    assert.equal(emR.isPreWarReadiness, false);
    assert.equal(emR.onSiteLevyMen, levy1);
    assert.equal(wReload.sim.ensureSettlementStock(jR).grain, grainReload);
    const onSiteUnits = wReload.actors.actors.filter((a) => a.isCapitalOnSiteLevy && a.sourceSettlementId === jR.id);
    assert.equal(onSiteUnits.length, 1);
    assert.ok(grain1 >= 0);
    console.log('[PASS] Check 6c: 同波撤离→存读档→再进入→正式宣战全程复用同一动员账，零重复征兵扣粮');
  }

  // 6d. Grain shortage & 180-day draft cooldown respected during pre-war readiness
  {
    // Grain shortage
    const wG = createWorld(605);
    const jG = wG.sim.settlementById.get('cap_jieyi');
    wG.sim.ensureSettlementStock(jG).grain = 40;
    const d2G = findTileAtDist(wG.sim, jG.anchor_id, 2);
    wG.actors.actors.push(makeArmed('g_neut_100', 'player', d2G, 100));
    wG.actors._stepTownProximityAlerts();
    const emG = wG.actors.capitalEmergencies[jG.id];
    assert.ok(emG && emG.isPreWarReadiness);
    assert.equal(emG.onSiteLevyMen, 0, 'Grain shortage must yield 0 pre-war ordinary levy');
    assert.equal(emG.emergencyBatchPlanned, 0, 'Grain shortage must yield 0 emergency batches');
    assert.equal(wG.sim.ensureSettlementStock(jG).grain, 40, 'Grain floor untouched');

    // 180-day draft cooldown
    const wC = createWorld(606);
    const jC = wC.sim.settlementById.get('cap_jieyi');
    wC.sim.recordSettlementDraftSuccess(jC.id);
    const grainC = wC.sim.ensureSettlementStock(jC).grain;
    const d2C = findTileAtDist(wC.sim, jC.anchor_id, 2);
    wC.actors.actors.push(makeArmed('c_neut_100', 'player', d2C, 100));
    wC.actors._stepTownProximityAlerts();
    const emC = wC.actors.capitalEmergencies[jC.id];
    assert.ok(emC && emC.isPreWarReadiness);
    assert.equal(emC.onSiteLevyMen, 0, '180d cooldown must block pre-war instant ordinary levy');
    assert.equal(emC.onSiteLevyReason, 'cooldown');
    assert.ok(emC.emergencyBatchPlanned > 0, 'Remaining pool still schedules phased emergency batches on cooldown');
    assert.equal(wC.sim.ensureSettlementStock(jC).grain, grainC, 'No upfront grain deducted while batches are pending');
    console.log('[PASS] Check 6d: 缺粮与 180 日征召冷却在宣战前临战备防中严格生效');
  }

  // 6e. Exclusions: truly passing-through, scout/caravan, undetected, ally, ordinary nomad raid
  {
    const { sim, actors } = createWorld(607);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const d3 = findTileAtDist(sim, jieyi.anchor_id, 3);
    const d4 = findTileAtDist(sim, jieyi.anchor_id, 4);
    const d8 = findTileAtDist(sim, jieyi.anchor_id, 8);
    // Keep patrols far so ambush isn't spotted
    for (const p of actors.actors) {
      if (p.sourceSettlementId === jieyi.id && p.role === 'patrol') { p.provId = d8; p.path = []; }
    }
    // Truly passing through outer edge (d=4 -> d=3 -> d=4 -> d=8, minPathDist=3)
    const passOuter = makeArmed('pass_outer_100', 'player', d4, 100, { path: [d3, d4, d8] });
    // Scout, caravan, undetected ambush at d2, ordinary nomad raider (non-expedition)
    const d2 = findTileAtDist(sim, jieyi.anchor_id, 2);
    const scout = makeArmed('excl_scout', 'player', d2, 80, { role: 'player_scout' });
    const caravan = makeArmed('excl_caravan', 'player', d2, 80, { role: 'player_caravan' });
    const hidden = makeArmed('excl_hidden', 'player', d2, 100, { ambush: true });
    const ordNomad = makeArmed('excl_ord_nomad', 'nomad', d2, 80, { role: 'nomad_raider' });
    actors.actors.push(passOuter, scout, caravan, hidden, ordNomad);
    actors._stepTownProximityAlerts();
    sim.totalDays += 1;
    actors._stepTownProximityAlerts();
    assert.equal(actors.capitalEmergencies[jieyi.id], undefined, 'Passing-through outer edge, scout, caravan, concealed ambush, and ordinary nomad raid must NOT trigger capital emergency levy');

    // Truly passing through d3 -> d2 -> d3 -> d8 (never stopping, never <= 1): at d3 path goes to d2 then away
    const passMid = makeArmed('pass_mid_100', 'player', d3, 100, { path: [d2, d3, d8] });
    actors.actors.push(passMid);
    sim.totalDays += 1;
    actors._stepTownProximityAlerts();
    assert.equal(actors.capitalEmergencies[jieyi.id], undefined, 'Passing-through d3->d2->d8 must NOT trigger capital emergency levy');
    // Next day at d2, next tile is d3 (moving away!)
    passMid.provId = d2; passMid.path = [d3, d8];
    sim.totalDays += 1;
    actors._stepTownProximityAlerts();
    assert.equal(actors.capitalEmergencies[jieyi.id], undefined, 'Passing-through moving away from d2 must NOT trigger capital emergency levy');

    // Allied force (militaryAccess / truce) at d2 -> NO alert & NO emergency levy
    const wA = createWorld(608);
    const jA = wA.sim.settlementById.get('cap_jieyi');
    jA.militaryAccess = true;
    const d2A = findTileAtDist(wA.sim, jA.anchor_id, 2);
    wA.actors.actors.push(makeArmed('ally_120', 'player', d2A, 120));
    wA.actors._stepTownProximityAlerts();
    assert.equal(wA.actors.townProximityAlerts[jA.id], undefined, 'Allied force with military access must NOT alert');
    assert.equal(wA.actors.capitalEmergencies[jA.id], undefined, 'Allied force must NOT trigger capital emergency');
    console.log('[PASS] Check 6e: 真正路过、斥候/商队、未侦见伏兵、盟友、普通蛮族劫掠均不误触主城紧急征召');
  }

  // 6f. NPC-vs-NPC symmetry: neutral Jieyi army marching toward Quwo capital triggers pre-war readiness before war
  {
    const { sim, actors } = createWorld(609);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    const qDist = sim.bfsGraphDist([quwo.anchor_id], false, 20);
    const startT = findTileAtDist(sim, quwo.anchor_id, 6);
    assert.ok(startT);
    const npcArmy = makeArmed('npc_neut_jieyi_120', 'jieyi', startT, 120, {
      role: 'historical_army',
      sourceSettlementId: jieyi.id,
      extra: { path: actors.findPathAStar(startT, quwo.anchor_id, false, { maxExpand: 1200 }) || [] },
    });
    assert.ok(npcArmy.path.length >= 4);
    actors.actors.push(npcArmy);
    let qAlertDay = null;
    let qEmDay = null;
    for (let d = 1; d <= 20; d++) {
      advanceDay(sim, actors);
      if (actors.townProximityAlerts[quwo.id]?.active && qAlertDay === null) qAlertDay = sim.totalDays;
      if (actors.capitalEmergencies[quwo.id] && qEmDay === null) {
        qEmDay = sim.totalDays;
        assert.equal(actors.capitalEmergencies[quwo.id].isPreWarReadiness, true);
        assert.ok(actors.capitalEmergencies[quwo.id].onSiteLevyMen > 0);
        break;
      }
    }
    assert.ok(qAlertDay !== null && qEmDay !== null, `NPC-vs-NPC neutral approach must trigger Quwo alert (D${qAlertDay}) and pre-war readiness (D${qEmDay})`);
    // Now start formal siege -> reuses same mobilization ledger with zero duplicate levy
    const levyBefore = actors.capitalEmergencies[quwo.id].onSiteLevyMen;
    const grainBefore = sim.ensureSettlementStock(quwo).grain;
    npcArmy.provId = quwo.anchor_id;
    npcArmy.path = [];
    assert.equal(actors._beginVillageSiege(npcArmy, quwo), true);
    assert.equal(actors.capitalEmergencies[quwo.id].isPreWarReadiness, false);
    assert.equal(actors.capitalEmergencies[quwo.id].onSiteLevyMen, levyBefore);
    assert.equal(sim.ensureSettlementStock(quwo).grain, grainBefore);
    assert.ok(qDist.get(startT) === 6);
    console.log(`[PASS] Check 6f: NPC 对 NPC 对称（中立解邑 120 人逼近曲沃 -> D${qAlertDay}预警、D${qEmDay}提前征召 ${levyBefore} 人，开战共用动员账零重征）`);
  }
}

console.log('ALL TOWN ALERT & NPC LEVY VERIFICATION CHECKS PASSED!');
