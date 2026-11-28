/**
 * verify_v80_jin_expansion.js — 《河东残鼎》V8.0「晋国全境地图扩展 + 年代事件链」验收套件
 */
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
    height: 200,
    parentElement: {
      getBoundingClientRect: () => ({ width: 1280, height: 800, left: 0, top: 0 }),
      addEventListener: noop,
    },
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
    getBoundingClientRect: () => ({ width: 200, height: 200, left: 0, top: 0 }),
    getContext: () => ({
      clearRect: noop,
      fillRect: noop,
      strokeRect: noop,
      drawImage: noop,
      putImageData: noop,
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      measureText: (t) => ({ width: String(t || '').length * 8 }),
      save: noop,
      restore: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      stroke: noop,
      fill: noop,
      fillText: noop,
      arc: noop,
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
    getElementById: (id) => {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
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
  path.join(JS_DIR, 'war_ledger.js'),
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
const { MapRenderer } = global.HedongRenderer;

// ---------------------------------------------------------------------------
// 1. V9.0 地图与元数据硬校验
// ---------------------------------------------------------------------------
assert.strictEqual(meta.version, 'V9.2', 'meta.version must be V9.0');
assert.strictEqual(meta.geoVersion, 'v92_zhou_hexi_r2', 'meta.geoVersion must be v9_true_geo');
assert.strictEqual(meta.width, 6240, 'V9.0c width must be 6240');
assert.strictEqual(meta.height, 6000, 'V9.0c height must be 6000');
assert.deepStrictEqual(meta.grid_size, [3120, 3000], 'V9.0c offscreen grid_size must be [3120, 3000]');
assert.strictEqual(meta.settlement_cap, 150, 'settlement_cap must be 150');
assert.deepStrictEqual(meta.legacy_origin_200, [0, 0]);
assert.deepStrictEqual(meta.legacy_origin_px, [0, 0]);
assert.strictEqual(meta.provinces.length, 11756);
const passableCount = meta.provinces.filter((p) => p.passable).length;
assert.strictEqual(passableCount, 11741);
assert.strictEqual(meta.springs.length, 10, '10 springs expected');
assert.strictEqual(meta.fords.length, 14, '12 original and 2 new named fords expected');
for (const rk of ['yellow', 'fen', 'sushui', 'qin_river', 'hui_he', 'trib_nw', 'trib_n', 'trib_ne']) {
  assert.ok(Array.isArray(meta.river_polylines_200[rk]) && meta.river_polylines_200[rk].length >= 2, `Missing river polyline ${rk}`);
}
// RGB uniqueness
const rgbSet = new Set();
const provById = new Map();
for (const p of meta.provinces) {
  const k = p.rgb.join(',');
  assert.ok(!rgbSet.has(k), `Duplicate province RGB ${k}`);
  rgbSet.add(k);
  provById.set(p.id, p);
}
// Bidirectional adjacency & seam connectivity across 太行壶关口 / 霍太山北口 / 虞坂南渡 / 轵关东口
for (const p of meta.provinces) {
  for (const nb of p.neighbors) {
    const q = provById.get(nb.id);
    assert.ok(q, `Missing neighbor ${nb.id}`);
    assert.ok(q.neighbors.some((x) => x.id === p.id), `Asymmetric edge ${p.id} <-> ${nb.id}`);
  }
}
for (const seamName of ['太行壶关口', '霍太山北口', '虞坂南渡', '轵关东口']) {
  const sp = meta.provinces.find((p) => p.name === seamName);
  assert.ok(sp, `Seam province ${seamName} missing`);
  const seen = new Set([sp.id]);
  let q = [sp.id];
  let adjCount = 0;
  for (let d = 0; d < 4; d++) {
    const nq = [];
    for (const u of q) {
      for (const nb of provById.get(u).neighbors) {
        if (seen.has(nb.id) || nb.crossing === 'river') continue;
        const np = provById.get(nb.id);
        if (!np || !np.passable) continue;
        seen.add(nb.id);
        adjCount += 1;
        nq.push(nb.id);
      }
    }
    q = nq;
  }
  assert.ok(adjCount >= 8, `Expected passable connectivity around ${seamName}, got ${adjCount}`);
}
// Zhongtiao chariot forbidden preserved while Yellow River north bank & Henei/Jin-South accessible
const zhongzuo = meta.provinces.find((p) => p.id === meta.settlements.find((s) => s.id === 'v_zhongzuo')?.anchor_id);
assert.strictEqual(zhongzuo?.chariot_forbidden, true, 'Zhongtiao v_zhongzuo must keep chariot_forbidden');
for (const sid of ['town_wei', 'town_yu', 'v_maojin', 'cap_yi', 'town_huo', 'town_geng', 'town_guo', 'town_henei', 'town_qin_border']) {
  const s = meta.settlements.find((it) => it.id === sid);
  assert.ok(s, `Expansion settlement ${sid} missing`);
  const ap = provById.get(s.anchor_id);
  assert.strictEqual(ap?.chariot_forbidden, false, `${sid} anchor should allow wheeled/army passage`);
}
console.log('[OK] Section 1: V9.0 Map, Seam, River, Chariot & Geography integrity');

// ---------------------------------------------------------------------------
// 2. 营寨稳定 ID 更名、全晋初始态势与渲染尺度
// ---------------------------------------------------------------------------
const sim = new SimEngine(global.BALANCE_CONFIG_V5, meta);
sim.initCampaign('farm', 'easy');
const cand = sim.findBestFoundingCandidate();
sim.foundSettlement(cand, 'player');
const actorsMgr = new ActorsManager(sim, null);
const eventEngine = new EventEngine(sim, actorsMgr, null);
actorsMgr.syncPlayerReconUnits({ quiet: true });

const campMap = new Map(sim.nomadCamps.map((c) => [c.id, c.name]));
assert.strictEqual(campMap.get('camp_24'), '西山外帐');
assert.strictEqual(campMap.get('camp_23'), '东岭游猎帐');
assert.strictEqual(campMap.get('camp_21'), '西岭游猎营');
assert.strictEqual(campMap.get('camp_22'), '北岭游猎营');
assert.strictEqual(campMap.get('camp_605'), '北原大帐');
assert.strictEqual(campMap.get('camp_exp_north_w'), '吕梁北岭营');
assert.strictEqual(campMap.get('camp_exp_north_e'), '霍北外帐');
assert.strictEqual(campMap.get('camp_exp_gaoluo'), '东山山地营（约）');

assert.ok(sim.settlementById.get('cap_yi').households >= 220, 'cap_yi must not be clamped to 20..36');
assert.ok(sim.settlementById.get('town_huo').households >= 110, 'town_huo must not be clamped');
assert.ok(sim.settlementById.get('town_geng').households >= 65, 'town_geng must not be clamped');
assert.strictEqual(sim.provById.get(sim.settlementById.get('cap_yi').anchor_id).is_official_road, true, 'cap_yi must sit on official road network');
assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_yi_patrol'), 'ai_yi_patrol must initialize');
assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_huo_patrol'), 'ai_huo_patrol must initialize');
assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_yu_patrol'), 'ai_yu_patrol must initialize');

const fakeCanvas = global.document.createElement('canvas');
const renderer = new MapRenderer(fakeCanvas, fakeCanvas, sim, actorsMgr, {});
assert.strictEqual(renderer.worldW, 6240);
assert.strictEqual(renderer.worldH, 6000);
assert.strictEqual(renderer.gridW, 3120);
assert.strictEqual(renderer.gridH, 3000);
assert.strictEqual(renderer.miniW, 200);
assert.strictEqual(renderer.miniH, 192);
console.log('[OK] Section 2: Camps, Multi-Polity Setup, Official Roads & Dynamic Renderer');

// ---------------------------------------------------------------------------
// 3. 遗留 V6/V7 存档迁移（坐标自动对齐、增量补齐与幂等性）
// ---------------------------------------------------------------------------
const expIds = new Set([
  'cap_yi', 'town_huo', 'town_geng', 'town_wei', 'town_yu', 'town_guo', 'town_henei', 'town_qin_border',
  'v_tianma_qucun', 'v_jiangyi', 'v_fushan', 'v_linfen_gu', 'v_yangyi', 'v_lingshi_kou', 'v_jinzhong',
  'v_qu_jin', 'v_pu_jin', 'v_maojin', 'v_henei_zhiguan', 'v_henei_huai', 'v_taihang_east', 'v_luoyi_west',
  'slot_exp_fen_w1', 'slot_exp_fen_w2', 'slot_exp_huo_w', 'slot_exp_huo_s', 'slot_exp_yi_n', 'slot_exp_yi_e',
  'slot_exp_taihang_n', 'slot_exp_taihang_m', 'slot_exp_taihang_s', 'slot_exp_south_w', 'slot_exp_south_m',
  'slot_exp_south_e', 'slot_exp_jinzhong_n', 'slot_exp_henei_n', 'slot_exp_east_th_n', 'slot_exp_east_th_s',
]);
const legacyExportSim = sim.exportState();
delete legacyExportSim.expansionInitialized;
delete legacyExportSim.mapVersion;
delete legacyExportSim.geoVersion;
legacyExportSim.settlementsState = legacyExportSim.settlementsState
  .filter((st) => !expIds.has(st.id))
  .map((st) => ({ ...st, pos_200: [50, 50], pos_px: [800, 800] }));
const customRoadPid = sim.settlementById.get(sim.playerSettlementId).tiles[0];
legacyExportSim.officialRoadProvs = [...new Set([...(legacyExportSim.officialRoadProvs || []), customRoadPid])];
legacyExportSim.nomadCampsState = legacyExportSim.nomadCampsState
  .filter((c) => !c.id.startsWith('camp_exp_'))
  .map((c) => (c.id === 'camp_22' ? { ...c, name: '白狄南麓旧名', troops: 77, discoveredByPlayer: true } : c));
const legacyExportActors = actorsMgr.exportActorsState();
delete legacyExportActors.expansionActorsInitialized;
delete legacyExportActors.geoVersion;

const simMig = new SimEngine(global.BALANCE_CONFIG_V5, meta);
const actMig = new ActorsManager(simMig, null);
assert.strictEqual(simMig.importState(legacyExportSim), true, 'Legacy pre-V8/V9 save import failed');
assert.strictEqual(actMig.importActorsState(legacyExportActors), true, 'Legacy actors import failed');
const migJieyi = simMig.settlementById.get('cap_jieyi');
assert.ok(migJieyi.pos_px[1] > 2800, `Legacy coordinate must remap into V9 Hedong bounds, got y=${migJieyi.pos_px[1]}`);
assert.ok(simMig.settlementById.has('cap_yi'), 'Migration must append cap_yi');
assert.ok(simMig.settlementById.has('town_guo'), 'Migration must append town_guo');
const migPlayerRoadPid = simMig.settlementById.get(simMig.playerSettlementId).tiles[0];
assert.strictEqual(simMig.provById.get(migPlayerRoadPid).is_official_road, true, 'Player road must persist after migration');
assert.strictEqual(simMig.provById.get(simMig.settlementById.get('cap_yi').anchor_id).is_official_road, true, 'Expansion roads must link');
const migCamp22 = simMig.nomadCamps.find((c) => c.id === 'camp_22');
assert.strictEqual(migCamp22.name, '北岭游猎营', 'Legacy camp name must normalize by stable ID');
assert.strictEqual(migCamp22.troops, 77, 'Legacy camp troops must persist across migration');
assert.strictEqual(migCamp22.discoveredByPlayer, true);

// Double-import idempotency check
const countAfter1 = simMig.settlements.length;
const actorCountAfter1 = actMig.actors.length;
const reExportSim = simMig.exportState();
const reExportActors = actMig.exportActorsState();
assert.strictEqual(simMig.importState(reExportSim), true);
assert.strictEqual(actMig.importActorsState(reExportActors), true);
assert.strictEqual(simMig.settlements.length, countAfter1, 'Settlement count must stay identical across re-import');
assert.strictEqual(actMig.actors.length, actorCountAfter1, 'Actor count must stay identical across re-import');
console.log('[OK] Section 3: Legacy V6/V7 Save Migration & Idempotency');

// ---------------------------------------------------------------------------
// 4. 公元前编年历法、随机池隔离与历史大事件节点链（含 658/655 BCE 虞坂验收）
// ---------------------------------------------------------------------------
assert.strictEqual(sim.getHistoricalYearBce(1), 730);
assert.strictEqual(sim.getHistoricalYearBce(13), 718);
assert.strictEqual(sim.getHistoricalYearBce(52), 679);
assert.strictEqual(sim.getHistoricalYearBce(70), 661);
assert.strictEqual(sim.getHistoricalYearBce(71), 660);
assert.strictEqual(sim.getHistoricalYearBce(73), 658);
assert.strictEqual(sim.getHistoricalYearBce(76), 655);
assert.strictEqual(sim.getHistoricalYearBce(80), 651);
assert.strictEqual(sim.getHistoricalYearBce(81), 650);
assert.strictEqual(sim.getCalendarInfo().historicalYearText, '前 730 年');
assert.match(sim.getCalendarInfo().dateText, /^第 1 年 · [孟仲季][春夏秋冬] · 第 \d+ 日$/);

// Retired crises must never draw randomly
const evCri07 = eventEngine.events.find((e) => e.id === 'EVT_CRI_07');
const evCri10 = eventEngine.events.find((e) => e.id === 'EVT_CRI_10');
sim.year = 50; sim.generation = 3;
assert.strictEqual(eventEngine.matchesTrigger(evCri07, true), false, 'EVT_CRI_07 must not draw randomly');
assert.strictEqual(eventEngine.matchesTrigger(evCri10, true), false, 'EVT_CRI_10 must not draw randomly');
sim.year = 1; sim.generation = 1;

// Y1 (前 730) Strife fires once cleanly
sim.day = 16;
eventEngine.stepChronologicalEvents();
assert.strictEqual(eventEngine.pendingEvent?.event?.id, 'HIST_730_JIN_STRIFE');
assert.strictEqual(eventEngine.resolveChoice(0).ok, true);
assert.strictEqual(eventEngine.chronicleState.HIST_730_JIN_STRIFE.status, 'resolved');
eventEngine.stepChronologicalEvents();
assert.strictEqual(eventEngine.pendingEvent, null, 'HIST_730_JIN_STRIFE must not re-fire');

// Y13 (前 718) Quwo attacks Yi fires & respects condition
sim.year = 13; sim.seasonIndex = 0; sim.day = 20;
const relYiBefore = sim.getSettlementRelScore('cap_yi');
eventEngine.stepChronologicalEvents();
assert.strictEqual(eventEngine.pendingEvent?.event?.id, 'HIST_718_QUWO_ATTACKS_YI');
assert.strictEqual(eventEngine.resolveChoice(0).ok, true);
assert.ok(sim.getSettlementRelScore('cap_yi') > relYiBefore, 'Aiding Yi should improve cap_yi relation');

// Fast-forward skip check (jump to Y70 without triggering Y52 popup; settles Y52 as recorded)
sim.year = 70; sim.seasonIndex = 0; sim.day = 1;
eventEngine.stepChronologicalEvents();
assert.strictEqual(eventEngine.chronicleState.HIST_679_QUWO_UNIFIES_JIN.status, 'recorded');
assert.strictEqual(eventEngine.chronicleState.HIST_679_QUWO_UNIFIES_JIN.firedCount, 1);

// Load saves/acceptance_658bce_yuban.json -> resolve HIST_658_BORROW_PATH_1 -> step Y76 -> HIST_655_BORROW_PATH_2
const save658 = JSON.parse(fs.readFileSync(path.join(ROOT, 'test-fixtures', 'acceptance_658bce_yuban.json'), 'utf8'));
const sim658 = new SimEngine(global.BALANCE_CONFIG_V5, meta);
const act658 = new ActorsManager(sim658, null);
const ev658 = new EventEngine(sim658, act658, null);
const ledger658 = new global.HedongWar.WarLedger(sim658, act658);
sim658.warLedger = ledger658;
assert.strictEqual(sim658.importState(save658.sim), true);
assert.strictEqual(act658.importActorsState(save658.actors), true);
assert.strictEqual(ev658.importState(save658.events), true);
assert.strictEqual(sim658.getHistoricalYearBce(), 658);
sim658.day = 16;
const node658 = ev658.chronicleNodes.find((node) => node.id === 'HIST_658_BORROW_PATH_1');
ev658.presentEvent(node658, node658.targetId, { isForced: true, isChronicle: true });
assert.strictEqual(ev658.pendingEvent?.event?.id, 'HIST_658_BORROW_PATH_1');
const snapPreSave = ev658.exportState();
assert.strictEqual(snapPreSave.pendingEvent.eventId, 'HIST_658_BORROW_PATH_1');
assert.strictEqual(ev658.resolveChoice(0).ok, true);
assert.strictEqual(sim658.settlementById.get('v_maojin').owner, 'state_yu', 'Passage does not transfer land before battle');
assert.ok(ledger658.wars.some((war) => war.campaignKey === node658.id && war.status === 'active'));
for (let day = 0; day < 185 && ledger658.wars.some((war) => war.status === 'active'); day++) {
  sim658.totalDays++;
  act658.stepDay();
}
assert.strictEqual(ledger658.wars[0].status, 'closed');

// Verify player ownership protection: if player already captured town_guo before 655 BCE, event NEVER overwrites player's town!
const guo = sim658.settlementById.get('town_guo');
guo.owner = 'player';
guo.relation = 'player';
sim658.year = 76; sim658.seasonIndex = 2; sim658.day = 16;
ev658.stepChronologicalEvents();
assert.strictEqual(ev658.pendingEvent?.event?.id, 'HIST_655_BORROW_PATH_2');
assert.strictEqual(ev658.resolveChoice(0).ok, true);
assert.strictEqual(sim658.settlementById.get('town_guo').owner, 'player', 'Player-owned town_guo MUST NEVER be overwritten!');
assert.strictEqual(sim658.settlementById.get('town_yu').owner, 'state_yu', 'Given a player-held objective, no automatic transfer of other towns');

// Save/Load exact-once guard for 658/655 events
const savedPost655 = ev658.exportState();
const ev658Reload = new EventEngine(sim658, act658, null);
assert.strictEqual(ev658Reload.importState(savedPost655), true);
ev658Reload.stepChronologicalEvents();
assert.strictEqual(ev658Reload.pendingEvent, null, 'Already resolved chronicle node must never re-fire after reload');
console.log('[OK] Section 4: Chronological Events, 658/655 BCE Yuban Cascade & Save/Load Safety');
console.log('[PASS] V8.0 全境扩图与年代事件链全部验收通过！');
