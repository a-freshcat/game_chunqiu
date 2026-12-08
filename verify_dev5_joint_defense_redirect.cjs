'use strict';
/**
 * 联防与盟军改派专项验收（520 骑从霍邑转攻耿城）
 * 分支 A1：魏只盟霍 -> 短时守援霍邑，绝不越约改派耿城，守毕撤回
 * 分支 A2：魏只盟霍守援期间魏本国边境出现威胁 -> 立即中止守援回防魏国
 * 分支 B1：魏另盟耿 -> 耿城确认敌情、能及时到场且往返余粮充足 -> 原魏军改派耿城（保留霍邑 reassigned 结局，耿城新建任务并抵达入阵）
 * 分支 B2：魏另盟耿但余粮不足往返 -> 拒绝改派，撤兵返乡
 */
const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function setupRedirectCampaign({ allyGeng = false, lowGrainOnRedirect = false } = {}) {
  const { sim, actorsMgr: a, ledger } = HedongHUD.createGameController('farm', 'normal', 'spectator');
  sim.totalDays = 400;
  const huo = sim.getPolityCapital('state_huo');
  const geng = sim.getPolityCapital('state_geng');
  const wei = sim.getPolityCapital('state_wei');
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  assert.ok(huo && geng && wei && camp);

  // 清空其他已有结盟以免无关方干扰；构建稳定几何：霍邑 -> 魏约 2-4 格，霍邑 <-> 耿城约 4-6 格
  sim.polityAlliances = {};
  sim.tempNomadPacts = {};
  sim.formPolityAlliance('state_huo', 'state_wei');
  if (allyGeng) sim.formPolityAlliance('state_geng', 'state_wei');

  for (const s of [huo, geng, wei]) {
    const st = sim.ensureSettlementStock(s);
    st.grain = 6000;
    st.wealth = 1200;
  }

  // 把敌军（520 骑）放在霍邑西侧外 5 格处向霍邑进军，霍邑与耿城相距 4-6 格，魏置于霍邑另一侧（距 520 骑与耿城 > 5 格）以免误触本国边界遇敌
  const nearHuo = sim.bfsGraphDist([huo.anchor_id], false, 8);
  const startTile = [...nearHuo.entries()].find(([, d]) => d === 5)?.[0];
  assert.ok(startTile);
  const nearStart = sim.bfsGraphDist([startTile], false, 8);
  const gengTile = [...nearHuo.entries()].find(([pid, d]) => d === 5 && pid !== startTile && (nearStart.get(pid) || 99) >= 4)?.[0];
  assert.ok(gengTile);
  geng.anchor_id = gengTile;
  const nearGeng = sim.bfsGraphDist([gengTile], false, 8);
  const weiStartTile = [...nearHuo.entries()].find(([pid, d]) => d >= 3 && d <= 5 && pid !== startTile && pid !== gengTile
    && (nearStart.get(pid) || 99) >= 5 && (nearGeng.get(pid) || 99) <= 5)?.[0]
    || [...nearHuo.entries()].find(([pid, d]) => d >= 3 && d <= 4 && pid !== startTile && pid !== gengTile)?.[0];
  assert.ok(weiStartTile);
  wei.anchor_id = weiStartTile;

  const ex = {
    id: `redirect_test_${allyGeng ? 'B' : 'A'}`,
    campId: camp.id,
    phase: 'march',
    goal: { id: huo.id, kind: 'settlement', uid: huo.entityUid, name: huo.name, provId: huo.anchor_id },
    marchUntil: sim.totalDays + 60,
    reliefRequested: false,
    reliefAskedPolities: [],
  };
  const raiderPath = a.findPathAStar(startTile, huo.anchor_id, false, { maxExpand: 800 });
  assert.ok(raiderPath.length >= 2);
  const wave = {
    id: `raider_520_${ex.id}`,
    name: `${camp.name}五百二十骑`,
    unitKey: 'unit_nomad',
    role: 'nomad_raider',
    faction: 'di_tribes',
    sourceCampId: camp.id,
    nomadExpeditionId: ex.id,
    nomadState: 'expedition',
    provId: startTile,
    hp: 520,
    maxHp: 520,
    morale: 85,
    maxMorale: 85,
    nomadMarchFood: 600,
    targetSettlementId: huo.id,
    targetSettlementUid: huo.entityUid,
    path: raiderPath,
    stepProgress: 0,
  };
  a.actors.push(wave);
  sim.nomadExpeditions.push(ex);
  ex.warId = ledger.openNomadExpedition(ex, camp, { site: huo }).id;

  // 让霍邑守军足够支撑触发求援（避免被 3x 直接吓退不求援）
  huo.gateGarrisonHp = 220;
  geng.gateGarrisonHp = 220;

  // 霍邑侦见 520 骑并请求盟友魏国驰援
  a._stepNpcNomadDefense(ex, a._nomadExpeditionTarget(ex, [wave]), [wave], null);
  const weiUnitsBefore = a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei');
  assert.ok(weiUnitsBefore.length >= 1, 'Wei must dispatch relief to Huo initially');
  const weiHpInitial = weiUnitsBefore.reduce((s, u) => s + u.hp, 0);
  const huoTaskId = weiUnitsBefore[0].nomadResponse.reliefTaskId;
  assert.ok(huoTaskId, 'Wei relief order must have reliefTaskId');

  // 520 骑在途中转攻耿城（模拟 _nomadFieldRedirect）
  const oldGoal = ex.goal;
  const redirectRoute = a.findPathAStar(wave.provId, geng.anchor_id, false, { maxExpand: 800 });
  assert.ok(redirectRoute.length >= 2);
  ex.redirectedGoalIds = [oldGoal.id];
  ex.goal = { id: geng.id, kind: 'settlement', uid: geng.entityUid, name: geng.name, provId: geng.anchor_id };
  ex.npcConfirmedDefenseUid = null;
  ex.reliefRequested = false;
  ex.reliefAskedPolities = [];
  wave.targetSettlementId = geng.id;
  wave.targetSettlementUid = geng.entityUid;
  wave.path = redirectRoute;
  wave.stepProgress = 0;

  if (lowGrainOnRedirect) {
    for (const u of weiUnitsBefore) u.nomadResponse.grain = 1;
  }

  return { sim, a, ledger, ex, wave, huo, geng, wei, weiHpInitial, huoTaskId };
}

function stepDay(sim, a) {
  sim.totalDays += 1;
  sim.dayOfSeason = ((sim.dayOfSeason || 1) % 90) + 1;
  a.stepDay();
  if ((a.combats || []).length > 0) a._tickCombatDay();
}

// === 分支 A1: 魏只盟霍 -> 短时守援霍邑，绝不改派耿城，期满撤回 ===
{
  const { sim, a, ledger, ex, wave, huo, geng, weiHpInitial, huoTaskId } = setupRedirectCampaign({ allyGeng: false });
  let everHeadedToGeng = false;
  let guardedAtHuo = false;
  for (let d = 0; d < 18; d++) {
    stepDay(sim, a);
    const wu = a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei');
    if (wu.some((u) => u.nomadResponse.targetSiteAnchor === geng.anchor_id || u.nomadResponse.dest === geng.anchor_id)) {
      everHeadedToGeng = true;
    }
    if (wu.some((u) => u.provId === huo.anchor_id && u.nomadResponse.state === 'guard')) {
      guardedAtHuo = true;
    }
    if (wu.length === 0) break;
  }
  assert.equal(everHeadedToGeng, false, 'Wei allied ONLY with Huo must NEVER redirect to Geng');
  assert.equal(guardedAtHuo, true, 'Wei allied only with Huo must hold short guard at Huo');
  const invites = ledger.find(ex.warId).allianceInvites;
  assert.equal(invites.some((i) => i.ally === 'state_wei' && i.targetId === geng.id && i.status === 'accepted'), false, 'Ledger must NOT record Wei accepting Geng');
  const huoInv = invites.find((i) => i.taskId === huoTaskId);
  assert.ok(huoInv && huoInv.arrivedDay != null && huoInv.withdrewDay != null, 'Wei Huo invite should record arrival & withdrawal cleanly');
  console.log(`[PASS] 分支 A1（魏只盟霍）: 兵力 ${weiHpInitial} 人守援霍邑（第${huoInv.arrivedDay}日抵，第${huoInv.withdrewDay}日撤），零越约赴耿`);
}

// === 分支 A2: 魏只盟霍守援期间，魏本国边境受威胁 -> 立即中止守援回防 ===
{
  const { sim, a, ledger, ex, wei, weiHpInitial, huoTaskId } = setupRedirectCampaign({ allyGeng: false });
  // 先走 1 日让魏军出发
  stepDay(sim, a);
  const borderTile = [...sim.bfsGraphDist([wei.anchor_id], false, 3).entries()].find(([, d]) => d === 2)?.[0] || wei.anchor_id;
  a.actors.push({
    id: 'wei_border_raider_test',
    name: '扰魏狄骑',
    role: 'nomad_raider',
    faction: 'di_tribes',
    unitKey: 'unit_nomad',
    provId: borderTile,
    hp: 90,
    maxHp: 90,
    morale: 80,
    maxMorale: 80,
    targetSettlementId: wei.id,
    path: [],
  });
  stepDay(sim, a);
  const wu = a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei');
  assert.ok(wu.every((u) => u.nomadResponse.state === 'return'), 'Wei relief force must switch to return immediately when own border threatened');
  const huoInv = ledger.find(ex.warId).allianceInvites.find((i) => i.taskId === huoTaskId);
  assert.equal(huoInv.withdrawReason, 'home_border_threat', 'Ledger must record home_border_threat withdrawal reason');
  console.log(`[PASS] 分支 A2（本国受威胁回防）: 魏军 ${weiHpInitial} 人立即转入 return 回防（withdrewDay=${huoInv.withdrewDay}）`);
}

// === 分支 B1: 魏另盟耿 + 新目标确认 + 及时到场 + 往返余粮足 -> 从原队伍改派耿城 ===
{
  const { sim, a, ledger, ex, wave, huo, geng, weiHpInitial, huoTaskId } = setupRedirectCampaign({ allyGeng: true });
  let redirectedDay = null;
  let engagedGengDay = null;
  for (let d = 0; d < 20; d++) {
    stepDay(sim, a);
    const wu = a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei');
    if (!redirectedDay && wu.some((u) => u.nomadResponse.targetId === geng.id)) {
      redirectedDay = sim.totalDays;
    }
    const cbGeng = a.getCombatAtProv(geng.anchor_id);
    if (cbGeng && wu.some((u) => a.isActorInCombat(u.id))) {
      engagedGengDay = sim.totalDays;
      break;
    }
  }
  assert.ok(redirectedDay != null, 'Allied Wei must redirect from Huo to Geng once Geng confirms target');
  assert.ok(engagedGengDay != null, 'Redirected Wei force must reach Geng and join battle');
  const invites = ledger.find(ex.warId).allianceInvites;
  const huoInv = invites.find((i) => i.taskId === huoTaskId);
  const gengInv = invites.find((i) => i.ally === 'state_wei' && i.targetId === geng.id && i.status === 'accepted');
  assert.ok(huoInv && huoInv.outcome === 'reassigned' && huoInv.reassignedDay === redirectedDay && huoInv.reassignedToTargetId === geng.id,
    'Old Huo task must preserve outcome=reassigned cleanly');
  assert.ok(gengInv && gengInv.taskId !== huoTaskId && gengInv.engagedDay === engagedGengDay,
    'New Geng task must have distinct taskId and record engagement day');
  console.log(`[PASS] 分支 B1（魏另盟耿改派）: 原队伍 ${weiHpInitial} 人第 ${redirectedDay} 日改派耿城，第 ${engagedGengDay} 日抵耿入阵；战报分任务独立记账`);
}

// === 分支 B2: 魏另盟耿但余粮不足往返 -> 拒绝改派并撤兵 ===
{
  const { sim, a, ledger, ex, geng, huoTaskId } = setupRedirectCampaign({ allyGeng: true, lowGrainOnRedirect: true });
  stepDay(sim, a);
  const invites = ledger.find(ex.warId).allianceInvites;
  assert.equal(invites.some((i) => i.ally === 'state_wei' && i.targetId === geng.id && i.status === 'accepted'), false,
    'Wei with insufficient round-trip grain must NOT redirect to Geng');
  const wu = a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei' && u.nomadResponse.state !== 'return');
  assert.equal(wu.length, 0, 'Low-grain unit must withdraw instead of over-extending to Geng');
  console.log(`[PASS] 分支 B2（余粮不足不改派）: 余粮不足时拒绝改派耿城并撤回`);
}
