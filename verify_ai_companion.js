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

function setup(mode = 'test', seed = 65825) {
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  const campaign = new window.HedongCompanion.CompanionCampaign(sim, actors, events, ledger, mode);
  sim.randomSource = () => campaign.random();
  campaign.loadFixture();
  campaign.state.seed = seed;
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

const ALLY = 'companion';
const answer = (reply = { action: null, message: '' }) => ({ ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(reply) } }] }) });

function companionWar(seed, invited = false, joined = false) {
  const game = setup('companion', seed);
  const { sim, campaign } = game;
  const player = campaign.unit('alliance_player');
  campaign.state.contact = { day: sim.totalDays, anchor: player.provId };
  campaign.state.offer = 'delivered';
  const commands = (side, id) => {
    const choice = campaign.actions(side).find((a) => a.id === id);
    assert.ok(choice, id);
    const result = campaign.execute(side, choice);
    assert.ok(result.ok, result.message);
  };
  commands('player', 'accept');
  const target = sim.settlementById.get('v_linjin');
  sim.revealAroundProvs([target.anchor_id], 1);
  commands('player', 'declare');
  if (invited || joined) commands('player', 'invite');
  if (joined) commands(ALLY, 'join');
  campaign.updateSight(false);
  const visible = campaign.unit('alliance_army').provId;
  const hidden = [...sim.provById.values()].find((p) => p.passable && !campaign.visible.has(p.id) && p.name);
  assert.ok(hidden);
  return { ...game, commands, visible, hidden, screen: campaign.unit('screen_war_1'), reserve: campaign.unit('reserve_war_1') };
}

function wireAgent(campaign, transport, timeoutMs) {
  const views = [];
  const agent = new window.HedongCompanionAgent.CompanionAgent(campaign, () => {}, async (url, wire) => {
    const view = JSON.parse(JSON.parse(wire.body).messages[1].content);
    views.push(view);
    return transport(view, wire);
  }, timeoutMs);
  agent.configure({ endpoint: 'http://127.0.0.1:8020/chat/completions', model: 'fixture' });
  return { agent, views };
}

async function invitation(seed, stance) {
  const { campaign, commands, sim } = companionWar(seed);
  const { agent, views } = wireAgent(campaign, async (view) => answer({
    action: stance ? view.actions.findIndex((item) => item.id === stance) : null,
    intent: '先确认宗社攻势，再决定是否投入协军。',
    message: '收到邀约。',
  }));
  commands('player', 'invite');
  await agent.tick();
  assert.equal(views.length, 1);
  assert.ok(views[0].briefing.changes.some((e) => e.type === 'war_invitation' && e.day === sim.totalDays));
  assert.equal(campaign.state.joined.length, stance === 'join' ? 1 : 0);
  assert.equal(campaign.state.warOffer.status,
    stance === 'join' ? 'accepted' : stance === 'decline_war' ? 'declined' : 'pending');
  const coordination = campaign.observe(ALLY, true).briefing.coordination;
  assert.equal(coordination.intentions.length, 1);
  assert.equal(coordination.orders.length, 0, 'a promise or accepted invite is not a march');
  assert.equal(coordination.outcomes.length, 0);
  assert.equal(agent.tick(), undefined, 'one invitation batch gets one response');
}

async function battlefield(seed) {
  const { sim, campaign, actors, ledger, visible, hidden, screen, reserve } = companionWar(seed);
  screen.provId = hidden.id;
  reserve.provId = hidden.id;
  const { agent, views } = wireAgent(campaign, async () => answer());
  await agent.tick(true);
  assert.equal(views[0].visibleUnits.some((u) => u.id === reserve.id), false);
  const initialChoices = views[0].actions;

  sim.totalDays += 1;
  reserve.provId = visible;
  const friend = campaign.unit('alliance_player');
  friend.provId = visible;
  assert.ok(actors._startCombat(friend, reserve));
  await agent.tick();
  assert.equal(views.length, 2, 'visible reinforcement and battle batch combine');
  assert.deepEqual(views[1].actions, initialChoices, 'important events arrive with the same choice list');
  assert.ok(views[1].briefing.changes.some((e) => e.type === 'enemy_seen' && e.unitId === reserve.id));
  assert.ok(views[1].briefing.changes.some((e) => e.type === 'battle_started'));
  assert.equal(agent.tick(), undefined);
  sim.totalDays += 1;
  ledger.finishBattle(actors.combats[0], '撤退');
  actors.combats.length = 0;
  friend.deployedInCombatId = null;
  reserve.deployedInCombatId = null;
  await agent.tick();
  assert.ok(views.at(-1).briefing.changes.some((e) => e.type === 'battle_retreat'));

  const scout = campaign.unit('alliance_scout');
  const waypoints = [...sim.bfsGraphDist([scout.provId], false, 2).keys()].filter((id) => id !== scout.provId).slice(0, 4);
  scout.path = waypoints.slice();
  const count = views.length;
  for (let i = 0; i < waypoints.length - 1; i++) {
    sim.totalDays += 1;
    scout.provId = scout.path.shift();
    scout.stepProgress = 0.5;
    await agent.tick();
  }
  assert.equal(views.length, count, 'ordinary movement with the same action list is quiet');
  scout.provId = scout.path.shift();
  sim.totalDays += 1;
  await agent.tick();
  assert.ok(views.at(-1).briefing.changes.some((e) => e.type === 'arrived' && e.unitId === scout.id));
  assert.equal(agent.tick(), undefined);
}

async function staleOrder(seed, lookup = false) {
  const { campaign, sim, screen, reserve, visible, hidden } = companionWar(seed, true, true);
  screen.provId = visible;
  reserve.provId = hidden.id;
  let release;
  let calls = 0;
  let originalAction;
  const { agent, views } = wireAgent(campaign, async (view) => {
    calls++;
    if (calls > 1) return answer();
    originalAction = view.actions.findIndex((a) => a.id === 'intercept' && a.target === screen.id);
    assert.ok(originalAction >= 0);
    return new Promise((resolve) => { release = resolve; });
  });
  const request = agent.tick();
  assert.equal(views.length, 1);
  screen.provId = hidden.id;
  reserve.provId = visible;
  sim.totalDays += 1;
  agent.tick();
  assert.equal(views.length, 1, 'one request in flight');
  release(answer(lookup ? { action: null, message: '', lookup: { kind: 'unit', id: screen.id } }
    : { action: originalAction, message: '我军已经截击了目标。' }));
  await request;
  if (agent.pending) await agent.pending.promise;
  assert.equal(views.length, 2);
  const newest = views[1];
  assert.ok(newest.actions.some((a) => a.id === 'intercept' && a.target === reserve.id));
  const lost = newest.briefing.changes.find((e) => e.type === 'lost_contact' && e.unitId === screen.id);
  assert.ok(lost);
  assert.equal(lost.place, undefined);
  assert.equal(lost.province, undefined);
  assert.equal(newest.visibleUnits.some((u) => u.id === screen.id), false);
  assert.equal(campaign.state.orders.alliance_army, undefined, 'never substitute the new visible target');
  assert.ok(campaign.state.messages.every((m) => m.text !== '我军已经截击了目标。'));
  if (lookup) assert.equal(newest.detail.available, false);
  else assert.ok(newest.briefing.coordination.receipts.some((r) => !r.ok && r.target === screen.id));
}

async function timeout() {
  const { campaign } = companionWar(19, true);
  let late;
  let signal;
  const { agent, views } = wireAgent(campaign, (_view, wire) => new Promise((resolve) => {
    late = resolve;
    signal = wire.signal;
  }), 35);
  await agent.tick();
  assert.match(agent.status, /超时/);
  assert.equal(signal.aborted, true);
  assert.equal(campaign.state.joined.length, 0, 'timeout does not invoke the local agent');
  assert.equal(agent.tick(), undefined, 'the same timed-out context waits for manual retry');
  late(answer({ action: views[0].actions.findIndex((a) => a.id === 'join'), message: '' }));
  await Promise.resolve();
  assert.equal(campaign.state.warOffer.status, 'pending');
  const saved = campaign.export();
  campaign.reset(saved);
  assert.deepEqual(campaign.export().intelligence, saved.intelligence);
}

async function objectiveAndOrders() {
  const { campaign, sim, visible, hidden, screen } = companionWar(65825, true, true);
  const site = sim.settlementById.get('v_linjin');
  const anchor = site.anchor_id;
  site.anchor_id = hidden.id;
  const unobserved = campaign.observe(ALLY).war.targets[0];
  assert.equal(unobserved.visible, false);
  assert.equal(unobserved.held, null);
  site.owner = 'player';
  assert.deepEqual(campaign.observe(ALLY).war.targets[0], unobserved, 'unseen change of ownership is not leaked');
  site.anchor_id = visible;
  const seen = campaign.observe(ALLY).war.targets[0];
  assert.equal(seen.held, true);
  site.owner = 'jieyi';
  assert.ok(campaign.observe(ALLY).briefing.changes.some((e) => e.type === 'objective_changed' && e.owner === 'jieyi'));
  site.anchor_id = anchor;

  const unit = campaign.unit('alliance_army');
  const destination = [...campaign.visible].find((id) => id !== unit.provId && sim.provById.get(id)?.passable
    && campaign.actors.findPathAStar(unit.provId, id).length > 0);
  assert.ok(destination != null);
  screen.provId = destination;
  const intercept = campaign.actions(ALLY).find((a) => a.id === 'intercept' && a.target === screen.id);
  const result = campaign.execute(ALLY, intercept);
  assert.ok(result.ok, result.message);
  const underway = campaign.observe(ALLY).briefing.coordination;
  assert.ok(underway.orders.some((o) => o.unitId === unit.id && o.phase === '行军'));
  assert.ok(underway.receipts.some((r) => r.ok && r.action === 'intercept'));
  assert.ok(underway.outcomes.every((e) => e.type !== 'arrived'));
  screen.provId = hidden.id;
  unit.provId = destination;
  unit.path = [];
  campaign.step();
  const after = campaign.observe(ALLY).briefing.coordination;
  assert.ok(after.outcomes.some((e) => e.type === 'arrived' && e.unitId === unit.id));
  assert.ok(campaign.state.plans.some((p) => p.target === screen.id && p.status === '失去接触'));
  assert.equal(campaign.observe('player').briefing, undefined);
  assert.ok(campaign.briefing.lookup({ kind: 'chronicle' }).events.some((e) => e.type === 'march_started'));
}

(async () => {
  const war = scenario(setup());
  assert.deepEqual(scenario(setup()), war);
  console.log('[PASS] Fixed seed: scouting, envoy, alliance, chat, independent participation, capture, peace refusal, losses and shared victory');
  await api();
  console.log('[PASS] Model adapter: visible state, thinking off, cancellation, late reply protection and resubmission');
  for (const [seed, stance] of [[65825, 'join'], [9701, 'decline_war'], [9703, null]]) await invitation(seed, stance);
  for (const seed of [65825, 9701, 9703]) await battlefield(seed);
  for (const [seed, lookup] of [[65825, false], [9701, false], [9703, true]]) await staleOrder(seed, lookup);
  await timeout();
  await objectiveAndOrders();
  console.log('[PASS] dev3: 3× invitation, 3× battlefield, 3× stale/hidden target, timeout and save round-trip');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
