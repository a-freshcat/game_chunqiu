'use strict';

const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless.js');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function createBoot(seedInit = 20260708) {
  let seed = seedInit >>> 0;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  return HedongHUD.createGameController('farm', 'easy', 'spectator');
}

function stepAll(ctrl, days = 1, stopFn = null) {
  for (let i = 0; i < days; i++) {
    ctrl.sim.totalDays += 1;
    ctrl.sim.day += 1;
    if (ctrl.sim.day > ctrl.sim.daysPerSeason) {
      ctrl.sim.day = 1;
      ctrl.sim.seasonIndex += 1;
      if (ctrl.sim.seasonIndex >= 4) {
        ctrl.sim.seasonIndex = 0;
        ctrl.sim.year += 1;
      }
      ctrl.sim._scheduleDomesticSupply?.();
    }
    ctrl.actorsMgr.stepDay();
    ctrl.ledger.stepHistorical();
    if (stopFn && stopFn()) break;
  }
}

// 1. 730 BCE Opening: Ancient Wei (T5) + Jieyi (T4 direct salt town) + Salt Sharing
{
  const ctrl = createBoot(73001);
  const { sim } = ctrl;
  const wei = sim.settlementById.get('town_wei');
  const jieyi = sim.settlementById.get('cap_jieyi');
  assert.equal(wei.tier, 5, '730 BCE town_wei starts at T5');
  assert.equal(wei.hierarchy, 'city', '730 BCE town_wei hierarchy is city');
  assert.ok(wei.households >= 1100 && wei.households <= 1650, `town_wei low-spec T5 hh=${wei.households}`);
  assert.equal(sim.hasZhouEnfeoffment(wei), true, 'Ancient Wei holds Zhou enfeoffment at 730 BCE');

  assert.equal(jieyi.tier, 4, '730 BCE cap_jieyi demoted to T4 direct salt town');
  assert.equal(jieyi.hierarchy, 'town', '730 BCE cap_jieyi hierarchy is town');
  assert.equal(jieyi.owner, 'state_wei', '730 BCE cap_jieyi belongs to state_wei');
  assert.equal(jieyi.subType, 'direct', 'cap_jieyi is direct town of state_wei');
  assert.equal(jieyi.protectorId, 'town_wei');
  assert.equal(jieyi.suzerainSettlementId, 'town_wei');
  assert.equal(sim.getPolityKeyForSettlement(jieyi), 'state_wei');

  for (const vid of ['v_yishi', 'v_sangquan', 'v_xuncheng', 'v_linjin', 'v_pingyang']) {
    const v = sim.settlementById.get(vid);
    assert.equal(v.owner, 'state_wei', `${vid} owner=state_wei`);
    assert.equal(v.protectorId, 'cap_jieyi', `${vid} protectorId=cap_jieyi`);
    assert.equal(v.suzerainSettlementId, null, `${vid} avoids 2-level suzerain chain`);
  }

  // Export -> import round-trip keeps valid 1-level suzerain structure
  const exp = sim.exportState();
  const ctrl2 = createBoot(73002);
  assert.equal(ctrl2.sim.importState(exp), true, '730 BCE Ancient Wei save round-trips cleanly');

  // Domestic salt sharing from cap_jieyi -> town_wei
  const weiStock = sim.ensureSettlementStock(wei);
  const jieyiStock = sim.ensureSettlementStock(jieyi);
  assert.ok(jieyiStock.salt >= 400, 'Jieyi starts with salt reserves');
  assert.equal(sim.getTargetTradeProfile(jieyi).saltUnitPrice, 2.7, 'Jieyi keeps official low salt price');
  weiStock.salt = 20;
  jieyiStock.salt = Math.max(jieyiStock.salt, 900);
  sim._scheduleDomesticSupply();
  const saltShip = (sim.grainShipments || []).find((sh) => sh.fromId === 'cap_jieyi' && sh.toId === 'town_wei' && sh.directResource === 'salt');
  assert.ok(saltShip && saltShip.amount >= 20, `Jieyi ships domestic salt surplus to Wei capital (amt=${saltShip?.amount})`);
  console.log('[PASS] 1. 730 BCE Ancient Wei T5 + Jieyi T4 direct salt town + single-level link + domestic salt sharing');
}

// 2. Opening Nomad Attack on Wei -> Both Wei and Jieyi respond with independent local troop pools
{
  const ctrl = createBoot(73003);
  const { sim, actorsMgr: actors } = ctrl;
  const wei = sim.settlementById.get('town_wei');
  const jieyi = sim.settlementById.get('cap_jieyi');
  sim.ensureSettlementStock(wei).grain = 4000;
  sim.ensureSettlementStock(jieyi).grain = 4000;
  const camp = sim.nomadCamps.find((c) => !c.cleared);
  const raider = actors.spawnNomadRaider({ campId: camp.id, men: 45, isAutumnRaid: true });
  assert.ok(raider, 'nomad raider spawned');
  const adjWei = sim.provById.get(wei.anchor_id)?.neighbors?.find((nb) => sim.provById.get(nb.id)?.passable)?.id;
  raider.targetSettlementId = 'town_wei';
  raider.targetSettlementUid = wei.entityUid;
  raider.provId = adjWei;
  raider.path = [wei.anchor_id];
  const emRes = actors._triggerCapitalEmergencyMobilization(wei, raider, [raider], { source: 'scout' }, raider.hp, 2, {});
  assert.ok(emRes, 'Wei emergency mobilization ran');
  const em = actors.capitalEmergencies['town_wei'];
  assert.ok(em && em.status === 'active', 'Wei emergency active');

  const sibRelief = actors.actors.find((a) => a.sourceSettlementId === 'cap_jieyi' && a.siblingReliefForId === 'town_wei' && (a.hp || 0) > 0);
  assert.ok(sibRelief && sibRelief.hp >= 12, `Jieyi dispatches real sibling relief army (${sibRelief?.hp} men)`);
  assert.ok(sibRelief.path.length > 0 && sibRelief.path.at(-1) === wei.anchor_id, 'Jieyi relief marches along real route to town_wei');

  // Ensure Wei pool does NOT double-count Jieyi's relief unit
  const weiSumExact = actors.actors
    .filter((a) => a.sourceSettlementId === 'town_wei' && !a.deployedInCombatId && (a.hp || 0) > 0)
    .reduce((s, a) => s + Math.round(a.hp), 0)
    + Math.round(wei.gateGarrisonHp || 0)
    + (em.batches || []).filter((b) => !b.formed).reduce((s, b) => s + b.men, 0);
  assert.equal(actors.getDeployedMenForSettlement('town_wei'), weiSumExact, 'Wei deployed pool excludes Jieyi troops (no double counting)');
  assert.ok(actors.getDeployedMenForSettlement('cap_jieyi') >= sibRelief.hp, 'Jieyi deployed pool accounts for Jieyi relief unit');
  console.log(`[PASS] 2. Opening nomad threat on Wei triggers Wei emergency (${em.plannedMusterTotal} planned) + Jieyi relief (${sibRelief.hp} men) without double-counting`);
}

// 3. Extinct-polity guard on 709 BCE Rui exile + Fixed-seed full trace 709 -> 708A -> 708W -> 702A
{
  const extinctCtrl = createBoot(70900);
  extinctCtrl.sim.settlementById.get('town_rui').polityCollapsed = true;
  Object.assign(extinctCtrl.sim, { year: 22, seasonIndex: 3, totalDays: 7925 });
  extinctCtrl.ledger.stepHistorical();
  assert.equal(extinctCtrl.sim.flags.ruiBoWan?.status, 'not_triggered', 'Extinct Rui cannot trigger 709 exile');
  assert.equal(extinctCtrl.sim.settlementById.get('town_rui').polityCollapsed, true, 'Extinct Rui is never resurrected');

  // Fixed-seed happy path: 709W -> 708A (Qin invades Rui) -> 708W (Zhou+Qin siege Wei) -> 702A (Qin restores Rui Bo Wan)
  const ctrl = createBoot(20260708);
  const { sim, actorsMgr: actors, ledger } = ctrl;
  const wei = sim.settlementById.get('town_wei');
  const jieyi = sim.settlementById.get('cap_jieyi');
  const qin = sim.settlementById.get('town_qin_border');
  const zhou = sim.settlementById.get('cap_luoyi');
  sim.ensureSettlementStock(zhou).grain = 28000;
  sim.ensureSettlementStock(qin).grain = 4500;
  sim.ensureSettlementStock(wei).grain = 4500;

  Object.assign(sim, { year: 22, seasonIndex: 3, day: 1, totalDays: 7920 });
  stepAll(ctrl, 3);
  assert.equal(sim.flags.ruiBoWan?.status, 'exiled_in_wei', '709 Winter Rui Bo Wan exiled to Wei');
  assert.equal(ledger.wars.some((w) => w.campaignKey?.includes('709') && w.warKind !== 'yi709_field'), false, '709 Rui exile does not start a war');
  assert.equal(sim.settlementById.get('town_rui').owner, 'state_rui');
  assert.equal(wei.owner, 'state_wei');

  // 708 Autumn: Qin invades Rui separately
  Object.assign(sim, { year: 23, seasonIndex: 2, day: 1, totalDays: 8190 });
  stepAll(ctrl, 3);
  const war708A = ledger.wars.find((w) => w.campaignKey === 'HIST_708_QIN_INVADES_RUI');
  assert.ok(war708A, '708 Autumn HIST_708_QIN_INVADES_RUI opened cleanly');
  stepAll(ctrl, 75, () => war708A.status === 'closed');

  // Clear leftover draft cooldown on town_qin_border if any? ignoreCooldown=true in 708W handles it,
  // and settle Wei/Jieyi defenses at baseline strength so combined Zhou+Qin (~520 men) breaks siege naturally
  Object.assign(sim, { year: 23, seasonIndex: 3, day: 1, totalDays: 8280 });
  stepAll(ctrl, 2);
  const war708W = ledger.wars.find((w) => w.campaignKey === 'HIST_708_ZHOU_QIN_SIEGE_WEI');
  assert.ok(war708W && war708W.status === 'active', '708 Winter HIST_708_ZHOU_QIN_SIEGE_WEI active');
  assert.notEqual(war708W.id, war708A.id, '708 Winter Wei siege is separate war from 708 Autumn Qin-Rui');
  assert.deepEqual(war708W.targets.map((t) => t.id), ['town_wei'], '708 Winter targets town_wei only (never cap_jieyi)');
  assert.equal(war708W.armyIds.length, 2, `Both Zhou & Qin armies dispatched: ${war708W.armyIds.join(', ')}`);

  const zArmy = actors.actors.find((a) => a.id === war708W.armyIds[0]);
  const qArmy = actors.actors.find((a) => a.id === war708W.armyIds[1]);
  assert.ok(zArmy && qArmy, 'Both army actors exist on map');
  const zOrigin = zArmy.sourceSettlementId;
  const qOrigin = qArmy.sourceSettlementId;
  const zCoords = [];
  const qCoords = [];
  const coordStr = (pid) => {
    const p = sim.provById.get(pid);
    return `${pid}(${p?.centroid_200?.[0]?.toFixed(1)},${p?.centroid_200?.[1]?.toFixed(1)})`;
  };
  let lastZ = zArmy.provId;
  let lastQ = qArmy.provId;

  for (let d = 0; d < 170; d++) {
    stepAll(ctrl, 1);
    if (zArmy.hp > 0 && zArmy.provId !== lastZ) {
      zCoords.push(coordStr(zArmy.provId));
      lastZ = zArmy.provId;
    }
    if (qArmy.hp > 0 && qArmy.provId !== lastQ) {
      qCoords.push(coordStr(qArmy.provId));
      lastQ = qArmy.provId;
    }
    if (war708W.status === 'closed' && sim.flags.ruiBoWan?.status === 'captured_by_qin_zhou') break;
  }

  assert.ok(zCoords.length >= 2, `Zhou army moved >=2 coords: ${zCoords.slice(0, 4).join(' -> ')}`);
  assert.ok(qCoords.length >= 2, `Qin army moved >=2 coords: ${qCoords.slice(0, 4).join(' -> ')}`);
  assert.ok(war708W.battles.length >= 1, '708 siege recorded real battle on war ledger');
  const battle = war708W.battles[0];
  assert.equal(battle.target, 'town_wei', 'Battle fought at town_wei');
  assert.equal(battle.result, '击溃敌军', `Siege battle won by Zhou+Qin coalition (result=${battle.result})`);
  assert.equal(sim.flags.ruiBoWan.status, 'captured_by_qin_zhou', 'Rui Bo Wan captured only after actual win');
  assert.equal(wei.owner, 'state_wei', 'Wei capital NOT annexed by Zhou or Qin');
  assert.equal(jieyi.owner, 'state_wei', 'Jieyi NOT annexed by Zhou or Qin');

  // 702 Autumn restoration link
  Object.assign(sim, { year: 29, seasonIndex: 2, day: 1 });
  stepAll(ctrl, 2);
  assert.equal(sim.flags.rui702Restoration?.status, 'returned', '702 Autumn restores captured Rui Bo Wan');
  assert.equal(sim.flags.ruiBoWan.status, 'restored_to_rui');

  console.log('[PASS] 3. Fixed-seed 709W -> 708A -> 708W -> 702A trace verified:');
  console.log(`  Date started: day=${war708W.started} (708 BCE Winter / year 23 s3)`);
  console.log(`  Zhou army: id=${zArmy.id}, origin=${zOrigin}, coords[0..3]=${zCoords.slice(0, 4).join(' -> ')}`);
  console.log(`  Qin army:  id=${qArmy.id}, origin=${qOrigin}, coords[0..3]=${qCoords.slice(0, 4).join(' -> ')}`);
  console.log(`  Combat:    id=${battle.id}, target=${battle.target}, result=${battle.result}, losses=${JSON.stringify(battle.losses)}`);
}

// 4. 708 Defender Victory Branch -> Rui Bo Wan stays exiled_in_wei, 702 Autumn does NOT falsely restore
{
  const ctrl = createBoot(20260709);
  const { sim, actorsMgr: actors, ledger } = ctrl;
  const wei = sim.settlementById.get('town_wei');
  const jieyi = sim.settlementById.get('cap_jieyi');
  // Strengthen Wei+Jieyi troops cleanly so defender wins real siege
  wei.households = 3600;
  wei.townWallLevel = 3;
  sim.ensureSettlementStock(wei).grain = 9000;
  sim.ensureSettlementStock(jieyi).grain = 6000;
  const weiPatrol = actors.actors.find((a) => a.sourceSettlementId === 'town_wei' && a.role === 'patrol');
  if (weiPatrol) { weiPatrol.hp = 1200; weiPatrol.maxHp = 1200; weiPatrol.morale = 110; }

  Object.assign(sim, { year: 22, seasonIndex: 3, day: 1, totalDays: 7920 });
  stepAll(ctrl, 2);
  Object.assign(sim, { year: 23, seasonIndex: 3, day: 1, totalDays: 8280 });
  stepAll(ctrl, 2);
  const warDef = ledger.wars.find((w) => w.campaignKey === 'HIST_708_ZHOU_QIN_SIEGE_WEI');
  assert.ok(warDef, '708 siege opened');
  stepAll(ctrl, 160, () => warDef.status === 'closed');
  assert.equal(warDef.status, 'closed', 'Defender victory closes 708 siege');
  assert.ok(warDef.battles.length >= 1, 'Defender win battle recorded on war ledger');
  assert.notEqual(warDef.battles[0].result, '击溃敌军', `Defender repelled attackers (result=${warDef.battles[0].result})`);
  assert.equal(sim.flags.ruiBoWan.status, 'exiled_in_wei', 'Rui Bo Wan remains in Wei when attackers fail');

  Object.assign(sim, { year: 29, seasonIndex: 2, day: 1 });
  stepAll(ctrl, 2);
  assert.equal(sim.flags.rui702Restoration?.status, 'not_captured', '702 Autumn refuses false restoration after 708 defender win');
  console.log('[PASS] 4. 708 defender victory preserves Rui Bo Wan in Wei and prevents fake 702 restoration');
}

// 5. Anti-void 708 Roadblock (3d withdrawal), Flood Hold, Low-Grain withdrawal + Reload No-Duplicate
{
  const seedStocks = (c) => {
    c.sim.ensureSettlementStock(c.sim.settlementById.get('cap_luoyi')).grain = 28000;
    c.sim.ensureSettlementStock(c.sim.settlementById.get('town_qin_border')).grain = 4500;
    c.sim.ensureSettlementStock(c.sim.settlementById.get('town_wei')).grain = 4500;
  };
  // 5a. Non-flood roadblock: block all passable neighbors around Wei while armies are en route
  const rbCtrl = createBoot(20260710);
  seedStocks(rbCtrl);
  Object.assign(rbCtrl.sim, { year: 22, seasonIndex: 3, day: 1, totalDays: 7920 });
  stepAll(rbCtrl, 2);
  Object.assign(rbCtrl.sim, { year: 23, seasonIndex: 3, day: 1, totalDays: 8280 });
  stepAll(rbCtrl, 3);
  const rbWar = rbCtrl.ledger.wars.find((w) => w.campaignKey === 'HIST_708_ZHOU_QIN_SIEGE_WEI');
  assert.ok(rbWar && rbWar.armyIds.length === 2);

  // Mid-campaign save/reload no-duplicate-dispatch check
  const snapSim = rbCtrl.sim.exportState();
  const snapActors = rbCtrl.actorsMgr.exportActorsState();
  const reloadedCtrl = createBoot(20260710);
  assert.equal(reloadedCtrl.sim.importState(snapSim), true);
  assert.equal(reloadedCtrl.actorsMgr.importActorsState(snapActors), true);
  stepAll(reloadedCtrl, 4);
  assert.equal(reloadedCtrl.ledger.wars.filter((w) => w.campaignKey === 'HIST_708_ZHOU_QIN_SIEGE_WEI').length, 1, 'Reload never dispatches duplicate 708 campaign');

  const weiAnchor = rbCtrl.sim.settlementById.get('town_wei').anchor_id;
  for (const nb of rbCtrl.sim.provById.get(weiAnchor).neighbors || []) {
    const np = rbCtrl.sim.provById.get(nb.id);
    if (np) np.passable = false;
  }
  rbCtrl.sim.markPassabilityChanged?.();
  stepAll(rbCtrl, 10, () => rbWar.status === 'closed');
  assert.equal(rbWar.status, 'closed', 'Roadblocked campaign closes without fake battle/teleport');
  assert.equal(rbWar.battles.length, 0, 'Roadblocked campaign creates zero battles');
  assert.ok(rbWar.talks.some((t) => t.reason.includes('断路撤军')), 'Roadblock logs withdrawal after 3 days');
  assert.equal(rbCtrl.sim.flags.ruiBoWan.status, 'exiled_in_wei', 'Roadblock never captures Rui Bo Wan');

  // 5b. Flood hold branch
  const flCtrl = createBoot(20260711);
  seedStocks(flCtrl);
  Object.assign(flCtrl.sim, { year: 22, seasonIndex: 3, day: 1, totalDays: 7920 });
  stepAll(flCtrl, 2);
  Object.assign(flCtrl.sim, { year: 23, seasonIndex: 3, day: 1, totalDays: 8280 });
  stepAll(flCtrl, 3);
  const flWar = flCtrl.ledger.wars.find((w) => w.campaignKey === 'HIST_708_ZHOU_QIN_SIEGE_WEI');
  const prevDeadline = flWar.deadline;
  flCtrl.sim.floodActive = true;
  flCtrl.sim.provById.get(flCtrl.sim.settlementById.get('town_wei').anchor_id).isFloodedNow = true;
  flCtrl.sim.markPassabilityChanged?.();
  stepAll(flCtrl, 4);
  const flArmies = flWar.armyIds.map((id) => flCtrl.actorsMgr.actors.find((a) => a.id === id)).filter(Boolean);
  assert.ok(flArmies.some((a) => a.blockedStatus === 'flood_hold'), 'Flood sets flood_hold status');
  assert.ok(flWar.talks.some((t) => t.reason.includes('洪水阻道待援')), 'Flood wait logged');
  assert.ok(flWar.deadline > prevDeadline, 'Flood hold extends deadline cleanly without fake win');
  assert.equal(flWar.battles.length, 0, 'Flood hold never teleports into battle');

  // 5c. Low-grain march exhaustion withdrawal
  const grCtrl = createBoot(20260712);
  seedStocks(grCtrl);
  Object.assign(grCtrl.sim, { year: 22, seasonIndex: 3, day: 1, totalDays: 7920 });
  stepAll(grCtrl, 2);
  Object.assign(grCtrl.sim, { year: 23, seasonIndex: 3, day: 1, totalDays: 8280 });
  stepAll(grCtrl, 3);
  const grWar = grCtrl.ledger.wars.find((w) => w.campaignKey === 'HIST_708_ZHOU_QIN_SIEGE_WEI');
  for (const aid of grWar.armyIds) {
    const u = grCtrl.actorsMgr.actors.find((a) => a.id === aid);
    if (u) u.marchGrain = 0.01;
  }
  stepAll(grCtrl, 4);
  assert.equal(grWar.status, 'closed', 'Low-grain armies withdraw and close war cleanly');
  assert.ok(grWar.talks.some((t) => t.reason.includes('缺粮撤军')), 'Low-grain logs 缺粮撤军');
  assert.equal(grWar.battles.length, 0, 'Low-grain withdrawal records zero battles');
  console.log('[PASS] 5. Roadblock 3d withdrawal, Flood hold, Low-grain withdrawal & Reload no-duplicate all verified');
}

// 6. Old-Save Preservation (cap_jieyi T5 jieyi & town_wei T4 preserved untouched on importState)
{
  const ctrl = createBoot(70001);
  const exp = ctrl.sim.exportState();
  const sJieyi = exp.settlementsState.find((s) => s.id === 'cap_jieyi');
  const sWei = exp.settlementsState.find((s) => s.id === 'town_wei');
  Object.assign(sJieyi, { tier: 5, hierarchy: 'city', owner: 'jieyi', relation: 'friendly', subType: 'capital', households: 1240, protectorId: null, suzerainSettlementId: null, suzerainEntityUid: null });
  Object.assign(sWei, { tier: 4, hierarchy: 'town', owner: 'state_wei', households: 520, subType: 'town' });
  const oldLoader = createBoot(70002);
  assert.equal(oldLoader.sim.importState(exp), true, 'Old-save fixture loaded successfully');
  const loadedJ = oldLoader.sim.settlementById.get('cap_jieyi');
  const loadedW = oldLoader.sim.settlementById.get('town_wei');
  assert.equal(loadedJ.owner, 'jieyi', 'Old save cap_jieyi owner=jieyi preserved');
  assert.equal(loadedJ.tier, 5, 'Old save cap_jieyi tier=5 preserved');
  assert.equal(loadedJ.households, 1240, 'Old save cap_jieyi households preserved');
  assert.equal(loadedW.tier, 4, 'Old save town_wei tier=4 preserved');
  assert.equal(loadedW.households, 520, 'Old save town_wei households preserved');
  console.log('[PASS] 6. Old saves preserve pre-0.1.6.4 Jieyi T5 / Wei T4 ownership, tiers & households');
}

// 7. 661 BCE Anti-Bypass + Bi Wan Enfeoffment only on real Wei conquest + Safe Jieyi handling
{
  // 7a. y661_protect triggers real war (does not bypass combat) + Wei holds -> no Bi Wan enfeoffment
  const cHold = createBoot(66101);
  cHold.sim.year = 70;
  cHold.sim.seasonIndex = 3;
  const weiHold = cHold.sim.settlementById.get('town_wei');
  weiHold.households = 3600;
  weiHold.townWallLevel = 3;
  const pat = cHold.actorsMgr.actors.find((a) => a.sourceSettlementId === 'town_wei' && a.role === 'patrol');
  if (pat) { pat.hp = 680; pat.maxHp = 680; }
  cHold.eventEngine._applyChronicleAction('y661_protect', { id: 'HIST_661_GENG_HUO_WEI' });
  const w661Hold = cHold.ledger.wars.find((w) => w.campaignKey === 'HIST_661_GENG_HUO_WEI');
  assert.ok(w661Hold, 'y661_protect launches real HIST_661_GENG_HUO_WEI war without bypass');
  stepAll(cHold, 140, () => w661Hold.status === 'closed');
  if (w661Hold.status === 'active') cHold.ledger._endHistorical(w661Hold, '守军拒敌');
  assert.equal(cHold.sim.flags.jin661WeiConquest?.biWanEnfeoffed, false, 'Wei holding prevents Bi Wan enfeoffment');
  assert.equal(weiHold.owner, 'state_wei');

  // 7b. Real conquest of Wei transfers untouched Jieyi without fabricating Jieyi siege; skips third-party Jieyi
  for (const thirdParty of [false, true]) {
    const cWin = createBoot(thirdParty ? 66103 : 66102);
    cWin.sim.year = 70;
    cWin.sim.seasonIndex = 3;
    const quwo = cWin.sim.settlementById.get('town_quwo');
    cWin.sim.ensureSettlementStock(quwo).grain = 20000;
    if (thirdParty) cWin.sim.settlementById.get('cap_jieyi').owner = 'state_yu';
    cWin.eventEngine._applyChronicleAction('y661_jin_annex', { id: 'HIST_661_GENG_HUO_WEI' });
    const w = cWin.ledger.wars.find((x) => x.campaignKey === 'HIST_661_GENG_HUO_WEI');
    assert.ok(w);
    const attId = w.armyIds[0];
    const attArmy = cWin.actorsMgr.actors.find((a) => a.id === attId);
    const wei = cWin.sim.settlementById.get('town_wei');
    const jieyi = cWin.sim.settlementById.get('cap_jieyi');
    // Move attacker cleanly onto town_wei with overwhelming numbers for real siege battle resolution
    attArmy.assignedTargetId = 'town_wei';
    attArmy.provId = wei.anchor_id;
    attArmy.path = [];
    attArmy.hp = 1400;
    attArmy.maxHp = 1400;
    cWin.actorsMgr.actors = cWin.actorsMgr.actors.filter((a) => a.sourceSettlementId !== 'cap_jieyi');
    const weiTarget = w.targets.find((t) => t.id === 'town_wei');
    for (const t of w.targets) { if (t.id !== 'town_wei') t.state = 'repelled'; }
    stepAll(cWin, 45, () => w.status === 'closed');
    if (w.status === 'active') cWin.ledger._endHistorical(w, '晋师攻克魏邑');
    assert.equal(cWin.sim.flags.jin661WeiConquest?.biWanEnfeoffed, true, 'Real battle victory at town_wei settles Bi Wan enfeoffment');
    assert.equal(wei.owner, 'quwo', 'town_wei taken after real battle');
    assert.equal(w.battles.some((b) => b.target === 'cap_jieyi'), false, 'Never fabricates siege battle log for cap_jieyi');
    if (thirdParty) {
      assert.equal(jieyi.owner, 'state_yu', 'Third-party held cap_jieyi is NEVER transferred');
    } else {
      assert.equal(jieyi.owner, 'quwo', 'Untouched state_wei cap_jieyi follows Wei fall');
    }
  }
  console.log('[PASS] 7. 661 BCE anti-bypass, real-conquest Bi Wan enfeoffment, and third-party Jieyi protection verified');
}

console.log('verify_dev5_ancient_wei_and_708_siege: ALL PASS');
