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

function makeUnit(id, faction, provId, hp, opts = {}) {
  return {
    id,
    name: opts.name || id,
    faction,
    role: opts.role || (faction === 'player' ? 'player_army' : 'hostile'),
    unitKey: opts.unitKey || 'unit_inf_bronze',
    spriteType: opts.unitKey || 'unit_inf_bronze',
    provId,
    hp,
    maxHp: hp,
    archerCount: opts.archerCount ?? 0,
    morale: opts.morale ?? 80,
    maxMorale: opts.maxMorale ?? 80,
    fortMult: opts.fortMult ?? 1.0,
    chariot: false,
    path: [],
    stepProgress: 0,
    facing: 1,
    ambush: false,
    ambushDaysLeft: 0,
    ...opts.extra,
  };
}

function findTileByPredicate(sim, pred) {
  for (const p of sim.provById.values()) {
    if (p && p.passable && !p.isFloodedNow && pred(p)) return p;
  }
  return null;
}

function findBridgeTestTriple(sim) {
  for (const p of sim.provById.values()) {
    if (!p || !p.passable || p.isFloodedNow) continue;
    if (p.terrain_id !== 0 && p.terrain_id !== 1) continue;
    const riverNb = (p.neighbors || []).find((nb) => {
      if (nb.crossing !== 'river' && nb.crossing !== 'ford') return false;
      const op = sim.provById.get(nb.id);
      return op && op.passable && !op.isFloodedNow;
    });
    const landNb = (p.neighbors || []).find((nb) => {
      if (nb.crossing !== 'land') return false;
      const lp = sim.provById.get(nb.id);
      return lp && lp.passable && !lp.isFloodedNow && (lp.terrain_id === 0 || lp.terrain_id === 1);
    });
    if (riverNb && landNb) {
      return { defProv: p, oppProv: sim.provById.get(riverNb.id), sameBankProv: sim.provById.get(landNb.id) };
    }
  }
  return null;
}

// =========================================================================
// Check 1: Terrain eligibility (deep forest, mountain OK; plains/terrace NO)
// =========================================================================
{
  const { sim, actors } = createWorld(1001);
  const forestProv = findTileByPredicate(sim, (p) => p.terrain_id === 3);
  const mountainProv4 = findTileByPredicate(sim, (p) => p.terrain_id === 4);
  const mountainProv5 = findTileByPredicate(sim, (p) => p.terrain_id === 5);
  const plainsProv = findTileByPredicate(sim, (p) => p.terrain_id === 0 && !(p.neighbors || []).some((nb) => sim.hasBridgeBetween(p.id, nb.id)));
  assert.ok(forestProv && mountainProv4 && mountainProv5 && plainsProv, 'Required terrain provinces must exist');

  // 1a. Deep forest defender -> allowed
  const pF = makeUnit('p_forest', 'player', forestProv.id, 100);
  const eF = makeUnit('e_forest', 'jieyi', forestProv.id, 100);
  actors.actors.push(pF, eF);
  assert.equal(actors._startCombat(pF, eF, { attackerSide: 'enemy' }), true);
  const cbF = actors.getCombatAtProv(forestProv.id);
  const eligF = actors.getHoldPassEligibility(cbF, 'player');
  assert.equal(eligF.ok, true, `Forest defender must be eligible: ${eligF.msg}`);
  assert.equal(eligF.kind, 'forest');
  assert.equal(actors.setCombatStance('hold', cbF.id).ok, true);
  assert.equal(cbF.stance, 'hold');
  // Enemy is attacker -> forbidden even in deep forest!
  const eligFEnemy = actors.getHoldPassEligibility(cbF, 'enemy');
  assert.equal(eligFEnemy.ok, false);
  assert.equal(eligFEnemy.reasonCode, 'attacker_forbidden');

  // 1b. Mountain defender (terrain_id 4 & 5) -> allowed; attacker -> forbidden
  const pM = makeUnit('p_mtn', 'player', mountainProv5.id, 100);
  const eM = makeUnit('e_mtn', 'jieyi', mountainProv5.id, 100);
  actors.actors.push(pM, eM);
  assert.equal(actors._startCombat(pM, eM, { attackerSide: 'enemy' }), true);
  const cbM = actors.getCombatAtProv(mountainProv5.id);
  const eligM = actors.getHoldPassEligibility(cbM, 'player');
  assert.equal(eligM.ok, true);
  assert.equal(eligM.kind, 'mountain');

  // 1c. Mountain attacker (player attacks into mountain) -> player forbidden, NPC defender allowed!
  const pMAtk = makeUnit('p_mtn_atk', 'player', mountainProv4.id, 100);
  const eMDef = makeUnit('e_mtn_def', 'jieyi', mountainProv4.id, 100);
  actors.actors.push(pMAtk, eMDef);
  assert.equal(actors._startCombat(pMAtk, eMDef, { attackerSide: 'player' }), true);
  const cbM2 = actors.getCombatAtProv(mountainProv4.id);
  assert.equal(actors.getHoldPassEligibility(cbM2, 'player').ok, false);
  assert.equal(actors.getHoldPassEligibility(cbM2, 'player').reasonCode, 'attacker_forbidden');
  assert.equal(actors.setCombatStance('hold', cbM2.id).ok, false);
  assert.equal(actors.issueCombatCommand('cmd_hold_pass', cbM2.id).ok, false);
  assert.equal(actors.getHoldPassEligibility(cbM2, 'enemy').ok, true);
  assert.equal(actors.getHoldPassEligibility(cbM2, 'enemy').kind, 'mountain');

  // 1d. Plains defender (even if unit departed from mountain!) -> forbidden
  const pP = makeUnit('p_plains', 'player', plainsProv.id, 100, {
    extra: { prevProvId: mountainProv5.id, lastMoveFromProvId: mountainProv5.id, lastMoveToProvId: plainsProv.id, lastMoveDay: 1 },
  });
  const eP = makeUnit('e_plains', 'jieyi', plainsProv.id, 100);
  actors.actors.push(pP, eP);
  assert.equal(actors._startCombat(pP, eP, { attackerSide: 'enemy' }), true);
  const cbP = actors.getCombatAtProv(plainsProv.id);
  const eligP = actors.getHoldPassEligibility(cbP, 'player');
  assert.equal(eligP.ok, false, 'Plains defender must be ineligible even if unit came from mountain');
  assert.equal(eligP.reasonCode, 'invalid_terrain');
  assert.equal(actors.setCombatStance('hold', cbP.id).ok, false);
  assert.equal(actors.issueCombatCommand('cmd_hold_pass', cbP.id).ok, false);

  console.log('[PASS] Check 1: Forest/Mountain defense allowed; Plains & Attacker forbidden (Player/NPC identical)');
}

// =========================================================================
// Check 2: Bridge defense direction, same-bank/nearby rejection, save/load
// =========================================================================
{
  const { sim, actors } = createWorld(2002);
  const triple = findBridgeTestTriple(sim);
  assert.ok(triple, 'Must find a plains tile with both river/ford neighbor and land neighbor');
  const { defProv, oppProv, sameBankProv } = triple;
  const bKey = sim.bridgeEdgeKey(oppProv.id, defProv.id);
  sim.builtBridges[bKey] = { resistance: 1, owner: 'player' };

  // 2a. Enemy crosses passable bridge from oppProv -> defProv while player defends defProv
  const pDef = makeUnit('p_bridge_def', 'player', defProv.id, 100, { extra: { lastMoveDay: 1 } });
  const eCross = makeUnit('e_bridge_atk', 'jieyi', oppProv.id, 100, {
    role: 'hostile',
    extra: { path: [defProv.id], stepProgress: 0.99 },
  });
  actors.actors.push(pDef, eCross);
  sim.totalDays = 10;
  actors.stepDay();
  const cbBridge = actors.getCombatAtProv(defProv.id);
  assert.ok(cbBridge, 'Combat should start when enemy crosses bridge onto defender tile');
  assert.equal(cbBridge.attackerSide, 'enemy');
  assert.equal(cbBridge.defenderSide, 'player');
  assert.equal(cbBridge.bridgeDefenseMeta.isBridgeAttack, true);
  assert.equal(cbBridge.bridgeDefenseMeta.attackerFromProvId, oppProv.id);
  assert.equal(cbBridge.bridgeDefenseMeta.defenderProvId, defProv.id);
  const eligB = actors.getHoldPassEligibility(cbBridge, 'player');
  assert.equal(eligB.ok, true, `Across-bridge defender must be eligible: ${eligB.msg}`);
  assert.equal(eligB.kind, 'bridge');
  assert.equal(actors.setCombatStance('hold', cbBridge.id).ok, true);

  // Save & load: wipe actor crossing hints to prove reload uses persisted bridgeDefenseMeta, not coordinate guessing!
  const saved = actors.exportActorsState();
  for (const rawActor of saved.actors) {
    delete rawActor.prevProvId;
    delete rawActor.lastCrossingType;
    delete rawActor.lastCrossingDay;
    delete rawActor.lastCrossingFromProvId;
    delete rawActor.lastCrossingToProvId;
    delete rawActor.lastMoveDay;
    delete rawActor.lastMoveFromProvId;
    delete rawActor.lastMoveToProvId;
  }
  const actors2 = new window.HedongActors.ActorsManager(sim, null);
  actors2.importActorsState(saved);
  const cbRestored = actors2.getCombatAtProv(defProv.id);
  assert.ok(cbRestored, 'Bridge combat must restore');
  assert.equal(cbRestored.bridgeDefenseMeta.isBridgeAttack, true);
  assert.equal(cbRestored.bridgeDefenseMeta.attackerFromProvId, oppProv.id);
  assert.equal(cbRestored.stance, 'hold', 'Valid bridge defense hold stance must persist across save/load');
  assert.equal(actors2.getHoldPassEligibility(cbRestored, 'player').kind, 'bridge');

  // If bridge is demolished mid-battle, next round pre-check must revoke hold -> steady!
  sim.removeBuiltBridge(oppProv.id, defProv.id);
  assert.equal(actors2.getHoldPassEligibility(cbRestored, 'player').ok, false);
  actors2._tickSingleCombatDay(cbRestored);
  assert.equal(cbRestored.stance, 'steady', 'Hold stance must auto-revert once bridge becomes impassable');
  assert.equal(cbRestored.lastRoundSummary.effHold, false);

  // 2b. Same-bank approach on tile WITH bridge -> forbidden!
  const w2 = createWorld(2003);
  w2.sim.builtBridges[bKey] = { resistance: 1, owner: 'player' };
  const pDef2 = makeUnit('p_samebank', 'player', defProv.id, 100, { extra: { lastMoveDay: 1 } });
  const eLand = makeUnit('e_samebank', 'jieyi', sameBankProv.id, 100, {
    role: 'hostile',
    extra: { path: [defProv.id], stepProgress: 0.99 },
  });
  w2.actors.actors.push(pDef2, eLand);
  w2.sim.totalDays = 10;
  w2.actors.stepDay();
  const cbSameBank = w2.actors.getCombatAtProv(defProv.id);
  assert.ok(cbSameBank, 'Same-bank combat should start');
  assert.equal(cbSameBank.attackerSide, 'enemy');
  assert.equal(cbSameBank.bridgeDefenseMeta.isBridgeAttack, false);
  const eligSB = w2.actors.getHoldPassEligibility(cbSameBank, 'player');
  assert.equal(eligSB.ok, false, 'Same-bank approach with bridge on tile must NOT allow hold');
  assert.equal(eligSB.reasonCode, 'not_bridge_attack');
  assert.equal(w2.actors.setCombatStance('hold', cbSameBank.id).ok, false);

  // 2c. Both already on same bank (no crossing) with bridge on tile -> forbidden!
  const w3 = createWorld(2004);
  w3.sim.builtBridges[bKey] = { resistance: 1, owner: 'player' };
  const pAlready = makeUnit('p_already', 'player', defProv.id, 100);
  const eAlready = makeUnit('e_already', 'jieyi', defProv.id, 100);
  w3.actors.actors.push(pAlready, eAlready);
  w3.actors._startCombat(pAlready, eAlready, { attackerSide: 'enemy' });
  const cbAlready = w3.actors.getCombatAtProv(defProv.id);
  assert.equal(w3.actors.getHoldPassEligibility(cbAlready, 'player').ok, false);
  assert.equal(w3.actors.getHoldPassEligibility(cbAlready, 'player').reasonCode, 'not_bridge_attack');

  // 2d. Nearby bridge (fighting on sameBankProv adjacent to bridged defProv) -> forbidden!
  const pNear = makeUnit('p_near', 'player', sameBankProv.id, 100);
  const eNear = makeUnit('e_near', 'jieyi', sameBankProv.id, 100);
  w3.actors.actors.push(pNear, eNear);
  w3.actors._startCombat(pNear, eNear, { attackerSide: 'enemy' });
  const cbNear = w3.actors.getCombatAtProv(sameBankProv.id);
  assert.equal(w3.actors.getHoldPassEligibility(cbNear, 'player').ok, false);

  console.log(`[PASS] Check 2: Bridge defense direction (${oppProv.id} -> ${defProv.id}) OK + save/load persisted; same-bank/nearby/broken-bridge rejected`);
}

// =========================================================================
// Check 3: Exact combat math (NO double damage reduction!)
// =========================================================================
{
  function runRounds(stance, sideHolding = 'player', rounds = 1) {
    const { sim, actors } = createWorld(3003);
    const triple = findBridgeTestTriple(sim);
    const { defProv, oppProv } = triple;
    sim.builtBridges[sim.bridgeEdgeKey(oppProv.id, defProv.id)] = { resistance: 1, owner: 'player' };
    const p = makeUnit('p_math', 'player', defProv.id, 400, { morale: 100, maxMorale: 100, archerCount: 120 });
    const e = makeUnit('e_math', 'jieyi', defProv.id, 400, { morale: 100, maxMorale: 100, archerCount: 120 });
    actors.actors.push(p, e);
    const attackerSide = sideHolding === 'player' ? 'enemy' : 'player';
    actors._startCombat(p, e, { attackerSide, bridgeAttackFromProvId: oppProv.id });
    const cb = actors.getCombatAtProv(defProv.id);
    if (sideHolding === 'player' && stance === 'hold') {
      assert.equal(actors.setCombatStance('hold', cb.id).ok, true);
    } else if (sideHolding === 'enemy' && stance === 'hold') {
      assert.equal(actors.getHoldPassEligibility(cb, 'enemy').ok, true);
      cb.enemyStance = 'hold';
    }
    sim.random = () => 0.5;
    let firstSummary = null;
    for (let r = 0; r < rounds; r++) {
      if (rounds > 1) {
        cb.player.morale = 100;
        cb.enemy.morale = 100;
      }
      actors._tickSingleCombatDay(cb);
      if (r === 0) firstSummary = { ...cb.lastRoundSummary };
    }
    return { first: firstSummary, totalPLoss: cb.totalPlayerKIA, totalELoss: cb.totalEnemyKIA };
  }

  const steady1 = runRounds('steady', 'player', 1).first;
  const holdP1 = runRounds('hold', 'player', 1).first;
  assert.equal(steady1.effHold, false);
  assert.equal(holdP1.effHold, true);
  assert.equal(holdP1.eAtkMod, 1.0, 'Enemy attack mod must stay 1.0 (no duplicate ×0.6)');
  assert.ok(Math.abs(holdP1.ePower - steady1.ePower) < 1e-6, `Enemy ePower must be unchanged: steady=${steady1.ePower}, hold=${holdP1.ePower}`);
  assert.ok(Math.abs(holdP1.pAtkMod - steady1.pAtkMod * 0.8) < 1e-6, `Holder pAtkMod must be ×0.8: ${holdP1.pAtkMod}`);
  assert.ok(Math.abs(holdP1.pPower - steady1.pPower * 0.8) < 1e-6, `Holder pPower must be ×0.8`);
  assert.ok(Math.abs(holdP1.pCasMod - steady1.pCasMod * 0.6) < 1e-6, `Holder pCasMod must be ×0.6: ${holdP1.pCasMod}`);

  const steady10 = runRounds('steady', 'player', 10);
  const holdP10 = runRounds('hold', 'player', 10);
  const casRatio = holdP10.totalPLoss / Math.max(1, steady10.totalPLoss);
  const atkRatio = holdP10.totalELoss / Math.max(1, steady10.totalELoss);
  assert.ok(casRatio > 0.52 && casRatio < 0.68, `10-round player casualty ratio must reflect single ×0.6 (~0.60), not 0.36; got ${casRatio.toFixed(3)} (${holdP10.totalPLoss}/${steady10.totalPLoss})`);
  assert.ok(atkRatio > 0.72 && atkRatio < 0.88, `10-round enemy casualty ratio must reflect holder atk ×0.8 (~0.80); got ${atkRatio.toFixed(3)} (${holdP10.totalELoss}/${steady10.totalELoss})`);

  // Symmetric check for NPC enemy holding deep forest
  const steadyE1 = runRounds('steady', 'enemy', 1).first;
  const holdE1 = runRounds('hold', 'enemy', 1).first;
  assert.equal(holdE1.effEnemyHold, true);
  assert.equal(holdE1.pAtkMod, 1.0, 'Player attack mod must stay 1.0 when NPC holds');
  assert.ok(Math.abs(holdE1.pPower - steadyE1.pPower) < 1e-6, 'Player pPower must be unchanged when NPC holds');
  assert.ok(Math.abs(holdE1.eAtkMod - steadyE1.eAtkMod * 0.8) < 1e-6);
  assert.ok(Math.abs(holdE1.eCasMod - steadyE1.eCasMod * 0.6) < 1e-6);

  console.log(`[PASS] Check 3: Single ×0.6 math verified — 10-round pLoss hold=${holdP10.totalPLoss} vs steady=${steady10.totalPLoss} (ratio=${casRatio.toFixed(2)}), eLoss hold=${holdP10.totalELoss} vs steady=${steady10.totalELoss} (ratio=${atkRatio.toFixed(2)}), ePower unchanged=${steady1.ePower.toFixed(1)}`);
}

// =========================================================================
// Check 4: Legacy save with illegal stance='hold' reverts to 'steady'
// =========================================================================
{
  const { sim, actors } = createWorld(4004);
  const plainsProv = findTileByPredicate(sim, (p) => p.terrain_id === 0);
  const p = makeUnit('p_leg', 'player', plainsProv.id, 80);
  const e = makeUnit('e_leg', 'jieyi', plainsProv.id, 80);
  actors.actors.push(p, e);
  actors._startCombat(p, e, { attackerSide: 'player', isVillageAttack: true });
  const cb = actors.getCombatAtProv(plainsProv.id);

  // Export and forge legacy save (stance: 'hold', missing attackerSide & bridgeDefenseMeta)
  const legacySave = actors.exportActorsState();
  legacySave.combatState.stance = 'hold';
  legacySave.combatState.activeCmd = 'cmd_hold_pass';
  delete legacySave.combatState.attackerSide;
  delete legacySave.combatState.defenderSide;
  delete legacySave.combatState.bridgeDefenseMeta;

  const actors2 = new window.HedongActors.ActorsManager(sim, null);
  actors2.importActorsState(legacySave);
  const cb2 = actors2.getCombatAtProv(plainsProv.id);
  assert.equal(cb2.stance, 'steady', 'Legacy illegal hold stance must revert to steady on restore');
  assert.equal(cb2.activeCmd, null, 'Legacy illegal cmd_hold_pass must clear on restore');

  // Force illegal hold again right before tick to verify per-round re-check!
  cb2.stance = 'hold';
  cb2.activeCmd = 'cmd_hold_pass';
  actors2._tickSingleCombatDay(cb2);
  assert.equal(cb2.stance, 'steady', 'Per-round check must revert illegal hold stance');
  assert.equal(cb2.lastRoundSummary.effHold, false);
  assert.equal(cb2.lastRoundSummary.pAtkMod, 1.0);
  assert.equal(cb2.lastRoundSummary.pCasMod, 1.0);
  assert.equal(cb2.lastRoundSummary.eAtkMod, 1.0);

  console.log('[PASS] Check 4: Legacy save illegal hold stance reverted on restore and blocked on every round tick');
}

// =========================================================================
// Check 5: Re-run 122-man army declaring war from home (4545) -> cap_jieyi
// =========================================================================
function run122AttackJieyi(label, unitSpec) {
  const { sim, actors, ps } = createWorld(145065);
  const jieyi = sim.settlementById.get('cap_jieyi');
  const jieyiProv = sim.provById.get(jieyi.anchor_id);
  ps.tier = 3;
  sim.households.core = 400;
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 6000;

  const atk = actors.mobilizeMilitia(ps.anchor_id, 122, false, { sourceSettlementId: 'player_main' });
  atk.unitKey = unitSpec.unitKey;
  atk.archerCount = unitSpec.archerCount;
  atk.morale = unitSpec.morale;
  atk.maxMorale = unitSpec.morale;
  actors.selectedActorId = atk.id;
  const res = actors.attackVillage(jieyi.id, { mode: 'formal' });
  assert.equal(res.ok, true, res.msg);

  let siegeStartDay = null;
  let siegeDays = 0;
  let initialDefHp = 0;
  let peakDefHp = 0;
  let initialAtkHp = 0;
  let holdRejectCount = 0;
  let trackedCb = null;
  let outcome = 'ongoing';

  for (let d = 1; d <= 90; d++) {
    if (actors.combats.length === 0 && actors.actors.includes(atk) && atk.hp > 0 && atk.provId !== jieyi.anchor_id && (!atk.path || atk.path.length === 0)) {
      actors.selectedActorId = atk.id;
      actors.attackVillage(jieyi.id, { mode: 'formal' });
    }
    const preCb = actors.combats.find((c) => c.targetSettlement?.id === jieyi.id);
    if (preCb) {
      if (!trackedCb) {
        trackedCb = preCb;
        siegeStartDay = sim.totalDays;
        initialAtkHp = preCb.player.hp;
        initialDefHp = preCb.enemy.hp;
      }
      // Every combat day, verify hold is strictly disallowed for attacking player!
      const elig = actors.getHoldPassEligibility(preCb, 'player');
      assert.equal(elig.ok, false, `122-man attack on Jieyi must NEVER allow hold (day ${d})`);
      assert.equal(elig.reasonCode, 'siege_attacker');
      assert.equal(actors.setCombatStance('hold', preCb.id).ok, false);
      assert.equal(actors.issueCombatCommand('cmd_hold_pass', preCb.id).ok, false);
      holdRejectCount += 1;
    }

    advanceDay(sim, actors);

    const cb = actors.combats.find((c) => c.targetSettlement?.id === jieyi.id);
    if (cb) {
      if (!trackedCb) {
        trackedCb = cb;
        siegeStartDay = sim.totalDays;
        initialAtkHp = cb.player.hp;
        initialDefHp = cb.enemy.hp;
      }
      siegeDays = cb.day;
      peakDefHp = Math.max(peakDefHp, cb.enemy.hp);
      if (cb.lastRoundSummary) {
        assert.equal(cb.lastRoundSummary.effHold, false, 'effHold must be false during Jieyi siege');
      }
    }
    if (jieyi.owner === 'player') {
      outcome = 'player_win';
      break;
    }
    const atkAlive = actors.actors.find((a) => a.id === atk.id && a.hp > 0);
    if (siegeStartDay !== null && !cb) {
      outcome = jieyi.owner === 'player' ? 'player_win' : (atkAlive ? 'repelled_survived' : 'attacker_wiped');
      break;
    }
    if (!atkAlive && !cb) {
      outcome = 'attacker_wiped_enroute';
      break;
    }
  }

  const atkRemaining = actors.actors.find((a) => a.id === atk.id)?.hp || 0;
  const finalDays = trackedCb ? trackedCb.day : siegeDays;
  const pKIA = trackedCb ? (trackedCb.totalPlayerKIA || 0) : (122 - atkRemaining);
  const eKIA = trackedCb ? (trackedCb.totalEnemyKIA || 0) : 0;
  const defEndHp = trackedCb ? Math.max(0, Math.round(trackedCb.enemy?.hp || 0)) : '?';
  const defEndMor = trackedCb ? Math.round(trackedCb.enemy?.morale || 0) : '?';
  console.log(`[REPORT] 122人攻解邑 (${label}) | 解邑地形=${sim.getTerrainName(jieyiProv.terrain_id)}(tid=${jieyiProv.terrain_id}) | hold拦截=${holdRejectCount}次 | 结果=${outcome} | 开战=D${siegeStartDay} 持续=${finalDays}日 | 开战攻防=${initialAtkHp} vs ${initialDefHp}(峰值${peakDefHp}) | 我方战损=${pKIA}(余${atkRemaining}) | 守军战损=${eKIA}(余${defEndHp}人/士气${defEndMor})`);
  assert.ok(holdRejectCount > 0 || siegeStartDay !== null, 'Must actually engage Jieyi siege');
}

run122AttackJieyi('青铜步弓 98步+24弓 士气80', { unitKey: 'unit_inf_bronze', archerCount: 24, morale: 80 });
run122AttackJieyi('青铜重弓 62步+60弓 士气80', { unitKey: 'unit_inf_bronze', archerCount: 60, morale: 80 });
run122AttackJieyi('纯青铜步兵 122人 士气80', { unitKey: 'unit_inf_bronze', archerCount: 0, morale: 80 });
run122AttackJieyi('乡勇步弓 98乡+24弓 士气60', { unitKey: 'unit_militia_wood', archerCount: 24, morale: 60 });

console.log('ALL HOLD-PASS FIX VERIFICATION CHECKS PASSED!');
