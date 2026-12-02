'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, 'mvp_web');

let _cachedCtx = null;
function loadEnv(seedStart = 2026) {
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
  return { ctx, sim, actors, ledger, events, rng };
}

function foundPlayerMain(sim, tier = 1) {
  const tile = sim.findBestFoundingCandidate();
  assert.ok(tile, '应找到合法玩家立社格');
  const main = sim.foundSettlement(tile, 'player', '试邑', 15, { main: true });
  assert.ok(main);
  main.tier = tier;
  return main;
}

// ============================================================================
// Test 1: 独立诸侯主动扩张（归附接受、拒绝转战、粮/未稳暂缓、上限 1 场、援盟、庇护争夺、玩家 T1-T2/T3）
// ============================================================================
function test1_IndependentPolitiesExpansion() {
  console.log('--- Test 1: 独立诸侯目标评估、交涉/转战、暂缓、上限、援盟与玩家分阶 ---');
  const { sim, actors, ledger } = loadEnv(7101);
  sim.initCampaign('farm', 'easy', { spectator: true });
  sim.totalDays = 1600;
  sim.seasonCount = 18;

  // 1a. 目标接受归附/庇护（非曲沃普通诸侯 state_guo 对邻近无主小村）
  const guo = sim.settlementById.get('town_guo');
  assert.ok(guo && guo.owner === 'state_guo');
  const nearNeutral = sim.evaluateExpansionTargetsForPolity('state_guo')
    .find((c) => c.target.owner === 'neutral' && !c.target.protectorId && (c.target.tier || 1) <= 2);
  assert.ok(nearNeutral, '西虢邻近应存在无主小村');
  const willAccept = sim.estimateTargetSubmissionWillingness('state_guo', nearNeutral.target);
  assert.equal(willAccept.expectedAccept, true, `强邻对弱小无主村应预计接受归附/庇护: score=${willAccept.score}`);
  const rAccept = sim.stepIndependentPolitiesExpansionSeason({ onlyPolity: 'state_guo', forceTargetId: nearNeutral.targetId, skipAlliances: true });
  assert.ok(rAccept.some((r) => r.action === 'diplo_vassalized' || r.action === 'diplo_protected'), `应优先交涉成功: ${JSON.stringify(rAccept)}`);
  assert.ok(nearNeutral.target.owner === 'state_guo' || nearNeutral.target.protectorId === guo.id);

  // 1b. 兵粮不足时暂缓开战
  const huo = sim.settlementById.get('town_huo');
  const huoCands = sim.evaluateExpansionTargetsForPolity('state_huo');
  const huoTarget = huoCands.find((c) => c.target.owner !== 'state_huo' && (c.target.tier || 1) >= 2);
  assert.ok(huo && huoTarget, '霍邑周边应有扩张目标');
  const huoStock = sim.ensureSettlementStock(huo);
  huoStock.grain = 10; // 军粮严重不足
  const chkLowGrain = sim.checkExpansionWarReadiness('state_huo', huo, huoTarget.target);
  assert.equal(chkLowGrain.ok, false, '存粮不足必须暂缓开战');
  assert.equal(chkLowGrain.code, 'insufficient_grain');

  // 1c. 新占城邑未稳时暂缓开战
  huoStock.grain = 2500;
  sim.recordPolityConquest('state_huo', huo.id);
  const chkUnsettled = sim.checkExpansionWarReadiness('state_huo', huo, huoTarget.target);
  assert.equal(chkUnsettled.ok, false, '新占城邑尚未安定必须暂缓开战');
  assert.equal(chkUnsettled.code, 'unsettled_conquest');

  // 1d. 拒绝后转入战争 + 同盟履约驰援 + 主动战事上限（每政权限 1 场）
  sim.aiExpansionState.recentConquests.state_huo = [];
  const yu = sim.settlementById.get('town_yu');
  const geng = sim.settlementById.get('town_geng');
  const wei = sim.settlementById.get('town_wei');
  // 让耿邑与解邑结盟，由邻近的魏邑对耿邑施压被拒后转入扩张战争
  sim.formPolityAlliance('state_geng', 'jieyi', { commonThreat: 'state_wei' });
  const jieyiSeat = sim.settlementById.get('cap_jieyi');
  sim.ensureSettlementStock(jieyiSeat).grain = 2500;
  sim.ensureSettlementStock(wei).grain = 3000;
  wei.households = 1200; // 确保魏邑兵力充足可攻耿
  const rPres = sim.stepIndependentPolitiesExpansionSeason({ onlyPolity: 'state_wei', forceTargetId: geng.id, maxHops: 26, forceRefuse: true, skipAlliances: true });
  assert.equal(rPres[0].action, 'pressured', '首次被拒应先记入拒绝并施压');
  const rWar = sim.stepIndependentPolitiesExpansionSeason({ onlyPolity: 'state_wei', forceTargetId: geng.id, maxHops: 26, forceRefuse: true, forceWar: true, skipAlliances: true });
  assert.equal(rWar[0].action, 'war_declared', `被拒后再评估应转入正式扩张战争: ${JSON.stringify(rWar)}`);
  const expWar = ledger.find(rWar[0].warId);
  assert.ok(expWar && expWar.warKind === 'expansion' && expWar.attacker === 'state_wei');
  assert.equal(ledger.hasActiveOffensiveExpansionWar('state_wei'), true);
  // 盟友解邑应被邀约且履约出兵
  const allyInvite = expWar.allianceInvites.find((inv) => inv.ally === 'jieyi');
  assert.ok(allyInvite && allyInvite.status === 'accepted' && allyInvite.dispatchedHp > 0, `盟友解邑应履约出兵驰援: ${JSON.stringify(expWar.allianceInvites)}`);
  // 上限校验：魏邑已有 1 场主动扩张战时，不得再开第 2 场
  const chkCap = sim.checkExpansionWarReadiness('state_wei', wei, yu);
  assert.equal(chkCap.ok, false);
  assert.equal(chkCap.code, 'active_war_cap');

  // 1e. 争夺庇护战：胜方要求对手解除对目标的庇护
  const contestedVillage = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && (s.tier || 1) <= 2 && s.id !== nearNeutral.targetId);
  assert.ok(contestedVillage);
  contestedVillage.subType = 'nominal';
  contestedVillage.protectorId = yu.id;
  contestedVillage.affiliation = 'state_yu';
  sim.ensureSettlementStock(guo).grain = 3000;
  const protWar = ledger.declareExpansionWar({
    attacker: 'state_guo',
    originId: guo.id,
    objectiveIds: [contestedVillage.id],
    claimType: 'release_protection',
    contestedSubjectId: contestedVillage.id,
    defenderOverride: 'state_yu',
    summonAllies: false,
    dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 60, minMen: 20 }),
  });
  assert.ok(protWar && protWar.claimType === 'release_protection');
  // 模拟占领并正式议和
  protWar.targets[0].state = 'occupied';
  ledger._endHistorical(protWar, '争夺庇护胜出，议和解除旧庇护。');
  assert.equal(protWar.status, 'closed');
  assert.equal(protWar.targets[0].releasedProtection, true);
  assert.equal(contestedVillage.protectorId, guo.id, '胜方应令虞邑解除庇护并接管名义庇护');

  // 1f. 玩家 T1-T2 无明确冲突 vs 有明确冲突 vs T3+ 常规评估
  const envP = loadEnv(7102);
  const pMain = foundPlayerMain(envP.sim, 2);
  envP.sim.totalDays = 1600;
  envP.sim.seasonCount = 18;
  // 找一个离玩家最近的独立诸侯（强制放入其可达范围）
  const nearPolitySeat = envP.sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'jieyi')
    || envP.sim.settlements.find((s) => !s.is_reserved_slot && (s.tier || 1) >= 4 && s.owner !== 'player' && s.owner !== 'state_zhou');
  const nearPolity = envP.sim.getPolityKeyForSettlement(nearPolitySeat);
  envP.sim.ensureSettlementStock(nearPolitySeat).grain = 3000;
  // 让玩家处于邻近可达处
  const origP = envP.sim.provById.get(nearPolitySeat.anchor_id);
  const adjDry = [...envP.sim.bfsGraphDist([origP.id], true, 6).keys()].find((id) => id !== origP.id && envP.sim.provById.get(id).passable);
  pMain.anchor_id = adjDry;
  pMain.tiles = [adjDry];
  envP.sim.provById.get(adjDry).settlement_id = pMain.id;
  envP.sim.provById.get(adjDry).owner = 'player';
  // T2 无明确冲突：AI 只交涉/施压，绝不宣战
  assert.equal(envP.sim.hasExplicitPlayerConflict(nearPolity), false);
  const rT2Quiet = envP.sim.stepIndependentPolitiesExpansionSeason({ onlyPolity: nearPolity, forceTargetId: pMain.id, forceWar: true, skipAlliances: true });
  assert.equal(rT2Quiet[0].action, 'player_t1_t2_diplo_or_pressure', `T2 玩家无冲突时绝不主动开战: ${JSON.stringify(rT2Quiet)}`);
  assert.equal(envP.sim.pendingAiWarDispatches.length, 0);
  // T2 有明确冲突（如挖附庸结怨/交恶）：允许宣战
  nearPolitySeat.poachedVassalGrudge = true;
  assert.equal(envP.sim.hasExplicitPlayerConflict(nearPolity), true);
  const rT2Conflict = envP.sim.stepIndependentPolitiesExpansionSeason({ onlyPolity: nearPolity, forceTargetId: pMain.id, forceWar: true, skipAlliances: true });
  assert.equal(rT2Conflict[0].action, 'war_against_player', `T2 玩家有明确冲突时应可转入宣战: ${JSON.stringify(rT2Conflict)}`);
  // T3 即使无事先冲突也按普通势力评估
  const envP3 = loadEnv(7103);
  const pMain3 = foundPlayerMain(envP3.sim, 3);
  envP3.sim.totalDays = 1600;
  envP3.sim.seasonCount = 18;
  const seat3 = envP3.sim.settlementById.get(nearPolitySeat.id);
  const pol3 = envP3.sim.getPolityKeyForSettlement(seat3);
  envP3.sim.ensureSettlementStock(seat3).grain = 3000;
  pMain3.anchor_id = adjDry;
  pMain3.tiles = [adjDry];
  envP3.sim.provById.get(adjDry).settlement_id = pMain3.id;
  envP3.sim.provById.get(adjDry).owner = 'player';
  assert.equal(envP3.sim.hasExplicitPlayerConflict(pol3), false);
  const rT3 = envP3.sim.stepIndependentPolitiesExpansionSeason({ onlyPolity: pol3, forceTargetId: pMain3.id, forceWar: true, skipAlliances: true });
  assert.equal(rT3[0].action, 'war_against_player', `T3 玩家应按普通势力评估并可被宣战: ${JSON.stringify(rT3)}`);

  // 1g. 观战多季推演：验证非曲沃独立诸侯也能主动发起边邑争夺与战事
  const obs = loadEnv(7109);
  obs.sim.initCampaign('farm', 'easy', { spectator: true });
  // 推进 12 年（48 季）快速检查列国互动
  for (let s = 0; s < 48; s++) {
    obs.sim.totalDays += 90;
    obs.sim.day = 1;
    obs.sim.settleSeason();
    // 跑 25 天行军/交战以便战争结案
    for (let d = 0; d < 25; d++) {
      obs.sim.totalDays += 1;
      obs.actors.stepDay();
    }
  }
  const nonQuwoExpansionWars = obs.ledger.wars.filter((w) => w.warKind === 'expansion' && w.attacker !== 'quwo');
  assert.ok(nonQuwoExpansionWars.length >= 1, `12 年观战中应有非曲沃诸侯主动发起扩张战，当前=${nonQuwoExpansionWars.length}, stats=${JSON.stringify(obs.sim.aiExpansionState.stats)}`);
  console.log(`PASS Test 1 (12y spectator non-Quwo expansion wars=${nonQuwoExpansionWars.length}, attackers=${[...new Set(nonQuwoExpansionWars.map((w) => w.attacker))].join(',')}, diploAccepted=${obs.sim.aiExpansionState.stats.diploAccepted})`);
}

// ============================================================================
// Test 2: 游骑（10%, T5+）与战车（5%, T6+车战科技, 整乘, 车马）及游牧全骑
// ============================================================================
function test2_CavalryAndChariotRecruitment() {
  console.log('--- Test 2: T4/T5/T6 + 车战科技、10%/5% 占比、整乘、拆批/跨邑与游牧全骑 ---');
  const { sim, actors } = loadEnv(8201);
  const main = foundPlayerMain(sim, 4);
  sim.households = { core: 1200, inlaw: 0, external: 0, serf: 0 };
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 5000;
  sim.resources.wood = 2000;
  sim.resources.wealth = 5000;
  sim.playerHorseStock = 40;

  // 先征召 200 名步兵作为在编基础兵力
  const inf = actors.mobilizeMilitia(main.anchor_id, 200, false, { sourceSettlementId: 'player_main' });
  assert.ok(inf && inf.hp === 200);

  // T4 阶段：游骑与战车均未解锁
  const qCavT4 = actors.getCavalryRecruitment(main.id, 5);
  assert.equal(qCavT4.ok, false);
  assert.equal(qCavT4.reasonCode, 'tier_locked');
  const qCharT4 = actors.getChariotRecruitment(main.id, 1);
  assert.equal(qCharT4.ok, false);
  assert.equal(qCharT4.reasonCode, 'locked');

  // T5 阶段：解锁游骑（<=10%），战车仍锁
  main.tier = 5;
  const qCharT5 = actors.getChariotRecruitment(main.id, 1);
  assert.equal(qCharT5.ok, false);
  assert.equal(qCharT5.reasonCode, 'locked');
  // T=200 时，10% 上限可征 maxAdd = 22 人（22 / 222 = 9.91% <= 10%，23 / 223 = 10.31% > 10%）
  const qCavTooMany = actors.getCavalryRecruitment(main.id, 23);
  assert.equal(qCavTooMany.ok, false);
  assert.equal(qCavTooMany.reasonCode, 'ratio_cap');
  assert.equal(qCavTooMany.maxByRatio, 22);
  // 拆批复征：先征 10 人，再征 12 人，第 3 批征 1 人应拦截
  const c1 = actors.recruitCavalry(main.id, 10);
  assert.equal(c1.ok, true);
  assert.equal(c1.army.unitKey, 'unit_nomad');
  const c2 = actors.recruitCavalry(main.id, 12);
  assert.equal(c2.ok, true);
  const c3 = actors.recruitCavalry(main.id, 1);
  assert.equal(c3.ok, false);
  assert.equal(c3.reasonCode, 'ratio_cap');
  // 跨邑征召（给一个 T5 直属附庸）：与主邑共用同一势力占比口径，应同样拦截
  const vSeat = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind === 'village');
  vSeat.owner = 'player';
  vSeat.subType = 'vassal';
  vSeat.isVassal = true;
  vSeat.tributeToPlayer = true;
  vSeat.tier = 5;
  vSeat.households = 600;
  const cCross = actors.recruitCavalry(vSeat.id, 1);
  assert.equal(cCross.ok, false, '跨邑征召必须共用势力占比上限');
  assert.equal(cCross.reasonCode, 'ratio_cap');

  // T6 无 tech_build_4：游骑仍可征（再加 100 步兵 -> 允许继续征游骑），但战车未解锁
  main.tier = 6;
  const inf2 = actors.mobilizeMilitia(main.anchor_id, 100, false, { sourceSettlementId: 'player_main' });
  assert.ok(inf2);
  const cAtT6 = actors.recruitCavalry(main.id, 5);
  assert.equal(cAtT6.ok, true, '达到 T6 后仍应可继续征召游骑');
  const qCharNoTech = actors.getChariotRecruitment(main.id, 1);
  assert.equal(qCharNoTech.ok, false);
  assert.ok(qCharNoTech.msg.includes('车战礼制与夯土城防'));

  // 解锁 tech_build_4「车战礼制与夯土城防」
  sim.tech.unlocked.push('tech_build_4');
  // 整乘校验：非 10 的倍数拦截
  const qNotWhole = actors.getChariotRecruitment(main.id, 1, { rawMen: 15 });
  assert.equal(qNotWhole.ok, false);
  assert.equal(qNotWhole.reasonCode, 'whole_chariot_only');

  // 车马不足拦截
  sim.playerHorseStock = 3;
  const qNoHorse = actors.getChariotRecruitment(main.id, 1);
  assert.equal(qNoHorse.ok, false);
  assert.equal(qNoHorse.reasonCode, 'insufficient_horses');

  // 充足车马：当前总兵力 300 步 + 27 游骑 = 327 -> 5% 战车上限 floor(327/19) = 17 人 -> 整乘 1 乘（10 人）
  sim.playerHorseStock = 40;
  const qCh2 = actors.getChariotRecruitment(main.id, 2);
  assert.equal(qCh2.ok, false);
  assert.equal(qCh2.reasonCode, 'ratio_cap');
  assert.equal(qCh2.maxByRatioChariots, 1);
  const ch1 = actors.recruitChariots(main.id, 1);
  assert.equal(ch1.ok, true, `应成功征发 1 乘战车: ${ch1.msg}`);
  assert.equal(ch1.army.unitKey, 'unit_chariot_town');
  assert.equal(ch1.army.chariot, true);
  assert.equal(ch1.army.hp, 10);
  assert.equal(sim.playerHorseStock, 36, '1 乘应消耗 4 匹战马');
  // 战车与游骑独立计算上限：已有 1 乘战车不阻止再征游骑（总兵力增至 337 -> 允许再征游骑）
  const cAfterCh = actors.recruitCavalry(main.id, 5);
  assert.equal(cAfterCh.ok, true, '游骑与战车分别计算上限');

  // 北方游牧出兵全骑编制（不受 10% 上限限制）
  const camp = sim.nomadCamps[0];
  const nomadUnit = actors.spawnNomadRaider({ campId: camp.id, campName: camp.name, anchorId: camp.anchor_id, men: 24, targetId: main.id });
  assert.ok(nomadUnit && nomadUnit.unitKey === 'unit_nomad' && nomadUnit.hp === 24, '北方游牧战斗部队应为全骑编制');

  // 历史预置战车阵容沿用（如 ai_jieyi_chariot）
  const presetChariot = actors.actors.find((a) => a.id === 'ai_jieyi_chariot' || (a.faction === 'jieyi' && a.unitKey === 'unit_chariot_town'));
  assert.ok(presetChariot, '历史预置解邑战车应沿用原定配置');

  // 存档读档验证车马存量
  const snap = sim.exportState();
  const { sim: simReload } = loadEnv(8202);
  assert.equal(simReload.importState(snap), true);
  assert.equal(simReload.playerHorseStock, 36);

  console.log('PASS Test 2');
}

// ============================================================================
// Test 3: 行军速度与 ETA 一致性（官道、平地、复杂地形、险隘/无桥禁入、混编最慢）
// ============================================================================
function test3_MarchingSpeedAndEta() {
  console.log('--- Test 3: 游骑/战车/步兵/混编行军速度、地形限制与预计/实走耗时一致 ---');
  const { sim, actors } = loadEnv(9301);
  const main = foundPlayerMain(sim, 6);

  function findSegment(predicate, minLen = 5) {
    const tiles = [...sim.provById.values()].filter((p) => p.passable && !p.isFloodedNow && predicate(p));
    for (const start of tiles) {
      const visited = new Set([start.id]);
      const seg = [start.id];
      let cur = start;
      while (seg.length < minLen + 1) {
        const nb = (cur.neighbors || []).find((e) => {
          if (e.crossing === 'river' || visited.has(e.id)) return false;
          const np = sim.provById.get(e.id);
          return np && np.passable && !np.isFloodedNow && predicate(np);
        });
        if (!nb) break;
        visited.add(nb.id);
        seg.push(nb.id);
        cur = sim.provById.get(nb.id);
      }
      if (seg.length >= minLen + 1) return seg;
    }
    return null;
  }

  function simulateMarch(seg, unitSpec) {
    const a = {
      id: `march_${unitSpec.label}`,
      name: unitSpec.label,
      faction: 'player',
      role: 'player_army',
      sourceSettlementId: 'player_main',
      unitKey: unitSpec.unitKey,
      mixedUnitKeys: unitSpec.mixedUnitKeys || null,
      chariot: Boolean(unitSpec.chariot),
      provId: seg[0],
      hp: 20,
      maxHp: 20,
      morale: 70,
      maxMorale: 70,
      path: seg.slice(1),
      stepProgress: 0,
    };
    const eta = actors._estimateActorEtaDays(a);
    let actualDays = 0;
    while (a.path.length > 0 && actualDays < 200) {
      actualDays++;
      const curP = sim.provById.get(a.provId);
      const step = actors._getActorDailyStep(a, curP);
      a.stepProgress += step;
      if (a.stepProgress >= 1.0) {
        a.stepProgress -= 1.0;
        a.provId = a.path.shift();
      }
    }
    assert.equal(a.provId, seg[seg.length - 1], `${unitSpec.label} 应走完路段`);
    assert.equal(eta, actualDays, `${unitSpec.label} 预计耗时(${eta})必须与实走耗时(${actualDays})严格一致`);
    return { eta, actualDays };
  }

  // 3a. 官道路段：游骑(1.35x) <= 战车(1.30x) < 步兵(1.00x) == 混编(游骑+步兵 / 战车+步兵)
  const roadSeg = findSegment((p) => p.is_official_road && p.combat_terrain_key === 'terr_plains', 8)
    || findSegment((p) => p.is_official_road, 8);
  assert.ok(roadSeg, '应找到官道路段');
  const rCav = simulateMarch(roadSeg, { label: 'road_cav', unitKey: 'unit_nomad' });
  const rCha = simulateMarch(roadSeg, { label: 'road_cha', unitKey: 'unit_chariot_town', chariot: true });
  const rInf = simulateMarch(roadSeg, { label: 'road_inf', unitKey: 'unit_inf_bronze' });
  const rMix = simulateMarch(roadSeg, { label: 'road_mix', unitKey: 'unit_nomad', mixedUnitKeys: ['unit_inf_bronze'] });
  assert.ok(rCav.actualDays <= rCha.actualDays && rCha.actualDays < rInf.actualDays,
    `官道耗时应满足 游骑(${rCav.actualDays}) <= 战车(${rCha.actualDays}) < 步兵(${rInf.actualDays})`);
  assert.equal(rMix.actualDays, rInf.actualDays, '官道混编(游骑+步兵)应按最慢步兵耗时执行');

  // 3b. 开阔平地（非官道）：游骑(1.35x) < 战车(1.25x) < 步兵(1.00x) == 混编
  const plainSeg = findSegment((p) => !p.is_official_road && p.combat_terrain_key === 'terr_plains', 8);
  assert.ok(plainSeg, '应找到开阔平地路段');
  const pCav = simulateMarch(plainSeg, { label: 'plain_cav', unitKey: 'unit_nomad' });
  const pCha = simulateMarch(plainSeg, { label: 'plain_cha', unitKey: 'unit_chariot_town', chariot: true });
  const pInf = simulateMarch(plainSeg, { label: 'plain_inf', unitKey: 'unit_inf_bronze' });
  const pMix = simulateMarch(plainSeg, { label: 'plain_mix', unitKey: 'unit_chariot_town', chariot: true, mixedUnitKeys: ['unit_inf_bronze'] });
  assert.ok(pCav.actualDays < pCha.actualDays && pCha.actualDays < pInf.actualDays,
    `开阔平地耗时应满足 游骑(${pCav.actualDays}) < 战车(${pCha.actualDays}) < 步兵(${pInf.actualDays})`);
  assert.equal(pMix.actualDays, pInf.actualDays, '开阔平地混编(战车+步兵)应按最慢步兵耗时执行');

  // 3c. 复杂地形（丘陵/密林，非官道）：游骑最快，步兵次之，战车降速最慢；混编(战车+步兵)按最慢的战车降速！
  const roughSeg = findSegment((p) => !p.is_official_road && p.combat_terrain_key === 'terr_hills_forest', 6);
  assert.ok(roughSeg, '应找到丘陵密林复杂地形路段');
  const hCav = simulateMarch(roughSeg, { label: 'rough_cav', unitKey: 'unit_nomad' });
  const hInf = simulateMarch(roughSeg, { label: 'rough_inf', unitKey: 'unit_inf_bronze' });
  const hCha = simulateMarch(roughSeg, { label: 'rough_cha', unitKey: 'unit_chariot_town', chariot: true });
  const hMix = simulateMarch(roughSeg, { label: 'rough_mix', unitKey: 'unit_inf_bronze', mixedUnitKeys: ['unit_chariot_town'], chariot: true });
  assert.ok(hCav.actualDays < hInf.actualDays && hInf.actualDays < hCha.actualDays,
    `复杂地形耗时应满足 游骑(${hCav.actualDays}) < 步兵(${hInf.actualDays}) < 战车(${hCha.actualDays})`);
  assert.equal(hMix.actualDays, hCha.actualDays, '复杂地形混编(步兵+战车)应按最慢的战车耗时执行');

  // 3d. 深山险隘（无官道）战车不可通行、步兵可通行；无桥大河两岸不可直接跨越
  const mountainTile = [...sim.provById.values()].find((p) => p.passable && p.chariot_forbidden && !p.is_official_road && (p.neighbors || []).some((e) => {
    const np = sim.provById.get(e.id);
    return e.crossing !== 'river' && np && np.passable && !np.chariot_forbidden;
  }));
  assert.ok(mountainTile, '应找到无官道深山险隘格');
  const adjPlain = mountainTile.neighbors.find((e) => {
    const np = sim.provById.get(e.id);
    return e.crossing !== 'river' && np && np.passable && !np.chariot_forbidden;
  });
  const footToMtn = actors.findPathAStar(adjPlain.id, mountainTile.id, false);
  const charToMtn = actors.findPathAStar(adjPlain.id, mountainTile.id, true);
  assert.ok(footToMtn.length > 0, '步兵可入深山险隘');
  assert.equal(charToMtn.length, 0, '战车不可入无官道深山险隘');

  // 无桥大河测试
  let riverA = null;
  let riverB = null;
  for (const p of sim.provById.values()) {
    if (!p.passable) continue;
    const re = (p.neighbors || []).find((e) => e.crossing === 'river' && !sim.hasBridgeBetween(p.id, e.id));
    if (re) {
      riverA = p;
      riverB = sim.provById.get(re.id);
      break;
    }
  }
  assert.ok(riverA && riverB, '应找到无桥大河相邻两岸');
  const directRiverPath = actors.findPathAStar(riverA.id, riverB.id, true, { allowedSet: new Set([riverA.id, riverB.id]) });
  assert.equal(directRiverPath.length, 0, '战车不可直接无桥渡大河');

  console.log('PASS Test 3', {
    road: { cav: rCav.actualDays, cha: rCha.actualDays, inf: rInf.actualDays, mix: rMix.actualDays },
    plain: { cav: pCav.actualDays, cha: pCha.actualDays, inf: pInf.actualDays, mix: pMix.actualDays },
    rough: { cav: hCav.actualDays, inf: hInf.actualDays, cha: hCha.actualDays, mix: hMix.actualDays },
  });
}

test1_IndependentPolitiesExpansion();
test2_CavalryAndChariotRecruitment();
test3_MarchingSpeedAndEta();
console.log('ALL SEC 7-9 EXPANSION, CAVALRY/CHARIOT & MARCHING TESTS PASSED!');
