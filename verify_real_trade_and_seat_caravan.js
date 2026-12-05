'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
const root = path.join(__dirname, 'mvp_web');
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/events_v5_108.js',
  'data/companion_start.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/war_ledger.js',
  'js/companion_campaign.js',
]) {
  const full = path.join(root, file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

function makeSandboxWorld() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy', { companionSandbox: true, companionRoute: 'farm' });
  const playerTile = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(playerTile, 'player'));
  const actors = new HedongActors.ActorsManager(sim, null);
  const events = new HedongEvents.EventEngine(sim, actors, null);
  const ledger = new HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  const camp = new HedongCompanion.SandboxCompanionCampaign(sim, actors, events, ledger, {
    personaCard: { name: '艾豆', style: '稳健经营' },
    controlMode: 'bridge',
  });
  const aiCands = sim.getSeatFoundingCandidates('companion', { limit: 6 });
  assert.ok(aiCands.length > 0);
  const placed = camp.execute('companion', { id: 'found_settlement', target: aiCands[0].tileId, name: '艾豆邑' });
  assert.ok(placed.ok, placed.message);
  return { sim, actors, camp };
}

// 1. Player caravan arrival: normal NPC conservation + zero-stock abort (no void goods!)
{
  const { sim, actors } = makeSandboxWorld();
  const jieyi = sim.settlementById.get('cap_jieyi');
  const stBefore = { ...sim.ensureSettlementStock(jieyi) };
  sim.resources.grain = 500;
  sim.resources.wealth = 200;

  const disp = actors.dispatchPlayerCaravan('cap_jieyi', { sellKey: 'grain', buyKey: 'wealth' });
  assert.ok(disp.ok, disp.msg);
  const caravan = disp.caravan;
  const spec = caravan.tradeSpec;
  const pGrainAfterSend = sim.resources.grain;
  const pWealthBeforeReturn = sim.resources.wealth;

  // Simulate instant arrival at destination
  caravan.provId = jieyi.anchor_id;
  caravan.path = [];
  const res = actors._applyCaravanArrivalStockTrade(caravan, jieyi, false);
  assert.equal(res.executed, true);
  assert.equal(jieyi.stock.grain, Number((stBefore.grain + spec.cost).toFixed(1)));
  assert.equal(jieyi.stock.wealth, Number((stBefore.wealth - spec.gain).toFixed(1)));
  assert.equal(pGrainAfterSend, 500 - spec.cost);

  // Zero-stock arrival MUST abort & refund, NEVER create void goods
  const zeroTarget = sim.settlements.find((s) => !s.is_reserved_slot && s.id !== sim.playerSettlementId
    && s.id !== sim.companionSeat.settlementId && s.id !== 'cap_jieyi' && s.kind !== 'bandit');
  assert.ok(zeroTarget);
  const zSt = sim.ensureSettlementStock(zeroTarget);
  zSt.salt = 50;
  const disp2 = actors.dispatchPlayerCaravan(zeroTarget.id, { sellKey: 'grain', buyKey: 'salt' });
  assert.ok(disp2.ok, disp2.msg);
  // Target salt runs dry while caravan is in transit
  zSt.salt = 0;
  const zGrainBefore = zSt.grain;
  const resZero = actors._applyCaravanArrivalStockTrade(disp2.caravan, zeroTarget, false);
  assert.equal(resZero.executed, false);
  assert.equal(resZero.outOfStock, true);
  assert.equal(disp2.caravan.abortedRefund, true);
  assert.equal(disp2.caravan.tradeSpec.gain, 0);
  assert.equal(zSt.grain, zGrainBefore, 'NPC should not receive grain when trade aborted due to 0 stock');
  console.log('[PASS] 1. Normal NPC stock conservation + zero-stock abort prevents void goods');
}

// 2. Companion seat stock bidirectional sync (caravan + giftGrain + giftWealth + snapshot no-clobber)
{
  const { sim, actors } = makeSandboxWorld();
  const compS = sim.settlementById.get(sim.companionSeat.settlementId);
  assert.ok(compS);
  const g0 = sim.companionSeat.resources.grain;
  const w0 = sim.companionSeat.resources.wealth;

  sim.resources.grain = 600;
  sim.resources.wealth = 300;
  assert.ok(sim.giftGrainToVillage(compS.id).ok);
  assert.equal(sim.companionSeat.resources.grain, g0 + 80);
  assert.equal(compS.stock.grain, g0 + 80);

  const wg = sim.giftWealthToVillage(compS.id, 'light');
  assert.ok(wg.ok);
  assert.equal(sim.companionSeat.resources.wealth, w0 + wg.cost);
  assert.equal(compS.stock.wealth, w0 + wg.cost);

  // Player caravan trade with companion seat
  const compGrainBefore = sim.companionSeat.resources.grain;
  const compWealthBefore = sim.companionSeat.resources.wealth;
  const disp = actors.dispatchPlayerCaravan(compS.id, { sellKey: 'grain', buyKey: 'wealth' });
  assert.ok(disp.ok, disp.msg);
  const spec = disp.caravan.tradeSpec;
  const tr = actors._applyCaravanArrivalStockTrade(disp.caravan, compS, false);
  assert.equal(tr.executed, true);
  assert.equal(sim.companionSeat.resources.grain, compGrainBefore + spec.cost);
  assert.equal(sim.companionSeat.resources.wealth, compWealthBefore - spec.gain);
  // Snapshot sync must NOT revert the trade!
  sim._syncCompanionSettlementSnapshot();
  assert.equal(compS.stock.grain, compGrainBefore + spec.cost);
  assert.equal(compS.stock.wealth, compWealthBefore - spec.gain);
  console.log('[PASS] 2. Companion seat bidirectional stock sync survives snapshot refresh');
}

// 3. Player custom export policy (floor + block-sell) governs AI/companion & nomad trade
{
  const { sim, actors, camp } = makeSandboxWorld();
  sim.resources.grain = 1000;
  sim.resources.wealth = 500;
  sim.resources.salt = 100;

  // Set grain floor = 800 -> only 200 tradable; block wealth completely
  sim.setPlayerExportRule('grain', { allowSell: true, floor: 800 });
  sim.setPlayerExportRule('wealth', { allowSell: false, floor: 0 });
  assert.equal(sim.getPlayerTradableSurplus('grain'), 200);
  assert.equal(sim.getPlayerTradableSurplus('wealth'), 0);

  const ps = sim.settlementById.get(sim.playerSettlementId);
  sim.companionSeat.resources.wealth = 300;
  sim.companionSeat.resources.grain = 300;
  const qBlockedWealth = sim.computeSeatTradeQuote('companion', { targetObj: ps, sellKey: 'grain', buyKey: 'wealth' });
  assert.equal(qBlockedWealth.ok, false);
  assert.equal(qBlockedWealth.blockedByPolicy, true);

  // Set salt floor = 95 (only 5 tradable) -> companion buying salt from player capped at 5
  sim.setPlayerExportRule('salt', { allowSell: true, floor: 95 });
  assert.equal(sim.getPlayerTradableSurplus('salt'), 5);
  const qSalt = sim.computeSeatTradeQuote('companion', { targetObj: ps, sellKey: 'wealth', buyKey: 'salt' });
  assert.ok(qSalt.ok, qSalt.reason);
  assert.ok(qSalt.gain <= 5, `Expected gain <= 5, got ${qSalt.gain}`);

  // Save & restore exportPolicy round-trip
  const saved = sim.exportState();
  const sim2 = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(saved));
  assert.equal(sim2.getPlayerExportRule('grain').floor, 800);
  assert.equal(sim2.getPlayerExportRule('wealth').allowSell, false);

  // Nomad barter respects real nomad stock + player grain policy
  const bandIdx = sim.nomadCamps.findIndex((c) => !c.cleared && (c.nomadType === 'nomad_band' || c.tier === 1));
  if (bandIdx >= 0) {
    const nc = sim.nomadCamps[bandIdx];
    const nSt = sim.ensureNomadStock(nc);
    nSt.wealth = 10;
    nSt.salt = 3;
    const nGrain0 = nSt.grain;
    sim.setPlayerExportRule('grain', { allowSell: false });
    assert.equal(sim.tradeWithNomadBand(bandIdx).ok, false);
    sim.setPlayerExportRule('grain', { allowSell: true, floor: 800 });
    const nb = sim.tradeWithNomadBand(bandIdx);
    assert.ok(nb.ok, nb.msg);
    assert.equal(nb.wealth, 10);
    assert.equal(nb.salt, 3);
    assert.equal(nSt.wealth, 0);
    assert.equal(nSt.salt, 0);
    assert.equal(nSt.grain, nGrain0 + 25);
  }
  console.log('[PASS] 3. Player export policy (floor & block-sell), save round-trip, and real nomad barter');
}

// 4. External bridge companion seat dispatches salt-buying caravan and settles real stock
{
  const { sim, actors, camp } = makeSandboxWorld();
  const jieyi = sim.settlementById.get('cap_jieyi');
  // Make Jieyi explored for companion seat
  sim.companionSeat.exploredProvIds = [...new Set([...(sim.companionSeat.exploredProvIds || []), jieyi.anchor_id])];
  sim.companionSeat.resources.salt = 10;
  sim.companionSeat.resources.wealth = 180;
  sim._syncCompanionSettlementSnapshot();

  const packet = camp.buildBridgeStatePacket('manual_tick');
  const saltActIdx = packet.view.actions.findIndex((a) => a.id === 'dispatch_caravan' && a.buyKey === 'salt');
  assert.ok(saltActIdx >= 0, 'Expected a dispatch_caravan salt-buying action in bridge packet');

  const saltBefore = sim.companionSeat.resources.salt;
  const wealthBefore = sim.companionSeat.resources.wealth;
  const targetId = packet.view.actions[saltActIdx].target;
  const targetS = sim.settlementById.get(targetId);
  const targetSaltBefore = targetS.id === sim.playerSettlementId ? sim.resources.salt : sim.ensureSettlementStock(targetS).salt;

  const receipt = camp.applyBridgeCommand({
    sessionId: packet.sessionId,
    turnId: packet.turnId,
    action: saltActIdx,
    message: '路已通，先派商队买盐。',
    waitDays: 20,
  });
  assert.ok(receipt.ok, receipt.message);

  const seatCaravan = actors.actors.find((a) => a.role === 'seat_caravan' && a.seatId === 'companion');
  assert.ok(seatCaravan, 'Expected seat_caravan actor on map');
  assert.ok(sim.companionSeat.resources.wealth < wealthBefore || sim.companionSeat.resources.grain < 500);

  // Fast-forward arrival at target & return home
  seatCaravan.provId = targetS.anchor_id;
  seatCaravan.path = [];
  const arrivalRes = actors._applyCaravanArrivalStockTrade(seatCaravan, targetS, false);
  assert.equal(arrivalRes.executed, true);
  const targetSaltAfter = targetS.id === sim.playerSettlementId ? sim.resources.salt : sim.ensureSettlementStock(targetS).salt;
  assert.equal(targetSaltAfter, Number((targetSaltBefore - seatCaravan.tradeSpec.gain).toFixed(1)));

  seatCaravan.caravanState = 'returning';
  const hs = sim.settlementById.get(sim.companionSeat.settlementId);
  seatCaravan.provId = hs.anchor_id;
  seatCaravan.path = [];
  actors.stepDay();
  assert.equal(sim.companionSeat.resources.salt, Number((saltBefore + seatCaravan.tradeSpec.gain).toFixed(1)));
  console.log('[PASS] 4. External bridge companion seat dispatches salt caravan & settles real stock');
}

// 5. Peacetime allied borrow-troops (for surprise attack) without needing an active war
{
  const { sim, actors } = makeSandboxWorld();
  const ally = sim.settlements.find((s) => !s.is_reserved_slot && s.id !== sim.playerSettlementId
    && s.id !== sim.companionSeat.settlementId && s.kind !== 'bandit' && s.id !== 'cap_luoyi');
  assert.ok(ally);
  sim.adjustSettlementRelScore(ally.id, 100);
  const pactRes = sim.formNpcAlliance(ally.id);
  assert.ok(pactRes.ok, pactRes.msg);
  assert.equal(sim.getPlayerOffensiveWarTargets().length, 0, 'Must be at peace (0 active wars)');

  sim.resources.wealth = 300;
  sim.resources.grain = 500;
  sim.resources.salt = 80;
  const allyWealthBefore = sim.ensureSettlementStock(ally).wealth;

  const q = actors.quoteNpcAllySupport(ally.id, '', 'aid');
  assert.ok(q.ok, q.msg);
  assert.equal(q.peacetimeAid, true);

  const req = actors.requestNpcAllySupport(ally.id, '', 'aid');
  assert.ok(req.ok, req.msg);
  assert.equal(req.army.alliedDeployment.peacetimeAid, true);
  assert.equal(sim.ensureSettlementStock(ally).wealth, allyWealthBefore + q.fee.wealth);

  // Stepping deployments during peacetime must NOT prematurely return the borrowed army!
  actors._stepNpcAllyDeployments();
  assert.equal(req.army.alliedDeployment.returning, false);

  // Attack mode still requires an active joined war
  const qAtk = actors.quoteNpcAllySupport(ally.id, '', 'attack');
  assert.equal(qAtk.ok, false);
  console.log('[PASS] 5. Peacetime allied borrow-troops works without active war and stays under player command');
}

console.log('ALL REAL-TRADE, EXPORT-POLICY, SEAT-CARAVAN & PEACETIME-BORROW CHECKS PASSED!');
