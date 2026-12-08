'use strict';
const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);
const { sim, actorsMgr: a, ledger } = HedongHUD.createGameController('farm', 'normal', 'spectator');
sim.totalDays = 369;
const huo = sim.getPolityCapital('state_huo'), wei = sim.getPolityCapital('state_wei');
const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
assert.ok(huo && wei && camp);
const ring = sim.bfsGraphDist([huo.anchor_id], false, 4);
assert.equal(ring.get(5063), 2);
wei.anchor_id = 5063;
sim.formPolityAlliance('state_huo', 'state_wei');
sim.ensureSettlementStock(wei).grain = 5000;
sim.ensureSettlementStock(huo).grain = 5000;
const goal = { id: huo.id, kind: 'settlement', uid: huo.entityUid, name: huo.name, provId: huo.anchor_id };
const ex = { id: 'immediate_ho_test', campId: camp.id, phase: 'march', goal, marchUntil: 500, reliefRequested: true, reliefAskedPolities: ['state_wei'] };
const wave = {
  id: 'real_siege_test_raider', name: 'Northern test cavalry', unitKey: 'unit_nomad', role: 'nomad_raider', faction: 'di_tribes',
  sourceCampId: camp.id, nomadExpeditionId: ex.id, nomadState: 'expedition', provId: huo.anchor_id, hp: 420, maxHp: 420, morale: 85, maxMorale: 85, nomadMarchFood: 300, path: [],
};
a.actors.push(wave);
sim.nomadExpeditions.push(ex);
ex.warId = ledger.openNomadExpedition(ex, camp, { site: huo }).id;
ledger.recordWarAllianceInvite(ex.warId, {
  day: sim.totalDays - 5, requester: 'state_huo', ally: 'state_wei', targetId: huo.id, status: 'refused', reason: 'too far',
});
assert.ok(a._beginVillageSiege(wave, huo, null, { warId: ex.warId, allowPlayerTarget: true, defender: huo.owner }));
const combat = a.getCombatAtProv(huo.anchor_id);
assert.ok(combat);
const playerGarrisonBefore = combat.enemyUnits.reduce((n, u) => n + u.liveHp, 0);

// 1. Reopen prior refusal during actual city siege -> preserves old refused AND records new accepted task
a._stepNpcNomadDefense(ex, a._nomadExpeditionTarget(ex, [wave]), [wave], combat);
let invites = ledger.find(ex.warId).allianceInvites;
const refusedWei = invites.find((i) => i.ally === 'state_wei' && i.status === 'refused');
const acceptedWeiList = invites.filter((i) => i.ally === 'state_wei' && i.status === 'accepted');
assert.ok(refusedWei, 'Old refused record must be preserved');
assert.equal(acceptedWeiList.length, 1, 'Exactly one new accepted relief task should be created');
const taskWei = acceptedWeiList[0];
assert.ok(taskWei.taskId && taskWei.targetId === huo.id && taskWei.campaignId === ex.id, 'Accepted entry must link campaignId, targetId and taskId');

const spawned = a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei');
assert.ok(spawned.length && spawned.every((u) => u.provId === wei.anchor_id && u.path.length > 0 && u.nomadResponse.reliefTaskId === taskWei.taskId));
assert.equal(combat.enemyUnits.reduce((n, u) => n + u.liveHp, 0), playerGarrisonBefore, 'allied aid does not teleport');

// 2. Step next day (still marching) -> no duplicate actor or duplicate invite
sim.totalDays += 1;
a.stepDay();
a._stepNpcNomadDefense(ex, a._nomadExpeditionTarget(ex, [wave]), [wave], combat);
assert.equal(a.actors.filter((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei').length, spawned.length);
assert.equal(ledger.find(ex.warId).allianceInvites.filter((i) => i.ally === 'state_wei' && i.status === 'accepted').length, 1);

// 3. March until Wei physically arrives and enters siege combat
let arrivedAndJoinedDay = null;
for (let d = 0; d < 12; d++) {
  sim.totalDays += 1;
  a.stepDay();
  if ((a.combats || []).length > 0) a._tickCombatDay();
  const cb = a.getCombatAtProv(huo.anchor_id);
  const wUnit = a.actors.find((u) => u.nomadResponse?.id === ex.id && u.nomadResponse.polity === 'state_wei');
  if (cb && wUnit && a.isActorInCombat(wUnit.id)) {
    arrivedAndJoinedDay = sim.totalDays;
    break;
  }
}
assert.ok(arrivedAndJoinedDay != null, 'Wei relief unit must march and physically join the siege battle');
assert.equal(refusedWei.arrivedDay, undefined, 'Old refused record must NOT receive arrivedDay');
assert.equal(refusedWei.engagedDay, undefined, 'Old refused record must NOT receive engagedDay');
assert.ok(taskWei.arrivedDay != null && taskWei.arrivedDay <= arrivedAndJoinedDay, 'New accepted task must record arrivedDay');
assert.equal(taskWei.engagedDay, arrivedAndJoinedDay, 'New accepted task must record engagedDay');

// 4. Repeat update on same event/day -> idempotent timestamps & count
const savedArrived = taskWei.arrivedDay;
const savedEngaged = taskWei.engagedDay;
ledger.updateWarAllianceInvite(ex.warId, 'state_wei', { arrivedDay: sim.totalDays + 5, engagedDay: sim.totalDays + 5 }, {
  taskId: taskWei.taskId, campaignId: ex.id, targetId: huo.id,
});
assert.equal(taskWei.arrivedDay, savedArrived, 'Repeated event must not overwrite arrivedDay');
assert.equal(taskWei.engagedDay, savedEngaged, 'Repeated event must not overwrite engagedDay');
assert.equal(refusedWei.arrivedDay, undefined);
assert.equal(refusedWei.engagedDay, undefined);

// 5. Withdrawal after engagement preserves engagedDay + records withdrewDay cleanly on taskWei only
ledger.updateWarAllianceInvite(ex.warId, 'state_wei', { withdrewDay: sim.totalDays + 2, outcome: 'withdrew' }, {
  taskId: taskWei.taskId, campaignId: ex.id, targetId: huo.id,
});
assert.equal(taskWei.engagedDay, savedEngaged);
assert.equal(taskWei.withdrewDay, sim.totalDays + 2);
assert.equal(refusedWei.withdrewDay, undefined);

console.log('PASS city siege relief retry: old refused preserved, task-linked march/arrival/engage/withdraw accurate & idempotent');
