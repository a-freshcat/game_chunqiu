const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

global.window = global;
global.performance = { now: () => 0 };

// Minimal DOM & localStorage harness to verify ui_hud loadSlot atomic sandbox + rollback
function createDomAndStorage() {
  const store = new Map();
  const noop = () => {};
  const parentStub = {
    style: {},
    addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
    querySelectorAll: () => [],
  };
  const makeEl = (id = '') => {
    const el = {
      id,
      parentElement: parentStub,
      style: {},
      dataset: {},
      classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
      attributes: {},
      children: [],
      textContent: '',
      innerHTML: '',
      value: 'smart',
      hidden: false,
      disabled: false,
      title: '',
      clientWidth: 1280,
      clientHeight: 800,
      closest: () => null,
      contains: () => false,
      setAttribute: noop,
      getAttribute: () => null,
      addEventListener: noop,
      querySelectorAll: () => [],
      querySelector: () => null,
      getContext: () => ({
        save: noop, restore: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
        beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop,
        fill: noop, stroke: noop, translate: noop, scale: noop, drawImage: noop,
        setLineDash: noop, measureText: () => ({ width: 20 }), fillText: noop,
        createRadialGradient: () => ({ addColorStop: noop }),
        createImageData: (w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        getImageData: (_x, _y, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: noop,
      }),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
    };
    return el;
  };
  const els = new Map();
  global.document = {
    body: makeEl('body'),
    fullscreenElement: null,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    querySelectorAll: () => [],
    addEventListener: noop,
  };
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  global.window.addEventListener = noop;
  global.window.removeEventListener = noop;
  global.Audio = class {
    constructor() { this.loop = false; this.volume = 0; }
    play() { return Promise.resolve(); }
    pause() {}
    addEventListener() {}
  };
  global.Image = class {
    set src(_) { if (this.onload) setImmediate(this.onload); }
  };
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = noop;
  return { store, els };
}

createDomAndStorage();

for (const f of [
  path.join(DATA_DIR, 'balance_config_v5.js'),
  path.join(DATA_DIR, 'provinces_v5_meta.js'),
  path.join(DATA_DIR, 'atlas_v5.js'),
  path.join(DATA_DIR, 'events_v5_108.js'),
  path.join(JS_DIR, 'sim_engine.js'),
  path.join(JS_DIR, 'audio_sfx.js'),
  path.join(JS_DIR, 'actors_combat.js'),
  path.join(JS_DIR, 'events_engine.js'),
  path.join(JS_DIR, 'map_renderer.js'),
  path.join(JS_DIR, 'ui_hud.js'),
]) {
  vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: f });
}

function createGame(route = 'farm', diff = 'easy') {
  const sim = new global.HedongSim.SimEngine(global.BALANCE_CONFIG_V5, global.PROVINCES_V5_META);
  sim.initCampaign(route, diff);
  const actorsMgr = new global.HedongActors.ActorsManager(sim, null);
  const eventEngine = new global.HedongEvents.EventEngine(sim, actorsMgr, null);
  return { sim, actorsMgr, eventEngine };
}

function testSaveLoadCrossCampaignZeroContaminationAndAtomicRollback() {
  // Campaign A with custom v_new_* branch, road, and migrated nomad camp
  const gA = createGame('farm', 'easy');
  const candA = gA.sim.findBestFoundingCandidate();
  const psA = gA.sim.foundSettlement(candA, 'player');
  gA.actorsMgr.ensurePlayerStarterScout();
  gA.sim.households.core = 14;
  gA.sim.resources.grain = 999;
  gA.sim.resources.wood = 400;
  gA.sim.year = 4;

  // Build road + migrate nomad camp + discover nomad camp #1 + found a v_new_* kin branch
  const wildSpot = [...gA.sim.provById.values()].find((p) => gA.sim.validateFoundingTile(p.id, true).ok && !gA.sim.settlements.some((s) => s.is_reserved_slot && s.anchor_id === p.id));
  assert.ok(wildSpot, 'found non-slot wild tile for v_new_* branch A');
  const kinResA = gA.sim.foundKinBranchVillage(wildSpot.id, '宗branch_A');
  assert.ok(kinResA.ok && kinResA.settlement.id.startsWith('v_new_'), 'created v_new_* settlement in Save A');
  const branchAId = kinResA.settlement.id;

  const nc0 = gA.sim.nomadCamps[0];
  nc0.discoveredByPlayer = true;
  nc0.roam_radius_px = 188;
  const oldNc0Anchor = nc0.anchor_id;
  const nbPick = gA.sim.provById.get(oldNc0Anchor).neighbors.find((n) => n.crossing !== 'river' && gA.sim.provById.get(n.id)?.passable && !gA.sim.provById.get(n.id)?.settlement_id);
  if (nbPick) {
    gA.sim.provById.get(oldNc0Anchor).kind = 'wild_tile';
    gA.sim.provById.get(nbPick.id).kind = 'tribe';
    nc0.anchor_id = nbPick.id;
  }
  const roadProvsA = new Set(Array.from(gA.sim.provById.values()).filter((p) => p.is_official_road).map((p) => p.id));
  const saveA = {
    sim: gA.sim.exportState(),
    actors: gA.actorsMgr.exportActorsState(),
    events: gA.eventEngine.exportState(),
  };
  assert.strictEqual(saveA.sim.version, 'v7.2', 'exportState uses v7.2 version');

  // Campaign B with distinct random villages and a DIFFERENT v_new_* branch B
  const gB = createGame('farm', 'easy');
  const candB = gB.sim.findBestFoundingCandidate();
  gB.sim.foundSettlement(candB, 'player');
  gB.sim.households.core = 14;
  gB.sim.resources.grain = 650;
  gB.sim.year = 2;
  const wildSpotB = [...gB.sim.provById.values()].find((p) => gB.sim.validateFoundingTile(p.id, true).ok && !gB.sim.settlements.some((s) => s.is_reserved_slot && s.anchor_id === p.id) && p.id !== wildSpot.id);
  const kinResB = gB.sim.foundKinBranchVillage(wildSpotB.id, '宗branch_B');
  assert.ok(kinResB.ok && kinResB.settlement.id.startsWith('v_new_'), 'created v_new_* settlement in Save B');
  const branchBId = kinResB.settlement.id;
  const saveB = {
    sim: gB.sim.exportState(),
    actors: gB.actorsMgr.exportActorsState(),
    events: gB.eventEngine.exportState(),
  };

  // Load A onto live gB -> must purge branchBId, keep branchAId, match A roads only, match nomad anchors
  assert.strictEqual(gB.sim.importState(saveA.sim), true);
  assert.strictEqual(gB.actorsMgr.importActorsState(saveA.actors), true);
  assert.strictEqual(Boolean(gB.sim.settlementById.get(branchAId)), true, 'Save A branch exists after load A');
  assert.strictEqual(Boolean(gB.sim.settlementById.get(branchBId)), false, 'Save B ghost v_new_* must be purged on load A');
  for (const tid of kinResB.settlement.tiles) {
    assert.notStrictEqual(gB.sim.provById.get(tid).settlement_id, branchBId, 'no ghost settlement_id left on province');
  }
  const loadedRoadProvs = new Set(Array.from(gB.sim.provById.values()).filter((p) => p.is_official_road).map((p) => p.id));
  assert.strictEqual(loadedRoadProvs.size, roadProvsA.size, 'loaded official roads count matches Save A without superposition');
  for (const pid of loadedRoadProvs) assert.ok(roadProvsA.has(pid), `road prov ${pid} belongs solely to Save A`);
  assert.strictEqual(gB.sim.nomadCamps[0].roam_radius_px, 188, 'roam_radius_px preserved');
  assert.strictEqual(gB.sim.nomadCamps[0].discoveredByPlayer, true, 'nomad discovered preserved');
  assert.strictEqual(gB.sim.provById.get(gB.sim.nomadCamps[0].anchor_id).kind, 'tribe', 'current nomad anchor kind is tribe');
  if (nbPick) {
    assert.notStrictEqual(gB.sim.provById.get(oldNc0Anchor).kind, 'tribe', 'old migrated nomad tile no longer marked tribe');
  }

  // Test loadSlot atomic rollback on corrupted save via full HedongHUD controller
  const ctrl = global.HedongHUD.createGameController('farm', 'easy');
  const p0 = ctrl.sim.findBestFoundingCandidate();
  ctrl.sim.foundSettlement(p0, 'player');
  ctrl.sim.adjustLabor('recon', 1);
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: true });
  ctrl.actorsMgr.ensurePlayerStarterScout();
  ctrl.sim.year = 9;
  ctrl.sim.resources.grain = 777;
  ctrl.saveSlot('1', true);

  // Write corrupted save (missing heir) to slot 2
  global.localStorage.setItem('hedong_v5_save_2', JSON.stringify({
    sim: { ...saveB.sim, heir: null },
    actors: saveB.actors,
    events: saveB.events,
  }));
  const okBad = ctrl.loadSlot('2');
  assert.strictEqual(okBad, false, 'loadSlot rejects corrupt save missing heir');
  assert.strictEqual(ctrl.sim.year, 9, 'live sim year preserved on corrupt load rollback');
  assert.strictEqual(ctrl.sim.resources.grain, 777, 'live grain preserved on corrupt load rollback');

  // Corrupt actor payload must also abort before mutating live sim
  global.localStorage.setItem('hedong_v5_save_3', JSON.stringify({
    sim: saveB.sim,
    actors: { bad: true },
    events: saveB.events,
  }));
  const okBadActors = ctrl.loadSlot('3');
  assert.strictEqual(okBadActors, false, 'loadSlot rejects corrupt actors before mutating sim');
  assert.strictEqual(ctrl.sim.year, 9, 'live sim untouched when actors payload invalid');

  console.log('[PASS] Fix #1/#3/#11: A/B cross-save clean rebuild (no ghost villages, no road overlap, nomad kind) & atomic rollback OK');
}

function testCombatAndPendingModalsSaveRestoreAndMutualWipe() {
  const { sim, actorsMgr, eventEngine } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 20, false);
  const targetS = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  army.provId = targetS.anchor_id;
  assert.strictEqual(actorsMgr._beginVillageSiege(army, targetS), true);
  actorsMgr.issueCombatCommand('cmd_hold_pass');
  assert.ok(actorsMgr.combat && actorsMgr.combat.day === 2 && actorsMgr.combat.cooldowns.cmd_hold_pass === 2, 'combat state populated');

  eventEngine.triggerEventById('EVT_AGR_01', targetS.id);
  actorsMgr.pendingConquest = { settlement: targetS };
  actorsMgr.pendingProtectorEvent = { settlement: targetS, bribeWealth: 50 };
  const raider = actorsMgr.spawnCrisisRaider('di_invasion');
  actorsMgr.pendingThreat = { settlement: ps, enemy: raider, dist: 2, prov: sim.provById.get(raider.provId) };

  const pack = {
    sim: sim.exportState(),
    actors: actorsMgr.exportActorsState(),
    events: eventEngine.exportState(),
  };

  const g2 = createGame();
  assert.strictEqual(g2.sim.importState(pack.sim), true);
  assert.strictEqual(g2.actorsMgr.importActorsState(pack.actors), true);
  g2.eventEngine.importState(pack.events);

  assert.ok(g2.actorsMgr.combat, 'combat restored on import');
  assert.strictEqual(g2.actorsMgr.combat.day, 2, 'combat day restored');
  assert.strictEqual(g2.actorsMgr.combat.cooldowns.cmd_hold_pass, 2, 'combat cooldowns restored');
  assert.strictEqual(g2.actorsMgr.combat.player, g2.actorsMgr.actors.find((a) => a.id === army.id), 'combat.player re-bound to live actor');
  assert.strictEqual(g2.actorsMgr.combat.targetSettlement, g2.sim.settlementById.get(targetS.id), 'combat.targetSettlement re-bound');
  assert.ok(g2.actorsMgr.pendingConquest?.settlement === g2.sim.settlementById.get(targetS.id), 'pendingConquest re-bound');
  assert.ok(g2.actorsMgr.pendingProtectorEvent?.settlement === g2.sim.settlementById.get(targetS.id), 'pendingProtectorEvent re-bound');
  assert.ok(g2.actorsMgr.pendingThreat?.enemy === g2.actorsMgr.actors.find((a) => a.id === raider.id), 'pendingThreat re-bound');
  assert.ok(g2.eventEngine.pendingEvent?.event?.id === 'EVT_AGR_01', 'pendingEvent restored');

  // Legacy save without combatState clears orphan village_defender
  delete pack.actors.combatState;
  const gLegacy = createGame();
  gLegacy.sim.importState(pack.sim);
  gLegacy.actorsMgr.importActorsState(pack.actors);
  assert.strictEqual(gLegacy.actorsMgr.actors.some((a) => a.role === 'village_defender'), false, 'orphan village_defender removed on legacy load without combat');

  // Mutual wipe (#8): both at hp=1 -> both removed, no conquest awarded, 0-HP orderMove rejected
  g2.actorsMgr.pendingConquest = null;
  g2.actorsMgr.pendingProtectorEvent = null;
  g2.actorsMgr.pendingThreat = null;
  g2.actorsMgr.combat.player.hp = 1;
  g2.actorsMgr.combat.enemy.hp = 1;
  g2.actorsMgr._tickCombatDay();
  assert.strictEqual(g2.actorsMgr.combat, null, 'mutual wipe ends combat');
  assert.strictEqual(g2.actorsMgr.pendingConquest, null, 'mutual wipe does NOT grant pendingConquest');
  assert.strictEqual(g2.actorsMgr.actors.some((a) => a.id === army.id), false, 'dead player army removed');
  assert.strictEqual(g2.actorsMgr.orderMove(army.id, ps.anchor_id).ok, false, '0-HP unit rejected by orderMove');

  console.log('[PASS] Fix #2/#8: Combat + 4 pending modals save/restore, orphan defender purge, mutual wipe & 0-HP guard OK');
}

function testNoFriendlyFireSameDayCombatAndJieyiScout() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 60, false);
  const t1 = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  sim.prestige = 300;
  sim.settlementRelations[t1.id] = 80;
  sim.households.core = 60;

  sim.grantCasusBelli(t1.id, '边境摩擦', 360, 'test');
  assert.strictEqual(actorsMgr.attackVillage(t1.id).ok, true, 'attack ordered');
  assert.strictEqual(army.targetAttackSettlementId, t1.id);
  // Peaceful vassalize + purge clears attack order
  sim.settlementRelations[t1.id] = 85;
  assert.strictEqual(sim.vassalizePeacefully(t1.id).ok, true);
  actorsMgr.purgeSettlementFormerUnits(t1.id);
  assert.strictEqual(army.targetAttackSettlementId, null, 'purge clears targetAttackSettlementId after vassalization');
  assert.strictEqual(actorsMgr._beginVillageSiege(army, t1), false, 'cannot begin siege against own vassal');

  // Same-day combat guard: village siege starting during stepDay() prevents same-day field combat overwrite
  const t2 = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && s.id !== t1.id);
  army.provId = t2.anchor_id;
  army.path = [];
  army.targetAttackSettlementId = t2.id;
  const extraEnemy = {
    id: 'extra_same_day_enemy', name: '同期野战敌军', faction: 'bandits', role: 'hostile',
    provId: t2.anchor_id, hp: 18, maxHp: 18, morale: 70, maxMorale: 70, path: [], stepProgress: 0,
  };
  actorsMgr.actors.push(extraEnemy);
  actorsMgr.stepDay();
  assert.ok(actorsMgr.combat && actorsMgr.combat.isVillageAttack && actorsMgr.combat.targetSettlement.id === t2.id, 'same-day combat locked to village siege without overwrite');
  actorsMgr.combat = null;
  actorsMgr._removeActor(extraEnemy.id);

  // Fix #7: hostile Jieyi town_scout never targets ai_jieyi_patrol
  sim.diplomacy.jieyi = 'hostile';
  const townScout = actorsMgr.actors.find((a) => a.role === 'town_scout');
  const patrol = actorsMgr.actors.find((a) => a.id === 'ai_jieyi_patrol');
  assert.ok(townScout && patrol, 'Jieyi town scout and patrol present');
  townScout.provId = patrol.provId;
  townScout.monitoredEnemyId = null;
  patrol.priorityOrder = true;
  patrol.path = [ps.anchor_id];
  assert.strictEqual(actorsMgr._isHostileToObserver(townScout, patrol), false, 'Jieyi town scout does NOT see Jieyi patrol as enemy');
  actorsMgr._updateScouts();
  assert.notStrictEqual(townScout.monitoredEnemyId, patrol.id, 'monitoredEnemyId never set to friendly patrol');
  assert.deepStrictEqual(patrol.path, [ps.anchor_id], 'priority patrol path not overwritten by town scout');

  console.log('[PASS] Fix #4/#7: Vassalize clears siege target, siege rejects own vassal, hostile Jieyi scout never targets self OK');
}

function testRuinsCaravanRaiderRebuildAndExpansion() {
  const { sim, actorsMgr } = createGame();
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  sim.revealAroundProvs([ps.anchor_id], 25, true);
  const t1 = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  sim.revealAroundProvs([t1.anchor_id], 3, true);
  sim.resources.grain = 400;
  sim.resources.wealth = 300;
  sim.resources.salt = 60;

  // Dispatch manual caravan + mercenary raider + fabricate CB + spy mission against t1, then raze t1
  const cRes = actorsMgr.dispatchPlayerCaravan(t1.id, 'grain');
  assert.strictEqual(cRes.ok, true, 'caravan dispatched to t1');
  const grainAfterSpend = sim.resources.grain;

  assert.strictEqual(sim.startFabricateCb(t1.id).ok, true, 'CB fabrication started');
  const stealable = sim.getStealableTechs(t1.id);
  if (stealable.length > 0) sim.startTechStealMission(t1.id, stealable[0].key_id, false);
  sim.flags.targetDefenseDebuff[t1.id] = 0.25;

  // Raze t1 to 0 households
  const razeRes = sim.resolveConquestChoice(t1.id, 'enslave');
  assert.strictEqual(razeRes.ok, true, 't1 razed');
  assert.strictEqual(t1.is_reserved_slot, true);
  assert.strictEqual(t1.households, 0);

  // Caravan must detect razed t1 and abort-return safely with grain refund
  actorsMgr._syncCaravanState(cRes.caravan);
  assert.strictEqual(cRes.caravan.abortedRefund, true, 'caravan aborts outbound upon target razing');
  assert.strictEqual(cRes.caravan.caravanState, 'returning', 'caravan flips to returning');
  for (let d = 0; d < 60; d++) {
    sim.day++; sim.totalDays++;
    actorsMgr.stepDay();
    if (!actorsMgr.actors.includes(cRes.caravan)) break;
  }
  assert.ok(sim.resources.grain >= grainAfterSpend + cRes.caravan.tradeSpec.cost, 'aborted caravan refunded outbound grain');

  // Mercenary raider sent to razed t1 must NOT resurrect t1.households from 0 to 22!
  // Remove unrelated roaming hostiles first so random wanderers cannot trigger pendingThreat and halt stepDay deterministically
  actorsMgr._removeActorsWhere((a) => a.role === 'hostile');
  actorsMgr.pendingThreat = null;
  const merc = {
    id: 'test_merc_ruin',
    name: '测试狄骑',
    faction: 'di_tribes',
    role: 'mercenary_raider',
    unitKey: 'unit_nomad',
    provId: t1.anchor_id,
    hp: 20, maxHp: 20, morale: 75, maxMorale: 75,
    targetSettlementId: t1.id,
    path: [], stepProgress: 0,
  };
  actorsMgr.actors.push(merc);
  actorsMgr.stepDay();
  assert.strictEqual(actorsMgr.pendingThreat, null, 'stepDay executed cleanly without unrelated pendingThreat interruption');
  assert.strictEqual(t1.households, 0, 'razed ruin households remains 0 (no 25-3=22 resurrection)');
  assert.strictEqual(actorsMgr.actors.includes(merc), false, 'mercenary raider withdrew cleanly from ruin');

  // Rebuild on razed t1 slot -> must purge stale debuffs/CB/jobs and stepDailyTimers must drop old targetEntityUid jobs
  sim.households.core = 12;
  const rebuilt = sim.foundSettlement(t1.anchor_id, 'neutral', '再生新聚', 5, { requireWater: false });
  assert.ok(rebuilt, 'rebuilt on razed slot');
  assert.strictEqual(sim.flags.targetDefenseDebuff[t1.id], undefined, 'rebuild cleared old targetDefenseDebuff');
  sim.totalDays += 35;
  const tm = sim.stepDailyTimers();
  assert.strictEqual(tm.completedCbs.length, 0, 'stale CB fabrication on previous entity must NOT complete on rebuilt village');
  assert.strictEqual(sim.getCasusBelli(t1.id), null, 'rebuilt village inherits zero stale CB');

  // Fix #20: expansion near nomadCamp anchor must NEVER claim nomadCamp anchor tile
  const nc = sim.nomadCamps[0];
  const ncProv = sim.provById.get(nc.anchor_id);
  const adjSpot = ncProv.neighbors
    .map((n) => sim.provById.get(n.id))
    .find((np) => np && np.passable && np.terrain_id <= 3 && !np.settlement_id);
  if (adjSpot) {
    // Place far enough from other villages if valid, or test claim filtering directly
    const val = sim.validateFoundingTile(nc.anchor_id, false);
    assert.strictEqual(val.ok, false, 'validateFoundingTile blocks founding directly on nomad anchor');
  }

  console.log('[PASS] Fix #5/#6/#20/#22: Caravan refund on ruin, no 0-hh resurrection, rebuild purges old entity state, nomad protected OK');
}

function testHunterStuckFixAndBanditRouteCaravans() {
  // Fix #12/#13: Hunter fractional steps never false-trigger stuckDays
  const g1 = createGame('farm', 'easy');
  const p = g1.sim.findBestFoundingCandidate();
  g1.sim.foundSettlement(p, 'player');
  g1.sim.adjustLabor('farm', -1);
  g1.sim.adjustLabor('recon', 1);
  g1.actorsMgr.syncPlayerReconUnits({ quiet: true });
  const sc = g1.actorsMgr.ensurePlayerStarterScout();
  assert.strictEqual(g1.actorsMgr.autoExploreWithScout(false).ok, true);
  for (let d = 0; d < 12; d++) {
    g1.sim.day++; g1.sim.totalDays++;
    g1.actorsMgr.stepDay();
    assert.ok((sc.stuckDays || 0) <= 1, `hunter stuckDays=${sc.stuckDays} must not false-trigger while advancing fractionally`);
  }

  // Fix #14/#15: Bandit start (v_zhongzuo in chariot_forbidden mountains) can dispatch both manual & auto caravans!
  const gB = createGame('bandit', 'easy');
  const zz = gB.sim.settlementById.get(gB.sim.playerSettlementId);
  assert.ok(zz && zz.id === 'v_zhongzuo', 'bandit route starts at 中左匪谷');
  gB.sim.revealAroundProvs([zz.anchor_id], 15, true);
  const targetVillage = gB.sim.settlements.find((s) => !s.is_reserved_slot && s.id !== zz.id && s.kind !== 'bandit' && !gB.sim.isSettlementHostile(s));
  assert.ok(targetVillage, 'found non-hostile target from bandit start');

  // Heavy war chariot must STILL fail on Zhongtiao chariot_forbidden pass; pack caravan succeeds!
  const valleyTile = [...gB.sim.provById.values()].find((pr) => pr.chariot_forbidden && !pr.is_official_road);
  assert.ok(valleyTile, 'Zhongtiao chariot_forbidden tile exists');
  assert.deepStrictEqual(
    gB.actorsMgr.findPathAStar(zz.anchor_id, valleyTile.id, true),
    [],
    'heavy war chariot remains blocked on unpaved chariot_forbidden pass'
  );

  const manualBanditCaravan = gB.actorsMgr.dispatchPlayerCaravan(targetVillage.id, 'grain');
  assert.strictEqual(manualBanditCaravan.ok, true, 'bandit route pack caravan escapes mountain pass cleanly');

  // Auto caravan also works on bandit route & tracks migrated nomad_band dynamically
  const ncBand = gB.sim.nomadCamps.find((c) => c.nomadType === 'nomad_band' || c.tier === 1);
  if (ncBand) ncBand.discoveredByPlayer = true;
  gB.sim.adjustLabor('farm', -1);
  gB.sim.adjustLabor('trade', 1);
  gB.sim.resources.salt = 25;
  gB.sim.resources.grain = 450;
  gB.sim.setTradeConfig({ buyGoal: 'salt', sellCargo: 'grain', routePref: 'smart' });
  if (ncBand) gB.sim.setTradeConfig({ priorityTargetId: ncBand.id });

  gB.actorsMgr.stepDay();
  const autoC = gB.actorsMgr.actors.find((a) => a.role === 'player_caravan' && a.isAutoCaravan);
  assert.ok(autoC, 'auto caravan spawned on bandit route');
  if (ncBand && autoC.targetNomadId === ncBand.id) {
    const newBandTile = gB.sim.provById.get(ncBand.anchor_id).neighbors.find((n) => n.crossing !== 'river' && gB.sim.provById.get(n.id)?.passable);
    if (newBandTile) {
      ncBand.anchor_id = newBandTile.id;
      gB.actorsMgr._syncCaravanState(autoC);
      assert.strictEqual(autoC.targetAnchorId, newBandTile.id, 'caravan dynamically updates targetAnchorId when nomad_band migrates');
    }
  }

  console.log('[PASS] Fix #12/#13/#14/#15: Hunter fractional stuck fixed, bandit route pack caravans unblocked (chariots stayed blocked) & dynamic nomad tracking OK');
}

testSaveLoadCrossCampaignZeroContaminationAndAtomicRollback();
testCombatAndPendingModalsSaveRestoreAndMutualWipe();
testNoFriendlyFireSameDayCombatAndJieyiScout();
testRuinsCaravanRaiderRebuildAndExpansion();
testHunterStuckFixAndBanditRouteCaravans();
console.log('ALL V6.4a BATCH 1 AUDIT FIXES (15 ITEMS) PASSED!');
