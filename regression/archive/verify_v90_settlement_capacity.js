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
    for (const id of new Set([...s.tiles, ...s.territoryReserve])) {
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
assert.equal(PROVINCES_V5_META.settlement_cap, 150);
assert.deepEqual(sim.getSettlementCapacity(), { active: 40, reserved: 0, limit: 150, canFound: true });
const main = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
assert.ok(main);
assert.ok(sim.getTerritoryArea(main.tiles) >= 350);
assert.ok(sim.getTerritoryArea(main.territoryReserve) >= 1600);
assert.equal(sim.activeVillageCount(), 41);
const originalMainReserve = [...main.territoryReserve];
const ownedBefore = [...main.tiles];
sim.households = { core: 35, inlaw: 0, external: 0, serf: 0 };
Object.assign(sim.resources, { wealth: 3000, grain: 3000, wood: 3000 });
const up = sim.upgradeMainSettlement();
assert.ok(up.ok);
assert.ok(sim.getTerritoryArea(main.tiles) >= 500);
assert.ok(main.tiles.length > ownedBefore.length);
assert.deepEqual(main.territoryReserve, originalMainReserve);
assert.ok(main.tiles.every((id) => sim.provById.get(id).settlement_id === main.id));
assert.equal(sim.activeVillageCount(), 41);

const first = actors.spawnRefugeeBand({ foundingParty: true });
assert.ok(first?.territoryPlan);
assert.equal(sim.getSettlementCapacity().reserved, 1);
const fresh = { ...first.territoryPlan, ok: true };
assert.equal(sim.reserveRefugeeTerritory('duplicate', fresh), false);
assert.equal(sim.previewSettlementFounding(first.targetSlotId, false).ok, false);
actors._removeActor(first.id);
assert.equal(sim.getSettlementCapacity().reserved, 0);
assert.equal(sim.previewSettlementFounding(first.targetSlotId, false).ok, true);

const choices = candidates(sim);
let next = 0;
function moreVillage() {
  const index = sim._getTerritoryIndex();
  while (next < choices.length) {
    const p = choices[next++];
    if (index.occupied.has(p.id)) continue;
    const preview = sim.previewSettlementFounding(p.id, true, { index, main: false });
    if (!preview.ok) continue;
    const village = sim.foundSettlement(p.id, 'neutral', null, undefined, { requireWater: true });
    assert.ok(village);
    assert.ok(sim.getTerritoryArea(village.territoryReserve) >= 1200);
    return village;
  }
  throw new Error('No more legal plots');
}
let countedAt61;
while (sim.activeVillageCount() < 149) {
  const village = moreVillage();
  if (sim.activeVillageCount() === 61) countedAt61 = village;
}
assert.ok(countedAt61, 'New villages can exceed the old limit');
assert.equal(sim.getSettlementCapacity().canFound, true);
const lastInTransit = actors.spawnRefugeeBand({ foundingParty: true });
assert.ok(lastInTransit);
assert.equal(sim.getSettlementCapacity().reserved, 1);
assert.equal(sim.getSettlementCapacity().canFound, false);
assert.equal(sim.getSettlementCapacity(lastInTransit.id).canFound, true);
assert.equal(actors.spawnRefugeeBand({ foundingParty: true }), null);
assertNoOverlap(sim);

const savedSim = JSON.parse(JSON.stringify(sim.exportState()));
const savedActors = JSON.parse(JSON.stringify(actors.exportActorsState()));
const restored = world();
assert.ok(restored.sim.importState(savedSim));
assert.ok(restored.actors.importActorsState(savedActors));
assert.deepEqual(restored.sim.getSettlementCapacity(), { active: 149, reserved: 1, limit: 150, canFound: false });
assert.deepEqual(restored.sim.refugeeTerritoryPlans.get(lastInTransit.id), lastInTransit.territoryPlan);
assertNoOverlap(restored.sim);

lastInTransit.provId = lastInTransit.targetSlotId;
lastInTransit.path = [];
actors.stepDay();
assert.equal(sim.activeVillageCount(), 150);
assert.equal(sim.getSettlementCapacity().reserved, 0);
assert.equal(sim.getSettlementCapacity().canFound, false);
const lastVillage = sim.settlementById.get(sim.provById.get(lastInTransit.targetSlotId).settlement_id);
assert.equal(lastVillage.households, lastInTransit.households);
assert.ok(sim.getTerritoryArea(lastVillage.territoryReserve) >= 1200);
assert.match(sim.previewSettlementFounding(choices[next].id, true).reason, /150/);

Object.assign(countedAt61, { owner: 'player', isVassal: true, subType: 'vassal', households: 1050, vassalLoyalty: 90 });
main.tier = 6;
for (const [tier, area] of [[2, 500], [3, 700], [4, 950], [5, 1200]]) {
  Object.assign(sim.resources, { wealth: 5000, grain: 5000, wood: 5000 });
  const result = sim.upgradeVassalSettlement(countedAt61.id);
  assert.ok(result.ok, result.msg);
  assert.equal(countedAt61.tier, tier);
  assert.ok(sim.getTerritoryArea(countedAt61.tiles) >= area);
  assert.equal(sim.activeVillageCount(), 150);
}
assertNoOverlap(sim);

const legacy = sim.exportState();
for (const s of legacy.settlementsState) delete s.territoryReserve;
assert.ok(restored.sim.importState(legacy));
assert.equal(restored.sim.activeVillageCount(), 150);
assert.equal(restored.sim.getSettlementCapacity().canFound, false);
assert.deepEqual(restored.sim.settlementById.get(countedAt61.id).tiles, countedAt61.tiles);

lastVillage.households = 4;
assert.ok(sim.dissolveVillageBelowThreshold(lastVillage.id).dissolved);
assert.equal(sim.activeVillageCount(), 149);
assert.equal(sim.getSettlementCapacity().canFound, true);
assert.deepEqual(lastVillage.territoryReserve, []);

console.log('[PASS] V9.0 territorial capacity, actual expansion, 149+1 refugee, 150 hard cap, overlap, collapse and save compatibility');

