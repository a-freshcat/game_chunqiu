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

function makeEnv(seedStart = 101, opts = {}) {
  let seed = seedStart;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy', opts);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  return { sim, actors, events, ledger };
}

// ============================================================================
// 阶段 1：国都择优、部队直连、斥候剔除、天子排除、首任门槛(2000/50000/实兵300)
// ============================================================================
{
  const { sim, actors } = makeEnv(101);
  assert.equal(sim._actorsMgr, actors, 'ActorsManager 应直连到 sim._actorsMgr');

  // 1a. 曲沃同时占领 T6 翼城与 T4 魏邑，国都必须选 T6 翼城而非 T4 魏邑
  const yi = sim.settlementById.get('cap_yi');
  const wei = sim.settlementById.get('town_wei');
  const quwo = sim.settlementById.get('town_quwo');
  yi.owner = 'quwo';
  wei.owner = 'quwo';
  wei.protectorId = null;
  wei.suzerainSettlementId = null;
  const r1 = sim.evaluateHegemonRankings();
  assert.equal(r1.polities.get('quwo').capital.id, 'cap_yi', '曲沃兼并魏邑后国都应保持 T6 翼城');

  // 1b. 天子分数压倒诸侯时，仍不得参与称霸
  const luoyi = sim.settlementById.get('cap_luoyi');
  sim.ensureSettlementStock(luoyi).wealth = 999999;
  assert.equal(r1.polities.has('state_zhou'), false, '天子(state_zhou)始终不进入称霸候选');

  // 1c. 斥候/商队/临时守军不计入有效在场实兵，且战阵按实时余兵计分
  const scoutActor = { id: 'test_scout', faction: 'quwo', role: 'recon', hp: 500 };
  const combatActor = { id: 'test_combat_u', faction: 'quwo', role: 'patrol', hp: 400, deployedInCombatId: 'c_1' };
  actors.actors.push(scoutActor, combatActor);
  actors.combats.push({ id: 'c_1', playerUnits: [], enemyUnits: [{ id: 'test_combat_u', liveHp: 120 }] });
  const fieldMap = sim._computeEffectiveFieldTroopsByPolity();
  actors.actors = actors.actors.filter((a) => a.id !== 'test_scout' && a.id !== 'test_combat_u');
  actors.combats = [];
  const baseMap = sim._computeEffectiveFieldTroopsByPolity();
  assert.equal(fieldMap.get('quwo') - baseMap.get('quwo'), 120, '斥候应剔除且战阵部队按 liveHp=120 计分');

  // 1d. 首任最低线校验（军力2000 / 财用50000 / 实兵300）
  sim.ensureSettlementStock(quwo).wealth = 49000;
  sim.ensureSettlementStock(yi).wealth = 0;
  // 清空其他城财用避免叠加
  for (const s of sim.settlements) {
    if (s.owner === 'quwo' && s.id !== 'town_quwo') {
      const st = sim.ensureSettlementStock(s);
      st.grain = 0; st.wealth = 0; st.salt = 0; st.wood = 0; st.copper = 0;
    }
  }
  const stQ = sim.ensureSettlementStock(quwo);
  stQ.grain = 0; stQ.salt = 0; stQ.wood = 0; stQ.copper = 0; stQ.wealth = 100; // score < 50000
  assert.equal(sim.computeHegemonStatus(null, { allowCrown: true }), null, '财用不足 50,000 时首任应空缺');

  // 给足财用与军力，但先不给够实兵 300 -> 仍空缺
  stQ.wealth = 200000;
  for (const a of actors.actors) { if (a.faction === 'quwo') a.hp = 10; }
  quwo.households = 9500;
  yi.households = 6000;
  assert.equal(sim.computeHegemonStatus(null, { allowCrown: true }), null, '首任在场实兵不足 300 时应空缺');

  // 补足实兵至 350 -> 军力>=2000、财用>=50000、实兵>=300、T6翼城国都 -> 首任加冕！
  actors.actors.push({ id: 'quwo_standing_350', faction: 'quwo', role: 'patrol', hp: 350 });
  const crowned = sim.computeHegemonStatus(null, { allowCrown: true });
  assert.ok(crowned && crowned.polityKey === 'quwo' && crowned.capitalId === 'cap_yi', '达标后曲沃应加冕首任霸主');
  assert.equal(sim.hegemonState.everCrowned, true);
}

// ============================================================================
// 阶段 2：争霸宣称免罚、在位保留、正式战败换届/霸位重开、灭国重开、读档不重复授号
// ============================================================================
{
  const { sim, actors, ledger } = makeEnv(202);
  const cand = sim.findBestFoundingCandidate();
  const ps = sim.foundSettlement(cand, 'player');
  ps.tier = 6;
  sim.playerState.founded = true;
  sim.playerState.stateName = '晋阳';
  sim.households.core = 12000;
  sim.resources.wealth = 300000;

  // 先令曲沃为在位霸主（持有 T6 翼城）
  const yi = sim.settlementById.get('cap_yi');
  const quwo = sim.settlementById.get('town_quwo');
  yi.owner = 'quwo';
  sim.hegemonState.everCrowned = true;
  sim.hegemonState.incumbent = { polityKey: 'quwo', capitalId: 'cap_yi', name: '翼城', stateName: '翼城', militaryPower: 2200, resourceScore: 60000 };
  sim.hegemonStatus = { ...sim.hegemonState.incumbent };

  // 玩家堆出军财双第一 -> 取得对曲沃的「争霸宣称」，且曲沃即使排名下滑仍保留霸号
  actors.actors.push({ id: 'ply_heg_army', faction: 'player', role: 'player_army', provId: ps.anchor_id, hp: 1500 });
  const stillQuwo = sim.computeHegemonStatus(null, { allowCrown: true });
  assert.equal(stillQuwo.polityKey, 'quwo', '旧霸主军财下滑时仍保留霸号');
  assert.equal(sim.hasHegemonWarClaim('player', 'quwo'), true, '玩家军财双第一应取得对霸主的争霸宣称');

  // 唯一 T6 国都降阶至 T5 -> 仍保留霸号，但城邑按真实等阶 T5 显示
  yi.tier = 5;
  assert.equal(sim.getHegemonStatus().polityKey, 'quwo', '唯一T6国都降阶时霸主仍保留霸号');
  assert.equal(sim.getEffectiveDisplayTier(yi), 5, '降阶后的城邑应按真实等阶 T5 显示');

  // 凭争霸宣称正式宣战：免扣稳定与威望！
  const stabBefore = sim.stability;
  const presBefore = sim.prestige;
  const decl = sim.declareNpcWar(quwo.id);
  assert.equal(decl.ok, true);
  assert.equal(decl.isHegemonClaimWar, true);
  assert.equal(sim.stability, stabBefore, '争霸宣战不应扣稳定');
  assert.equal(sim.prestige, presBefore, '争霸宣战不应扣威望');

  // 模拟战争正式结算：玩家未建国时先不达标 -> 霸位暂空，下次评定开放
  sim.playerState.founded = false;
  quwo.owner = 'player'; // 实控宣战目标
  const activeWar = ledger.wars.find((w) => w.status === 'active' && w.enemy === 'quwo');
  assert.ok(activeWar, '应存在与曲沃的活跃战争簿');
  activeWar.participants.player.inflicted = 200;
  // 清空曲沃在场部队使议和被接受
  for (const a of actors.actors) { if (a.faction === 'quwo') a.hp = 0; }
  const peace = ledger.negotiate(activeWar.id, false);
  assert.equal(peace.ok, true);
  assert.equal(peace.accepted, true);
  assert.equal(sim.hegemonStatus, null, '胜方未立国不达标时，霸主战败后霸位应暂空');

  // 玩家随后立国，下次季末评定即可接任（且首任最低线不重复卡）
  sim.playerState.founded = true;
  const newHeg = sim.computeHegemonStatus(null, { allowCrown: true });
  assert.ok(newHeg && newHeg.polityKey === 'player', '霸位重开后达标诸侯可凭条件获封');

  // 存读档后校验：不重复公告或丢失霸号
  const snap = sim.exportState();
  const sim2 = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim2.importState(snap);
  sim2.reconcileHegemonAfterLoad(actors);
  assert.equal(sim2.hegemonStatus?.polityKey, 'player', '读档校验后霸主状态保持一致');
  assert.equal(sim2.flags.announcedHegemonPolityKey, 'player', '读档校验后标记已公告不重复播报');
}

// ============================================================================
// 阶段 3：前 679 年受命单独记载 + 前 661 年晋作二军耿霍魏战役与两种求盟局势
// ============================================================================
{
  const { sim, actors, events, ledger } = makeEnv(303);
  const cand = sim.findBestFoundingCandidate();
  sim.foundSettlement(cand, 'player');
  sim.recordRoyalMandate679('quwo', 'cap_yi', '曲沃武公受命为晋侯');
  assert.equal(sim.hegemonState.royalMandate679.polityKey, 'quwo', '前679年受命应单独记载');
  assert.equal(sim.hegemonStatus, null, '前679年册命不应直接等同于霸号');

  // 局势 A：晋作二军出征耿霍魏 + 周边诸侯应约求盟成功并实派援军
  const quwo = sim.settlementById.get('town_quwo');
  sim.ensureSettlementStock(quwo).grain = 2000;
  const warA = events._beginGengHuoWeiCampaign({ owner: 'quwo', suzId: 'town_quwo' }, 'y661_jin_annex');
  assert.ok(warA, '应成功开启前661年耿霍魏战役');
  assert.equal(warA.targets.length, 3, '同一战役应列耿、霍、魏 3 个目标');
  assert.equal(warA.armyIds.length, 2, '兵粮充足时晋应作上、下二军分路进军');
  assert.ok(warA.allianceInvites.some((i) => i.status === 'accepted' && i.dispatchedHp > 0), '局势A应有诸侯应约出兵驰援');
  assert.ok(actors.actors.some((a) => a.role === 'historical_ally' && a.historicalWarId === warA.id), '应实派 historical_ally 援军部队');

  // 部分占领议和：仅标记第 1 个目标 occupied，其余 pending -> 结算只移交第 1 目标
  warA.targets[0].state = 'occupied';
  const t0Id = warA.targets[0].id;
  const t1Id = warA.targets[1].id;
  const t1OrigOwner = sim.settlementById.get(t1Id).owner;
  ledger._endHistorical(warA, '测试部分占领议和');
  assert.equal(sim.settlementById.get(t0Id).owner, 'quwo', '实际占领的目标应在议和时转属');
  assert.equal(sim.settlementById.get(t1Id).owner, t1OrigOwner, '未占领的目标应保留原主');

  // 局势 B：周边诸侯存粮不足 -> 求盟失败并记录拒绝理由
  const envB = makeEnv(304);
  envB.sim.foundSettlement(envB.sim.findBestFoundingCandidate(), 'player');
  for (const s of envB.sim.settlements) {
    if (!s.is_reserved_slot && s.id !== 'town_quwo') {
      const st = envB.sim.ensureSettlementStock(s);
      if (st) st.grain = 0;
    }
  }
  envB.sim.ensureSettlementStock(envB.sim.settlementById.get('town_quwo')).grain = 2000;
  const warB = envB.events._beginGengHuoWeiCampaign({ owner: 'quwo', suzId: 'town_quwo' }, 'y661_jin_annex');
  assert.ok(warB.allianceInvites.length > 0 && warB.allianceInvites.every((i) => i.status === 'refused'), '局势B资源受阻时求盟应全部记录为拒绝');
}

// ============================================================================
// 阶段 4：主菜单独立 AI 观战（不立邑、全图可见、无弹窗跨过前730年首个纪年、独立存档）
// ============================================================================
{
  const { sim, actors, events } = makeEnv(404, { spectator: true });
  assert.equal(sim.spectatorMode, true, '观战模式标识应为 true');
  assert.equal(sim.phase, 'playing', '观战开局直接进入推演无需立邑');
  assert.equal(sim.playerSettlementId, null, '观战模式不创建玩家宗社');
  assert.equal(sim.isExplored(sim.settlementById.get('cap_luoyi').anchor_id), true, '观战模式默认全图可见');

  // 推进 30 天跨过前 730 年首个纪年，全程不产生玩家弹窗
  for (let d = 0; d < 35; d++) {
    sim.day += 1;
    sim.totalDays += 1;
    actors.stepDay();
    events.stepDay();
    assert.equal(events.pendingEvent, null, `观战第 ${d + 1} 日不应弹出阻塞性玩家弹窗`);
  }

  // 观战存读档校验
  const savedSpec = sim.exportState();
  const simSpec2 = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  simSpec2.importState(savedSpec);
  assert.equal(simSpec2.spectatorMode, true, '观战存档读档后应保持观战模式');

  // 对照：普通沙盘仍遵循立邑与迷雾
  const normal = makeEnv(405);
  assert.equal(normal.sim.spectatorMode, false);
  assert.equal(normal.sim.phase, 'founding', '普通沙盘仍需正常立邑');
  assert.equal(normal.sim.isExplored(normal.sim.settlementById.get('cap_luoyi').anchor_id), false, '普通沙盘保留战争迷雾');
}

console.log('ALL 4-PHASE HEGEMON + 661 CAMPAIGN + SPECTATOR CHECKS PASSED!');
