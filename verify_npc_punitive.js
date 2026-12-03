'use strict';

const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless.js');
const { runCases } = require('./regression/cases.js');
const { assertRejectedSave } = require('./regression/save-fixture.js');
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function game(seed = 505, mode = 'spectator') {
  Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
  return HedongHUD.createGameController('farm', 'easy', mode);
}

function putAt(army, provId) {
  Object.assign(army, { provId, path: [], stepProgress: 0 });
}

const campaignUnits = (actors) => actors.actors.filter((a) => a.nomadResponse && a.nomadResponse.kind !== 'relief');
const reliefUnits = (actors) => actors.actors.filter((a) => a.nomadResponse?.kind === 'relief');

function checkMusterAndReturn() {
  const { sim, actorsMgr: actors } = game();
  const home = sim.getPolityCapital('state_huo');
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  const stock = sim.ensureSettlementStock(home);
  const nearby = [...sim.bfsGraphDist([home.anchor_id], false, 4).keys()];
  camp.anchor_id = nearby.at(-1);
  camp.troops = 150;
  sim.totalDays = 20;
  actors._stepTownPurgeAI();
  assert.equal(campaignUnits(actors).length, 0, 'No seasonal war without a culprit.');
  actors._recordNpcNomadThreat('state_huo', camp.id, 1);
  actors._stepTownPurgeAI();
  assert.equal(campaignUnits(actors).length, 0, 'Occasional harassment does not trigger invasion.');
  actors._recordNpcNomadThreat('state_huo', camp.id, 5);
  const cap = sim.getSettlementMaxArmyCap(home);
  const priorDeployed = actors.getDeployedMenForSettlement(home.id);
  stock.grain = 0;
  actors._stepTownPurgeAI();
  assert.equal(campaignUnits(actors).length, 0, 'Home food has priority.');
  stock.grain = 5000;
  actors._stepTownPurgeAI();
  const army = campaignUnits(actors)[0];
  assert.ok(army?.hp >= 100, 'A substantial target requires a substantial army.');
  assert.ok(army.hp + priorDeployed <= cap - Math.max(50, Math.ceil(cap * 0.30)));
  assert.ok(stock.grain < 5000);
  sim.totalDays += 5;
  actors._stepTownPurgeAI();
  assert.equal(new Set(campaignUnits(actors).map((a) => a.nomadResponse.id)).size, 1);
  const roundTrip = sim.exportState();
  const restored = game();
  assert.ok(restored.sim.importState(roundTrip));
  assert.ok(restored.actorsMgr.importActorsState(actors.exportActorsState()));
  assert.deepEqual(restored.sim.npcNomadThreats, sim.npcNomadThreats);
  assert.equal(campaignUnits(restored.actorsMgr)[0]?.nomadResponse.id, army.nomadResponse.id);

  const households = camp.households;
  const tribeStock = sim.ensureNomadStock(camp);
  tribeStock.grain = 10000;
  tribeStock.wealth = 10000;
  for (const unit of campaignUnits(actors)) putAt(unit, camp.anchor_id);
  actors._stepNpcResponses();
  const evacuees = sim.pendingNpcRefugeeSpawns.filter((r) => r.sourceCampId === camp.id);
  assert.equal(evacuees[0].households, Math.round(households / 2));
  assert.equal(camp.households + evacuees.reduce((n, r) => n + r.households, 0), households);
  assert.ok(evacuees[0].provisions.rations > 0 && tribeStock.grain < 10000);
  assert.ok(!camp.cleared && camp.suppressedUntilDay > sim.totalDays);
  assert.equal(army.nomadResponse.state, 'return');
  putAt(army, home.anchor_id);
  actors._stepNpcResponses();
  assert.ok(!actors.actors.includes(army));
  assert.equal(actors.getDeployedMenForSettlement(home.id), priorDeployed);
}

function checkCampCollapse() {
  const { sim, actorsMgr: actors } = game(506);
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  const households = camp.households;
  sim.ensureNomadStock(camp).grain = 0;
  actors._breachNomadCamp(camp, 300);
  assert.equal(camp.cleared, true);
  assert.equal(camp.households, 0);
  const displaced = sim.pendingNpcRefugeeSpawns.filter((r) => r.sourceCampId === camp.id);
  assert.equal(displaced.reduce((n, r) => n + r.households, 0), households);
  assert.ok(displaced.every((r) => r.provisions.rations === 0));
}

function checkRelief(eligibility) {
  const { sim, actorsMgr: actors } = game(507);
  const site = sim.getPolityCapital('state_huo');
  const helper = sim.getPolityCapital('state_wei');
  assert.ok(site && helper);
  const camp = sim.nomadCamps.find((c) => c.id === 'camp_605');
  const space = [...sim.bfsGraphDist([site.anchor_id], false, 5).entries()];
  const scoutTile = space.filter(([, distance]) => distance === 5)[0][0];
  const aidTile = space.filter(([, distance]) => distance === 1)[0][0];
  helper.anchor_id = aidTile;
  sim.totalDays = 20;
  sim.adjustPolityRelation('state_huo', 'state_wei', -sim.getPolityRelation('state_huo', 'state_wei'));
  if (eligibility === 'allied') sim.formPolityAlliance('state_huo', 'state_wei');
  if (eligibility === 'friendly' || eligibility === 'noFood') sim.adjustPolityRelation('state_huo', 'state_wei', 40);
  if (eligibility === 'sharedThreat') actors._recordNpcNomadThreat('state_wei', camp.id, 3);
  sim.ensureSettlementStock(helper).grain = eligibility === 'noFood' ? 0 : 5000;
  const lead = actors.spawnNomadRaider({ campId: camp.id, men: 400 });
  assert.ok(lead);
  putAt(lead, scoutTile);
  const goal = { id: site.id, kind: 'settlement', uid: site.entityUid, name: site.name, provId: site.anchor_id };
  const expedition = { id: 'test_huo_relief', goal, campId: camp.id, phase: 'march', marchUntil: 100 };
  sim.nomadExpeditions.push(expedition);
  expedition.warId = sim.warLedger.openNomadExpedition(expedition, camp, { site }).id;
  lead.nomadExpeditionId = expedition.id;
  actors._stepNpcNomadDefense(expedition, actors._nomadExpeditionTarget(expedition), [lead]);
  assert.equal(expedition.reliefRequested, true);
  const aid = reliefUnits(actors).find((a) => a.nomadResponse.polity === 'state_wei');
  if (eligibility === 'noFood') {
    assert.equal(aid, undefined);
    return;
  }
  assert.ok(aid?.hp >= 8);
  const readyBefore = actors.getDeployedMenForSettlement(helper.id);
  for (const unit of [lead, ...reliefUnits(actors)]) putAt(unit, site.anchor_id);
  assert.ok(actors._beginVillageSiege(lead, site, null, { warId: expedition.warId, defender: site.owner }));
  const combat = actors.getCombatAtProv(site.anchor_id);
  actors._stepNpcNomadDefense(expedition, actors._nomadExpeditionTarget(expedition), [lead], combat);
  assert.ok(combat.enemyUnits.some((a) => a.id === aid.id));
  assert.ok(sim.warLedger.find(expedition.warId).battles[0].participants.includes('state_wei'));
  assert.ok(actors.getDeployedMenForSettlement(helper.id) >= readyBefore);
  assert.ok(expedition.reliefPolities.includes('state_wei'));
  actors._endNomadExpedition(expedition, [lead], '试验解围');
  assert.ok(sim.npcNomadThreats.state_wei[camp.id].score >= 5);
}

function checkReliefRepeat() {
  const { sim, actorsMgr: actors } = game(508);
  const seat = sim.getPolityCapital('state_huo');
  const stock = sim.ensureSettlementStock(seat);
  const expedition = { id: 'same_relief_order', kind: 'relief', polity: seat.owner, dest: seat.anchor_id, due: 20 };
  stock.grain = 1000;
  const quote = [{ seat, men: 24, grain: 20, stock, route: [] }];
  actors._dispatchNpcResponse(quote, expedition);
  actors._dispatchNpcResponse(quote, expedition);
  assert.equal(reliefUnits(actors).length, 1, 'Repeating an order for the same seat does not create two units with the same id.');
  assert.equal(stock.grain, 980, 'The same order costs grain once.');
}

function checkDuplicateActorSave() {
  const { sim, actorsMgr: actors, saveSlot, loadSlot, destroy } = game(509, 'solo');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  assert.ok(saveSlot('1', true));
  const saved = JSON.parse(localStorage.getItem('hedong_v5_save_1'));
  assert.ok(saved.actors.actors.length > 0);
  saved.actors.actors.push(structuredClone(saved.actors.actors[0]));
  function readLiveState() {
    const { savedAt, ...state } = sim.exportState();
    return { sim: state, actors: actors.exportActorsState() };
  }
  try {
    assertRejectedSave(loadSlot, '2', saved, readLiveState, 'Duplicate actor ids must not load and count the same army twice.');
    assert.match(document.getElementById('game-toast').textContent, /读档中止/);
  } finally {
    destroy();
  }
}

runCases({
  'muster-return': checkMusterAndReturn,
  'camp-collapse': checkCampCollapse,
  'friendly-relief': () => checkRelief('friendly'),
  'allied-relief': () => checkRelief('allied'),
  'shared-threat-relief': () => checkRelief('sharedThreat'),
  'no-food-relief': () => checkRelief('noFood'),
  'repeat-relief': checkReliefRepeat,
  'duplicate-actor-save': checkDuplicateActorSave,
});
console.log('PASS NPC expedition cases');
