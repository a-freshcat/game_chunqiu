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

let seed = 9301;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function makeWorld() {
  seed = 9301;
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  const main = sim.settlementById.get(sim.playerSettlementId);
  return { sim, actors, main };
}

function tickDay(w) {
  w.sim.totalDays += 1;
  w.actors.stepDay();
}

// 1. UI HTML integrity checks
{
  const html = fs.readFileSync(path.join(__dirname, 'mvp_web', 'index.html'), 'utf8');
  assert.ok(html.includes('id="act-raise-title">征召<'), 'main raise button renamed to 征召');
  assert.ok(!html.includes('id="act-recruit-archer"'), 'standalone main archer button removed');
  assert.ok(html.includes('id="draft-archer-range"') && html.includes('id="draft-archer-input"'), 'main draft split controls present');
  assert.ok(!html.includes('id="btn-vassal-archers"'), 'standalone vassal archer button removed');
  assert.ok(html.includes('id="vassal-draft-split-box"') && html.includes('id="vassal-archer-range"'), 'vassal draft split controls present');
  assert.ok(!html.includes('id="caravan-cargo-select"'), 'restricted legacy NPC caravan dropdown removed');
  assert.ok(html.includes('id="npc-caravan-sell-select"') && html.includes('id="npc-caravan-buy-select"'), 'unified NPC caravan sell/buy selectors present');
  assert.ok(html.includes('id="captive-slave-banner"') && html.includes('id="btn-sell-captives-quick"'), 'captive slave banner present');
  console.log('[PASS] 1. HTML UI structure unified (征召 split, vassal split, unified caravan, captive slave banner)');
}

// 2. Unified main 征召 with frontline + archer split
{
  const { sim, actors, main } = makeWorld();
  Object.assign(sim.households, { core: 50, inlaw: 0, external: 0, serf: 0 });
  sim.reconcileHouseholdsAndLabor();
  Object.assign(sim.resources, { grain: 800, wood: 300, wealth: 300 });

  // Below T3: locked
  assert.equal(sim.getDraftStatus(false, 0, 20, 8).archerCount, 0);
  assert.equal(sim.getDraftStatus(false, 0, 20, 8).archerUnlocked, false);
  const lockedRes = actors.draftMilitiaPolicy({ count: 20, archerCount: 8 });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.mode, 'locked');

  // At T3: mixed 12 frontline + 8 archers in same corps
  main.tier = 3;
  const st = actors.getMainDraftStatus(20, 8);
  assert.equal(st.ok, true);
  assert.equal(st.title, '征召');
  assert.equal(st.frontCount, 12);
  assert.equal(st.archerCount, 8);
  assert.equal(st.woodCost, 24);
  assert.equal(st.wealthCost, 16);

  const grainBefore = sim.resources.grain;
  const woodBefore = sim.resources.wood;
  const wealthBefore = sim.resources.wealth;
  const res = actors.draftMilitiaPolicy({ count: 20, archerCount: 8 });
  assert.equal(res.ok, true, res.msg);
  assert.equal(res.frontCount, 12);
  assert.equal(res.archerCount, 8);
  assert.equal(res.frontArmy.hp, 12);
  assert.equal(res.archerArmy.hp, 8);
  assert.equal(res.archerArmy.unitKey, 'unit_archer');
  assert.equal(actors._getDefaultCorpsIdForActor(res.frontArmy), actors._getDefaultCorpsIdForActor(res.archerArmy), 'frontline and archers share the same corps');
  assert.equal(actors.selectedCorpsId, actors._getDefaultCorpsIdForActor(res.frontArmy), 'mixed corps auto-selected');
  assert.equal(sim.resources.grain, grainBefore - st.grainCost);
  assert.equal(sim.resources.wood, woodBefore - 24);
  assert.equal(sim.resources.wealth, wealthBefore - 16);

  // Resource check when wood/wealth insufficient for archers
  sim.resources.wood = 2;
  const stShort = actors.getMainDraftStatus(5, 2);
  assert.equal(stShort.ok, false);
  assert.equal(stShort.reasonCode, 'archer_res');
  console.log('[PASS] 2. Unified main 征召 with frontline/archer split, T3 lock, shared corps, and exact costs');
}

// 3. Unified vassal levy with frontline + archer split
{
  const { sim, actors } = makeWorld();
  Object.assign(sim.resources, { grain: 2000, wood: 500, wealth: 500 });
  const vassal = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  vassal.households = 60;
  vassal.tier = 2;
  assert.ok(sim.resolveConquestChoice(vassal.id, 'vassal').ok);
  vassal.vassalLoyalty = 90;

  assert.equal(actors.canLevyVassalMilitia(vassal.id, { archerCount: 2 }).ok, false, 'vassal T2 locks archers');
  vassal.tier = 3;
  const chk = actors.canLevyVassalMilitia(vassal.id, { archerCount: 3 });
  assert.equal(chk.ok, true);
  assert.equal(chk.woodCost, 9);
  assert.equal(chk.wealthCost, 6);
  const wBefore = sim.resources.wood;
  const wlBefore = sim.resources.wealth;
  const vRes = actors.levyVassalMilitia(vassal.id, { archerCount: 3 });
  assert.equal(vRes.ok, true);
  assert.equal(vRes.archerCount, 3);
  assert.equal(vRes.frontCount, chk.actualGain - 3);
  assert.equal(actors._getDefaultCorpsIdForActor(vRes.frontArmy), actors._getDefaultCorpsIdForActor(vRes.archerArmy), 'vassal front & archers share corps');
  assert.equal(sim.resources.wood, wBefore - 9);
  assert.equal(sim.resources.wealth, wlBefore - 6);
  console.log('[PASS] 3. Unified vassal levy with T3 frontline/archer split');
}

// 4. Flood-trapped refugees do NOT get stuck in water or convert en masse into roaming bandits
{
  const { sim, actors, main } = makeWorld();
  Object.assign(sim.households, { core: 10, inlaw: 0, external: 0, serf: 0 });
  sim.reconcileHouseholdsAndLabor();
  main.tier = 3;
  Object.assign(sim.resources, { grain: 800, salt: 100, wealth: 500 });
  sim.stability = 75;
  sim.setRefugeePolicy('open_free');
  sim.setRefugeeAutoCloseWhenTight(false);

  // Find a flood-prone NPC village (level <= 3) and protect main & others
  const floodVillage = sim.settlements.find((s) => (
    !s.is_reserved_slot && s.owner === 'neutral' && s.id !== main.id &&
    !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s) &&
    sim.getTileFloodStage(sim.provById.get(s.anchor_id), 3) >= 2
  ));
  assert.ok(floodVillage, 'found floodplain NPC village');
  for (const s of sim.settlements) {
    if (!s.is_reserved_slot && s.id !== floodVillage.id) s.floodDefenseLv = 3;
  }
  floodVillage.floodDefenseLv = 0;
  floodVillage.households = 14;

  // Trigger Lv.3 flood -> collapse -> evacuate
  sim.seasonIndex = 1;
  sim.day = 30;
  sim.triggerFlood(true, 3);
  actors.handlePendingCollapses();
  actors.evacuateFloodedActors();

  const ref = actors.actors.find((a) => a.role === 'refugee');
  assert.ok(ref, 'collapsed floodplain village spawned refugee band');
  const refProv = sim.provById.get(ref.provId);
  assert.equal(Boolean(refProv?.isFloodedNow), false, 'refugee evacuated onto non-flooded dry tile');

  // Advance 15 flood days; verify zero roaming bandits spawn from flood-displaced/cut-off refugees
  const bandsBefore = actors.actors.filter((a) => a.role === 'roaming_bandit').length;
  for (let d = 0; d < 15; d++) tickDay( { sim, actors } );
  const bandsDuringFlood = actors.actors.filter((a) => a.role === 'roaming_bandit').length;
  assert.equal(bandsDuringFlood, bandsBefore, 'flood-displaced refugees do NOT turn into roaming bandits during flood');

  // Now explicitly test a dry-land refugee cut off on all routes by floodwaters
  const cutOffTile = [...sim.bfsGraphDist([main.anchor_id], false, 4).keys()]
    .map((id) => sim.provById.get(id))
    .find((p) => p && p.passable && !p.isFloodedNow && !p.settlement_id && p.id !== main.anchor_id);
  assert.ok(cutOffTile, 'found dry non-settlement tile near main');
  const cutOffRef = actors._makeRefugeeActor('cut_ref', cutOffTile.id, 6, '测试乡', null, { rations: 7, cash: 0 });
  const savedFloodStates = [];
  for (const nb of cutOffTile.neighbors || []) {
    const np = sim.provById.get(nb.id);
    if (np) {
      savedFloodStates.push([np, np.isFloodedNow]);
      np.isFloodedNow = true;
    }
  }
  actors.actors.push(cutOffRef);
  for (let d = 0; d < 10; d++) tickDay({ sim, actors });
  assert.ok(actors.actors.includes(cutOffRef), 'flood-cut-off refugee does not starve or convert to bandit over 10 flood days');
  assert.equal(cutOffRef.floodDelayed, true, 'floodDelayed flag active while cut off by flood');
  assert.equal(actors.actors.filter((a) => a.role === 'roaming_bandit').length, bandsBefore, 'still zero roaming bandits');

  // Recede flood -> refugee resumes travel
  for (const [np, prev] of savedFloodStates) np.isFloodedNow = prev;
  sim.triggerFlood(false);
  tickDay({ sim, actors });
  assert.equal(Boolean(cutOffRef.floodDelayed), false, 'floodDelayed clears after flood recedes');
  assert.ok(cutOffRef.path.length > 0 || cutOffRef.refugeeMode !== 'stranded' || !actors.actors.includes(cutOffRef), 'refugee resumes travel after flood recedes');
  console.log('[PASS] 4. Flood-collapsed/cut-off refugees relocate to dry land, pause bandit conversion during flood, and resume after recede');
}

// 5. Roaming bandit defeat captive serf rewards + vassal overflow + captiveSlaves
{
  const { sim, actors, main } = makeWorld();
  main.tier = 2; // popCap = 75
  Object.assign(sim.households, { core: 50, inlaw: 0, external: 0, serf: 0 });
  sim.reconcileHouseholdsAndLabor();
  const plain = [...sim.provById.values()].find((p) => p.passable && p.combat_terrain_key === 'terr_plains');

  // Field win vs 10 roaming bandits -> +2 serfs
  const army1 = {
    id: 'p_army_1', name: '青铜轻步', faction: 'player', role: 'player_army',
    unitKey: 'unit_inf_bronze', sourceSettlementId: main.id, provId: plain.id,
    hp: 30, maxHp: 30, morale: 75, maxMorale: 75, path: [], chariot: false,
  };
  const band10 = actors._spawnRoamingBandit(plain.id, sim.totalDays);
  Object.assign(band10, { hp: 10, maxHp: 10, banditHouseholds: 5, carryingLoot: { grain: 5, wealth: 4 } });
  actors.actors.push(army1);
  assert.ok(actors._startCombat(army1, band10));
  for (let d = 0; d < 30 && actors.combats.length; d++) {
    sim.totalDays += 1;
    actors._tickCombatDay();
  }
  assert.equal(sim.households.serf, 2, '10 defeated roaming bandits award +2 serf households');

  // Field win vs 30 roaming bandits -> +6 more serfs
  const band30 = actors._spawnRoamingBandit(plain.id, sim.totalDays);
  Object.assign(band30, { hp: 30, maxHp: 30, banditHouseholds: 15 });
  army1.hp = 40; army1.maxHp = 40; army1.morale = 75;
  assert.ok(actors._startCombat(army1, band30));
  for (let d = 0; d < 30 && actors.combats.length; d++) {
    sim.totalDays += 1;
    actors._tickCombatDay();
  }
  assert.ok(sim.events.some((ev) => ev.includes('主邑隶农 +6 户')), '30 defeated roaming bandits award +6 serf households');

  // Garrison defeat of 10 bandits at player settlement -> +2 serfs
  const serfPreGarrison = sim.households.serf;
  const gBand = actors._spawnRoamingBandit(main.anchor_id, sim.totalDays);
  Object.assign(gBand, { hp: 10, maxHp: 10, banditHouseholds: 5 });
  actors._removeActor(army1.id);
  actors._targetRoamingBandit(gBand);
  gBand.banditTargetId = main.id;
  gBand.banditTargetUid = main.entityUid || main.id;
  gBand.banditTargetPolity = 'player';
  gBand.banditDemand = { state: 'fight', targetId: main.id, targetUid: main.entityUid || main.id, wealth: 50, grain: 70, troops: 10 };
  actors._finishRoamingBanditDay(gBand);
  assert.ok(sim.events.some((ev) => ev.includes('守军歼匪') && ev.includes('主邑隶农 +2 户')), 'player garrison defeating 10 bandits awards +2 serfs');
  assert.ok(sim.households.serf >= serfPreGarrison, 'garrison captive award applied cleanly');

  // Overflow: fill main to 99/100 (room = 1), give a vassal room = 2, defeat 20 bandits (+4 serfs) -> +1 main, +2 vassal, +1 captiveSlaves
  const vassal = sim.settlements.find((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  vassal.tier = 1; // popCap = 30
  vassal.households = 28; // room = 2
  assert.ok(sim.resolveConquestChoice(vassal.id, 'vassal').ok);
  const vassalSerfBefore = sim.ensureKinBranchPop(vassal).serf;
  // Set main pop to 99 (50 core + 49 serf)
  sim.households.serf = 49;
  sim.reconcileHouseholdsAndLabor();
  assert.equal(sim.getPlayerPopRoom(), 1);
  const army2 = {
    id: 'p_army_2', name: '铁卫', faction: 'player', role: 'player_army',
    unitKey: 'unit_guard_iron', sourceSettlementId: main.id, provId: plain.id,
    hp: 40, maxHp: 40, morale: 85, maxMorale: 85, path: [], chariot: false,
  };
  const band20 = actors._spawnRoamingBandit(plain.id, sim.totalDays);
  Object.assign(band20, { hp: 20, maxHp: 20, banditHouseholds: 10 });
  actors.actors.push(army2);
  assert.ok(actors._startCombat(army2, band20));
  for (let d = 0; d < 30 && actors.combats.length; d++) {
    sim.totalDays += 1;
    actors._tickCombatDay();
  }
  assert.equal(sim.households.serf, 50, 'main filled +1 to cap 100');
  assert.equal(vassal.households, 30, 'vassal absorbed +2 up to cap 30');
  assert.equal(vassal.branchPop.serf, vassalSerfBefore + 2, 'vassal branchPop.serf increased by 2');
  assert.equal(sim.captiveSlaves, 1, 'remaining +1 captive stored as tradeable captiveSlaves');

  // Save/load preserves captiveSlaves
  const savedSim = JSON.parse(JSON.stringify(sim.exportState()));
  const simReloaded = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  assert.ok(simReloaded.importState(savedSim));
  assert.equal(simReloaded.captiveSlaves, 1, 'captiveSlaves persisted across save/load');
  console.log('[PASS] 5. Roaming bandit captive serfs (10->2, 30->6, garrison, vassal overflow, captiveSlaves & save/load)');
}

// 6. Unified Caravan Trade + Slave Commodity (sell & buy)
{
  const { sim, actors } = makeWorld();
  Object.assign(sim.resources, { grain: 600, wood: 400, wealth: 500, salt: 100 });
  sim.captiveSlaves = 3;
  const jieyi = sim.settlementById.get('cap_jieyi');
  sim.ensureSettlementStock(jieyi);
  const jieyiHhBefore = jieyi.households;

  // Arbitrary cross-commodity manual caravan (grain -> salt, wood -> metal)
  const cSalt = actors.canDispatchPlayerCaravan(jieyi.id, { sellKey: 'grain', buyKey: 'salt' });
  assert.equal(cSalt.ok, true, cSalt.msg);
  assert.equal(cSalt.tradeSpec.costKey, 'grain');
  assert.equal(cSalt.tradeSpec.gainKey, 'salt');

  const cMetal = actors.canDispatchPlayerCaravan(jieyi.id, { sellKey: 'wood', buyKey: 'metal' });
  assert.equal(cMetal.ok, true, cMetal.msg);
  assert.equal(cMetal.tradeSpec.gainKey, 'copper');

  // Sell captive slaves via caravan -> consumes captiveSlaves first, increases target households, returns wealth
  const cSellSlave = actors.dispatchPlayerCaravan(jieyi.id, { sellKey: 'slave', buyKey: 'wealth' });
  assert.equal(cSellSlave.ok, true, cSellSlave.msg);
  const soldQty = cSellSlave.caravan.tradeSpec.cost;
  assert.ok(soldQty >= 1 && soldQty <= 3);
  assert.equal(sim.captiveSlaves, 3 - soldQty, 'captiveSlaves consumed on caravan dispatch');

  // Simulate abort refund -> restores captiveSlaves cleanly
  cSellSlave.caravan.abortedRefund = true;
  actors._abortStrandedCaravan(cSellSlave.caravan, sim.settlementById.get(sim.playerSettlementId), '测试折返');
  assert.equal(sim.captiveSlaves, 3, 'aborted slave caravan refunds captiveSlaves cleanly');

  // Dispatch again and walk to arrival & return
  const cSell2 = actors.dispatchPlayerCaravan(jieyi.id, { sellKey: 'slave', buyKey: 'wealth' });
  assert.equal(cSell2.ok, true);
  const wealthBefore = sim.resources.wealth;
  const expectedWealth = cSell2.caravan.tradeSpec.gain;
  cSell2.caravan.provId = jieyi.anchor_id;
  cSell2.caravan.path = [];
  tickDay({ sim, actors });
  assert.equal(cSell2.caravan.caravanState, 'returning');
  assert.equal(jieyi.households, jieyiHhBefore + cSell2.caravan.tradeSpec.cost, 'NPC settlement received traded slaves');
  cSell2.caravan.provId = sim.settlementById.get(sim.playerSettlementId).anchor_id;
  cSell2.caravan.path = [];
  tickDay({ sim, actors });
  assert.equal(sim.resources.wealth, wealthBefore + expectedWealth, 'player received wealth from slave sale');

  // Buy slaves via caravan (wealth -> slave)
  const serfBefore = sim.households.serf;
  const cBuySlave = actors.dispatchPlayerCaravan(jieyi.id, { sellKey: 'wealth', buyKey: 'slave' });
  assert.equal(cBuySlave.ok, true, cBuySlave.msg);
  const boughtQty = cBuySlave.caravan.tradeSpec.gain;
  cBuySlave.caravan.provId = jieyi.anchor_id;
  cBuySlave.caravan.path = [];
  tickDay({ sim, actors });
  assert.equal(cBuySlave.caravan.caravanState, 'returning');
  cBuySlave.caravan.provId = sim.settlementById.get(sim.playerSettlementId).anchor_id;
  cBuySlave.caravan.path = [];
  tickDay({ sim, actors });
  assert.equal(sim.households.serf, serfBefore + boughtQty, 'player received purchased slaves as serfs');

  // Quick liquidate remaining captive slaves
  if (sim.captiveSlaves > 0) {
    const rem = sim.captiveSlaves;
    const wPre = sim.resources.wealth;
    const liq = sim.liquidateCaptiveSlaves();
    assert.equal(liq.ok, true);
    assert.equal(sim.captiveSlaves, 0);
    assert.equal(sim.resources.wealth, wPre + rem * 15);
  }
  console.log('[PASS] 6. Unified caravan trade (cross-commodity, slave sell/buy, abort refund, quick liquidate)');
}
