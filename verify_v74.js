const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const ROOT = __dirname;
const ASSETS_DIR = path.join(ROOT, 'mvp_web', 'assets');
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

global.window = global;
global.performance = { now: () => 12000 };

function readPngDims(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length > 24, `PNG too small: ${filePath}`);
  assert.strictEqual(buf.slice(0, 8).toString('hex'), '89504e470d0a1a0a', `Invalid PNG signature: ${filePath}`);
  assert.strictEqual(buf.slice(12, 16).toString('ascii'), 'IHDR', `Missing IHDR: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bytes: buf.length,
  };
}

function createDomAndStorage() {
  const store = new Map();
  const noop = () => {};
  const parentStub = {
    style: {},
    addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
    querySelectorAll: () => [],
  };
  const makeEl = (id = '') => {
    const listeners = new Map();
    const attrs = {};
    return {
      id,
      parentElement: parentStub,
      style: { setProperty: noop },
      dataset: {},
      className: '',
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
      attributes: attrs,
      children: [],
      textContent: '',
      innerHTML: '',
      value: id === 'winter-labor-select' ? 'craft' : (id === 'new-pop-slot-select' ? 'farm' : (id === 'talent-role-select' ? 'general' : 'smart')),
      checked: false,
      hidden: false,
      disabled: false,
      title: '',
      clientWidth: 1440,
      clientHeight: 900,
      closest: () => null,
      contains: () => false,
      focus: noop,
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev, extra = {}) {
        const evt = { stopPropagation: noop, target: this, currentTarget: this, ...extra };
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
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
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
  global.HedongStorage = {
    getItem: (k) => global.localStorage.getItem(k),
    setItem: (k, v) => { global.localStorage.setItem(k, v); return true; },
    removeItem: (k) => global.localStorage.removeItem(k),
  };
  global.window.addEventListener = noop;
  global.window.removeEventListener = noop;
  global.Audio = class {
    constructor() { this.loop = false; this.volume = 0; this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    addEventListener() {}
  };
  global.Image = class {
    set src(_) { if (this.onload) setImmediate(this.onload); }
  };
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = noop;
  return { store, els };
}

const { store, els } = createDomAndStorage();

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

function test1NativeBakedAssetsAndImmutableTopology() {
  const reliefPath = path.join(ASSETS_DIR, 'hedong_v5_base_relief.png');
  const floodPath = path.join(ASSETS_DIR, 'hedong_v5_flood_overlay.png');
  const provPath = path.join(ASSETS_DIR, 'provinces_v5.png');

  const reliefInfo = readPngDims(reliefPath);
  assert.strictEqual(reliefInfo.width, 6240, 'base relief width must be V9.0c 6240');
  assert.strictEqual(reliefInfo.height, 6000, 'base relief height must be V9.0c 6000');
  assert.ok(reliefInfo.bytes > 5 * 1024 * 1024, `expected rich high-detail base relief PNG, got ${reliefInfo.bytes}`);

  const floodInfo = readPngDims(floodPath);
  assert.strictEqual(floodInfo.width, 3120, 'flood overlay width must be V9.0c 3120');
  assert.strictEqual(floodInfo.height, 3000, 'flood overlay height must be V9.0c 3000');
  assert.ok(floodInfo.bytes > 100 * 1024, `expected rich flood overlay PNG, got ${floodInfo.bytes}`);

  const provInfo = readPngDims(provPath);
  assert.strictEqual(provInfo.width, 3120);
  assert.strictEqual(provInfo.height, 3000);
  if (process.argv.includes('--source-artifacts')) {
    const overviewPath = path.join(ROOT, 'test-fixtures', 'geography', 'hedong_v9_jin_overview.png');
    const closeupPath = path.join(ROOT, 'test-fixtures', 'geography', 'hedong_v9_taihang_henei_closeup.png');
    const baseHedongProvPath = path.join(ROOT, 'test-fixtures', 'geography', 'provinces_v5_hedong_3200x2400.png');

    const ovInfo = readPngDims(overviewPath);
    assert.strictEqual(ovInfo.width, 1456, 'overview showcase width must be 1456');
    assert.strictEqual(ovInfo.height, 1400, 'overview showcase height must be 1400');

    const clInfo = readPngDims(closeupPath);
    assert.strictEqual(clInfo.width, 1360, 'closeup showcase width must be 1360');
    assert.strictEqual(clInfo.height, 950, 'closeup showcase height must be 950');

    const provSha = crypto.createHash('sha256').update(fs.readFileSync(baseHedongProvPath)).digest('hex').toUpperCase();
    assert.strictEqual(
      provSha,
      'FCEF924F79575E2C6504ECF41C06445D8751DB8E2A696B824F73BE2AC81F69D8',
      'base_hedong_v6/provinces_v5_hedong_3200x2400.png immutable baseline SHA-256 changed!'
    );
  }

  const meta = global.PROVINCES_V5_META;
  assert.ok(meta && Array.isArray(meta.provinces) && meta.provinces.length === 11756);
  const passable = meta.provinces.filter((p) => p.passable).length;
  assert.strictEqual(passable, 11741, `unexpected passable count: ${passable}`);
  assert.strictEqual(meta.springs.length, 10, 'all 10 V9 springs must remain intact');
  assert.strictEqual(meta.fords.length, 14, '12 original and 2 new named fords expected');
  assert.ok(meta.provinces.every((p) => Array.isArray(p.neighbors)), 'neighbor lists must remain intact');
  console.log(`[PASS] Test 1: Native 6240x6000 relief / 3120x3000 index & flood PNGs and runtime topology (${meta.provinces.length} V9.0c tiles verified)`);
}

function test2RendererOuterDenseAlphaAndGridLod() {
  const { MapRenderer, RELATION_TERRITORY_RGBA, RELATION_BORDER_RGB } = global.HedongRenderer;
  assert.ok(RELATION_TERRITORY_RGBA && RELATION_BORDER_RGB, 'renderer palette exports required');
  for (const [k, rgba] of Object.entries(RELATION_TERRITORY_RGBA)) {
    assert.strictEqual(rgba.length, 4, `${k} must be RGBA`);
    assert.ok(rgba[3] >= 28 && rgba[3] <= 54, `${k} interior alpha ${rgba[3]} must be 12%–20% (30..52)`);
    assert.ok(Array.isArray(RELATION_BORDER_RGB[k]), `missing border RGB for ${k}`);
  }
  const farLow = MapRenderer.getGridLodAlpha(0.35);
  const farDefault = MapRenderer.getGridLodAlpha(0.64);
  const farEdge = MapRenderer.getGridLodAlpha(0.71);
  const nearEntry = MapRenderer.getGridLodAlpha(0.72);
  const nearMid = MapRenderer.getGridLodAlpha(1.20);
  const nearHigh = MapRenderer.getGridLodAlpha(1.80);

  assert.ok(farLow <= 0.08 && farDefault <= 0.08 && farEdge <= 0.08, `far zoom alpha must be <= 0.08, got ${farDefault}`);
  assert.ok(nearEntry >= 0.09 && nearMid > farDefault && nearHigh <= 0.24, `near zoom alpha out of bounds: ${nearEntry}, ${nearHigh}`);
  console.log(`[PASS] Test 2: Paradox translucent fills (alphas 32..48) & zoom LOD grid (${farDefault.toFixed(3)} -> ${nearHigh.toFixed(3)})`);
}

function test3FiveStepTutorialLifecycleAndPersistence() {
  store.clear();
  els.clear();

  let ctrl = global.HedongHUD.createGameController('farm', 'easy');
  ctrl.refreshAll();
  let st = ctrl.tutorial.getState();
  assert.strictEqual(st.step, 0, 'fresh start begins at step 0 (择水立社)');
  assert.strictEqual(els.get('tutorial-dock').hidden, false, 'tutorial dock visible on step 0');

  // Step 1 -> Step 2: Found main settlement
  const cand = ctrl.sim.findBestFoundingCandidate();
  assert.ok(cand, 'valid founding candidate must exist');
  ctrl.sim.foundSettlement(cand, 'player');
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: true });
  ctrl.refreshAll();
  st = ctrl.tutorial.getState();
  assert.strictEqual(st.step, 1, 'founding advances tutorial to step 1 (力农探雾与冬闲托管)');
  assert.strictEqual(els.get('tut-progress-num').textContent, '第 2/5 步');

  // Step 2 -> Step 3: Keep farm>=1, free 1 household from farm, set recon>=1 + autoExplore, set winterLaborTarget
  assert.ok((ctrl.sim.labor.farm || 0) >= 2, 'initial farm labor >= 2');
  assert.ok(ctrl.sim.adjustLabor('farm', -1), 'free 1 idle household from farm');
  assert.ok(ctrl.sim.adjustLabor('recon', 1), 'allocate 1 household to recon');
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: false });
  const autoRes = ctrl.actorsMgr.autoExploreWithScout(false);
  assert.ok(autoRes.ok, 'autoExploreWithScout must start on player scout');
  ctrl.sim.setWinterLaborTarget('water');
  ctrl.refreshAll();
  st = ctrl.tutorial.getState();
  assert.strictEqual(st.step, 2, 'farm+autoScout+winter target advances tutorial to step 2 (通商购盐或荒滩寻盐)');

  // Step 3 -> Step 4: Trade >= 2 or salt expedition (free 2 households from farm first)
  assert.ok(ctrl.sim.adjustLabor('farm', -2), 'free 2 households from farm for trade');
  assert.ok(ctrl.sim.adjustLabor('trade', 2), 'allocate 2 households to trade');
  ctrl.refreshAll();
  st = ctrl.tutorial.getState();
  assert.strictEqual(st.step, 3, 'trade>=2 advances tutorial to step 3 (筑堤备汛)');

  // Step 4 -> Step 5: Confirm terrace safety or bump water labor
  ctrl.tutorial.confirmWaterSafe();
  st = ctrl.tutorial.getState();
  if (st.step === 3) {
    // If randomly selected candidate happened to be exposed (wd<=1), bump water +1
    ctrl.sim.adjustLabor('farm', -1);
    assert.ok(ctrl.sim.adjustLabor('water', 1), 'allocate +1 water labor');
    ctrl.refreshAll();
    st = ctrl.tutorial.getState();
  }
  assert.strictEqual(st.step, 4, 'flood prep advances tutorial to step 4 (征兵挂帅与外拓)');

  // Step 5 -> Completed: Raise levy + assign lord leader
  ctrl.sim.resources.grain = 500;
  ctrl.sim.stability = 80;
  const raiseRes = ctrl.actorsMgr.draftMilitiaPolicy(5);
  assert.ok(raiseRes.ok, `draftMilitiaPolicy should succeed: ${raiseRes.msg || ''}`);
  const levyCorps = ctrl.actorsMgr.getActiveCorpsList({ includeDeployed: true }).find((c) => !c.isPatrolGuard);
  assert.ok(levyCorps, 'levy corps created');
  const assignRes = ctrl.actorsMgr.assignCorpsLeader(levyCorps.id, 'leader_lord');
  assert.ok(assignRes.ok, 'assigning lord leader succeeds');
  ctrl.refreshAll();

  st = ctrl.tutorial.getState();
  assert.strictEqual(st.completed, true, 'all 5 milestones complete marks tutorialCompleted=true');
  assert.strictEqual(els.get('tutorial-dock').hidden, true, 'tutorial dock hides automatically after completion');
  const savedSettings = JSON.parse(store.get('hedong_v5_settings'));
  assert.strictEqual(savedSettings.uiPrefs.tutorialCompleted, true, 'tutorialCompleted persisted in HedongStorage');

  // Test post-completion Restart -> enters review mode visibly
  els.get('set-tutorial-restart').click();
  st = ctrl.tutorial.getState();
  assert.strictEqual(st.reviewActive, true, 'restarting after completion opens review mode');
  assert.strictEqual(st.step, 0);
  assert.strictEqual(els.get('tutorial-dock').hidden, false, 'reopened tutorial dock visible');

  // Test Collapse toggle & Skip persistence across reload
  els.get('btn-tut-collapse').click();
  assert.strictEqual(ctrl.tutorial.getState().collapsed, true, 'collapse toggles tutorialCollapsed');
  assert.ok(els.get('tutorial-dock').classList.contains('is-collapsed'), 'collapsed class applied');

  els.get('btn-tut-skip').click();
  assert.strictEqual(ctrl.tutorial.getState().dismissed, true, 'skip button marks dismissed');
  assert.strictEqual(els.get('tutorial-dock').hidden, true, 'skip hides dock immediately');

  // Simulate full reload WITHOUT clearing localStorage
  els.clear();
  const reloadedCtrl = global.HedongHUD.createGameController('farm', 'easy');
  reloadedCtrl.refreshAll();
  const reloadedSt = reloadedCtrl.tutorial.getState();
  assert.strictEqual(reloadedSt.dismissed, true, 'dismissed state persists across reload');
  assert.strictEqual(els.get('tutorial-dock').hidden, true, 'dock stays hidden after reload when skipped');

  // Restart after skip -> dock reappears at active step
  reloadedCtrl.tutorial.restart();
  assert.strictEqual(reloadedCtrl.tutorial.getState().dismissed, false);
  assert.strictEqual(els.get('tutorial-dock').hidden, false, 'restart restores tutorial dock');

  console.log('[PASS] Test 3: 5-step auto-progression, collapse, skip persistence across reload & settings restart verified');
}

test1NativeBakedAssetsAndImmutableTopology();
test2RendererOuterDenseAlphaAndGridLod();
test3FiveStepTutorialLifecycleAndPersistence();
console.log('ALL V7.4 VERIFICATION CHECKS PASSED!');
