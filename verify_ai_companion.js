'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};
for (const file of [
  'data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'data/events_v5_108.js', 'data/companion_start.js',
  'js/sim_engine.js', 'js/actors_combat.js', 'js/events_engine.js', 'js/war_ledger.js',
  'js/companion_campaign.js', 'js/companion_agent.js',
]) vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'mvp_web', file), 'utf8'), { filename: file });

function setup() {
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  const campaign = new window.HedongCompanion.CompanionCampaign(sim, actors, events, ledger, 'test');
  sim.randomSource = () => campaign.random();
  campaign.loadFixture();
  return { sim, actors, events, ledger, campaign };
}

function scenario(game) {
  const { sim, actors, ledger, campaign } = game;
  const ally = 'companion';
  function command(side, id, target) {
    const choice = campaign.actions(side).find((item) => item.id === id && (target === undefined || item.target === target));
    assert.ok(choice, 'available action ' + id + ' on day ' + sim.totalDays);
    const result = campaign.execute(side, choice);
    assert.ok(result.ok, result.message);
    return result;
  }
  function until(predicate) {
    for (let day = 0; day < 108 && !predicate(); day++) {
      sim.totalDays += 1;
      sim.day += 1;
      actors.stepDay();
      campaign.step();
    }
    assert.ok(predicate(), 'expected progress on day ' + sim.totalDays);
  }
  const first = campaign.observe(ally);
  assert.equal(first.contact, false);
  assert.equal(first.visibleUnits.some((unit) => unit.id === 'alliance_player'), false);
  assert.equal(campaign.execute(ally, { id: 'declare', target: 'v_linjin' }).ok, false);
  assert.equal(sim.canFormNpcAlliance('slot_w_fenmid').ok, false);
  const start = campaign.unit('alliance_scout').provId;
  command(ally, 'scout');
  until(() => campaign.state.contact);
  assert.notEqual(campaign.unit('alliance_scout').provId, start);
  command(ally, 'envoy');
  until(() => campaign.state.offer === 'delivered');
  assert.equal(campaign.unit('alliance_scout').provId, campaign.state.contact.anchor);
  command('player', 'accept');
  assert.equal(sim.getNpcAlliance('slot_w_fenmid').owner, ally);
  command('player', 'declare');
  command('player', 'invite');
  assert.equal(campaign.state.joined.length, 0);
  command(ally, 'join');
  assert.ok(campaign.sendMessage('我攻临晋，请汾中截击先遣军。').ok);
  command(ally, 'intercept', 'screen_war_1');
  command('player', 'siege');
  assert.equal(ledger.find('war_1').participants[ally].inflicted, 0, 'a march is not a contribution');
  until(() => actors.pendingConquest);
  command('player', 'capture');
  assert.equal(sim.settlementById.get('v_linjin').owner, 'player');
  assert.equal(command('player', 'peace').accepted, false);
  assert.equal(ledger.view()[0].targets[0].held, true);
  assert.equal(ledger.view()[0].status, 'active');
  until(() => ledger.find('war_1').participants[ally].inflicted > 0 && !actors.combats.length);
  assert.equal(command('player', 'peace').sharedVictory, true);
  const [war] = ledger.view();
  const player = war.participants.find((side) => side.id === 'player');
  const companion = war.participants.find((side) => side.id === ally);
  const enemy = war.participants.find((side) => side.id === war.enemy);
  assert.equal(war.status, 'closed');
  assert.deepEqual(war.talks.map((talk) => talk.accepted), [false, true]);
  assert.equal(war.battles.length, 3);
  assert.equal(player.grain, 55);
  assert.equal(player.objectives, 1);
  assert.ok(companion.inflicted > 0);
  assert.equal(player.inflicted + companion.inflicted, enemy.losses);
  assert.equal(enemy.inflicted, player.losses + companion.losses);
  assert.ok(sim.getAllianceTruceDays(sim.settlementById.get('cap_jieyi')) > 0);
  assert.equal(sim.isSettlementHostile(sim.settlementById.get('cap_jieyi')), false);
  const saved = { sim: sim.exportState(), actors: actors.exportActorsState(), companion: campaign.export(), war: ledger.export() };
  const reopened = setup();
  assert.ok(reopened.sim.importState(saved.sim));
  assert.ok(reopened.actors.importActorsState(saved.actors));
  reopened.campaign.reset(saved.companion);
  reopened.ledger.reset(saved.war);
  assert.deepEqual(reopened.ledger.view(), ledger.view());
  assert.deepEqual(reopened.campaign.state.messages, campaign.state.messages);
  return war;
}

async function api() {
  const { sim, campaign } = setup();
  let release;
  let wire;
  const transport = async (url, wireOptions) => {
    wire = { url, ...wireOptions };
    await new Promise((resolve) => { release = resolve; });
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"action":0,"message":""}' } }] }) };
  };
  const agent = new window.HedongCompanionAgent.CompanionAgent(campaign, () => {}, transport);
  agent.configure({ endpoint: 'https://api.deepseek.com/chat/completions', model: 'deepseek-flash' });
  const inFlight = agent.tick();
  assert.equal(agent.status, 'AI 正在回应');
  assert.deepEqual(JSON.parse(wire.body).thinking, { type: 'disabled' });
  assert.equal(JSON.parse(wire.body).messages[1].content.includes('alliance_player'), false);
  assert.equal(agent.cancel(), true);
  assert.equal(wire.signal.aborted, true);
  release();
  await inFlight;
  assert.equal(campaign.unit('alliance_scout').path.length, 0);
  const next = agent.tick(true);
  sim.totalDays += 1;
  assert.equal(wire.signal.aborted, false);
  release();
  await next;
  assert.ok(campaign.unit('alliance_scout').path.length > 0);
  assert.equal(JSON.stringify(campaign.export()).includes('deepseek'), false);
}

(async () => {
  const war = scenario(setup());
  assert.deepEqual(scenario(setup()), war);
  console.log('[PASS] Fixed seed: scouting, envoy, alliance, chat, independent participation, capture, peace refusal, losses and shared victory');
  await api();
  console.log('[PASS] Model adapter: visible state, thinking off, cancellation, late reply protection and resubmission');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
