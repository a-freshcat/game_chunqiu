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
// Check 1: Scope — Migratory cavalry tribes ONLY; fixed fortresses excluded
// =========================================================================
{
  const { sim, actors } = createWorld(145065);
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  assert.equal(sim.isMigratoryNomadTribe(camp), true, 'Northern cavalry camp must be migratory');

  const fixedCamp = { ...camp, id: 'camp_fixed_test', hasFixedFortress: true };
  assert.equal(sim.isMigratoryNomadTribe(fixedCamp), false, 'Fixed-fortress camp must be excluded');
  assert.equal(actors.evaluateNomadCampMigration(fixedCamp).reason, 'not_migratory');
  assert.equal(actors._spawnDispersedNomadRiders(fixedCamp, 20, camp.anchor_id), null);

  const jieyi = sim.settlementById.get('cap_jieyi');
  assert.equal(sim.isMigratoryNomadTribe(jieyi), false, 'Fixed town settlement must be excluded');
  console.log('[PASS] Check 1: Migratory scope restricted strictly to cavalry nomad tribes without fixed fortresses');
}

// =========================================================================
// Check 2: Proactive Main-Camp Relocation (Surrounded Block, On-Map March,
//          Field Raider Redirect, Save/Load, Inheritance & Court Preservation)
// =========================================================================
{
  const { sim, actors } = createWorld(145065);
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  const oldAnchor = camp.anchor_id;
  camp.households = 220;
  camp.troops = 180;
  camp.hungrySeasons = 3; // triggers pasture_decline
  camp.suppressedUntilDay = 99;
  camp.lastMusterDay = 10;
  sim.ensureNomadStock(camp).grain = 500;
  sim.ensureNomadStock(camp).wealth = 120;
  sim.nomadCourt.holderId = camp.id;
  sim.nomadCourt.lastCallYear = 1;
  sim.nomadCourt.grandRaidLaunched = true;

  // 2a. Surrounded camp MUST NOT relocate to escape combat!
  const nearHostileTile = findTileAtDist(sim, camp.anchor_id, 2);
  const blocker = {
    id: 'hostile_surround', name: '围堵官军', faction: 'quwo', role: 'town_purge',
    sourceSettlementId: 'town_quwo', unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
    provId: nearHostileTile, hp: 100, maxHp: 100, morale: 80, maxMorale: 80, path: [], stepProgress: 0, facing: 1,
  };
  actors.actors.push(blocker);
  const blockedEval = actors.evaluateNomadCampMigration(camp);
  assert.equal(blockedEval.ok, false, 'Surrounded camp must NOT relocate');
  assert.equal(blockedEval.reason, 'surrounded');
  actors._removeActor(blocker.id);

  // 2b. Add a 30-man field raider outside camp (must NOT be counted as in-camp guard, must reroute to new camp!)
  const fieldTile = findTileAtDist(sim, camp.anchor_id, 4);
  const fieldRaider = {
    id: 'field_out_30', name: '在外游骑', faction: 'di_tribes', role: 'nomad_raider',
    sourceCampId: camp.id, tier: 3, unitKey: 'unit_nomad', spriteType: 'unit_nomad',
    provId: fieldTile, hp: 30, maxHp: 30, morale: 72, maxMorale: 72, chariot: false,
    nomadState: 'returning', nomadDeployed: 30, nomadMarchFood: 20, path: [], stepProgress: 0, facing: 1,
  };
  actors.actors.push(fieldRaider);

  const evalOk = actors.evaluateNomadCampMigration(camp);
  assert.equal(evalOk.ok, true, `Camp with pasture decline must be eligible to migrate: ${evalOk.reason}`);
  assert.equal(evalOk.reason, 'pasture_decline');

  const startRes = actors.startNomadCampMigration(camp, evalOk.targetTile, evalOk.reason, evalOk.route);
  assert.equal(startRes.ok, true);
  const caravan = startRes.caravan;
  assert.equal(camp.migrating, true);
  assert.equal(camp.migratingToProvId, evalOk.targetTile.id);
  assert.equal(camp.households, 0, 'Old camp households zeroed while caravan carries them (zero double-count)');
  assert.equal(caravan.migrationPayload.households, 220);
  assert.equal(caravan.hp, 150, 'Caravan carries ONLY in-camp guards (180 - 30 out = 150)');
  assert.equal(sim.provById.get(oldAnchor).kind !== 'tribe', true, 'Old camp tile released immediately upon departure');
  assert.equal(fieldRaider.newCampTargetProvId, evalOk.targetTile.id, 'Field raider notified of new camp location');

  // Step 1 day -> caravan moves on the map (not instant teleport!), save/load mid-transit preserves state cleanly
  advanceDay(sim, actors);
  const savedSim = sim.exportState();
  const savedActors = actors.exportActorsState();
  const wReload = createWorld(145065);
  assert.equal(wReload.sim.importState(savedSim), true);
  assert.equal(wReload.actors.importActorsState(savedActors), true);
  const campR = wReload.sim.nomadCamps.find((c) => c.id === 'camp_605');
  assert.equal(campR.migrating, true, 'Reload preserves migrating state');
  assert.notEqual(wReload.sim.provById.get(oldAnchor).kind, 'tribe', 'Reload does NOT repaint vacated old camp tile');

  // Advance until migration finishes and field raider returns
  let pitchedDay = null;
  for (let d = 1; d <= 50; d++) {
    advanceDay(wReload.sim, wReload.actors);
    if (!campR.migrating && pitchedDay === null) pitchedDay = wReload.sim.totalDays;
    if (pitchedDay !== null && !wReload.actors.actors.some((a) => a.id === 'field_out_30')) break;
  }
  assert.ok(pitchedDay !== null, 'Migrating caravan must reach new pasture and pitch camp');
  assert.equal(campR.anchor_id, evalOk.targetTile.id, 'Camp pitched at new valid pasture tile');
  assert.equal(campR.households, 220, 'Exact households restored at new camp');
  assert.equal(campR.troops, 180, 'Exact total troops (150 guards + 30 returning raider = 180, zero double-count)');
  assert.equal(campR.suppressedUntilDay, 99, 'Cooldown preserved across relocation');
  assert.equal(campR.lastMusterDay, 10, 'Muster cooldown preserved across relocation');
  assert.equal(wReload.sim.nomadCourt.lastCallYear, 1, 'Relocation MUST NOT reset Royal Court call year');
  assert.equal(wReload.sim.nomadCourt.grandRaidLaunched, true, 'Relocation MUST NOT reset Royal Court grand raid flag');
  console.log(`[PASS] Check 2: Main camp proactively migrated on-map (${oldAnchor} -> ${campR.anchor_id}) by D${pitchedDay}; surrounded blocked, field raider redirected, identity/cooldowns/court preserved`);
}

// =========================================================================
// Check 3: Post-Defeat Dispersed Riders, Riders-Only Gate, Small-Camp Rebuild & Interception
// =========================================================================
{
  // 3a. Riders ONLY (no households or no grain) -> CANNOT found camp out of thin air; joins kindred camp instead!
  {
    const { sim, actors } = createWorld(145065);
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    const validPasture = sim.findBestNomadPastureSite(camp.anchor_id, 'north', { maxRadius: 8, excludeProvId: camp.anchor_id })?.tile;
    assert.ok(validPasture, 'Valid northern pasture must exist');
    const campsBefore = sim.nomadCamps.length;

    // Riders with 0 households on a valid pasture tile
    const soloRiders = actors._spawnDispersedNomadRiders(camp, 25, validPasture.id, { escortHouseholds: 0, escortGrain: 100 });
    actors._stepDispersedNomadRiders(soloRiders);
    assert.equal(sim.nomadCamps.length, campsBefore, 'Riders with 0 households MUST NOT found a camp out of thin air');

    // Riders with 10 households but 0 grain on a valid pasture tile
    const dryRiders = actors._spawnDispersedNomadRiders(camp, 25, validPasture.id, { escortHouseholds: 10, escortGrain: 0 });
    actors._stepDispersedNomadRiders(dryRiders);
    assert.equal(sim.nomadCamps.length, campsBefore, 'Riders without sufficient grain MUST NOT found a camp out of thin air');

    // Place soloRiders on a kindred camp anchor -> merges into kindred camp!
    const kindred = sim.nomadCamps.find((c) => c.id === 'camp_22' && !c.cleared);
    const kTroopsBefore = kindred.troops;
    soloRiders.provId = kindred.anchor_id;
    soloRiders.dispersedMeta.targetHostCampId = kindred.id;
    actors._stepDispersedNomadRiders(soloRiders);
    assert.equal(kindred.troops, kTroopsBefore + 25, 'Riders without households join kindred camp');
    assert.equal(actors.actors.includes(soloRiders), false);
    console.log('[PASS] Check 3a: Riders without households or grain cannot found camp; join kindred camp cleanly');
  }

  // 3b. Camp breached -> victor gets old tile & leftover stock; fleeing refugees + dispersed riders converge -> rebuild Tier-1 small camp!
  {
    const { sim, actors } = createWorld(145065);
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    const oldAnchor = camp.anchor_id;
    const quwo = sim.settlementById.get('town_quwo');
    camp.households = 12; // after 50% flee -> 6 < 7 => unviable, triggers full camp collapse & dispersed riders
    camp.troops = 45;
    camp.suppressedUntilDay = 150;
    camp.lastMusterDay = 12;
    sim.ensureNomadStock(camp).grain = 200;
    sim.ensureNomadStock(camp).wealth = 200;
    sim.nomadCourt.lastCallYear = 1;
    sim.nomadCourt.grandRaidLaunched = true;
    sim.npcNomadThreats.quwo = { [camp.id]: { score: 8, day: 1, lastDispatch: 1 } };

    const quwoWealthBefore = sim.ensureSettlementStock(quwo).wealth;
    const breachRes = actors._breachNomadCamp(camp, 100, { skipDirectTroopLoss: true, survivingRiders: 45, victorPolity: 'quwo' });
    assert.equal(camp.cleared, true, 'Old camp cleared');
    assert.equal(camp.troops, 0, 'Old camp troops zeroed (zero double-count with dispersed riders)');
    assert.equal(camp.households, 0, 'Old camp households zeroed');
    assert.notEqual(sim.provById.get(oldAnchor).kind, 'tribe', 'Victor cleared/released old camp tile');
    assert.ok(sim.ensureSettlementStock(quwo).wealth > quwoWealthBefore, 'Victor seized leftover wealth from breached camp');

    const disp = breachRes.dispersedUnit;
    assert.ok(disp && disp.nomadState === 'dispersed_riders' && disp.hp === 45, '45 surviving riders spawned as trackable dispersed riders');

    // Spawn the pending civilian refugees produced by releaseNomadRefugees
    while (sim.pendingNpcRefugeeSpawns.length > 0) {
      actors.spawnNpcCrisisRefugee(sim.pendingNpcRefugeeSpawns.shift());
    }
    const sameRefs = actors.actors.filter((a) => a.role === 'refugee' && a.sourceNomadCampId === camp.id);
    assert.ok(sameRefs.length > 0, 'Existing civilian refugee flow preserved');
    const totalRefHhBefore = sameRefs.reduce((s, r) => s + r.households, 0);
    assert.equal(totalRefHhBefore, 12, 'All 12 camp households entered standard refugee system');

    // Let dispersed riders rendezvous with same-tribe refugees at oldAnchor -> absorb households & rebuild Tier-1 small camp!
    let rebuiltCamp = null;
    for (let d = 1; d <= 30; d++) {
      advanceDay(sim, actors);
      rebuiltCamp = sim.nomadCamps.find((c) => c.rebuiltFromCampId === camp.id && !c.cleared);
      if (rebuiltCamp) break;
    }
    assert.ok(rebuiltCamp, 'Dispersed riders + converged households must rebuild a new small camp on valid pasture');
    assert.notEqual(rebuiltCamp.anchor_id, oldAnchor, 'Rebuilt small camp must relocate away from the just-sacked old camp tile');
    assert.equal(rebuiltCamp.tier, 1, 'Rebuilt camp starts as Tier-1 small camp (does NOT restore Tier-3 grand camp)');
    assert.equal(rebuiltCamp.nomadType, 'nomad_band');
    assert.equal(rebuiltCamp.troops, 45, 'Rebuilt camp troops equal exact surviving riders (NOT old 280 grand camp cap)');
    assert.ok(rebuiltCamp.households >= 5 && rebuiltCamp.households <= 12, 'Rebuilt camp households come strictly from converged refugees');
    assert.equal(rebuiltCamp.tribeUid, camp.id, 'Rebuilt camp inherits tribeUid');
    assert.ok(rebuiltCamp.suppressedUntilDay >= 120, 'Rebuilt camp inherits suppression cooldown');
    assert.equal(rebuiltCamp.lastMusterDay, 12, 'Rebuilt camp inherits muster cooldown');
    assert.equal(sim.nomadCourt.lastCallYear, 1, 'Rebuild MUST NOT reset Royal Court call year');
    assert.equal(sim.nomadCourt.grandRaidLaunched, true, 'Rebuild MUST NOT reset Royal Court grand raid flag');
    assert.ok(sim.npcNomadThreats.quwo?.[rebuiltCamp.id], 'Rebuilt camp inherits tribal threat/relation record');
    assert.equal(actors.actors.includes(disp), false, 'Dispersed rider actor consumed into rebuilt camp (zero double-count)');
    // Verify total households conserved: rebuiltCamp.households + any remaining refugees <= 12
    const remRefHh = actors.actors.filter((a) => a.role === 'refugee' && a.sourceNomadCampId === camp.id).reduce((s, r) => s + r.households, 0);
    assert.ok(rebuiltCamp.households + remRefHh <= 12, 'Households strictly conserved (never in both refugee and new camp)');

    // Save/load round-trip preserves rebuilt camp cleanly!
    const sSim = sim.exportState();
    const sAct = actors.exportActorsState();
    const w3 = createWorld(145065);
    assert.equal(w3.sim.importState(sSim), true);
    assert.equal(w3.actors.importActorsState(sAct), true);
    const restoredRebuilt = w3.sim.nomadCamps.find((c) => c.id === rebuiltCamp.id);
    assert.ok(restoredRebuilt && restoredRebuilt.tier === 1 && restoredRebuilt.troops === 45 && restoredRebuilt.tribeUid === camp.id);
    console.log(`[PASS] Check 3b: Breached grand camp -> victor seized old tile/loot; 45 dispersed riders linked up with ${rebuiltCamp.households} hh -> rebuilt Tier-1 small camp【${rebuiltCamp.name}】@${rebuiltCamp.anchor_id} (save/load OK)`);
  }

  // 3c. Intercepting migrating caravan or dispersed riders truly eliminates them!
  {
    const { sim, actors } = createWorld(145065);
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_22');
    const disp = actors._spawnDispersedNomadRiders(camp, 20, camp.anchor_id, { escortHouseholds: 12, escortGrain: 50 });
    const hunter = {
      id: 'intercept_army', name: '追剿主力', faction: 'player', role: 'player_army',
      sourceSettlementId: 'player_main', unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: camp.anchor_id, hp: 150, maxHp: 150, archerCount: 30, morale: 90, maxMorale: 90, path: [], stepProgress: 0, facing: 1,
    };
    actors.actors.push(hunter);
    assert.equal(actors._startCombat(hunter, disp, { attackerSide: 'player' }), true);
    const campsBefore = sim.nomadCamps.length;
    for (let d = 1; d <= 15 && actors.combats.length > 0; d++) {
      advanceDay(sim, actors);
    }
    assert.equal(actors.actors.some((a) => a.id === disp.id), false, 'Intercepted dispersed riders wiped out');
    assert.equal(sim.nomadCamps.length, campsBefore, 'Wiped dispersed riders cannot rebuild camp');
    console.log('[PASS] Check 3c: Intercepting dispersed riders eliminates the military remnant cleanly');
  }
}

console.log('ALL NOMAD MIGRATION & DISPERSED-RIDER REBUILD CHECKS PASSED!');
