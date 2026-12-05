'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
global.window = global;

for (const file of ['data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'js/sim_engine.js', 'js/actors_combat.js']) {
  const filename = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(filename, 'utf8'), { filename });
}

let seed;
Math.random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function world() {
  seed = 722;
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  sim.totalDays = 100;
  return { sim, actors: new HedongActors.ActorsManager(sim), main: sim.settlementById.get(sim.playerSettlementId) };
}

function closeShelters(sim) {
  sim.setRefugeePolicy('closed');
  for (const s of sim.settlements) {
    if (!s.is_reserved_slot) Object.assign(sim.ensureSettlementStock(s), { wealth: 0, grain: 0, salt: 0 });
  }
}

function spawnPoor(w, households) {
  return w.actors.spawnNpcCrisisRefugee({
    anchorId: w.main.anchor_id, sourceId: w.main.id, households,
    provisions: { rations: 7, cash: 0 },
  });
}

function tick(w) {
  w.sim.totalDays++;
  w.actors.stepDay();
}

function targetBand(w, band, target) {
  band.banditTargetId = target.id;
  band.banditTargetUid = target.entityUid || target.id;
  band.banditTargetPolity = w.actors._banditPolity(target);
  band.path = w.actors.findPathAStar(band.provId, target.anchor_id);
}

function snapshot(w) {
  return JSON.parse(JSON.stringify({ sim: w.sim.exportState(), actors: w.actors.exportActorsState() }));
}

function restore(saved) {
  const w = world();
  assert.ok(w.sim.importState(saved.sim));
  assert.ok(w.actors.importActorsState(saved.actors));
  w.main = w.sim.settlementById.get(w.sim.playerSettlementId);
  return w;
}

{
  const w = world();
  closeShelters(w.sim);
  const first = spawnPoor(w, 2);
  const spareTile = [...w.sim.provById.values()].find((p) => p.passable && p.id !== w.main.anchor_id);
  first.provId = spareTile.id;
  const adjacent = spareTile.neighbors.find((edge) => w.actors._canCrossDryEdge(spareTile.id, edge.id));
  assert.ok(adjacent);
  const second = spawnPoor(w, 3);
  second.provId = adjacent.id;
  assert.equal(w.sim.getSettlementCapacity().reserved, 0);
  for (let day = 1; day < 7; day++) tick(w);
  assert.equal(w.actors.actors.some((a) => a.role === 'roaming_bandit'), false);
  assert.equal(w.actors.actors.find((a) => a.role === 'refugee').refugeeRationDays, 1);
  assert.equal(w.actors.actors.find((a) => a.role === 'refugee').refugeeDistressDays, 0);

  // Day 7 depletes rations -> distressDays becomes 1; days 8..12 reach distressDays === 6 without converting
  for (let day = 0; day < 6; day++) tick(w);
  assert.equal(w.actors.actors.some((a) => a.role === 'roaming_bandit'), false, 'no bandit before 7 continuous distress days');
  assert.equal(w.actors.actors.find((a) => a.role === 'refugee').refugeeRationDays, 0);
  assert.equal(w.actors.actors.find((a) => a.role === 'refugee').refugeeDistressDays, 6);

  const mid = restore(snapshot(w));
  assert.equal(mid.actors.actors.find((a) => a.role === 'refugee').refugeeRationDays, 0);
  assert.equal(mid.actors.actors.find((a) => a.role === 'refugee').refugeeDistressDays, 6);
  tick(mid);
  const band = mid.actors.actors.find((a) => a.role === 'roaming_bandit');
  assert.equal(band?.hp, 10);
  assert.equal(band.banditHouseholds, 5);
  assert.equal(mid.actors.actors.some((a) => a.role === 'refugee'), false);

  mid.actors._removeActorsWhere((a) => a.role === 'patrol');
  const newcomers = spawnPoor(mid, 2);
  newcomers.provId = band.provId;
  mid.actors._settleStrandedRefugees();
  assert.equal(band.hp, 10, 'newcomers with 7d rations do not join adjacent bandit immediately');
  for (let day = 0; day < 12; day++) {
    newcomers.provId = band.provId;
    tick(mid);
  }
  assert.equal(band.hp, 10, 'still does not join on distress day 6');
  newcomers.provId = band.provId;
  tick(mid);
  assert.equal(band.hp, 14, 'joins existing bandit on distress day 7');
  assert.equal(band.banditHouseholds, 7);
  assert.equal(mid.actors.actors.includes(newcomers), false);
}

{
  const w = world();
  closeShelters(w.sim);
  const lone = spawnPoor(w, 4);
  for (let day = 0; day < 12; day++) tick(w);
  assert.equal(w.actors.actors.includes(lone), true, 'lone group survives through distress day 6');
  assert.equal(lone.refugeeDistressDays, 6);
  tick(w);
  assert.equal(w.actors.actors.includes(lone), false, 'lone group starves on distress day 7');
  assert.equal(w.actors.actors.some((a) => a.role === 'roaming_bandit'), false);
  assert.ok(w.sim.events.some((event) => event.includes('4 户流民未能安身')));
  const legacy = spawnPoor(w, 1);
  const saved = snapshot(w);
  const record = saved.actors.actors.find((a) => a.id === legacy.id);
  delete record.refugeeCohorts;
  delete record.refugeeRationDays;
  delete record.refugeeDistressDays;
  delete record.lastRationDay;
  const restoredLegacy = restore(saved).actors.actors.find((a) => a.id === legacy.id);
  assert.equal(restoredLegacy.refugeeRationDays, 7);
  assert.equal(restoredLegacy.refugeeDistressDays, 0);

  const funded = w.actors.spawnRefugeeBand({ foundingParty: true });
  assert.ok(funded);
  assert.equal(w.sim.getSettlementCapacity().reserved, 1);
  funded.provId = funded.targetSlotId;
  funded.path = [];
  tick(w);
  const founded = w.sim.settlements.find((s) => s.anchor_id === funded.provId && !s.is_reserved_slot);
  assert.equal(founded.kind, 'village');
  assert.equal(founded.households, 12);
  assert.deepEqual(founded.stock, { grain: 27.6, wealth: 48, salt: 0, wood: 0, copper: 0 });
}
console.log('[PASS] seven-day starvation and merging, refugee absorption, reserved land, real household/fund transfer, and legacy save');

{
  const w = world();
  const { sim, actors, main } = w;
  Object.assign(sim.resources, { wealth: 300, grain: 500, salt: 60 });
  const origins = [...sim.bfsGraphDist([main.anchor_id], true, 6).keys()];
  const worldPath = (hops) => origins.find((id) => {
    const route = actors.findPathAStar(id, main.anchor_id);
    if (route.length !== hops) return false;
    const band = { provId: id, path: route, hp: 10 };
    actors._checkBanditDemand(band, main);
    return hops === 4 ? !band.banditDemand : Boolean(band.banditDemand);
  });
  const outside = worldPath(4);
  const inside = worldPath(3);
  assert.ok(outside && inside);
  const band = actors._spawnRoamingBandit(outside, sim.totalDays);
  targetBand(w, band, main);
  actors._checkBanditDemand(band, main);
  assert.equal(actors.getBanditExtortionNotice(), null);
  band.provId = inside;
  targetBand(w, band, main);
  const day = sim.totalDays;
  assert.equal(actors._prepareRoamingBandit(band), false);
  assert.equal(actors.getBanditExtortionNotice().grain, 70);
  assert.equal(actors.getBanditExtortionNotice().wealth, 50);
  actors.stepDay();
  assert.equal(sim.totalDays, day);
  const loaded = restore(snapshot(w));
  const loadedBand = loaded.actors.actors.find((a) => a.id === band.id);
  assert.equal(loaded.actors.getBanditExtortionNotice().target.id, main.id);
  loaded.sim.resources.wealth = 49;
  assert.equal(loaded.actors.resolveBanditExtortion('pay').ok, false);
  loaded.sim.resources.wealth = 300;
  const stability = loaded.sim.stability;
  assert.ok(loaded.actors.resolveBanditExtortion('pay').ok);
  assert.equal(loaded.sim.resources.wealth, 250);
  assert.equal(loaded.sim.resources.grain, 430);
  assert.equal(loaded.sim.stability, stability - 4);
  assert.equal(loadedBand.successfulRaids, 0);
  assert.equal(loaded.actors.getBanditExtortionNotice(), null);
  assert.equal(loaded.actors.resolveBanditExtortion('pay').ok, false);
  assert.equal(loaded.actors._canTargetBanditRaid(loadedBand, loaded.main), false);
  loaded.sim.totalDays += 29;
  assert.equal(loaded.actors._canTargetBanditRaid(loadedBand, loaded.main), false);
  assert.equal(loaded.actors._canTargetBanditRaid(loadedBand, { ...loaded.main, id: 'player_vassal' }), false);
  loaded.sim.totalDays++;
  assert.equal(loaded.actors._canTargetBanditRaid(loadedBand, loaded.main), true);
  assert.equal(loaded.actors._canTargetBanditRaid(loadedBand, { ...loaded.main, id: 'player_vassal' }), true);
}
console.log('[PASS] target-only three-tile demand, dynamic quote, modal persistence, no double payment, and thirty-day truce');

{
  const w = world();
  const { sim, actors, main } = w;
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.kind !== 'bandit');
  target.households = 5;
  const stock = sim.ensureSettlementStock(target);
  Object.assign(stock, { grain: 800, wealth: 800, salt: 10 });
  const npcBand = actors._spawnRoamingBandit(target.anchor_id, sim.totalDays);
  targetBand(w, npcBand, target);
  const npcStability = sim.getNpcStability(target);
  actors._prepareRoamingBandit(npcBand);
  assert.equal(target.stability, npcStability - 4);
  assert.equal(stock.grain, 730);
  assert.equal(stock.wealth, 750);
  assert.equal(npcBand.successfulRaids, 0);

  Object.assign(sim.households, { core: 40, inlaw: 0, serf: 0, external: 0 });
  sim.reconcileHouseholdsAndLabor();
  const defense = actors._getBanditDefense(main);
  assert.ok(defense >= 10);
  const weak = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
  targetBand(w, weak, main);
  actors._prepareRoamingBandit(weak);
  actors.resolveBanditExtortion('fight');
  const grainBefore = sim.resources.grain;
  actors._finishRoamingBanditDay(weak);
  assert.equal(sim.resources.grain, grainBefore);
  assert.equal(weak.successfulRaids, 0);
  actors._removeActor(weak.id);

  Object.assign(sim.households, { core: 5, inlaw: 0, serf: 0, external: 0 });
  sim.reconcileHouseholdsAndLabor();
  Object.assign(sim.resources, { wealth: 480, grain: 800, salt: 60 });
  const band = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
  band.hp = band.maxHp = 16;
  band.banditHouseholds = 8;
  targetBand(w, band, main);
  actors._prepareRoamingBandit(band);
  actors.resolveBanditExtortion('fight');
  actors._finishRoamingBanditDay(band);
  assert.equal(band.successfulRaids, 1);
  assert.deepEqual(band.carryingLoot, { wealth: 120, grain: 188 });
  assert.equal(sim.resources.wealth, 360);
  assert.equal(sim.resources.grain, 612);

  assert.ok(actors._setBanditCampRoute(band), "a successful raid leads to a reachable camp site");
  const hill = sim.provById.get(band.banditCampSite);
  assert.ok(sim.canFoundBanditCamp(hill.id));
  assert.equal(band.path.at(-1), hill.id);
  band.provId = hill.id;
  band.path = [];
  band.banditTruces.player = sim.totalDays + 30;
  const before = sim.activeVillageCount();
  assert.equal(sim.foundTempBanditCamp(hill.id, { ...band, role: 'refugee' }), null);
  assert.equal(sim.foundTempBanditCamp(hill.id, { ...band, hp: 5 }), null);
  assert.equal(sim.foundTempBanditCamp(hill.id, { ...band, carryingLoot: { wealth: 44, grain: 23 } }), null);
  const cap = sim.scaleV5.max_villages_total;
  sim.scaleV5.max_villages_total = before;
  assert.equal(sim.foundTempBanditCamp(hill.id, band), null);
  sim.scaleV5.max_villages_total = cap;
  actors._finishRoamingBanditDay(band);
  const camp = sim.settlements.find((s) => s.anchor_id === hill.id && s.kind === 'bandit' && !s.is_reserved_slot);
  assert.ok(camp);
  assert.equal(camp.hierarchy, 'bandit');
  assert.equal(camp.banditStage, 'temp_camp');
  assert.equal(camp.banditGarrison, band.hp);
  assert.deepEqual(camp.stock, { grain: 178, wealth: 120, salt: 0, wood: 0, copper: 0 });
  assert.equal(sim.activeVillageCount(), before + 1);
  assert.equal(actors.actors.includes(band), false);
  const savedCamp = restore(snapshot(w)).sim.settlementById.get(camp.id);
  assert.equal(savedCamp.banditGarrison, band.hp);
  assert.equal(savedCamp.kind, 'bandit');
  assert.equal(savedCamp.banditStage, 'temp_camp');
  assert.deepEqual(savedCamp.territoryReserve, [hill.id]);
  assert.equal(savedCamp.banditTruces.player, sim.totalDays + 30);
  assert.equal(actors._banditKeepsPeaceWithPlayer({ banditHomeId: camp.id }), true);
}
console.log('[PASS] NPC ransom, successful/failed raid, capped loot, actual garrison, bandit camp-only founding and cap persistence');

{
  const w = world();
  const { sim, actors } = w;
  const town = sim.settlementById.get('town_quwo');
  const patrol = {
    id: 'ai_quwo_patrol', faction: 'quwo', role: 'patrol', provId: town.anchor_id,
    sourceSettlementId: town.id, hp: 30, maxHp: 30, unitKey: 'unit_inf_bronze',
    path: [], stepProgress: 0, chariot: false,
  };
  actors.actors.push(patrol);
  actors.actors.push({ id: 'nomad', faction: 'di_tribes', role: 'nomad_raider', hp: 8, provId: town.anchor_id });
  const band = actors._spawnRoamingBandit(town.anchor_id, sim.totalDays);
  actors._stepTownPatrolInterceptAI();
  assert.equal(patrol.pursuitTargetId, band.id);
  const before = band.hp;
  actors._stepAiVsAiCombats();
  assert.ok(band.hp < before);
  sim.ensureSettlementStock(town).grain = 400;
  for (const guard of actors.actors.filter((a) => a.role === 'patrol' && a.sourceSettlementId === town.id)) {
    actors._removeActor(guard.id);
  }
  actors._stepBanditTownPurge();
  const purge = actors.actors.find((a) => a.banditPurge && a.sourceSettlementId === town.id);
  assert.ok(purge);
  assert.equal(purge.pursuitTargetId, band.id);
  assert.equal(sim.ensureSettlementStock(town).grain, 365);
}
console.log('[PASS] town prioritizes roaming bandits; eligible town dispatches real resources and a purge army');

{
  const w = world();
  const { sim, actors } = w;
  const town = sim.settlementById.get('town_quwo');
  actors.actors = [];
  closeShelters(sim);
  Object.assign(sim.resources, { grain: 0, wealth: 0 });
  const scoutTile = [...sim.bfsGraphDist([town.anchor_id], true, 7)].find(([id, distance]) => {
    if (distance < 3) return false;
    const route = actors.findPathAStar(town.anchor_id, id);
    return route.length >= 3 && route.length <= 7;
  })?.[0];
  assert.ok(scoutTile, 'real map has a patrol route to the band');
  const band = actors._spawnRoamingBandit(scoutTile, sim.totalDays);
  Object.assign(band, { hp: 30, maxHp: 30, morale: 60, banditHouseholds: 15, carryingLoot: { grain: 12, wealth: 8 } });
  const purge = {
    id: 'ai_quwo_purge_test', name: '曲沃清剿精锐', faction: 'quwo', role: 'town_purge',
    banditPurge: true, pursuitTargetId: band.id,
    unitKey: 'unit_inf_bronze', provId: town.anchor_id, sourceSettlementId: town.id,
    hp: 10, maxHp: 10, morale: 70, maxMorale: 70, path: [], stepProgress: 0, chariot: false,
  };
  actors.actors.push(purge);
  for (const s of sim.settlements) {
    const polity = actors._banditPolity(s);
    if (polity !== town.owner) band.banditTruces[polity] = sim.totalDays + 30;
  }
  let days = 0;
  while (actors.actors.includes(band) && days < 30) {
    tick(w);
    days++;
  }
  assert.ok(actors.actors.includes(purge), 'ten regulars survive a 30-bandit encounter');
  assert.ok(purge.hp <= 4, 'the ten-man detachment wins narrowly');
  assert.ok(!actors.actors.includes(band), 'town purge pursues then disperses the band');
  assert.equal(sim.ensureSettlementStock(town).grain, 12);
  assert.equal(sim.ensureSettlementStock(town).wealth, 8);
  assert.ok(sim.events.some((line) => line.includes('官军截剿告捷')));
  console.log(`[PASS] real-map chase, 10 bronze purge vs 30 bandits, ${days} days including pursuit, ${purge.hp} regulars remain`);
}

for (const [unitKey, size, morale, maxSurvivors] of [
  ['unit_militia_wood', 20, 55, 0],
  ['unit_militia_wood', 25, 55, 9],
  ['unit_inf_bronze', 10, 70, 4],
]) for (const terrain of ['terr_plains', 'terr_hills_forest']) {
  const w = world();
  const { sim, actors, main } = w;
  actors.actors = [];
  Object.assign(sim.households, { core: 64, inlaw: 0, external: 0, serf: 0 });
  sim.reconcileHouseholdsAndLabor();
  assert.ok(sim.getMainLevyCap() >= size, 'the detachment fits the actual levy cap');
  const tile = [...sim.provById.values()].find((p) => p.passable && p.combat_terrain_key === terrain);
  assert.ok(tile, 'field battle needs a real province of this terrain');
  const regular = {
    id: 'test_infantry', name: '步兵', faction: 'player', role: 'player_army',
    unitKey, sourceSettlementId: main.id, provId: tile.id,
    hp: size, maxHp: size, morale, maxMorale: morale, path: [], chariot: false,
  };
  actors.actors.push(regular);
  const band = actors._spawnRoamingBandit(tile.id, sim.totalDays);
  Object.assign(band, { hp: 30, maxHp: 30, morale: 60, banditHouseholds: 15 });
  assert.ok(actors._startCombat(regular, band));
  let days = 0;
  while (actors.combats.length && days < 30) {
    sim.totalDays++;
    actors._tickCombatDay();
    days++;
  }
  assert.equal(actors.combats.length, 0);
  if (maxSurvivors) {
    assert.ok(actors.actors.includes(regular));
    assert.ok(!actors.actors.includes(band));
    assert.ok(regular.hp <= maxSurvivors, 'the tested troop count wins narrowly');
  } else {
    assert.ok(!actors.actors.includes(regular));
    assert.ok(actors.actors.includes(band));
  }
  console.log(`[PASS] ${size} ${unitKey} vs 30 bandits on ${terrain}, ${days} combat days, ${regular.hp} remain`);
}

for (const [households, defenders, wins] of [[56, 25, true], [54, 24, false], [45, 20, false]]) {
  const w = world();
  const { sim, actors } = w;
  const village = sim.settlements.find((s) => s.owner === 'neutral' && s.tier === 1 && !s.is_reserved_slot && s.kind !== 'bandit');
  village.households = households;
  const stock = sim.ensureSettlementStock(village);
  Object.assign(stock, { grain: 250, wealth: 100 });
  assert.equal(actors._getSiegeGarrisonSpec(village, { rallyVillageMilitia: true }).expectedHp, defenders);
  const band = actors._spawnRoamingBandit(village.anchor_id, sim.totalDays);
  Object.assign(band, { hp: 30, maxHp: 30, banditHouseholds: 15 });
  targetBand(w, band, village);
  assert.ok(actors._prepareRoamingBandit(band));
  assert.equal(band.banditDemand.state, 'fight');
  actors._finishRoamingBanditDay(band);
  if (wins) {
    assert.equal(band.successfulRaids, 0);
    assert.equal(stock.grain, 250);
    assert.equal(stock.wealth, 100);
    assert.equal(village.households, households - 8);
    assert.ok(sim.events.some((e) => e.includes('守军阵亡 20 人')));
  } else {
    assert.equal(band.successfulRaids, 1);
    assert.equal(stock.grain, 188);
    assert.equal(stock.wealth, 75);
  }
  console.log(`[PASS] T1 village with ${defenders} militia ${wins ? 'repels 30 bandits with 5 militia survivors' : 'is raided by 30 bandits'}`);
}

{
  const w = world();
  const { sim, actors, main } = w;
  actors.actors = [];
  Object.assign(sim.households, { core: 50, inlaw: 0, external: 0, serf: 0 });
  sim.reconcileHouseholdsAndLabor();
  const plain = [...sim.provById.values()].find((p) => p.passable && p.combat_terrain_key === 'terr_plains');
  assert.ok(plain);
  const bronze = {
    id: 'armored-soldiers', name: '青铜步兵', faction: 'player', role: 'player_army', unitKey: 'unit_inf_bronze',
    sourceSettlementId: main.id, provId: plain.id, hp: 10, maxHp: 10, morale: 70, maxMorale: 70, path: [],
  };
  actors.actors.push(bronze);
  const band = actors._spawnRoamingBandit(plain.id, sim.totalDays);
  Object.assign(band, { hp: 30, maxHp: 30, banditHouseholds: 15 });
  assert.ok(actors._startCombat(bronze, band));
  actors._tickCombatDay();
  assert.equal(bronze.hp, 10, 'defense holds the first fractional hit');
  assert.equal(actors.combats[0].roamingBanditDamageRemainder, 2 / 3);
  const loaded = restore(snapshot(w));
  const restoredFight = loaded.actors.combats[0];
  assert.equal(restoredFight.roamingBanditDamageRemainder, 2 / 3);
  loaded.actors._tickCombatDay();
  assert.equal(restoredFight.player.hp, 9, 'saved fractional damage contributes to the second hit');
  console.log('[PASS] armor absorbs the first fractional hit; later hits and save/load account for the remainder');
}
