'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
global.window = global;

for (const name of ['data/balance_config_v5.js', 'data/provinces_v5_meta.js',
  'js/sim_engine.js', 'js/actors_combat.js', 'js/war_ledger.js']) {
  const file = path.join(__dirname, 'mvp_web', name);
  vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
}

let seed = 56257;
Math.random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function world() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const home = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
  assert.ok(home, 'test fixture must found a home');
  const actors = new HedongActors.ActorsManager(sim);
  sim.warLedger = new HedongWar.WarLedger(sim, actors);
  return { sim, home, actors };
}

const { sim, home, actors } = world();
const city = sim.settlementById.get('town_quwo');
assert.ok(city && city.tier >= 4);
const basePop = { core: 5, inlaw: 4, external: 0, serf: 6 };
sim.households = { ...basePop };
sim.reconcileHouseholdsAndLabor();
const oldTiles = [...home.tiles];
const cityTiles = [...city.tiles];
city.households = sim.getSettlementPopCap(city);
const failed = sim.getCapitalRelocationPreview(city.id, { capture: true });
assert.equal(failed.ok, false, 'full city does not discard existing households');
assert.equal(sim.playerSettlementId, home.id);
city.households -= 40;
const residentBefore = city.households;
const nonTown = sim.settlements.find((site) => site.owner !== 'player' && site.tier < 4
  && !site.is_reserved_slot && !['town', 'city', 'capital'].includes(site.hierarchy));
assert.ok(nonTown, 'need village control');
assert.equal(sim.getCapitalRelocationPreview(nonTown.id, { capture: true }).city, false);
assert.equal(sim.relocatePlayerCapital(city.id).ok, false, 'cannot migrate to an enemy city outside capture');

sim.playerState = { founded: true, stateName: '测试', capitalId: home.id };
sim.hegemonState.incumbent = { polityKey: 'player', capitalId: home.id, name: home.name };
sim.hegemonStatus = { ...sim.hegemonState.incumbent };
sim.labor.recon = 1;
const scouts = actors.syncPlayerReconUnits({ quiet: true });
assert.equal(scouts[0]?.homeSettlementId, home.id);
const army = actors.mobilizeMilitia(city.anchor_id, 5, false, { separate: true });
assert.ok(army);
city.alertedUntilDay = 0;
const attack = actors.attackVillage(city.id, { mode: 'surprise' });
assert.equal(attack.ok, true, attack.msg);
assert.equal(attack.isSurprise, true);
const combat = actors.getCombatAtProv(city.anchor_id);
assert.ok(combat?.isVillageAttack && combat.surpriseTriggered);
actors._concludeCombat(combat, 'win');
assert.equal(actors.pendingConquest?.settlement.id, city.id, 'actual surprise siege victory offers conquest dispositions');
assert.equal(sim.playerSettlementId, home.id, 'winning alone never moves the capital');

const oldCaravan = { id: 'test_capital_transfer_caravan', role: 'player_caravan', faction: 'player', hp: 1,
  provId: home.anchor_id, homeSettlementId: home.id, homeAnchorId: home.anchor_id, caravanState: 'outbound', path: [] };
actors.actors.push(oldCaravan);
const totalBefore = sim.totalHouseholds() + city.households;
const move = actors.resolvePendingConquest('capital', { keepCampaign: true });
assert.equal(move.ok, true, move.msg);
assert.equal(move.core, 3);
assert.equal(move.inlaw, 4);
assert.equal(actors.pendingConquest, null);
assert.equal(sim.playerSettlementId, city.id);
assert.equal(sim.playerState.capitalId, city.id);
assert.equal(sim.hegemonState.incumbent.capitalId, city.id);
assert.equal(sim.hegemonStatus.capitalId, city.id);
assert.equal(sim.getPolityCapital('player').id, city.id);
assert.equal(sim.getCaravanHomeAnchorId(), city.anchor_id);
assert.equal(sim.getPatrolBaseAnchorId(), city.anchor_id);
assert.equal(oldCaravan.homeSettlementId, city.id);
assert.equal(oldCaravan.homeAnchorId, city.anchor_id);
assert.equal(scouts[0].homeSettlementId, city.id);
assert.ok(actors.getMainSettlementArmy(), 'original main-army identity survives relocation');
assert.equal(sim.totalHouseholds(), residentBefore + move.core + move.inlaw);
assert.equal(sim.totalHouseholds() + home.households, totalBefore);
assert.equal(city.households, sim.totalHouseholds());
assert.equal(home.owner, 'player');
assert.equal(home.subType, 'kin_branch');
assert.equal(home.isKinBranch, true);
assert.deepEqual(home.branchPop, { core: 2, inlaw: 0, external: 0, serf: 6 });
assert.ok(sim.getKinBranches().some((site) => site.id === home.id));
assert.equal(city.owner, 'player');
assert.equal(city.isVassal, false);
assert.equal(city.isKinBranch, false);
oldTiles.forEach((id) => { const tile = sim.provById.get(id); assert.equal(tile.owner, 'player'); assert.equal(tile.settlement_id, home.id); });
cityTiles.forEach((id) => { const tile = sim.provById.get(id); assert.equal(tile.owner, 'player'); assert.equal(tile.settlement_id, city.id); });
assert.equal(actors.resolvePendingConquest('capital').ok, false, 'duplicate click cannot move houses again');
actors.actors = actors.actors.filter((a) => a !== oldCaravan);

const restored = world();
assert.equal(restored.sim.importState(sim.exportState()), true);
assert.equal(restored.actors.importActorsState(actors.exportActorsState()), true);
assert.equal(restored.sim.playerSettlementId, city.id);
assert.equal(restored.sim.playerState.capitalId, city.id);
assert.deepEqual(restored.sim.households, sim.households);
assert.deepEqual(restored.sim.settlementById.get(home.id).branchPop, home.branchPop);
assert.equal(restored.sim.getCaravanHomeAnchorId(), city.anchor_id);

const royal = world();
const jieyi = royal.sim.settlementById.get('cap_jieyi');
jieyi.households = royal.sim.getSettlementPopCap(jieyi) - 30;
const jieyiArmy = royal.actors.mobilizeMilitia(jieyi.anchor_id, 5, false, { separate: true });
assert.ok(jieyiArmy);
assert.ok(royal.actors.attackVillage(jieyi.id, { mode: 'formal' }).ok);
royal.actors._concludeCombat(royal.actors.getCombatAtProv(jieyi.anchor_id), 'win');
assert.equal(royal.actors.pendingMajorVictory?.settlement.id, jieyi.id, 'Jieyi follows its separate victory dialog');
assert.equal(royal.sim.playerSettlementId, royal.home.id);
const salt = royal.sim.resources.salt;
assert.ok(royal.sim.relocatePlayerCapital(jieyi.id).ok);
assert.equal(royal.sim.resources.salt, salt, 'major-city loot must not pay twice');
assert.equal(royal.sim.flags.saltMonopolyBroken, true);

const deferred = world();
const held = deferred.sim.settlementById.get('town_quwo');
deferred.home.tier = 2;
deferred.sim.households = { core: 5, inlaw: 4, external: 10, serf: 1 };
deferred.sim.resources.grain = 380;
deferred.sim.reconcileHouseholdsAndLabor();
assert.ok(deferred.actors.mobilizeMilitia(held.anchor_id, 5, false, { separate: true }));
assert.ok(deferred.actors.attackVillage(held.id, { mode: 'surprise' }).ok);
deferred.actors._concludeCombat(deferred.actors.getCombatAtProv(held.anchor_id), 'win');
assert.equal(deferred.actors.pendingConquest?.settlement.id, held.id);
held.households = deferred.sim.getSettlementPopCap(held);
const totalDeferred = deferred.sim.totalHouseholds() + held.households;
assert.equal(deferred.sim.getCapitalRelocationPreview(held.id, { capture: true }).ok, false);
const retained = deferred.actors.resolvePendingConquest('hold_town');
assert.equal(retained.ok, true, retained.msg);
assert.equal(deferred.sim.playerSettlementId, deferred.home.id);
assert.equal(deferred.sim.isHeldPlayerTown(held), true);
assert.equal(deferred.sim.getExternalVassals().some((s) => s.id === held.id), false);
assert.equal(deferred.sim.getCapitalRelocationPreview(held.id).ok, false);
assert.equal(deferred.sim.totalHouseholds() + held.households, totalDeferred);
const late = world();
assert.equal(late.sim.importState(deferred.sim.exportState()), true);
assert.equal(late.actors.importActorsState(deferred.actors.exportActorsState()), true);
const heldAfterLoad = late.sim.settlementById.get(held.id);
assert.equal(late.sim.isHeldPlayerTown(heldAfterLoad), true);
assert.equal(late.sim.getCapitalRelocationPreview(held.id).ok, false);
const quota = late.sim.canTransferKinPopulation(held.id, 'to_main', 'free', { readOnly: true });
assert.ok(quota.ok && quota.count >= 4, quota.msg);
const countBeforeLate = late.sim.annexedVillages;
const freed = late.sim.transferKinPopulation(held.id, 'to_main', 'free', quota.count);
assert.equal(freed.ok, true);
assert.equal(heldAfterLoad.households, late.sim.getSettlementPopCap(heldAfterLoad) - freed.count);
assert.equal(late.sim.getCapitalRelocationPreview(held.id).ok, true);
const delayedMove = late.sim.relocatePlayerCapital(held.id);
assert.equal(delayedMove.ok, true, delayedMove.msg);
assert.equal(late.sim.playerSettlementId, held.id);
assert.equal(late.sim.annexedVillages, countBeforeLate, 'later relocation does not count as conquering a second time');
assert.equal(late.sim.totalHouseholds() + late.sim.settlementById.get(deferred.home.id).households, totalDeferred);


const html = fs.readFileSync(path.join(__dirname, 'mvp_web', 'index.html'), 'utf8');
assert.match(html, /id="conquest-opt-hold-town"/);
assert.match(html, /id="inspect-capital-move"/);
assert.match(html, /id="conquest-opt-capital"/);
assert.match(html, /id="major-victory-capital"/);
console.log('[PASS] v0.1.4.5 capital relocation: real surprise siege, ordinary and major-city dispositions, relocation limits, territorial and household conservation, rebasing, and save roundtrip.');
