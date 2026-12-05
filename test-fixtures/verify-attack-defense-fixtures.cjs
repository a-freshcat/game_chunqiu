'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.env.HEDONG_SOURCE || path.join(__dirname, '..'));
const { loadHeadlessHud, loadGameScripts } = require(path.join(root, 'regression/headless.js'));
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);
global.__HEDONG_HEADLESS_TEST__ = true;

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest.json'), 'utf8'));
const fixedSeed = manifest.replaySeeds[0];
const realRandom = Math.random;
const realNow = Date.now;

function loadFixture(bytes, seed) {
  let randomState = seed >>> 0;
  const random = () => ((randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0) / 0x100000000);
  let clock = 1784000000000;
  Math.random = random;
  Date.now = () => ++clock;
  const save = JSON.parse(bytes);
  const game = HedongHUD.createGameController('farm', save.sim.difficulty, 'solo');
  assert.equal(game.sim.importState(save.sim), true);
  assert.notEqual(game.actorsMgr.importActorsState(save.actors), false);
  assert.notEqual(game.eventEngine.importState(save.events), false);
  game.ledger.reset(save.warLedger);
  game.sim.randomSource = random;
  return game;
}

function advance(game, days) {
  const { sim, actorsMgr: actors, eventEngine: events } = game;
  for (let day = 0; day < days; day++) {
    if (sim.pendingFloodWarning) sim.pendingFloodWarning = null;
    if (actors.pendingThreat) actors.resolveThreat('fortify');
    if (actors.pendingProtectorEvent) actors.resolveProtectorEvent('refuse');
    if (actors.getProtectedAttackNotice()) actors.resolveProtectedAttack('claim');
    if (actors.getBanditExtortionNotice()) actors.resolveBanditExtortion('fight');
    while (events.pendingEvent) {
      const event = events.pendingEvent.event;
      const choice = event.choices.findIndex((item) => events.checkChoiceReq(item).ok && events.checkChoiceAffordable(event, item).ok);
      assert.ok(events.resolveChoice(choice).ok, event.id);
    }
    assert.equal(game.advanceOneDay({ suppressSeasonAudio: true }).advanced, true);
  }
}

function replay(name, bytes, info) {
  const game = loadFixture(bytes, fixedSeed);
  const { sim, actorsMgr: actors } = game;
  const home = sim.settlementById.get(sim.playerSettlementId);
  assert.equal(home.anchor_id, info.tile);
  assert.equal(home.tier, info.tier);
  assert.equal(sim.totalDays, info.day);
  if (info.target) assert.equal(sim.settlementById.get(info.target)?.owner, info.targetOwner);
  const result = {};
  if (name === 'rui-t3-before-hire') {
    const camp = sim.nomadCamps.findIndex((entry) => entry.id === 'camp_rong_dali');
    const target = sim.settlementById.get(info.target);
    const before = target.households;
    assert.ok(target.discoveredByPlayer);
    const hire = actors.hireNomadRaid(camp, target.id);
    assert.ok(hire.ok, hire.msg);
    advance(game, 27);
    result.hiredMen = hire.men;
    result.householdsLost = before - target.households;
    result.defenseDebuff = sim.flags.targetDefenseDebuff[target.id];
    assert.ok(result.householdsLost > 0);
    assert.equal(result.defenseDebuff, 0.25);
  } else if (name === 'zhou-coalition-before-dispatch') {
    advance(game, 35);
    result.dispatched = [...new Set(actors.actors
      .filter((unit) => unit.isPunitiveExpedition && unit.targetSettlementId === info.target)
      .map((unit) => unit.faction))].sort();
    assert.equal(result.dispatched.length, 7);
  } else {
    advance(game, 9);
  }
  return {
    ...result, day: sim.totalDays, res: sim.resources, households: sim.households, stability: sim.stability,
    troops: actors.actors.map((unit) => [unit.id, unit.provId, unit.hp, unit.faction, unit.targetSettlementId]),
  };
}

try {
  for (const [name, info] of Object.entries(manifest.fixtures)) {
    const bytes = fs.readFileSync(path.join(__dirname, info.file));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), info.sha256, name);
    const first = replay(name, bytes, info);
    const second = replay(name, bytes, info);
    assert.deepEqual(second, first, name + ' changed between seeded replays');
    console.log('PASS', name, 'day', first.day, first.dispatched || first.defenseDebuff || '');
  }
} finally {
  Math.random = realRandom;
  Date.now = realNow;
}
