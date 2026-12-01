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

function createWorld(seedInit = 7) {
  let seed = seedInit;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const cand = sim.findBestFoundingCandidate();
  sim.foundSettlement(cand, 'player');
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  return { sim, actors, events };
}

// 1. 开局梯度断言（曲沃邑大于翼，解邑缩水为盐池富邑）
{
  const { sim, actors } = createWorld(11);
  const quwo = sim.settlementById.get('town_quwo');
  const yi = sim.settlementById.get('cap_yi');
  const jieyi = sim.settlementById.get('cap_jieyi');
  const guo = sim.settlementById.get('town_guo');
  const luoyi = sim.settlementById.get('cap_luoyi');
  const yu = sim.settlementById.get('town_yu');
  const qin = sim.settlementById.get('town_qin_border');

  assert.equal(quwo.tier, 5, '曲沃礼制应为 T5 大城');
  assert.equal(yi.tier, 6, '翼城礼制应为 T6 诸侯国都');
  assert.ok(quwo.households >= 6500 && quwo.households <= 8500, `曲沃户数应在 6500~8500，实际 ${quwo.households}`);
  assert.ok(yi.households >= 3500 && yi.households <= 4800, `翼城户数应在 3500~4800，实际 ${yi.households}`);
  assert.ok(jieyi.households >= 900 && jieyi.households <= 1600, `解邑户数应在 900~1600，实际 ${jieyi.households}`);
  assert.ok(guo.households >= 2200 && guo.households <= 3200, `虢国户数应在 2200~3200，实际 ${guo.households}`);
  assert.ok(yu.households >= 1200 && yu.households <= 1800, `虞国户数应在 1200~1800，实际 ${yu.households}`);
  assert.ok(qin.households >= 650 && qin.households <= 1100, `彭衙秦戍户数应在 650~1100，实际 ${qin.households}`);
  assert.ok(luoyi.households >= 18000 && luoyi.households <= 28000, `洛邑户数应在 18000~28000，实际 ${luoyi.households}`);
  assert.ok(quwo.households > yi.households, '史实：曲沃邑大于翼');
  assert.ok(yi.households > guo.households && guo.households > yu.households, '梯队应满足：翼城 > 虢国 > 虞国');

  const totalStandingOf = (townId) => {
    const t = sim.settlementById.get(townId);
    const field = actors.actors
      .filter((a) => a.role === 'patrol' && (a.sourceSettlementId === townId || a.homeSettlementId === townId) && (a.hp || 0) > 0)
      .reduce((s, a) => s + (a.hp || 0), 0);
    return field + (Number(t?.gateGarrisonHp) || 0);
  };
  const quwoTotal = totalStandingOf('town_quwo');
  const yiTotal = totalStandingOf('cap_yi');
  const luoyiTotal = totalStandingOf('cap_luoyi');
  const guoTotal = totalStandingOf('town_guo');
  const qinTotal = totalStandingOf('town_qin_border');
  const jieyiTotal = totalStandingOf('cap_jieyi');

  assert.ok(quwoTotal > yiTotal, `曲沃总常备(${quwoTotal})应强于动荡中的翼城(${yiTotal})`);
  assert.ok(quwoTotal > luoyiTotal, `礼尊兵微：洛邑直控禁卫(${luoyiTotal})不应强于曲沃(${quwoTotal})`);
  assert.ok(guoTotal >= 110 && guoTotal <= 170, `虢卫总常备应为二线强军(110~170)，实际 ${guoTotal}`);
  assert.ok(qinTotal >= 70 && qinTotal <= 125, `彭衙秦戍应受尚武加成(70~125)，实际 ${qinTotal}`);
  assert.ok(quwoTotal > jieyiTotal * 2, `解邑常备兵(${jieyiTotal})不应超过曲沃(${quwoTotal})`);
  assert.ok(sim.getNpcStability(quwo) > sim.getNpcStability(yi), '曲沃安定应高于宗室动荡中的翼城');

  const gaoluo = sim.nomadCamps.find((c) => c.id === 'camp_exp_gaoluo');
  const weinan = sim.nomadCamps.find((c) => c.id === 'camp_rong_weinan');
  assert.ok(gaoluo && gaoluo.tier === 3 && gaoluo.troops >= 650 && gaoluo.troops <= 1100, `东山皋落氏应为 T3 大王庭(650~1100)，实际 T${gaoluo?.tier}/${gaoluo?.troops}`);
  assert.ok(weinan && weinan.troops >= 650 && weinan.troops <= 1100, `渭南犬戎大帐应为 650~1100 战士，实际 ${weinan?.troops}`);

  // 2. 特质徽章断言
  const yiTraits = sim.getSettlementTraits(yi).map((t) => t.id);
  const quwoTraits = sim.getSettlementTraits(quwo).map((t) => t.id);
  const jieyiTraits = sim.getSettlementTraits(jieyi).map((t) => t.id);
  const luoyiTraits = sim.getSettlementTraits(luoyi).map((t) => t.id);
  const guoTraits = sim.getSettlementTraits(guo).map((t) => t.id);
  const qinTraits = sim.getSettlementTraits(qin).map((t) => t.id);
  assert.ok(yiTraits.includes('yi_turmoil') && yiTraits.includes('yi_orthodoxy'), '翼城应具宗室动荡与大宗正统');
  assert.ok(quwoTraits.includes('quwo_strong_clan') && quwoTraits.includes('quwo_usurper'), '曲沃应具沃野强宗与小宗犯上');
  assert.ok(jieyiTraits.includes('jieyi_salt_wealth'), '解邑应具解池盐富');
  assert.ok(luoyiTraits.includes('zhou_ceremonial_weak'), '洛邑应具礼尊兵微');
  assert.ok(guoTraits.includes('guo_royal_minister'), '虢国应具王室卿士');
  assert.ok(qinTraits.includes('qin_martial_frontier'), '彭衙应具秦风尚武');

  // 3. 曲沃伐翼与王师勤王 + 旧贵复立阶梯失血
  const raid = actors.launchQuwoRaidOnYi({ quiet: true });
  assert.ok(raid && raid.role === 'jin_strife_quwo', '应能派出曲沃伐翼军');
  const relief = actors.launchZhouGuoReliefForYi({ quiet: true });
  assert.ok(relief && relief.role === 'jin_strife_relief', '应能派出王命虢公勤王军');

  const beforeHh = yi.households;
  const rest = sim.recordJinStrifeRestoration({ reason: '测试复立' });
  assert.ok(rest.ok && rest.lostHh > 0, '旧贵复立应触发翼城失血');
  assert.equal(yi.households, beforeHh - rest.lostHh);
  assert.equal(sim.jinStrife.yiTurmoilLevel, 2, '复立后翼城动荡应升至 2 层');
  assert.ok(sim.pendingNpcRefugeeSpawns.length > 0, '复立失血应生成河东难民潮');

  // 4. 存档持久化 jinStrife
  const snap = sim.exportState();
  const sim2 = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  assert.equal(sim2.importState(snap), true, '存档读档应成功');
  assert.equal(sim2.jinStrife.yiTurmoilLevel, 2, 'jinStrife.yiTurmoilLevel 应完整恢复');
  assert.equal(sim2.jinStrife.yiRestorations, 1, 'jinStrife.yiRestorations 应完整恢复');
}

// 5. 四阶段编年史节点完整性
{
  const nodes = window.EVENTS_V5_108.chronicleNodes;
  const ids = nodes.map((n) => n.id);
  for (const reqId of [
    'HIST_730_JIN_STRIFE',
    'HIST_724_ZHUANGBO_SLAYS_XIAOHU',
    'HIST_718_QUWO_ATTACKS_YI',
    'HIST_705_WUGONG_KILLS_XIAOZI',
    'HIST_679_QUWO_UNIFIES_JIN',
  ]) {
    assert.ok(ids.includes(reqId), `应包含编年史节点 ${reqId}`);
  }
  for (let i = 1; i < nodes.length; i++) {
    assert.ok(nodes[i - 1].yearBce >= nodes[i].yearBce, '编年史节点应按公元前年代降序排列');
  }
}

// 6. 前 679 动态双分支结算（史实曲沃代翼 vs 玩家援翼中兴）
{
  // 分支 A：默认史实线
  const { sim, events } = createWorld(21);
  events._applyChronicleAction('y724_neutral', {});
  events._applyChronicleAction('y705_neutral', {});
  events._applyChronicleAction('y679_unify_accept', {});
  assert.equal(sim.settlementById.get('cap_yi').owner, 'quwo', '史实线前679曲沃应吞并翼城');
  assert.equal(sim.jinStrife.quwoLegitimized, true, '史实线曲沃应获周王册命');
  assert.equal(sim.jinStrife.outcome, 'quwo_unified');
}
{
  // 分支 B：玩家大力援翼中兴线
  const { sim, events } = createWorld(22);
  events._applyChronicleAction('y724_aid_yi', {});
  events._applyChronicleAction('y718_aid_yi', {});
  events._applyChronicleAction('y705_aid_yi', {});
  events._applyChronicleAction('y679_unify_accept', {});
  assert.equal(sim.settlementById.get('cap_yi').owner, 'jin_yi', '中兴线前679翼城应保全大宗不被曲沃吞并');
  assert.equal(sim.jinStrife.yiTurmoilLevel, 0, '中兴线翼城动荡应彻底解除');
  assert.equal(sim.jinStrife.outcome, 'yi_revived');
}

console.log('verify_yi_quwo_balance: ALL PASS');
