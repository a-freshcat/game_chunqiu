'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, 'mvp_web');

let _cachedCtx = null;
function loadEnv(seedStart = 5050) {
  if (!_cachedCtx) {
    const ctx = {
      console, Math, Date, Map, Set, Array, Object, Number, String, Boolean, JSON, RegExp, Intl,
      parseInt, parseFloat, isNaN, isFinite,
      setTimeout, clearTimeout,
      window: {},
      document: null,
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    for (const rel of [
      'data/provinces_v5_meta.js',
      'data/balance_config_v5.js',
      'data/events_v5_108.js',
      'js/sim_engine.js',
      'js/war_ledger.js',
      'js/actors_combat.js',
      'js/events_engine.js',
    ]) {
      const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      vm.runInContext(code, ctx, { filename: rel });
    }
    _cachedCtx = ctx;
  }
  let seed = seedStart >>> 0;
  const rng = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const ctx = _cachedCtx;
  const sim = new ctx.HedongSim.SimEngine(ctx.BALANCE_CONFIG_V5, ctx.PROVINCES_V5_META);
  sim.randomSource = rng;
  const actors = new ctx.HedongActors.ActorsManager(sim, { play() {} });
  const ledger = new ctx.HedongWar.WarLedger(sim, actors);
  const events = new ctx.HedongEvents.EventEngine(sim, actors, { play() {} });
  return { ctx, sim, actors, ledger, events };
}

function foundMain(sim) {
  const tile = sim.findBestFoundingCandidate();
  assert.ok(tile);
  const main = sim.foundSettlement(tile, 'player', '试邑', 15, { main: true });
  assert.ok(main);
  return main;
}

// ============================================================================
// Test 1: 城镇耕种上限与城乡供粮（只增人口 vs 扩可耕地、属村歉收减贡、洪汛/战事延迟、跨境求粮、大城荒年外迁）
// ============================================================================
function test1_ArableCapAndRuralUrbanSupply() {
  console.log('--- Test 1: 城镇耕种上限、城乡供粮运输与大城荒年外迁 ---');
  const { sim, actors } = loadEnv(6101);
  const main = foundMain(sim);
  main.tier = 4;
  sim.seasonIndex = 2; // 秋收季

  // 1a. 先测只增人口超过可耕地上限：耕种户数封顶、自产不再随超限人口增加、粮食需求增加、超限户可从事非农劳作
  sim.labor = { farm: 10, water: 0, craft: 0, guard: 0, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
  const arable1 = sim.getSettlementArableBreakdown(main);
  assert.ok(arable1.arableCap >= 30, `初始 1 格应有合理可耕上限: ${arable1.arableCap}`);
  sim.households = { core: arable1.arableCap, inlaw: 0, external: 0, serf: 0 };
  sim.labor.farm = arable1.arableCap;
  sim.reconcileHouseholdsAndLabor();
  const fAtCap = sim.forecastSeason();
  assert.equal(fAtCap.effectiveFarmHh, arable1.arableCap);
  assert.equal(fAtCap.urbanCivilianFood, 0);

  // 将人口增至可耕上限 + 80 户，尝试加农耕应被拦，新增户可安排工匠劳作，自产不涨而民食上涨
  sim.households.core = arable1.arableCap + 80;
  sim.reconcileHouseholdsAndLabor();
  assert.equal(sim.adjustLabor('farm', 1), false, '达到可耕地上限后不得继续追加农耕户');
  assert.equal(sim.adjustLabor('craft', 40), true, '达到可耕地上限后的新增户可从事工匠等非农劳作');
  const fOverPop = sim.forecastSeason();
  assert.equal(fOverPop.effectiveFarmHh, arable1.arableCap, '超限人口不能提高实际耕种户数');
  assert.ok(Math.abs(fOverPop.selfGrainProd - fAtCap.selfGrainProd) < 2, `只增人口不扩地时自产不应继续增加: before=${fAtCap.selfGrainProd}, after=${fOverPop.selfGrainProd}`);
  assert.ok(fOverPop.civilianGrainNeed > fAtCap.civilianGrainNeed, `人口增长应增加粮食需求: before=${fAtCap.civilianGrainNeed}, after=${fOverPop.civilianGrainNeed}`);
  assert.equal(fOverPop.overflowNonFarmHh, 80);

  // 1b. 再扩大直属可耕地（添加相邻可耕格）与水利/农耕科技：可耕地上限和自产同步提升
  const anchorP = sim.provById.get(main.anchor_id);
  const extraArable = (anchorP.neighbors || [])
    .map((e) => sim.provById.get(e.id))
    .filter((p) => p && p.passable && !p.is_fresh_lake && p.terrain_id <= 4 && !main.tiles.includes(p.id))
    .slice(0, 2);
  assert.ok(extraArable.length >= 1, '主邑周边应有可扩展可耕地');
  for (const ep of extraArable) main.tiles.push(ep.id);
  const arable2 = sim.getSettlementArableBreakdown(main);
  assert.ok(arable2.arableCap > arable1.arableCap, `扩大可耕地后上限应提升: ${arable1.arableCap} -> ${arable2.arableCap}`);
  sim.tech.unlocked.push('tech_agri_1', 'tech_agri_2');
  const arable3 = sim.getSettlementArableBreakdown(main);
  assert.ok(arable3.arableCap > arable2.arableCap, `农耕科技应提升可耕地上限: ${arable2.arableCap} -> ${arable3.arableCap}`);
  sim.labor.farm = Math.min(sim.totalHouseholds() - sim.labor.craft, arable3.arableCap);
  const fExpanded = sim.forecastSeason();
  assert.ok(fExpanded.selfGrainProd > fOverPop.selfGrainProd, `扩地与科技后自产应明显提升: ${fOverPop.selfGrainProd} -> ${fExpanded.selfGrainProd}`);

  // 1c. 属村歉收先减贡/停缴 + 发运与到仓分步入账 + 洪汛延误交付
  const v = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village');
  v.owner = 'player';
  v.isVassal = true;
  v.tributeToPlayer = true;
  v.subType = 'vassal';
  v.households = 25;
  const vRes = sim.getSettlementGrainReserve(v);
  const vSt = sim.ensureSettlementStock(v);
  // 歉收库存低于储备线 -> 停缴贡粮（先留口粮与种粮）
  vSt.grain = Math.max(10, vRes - 10);
  const tribHungry = sim.computeVassalSeasonalTribute(v);
  assert.equal(tribHungry.grain, 0, '属村歉收不足口粮与种粮储备时应暂停缴贡');
  // 丰收有余粮 -> 发运（扣原村库，进入在途粮队，未立即到玩家仓）
  vSt.grain = vRes + 120;
  const grainBeforeShip = sim.resources.grain;
  const ship = sim.dispatchGrainShipment({ kind: 'tribute', fromId: v.id, toId: main.id, amount: 40 });
  assert.ok(ship && ship.amount === 40);
  assert.equal(vSt.grain, vRes + 80, '发运时应立即扣减来源村存粮');
  assert.equal(sim.resources.grain, grainBeforeShip, '在途未到仓时主邑暂未入账');
  // 模拟夏汛封路：目的地被淹 -> 运粮延迟不推进
  const mainP = sim.provById.get(main.anchor_id);
  mainP.isFloodedNow = true;
  const daysBeforeDelay = ship.daysLeft;
  sim.stepGrainShipmentsDay();
  assert.equal(ship.status, 'delayed', '洪汛阻道时运粮应进入延迟状态');
  assert.equal(ship.daysLeft, daysBeforeDelay, '延迟期间剩余天数不应减少');
  // 退水后继续运抵到仓
  mainP.isFloodedNow = false;
  for (let d = 0; d < 40 && ship.status !== 'delivered'; d++) sim.stepGrainShipmentsDay();
  assert.equal(ship.status, 'delivered', '退水恢复路线后应顺利抵仓');
  assert.equal(sim.resources.grain, grainBeforeShip + 40, '到仓后主邑应准确入账 40 粮');

  // 1d. 跨境求粮周转
  sim.resources.wealth = 500;
  const cb = sim.requestCrossBorderGrainPurchase(main.id, 100);
  assert.equal(cb.ok, true, `跨境求粮应可起运: ${cb.msg}`);
  const beforeCbArrive = sim.resources.grain;
  for (let d = 0; d < 40 && cb.shipment.status !== 'delivered'; d++) sim.stepGrainShipmentsDay();
  assert.equal(cb.shipment.status, 'delivered');
  assert.equal(sim.resources.grain, beforeCbArrive + 100, '跨境购粮抵仓后应足额入库');

  // 1e. 大城按实际供需结算：持续断供两季 -> 触发粮盐危机、稳度下降与人口外迁
  const quwo = sim.settlementById.get('town_quwo');
  const qSt = sim.ensureSettlementStock(quwo);
  quwo.blockadeSupply = true; // 模拟战时断供封锁
  qSt.grain = 0;
  qSt.salt = 0;
  quwo.grainBatches = [];
  const qHhBefore = quwo.households;
  const qStabBefore = quwo.stability;
  const refBefore = sim.pendingNpcRefugeeSpawns.length;
  sim._settleUrbanNpcSettlement(quwo, { seasonShare: 0.0, disasterMult: 0.5, jieyi: null });
  assert.equal(quwo.grainSaltShortageStreak, 1, '首季断供记录连续缺粮 1 季');
  sim._settleUrbanNpcSettlement(quwo, { seasonShare: 0.0, disasterMult: 0.5, jieyi: null });
  assert.equal(quwo.grainSaltShortageStreak, 2, '连续两季严重断供触发城镇荒年');
  assert.ok(quwo.crisisState === 'famine' || quwo.crisisState === 'salt_shortage', '应进入城镇粮盐危机');
  assert.ok(quwo.stability < qStabBefore, '城镇荒年应拉低稳定度');
  assert.ok(quwo.households < qHhBefore, '持续断供且无救济时大城应出现人口外迁');
  assert.ok(sim.pendingNpcRefugeeSpawns.length > refBefore, '大城外迁应生成真实流民队');
  quwo.blockadeSupply = false;

  console.log('PASS Test 1');
}

// ============================================================================
// Test 2: 陈粮 FIFO、原粮龄保留、存读档一致性与保质期方案对照试验（无期限 vs 3年 / 5年 / 7年）
// ============================================================================
function test2_GrainAgingMechanicsAndBenchmark() {
  console.log('--- Test 2: 陈粮 FIFO、粮龄跨运输保留、存读档与 3/5/7 年保质期对照试验 ---');
  // 2a. FIFO 优先支用旧粮 & 跨拨粮/运输保留原粮龄 & 存读档一致
  {
    const { sim } = loadEnv(6201);
    const main = foundMain(sim);
    sim.setGrainShelfLifeConfig({ enabled: true, maxYears: 5, graceYears: 2, annualDecayRate: 0.10 });
    sim.resources.grain = 300;
    sim.playerGrainBatches = [
      { amount: 100, ageSeasons: 10 }, // 旧粮（2.5年）
      { amount: 200, ageSeasons: 1 },  // 新粮（0.25年）
    ];
    // 先支用 60 粮 -> 必须优先扣旧粮
    const take = sim.consumeGrainFIFO(sim.playerGrainBatches, 60);
    assert.equal(take.taken, 60);
    assert.equal(take.weightedAgeSeasons, 10, '必须优先支用旧粮');
    assert.equal(sim.playerGrainBatches[0].amount, 40);
    sim.resources.grain = 240;

    // 拨粮给属邑保留原粮龄
    const v = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village');
    v.owner = 'player'; v.isVassal = true; v.tributeToPlayer = true; v.subType = 'vassal';
    const vSt = sim.ensureSettlementStock(v);
    vSt.grain = 0; v.grainBatches = [];
    const aid = sim.transferSubjectAid(v.id, { grain: 40, salt: 0, wood: 0, wealth: 0 });
    assert.equal(aid.ok, true);
    assert.equal(v.grainBatches[0].ageSeasons, 10, '拨粮给属邑必须保留原粮龄(10季)');

    // 属邑运粮回主邑同样保留原粮龄 + 存读档一致
    const ship = sim.dispatchGrainShipment({ kind: 'tribute', fromId: v.id, toId: main.id, amount: 40 });
    assert.equal(ship.batches[0].ageSeasons, 10, '在途运粮必须保留原粮龄');
    const saved = sim.exportState();
    const { sim: simReload } = loadEnv(6202);
    assert.equal(simReload.importState(saved), true);
    assert.equal(simReload.grainShipments.length, 1);
    assert.equal(simReload.grainShipments[0].batches[0].ageSeasons, 10, '跨存读档应完整保持在途粮与粮龄');
    for (let d = 0; d < 40 && simReload.grainShipments.length > 0; d++) simReload.stepGrainShipmentsDay();
    assert.ok(simReload.playerGrainBatches.some((b) => b.ageSeasons === 10 && b.amount >= 40), '抵仓后原粮龄 10 季批次应原样入账');

    // 验证两年内（<=8季）免损耗，第 3 年起每年 10% 折损，满 5 年（20季）到期扣除
    const testBatches = [
      { amount: 100, ageSeasons: 7 },  // -> 8 季：免损
      { amount: 100, ageSeasons: 11 }, // -> 12 季（满3年）：折损 10% -> 90
      { amount: 100, ageSeasons: 19 }, // -> 20 季（满5年）：过期扣除
    ];
    const prev = simReload.getNextGrainSpoilagePreview(testBatches);
    assert.equal(prev.nextDecaySeasons, 1);
    assert.equal(prev.nextDecayAmount, 10);
    assert.equal(prev.nextExpireSeasons, 1);
    assert.equal(prev.nextExpireAmount, 100);
    const stepR = simReload.stepGrainBatchesSeason(testBatches);
    assert.equal(stepR.spoiled, 10);
    assert.equal(stepR.expired, 100);
    assert.equal(stepR.remainingTotal, 190);
  }

  // 2b. 相同产耗与相同种子对照试验：不设期限(null) vs 3年 vs 5年 vs 7年
  function runScenario(scheme, mode) {
    const { sim, actors } = loadEnv(6300);
    const main = foundMain(sim);
    main.tier = 4;
    // 给主邑 2 格耕地，120 户稳定发展进入中后期
    const ap = sim.provById.get(main.anchor_id);
    const nbArable = (ap.neighbors || []).map((e) => sim.provById.get(e.id)).find((p) => p && p.passable && p.terrain_id <= 2 && !main.tiles.includes(p.id));
    if (nbArable) main.tiles.push(nbArable.id);
    sim.households = { core: 90, inlaw: 15, external: 15, serf: 10 };
    sim.resources = { grain: 600, salt: 120, wealth: 1800, wood: 400, copper: 50, iron: 0 };
    sim.bitterSaltUnlocked = true;
    sim.labor = { farm: Math.min(100, sim.getSettlementArableCap(main)), water: 10, craft: 10, guard: 2, road: 0, trade: 2, salt: 3, recon: 0, patrol: 0 };
    sim.reconcileHouseholdsAndLabor();
    sim.playerGrainBatches = [{ amount: 600, ageSeasons: 0 }];

    if (scheme == null) {
      sim.setGrainShelfLifeConfig({ enabled: false, maxYears: null, graceYears: 2, annualDecayRate: 0.10 });
    } else {
      sim.setGrainShelfLifeConfig({ enabled: true, maxYears: scheme, graceYears: 2, annualDecayRate: 0.10 });
    }

    let forcedBuys = 0;
    let forcedDemobs = 0;
    let famineSeasons = 0;
    let minGrainDuringCrisis = Infinity;
    let maxGrain = 0;
    let totalSpoiled = 0;
    let totalExpired = 0;
    let warArmy = null;

    const totalSeasons = mode === 'normal_15y' ? 60 : 32; // 15 年正常蓄积 或 8 年（含 4 年蓄粮 + 2 年连歉/战时 + 2 年恢复）
    for (let s = 1; s <= totalSeasons; s++) {
      // 在第 5~6 年（第 17~24 季）注入连歉两年或战时筹粮
      if (mode === 'famine_2y' && s >= 17 && s <= 24) {
        sim.flags.disaster = true;
        sim.floodActive = (sim.seasonIndex === 1);
      } else {
        sim.flags.disaster = false;
        sim.floodActive = false;
      }
      if (mode === 'wartime_2y' && s === 17 && !warArmy) {
        warArmy = actors.mobilizeMilitia(main.anchor_id, 60, false, { sourceSettlementId: 'player_main' });
      }
      if (mode === 'wartime_2y' && s === 25 && warArmy) {
        actors.disbandMainLevies();
        warArmy = null;
      }

      sim.totalDays += 90;
      sim.settleSeason();
      for (let d = 0; d < 25; d++) sim.stepGrainShipmentsDay();

      totalSpoiled = sim.granaryLedger.totalSpoiled || 0;
      totalExpired = sim.granaryLedger.totalExpired || 0;
      if (sim.resources.grain > maxGrain) maxGrain = sim.resources.grain;
      if (s >= 17 && s <= 24) {
        if (sim.resources.grain < minGrainDuringCrisis) minGrainDuringCrisis = sim.resources.grain;
      }

      // 缺粮被迫购粮或被迫减征统计
      if (sim.resources.grain < 150 && sim.resources.wealth >= 100) {
        const cb = sim.requestCrossBorderGrainPurchase(main.id, 120);
        if (cb.ok) {
          forcedBuys++;
          for (let d = 0; d < 25; d++) sim.stepGrainShipmentsDay();
        }
      }
      if (sim.resources.grain <= 20) {
        famineSeasons++;
        if (warArmy && (warArmy.hp || 0) > 0) {
          actors.disbandMainLevies();
          warArmy = null;
          forcedDemobs++;
        }
      }
    }

    const fEnd = sim.forecastSeason();
    const quwoEnd = sim.settlementById.get('town_quwo');
    return {
      scheme: scheme == null ? 'unlimited' : `${scheme}y`,
      endGrain: Math.round(sim.resources.grain),
      maxGrain: Math.round(maxGrain),
      minCrisisGrain: Number.isFinite(minGrainDuringCrisis) ? Math.round(minGrainDuringCrisis) : null,
      runwaySeasons: fEnd.granarySeasonsLeft,
      totalSpoiled,
      totalExpired,
      forcedBuys,
      forcedDemobs,
      famineSeasons,
      npcQuwoGrain: Math.round(quwoEnd?.stock?.grain || 0),
      npcQuwoSalt: Math.round(quwoEnd?.stock?.salt || 0),
    };
  }

  const schemes = [null, 3, 5, 7];
  const normalResults = schemes.map((sc) => runScenario(sc, 'normal_15y'));
  const famineResults = schemes.map((sc) => runScenario(sc, 'famine_2y'));
  const warResults = schemes.map((sc) => runScenario(sc, 'wartime_2y'));

  console.log('\n=== 陈粮保质期对照试验结果 ===');
  console.log('[正常 15 年蓄积]', JSON.stringify(normalResults, null, 2));
  console.log('[连歉两年（第5~6年）]', JSON.stringify(famineResults, null, 2));
  console.log('[战时筹粮两年（第5~6年）]', JSON.stringify(warResults, null, 2));

  // 基本单调性校验：有期限方案中后期库存不得高于无期限方案，且 3年 <= 5年 <= 7年 <= 无期限
  const [nUnl, n3, n5, n7] = normalResults;
  assert.ok(n3.endGrain <= n5.endGrain && n5.endGrain <= n7.endGrain && n7.endGrain <= nUnl.endGrain,
    '正常年期末存粮应满足 3年 <= 5年 <= 7年 <= 无期限');
  assert.ok(n5.totalExpired > 0 || n5.totalSpoiled > 0, '5年方案在中后期应切实抑制无限堆积');

  console.log('PASS Test 2');
}

test1_ArableCapAndRuralUrbanSupply();
test2_GrainAgingMechanicsAndBenchmark();
console.log('ALL SEC 11-12 GRAIN SUPPLY & AGING BENCHMARK CHECKS PASSED!');
