'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, 'mvp_web');

let _cachedCtx = null;
function loadEnv(seedStart = 9701) {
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
  return sim.foundSettlement(tile, 'player', '试邑', 15, { main: true });
}

function closeAllShelters(sim) {
  sim.setRefugeePolicy('closed');
  for (const s of sim.settlements) {
    if (!s.is_reserved_slot) Object.assign(sim.ensureSettlementStock(s), { grain: 0, wealth: 0, salt: 0 });
  }
}

// ============================================================================
// Test 1: 翼城复立流民补齐、流民会合、受助定居、城邑派队拓荒
// ============================================================================
function test1_YiRefugeesMergeAidAndPioneers() {
  console.log('--- Test 1: 翼城复立流民、小队会合、受助定居与城邑拓荒队 ---');
  // 1a. 翼城复立产生真实地图流民队（补齐 anchorId 与 households）
  {
    const { sim, actors } = loadEnv(9711);
    sim.initCampaign('farm', 'easy', { spectator: true });
    const yi = sim.settlementById.get('cap_yi');
    assert.ok(yi && yi.owner === 'jin_yi');
    const r = sim.recordJinStrifeRestoration({ reason: '曲沃伐翼复立测试' });
    assert.ok(r.ok && r.lostHh > 0);
    const queued = sim.pendingNpcRefugeeSpawns[sim.pendingNpcRefugeeSpawns.length - 1];
    assert.equal(queued.anchorId, yi.anchor_id, '翼城复立流民必须带出发地 anchorId');
    assert.ok(queued.households >= 6 && queued.households <= 18, `翼城复立流民必须带有效 households: ${queued.households}`);
    sim.totalDays += 1;
    actors.stepDay();
    const spawned = actors.actors.find((a) => a.role === 'refugee' && a.sourceSettlementId === 'cap_yi');
    assert.ok(spawned && spawned.households === queued.households, '战乱复立应实际在地图生成流民队');
  }

  // 1b. 两支相邻小队会合（2户+3户 -> 5户）并凑足钱粮在近水空地立村
  {
    const { sim, actors } = loadEnv(9712);
    const main = foundMain(sim);
    closeAllShelters(sim);
    const spareTile = [...sim.provById.values()].find((p) => p.passable && p.id !== main.anchor_id && !p.settlement_id);
    const adj = spareTile.neighbors.find((e) => actors._canCrossDryEdge(spareTile.id, e.id));
    assert.ok(spareTile && adj);
    const g1 = actors.spawnNpcCrisisRefugee({ anchorId: spareTile.id, sourceId: main.id, households: 2, provisions: { rations: 24, cash: 8 } });
    const g2 = actors.spawnNpcCrisisRefugee({ anchorId: adj.id, sourceId: main.id, households: 3, provisions: { rations: 24, cash: 8 } });
    assert.equal(g1.refugeeMode, 'stranded');
    assert.equal(g2.refugeeMode, 'stranded');
    actors._settleStrandedRefugees();
    const merged = actors.actors.find((a) => a.role === 'refugee' && a.households === 5);
    assert.ok(merged, '相邻 2 户与 3 户流民应会合为 5 户');
    assert.equal(merged.refugeeMode, 'wild_settle', '会合凑足 5 户且粮资充足应转为 wild_settle');
    assert.ok(sim.migrationTelemetry.refugeesMerged >= 1);
    const activeBefore = sim.activeVillageCount();
    merged.provId = merged.targetSlotId;
    merged.path = [];
    sim.totalDays += 1;
    actors.stepDay();
    assert.equal(sim.activeVillageCount(), activeBefore + 1, '会合流民抵达近水空地后应成功建村');
    assert.ok(sim.migrationTelemetry.villagesFoundedByRefugees >= 1);
  }

  // 1c. 玩家拨粮资助困滞穷困流民定居立村
  {
    const { sim, actors } = loadEnv(9713);
    const main = foundMain(sim);
    closeAllShelters(sim);
    sim.resources.grain = 400;
    sim.resources.wealth = 300;
    const spareTile = [...sim.provById.values()].find((p) => p.passable && p.id !== main.anchor_id && !p.settlement_id);
    const poor = actors.spawnNpcCrisisRefugee({ anchorId: spareTile.id, sourceId: main.id, households: 6, provisions: { rations: 5, cash: 1 } });
    assert.equal(poor.refugeeMode, 'stranded');
    const grainBefore = sim.resources.grain;
    const wealthBefore = sim.resources.wealth;
    const aidRes = actors.aidRefugeeToSettle(poor.id, main.id);
    assert.equal(aidRes.ok, true, `资助流民定居应成功: ${aidRes.msg}`);
    assert.ok(sim.resources.grain < grainBefore && sim.resources.wealth < wealthBefore, '资助应实际扣除源地粮财');
    assert.equal(poor.refugeeMode, 'wild_settle');
    const activeBefore = sim.activeVillageCount();
    poor.provId = poor.targetSlotId;
    poor.path = [];
    sim.totalDays += 1;
    actors.stepDay();
    assert.equal(sim.activeVillageCount(), activeBefore + 1, '受助流民应顺利定居建村');
  }

  // 1d. 人口接近上限、余粮充足的城邑派队拓荒（扣除真实户口与物资并立村）
  {
    const { sim, actors } = loadEnv(9714);
    const main = foundMain(sim);
    main.tier = 1; // popCap = 30
    sim.households = { core: 28, inlaw: 0, external: 0, serf: 0 }; // 93% popCap
    sim.resources.grain = 400;
    sim.resources.wealth = 200;
    sim.reconcileHouseholdsAndLabor();
    const hhBefore = sim.totalHouseholds();
    const gBefore = sim.resources.grain;
    const wBefore = sim.resources.wealth;
    const pRes = actors.dispatchPioneerParty(main.id, { households: 8 });
    assert.equal(pRes.ok, true, `城邑应可派队拓荒: ${pRes.msg}`);
    assert.equal(sim.totalHouseholds(), hhBefore - 8, '源地应扣除 8 户实际户口');
    assert.equal(sim.resources.grain, gBefore - pRes.grainCost, '源地应扣除拓荒口粮');
    assert.equal(sim.resources.wealth, wBefore - pRes.wealthCost, '源地应扣除拓荒资财');
    const activeBefore = sim.activeVillageCount();
    pRes.party.provId = pRes.party.targetSlotId;
    pRes.party.path = [];
    sim.totalDays += 1;
    actors.stepDay();
    assert.equal(sim.activeVillageCount(), activeBefore + 1, '拓荒队抵达近水空地应建新村');
    assert.ok(sim.migrationTelemetry.villagesFoundedByPioneers >= 1);
  }

  console.log('PASS Test 1');
}

// ============================================================================
// Test 2: 断粮 7 日落草、单靠索赎扎临时营地、持续养活升固定匪寨、断供撤营与存读档一致
// ============================================================================
function test2_BanditTempCampPromotionWithdrawalAndSave() {
  console.log('--- Test 2: 断粮落草、单靠索赎扎临时营地、升固定匪寨、断供撤营与存读档 ---');
  // 2a. 保留连续断粮 7 日结匪条件
  {
    const { sim, actors } = loadEnv(9721);
    const main = foundMain(sim);
    closeAllShelters(sim);
    const spareTile = [...sim.provById.values()].find((p) => p.passable && p.id !== main.anchor_id && !p.settlement_id);
    const bandRef = actors.spawnNpcCrisisRefugee({ anchorId: spareTile.id, sourceId: main.id, households: 5, provisions: { rations: 1, cash: 0 } });
    // Day 1 consumes ration -> 0, distressDays=1; Days 2..6 -> distressDays=6 (no bandit yet); Day 7 -> distressDays=7 -> bandit!
    for (let d = 0; d < 6; d++) {
      sim.totalDays += 1;
      actors.stepDay();
    }
    assert.equal(actors.actors.some((a) => a.role === 'roaming_bandit'), false, '断粮第 6 日不得提前结匪');
    assert.equal(bandRef.refugeeDistressDays, 6);
    sim.totalDays += 1;
    actors.stepDay();
    assert.equal(actors.actors.some((a) => a.role === 'roaming_bandit'), true, '连续断粮满 7 日且凑足 5 户应结成游匪');
  }

  // 2b. 单靠索赎（successfulRaids === 0）扎临时营地 -> 持续养活升为固定匪寨 -> 跨存读档一致
  {
    const { sim, actors } = loadEnv(9722);
    const main = foundMain(sim);
    const band = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
    // 模拟单靠索赎获得 70 粮、50 财，未发生劫掠（successfulRaids === 0）
    band.carryingLoot = { grain: 70, wealth: 50 };
    band.successfulRaids = 0;
    assert.equal(actors._setBanditCampRoute(band), true, '单靠索赎取得短期口粮应能前往近水险地扎营');
    band.provId = band.banditCampSite;
    band.path = [];
    actors._finishRoamingBanditDay(band);
    const tempCamp = sim.settlements.find((s) => s.anchor_id === band.provId && s.kind === 'bandit' && !s.is_reserved_slot);
    assert.ok(tempCamp && tempCamp.banditStage === 'temp_camp', '应成功扎立临时匪营');
    assert.equal(actors.actors.includes(band), false);

    // 存读档核对临时营地状态
    const saved = { sim: sim.exportState(), actors: actors.exportActorsState() };
    const { sim: simR, actors: actR } = loadEnv(9723);
    assert.equal(simR.importState(saved.sim), true);
    assert.equal(actR.importActorsState(saved.actors), true);
    const loadedCamp = simR.settlementById.get(tempCamp.id);
    assert.equal(loadedCamp.banditStage, 'temp_camp', '存读档应完整保留临时营地阶段');

    // 模拟临时营地靠索赎持续筹粮养活两季 -> 升为固定匪寨
    loadedCamp.stock.grain = 100;
    loadedCamp.stock.wealth = 60;
    simR._stepNpcEconomySeason();
    assert.equal(loadedCamp.banditStage, 'temp_camp', '首季维持后仍为临时营地');
    assert.equal(loadedCamp.banditSustainedSeasons, 1);
    loadedCamp.stock.grain = 110; // 再靠索赎补粮
    simR._stepNpcEconomySeason();
    assert.equal(loadedCamp.banditStage, 'permanent', '持续养活两季后应升格为固定匪寨');
    assert.ok(simR.migrationTelemetry.banditsPromotedPermanent >= 1);
  }

  // 2c. 临时营地补给中断 -> 连续两季断粮后撤营并释放地块
  {
    const { sim, actors } = loadEnv(9724);
    const main = foundMain(sim);
    const band = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
    band.carryingLoot = { grain: 50, wealth: 10 };
    band.successfulRaids = 0;
    assert.equal(actors._setBanditCampRoute(band), true);
    const campTileId = band.banditCampSite;
    band.provId = campTileId;
    band.path = [];
    actors._finishRoamingBanditDay(band);
    const tempCamp = sim.settlementById.get(`bandit_camp_${band.id}`);
    assert.ok(tempCamp && tempCamp.banditStage === 'temp_camp');

    // 切断补给，连续两季断粮
    tempCamp.stock.grain = 0;
    sim._stepNpcEconomySeason();
    assert.equal(tempCamp.banditDrySeasons, 1);
    assert.equal(tempCamp.is_reserved_slot, false, '首季断粮暂不立即撤营');
    tempCamp.stock.grain = 0;
    sim._stepNpcEconomySeason();
    assert.ok(sim.pendingBanditCampWithdrawals.includes(tempCamp.id), '连断两季应触发撤营');
    actors._stepBanditTempCampWithdrawals();
    assert.equal(tempCamp.is_reserved_slot, true, '撤营后旧营应转为废弃空位');
    assert.equal(sim.provById.get(campTileId).owner, 'unclaimed', '撤营后地块应释放为无主');
    assert.ok(sim.migrationTelemetry.banditsCampWithdrawn >= 1 || sim.migrationTelemetry.banditsCampDisbanded >= 1);
  }

  // 2d. 富足游匪及旧档中仍标为直建的在途游匪都要从临时营地开始。
  {
    const { sim, actors } = loadEnv(9725);
    const main = foundMain(sim);
    const band = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
    band.carryingLoot = { grain: 120, wealth: 80 };
    band.successfulRaids = 1;
    assert.equal(actors._setBanditCampRoute(band), true);
    band.banditCampMode = 'permanent';
    band.provId = band.banditCampSite;
    band.path = [];
    actors._finishRoamingBanditDay(band);
    const camp = sim.settlementById.get(`bandit_camp_${band.id}`);
    assert.equal(camp.banditStage, 'temp_camp', '一次劫掠或旧路线标记均不能跳过临时营地');
    assert.equal(camp.banditSustainedSeasons, 0);

    for (const [grain, expected] of [[100, 1], [35, 0], [110, 1]]) {
      camp.stock.grain = grain;
      sim._stepNpcEconomySeason();
      assert.equal(camp.banditStage, 'temp_camp');
      assert.equal(camp.banditSustainedSeasons, expected, '余粮不足 40 时应重置连续达标季数');
    }
    camp.stock.grain = 110;
    sim._stepNpcEconomySeason();
    assert.equal(camp.banditStage, 'permanent', '连续两季供养达标后才能升寨');
  }

  // 2e. 近处只有强敌时转移至可获粮目标，并结束持续无去处的队伍。
  {
    const { sim, actors } = loadEnv(9726);
    const main = foundMain(sim);
    closeAllShelters(sim);
    sim.resources.grain = 0;
    sim.resources.wealth = 0;
    const distances = sim.bfsGraphDist([main.anchor_id], true, 24);
    const candidates = sim.settlements.filter((s) =>
      s.id !== main.id && !s.is_reserved_slot && s.kind !== 'bandit' && distances.has(s.anchor_id));
    const nearby = candidates.find((s) => distances.get(s.anchor_id) <= 12);
    const further = candidates.find((s) => {
      if (distances.get(s.anchor_id) <= 12) return false;
      const path = actors.findPathAStar(main.anchor_id, s.anchor_id, false);
      const hasCampSite = [...sim.bfsGraphDist([s.anchor_id], true, 24).keys()].some((id) => sim.canFoundBanditCamp(id));
      return path?.length > 0 && path.length <= 24 && hasCampSite;
    });
    assert.ok(nearby && further, '测例应有一个近处强敌和一个可到达的外圈目标');
    Object.assign(sim.ensureSettlementStock(nearby), { grain: 600, wealth: 600 });
    Object.assign(sim.ensureSettlementStock(further), { grain: 150, wealth: 100 });
    actors._getBanditDefense = (s) => s === further ? 3 : 20;

    const band = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
    assert.equal(actors._prepareRoamingBandit(band), true);
    assert.equal(band.banditTargetId, further.id, '可绕过近处强敌，沿可达路线另找有收益的目标');
    assert.equal(band.path.at(-1), further.anchor_id);

    actors.actors = [band];
    // 官军清剿由独立用例覆盖，这里只验证有可走路线时的筹粮与落营。
    actors._stepBanditTownPurge = () => {};
    for (let day = 0; day < 140 && actors.actors.includes(band); day++) {
      sim.totalDays++;
      actors.stepDay();
    }
    const camp = sim.settlementById.get(`bandit_camp_${band.id}`);
    assert.equal(camp?.banditStage, 'temp_camp', '游匪应能自行走完路线、取得口粮并落营');
    assert.ok(sim.migrationTelemetry.banditsGotLootOrRansom > 0);
    assert.ok(sim.migrationTelemetry.banditsReachedSite > 0);

    sim.ensureSettlementStock(further).grain = 0;
    sim.ensureSettlementStock(further).wealth = 0;
    const stranded = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
    assert.equal(actors._prepareRoamingBandit(stranded), false, '无可行目标就暂缓袭击');
    sim.totalDays += 29;
    assert.equal(actors._prepareRoamingBandit(stranded), false);
    assert.ok(actors.actors.includes(stranded), '容许等待短期转机');
    sim.totalDays++;
    assert.equal(actors._prepareRoamingBandit(stranded), false);
    assert.ok(!actors.actors.includes(stranded), '长期无行动机会的游匪应散伙');
  }

  console.log('PASS Test 2');
}

// ============================================================================
// Test 3: 普通沙盘与全图观战（种子 9701 / 9702）12 年流民与匪寨遥测对照
// ============================================================================
function test3_SandboxAndSpectatorTelemetry() {
  console.log('--- Test 3: 普通沙盘与全图观战（9701 / 9702）12 年流民与匪寨演变遥测 ---');
  function runObservation(seed, mode) {
    const { sim, actors, events } = loadEnv(seed);
    if (mode === 'spectator') {
      sim.initCampaign('farm', 'easy', { spectator: true });
    } else {
      sim.initCampaign('farm', 'easy');
      foundMain(sim);
    }
    // 推进 12 年（48 季，每季跑 30 日流民/拓荒队/游匪实际行军与落脚 + 季末结算）
    for (let s = 0; s < 48; s++) {
      for (let d = 0; d < 30; d++) {
        sim.totalDays += 1;
        sim.day = (sim.day % 90) + 1;
        sim.stepDailyTimers();
        actors.stepDay();
        if (mode === 'spectator') events.stepChronologicalEvents();
      }
      sim.totalDays += 60;
      sim.day = 1;
      sim.settleSeason();
    }
    return {
      mode,
      seed,
      activeSettlements: sim.activeVillageCount(),
      telemetry: { ...sim.migrationTelemetry, blocked: { ...sim.migrationTelemetry.blocked } },
    };
  }

  const obs9701 = runObservation(9701, 'spectator');
  const obs9702 = runObservation(9702, 'spectator');
  const sand9701 = runObservation(9701, 'sandbox');
  console.log('[观战 9701 12年遥测]', JSON.stringify(obs9701));
  console.log('[观战 9702 12年遥测]', JSON.stringify(obs9702));
  console.log('[沙盘 9701 12年遥测]', JSON.stringify(sand9701));

  // 校验新机制确实激活：应有流民产生、入籍或新村（含拓荒队）记录，且受阻细分字段均有完整结构
  assert.ok(obs9701.telemetry.refugeesSpawned > 0 || obs9701.telemetry.pioneerPartiesDispatched > 0, '观战 9701 应记录流民或拓荒活动');
  assert.ok((obs9701.telemetry.villagesFoundedByRefugees + obs9701.telemetry.villagesFoundedByPioneers) >= 1,
    '观战 9701 在 12 年内应有新村落成（打破原有 0 次独立建村）');
  assert.ok(typeof obs9701.telemetry.blocked.households === 'number'
    && typeof obs9701.telemetry.blocked.provisions === 'number'
    && typeof obs9701.telemetry.blocked.route === 'number'
    && typeof obs9701.telemetry.blocked.site === 'number');

  console.log('PASS Test 3');
}

test1_YiRefugeesMergeAidAndPioneers();
test2_BanditTempCampPromotionWithdrawalAndSave();
test3_SandboxAndSpectatorTelemetry();
console.log('ALL SEC 13-14 REFUGEE & BANDIT EVOLUTION TESTS PASSED!');
