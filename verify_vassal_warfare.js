'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
for (const name of ['data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'js/sim_engine.js', 'js/actors_combat.js']) {
  const file = path.join(__dirname, 'mvp_web', name);
  vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
}

function world() {
  let seed = 722;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  sim.settlementById.get(sim.playerSettlementId).tier = 6;
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  Object.assign(sim.resources, { grain: 6000, salt: 500, wealth: 5000, wood: 5000 });
  const villages = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  for (const village of villages) sim.exploredProvIds.add(village.anchor_id);
  return { sim, actors, villages };
}

function attach(sim, village, tier) {
  assert.ok(sim.resolveConquestChoice(village.id, 'vassal').ok);
  Object.assign(village, { tier, households: 80, vassalLoyalty: 95 });
  return village;
}

function fightAtTarget(sim, actors, campaign, target) {
  const units = campaign.members.map((member) => actors.actors.find((actor) => actor.id === member.actorId));
  if (campaign.phase === 'rally') {
    for (const unit of units) Object.assign(unit, { provId: campaign.rallyId, path: [] });
    actors._stepCampaign(campaign);
    assert.equal(campaign.phase, 'march');
  }
  for (const unit of units) Object.assign(unit, { provId: target.anchor_id, path: [] });
  actors._stepCampaign(campaign);
  assert.equal(campaign.phase, 'siege');
  const battle = actors.getCombatAtProv(target.anchor_id);
  assert.ok(battle && battle.campaignId === campaign.id);
  const previousDay = sim.totalDays;
  const provisions = campaign.grainRations;
  sim.totalDays++;
  actors._stepCampaign(campaign);
  assert.ok(campaign.grainRations < provisions, 'The battle consumes provisions by the day');
  const remaining = campaign.grainRations;
  actors._stepCampaign(campaign);
  assert.equal(campaign.grainRations, remaining, 'An extra tick on the same day never bills twice');
  assert.equal(sim.totalDays, previousDay + 1);
  battle.enemy.hp = 0;
  actors._concludeCombat(battle, 'win');
}

{
  const { sim, actors, villages } = world();
  const small = attach(sim, villages[1], 1);
  const large = attach(sim, villages[2], 3);
  const ids = [small.id, large.id];
  const invalid = actors.levyVassalBatch(ids, 8, 8);
  assert.equal(invalid.ok, false);
  assert.equal(actors.actors.length, 0);
  const quote = actors.quoteVassalBatch(ids, 10, 3);
  assert.ok(quote.ok, quote.msg);
  assert.equal(quote.orders.find((order) => order.settlement === small).archerCount, 0);
  assert.equal(quote.orders.find((order) => order.settlement === large).archerCount, 3);
  const resources = { ...sim.resources };
  assert.ok(actors.levyVassalBatch(ids, 10, 3).ok);
  assert.equal(actors.actors.reduce((sum, army) => sum + army.hp, 0), 10);
  assert.equal(actors.actors.filter((army) => army.unitKey === 'unit_archer').reduce((sum, army) => sum + army.hp, 0), 3);
  assert.equal(sim.resources.wood, resources.wood - 9);
  assert.equal(sim.resources.wealth, resources.wealth - 6);
  assert.equal(actors.levyVassalBatch(ids, 1, 0).ok, false, 'One ordinary levy per subject per year');
}

{
  const { sim, actors, villages } = world();
  const leader = attach(sim, villages[1], 4);
  const supporter = attach(sim, villages[2], 3);
  const town = sim.settlementById.get('town_quwo');
  sim.exploredProvIds.add(town.anchor_id);
  town.households = 30;
  const savedGarrisonSpec = actors._getSiegeGarrisonSpec.bind(actors);
  actors._getSiegeGarrisonSpec = (target) => ({ ...savedGarrisonSpec(target), expectedHp: 5 });
  assert.equal(actors.previewCampaign(town.id, [supporter.id]).ok, false);
  assert.equal(actors.previewCampaign('cap_luoyi').ok, false, 'Royal capital stays protected');
  const quote = actors.previewCampaign(town.id, [leader.id, supporter.id]);
  assert.ok(quote.ok, quote.msg);
  assert.equal(quote.units.length, 2);
  const treasury = sim.resources.grain;
  assert.ok(actors.startCampaign(town.id, [leader.id, supporter.id]).ok);
  assert.equal(sim.resources.grain, treasury - quote.grainCost);
  assert.equal(sim.diplomacy.quwo, 'hostile');
  const campaign = actors.campaign;
  const ids = campaign.members.map((member) => member.actorId);
  fightAtTarget(sim, actors, campaign, town);
  assert.equal(actors.pendingConquest.settlement.id, town.id);
  assert.ok(actors.resolvePendingConquest('vassal', { keepCampaign: true }).ok);
  assert.equal(sim.flags.quwoConquered, true);
  assert.equal(actors.campaign.phase, 'awaitingOrder');
  const waiting = actors.exportActorsState();
  assert.ok(actors.importActorsState(waiting), 'A waiting coalition round-trips through the existing save entry point');
  assert.equal(actors.campaign.phase, 'awaitingOrder');
  const next = villages[0];
  const quoteNext = actors.previewCampaignContinuation(next.id);
  assert.ok(quoteNext.ok, quoteNext.msg);
  const before = actors.actors.filter((a) => a.campaignId === actors.campaign.id).map((a) => [a.id, a.hp]);
  assert.ok(actors.continueCampaign(next.id).ok);
  assert.deepEqual(actors.campaign.members.map((m) => m.actorId), ids);
  assert.deepEqual(actors.actors.filter((a) => a.campaignId === actors.campaign.id).map((a) => [a.id, a.hp]), before);
  assert.equal(leader.lastLevyYear, sim.year, 'Continuation uses the original muster');
  assert.equal(actors.campaign.targetId, next.id);
}

{
  const { sim, actors, villages } = world();
  const pairs = villages
    .map((v) => {
      const near = sim.bfsGraphDist([v.anchor_id], true, 12);
      const t = villages.filter((o) => o !== v && near.has(o.anchor_id))
        .sort((a, b) => near.get(a.anchor_id) - near.get(b.anchor_id) || a.id.localeCompare(b.id))[0];
      return t ? [v, t, near.get(t.anchor_id)] : null;
    })
    .filter(Boolean)
    .sort((a, b) => a[2] - b[2] || a[1].id.localeCompare(b[1].id));
  assert.ok(pairs.length > 0, 'need two neutral villages within 12 hops');
  const sponsor = attach(sim, pairs[0][0], 3);
  const target = pairs[0][1];
  target.households = 7;
  sim.ensureSettlementStock(sponsor).grain = 6000;
  sim.totalDays = 30;
  sponsor.autonomousWarfare = false;
  actors._considerAutonomousCampaign();
  assert.equal(actors.autonomousCampaign, null, 'An opted-out vassal does not start a war');
  delete sponsor.autonomousWarfare;
  actors._considerAutonomousCampaign();
  assert.equal(actors.autonomousCampaign?.sponsorId, sponsor.id, 'Autonomous warfare defaults to on');
  assert.equal(actors.autonomousCampaign?.targetId, target.id);
}

{
  const { sim, actors, villages } = world();
  const sponsor = attach(sim, villages[2], 3);
  const other = attach(sim, villages[3], 3);
  const [target, playerTarget] = villages;
  sponsor.autonomousWarfare = false;
  assert.equal(actors.previewCampaign(target.id, [sponsor.id], sponsor).ok, false);
  assert.ok(sim.importState(sim.exportState()));
  const restoredSponsor = sim.settlementById.get(sponsor.id);
  assert.equal(restoredSponsor.autonomousWarfare, false);
  delete restoredSponsor.autonomousWarfare;
  const restoredTarget = sim.settlementById.get(target.id);
  restoredTarget.households = 7;
  const stock = sim.ensureSettlementStock(restoredSponsor);
  stock.grain = 6000;
  const autonomous = actors.previewCampaign(restoredTarget.id, [restoredSponsor.id], restoredSponsor);
  assert.ok(autonomous.ok, autonomous.msg);
  const playerGrain = sim.resources.grain;
  assert.ok(actors.startCampaign(restoredTarget.id, [restoredSponsor.id], {}, restoredSponsor).ok);
  assert.equal(stock.grain, 6000 - autonomous.grainCost);
  assert.equal(sim.resources.grain, playerGrain);
  assert.ok(actors.startCampaign(playerTarget.id, [other.id]).ok);
  assert.ok(actors.importActorsState(actors.exportActorsState()), 'A player campaign and one autonomous campaign can round-trip together');
  const playerWarId = actors.campaign.id;
  const localBefore = stock.grain;
  const publicBefore = sim.resources.grain;
  fightAtTarget(sim, actors, actors.autonomousCampaign, restoredTarget);
  assert.equal(sim.getSubjectSuzerain(restoredTarget)?.id, restoredSponsor.id);
  assert.equal(stock.grain, localBefore + 55);
  assert.equal(sim.resources.grain, publicBefore);
  assert.equal(actors.pendingConquest, null, 'Autonomous results do not await player disposition');
  assert.equal(actors.autonomousCampaign.phase, 'returning');
  assert.equal(actors.campaign.id, playerWarId);
}

console.log('[PASS] 批量步弓、同阶攻城、军粮、战后续征、双征讨存档与附庸自行结算。');
