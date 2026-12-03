'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance: realPerformance } = require('node:perf_hooks');

const sidebarVerification = fs.readFileSync(path.join(__dirname, 'verify_ui_sidebar_v96.js'), 'utf8');
const setupEnd = sidebarVerification.indexOf('// 1. HTML structure');
assert.ok(setupEnd > 0);
new Function('require', '__dirname', sidebarVerification.slice(0, setupEnd))(require, __dirname);
global.performance = realPerformance;

function observer(seed) {
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  return HedongHUD.createGameController('farm', 'easy', 'spectator');
}

async function findWarStop(game, matches, days) {
  const deadline = game.sim.totalDays + days;
  for (let attempt = 0; attempt < 100 && game.sim.totalDays < deadline; attempt++) {
    const stop = await game.jumpToNextWarEvent({ maxDays: deadline - game.sim.totalDays });
    if (matches(stop, game.ledger.find(stop.warId))) return stop;
    if (!stop.stoppedBy) break;
  }
  assert.fail('Expected war milestone was not reached.');
}

async function checkObserver() {
  const game = observer(9701);
  const { sim, ledger, eventEngine, actorsMgr } = game;
  const initialResources = { ...sim.resources };
  assert.equal(sim.playerSettlementId, null);
  assert.equal(sim.isExplored(sim.settlementById.get('cap_luoyi').anchor_id), true);
  assert.equal(document.getElementById('side-panel').inert, true);
  assert.equal(sim.applyPolicy('relief').ok, false);
  let timerRan = false;
  setTimeout(() => { timerRan = true; }, 0);
  const quiet = await game.jumpToNextWarEvent({ maxDays: 100 });
  assert.equal(timerRan, true);
  assert.equal(quiet.steps, 100);
  assert.equal(quiet.stoppedBy, null);
  assert.match(document.getElementById('spectator-jump-status').textContent, /暂无新战事/);
  assert.deepEqual(sim.resources, initialResources);
  assert.equal(eventEngine.pendingEvent, null);
  assert.ok(actorsMgr.actors.every((actor) => actor.faction !== 'player'));
  const request = game.jumpToNextWarEvent();
  document.getElementById('btn-spectator-jump').onclick();
  assert.equal((await request).cancelled, true);
  assert.equal(sim.speed, 0);
  const mobilization = await findWarStop(game, (stop, war) => stop.stoppedBy === 'mobilize' && war?.title === '曲沃伐翼', 1800);
  assert.equal(mobilization.stoppedBy, 'mobilize');
  const raid = ledger.find(mobilization.warId);
  assert.equal(raid.title, '曲沃伐翼');
  assert.equal(mobilization.endDay, raid.started);
  const conclusion = await findWarStop(game, (stop) => stop.stoppedBy === 'conclude' && stop.warId === raid.id, 220);
  assert.equal(conclusion.stoppedBy, 'conclude');
  assert.equal(conclusion.endDay, raid.ended);
  assert.equal(game.saveSlot('1', true), true);
  assert.equal(game.loadSlot('1'), true);
  assert.equal(game.ledger.find(raid.id).status, 'closed');
  console.log('[PASS] Observer isolation, elapsed seasons, timer yield, cancellation, Jin mobilization and resolution, saved observer wars',
    mobilization.endDay, conclusion.endDay);
  game.destroy();
}

function checkHegemonChallenge() {
  const game = observer(530);
  const { sim, actorsMgr, ledger } = game;
  const yi = sim.settlementById.get('cap_yi');
  const quwo = sim.settlementById.get('town_quwo');
  quwo.tier = 6;
  quwo.households = 8000;
  yi.households = 80;
  for (const unit of actorsMgr.actors) {
    if (unit.faction === 'jin_yi') unit.hp = 1;
  }
  sim.ensureSettlementStock(quwo).wealth = 300000;
  sim.ensureSettlementStock(quwo).grain = 0;
  sim.ensureHegemonState().everCrowned = true;
  sim.hegemonState.incumbent = { polityKey: 'jin_yi', capitalId: yi.id, name: yi.name };
  sim.computeHegemonStatus(null, { allowCrown: true });
  assert.equal(sim.hasHegemonWarClaim('quwo', 'jin_yi'), true);
  assert.equal(ledger.considerHegemonChallenge(), null, 'There must be no declaration when a real army cannot be dispatched.');
  sim.ensureSettlementStock(quwo).grain = 3000;
  sim.day = sim.daysPerSeason;
  assert.equal(game.advanceOneDay({ suppressSeasonAudio: true }).seasonSettled, true);
  const war = ledger.wars.find((entry) => entry.campaignKey === 'HEGEMON_CHALLENGE');
  assert.ok(war);
  assert.equal(war.attacker, 'quwo');
  assert.equal(war.targets[0].defender, 'jin_yi');
  assert.ok(actorsMgr.actors.some((army) => army.historicalWarId === war.id && army.hp > 0));
  assert.equal(ledger.considerHegemonChallenge(), null, 'An active challenger cannot open another copy of the same war.');
  for (let days = 0; war.status === 'active' && days < 230; days++) {
    assert.equal(game.advanceOneDay({ suppressSeasonAudio: true }).advanced, true);
  }
  assert.equal(war.status, 'closed');
  assert.ok(war.battles.some((battle) => battle.ended != null && Object.values(battle.losses).some((loss) => loss > 0)));
  assert.equal(war.targets[0].heldAtPeace, true);
  assert.equal(yi.owner, 'quwo');
  assert.equal(sim.hegemonState.incumbent?.polityKey, 'quwo');
  assert.equal(ledger.considerHegemonChallenge(), null);
  console.log('[PASS] Double leader claim, affordability, seasonal NPC declaration, siege, losses and incumbent succession',
    war.started, war.ended);
  game.destroy();
}

function checkHistoricalDispatch() {
  const game = observer(303);
  const { sim, eventEngine, ledger, actorsMgr } = game;
  const quwo = sim.settlementById.get('town_quwo');
  sim.ensureSettlementStock(quwo).grain = 0;
  const ruler = { owner: 'quwo', suzId: quwo.id };
  const cancelled = eventEngine._beginGengHuoWeiCampaign(ruler, 'y661_jin_annex');
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(ledger.milestoneSequence, 0);
  assert.equal(cancelled.armyIds.length, 0);
  ledger.reset();
  sim.ensureSettlementStock(quwo).grain = 140;
  const single = eventEngine._beginGengHuoWeiCampaign(ruler, 'y661_jin_annex');
  assert.equal(single.armyIds.length, 1);
  assert.equal(ledger.milestones[0].type, 'declare');
  for (const unit of [...actorsMgr.actors]) {
    if (unit.historicalWarId === single.id) actorsMgr._removeActor(unit.id);
  }
  ledger.reset();
  sim.ensureSettlementStock(quwo).grain = 2000;
  const campaign = eventEngine._beginGengHuoWeiCampaign(ruler, 'y661_jin_annex');
  assert.equal(campaign.armyIds.length, 2);
  for (let days = 0; campaign.status === 'active' && days < 230; days++) {
    assert.equal(game.advanceOneDay({ suppressSeasonAudio: true }).advanced, true);
  }
  assert.equal(campaign.status, 'closed');
  assert.ok(campaign.battles.some((battle) => battle.ended != null));
  const allied = campaign.allianceInvites.find((invite) => invite.engagedDay != null);
  assert.ok(allied?.dispatchedHp > 0 && allied.day <= allied.arrivedDay && allied.arrivedDay <= allied.engagedDay);
  assert.ok(campaign.battles.some((battle) => battle.merit?.defense[allied.ally] > 0));
  assert.equal(ledger.name('state_geng'), '耿');
  assert.equal(ledger.name('state_huo'), '霍');
  console.log('[PASS] 661 campaign cancellation, one/two dispatched armies, allied arrival, engagement and contribution', allied.ally);
  game.destroy();
}

(async () => {
  await checkObserver();
  checkHegemonChallenge();
  checkHistoricalDispatch();
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
