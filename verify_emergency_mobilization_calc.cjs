'use strict';
/**
 * 紧急动员共享核算模块纯单元测试（零 DOM / 零地图，毫秒级）
 * 覆盖：留粮底线公式、有粮/缺粮计划、围城单批折算与守底线扣粮、补粮复核重开、UI 摘要一致性
 */
const assert = require('node:assert/strict');
const EM = require('./mvp_web/js/emergency_mobilization.js');

// 1. T4+ 城镇与 T1-T3 村落留底线一致性
{
  const urban = EM.computeDefenseGrainFloor({
    hasSeat: true,
    tier: 5,
    households: 3600,
    arableCap: 1200,
    deployedMenExclPending: 520,
    mult: 0.45,
  });
  const civQ = Math.max(15, Math.round((3600 - 1200) * 0.34 + 1200 * 0.10));
  const milQ = Math.round(520 * 0.65);
  assert.equal(urban.scale, 1.15);
  assert.equal(urban.civilianFloor, Math.max(40, Math.ceil(civQ * 1.15)));
  assert.equal(urban.grainFloor, Math.max(80, Math.ceil((civQ + milQ) * 1.15)));
  assert.equal(urban.activeMilitaryFloor, Math.max(0, urban.grainFloor - urban.civilianFloor));

  const village = EM.computeDefenseGrainFloor({
    hasSeat: true,
    tier: 2,
    seasonRation: 40,
    mult: 0.60,
  });
  assert.equal(village.grainFloor, 24);
  assert.equal(village.civilianFloor, 24);
  assert.equal(village.activeMilitaryFloor, 0);

  const missing = EM.computeDefenseGrainFloor({ hasSeat: false });
  assert.equal(missing.grainFloor, 12);
}

// 2. 有粮场景：计划动员 === 按现粮预计可集结，分批之和 === availPop
{
  const budget = EM.computeEmergencyGrainBudget({
    stockGrain: 8000,
    tier: 5,
    households: 3600,
    arableCap: 1200,
    deployedMenExclPending: 520,
    mult: 0.45,
  });
  assert.ok(budget.maxMenByGrain > 1400);
  const plan = EM.buildEmergencyBatchPlan({
    availPop: 1000,
    maxMenByGrain: budget.maxMenByGrain,
    grainFloor: budget.grainFloor,
    onSiteLevyMen: 120,
  });
  assert.equal(plan.emergencyBatchPlanned, 1000);
  assert.equal(plan.plannedPopTotal, 1120);
  assert.equal(plan.expectedByGrain, 1120);
  assert.equal(plan.shortageReason, null);
  assert.equal(plan.batches.length, 3);
  assert.equal(plan.batches.reduce((s, b) => s + b.men, 0), 1000);
  assert.ok(plan.batches.every((b) => b.status === 'pending'));
}

// 3. 缺粮场景（仓粮 < 民粮底线）：0 人可集结，严守底线不扣粮
{
  const budget = EM.computeEmergencyGrainBudget({
    stockGrain: 500,
    tier: 5,
    households: 3600,
    arableCap: 1200,
    deployedMenExclPending: 520,
    mult: 0.45,
  });
  assert.ok(budget.stockGrain < budget.civilianFloor);
  assert.equal(budget.availableGrain, 0);
  assert.equal(budget.maxMenByGrain, 0);
  const plan = EM.buildEmergencyBatchPlan({
    availPop: 900,
    maxMenByGrain: budget.maxMenByGrain,
    grainFloor: budget.grainFloor,
    onSiteLevyMen: 0,
  });
  assert.equal(plan.expectedByGrain, 0);
  assert.ok(plan.shortageReason && plan.shortageReason.includes('民粮底线'));
  assert.ok(plan.batches.every((b) => b.status === 'waiting_grain' && b.waitReason === 'insufficient_grain'));

  const formed = EM.computeBatchFormation({
    batchMen: plan.batches[0].men,
    capNow: 1500,
    deployedExclPending: 520,
    underSiege: true,
    stockGrain: 500,
    budget,
  });
  assert.equal(formed.actualMen, 0);
  assert.equal(formed.grainCost, 0);
  assert.equal(formed.remainingGrain, 500);
}

// 4. 围城单批折算上限（12%）+ 扣粮守底线 + 结余守恒
{
  const budget = EM.computeEmergencyGrainBudget({
    stockGrain: 2200,
    tier: 5,
    households: 3600,
    arableCap: 1200,
    deployedMenExclPending: 520,
    mult: 0.45,
  });
  const formed = EM.computeBatchFormation({
    batchMen: 400,
    capNow: 1500,
    deployedExclPending: 520,
    underSiege: true,
    stockGrain: 2200,
    budget,
  });
  assert.equal(formed.siegeBatchCap, 180);
  assert.ok(formed.actualMen > 0 && formed.actualMen <= 180);
  assert.ok(formed.remainingGrain >= budget.grainFloor, 'Remaining grain must never fall below grainFloor');
  assert.equal(formed.actualMen + formed.remainder, 400);
}

// 5. 补粮复核：waiting_grain -> 可重开 pending，且 expectedByGrain 上调
{
  const batches = [
    { idx: 0, men: 360, status: 'waiting_grain', waitReason: 'insufficient_grain' },
    { idx: 1, men: 315, status: 'waiting_grain', waitReason: 'insufficient_grain' },
    { idx: 2, men: 225, status: 'waiting_grain', waitReason: 'insufficient_grain' },
  ];
  const budgetAfterReplenish = EM.computeEmergencyGrainBudget({
    stockGrain: 3500,
    tier: 5,
    households: 3600,
    arableCap: 1200,
    deployedMenExclPending: 520,
    mult: 0.45,
  });
  const recheck = EM.recheckEmergencyQuota({
    batches,
    budget: budgetAfterReplenish,
    musteredTotal: 0,
    onSiteLevyMen: 0,
  });
  assert.equal(recheck.remQuota, 900);
  assert.equal(recheck.canReopenWaiting, true);
  assert.ok(recheck.expectedByGrain > 0 && recheck.expectedByGrain <= 900);
}

// 6. UI 摘要与底层批次状态严格一致
{
  const em = {
    status: 'active',
    owner: 'jin_quwo',
    townUid: 'uid_quwo',
    batchProgressDays: 4,
    plannedPopTotal: 900,
    expectedByGrain: 620,
    existingGarrisonHp: 520,
    shortageReason: '守住民粮底线（留底 1500 粮），现粮仅够再集结 620 人',
    batches: [
      { idx: 0, men: 360, status: 'pending' },
      { idx: 1, men: 315, status: 'waiting_grain' },
      { idx: 2, men: 225, status: 'ready' },
    ],
  };
  const ui = EM.summarizeEmergencyDisplay({
    em,
    settlementOwner: 'jin_quwo',
    settlementEntityUid: 'uid_quwo',
    underSiege: true,
    batchIntervalDaysSiege: 7,
    batchIntervalDaysNormal: 2,
    fallbackTotalHp: 500,
  });
  assert.equal(ui.emergencyActive, true);
  assert.equal(ui.musteringHp, 360);
  assert.equal(ui.waitingGrainHp, 315);
  assert.equal(ui.nextBatchEtaDays, 3);
  assert.equal(ui.plannedPopTotal, 900);
  assert.equal(ui.expectedByGrain, 620);
  assert.equal(ui.existingGarrisonHp, 520);
  assert.equal(ui.shortageReason, em.shortageReason);
}

console.log('PASS emergency mobilization shared calculation unit tests (6 groups)');
