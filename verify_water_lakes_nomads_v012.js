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

const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
sim.initCampaign('farm', 'easy');

// 1. 碰到水的格 = 0 格，往外 1~4 格有效（>=5 格禁垦），且解池盐湖不计入淡水源
const p2718 = sim.provById.get(2778); // 河东原_2718
const p1857 = sim.provById.get(1917); // 河东原_1857
const p4248 = sim.provById.get(4308); // 河东原_4248
const p6510 = sim.provById.get(6570); // 河东原_6510
assert.equal(p2718?.water_dist, 0, `碰到河水的 河东原_2718 应为 0 格，实际=${p2718?.water_dist}`);
assert.equal(p1857?.water_dist, 1, `隔河 1 格的 河东原_1857 应为 1 格，实际=${p1857?.water_dist}`);
assert.equal(p4248?.water_dist, 1, `隔河 1 格的 河东原_4248 应为 1 格，实际=${p4248?.water_dist}`);
assert.equal(p6510?.water_dist, 2, `隔河 2 格的 河东原_6510 应为 2 格，实际=${p6510?.water_dist}`);
const riverEdgeWd0 = [...sim.provById.values()].filter((p) => p.passable && p.water_dist === 0 && p.water_source === 'river').length;
assert.ok(riverEdgeWd0 > 800, `临河 0 格数量应正常，实际=${riverEdgeWd0}`);

// 2. 新产粮衰减梯度（0格110% / 1格100% / 2格88% / 3格68% / 4格45%，>=5格禁垦）
assert.equal(sim.getWaterYieldMultiplier(0, 'river'), 1.10);
assert.equal(sim.getWaterYieldMultiplier(1, 'river'), 1.00);
assert.equal(sim.getWaterYieldMultiplier(2, 'river'), 0.88);
assert.equal(sim.getWaterYieldMultiplier(3, 'river'), 0.68);
assert.equal(sim.getWaterYieldMultiplier(4, 'river'), 0.45);
assert.equal(sim.getWaterTierInfo({ water_dist: 4, water_source: 'river', passable: true }).okForFounding, true);
assert.equal(sim.getWaterTierInfo({ water_dist: 5, water_source: 'river', passable: true }).okForFounding, false);

// 3. 解池盐湖绝不作为淡水源
const salt = [...sim.provById.values()].find((p) => p.kind === 'salt_lake');
assert.ok(salt && salt.water_dist === 99, '解池盐湖本身不应标为淡水');

// 4. 7 座内陆春秋淡水湖，严格仅支持 2 格范围
assert.equal(sim.freshLakes.length, 7, `应生成 7 座内陆淡水湖，当前=${sim.freshLakes.length}`);
const lakeDist1 = [...sim.provById.values()].filter((p) => p.water_source === 'lake' && p.water_dist === 1 && !p.is_fresh_lake);
const lakeDist2 = [...sim.provById.values()].filter((p) => p.water_source === 'lake' && p.water_dist === 2);
const lakeDist3 = [...sim.provById.values()].filter((p) => p.water_source === 'lake' && p.water_dist >= 3);
assert.ok(lakeDist1.length >= 20, `淡水湖 1 格润土应充足，当前=${lakeDist1.length}`);
assert.ok(lakeDist2.length >= 30, `淡水湖 2 格润土应充足，当前=${lakeDist2.length}`);
assert.equal(lakeDist3.length, 0, '淡水湖供水必须严格限制在 2 格内，不得外溢至 3 格');
assert.equal(sim.getWaterTierInfo(lakeDist1[0]).yieldPct, 100);
assert.equal(sim.getWaterTierInfo(lakeDist2[0]).yieldPct, 75);

// 5. 全图所有在籍聚落（城邑、村落、匪寨）0 座无水
const drySeats = sim.settlements.filter((s) => !s.is_reserved_slot && !sim.getWaterTierInfo(sim.provById.get(s.anchor_id)).okForFounding);
assert.equal(drySeats.length, 0, `全图不应存在无水在籍聚落，当前=${drySeats.map((s) => `${s.name}(wd=${sim.provById.get(s.anchor_id)?.water_dist})`).join(',')}`);

// 6. 戎狄部落历史兵力与战力校准
const gaoluo = sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo');
const weinan = sim.nomadCamps.find((c) => c.id === 'camp_rong_weinan');
const beiyuan = sim.nomadCamps.find((c) => c.id === 'camp_605');
const luochuan = sim.nomadCamps.find((c) => c.id === 'camp_rong_luochuan');
assert.equal(gaoluo.troops, 340, '东山皋落氏大王庭应为 340 战士');
assert.equal(weinan.troops, 320, '渭南犬戎大帐应为 320 战士');
assert.equal(beiyuan.troops, 280, '北原大帐应为 280 战士');
assert.equal(luochuan.troops, 140, '洛川犬戎部落应为 140 战士');
assert.equal(sim.keyIndex.unit_nomad['单人攻击'], 9);
assert.equal(sim.keyIndex.unit_nomad['单人防御'], 7);
assert.equal(sim.keyIndex.unit_nomad['基础士气'], 68);

console.log('ALL WATER DISTANCE + 7 FRESH LAKES + NOMAD STRENGTH CHECKS PASSED!', {
  riverEdgeWd0,
  freshLakes: sim.freshLakes.map((l) => l.name),
  lakeDist1Count: lakeDist1.length,
  lakeDist2Count: lakeDist2.length,
  nomads: { gaoluo: gaoluo.troops, weinan: weinan.troops, beiyuan: beiyuan.troops, luochuan: luochuan.troops },
});
