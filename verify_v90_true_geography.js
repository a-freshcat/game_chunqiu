/**
 * verify_v90_true_geography.js — 《河东残鼎》V9.0 真实比例地理与全晋战略重绘硬验收套件
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

function createDomAndStorage() {
  const store = new Map();
  const els = new Map();
  const noop = () => {};
  const makeEl = (id = '') => ({
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    className: '',
    dataset: {},
    style: {},
    width: 200,
    height: 192,
    parentElement: { getBoundingClientRect: () => ({ width: 1280, height: 800, left: 0, top: 0 }), addEventListener: noop },
    classList: {
      _set: new Set(),
      add(...xs) { xs.forEach((x) => this._set.add(x)); },
      remove(...xs) { xs.forEach((x) => this._set.delete(x)); },
      toggle(x, f) { if (f === undefined) { if (this._set.has(x)) this._set.delete(x); else this._set.add(x); } else if (f) this._set.add(x); else this._set.delete(x); },
      contains(x) { return this._set.has(x); },
    },
    setAttribute: noop,
    getAttribute: () => null,
    addEventListener: noop,
    getBoundingClientRect: () => ({ width: 200, height: 192, left: 0, top: 0 }),
    getContext: () => ({
      clearRect: noop, fillRect: noop, strokeRect: noop, drawImage: noop, putImageData: noop,
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      measureText: (t) => ({ width: String(t || '').length * 8 }),
      save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, fill: noop, fillText: noop, arc: noop,
    }),
    querySelectorAll: () => [],
  });
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  global.document = {
    getElementById: (id) => { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    createElement: (tag) => makeEl(tag),
    querySelectorAll: () => [],
    addEventListener: noop,
    documentElement: { addEventListener: noop },
    body: { classList: makeEl().classList },
  };
  global.window = global;
  global.window.addEventListener = noop;
  global.window.removeEventListener = noop;
  global.performance = { now: () => Date.now() };
  global.Audio = class { constructor() { this.loop = false; this.volume = 0; } play() { return Promise.resolve(); } pause() {} addEventListener() {} };
  global.Image = class { set src(_) { if (this.onload) setImmediate(this.onload); } };
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = noop;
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

const meta = global.PROVINCES_V5_META;
const { SimEngine } = global.HedongSim;
const { ActorsManager } = global.HedongActors;
const { EventEngine } = global.HedongEvents;

function minInteriorBendDeg(pts) {
  let minDeg = 180;
  for (let i = 1; i < pts.length - 1; i++) {
    const ax = pts[i - 1][0] - pts[i][0];
    const ay = pts[i - 1][1] - pts[i][1];
    const bx = pts[i + 1][0] - pts[i][0];
    const by = pts[i + 1][1] - pts[i][1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
    const deg = (Math.acos(cos) * 180) / Math.PI;
    if (deg < minDeg) minDeg = deg;
  }
  return minDeg;
}

function distPointToPolyline(pt, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[i + 1];
    const vx = bx - ax;
    const vy = by - ay;
    const vv = vx * vx + vy * vy;
    const t = vv < 1e-12 ? 0 : Math.max(0, Math.min(1, ((pt[0] - ax) * vx + (pt[1] - ay) * vy) / vv));
    const d = Math.hypot(pt[0] - (ax + t * vx), pt[1] - (ay + t * vy));
    if (d < best) best = d;
  }
  return best;
}

function main() {
  // 1. Equal-aspect projection, dimensions & cross-section audit report
  assert.strictEqual(meta.version, 'V9.2');
  assert.strictEqual(meta.geoVersion, 'v92_zhou_hexi_r2');
  assert.deepStrictEqual(meta.logical_grid, [260, 250]);
  assert.strictEqual(meta.width, 6240);
  assert.strictEqual(meta.height, 6000);
  assert.deepStrictEqual(meta.grid_size, [3120, 3000]);
  const ratioDiff = Math.abs((meta.projection.aspect_cos * (114.55 - 109.55)) / (38.16 - 34.29) - (260 / 250));
  assert.ok(ratioDiff < 0.01, `Projection equal-aspect drift ${ratioDiff}`);

  if (process.argv.includes('--source-artifacts')) {
    const audit = JSON.parse(fs.readFileSync(path.join(ROOT, 'test-fixtures', 'geography', 'geography_audit_report.json'), 'utf8'));
    assert.strictEqual(audit.sections.length, 3);
    for (const sec of audit.sections) {
      assert.ok(['霍州段', '临汾段', '襄汾段'].includes(sec.name), `Unexpected section ${sec.name}`);
      assert.ok(sec.A_px_sim > 0 && sec.B_over_A >= 2.50, `Section ${sec.name} B/A=${sec.B_over_A} < 2.50`);
    }
    console.log('[PASS] The three source-map sections pass the B/A ratio check');
  }

  // 2. Watertight Fenkou confluence, curved Qin/Hui rivers, N-junction, blunt bends & V9.0b Hedong density/tributaries
  const rp = meta.river_polylines_200;
  const sp = meta.mountain_spines_200;
  const fenEnd = rp.fen[rp.fen.length - 1];
  const minDistFenToYellow = distPointToPolyline(fenEnd, rp.yellow);
  assert.ok(minDistFenToYellow <= 0.15, `Fenkou confluence gap ${minDistFenToYellow} > 0.15`);
  assert.ok(rp.fen[0][0] >= 155 && rp.fen[0][1] < 10, `Fen NE source must extend into northern Jinzhong, got ${rp.fen[0]}`);
  assert.ok(rp.qin_river.length >= 20 && rp.hui_he.length >= 20, 'Smoothed Qin & Hui rivers must be curved multi-segment polylines');

  // Verify V9.0b Qin upper/mid mountain meanders (not straight line) & trib_ne continuous east exit
  const qinUpperPts = rp.qin_river.filter((pt) => pt[1] >= 90 && pt[1] <= 173);
  assert.ok(qinUpperPts.length >= 12, 'Qin upper/mid stretch must have rich meander vertices');
  let qinDirChanges = 0;
  for (let i = 2; i < qinUpperPts.length; i++) {
    const dx1 = qinUpperPts[i - 1][0] - qinUpperPts[i - 2][0];
    const dx2 = qinUpperPts[i][0] - qinUpperPts[i - 1][0];
    if (dx1 * dx2 < 0) qinDirChanges++;
  }
  assert.ok(qinDirChanges >= 3, `Qin upper/mid must meander horizontally (>=3 reversals), got ${qinDirChanges}`);
  assert.ok(rp.trib_ne[0][0] >= 225, `trib_ne must originate on east foot of Taihang, got ${rp.trib_ne[0]}`);
  assert.ok(rp.trib_ne[rp.trib_ne.length - 1][0] >= 260, `trib_ne must exit past eastern boundary, got ${rp.trib_ne[rp.trib_ne.length - 1]}`);

  const calcMedDiam = (arr) => {
    const pxAreas = arr.filter((p) => p.passable).map((p) => p.area_sim * 36).sort((a, b) => a - b);
    const med = pxAreas[Math.floor(pxAreas.length / 2)];
    return 2 * Math.sqrt(med / Math.PI);
  };
  const hedongMedDiam = calcMedDiam(meta.provinces.filter((p) => p.region === 'hedong'));
  const outerMedDiam = calcMedDiam(meta.provinces.filter((p) => p.region !== 'hedong'));
  assert.ok(hedongMedDiam >= 55 && hedongMedDiam <= 65, `V9.0c Hedong world cell diameter must be 55..65px, got ${hedongMedDiam.toFixed(1)}`);
  assert.ok(outerMedDiam >= 55 && outerMedDiam <= 65, `V9.0c Outer world cell diameter must be 55..65px, got ${outerMedDiam.toFixed(1)}`);
  assert.ok(Math.max(outerMedDiam / hedongMedDiam, hedongMedDiam / outerMedDiam) <= 1.25, `Inner/Outer cell uniformity ratio exceeded 1.25: ${hedongMedDiam.toFixed(1)} vs ${outerMedDiam.toFixed(1)}`);

  // Verify no sharp jagged angles on Tongguan Yellow River bend or Wangwu mountain ridge
  const yrMinDeg = minInteriorBendDeg(rp.yellow);
  const wwMinDeg = minInteriorBendDeg(sp.wangwu);
  const thMinDeg = minInteriorBendDeg(sp.taihang);
  assert.ok(yrMinDeg >= 135, `Yellow River bend must be smooth/blunt, got min interior angle ${yrMinDeg.toFixed(1)}°`);
  assert.ok(wwMinDeg >= 135, `Wangwu ridge must be blunt, got min interior angle ${wwMinDeg.toFixed(1)}°`);
  assert.ok(thMinDeg >= 135, `Taihang ridge must be smooth, got min interior angle ${thMinDeg.toFixed(1)}°`);

  // Verify N-shaped Taihang-Wangwu-Zhongtiao shared nodes
  const ztEnd = sp.zhongtiao[sp.zhongtiao.length - 1];
  const wwStart = sp.wangwu[0];
  const wwEnd = sp.wangwu[sp.wangwu.length - 1];
  const thEnd = sp.taihang[sp.taihang.length - 1];
  assert.ok(Math.hypot(ztEnd[0] - wwStart[0], ztEnd[1] - wwStart[1]) < 0.05, 'Zhongtiao-Wangwu shared node mismatch');
  assert.ok(Math.hypot(wwEnd[0] - thEnd[0], wwEnd[1] - thEnd[1]) < 0.05, 'Wangwu-Taihang shared node mismatch');

  // 3. Polities, uncertain (约) labels & no duplicate Jin capital east of Taihang
  const sim = new SimEngine(global.BALANCE_CONFIG_V5, meta);
  sim.initCampaign('farm', 'easy');
  const requiredIds = [
    'cap_jieyi', 'town_quwo', 'cap_yi', 'town_huo', 'town_geng', 'town_wei', 'town_yu', 'town_guo',
    'town_henei', 'town_qin_border', 'v_taihang_east', 'v_jinzhong', 'v_henei_huai', 'v_henei_zhiguan', 'v_luoyi_west',
  ];
  for (const id of requiredIds) {
    assert.ok(sim.settlementById.has(id), `Missing polity/settlement ${id}`);
  }
  for (const approxId of ['town_huo', 'town_geng', 'town_wei', 'town_yu', 'town_guo', 'town_henei', 'v_taihang_east', 'v_jinzhong', 'v_henei_huai']) {
    assert.ok(sim.settlementById.get(approxId).name.includes('约）'), `${approxId} must bear （约）`);
  }
  const eastCaps = sim.settlements.filter((s) => s.hierarchy === 'capital' && s.pos_200[0] > 180);
  assert.strictEqual(eastCaps.length, 0, 'Must never place duplicate Jin capital east of Taihang');

  // 4. Nomad camp relocation (>= 20 steps from Jin-South core) + Gaoluo HIST_660 wake
  const coreAnchors = ['cap_jieyi', 'town_quwo', 'cap_yi'].map((id) => sim.settlementById.get(id).anchor_id);
  const dCore = sim.bfsGraphDist(coreAnchors, true, 80);
  for (const c of sim.nomadCamps) {
    const dist = dCore.get(c.anchor_id) ?? 999;
    assert.ok(dist >= 20, `Camp ${c.id} (${c.name}) too close to Jin-South core: ${dist} < 20`);
  }
  const gaoluo = sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo');
  assert.strictEqual(gaoluo.initialHostile, false, 'Gaoluo camp must start non-hostile before HIST_660');
  const candV9 = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(candV9, 'player'), 'player settlement must found before chronicle trigger');
  const actorsMgr = new ActorsManager(sim, null);
  const eventEngine = new EventEngine(sim, actorsMgr, null);
  sim.resources.wealth = 300;
  eventEngine.chronicleState.HIST_661_GENG_HUO_WEI = { status: 'resolved', firedCount: 1 };
  sim.year = 71; // HIST_660_DONGSHAN_GAOLUO (前 660 年)
  sim.seasonIndex = 2;
  sim.day = 16;
  eventEngine.stepChronologicalEvents();
  assert.strictEqual(eventEngine.pendingEvent?.event?.id, 'HIST_660_DONGSHAN_GAOLUO');
  assert.strictEqual(eventEngine.resolveChoice(1).ok, true);
  assert.strictEqual(sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo').initialHostile, true, 'HIST_660 must awaken Gaoluo hostility');

  // 5. Chariot reachability across Huguan/Zhiguan/Fords + 0 Zhongtiao valley chariot leaks
  const canChariotReach = (startPid, goalPid) => {
    const seen = new Set([startPid]);
    const q = [startPid];
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      if (u === goalPid) return true;
      for (const nb of sim.provById.get(u).neighbors) {
        if (nb.crossing === 'river' || seen.has(nb.id)) continue;
        const np = sim.provById.get(nb.id);
        if (!np || !np.passable || np.chariot_forbidden) continue;
        seen.add(nb.id);
        q.push(nb.id);
      }
    }
    return false;
  };
  const jieyiPid = sim.settlementById.get('cap_jieyi').anchor_id;
  for (const tid of ['town_henei', 'v_taihang_east', 'town_qin_border', 'v_jinzhong', 'cap_yi']) {
    const targetPid = sim.settlementById.get(tid).anchor_id;
    assert.strictEqual(canChariotReach(jieyiPid, targetPid), true, `Army/chariot path must reach ${tid}`);
  }
  const valleyLeaks = [...sim.provById.values()].filter((p) => (p.id >= 4 && p.id <= 12 && p.id !== 6) && !p.chariot_forbidden);
  assert.strictEqual(valleyLeaks.length, 0, 'Zhongtiao 5 valleys must block chariots');

  // 6. Export version contract + deterministic V8->V9 migration + idempotency
  const exp = sim.exportState();
  assert.strictEqual(exp.version, 'v7.2', 'exportState().version contract must remain v7.2');
  assert.strictEqual(exp.geoVersion, 'v92_zhou_hexi_r2');
  const v8Legacy = JSON.parse(JSON.stringify(exp));
  delete v8Legacy.geoVersion;
  v8Legacy.mapVersion = 'V8.0';
  v8Legacy.settlementsState = v8Legacy.settlementsState
    .filter((s) => s.id !== 'town_henei' && s.id !== 'town_qin_border')
    .map((s) => (s.id === 'cap_jieyi' ? { ...s, pos_200: [80, 120], pos_px: [1280, 1920] } : s));
  const actExp = actorsMgr.exportActorsState();
  delete actExp.geoVersion;
  const sMig = new SimEngine(global.BALANCE_CONFIG_V5, meta);
  const aMig = new ActorsManager(sMig, null);
  assert.strictEqual(sMig.importState(v8Legacy), true);
  assert.strictEqual(aMig.importActorsState(actExp), true);
  assert.ok(sMig.settlementById.has('town_henei') && sMig.settlementById.has('town_qin_border'), 'V8->V9 migration must backfill new Henei/Qin polities');
  assert.strictEqual(sMig.settlementById.get('cap_jieyi').anchor_id, jieyiPid, 'Migrated cap_jieyi anchor aligned to V9 #909');

  // 7. V9.0b MapRenderer camera zoom calibration, Grid LOD, Settlement LOD & Fog Watermark Guard
  const { MapRenderer } = global.HedongRenderer;
  assert.strictEqual(typeof MapRenderer.prototype.pickProvinceAtWorld, 'function', 'MapRenderer.pickProvinceAtWorld must exist');
  assert.ok(MapRenderer.getGridLodAlpha(0.35) <= 0.05, 'far macro grid LOD alpha must be <= 0.05');
  assert.ok(MapRenderer.getGridLodAlpha(0.96) >= 0.16 && MapRenderer.getGridLodAlpha(0.96) <= 0.24, 'V9 default zoom grid LOD alpha must sit in 0.16..0.24');

  const drawnTexts = [];
  const noop = () => {};
  const mockCtx = {
    save: noop, restore: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
    drawImage: noop, putImageData: noop, translate: noop, scale: noop,
    setLineDash: noop, beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, stroke: noop, fill: noop, arc: noop,
    quadraticCurveTo: noop, rotate: noop,
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    measureText: (t) => ({ width: String(t || '').length * 8 }),
    fillText: (txt) => drawnTexts.push(String(txt)),
    strokeText: noop,
  };
  const rCanvas = {
    width: 1440,
    height: 900,
    classList: { add: noop, remove: noop },
    parentElement: { getBoundingClientRect: () => ({ width: 1440, height: 900, left: 0, top: 0 }), addEventListener: noop },
    addEventListener: noop,
    getBoundingClientRect: () => ({ width: 1440, height: 900, left: 0, top: 0 }),
    getContext: () => mockCtx,
  };
  const renderer = new MapRenderer(rCanvas, rCanvas, sim, actorsMgr, global.ATLAS_V5, {
    onHover: noop, onLeftClick: noop, onRightClick: noop,
  });
  assert.strictEqual(renderer.worldW, 6240);
  assert.strictEqual(renderer.worldH, 6000);
  assert.strictEqual(renderer.gridW, 3120);
  assert.strictEqual(renderer.gridH, 3000);
  assert.ok(renderer.getDefaultZoom() >= 0.92 && renderer.getDefaultZoom() <= 0.96, `Expected default V9.0c zoom 0.92..0.96, got ${renderer.getDefaultZoom()}`);
  renderer.provIdGrid = new Uint16Array(renderer.gridW * renderer.gridH);
  // Assign Taihang ridge watermark point (scaled 3390*1.5=5085, 1850*1.5=2775 -> grid 2542, 1387)
  const taihangProv = meta.provinces.find((p) => p.name === '太行中脊') || meta.provinces.find((p) => !sim.isExplored(p.id));
  assert.ok(!sim.isExplored(taihangProv.id), 'Taihang ridge probe prov must start unexplored');
  const gxTh = Math.floor((5085 * renderer.gridW) / renderer.worldW);
  const gyTh = Math.floor((2775 * renderer.gridH) / renderer.worldH);
  renderer.provIdGrid[gyTh * renderer.gridW + gxTh] = taihangProv.id;
  const gxJy = Math.floor((1606 * renderer.gridW) / renderer.worldW);
  const gyJy = Math.floor((4647 * renderer.gridH) / renderer.worldH);
  renderer.provIdGrid[gyJy * renderer.gridW + gxJy] = 909;
  assert.strictEqual(renderer.pickProvinceAtWorld(5085, 2775)?.id, taihangProv.id, 'pickProvinceAtWorld maps 6240x6000 -> 3120x3000 accurately');
  assert.strictEqual(renderer.pickProvinceAtWorld(1606, 4647)?.id, 909, 'pickProvinceAtWorld resolves Jieyi #909');
  assert.strictEqual(renderer.pickProvinceAtWorld(-10, 100), null, 'pickProvinceAtWorld clamps out-of-bounds cleanly');

  drawnTexts.length = 0;
  renderer._drawGeoWatermarkLabels();
  assert.strictEqual(drawnTexts.some((t) => t.includes('太 行')), false, 'Unexplored Taihang watermark must stay hidden under fog!');
  assert.strictEqual(drawnTexts.some((t) => t.includes('晋 中')), false, 'Unexplored Jinzhong watermark must stay hidden under fog!');

  // Reveal Taihang watermark tile and re-check
  sim.exploredProvIds.add(taihangProv.id);
  drawnTexts.length = 0;
  renderer._drawGeoWatermarkLabels();
  assert.strictEqual(drawnTexts.some((t) => t.includes('太 行')), true, 'Explored Taihang watermark must render once explored');

  // Verify T1 village nameplate suppression at macro zoom (<0.58) vs restoration at near zoom (0.94)
  renderer.provEdgeMask = new Uint8Array(renderer.gridW * renderer.gridH);
  renderer.provBounds = new Uint16Array(12500 * 4);
  renderer.imgs = { relief: {}, flood: {}, settleAtlas: {}, settleAtlasV62: {}, unitAtlas: {} };
  renderer.assetsReady = true;
  sim.revealAroundProvs([
    sim.settlementById.get('cap_jieyi').anchor_id,
    sim.settlementById.get('v_yishi').anchor_id,
  ], 1, false);
  const jyMacroP = sim.provById.get(sim.settlementById.get('cap_jieyi').anchor_id);
  const yishiMacroP = sim.provById.get(sim.settlementById.get('v_yishi').anchor_id);
  renderer.cam.x = (jyMacroP.centroid_px[0] + yishiMacroP.centroid_px[0]) / 2;
  renderer.cam.y = (jyMacroP.centroid_px[1] + yishiMacroP.centroid_px[1]) / 2;
  renderer.cam.zoom = 0.40;
  drawnTexts.length = 0;
  renderer.render(1.0, 0.016);
  assert.strictEqual(drawnTexts.some((t) => t.includes('猗氏')), false, 'Macro zoom (<0.58) must hide T1 village labels');
  assert.strictEqual(drawnTexts.some((t) => t.includes('解邑')), true, 'Macro zoom (<0.58) must keep major capital labels');

  renderer.cam.zoom = 0.94;
  drawnTexts.length = 0;
  renderer.render(1.0, 0.016);
  assert.strictEqual(drawnTexts.some((t) => t.includes('猗氏')), true, 'Near/default zoom (>=0.58) must render T1 village labels');

  console.log(`[PASS] ALL V9.0c TRUE-GEOGRAPHY & 6240x6000 CHECKS PASSED! (Hedong=${hedongMedDiam.toFixed(1)}px, Outer=${outerMedDiam.toFixed(1)}px, defZoom=${renderer.getDefaultZoom()})`);
}

main();
