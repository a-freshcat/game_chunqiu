'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = { innerWidth: 1440, innerHeight: 900, addEventListener: () => {} };
global.document = {
  createElement: () => ({
    width: 100,
    height: 100,
    getContext: () => ({
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
    }),
  }),
};

for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/atlas_v5.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/map_renderer.js',
]) {
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'mvp_web', file), 'utf8'), { filename: file });
}

const atlasPng = path.join(__dirname, 'mvp_web', 'assets', 'atlas_capitals_v9.png');
assert.ok(fs.existsSync(atlasPng) && fs.statSync(atlasPng).size > 20000, 'atlas_capitals_v9.png must exist');
assert.ok(window.ATLAS_V5.capitals_v9_sheet, 'ATLAS_V5.capitals_v9_sheet must exist');
for (const key of ['t7_royal_zhou', 't6_capital_ply', 't6_seat_cap_yi', 't5_city_jieyi', 't5_city_player']) {
  const r = window.ATLAS_V5.capitals_v9?.[key];
  assert.ok(r && Array.isArray(r.rect) && r.rect[2] > 120 && r.rect[3] > 100 && Array.isArray(r.anchor), `capitals_v9 sprite ${key} metadata valid`);
}
console.log('[PASS] atlas_capitals_v9.png 与 ATLAS_V5 元数据校验');

const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
const actors = new window.HedongActors.ActorsManager(sim, null);
assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));

const byId = (id) => sim.settlementById.get(id);

// Verify exact 7-tier [minHh, popCap] bands
const expectedBands = {
  1: [5, 30],
  2: [25, 100],
  3: [75, 300],
  4: [200, 1200],
  5: [1000, 10000],
  6: [4000, 20000],
  7: [10000, 50000],
};
for (const [tStr, [lo, hi]] of Object.entries(expectedBands)) {
  const spec = sim.getSettlementTierSpec(Number(tStr));
  assert.deepEqual([spec.minHh, spec.popCap], [lo, hi], `T${tStr} band must be ${lo}..${hi}`);
}

// Every active settlement starts inside its own tier band
for (const s of sim.settlements) {
  if (s.is_reserved_slot) continue;
  const [lo, hi] = expectedBands[s.tier || 1];
  assert.ok(s.households >= lo && s.households <= hi, `${s.id} (T${s.tier}) hh=${s.households} must be inside ${lo}..${hi}`);
}

// Across 6 fresh runs, opening populations vary randomly within each tier band
const seenLuoyi = new Set();
const seenYi = new Set();
const seenJieyi = new Set();
const seenQuwo = new Set();
for (let k = 0; k < 6; k++) {
  const sRun = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  const b = (id) => sRun.settlementById.get(id).households;
  assert.ok(b('cap_luoyi') >= 10000 && b('cap_luoyi') <= 50000);
  assert.ok(b('cap_yi') >= 4000 && b('cap_yi') <= 20000);
  assert.ok(b('cap_jieyi') >= 1000 && b('cap_jieyi') <= 10000);
  assert.ok(b('town_quwo') >= 1000 && b('town_quwo') <= 10000);
  seenLuoyi.add(b('cap_luoyi'));
  seenYi.add(b('cap_yi'));
  seenJieyi.add(b('cap_jieyi'));
  seenQuwo.add(b('town_quwo'));
}
assert.ok(seenLuoyi.size > 1 && seenYi.size > 1 && seenJieyi.size > 1 && seenQuwo.size > 1, '开局城邑人口应在所属区间内每局随机生成');
console.log('[PASS] 七阶重叠人口区间 (5-30 .. 10000-50000) 与开局区间随机生成校验');

const luoyi = byId('cap_luoyi');
assert.deepEqual([luoyi.tier, luoyi.hierarchy], [7, 'capital']);
assert.equal(sim.getSettlementPopCap(luoyi), 50000);
assert.match(sim.getSettlementStance(luoyi).label, /T7 王畿·周王城/);
assert.equal(sim.getTargetTradeProfile(luoyi, false).sellMult, 1.42);

const yi = byId('cap_yi');
assert.deepEqual([yi.tier, yi.hierarchy], [6, 'capital']);
assert.equal(sim.getSettlementPopCap(yi), 20000);
assert.match(sim.getSettlementStance(yi).label, /T6 诸侯国都/);

const jieyi = byId('cap_jieyi');
const quwo = byId('town_quwo');
assert.equal(quwo.name, '曲沃邑');
assert.equal(quwo.tier, 5);
assert.equal(sim.getSettlementPopCap(jieyi), 10000);
assert.equal(sim.getSettlementPopCap(quwo), 10000);
assert.equal(sim.getTargetTradeProfile(jieyi, false).sellMult, 1.25);
assert.equal(sim.getTargetTradeProfile(jieyi, false).saltUnitPrice, 2.7);
assert.equal(sim.getTargetTradeProfile(quwo, false).sellMult, 1.25);
assert.equal(sim.getTargetTradeProfile(quwo, false).saltUnitPrice, 2.85);

for (const tid of ['town_huo', 'town_guo', 'town_yu', 'town_henei', 'town_liang', 'town_rui', 'town_geng', 'town_wei', 'town_qin_border', 'cap_yi', 'cap_luoyi']) {
  const s = byId(tid);
  const prof = sim.getTargetTradeProfile(s, false);
  assert.notEqual(prof.tierKey, 'agri_minor', `${tid} must not fall back to 普通农耕村（小市）`);
  assert.ok(!/普通农耕村/.test(prof.label), `${tid} label must not say 普通农耕村: ${prof.label}`);
  assert.ok(prof.sellMult >= 1.08, `${tid} sellMult must be >= 1.08, got ${prof.sellMult}`);
}
console.log('[PASS] 列国城邑市集阶梯完整无降档');

// Progressive salt & monopoly yield checks up to 50000
assert.equal(sim.computeEffectiveSaltNeed(150), 150);
assert.equal(sim.computeEffectiveSaltNeed(1200), 500);
assert.equal(sim.computeEffectiveSaltNeed(10000), 1380);
assert.equal(sim.computeEffectiveSaltNeed(20000), 1980);
assert.equal(sim.computeEffectiveSaltNeed(50000), 3180);

// Progressive levy pool & 50 + patrol T6 garrison
assert.equal(sim._computeTieredLevyPool(180, 0.5), 90);
assert.equal(sim._computeTieredLevyPool(1200, 0.5), 450);
assert.equal(sim._computeTieredLevyPool(10000, 0.5), 1550);
assert.equal(sim._computeTieredLevyPool(20000, 0.5), 2550);
assert.equal(sim._computeTieredLevyPool(50000, 0.5), 5250);
const yiPatrol = actors.actors.find((a) => a.id === 'ai_yi_patrol');
const yiGarrison = actors._getSiegeGarrisonSpec(yi);
assert.equal(yiGarrison.expectedHp, 50 + (yiPatrol?.hp || 0), `cap_yi garrison equals 50 + patrol (${yiGarrison.expectedHp})`);
assert.equal(yiGarrison.fortMult, 1.65);

// 8-season sustainability for cap_luoyi, cap_yi, town_liang
for (let k = 0; k < 8; k++) sim.settleSeason();
assert.equal(luoyi.crisisState, null);
assert.equal(yi.crisisState, null);
assert.equal(byId('town_liang').crisisState, null);
console.log('[PASS] 5段递减耗盐/征兵、T6守军封顶与 T4–T7 大邑跨8季稳态校验');

// Dynamic T7 春秋霸主 + 20000 -> 50000 popCap expansion & batched natural growth
const ps = byId(sim.playerSettlementId);
ps.tier = 5;
ps.hierarchy = 'city';
sim.playerState = { founded: false, stateName: '', foundedYear: null, capitalId: null, royalInvestiture: false };
sim.households = { core: 1400, inlaw: 700, external: 700, serf: 0 };
sim.reconcileHouseholdsAndLabor();
sim.resources.grain = 120000;
sim.resources.wealth = 120000;
sim.resources.salt = 8000;
sim.stability = 85;
sim.taxRate = 0.1;
sim.cachedTroopCounts = { player: 5000 };
assert.notEqual(sim.computeHegemonStatus(null)?.polityKey, 'player');
assert.equal(sim.getSettlementPopCap(ps), 10000);

sim.flags.saltMonopolyBroken = true;
assert.equal(sim.getSaltMonopolyYield(), 90);

const hhBeforeGrowth = sim.totalHouseholds();
sim.settleSeason();
const hhAfterGrowth = sim.totalHouseholds();
assert.ok(hhAfterGrowth - hhBeforeGrowth > 10, `2800 hh urban growth should scale smoothly (gained ${hhAfterGrowth - hhBeforeGrowth})`);
assert.ok(sim.events.slice(0, 12).some((e) => /大邑蕃衍生息/.test(e)), 'Urban bulk growth emits 1 summary event');

ps.tier = 6;
ps.hierarchy = 'capital';
ps.households = 8000;
sim.households = { core: 4000, inlaw: 2000, external: 2000, serf: 0 };
sim.reconcileHouseholdsAndLabor();
assert.equal(sim.getSettlementPopCap(ps), 20000);
assert.equal(sim.getSaltMonopolyYield(), 260);

sim.playerState = { founded: true, stateName: '晋', foundedYear: 5, capitalId: ps.id, royalInvestiture: false };
const hegPlayer = sim.computeHegemonStatus(null);
assert.equal(hegPlayer?.polityKey, 'player');
assert.equal(sim.isHegemonCapital(ps), true);
assert.equal(sim.getEffectiveDisplayTier(ps), 7);
assert.equal(sim.getSettlementPopCap(ps), 50000, 'T7 春秋霸主上限动态升至 50000');
assert.equal(sim.getSaltMonopolyYield(), 600);
assert.equal(sim.getTargetTradeProfile(ps, false).sellMult, 1.38);

sim.cachedTroopCounts = { player: 1, jin_yi: 4000 };
assert.equal(sim.computeHegemonStatus(null), null);
assert.equal(sim.isHegemonCapital(ps), false);
assert.equal(sim.getSettlementPopCap(ps), 20000, '失霸后上限回落至 T6 20000');
console.log('[PASS] 动态 T7 春秋霸主（20000->50000 拓疆 + 批量生息 + 盐利阶梯）校验');

// Renderer key dispatch
const fakeCanvas = {
  getContext: () => ({}),
  width: 800,
  height: 600,
  addEventListener: () => {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
  parentElement: { addEventListener: () => {}, clientWidth: 800, clientHeight: 600 },
};
const fakeMini = { getContext: () => ({}), width: 200, height: 200, addEventListener: () => {} };
const mr = new window.HedongRenderer.MapRenderer(fakeCanvas, fakeMini, sim, actors, window.ATLAS_V5);
assert.equal(mr._getSettlementCapitalV9SpriteKey(luoyi), 't7_royal_zhou');
assert.equal(mr._getSettlementCapitalV9SpriteKey(yi), 't6_seat_cap_yi');
assert.equal(mr._getSettlementCapitalV9SpriteKey(ps), 't6_capital_ply');
for (const s of sim.settlements) {
  if (!s.is_reserved_slot && s.tier <= 4) {
    assert.equal(mr._getSettlementCapitalV9SpriteKey(s), null, s.id);
    assert.ok(mr._getSettlementV62SpriteKey(s), s.id);
  }
}
assert.equal(mr._getSettlementV62SpriteKey(byId('town_huo')), 't3_town_quwo');
assert.equal(mr._getSettlementV62SpriteKey({ ...byId('town_huo'), owner: 'player' }), 't3_town_ply');
assert.equal(mr._getSettlementV62SpriteKey(jieyi), 't4_city_jieyi');
assert.equal(mr._getSettlementCapitalV9SpriteKey(jieyi), 't5_city_jieyi');
assert.equal(mr._getSettlementCapitalV9SpriteKey({ ...jieyi, owner: 'player' }), 't5_city_jieyi');
assert.equal(mr._getSettlementCapitalV9SpriteKey({ ...ps, tier: 5 }), 't5_city_player');
assert.equal(mr._getSettlementCapitalV9SpriteKey({ ...ps, tier: 5, is_reserved_slot: true }), null);
assert.equal(mr._getSettlementCapitalV9SpriteKey({ ...ps, tier: 4 }), null);
assert.equal(mr._getSettlementCapitalV9SpriteKey({ ...ps, kind: 'bandit' }), 't6_capital_ply');
assert.equal(mr._getSettlementCapitalV9SpriteKey({
  ...yi, tier: 6, id: 'town_future', entityUid: 'town_future_0',
}), null, 'unknown T6 stays on its own standard settlement path');
const rebuilt = { ...yi, owner: 'player', entityUid: 'cap_yi_rebuilt', sprite_type: 't6_capital_ply' };
assert.equal(mr._getSettlementCapitalV9SpriteKey(rebuilt), 't6_capital_ply');
assert.notEqual(mr._getCapitalBannerColor(yi), mr._getCapitalBannerColor({ ...yi, owner: 'quwo' }));
console.log('[PASS] T4及以下旧模型、独立T5/T6与T7洛邑模型分派校验');

// Save/load preserves rolled populations + legacy pre-V9.6 migration enters new bands
const rolledSave = sim.exportState();
const savedYiHh = rolledSave.settlementsState.find((x) => x.id === 'cap_yi').households;
const simReload = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
assert.equal(simReload.importState(rolledSave), true);
assert.equal(simReload.settlementById.get('cap_yi').households, savedYiHh, '同档随机人口读档应原样保留');

const afterConquest = new window.HedongRenderer.MapRenderer(fakeCanvas, fakeMini, simReload, null, window.ATLAS_V5);
assert.ok(simReload.resolveConquestChoice('cap_yi', 'vassal').ok);
const capturedYi = simReload.settlementById.get('cap_yi');
assert.equal(capturedYi.owner, 'player');
assert.equal(afterConquest._getSettlementCapitalV9SpriteKey(capturedYi), 't6_seat_cap_yi');
assert.notEqual(afterConquest._getCapitalBannerColor(capturedYi), mr._getCapitalBannerColor(yi));
assert.equal(simReload.importState(simReload.exportState()), true);
assert.equal(afterConquest._getSettlementCapitalV9SpriteKey(simReload.settlementById.get('cap_yi')), 't6_seat_cap_yi');
console.log('[PASS] 翼城易主换旗、城模沿用，读档后保持');

const legacySave = sim.exportState();
const recLuoyi = legacySave.settlementsState.find((x) => x.id === 'cap_luoyi');
recLuoyi.tier = 5; recLuoyi.households = 360;
const recYi = legacySave.settlementsState.find((x) => x.id === 'cap_yi');
recYi.tier = 5; recYi.hierarchy = 'city'; recYi.households = 320;
const recJieyi = legacySave.settlementsState.find((x) => x.id === 'cap_jieyi');
recJieyi.households = 380;
const recQuwo = legacySave.settlementsState.find((x) => x.id === 'town_quwo');
recQuwo.households = 145;
const simMig = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
assert.equal(simMig.importState(legacySave), true);
assert.equal(simMig.settlementById.get('cap_luoyi').tier, 7);
assert.ok(simMig.settlementById.get('cap_luoyi').households >= 10000 && simMig.settlementById.get('cap_luoyi').households <= 50000);
assert.equal(simMig.settlementById.get('cap_yi').tier, 6);
assert.ok(simMig.settlementById.get('cap_yi').households >= 4000 && simMig.settlementById.get('cap_yi').households <= 20000);
assert.ok(simMig.settlementById.get('cap_jieyi').households >= 1000 && simMig.settlementById.get('cap_jieyi').households <= 10000);
assert.equal(simMig.settlementById.get('town_quwo').tier, 5);
assert.ok(simMig.settlementById.get('town_quwo').households >= 1000 && simMig.settlementById.get('town_quwo').households <= 10000);
console.log('[PASS] 随机读档保真与旧档迁移入区间校验');
