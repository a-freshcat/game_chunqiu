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

let seed = 13;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
sim.initCampaign('farm', 'easy');
const cand = sim.findBestFoundingCandidate();
const ps = sim.foundSettlement(cand, 'player');
const actors = new window.HedongActors.ActorsManager(sim, null);

// 1. T5/T6/T7 大城留守 + 多路分队断言，T4 保持 1 队
const squadsOf = (townId) => actors.actors.filter((a) => a.role === 'patrol' && a.sourceSettlementId === townId && (a.hp || 0) > 0);
const quwoSquads = squadsOf('town_quwo');
const luoyiSquads = squadsOf('cap_luoyi');
const guoSquads = squadsOf('town_guo');
const jieyiSquads = squadsOf('cap_jieyi');
const weiSquads = squadsOf('town_wei');
const huoSquads = squadsOf('town_huo');
const qinSquads = squadsOf('town_qin_border');

assert.equal(quwoSquads.length, 3, `曲沃应拆成 3 支城外巡哨分队，实际 ${quwoSquads.length}`);
assert.ok((sim.settlementById.get('town_quwo').gateGarrisonHp || 0) >= 80, '曲沃应保留约 35% 城门留守');
assert.equal(luoyiSquads.length, 3, `洛邑应拆成 3 支城外巡哨分队，实际 ${luoyiSquads.length}`);
assert.equal(guoSquads.length, 3, `虢国取消固定折算后常备巡军 >=180，应拆成 3 支城外巡哨分队，实际 ${guoSquads.length}`);
assert.equal(jieyiSquads.length, 1, `T4 解邑直辖盐邑应保持 1 支巡逻队，实际 ${jieyiSquads.length}`);
assert.equal(weiSquads.length, 2, `T5 古魏主城（<180 常备）应拆成 2 支城外巡哨分队，实际 ${weiSquads.length}`);
assert.equal(huoSquads.length, 1, 'T4 霍邑应保持 1 支巡逻队');
assert.equal(qinSquads.length, 1, 'T4 彭衙秦戍应保持 1 支巡逻队');

// 2. 同城各分队扇区路线互不相同（不扎堆走同一条路）
const quwoRouteSigs = new Set(quwoSquads.map((u) => (u.patrolTargets || []).join(',')));
assert.ok(quwoRouteSigs.size >= 2, '曲沃多支分队应分守不同方位扇区路线');

// 3. 烽燧全城戒备收拢验证
const quwoTown = sim.settlementById.get('town_quwo');
actors._raiseTownBeaconAlert(quwoTown, { provId: quwoTown.anchor_id, name: '测试大军', clusterHp: 220 }, null);
const beacon = actors._getTownBeaconAlert('town_quwo');
assert.ok(beacon && beacon.nearCity === true, '近城强敌应触发全城烽燧戒备 nearCity=true');

// 4. 玩家 T5/T6 分路巡哨 + 一键阵型切换 + 征战合拢验证
ps.tier = 5;
sim.households.core = 1500;
sim.labor.patrol = 120;
actors.syncPatrolGuardFromLabor();
const pSplit5 = actors.getPlayerPatrolGuards();
assert.equal(pSplit5.length, 2, `玩家 T5 且 120 人默认应拆 2 队，实际 ${pSplit5.length}`);
assert.ok((ps.gateGarrisonHp || 0) >= 30, '玩家 T5 分路时应保留 30% 城门留守');

ps.tier = 6;
sim.households.core = 5000;
sim.labor.patrol = 240;
actors.syncPatrolGuardFromLabor();
const pSplit6 = actors.getPlayerPatrolGuards();
assert.equal(pSplit6.length, 3, `玩家 T6 且 240 人默认应拆 3 队，实际 ${pSplit6.length}`);

// 一键切换为集结单队
const rConc = actors.setPatrolFormation('concentrated');
assert.equal(rConc.ok, true);
assert.equal(actors.getPlayerPatrolGuards().length, 1, '切换集结单队后应合拢为 1 队');
assert.equal(actors.getPlayerPatrolGuards()[0].hp, 240, '集结单队应包含全部 240 人');
assert.equal(ps.gateGarrisonHp, 0, '集结单队不留城门留守');

// 切回分路巡哨
const rSplit = actors.setPatrolFormation('split');
assert.equal(rSplit.ok, true);
assert.equal(actors.getPlayerPatrolGuards().length, 3, '切回分路巡哨应恢复 3 队');

// 转为征战模式自动合拢满编出征
const rCamp = actors.setPatrolGuardMode('campaign', { targetCorpsId: 'INDEPENDENT', quiet: true });
assert.equal(rCamp.ok, true);
assert.equal(actors.getPlayerPatrolGuards().length, 1, '征战模式应自动合拢为 1 支完整队伍');
assert.equal(actors.getPlayerPatrolGuards()[0].hp, 240, '征战模式应满编 240 人出征');

console.log('verify_patrol_sectors: ALL PASS');
