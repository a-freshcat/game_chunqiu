'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');

global.window = global;
for (const file of ['data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'js/sim_engine.js', 'js/actors_combat.js']) {
  const absolute = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(absolute, 'utf8'), { filename: absolute });
}

let seed = 722;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function world() {
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const actors = new HedongActors.ActorsManager(sim);
  return { sim, actors };
}

function candidates(sim) {
  const order = (p) => Math.imul(p.id ^ 3216, 1597334677) >>> 0;
  return [...sim.provById.values()]
    .filter((p) => p.passable && sim.getProvWaterDist(p) <= 4 && p.terrain_id <= 4)
    .sort((a, b) => order(a) - order(b) || a.id - b.id);
}

function assertNoOverlap(sim) {
  const used = new Set();
  for (const s of sim.settlements) {
    if (s.is_reserved_slot) continue;
    for (const id of new Set([...(s.tiles || []), ...(s.territoryReserve || [])])) {
      assert.ok(!used.has(id), 'settlement footprints overlap at ' + id);
      used.add(id);
    }
  }
  for (const reservation of sim.refugeeTerritoryPlans.values()) {
    for (const id of reservation.tiles) {
      assert.ok(!used.has(id), 'refugee reservation overlaps at ' + id);
      used.add(id);
    }
  }
}

const { sim, actors } = world();
const limit = sim.getSettlementCapacity().limit;
assert.equal(limit, 300);
const main = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
assert.ok(main);

const first = actors.spawnRefugeeBand({ foundingParty: true });
assert.ok(first?.territoryPlan, 'A founding party must reserve territory');
assert.equal(sim.getSettlementCapacity().reserved, 1);
assert.equal(sim.reserveRefugeeTerritory('duplicate', { ...first.territoryPlan, ok: true }), false);
assert.equal(sim.previewSettlementFounding(first.targetSlotId, false).ok, false);
actors._removeActor(first.id);
assert.equal(sim.getSettlementCapacity().reserved, 0);
assert.equal(sim.previewSettlementFounding(first.targetSlotId, false).ok, true);

const choices = candidates(sim);
let next = 0;
while (sim.activeVillageCount() < limit - 1) {
  const index = sim._getTerritoryIndex();
  let founded = false;
  while (next < choices.length) {
    const p = choices[next++];
    if (index.occupied.has(p.id)) continue;
    if (!sim.previewSettlementFounding(p.id, true, { index, main: false }).ok) continue;
    assert.ok(sim.foundSettlement(p.id, 'neutral', null, undefined, { requireWater: true }));
    founded = true;
    break;
  }
  assert.ok(founded, 'The current map must fit the capacity fixture');
}
assert.deepEqual(sim.getSettlementCapacity(), { active: limit - 1, reserved: 0, limit, canFound: true });
const last = actors.spawnRefugeeBand({ foundingParty: true });
assert.ok(last?.territoryPlan, 'Last legal founding party must reserve the final place');
assert.deepEqual(sim.getSettlementCapacity(), { active: limit - 1, reserved: 1, limit, canFound: false });
assert.equal(sim.getSettlementCapacity(last.id).canFound, true);
assert.equal(actors.spawnRefugeeBand({ foundingParty: true }), null);
assertNoOverlap(sim);

const restored = world();
assert.ok(restored.sim.importState(JSON.parse(JSON.stringify(sim.exportState()))));
assert.ok(restored.actors.importActorsState(JSON.parse(JSON.stringify(actors.exportActorsState()))));
assert.deepEqual(restored.sim.getSettlementCapacity(), { active: limit - 1, reserved: 1, limit, canFound: false });
assert.deepEqual(restored.sim.refugeeTerritoryPlans.get(last.id), last.territoryPlan);
assertNoOverlap(restored.sim);

const restoredParty = restored.actors.actors.find(a => a.id === last.id);
assert.ok(restoredParty, 'The last founding party must survive loading');
restoredParty.provId = last.targetSlotId;
restoredParty.path = [];
restored.actors.stepDay();
assert.deepEqual(restored.sim.getSettlementCapacity(), { active: limit, reserved: 0, limit, canFound: false });
const founded = restored.sim.settlementById.get(restored.sim.provById.get(last.targetSlotId).settlement_id);
assert.equal(founded?.households, last.households);
assertNoOverlap(restored.sim);

founded.households = 4;
assert.ok(restored.sim.dissolveVillageBelowThreshold(founded.id).dissolved);
assert.deepEqual(restored.sim.getSettlementCapacity(), { active: limit - 1, reserved: 0, limit, canFound: true });
assert.deepEqual(founded.territoryReserve, []);
assert.ok(restored.actors.spawnRefugeeBand({ foundingParty: true })?.territoryPlan);
console.log('[PASS] Settlement capacity: founding reservation, save/load, completion and reopening a slot');
