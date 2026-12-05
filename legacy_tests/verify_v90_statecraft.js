'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

global.window = global;
for (const name of [
  'data/balance_config_v5.js', 'data/provinces_v5_meta.js',
  'js/sim_engine.js', 'js/actors_combat.js',
]) {
  const file = path.join(__dirname, 'mvp_web', name);
  vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
}

let seed = 722;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function createWorld() {
  seed = 722;
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  const main = sim.settlementById.get(sim.playerSettlementId);
  main.tier = 4;
  main.hierarchy = 'town';
  Object.assign(sim.resources, { grain: 4000, wealth: 4000, wood: 4000, salt: 200 });
  sim.prestige = 200;
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  const distance = sim.bfsGraphDist([main.anchor_id], false, 14);
  const candidates = sim.settlements.filter((s) => s.owner === 'neutral' && s.subType === 'neutral'
    && !s.is_reserved_slot && s.tier <= 3 && distance.has(s.anchor_id));
  const village = candidates.sort((a, b) => distance.get(a.anchor_id) - distance.get(b.anchor_id))[0];
  assert.ok(village, 'test requires a reachable neutral village');
  sim.settlementRelations[village.id] = 30;
  const aggressor = sim.settlementById.get('town_quwo');
  return {sim, actors, main, village, aggressor};
}

function makeRaid(w, provId = w.aggressor.anchor_id) {
  const { actors, village, aggressor } = w;
  const raid = {
    id: 'verification-raiders', name: '曲沃营兵', faction: aggressor.owner, sourceSettlementId: aggressor.id,
    provId, role: 'hostile', hp: 22, maxHp: 22, morale: 75, maxMorale: 75,
    targetSettlementId: village.id, spriteType: 'unit_militia_wood', unitKey: 'unit_militia_wood',
    chariot: false, path: [], stepProgress: 0,
  };
  actors.actors.push(raid);
  return raid;
}

{
  const {sim, main, village} = createWorld();
  assert.equal(sim.canFoundState().ok, false);
  assert.equal(sim.getNominalProtectionCap(), 3);
  const vassalCap = sim.getMaxVassalsCap();
  const threshold = sim.getPeaceVassalPrestigeThreshold(village);
  assert.equal(sim.grantNominalProtection(village).ok, true);
  assert.equal(village.suzerainId, 'player');
  assert.equal(village.affiliation, 'nominal');
  assert.equal(sim.getPeaceVassalPrestigeThreshold(village), threshold - 15);
  assert.equal(sim.getExternalVassals().length, 0);
  assert.equal(sim.getMaxVassalsCap(), vassalCap);
  assert.equal(sim.grantNominalProtection(village).ok, false);

  const [kin, vassal] = sim.settlements.filter((s) => s !== village && s.owner === 'neutral'
    && s.subType === 'neutral' && !s.is_reserved_slot);
  Object.assign(kin, {owner:'player', isKinBranch:true, subType:'kin_branch'});
  Object.assign(vassal, {owner:'player', isVassal:true, subType:'vassal', tier:5, hierarchy:'city'});
  const capBefore = sim.getMaxVassalsCap();
  const floor = sim.getPrestigeFloor();
  const before = {...sim.resources};
  assert.equal(sim.foundPlayerState('A城').ok, false);
  assert.equal(sim.foundPlayerState('魏').ok, true);
  assert.deepEqual(sim.playerState, {founded: true, stateName:'魏', foundedYear:sim.year, capitalId:vassal.id});
  assert.equal(sim.resources.wealth, before.wealth - 300);
  assert.equal(sim.resources.grain, before.grain - 150);
  assert.equal(sim.getMaxVassalsCap(), capBefore + 2);
  assert.equal(sim.getNominalProtectionCap(), 6);
  assert.equal(sim.getPrestigeFloor(), floor + 50);
  assert.equal(sim.foundPlayerState('韩').ok, false);
  for (const s of [main, kin, vassal, village]) assert.match(sim.getPlayerSettlementLabel(s), /^【魏国】/);
  assert.match(sim.getPlayerSettlementLabel(village, true), /^【魏】庇·/);
  assert.match(sim.events[0], /【魏国】/);
  assert.equal(sim.exportState().settlementsState.find((s) => s.id === village.id).suzerainId, 'player');
  assert.equal(sim.releaseNominalProtection(village).ok, true);
  assert.equal(sim.getPeaceVassalPrestigeThreshold(village), threshold);
  console.log('[PASS] T4 nominal protection, T5 captured-city founding, state benefits and unified labels');
}

{
  const w = createWorld();
  const {sim, actors, village, aggressor} = w;
  assert.equal(sim.grantNominalProtection(village).ok, true);
  const raid = makeRaid(w);
  sim.isVisible = () => false;
  const incident = actors._startProtectedAttack(village, raid, aggressor);
  const scout = actors.actors.find((a) => a.id === incident.scoutId);
  assert.ok(scout.path.length > 0 && scout.path.length <= 18);
  assert.equal(scout.hp, 4);
  assert.equal(scout.reportBadge, '报');
  assert.equal(actors.getProtectedAttackNotice(), null);
  const savedSim = sim.exportState();
  const savedActors = actors.exportActorsState();
  const resume = createWorld();
  assert.equal(resume.sim.importState(savedSim), true);
  assert.equal(resume.actors.importActorsState(savedActors), true);
  resume.sim.isVisible = () => false;
  for (let i = 0; i < 110 && !resume.actors.getProtectedAttackNotice(); i++) {
    resume.sim.totalDays++;
    resume.actors.stepDay();
  }
  assert.equal(resume.actors.getProtectedAttackNotice()?.id, incident.id);
  assert.equal(resume.sim.speed, 0);
  assert.equal(resume.actors.actors.some((a) => a.id === scout.id), false);
  const loadedAtNotice = resume.sim.exportState();
  assert.equal(createWorld().sim.importState(loadedAtNotice), true);
  console.log('[PASS] off-screen four-person courier travels on the real map, including save and resume');
}

{
  const w = createWorld();
  const {sim, actors, village, aggressor} = w;
  sim.grantNominalProtection(village);
  const raid = makeRaid(w);
  sim.isVisible = () => false;
  const incident = actors._startProtectedAttack(village, raid, aggressor);
  const scout = actors.actors.find((a) => a.id === incident.scoutId);
  raid.provId = scout.provId;
  assert.equal(actors._stepProtectedScout(scout), false);
  assert.equal(actors.getProtectedAttackNotice(), null);
  assert.equal(sim.pendingProtectedAttackState.length, 0);
  console.log('[PASS] hidden courier interception suppresses the notice');
}

for (const kind of ['paid', 'refused', 'claim']) {
  const w = createWorld();
  const {sim, actors, village, aggressor} = w;
  assert.ok(sim.grantNominalProtection(village).ok);
  const vassal = sim.settlements.find((s) => s !== village && s.owner === 'neutral' && !s.is_reserved_slot);
  Object.assign(vassal, {owner:'player', isVassal:true, subType:'vassal', vassalLoyalty:70});
  const raid = makeRaid(w, village.anchor_id);
  sim.isVisible = () => true;
  assert.equal(actors._checkProtectedRaid(raid), true);
  const notice = actors.getProtectedAttackNotice();
  assert.ok(notice);
  assert.equal(sim.speed, 0);
  const before = {...sim.resources};
  const stock = sim.ensureSettlementStock(aggressor);
  const demand = actors.getProtectedAttackDemand(notice);
  Object.assign(stock, {grain:500, wealth:500});
  sim.households.core = kind === 'paid' ? 5000 : 20;
  const attackRel = sim.getSettlementRelScore(aggressor.id);
  const villageRel = sim.getSettlementRelScore(village.id);
  const result = actors.resolveProtectedAttack(kind === 'claim' ? 'claim' : 'demand');
  assert.equal(result.ok, true);
  assert.equal(actors.getProtectedAttackNotice(), null);
  if (kind === 'paid') {
    assert.equal(result.paid, true);
    assert.equal(sim.resources.wealth, before.wealth + demand.wealth);
    assert.equal(sim.resources.grain, before.grain + demand.grain);
    assert.equal(stock.wealth, 500 - demand.wealth);
    assert.equal(raid.targetSettlementId, null);
    assert.equal(sim.getCasusBelli(aggressor.id), null);
  } else {
    const days = kind === 'claim' ? 540 : 360;
    assert.equal(sim.getCasusBelli(aggressor.id).remainingDays, days);
    assert.equal(sim.canDeclareNpcWar(aggressor.id).ok, true);
    if (kind === 'refused') {
      sim.markSingleVillageHostile(aggressor);
      assert.equal(sim.declareNpcWar(aggressor.id).ok, true);
      assert.ok(sim.getPlayerOffensiveWar(aggressor.id));
    }
    if (kind === 'claim') {
      assert.equal(sim.getSettlementRelScore(aggressor.id), attackRel - 40);
      assert.equal(sim.getSettlementRelScore(village.id), villageRel + 5);
      assert.equal(vassal.vassalLoyalty, 75);
    }
  }
}
console.log('[PASS] visible protection incident, paid demand and retreat, rejected demand, and direct 540-day claim');

{
  const {sim, village, main, aggressor} = createWorld();
  assert.ok(sim.getNpcStability(village) >= 65 && sim.getNpcStability(village) <= 75);
  village.stability = 74;
  sim.recordNpcBattleLoss(village);
  assert.equal(village.stability, 59);
  sim._stepNpcStability(village, true);
  assert.equal(village.stability, 47);
  village.taxRate = 0.4;
  sim._stepNpcStability(village, false);
  assert.equal(village.stability, 39);
  village.taxRate = 0.25;
  sim.seasonCount += 2;
  sim._stepNpcStability(village, false);
  assert.equal(village.stability, 43);
  village.stability = 60;
  assert.equal(sim.previewMoneyRecruit(village, 900).ok, false);
  village.stability = 59;
  const nearStable = sim.previewMoneyRecruit(village, 400).prob;
  village.stability = 20;
  assert.ok(sim.previewMoneyRecruit(village, 400).prob > nearStable);
  assert.ok(sim.previewMoneyRecruit(village, 900).prob > sim.previewMoneyRecruit(village, 150).prob);
  village.protectorId = aggressor.id;
  village.households = 6;
  main.tier = 1;
  sim.households = {core:29, inlaw:0, external:0, serf:0};
  sim.reconcileHouseholdsAndLabor();
  const oldRel = sim.getSettlementRelScore(aggressor.id);
  const oldWealth = sim.resources.wealth;
  const random = Math.random;
  Math.random = () => 0;
  const result = sim.executeMoneyRecruit(village, 900);
  Math.random = random;
  assert.equal(result.moved, 1);
  assert.equal(village.households, 5);
  assert.equal(sim.households.external, 1);
  assert.equal(sim.resources.wealth, oldWealth - 900);
  assert.equal(sim.getSettlementRelScore(aggressor.id), oldRel - 35);
  assert.equal(sim.previewMoneyRecruit(village, 900).ok, false);
  console.log('[PASS] dynamic stability, factor formula, source floor and destination cap, suzerain penalty');
}

{
  const {sim, actors, main, village} = createWorld();
  Object.assign(village, {owner: 'player', subType:'vassal', isVassal:true, tributeToPlayer:true, tier:1, households:24, vassalLoyalty:49});
  assert.equal(sim.canUpgradeVassal(village).ok, false);
  village.households = 25;
  assert.equal(sim.canUpgradeVassal(village).ok, false);
  village.vassalLoyalty = 50;
  const before = {...sim.resources};
  const beforeFort = actors._getSiegeGarrisonSpec(village).fortMult;
  const beforeLevy = actors.canLevyVassalMilitia(village.id).levyCount;
  const beforeTribute = sim.computeVassalSeasonalTribute(village).nominalGrain;
  assert.equal(sim.upgradeVassalSettlement(village).ok, true);
  assert.equal(village.tier, 2);
  assert.equal(village.sprite_type, 't2_palisade');
  assert.equal(village.vassalLoyalty, 65);
  assert.equal(sim.getSettlementPopCap(village), 100);
  assert.ok(sim.computeVassalSeasonalTribute(village).nominalGrain > beforeTribute);
  assert.ok(actors._getSiegeGarrisonSpec(village).fortMult > beforeFort);
  assert.ok(actors.canLevyVassalMilitia(village.id).levyCount > beforeLevy);
  assert.deepEqual([before.wealth-sim.resources.wealth,before.grain-sim.resources.grain,before.wood-sim.resources.wood], [120,180,80]);
  village.tier = 3;
  village.households = 205;
  assert.equal(sim.canUpgradeVassal(village).ok, false);
  main.tier = 5;
  village.households = 199;
  assert.equal(sim.canUpgradeVassal(village).ok, false);
  village.households = 200;
  assert.equal(sim.upgradeVassalSettlement(village).ok, true);
  assert.match(village.sprite_type, /town/);
  village.households = 1000;
  assert.equal(sim.canUpgradeVassal(village).ok, false);
  main.tier = 6;
  assert.equal(sim.upgradeVassalSettlement(village).ok, true);
  assert.match(village.sprite_type, /city/);
  assert.equal(sim.canUpgradeVassal(village).ok, false);
  const saved = sim.exportState();
  const newer = createWorld().sim;
  assert.ok(newer.importState(saved));
  assert.equal(newer.settlementById.get(village.id).sprite_type, village.sprite_type);
  assert.equal(newer.settlementById.get(village.id).tier, 5);
  delete saved.playerState;
  delete saved.pendingProtectedAttackState;
  for (const s of saved.settlementsState) delete s.stability;
  assert.ok(newer.importState(saved));
  assert.equal(newer.playerState.founded, false);
  assert.deepEqual(newer.pendingProtectedAttackState, []);
  assert.ok(newer.settlements.every((s) => s.stability >= 65 && s.stability <= 75));
  console.log('[PASS] sponsored upgrades, treasury, loyalty, caps, tribute, garrison, no tier inversion, and legacy saves');
}

{
  const cases = [
    { stage: 1, before: 70, mainAfter: 62, townAfter: 62, nominalAfter: 62 },
    { stage: 2, before: 70, mainAfter: 52, townAfter: 52, nominalAfter: 62 },
    { stage: 1, before: 70, cangzheng: true, mainAfter: 65, townAfter: 62, nominalAfter: 62 },
    { stage: 2, before: 70, cangzheng: true, mainAfter: 59, townAfter: 52, nominalAfter: 62 },
    { stage: 2, before: 12, mainAfter: 5, townAfter: 5, nominalAfter: 4 },
    { stage: 2, before: 3, mainAfter: 3, townAfter: 3, nominalAfter: 0 },
    { stage: 1, before: 70, defended: true, mainAfter: 70, townAfter: 70, nominalAfter: 70 },
  ];
  for (const scenario of cases) {
    const { sim, main, village, aggressor: town } = createWorld();
    assert.equal(sim.grantNominalProtection(village).ok, true);
    village.households = 30;
    sim.stability = village.stability = town.stability = scenario.before;
    sim.villagePosts.cangzheng = Boolean(scenario.cangzheng);
    const defense = scenario.defended ? 1 : 0;
    sim.labor.water = scenario.defended ? Math.ceil(sim.totalHouseholds() * 0.20) : 0;
    village.floodDefenseLv = town.floodDefenseLv = defense;
    assert.equal(sim.getSettlementFloodDefenseLv(main), defense);
    for (const s of sim.settlements) {
      const tile = sim.provById.get(s.anchor_id);
      if (!tile) continue;
      const stage = s === village ? 1 : (s === main || s === town ? scenario.stage : 0);
      tile.floodExposures = stage ? [{ minLv: 1, maxLv: stage }] : [];
      tile.flood_prone = false;
    }
    const result = sim.triggerFlood(true, 3);
    assert.equal(sim.stability, scenario.mainAfter);
    assert.equal(town.stability, scenario.townAfter);
    assert.equal(village.stability, scenario.nominalAfter);
    if (scenario.defended) {
      assert.equal(result.impacts.length, 0);
      assert.equal(town.flooded, false);
      continue;
    }
    assert.equal(result.impacts.find((impact) => impact.id === village.id)?.stage, 1);
    assert.equal(result.impacts.find((impact) => impact.id === town.id)?.stage, scenario.stage);
    assert.ok(sim.events.some((line) => line.includes(town.name) && line.includes(`稳 -${scenario.before - scenario.townAfter}！`)));
    assert.ok(sim.events.some((line) => line.includes(village.name) && line.includes(`稳 -${scenario.before - scenario.nominalAfter}！`)));

    if (scenario.stage === 2 && scenario.cangzheng) {
      const save = JSON.parse(JSON.stringify(sim.exportState()));
      const resumed = createWorld().sim;
      assert.equal(resumed.importState(save), true);
      assert.equal(resumed.floodPeakActive, true);
      assert.equal(resumed.currentFloodLevel, 3);
      assert.equal(resumed.stability, scenario.mainAfter);
      assert.equal(resumed.settlementById.get(town.id).stability, scenario.townAfter);
      const restoredVillage = resumed.settlementById.get(village.id);
      assert.equal(restoredVillage.stability, scenario.nominalAfter);
      assert.equal(resumed.isPlayerNominal(restoredVillage), true);
      Object.assign(resumed.ensureSettlementStock(restoredVillage), { grain: 0, salt: 0, wealth: 0 });
      resumed._stepNpcEconomySeason();
      assert.ok(restoredVillage.crisisState);
      assert.equal(restoredVillage.stability, scenario.nominalAfter - 12);
    }
  }
  console.log('[PASS] local flood stability, nominal protection, defense, warehouse officer, floor, mid-flood save, and seasonal crisis');
}

console.log('ALL V9.0 STATECRAFT CHECKS PASSED');

