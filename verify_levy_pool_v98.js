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
  'js/events_engine.js',
  'js/war_ledger.js',
]) {
  const full = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

let seed = 42;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
sim.initCampaign('farm', 'easy');
const cand = sim.findBestFoundingCandidate();
const ps = sim.foundSettlement(cand, 'player');
const actors = new window.HedongActors.ActorsManager(sim, null);

// 1. 征兵池曲线验收（小村 45% -> 2万户 5000人 25%）
assert.equal(sim._computeTieredLevyPool(200, 0.50), 90, '200户村落常规应为90人(45%)');
assert.equal(sim._computeTieredLevyPool(1200, 0.50), 420, '1200户T4常规应为420人(35%)');
assert.equal(sim._computeTieredLevyPool(5000, 0.50), 1370, '5000户大城常规应为1370人(27.4%)');
assert.equal(sim._computeTieredLevyPool(10000, 0.50), 2620, '10000户大城常规应为2620人(26.2%)');
assert.equal(sim._computeTieredLevyPool(20000, 0.50), 5000, '20000户国都常规应为5000人(25.0%)');
assert.equal(sim._computeTieredLevyPool(50000, 0.50), 11600, '超过20000户后按现行征兵曲线继续增长');

// 2. 常备巡防兵上限验收（2万户 1200人 6%）
assert.equal(sim.getPatrolGuardCapForHouseholds(200), 30, '200户巡防上限应为30人');
assert.equal(sim.getPatrolGuardCapForHouseholds(1200), 150, '1200户巡防上限应为150人');
assert.equal(sim.getPatrolGuardCapForHouseholds(10000), 650, '10000户巡防上限应为650人');
assert.equal(sim.getPatrolGuardCapForHouseholds(20000), 1200, '20000户巡防上限应为1200人(6%)');
assert.equal(sim.getPatrolGuardCapForHouseholds(50000), 2850, '超过10000户后按现行巡防曲线继续增长');

// 3. NPC 城防与征兵上限同步接入动员修正（洛邑不虚胖、曲沃压制翼城）
const luoyi = sim.settlementById.get('cap_luoyi');
const quwo = sim.settlementById.get('town_quwo');
const yi = sim.settlementById.get('cap_yi');
const luoyiCap = sim.getSettlementMaxArmyCap(luoyi);
const quwoCap = sim.getSettlementMaxArmyCap(quwo);
const yiCap = sim.getSettlementMaxArmyCap(yi);
assert.ok(luoyiCap > 1500 && luoyiCap < 3600, `洛邑应受王室东迁困顿(开局0.50)限制，当前=${luoyiCap}`);
assert.ok(quwoCap > yiCap * 1.8, `曲沃(${quwoCap})应明显强于动荡期翼城(${yiCap})`);

// 4. 起兵耗粮按人数缩放 + 现役季耗军粮 + 超20%动员农耕折减加重
assert.equal(sim.getIncrementalLevyCost(10, 90).grainCost, 5, '10人起兵应耗5粮');
assert.equal(sim.getIncrementalLevyCost(100, 420).grainCost, 50, '100人起兵应耗50粮');
assert.equal(sim.getIncrementalLevyCost(5000, 5000).grainCost, 2500, '5000人起兵应耗2500粮');

sim.households.core = 1000;
sim.households.inlaw = 0;
sim.households.external = 0;
sim.households.serf = 0;
sim.mobilizedHouseholds = 200; // 20%
assert.equal(sim.getWorkEfficiency(), 0.9, '20%动员应为90%效率');
sim.mobilizedHouseholds = 350; // 35%
assert.equal(sim.getWorkEfficiency(), 0.765, '35%动员应加重折减至76.5%');
sim.mobilizedHouseholds = 500; // 50%
assert.equal(sim.getWorkEfficiency(), 0.63, '50%动员应折减至63%');

const forecast = sim.forecastSeason();
assert.equal(forecast.levyGrainCost, Math.round(500 * 0.85), '季预计征召军粮应按0.85粮/人结算');

// 5. 断粮 -> 先快速掉士气，士气 <= 10 后按比例逃散生成正规军战力特殊流民
const unit = {
  id: 'test_levy_starve',
  name: '测试征召军',
  faction: 'player',
  role: 'player_army',
  provId: ps.anchor_id,
  hp: 100,
  maxHp: 100,
  morale: 55,
  maxMorale: 60,
  unitKey: 'unit_militia_bronze',
  originSettlementId: 'player_main',
  originBreakdown: { player_main: 100 },
  corpsId: 'corps_starve_test',
};
actors.actors.push(unit);
sim.resources.grain = 0;
sim.mobilizedHouseholds = 100;

// 第1次季末断粮：士气骤降但不立刻溃散（55 - 38 = 17 > 10）
const r1 = actors.handleLevyGrainShortage({ shortfall: 85, required: 85, source: 'season' });
assert.ok(r1.moraleDrop >= 30, `季末全额断粮士气应骤降，当前=${r1.moraleDrop}`);
assert.equal(r1.desertedMen, 0, '士气未跌近0时不应急速溃散');
assert.equal(unit.hp, 100, '首次欠粮后人数保持100');
assert.ok(unit.morale > 10 && unit.morale < 30, `首次欠粮后士气应骤降至10~30，当前=${unit.morale}`);

// 第2次季末断粮：士气归 0 -> 触发比例逃散并生成正规军战力的「欠粮溃卒」
const r2 = actors.handleLevyGrainShortage({ shortfall: 85, required: 85, source: 'season' });
assert.equal(unit.morale, 0, '再次断粮士气应跌至0');
assert.ok(r2.desertedMen >= 20 && r2.desertedMen <= 40, `士气归0后应按比例逃散20%~35%，当前=${r2.desertedMen}`);
assert.equal(unit.hp, 100 - r2.desertedMen, '原部队人数应同步扣减');
assert.equal(r2.spawnedBands.length, 1, '应生成1支特殊逃兵溃卒');
const band = r2.spawnedBands[0];
assert.equal(band.isDeserterBand, true);
assert.equal(band.isSpecialRefugee, true);
assert.equal(band.role, 'roaming_bandit');
assert.equal(band.unitKey, 'unit_inf_bronze', '逃兵战力应对标正规军(unit_inf_bronze)');
assert.equal(band.hp, r2.desertedMen, '逃兵人数应与逃散人数一致');

console.log('ALL PASS:', {
  levy200: 90,
  levy20000: 5000,
  patrol20000: 1200,
  luoyiCap,
  quwoCap,
  yiCap,
  firstMoraleAfterShortage: 55 - r1.moraleDrop,
  desertedMen: r2.desertedMen,
  deserterUnitKey: band.unitKey,
});
