'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};
for (const file of [
  'data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'data/events_v5_108.js',
  'js/sim_engine.js', 'js/actors_combat.js', 'js/war_ledger.js', 'js/events_engine.js',
]) vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'mvp_web', file), 'utf8'), { filename: file });

const first = 'HIST_658_BORROW_PATH_1';
const second = 'HIST_655_BORROW_PATH_2';
const fixtureName = 'acceptance_658bce_yuban.json';
const bundledFixture = path.join(__dirname, 'test-fixtures', fixtureName);
const fixturePath = fs.existsSync(bundledFixture) ? bundledFixture : path.join(__dirname, 'saves', fixtureName);
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

function load(pack = fixture) {
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  assert.ok(sim.importState(pack.sim));
  assert.ok(actors.importActorsState(pack.actors));
  assert.ok(events.importState(pack.events));
  ledger.reset(pack.warLedger);
  sim.random = () => 0.5;
  return { sim, actors, events, ledger, settlement: (id) => sim.settlementById.get(id) };
}

function start(game, year) {
  game.sim.year = year;
  game.sim.seasonIndex = year === 73 ? 0 : 2;
  game.sim.day = 16;
  game.events.stepChronologicalEvents();
}

function advance(game, done) {
  for (let day = 0; day < 190 && !done(); day++) {
    game.sim.totalDays++;
    game.actors.stepDay();
  }
  assert.ok(done(), 'War did not settle within 190 days');
}

function snapshot({ sim, actors, events, ledger }) {
  return { sim: sim.exportState(), actors: actors.exportActorsState(), events: events.exportState(), warLedger: ledger.export() };
}

let game = load();
start(game, 73);
assert.equal(game.events.pendingEvent, null, 'unrelated player does not need to authorize NPC passage');
const firstWar = game.ledger.wars.find((war) => war.campaignKey === first);
assert.ok(firstWar);
assert.equal(game.settlement('v_maojin').owner, 'state_yu', 'permission does not transfer territory');
assert.equal(game.ledger.view().length, 0, 'unexplored battle does not appear in ledger');
const origin = game.settlement('town_quwo');
assert.equal(game.actors.actors.find((actor) => actor.id === firstWar.armyId).provId, origin.anchor_id);
advance(game, () => game.actors.combats.some((combat) => combat.historicalWarId === firstWar.id));
assert.equal(game.settlement('v_maojin').owner, 'state_yu', 'battle is still under way');
assert.equal(game.actors.getPlayerCombatVisionProvince(), null, 'NPC battle grants no vision');
game = load(snapshot(game));
assert.ok(game.actors.combats.some((combat) => combat.historicalWarId === firstWar.id));
advance(game, () => game.ledger.find(firstWar.id).status === 'closed');
const report = game.ledger.find(firstWar.id);
assert.equal(report.battles.length, 1, 'battle did not duplicate on reload');
assert.equal(game.settlement('v_maojin').owner, 'quwo');
assert.ok(report.participants.quwo.losses > 0 && report.participants.state_guo.losses > 0);
assert.equal(report.participants.quwo.inflicted, report.participants.state_guo.losses);
assert.equal(report.participants.quwo.objectives, 1);
game.sim.revealAroundProvs([game.settlement('v_maojin').anchor_id], 1, true);
assert.ok(game.ledger.view().some((war) => war.id === firstWar.id));
advance(game, () => !game.actors.actors.some((actor) => actor.id === firstWar.armyId));
start(game, 76);
const guoWar = game.ledger.wars.find((war) => war.campaignKey === second);
assert.equal(guoWar.passage, 'v_maojin');
assert.equal(game.settlement('town_guo').owner, 'state_guo');
advance(game, () => game.ledger.find(guoWar.id).status === 'closed');
assert.equal(game.settlement('town_guo').owner, 'quwo');
const yuWar = game.ledger.wars.find((war) => war.previousWarId === guoWar.id);
assert.ok(yuWar);
assert.equal(game.settlement('town_yu').owner, 'state_yu', 'second declaration has separate settlement');
advance(game, () => game.ledger.find(yuWar.id).status === 'closed');
assert.equal(game.settlement('town_yu').owner, 'quwo');
assert.equal(game.sim.flags.yubanStage2Result, 'guo_and_yu_taken');

const blocked = load();
const firstNode = blocked.events.chronicleNodes.find((node) => node.id === first);
assert.ok(blocked.events.presentEvent(firstNode, null, { isForced: true, isChronicle: true }));
blocked.sim.resources.grain = 1000;
const relation = blocked.sim.getSettlementRelScore('town_quwo');
assert.ok(blocked.events.resolveChoice(1).ok);
assert.equal(blocked.sim.getSettlementRelScore('town_quwo'), relation - 25);
assert.equal(blocked.sim.flags.yubanStage1Result, 'refused');
start(blocked, 76);
assert.equal(blocked.sim.flags.yubanStage2Result, 'refused');
assert.equal(blocked.ledger.wars.length, 0);
assert.equal(blocked.settlement('v_maojin').owner, 'state_yu');

const protectedGame = load();
const guo = protectedGame.settlement('town_guo');
guo.owner = 'player';
start(protectedGame, 76);
assert.equal(protectedGame.events.pendingEvent?.event?.id, second);
assert.ok(protectedGame.events.resolveChoice(0).ok);
assert.equal(guo.owner, 'player');
assert.equal(protectedGame.ledger.wars.filter((war) => war.campaignKey === second).length, 0);

const legacy = load();
legacy.events.chronicleState[first] = { status: 'resolved', firedCount: 1, choiceKey: 'y658_borrowed' };
legacy.sim.flags.yubanStage1Outcome = 'borrowed';
legacy.settlement('v_maojin').owner = 'quwo';
start(legacy, 76);
assert.equal(legacy.ledger.wars.find((war) => war.campaignKey === second).passage, 'v_maojin');

const multi = load();
multi.events.chronicleState[first] = { status: 'recorded', firedCount: 1 };
multi.sim.flags.yubanStage1Result = 'repelled';
start(multi, 76);
const multiWar = multi.ledger.wars.find((war) => war.campaignKey === second);
assert.deepEqual(multiWar.targets.map((target) => target.id), ['v_maojin', 'town_guo']);
advance(multi, () => multiWar.targets[0].state === 'occupied');
assert.equal(multi.settlement('v_maojin').owner, 'state_yu', 'occupation is provisional in a multi-objective war');
advance(multi, () => multiWar.status === 'closed');
assert.equal(multi.settlement('v_maojin').owner, 'quwo', 'confirmed occupation is ceded at settlement');
assert.equal(multi.settlement('town_yu').owner, 'state_yu');
assert.equal(multi.ledger.wars.filter((war) => war.campaignKey === second).length, 1);

const intervention = load();
start(intervention, 73);
const interventionWar = intervention.ledger.wars.find((war) => war.campaignKey === first);
const field = intervention.settlement('v_maojin').anchor_id;
intervention.sim.households.core = 70;
intervention.sim.reconcileHouseholdsAndLabor();
const volunteers = intervention.actors.mobilizeMilitia(field, 30, false);
assert.ok(volunteers);
intervention.actors.selectedActorId = volunteers.id;
intervention.sim.revealAroundProvs([field], 1, true);
assert.ok(intervention.ledger.supportHistorical(interventionWar.id, 'v_maojin', 'state_guo').ok);
advance(intervention, () => interventionWar.participants.player);
assert.equal(intervention.ledger.wars.length, 1, 'support joins the existing war');
assert.ok(intervention.sim.getAiCasusBelliAgainstPlayer('town_quwo'));
advance(intervention, () => interventionWar.status === 'closed');
assert.ok(interventionWar.participants.player.losses > 0 || interventionWar.participants.player.inflicted > 0);

console.log('[PASS] Both Yuban campaigns, NPC marches, battles, contributions, fog, reload, refusal, player protection and settlements');
