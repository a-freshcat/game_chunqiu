'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
for (const file of ['data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'js/sim_engine.js']) {
  const source = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(source, 'utf8'), { filename: source });
}

function makeWorld() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  sim.random = () => 0;
  return sim;
}

const weiCap = 'town_wei';
const jieyi = 'cap_jieyi';
const quwo = 'town_quwo';
const ai = makeWorld();
for (const target of [weiCap, quwo]) {
  assert.ok(ai.getFactionPowerComparison(target).aiStronger);
  ai.adjustSettlementRelScore(target, -39 - ai.getSettlementRelScore(target));
}
assert.equal(ai._stepAiSuzerainDiplomacySeason().filter((event) => [weiCap, quwo].includes(event.suzerainId)).length, 0);
for (const target of [weiCap, quwo]) ai.adjustSettlementRelScore(target, -1);
const started = ai._stepAiSuzerainDiplomacySeason().filter((event) => event.type === 'fabricate_started');
assert.ok([weiCap, quwo].every((id) => started.some((event) => event.suzerainId === id)));
ai.totalDays += 30;
const finished = ai.stepDailyTimers().completedAiCbs;
assert.ok([weiCap, quwo].every((id) => finished.includes(id) && ai.getAiCasusBelliAgainstPlayer(id)));

const player = makeWorld();
player.resources.wealth = 100;
const sameState = player.settlements.find((s) => s.id !== jieyi
  && !s.is_reserved_slot && player.getPolityKeyForSettlement(s) === 'state_wei');
assert.ok(sameState);
assert.ok(player.startFabricateCb(jieyi).ok);
assert.equal(player.getFabricateCbCooldownDays(sameState), 120);
assert.equal(player.startFabricateCb(sameState.id).ok, false);
assert.ok(player.startFabricateCb(quwo).ok);
assert.equal(player.resources.wealth, 50);
const currentSave = player.exportState();
const restored = makeWorld();
assert.ok(restored.importState(currentSave));
assert.equal(restored.getFabricateCbCooldownDays(restored.settlementById.get(quwo)), 120);
assert.equal(restored.getFabricateCbCooldownDays(restored.settlementById.get(jieyi)), 120);

const oldSave = { ...currentSave, cbFabrications: currentSave.cbFabrications.filter((job) => job.settlementId === jieyi),
  cbFabricateCooldownDay: currentSave.totalDays + 120 };
delete oldSave.cbFabricateCooldowns;
assert.ok(restored.importState(oldSave));
assert.equal(restored.getFabricateCbCooldownDays(restored.settlementById.get(jieyi)), 120);
assert.equal(restored.getFabricateCbCooldownDays(restored.settlementById.get(quwo)), 0);
restored.totalDays += 30;
restored.stepDailyTimers();
assert.ok(restored.getCasusBelli(jieyi));
const oldCompleted = { ...restored.exportState(), cbFabricateCooldownDay: oldSave.cbFabricateCooldownDay };
delete oldCompleted.cbFabricateCooldowns;
assert.ok(restored.importState(oldCompleted));
assert.equal(restored.getFabricateCbCooldownDays(restored.settlementById.get(jieyi)), 90);
assert.equal(restored.getFabricateCbCooldownDays(restored.settlementById.get(quwo)), 0);
console.log('[PASS] AI threshold -40, concurrent rival claims, per-polity player cooldown, save round-trips and legacy migration');
