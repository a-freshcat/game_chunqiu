'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/events_v5_108.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/war_ledger.js',
]) {
  const full = path.join(__dirname, 'mvp_web', file);
  vm.runInThisContext(fs.readFileSync(full, 'utf8'), { filename: full });
}

function createWorld(seedVal = 145065) {
  let s = seedVal >>> 0;
  Math.random = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'normal');
  let ps = sim.foundSettlement(4545, 'player') || sim.settlementById.get(sim.playerSettlementId);
  if (!ps) {
    for (const p of sim.provById.values()) {
      if (p && p.passable && !p.isFloodedNow && !p.settlement_id) {
        ps = sim.foundSettlement(p.id, 'player');
        if (ps) break;
      }
    }
  }
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  return { sim, actors, ledger, ps };
}

function advanceDay(sim, actors) {
  if (actors.pendingThreat) actors.pendingThreat = null;
  sim.totalDays = (sim.totalDays || 1) + 1;
  sim.dayOfSeason = ((sim.dayOfSeason || 1) % 90) + 1;
  actors.stepDay();
}

function runNomadExpeditionBattle(sim, actors, target, camp, squadHps, { tag = 'exp', defExtraUnits = [] } = {}) {
  const expId = `${tag}_${sim.totalDays}_${Math.floor(Math.random() * 1e6)}`;
  const warId = `war_${expId}`;
  const exp = {
    id: expId, warId, campId: camp.id, tier: camp.tier || 3, phase: 'march', grain: 600,
    startedDay: sim.totalDays, dueDay: sim.totalDays + 60,
    originCampIds: [camp.id],
    goal: { kind: 'settlement', id: target.id, uid: target.entityUid, name: target.name, provId: target.anchor_id },
  };
  sim.nomadExpeditions = sim.nomadExpeditions || [];
  sim.nomadExpeditions.push(exp);

  const riders = squadHps.map((hp, i) => ({
    id: `${expId}_r${i}`,
    name: `${camp.name}联骑${i + 1}`,
    faction: 'di_tribes',
    role: 'nomad_raider',
    sourceCampId: camp.id,
    tier: camp.tier || 3,
    nomadExpeditionId: expId,
    historicalWarId: warId,
    nomadState: 'raiding',
    unitKey: 'unit_nomad',
    spriteType: 'unit_nomad',
    provId: target.anchor_id,
    hp, maxHp: hp,
    archerCount: Math.floor(hp * 0.2),
    morale: 95, maxMorale: 95,
    path: [], stepProgress: 0, facing: -1,
  }));
  actors.actors.push(...riders);

  const evBefore = sim.events.length;
  const started = actors._beginVillageSiege(riders[0], target, null, {
    warId, defender: target.owner, allowPlayerTarget: true,
  });
  assert.equal(started, true, `Siege ${expId} must start`);
  const cb = actors.getCombatAtProv(target.anchor_id);
  const combatId = cb.id;
  for (const r of riders.slice(1)) {
    actors._joinExistingCombat(cb, r, true, warId);
  }
  for (const du of defExtraUnits) {
    actors._joinExistingCombat(cb, du, false, warId);
  }
  const openingDefHp = cb.enemy.hp;
  const openingAtkHp = cb.player.hp;
  let rounds = 0;
  while (actors.combats.some((c) => c.id === combatId) && rounds < 40) {
    advanceDay(sim, actors);
    rounds++;
  }
  const addedEvs = sim.events.slice(0, Math.max(0, sim.events.length - evBefore)).map((e) => e.text || String(e));
  const captives = riders.reduce((s, r) => s + (r.nomadCaptives || []).reduce((s2, b) => s2 + b.households, 0), 0);
  const sackEvent = addedEvs.find((t) => t.includes('狄骑破邑重掠') || t.includes('戎狄掠村')) || '';
  return { combatId, expId, riders, openingAtkHp, openingDefHp, rounds, captives, sackEvent, addedEvs };
}

// =========================================================================
// Scenario 1: Same nomad assault comparing 3 small villages (T1/T2)
//   1a. Unprotected small village
//   1b. Protected small village with TIMELY relief arriving (outpost + protector patrol)
//   1c. Protected small village with LATE relief -> real evacuation + capacity-capped shelter
// =========================================================================
{
  const setupVillage = (seed) => {
    const { sim, actors, ps } = createWorld(seed);
    const jieyi = sim.settlementById.get('cap_jieyi');
    // Pick a small T1/T2 village near Jieyi
    const v = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== ps.id && s.owner === 'jieyi' && (s.tier || 1) <= 2 && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s))
      || sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== ps.id && (s.tier || 1) <= 2 && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s));
    v.tier = 1;
    v.households = 36;
    v.branchPop = { core: 20, inlaw: 6, external: 6, serf: 4 };
    sim.ensureSettlementStock(v).grain = 55;
    sim.ensureSettlementStock(v).wealth = 30;
    v.stability = 55;
    // Clear existing patrols away from v so each variant controls relief strictly
    const farTile = [...sim.provById.values()].find((p) => p && p.passable && !sim.bfsGraphDist([v.anchor_id], false, 8).has(p.id))?.id;
    for (const a of actors.actors) {
      if (a.role === 'patrol' || a.role === 'outpost_relief') { a.provId = farTile; a.path = []; }
    }
    const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 2) || sim.nomadCamps[0];
    return { sim, actors, jieyi, v, camp, farTile };
  };

  // 1a. Unprotected small village
  {
    const { sim, actors, v, camp } = setupVillage(101);
    v.owner = 'neutral'; v.subType = 'neutral'; v.protectorId = null; v.suzerainSettlementId = null;
    const hh0 = v.households;
    const g0 = v.stock.grain;
    const st0 = sim.getNpcStability(v);
    const res = runNomadExpeditionBattle(sim, actors, v, camp, [60], { tag: 's1a' });
    const refs = actors.actors.filter((a) => a.role === 'refugee' && a.sourceSettlementId === v.id).reduce((s, a) => s + a.households, 0);
    assert.ok(v.households < hh0, 'Unprotected small village MUST lose households on 1st breach');
    assert.ok(res.sackEvent.includes('伤亡') && res.sackEvent.includes('被掳') && res.sackEvent.includes('逃散') && res.sackEvent.includes('原址留存'), 'Sack report must list casualties/captives/fled/remaining');
    console.log(`[PASS] 1a 无庇护小村(${v.name}): 户 ${hh0}->${v.households} | 粮 ${g0}->${v.stock.grain} | 稳 ${st0}->${sim.getNpcStability(v)} | 被掳=${res.captives} 逃散流民=${refs} 瓦解=${v.is_reserved_slot} | 战报=${res.sackEvent}`);
  }

  // 1b. Protected small village with TIMELY relief arriving -> defeats/repels assault -> 0 sack loss!
  {
    const { sim, actors, jieyi, v, camp } = setupVillage(102);
    v.owner = 'jieyi'; v.subType = 'direct'; v.protectorId = jieyi.id;
    const hh0 = v.households;
    const g0 = v.stock.grain;
    const st0 = sim.getNpcStability(v);
    // Protector relief (90 bronze infantry) physically arrives on village tile in time!
    const reliefGuard = {
      id: 'timely_protector_relief', name: '解邑驰援卫队', faction: 'jieyi', role: 'town_purge',
      sourceSettlementId: jieyi.id, homeSettlementId: jieyi.id,
      unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
      provId: v.anchor_id, hp: 90, maxHp: 90, archerCount: 25, morale: 90, maxMorale: 90, path: [], stepProgress: 0, facing: -1,
    };
    actors.actors.push(reliefGuard);
    const res = runNomadExpeditionBattle(sim, actors, v, camp, [60], { tag: 's1b', defExtraUnits: [reliefGuard] });
    assert.equal(res.captives, 0, 'Repelled assault must capture 0 households');
    assert.equal(res.sackEvent, '', 'Repelled assault must NOT trigger breach sack');
    assert.equal(v.stock.grain, g0, 'Repelled assault must NOT loot village grain');
    assert.equal(v.is_reserved_slot, false, 'Saved village must remain intact');
    console.log(`[PASS] 1b 及时抵援小村(${v.name}): 援军90人抵城击退60骑 | 户 ${hh0}->${v.households} | 粮 ${g0}->${v.stock.grain} | 稳 ${st0}->${sim.getNpcStability(v)} | 被掳=0 破邑洗劫=无`);
  }

  // 1c. Protected small village with LATE relief -> real evacuation + capacity-capped sheltering (NO free label reduction!)
  {
    const { sim, actors, jieyi, v, camp } = setupVillage(103);
    v.owner = 'jieyi'; v.subType = 'direct'; v.protectorId = jieyi.id;
    // Set Jieyi pop cap room to a tight known number (e.g. cap - 15) to test strict capacity cap!
    const capJ = sim.getSettlementPopCap(jieyi);
    const tightRoom = 15;
    jieyi.households = Math.max(100, capJ - tightRoom);
    sim.ensureSettlementStock(jieyi).grain = 800;
    const jieyiHh0 = jieyi.households;
    const hh0 = v.households; // 36

    // Protector town detects threat but cannot arrive in time -> executes real evacuation!
    const evacRes = actors._evacuateProtectedVillageToProtector(v, jieyi, 2);
    assert.ok(evacRes.evacuated > 0, `Protector town must actually evacuate households when relief is too late (got ${evacRes.evacuated})`);
    assert.equal(v.households, hh0 - evacRes.evacuated, 'Evacuated households must be deducted from village immediately');
    const hhAfterEvac = v.households;
    // Verify evacAlertUntilDay label alone does NOT prevent breach sack on remaining households!
    v.evacAlertUntilDay = sim.totalDays + 15;

    const res = runNomadExpeditionBattle(sim, actors, v, camp, [60], { tag: 's1c' });
    assert.ok(v.households < hhAfterEvac, 'Evac label alone MUST NOT grant free immunity to remaining villagers');
    assert.ok(res.sackEvent.includes('此前已撤离'), 'Sack report must mention pre-evacuated households');
    assert.ok(res.sackEvent.includes('伤亡') && res.sackEvent.includes('被掳') && res.sackEvent.includes('逃散'), 'Sack report must detail casualties/captives/fled');

    // Step days so evacuees & fleeing refugees physically walk to Jieyi and enter ONCE (capped by tightRoom!)
    for (let d = 1; d <= 30; d++) {
      advanceDay(sim, actors);
      const stillHeading = actors.actors.some((a) => a.role === 'refugee' && a.sourceSettlementId === v.id && a.asylumSettlementId === jieyi.id);
      if (!stillHeading) break;
    }
    const jieyiGain = jieyi.households - jieyiHh0;
    assert.ok(jieyiGain > 0, `Protector town Jieyi must shelter arrived evacuees/refugees (gained ${jieyiGain})`);
    assert.ok(jieyiGain <= tightRoom, `Protector town sheltering (${jieyiGain}) MUST NOT exceed real capacity room (${tightRoom})`);
    assert.ok(jieyi.households <= capJ, 'Protector town households must never exceed pop cap');
    console.log(`[PASS] 1c 来迟接应撤离+容量收容(${v.name}->解邑): 原户 ${hh0} -> 撤离${evacRes.evacuated}户(余${hhAfterEvac}) -> 破村后留存${v.households}户(被掳${res.captives}) | 解邑余容${tightRoom}实收+${jieyiGain}户(${jieyiHh0}->${jieyi.households}/${capJ}) | 标签零免费减伤`);
  }
}

// =========================================================================
// Scenario 2: Jiaoyi T3 (焦邑大鄙, 187 hh, 204 riders vs 71 defenders)
//   - 1st breach MUST cause clear real household loss (~15%-30%), NOT zero!
//   - 2nd consecutive breach (within 90d!) NOT swallowed by ordinary raid cooldown,
//     causes extreme heavy loss (dead <= 33%, cap <= 33%) and collapses T3 under low grain & stability!
// =========================================================================
{
  const { sim, actors } = createWorld(201);
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 3) || sim.nomadCamps[0];
  const jiaoyi = sim.settlements.find((s) => s && !s.is_reserved_slot && s.kind !== 'bandit' && s.hierarchy !== 'bandit' && s.owner !== 'player' && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s));
  jiaoyi.name = '焦邑大鄙';
  jiaoyi.tier = 3;
  jiaoyi.hierarchy = 'town';
  jiaoyi.households = 187;
  jiaoyi.branchPop = { core: 100, inlaw: 37, external: 30, serf: 20 };
  sim.ensureSettlementStock(jiaoyi).grain = 240;
  sim.ensureSettlementStock(jiaoyi).wealth = 120;
  jiaoyi.stability = 70;

  // Give defender ~71 men total (50 watch + 21 gate/patrol)
  const extra21 = {
    id: 'jiaoyi_guard_21', name: '焦邑守备队', faction: jiaoyi.owner, role: 'patrol',
    sourceSettlementId: jiaoyi.id, homeSettlementId: jiaoyi.id,
    unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood',
    provId: jiaoyi.anchor_id, hp: 21, maxHp: 21, archerCount: 4, morale: 65, maxMorale: 65, path: [], stepProgress: 0, facing: -1,
  };
  actors.actors.push(extra21);

  const hh0 = jiaoyi.households;
  const g0 = jiaoyi.stock.grain;
  const st0 = sim.getNpcStability(jiaoyi);
  const w1 = runNomadExpeditionBattle(sim, actors, jiaoyi, camp, [114, 90], { tag: 'jy1', defExtraUnits: [extra21] });
  const loss1 = hh0 - jiaoyi.households;
  const loss1Ratio = loss1 / hh0;
  assert.ok(loss1 >= Math.floor(hh0 * 0.14) && loss1 <= Math.ceil(hh0 * 0.35),
    `Jiaoyi 1st breach loss (${loss1}/${hh0} = ${(loss1Ratio * 100).toFixed(1)}%) must be clearly noticeable (~15%-30%)`);
  assert.ok(w1.captives > 0, '1st breach must record real captives');
  assert.equal(jiaoyi.is_reserved_slot, false, 'Healthy T3 Jiaoyi should survive 1st breach');
  const refs1 = actors.actors.filter((a) => a.role === 'refugee' && a.sourceSettlementId === jiaoyi.id).reduce((s, a) => s + a.households, 0);
  assert.ok(refs1 > 0, '1st breach must spawn real fleeing refugees');
  console.log(`[PASS] 2a 焦邑大鄙(T3)首破: 204骑 vs ${w1.openingDefHp}守 | 户 ${hh0}->${jiaoyi.households}(-${loss1}, ${(loss1Ratio * 100).toFixed(1)}%) | 粮 ${g0}->${jiaoyi.stock.grain} | 稳 ${st0}->${sim.getNpcStability(jiaoyi)} | 被掳=${w1.captives} 逃散=${refs1} | 瓦解=${jiaoyi.is_reserved_slot}`);

  // 2nd breach 6 days later (inside 90d cooldown!) -> NOT swallowed -> collapses T3 under depleted grain & low stability!
  sim.totalDays += 6;
  const hh1 = jiaoyi.households;
  const g1 = jiaoyi.stock.grain;
  const st1 = sim.getNpcStability(jiaoyi);
  const w2 = runNomadExpeditionBattle(sim, actors, jiaoyi, camp, [114, 90], { tag: 'jy2' });
  assert.ok(w2.sackEvent.includes('狄骑破邑重掠'), '2nd real breach within 90d MUST NOT be swallowed by ordinary raid cooldown');
  assert.ok(w2.captives <= Math.floor(hh1 * 0.34), `Captives (${w2.captives}) must stay within ~1/3 extreme reference cap of ${hh1}`);
  assert.equal(jiaoyi.is_reserved_slot, true, '2nd consecutive breach with depleted grain & collapsed stability MUST dissolve T3 Jiaoyi');
  const totalRefs = actors.actors.filter((a) => a.role === 'refugee' && a.sourceSettlementId === jiaoyi.id).reduce((s, a) => s + a.households, 0);
  console.log(`[PASS] 2b 焦邑大鄙(T3)二破瓦解: 户 ${hh1}->${jiaoyi.households} | 粮 ${g1}->${jiaoyi.stock.grain} | 稳 ${st1}->${sim.getNpcStability(jiaoyi)} | 本场被掳=${w2.captives} 累计流民=${totalRefs} | 除籍瓦解=${jiaoyi.is_reserved_slot}`);
}

// =========================================================================
// Scenario 3: T4+ Town Collapse (zero T3+/T4+ immunity) + Original Major Capital Polity Collapse
// =========================================================================
{
  // 3a. Non-original T4 town (town_huo) collapses under repeated breaches + low grain + low stability
  const { sim, actors } = createWorld(301);
  const huo = sim.settlementById.get('town_huo');
  assert.equal(huo.tier, 4);
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 3) || sim.nomadCamps[0];
  huo.households = 220;
  huo.branchPop = { core: 120, inlaw: 40, external: 40, serf: 20 };
  sim.ensureSettlementStock(huo).grain = 260;
  sim.ensureSettlementStock(huo).wealth = 120;
  huo.stability = 45;
  huo.gateGarrisonHp = 0;

  let collapsedAtWave = 0;
  for (let w = 1; w <= 3; w++) {
    const hPrev = huo.households;
    const gPrev = huo.stock.grain;
    const sPrev = sim.getNpcStability(huo);
    runNomadExpeditionBattle(sim, actors, huo, camp, [180, 120], { tag: `huo_${w}` });
    console.log(`  [3a T4霍邑 第${w}破] 户 ${hPrev}->${huo.households} | 粮 ${gPrev}->${huo.stock.grain} | 稳 ${sPrev}->${sim.getNpcStability(huo)} | 瓦解=${huo.is_reserved_slot}`);
    if (huo.is_reserved_slot) { collapsedAtWave = w; break; }
    sim.totalDays += 5;
  }
  assert.ok(collapsedAtWave >= 2 && collapsedAtWave <= 3, `Non-original T4 town must collapse under repeated breaches + low grain + low stability (collapsed at wave ${collapsedAtWave})`);
  console.log(`[PASS] 3a 非史实主城 T4 霍邑连破瓦解（第 ${collapsedAtWave} 破除籍，无 T4+ 免疫）`);

  // 3b. Original historical major capital (cap_jieyi) -> polity paralysis (NEVER silently deleted!) + Save/Load preserved!
  const wMaj = createWorld(302);
  const jieyi = wMaj.sim.settlementById.get('cap_jieyi');
  assert.equal(wMaj.sim.isOriginalMajorCapital(jieyi), true);
  const campM = wMaj.sim.nomadCamps.find((c) => !c.cleared && c.tier >= 3) || wMaj.sim.nomadCamps[0];
  // Clear patrols & gate garrison to test pure repeated breach collapse cleanly
  for (const a of wMaj.actors.actors) { if (a.sourceSettlementId === jieyi.id) a.hp = 0; }
  wMaj.actors.actors = wMaj.actors.actors.filter((a) => (a.hp ?? 0) > 0);
  jieyi.gateGarrisonHp = 0;
  jieyi.households = 300;
  jieyi.branchPop = { core: 150, inlaw: 50, external: 60, serf: 40 };
  wMaj.sim.ensureSettlementStock(jieyi).grain = 200;
  wMaj.sim.ensureSettlementStock(jieyi).wealth = 100;
  jieyi.stability = 35;
  // Record a protected village of Jieyi to verify protectorate release on polity collapse
  const depV = wMaj.sim.settlements.find((s) => s && !s.is_reserved_slot && s.protectorId === jieyi.id);

  for (let w = 1; w <= 3; w++) {
    wMaj.sim.recordSettlementDraftSuccess(jieyi.id); // isolate from instant levy so 3 waves cleanly breach
    runNomadExpeditionBattle(wMaj.sim, wMaj.actors, jieyi, campM, [220, 140], { tag: `jy_maj_${w}` });
    if (jieyi.polityCollapsed) break;
    wMaj.sim.totalDays += 5;
  }
  assert.equal(jieyi.is_reserved_slot, false, 'Original historical capital cap_jieyi MUST NOT be silently deleted');
  assert.equal(jieyi.polityCollapsed, true, 'Original historical capital MUST enter polityCollapsed paralysis state');
  assert.equal(jieyi.crisisState, 'polity_collapsed');
  assert.ok(jieyi.households <= 5, `Polity-collapsed major capital should only retain ruin stub (got ${jieyi.households})`);
  if (depV) assert.equal(depV.protectorId, null, 'Polity collapse must release protected villages');

  // Verify Save/Load preserves polityCollapsed & low households (does NOT magically regenerate 1400+ hh!)
  const sSim = wMaj.sim.exportState();
  const sAct = wMaj.actors.exportActorsState();
  const wMajReload = createWorld(302);
  assert.equal(wMajReload.sim.importState(sSim), true);
  assert.equal(wMajReload.actors.importActorsState(sAct), true);
  const jR = wMajReload.sim.settlementById.get('cap_jieyi');
  assert.equal(jR.polityCollapsed, true, 'Reload must preserve polityCollapsed');
  assert.equal(jR.crisisState, 'polity_collapsed');
  assert.equal(jR.households, jieyi.households, 'Reload MUST NOT regenerate households of a sacked/collapsed major capital');
  console.log(`[PASS] 3b 史实名邑解邑连破政权停摆: 保留史实故址(reserved=false), polityCollapsed=true, 附庸庇护尽散, 余墟${jieyi.households}户, 存读档无异常回血`);
}

// =========================================================================
// Scenario 4: Ordinary non-breach raid does NOT trigger heavy breach penalties & keeps 90d cooldown
// =========================================================================
{
  const { sim, actors, ps } = createWorld(401);
  const camp = sim.nomadCamps.find((c) => !c.cleared) || sim.nomadCamps[0];
  const v = sim.settlements.find((s) => s && !s.is_reserved_slot && s.kind !== 'bandit' && s.hierarchy !== 'bandit' && s.id !== ps.id && (s.tier || 1) <= 2 && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s));
  v.tier = 1;
  v.households = 40;
  v.branchPop = { core: 24, inlaw: 8, external: 4, serf: 4 };
  sim.ensureSettlementStock(v).grain = 120;
  sim.ensureSettlementStock(v).wealth = 60;
  v.stability = 70;
  const raider = {
    id: 'ord_raider_25', name: '游骑轻掠队', faction: 'di_tribes', role: 'nomad_raider',
    sourceCampId: camp.id, tier: 1, nomadState: 'raiding', provId: v.anchor_id, hp: 10, maxHp: 10,
  };
  const r1 = actors._plunderNomadTarget(raider, v, camp, { isBreachSack: false });
  assert.ok(r1 && !r1.isBreachSack && !r1.collapse, 'Ordinary raid must NOT trigger breach sack or collapse');
  assert.ok(r1.lost <= 2 && r1.captured === 0 && r1.fled === 0, `Ordinary raid must only apply light attrition (got lost=${r1.lost}, cap=${r1.captured}, fled=${r1.fled})`);
  assert.ok(v.nomadRaidCooldownUntilDay > sim.totalDays, 'Ordinary raid preserves 90d anti-spam cooldown');
  const r2 = actors._plunderNomadTarget(raider, v, camp, { isBreachSack: false });
  assert.equal(r2, null, '2nd ordinary raid within 90d is blocked by ordinary anti-spam cooldown');
  console.log(`[PASS] 4 普通袭扰(非破邑): 仅轻度损${r1.lost}户/0掳/0逃散/不瓦解，90日普通冷却仍生效`);
}

// =========================================================================
// Scenario 5: Player & NPC Symmetry (Player main & player sub-village follow identical breach sack rules)
// =========================================================================
{
  const { sim, actors, ps } = createWorld(501);
  ps.tier = 3;
  sim.households.core = 120; sim.households.inlaw = 20; sim.households.external = 20; sim.households.serf = 20;
  sim.reconcileHouseholdsAndLabor(); // 180 hh
  sim.resources.grain = 400; sim.resources.wealth = 200; sim.stability = 75;
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 3) || sim.nomadCamps[0];
  const hh0 = sim.totalHouseholds();
  const st0 = sim.stability;
  const raider = {
    id: 'p_breach_180', name: '北原联骑', faction: 'di_tribes', role: 'nomad_raider',
    sourceCampId: camp.id, tier: 3, nomadState: 'raiding', provId: ps.anchor_id, hp: 180, maxHp: 180,
  };
  const res = actors._plunderNomadTarget(raider, ps, camp, { isBreachSack: true, combatId: 'cb_player_sym_1', totalRiders: 180, escortPool: [raider] });
  assert.ok(res && res.lost >= Math.floor(hh0 * 0.14), `Player settlement breach must lose real households symmetrically (lost ${res?.lost}/${hh0})`);
  assert.equal(sim.totalHouseholds(), hh0 - res.lost, 'Player total households deducted cleanly');
  assert.ok(sim.stability < st0, 'Player stability drops on breach');
  assert.ok(res.dead > 0 && res.captured > 0 && res.fled > 0, 'Player breach splits dead/captured/fled symmetrically');
  console.log(`[PASS] 5 玩家与NPC同规(玩家T3主邑 ${hh0}户): 破城减员 -${res.lost}户(伤亡${res.dead}/被掳${res.captured}/逃散${res.fled}/留存${res.remainingHh}) | 稳 ${st0}->${sim.stability}`);
}

// =========================================================================
// Scenario 6: Multi-stack same battle & Save/Load idempotency (NEVER double-deduct!)
// =========================================================================
{
  const { sim, actors } = createWorld(601);
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 3) || sim.nomadCamps[0];
  const t = sim.settlements.find((s) => s && !s.is_reserved_slot && s.kind !== 'bandit' && s.hierarchy !== 'bandit' && s.owner !== 'player' && !sim.isOriginalMajorCapital(s) && !sim.isOriginalMajorTown(s));
  t.tier = 3; t.households = 160; t.branchPop = { core: 90, inlaw: 30, external: 25, serf: 15 };
  sim.ensureSettlementStock(t).grain = 300; sim.ensureSettlementStock(t).wealth = 120; t.stability = 75;

  // 3 squads win ONE battle
  const b = runNomadExpeditionBattle(sim, actors, t, camp, [80, 70, 60], { tag: 'multi3' });
  const hhAfter = t.households;
  const gAfter = t.stock.grain;
  assert.ok(t.settledBreachCombatIds.includes(b.combatId), 'Combat ID must be persisted in settledBreachCombatIds');

  // Re-invoking plunder with same combatId directly -> MUST return null!
  const dup1 = actors._plunderNomadTarget(b.riders[0], t, camp, { isBreachSack: true, combatId: b.combatId, totalRiders: 180 });
  assert.equal(dup1, null, 'Same combatId MUST NOT double-deduct');
  assert.equal(t.households, hhAfter);

  // Save & Load -> re-invoking with same combatId -> MUST STILL return null!
  const savedSim = sim.exportState();
  const savedAct = actors.exportActorsState();
  const wR = createWorld(601);
  assert.equal(wR.sim.importState(savedSim), true);
  assert.equal(wR.actors.importActorsState(savedAct), true);
  const tR = wR.sim.settlementById.get(t.id);
  const dup2 = wR.actors._plunderNomadTarget(b.riders[0], tR, camp, { isBreachSack: true, combatId: b.combatId, totalRiders: 180 });
  assert.equal(dup2, null, 'Reload + same combatId MUST NOT double-deduct');
  assert.equal(tR.households, hhAfter);
  assert.equal(tR.stock.grain, gAfter);
  console.log(`[PASS] 6 同战3队合围与存读档防重扣: 仅结算一次(${160}->${hhAfter}户, 3队合计押运被掳${b.captives}户), 重入及读档后二次结算均拦截(0重扣)`);
}


{
  const { sim, actors, ps } = createWorld(701);
  const camp = sim.nomadCamps.find((c) => !c.cleared);
  const villages = sim.settlements.filter((v) => !v.is_reserved_slot && v.owner === 'neutral' && v.tier <= 2
    && !sim.isOriginalMajorTown(v) && !sim.isOriginalMajorCapital(v)).slice(0, 4);
  assert.equal(villages.length, 4);
  const reset = (v, hh, grain, salt) => {
    Object.assign(v, { tier: 2, households: hh, stability: 65, branchPop: { core: hh, inlaw: 0, external: 0, serf: 0 },
      owner: 'neutral', subType: 'neutral', protectorId: null, suzerainId: null, suzerainSettlementId: null,
      nominalProtectorKey: null, isVassal: false, isKinBranch: false, tributeToPlayer: false });
    Object.assign(sim.ensureSettlementStock(v), { grain, salt, wealth: 0 });
  };
  const party = (v, hp) => {
    const enemy = { id: 'v7_' + v.id, name: '验收游骑', faction: 'di_tribes', role: 'nomad_raider',
      nomadState: 'raiding', targetSettlementId: v.id, targetSettlementUid: v.entityUid,
      sourceCampId: camp.id, provId: v.anchor_id, hp, tier: 2, path: [] };
    actors.actors.push(enemy);
    return enemy;
  };
  actors.actors = [];

  const [empty, neutral, protectedV, weak] = villages;
  reset(empty, 20, 0, 0);
  const raid = party(empty, 40);
  actors._finishNomadRaiderDay(raid);
  assert.equal(empty.is_reserved_slot, true, '40 riders disperse an undefended 20-household village even if nothing can be looted');
  assert.equal(raid.carryingLoot.grain, 0);
  const captured = raid.nomadCaptives.reduce((n, b) => n + b.households, 0);
  const escaped = actors.actors.filter((u) => u.role === 'refugee' && u.sourceSettlementId === empty.id).reduce((n, u) => n + u.households, 0);
  assert.deepEqual([captured, escaped, 20 - captured - escaped], [10, 7, 3], 'dispersal preserves the population ledger');

  reset(neutral, 18, 60, 8);
  const paid = party(neutral, 30);
  actors._finishNomadRaiderDay(paid);
  assert.equal(neutral.households, 18);
  assert.deepEqual([neutral.stock.grain, neutral.stock.salt, paid.nomadState], [20, 3, 'returning']);
  assert.equal(actors._payNomadVillageProtection(neutral, paid), false, 'already returning cannot collect twice');

  reset(protectedV, 60, 60, 8);
  protectedV.protectorId = 'cap_jieyi';
  const rejected = party(protectedV, 24);
  assert.equal(actors.canPayNomadVillageProtection(protectedV, rejected), false, 'neutral label does not bypass protection');
  assert.equal(actors._payNomadVillageProtection(protectedV, rejected), false);
  assert.deepEqual([protectedV.stock.grain, protectedV.stock.salt], [60, 8]);
  const mainRaid = party(ps, 30);
  ps.tier = 1;
  ps.protectorId = 'cap_jieyi';
  sim.resources.grain = 80; sim.resources.salt = 15;
  actors.pendingThreat = { settlement: ps, enemy: mainRaid };
  assert.equal(actors.resolveThreat('bribe').blocked, true, 'UI-less command cannot pay for an affiliated player village');
  assert.deepEqual([sim.resources.grain, sim.resources.salt], [80, 15]);
  ps.protectorId = null;
  assert.equal(actors.canPayNomadVillageProtection(ps, mainRaid), true);

  reset(weak, 42, 0, 0);
  actors._finishNomadRaiderDay(party(weak, 10));
  assert.equal(weak.households, 41);
  assert.equal(weak.is_reserved_slot, false);
  console.log('[PASS] 无钱粮小村照样瓦解；弱掠仍是轻损；中立可缴、庇护禁缴且不扣库存。');

  const goalFor = (site) => ({ kind: 'settlement', id: site.id, uid: site.entityUid, name: site.name, provId: site.anchor_id });
  // Use one reachable candidate at a time to distinguish ordinary target selection from expedition selection.
  const reachable = sim.bfsGraphDist([camp.anchor_id], false, 28);
  const choices = sim.settlements.filter((v) => {
    const d = reachable.get(v.anchor_id);
    return d > 1 && d <= 18 && !v.is_reserved_slot && v.kind !== 'bandit' && !sim.isOriginalMajorTown(v)
      && !sim.isOriginalMajorCapital(v) && actors.findPathAStar(camp.anchor_id, v.anchor_id, false).length > 0;
  }).slice(0, 3);
  assert.equal(choices.length, 3);
  const [t] = choices;
  sim.settlements = [t];
  actors.actors = [];
  for (const tier of [1, 2, 3]) {
    t.tier = tier;
    assert.equal(actors._pickNomadExpeditionTarget(camp, false), null, 'ordinary expedition planner excludes below T4');
    assert.equal(actors._startNomadExpedition(camp, goalFor(t), false), null, 'direct start also excludes below T4');
  }
  t.tier = 4;
  assert.equal(actors._pickNomadExpeditionTarget(camp, false)?.id, t.id);
  console.log('[PASS] 普通远征挑选和启动都拒绝 T1–T3，T4 仍可作为目标。');
  for (const v of choices) reset(v, 20, 0, 0);
  sim.settlements = choices;
  camp.tier = 3;
  const mainBody = { ...party(t, 300), provId: camp.anchor_id, hp: 300, maxHp: 300,
    nomadState: 'expedition', nomadDeployed: 310, archerCount: 30, nomadMarchFood: 100 };
  actors.actors = [mainBody];
  const ex = { id: 'fallback_test', phase: 'assembly', campId: camp.id, goal: goalFor(t) };
  sim.nomadExpeditions = [ex];
  actors._endNomadExpedition(ex, [mainBody], 'test', { raidFallback: true });
  const teams = actors.actors.filter((r) => r.nomadState === 'raiding');
  assert.deepEqual(teams.map((r) => r.hp), [45, 45, 45], 'three capped parties may fan out');
  assert.equal(new Set(teams.map((r) => r.targetSettlementId)).size, 3, 'the three villages must be distinct');
  assert.equal(mainBody.nomadState, 'returning');
  assert.equal(mainBody.hp, 165);
  assert.equal(actors._getNomadDeployedMen(camp), 310, 'split must preserve deployment ledger');
  assert.equal(actors.actors.reduce((n, r) => n + (r.archerCount || 0), 0), 30, 'split preserves archers');
  console.log('[PASS] 300 骑分成三支 45 骑各打一个村，165 骑返营；兵籍与弓骑数守恒。');
}

{
  const { sim, actors } = createWorld(802);
  const camp = sim.nomadCamps.find((c) => !c.cleared && c.tier >= 3 && sim.getNomadRegion(c) === 'north');
  const king = sim.settlementById.get('cap_yi');
  const otherCamp = sim.nomadCamps.find((c) => c.id !== camp.id && !c.cleared);
  const d = sim.bfsGraphDist([camp.anchor_id], false, 62);
  const villages = sim.settlements.filter((v) => !v.is_reserved_slot && v.kind !== 'bandit'
    && v.tier <= 2 && d.has(v.anchor_id) && d.get(v.anchor_id) >= 1).slice(0, 5);
  assert.equal(villages.length, 5);
  for (const v of villages) Object.assign(v, { owner: king.owner, protectorId: king.id, subType: 'direct',
    households: 60, branchPop: { core: 60, inlaw: 0, external: 0, serf: 0 } });
  const [first, second, third, fourth, neutral] = villages;
  neutral.owner = 'neutral'; neutral.protectorId = null; neutral.subType = 'neutral';
  const townHuo = sim.settlementById.get('town_huo');
  camp.troops = 500; sim.ensureNomadStock(camp).grain = 500;

  function repel(site, id, day) {
    sim.totalDays = day;
    sim.frontierOutposts = [];
    const enemy = { id, name: '验收掠骑', tier: 3, sourceCampId: camp.id,
      role: 'nomad_raider', nomadState: 'raiding', faction: 'di_tribes', hp: 10, maxHp: 10,
      targetSettlementId: site.id, targetSettlementUid: site.entityUid, provId: site.anchor_id, path: [] };
    actors.actors = [enemy, { id: 'watch_'+id, role: 'patrol', faction: sim.getPolityKeyForSettlement(site),
      hp: 65, provId: site.anchor_id, path: [] }];
    actors._finishNomadRaiderDay(enemy);
    assert.equal(enemy.nomadState, 'returning');
    assert.ok(!enemy.carryingLoot, 'guarded village was not sacked');
    return enemy;
  }
  const lose = repel(first, 'repeat_test_a', 100);
  assert.equal(actors._nomadRaidAvoidance(camp.id, first), true);
  assert.equal(actors._nomadRaidAvoidance(otherCamp.id, first), false, 'other tribes are not blocked');
  assert.equal(actors._nomadRaidAvoidance(camp.id, second), false);
  assert.notEqual(actors._pickNomadRaidTarget(camp)?.id, first.id);
  actors._recordNomadRaidResult(camp.id, actors._nomadRaidDefenseScope(first), lose.id);
  sim.totalDays = 189; assert.equal(actors._nomadRaidAvoidance(camp.id, first), true);
  sim.totalDays = 190; assert.equal(actors._nomadRaidAvoidance(camp.id, first), false);
  repel(first, 'repeat_test_a2', 190);
  repel(second, 'repeat_test_b', 191);
  assert.equal(actors._nomadRaidAvoidance(camp.id, king), false, 'repeat at the same vassal does not count twice');
  assert.equal(actors._nomadRaidAvoidance(camp.id, fourth), false);
  repel(third, 'repeat_test_c', 192);
  assert.equal(actors._nomadRaidAvoidance(camp.id, king), true, 'Distinct lost vassals block the ruler');
  assert.equal(actors._nomadRaidAvoidance(camp.id, fourth), true, 'an unvisited village of that ruler is blocked too');
  assert.equal(actors._nomadRaidAvoidance(camp.id, neutral), false);
  const before = sim.settlements;
  actors.actors = [];
  sim.settlements = [king, townHuo];
  assert.equal(actors._pickNomadExpeditionTarget(camp, false)?.id, townHuo.id, 'nearest reachable alternate T4');
  assert.equal(actors._pickNomadExpeditionTarget(camp, true)?.id, townHuo.id, 'Court reroute can use a sub-1000 T4');
  sim.settlements = [king];
  assert.equal(actors._pickNomadExpeditionTarget(camp, false), null, 'no eligible alternate means no new expedition');
  sim.settlements = before;
  const saved = JSON.parse(JSON.stringify(sim.exportState()));
  const reload = createWorld(802);
  assert.equal(reload.sim.importState(saved), true);
  assert.equal(reload.actors._nomadRaidAvoidance(camp.id, reload.sim.settlementById.get(king.id)), true);
  reload.sim.totalDays = 372;
  assert.equal(reload.actors._nomadRaidAvoidance(camp.id, reload.sim.settlementById.get(king.id)), false);
  console.log('[PASS] 单村败一次避90天；同村不重复计数；三处不同附庸触发换国，回档及到期正常。');

  for (const [day, site] of [[400, first], [401, second]]) repel(site, 'reset_' + day, day);
  sim.totalDays = 402;
  const raid = { id: 'real_sack_reset', name: '验收掠骑', sourceCampId: camp.id, hp: 40, tier: 3, provId: fourth.anchor_id };
  assert.ok(actors._plunderNomadTarget(raid, fourth, camp));
  repel(third, 'reset_after_win', 403);
  assert.equal(actors._nomadRaidAvoidance(camp.id, king), false, 'successful sack resets untriggered streak');
  console.log('[PASS] 真正劫掠成功会打断尚未触发的连败。');
}
console.log('ALL NOMAD SACK & PROTECTION VERIFICATION CHECKS PASSED!');
