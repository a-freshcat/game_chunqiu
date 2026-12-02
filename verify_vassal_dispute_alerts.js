'use strict';

const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless.js');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function createGame() {
  let seed = 9701;
  Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
  const game = HedongHUD.createGameController('farm', 'easy', 'solo');
  const { sim } = game;
  const home = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
  home.tier = 2;
  home.households = 30;
  sim.households.external += 15;
  sim.prestige = 160;
  return { ...game, home };
}

function recruitWenxi(game) {
  const { sim } = game;
  const village = sim.settlementById.get('v_wenxi');
  const origin = sim.getSuzerainSettlement(village);
  const formerOwner = village.owner;
  sim.adjustSettlementRelScore(village.id, 100);
  sim.adjustSettlementRelScore(origin.id, 90);
  assert.match(sim.canVassalizePeacefully(village.id).nominalWarning, /30 日/);
  const result = sim.vassalizePeacefully(village.id);
  assert.equal(result.ok, true, result.msg);
  const dispute = sim.vassalDisputes[village.id];
  assert.equal(dispute.replyBy - sim.totalDays, 30);
  return { village, origin, formerOwner, dispute };
}

{
  const game = createGame();
  const { sim } = game;
  const { village, origin, formerOwner } = recruitWenxi(game);
  const saved = sim.exportState();
  sim.importState(saved);
  assert.equal(sim.vassalDisputes[village.id].originId, origin.id);
  assert.equal(sim.answerVassalDispute(village.id, 'return').ok, true);
  const restored = sim.settlementById.get(village.id);
  assert.equal(restored.owner, formerOwner);
  assert.equal(restored.protectorId, origin.id);
  assert.equal(sim.isDirectForeignVassal(restored), false);
  assert.equal(sim.answerVassalDispute(village.id, 'return').ok, false);
}

{
  const game = createGame();
  const { sim } = game;
  const { village, dispute } = recruitWenxi(game);
  const terms = sim.getVassalDisputeTerms(dispute);
  const wealth = sim.resources.wealth;
  assert.equal(sim.answerVassalDispute(village.id, 'pay').ok, true);
  assert.equal(sim.resources.wealth, wealth - terms.wealth);
  assert.equal(village.owner, 'player');
  assert.equal(sim.answerVassalDispute(village.id, 'pay').ok, false);
}

{
  const game = createGame();
  const { sim, ledger } = game;
  const { dispute, origin, village } = recruitWenxi(game);
  sim.ensureSettlementStock(origin).grain = 0;
  sim.totalDays = dispute.replyBy - 1;
  sim.stepVassalDisputes();
  assert.equal(dispute.phase, 'reply');
  sim.totalDays++;
  sim.stepVassalDisputes();
  assert.equal(dispute.phase, 'deferred');
  assert.match(dispute.reason, /存粮不足/);
  assert.equal(ledger.wars.length, 0);
  sim.totalDays = dispute.retryDay;
  sim.stepVassalDisputes();
  assert.equal(sim.vassalDisputes[village.id], undefined);
  assert.equal(village.owner, 'player');
}

for (const outcome of ['win', 'lose']) {
  const game = createGame();
  const { sim, actorsMgr, ledger } = game;
  const { village, origin, dispute } = recruitWenxi(game);
  sim.ensureSettlementStock(origin).grain = 5000;
  assert.equal(sim.answerVassalDispute(village.id, 'refuse').ok, true);
  const war = ledger.find(dispute.warId);
  assert.ok(war, dispute.reason);
  assert.equal(war.targets[0].id, village.id);
  if (outcome === 'lose') {
    game.home.tier = 6;
    game.home.households = 850;
    sim.households.external += 820;
    actorsMgr.actors.push({
      id: 'player_defender_fixture', name: '闻喜援军', role: 'player_army', faction: 'player',
      unitKey: 'unit_inf_bronze', provId: village.anchor_id, hp: 120, maxHp: 120, archerCount: 60,
      morale: 95, maxMorale: 95, path: [], stepProgress: 0, originSettlementId: game.home.id,
    });
  }
  for (let i = 0; i < 160 && war.status === 'active'; i++) {
    sim.totalDays++;
    actorsMgr.stepDay();
  }
  assert.ok(war.battles.some((battle) => battle.target === village.id), 'Army must reach the player-owned village and start a siege.');
  assert.equal(war.status, 'closed');
  assert.equal(sim.vassalDisputes[village.id], undefined);
  if (outcome === 'win') assert.equal(village.protectorId, origin.id);
  else assert.equal(village.owner, 'player', JSON.stringify({ battles: war.battles, events: sim.events.slice(0, 12) }));
}

{
  const { sim, home } = createGame();
  sim.ensureSaltGuideState().tradeSaltTotal = 46;
  sim.resources.salt = 16;
  const guide = sim.getSaltGuidanceStatus();
  assert.equal(guide.stage, 'shortage');
  assert.equal(guide.showBanner, true);
  sim.day = 45;
  sim.plannedFloodLevel = 0;
  assert.equal(sim.checkSpringFloodWarning(), null);
  sim.floodWarningShownYear = 0;
  sim.plannedFloodLevel = 1;
  assert.equal(sim.getTileFloodStage(sim.provById.get(home.anchor_id), 1), 0);
  assert.equal(sim.checkSpringFloodWarning(), null);
  const routeTile = [...sim.provById.values()].find((tile) => sim.getTileFloodStage(tile, 1) > 0);
  const caravan = {
    id: 'flood_caravan_fixture', name: '试行商队', role: 'player_caravan',
    provId: home.anchor_id, caravanState: 'outbound', path: [routeTile.id],
  };
  sim._actorsMgr.actors.push(caravan);
  sim.floodWarningShownYear = 0;
  assert.equal(sim.checkSpringFloodWarning().caravans[0].id, caravan.id);
  assert.equal(sim._actorsMgr.recallFloodExposedCaravan(caravan.id), true);
  assert.equal(caravan.caravanState, 'returning');
}

console.log('PASS vassal dispute settlement, deferral, orders, siege, save, salt and flood alerts');
