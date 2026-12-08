'use strict';

const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless.js');
const { runCases } = require('./regression/cases.js');
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function game(seed = 9703, spectator = true) {
  Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
  return HedongHUD.createGameController('farm', 'easy', spectator ? 'spectator' : 'solo');
}

const northCamp = (sim) => sim.nomadCamps.find((camp) => camp.id === 'camp_605');
const safeVillage = (sim) => sim.settlements.find((s) => !s.is_reserved_slot && s.tier === 1 && s.owner === 'neutral' && s.kind !== 'bandit');
const siteGoal = (site) => ({ kind: 'settlement', id: site.id, uid: site.entityUid, provId: site.anchor_id, name: site.name });

function checkTroopReserve() {
  const { sim, actorsMgr: actors } = game();
  const camp = northCamp(sim);
  const initialTroops = camp.troops;
  assert.equal(initialTroops, 280);
  assert.equal(actors._getNomadReserveFloor(camp), Math.floor(initialTroops * 0.33));
  assert.ok(sim.ensureNomadStock(camp).grain >= sim.getNomadGrainNeed(camp));
  const first = actors.spawnNomadRaider({ campId: camp.id, men: 40 });
  const second = actors.spawnNomadRaider({ campId: camp.id, men: 40 });
  assert.ok(first && second, 'Large camp can maintain multiple scout-sized raid units.');
  assert.notEqual(first.targetSettlementId, second.targetSettlementId);
  assert.equal(actors._getNomadDeployedMen(camp), 80);
  assert.equal(
    actors._getNomadAvailableTroops(camp),
    initialTroops - actors._getNomadReserveFloor(camp) - 80,
  );
  first.hp -= 9;
  actors._removeActor(first.id);
  assert.equal(camp.troops, initialTroops - 9, 'Only actual losses are debited when the unit leaves the map.');
  assert.equal(actors._getNomadDeployedMen(camp), 40, 'Returning/removed unit releases its deployed troop quota.');
  assert.equal(
    actors._getNomadAvailableTroops(camp),
    camp.troops - actors._getNomadReserveFloor(camp) - 40,
  );
}

function checkLightRaid() {
  const { sim, actorsMgr: actors } = game();
  const camp = northCamp(sim);
  const target = safeVillage(sim);
  Object.assign(target, { households: 60, stability: 70 });
  Object.assign(sim.ensureSettlementStock(target), { grain: 250, wealth: 40 });
  const raider = { name: '试行骑队', hp: 40, tier: 3, provId: target.anchor_id };
  const result = actors._plunderNomadTarget(raider, target, camp);
  assert.equal(result.heavy, false);
  assert.equal(result.captured, 0);
  assert.equal(target.stability, 55);
  assert.equal(target.households, 57);
}

function checkCaptives(fate) {
  const { sim, actorsMgr: actors } = game();
  const camp = northCamp(sim);
  const target = safeVillage(sim);
  Object.assign(target, { households: 12, stability: 70 });
  Object.assign(sim.ensureSettlementStock(target), { grain: 15, wealth: 20 });
  const raider = { id: 'test_nomad_captives', name: '试行骑队', role: 'nomad_raider', faction: 'di_tribes',
    hp: 44, maxHp: 44, nomadDeployed: 44, sourceCampId: camp.id, nomadState: 'returning', tier: 3,
    provId: target.anchor_id, path: [], stepProgress: 0 };
  actors.actors.push(raider);
  const count = camp.households;
  const result = actors._plunderNomadTarget(raider, target, camp);
  assert.equal(result.heavy, true);
  assert.equal(result.collapse, true);
  assert.equal(target.is_reserved_slot, true);
  assert.equal(camp.households, count, 'Captives are not counted at the camp until arrival.');
  assert.equal(raider.nomadCaptives[0].households, result.captured);
  const refugeeCount = () => actors.actors.filter((a) => a.role === 'refugee' && a.sourceSettlementId === target.id)
    .reduce((sum, a) => sum + a.households, 0);
  const dead = result.lost - result.fled - result.captured;
  assert.equal(refugeeCount() + result.captured + dead, 12);
  if (fate === 'camp') {
    const saved = actors.exportActorsState();
    actors.importActorsState(saved);
    const restored = actors.actors.find((a) => a.id === raider.id);
    assert.equal(restored.nomadCaptives[0].households, result.captured);
    restored.provId = camp.anchor_id;
    actors._finishNomadRaiderDay(restored);
    assert.equal(camp.households, count + result.captured);
    assert.equal(camp.unsettledHouseholds, result.captured);
    assert.equal(camp.troops, 760);
  } else if (fate === 'liberated') {
    const before = refugeeCount();
    actors._removeActor(raider.id);
    assert.equal(camp.households, count);
    assert.equal(refugeeCount(), before + result.captured);
  } else {
    const before = refugeeCount();
    actors.findPathAStar = () => [];
    actors._finishNomadRaiderDay(raider);
    assert.ok(actors.actors.includes(raider));
    sim.totalDays += 18;
    actors._finishNomadRaiderDay(raider);
    assert.ok(!actors.actors.includes(raider));
    assert.equal(refugeeCount(), before + result.captured);
  }
}

function checkSettlementCollapse() {
  const { sim, actorsMgr: actors } = game(9703, false);
  const main = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
  const target = safeVillage(sim);
  Object.assign(target, { owner: 'player', subType: 'vassal', isVassal: true, households: 12, stability: 70 });
  Object.assign(sim.ensureSettlementStock(target), { grain: 15, wealth: 20 });
  const raider = { name: '来袭掠骑', hp: 44, tier: 3, provId: main.anchor_id, path: [target.anchor_id, target.anchor_id, target.anchor_id] };
  const reserve = { name: '护村乡勇', faction: 'player', role: 'player_army', hp: 15, provId: main.anchor_id };
  actors.actors.push(reserve);
  sim.isVisible = () => false;
  actors._warnNomadRaid(target, raider);
  assert.equal(raider.nomadWarningSent, undefined);
  sim.isVisible = () => true;
  const pathfinder = actors.findPathAStar;
  actors.findPathAStar = () => [target.anchor_id];
  actors._warnNomadRaid(target, raider);
  actors.findPathAStar = pathfinder;
  assert.equal(raider.nomadWarningSent, true);
  const result = actors._plunderNomadTarget(raider, target, northCamp(sim));
  assert.ok(result.heavy && result.collapse);
  assert.equal(target.is_reserved_slot, true);
  assert.ok(!main.is_reserved_slot);
}

function checkNomadRefuge() {
  const {sim, actorsMgr: actors} = game();
  const camp = northCamp(sim);
  const initial = camp.households;
  const a = actors.spawnNpcCrisisRefugee({ anchorId: camp.anchor_id, households: 6, provisions: { rations: 16, cash: 8 } });
  assert.equal(a.refugeeMode, 'nomad_asylum');
  actors._finishRefugeeArrival(a);
  assert.equal(camp.households, initial + 6);
  assert.equal(camp.unsettledHouseholds, 6);
  assert.equal(actors.spawnNpcCrisisRefugee({ anchorId: camp.anchor_id, households: 0 }), null);
  assert.equal(sim.releaseNomadRefugees(camp, 3, '试验迁出'), 3);
  assert.equal(sim.pendingNpcRefugeeSpawns.at(-1).households, 3);
  const tile = [...sim.provById.values()].find((p) => sim.canFoundNomadCamp(p));
  actors._pickRefugeeAsylumTarget = () => null;
  actors._pickNomadRefugeeHost = () => null;
  const settlers = actors.spawnNpcCrisisRefugee({ anchorId: tile.id, households: 8, provisions: {rations: 13, cash: 4} });
  assert.equal(settlers.refugeeMode, 'nomad_found');
  actors._finishRefugeeArrival(settlers);
  const hut = sim.nomadCamps.find((entry) => entry.id === `camp_refugee_${tile.id}`);
  assert.ok(hut);
  const restored = game();
  assert.ok(restored.sim.importState(sim.exportState()));
  assert.equal(restored.sim.nomadCamps.find((c) => c.id === hut.id).households, 8);
  assert.equal(restored.sim.provById.get(tile.id).kind, 'tribe');
}

function courtFixture() {
  const g = game();
  const { sim } = g;
  const holder = northCamp(sim);
  const rival = sim.nomadCamps.find((camp) => camp.id === 'camp_exp_north_w');
  assert.equal(sim.getNomadCourtStanding(holder).eligible, false);
  for (const camp of sim.nomadCamps) {
    if (sim.getNomadRegion(camp) === 'north' && camp !== holder) camp.nomadPledgeId = holder.id;
  }
  rival.tier = 3;
  rival.nomadPledgeId = null;
  assert.equal(sim.getNomadCourtStanding(holder).eligible, false, 'An independent large tribe blocks coronation.');
  rival.nomadPledgeId = holder.id;
  sim.stepNomadCourt();
  assert.equal(sim.nomadCourt.holderId, holder.id);
  return { ...g, holder, rival };
}

function checkCourtChallenge() {
  const { sim, actorsMgr: actors, holder, rival } = courtFixture();
  const target = safeVillage(sim);
  const actualNear = sim.settlements.find((s) => s.tier >= 1 && s.tier <= 3 && !s.is_reserved_slot && s.kind !== 'bandit'
    && actors.findPathAStar(holder.anchor_id, s.anchor_id).length > 0);
  const expedition = actors._startNomadExpedition(holder, siteGoal(actualNear || target), true);
  assert.ok(expedition);
  assert.equal(sim.nomadCourt.lastCallYear, sim.year);
  const calls = actors.actors.filter((a) => a.nomadExpeditionId === expedition.id);
  assert.ok(calls.length > 1);
  assert.ok(calls.every((a) => sim.getNomadRegion(sim.nomadCamps.find((c) => c.id === a.sourceCampId)) === 'north'));
  assert.equal(actors._startNomadExpedition(holder, siteGoal(actualNear || target), true), null);
  rival.nomadPledgeId = null;
  actors._stepNomadExpeditions();
  assert.ok(sim.nomadCourt.challengeUntilDay > sim.totalDays);
  assert.ok(!sim.nomadExpeditions.includes(expedition));
  sim.totalDays = sim.nomadCourt.challengeUntilDay;
  sim.stepNomadCourt();
  assert.equal(sim.nomadCourt.holderId, null);
}

function checkMuster(enough) {
  const { sim, actorsMgr: actors, holder, rival } = courtFixture();
  const target = sim.settlements.find((s) => s.tier <= 2 && !s.is_reserved_slot && s.kind !== 'bandit'
    && actors.findPathAStar(holder.anchor_id, s.anchor_id).length > 0);
  const expedition = actors._startNomadExpedition(holder, siteGoal(target), true);
  assert.ok(expedition);
  const units = actors.actors.filter((a) => a.nomadExpeditionId === expedition.id);
  sim.totalDays = expedition.assemblyUntil;
  for (const unit of units) {
    if (!enough && unit.provId === expedition.rallyId) unit.nomadMarchFood = 0;
  }
  actors._stepNomadExpeditions();
  assert.equal(sim.nomadExpeditions.includes(expedition), enough);
  assert.equal(sim.nomadCourt.lastCallYear, sim.year);
  if (enough) {
    assert.equal(expedition.phase, 'march');
    for (const unit of actors.actors.filter((a) => a.nomadExpeditionId === expedition.id)) unit.nomadMarchFood = 0;
    rival.nomadPledgeId = null;
    actors._stepNomadExpeditions();
    assert.ok(!sim.nomadExpeditions.includes(expedition));
  }
}

function checkSiege() {
  const {sim, actorsMgr: actors, ledger} = game();
  const holder = northCamp(sim);
  const target = sim.settlements.find((s) => s.tier === 3 && !s.is_reserved_slot && s.kind !== 'bandit'
    && actors.findPathAStar(holder.anchor_id, s.anchor_id).length > 0
    && actors.findPathAStar(holder.anchor_id, s.anchor_id).length < 24);
  assert.ok(target);
  sim.ensureNomadStock(holder).grain = 1000;
  const expedition = actors._startNomadExpedition(holder, siteGoal(target));
  assert.ok(expedition);
  for (let i = 0; i < 125 && sim.nomadExpeditions.includes(expedition); i++) {
    sim.totalDays++;
    actors.stepDay();
  }
  const war = ledger.find(expedition.warId);
  assert.ok(war?.battles.length, JSON.stringify({ target: target.name, expedition, recent: sim.events.slice(0, 7) }));
  assert.equal(war.status, 'closed');
}

function checkReusedRaidTarget() {
  const { sim, actorsMgr: actors } = game();
  const camp = northCamp(sim);
  const raider = actors.spawnNomadRaider({ campId: camp.id, men: 100 });
  assert.ok(raider);
  const site = sim.settlementById.get(raider.targetSettlementId);
  assert.ok(site.tier <= 2);
  const stock = sim.ensureSettlementStock(site);
  stock.grain = 80;
  const before = site.households;
  site.entityUid += '_rebuilt';
  raider.provId = site.anchor_id;
  actors.actors = [raider];
  actors._finishNomadRaiderDay(raider);
  assert.equal(raider.nomadState, 'returning');
  assert.equal(stock.grain, 80, 'An order for a previous village must not plunder its replacement.');
  assert.equal(site.households, before);
}

function checkBattleLootAfterReload() {
  const g = game();
  const { sim, actorsMgr: actors, ledger } = g;
  const camp = northCamp(sim);
  const early = actors.spawnNomadRaider({ campId: camp.id, men: 120 });
  const fighter = actors.spawnNomadRaider({ campId: camp.id, men: 120 });
  const site = safeVillage(sim);
  assert.ok(early && fighter && site);
  const expedition = { id: 'test_march', campId: camp.id, goal: siteGoal(site), phase: 'march' };
  sim.nomadExpeditions.push(expedition);
  expedition.warId = ledger.openNomadExpedition(expedition, camp, { site }).id;
  for (const unit of [early, fighter]) Object.assign(unit, { nomadState: 'expedition', nomadExpeditionId: expedition.id, path: [] });
  fighter.provId = site.anchor_id;
  const stock = sim.ensureSettlementStock(site);
  stock.grain = 1000;
  assert.ok(actors._beginVillageSiege(fighter, site, null, { warId: expedition.warId, defender: site.owner }));
  assert.ok(g.saveSlot('1', true));
  const loaded = game();
  assert.ok(loaded.loadSlot('1'));
  const { sim: loadedSim, actorsMgr: loadedActors, ledger: loadedLedger } = loaded;
  const battle = loadedActors.combats.find((cb) => cb.historicalWarId === expedition.warId);
  assert.ok(battle);
  const restoredStock = loadedSim.ensureSettlementStock(loadedSim.settlementById.get(site.id));
  loadedActors._concludeCombat(battle, 'win');
  const winningRaider = loadedActors.actors.find((a) => a.id === fighter.id);
  const absentRaider = loadedActors.actors.find((a) => a.id === early.id);
  assert.ok(winningRaider.carryingLoot?.grain > 0, 'Only an actual surviving participant can carry siege loot.');
  assert.equal(absentRaider.carryingLoot, null);
  assert.equal(1000 - restoredStock.grain, winningRaider.carryingLoot.grain);
  assert.equal(loadedLedger.find(expedition.warId).battles.length, 1);
  assert.equal(loadedLedger.find(expedition.warId).status, 'closed');
  const war = loadedLedger.find(expedition.warId);
  const sack = war.battles[0].raidSack;
  assert.ok(sack.captured > 0);
  assert.equal(war.participants.di_tribes.grain, winningRaider.carryingLoot.grain);
  const destination = northCamp(loadedSim);
  const campPopBefore = destination.households;
  winningRaider.provId = destination.anchor_id;
  loadedActors._finishNomadRaiderDay(winningRaider);
  assert.equal(destination.households - campPopBefore, sack.captured);
  assert.equal(destination.seasonCaptivesIn, sack.captured);
  assert.equal(sack.delivered, sack.captured);
  assert.equal(loadedSim.exportState().nomadCampsState.find((c)=>c.id===destination.id).seasonCaptivesIn,sack.captured);
}

runCases({
  'troop-reserve': checkTroopReserve,
  'light-raid': checkLightRaid,
  'captives-arrive': () => checkCaptives('camp'),
  'captives-liberated': () => checkCaptives('liberated'),
  'captives-blocked': () => checkCaptives('road_blocked'),
  'settlement-collapse': checkSettlementCollapse,
  'nomad-refuge': checkNomadRefuge,
  'court-challenge': checkCourtChallenge,
  'muster-ready': () => checkMuster(true),
  'muster-failed': () => checkMuster(false),
  siege: checkSiege,
  'reused-raid-target': checkReusedRaidTarget,
  'battle-loot-after-reload': checkBattleLootAfterReload,
});
console.log('PASS nomad court and raid cases');
