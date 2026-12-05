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
  const els = new Map();
  const makeEl = (id = '') => {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const el = {
      id,
      parentElement: parentStub,
      style: {},
      dataset: {},
      classList: {
        _set: classes,
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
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
      setAttribute(k, v) { attrs.set(k, String(v)); el.attributes[k] = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); delete el.attributes[k]; },
      hasAttribute(k) { return attrs.has(k); },
      focus: noop,
      appendChild: noop,
      append: noop,
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev, extra = {}) {
        const evt = { preventDefault: noop, stopPropagation: noop, target: el, currentTarget: el, ...extra };
        const list = [...(listeners.get(ev) || [])];
        for (const fn of list) fn(evt);
      },
      click() { el.dispatch('click'); },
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

function clearModals(ctrl) {
  ctrl.sim.pendingFloodWarning = null;
  ctrl.actorsMgr.pendingThreat = null;
  ctrl.actorsMgr.pendingProtectorEvent = null;
  ctrl.actorsMgr.pendingConquest = null;
  ctrl.actorsMgr.pendingMajorVictory = null;
  if (ctrl.eventEngine) ctrl.eventEngine.pendingEvent = null;
}

// ============================================================================
// T1: 90-day Season Calendar (孟/仲/季月制 · 360d/yr) & Window Scaling
// ============================================================================
function test1NinetyDayCalendarAndWindows() {
  assert.strictEqual(global.HedongSim.DAYS_PER_SEASON, 90, 'DAYS_PER_SEASON exported as 90');
  const ctrl = createFoundedCtrl('farm');
  const { sim } = ctrl;
  assert.strictEqual(sim.daysPerSeason, 90, 'sim.daysPerSeason === 90');

  sim.year = 1; sim.seasonIndex = 0; sim.day = 1;
  assert.strictEqual(sim.getCalendarInfo().dateText, '第 1 年 · 孟春 · 第 1 日');
  sim.day = 30;
  assert.strictEqual(sim.getCalendarInfo().dateText, '第 1 年 · 孟春 · 第 30 日');
  sim.day = 31;
  assert.strictEqual(sim.getCalendarInfo().dateText, '第 1 年 · 仲春 · 第 1 日');
  sim.day = 61;
  assert.strictEqual(sim.getCalendarInfo().dateText, '第 1 年 · 季春 · 第 1 日');
  sim.seasonIndex = 2; sim.day = 45;
  assert.strictEqual(sim.getCalendarInfo().dateText, '第 1 年 · 仲秋 · 第 15 日');
  ctrl.refreshAll();
  assert.strictEqual(els.get('hud-date').textContent, '第 1 年 · 仲秋 · 第 15 日', 'HUD clock shows lunar-month dateText');

  // Spring flood warning only inside day 45..65 (not day 15)
  sim.year = 1; sim.seasonIndex = 0; sim.day = 15; sim.floodWarningShownYear = 0; sim.plannedFloodLevel = 2;
  assert.strictEqual(sim.checkSpringFloodWarning(), null, 'Spring Day 15 does not fire flood warning prematurely');
  sim.day = 45;
  assert.ok(sim.checkSpringFloodWarning(), 'Spring Day 45 fires flood warning');
  sim.pendingFloodWarning = null;

  // Step full 360-day year via advanceOneDay() & verify Summer Day 30 onset / Day 78 recede
  sim.year = 1; sim.seasonIndex = 0; sim.day = 1; sim.totalDays = 1; sim.plannedFloodLevel = 2;
  let sawSummerPeakDay30 = false;
  let sawSummerRecedeDay78 = false;
  for (let d = 0; d < 360; d++) {
    clearModals(ctrl);
    const res = ctrl.advanceOneDay({ suppressSeasonAudio: true, skipRender: true });
    assert.strictEqual(res.advanced, true, `day step ${d} advanced`);
    if (sim.seasonIndex === 1 && sim.day === 30 && sim.floodPeakActive) sawSummerPeakDay30 = true;
    if (sim.seasonIndex === 1 && sim.day === 78 && !sim.floodPeakActive) sawSummerRecedeDay78 = true;
  }
  assert.strictEqual(sawSummerPeakDay30, true, 'Summer flood onset calibrated at Day 30');
  assert.strictEqual(sawSummerRecedeDay78, true, 'Summer flood recede calibrated at Day 78');
  assert.strictEqual(sim.year, 2, '360 days rolled cleanly from Year 1 to Year 2');
  assert.strictEqual(sim.seasonIndex, 0);
  assert.strictEqual(sim.day, 1);

  // Legacy 30-day save backward compatibility
  const legacySaved = sim.exportState();
  delete legacySaved.daysPerSeason;
  delete legacySaved.pendingNomadRaids;
  delete legacySaved.townFrontierState;
  legacySaved.day = 27;
  assert.strictEqual(sim.importState(legacySaved), true, 'Legacy save without daysPerSeason/nomad fields imports cleanly');
  assert.strictEqual(sim.day, 27);
  assert.strictEqual(sim.daysPerSeason, 90);
  console.log('[PASS] T1 90-day seasons (孟/仲/季), 360d year, spring 45-65 / summer 30-78 flood & legacy save OK');
}

// ============================================================================
// T2: Economy-Driven Nomad Raiding (Abundant Peaceful vs Desperate Multi-Raid)
// ============================================================================
function test2EconomyDrivenNomadRaiding() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.role !== 'hostile' && a.role !== 'bandit_raider');

  // Make all nomad camps abundant & verify 0 raid desire across 3 full years (1080 days)
  const setAbundant = () => {
    for (const nc of sim.nomadCamps) {
      const st = sim.ensureNomadStock(nc);
      const econ = sim.evaluateNomadEconomy(nc);
      st.grain = econ.grainNeed * 3;
      st.wealth = econ.wealthTarget + 60;
      nc.raidCooldownUntilDay = 0;
    }
  };
  setAbundant();
  for (const nc of sim.nomadCamps) {
    const ec = sim.evaluateNomadEconomy(nc);
    assert.strictEqual(ec.state, 'abundant', `${nc.name} is abundant`);
    assert.strictEqual(ec.raidChance, 0, 'Abundant camp has 0 raidChance');
  }
  sim.pendingNomadRaids = [];
  for (let y = 0; y < 3; y++) {
    for (let s = 0; s < 4; s++) {
      sim.seasonIndex = s;
      for (const dayCheck of [5, 15, 30, 45, 55, 75, 90]) {
        sim.day = dayCheck;
        sim.totalDays += 15;
        setAbundant();
        sim.stepNomadRaidChecks(new Set(), 0);
      }
    }
  }
  assert.strictEqual(sim.pendingNomadRaids.length, 0, 'Abundant camps launch ZERO raids over 3 years');

  // Verify tradeWithNomadBand credits +25 grain directly into camp.stock.grain
  const bandIdx = sim.nomadCamps.findIndex((c) => c.nomadType === 'nomad_band' || c.tier === 1);
  assert.ok(bandIdx >= 0);
  const band = sim.nomadCamps[bandIdx];
  band.stock.grain = 4;
  sim.resources.grain = 200;
  assert.strictEqual(sim.tradeWithNomadBand(bandIdx).ok, true);
  assert.strictEqual(band.stock.grain, 29, 'tradeWithNomadBand enriches camp stock by +25 grain');

  // Desperate tier-2 nomad_tribe launches multiple raids per year (incl. autumn "打秋风") & brings loot home
  const ctrl2 = createFoundedCtrl('farm');
  const sim2 = ctrl2.sim;
  const mgr2 = ctrl2.actorsMgr;
  mgr2.actors = mgr2.actors.filter((a) => a.role !== 'hostile' && a.role !== 'bandit_raider' && a.role !== 'patrol');
  const camp = sim2.nomadCamps.find((c) => c.nomadType === 'nomad_tribe');
  assert.ok(camp);
  for (const other of sim2.nomadCamps) {
    const os = sim2.ensureNomadStock(other);
    os.grain = 999; os.wealth = 500; // silence all other camps
  }
  camp.troops = 36;
  camp.stock = { grain: 3, salt: 10, wealth: 20, wood: 10, copper: 10 };
  camp.raidCooldownUntilDay = 0;
  camp.suppressedUntilDay = 0;
  const ecDesp = sim2.evaluateNomadEconomy(camp);
  assert.strictEqual(ecDesp.state, 'desperate');
  assert.ok(ecDesp.raidChance >= 0.65);

  // Trigger raid #1 in Autumn ("打秋风")
  sim2.seasonIndex = 2; // Autumn
  sim2.day = 5;
  sim2.totalDays = 185;
  const origRand = Math.random;
  Math.random = () => 0.10;
  let raidCountYear = 0;
  let lootDepositedGrain = 0;
  try {
    const q1 = sim2.stepNomadRaidChecks(new Set(), 0);
    assert.strictEqual(q1.length, 1, 'Desperate tribe queued Autumn raid');
    assert.strictEqual(q1[0].isAutumnRaid, true);
    const raider1 = mgr2.spawnNomadRaider(sim2.pendingNomadRaids.shift());
    assert.ok(raider1 && raider1.role === 'nomad_raider' && raider1.isAutumnRaid === true);
    raidCountYear += 1;

    const tgt1 = sim2.settlementById.get(raider1.targetSettlementId);
    const tgt1PreGrain = tgt1.id === sim2.playerSettlementId ? sim2.resources.grain : sim2.ensureSettlementStock(tgt1).grain;
    // Step raider through loot + return
    for (let d = 0; d < 120 && mgr2.actors.includes(raider1); d++) {
      clearModals(ctrl2);
      sim2.totalDays += 1;
      mgr2.stepDay();
    }
    assert.strictEqual(mgr2.actors.includes(raider1), false, 'Raider completed raid & returned to camp');
    const tgt1PostGrain = tgt1.id === sim2.playerSettlementId ? sim2.resources.grain : (tgt1.is_reserved_slot ? 0 : sim2.ensureSettlementStock(tgt1).grain);
    assert.ok(tgt1PostGrain < tgt1PreGrain, `Target ${tgt1.name} grain dropped (${tgt1PreGrain} -> ${tgt1PostGrain})`);
    assert.ok(camp.stock.grain > 3, `Looted grain deposited into camp stock (3 -> ${camp.stock.grain})`);
    lootDepositedGrain = camp.stock.grain;

    // Drain camp back to desperate and verify a SECOND raid in the same year is permitted after 30d cooldown
    camp.stock.grain = 4;
    camp.stock.wealth = 20;
    sim2.seasonIndex = 3; // Winter
    sim2.day = 15;
    sim2.totalDays = Math.max(sim2.totalDays, camp.raidCooldownUntilDay + 15);
    sim2.totalDays = Math.ceil(sim2.totalDays / 15) * 15;
    const q2 = sim2.stepNomadRaidChecks(new Set(), 0);
    assert.strictEqual(q2.length, 1, 'Desperate tribe can raid multiple times in the same year');
    raidCountYear += 1;
  } finally {
    Math.random = origRand;
  }
  assert.strictEqual(raidCountYear, 2);

  // Feed camp abundant grain+wealth -> ceases raiding immediately
  camp.stock.grain = 400;
  camp.stock.wealth = 220;
  camp.raidCooldownUntilDay = 0;
  assert.strictEqual(sim2.evaluateNomadEconomy(camp).raidChance, 0);
  console.log(`[PASS] T2 Economy-driven nomad raiding (abundant=0/3yr, desperate=${raidCountYear} raids/yr, looted grain=3->${lootDepositedGrain})`);
}

// ============================================================================
// T3: Town Standing Patrol Interception, Post-Harvest Purges & AI-vs-AI Combat
// ============================================================================
function test3TownPurgesAndAiVsAiCombat() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr, saveSlot, loadSlot } = ctrl;
  const jieyi = sim.settlementById.get('cap_jieyi');
  sim.ensureSettlementStock(jieyi).grain = 500;
  sim.ensureSettlementStock(jieyi).wealth = 200;

  // Part A: Standing patrol intercepts nearby nomad_raider carrying loot & recovers loot
  const patrol = actorsMgr.actors.find((a) => a.id === 'ai_jieyi_patrol');
  const camp = sim.nomadCamps.find((c) => c.nomadType === 'nomad_tribe');
  assert.ok(patrol && camp);
  const nearVillage = sim.settlements.find((s) => !s.is_reserved_slot && s.protectorId === 'cap_jieyi');
  assert.ok(nearVillage);
  const raiderLoot = {
    id: 'test_intercept_nomad',
    name: '狄人秋风骑·试',
    faction: 'di_tribes',
    role: 'nomad_raider',
    sourceCampId: camp.id,
    tier: 2,
    unitKey: 'unit_nomad',
    spriteType: 'unit_nomad',
    provId: nearVillage.anchor_id,
    hp: 10,
    maxHp: 14,
    morale: 75,
    maxMorale: 75,
    nomadState: 'returning',
    isAutumnRaid: true,
    targetSettlementId: nearVillage.id,
    carryingLoot: { grain: 42, wealth: 16 },
    path: [],
    stepProgress: 0,
  };
  actorsMgr.actors.push(raiderLoot);
  actorsMgr._stepTownPatrolInterceptAI();
  assert.strictEqual(patrol.pursuitTargetId, raiderLoot.id, 'Jieyi patrol locks onto nearby nomad_raider');

  // Bring patrol onto same tile and run AI-vs-AI skirmish until raider defeated
  patrol.provId = raiderLoot.provId;
  patrol.path = [];
  const jieyiGrainBefore = jieyi.stock.grain;
  const campTroopsBefore = camp.troops;
  for (let d = 0; d < 10 && actorsMgr.actors.includes(raiderLoot); d++) {
    sim.totalDays += 1;
    actorsMgr._stepAiVsAiCombats();
  }
  assert.strictEqual(actorsMgr.actors.includes(raiderLoot), false, 'AI patrol defeated nomad_raider in field skirmish');
  assert.ok(jieyi.stock.grain >= jieyiGrainBefore + 42, 'Town patrol recovered carried loot grain back to town stock');
  assert.ok(camp.suppressedUntilDay > sim.totalDays, 'Defeated raider camp briefly suppressed');
  assert.ok(camp.troops < campTroopsBefore, `Camp troops fell after losing raider (${campTroopsBefore} -> ${camp.troops})`);

  // Part B: Standing patrol defeat -> 45-day recovery
  actorsMgr._recordStandingPatrolLoss({ id: 'ai_quwo_patrol' });
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.id !== 'ai_quwo_patrol');
  sim.totalDays += 44;
  actorsMgr._respawnTownPatrolsIfDue();
  assert.strictEqual(actorsMgr.actors.some((a) => a.id === 'ai_quwo_patrol'), false, 'Quwo patrol still recovering before day 45');
  sim.totalDays += 2;
  actorsMgr._respawnTownPatrolsIfDue();
  assert.strictEqual(actorsMgr.actors.some((a) => a.id === 'ai_quwo_patrol'), true, 'Quwo patrol reformed after 45 days');

  // Part C: Post-harvest active town purge -> marches to camp -> wins siege -> suppresses & returns + save/load
  camp.suppressedUntilDay = 0;
  camp.troops = 28;
  camp.stock = { grain: 100, wealth: 90, salt: 20, wood: 20, copper: 20 };
  sim.townFrontierState.cap_jieyi = { threat: 4, lastPurgeDay: -999, offendingCampId: camp.id };
  sim.townFrontierState.town_quwo = { threat: 0, lastPurgeDay: sim.totalDays, offendingCampId: null };
  sim.floodActive = false;
  sim.seasonIndex = 3; // Winter hunt window after harvest
  sim.day = 12;
  sim.totalDays += 1;

  actorsMgr._stepTownPurgeAI();
  const purge = actorsMgr.actors.find((a) => a.role === 'town_purge' && a.sourceSettlementId === 'cap_jieyi');
  assert.ok(purge, 'Jieyi actively dispatched post-harvest town_purge expedition');
  assert.strictEqual(purge.targetCampId, camp.id);

  // Test save/load round-trip of active town_purge + townFrontierState + townPatrolRecovery
  actorsMgr.townPatrolRecovery = { ai_jieyi_chariot: sim.totalDays + 30 };
  assert.strictEqual(saveSlot('1', true), true, 'Mid-purge save succeeded');
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.role !== 'town_purge');
  sim.townFrontierState.cap_jieyi.threat = 0;
  assert.strictEqual(loadSlot('1'), true, 'Mid-purge load succeeded');
  assert.strictEqual(sim.townFrontierState.cap_jieyi.threat, 4, 'townFrontierState preserved across save/load');
  assert.ok(actorsMgr.actors.some((a) => a.role === 'town_purge' && a.targetCampId === camp.id), 'town_purge restored across save/load');
  assert.ok(actorsMgr.townPatrolRecovery.ai_jieyi_chariot > 0, 'townPatrolRecovery restored across save/load');
  delete actorsMgr.townPatrolRecovery.ai_jieyi_chariot;

  // March purge to camp & verify assault + suppression + threat clear + return
  const loadedPurge = actorsMgr.actors.find((a) => a.role === 'town_purge' && a.sourceSettlementId === 'cap_jieyi');
  const reloadedCamp = sim.nomadCamps.find((c) => c.id === loadedPurge.targetCampId);
  const reloadedJieyi = sim.settlementById.get('cap_jieyi');
  const preSiegeTroops = reloadedCamp.troops;
  const preJieyiWealth = reloadedJieyi.stock.wealth;
  for (let d = 0; d < 260 && actorsMgr.actors.includes(loadedPurge); d++) {
    clearModals(ctrl);
    sim.totalDays += 1;
    actorsMgr.stepDay();
  }
  assert.ok(reloadedCamp.troops < preSiegeTroops, `Camp troops reduced by purge (${preSiegeTroops} -> ${reloadedCamp.troops})`);
  assert.ok(reloadedCamp.suppressedUntilDay >= sim.totalDays + 150, 'Purged camp enters multi-season dormancy/suppression');
  assert.strictEqual(sim.townFrontierState.cap_jieyi.threat, 0, 'Border threat cleared after successful camp purge');
  assert.ok(reloadedJieyi.stock.wealth > preJieyiWealth, 'Confiscated wealth returned to Jieyi town stock');
  console.log(`[PASS] T3 Town patrol intercept, 45d respawn, post-harvest purge (${preSiegeTroops}->${reloadedCamp.troops} troops), & save/load OK`);
}

// ============================================================================
// T4: Flood Casualties-Only (Zero Thin-Air Flood Refugees or Pop Inflation)
// ============================================================================
function test4FloodCasualtiesOnlyNoThinAirRefugees() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;

  // 1. Season rollover while floodActive === true MUST NEVER call spawnRefugeeBand
  sim.floodActive = true;
  sim.flags.disaster = true;
  sim.year = 2;
  sim.seasonIndex = 1; // Summer
  sim.day = sim.daysPerSeason; // 90
  const origRand = Math.random;
  Math.random = () => 0.01; // force 0.35 roll if refugeeWindow were erroneously true
  try {
    const res = ctrl.advanceOneDay({ suppressSeasonAudio: true, skipRender: true });
    assert.strictEqual(res.seasonSettled, true);
  } finally {
    Math.random = origRand;
  }
  assert.strictEqual(actorsMgr.actors.some((a) => a.role === 'refugee'), false, 'Flood rollover spawns ZERO thin-air refugee bands');

  // 2. Surviving gap === 1 flooded NPC villages drop households as casualties with ZERO refugees
  const countMapHh = () => {
    let sum = sim.totalHouseholds();
    for (const s of sim.settlements) {
      if (!s.is_reserved_slot && s.id !== sim.playerSettlementId) sum += Math.max(0, s.households || 0);
    }
    return sum;
  };
  const floodRural = sim.settlements.filter((s) => (
    !s.is_reserved_slot && s.owner !== 'player' && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s)
    && sim.getTileFloodStage(sim.provById.get(s.anchor_id), 2) >= 2
  ))[0];
  assert.ok(floodRural, 'Found floodplain NPC village');
  floodRural.households = 22;
  floodRural.floodDefenseLv = 1; // Lv.2 flood -> gap === 1 (survives with >= 17 hh!)
  sim.ensureSettlementStock(floodRural).grain = 200;
  // Shield all other settlements from flood so we isolate floodRural cleanly
  for (const s of sim.settlements) {
    if (s !== floodRural && !s.is_reserved_slot) s.floodDefenseLv = 3;
  }
  sim.tech.unlocked = [...new Set([...(sim.tech.unlocked || []), 'tech_agri_1', 'tech_agri_2', 'tech_agri_3'])];
  sim.tech.tech_agri_2 = true;
  sim.tech.tech_agri_3 = true;
  sim.labor = { farm: 0, water: sim.totalHouseholds(), craft: 0, guard: 0, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
  sim.reconcileHouseholdsAndLabor();

  sim.pendingNpcRefugeeSpawns = [];
  const totalBeforeGap1 = countMapHh();
  const imp1 = sim.applySummerFloodImpact(2);
  assert.strictEqual(imp1.length, 1);
  assert.strictEqual(imp1[0].id, floodRural.id);
  assert.strictEqual(imp1[0].severity, 'heavy');
  assert.ok(floodRural.households < 22 && floodRural.households >= 15, `Surviving flooded village suffered casualties (22 -> ${floodRural.households})`);
  assert.strictEqual(sim.pendingNpcRefugeeSpawns.length, 0, 'Surviving flood-hit village spawns ZERO refugees');
  assert.ok(countMapHh() < totalBeforeGap1, 'Total map population strictly decreased by drowned casualties');

  // Even when summer economy ticks after recent flood, surviving flooded village drops by casualties, not refugees
  floodRural.stock.grain = 0;
  floodRural.stock.wealth = 0;
  floodRural.stock.salt = 0;
  floodRural.flooded = true;
  sim.floodActive = true;
  const hhPreEcon = floodRural.households;
  sim.seasonIndex = 1;
  sim._stepNpcEconomySeason();
  assert.ok(floodRural.households < hhPreEcon, 'Post-flood attrition reduces surviving village households');
  assert.strictEqual(sim.pendingNpcRefugeeSpawns.some((r) => r.sourceId === floodRural.id), false, 'Post-flood surviving attrition emits ZERO refugees');

  // 3. Catastrophic gap >= 2 village dissolution converts strictly <= preHh survivors (zero pop inflation)
  floodRural.households = 6;
  floodRural.floodDefenseLv = 0;
  sim.pendingNpcRefugeeSpawns = [];
  const totalBeforeCollapse = countMapHh();
  sim.applySummerFloodImpact(2);
  assert.strictEqual(floodRural.is_reserved_slot, true, 'Catastrophic flood dissolved exposed village');
  assert.strictEqual(sim.pendingNpcRefugeeSpawns.length, 1);
  assert.ok(sim.pendingNpcRefugeeSpawns[0].households <= 6, `Refugee survivors (${sim.pendingNpcRefugeeSpawns[0].households}) strictly <= preHh (6)`);
  assert.ok(countMapHh() + sim.pendingNpcRefugeeSpawns[0].households <= totalBeforeCollapse, 'Total map households + fleeing survivors NEVER inflate past pre-flood total');
  console.log('[PASS] T4 Flood casualties-only (0 thin-air refugees on surviving flood & strict <=preHh on dissolution)');
}

// ============================================================================
// T5: Integration with Coalition Hazards, Caravan Red-Zone & Cooperative Reward
// ============================================================================
function test5CoalitionCaravanAndCoopBountyIntegration() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.households.core = 50;
  sim.reconcileHouseholdsAndLabor();
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.role !== 'hostile');

  const camp = sim.nomadCamps.find((c) => c.nomadType === 'nomad_tribe');
  const dryMid = [...sim.provById.values()].find((p) => p.passable && !p.isFloodedNow && p.id !== ps.anchor_id);
  const nomadR = {
    id: 'test_nomad_integ',
    name: '狄人秋风骑·测',
    faction: 'di_tribes',
    role: 'nomad_raider',
    sourceCampId: camp.id,
    tier: 2,
    unitKey: 'unit_nomad',
    spriteType: 'unit_nomad',
    provId: dryMid.id,
    hp: 12,
    maxHp: 12,
    morale: 75,
    maxMorale: 75,
    path: [],
  };
  actorsMgr.actors.push(nomadR);

  const haz = actorsMgr._getCampaignHazardTiles();
  assert.strictEqual(haz.hardAvoid.has(dryMid.id), true, 'Coalition hardAvoid includes active nomad_raider');
  assert.strictEqual(actorsMgr._getHostileRedZoneTiles().has(dryMid.id), true, 'Auto-caravan red-zone includes nomad_raider (hp>=10)');

  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 25);
  assert.ok(army);
  assert.strictEqual(actorsMgr.canAttackWildActor(nomadR.id).ok, true, 'canAttackWildActor permits targeting nomad_raider');

  // Set Jieyi threat & trigger cooperative kill reward
  sim.townFrontierState.cap_jieyi = { threat: 3, lastPurgeDay: 1, offendingCampId: camp.id };
  const jRelPre = sim.getSettlementRelScore('cap_jieyi');
  const wealthPre = sim.resources.wealth;
  const presPre = sim.prestige;

  nomadR.hp = 3;
  nomadR.morale = 5;
  nomadR.provId = army.provId;
  actorsMgr._startCombat(army, nomadR);
  const cb = actorsMgr.getCombatAtProv(army.provId);
  for (let d = 0; d < 10 && actorsMgr.combats.includes(cb); d++) {
    clearModals(ctrl);
    ctrl.advanceOneDay({ suppressSeasonAudio: true, skipRender: true });
  }
  assert.strictEqual(actorsMgr.combats.includes(cb), false, 'Nomad raider combat concluded');
  assert.ok(sim.getSettlementRelScore('cap_jieyi') >= jRelPre + 10, 'Coop purge kill boosted Jieyi relation +10');
  assert.ok(sim.resources.wealth >= wealthPre + 30, 'Coop purge kill awarded +30 wealth bounty');
  assert.ok(sim.prestige > presPre, 'Coop purge kill raised prestige');
  assert.ok(sim.events.some((e) => e.includes('协剿获赏')), 'Coop reward logged 【协剿获赏】');
  console.log('[PASS] T5 Coalition avoidance, caravan red-zone & cooperative purge reward verified');
}

test1NinetyDayCalendarAndWindows();
test2EconomyDrivenNomadRaiding();
test3TownPurgesAndAiVsAiCombat();
test4FloodCasualtiesOnlyNoThinAirRefugees();
test5CoalitionCaravanAndCoopBountyIntegration();
console.log('\nALL V7.6 ACCEPTANCE TESTS PASSED (5/5)!');
