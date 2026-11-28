'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};
for (const file of [
  'data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'data/events_v5_108.js',
  'js/sim_engine.js', 'js/actors_combat.js', 'js/events_engine.js',
]) {
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'mvp_web', file), 'utf8'), { filename: file });
}
const meta = window.PROVINCES_V5_META;
function game(found = true) {
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, meta);
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  if (found) assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  return { sim, actors, events, byId: (id) => sim.settlementById.get(id) };
}
const nodes = Object.fromEntries(window.EVENTS_V5_108.chronicleNodes.map((node) => [node.id, node]));
function show({ events }, id) {
  const node = nodes[id];
  assert.ok(node, id);
  return events.presentEvent(node, node.targetId, { isForced: true, isChronicle: true });
}
function go({ sim, events }, id, choice) {
  sim.resources.wealth = 1000;
  sim.resources.grain = 1000;
  show({ events }, id);
  const result = events.resolveChoice(choice);
  assert.ok(result.ok, result.msg);
}
function settleFieldCombat(sim, actors) {
  assert.equal(actors.combats.length, 1, '野战已经接敌');
  for (let day = 0; day < 10 && actors.combats.length; day++) {
    sim.totalDays++;
    actors._tickCombatDay();
  }
  assert.equal(actors.combats.length, 0, '野战应在验收窗口内结束');
}
function fieldArmy(sim, actors, provinceId) {
  sim.households.core = 70;
  sim.reconcileHouseholdsAndLabor();
  const army = actors.mobilizeMilitia(provinceId, 30, false);
  assert.ok(army, '应能调出验收军队');
  return army;
}
function distByMode(sim, starts, chariot) {
  const dist = new Map(starts.map((id) => [id, 0]));
  const queue = [...starts];
  for (const id of queue) {
    for (const edge of sim.provById.get(id).neighbors) {
      const p = sim.provById.get(edge.id);
      if (dist.has(edge.id) || !p.passable || (chariot && (edge.crossing === 'river' || p.chariot_forbidden))) continue;
      dist.set(edge.id, dist.get(id) + 1);
      queue.push(edge.id);
    }
  }
  return dist;
}

function distanceToPolyline([x, y], line) {
  let nearest = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return nearest;
}

const royal = 'HIST_649_QUANRONG_LUOYI';
const strife = 'HIST_704_RUI_STRIFE';
const hanyuan = 'HIST_645_HANYUAN';
const annex = 'HIST_641_QIN_ANNEX_LIANG_RUI';
const hexi = ['town_liang', 'v_hanyuan', 'town_rui', 'v_dali_wang'];
const grant = ['town_henei', 'v_henei_huai', 'v_henei_zhiguan', 'v_zanmao'];
const newSites = ['cap_luoyi', ...hexi, 'v_zanmao', 'v_beizheng'];
const campIds = ['camp_rong_weinan', 'camp_rong_luochuan', 'camp_rong_dali'];

{
  const { sim, byId, actors } = game(false);
  assert.equal(meta.version, 'V9.2');
  assert.equal(meta.geoVersion, 'v92_zhou_hexi_r2');
  const { beiluo_river: northLuo, wei_lower: wei, yellow } = meta.river_polylines_200;
  const northLuoEntry = northLuo.find(([x]) => x >= 0);
  assert.ok(northLuo[0][0] < 0 && northLuoEntry[0] < 2, '北洛水须由地图西缘入图');
  assert.ok(northLuo.at(-1)[0] > northLuoEntry[0] + 15, '北洛河口应在入图点东南方');
  assert.ok(distanceToPolyline(northLuo.at(-1), wei) < 0.02, '北洛水在大荔下游与渭水连通');
  assert.ok(distanceToPolyline(wei.at(-1), yellow) < 0.02, '渭水在潼关接大河');
  assert.deepEqual([meta.width, meta.height, ...meta.grid_size], [6240, 6000, 3120, 3000]);
  for (const river of ['beiluo_river', 'yiluo_river']) {
    const pts = meta.river_polylines_200[river];
    assert.ok(pts.length > 50);
    for (let i = 1; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i].map((v, axis) => v - pts[i - 1][axis]);
      const [bx, by] = pts[i + 1].map((v, axis) => v - pts[i][axis]);
      assert.ok((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)) > 0.94, river);
    }
    const ford = meta.fords.find((f) => f.river === river);
    const [a, b] = ford.provinces.map((id) => sim.provById.get(id));
    assert.equal(a.neighbors.find((edge) => edge.id === b.id)?.crossing, 'ford');
    assert.equal(b.neighbors.find((edge) => edge.id === a.id)?.crossing, 'ford');
    assert.ok(a.has_water && b.has_water);
  }
  if (process.argv.includes('--source-artifacts')) {
    const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'test-fixtures', 'geography', 'geography_audit_report.json'), 'utf8'));
    assert.equal(audit.sections.length, 3);
    assert.ok(audit.sections.every((section) => section.B_over_A >= 2.5));
  }
  const chariot = distByMode(sim, [byId('cap_jieyi').anchor_id], true);
  for (const id of [...newSites, 'town_qin_border', ...grant]) assert.ok(chariot.has(byId(id).anchor_id), id);
  const core = distByMode(sim, ['cap_jieyi', 'town_quwo', 'cap_yi'].map((id) => byId(id).anchor_id), false);
  assert.equal(sim.nomadCamps.length, 11);
  for (const camp of sim.nomadCamps) assert.ok(core.has(camp.anchor_id) && core.get(camp.anchor_id) >= 22, camp.id);
  for (const [i, id] of campIds.entries()) {
    const camp = sim.nomadCamps.find((c) => c.id === id);
    assert.equal(camp.branch, 'quanrong');
    assert.equal(camp.troops, [145, 58, 24][i]);
    assert.deepEqual([camp.tier, camp.roam_radius_px], [[3, 260], [2, 215], [1, 170]][i]);
    assert.ok(camp.pos_200[0] < 20);
    assert.ok(sim.isQuanrongRaidTarget(actors._pickNomadRaidTarget(camp)));
  }
  for (const id of ['ai_luoyi_guard', 'ai_liang_patrol', 'ai_rui_patrol']) assert.ok(actors.actors.some((a) => a.id === id));
  assert.deepEqual(['tier', 'hierarchy', 'subType'].map((key) => byId('cap_luoyi')[key]), [7, 'capital', 'royal_capital']);
  assert.ok(byId('cap_luoyi').households >= 10000 && byId('cap_luoyi').households <= 50000);
  assert.equal(byId('cap_luoyi').tiles.length, 14);
  assert.equal(sim.getFactionStance('state_liang').color, '#c99b5b');
  assert.equal(sim.getFactionStance('state_rui').color, '#6b9bb8');
  console.log('[PASS] 地理、水系、古渡、道路、三座营寨与城卫');
}

{
  for (const id of ['town_henei', 'v_henei_huai', 'v_henei_zhiguan', 'v_luoyi_west']) {
    const { sim, actors, byId } = game();
    sim.prestige = 200;
    const stability = sim.stability;
    const seatIds = ['cap_jieyi', 'cap_yi', 'town_quwo', 'town_huo', 'town_geng', 'town_wei', 'town_yu', 'town_guo', 'town_rui'];
    const relations = seatIds.map((seat) => sim.getSettlementRelScore(seat));
    assert.equal(actors.canAttackVillage('cap_luoyi').targetAllowed, false);
    for (const result of [sim.declareHostilityOnVillage(byId('cap_luoyi')), sim.canDeclareNpcWar('cap_luoyi'),
      actors.previewCampaign('cap_luoyi'), sim.canInviteNpcAlly('town_rui', 'cap_luoyi'), sim.canVassalizePeacefully('cap_luoyi')]) {
      assert.equal(result.ok, false);
      assert.match(result.msg, /不可擅灭/);
    }
    assert.equal(sim.flags.offendedZhouRoyal, false);
    if (id === 'v_luoyi_west') sim.declareHostilityOnVillage(byId(id));
    else assert.ok(sim.declareNpcWar(id).ok);
    assert.equal(sim.prestige, 120);
    assert.equal(sim.stability, stability - 10);
    assert.equal(sim.zhouFavor, -100);
    assert.equal(sim.flags.offendedZhouRoyal, true);
    seatIds.forEach((seat, i) => {
      assert.equal(sim.getSettlementRelScore(seat), relations[i] - 50, seat);
      assert.equal(sim.getAiCasusBelliAgainstPlayer(seat)?.remainingDays, 540, seat);
      assert.equal(sim.getCasusBelli(seat), null, '讨不庭宣称应归宗邦');
    });
    sim.declareHostilityOnVillage(byId(id));
    assert.equal(sim.prestige, 120, '同一次擅犯只结算一次');
  }
  const { sim, byId } = game();
  byId(sim.playerSettlementId).tier = 5;
  sim.resources.wealth = 1000;
  sim.resources.grain = 1000;
  sim.resources.salt = 50;
  sim.resources.copper = 50;
  sim.prestige = 250;
  const vassal = byId('v_hanyuan');
  Object.assign(vassal, { owner: 'player', isVassal: true, vassalLoyalty: 72 });
  const nominal = byId('v_dali_wang');
  Object.assign(nominal, { owner: 'neutral', subType: 'nominal', suzerainId: 'player' });
  const base = sim.getPeaceVassalPrestigeThreshold(nominal);
  const floor = sim.getPrestigeFloor();
  assert.equal(sim.foundPlayerState('魏', 'royal_investiture').ok, false);
  assert.ok(sim.payTributeToZhou('salt').ok);
  assert.deepEqual([sim.resources.wealth, sim.resources.salt, sim.prestige, sim.zhouFavor], [880, 35, 265, 33]);
  assert.equal(sim.payTributeToZhou('copper').ok, false);
  sim.year++;
  assert.ok(sim.payTributeToZhou('copper').ok);
  const royalResult = sim.foundPlayerState('魏', 'royal_investiture');
  assert.ok(royalResult.ok, royalResult.msg);
  assert.equal(royalResult.playerState.royalInvestiture, true);
  assert.deepEqual([sim.resources.wealth, sim.resources.grain, sim.resources.copper], [410, 820, 38]);
  assert.equal(vassal.vassalLoyalty, 82);
  assert.equal(sim.getPeaceVassalPrestigeThreshold(nominal), base - 10);
  assert.equal(sim.getPrestigeFloor(), floor + 80);
  const other = game();
  other.byId(other.sim.playerSettlementId).tier = 5;
  other.sim.resources.wealth = other.sim.resources.grain = 500;
  other.sim.prestige = 200;
  const hegemonFloor = other.sim.getPrestigeFloor();
  assert.ok(other.sim.foundPlayerState('魏').ok);
  assert.equal(other.sim.resources.wealth, 200);
  assert.equal(other.sim.resources.grain, 350);
  assert.equal(other.sim.getPrestigeFloor(), hegemonFloor + 50);
  console.log('[PASS] 王都保护、姬姓共讨、贡盐与贡铜、册封与默认自立');
}

{
  const g = game();
  const { sim, byId, actors } = g;
  const index = sim.nomadCamps.findIndex((c) => c.id === campIds[0]);
  const copper = sim.resources.copper;
  const trade = sim.barterWithNomad(index);
  assert.ok(trade.ok);
  assert.equal(sim.resources.copper - copper, 12);
  assert.equal(sim.barterWithNomad(index).ok, false);
  sim.lord.military = 5;
  sim.prestige = 100;
  byId('v_zanmao').owner = 'player';
  const zBefore = sim.zhouFavor;
  const pBefore = sim.prestige;
  show(g, royal);
  assert.ok(actors.actors.some((a) => a.name === '犬戎寇周劲旅'));
  assert.ok(g.events.resolveChoice(0).ok);
  for (const id of grant) assert.equal(byId(id).owner, 'player', id);
  assert.equal(byId('v_zanmao').tributeToPlayer, false, '原玩家领地不能被重写');
  for (const id of grant.slice(0, 3)) assert.ok(byId(id).vassalLoyalty >= 92 && sim.isDirectPlayerSubject(byId(id)));
  assert.equal(byId('v_luoyi_west').owner, 'state_zhou');
  assert.equal(sim.zhouFavor, zBefore + 50);
  assert.equal(sim.prestige, pBefore + 60);
  assert.equal(sim.flags.offendedZhouRoyal, false);
  assert.equal(sim.flags.royalInvestitureEligible, true);
  assert.equal(g.events._finishZhouRelief(sim.zhouRelief.actorId, true), false, '锡命只能结算一次');

  const battle = game();
  battle.sim.lord.military = 2;
  go(battle, royal, 0);
  assert.equal(battle.sim.zhouRelief.status, 'marching');
  assert.equal(battle.byId('town_henei').owner, 'state_zhou');
  const actorId = battle.sim.zhouRelief.actorId;
  const attacker = battle.actors.actors.find((a) => a.id === actorId && a.royalRaid);
  assert.ok(attacker);
  Object.assign(attacker, { hp: 2, morale: 5 });
  fieldArmy(battle.sim, battle.actors, attacker.provId);
  assert.ok(battle.actors.orderAttackActor(attacker.id).ok);
  settleFieldCombat(battle.sim, battle.actors);
  assert.equal(battle.byId('town_henei').owner, 'player');

  const clear = game();
  const campIdx = clear.sim.nomadCamps.findIndex((camp) => camp.id === 'camp_rong_dali');
  const smallCamp = clear.sim.nomadCamps[campIdx];
  clear.sim.revealAroundProvs([smallCamp.anchor_id], 0, true);
  smallCamp.troops = 2;
  fieldArmy(clear.sim, clear.actors, smallCamp.anchor_id);
  const beforeLoot = clear.sim.resources.copper;
  assert.ok(clear.actors.assaultQuanrongCamp(campIdx).ok);
  settleFieldCombat(clear.sim, clear.actors);
  assert.equal(smallCamp.cleared, true);
  assert.equal(smallCamp.troops, 0);
  assert.equal(clear.sim.resources.copper, beforeLoot + 10);
  clear.sim._stepNomadsSeason();
  clear.sim._stepNpcEconomySeason();
  assert.equal(smallCamp.troops, 0, '已清剿营寨不可重生');
  const reload = game(false);
  assert.ok(reload.sim.importState(clear.sim.exportState()));
  assert.equal(reload.sim.nomadCamps[campIdx].cleared, true);
  assert.equal(reload.sim.nomadCamps[campIdx].troops, 0);
  const failed = game();
  failed.sim.lord.military = 2;
  go(failed, royal, 0);
  failed.sim.totalDays = failed.sim.zhouRelief.deadline + 1;
  failed.events.stepDay();
  assert.equal(failed.sim.zhouRelief.status, 'failed');
  assert.equal(failed.byId('town_henei').owner, 'state_zhou');

  const supplied = game();
  const aidPrestige = supplied.sim.prestige;
  go(supplied, royal, 1);
  assert.equal(supplied.sim.zhouFavor, 40);
  assert.equal(supplied.sim.prestige, aidPrestige + 25);
  assert.deepEqual([supplied.sim.resources.wealth, supplied.sim.resources.grain], [920, 880]);
  assert.equal(supplied.sim.zhouRelief.status, 'supplied');
  const ignored = game();
  const hh = ignored.byId('v_luoyi_west').households;
  go(ignored, royal, 2);
  assert.equal(ignored.byId('v_luoyi_west').households, hh - 6);
  assert.equal(ignored.sim.zhouFavor, 0);
  assert.ok(ignored.sim.nomadCamps.find((c) => c.id === campIds[0]).royalRaidBuffUntilDay > ignored.sim.totalDays);
  console.log('[PASS] 犬戎互市、寇周部队、实兵勤王、限期失败、遥援及坐观分支');
}

{
  const rui = game();
  const rel = rui.sim.getSettlementRelScore('town_rui');
  go(rui, strife, 0);
  assert.equal(rui.sim.getSettlementRelScore('town_rui'), rel + 25);
  assert.equal(rui.sim.isQuanrongRaidTarget(rui.byId('v_pujin')), false);
  const market = game();
  const salt = market.sim.resources.salt;
  go(market, hanyuan, 0);
  assert.equal(market.sim.resources.wealth, 1140);
  assert.equal(market.sim.resources.salt, salt + 25);
  const war = game();
  go(war, hanyuan, 3);
  assert.equal(war.sim.getCasusBelli('town_qin_border').remainingDays, 360);
  const fall = game();
  fall.byId('town_liang').owner = 'player';
  assert.equal(fall.events.evaluateChronicleNode(nodes[annex]).variant, 'player_involved');
  go(fall, annex, 0);
  assert.equal(fall.byId('town_liang').owner, 'player');
  hexi.slice(1).forEach((id) => assert.equal(fall.byId(id).owner, 'state_qin', id));
  assert.equal(fall.byId('v_hanyuan').protectorId, 'town_qin_border');
  assert.equal(fall.sim.diplomacy.state_rui, 'conquered');
  const defend = game();
  defend.sim.lord.military = 5;
  go(defend, annex, 1);
  hexi.forEach((id) => assert.ok(defend.sim.getExternalVassals().some((s) => s.id === id), id));
  assert.equal(defend.sim.getCasusBelli('town_qin_border').remainingDays, 540);
  assert.equal(defend.sim.getAiCasusBelliAgainstPlayer('town_qin_border').remainingDays, 540);
  const refuge = game();
  const pop = refuge.sim.households.external;
  go(refuge, annex, 2);
  assert.equal(refuge.sim.households.external, pop + 6);
  assert.equal(refuge.sim.resources.grain, 900);
  hexi.forEach((id) => assert.equal(refuge.byId(id).owner, 'state_qin'));

  const timed = game();
  timed.sim.year = 82;
  timed.sim.seasonIndex = 0;
  timed.sim.day = 12;
  for (const node of Object.values(nodes).filter((n) => n.minYear < 82)) timed.events.chronicleState[node.id] = { firedCount: 1 };
  assert.equal(timed.events.stepChronologicalEvents().event.id, royal);
  const early = game();
  early.sim.year = 79;
  early.byId(early.sim.playerSettlementId).tier = 4;
  for (const node of Object.values(nodes).filter((n) => n.minYear < 82)) early.events.chronicleState[node.id] = { firedCount: 1 };
  assert.equal(early.events.stepChronologicalEvents().event.id, royal);
  console.log('[PASS] 河西纪年、驻渡、自由抉择、移交防护与提前触发');
}

{
  const base = game();
  const old = JSON.parse(JSON.stringify(base.sim.exportState()));
  old.mapVersion = 'V9.0';
  old.geoVersion = 'v9_true_geo';
  old.expansionInitialized = true;
  delete old.zhouFavor;
  delete old.playerState.royalInvestiture;
  delete old.flags.offendedZhouRoyal;
  old.settlementsState = old.settlementsState.filter((s) => !newSites.includes(s.id));
  old.nomadCampsState = old.nomadCampsState.filter((c) => !campIds.includes(c.id));
  const migrated = game(false);
  assert.ok(migrated.sim.importState(old));
  newSites.forEach((id) => assert.ok(migrated.byId(id), id));
  campIds.forEach((id) => assert.ok(migrated.sim.nomadCamps.some((c) => c.id === id && c.branch === 'quanrong'), id));
  assert.equal(migrated.sim.zhouFavor, 15);
  assert.equal(migrated.sim.flags.offendedZhouRoyal, false);
  assert.equal(migrated.sim.playerState.royalInvestiture, false);
  const refreshed = migrated.sim.exportState();
  assert.ok(migrated.sim.importState(refreshed));
  const preCorrection = { ...refreshed, geoVersion: 'v92_zhou_hexi', zhouFavor: 43 };
  assert.ok(migrated.sim.importState(preCorrection));
  assert.equal(migrated.sim.zhouFavor, 43, '北洛水更正前的 V9.2 存档可延续周室好感');
  assert.equal(new Set(migrated.sim.settlements.map((s) => s.id)).size, migrated.sim.settlements.length);
  assert.equal(migrated.sim.nomadCamps.length, 11);
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'test-fixtures', 'acceptance_658bce_yuban.json'), 'utf8'));
  assert.ok(migrated.sim.importState(fixture.sim));
  assert.ok(migrated.actors.importActorsState(fixture.actors));
  assert.ok(migrated.events.importState(fixture.events));
  assert.equal(migrated.sim.year, 73);
  assert.equal(migrated.sim.getHistoricalYearBce(), 658);
  console.log('[PASS] V9.0d 旧档缺字段补齐、幂等读取及前 658 年整档载入');
}

console.log('ALL V9.2 ZHOU, HEXI AND QUANRONG CHECKS PASSED');
