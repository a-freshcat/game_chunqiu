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

let seed = 31;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
sim.initCampaign('farm', 'easy');
const cand = sim.findBestFoundingCandidate();
const ps = sim.foundSettlement(cand, 'player');
ps.tier = 5;
sim.households.core = 1200;
const actors = new window.HedongActors.ActorsManager(sim, null);

const vA = sim.settlements.find((s) => !s.is_reserved_slot && s.id !== ps.id && s.hierarchy === 'village');
const vB = sim.settlements.find((s) => !s.is_reserved_slot && s.id !== ps.id && s.id !== vA.id && s.hierarchy === 'village');
vA.owner = 'player'; vA.households = 80;
vB.owner = 'player'; vB.households = 80;

// 造三支同格同兵种（主邑60 + 属邑A 25 + 属邑B 15），分属不同军团
const tileId = ps.anchor_id;
actors.actors.push(
  {
    id: 'test_main_inf', name: '主邑青铜步卒', faction: 'player', role: 'player_army',
    corpsId: 'corps_levy_1', originSettlementId: 'player_main', sourceSettlementId: 'player_main',
    unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: tileId,
    hp: 60, maxHp: 60, morale: 80, maxMorale: 100, path: [], stepProgress: 0,
  },
  {
    id: 'test_va_inf', name: `${vA.name}协军`, faction: 'player', role: 'player_army',
    corpsId: `corps_vassal_${vA.id}`, originSettlementId: vA.id, sourceSettlementId: vA.id,
    unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: tileId,
    hp: 25, maxHp: 25, morale: 72, maxMorale: 100, path: [], stepProgress: 0,
  },
  {
    id: 'test_vb_inf', name: `${vB.name}协军`, faction: 'player', role: 'player_army',
    corpsId: `corps_vassal_${vB.id}`, originSettlementId: vB.id, sourceSettlementId: vB.id,
    unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: tileId,
    hp: 15, maxHp: 15, morale: 70, maxMorale: 100, path: [], stepProgress: 0,
  },
  // 盟友援军站在同一格，不应被合进己方征召兵
  {
    id: 'test_ally_inf', name: '盟友援军', faction: 'player', role: 'player_army',
    alliedDeployment: true, corpsId: 'corps_ally_1', originSettlementId: 'cap_yi', sourceSettlementId: 'cap_yi',
    unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: tileId,
    hp: 40, maxHp: 40, morale: 85, maxMorale: 100, path: [], stepProgress: 0,
  }
);

// 1. 跨军团一键按兵种合兵
const rMerge = actors.mergeSameTileArmies('corps_levy_1', { crossCorps: true });
assert.equal(rMerge.ok, true, '应允许跨军团同格按兵种一键合兵');
assert.equal(rMerge.absorbedCount, 2, '应归并 2 支同格同兵种分队');
const mergedUnit = actors.actors.find((a) => a.id === 'test_main_inf');
assert.ok(mergedUnit, '主分队应保留为宿主');
assert.equal(mergedUnit.hp, 100, '合并后总兵力应为 100');
assert.ok(actors.actors.some((a) => a.id === 'test_ally_inf'), '盟友援军应保持独立不被误合并');

const bd0 = actors.getUnitOriginBreakdown(mergedUnit);
assert.equal(bd0.player_main, 60);
assert.equal(bd0[vA.id], 25);
assert.equal(bd0[vB.id], 15);
assert.ok(actors.formatOriginBreakdownText(mergedUnit).includes('主邑60'), '来源明细应包含主邑60');

// 2. 模拟战斗阵亡 30 人 -> 按比例同步分摊战损 (60%/25%/15% of 70 => 42 / 18 / 10)
mergedUnit.hp = 70;
const bdLoss = actors.getUnitOriginBreakdown(mergedUnit);
assert.equal(bdLoss.player_main + bdLoss[vA.id] + bdLoss[vB.id], 70, '战损后账本之和应严格等于当前 hp');
assert.equal(bdLoss.player_main, 42, '主邑按 60% 占比应剩 42');
assert.equal(bdLoss[vA.id], 18, '属邑A按 25% 占比应剩 18');
assert.equal(bdLoss[vB.id], 10, '属邑B按 15% 占比应剩 10');

// 3. 兵额核算精准匹配
assert.equal(actors.getDeployedMenForSettlement('player_main'), 42);
assert.equal(actors.getDeployedMenForSettlement(vA.id), 18);
assert.equal(actors.getDeployedMenForSettlement(vB.id), 10);

// 4. 仅解散属邑A协军 -> 精确抽离 18 人，余部 52 人继续在野
const rDisA = actors.disbandVassalLevies(vA.id);
assert.equal(rDisA.ok, true);
assert.equal(rDisA.men, 18, '应精确遣散属邑A的 18 人');
assert.equal(mergedUnit.hp, 52, '余部应剩 52 人');
assert.equal(actors.getDeployedMenForSettlement(vA.id), 0);
assert.equal(actors.getDeployedMenForSettlement('player_main'), 42);
assert.equal(actors.getDeployedMenForSettlement(vB.id), 10);

// 5. 拆队测试 -> 来源账本按比例拆分且总和守恒
const rSplit = actors.splitArmyUnit(mergedUnit.id);
assert.equal(rSplit.ok, true);
const sumMainAfterSplit = actors.getDeployedMenForSettlement('player_main');
const sumBAfterSplit = actors.getDeployedMenForSettlement(vB.id);
assert.equal(sumMainAfterSplit, 42, '拆队后主邑兵额总和应保持 42');
assert.equal(sumBAfterSplit, 10, '拆队后属邑B兵额总和应保持 10');

// 6. 仅解散主邑征召兵 -> 抽离全部 42 人，属邑B 10 人仍在野
const rDisMain = actors.disbandMainLevies();
assert.equal(rDisMain.ok, true);
assert.equal(rDisMain.men, 42);
assert.equal(actors.getDeployedMenForSettlement('player_main'), 0);
assert.equal(actors.getDeployedMenForSettlement(vB.id), 10);

console.log('verify_army_merge_ledger: ALL PASS');
