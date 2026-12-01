const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

global.window = global;
global.performance = { now: () => 0 };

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
    const listeners = new Map();
    return {
      id,
      parentElement: parentStub,
      style: {},
      dataset: {},
      classList: {
        _set: new Set(),
        toggle(c, force) {
          if (force === undefined) {
            if (this._set.has(c)) { this._set.delete(c); return false; }
            this._set.add(c); return true;
          }
          if (force) this._set.add(c); else this._set.delete(c);
          return Boolean(force);
        },
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
      attributes: {},
      children: [],
      textContent: '',
      innerHTML: '',
      value: id === 'winter-labor-select' ? 'craft' : (id === 'new-pop-slot-select' ? 'farm' : (id === 'talent-role-select' ? 'general' : 'smart')),
      checked: false,
      hidden: false,
      disabled: false,
      title: '',
      clientWidth: 1280,
      clientHeight: 800,
      closest: () => null,
      contains: () => false,
      setAttribute: noop,
      getAttribute: () => null,
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev) {
        const evt = { stopPropagation: noop, target: this, currentTarget: this };
        const list = [...(listeners.get(ev) || [])];
        for (const fn of list) fn(evt);
      },
      click() {
        const evt = { stopPropagation: noop, target: this, currentTarget: this };
        if (typeof this.onclick === 'function') this.onclick(evt);
        const list = [...(listeners.get('click') || [])];
        for (const fn of list) fn(evt);
      },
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
    querySelector: () => null,
    addEventListener: noop,
  };
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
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

const { els } = createDomAndStorage();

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

function createFoundedCtrl(route = 'farm') {
  localStorage.clear();
  els.clear();
  const ctrl = global.HedongHUD.createGameController(route, 'easy');
  const { sim, actorsMgr } = ctrl;
  if (sim.phase === 'founding') {
    const cand = sim.findBestFoundingCandidate();
    sim.foundSettlement(cand, 'player');
    actorsMgr.syncPlayerReconUnits({ quiet: true });
  }
  return ctrl;
}

function test1PatrolLaborDecoupling() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // Blocked before T4
  assert.strictEqual(sim.adjustLabor('patrol', 1), false, 'patrol labor locked before T4');
  assert.strictEqual(sim.labor.patrol, 0);

  // Advance to T4 with 100 households & 2 recon
  ps.tier = 4;
  sim.households.core = 100;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.labor.farm = 40;
  sim.labor.craft = 10;
  sim.labor.water = 5;
  sim.labor.guard = 0;
  sim.labor.road = 0;
  sim.labor.trade = 0;
  sim.labor.salt = 0;
  sim.labor.recon = 2;
  sim.labor.patrol = 0;
  sim.reconcileHouseholdsAndLabor();
  actorsMgr.syncPlayerReconUnits({ quiet: true });

  // Assign 12 households to permanent patrol guard slot
  assert.strictEqual(sim.adjustLabor('patrol', 12), true, 'T4 adjusts patrol labor +12');
  assert.strictEqual(sim.labor.patrol, 12, 'labor.patrol === 12');

  const guard = actorsMgr.getPatrolGuard();
  assert.ok(guard, 'player_patrol_guard spawned directly by labor.patrol');
  assert.strictEqual(guard.hp, 12, 'patrol guard hp === 12');
  assert.strictEqual(guard.leaderId, null, 'patrol guard starts with leaderId = null');

  // Check completely zero efficiency penalty from permanent patrol
  assert.strictEqual(sim.mobilizedHouseholds, 0, 'patrol guard does NOT count toward mobilizedHouseholds');
  assert.strictEqual(sim.getWorkEfficiency(), 1, '12 patrol guards keep 100% workEfficiency');

  // Check independent levy cap: floor((100 - 12 - 2) * 0.50) = 43
  assert.strictEqual(sim.getSettlementMaxArmyCap(ps), 43, 'levyCap = floor((100 - 12 - 2) * 0.5) = 43');
  const fc = sim.forecastSeason();
  assert.strictEqual(fc.patrolGrainCost, Math.round(12 * 1.2), 'standing patrol consumes 1.2 grain/soldier/season');

  // Stability equilibrium bonus (100 hh cap=15, 12/15 -> round(12/15 * 12) = +10)
  const eq = sim.computeStabilityEquilibrium();
  assert.strictEqual(eq.patrolBonus, 10, '12/15 patrol yields +10 homeland stability bonus');
  console.log('[PASS] T1 V7.2 Patrol labor decoupling (12/15 patrol, cap=43, eff=100%, grainCost=14)');
}

function test2IncrementalBatchLevyAndSeparateDisband() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 100;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.resources.grain = 400;
  sim.stability = 80;
  sim.labor.recon = 2;
  sim.reconcileHouseholdsAndLabor();
  sim.adjustLabor('patrol', 12);

  // Batch 1: levy 13 men
  const r1 = actorsMgr.draftMilitiaPolicy(13);
  assert.strictEqual(r1.ok, true, 'first batch levy 13 succeeded');
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement('player_main'), 13, 'deployed levy === 13');
  assert.ok(r1.grainCost < 30 && r1.grainCost >= 1, `proportional grainCost=${r1.grainCost} < 30`);

  // Draft status MUST remain in 'draft' mode with 30 remaining (never switched to disband!)
  const stMid = actorsMgr.getMainDraftStatus();
  assert.strictEqual(stMid.ok, true, 'can continue batch levying while 13/43 deployed');
  assert.strictEqual(stMid.mode, 'draft', 'mode stays draft (not disband)');
  assert.strictEqual(stMid.remaining, 30, 'remaining levy room === 30');

  // Batch 2 immediately (no cooldown lockout): levy +10 -> 23 men
  const r2 = actorsMgr.draftMilitiaPolicy(10);
  assert.strictEqual(r2.ok, true, 'second batch levy +10 succeeded back-to-back');
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement('player_main'), 23, 'deployed levy accumulated 13 -> 23');

  // Batch 3: levy remaining 20 -> 43/43 full
  const r3 = actorsMgr.draftMilitiaPolicy();
  assert.strictEqual(r3.ok, true, 'final batch filled up to 43/43');
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement('player_main'), 43, 'deployed levy reached full 43/43');

  const stFull = actorsMgr.getMainDraftStatus();
  assert.strictEqual(stFull.ok, false);
  assert.strictEqual(stFull.mode, 'full', '43/43 reports mode=full');

  // Top bar and UI button checks
  ctrl.refreshAll();
  assert.strictEqual(els.get('res-army-patrol').hidden, false, 'Top plaque shows patrol span at T4');
  assert.strictEqual(String(els.get('res-army-patrol-count').textContent), '12/15', 'Top plaque patrol count is 12/15');
  assert.strictEqual(els.get('res-army-levy').textContent, '征兵 43/43', 'Top plaque levy text is 征兵 43/43');
  assert.strictEqual(els.get('act-disband-levy').hidden, false, 'Secondary disband button visible when levy > 0');

  // Work efficiency affected ONLY by 43 levy (not 12 patrol): 1 - 0.5 * 43/100 = 0.785
  assert.strictEqual(sim.getWorkEfficiency(), 0.785, 'workEfficiency ignores 12 patrol and penalizes only 43 levy');

  // Separate Disband button releases ONLY levy, leaving patrol untouched
  const dRes = actorsMgr.disbandMainLevies();
  assert.strictEqual(dRes.ok, true);
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement('player_main'), 0, 'levy disbanded to 0');
  assert.strictEqual(actorsMgr.getPatrolGuard().hp, 12, '12 patrol guard untouched on levy disband');
  assert.strictEqual(sim.getWorkEfficiency(), 1, 'workEfficiency restored to 100%');
  ctrl.refreshAll();
  assert.strictEqual(els.get('act-disband-levy').hidden, true, 'disband button hides when 0 levy');
  console.log('[PASS] T2 Incremental batch levy (13+10+20=43), no lockout & separate disband');
}

function test3ZeroArmyDockHiddenAndNoPlaceholders() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  ctrl.refreshAll();
  assert.strictEqual(actorsMgr.getActiveCorpsList().length, 0);
  assert.strictEqual(els.get('commander-dock').hidden, true, 'commander-dock hidden at T1 when 0 armies');
  assert.strictEqual(els.get('commander-dock').innerHTML, '');

  // Even after upgrading to T4, if 0 patrol & 0 levy -> dock remains hidden!
  ps.tier = 4;
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();
  ctrl.refreshAll();
  assert.strictEqual(els.get('commander-dock').hidden, true, 'commander-dock stays hidden at T4 when 0 patrol & 0 levy');

  // Spawn 10 patrol -> dock opens with unified .army-corps-card and zero locked/empty placeholders
  sim.adjustLabor('patrol', 10);
  ctrl.refreshAll();
  const dockEl = els.get('commander-dock');
  assert.strictEqual(dockEl.hidden, false, 'dock opens when patrol exists');
  assert.ok(dockEl.innerHTML.includes('army-corps-card'), 'uses unified .army-corps-card');
  assert.ok(!dockEl.innerHTML.includes('未启用') && !dockEl.innerHTML.includes('待组建'), 'no persistent empty boxes rendered');

  // Remove patrol -> dock hides cleanly again
  sim.adjustLabor('patrol', -10);
  ctrl.refreshAll();
  assert.strictEqual(dockEl.hidden, true, 'dock re-hides cleanly when reduced back to 0');
  console.log('[PASS] T3 Zero-army dock auto-hides completely without legacy empty boxes');
}

function test4And5LeaderlessIsolationAndMutualExclusion() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 80;
  sim.lord.military = 10; // Would give +20 if leading!
  sim.prestige = 0; // +0 aura
  sim.resources.grain = 400;
  sim.reconcileHouseholdsAndLabor();
  // Also add a recruited general officer (+12 morale)
  sim.recruitedTalents.push({ id: 'leader_talent_0', name: '先轸门生', role: 'general', moraleBonus: 12, arrivedDay: 20 });

  // Spawn Patrol (10) & Levy (15) -> BOTH default to leaderId === null
  sim.adjustLabor('patrol', 10);
  actorsMgr.draftMilitiaPolicy(15);
  const guard = actorsMgr.getPatrolGuard();
  const levy = actorsMgr.getMainSettlementArmy();

  assert.strictEqual(guard.leaderId, null, 'Patrol guard starts with leaderId = null');
  assert.strictEqual(levy.leaderId, null, 'Main levy starts with leaderId = null');
  assert.strictEqual(guard.morale, 55, 'Leaderless patrol morale === base 55 (0 lord/general leak)');
  assert.strictEqual(levy.morale, 55, 'Leaderless levy morale === base 55 (0 lord/general leak)');
  assert.strictEqual(actorsMgr.computeUnitMoraleSpec('unit_militia_wood', null).milBonus, 0, 'milBonus is strictly 0 when leaderId=null');

  // Assign leader_lord (+20 morale) to Patrol Guard -> immediate boost 55 -> 75
  const rPatLord = actorsMgr.assignCorpsLeader('corps_patrol', 'leader_lord');
  assert.strictEqual(rPatLord.ok, true);
  assert.strictEqual(guard.leaderId, 'leader_lord');
  assert.strictEqual(guard.maxMorale, 75, 'Patrol maxMorale jumped 55 -> 75 under lord mil=10');
  assert.strictEqual(guard.morale, 75, 'Patrol current morale jumped 55 -> 75');
  assert.strictEqual(levy.morale, 55, 'Levy remains unaffected at 55');

  // Reassign leader_lord to Main Levy -> Patrol automatically vacated to null (75 -> 55), Levy boosts (55 -> 75)
  const rLevyLord = actorsMgr.assignCorpsLeader('corps_levy_1', 'leader_lord');
  assert.strictEqual(rLevyLord.ok, true);
  assert.strictEqual(guard.leaderId, null, 'Patrol leader auto-vacated to null upon reassignment');
  assert.strictEqual(guard.maxMorale, 55, 'Patrol maxMorale immediately stripped 75 -> 55');
  assert.strictEqual(guard.morale, 55, 'Patrol current morale immediately stripped 75 -> 55');
  assert.strictEqual(levy.leaderId, 'leader_lord', 'Levy acquired leader_lord');
  assert.strictEqual(levy.maxMorale, 75, 'Levy maxMorale boosted 55 -> 75');
  assert.strictEqual(levy.morale, 75, 'Levy current morale boosted 55 -> 75');

  // Assign recruited general leader_talent_0 (+12) to Patrol Guard simultaneously -> distinct bonus!
  const rPatGen = actorsMgr.assignCorpsLeader('corps_patrol', 'leader_talent_0');
  assert.strictEqual(rPatGen.ok, true);
  assert.strictEqual(guard.morale, 67, 'Recruited general grants +12 morale (55 -> 67) on Patrol while Lord leads Levy');
  assert.strictEqual(levy.morale, 75, 'Lord remains on Levy cleanly');

  // Check leader pool strictly tracks assignments (neither leader available twice)
  const avail = actorsMgr.getAvailableLeaders();
  assert.strictEqual(avail.find((l) => l.id === 'leader_lord').assignedCorpsId, 'corps_levy_1');
  assert.strictEqual(avail.find((l) => l.id === 'leader_talent_0').assignedCorpsId, 'corps_patrol');

  // Unassign -> clears to null and drops morale
  actorsMgr.assignCorpsLeader('corps_patrol', null);
  assert.strictEqual(guard.leaderId, null);
  assert.strictEqual(guard.morale, 55);
  console.log('[PASS] T4 & T5 Leaderless base isolation (55), mutual-exclusion leader swap & instant morale delta');
}

function test6LordCombatInjuryOnlyWhenLordLeads() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr, eventEngine } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.households.core = 40;
  sim.resources.grain = 400;
  sim.reconcileHouseholdsAndLabor();

  sim.recruitedTalents.push({ id: 'leader_talent_0', name: '先轸门生', role: 'general', moraleBonus: 12, arrivedDay: 2 });
  actorsMgr.draftMilitiaPolicy(15);
  const army = actorsMgr.getMainSettlementArmy();

  // Assign recruited general (NOT lord!) and engage battle
  actorsMgr.assignCorpsLeader('corps_levy_1', 'leader_talent_0');
  const enemy = {
    id: 'test_inj_e',
    name: '山匪头目',
    faction: 'bandits',
    role: 'hostile',
    unitKey: 'unit_militia_wood',
    provId: ps.anchor_id,
    hp: 30,
    maxHp: 30,
    morale: 75,
    maxMorale: 75,
    path: [],
  };
  actorsMgr.actors.push(enemy);
  const origRand = Math.random;
  Math.random = () => 0.01; // force injury roll if allowed!
  try {
    actorsMgr._startCombat(army, enemy);
    const cb = actorsMgr.combats[0];
    assert.strictEqual(actorsMgr.isLordInAnyCombat(), false, 'Lord NOT in combat while officer leads');
    actorsMgr._tickSingleCombatDay(cb);
    assert.strictEqual(sim.flags.pendingLordCombatInjuryDay, -999, 'Officer-led battle MUST NEVER injure lord in town!');
    const condGeneral = eventEngine.matchesTrigger({ id: 'EVT_TEST_LORD', trigger: { lord_in_combat: true } }, true);
    assert.strictEqual(condGeneral, false, 'EVT_DYN_03 lord_in_combat condition blocked when lord is not leading');

    // Now simulate battle WITH leader_lord -> triggers injury & allows lord_in_combat
    actorsMgr._concludeCombat(cb, 'win');
    const army2 = actorsMgr.mobilizeMilitia(ps.anchor_id, 15, false, { sourceSettlementId: 'player_main' });
    actorsMgr.assignCorpsLeader(army2.corpsId, 'leader_lord');
    const enemy2 = {
      id: 'test_inj_e2',
      name: '强寇精锐',
      faction: 'bandits',
      role: 'hostile',
      unitKey: 'unit_inf_bronze',
      provId: ps.anchor_id,
      hp: 40,
      maxHp: 40,
      morale: 85,
      maxMorale: 85,
      path: [],
    };
    actorsMgr.actors.push(enemy2);
    actorsMgr._startCombat(army2, enemy2);
    const cb2 = actorsMgr.combats[0];
    assert.strictEqual(actorsMgr.isLordInAnyCombat(), true, 'isLordInAnyCombat === true when leader_lord leads');
    // Force >= 2 player losses cleanly to trigger pendingLordCombatInjuryDay check
    cb2.player.hp = 20;
    cb2.enemy.hp = 45;
    actorsMgr._tickSingleCombatDay(cb2);
    assert.strictEqual(sim.flags.pendingLordCombatInjuryDay, sim.totalDays, 'Lord-led heavy clash records injury risk day');
    assert.strictEqual(eventEngine.matchesTrigger({ id: 'EVT_TEST_LORD', trigger: { lord_in_combat: true } }, true), true, 'lord_in_combat unlocks only when lord fights');
  } finally {
    Math.random = origRand;
  }
  console.log('[PASS] T6 Lord injury risk strictly tied to leader_lord assignment');
}

function test7CombatPatrolLossAndDisbandReleasesLeader() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();

  sim.adjustLabor('patrol', 12);
  actorsMgr.assignCorpsLeader('corps_patrol', 'leader_lord');
  const guard = actorsMgr.getPatrolGuard();
  // Blocked mid-combat swap
  const enemy = {
    id: 'test_pat_e', name: '掠盗', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', provId: ps.anchor_id, hp: 10, maxHp: 10, morale: 50, maxMorale: 50, path: [],
  };
  actorsMgr.actors.push(enemy);
  actorsMgr._startCombat(guard, enemy);
  const cb = actorsMgr.combats[0];
  assert.strictEqual(actorsMgr.assignCorpsLeader('corps_patrol', null).ok, false, 'Cannot swap leader during active combat');

  // Reduce survivor HP to 8 and conclude win -> labor.patrol shrinks 12 -> 8 cleanly
  cb.player.hp = 8;
  actorsMgr._concludeCombat(cb, 'win');
  assert.strictEqual(sim.labor.patrol, 8, 'Surviving patrol count updates labor.patrol (12 -> 8)');

  // Now disband patrol by setting labor.patrol -> 0 -> leader_lord releases to free pool!
  sim.adjustLabor('patrol', -8);
  assert.strictEqual(actorsMgr.getPatrolGuard(), null);
  const lordAvail = actorsMgr.getAvailableLeaders().find((l) => l.id === 'leader_lord');
  assert.strictEqual(lordAvail.assignedCorpsId, null, 'Disbanding corps automatically releases leader back to free pool');
  console.log('[PASS] T7 Combat patrol survivor sync & automatic leader release on disband');
}

function test8V72SaveLoadMigrationAndAtomicRollback() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 100;
  sim.resources.grain = 400;
  sim.reconcileHouseholdsAndLabor();
  sim.recruitedTalents.push({ id: 'leader_talent_0', name: '先轸门生', role: 'general', moraleBonus: 12, arrivedDay: 5 });

  sim.adjustLabor('patrol', 12);
  actorsMgr.draftMilitiaPolicy(18);
  actorsMgr.assignCorpsLeader('corps_patrol', 'leader_talent_0');
  actorsMgr.assignCorpsLeader('corps_levy_1', 'leader_lord');

  const pack = {
    sim: sim.exportState(),
    actors: actorsMgr.exportActorsState(),
  };
  assert.strictEqual(pack.sim.version, 'v7.2', 'exportState outputs v7.2');

  // Mutate and round-trip restore
  sim.adjustLabor('patrol', -12);
  actorsMgr.disbandMainLevies();
  assert.strictEqual(sim.importState(pack.sim), true);
  assert.strictEqual(actorsMgr.importActorsState(pack.actors), true);
  assert.strictEqual(sim.labor.patrol, 12, 'labor.patrol=12 restored');
  assert.strictEqual(actorsMgr.getPatrolGuard().leaderId, 'leader_talent_0', 'patrol leader restored');
  assert.strictEqual(actorsMgr.getMainSettlementArmy().hp, 18, 'main levy 18 restored');
  assert.strictEqual(actorsMgr.getMainSettlementArmy().leaderId, 'leader_lord', 'levy leader restored');
  assert.strictEqual(sim.mobilizedHouseholds, 18, 'mobilizedHouseholds=18 excludes patrol 12');

  // Backward compat: migrate v7.1 save (had patrolGuardState.hp=10 without labor.patrol)
  const v71Sim = JSON.parse(JSON.stringify(pack.sim));
  v71Sim.version = 'v7.1';
  delete v71Sim.labor.patrol;
  v71Sim.patrolGuardState = { unlocked: true, hp: 10, mode: 'patrol' };
  const v71Actors = JSON.parse(JSON.stringify(pack.actors));
  delete v71Actors.corpsLeaders;
  assert.strictEqual(sim.importState(v71Sim), true, 'v7.1 save imports cleanly');
  assert.strictEqual(sim.labor.patrol, 10, 'v7.1 patrolGuardState.hp=10 migrates into labor.patrol=10');
  assert.strictEqual(actorsMgr.importActorsState(v71Actors), true, 'v7.1 actors import cleanly');

  // Atomic corrupt rollback: negative labor.patrol rejected cleanly
  sim.stability = 91;
  const badSim = JSON.parse(JSON.stringify(pack.sim));
  badSim.labor.patrol = -4;
  assert.strictEqual(sim.importState(badSim), false, 'negative labor.patrol atomically rejected');
  assert.strictEqual(sim.stability, 91, 'pre-import live state untouched on rollback');
  console.log('[PASS] T8 V7.2 save/load roundtrip, v7.1 patrol migration & atomic corrupt rollback');
}

function test9PatrolUpgradesAndCoversSerfGuard() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // T1 with 10 serfs -> labor.guard === 2, manual guard adjust blocked, freeing serfs auto-releases guard to 0
  sim.households = { core: 5, inlaw: 0, external: 0, serf: 10 };
  sim.labor = { farm: 5, water: 2, craft: 1, guard: 0, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
  sim.reconcileHouseholdsAndLabor();
  assert.strictEqual(sim.rawSerfGuardNeed(), 2, '10 serfs need 2 overseers');
  assert.strictEqual(sim.labor.guard, 2, 'auto-assigns 2 labor.guard');
  assert.strictEqual(sim.adjustLabor('guard', 1), false, 'manual guard +1 rejected');
  assert.strictEqual(sim.adjustLabor('guard', -1), false, 'manual guard -1 rejected');

  sim.households.serf = 0;
  sim.reconcileHouseholdsAndLabor();
  assert.strictEqual(sim.labor.guard, 0, 'releasing serfs auto-releases labor.guard to 0');
  ctrl.refreshAll();
  assert.strictEqual(els.get('labor-row-guard').hidden, true, 'guard row hidden when 0 serfs and 0 guard');

  // T4 with 20 serfs (rawNeed = 4) and ZERO idle households -> upgrading 4 patrol directly frees 4 guard
  ps.tier = 4;
  sim.households = { core: 40, inlaw: 0, external: 0, serf: 20 }; // total = 60
  sim.labor = { farm: 56, water: 0, craft: 0, guard: 4, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
  sim.reconcileHouseholdsAndLabor();
  assert.strictEqual(sim.labor.guard, 4, '4 overseers assigned at 0 idle');
  const sumBefore = Object.values(sim.labor).reduce((a, b) => a + b, 0);
  assert.strictEqual(sumBefore, 60, '0 idle before patrol upgrade');

  assert.strictEqual(sim.adjustLabor('patrol', 4), true, 'adjustLabor(patrol, 4) upgrades 4 guard directly at 0 idle');
  assert.strictEqual(sim.labor.patrol, 4, 'labor.patrol === 4');
  assert.strictEqual(sim.labor.guard, 0, 'labor.guard released to 0 by patrol coverage');
  const sumAfter = Object.values(sim.labor).reduce((a, b) => a + b, 0);
  assert.strictEqual(sumAfter, 60, 'total labor strictly conserved (60)');

  ctrl.refreshAll();
  assert.ok(els.get('serf-guard-hint').textContent.includes('巡逻卫队兼任看管'), `serf-guard-hint shows patrol coverage: ${els.get('serf-guard-hint').textContent}`);

  // Campaign mode removes homeland coverage -> labor.guard restores to 4; patrol mode drops it back to 0
  actorsMgr.setPatrolGuardMode('campaign');
  assert.strictEqual(sim.labor.guard, 4, 'campaign mode stops serf coverage -> labor.guard rises back to 4');
  actorsMgr.setPatrolGuardMode('patrol');
  assert.strictEqual(sim.labor.guard, 0, 'returning to patrol mode auto-releases labor.guard back to 0');

  console.log('[PASS] T9 Auto serf overseer & T4+ patrol guard 1:1 upgrade/coverage + campaign toggle OK');
}

function test10CustomHouseholdTransferCount() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, renderer } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4; // T4 seasonal transfer cap = 18
  sim.households = { core: 30, inlaw: 10, external: 20, serf: 5 }; // total = 65
  sim.resources.grain = 500;
  sim.reconcileHouseholdsAndLabor();

  const vassal = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.kind === 'village');
  vassal.owner = 'player';
  vassal.isVassal = true;
  vassal.subType = 'vassal';
  vassal.tributeToPlayer = true;
  vassal.households = 12;
  vassal.tier = 2; // popCap 75, room 63
  vassal.branchPop = { core: 0, inlaw: 2, external: 8, serf: 2 };
  vassal.transferCooldownSeasons = 0;

  // Inspect vassal via renderer left-click callback & check default full cap (18/18)
  sim.exploredProvIds.add(vassal.anchor_id);
  sim.visibleProvIds.add(vassal.anchor_id);
  renderer.cb.onLeftClick(sim.provById.get(vassal.anchor_id), null);
  assert.strictEqual(els.get('transfer-size-box').hidden, false, 'transfer-size-box visible when transfer available');
  assert.strictEqual(els.get('transfer-size-label').textContent, '18 / 18 户', 'defaults to max cap 18 / 18');
  assert.ok(els.get('btn-kin-push').textContent.includes('+18户'), `push btn defaults to +18 (${els.get('btn-kin-push').textContent})`);

  // Specify custom transfer count = 4 via UI input and click push
  const trInput = els.get('transfer-count-input');
  trInput.value = '4';
  trInput.dispatch('input');
  assert.strictEqual(els.get('transfer-size-label').textContent, '4 / 18 户', 'custom transfer label reads 4 / 18');
  assert.ok(els.get('btn-kin-push').textContent.includes('+4户'), `push btn reflects custom +4 (${els.get('btn-kin-push').textContent})`);

  els.get('btn-kin-push').click();
  assert.strictEqual(sim.totalHouseholds(), 61, 'pushed exact 4 households (65 -> 61)');
  assert.strictEqual(vassal.households, 16, 'vassal gained exact 4 households (12 -> 16)');

  // Test custom pull = 2 & over-cap clamp = 999
  vassal.transferCooldownSeasons = 0;
  const rPull2 = sim.transferKinPopulation(vassal.id, 'to_main', 'free', 2);
  assert.strictEqual(rPull2.ok, true);
  assert.strictEqual(rPull2.count, 2, 'custom pull transferred exact 2 households');
  assert.strictEqual(sim.totalHouseholds(), 63, 'main recovered +2 (61 -> 63)');
  assert.strictEqual(vassal.households, 14, 'vassal decreased -2 (16 -> 14)');

  vassal.transferCooldownSeasons = 0;
  const chkMax = sim.canTransferKinPopulation(vassal.id, 'to_main', 'free');
  const rClamp = sim.transferKinPopulation(vassal.id, 'to_main', 'free', 999);
  assert.strictEqual(rClamp.ok, true);
  assert.strictEqual(rClamp.count, chkMax.count, `over-cap 999 clamped cleanly to ${chkMax.count}`);
  console.log('[PASS] T10 Custom household transfer count (push 4, pull 2, clamp 999 & UI slider/input sync) OK');
}

test1PatrolLaborDecoupling();
test2IncrementalBatchLevyAndSeparateDisband();
test3ZeroArmyDockHiddenAndNoPlaceholders();
test4And5LeaderlessIsolationAndMutualExclusion();
test6LordCombatInjuryOnlyWhenLordLeads();
test7CombatPatrolLossAndDisbandReleasesLeader();
test8V72SaveLoadMigrationAndAtomicRollback();
test9PatrolUpgradesAndCoversSerfGuard();
test10CustomHouseholdTransferCount();

console.log('\nALL V7.2军制解耦与统一军团将领槽 ACCEPTANCE TESTS PASSED (10/10)!');
