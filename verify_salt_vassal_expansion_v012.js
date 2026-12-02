const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, 'mvp_web');

let _cachedCtx = null;
function loadEnv() {
  if (!_cachedCtx) {
    const ctx = {
      console,
      Math,
      Date,
      setTimeout,
      clearTimeout,
      window: {},
      document: null,
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    const files = [
      'data/provinces_v5_meta.js',
      'data/balance_config_v5.js',
      'data/events_v5_108.js',
      'js/sim_engine.js',
      'js/war_ledger.js',
      'js/actors_combat.js',
      'js/events_engine.js',
    ];
    for (const rel of files) {
      const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      vm.runInContext(code, ctx, { filename: rel });
    }
    _cachedCtx = ctx;
  }
  const ctx = _cachedCtx;
  const sim = new ctx.HedongSim.SimEngine(ctx.BALANCE_CONFIG_V5, ctx.PROVINCES_V5_META);
  const actorsMgr = new ctx.HedongActors.ActorsManager(sim);
  const warLedger = new ctx.HedongWar.WarLedger(sim, actorsMgr);
  sim.warLedger = warLedger;
  sim._warLedger = warLedger;
  sim._actorsMgr = actorsMgr;
  const eventEngine = new ctx.HedongEvents.EventEngine(sim, actorsMgr, { play() {} });
  return { ctx, sim, actorsMgr, warLedger, eventEngine };
}

function foundNormalGame(sim) {
  const tile = Array.from(sim.provById.values()).find((p) => sim.previewSettlementFounding(p.id, true, { main: true }).ok);
  assert(tile, '应能找到合法普通立社地块');
  const main = sim.foundSettlement(tile.id, 'player', '测试新邑', 15, { main: true });
  assert(main && sim.phase === 'playing', '普通耕作开局应成功立社');
  return main;
}

function test1_SaltGuidanceAndRolls() {
  console.log('--- Test 1: 寻盐引导、固定掷骰对照与存档 ---');
  const { sim, actorsMgr, eventEngine } = loadEnv();
  foundNormalGame(sim);

  // 立社后提醒与初始状态
  assert(sim.events.some((e) => e.includes('盐是必需物资')), '立社后应发出食盐要务提醒');
  const g0 = sim.getSaltGuidanceStatus(null);
  assert.strictEqual(g0.stage, 'need_scout', '立社后应进入 need_scout');
  assert.strictEqual(g0.showBanner, true);
  assert(g0.seasonsLeft > 0 && g0.daysLeft > 0, '净消耗为负时应给出可撑季数和日数');

  // 缺粮条件
  const savedGrain = sim.resources.grain;
  sim.resources.grain = 5;
  const gGrain = sim.getSaltGuidanceStatus(null);
  assert.strictEqual(gGrain.stage, 'unmet');
  assert.strictEqual(gGrain.unmetKind, 'grain');
  sim.resources.grain = savedGrain;

  // 固定掷骰对照（无护送遇险 0.96 / 护送免遇险 / 粗盐 0.40 / 无果 0.70 / 发现事件 0.10）
  {
    const { sim: s2, eventEngine: e2 } = loadEnv();
    foundNormalGame(s2);
    const hhBefore = s2.totalHouseholds();
    const rHaz = e2.resolveScoutExpedition('salt', 0.96, { escorted: false, allowHazard: true });
    assert.strictEqual(rHaz.outcome, 'casualty');
    assert.strictEqual(rHaz.hhLoss, 1);
    assert.strictEqual(s2.totalHouseholds(), hhBefore - 1);
    assert.strictEqual(s2.getSaltGuidanceStatus().stage, 'result_followup');

    const rEscNoHaz = e2.resolveScoutExpedition('salt', 0.96, { escorted: true, allowHazard: true });
    assert.strictEqual(rEscNoHaz.outcome, 'nothing', '有护送时 0.96 不应遇险且 0.96-0.15=0.81 为无果');

    const saltBefore = s2.resources.salt;
    const rCoarse = e2.resolveScoutExpedition('salt', 0.40, { escorted: false });
    assert.strictEqual(rCoarse.outcome, 'coarse_salt');
    assert.strictEqual(rCoarse.saltGain, 3);
    assert.strictEqual(s2.resources.salt, Number((saltBefore + 3).toFixed(1)));
    assert.strictEqual(s2.getSaltGuidanceStatus().stage, 'result_followup');

    // 0.40 有护送 -> 0.25 < 0.30 -> 触发 EVT_AGR_01
    const rEv = e2.resolveScoutExpedition('salt', 0.40, { escorted: true });
    assert.strictEqual(rEv.outcome, 'event');
    assert.strictEqual(rEv.eventId, 'EVT_AGR_01');
    assert(e2.pendingEvent && (e2.pendingEvent.id === 'EVT_AGR_01' || e2.pendingEvent.event?.id === 'EVT_AGR_01'));
    const evObj = e2.pendingEvent.event || e2.pendingEvent;
    assert(evObj.choices[0].desc.includes('可解锁自煎'), '选项应明确标注可解锁自煎');
    assert(evObj.choices[2].desc.includes('放弃自煎'), '献图选项应明确标注放弃自煎');

    // 选择第 2 个选项（解锁自煎）
    e2.resolveChoice(1);
    assert.strictEqual(s2.bitterSaltUnlocked, true);
    assert.strictEqual(s2.getSaltGuidanceStatus().stage, 'found_need_labor', '解锁但未配煎盐人力应提示去配人力');

    // 分配 1 户煎盐人力 -> 形成供给，退出常驻引导
    s2.labor.farm = Math.max(0, s2.labor.farm - 1);
    assert.strictEqual(s2.adjustLabor('salt', 1), true);
    const gSup = s2.getSaltGuidanceStatus();
    assert.strictEqual(gSup.stage, 'supplied');
    assert.strictEqual(gSup.showBanner, false);
    assert(gSup.saltBoilGain > 0 && gSup.saltBoilWoodCost === 10);
  }

  // 寻盐途中存读档 & 贸易购盐路线 & 关闭引导跨存档
  const startR = sim.startScoutExpedition('salt', { id: 'mock_scout' });
  assert.strictEqual(startR.ok, true);
  assert.strictEqual(sim.getSaltGuidanceStatus().stage, 'in_progress');
  const snap = sim.exportState();
  const { sim: simReloaded } = loadEnv();
  simReloaded.importState(snap);
  const gReload = simReloaded.getSaltGuidanceStatus();
  assert.strictEqual(gReload.stage, 'in_progress');
  assert.strictEqual(gReload.escorted, true);

  // 关闭引导跨存档保持
  simReloaded.setSaltGuideDismissed(true);
  const snap2 = simReloaded.exportState();
  const { sim: simReloaded2 } = loadEnv();
  simReloaded2.importState(snap2);
  assert.strictEqual(simReloaded2.getSaltGuidanceStatus().showBanner, false);

  // 贸易购盐入库完成路线
  simReloaded2.recordSaltTradeDelivery(12, '解邑城');
  const gTrade = simReloaded2.getSaltGuidanceStatus();
  assert.strictEqual(gTrade.stage, 'supplied');
  assert.strictEqual(gTrade.tradeDelivered, true);
  assert.strictEqual(gTrade.tradeSaltTotal, 12);

  // 旧档兼容（无 saltGuideState 字段但已解锁开炉）
  const legacySnap = simReloaded.exportState();
  delete legacySnap.saltGuideState;
  legacySnap.bitterSaltUnlocked = true;
  legacySnap.labor.farm = Math.max(0, (legacySnap.labor.farm || 0) - 1);
  legacySnap.labor.salt = 1;
  const { sim: simLegacy } = loadEnv();
  simLegacy.importState(legacySnap);
  assert.strictEqual(simLegacy.getSaltGuidanceStatus().stage, 'supplied');

  console.log('PASS Test 1');
}

function setupForeignVassal(sim, targetId, hh = 18) {
  const s = sim.settlementById.get(targetId);
  assert(s && !s.is_reserved_slot, `目标 ${targetId} 应存在`);
  s.owner = 'player';
  s.affiliation = 'player';
  s.relation = 'player';
  s.subType = 'vassal';
  s.protectorId = null;
  s.suzerainId = null;
  s.suzerainSettlementId = null;
  s.suzerainEntityUid = null;
  s.isVassal = true;
  s.isKinBranch = false;
  s.tributeToPlayer = true;
  s.households = hh;
  s.branchPop = null;
  s.transferCooldownSeasons = 0;
  for (const tid of (s.tiles || [])) {
    const p = sim.provById.get(tid);
    if (p) p.owner = 'player';
  }
  sim.ensureSettlementStock(s);
  return s;
}

function test2_PeacefulVassalReleaseAndCooldowns() {
  console.log('--- Test 2: 主动解除外姓附庸、军务拦截、子属邑关系与冷却 ---');
  const { sim, actorsMgr } = loadEnv();
  const main = foundNormalGame(sim);
  main.tier = 1; // vassalCap = 1
  sim.prestige = 300;
  sim.households.core = 60;
  sim.reconcileHouseholdsAndLabor();

  const neutralVillages = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village' && s.tier <= 2);
  assert(neutralVillages.length >= 3, '需要至少 3 个中立小村');
  const v1 = setupForeignVassal(sim, neutralVillages[0].id, 16);
  const child = neutralVillages[1];
  const v2 = neutralVillages[2];
  v2.households = 12;
  sim.settlementRelations[v2.id] = 80;

  // 给 v1 挂一个子属邑 child
  child.owner = 'player';
  child.affiliation = 'player';
  child.subType = 'vassal';
  child.isVassal = true;
  child.tributeToPlayer = false;
  child.suzerainSettlementId = v1.id;
  child.suzerainEntityUid = v1.entityUid;
  for (const tid of (child.tiles || [])) {
    const p = sim.provById.get(tid);
    if (p) p.owner = 'player';
  }

  // 满名额（1/1）时招安 v2 应失败并说明缺名额
  const chkFull = sim.canVassalizePeacefully(v2.id);
  assert.strictEqual(chkFull.ok, false);
  assert(chkFull.msg.includes('名额'), `满名额应提示缺名额: ${chkFull.msg}`);

  // 存在在外协军时拦截解约且无副作用
  actorsMgr.actors.push({
    id: 'mock_levy_v1',
    faction: 'player',
    role: 'player_army',
    originSettlementId: v1.id,
    sourceSettlementId: v1.id,
    hp: 20,
    provId: v1.anchor_id,
  });
  const stabBefore = sim.stability;
  const presBefore = sim.prestige;
  const relBefore = sim.getSettlementRelScore(v1.id);
  const blocked = sim.releaseForeignVassalPeacefully(v1.id, actorsMgr);
  assert.strictEqual(blocked.ok, false, '有在外协军时必须拦截解约');
  assert.strictEqual(v1.owner, 'player', '拦截解约不能有副作用');

  // 清除在外协军后执行和平解约
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.id !== 'mock_levy_v1');
  const stockBefore = { ...sim.ensureSettlementStock(v1) };
  assert(sim.evaluateHegemonRankings().polities.get('player').seats.includes(child),
    '解约前子属邑应计入玩家军财排名');
  const relRes = sim.releaseForeignVassalPeacefully(v1.id, actorsMgr);
  assert.strictEqual(relRes.ok, true, `解约应成功: ${relRes.msg}`);
  assert.strictEqual(sim.getExternalVassals().length, 0, '应立即释放 1 席名额');
  assert.strictEqual(v1.isVassal, false);
  assert.strictEqual(v1.tributeToPlayer, false);
  assert.notStrictEqual(v1.owner, 'player');
  assert.strictEqual(v1.households, 16, '应保留户口');
  assert.strictEqual(v1.stock.grain, stockBefore.grain, '应保留库存');
  assert.strictEqual(sim.stability, stabBefore, '不改变稳定');
  assert.strictEqual(sim.prestige, presBefore, '不改变威望');
  assert.strictEqual(sim.getSettlementRelScore(v1.id), relBefore, '保留双边好感');

  // 子属邑保持隶属旧邑并退出玩家辖区
  assert.strictEqual(child.suzerainSettlementId, v1.id, '子属邑应继续隶属旧邑');
  assert.strictEqual(child.owner, v1.owner, '子属邑归属应同步跟随旧邑');
  assert.strictEqual(sim.provById.get(child.anchor_id).owner, v1.owner);
  assert.strictEqual(sim.getPolityKeyForSettlement(child), sim.getPolityKeyForSettlement(v1),
    '解约后子属邑的政权应跟随旧邑');
  const playerRank = sim.evaluateHegemonRankings().polities.get('player');
  assert(!playerRank.seats.includes(v1) && !playerRank.seats.includes(child),
    '母邑与子属邑都应退出玩家军财排名');

  // 一季双向停战 + 同邑重附冷却
  assert.strictEqual(sim.getAllianceTruceDays(v1), 90);
  assert.strictEqual(sim.getAllianceTruceDays(child), 90);
  assert.strictEqual(sim.getVassalReleaseReattachCooldownDays(v1), 90);
  sim.settlementRelations[v1.id] = 90;
  const reChk = sim.canVassalizePeacefully(v1.id);
  assert.strictEqual(reChk.ok, false);
  assert(reChk.msg.includes('冷却'), `同邑冷却期应不可重附: ${reChk.msg}`);

  // 冷却期间可以招安其他符合条件的城镇 v2
  const v2Res = sim.vassalizePeacefully(v2.id);
  assert.strictEqual(v2Res.ok, true, `释放名额后应可招安新邑 v2: ${v2Res.msg}`);

  // 跨存读档维持同邑冷却
  const saved = sim.exportState();
  const { sim: sim2 } = loadEnv();
  assert.strictEqual(sim2.importState(saved), true, '带子属邑的解约存档应能读取');
  assert.strictEqual(sim2.getVassalReleaseReattachCooldownDays(v1.id), 90);
  const loadedParent = sim2.settlementById.get(v1.id);
  const loadedChild = sim2.settlementById.get(child.id);
  assert.strictEqual(sim2.getAllianceTruceDays(loadedParent), 90);
  assert.strictEqual(sim2.getSubjectSuzerain(loadedChild), loadedParent);
  assert(!sim2.evaluateHegemonRankings().polities.get('player').seats.includes(loadedChild),
    '旧邑的子属邑读档后也不能重新计入玩家军财排名');

  console.log('PASS Test 2');
}

function test3_BatchTransferToMain() {
  console.log('--- Test 3: 批量迁户预览不写旧档、共享容量、粮不足与防重复 ---');
  const { sim } = loadEnv();
  const main = foundNormalGame(sim);
  main.tier = 3; // popCap = 300, seasonal transferCap = 10
  sim.households = { core: 278, inlaw: 5, external: 5, serf: 0 }; // total = 288, room = 12
  sim.resources.grain = 100;
  sim.reconcileHouseholdsAndLabor();

  const neutralVillages = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village');
  const a = setupForeignVassal(sim, neutralVillages[0].id, 20);
  const b = setupForeignVassal(sim, neutralVillages[1].id, 20);
  const c = setupForeignVassal(sim, neutralVillages[2].id, 5); // 仅剩 5 户，不可迁出
  a.branchPop = null;
  b.branchPop = null;

  // 预览不得写入旧档 branchPop
  const prev = sim.previewBatchTransferToMain({
    popKind: 'free',
    items: [
      { settlementId: a.id, selected: true },
      { settlementId: b.id, selected: true },
      { settlementId: c.id, selected: true },
    ],
  });
  assert.strictEqual(a.branchPop, null, '批量预览绝不能写旧档 branchPop');
  assert.strictEqual(b.branchPop, null, '批量预览绝不能写旧档 branchPop');
  assert.strictEqual(prev.ok, true);
  assert.strictEqual(prev.totalAssigned, 12, '主邑仅余 12 户容量，应被共享容量截断到 12');
  assert.strictEqual(prev.rows[0].assigned, 10, 'A 邑按 T3 上限先分 10 户');
  assert.strictEqual(prev.rows[1].assigned, 2, 'B 邑承接剩余 2 户共享容量');
  assert.strictEqual(prev.rows[2].eligible, false, 'C 邑仅 5 户不可参加');
  assert.strictEqual(prev.totalGrainCost, 20);

  // 粮不足拦截
  sim.resources.grain = 15;
  const failGrain = sim.executeBatchTransferToMain({
    popKind: 'free',
    items: [
      { settlementId: a.id, selected: true },
      { settlementId: b.id, selected: true },
    ],
  });
  assert.strictEqual(failGrain.ok, false);
  assert.strictEqual(sim.totalHouseholds(), 288, '粮不足失败不能改人口');
  assert.strictEqual(sim.resources.grain, 15, '粮不足失败不能扣粮');

  // 正式执行并验证总户数守恒 & 重复点击不重迁
  sim.resources.grain = 100;
  const sumBefore = sim.totalHouseholds() + a.households + b.households;
  const exec = sim.executeBatchTransferToMain({
    popKind: 'free',
    items: [
      { settlementId: a.id, selected: true },
      { settlementId: b.id, selected: true },
      { settlementId: c.id, selected: true },
    ],
  });
  assert.strictEqual(exec.ok, true);
  assert.strictEqual(exec.totalTransferred, 12);
  assert.strictEqual(sim.totalHouseholds(), 300);
  assert.strictEqual(sim.resources.grain, 80);
  assert.strictEqual(sim.totalHouseholds() + a.households + b.households, sumBefore, '迁入与迁出户数合计必须严格一致');

  const execDup = sim.executeBatchTransferToMain({
    popKind: 'free',
    items: [
      { settlementId: a.id, selected: true },
      { settlementId: b.id, selected: true },
    ],
  });
  assert.strictEqual(execDup.ok, false, '重复提交应被拦截');
  assert.strictEqual(sim.resources.grain, 80, '重复提交不能多扣粮');

  console.log('PASS Test 3');
}

function test4_ClearAndAbandonVassal() {
  console.log('--- Test 4: 迁清并撤邑、户类保留、无战利品/流民、子属邑独立与重建 ---');
  const { sim, actorsMgr, eventEngine } = loadEnv();
  const main = foundNormalGame(sim);
  main.tier = 3; // popCap = 300, seasonal transferCap = 8
  sim.households = { core: 50, inlaw: 5, external: 5, serf: 4 }; // total = 64
  sim.resources.grain = 200;
  sim.resources.wealth = 100;
  sim.resources.salt = 50;
  sim.reconcileHouseholdsAndLabor();

  const neutralVillages = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village');
  const smallV = setupForeignVassal(sim, neutralVillages[0].id, 6);
  smallV.branchPop = { core: 0, inlaw: 0, external: 4, serf: 2 };
  smallV.stock = { grain: 500, wealth: 300, salt: 80, wood: 100, copper: 20 };

  const childV = neutralVillages[1];
  childV.owner = 'player';
  childV.affiliation = 'player';
  childV.subType = 'vassal';
  childV.isVassal = true;
  childV.suzerainSettlementId = smallV.id;
  childV.suzerainEntityUid = smallV.entityUid;

  // 大邑超过本季额度应拦截
  const bigV = setupForeignVassal(sim, neutralVillages[2].id, 20);
  const bigPrev = sim.previewClearAndAbandonVassal(bigV.id, actorsMgr);
  assert.strictEqual(bigPrev.ok, false);
  assert(bigPrev.msg.includes('超出本季迁户上限'), `大邑应提示先分季迁户: ${bigPrev.msg}`);

  // 6 户附庸执行迁清并撤邑
  const presBefore = sim.prestige;
  const wealthBefore = sim.resources.wealth;
  const saltBefore = sim.resources.salt;
  const refugeesBefore = (sim.pendingNpcRefugeeSpawns || []).length;
  const caPrev = sim.previewClearAndAbandonVassal(smallV.id, actorsMgr);
  assert.strictEqual(caPrev.ok, true);
  assert.strictEqual(caPrev.freeCount, 4);
  assert.strictEqual(caPrev.serfCount, 2);
  assert.strictEqual(caPrev.children.length, 1);

  const caRes = sim.clearAndAbandonVassal(smallV.id, actorsMgr);
  assert.strictEqual(caRes.ok, true, `迁清撤邑应成功: ${caRes.msg}`);
  assert.strictEqual(sim.households.external, 9, '4 户自由户应保留原户类并入');
  assert.strictEqual(sim.households.serf, 6, '2 户隶农应保留原户类并入');
  assert.strictEqual(sim.resources.grain, 190, '仅扣 10 路粮');
  assert.strictEqual(sim.resources.wealth, wealthBefore, '不获旧邑库存/战利品财货');
  assert.strictEqual(sim.resources.salt, saltBefore, '不获旧邑库存食盐');
  assert.strictEqual(sim.prestige, presBefore, '不获额外威望');
  assert.strictEqual((sim.pendingNpcRefugeeSpawns || []).length, refugeesBefore, '不产生逃民');
  assert.strictEqual(smallV.is_reserved_slot, true, '旧邑应转为废弃旧址');
  assert.strictEqual(smallV.households, 0, '旧邑户数应归零');
  assert.strictEqual(sim.provById.get(smallV.anchor_id).owner, 'unclaimed', '旧址地块应释放为无主');
  assert.strictEqual(childV.suzerainSettlementId, null, '撤邑后子属邑应恢复自主');
  assert.strictEqual(childV.owner, 'neutral', '撤邑后子属邑归属应为独立中立');

  // 重复提交拦截
  const caDup = sim.clearAndAbandonVassal(smallV.id, actorsMgr);
  assert.strictEqual(caDup.ok, false);
  assert.strictEqual(sim.resources.grain, 190);

  // 旧址可重新开拓
  const rebuilt = sim.foundSettlement(smallV.anchor_id, 'neutral', '重建新村', 6, { customHouseholds: 10 });
  assert(rebuilt && !rebuilt.is_reserved_slot && rebuilt.households === 10, '废弃旧址应可重新开拓');

  // 历史城镇（如 town_geng）迁清撤邑与重建后纪年条件无报错
  const geng = setupForeignVassal(sim, 'town_geng', 6);
  const caGeng = sim.clearAndAbandonVassal(geng.id, actorsMgr);
  assert.strictEqual(caGeng.ok, true, '历史城镇满足条件后也可迁清撤邑');
  assert.strictEqual(geng.is_reserved_slot, true);
  // 验证事件引擎评估纪年节点不会因废弃而抛错
  assert.doesNotThrow(() => {
    for (const node of (eventEngine.chronicleNodes || [])) {
      eventEngine._evaluateChronicleCondition?.(node);
    }
  });

  console.log('PASS Test 4');
}

function test5_MilitaryBusyVassalCannotBeReleasedOrCleared() {
  console.log('--- Test 5: 附庸驻地交战及宣战后、接战前均禁止解约与撤邑 ---');
  const { sim, actorsMgr, warLedger } = loadEnv();
  const main = foundNormalGame(sim);
  main.tier = 3;
  sim.resources.grain = 200;
  const villages = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village');
  const site = setupForeignVassal(sim, villages[0].id, 6);
  const child = setupForeignVassal(sim, villages[1].id, 8);
  child.suzerainSettlementId = site.id;
  child.suzerainEntityUid = site.entityUid;
  child.tributeToPlayer = false;
  const enemySeat = sim.settlementById.get('town_quwo');

  function assertAvailable() {
    assert.strictEqual(sim.previewReleaseForeignVassal(site.id).ok, true, '军务结束后应能解约');
    assert.strictEqual(sim.previewClearAndAbandonVassal(site.id).ok, true, '军务结束后应能迁清撤邑');
  }

  function assertBlocked(reason) {
    const householdsBefore = sim.totalHouseholds();
    const grainBefore = sim.resources.grain;
    const vassalsBefore = sim.getExternalVassals().length;
    const release = sim.releaseForeignVassalPeacefully(site.id);
    assert.strictEqual(release.ok, false, `当前军务应阻止解约：${reason}`);
    assert(release.busyReasons.some((msg) => msg.includes(reason)), release.msg);
    const clear = sim.clearAndAbandonVassal(site.id);
    assert.strictEqual(clear.ok, false, `当前军务应阻止迁清撤邑：${reason}`);
    assert(clear.reasons.some((msg) => msg.includes(reason)), clear.msg);
    assert.strictEqual(site.owner, 'player');
    assert.strictEqual(site.households, 6);
    assert.strictEqual(site.is_reserved_slot, false);
    assert.strictEqual(sim.getSubjectSuzerain(child), site);
    assert.strictEqual(sim.totalHouseholds(), householdsBefore);
    assert.strictEqual(sim.resources.grain, grainBefore);
    assert.strictEqual(sim.getExternalVassals().length, vassalsBefore);
  }

  assertAvailable();
  for (const defending of [site, child]) {
    const fields = { provId: defending.anchor_id, hp: 20, maxHp: 20, morale: 80, maxMorale: 100, unitKey: 'unit_militia_wood' };
    const player = { ...fields, id: 'main_army_' + defending.id, name: '主邑军',
      faction: 'player', role: 'player_army', sourceSettlementId: 'player_main' };
    const enemy = { ...fields, id: 'quwo_army_' + defending.id, name: '曲沃军',
      faction: 'quwo', role: 'patrol', sourceSettlementId: enemySeat.id };
    actorsMgr.actors.push(player, enemy);
    assert(actorsMgr._startCombat(player, enemy), '使用主邑军触发驻地战斗，附庸没有出动协军');
    const combat = actorsMgr.getCombatAtProv(defending.anchor_id);
    assert(combat && !combat.targetSettlement, '驻地野战可能没有围攻目标对象');
    assertBlocked('驻地');
    assert.strictEqual(actorsMgr.getCombatAtProv(defending.anchor_id), combat, '被拦截后战局仍可正常继续');
    assert(actorsMgr.retreatFromCombat(combat.id, { bypassLock: true }).ok);
    assertAvailable();
  }

  const war = warLedger.open(enemySeat, main);
  assertAvailable(); // 对主邑宣战未将该附庸列为目标
  warLedger.open(enemySeat, site);
  assert.strictEqual(war.status, 'active');
  assertBlocked('进行中战事');
  assert.strictEqual(warLedger.negotiate(war.id, true).accepted, true);
  assertAvailable();
  console.log('PASS Test 5');
}

test1_SaltGuidanceAndRolls();
test2_PeacefulVassalReleaseAndCooldowns();
test3_BatchTransferToMain();
test4_ClearAndAbandonVassal();
test5_MilitaryBusyVassalCannotBeReleasedOrCleared();
console.log('ALL 5 SALT/VASSAL EXPANSION TESTS PASSED!');
