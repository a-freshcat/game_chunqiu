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

function createWorld() {
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const ps = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
  assert.ok(ps);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  actors.eventEngine = events;
  return { sim, actors, events, ledger, ps };
}

// 1. 先秦 7 阶聚落正名 + 曲沃邑晋 T5 大城 + 耿魏彭衙进 T4 邑 + 14 路常备巡防
{
  const { sim, actors } = createWorld();
  const names = [1, 2, 3, 4, 5, 6, 7].map((t) => sim.getSettlementTierSpec(t).name);
  assert.deepEqual(names, ['野鄙小聚', '筑栅鄙村', '垒壁大鄙', '邑', '大城', '诸侯国都', '春秋霸主盟都']);

  const quwo = sim.settlementById.get('town_quwo');
  assert.equal(quwo.name, '曲沃邑');
  assert.equal(quwo.tier, 5);
  assert.equal(quwo.hierarchy, 'city');
  assert.ok(quwo.households >= 1000 && quwo.households <= 10000, `quwo hh=${quwo.households} in T5 band`);
  assert.equal(sim.isOriginalMajorTown(quwo), true);
  assert.match(sim.getSettlementStance(quwo).label, /T5 大城【曲沃邑】/);

  const luoyi = sim.settlementById.get('cap_luoyi');
  assert.match(sim.getSettlementStance(luoyi).label, /T7 王畿·周王城/);

  for (const tid of ['town_geng', 'town_qin_border', 'cap_jieyi']) {
    const t = sim.settlementById.get(tid);
    assert.equal(t.tier, 4, `${tid} calibrated to T4 邑`);
    assert.equal(t.hierarchy, 'town', `${tid} hierarchy=town`);
    assert.ok(t.households >= 200, `${tid} hh=${t.households} >= 200`);
  }
  const weiMain = sim.settlementById.get('town_wei');
  assert.equal(weiMain.tier, 5, 'town_wei calibrated to low-spec T5 大城');
  assert.equal(weiMain.hierarchy, 'city', 'town_wei hierarchy=city');
  assert.ok(weiMain.households >= 1100 && weiMain.households <= 1650, `town_wei hh=${weiMain.households} in low-spec T5 band`);

  for (const pid of ['ai_guo_patrol', 'ai_geng_patrol', 'ai_wei_patrol']) {
    assert.ok(actors.actors.some((a) => a.id === pid && a.role === 'patrol'), `${pid} spawned`);
  }
  console.log('[PASS] 1. 先秦七阶命名、曲沃邑 T5 大城、耿魏彭衙 T4 邑与小邦巡防验证');
}

// 2. T4 城镇空城=50 / 在防=50+巡逻队 / 出征与离城>3格退回空城 + 稳态压制
{
  const { sim, actors, ps } = createWorld();
  ps.tier = 4;
  ps.hierarchy = 'town';
  sim.households = { core: 120, inlaw: 40, external: 40, serf: 0 };
  sim.lord.admin = 5;
  sim.taxRate = 0.25;
  sim.resources.grain = 800;
  sim.resources.salt = 100;
  sim.reconcileHouseholdsAndLabor();

  // T4 空城（0巡逻队）：守军严格=50，稳态吃-8空城惩罚
  const emptySpec = actors._getSiegeGarrisonSpec(ps);
  assert.equal(emptySpec.expectedHp, 50);
  assert.equal(emptySpec.isEmptyTown, true);
  const eqEmpty = sim.computeStabilityEquilibrium();
  assert.equal(eqEmpty.patrolBonus, -8, 'empty T4 town incurs -8 patrol stability penalty');
  assert.ok(eqEmpty.equilibrium <= 82, `T4 empty-town eq capped below effortless overflow (${eqEmpty.equilibrium})`);

  // 征编 30 人巡逻卫队（在主城 anchor，距城 0 <= 3 格）
  const rPat = actors.recruitOrUpdatePatrolGuard(30);
  assert.equal(rPat.ok, true);
  const guard = actors.getPatrolGuard();
  assert.equal(guard.hp, 30);
  const defSpec = actors._getSiegeGarrisonSpec(ps);
  assert.equal(defSpec.expectedHp, 80, '50 + 30 patrol = 80');
  assert.equal(defSpec.isEmptyTown, false);
  const eqFull = sim.computeStabilityEquilibrium();
  assert.equal(eqFull.patrolBonus, 12, 'full cap patrol max bonus = +12');

  // 允许巡逻卫队转为 campaign 出征，主城即刻退回 50 空城且扣稳 -8
  const rCamp = actors.setPatrolGuardMode('campaign', { targetCorpsId: 'INDEPENDENT' });
  assert.equal(rCamp.ok, true);
  assert.equal(actors._getSiegeGarrisonSpec(ps).expectedHp, 50, 'campaign mode leaves main town at 50 empty garrison');
  assert.equal(actors._getSiegeGarrisonSpec(ps).isEmptyTown, true);
  assert.equal(sim.computeStabilityEquilibrium().patrolBonus, -8, 'campaign mode imposes -8 empty-town stability');

  // 切回 patrol 但把卫队留在 4~10 格之外巡逻（>3格，<=巡防圈14格）：城防变 50 空城（调虎离山），但巡防本土稳盘保留
  const patZone = actors._getSettlementPatrolZone(ps, 'player', 14);
  const tileStep5 = [...patZone.entries()].find(([, d]) => d >= 5 && d <= 8)?.[0];
  assert.ok(tileStep5);
  actors.setPatrolGuardMode('patrol');
  guard.provId = tileStep5;
  guard.path = [];
  actors._syncPatrolGuardStateMirror(guard);
  assert.equal(actors._getSiegeGarrisonSpec(ps).expectedHp, 50, 'patrol >3 tiles away -> city walls drop to 50 empty garrison');
  assert.equal(actors._getSiegeGarrisonSpec(ps).isEmptyTown, true);
  assert.equal(sim.computeStabilityEquilibrium().patrolBonus, 12, 'patrol walking within homeland road zone retains +12 order');

  // 拉到巡防圈外远野：城防 50 空城且失去稳盘（-8）
  const farOutside = [...sim.provById.values()].find((p) => p.passable && !patZone.has(p.id))?.id;
  assert.ok(farOutside);
  guard.provId = farOutside;
  actors._syncPatrolGuardStateMirror(guard);
  assert.equal(actors._getSiegeGarrisonSpec(ps).expectedHp, 50);
  assert.equal(sim.computeStabilityEquilibrium().patrolBonus, -8, 'patrol outside homeland patrol zone loses order (-8)');

  // 归防主城 <=3 格：恢复 50+30 守城
  guard.provId = ps.anchor_id;
  actors._syncPatrolGuardStateMirror(guard);
  assert.equal(actors._getSiegeGarrisonSpec(ps).expectedHp, 80);
  console.log('[PASS] 2. T4+ 空城(50) / 在防(50+巡卫) / 出征空城 / 离城>3格退防 与 稳态(-8..+12)校验');
}

// 3. NPC 城邑巡防联动、破城战损后重建冷却（空城 50）与 T1 村庄保持乡勇守村
{
  const { sim, actors } = createWorld();
  const rural = sim.settlementById.get('v_pujin');
  assert.equal(rural.tier, 1);
  assert.notEqual(actors._getSiegeGarrisonSpec(rural, { rallyVillageMilitia: true }).baseEmptyHp, 50);

  const huo = sim.settlementById.get('town_huo');
  const huoPat = actors.actors.find((a) => a.id === 'ai_huo_patrol');
  assert.ok(huoPat && huoPat.provId === huo.anchor_id);
  const initPatHp = huoPat.hp;
  assert.equal(actors._getSiegeGarrisonSpec(huo).expectedHp, 50 + initPatHp, 'NPC T4 town defended = 50 + patrolHp');

  // 调虎离山：巡防军离开 3 格之外 -> 立即变 50 空城
  const farHuo = [...sim.provById.values()].find((p) => p.passable && !sim.bfsGraphDist([huo.anchor_id], false, 3).has(p.id))?.id;
  assert.ok(farHuo);
  huoPat.provId = farHuo;
  assert.equal(actors._getSiegeGarrisonSpec(huo).expectedHp, 50, 'NPC town drops to 50 when patrol > 3 tiles out');

  // 归防后发起围攻（普通征召处于冷却，单独校验城卒50+巡卫入阵及破城45日重建冷却）
  huoPat.provId = huo.anchor_id;
  sim.recordSettlementDraftSuccess(huo.id);
  sim.resources.grain = 5000;
  sim.households.core = 300;
  sim.reconcileHouseholdsAndLabor();
  const atk = actors.mobilizeMilitia(huo.anchor_id, 120, false, { sourceSettlementId: 'player_main' });
  sim.diplomacy.state_huo = 'hostile';
  assert.equal(actors._beginVillageSiege(atk, huo), true);
  const cb = actors.getCombatAtProv(huo.anchor_id);
  assert.ok(cb);
  assert.equal(cb.enemy.hp, 50 + initPatHp, 'siege combat starts with 50 watch + attached patrol hp');
  assert.ok(cb.enemyUnits.some((u) => u.id === 'ai_huo_patrol'), 'ai_huo_patrol attached to combat enemyUnits');
  assert.equal(huoPat.deployedInCombatId, cb.id, 'no duplicate field patrol outside combat');

  cb.enemy.hp = 0;
  actors._distributeEnemyUnitsAfterEnd(cb);
  assert.equal(actors.actors.some((a) => a.id === 'ai_huo_patrol'), false, 'defeated NPC patrol removed after siege loss');
  assert.ok((actors.townPatrolRecovery?.ai_huo_patrol || 0) > sim.totalDays, 'defeated NPC patrol queued for 45d respawn');
  assert.equal(actors._getSiegeGarrisonSpec(huo).expectedHp, 50, 'town stays at 50 empty watch until patrol respawns');
  console.log('[PASS] 3. T1保留乡勇、NPC城镇调虎离山(50)及攻城协同战损冷却校验');
}

console.log('ALL V9.7 TOWN GARRISON, REBALANCE & TIER NAMING CHECKS PASSED!');
