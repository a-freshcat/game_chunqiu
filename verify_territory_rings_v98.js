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
]) {
  const full = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

let seed = 77;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
sim.initCampaign('farm', 'easy');

// 1. 上限 300
const cap = sim.getSettlementCapacity();
assert.equal(cap.limit, 300, `全图村落上限应为 300，当前=${cap.limit}`);
assert.equal(cap.canFound, true);

// 2. 开局城外聚落金字塔（T3 >= T4~T7 城邑总和）
const active = sim.settlements.filter((s) => !s.is_reserved_slot);
const byTier = {};
for (const s of active) byTier[s.tier || 1] = (byTier[s.tier || 1] || 0) + 1;
const majorCities = active.filter((s) => (s.tier || 1) >= 4).length;
assert.ok((byTier[3] || 0) >= majorCities, `T3 数量(${byTier[3]})不得少于 T4~T7 城邑总和(${majorCities})`);
assert.ok((byTier[2] || 0) >= 28, `T2 数量应 >= 28，当前=${byTier[2]}`);
assert.ok((byTier[1] || 0) >= 80, `T1 数量应 >= 80，当前=${byTier[1]}`);
const banditLairs = active.filter((s) => s.kind === 'bandit');
assert.ok(banditLairs.length >= 7, `开局山谷/商道匪寨应 >= 7 座，当前=${banditLairs.length}`);

// 3. 按等阶圈层占格校验
for (const s of active) {
  const t = s.tier || 1;
  if (t <= 2) {
    assert.equal(s.tiles.length, 1, `T${t} 村落【${s.name}】应只占自身 1 格，实际=${s.tiles.length}`);
  } else {
    const r = sim.getTerritoryRadiusForTier(s.id === 'cap_luoyi' ? 7 : t);
    const dMap = sim.bfsGraphDist([s.anchor_id], false, r);
    for (const tid of s.tiles) {
      assert.ok(dMap.has(tid), `T${t}【${s.name}】所占格 ${tid} 超过半径 ${r}`);
    }
  }
}
const quwo = sim.settlementById.get('town_quwo');
const yi = sim.settlementById.get('cap_yi');
const luoyi = sim.settlementById.get('cap_luoyi');
assert.ok(quwo.tiles.length > 5, `T5 曲沃应占周围 2 圈，当前=${quwo.tiles.length}`);
assert.ok(yi.tiles.length > quwo.tiles.length * 0.7, `T6 翼城应占周围 3 圈，当前=${yi.tiles.length}`);
assert.ok(luoyi.tiles.length > 10, `T7 洛邑应占周围 3 圈，当前=${luoyi.tiles.length}`);

// 4. 玩家 T2 -> T3 扩圈首次触发和平吞并相邻中立 T1 村落
const cand = sim.findBestFoundingCandidate();
const ps = sim.foundSettlement(cand, 'player');
assert.equal(ps.tiles.length, 1, '新立 T1 玩家主邑应只占 1 格');
ps.tier = 2;
const anchorProv = sim.provById.get(ps.anchor_id);
const adjEdge = (anchorProv.neighbors || []).find((e) => {
  if (e.crossing === 'river' || e.crossing === 'ford') return false;
  const np = sim.provById.get(e.id);
  return np && np.passable && np.terrain_id <= 3 && !np.settlement_id;
});
assert.ok(adjEdge, '应找到主邑同岸相邻可通行格用于吞并测试');

const victim = {
  id: 'v_test_annex_t1',
  entityUid: 'v_test_annex_t1_0',
  name: '附郭测试小村',
  kind: 'village',
  hierarchy: 'village',
  subType: 'neutral',
  tier: 1,
  owner: 'neutral',
  affiliation: 'neutral',
  relation: 'neutral',
  anchor_id: adjEdge.id,
  tiles: [adjEdge.id],
  target_tiles: 1,
  territoryReserve: [adjEdge.id],
  households: 18,
  stock: { grain: 140, wealth: 50, salt: 10, wood: 30, copper: 0 },
  is_reserved_slot: false,
  addons: [],
};
sim.settlements.push(victim);
sim.settlementById.set(victim.id, victim);
sim.provById.get(adjEdge.id).settlement_id = victim.id;
sim.provById.get(adjEdge.id).owner = 'neutral';

const hhBefore = sim.totalHouseholds();
const grainBefore = sim.resources.grain;
const countBefore = sim.activeVillageCount();
const expT3 = sim.previewSettlementExpansion(ps, 3);
assert.ok(expT3.annexIds.includes(victim.id), '升至 T3 扩圈 1 格时应识别相邻中立 T1 村为可吞并');
ps.tier = 3;
sim._applySettlementExpansion(ps, expT3);
assert.equal(victim.is_reserved_slot, true, '被吞并小村应除籍并释放村落上限');
assert.equal(sim.provById.get(adjEdge.id).settlement_id, ps.id, '被吞并格应划归主邑');
assert.ok(sim.totalHouseholds() > hhBefore, '被吞并人口应并入主邑');
assert.ok(sim.resources.grain >= grainBefore + 140, '被吞并存粮应并入公仓');
assert.equal(sim.activeVillageCount(), countBefore - 1, '村落计数应同步释放 1 个名额');

// 5. 他国独立城邑不可在扩圈时被凭空吞并
const adj2 = (sim.provById.get(adjEdge.id).neighbors || []).find((e) => {
  if (e.crossing === 'river' || e.crossing === 'ford') return false;
  const np = sim.provById.get(e.id);
  return np && np.passable && np.terrain_id <= 3 && !np.settlement_id;
});
if (adj2) {
  const foreign = {
    id: 'v_test_foreign_t1',
    entityUid: 'v_test_foreign_t1_0',
    name: '曲沃外哨村',
    kind: 'village',
    hierarchy: 'village',
    subType: 'direct',
    tier: 1,
    owner: 'quwo',
    affiliation: 'quwo',
    relation: 'quwo',
    anchor_id: adj2.id,
    tiles: [adj2.id],
    target_tiles: 1,
    territoryReserve: [adj2.id],
    households: 20,
    is_reserved_slot: false,
    addons: [],
  };
  sim.settlements.push(foreign);
  sim.settlementById.set(foreign.id, foreign);
  sim.provById.get(adj2.id).settlement_id = foreign.id;
  sim.provById.get(adj2.id).owner = 'quwo';

  const expT5 = sim.previewSettlementExpansion(ps, 5);
  assert.equal(expT5.annexIds.includes(foreign.id), false, '他国归属聚落不得被扩圈凭空吞并');
}

console.log('ALL TERRITORY RINGS + 300 CAP + T3 ANNEXATION CHECKS PASSED!', {
  limit: cap.limit,
  totalActive: active.length,
  majorCities,
  byTier,
  quwoTiles: quwo.tiles.length,
  yiTiles: yi.tiles.length,
  luoyiTiles: luoyi.tiles.length,
});
