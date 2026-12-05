const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { runCases } = require('./regression/cases');
const { assertRejectedSave } = require('./regression/save-fixture');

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
      value: id === 'winter-labor-select' ? 'craft' : (id === 'new-pop-slot-select' ? 'farm' : (id === 'talent-role-select' ? 'steward' : 'smart')),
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
      click() {
        const evt = { stopPropagation: noop, target: this };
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

function test1StabilityEquilibriumPostsOverflowAndPolicies() {
  const { sim } = createFoundedCtrl('farm');
  sim.lord.admin = 6; // +12
  sim.taxRate = 0.15; // +6
  sim.resources.grain = 200;
  sim.resources.salt = 40; // +6
  sim.households.core = 18;
  sim.households.inlaw = 6;
  sim.households.external = 6; // tot = 30 -> unlocks 里正 (+10) & 田畯 (+4)
  sim.households.serf = 0;
  sim.reconcileHouseholdsAndLabor();
  assert.strictEqual(sim.villagePosts.lizheng, true, '30 hh unlocks 里正');
  assert.strictEqual(sim.villagePosts.tianjun, true, '30 hh unlocks 田畯');
  assert.strictEqual(sim.villagePosts.wuzhang, false, '30 hh < 50 -> 伍长 locked');

  const eq = sim.computeStabilityEquilibrium();
  // base 65 + admin 12 + tier1(0) + live 6 + tax 6 + kin(24/30>=0.6 -> 5) + ext(0.20<=0.35 -> 0) + posts(14) + patrol(0) = 108 -> clamp 100
  assert.strictEqual(eq.equilibrium, 100, `equilibrium matches expected sum (${eq.equilibrium})`);

  // Test tier friction + empty town (-8) regression when stability > eq
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4; // -18
  sim.lord.admin = 0; // +0
  sim.taxRate = 0.25; // +0
  sim.households.core = 30; // +5 kin
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.setVillagePost('lizheng', false);
  sim.setVillagePost('tianjun', false);
  sim.reconcileHouseholdsAndLabor();
  const eq2 = sim.computeStabilityEquilibrium();
  // 65 + 0 - 18 + 6 + 0 + 5 - 8(empty town) = 50
  assert.strictEqual(eq2.equilibrium, 50, `T4 empty-town equilibrium = 50 (got ${eq2.equilibrium})`);

  sim.stability = 82; // 20 excess -> -1.4 regression before other modifiers
  const fBonus = sim.forecastSeason();
  assert.strictEqual(fBonus.highStabMult, 1.10, 'stab 82 triggers +10% high-stability output multiplier');

  const floodDefDropWithCang = (() => {
    sim.households.core = 80;
    sim.reconcileHouseholdsAndLabor();
    assert.strictEqual(sim.villagePosts.cangzheng, true, '80 hh unlocks 仓正');
    return sim.getDisasterSaltStabDrop(10);
  })();
  assert.strictEqual(floodDefDropWithCang, 6, '仓正 cuts disaster/salt stab drop by 40% (10->6)');

  // Test Golden Age overflow (95-100)
  sim.stability = 98;
  sim.households.external = 10;
  const inlawBefore = sim.households.inlaw || 0;
  const activeTid = sim.tech?.activeTechId || 'tech_agri_1';
  if (sim.tech) sim.tech.activeTechId = activeTid;
  const progBefore = sim.tech?.progress?.[activeTid] || 0;
  const resOv = sim.applyStabilityGainWithOverflow(8); // 98+8=106 -> cap 100, overflow=6 -> 2 triggers
  assert.strictEqual(sim.stability, 100, 'stability caps at 100');
  assert.strictEqual(resOv.overflowAdded, 6, 'overflowAdded carries exact excess above 100');
  assert.strictEqual(resOv.overflowTriggered, 2, '6 overflow pts trigger twice');
  assert.strictEqual(sim.households.external, 8, '2 overflow triggers convert 2 external to inlaw');
  assert.strictEqual(sim.households.inlaw, inlawBefore + 2, 'inlaw grows by 2');
  assert.ok((sim.tech?.progress?.[activeTid] || 0) >= progBefore + 30, '2 overflow triggers add +30 tech progress');

  // Test 3 stability-burning policies
  sim.villagePosts.tianjun = true;
  sim.villagePosts.wuzhang = true;
  const stabBeforeCorvee = sim.stability;
  const rCorvee = sim.applyPolicy('corvee');
  assert.strictEqual(rCorvee.ok, true, 'corvee succeeds');
  assert.strictEqual(sim.stability, stabBeforeCorvee - 5, 'corvee costs 5 stab with 田畯');
  assert.strictEqual(sim.corveeActiveSeasons, 1, 'corveeActiveSeasons active');

  const rTotalWar = sim.applyPolicy('total_war');
  assert.strictEqual(rTotalWar.ok, true, 'total_war succeeds');
  assert.strictEqual(sim.stability, stabBeforeCorvee - 15, 'total_war costs 10 stab with 伍长');
  assert.strictEqual(sim.getSettlementMaxArmyCap(ps), Math.floor(sim.totalHouseholds() * 0.68), '0.68x cap active');

  sim.households.serf = 4;
  const rReform = sim.applyPolicy('reform');
  assert.strictEqual(rReform.ok, true, 'reform succeeds');
  assert.strictEqual(sim.households.serf, 2, 'reform emancipates 2 serfs');
  console.log('[PASS] T1 Stability equilibrium, village posts, golden overflow, 3 burn policies');
}

function test2TownPatrolGuardAndAI() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  // T1 cannot recruit patrol guard
  const rFail = actorsMgr.recruitOrUpdatePatrolGuard();
  assert.strictEqual(rFail.ok, false, 'Patrol guard blocked before T4');

  // Upgrade to T4 with 60 hh
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 60;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.reconcileHouseholdsAndLabor();

  // Recruit up to cap (60 hh -> cap 9) -> +12 stability equilibrium (capped at +12)
  const rRec = actorsMgr.recruitOrUpdatePatrolGuard(24);
  assert.strictEqual(rRec.ok, true, 'Patrol guard recruited at T4');
  assert.strictEqual(rRec.army.hp, 9, '60 hh patrol guard clamped at 15% cap (9 men)');
  const eqPatrol = sim.computeStabilityEquilibrium();
  assert.strictEqual(eqPatrol.patrolBonus, 12, `Full cap patrol provides max +12 stability eq (got ${eqPatrol.patrolBonus})`);

  // Switch to campaign -> empty town leaves main city at -8 stability
  const rCamp = actorsMgr.setPatrolGuardMode('campaign', 'cmd_1');
  assert.strictEqual(rCamp.ok, true, 'Switch patrol guard to campaign');
  assert.strictEqual(sim.computeStabilityEquilibrium().patrolBonus, -8, 'campaign mode empties town (-8 patrolBonus)');

  // Switch back -> restores +12
  const rBack = actorsMgr.setPatrolGuardMode('patrol');
  assert.strictEqual(rBack.ok, true, 'Switch patrol guard back to patrol');
  assert.strictEqual(rBack.patrolBonus, 12, 'patrol mode restores +12 patrolBonus');

  // AI check: weak bandit <= guard.hp (6 <= 9) -> guard intercepts
  const anchorNeighbors = sim.provById.get(ps.anchor_id)?.neighbors || [];
  const passNb = anchorNeighbors.find((n) => sim.provById.get(n.id)?.passable && n.crossing !== 'river');
  const adjProv = passNb ? passNb.id : ps.anchor_id;
  const guard = actorsMgr.getPatrolGuard();
  guard.provId = ps.anchor_id;
  guard.path = [];
  const weakBandit = {
    id: 'test_weak_bandit',
    name: '游散山匪',
    faction: 'bandit',
    role: 'bandit_raider',
    provId: adjProv,
    hp: 6,
    maxHp: 6,
    morale: 45,
    maxMorale: 45,
    unitKey: 'unit_militia_wood',
    path: [],
  };
  actorsMgr.actors.push(weakBandit);
  actorsMgr._stepPatrolGuardAI();
  assert.strictEqual(guard.targetActorId, weakBandit.id, 'Patrol guard actively intercepts enemy <= guard.hp');

  // Outnumbered enemy > guard.hp (even low-tier militia 15 > 9) -> guard retreats to main city anchor
  guard.provId = adjProv;
  guard.targetActorId = null;
  weakBandit.hp = 15;
  weakBandit.maxHp = 15;
  weakBandit.unitKey = 'unit_militia_wood';
  actorsMgr._stepPatrolGuardAI();
  assert.strictEqual(guard.targetActorId, null, 'Outnumbered patrol guard clears pursuit lock');
  assert.strictEqual(guard.retreatingToAnchor, ps.anchor_id, 'Patrol guard retreats to main city vs numerically superior enemy');
  assert.ok(guard.provId === ps.anchor_id || guard.path.length > 0, 'Patrol guard paths back to main city');
  console.log('[PASS] T2 T4+ Town Patrol Guard stability bonus, campaign toggle & AI intercept/retreat');
}

function test3ConscriptionEfficiencyDiscountAndExemption() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.households.core = 30;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 5; // total = 35 -> wait set 25+5=30 for exact 0.75 math
  sim.households.core = 25;
  sim.reconcileHouseholdsAndLabor();
  // Set deliberate slots summing to 30
  sim.labor.guard = 1; // minSerfGuard(5)=1
  sim.labor.farm = 17;
  sim.labor.craft = 8;
  sim.labor.water = 4;
  sim.labor.recon = 0;
  const beforeLabor = { ...sim.labor };

  const maxCap = sim.getSettlementMaxArmyCap(sim.settlementById.get(sim.playerSettlementId));
  assert.strictEqual(maxCap, 15, '0.5 * 30 = 15 max cap');
  sim.resources.grain = 200;
  const dr = actorsMgr.draftMilitiaPolicy({ count: 15 });
  assert.strictEqual(dr.ok, true, 'Drafted 15 militia');
  assert.strictEqual(sim.mobilizedHouseholds, 15, 'mobilizedHouseholds tracked as 15');

  // Verify labor slots NOT stripped!
  assert.deepStrictEqual(sim.labor, beforeLabor, 'Conscription preserves ALL player labor slots intact!');
  assert.strictEqual(sim.getWorkEfficiency(), 0.75, '1 - 0.5 * 15 / 30 = 0.75 work efficiency');

  // Verify flood defense (affected by workEff) vs guard (exempt)
  const fDisc = sim.forecastSeason();
  assert.strictEqual(fDisc.workEfficiency, 0.75, 'forecast reflects 75% workEfficiency');
  const effFlood = sim.getSettlementFloodDefenseLv(sim.settlementById.get(sim.playerSettlementId));
  assert.ok(effFlood >= 0, 'flood defense computes cleanly with workEfficiency');

  // Guard still prevents serf escape at full labor.guard=1 without conscription discount
  assert.ok(sim.labor.guard >= sim.minSerfGuard(), 'guard exempt from conscription slot stripping');
  assert.strictEqual(sim.labor.recon, 0, 'recon intact');

  // Total war 0.68x -> 20 men out of 30 hh -> 1 - 0.5 * 20/30 = 0.6667
  sim.stability = 80;
  sim.applyPolicy('total_war');
  actorsMgr.recruitOrUpdatePatrolGuard(0); // just check formula via mobilizedHouseholds
  sim.mobilizedHouseholds = Math.floor(30 * 0.68); // 20
  assert.ok(Math.abs(sim.getWorkEfficiency() - (1 - 0.5 * (20 / 30))) < 0.005, '0.68x mobilization yields ~66% work efficiency');

  // Disband restores 100%
  sim.mobilizedHouseholds = 0;
  assert.strictEqual(sim.getWorkEfficiency(), 1, 'Disband restores 100% work efficiency');
  console.log('[PASS] T3 Non-stripping conscription, 75%/66% workEfficiency & guard/recon exemption');
}

function test4FiveFifthsKIAAndScoutWipeout() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.households.core = 30;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.reconcileHouseholdsAndLabor();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  assert.strictEqual(sim.casualtyFifths, 0, 'starts with 0 fifths');

  const r1 = sim.applyCombatKIAFifths('player_main', 1); // +2 -> 2/5, loss 0
  assert.strictEqual(sim.casualtyFifths, 2);
  assert.strictEqual(r1.deductedHh, 0);
  assert.strictEqual(sim.totalHouseholds(), 30);

  const r2 = sim.applyCombatKIAFifths('player_main', 1); // +2 -> 4/5, loss 0
  assert.strictEqual(sim.casualtyFifths, 4);
  assert.strictEqual(r2.deductedHh, 0);
  assert.strictEqual(sim.totalHouseholds(), 30);

  const r3 = sim.applyCombatKIAFifths('player_main', 1); // +2 -> 6/5 -> deduct 1, rem 1
  assert.strictEqual(sim.casualtyFifths, 1);
  assert.strictEqual(r3.deductedHh, 1);
  assert.strictEqual(sim.totalHouseholds(), 29);

  const r4 = sim.applyCombatKIAFifths('player_main', 2); // +4 -> 5/5 -> deduct 1, rem 0
  assert.strictEqual(sim.casualtyFifths, 0);
  assert.strictEqual(r4.deductedHh, 1);
  assert.strictEqual(sim.totalHouseholds(), 28);

  // Scout full wipeout -> direct -1 hh
  const hhPreScout = sim.totalHouseholds();
  sim.labor.recon = 1;
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  const scout = actorsMgr.actors.find((a) => a.role === 'player_scout');
  assert.ok(scout, 'player_scout created');
  actorsMgr._applySideKIALoss([{ id: scout.id, contribution: 4 }], 4, 'player');
  assert.strictEqual(sim.totalHouseholds(), hhPreScout - 1, '4-man scout wipeout still directly deducts 1 hh');
  console.log('[PASS] T4 5-fifths KIA accumulator (2->4->6(-1,rem 1)->5(-1,rem 0)) & scout wipeout');
}

function test5ThreeSeasonFarmingWinterAutoAndNewPopSlot() {
  const ctrlA = createFoundedCtrl('farm');
  const simA = ctrlA.sim;
  simA.households.core = 20;
  simA.households.inlaw = 0;
  simA.households.external = 0;
  simA.households.serf = 0;
  simA.lord.admin = 5;
  simA.resources.salt = 200;
  simA.resources.grain = 500;
  simA.stability = 75;
  simA.reconcileHouseholdsAndLabor();
  simA.labor.farm = 10;
  simA.labor.craft = 10;
  // Year 1: all 3 seasons farm=10 -> check full year gross grain
  let fullYearGrainA = 0;
  for (let sIdx = 0; sIdx < 3; sIdx++) {
    simA.stability = 75;
    simA.clanBirthProgress = -10;
    simA.plannedFloodLevel = 0;
    simA.floodActive = false;
    for (let d = 0; d < 30; d++) {
      simA.day += 1;
      simA.stepFarmAttendanceDay();
    }
    fullYearGrainA += simA.forecastSeason().grossPublic;
    simA.settleSeason();
  }

  // Year B: Spring farm=0, Summer farm=0, Autumn farm=10 -> must earn 30% annual grain in Autumn!
  const ctrlB = createFoundedCtrl('farm');
  const simB = ctrlB.sim;
  simB.settlementById.get(simB.playerSettlementId).anchor_id = simA.settlementById.get(simA.playerSettlementId).anchor_id;
  simB.households.core = 20;
  simB.households.inlaw = 0;
  simB.households.external = 0;
  simB.households.serf = 0;
  simB.lord.admin = 5;
  simB.resources.salt = 200;
  simB.resources.grain = 500;
  simB.stability = 75;
  simB.reconcileHouseholdsAndLabor();
  simB.labor.farm = 0;
  simB.labor.craft = 20;
  let sumGrainB = 0;
  let autGrainB = 0;
  let autWeightedHhB = 0;
  for (let sIdx = 0; sIdx < 3; sIdx++) {
    simB.stability = 75;
    simB.clanBirthProgress = -10;
    simB.plannedFloodLevel = 0;
    simB.floodActive = false;
    if (sIdx === 2) {
      simB.labor.farm = 10;
      simB.labor.craft = 10;
    }
    for (let d = 0; d < 30; d++) {
      simB.day += 1;
      simB.stepFarmAttendanceDay();
    }
    const fB = simB.forecastSeason();
    if (sIdx === 1) sumGrainB = fB.grossPublic;
    if (sIdx === 2) {
      autGrainB = fB.grossPublic;
      autWeightedHhB = fB.annualWeightedFarmHh;
    }
    simB.settleSeason();
  }
  assert.strictEqual(sumGrainB, 0, 'Summer gross = 0 when Spring & Summer farm=0');
  assert.strictEqual(autWeightedHhB, 3, 'annualWeightedFarmHh = 0.30 * 10 = 3.00 hh');
  const ratio = autGrainB / Math.max(1, fullYearGrainA);
  assert.ok(Math.abs(ratio - 0.30) < 0.01, `Autumn-only got ${(ratio * 100).toFixed(1)}% (${autGrainB}/${fullYearGrainA}) ~= 30% annual weight`);

  // Check Winter Auto-Switch on Autumn -> Winter boundary
  // At end of Autumn (seasonIndex just flipped to 3 = Winter!), farm should have switched into winterLaborTarget
  const ctrlW = createFoundedCtrl('farm');
  const simW = ctrlW.sim;
  simW.households = { core: 20, inlaw: 0, external: 0, serf: 0 };
  simW.reconcileHouseholdsAndLabor();
  simW.labor.farm = 12;
  simW.labor.craft = 2;
  simW.labor.water = 2;
  simW.setWinterLaborTarget('craft');
  simW.seasonIndex = 2; // Autumn
  simW.farmSeasonWork = { springDays: 300, summerDays: 300, autumnDays: 300 };
  simW.settleSeason(); // -> enters Winter (seasonIndex === 3)
  assert.strictEqual(simW.labor.farm, 0, 'Winter Day 1 transfers labor.farm to off-season slot');
  assert.strictEqual(simW.labor.craft, 14, 'Winter Day 1 adds saved farm labor to craft');
  assert.strictEqual(simW.savedSpringFarmLabor, 12, 'savedSpringFarmLabor preserves 12');

  simW.settleSeason(); // Winter -> Spring (seasonIndex === 0)
  assert.strictEqual(simW.labor.farm, 12, 'Spring Day 1 restores labor.farm to 12');
  assert.strictEqual(simW.labor.craft, 2, 'Spring Day 1 removes temporary winter shift from craft');

  // Test newPopDefaultSlot
  simW.setNewPopDefaultSlot('water');
  const waterBefore = simW.labor.water;
  simW.addPlayerHouseholdsCapped('external', 2);
  assert.strictEqual(simW.labor.water, waterBefore + 2, 'New households auto-assigned to configured default slot (water)');
  console.log('[PASS] T5 3-season attendance weighting, Winter auto-switch/Spring restore & newPopDefaultSlot');
}

function test6PeaceVassalNonlinearThresholds() {
  const { sim } = createFoundedCtrl('farm');
  sim.households.core = 120;
  sim.reconcileHouseholdsAndLabor();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 5;

  const s1Small = { id: 't1_small', tier: 1, households: 12, owner: 'neutral', kind: 'village' };
  const s1Std = { id: 't1_std', tier: 1, households: 20, owner: 'neutral', kind: 'village' };
  const s2 = { id: 't2', tier: 2, households: 30, owner: 'neutral', kind: 'village' };
  const s3 = { id: 't3', tier: 3, households: 40, owner: 'neutral', kind: 'village' };
  const s4 = sim.settlementById.get('town_huo');
  const s5 = sim.settlementById.get('cap_jieyi');
  const s5Quwo = sim.settlementById.get('town_quwo');

  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s1Small), 60, 'T1 <=15hh = 60 pres');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s1Std), 80, 'T1 >15hh = 80 pres');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s2), 120, 'T2 = 120 pres');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s3), 160, 'T3 = 160 pres');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s4), 280, 'T4 Huo = 280 pres');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s5), 480, 'T5 Jieyi = 480 pres');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(s5Quwo), 480, 'T5 Quwo = 480 pres');

  // Verify T5 Jieyi is peacefully vassalizable once prestige >= 480 & rel >= 60
  sim.prestige = 490;
  sim.settlementRelations[s5.id] = 75;
  sim.households.core = Math.ceil((s5.households || 75) * 1.6);
  sim.reconcileHouseholdsAndLabor();
  if (!sim.tech.unlocked.includes('tech_pol_4')) sim.tech.unlocked.push('tech_pol_4'); // raise vassal cap +4
  const chk = sim.canVassalizePeacefully(s5.id);
  assert.strictEqual(chk.ok, true, `cap_jieyi can peacefully vassalize at T5 threshold 480 (msg: ${chk.msg})`);
  console.log('[PASS] T6 Nonlinear peace vassal thresholds (60/80/120/160/280/480) incl T4/T5');
}

function test7DignityPrestigeFloorDecayAnd2PrestigePolicies() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.lord.dignity = 8; // +16/yr -> +4.0 per season FIXED, immune to >=300 damping!
  sim.prestige = 400; // floor T1 = 30 -> excess 370 -> 2% decay = 7.4 -> +4.0 - 7.4 = 396.6
  sim.prestigeDecayFrozenYear = null;
  sim.resources.grain = 2000;
  sim.resources.salt = 200;
  sim.settleSeason();
  assert.ok(sim.prestige < 400 && sim.prestige > 390, `Prestige excess decayed 2% while fixed dignity (+4) applied (${sim.prestige})`);

  // Freeze decay when prestigeDecayFrozenYear === sim.year, fixed dignity +4 applies cleanly!
  sim.prestige = 400;
  sim.prestigeDecayFrozenYear = sim.year;
  sim.settleSeason();
  assert.strictEqual(sim.prestige, 404, `Sacrifice year freezes 2% decay and adds pure lord.dignity*0.5 (+4 -> 404, got ${sim.prestige})`);

  // Floor protection: never decays below floor
  sim.prestige = sim.getPrestigeFloor(); // 30
  sim.prestigeDecayFrozenYear = null;
  sim.lord.dignity = 0;
  sim.settleSeason();
  assert.strictEqual(sim.prestige, 30, 'Prestige does not decay below tier floor');

  // Test 求贤令 (50 pres + 80 wealth -> arrives after 15 days)
  sim.prestige = 120;
  sim.resources.wealth = 200;
  const adminPre = sim.lord.admin;
  const rTal = sim.applyPolicy('talent_decree', { role: 'steward' });
  assert.strictEqual(rTal.ok, true, 'talent_decree activated');
  assert.strictEqual(sim.prestige, 70, '-50 prestige');
  assert.strictEqual(sim.resources.wealth, 120, '-80 wealth');
  for (let d = 0; d < 15; d++) {
    sim.totalDays += 1;
    sim.stepDailyTimers();
  }
  assert.strictEqual(sim.lord.admin, adminPre + 1, 'After 15 days steward grants +1 lord.admin');

  // Test 誓师讨逆 (25 pres -> 120 morale cap, +20 morale, 0 loyalty cost for vassal levy)
  const dr = actorsMgr.draftMilitiaPolicy({ count: 5 });
  assert.strictEqual(dr.ok, true);
  const rRally = actorsMgr.activateRallyCrusade();
  assert.strictEqual(rRally.ok, true, 'rally_crusade activated');
  const pArmy = actorsMgr.getMainSettlementArmy();
  assert.strictEqual(pArmy.maxMorale, 120, 'army maxMorale rises to 120');
  assert.ok(pArmy.morale >= 75, `army gained +20 morale (${pArmy.morale})`);

  const v = sim.settlementById.get('v_beicun') || sim.settlements.find((x) => !x.is_reserved_slot && x.kind === 'village');
  v.owner = 'player';
  v.isVassal = true;
  v.subType = 'vassal';
  v.loyalty = 80;
  v.households = 20;
  const rLevy = actorsMgr.levyVassalMilitia(v.id);
  assert.strictEqual(rLevy.ok, true, 'levyVassalMilitia succeeded');
  assert.strictEqual(v.loyalty, 80, '誓师讨逆 makes vassal levy cost 0 loyalty!');
  console.log('[PASS] T7 Dignity fixed output, floor decay/freeze, 求贤令 (15d) & 誓师讨逆');
}

function test8MoraleMultipliersMilitaryLinkageAndRoutPursuit() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.lord.military = 10; // leader_lord gets +20; leader_none gets 0
  sim.prestige = 300; // +12 aura
  const spNone = actorsMgr.computeUnitMoraleSpec('unit_militia_wood', null, false);
  const sp1 = actorsMgr.computeUnitMoraleSpec('unit_militia_wood', 'leader_lord', false);
  const spIron = actorsMgr.computeUnitMoraleSpec('unit_guard_iron', 'leader_lord', false);
  assert.strictEqual(spNone.maxMorale, 67, 'leaderless wood militia 55 + 0 + 12(aura) = 67');
  assert.strictEqual(sp1.cap, 110, 'high military + prestige aura reaches 110 natural cap');
  assert.strictEqual(sp1.maxMorale, 87, 'wood militia 55 + 20(mil) + 12(aura) = 87');
  assert.strictEqual(spIron.maxMorale, 110, 'iron guard hits full 110 natural morale cap');

  // Check multiplier contrast: morale 110 vs morale 35
  const mHigh = actorsMgr.getMoraleCombatMultipliers(110);
  const mLow = actorsMgr.getMoraleCombatMultipliers(35);
  assert.ok(mHigh.atkMult > 1.30 && mHigh.defTakenMult === 0.90, `morale 110 mult=${mHigh.atkMult}/${mHigh.defTakenMult}`);
  assert.ok(mLow.atkMult < 0.70 && mLow.defTakenMult === 1.25, `morale 35 mult=${mLow.atkMult}/${mLow.defTakenMult}`);

  // Simulate 0-morale rout pursuit strike
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const cb = {
    id: 'test_cb_rout',
    day: 1,
    maxDays: 45,
    finished: false,
    provId: ps.anchor_id,
    prov: sim.provById.get(ps.anchor_id),
    tRow: { '轻步兵战力倍率': 1.0, '战车战力倍率': 1.0, '交战宽度': 20 },
    targetSettlementId: null,
    playerUnits: [{ id: 'dummy_p', name: '我军锐卒', contribution: 30 }],
    enemyUnits: [{ id: 'dummy_e', name: '溃军', contribution: 20 }],
    totalPlayerKIA: 0,
    totalEnemyKIA: 0,
    player: { name: '我军锐卒', unitKey: 'unit_inf_bronze', hp: 30, maxHp: 30, morale: 110, maxMorale: 110, chariot: false },
    enemy: { name: '残匪', unitKey: 'unit_militia_wood', hp: 20, maxHp: 20, morale: 1, maxMorale: 55, chariot: false },
    cooldowns: {},
    logs: [],
  };
  actorsMgr.combats.push(cb);
  actorsMgr._tickSingleCombatDay(cb);
  assert.strictEqual(cb.enemy.morale, 0, 'Enemy morale dropped to 0');
  assert.strictEqual(actorsMgr.combats.includes(cb), false, 'Combat concluded on enemy rout');
  assert.ok(cb.logs.some((l) => l.includes('趁胜追击')), '0-morale rout pursuit strike logged');
  assert.ok(cb.totalEnemyKIA >= 3, `0-morale rout triggered pursuit heavy strike (enemy KIA=${cb.totalEnemyKIA})`);
  console.log('[PASS] T8 Military morale linkage (110/120 cap), 110 vs 35 combat multipliers & 0-morale pursuit strike');
}

function test9SaveLoadV71MigrationAndAtomicRollback() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.casualtyFifths = 3;
  ps.casualtyFifths = 3;
  sim.setWinterLaborTarget('water');
  sim.setNewPopDefaultSlot('craft');
  sim.setVillagePost('lizheng', false);

  const exported = {
    version: 'v7.2',
    sim: sim.exportState(),
    actors: actorsMgr.exportActorsState(),
    events: { seen: [] },
  };
  assert.strictEqual(exported.sim.version, 'v7.2', 'save version is v7.2');

  // Mutate and restore
  sim.casualtyFifths = 0;
  ps.casualtyFifths = 0;
  sim.setWinterLaborTarget('craft');
  const okImport = sim.importState(exported.sim);
  assert.strictEqual(okImport, true, 'v7.2 import succeeds');
  assert.strictEqual(actorsMgr.importActorsState(exported.actors), true, 'actors v7.2 import succeeds');
  assert.strictEqual(sim.casualtyFifths, 3, 'casualtyFifths persisted');
  assert.strictEqual(sim.winterLaborTarget, 'water', 'winterLaborTarget persisted');
  assert.strictEqual(sim.newPopDefaultSlot, 'craft', 'newPopDefaultSlot persisted');

  // Backward compat: v7.0 save imports cleanly with V7.2 defaults
  const v70Save = JSON.parse(JSON.stringify(exported.sim));
  v70Save.version = 'v7.0';
  delete v70Save.farmSeasonWork;
  delete v70Save.winterLaborTarget;
  delete v70Save.casualtyFifths;
  const okV70 = sim.importState(v70Save);
  assert.strictEqual(okV70, true, 'v7.0 save migrates cleanly to v7.2');
  assert.strictEqual(sim.winterLaborTarget, 'craft', 'v7.0 defaults winterLaborTarget=craft');

  // Atomic rollback: corrupted save must leave current state untouched!
  sim.stability = 88;
  const corrupt = { version: 'v7.2', households: null };
  const okBad = sim.importState(corrupt);
  assert.strictEqual(okBad, false, 'corrupted save rejected cleanly');
  assert.strictEqual(sim.stability, 88, 'atomic rollback preserved pre-import state!');
  console.log('[PASS] T9 v7.1 roundtrip, v7.0 migration & atomic corrupt rollback');
}

function test10HeadlessHUDIntegration() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr, eventEngine } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 80;
  sim.resources.wealth = 300;
  sim.resources.grain = 1200;
  sim.resources.salt = 200;
  sim.reconcileHouseholdsAndLabor();
  ctrl.refreshAll();

  assert.ok(els.get('casualty-fifths-banner').textContent.includes('0/5'), 'fifths banner renders');
  assert.ok(els.get('work-efficiency-banner').textContent.includes('100%'), 'efficiency banner renders 100%');
  assert.ok(els.get('stab-eq-badge').textContent.includes('均衡'), 'stab eq badge renders');
  assert.ok(els.get('pres-floor-badge').textContent.includes('底盘'), 'pres floor badge renders');

  // Trigger policy buttons via DOM click
  els.get('act-corvee').click();
  assert.strictEqual(sim.corveeActiveSeasons, 1, 'DOM #act-corvee activates corvee');
  els.get('act-total-war').click();
  assert.strictEqual(sim.totalWarSeasonsLeft, 2, 'DOM #act-total-war activates 0.68x');

  // Check Patrol Guard via V7.2 labor slot & dock visibility
  ctrl.refreshAll();
  assert.strictEqual(els.get('commander-dock').hidden, true, 'V7.2 hides commander-dock when 0 troops exist');
  sim.adjustLabor('patrol', 12);
  ctrl.refreshAll();
  assert.ok(actorsMgr.getPatrolGuard(), 'adjustLabor(patrol, 12) spawns patrol guard');
  assert.strictEqual(els.get('commander-dock').hidden, false, 'commander-dock visible with active patrol guard');
  actorsMgr.setPatrolGuardMode('campaign');
  assert.strictEqual(actorsMgr.getPatrolGuard().patrolMode, 'campaign', 'switches guard to campaign');
  actorsMgr.setPatrolGuardMode('patrol');
  assert.strictEqual(actorsMgr.getPatrolGuard().patrolMode, 'patrol', 'restores guard to patrol');

  // Advance full 360-day year (4 seasons * 90 days) cleanly with 0 uncaught errors
  const yearDays = (sim.daysPerSeason || 90) * 4;
  for (let i = 0; i < yearDays; i++) {
    sim.pendingFloodWarning = null;
    actorsMgr.pendingThreat = null;
    actorsMgr.pendingProtectorEvent = null;
    actorsMgr.pendingConquest = null;
    actorsMgr.pendingMajorVictory = null;
    if (eventEngine) eventEngine.pendingEvent = null;
    ctrl.advanceOneDay({ skipRender: true });
    if (sim.phase !== 'playing') sim.phase = 'playing';
  }
  ctrl.refreshAll();
  assert.ok(sim.year >= 2, '360 days advances full year seamlessly through Winter switch + Spring restore');
  console.log('[PASS] T10 Headless HUD integration + full 360-day year cycle');
}

function test11AuditP0RoadProjectBadSaveRejection() {
  const ctrl = createFoundedCtrl('farm');
  const { sim } = ctrl;
  sim.resources.wood = 200;
  const rpRes = sim.startRoadProject();
  assert.strictEqual(rpRes.ok, true, 'road project started');
  assert.strictEqual(sim.adjustLabor('farm', -1), true, 'freed 1 hh from farm');
  assert.strictEqual(sim.adjustLabor('road', 1), true, 'assigned 1 hh to road');
  assert.strictEqual(ctrl.saveSlot('1', true), true, 'saved slot 1 with active roadProject');

  const readLiveState = () => ({ totalDays: sim.totalDays, year: sim.year });
  const noPendingIds = JSON.parse(localStorage.getItem('hedong_v5_save_1'));
  delete noPendingIds.sim.roadProject.pendingIds;
  noPendingIds.sim.roadProject.tileProgress = 99;
  assertRejectedSave(ctrl.loadSlot, '2', noPendingIds, readLiveState,
    'corrupt v7.1 road project without pendingIds rejected');
  assert.doesNotThrow(() => ctrl.advanceOneDay({ skipRender: true }), 'advanceOneDay never throws after bad load reject');

  const invalidTile = JSON.parse(localStorage.getItem('hedong_v5_save_1'));
  invalidTile.sim.roadProject.pendingIds.push(999999);
  assertRejectedSave(ctrl.loadSlot, '3', invalidTile, readLiveState, 'out-of-route road project tile rejected');
  console.log('[PASS] T11 Audit #1 P0: Missing pendingIds / corrupt roadProject atomically rejected & runtime preserved');
}

function test12AuditP1BanditStartDeployedAndOvercapShrink() {
  // Path A: Bandit start must NOT count enemy ai_bandit_raider (8hp) as player deployed!
  localStorage.clear();
  els.clear();
  const ctrlB = global.HedongHUD.createGameController('bandit', 'easy');
  const { sim: simB, actorsMgr: amB } = ctrlB;
  const zzAnchor = simB.getClassicBanditStartTileId();
  assert.ok(zzAnchor && simB.foundSettlement(zzAnchor, 'player'), 'Bandit start can found stronghold before drafting');
  assert.strictEqual(amB.getDeployedMenForSettlement('player_main'), 0, 'Bandit start has 0 deployed player men (not 8/7)');
  assert.strictEqual(amB.getMainDraftStatus().ok, true, 'Bandit start draft status ok=true');
  ctrlB.refreshAll();
  assert.strictEqual(els.get('act-raise-army').disabled, false, 'HUD draft button enabled on bandit start');
  simB.resources.grain = 200;
  const dB = amB.draftMilitiaPolicy();
  assert.strictEqual(dB.ok, true, `Bandit start draft succeeds cleanly (${dB.msg})`);

  // Path B: Farm 15 hh -> draft 7 -> lose 6 hh (15 -> 9, new cap = 4) -> shrinks deployed 7 -> 4!
  const ctrlF = createFoundedCtrl('farm');
  const { sim: simF, actorsMgr: amF } = ctrlF;
  simF.households.core = 15;
  simF.households.inlaw = 0;
  simF.households.external = 0;
  simF.households.serf = 0;
  simF.resources.grain = 200;
  simF.reconcileHouseholdsAndLabor();
  const dF = amF.draftMilitiaPolicy();
  assert.strictEqual(dF.ok, true);
  assert.strictEqual(amF.getDeployedMenForSettlement('player_main'), 7, '15 hh drafts 7 men');

  simF.deductPlayerHouseholds(6, '测试减员');
  assert.strictEqual(simF.totalHouseholds(), 9, 'dropped to 9 hh');
  assert.strictEqual(amF.getDeployedMenForSettlement('player_main'), 4, 'over-cap army shrunk 7 -> 4 on pop loss');
  assert.strictEqual(simF.mobilizedHouseholds, 4, 'mobilizedHouseholds synced to 4');

  // Policy parity: when militia fills levy cap 100%, BOTH UI and draft reject as full!
  const psF = simF.settlementById.get(simF.playerSettlementId);
  psF.tier = 4;
  simF.households.core = 20;
  simF.reconcileHouseholdsAndLabor();
  amF.disbandMainLevies();
  amF.draftMilitiaPolicy(10); // fills 10/10
  ctrlF.refreshAll();
  const stFull = amF.getMainDraftStatus();
  assert.strictEqual(stFull.ok, false, 'UI status reports full when militia fills levy cap');
  assert.strictEqual(stFull.mode, 'full', 'UI status mode is full');
  assert.strictEqual(els.get('act-raise-army').disabled, true, 'HUD button disabled when full');
  assert.strictEqual(amF.draftMilitiaPolicy().ok, false, 'Action matches UI rejection');

  // Policy expiry: total_war 0.68x -> 0.50x shrinks deployed over-cap men cleanly on settleSeason
  simF.stability = 80;
  simF.resources.salt = 200;
  simF.clanBirthProgress = -10;
  simF.applyPolicy('total_war'); // 20 hh * 0.68 = 13 cap
  amF.draftMilitiaPolicy(3); // 10 -> 13 men
  assert.strictEqual(amF.getDeployedMenForSettlement('player_main'), 13, '0.68x allows 13 men');
  simF.totalWarSeasonsLeft = 1;
  simF.settleSeason(); // expires total_war -> cap shrinks to floor(total*0.5)
  assert.ok(
    amF.getDeployedMenForSettlement('player_main') <= simF.getSettlementMaxArmyCap(psF),
    `expired total_war contracts army (${amF.getDeployedMenForSettlement('player_main')} <= cap ${simF.getSettlementMaxArmyCap(psF)})`
  );
  console.log('[PASS] T12 Audit #2 P1: Bandit 0/7 draftable, over-cap pop/policy contraction & UI/action parity');
}

function test13AuditP1NoCrossOriginArmyMerge() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.households.core = 15;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.resources.grain = 500;
  sim.reconcileHouseholdsAndLabor();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  actorsMgr.draftMilitiaPolicy(); // 7 men from player_main
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement('player_main'), 7);

  const v = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.kind === 'village');
  v.owner = 'player';
  v.isVassal = true;
  v.subType = 'vassal';
  v.vassalLoyalty = 80;
  v.households = 14;
  const rLevy = actorsMgr.levyVassalMilitia(v.id);
  assert.strictEqual(rLevy.ok, true, 'vassal levy raised');
  const levyHp = rLevy.army.hp;
  rLevy.army.provId = ps.anchor_id;

  const rCrossMerge = actorsMgr.mergeSameTileArmies();
  assert.strictEqual(rCrossMerge.ok, false, 'Cross-origin merge blocked');
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement('player_main'), 7, 'player_main remains strictly 7');
  assert.strictEqual(actorsMgr.getDeployedMenForSettlement(v.id), levyHp, `vassal retains exact ${levyHp} men`);
  console.log('[PASS] T13 Audit #3 P1: Cross-origin merge blocked & main/vassal cap integrity preserved');
}

function test14AuditP1EnemyReinforcementNoDuplicateOnDefeatOrRetreat() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.households.core = 40;
  sim.resources.grain = 500;
  sim.reconcileHouseholdsAndLabor();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const pArmy = actorsMgr.mobilizeMilitia(ps.anchor_id, 10, false);

  const ePatrol = {
    id: 'test_e_patrol', name: '解邑巡逻队', faction: 'jieyi', role: 'patrol',
    unitKey: 'unit_inf_bronze', provId: ps.anchor_id, hp: 8, maxHp: 8, morale: 80, maxMorale: 80, path: [],
  };
  const eChariot = {
    id: 'test_e_chariot', name: '解邑战车', faction: 'jieyi', role: 'patrol',
    unitKey: 'unit_chariot', provId: ps.anchor_id, hp: 5, maxHp: 5, morale: 85, maxMorale: 85, path: [],
  };
  actorsMgr.actors.push(ePatrol, eChariot);
  actorsMgr._startCombat(pArmy, ePatrol, sim.provById.get(ps.anchor_id));
  const cb = actorsMgr.combats[actorsMgr.combats.length - 1];
  actorsMgr._joinExistingCombat(cb, eChariot, false);
  assert.strictEqual(cb.enemy.hp, 13, 'joined enemy total hp = 13');

  cb.enemy.hp = 12; // 1 enemy KIA
  cb.player.hp = 0; // player defeated
  actorsMgr._concludeCombat(cb, 'lose');
  const remSum = [ePatrol, eChariot].reduce((acc, a) => acc + (actorsMgr.actors.includes(a) ? a.hp : 0), 0);
  assert.strictEqual(remSum, 12, `Enemy survivors sum strictly equals post-combat hp 12 (got ${remSum})`);
  assert.strictEqual(ePatrol.deployedInCombatId, null);
  assert.strictEqual(eChariot.deployedInCombatId, null);
  console.log('[PASS] T14 Audit #4 P1: Enemy reinforcement HP distributed without duplication (12 === 12)');
}

function test15AuditP1RebelliousVassalArmyRevokedAndProtected() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const v = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.kind === 'village');
  v.owner = 'player';
  v.isVassal = true;
  v.subType = 'vassal';
  v.vassalLoyalty = 5;
  v.households = 28;
  v.vassalLoyalty = 60;
  const rLevy = actorsMgr.levyVassalMilitia(v.id);
  assert.strictEqual(rLevy.ok, true);
  const levy = rLevy.army;
  v.vassalLoyalty = 0; // force < 20 rebellion chance (mock Math.random < 0.25)
  const origRand = Math.random;
  Math.random = () => 0.05;
  try {
    sim.resources.grain = 1000;
    sim.resources.salt = 200;
    sim.settleSeason();
  } finally {
    Math.random = origRand;
  }
  assert.strictEqual(v.owner, 'neutral', 'vassal rebelled to neutral hostile');
  assert.notStrictEqual(levy.faction, 'player', 'former levy stripped of player faction');
  const mvRes = actorsMgr.orderMove(levy.id, v.anchor_id);
  assert.strictEqual(mvRes.ok, false, 'player cannot orderMove rebelled former vassal army');
  actorsMgr._applySideKIALoss([{ id: levy.id, contributeHp: levy.hp, originSettlementId: v.id }], 3, true);
  assert.strictEqual(v.households, 28, 'hostile village takes 0 KIA hh deduction from orphaned side call');
  assert.strictEqual(v.casualtyFifths || 0, 0, 'hostile village casualtyFifths untouched');
  console.log('[PASS] T15 Audit #5 P1: Rebellious vassal defects army & cannot lose KIA from hostile settlement');
}

function test16AuditP1MoraleRallyDedupeAndCombatPatrolGuard() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  const ps = sim.settlementById.get(sim.playerSettlementId);
  ps.tier = 4;
  sim.households.core = 80;
  sim.prestige = 200;
  sim.reconcileHouseholdsAndLabor();

  // Check activateRallyCrusade gives +20 ONCE (not +40!) while in combat
  const guard = actorsMgr.recruitOrUpdatePatrolGuard(10).army;
  const dummyEnemy = {
    id: 'test_morale_e', name: '试验贼', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', provId: ps.anchor_id, hp: 10, maxHp: 10, morale: 50, maxMorale: 50, path: [],
  };
  actorsMgr.actors.push(dummyEnemy);
  actorsMgr._startCombat(guard, dummyEnemy, sim.provById.get(ps.anchor_id));
  const cb = actorsMgr.combats[actorsMgr.combats.length - 1];
  cb.player.morale = 30;
  guard.morale = 30;
  const rRally = actorsMgr.activateRallyCrusade();
  assert.strictEqual(rRally.ok, true);
  assert.strictEqual(cb.player.morale, 50, 'Rally crusade adds +20 ONCE in combat (30 -> 50, not 70)');

  // Check setPatrolGuardMode blocked mid-combat & preserves low morale outside combat
  cb.player.morale = 18;
  guard.morale = 18;
  const rSwitchInCb = actorsMgr.setPatrolGuardMode('campaign', 'cmd_1');
  assert.strictEqual(rSwitchInCb.ok, false, 'Patrol guard mode switch blocked during combat');

  actorsMgr._concludeCombat(cb, 'win'); // wins -> still no free full morale refill on switch
  guard.morale = 18;
  const rSwitchOut = actorsMgr.setPatrolGuardMode('campaign', 'cmd_1');
  assert.strictEqual(rSwitchOut.ok, true);
  assert.strictEqual(guard.morale, 18, 'Switching patrol guard mode preserves depleted morale (18) without free heal');
  console.log('[PASS] T16 Audit #6 P1: Rally crusade +20 deduped & patrol mode blocked in-combat / no free heal');
}

function test17AuditP1RebuiltQuwoRuralEconomy() {
  const { sim } = createFoundedCtrl('farm');
  const quwo = sim.settlementById.get('town_quwo');
  assert.ok(sim.isOriginalMajorTown(quwo), 'original Quwo flagged true');
  quwo.owner = 'neutral';
  const anchorId = quwo.anchor_id;
  for (const tid of quwo.tiles) {
    const p = sim.provById.get(tid);
    if (p) {
      p.settlement_id = null;
      p.owner = 'unclaimed';
    }
  }
  quwo.is_reserved_slot = true;
  quwo.households = 0;

  // Rebuild normal T1 village on exact town_quwo anchor
  const rebuilt = sim.foundSettlement(anchorId, 'neutral', '新曲村', 5, { existingSlot: quwo, customHouseholds: 18 });
  assert.strictEqual(sim.isOriginalMajorTown(rebuilt), false, 'rebuilt Quwo village has isOriginalMajorTown=false');
  rebuilt.stock = { grain: 0, salt: 0, wealth: 0, wood: 0, copper: 0 };
  sim.settleSeason();
  assert.ok(rebuilt.stock.salt === 0 && rebuilt.stock.copper === 0, `rebuilt Quwo skips major town refill (salt=${rebuilt.stock.salt}, copper=${rebuilt.stock.copper})`);
  console.log('[PASS] T17 Audit #7 P1: Rebuilt T1 Quwo runs normal rural economy without town restock');
}

function test18AuditP2BridgeDuplicateUndirectedEdge() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.households.core = 50;
  sim.resources.wood = 300;
  sim.resources.wealth = 300;
  sim.resources.grain = 500;
  sim.reconcileHouseholdsAndLabor();
  const needWater = Math.ceil(sim.totalHouseholds() * 0.25);
  const deltaWater = Math.max(0, needWater - (sim.labor.water || 0));
  if (deltaWater > 0) {
    if (!sim.adjustLabor('water', deltaWater)) {
      sim.adjustLabor('farm', -deltaWater);
      sim.adjustLabor('water', deltaWater);
    }
  }

  let bankA = null;
  let bankB = null;
  for (const p of sim.provById.values()) {
    if (!p.passable || p.kind === 'wasteland') continue;
    const nb = p.neighbors.find((n) => (n.crossing === 'river' || n.crossing === 'ford') && sim.provById.get(n.id)?.passable);
    if (nb) {
      bankA = p;
      bankB = sim.provById.get(nb.id);
      break;
    }
  }
  assert.ok(bankA && bankB, 'found river crossing pair');
  const mainArmy = actorsMgr.mobilizeMilitia(bankA.id, 14, false);
  const spRes = actorsMgr.splitArmyUnit(mainArmy.id);
  assert.strictEqual(spRes.ok, true);
  const u1 = spRes.primary;
  const u2 = spRes.splitUnit;
  u1.provId = bankA.id;
  u2.provId = bankA.id;

  const b1 = actorsMgr.startBridgeProject(u1.id, bankB.id);
  assert.strictEqual(b1.ok, true, 'first unit starts bridge project (-60 wood, -40 wealth)');
  const woodAfter1 = sim.resources.wood;
  const wealthAfter1 = sim.resources.wealth;

  const b2 = actorsMgr.startBridgeProject(u2.id, bankB.id);
  assert.strictEqual(b2.ok, false, 'second unit blocked on same undirected river edge');
  assert.strictEqual(sim.resources.wood, woodAfter1, 'duplicate bridge spends 0 extra wood');
  assert.strictEqual(sim.resources.wealth, wealthAfter1, 'duplicate bridge spends 0 extra wealth');
  assert.strictEqual(sim.bridgeProjects.length, 1, 'only 1 active bridge project exists');
  console.log('[PASS] T18 Audit #8 P2: Duplicate concurrent bridge project on same river edge blocked cleanly');
}

function test19AuditP2WinterRestNoDoubleDipping() {
  const { sim } = createFoundedCtrl('farm');
  sim.households.core = 15;
  sim.households.inlaw = 0;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.resources.grain = 500;
  sim.resources.salt = 200;
  sim.stability = 60;
  sim.reconcileHouseholdsAndLabor();
  sim.labor.farm = 10;
  sim.labor.craft = 5;
  sim.labor.water = 0;
  sim.labor.guard = 0;
  sim.labor.recon = 0;
  sim.labor.trade = 0;
  sim.labor.salt = 0;
  sim.labor.road = 0;

  sim.setWinterLaborTarget('rest');
  sim.seasonIndex = 2; // Autumn -> enters Winter
  sim.settleSeason();
  assert.strictEqual(sim.seasonIndex, 3);
  assert.strictEqual(sim.winterRestHouseholds, 10, '10 hh entered winter rest');

  // Reassign all 10 into craft -> releases winterRestHouseholds from 10 -> 0!
  assert.strictEqual(sim.adjustLabor('craft', 10), true, 'manual adjustLabor reassigns 10 to craft');
  assert.strictEqual(sim.labor.craft, 15);
  assert.strictEqual(sim.winterRestHouseholds, 0, 'reassigning resting labor clears winterRestHouseholds -> 0');

  // Baseline vs actual Winter settlement stability delta (should NOT include +1.5 rest bonus)
  sim.stability = 60;
  sim.taxRate = 0.25; // normal baseGain = 2 (no rest bonus)
  sim.settleSeason();
  assert.strictEqual(sim.stability, 62, `Winter settles base +2 only (62), zero double-dipping rest bonus (got ${sim.stability})`);
  console.log('[PASS] T19 Audit #9 P2: Winter rest & active labor conserved with zero double-counting');
}

function test20AuditP2OneManRetreatZeroKIA() {
  const { sim, actorsMgr } = createFoundedCtrl('farm');
  sim.households.core = 30;
  sim.reconcileHouseholdsAndLabor();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const pArmy = actorsMgr.mobilizeMilitia(ps.anchor_id, 1, false);
  const dummyEnemy = {
    id: 'test_1man_e', name: '拦路匪', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', provId: ps.anchor_id, hp: 5, maxHp: 5, morale: 60, maxMorale: 60, path: [],
  };
  actorsMgr.actors.push(dummyEnemy);
  actorsMgr._startCombat(pArmy, dummyEnemy, sim.provById.get(ps.anchor_id));
  const cb = actorsMgr.combats[actorsMgr.combats.length - 1];
  cb.day = 4;
  sim.casualtyFifths = 0;

  const ret = actorsMgr.retreatFromCombat(cb.id);
  assert.strictEqual(ret.ok, true, '1-man retreat succeeds cleanly on day 4');
  assert.strictEqual(ret.lost, 0, '1-man retreat incurs 0 rearguard KIA');
  assert.strictEqual(pArmy.hp, 1, '1 surviving soldier remains on map');
  assert.strictEqual(sim.casualtyFifths, 0, '0 KIA adds 0 to casualtyFifths');
  console.log('[PASS] T20 Audit #10 P2: 1-man retreat preserves survivor with 0 KIA & 0 fifths');
}

const count = runCases({
  'stability': test1StabilityEquilibriumPostsOverflowAndPolicies,
  'town-patrol': test2TownPatrolGuardAndAI,
  'conscription': test3ConscriptionEfficiencyDiscountAndExemption,
  'scout-casualties': test4FiveFifthsKIAAndScoutWipeout,
  'farming': test5ThreeSeasonFarmingWinterAutoAndNewPopSlot,
  'peace-vassal': test6PeaceVassalNonlinearThresholds,
  'prestige': test7DignityPrestigeFloorDecayAnd2PrestigePolicies,
  'morale': test8MoraleMultipliersMilitaryLinkageAndRoutPursuit,
  'save-migration': test9SaveLoadV71MigrationAndAtomicRollback,
  'hud': test10HeadlessHUDIntegration,
  'bad-road-save': test11AuditP0RoadProjectBadSaveRejection,
  'bandit-start': test12AuditP1BanditStartDeployedAndOvercapShrink,
  'army-merge': test13AuditP1NoCrossOriginArmyMerge,
  'enemy-reinforcement': test14AuditP1EnemyReinforcementNoDuplicateOnDefeatOrRetreat,
  'vassal-rebellion': test15AuditP1RebelliousVassalArmyRevokedAndProtected,
  'patrol-in-combat': test16AuditP1MoraleRallyDedupeAndCombatPatrolGuard,
  'quwo-economy': test17AuditP1RebuiltQuwoRuralEconomy,
  'bridge-duplicate': test18AuditP2BridgeDuplicateUndirectedEdge,
  'winter-labor': test19AuditP2WinterRestNoDoubleDipping,
  'retreat': test20AuditP2OneManRetreatZeroKIA,
});
console.log(count + ' V7.1 regression cases passed.');
