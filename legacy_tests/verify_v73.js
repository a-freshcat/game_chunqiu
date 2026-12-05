const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

global.window = global;
global.performance = { now: () => 12000 };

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
    assert.ok(cand, 'expected valid founding candidate');
    sim.foundSettlement(cand, 'player');
    actorsMgr.syncPlayerReconUnits({ quiet: true });
  }
  return ctrl;
}

function test1ConquestDynamicPlunderParityAndKIA() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4; // cap=200 -> lots of room for serfs
  sim.households = { core: 30, inlaw: 0, external: 0, serf: 0 };
  sim.resources.grain = 500;
  sim.resources.wealth = 200;
  sim.resources.salt = 20;
  sim.reconcileHouseholdsAndLabor();

  // Target neutral village with 28 households pre-siege and explicit stock
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s));
  assert.ok(target, 'found neutral target village');
  target.households = 28;
  target.casualtyFifths = 0;
  target.preSiegeHouseholds = null;
  target.stock = { grain: 100, wealth: 80, salt: 20 };

  actorsMgr.draftMilitiaPolicy(15);
  const army = actorsMgr.getMainSettlementArmy();
  army.provId = target.anchor_id;
  actorsMgr._beginVillageSiege(army, target);
  const cb = actorsMgr.combats[0];
  assert.strictEqual(cb.preSiegeHouseholds, 28, 'preSiegeHouseholds recorded at siege start (28)');
  assert.strictEqual(target.preSiegeHouseholds, 28);

  // Deal 10 enemy KIA -> 10*2=20 fifths -> deducts 4 households -> 24 remaining
  actorsMgr._applySideKIALoss(cb.enemyUnits, 10, false, target, cb.enemy);
  assert.strictEqual(target.households, 24, '10 KIA deducts 4 hh leaving 24 surviving');
  cb.enemy.hp = 0;
  actorsMgr._concludeCombat(cb, 'win');

  const pq = actorsMgr.pendingConquest;
  assert.ok(pq && pq.settlement.id === target.id, 'pendingConquest opens');
  assert.strictEqual(pq.preSiegeHouseholds, 28, 'pendingConquest.preSiegeHouseholds === 28');
  assert.strictEqual(pq.siegeLostHouseholds, 4, 'pendingConquest.siegeLostHouseholds === 4');
  assert.strictEqual(pq.survivingHouseholds, 24, 'pendingConquest.survivingHouseholds === 24');

  const prev = sim.computeRazePlunderPreview(target);
  assert.strictEqual(prev.survivingHouseholds, 24);
  assert.strictEqual(prev.capturedSerfs, 10, 'Math.round(24 * 0.42) === 10');
  assert.strictEqual(prev.admittedSerfs, 10);
  assert.strictEqual(prev.overflowSerfs, 0);
  assert.strictEqual(prev.capturedConcubinePool, 13, 'Math.round(24 * 0.54) === 13');
  assert.strictEqual(prev.fleeingRefugees, 6, 'Math.floor(24 * 0.25) === 6');
  assert.strictEqual(prev.lootGrain, 65, '65% of 100 grain');
  assert.strictEqual(prev.lootWealthBase, 52, '65% of 80 wealth');
  assert.strictEqual(prev.lootSalt, 13, '65% of 20 salt');

  const serfBefore = sim.households.serf;
  const poolBefore = sim.concubineGrowthPool;
  const gBefore = sim.resources.grain;
  const wBefore = sim.resources.wealth;
  const sBefore = sim.resources.salt;

  const res = actorsMgr.resolvePendingConquest('raze');
  assert.strictEqual(res.ok, true, 'raze choice accepted cleanly');
  assert.strictEqual(res.gainedSerfs, prev.admittedSerfs, 'actual gainedSerfs matches preview (10)');
  assert.strictEqual(res.gainedConcubine, prev.capturedConcubinePool, 'actual gainedConcubine matches preview (13)');
  assert.strictEqual(sim.households.serf - serfBefore, 10, '+10 serf added to main settlement');
  assert.strictEqual(sim.concubineGrowthPool - poolBefore, 13, '+13 concubine pool added');
  assert.strictEqual(sim.resources.grain - gBefore, 65, 'exact +65 grain plundered');
  assert.strictEqual(sim.resources.wealth - wBefore, 52, 'exact +52 wealth plundered');
  assert.strictEqual(Number((sim.resources.salt - sBefore).toFixed(1)), 13, 'exact +13 salt plundered');

  const fledRef = actorsMgr.actors.find((a) => a.role === 'refugee' && a.households === 6 && a.sourceName === target.name);
  assert.ok(fledRef, '6-household fleeing refugee band spawned at razed village site');
  console.log('[PASS] T1 Dynamic raze plunder (28 pre / -4 KIA / 24 left -> +10 serf, +13 concubine, 65% stock, 6 fleeing refugees)');
}

function test2MainCapOverflowRansomSafetyValve() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  // T1 cap = 30; fill to 26 households -> room = 4
  sim.households = { core: 26, inlaw: 0, external: 0, serf: 0 };
  sim.reconcileHouseholdsAndLabor();
  assert.strictEqual(sim.getPlayerPopRoom(), 4, 'room === 4 at T1 (26/30)');

  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  target.households = 24;
  target.stock = { grain: 20, wealth: 10, salt: 2 }; // triggers floor 40/20/6

  const prev = sim.computeRazePlunderPreview(target);
  assert.strictEqual(prev.capturedSerfs, 10);
  assert.strictEqual(prev.admittedSerfs, 4, 'admittedSerfs clamped to 4 remaining room');
  assert.strictEqual(prev.overflowSerfs, 6, 'overflowSerfs === 6');
  assert.strictEqual(prev.overflowRansomWealth, 90, '6 * 15 = 90 overflow ransom wealth');
  assert.strictEqual(prev.lootGrain, 40, 'floor lootGrain = 40');
  assert.strictEqual(prev.lootWealthBase, 20, 'floor lootWealthBase = 20');
  assert.strictEqual(prev.lootSalt, 6, 'floor lootSalt = 6');

  const wBefore = sim.resources.wealth;
  const gBefore = sim.resources.grain;
  const res = sim.resolveConquestChoice(target.id, 'raze');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(sim.totalHouseholds(), 30, 'main households never exceed T1 cap (30)');
  assert.strictEqual(sim.households.serf, 4, 'exactly +4 serf admitted');
  assert.strictEqual(sim.resources.wealth - wBefore, 20 + 90, 'wealth = base 20 + ransom 90');
  assert.strictEqual(sim.resources.grain - gBefore, 40, 'floor +40 grain looted');
  console.log('[PASS] T2 Main pop cap safety valve: 26+10->30 capped (+4 serf, +6 overflow -> +90 ransom wealth)');
}

function test3And4PatrolMergeCorpsUnifiedAttackMoraleAndDetach() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households = { core: 90, inlaw: 0, external: 0, serf: 10 };
  sim.lord.military = 10; // leader_lord gives +20 morale
  sim.resources.grain = 800;
  sim.reconcileHouseholdsAndLabor();

  sim.adjustLabor('patrol', 15);
  actorsMgr.draftMilitiaPolicy(20);
  const guard = actorsMgr.getPatrolGuard();
  const levy = actorsMgr.getMainSettlementArmy();
  assert.ok(guard && levy, 'both patrol guard (15) and main levy (20) exist');

  // Assign leader_lord (+20 morale) to corps_levy_1
  actorsMgr.assignCorpsLeader('corps_levy_1', 'leader_lord');
  assert.strictEqual(levy.maxMorale, 75, 'levy maxMorale boosted to 75');
  assert.strictEqual(guard.maxMorale, 55, 'independent patrol initially at 55 (or without leader_lord)');
  assert.ok(sim.computeStabilityEquilibrium().patrolBonus > 0, 'homeland patrol bonus active');

  // Switch patrol to campaign -> smart-merges into corps_levy_1 & empties main city (-8)
  const rMerge = actorsMgr.setPatrolGuardMode('campaign');
  assert.strictEqual(rMerge.ok, true);
  assert.strictEqual(guard.patrolMode, 'campaign');
  assert.strictEqual(guard.attachedArmyId, 'corps_levy_1', 'patrol smart-attached to corps_levy_1');
  assert.strictEqual(guard.corpsId, 'corps_levy_1');
  assert.strictEqual(sim.computeStabilityEquilibrium().patrolBonus, -8, 'campaign mode empties town (-8 patrolBonus)');

  const corpsList = actorsMgr.getActiveCorpsList({ includeDeployed: true });
  assert.strictEqual(corpsList.length, 1, 'bottom dock collapses into 1 unified corps card');
  assert.strictEqual(corpsList[0].id, 'corps_levy_1');
  assert.strictEqual(corpsList[0].totalHp, 35, 'unified corps totalHp = 20 + 15 = 35');
  assert.strictEqual(corpsList[0].units.length, 2, 'unified corps holds both levy and patrol units');
  assert.strictEqual(guard.maxMorale, 75, 'attached patrol inherits corps_levy_1 leader_lord +20 morale (75)');
  assert.strictEqual(guard.morale, 75);

  // Select merged corps and attack enemy village -> BOTH units move synchronously with same order & morale!
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s));
  actorsMgr.selectCorps('corps_levy_1');
  const atkRes = actorsMgr.attackVillage(target.id);
  assert.strictEqual(atkRes.ok, true, `corps attack succeeds: ${atkRes.msg}`);
  assert.strictEqual(atkRes.unitCount, 2, 'both levy and patrol dispatched synchronously (unitCount=2)');
  assert.strictEqual(levy.targetAttackSettlementId, target.id);
  assert.strictEqual(guard.targetAttackSettlementId, target.id, 'attached patrol shares targetAttackSettlementId');
  assert.ok(levy.path.length > 0 && guard.path.length > 0, 'both units received non-empty A* path');

  // Move patrol to independent, then back to corps_levy_1
  const rIndep = actorsMgr.moveUnitToCorps(guard.id, 'INDEPENDENT');
  assert.strictEqual(rIndep.ok, true);
  assert.strictEqual(rIndep.corpsId, 'corps_patrol');
  assert.strictEqual(guard.maxMorale, 55, 'independent patrol reverts to unled base 55');
  assert.strictEqual(actorsMgr.getActiveCorpsList({ includeDeployed: true }).length, 2, 'split into 2 corps cards cleanly');

  const rRejoin = actorsMgr.moveUnitToCorps(guard.id, 'corps_levy_1');
  assert.strictEqual(rRejoin.ok, true);
  assert.strictEqual(rRejoin.corpsId, 'corps_levy_1');
  assert.strictEqual(guard.maxMorale, 75, 're-attached patrol re-inherits leader_lord morale 75');

  // Detach & return home -> clears order, paths home, stays -8 outside patrol zone and restores once back in zone
  guard.provId = target.anchor_id; // simulate marched out far away
  const rDetach = actorsMgr.setPatrolGuardMode('patrol');
  assert.strictEqual(rDetach.ok, true);
  assert.strictEqual(guard.attachedArmyId, null);
  assert.strictEqual(guard.corpsId, 'corps_patrol');
  assert.strictEqual(guard.targetAttackSettlementId, null);
  assert.ok(guard.path.length > 0, 'detached patrol immediately paths back to ps.anchor_id');
  guard.provId = ps.anchor_id;
  guard.path = [];
  actorsMgr._syncPatrolGuardStateMirror(guard);
  assert.ok(sim.computeStabilityEquilibrium().patrolBonus > 0, 'homeland stability patrolBonus restored upon returning home');

  // Also test disbanding levy corps while patrol attached does NOT destroy patrol
  actorsMgr.setPatrolGuardMode('campaign');
  assert.strictEqual(guard.attachedArmyId, 'corps_levy_1');
  actorsMgr.disbandCommanderArmies('corps_levy_1');
  assert.ok(actorsMgr.getPatrolGuard(), 'disbanding corps_levy_1 preserves permanent patrol guard');
  assert.strictEqual(guard.attachedArmyId, null, 'patrol safely returned to independent corps_patrol on levy disband');
  console.log('[PASS] T3 & T4 Patrol smart-merge into corps_levy_1, shared leader morale (75), unified attack (2 units), detach-to-home & disband safety OK');
}

function test5OrderMetaSemanticsAndRendererPalette() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.households = { core: 50, inlaw: 0, external: 0, serf: 0 };
  sim.resources.grain = 600;
  sim.reconcileHouseholdsAndLabor();
  actorsMgr.draftMilitiaPolicy(16);
  const army = actorsMgr.getMainSettlementArmy();

  // 1) Attack village -> attack / #ff3b30
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && s.anchor_id !== army.provId && actorsMgr.findPathAStar(army.provId, s.anchor_id, false).length > 0);
  const atkRes = actorsMgr.attackVillage(target.id);
  assert.strictEqual(atkRes.ok, true);
  assert.strictEqual(army.targetAttackSettlementId, target.id);
  assert.ok(army.path.length > 0, 'attackVillage sets non-empty path');
  assert.ok(army.orderStatusText && army.orderStatusText.includes('进攻'), `orderStatusText (${army.orderStatusText}) includes 进攻`);
  const atkSpec = window.HedongRenderer.MapRenderer.getOrderRenderSpec(army, actorsMgr);
  assert.strictEqual(atkSpec.category, 'attack');
  assert.strictEqual(atkSpec.stroke, '#ff3b30');
  assert.strictEqual(atkSpec.showCrosshair, true);

  // 2) Intercept enemy actor -> intercept / #ff3b30
  const allProvs = Array.from(sim.provById.values());
  const distantTile = allProvs.find((p) => p.passable && p.id !== army.provId && actorsMgr.findPathAStar(army.provId, p.id, false).length >= 2);
  const enemy = {
    id: 'test_wild_bandit_v73',
    name: '山匪流寇',
    faction: 'bandits',
    role: 'hostile',
    unitKey: 'unit_militia_wood',
    provId: distantTile.id,
    hp: 10,
    maxHp: 10,
    morale: 45,
    maxMorale: 45,
    path: [],
  };
  actorsMgr.actors.push(enemy);
  actorsMgr.selectSingleArmy(army.id);
  const intRes = actorsMgr.orderAttackActor(enemy.id);
  assert.strictEqual(intRes.ok, true);
  assert.strictEqual(army.targetActorId, enemy.id);
  assert.strictEqual(army.targetAttackSettlementId, null);
  assert.ok(army.path.length > 0, 'orderAttackActor sets non-empty path');
  assert.ok(army.orderStatusText && army.orderStatusText.includes('追击'), `orderStatusText (${army.orderStatusText}) includes 追击`);
  const intSpec = window.HedongRenderer.MapRenderer.getOrderRenderSpec(army, actorsMgr);
  assert.strictEqual(intSpec.category, 'intercept');
  assert.strictEqual(intSpec.stroke, '#ff3b30');

  // 3) March to peaceful tile -> march / #38f2b8
  const peaceTile = allProvs.find((p) => p.passable && p.id !== army.provId && p.id !== distantTile.id && !actorsMgr.getCombatAtProv(p.id) && actorsMgr.findPathAStar(army.provId, p.id, false).length >= 2);
  const mvRes = actorsMgr.orderMove(army.id, peaceTile.id);
  assert.strictEqual(mvRes.ok, true);
  assert.strictEqual(army.targetActorId, null);
  assert.ok(army.orderStatusText && army.orderStatusText.includes('行军中'), `orderStatusText (${army.orderStatusText}) includes 行军中`);
  const mvSpec = window.HedongRenderer.MapRenderer.getOrderRenderSpec(army, actorsMgr);
  assert.strictEqual(mvSpec.category, 'march');
  assert.strictEqual(mvSpec.stroke, '#38f2b8');

  // 4) March to active battle tile -> reinforce / #ffcc33
  const ally = actorsMgr.splitArmyUnit(army.id).splitUnit;
  assert.ok(ally, 'split helper unit cleanly');
  ally.provId = distantTile.id;
  actorsMgr._startCombat(ally, enemy);
  const reinfRes = actorsMgr.orderMove(army.id, distantTile.id);
  assert.strictEqual(reinfRes.ok, true);
  assert.ok(army.orderStatusText && army.orderStatusText.includes('驰援'), `orderStatusText (${army.orderStatusText}) includes 驰援`);
  const reinfSpec = window.HedongRenderer.MapRenderer.getOrderRenderSpec(army, actorsMgr);
  assert.strictEqual(reinfSpec.category, 'reinforce');
  assert.strictEqual(reinfSpec.stroke, '#ffcc33');

  console.log('[PASS] T5 Order status text & MapRenderer semantic colors (attack=#ff3b30, intercept=#ff3b30, reinforce=#ffcc33, march=#38f2b8) verified');
}

function test6SaveLoadPreservesAttachedPatrolInTransitAttackAndModal() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households = { core: 80, inlaw: 0, external: 0, serf: 0 };
  sim.lord.military = 10;
  sim.resources.grain = 600;
  sim.reconcileHouseholdsAndLabor();

  sim.adjustLabor('patrol', 12);
  actorsMgr.draftMilitiaPolicy(16);
  actorsMgr.assignCorpsLeader('corps_levy_1', 'leader_lord');
  actorsMgr.setPatrolGuardMode('campaign'); // smart-attached to corps_levy_1

  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && actorsMgr.findPathAStar(ps.anchor_id, s.anchor_id, false).length >= 2);
  actorsMgr.selectCorps('corps_levy_1');
  const atkRes = actorsMgr.attackVillage(target.id);
  assert.strictEqual(atkRes.ok, true);

  const guard = actorsMgr.getPatrolGuard();
  const levy = actorsMgr.getMainSettlementArmy();
  const savedLevyPath = [...levy.path];
  const savedGuardPath = [...guard.path];

  const pack = {
    sim: sim.exportState(),
    actors: actorsMgr.exportActorsState(),
  };

  // Mutate live state before reload
  actorsMgr.setPatrolGuardMode('patrol');
  actorsMgr.disbandMainLevies();
  assert.strictEqual(actorsMgr.getMainSettlementArmy(), null);

  assert.strictEqual(sim.importState(pack.sim), true);
  assert.strictEqual(actorsMgr.importActorsState(pack.actors), true);

  const gRest = actorsMgr.getPatrolGuard();
  const lRest = actorsMgr.getMainSettlementArmy();
  assert.ok(gRest && lRest, 'both restored');
  assert.strictEqual(gRest.patrolMode, 'campaign', 'patrol campaign mode restored');
  assert.strictEqual(gRest.attachedArmyId, 'corps_levy_1', 'patrol attachedArmyId restored');
  assert.strictEqual(gRest.corpsId, 'corps_levy_1', 'patrol corpsId restored');
  assert.strictEqual(gRest.maxMorale, 75, 'attached patrol shared leader_lord morale restored');
  assert.strictEqual(lRest.targetAttackSettlementId, target.id, 'levy in-transit siege target restored');
  assert.strictEqual(gRest.targetAttackSettlementId, target.id, 'patrol in-transit siege target restored');
  assert.deepStrictEqual(lRest.path, savedLevyPath, 'levy path restored');
  assert.deepStrictEqual(gRest.path, savedGuardPath, 'patrol path restored');
  assert.ok(gRest.orderStatusText && gRest.orderStatusText.includes('进攻'), 'patrol orderStatusText restored');

  // Test headless HUD rendering for merged corps card, status pill & conquest modal
  const ctrl2 = createFoundedCtrl('farm');
  const { sim: sim2, actorsMgr: am2 } = ctrl2;
  const ps2 = sim2.settlementById.get(sim2.playerSettlementId);
  ps2.tier = 4;
  sim2.households = { core: 80, inlaw: 0, external: 0, serf: 0 };
  sim2.resources.grain = 600;
  sim2.reconcileHouseholdsAndLabor();
  sim2.adjustLabor('patrol', 10);
  am2.draftMilitiaPolicy(15);
  am2.setPatrolGuardMode('campaign');
  const tgt2 = sim2.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && am2.findPathAStar(ps2.anchor_id, s.anchor_id, false).length >= 2);
  am2.selectCorps('corps_levy_1');
  am2.attackVillage(tgt2.id);

  // Set pendingConquest with 28->24
  tgt2.households = 24;
  tgt2.preSiegeHouseholds = 28;
  tgt2.stock = { grain: 100, wealth: 80, salt: 20 };
  am2.pendingConquest = { settlement: tgt2, preSiegeHouseholds: 28, siegeLostHouseholds: 4, survivingHouseholds: 24 };

  ctrl2.refreshAll();

  const cDesc = els.get('conquest-desc').textContent;
  const cEnsDesc = els.get('conquest-enslave-desc').innerHTML;
  const dockHtml = els.get('commander-dock').innerHTML;
  assert.ok(cDesc.includes('战前 28 户') && cDesc.includes('此役战损 -4 户') && cDesc.includes('现存 24 户'), `conquest-desc accurate: ${cDesc}`);
  assert.ok(cEnsDesc.includes('+10 户隶农') && cEnsDesc.includes('+13 储备') && cEnsDesc.includes('+65粮') && cEnsDesc.includes('6 户'), `conquest-enslave-desc exact numbers: ${cEnsDesc}`);
  assert.ok(dockHtml.includes('patrol-subchip') && dockHtml.includes('data-patrol-detach') && dockHtml.includes('corps-status-pill kind-attack'), 'commander dock shows merged patrol subchip, detach button, and red attack status pill');

  console.log('[PASS] T6 Save/Load preserves attached patrol, in-transit attack order & HUD renders accurate conquest + merged corps pill');
}

test1ConquestDynamicPlunderParityAndKIA();
test2MainCapOverflowRansomSafetyValve();
test3And4PatrolMergeCorpsUnifiedAttackMoraleAndDetach();
test5OrderMetaSemanticsAndRendererPalette();
test6SaveLoadPreservesAttachedPatrolInTransitAttackAndModal();
console.log('\nALL V7.3 战后掳口+巡卫并团+高对比路线 ACCEPTANCE TESTS PASSED (6/6)!');
