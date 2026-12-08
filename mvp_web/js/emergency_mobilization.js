'use strict';
/**
 * 紧急动员共享核算模块（Single Source of Truth）
 * 统一核算：城镇/村落留粮底线（含民粮底线）、应急征召可承受兵额、分批计划、
 * 补粮复核、单批成军人数与扣粮、以及 HUD/城邑检视的动员摘要。
 * 同时兼容浏览器 window、观战 Worker self 与 Node require() 单测。
 */
(function initEmergencyMobilization(root) {
  const DEFAULT_GRAIN_PER_MAN = 0.35 + 14 * 0.024;
  const DEFAULT_BATCH_RATIOS = Object.freeze([0.40, 0.35, 0.25]);

  function getDefenseGrainFloorScale(mult) {
    return mult >= 0.75 ? 1.8 : (mult <= 0.50 ? 1.15 : 1.5);
  }

  function computeDefenseGrainFloor({
    hasSeat = true,
    tier = 1,
    households = 200,
    arableCap = null,
    deployedMenExclPending = 0,
    seasonRation = 0,
    mult = 0.60,
  } = {}) {
    if (!hasSeat) {
      return {
        grainFloor: 12,
        civilianFloor: 12,
        activeMilitaryFloor: 0,
        scale: 1,
      };
    }
    const m = mult == null ? 0.60 : mult;
    if ((tier || 1) >= 4) {
      const hh = Math.max(20, Number(households) || 200);
      const cap = arableCap == null ? hh : (arableCap || hh);
      const farmHh = Math.min(hh, cap);
      const overflowHh = Math.max(0, hh - cap);
      const deployedMen = Math.max(0, Number(deployedMenExclPending) || 0);
      const civilianQuarterly = Math.max(15, Math.round(overflowHh * 0.34 + farmHh * 0.10));
      const activeMilitaryQuarterly = Math.round(deployedMen * 0.65);
      const urbanQuarterlyCons = civilianQuarterly + activeMilitaryQuarterly;
      const scale = getDefenseGrainFloorScale(m);
      const grainFloor = Math.max(80, Math.ceil(urbanQuarterlyCons * scale));
      const civilianFloor = Math.max(40, Math.ceil(civilianQuarterly * scale));
      const activeMilitaryFloor = Math.max(0, grainFloor - civilianFloor);
      return { grainFloor, civilianFloor, activeMilitaryFloor, scale };
    }
    const floor = Math.max(8, Math.ceil((Number(seasonRation) || 0) * m));
    return {
      grainFloor: floor,
      civilianFloor: floor,
      activeMilitaryFloor: 0,
      scale: m,
    };
  }

  function computeEmergencyGrainBudget({
    hasSeat = true,
    stockGrain = 0,
    tier = 1,
    households = 200,
    arableCap = null,
    deployedMenExclPending = 0,
    seasonRation = 0,
    mult = 0.45,
    grainPerMan = DEFAULT_GRAIN_PER_MAN,
  } = {}) {
    const cleanStock = Math.max(0, Number(stockGrain) || 0);
    const floorInfo = computeDefenseGrainFloor({
      hasSeat,
      tier,
      households,
      arableCap,
      deployedMenExclPending,
      seasonRation,
      mult,
    });
    const availableGrain = Math.max(0, cleanStock - floorInfo.grainFloor);
    const gpm = grainPerMan > 0 ? grainPerMan : DEFAULT_GRAIN_PER_MAN;
    const maxMenByGrain = Math.floor(availableGrain / gpm);
    return {
      stockGrain: cleanStock,
      grainFloor: floorInfo.grainFloor,
      civilianFloor: floorInfo.civilianFloor,
      activeMilitaryFloor: floorInfo.activeMilitaryFloor,
      availableGrain,
      grainPerMan: gpm,
      maxMenByGrain,
    };
  }

  function buildShortageReason(remQuota, maxMenByGrain, grainFloor, mode = 'recheck') {
    if (remQuota <= maxMenByGrain) return null;
    const expected = Math.min(remQuota, maxMenByGrain);
    if (mode === 'init') {
      return `守住民粮底线（留底 ${grainFloor} 粮），现粮仅够按批集结 ${expected} 人`;
    }
    return `守住民粮底线（留底 ${grainFloor} 粮），现粮仅够再集结 ${expected} 人`;
  }

  function buildEmergencyBatchPlan({
    availPop = 0,
    maxMenByGrain = 0,
    grainFloor = 0,
    onSiteLevyMen = 0,
    batchRatios = DEFAULT_BATCH_RATIOS,
  } = {}) {
    const pop = Math.max(0, Math.round(availPop || 0));
    const maxGrainMen = Math.max(0, Math.floor(maxMenByGrain || 0));
    const onSite = Math.max(0, Math.round(onSiteLevyMen || 0));
    const expectedBatchByGrain = Math.min(pop, maxGrainMen);
    const shortageReason = buildShortageReason(pop, maxGrainMen, grainFloor, 'init');

    const batches = [];
    let assigned = 0;
    if (pop > 0) {
      const ratios = Array.isArray(batchRatios) && batchRatios.length > 0 ? batchRatios : DEFAULT_BATCH_RATIOS;
      const initStatus = maxGrainMen >= 1 ? 'pending' : 'waiting_grain';
      for (let i = 0; i < ratios.length; i++) {
        const isLast = i === ratios.length - 1;
        const men = isLast ? Math.max(0, pop - assigned) : Math.max(1, Math.round(pop * ratios[i]));
        const clamped = Math.min(men, Math.max(0, pop - assigned));
        if (clamped <= 0) continue;
        assigned += clamped;
        batches.push({
          idx: batches.length,
          men: clamped,
          actualMen: 0,
          status: initStatus,
          ...(initStatus === 'waiting_grain' ? { waitReason: 'insufficient_grain' } : {}),
          readyDay: null,
        });
      }
    }

    const plannedPopTotal = onSite + pop;
    const expectedByGrain = onSite + expectedBatchByGrain;
    return {
      batches,
      emergencyBatchPlanned: assigned,
      plannedPopTotal,
      expectedBatchByGrain,
      expectedByGrain,
      remainingQuota: pop,
      shortageReason,
    };
  }

  function recheckEmergencyQuota({
    batches = [],
    budget,
    musteredTotal = 0,
    onSiteLevyMen = 0,
  } = {}) {
    const list = Array.isArray(batches) ? batches : [];
    const remQuota = list
      .filter((b) => b && (b.status === 'pending' || b.status === 'waiting_grain'))
      .reduce((sum, b) => sum + Math.max(0, Math.round(b.men || 0)), 0);
    const maxGrainMen = Math.max(0, Math.floor(budget?.maxMenByGrain || 0));
    const grainFloor = budget?.grainFloor || 0;
    const civilianGrainFloor = budget?.civilianFloor || 0;
    const canReopenWaiting = maxGrainMen >= 1;
    const expectedByGrain = (musteredTotal || 0) + (onSiteLevyMen || 0) + Math.min(remQuota, maxGrainMen);
    const shortageReason = buildShortageReason(remQuota, maxGrainMen, grainFloor, 'recheck');
    return {
      remQuota,
      canReopenWaiting,
      grainFloor,
      civilianGrainFloor,
      expectedByGrain,
      shortageReason,
    };
  }

  function computeBatchFormation({
    batchMen = 0,
    capNow = 0,
    deployedExclPending = 0,
    underSiege = false,
    stockGrain = 0,
    budget,
  } = {}) {
    const cleanBatchMen = Math.max(0, Math.round(batchMen || 0));
    const cleanCap = Math.max(0, Number(capNow) || 0);
    const cleanDeployed = Math.max(0, Math.ceil(deployedExclPending || 0));
    const maxByPop = Math.max(0, cleanCap - cleanDeployed);
    const siegeBatchCap = underSiege ? Math.max(12, Math.round(cleanCap * 0.12)) : cleanBatchMen;
    const maxMenByGrain = Math.max(0, Math.floor(budget?.maxMenByGrain || 0));
    const actualMen = Math.min(cleanBatchMen, siegeBatchCap, maxByPop, maxMenByGrain);

    const cleanStock = Math.max(0, Number(stockGrain) || 0);
    const grainFloor = Math.max(0, Number(budget?.grainFloor) || 0);
    const grainPerMan = budget?.grainPerMan > 0 ? budget.grainPerMan : DEFAULT_GRAIN_PER_MAN;
    const grainCost = actualMen >= 1
      ? Math.min(Math.max(0, Math.floor(cleanStock - grainFloor)), Math.ceil(actualMen * grainPerMan))
      : 0;
    const remainingGrain = actualMen >= 1
      ? Math.max(grainFloor, cleanStock - grainCost)
      : cleanStock;
    const remainder = Math.max(0, cleanBatchMen - actualMen);

    return {
      siegeBatchCap,
      maxByPop,
      actualMen,
      grainCost,
      remainingGrain,
      remainder,
    };
  }

  function summarizeEmergencyDisplay({
    em = null,
    settlementOwner = null,
    settlementEntityUid = null,
    underSiege = false,
    batchIntervalDaysSiege = 7,
    batchIntervalDaysNormal = 3,
    fallbackTotalHp = 0,
  } = {}) {
    const matchesOwner = Boolean(em && em.owner === settlementOwner && em.townUid === settlementEntityUid);
    let musteringHp = 0;
    let waitingGrainHp = 0;
    let nextBatchEtaDays = null;

    if (matchesOwner && em.status === 'active') {
      const batches = Array.isArray(em.batches) ? em.batches : [];
      const pendingBatches = batches.filter((b) => b && b.status === 'pending');
      const waitingBatches = batches.filter((b) => b && b.status === 'waiting_grain');
      musteringHp = pendingBatches.reduce((sum, b) => sum + Math.max(0, Math.round(b.men || 0)), 0);
      waitingGrainHp = waitingBatches.reduce((sum, b) => sum + Math.max(0, Math.round(b.men || 0)), 0);
      if (pendingBatches.length > 0) {
        const needDays = underSiege ? batchIntervalDaysSiege : batchIntervalDaysNormal;
        nextBatchEtaDays = Math.max(1, needDays - (em.batchProgressDays || 0));
      }
    }

    return {
      musteringHp,
      waitingGrainHp,
      nextBatchEtaDays,
      plannedPopTotal: em?.plannedPopTotal ?? (em?.plannedMusterTotal ?? 0),
      expectedByGrain: em?.expectedByGrain ?? (em?.plannedMusterTotal ?? 0),
      existingGarrisonHp: em?.existingGarrisonHp ?? fallbackTotalHp,
      shortageReason: em?.shortageReason || null,
      emergencyActive: matchesOwner,
    };
  }

  const api = {
    DEFAULT_GRAIN_PER_MAN,
    DEFAULT_BATCH_RATIOS,
    getDefenseGrainFloorScale,
    computeDefenseGrainFloor,
    computeEmergencyGrainBudget,
    buildShortageReason,
    buildEmergencyBatchPlan,
    recheckEmergencyQuota,
    computeBatchFormation,
    summarizeEmergencyDisplay,
  };

  if (root) {
    root.HedongEmergencyMobilization = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this));
