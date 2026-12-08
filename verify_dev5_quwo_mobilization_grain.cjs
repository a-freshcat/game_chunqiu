'use strict';
/**
 * 曲沃紧急动员与守住民粮底线三场景对照验收：
 * 1. 有粮场景：计划动员与按现粮预计一致，分批实际集结（不再 1379 -> 0），未成军批次占兵额不耗军粮，成军扣粮且守住底线
 * 2. 缺粮场景：预警同时含现有守军、计划动员、按现粮预计可集结人数与缺粮原因；待编占兵额不耗军粮，不跌破民粮底线
 * 3. 围城中补粮场景：围城中途给曲沃补粮 -> 复核剩余额度，按正常围城周期分批集结并入阵扣粮，读档后进度与底线不乱
 */
const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function setupQuwoSiege(grainAmount, seed = 661) {
  const { sim, actorsMgr: a, ledger } = HedongHUD.createGameController('farm', 'normal', 'spectator');
  sim.totalDays = 300;
  sim.floodActive = false;
  const quwo = sim.settlementById.get('town_quwo');
  assert.ok(quwo, 'town_quwo must exist');
  // 确保曲沃人口/兵源规模清晰且受正式围城
  quwo.tier = Math.max(5, quwo.tier || 5);
  quwo.households = 3600;
  quwo.gateGarrisonHp = 520;
  const stock = sim.ensureSettlementStock(quwo);
  stock.grain = grainAmount;
  stock.salt = 200;
  stock.wealth = 2000;

  // 把曲沃普通征召置入冷却，纯测紧急动员分批集结与粮账一致性
  sim.recordSettlementDraftSuccess(quwo.id);

  const atk = {
    id: `atk_quwo_${seed}`,
    name: '晋围城大军',
    role: 'historical_army',
    faction: 'jin_yi',
    unitKey: 'unit_inf_bronze',
    hp: 620,
    maxHp: 620,
    morale: 85,
    maxMorale: 85,
    provId: quwo.anchor_id,
    assignedTargetId: quwo.id,
    targetSettlementId: quwo.id,
    path: [],
  };
  a.actors.push(atk);
  assert.equal(a._beginVillageSiege(atk, quwo, null, { allowPlayerTarget: true, defender: quwo.owner }), true);
  const em = a.capitalEmergencies[quwo.id];
  const cb = a.getCombatAtProv(quwo.anchor_id);
  assert.ok(em && cb, 'Capital emergency and siege combat must start');
  return { sim, a, ledger, quwo, em, cb, stock };
}

function advanceDay(sim, a) {
  if (a.pendingThreat) a.pendingThreat = null;
  if (a.pendingProtectorEvent) a.pendingProtectorEvent = null;
  if (a.pendingConquest) a.pendingConquest = null;
  if (a.pendingMajorVictory) a.pendingMajorVictory = null;
  sim.totalDays += 1;
  sim.dayOfSeason = ((sim.dayOfSeason || 1) % 90) + 1;
  a.stepDay();
  if ((a.combats || []).length > 0) a._tickCombatDay();
}

// === 场景 1: 有粮（粮仓远高于民粮+驻军底线） ===
{
  const { sim, a, quwo, em, stock } = setupQuwoSiege(8000, 1);
  const budget = a._computeCapitalEmergencyGrainBudget(quwo);
  const dispBefore = a.getSettlementGarrisonDisplayInfo(quwo);
  assert.ok(em.plannedPopTotal > 0 && em.expectedByGrain === em.plannedPopTotal, 'Sufficient grain should expect full planned mobilization');
  assert.ok(em.existingGarrisonHp > 0);
  assert.equal(em.shortageReason, null);
  assert.equal(dispBefore.plannedPopTotal, em.plannedPopTotal);
  assert.equal(dispBefore.expectedByGrain, em.expectedByGrain);

  // 未成军前：pending 占兵额，但军粮核算不含未成军批次
  const deployedForCap = a.getDeployedMenForSettlement(quwo.id);
  const deployedForGrain = a.getDeployedMenForSettlement(quwo.id, { includePendingEmergency: false });
  assert.ok(deployedForCap > deployedForGrain, 'Pending emergency batches must reserve troop slots');

  const grainBeforeFirstBatch = stock.grain;
  const warEvent = (sim.events || []).find((e) => String(e).includes('曲沃') && String(e).includes('计划动员')) || '';
  assert.ok(warEvent.includes('现有守军') && warEvent.includes('计划动员') && warEvent.includes('按现粮预计可集结'), 'Warning event must include all breakdowns');

  // 推进 25 日完成至少 3 批围城周期（每 7 日一批），核对实际成军与守住底线
  for (let d = 0; d < 25; d++) {
    advanceDay(sim, a);
    assert.ok(stock.grain >= em.civilianGrainFloor, `Grain (${stock.grain}) must NEVER fall below civilian floor (${em.civilianGrainFloor})`);
  }
  assert.ok(em.musteredTotal > 0, `With 8000 grain, actual musteredTotal must be > 0 (got ${em.musteredTotal}/${em.plannedPopTotal})`);
  assert.ok(stock.grain < grainBeforeFirstBatch, 'Grain must be deducted as batches actually form');
  console.log(`[PASS] 场景1（有粮）: 现有守军=${em.existingGarrisonHp}, 计划=${em.plannedPopTotal}, 预计=${em.expectedByGrain}, 实集结=${em.musteredTotal}, 余粮=${Math.round(stock.grain)} >= 底线=${em.grainFloor}`);
}

// === 场景 2: 缺粮（仓粮低于民粮底线，0 人可集结，严守底线不破） ===
{
  const { sim, a, quwo, em, stock } = setupQuwoSiege(500, 3);
  assert.ok(stock.grain < em.civilianGrainFloor, 'Scenario 2 deliberately starts below civilian grain floor');
  assert.ok(em.plannedPopTotal > 0);
  assert.equal(em.expectedByGrain, 0, 'Below civilian grain floor must expect 0 mobilization');
  assert.ok(em.shortageReason && em.shortageReason.includes('民粮底线'), `Shortage reason must explain civilian grain floor (${em.shortageReason})`);
  const warnText = (sim.events || []).find((e) => String(e).includes('曲沃') && String(e).includes('缺粮原因')) || '';
  assert.ok(warnText.includes('现有守军') && warnText.includes('计划动员') && warnText.includes('按现粮预计可集结') && warnText.includes('缺粮原因'),
    'Shortage warning must display garrison, planned, expected, and shortage reason');

  // 待编批次占兵额但不耗军粮
  const deployedGrainOnly = a.getDeployedMenForSettlement(quwo.id, { includePendingEmergency: false });
  const deployedWithPending = a.getDeployedMenForSettlement(quwo.id);
  assert.ok(deployedWithPending > deployedGrainOnly);

  const grainBefore = stock.grain;
  for (let d = 0; d < 10; d++) {
    advanceDay(sim, a);
    assert.equal(stock.grain, grainBefore, 'Emergency mobilization must NOT deduct any grain when already below civilian floor');
  }
  const waitCount = (em.batches || []).filter((b) => b.status === 'waiting_grain').length;
  assert.ok(waitCount > 0, 'Grain-short batches must stay in waiting_grain rather than permanent cancel during active siege');
  assert.equal(em.musteredTotal, 0);
  console.log(`[PASS] 场景2（缺粮）: 计划=${em.plannedPopTotal}, 按现粮预计=${em.expectedByGrain}, 实集结=${em.musteredTotal}, 余粮=${Math.round(stock.grain)}未扣(民粮底线=${em.civilianGrainFloor}), waiting_grain批=${waitCount}`);
}

// === 场景 3: 围城中补粮 -> 复核剩余额度 -> 按正常 7 日周期分批集结 + 读档一致性 ===
{
  const { sim, a, quwo, em, stock } = setupQuwoSiege(500, 5);
  for (let d = 0; d < 8; d++) advanceDay(sim, a);
  assert.equal(em.musteredTotal, 0);
  assert.ok(em.batches.some((b) => b.status === 'waiting_grain'));

  // 围城中途通过正规补粮渠道（_creditGrainDelivery）给曲沃送粮 3000
  sim._creditGrainDelivery(quwo.id, [{ amount: 3000, ageSeasons: 0 }], 3000, 'tribute');
  assert.ok(em.batches.some((b) => b.status === 'pending'), 'Replenishment must re-open waiting_grain batches to pending');
  assert.ok(em.expectedByGrain > 0, 'expectedByGrain must re-evaluate upward after replenishment');
  // 补粮当天绝不瞬时秒征
  assert.equal(em.musteredTotal, 0, 'Must NOT instantly spawn troops on replenishment day; must wait normal cadence');

  // 推进 3 天后存档并读档，验证待集结进度与底线完整延续
  for (let d = 0; d < 3; d++) advanceDay(sim, a);
  const savedActors = a.exportActorsState();
  const savedSim = sim.exportState();
  assert.ok(sim.importState(savedSim));
  assert.ok(a.importActorsState(savedActors));
  const emReloaded = a.capitalEmergencies[quwo.id];
  assert.ok(emReloaded && emReloaded.status === 'active');

  // 再推进 12 天（完整跨过正常 7 日围城集结周期）
  for (let d = 0; d < 12; d++) {
    advanceDay(sim, a);
    assert.ok(sim.ensureSettlementStock(quwo).grain >= emReloaded.civilianGrainFloor, 'Grain must hold civilian floor after reload');
  }
  assert.ok(emReloaded.musteredTotal > 0, 'After mid-siege replenishment and normal 7d cadence, Quwo must muster & reinforce siege');
  console.log(`[PASS] 场景3（围城中补粮+读档）: 补粮后复核预计=${em.expectedByGrain}, 读档续跑按7日周期实集结=${emReloaded.musteredTotal}, 余粮=${Math.round(sim.ensureSettlementStock(quwo).grain)} >= 民粮底线=${emReloaded.civilianGrainFloor}`);
}
