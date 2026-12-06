'use strict';

const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless.js');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function createGame(seed = 1540, mode = 'spectator') {
  let s = seed >>> 0;
  Math.random = () => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 2 ** 32);
  return HedongHUD.createGameController('farm', 'easy', mode);
}

function stepDays(ctrl, count = 1) {
  for (let i = 0; i < count; i++) {
    ctrl.sim.totalDays += 1;
    ctrl.sim.day = ((ctrl.sim.totalDays - 1) % (ctrl.sim.daysPerSeason || 90)) + 1;
    ctrl.sim.stepDailyTimers();
    ctrl.actorsMgr.stepDay();
    ctrl.eventEngine?.stepDay?.();
    ctrl.eventEngine?.popNextQueuedEvent?.();
  }
}

function test1_RaidCountingAnd270Window() {
  const ctrl = createGame(1541, 'spectator');
  const { sim, actorsMgr: actors } = ctrl;
  const huo = sim.getPolityCapital('state_huo');
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  assert.ok(huo && camp);

  // 找一个霍邑防区属村或直接用霍邑
  const subVillage = sim.settlements.find((s) => !s.is_reserved_slot && s.protectorId === huo.id) || huo;
  subVillage.households = Math.max(subVillage.households || 0, 80);
  sim.totalDays = 20;

  const zone = sim.resolveNomadDefenseZone(subVillage);
  assert.ok(zone);
  // 1) 一次轻掠只防，不触发远征
  const r1 = actors.spawnNomadRaider({ campId: camp.id, men: 20, targetId: subVillage.id, raidWaveId: 'wave_test_1' });
  assert.ok(r1);
  subVillage.nomadRaidCooldownUntilDay = 0;
  const p1 = actors._plunderNomadTarget(r1, subVillage, camp, {});
  assert.ok(p1, 'First light raid should plunder normally');
  const tribeUid = sim.getNomadTribeIdentity(camp).tribeUid;
  assert.equal(sim.getNomadRecentRaidCount(zone.zoneKey, tribeUid, 270), 1, 'First actual raid counts as 1');
  assert.equal(sim.nomadCoalitions.length, 0, 'Single light raid must NOT trigger joint punitive expedition');

  // 2) 同一波分队（相同 raidWaveId）再次劫掠，不重复记次
  const r1b = actors.spawnNomadRaider({ campId: camp.id, men: 18, targetId: huo.id, raidWaveId: 'wave_test_1' });
  huo.nomadRaidCooldownUntilDay = 0;
  actors._plunderNomadTarget(r1b, huo, camp, {});
  assert.equal(sim.getNomadRecentRaidCount(zone.zoneKey, tribeUid, 270), 1, 'Multiple detachments in same wave merge into 1 count');
  assert.equal(sim.nomadCoalitions.length, 0, 'Same-wave second detachment must NOT trigger expedition');

  // 3) Q1=A：被完全击退的未得手袭击不计次，且保留原有避锋机制
  actors._recordNomadRaidResult(camp.id, actors._nomadRaidDefenseScope(subVillage), 'repel_test_1', false);
  assert.equal(sim.getNomadRecentRaidCount(zone.zoneKey, tribeUid, 270), 1, 'Repelled raid without plunder must NOT increment raid count');
  assert.equal(sim.nomadCoalitions.length, 0, 'Repelled raid must NOT trigger expedition');
  assert.ok(actors._nomadRaidAvoidance(camp.id, subVillage), 'Existing 90d avoidance still preserved');

  // 4) Q2=B：超过 270 日滚动窗口后旧记次失效
  sim.totalDays += 275;
  assert.equal(sim.getNomadRecentRaidCount(zone.zoneKey, tribeUid, 270), 0, 'Count expires after 270 game days');
  const r2 = actors.spawnNomadRaider({ campId: camp.id, men: 20, targetId: huo.id, raidWaveId: 'wave_test_after_270' });
  huo.nomadRaidCooldownUntilDay = 0;
  actors._plunderNomadTarget(r2, huo, camp, {});
  assert.equal(sim.getNomadRecentRaidCount(zone.zoneKey, tribeUid, 270), 1, 'Raid after 270d starts fresh at 1');
  assert.equal(sim.nomadCoalitions.length, 0, 'Fresh raid after 270d window must NOT trigger expedition');
  console.log('[PASS] Case 1: 一次轻掠只防 / 同波合并 / 击退不计次(Q1=A) / 270日窗口(Q2=B)');
}

function test2_LocalCoalitionRealMarchAndAttackCorrectCamp() {
  const ctrl = createGame(1542, 'spectator');
  const { sim, actorsMgr: actors, ledger } = ctrl;
  const huo = sim.getPolityCapital('state_huo');
  const yi = sim.getPolityCapital('jin_yi');
  const quwo = sim.getPolityCapital('quwo');
  const campMain = sim.nomadCamps.find((c) => c.id === 'camp_605');
  const closerCamp = sim.nomadCamps.find((c) => c.id === 'camp_exp_north_e');
  assert.ok(huo && yi && quwo && campMain && closerCamp);

  // 确保无预先正式同盟 -> 验证局部讨伐自动向真实邻镇（翼城/曲沃）提议缔结限时讨伐盟约
  sim.polityAlliances = {};
  sim.tempNomadPacts = {};
  sim.adjustPolityRelation('state_huo', 'jin_yi', 15 - sim.getPolityRelation('state_huo', 'jin_yi'));
  sim.adjustPolityRelation('state_huo', 'quwo', 15 - sim.getPolityRelation('state_huo', 'quwo'));
  for (const s of [huo, yi, quwo]) {
    const st = sim.ensureSettlementStock(s);
    st.grain = 6000;
    st.wealth = 1000;
  }
  // 把主帐放到距霍邑 5 格处以便真实行军快速收敛，同时放一个更近的无关帐篷在 2 格处验证不会乱打最近帐篷
  const ring5 = [...sim.bfsGraphDist([huo.anchor_id], false, 5).entries()];
  const tile2 = ring5.find(([, d]) => d === 2)?.[0];
  const tile5 = ring5.find(([, d]) => d === 5)?.[0];
  assert.ok(tile2 && tile5);
  closerCamp.anchor_id = tile2;
  campMain.anchor_id = tile5;
  campMain.troops = 70;
  campMain.households = 120;
  sim.totalDays = 30;

  // 两次独立实际劫掠（无需破城！）
  const r1 = actors.spawnNomadRaider({ campId: campMain.id, men: 20, targetId: huo.id, raidWaveId: 'loc_w1' });
  huo.nomadRaidCooldownUntilDay = 0;
  actors._plunderNomadTarget(r1, huo, campMain, {});
  assert.equal(sim.nomadCoalitions.length, 0);

  sim.totalDays += 25;
  const r2 = actors.spawnNomadRaider({ campId: campMain.id, men: 20, targetId: huo.id, raidWaveId: 'loc_w2' });
  huo.nomadRaidCooldownUntilDay = 0;
  actors._plunderNomadTarget(r2, huo, campMain, {});

  assert.equal(sim.nomadCoalitions.length, 1, 'Second actual raid within 270d triggers local coalition');
  const col = sim.nomadCoalitions[0];
  assert.equal(col.scope, 'local', 'Must be local coalition, NOT feudal');
  assert.equal(col.targetCampId, campMain.id, 'Must target originating main tribe camp, NOT closer random tent');
  assert.notEqual(col.targetCampId, closerCamp.id, 'Must never pick closer unrelated tent');
  assert.ok(col.members.length >= 2, 'Local coalition must enlist at least one ally/neighbor');
  assert.ok(Object.keys(sim.tempNomadPacts).length >= 1, 'Should form temporary anti-nomad punitive pact with threatened neighbor');
  assert.equal(Object.keys(sim.polityAlliances).length, 0, 'Temporary pact must NOT pollute permanent polityAlliances');

  const war = ledger.find(col.warId);
  assert.ok(war && war.warKind === 'nomad_punitive' && war.coalitionScope === 'local');
  assert.ok(war.allianceInvites.length >= 2, 'War ledger must record coalition invitations');

  // 真实逐日行军：会师 -> 进军主帐 -> 激战压制/攻破 -> 返乡归还余粮
  let battleHappened = false;
  let reachedMarching = false;
  for (let d = 0; d < 120; d++) {
    stepDays(ctrl, 1);
    if (col.phase === 'marching' || col.phase === 'engaged') reachedMarching = true;
    if (war.battles.length > 0 || campMain.cleared || (campMain.suppressedUntilDay || 0) > sim.totalDays) {
      battleHappened = true;
    }
    if (['closed', 'cancelled'].includes(col.phase) && actors.actors.every((a) => a.nomadResponse?.coalitionId !== col.id)) {
      break;
    }
  }
  assert.ok(reachedMarching, 'Coalition should assemble at rally point and march out');
  assert.ok(battleHappened, 'Coalition should actually reach and engage/suppress the target main camp');
  assert.equal(col.phase, 'closed', `Coalition should conclude cleanly, got ${col.phase} (${col.outcome})`);
  assert.ok(['breached', 'suppressed'].includes(col.outcome), `Expected breached/suppressed, got ${col.outcome}`);
  assert.ok(!closerCamp.cleared && (closerCamp.suppressedUntilDay || 0) <= sim.totalDays, 'Unrelated closer camp must remain untouched');
  assert.equal(actors.actors.filter((a) => a.nomadResponse?.coalitionId === col.id).length, 0, 'All coalition contingents must march home and disband');
  const viewWar = ledger.view().find((w) => w.id === war.id);
  assert.ok(viewWar && viewWar.rally?.name && viewWar.allianceInvites.some((i) => i.returnedDay != null), 'War ledger view must show rally, arrival, and return-home records');
  console.log('[PASS] Case 2: 二次实掠触发局部联合讨伐 / 限时盟约 / 真实会师攻正确主帐 / 返乡结算');
}

function test3_T3CollapseAndT4SurvivingNoFeudal() {
  const ctrl = createGame(1543, 'spectator');
  const { sim, actorsMgr: actors } = ctrl;
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  const t3Town = sim.settlements.find((s) => !s.is_reserved_slot && (s.tier || 1) === 3);
  const t4Town = sim.getPolityCapital('state_huo');
  assert.ok(camp && t3Town && t4Town);
  sim.totalDays = 40;

  // 3a) T3 被蛮族彻底除籍瓦解 -> 绝不触发诸侯级联军
  t3Town.households = 6;
  t3Town.stability = 5;
  sim.ensureSettlementStock(t3Town).grain = 0;
  const rT3 = actors.spawnNomadRaider({ campId: camp.id, men: 40, targetId: t3Town.id, raidWaveId: 't3_kill' });
  const resT3 = actors._plunderNomadTarget(rT3, t3Town, camp, { isBreachSack: true, combatId: 'cb_t3_kill', totalRiders: 120 });
  assert.ok(resT3?.collapseResult?.dissolved, 'T3 town should actually dissolve');
  assert.equal(sim.nomadCoalitions.filter((c) => c.scope === 'feudal').length, 0, 'T3 destruction must NOT trigger feudal coalition');

  // 3b) T4 被攻破掉户但仍存续 -> 绝不触发诸侯级联军
  t4Town.households = 500;
  t4Town.stability = 80;
  sim.ensureSettlementStock(t4Town).grain = 4000;
  const rT4 = actors.spawnNomadRaider({ campId: camp.id, men: 40, targetId: t4Town.id, raidWaveId: 't4_survive' });
  const resT4 = actors._plunderNomadTarget(rT4, t4Town, camp, { isBreachSack: true, combatId: 'cb_t4_survive', totalRiders: 100 });
  assert.ok(resT4 && resT4.lost > 0 && !resT4.collapse, 'T4 breach should lose households while surviving');
  assert.equal(sim.nomadCoalitions.filter((c) => c.scope === 'feudal').length, 0, 'Surviving T4 breach must NOT trigger feudal coalition');
  console.log('[PASS] Case 3: T3 被灭与 T4 破城存续均不触发诸侯级联军');
}

function test4_T4PlusTwoCollapseModesAndUpgradeReuse() {
  // 4a) 非史实 T4 城镇（霍邑）除籍瓦解 -> 只触发一次诸侯级联军；周室不自动参战；遵循 Q4=A 牵头顺位
  {
    const ctrl = createGame(1544, 'spectator');
    const { sim, actorsMgr: actors } = ctrl;
    const huo = sim.getPolityCapital('state_huo');
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    for (const s of sim.settlements.filter((x) => !x.is_reserved_slot && (x.tier || 1) >= 4)) {
      sim.ensureSettlementStock(s).grain = 5000;
    }
    huo.households = 6;
    huo.stability = 5;
    sim.ensureSettlementStock(huo).grain = 0;
    sim.totalDays = 50;
    const r = actors.spawnNomadRaider({ campId: camp.id, men: 40, targetId: huo.id, raidWaveId: 'huo_dissolve' });
    const res = actors._plunderNomadTarget(r, huo, camp, { isBreachSack: true, combatId: 'cb_huo_dissolve', totalRiders: 180 });
    assert.ok(res?.collapseResult?.dissolved, 'T4 Huo should dissolve');
    const feudals = sim.nomadCoalitions.filter((c) => c.scope === 'feudal');
    assert.equal(feudals.length, 1, 'T4 dissolution triggers exactly 1 feudal coalition');
    assert.notEqual(feudals[0].convenerPolity, 'state_zhou', 'Zhou royal domain must NOT convene when non-Zhou town falls');
    assert.ok(!feudals[0].members.includes('state_zhou'), 'Zhou royal domain must NOT auto-dispatch for non-Zhou town');

    // 重复触发同一瓦解事件 -> 严格防重
    actors._triggerFeudalNomadCoalition({
      victimTownId: huo.id, victimTownUid: huo.entityUid, victimTownName: huo.name,
      victimAnchorId: huo.anchor_id, victimPolity: 'state_huo', victimTier: 4,
      collapseMode: 'dissolved', tribeUid: sim.getNomadTribeIdentity(camp).tribeUid, campId: camp.id,
    });
    assert.equal(sim.nomadCoalitions.filter((c) => c.scope === 'feudal').length, 1, 'Same collapse must never build a second feudal coalition');
  }

  // 4b) 史实名邑（解邑 T5）政权停摆 -> 只触发一次诸侯级联军
  {
    const ctrl = createGame(1545, 'spectator');
    const { sim, actorsMgr: actors } = ctrl;
    const jieyi = sim.settlementById.get('cap_jieyi');
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    for (const s of sim.settlements.filter((x) => !x.is_reserved_slot && (x.tier || 1) >= 4)) {
      sim.ensureSettlementStock(s).grain = 5000;
    }
    jieyi.households = 8;
    jieyi.stability = 5;
    jieyi.nomadBreachHistory = [{ day: 45, combatId: 'prev_1', riders: 150 }, { day: 48, combatId: 'prev_2', riders: 150 }];
    sim.ensureSettlementStock(jieyi).grain = 0;
    sim.totalDays = 50;
    const r = actors.spawnNomadRaider({ campId: camp.id, men: 40, targetId: jieyi.id, raidWaveId: 'jieyi_collapse' });
    const res = actors._plunderNomadTarget(r, jieyi, camp, { isBreachSack: true, combatId: 'cb_jieyi_collapse', totalRiders: 200 });
    assert.equal(res?.collapseResult?.mode, 'major_polity_collapsed', 'Historical major city should enter polityCollapsed');
    assert.equal(sim.nomadCoalitions.filter((c) => c.scope === 'feudal').length, 1, 'Historical polity collapse triggers exactly 1 feudal coalition');
  }

  // 4c) 局部联军组建中遇到 T4+ 倾覆 -> 就地升格复用原战役，绝不重复征召
  {
    const ctrl = createGame(1546, 'spectator');
    const { sim, actorsMgr: actors } = ctrl;
    const huo = sim.getPolityCapital('state_huo');
    const geng = sim.getPolityCapital('state_geng');
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    for (const s of sim.settlements.filter((x) => !x.is_reserved_slot && (x.tier || 1) >= 4)) {
      sim.ensureSettlementStock(s).grain = 5000;
    }
    sim.totalDays = 50;
    const tribeUid = sim.getNomadTribeIdentity(camp).tribeUid;
    const localCol = actors._initiateNomadPunitiveCoalition({
      scope: 'local', victimTown: huo, victimPolity: 'state_huo', tribeUid, campId: camp.id,
    });
    assert.ok(localCol && localCol.scope === 'local' && localCol.phase === 'assembling');
    const unitsBefore = actors.actors.filter((a) => a.nomadResponse?.coalitionId === localCol.id && a.nomadResponse.polity === 'state_huo').length;

    const upgraded = actors._triggerFeudalNomadCoalition({
      victimTownId: geng.id, victimTownUid: geng.entityUid, victimTownName: geng.name,
      victimAnchorId: geng.anchor_id, victimPolity: 'state_geng', victimTier: 4,
      collapseMode: 'dissolved', tribeUid, campId: camp.id,
    });
    assert.equal(upgraded.id, localCol.id, 'Must reuse existing assembling local coalition');
    assert.equal(upgraded.warId, localCol.warId, 'Must reuse same war ledger entry');
    assert.equal(upgraded.scope, 'feudal');
    assert.equal(upgraded.upgradedFromLocal, true);
    assert.equal(sim.nomadCoalitions.length, 1, 'Total coalitions remains 1');
    const unitsAfter = actors.actors.filter((a) => a.nomadResponse?.coalitionId === localCol.id && a.nomadResponse.polity === 'state_huo').length;
    assert.equal(unitsAfter, unitsBefore, 'Existing convener must NOT be double-levied on upgrade');
  }
  console.log('[PASS] Case 4: T4+ 除籍瓦解 / 史实停摆各触发一次诸侯联军 / Q4=A顺位 / 局部升格复用');
}

function test5_WartimeReliefMatrix() {
  const ctrl = createGame(1547, 'spectator');
  const { sim, actorsMgr: actors, ledger } = ctrl;
  const huo = sim.getPolityCapital('state_huo');
  const wei = sim.getPolityCapital('state_wei');     // 及时盟友
  const geng = sim.getPolityCapital('state_geng');   // 迟到转守边/接应
  const yu = sim.getPolityCapital('state_yu');       // 无粮婉拒
  const guo = sim.getPolityCapital('state_guo');     // 忙于本国战事婉拒
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  assert.ok(huo && wei && geng && yu && guo && camp);

  // 清理其它干扰势力只测这四个邻国
  sim.totalDays = 30;
  for (const p of ['state_wei', 'state_geng', 'state_yu', 'state_guo']) {
    sim.formPolityAlliance('state_huo', p);
  }
  const ring = [...sim.bfsGraphDist([huo.anchor_id], false, 14).entries()];
  const scoutTile = ring.find(([, d]) => d === 4)?.[0];
  const nearTile = ring.find(([, d]) => d === 2)?.[0];
  const midFarTile = ring.find(([, d]) => d === 11)?.[0];
  assert.ok(scoutTile && nearTile && midFarTile);

  wei.anchor_id = nearTile;
  geng.anchor_id = midFarTile;
  yu.anchor_id = nearTile;
  guo.anchor_id = nearTile;

  sim.ensureSettlementStock(huo).grain = 1200;
  sim.ensureSettlementStock(wei).grain = 5000;
  sim.ensureSettlementStock(geng).grain = 5000;
  sim.ensureSettlementStock(yu).grain = 0; // 无粮
  sim.ensureSettlementStock(guo).grain = 5000;

  // 让虢国正处于活跃非蛮族战事中（攻秦，不牵连虞国）
  ledger.wars.unshift({
    id: 'war_busy_guo', campaignKey: 'TEST_BUSY_GUO', warKind: 'expansion', title: '虢忙于他战',
    attacker: 'state_guo', status: 'active', started: 20, participants: { state_guo: { losses: 0, inflicted: 0, grain: 0, wealth: 0, salt: 0, objectives: 0 } },
    targets: [{ id: 'town_qin_border', name: '彭衙', defender: 'state_qin', state: 'pending' }], battles: [], talks: [],
  });

  // 真实大军规模的远征（两支 260 骑 = 520 骑，配足行军粮草以确保真实推进围城）
  const u1 = actors.spawnNomadRaider({ campId: camp.id, men: 45, targetId: huo.id });
  const u2 = actors.spawnNomadRaider({ campId: camp.id, men: 45, targetId: huo.id });
  u1.hp = u1.maxHp = 260; u1.nomadMarchFood = 500;
  u2.hp = u2.maxHp = 260; u2.nomadMarchFood = 500;
  u1.provId = scoutTile; u1.path = actors._npcResponseRoute(scoutTile, huo.anchor_id);
  u2.provId = scoutTile; u2.path = actors._npcResponseRoute(scoutTile, huo.anchor_id);

  const goal = { id: huo.id, kind: 'settlement', uid: huo.entityUid, name: huo.name, provId: huo.anchor_id };
  const expedition = { id: 'exp_relief_matrix', goal, campId: camp.id, phase: 'march', marchUntil: 120 };
  sim.nomadExpeditions.push(expedition);
  expedition.warId = ledger.openNomadExpedition(expedition, camp, { site: huo }).id;
  u1.nomadExpeditionId = expedition.id; u1.nomadState = 'expedition';
  u2.nomadExpeditionId = expedition.id; u2.nomadState = 'expedition';

  const huoGrainBefore = sim.ensureSettlementStock(huo).grain;
  actors._stepNpcNomadDefense(expedition, actors._nomadExpeditionTarget(expedition), [u1, u2]);
  const capEm = actors.capitalEmergencies?.[huo.id];
  const huoGrainAfter1 = sim.ensureSettlementStock(huo).grain;
  // 再次调用 _stepNpcNomadDefense 验证绝不重复扣霍邑本城粮草或重复征召
  expedition.nextReliefCheck = 0;
  actors._stepNpcNomadDefense(expedition, actors._nomadExpeditionTarget(expedition), [u1, u2]);
  assert.equal(sim.ensureSettlementStock(huo).grain, huoGrainAfter1, 'Capital mobilization ledger must NOT double-deduct grain');
  assert.ok(capEm || huoGrainAfter1 <= huoGrainBefore);

  const war = ledger.find(expedition.warId);
  const invWei = war.allianceInvites.find((i) => i.ally === 'state_wei');
  const invGeng = war.allianceInvites.find((i) => i.ally === 'state_geng');
  const invYu = war.allianceInvites.find((i) => i.ally === 'state_yu');
  const invGuo = war.allianceInvites.find((i) => i.ally === 'state_guo');

  assert.equal(invWei?.status, 'accepted', 'Timely ally Wei must accept');
  assert.equal(invWei?.missionRole, 'join_battle', 'Timely ally Wei should march to join battle');
  assert.equal(invGeng?.status, 'accepted', 'Slightly late ally Geng should accept border-guard/cover');
  assert.equal(invGeng?.missionRole, 'border_guard', 'Late ally Geng should take border_guard role instead of teleporting');
  assert.equal(invYu?.status, 'refused', 'No-grain ally Yu must refuse');
  assert.match(invYu?.reason || '', /粮/, 'Yu refusal reason must cite grain');
  assert.equal(invGuo?.status, 'refused', 'Busy-in-war ally Guo must refuse');
  assert.match(invGuo?.reason || '', /他战/, 'Guo refusal reason must cite active war');

  // 让魏军真实行军抵城并在围城时入阵
  let weiJoined = false;
  for (let d = 0; d < 20; d++) {
    stepDays(ctrl, 1);
    const cb = actors.getCombatAtProv(huo.anchor_id);
    if (cb && cb.enemyUnits.some((u) => u.warFaction === 'state_wei')) {
      weiJoined = true;
      break;
    }
  }
  assert.ok(weiJoined || war.allianceInvites.find((i) => i.ally === 'state_wei')?.engagedDay != null, 'Timely ally Wei must physically march and join the siege battle');
  console.log('[PASS] Case 5: 战时求援矩阵（及时入阵 / 迟到守边接应 / 无粮婉拒 / 忙战婉拒 / 复用动员账）');
}

function test6_MigrationRescoutAndAborts() {
  // 6a) 营地迁徙按 tribeUid 重侦，不打空旧址、不瞬移
  {
    const ctrl = createGame(1548, 'spectator');
    const { sim, actorsMgr: actors } = ctrl;
    const huo = sim.getPolityCapital('state_huo');
    const wei = sim.getPolityCapital('state_wei');
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    sim.formPolityAlliance('state_huo', 'state_wei');
    sim.ensureSettlementStock(huo).grain = 5000;
    sim.ensureSettlementStock(wei).grain = 5000;
    const ring = [...sim.bfsGraphDist([huo.anchor_id], false, 8).entries()];
    const oldAnchor = ring.find(([, d]) => d === 6)?.[0];
    const newAnchor = ring.find(([tid, d]) => d === 8 && tid !== oldAnchor)?.[0];
    assert.ok(oldAnchor && newAnchor);
    camp.anchor_id = oldAnchor;
    camp.troops = 50;
    sim.totalDays = 40;
    const tribeUid = sim.getNomadTribeIdentity(camp).tribeUid;
    const col = actors._initiateNomadPunitiveCoalition({
      scope: 'local', victimTown: huo, victimPolity: 'state_huo', tribeUid, campId: camp.id,
    });
    // 等待进入 marching（按真实地图行军，邻国约需 36-45 日抵会师点）
    for (let d = 0; d < 60 && col.phase !== 'marching'; d++) stepDays(ctrl, 1);
    assert.equal(col.phase, 'marching', 'Coalition must enter marching phase');
    const prevPos = actors.actors.find((a) => a.nomadResponse?.coalitionId === col.id)?.provId;

    // 模拟营地迁徙到新坐标
    camp.anchor_id = newAnchor;
    stepDays(ctrl, 1);
    assert.equal(col.targetAnchorId, newAnchor, 'Coalition must re-scout and update targetAnchorId to migrated camp');
    assert.ok(col.reScoutCount >= 1, 'reScoutCount must increment');
    const uNow = actors.actors.find((a) => a.nomadResponse?.coalitionId === col.id);
    assert.ok(uNow && uNow.provId !== newAnchor, 'Coalition units must NOT teleport to migrated camp');
    assert.equal(uNow.nomadResponse.dest, newAnchor, 'Coalition units must repath to new camp anchor');
    assert.ok(prevPos != null);
  }

  // 6b) 找不到主帐取消 & 6c) 集结不足取消 & 6d) 期限撤军返乡
  {
    const ctrl = createGame(1549, 'spectator');
    const { sim, actorsMgr: actors } = ctrl;
    const huo = sim.getPolityCapital('state_huo');
    const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
    sim.ensureSettlementStock(huo).grain = 5000;
    sim.totalDays = 40;
    const tribeUid = sim.getNomadTribeIdentity(camp).tribeUid;

    // 6b: 主帐已清空 -> 侦察阶段直接取消，不发兵打空址
    camp.cleared = true;
    const colVanish = actors._initiateNomadPunitiveCoalition({
      scope: 'local', victimTown: huo, victimPolity: 'state_huo', tribeUid, campId: camp.id,
    });
    assert.equal(colVanish.phase, 'cancelled');
    assert.equal(colVanish.outcome, 'camp_vanished');
    assert.equal(actors.actors.filter((a) => a.nomadResponse?.coalitionId === colVanish.id).length, 0);

    // 6c: 集结不足 -> 取消回防，绝不派零散小队送死
    camp.cleared = false;
    camp.troops = 500;
    sim.nomadCoalitions = [];
    const colShort = actors._initiateNomadPunitiveCoalition({
      scope: 'local', victimTown: huo, victimPolity: 'state_huo', tribeUid, campId: camp.id,
    });
    colShort.minQuorumMen = 9999;
    sim.totalDays = colShort.assemblyDeadlineDay;
    actors._stepNomadCoalitions();
    assert.equal(colShort.phase, 'cancelled');
    assert.equal(colShort.outcome, 'insufficient_muster');

    // 6d: 期限撤军返乡并退余粮
    {
      const ctrlT = createGame(1555, 'spectator');
      const huoT = ctrlT.sim.getPolityCapital('state_huo');
      const campT = ctrlT.sim.nomadCamps.find((c) => c.id === 'camp_605');
      ctrlT.sim.ensureSettlementStock(huoT).grain = 5000;
      const ringT = [...ctrlT.sim.bfsGraphDist([huoT.anchor_id], false, 8).entries()];
      campT.anchor_id = ringT.find(([, d]) => d === 8)[0];
      campT.troops = 40;
      ctrlT.sim.totalDays = 40;
      const colTime = ctrlT.actorsMgr._initiateNomadPunitiveCoalition({
        scope: 'local', victimTown: huoT, victimPolity: 'state_huo',
        tribeUid: ctrlT.sim.getNomadTribeIdentity(campT).tribeUid, campId: campT.id,
      });
      for (let d = 0; d < 60 && colTime.phase !== 'marching'; d++) stepDays(ctrlT, 1);
      assert.equal(colTime.phase, 'marching', '6d coalition must enter marching');
      const grainAtHuoBeforeReturn = ctrlT.sim.ensureSettlementStock(huoT).grain;
      ctrlT.sim.totalDays = colTime.campaignDeadlineDay;
      ctrlT.actorsMgr._stepNomadCoalitions();
      assert.equal(colTime.phase, 'closed');
      assert.equal(colTime.outcome, 'timeout_withdrawal');
      const returningUnits = ctrlT.actorsMgr.actors.filter((a) => a.nomadResponse?.coalitionId === colTime.id);
      assert.ok(returningUnits.every((u) => u.nomadResponse.state === 'return'), 'All units must switch to return');
      for (let d = 0; d < 40 && ctrlT.actorsMgr.actors.some((a) => a.nomadResponse?.coalitionId === colTime.id); d++) stepDays(ctrlT, 1);
      assert.ok(ctrlT.sim.ensureSettlementStock(huoT).grain >= grainAtHuoBeforeReturn, 'Remaining grain must be refunded home upon return');
    }
  }
  console.log('[PASS] Case 6: 主帐迁徙重侦(不打空址/不瞬移) / 无营取消 / 集结不足取消 / 期限撤军返乡退粮');
}

function test7_PlayerInvitationEventUIAnd4xAndSaveLoad() {
  const ctrl = createGame(1550, 'solo');
  const { sim, actorsMgr: actors, eventEngine, ledger, saveSlot, loadSlot } = ctrl;
  const site = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(site, 'player'), 'Player should found settlement');

  const huo = sim.getPolityCapital('state_huo');
  const wei = sim.getPolityCapital('state_wei');
  assert.ok(huo && wei);
  sim.adjustSettlementRelScore(huo.id, 60);
  sim.formPolityAlliance('player', 'state_huo');
  sim.setSpeed(4);
  assert.equal(sim.speed, 4, 'Speed should be 4x before invite');

  // 真实触发既有盟友（霍邑）遭他国宣战求援 -> 应通过 evaluateHistoricalAllianceRequests 队列玩家参战邀约
  const war = ledger.declareExpansionWar({
    attacker: 'state_wei',
    originId: wei.id,
    objectiveIds: [huo.id],
    summonAllies: true,
    dispatch: () => true,
  });
  assert.ok(war);
  const pendingBefore = sim.getPendingPlayerWarInvitations();
  assert.equal(pendingBefore.length, 1, 'Existing NPC ally under attack must queue an actionable player invitation');
  const inv = pendingBefore[0];

  // 4× 倍速推进 1 日：必须自动弹出事件弹窗并将倍速停在 0
  eventEngine.stepDay();
  assert.ok(eventEngine.pendingEvent?.isWarInvitation, 'Invitation must pop into dynamic event modal');
  assert.equal(sim.speed, 0, '4x speed must pause immediately when invitation event pops');
  assert.match(eventEngine.pendingEvent.event.desc, new RegExp(huo.name), 'Modal must display inviter');
  assert.match(eventEngine.pendingEvent.event.desc, /回复期限/, 'Modal must display deadline');
  assert.match(eventEngine.pendingEvent.event.desc, /绝不自动征兵|自主/, 'Modal must explain Q3 accept consequence');
  assert.ok(eventEngine.pendingEvent.event.choices.length >= 3, 'Modal must have Accept / Refuse / Defer choices');

  // 1) 测试「稍后处理（暂存待办）」：不视为拒绝，未过期可再打开；读档不重弹
  eventEngine.resolveChoice('defer');
  assert.equal(eventEngine.pendingEvent, null);
  assert.equal(inv.status, 'pending', 'Deferring must NOT refuse invitation');
  assert.equal(inv.deferred, true);
  assert.equal(sim.getPendingPlayerWarInvitations().length, 1, 'Deferred invite stays in pending todo list');

  // 存读档后：绝不重复自动弹窗，绝不默认接受，仍可从待办重新打开
  assert.ok(saveSlot('1', true));
  const ctrlReload = createGame(1551, 'solo');
  assert.ok(ctrlReload.loadSlot('1'));
  ctrlReload.eventEngine.stepDay();
  assert.equal(ctrlReload.eventEngine.pendingEvent, null, 'Reloading a deferred invite must NOT auto-repop');
  assert.equal(ctrlReload.sim.getPendingPlayerWarInvitations()[0]?.status, 'pending', 'Reloading must NOT auto-accept');
  assert.ok(ctrlReload.eventEngine.openPlayerWarInvitation(inv.id), 'Player can reopen unexpired invite from todo entry');

  // 2) 测试「接受」：严格遵守 Q3=A（不代玩家征兵、派兵或扣资源！）
  const grainBefore = ctrlReload.sim.resources.grain;
  const wealthBefore = ctrlReload.sim.resources.wealth;
  const playerArmiesBefore = ctrlReload.actorsMgr.actors.filter((a) => a.faction === 'player' && a.role === 'player_army').length;
  ctrlReload.eventEngine.resolveChoice(0);
  const invReloaded = ctrlReload.sim.playerWarInvitations.find((x) => x.id === inv.id);
  assert.equal(invReloaded.status, 'accepted');
  assert.equal(ctrlReload.sim.resources.grain, grainBefore, 'Accepting invite must NOT deduct player grain');
  assert.equal(ctrlReload.sim.resources.wealth, wealthBefore, 'Accepting invite must NOT deduct player wealth');
  assert.equal(ctrlReload.actorsMgr.actors.filter((a) => a.faction === 'player' && a.role === 'player_army').length, playerArmiesBefore, 'Accepting invite must NOT auto-dispatch player armies');
  assert.equal(ctrlReload.sim.getPendingPlayerWarInvitations().length, 0);

  // 3) 测试「拒绝」分支
  const invRefuse = sim.queuePlayerWarInvitation({
    kind: 'nomad_punitive_local',
    dedupKey: 'test_refuse_inv',
    inviterPolity: 'state_huo',
    inviterSeatId: huo.id,
    inviterName: huo.name,
    title: '测试婉拒邀约',
    reason: '测试婉拒',
    rallyName: huo.name,
    replyDays: 10,
  });
  assert.ok(eventEngine.openPlayerWarInvitation(invRefuse.id));
  eventEngine.resolveChoice(1);
  assert.equal(invRefuse.status, 'refused');

  // 4) 测试逾期过期：绝不默认接受
  const invExp = sim.queuePlayerWarInvitation({
    kind: 'nomad_relief',
    dedupKey: 'test_expire_inv',
    inviterPolity: 'state_huo',
    inviterSeatId: huo.id,
    inviterName: huo.name,
    title: '测试逾期邀约',
    reason: '测试逾期',
    replyDays: 5,
  });
  sim.totalDays = invExp.deadlineDay + 1;
  sim.expirePlayerWarInvitations();
  assert.equal(invExp.status, 'expired', 'Expired invitation must become expired, never accepted');
  console.log('[PASS] Case 7: 玩家参战邀约事件 UI（4×暂停 / 稍后暂存待办 / 重开 / 读档防重弹 / 接受不代兵扣粮 / 拒绝 / 逾期）');
}

function test8_LegacySaveCompatibilityAndMidCampaignReload() {
  const ctrl = createGame(1552, 'solo');
  const { sim, actorsMgr: actors, ledger } = ctrl;
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));

  // 8a) 构造缺少全部 v0.1.5.4 字段的旧档（模拟 v0.1.5.3 存档）
  const legacySimState = sim.exportState();
  delete legacySimState.tempNomadPacts;
  delete legacySimState.nomadRaidIncidentLog;
  delete legacySimState.nomadCoalitions;
  delete legacySimState.nomadCoalitionSeq;
  delete legacySimState.nomadCoalitionCollapseKeys;
  delete legacySimState.playerWarInvitations;
  delete legacySimState.playerWarInviteSeq;

  const ctrlOld = createGame(1553, 'solo');
  assert.ok(ctrlOld.sim.importState(legacySimState), 'Legacy save without v0.1.5.4 fields must load cleanly');
  assert.deepEqual(ctrlOld.sim.nomadCoalitions, []);
  assert.deepEqual(ctrlOld.sim.playerWarInvitations, []);
  assert.deepEqual(ctrlOld.sim.tempNomadPacts, {});

  // 8b) 跨一次求援/联军结算存读档不重复触发
  const huo = sim.getPolityCapital('state_huo');
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  sim.ensureSettlementStock(huo).grain = 5000;
  const tribeUid = sim.getNomadTribeIdentity(camp).tribeUid;
  const col = actors._initiateNomadPunitiveCoalition({
    scope: 'local', victimTown: huo, victimPolity: 'state_huo', tribeUid, campId: camp.id,
  });
  assert.ok(col);
  const snapSim = sim.exportState();
  const snapActors = actors.exportActorsState();
  const snapLedger = ledger.export();

  const ctrlMid = createGame(1554, 'solo');
  assert.ok(ctrlMid.sim.importState(snapSim));
  assert.ok(ctrlMid.actorsMgr.importActorsState(snapActors));
  ctrlMid.ledger.reset(snapLedger);
  assert.equal(ctrlMid.sim.nomadCoalitions.length, 1);
  // 再次推进不重复新建联军
  stepDays(ctrlMid, 5);
  assert.equal(ctrlMid.sim.nomadCoalitions.length, 1, 'Save/load mid-campaign must NOT duplicate coalition');
  console.log('[PASS] Case 8: 本地旧档空字段兼容 + 跨联军存读档不重复触发');
}

function main() {
  test1_RaidCountingAnd270Window();
  test2_LocalCoalitionRealMarchAndAttackCorrectCamp();
  test3_T3CollapseAndT4SurvivingNoFeudal();
  test4_T4PlusTwoCollapseModesAndUpgradeReuse();
  test5_WartimeReliefMatrix();
  test6_MigrationRescoutAndAborts();
  test7_PlayerInvitationEventUIAnd4xAndSaveLoad();
  test8_LegacySaveCompatibilityAndMidCampaignReload();
  console.log('=== ALL v0.1.5.4 COALITION & INVITE ACCEPTANCE TESTS PASSED (8/8) ===');
}

main();
