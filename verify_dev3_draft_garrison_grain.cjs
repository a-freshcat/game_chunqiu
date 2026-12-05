'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const { loadHeadlessHud, loadGameScripts } = require(path.join(root, 'regression/headless.js'));
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);
global.__HEDONG_HEADLESS_TEST__ = true;

const fixturesDir = path.join(root, 'test-fixtures');
const manifest = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'manifest.json'), 'utf8'));
const ruiBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['rui-t3-before-hire'].file), 'utf8');
const hexiBytes = fs.readFileSync(path.join(fixturesDir, manifest.fixtures['hexi-frontier-day1'].file), 'utf8');

const realRandom = Math.random;
const realNow = Date.now;

function loadFixture(bytes, seed) {
  let randomState = seed >>> 0;
  const random = () => ((randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0) / 0x100000000);
  let clock = 1784000000000;
  Math.random = random;
  Date.now = () => ++clock;
  const save = JSON.parse(bytes);
  const game = HedongHUD.createGameController('farm', save.sim.difficulty, 'solo');
  assert.equal(game.sim.importState(save.sim), true);
  assert.notEqual(game.actorsMgr.importActorsState(save.actors), false);
  assert.notEqual(game.eventEngine.importState(save.events), false);
  game.ledger.reset(save.warLedger);
  game.sim.randomSource = random;
  return game;
}

try {
  // =========================================================================
  // 1. Player T4 main seat unified garrison roster: 50 -> 70 (+20 army) -> 100 (+30 patrol) -> drop back,
  //    combat roster matches pre-battle display exactly, and unscouted enemy town shows '守军不明'
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    const ps = sim.settlementById.get(sim.playerSettlementId);
    ps.tier = 4;
    sim.clearSettlementDefenseDebuffs(ps.id);
    // Clear existing player armies/patrols on ps
    actors.actors = actors.actors.filter((a) => a.faction !== 'player');
    sim.labor.patrol = 0;

    // 1a. No garrison, no patrol => 50 city watch
    const d50 = actors.getSettlementGarrisonDisplayInfo(ps);
    assert.equal(d50.totalHp, 50);
    assert.equal(d50.badgeText, '守 50');

    // 1b. Station 20 regular troops => 70
    const reg20 = {
      id: 'p_garrison_20', name: '驻城步卒', faction: 'player', role: 'player_army',
      unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: ps.anchor_id,
      hp: 20, maxHp: 20, morale: 80, maxMorale: 80, path: [], stepProgress: 0,
    };
    actors.actors.push(reg20);
    const d70 = actors.getSettlementGarrisonDisplayInfo(ps);
    assert.equal(d70.totalHp, 70, '50 watch + 20 garrison = 70');
    assert.equal(d70.badgeText, '守 70');

    // 1c. Add 30 in-defense-zone patrol => 100
    const pat30 = {
      id: 'player_patrol_guard', name: '主邑巡卫', faction: 'player', role: 'player_army',
      isPatrolGuard: true, patrolMode: 'patrol',
      unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: ps.anchor_id,
      hp: 30, maxHp: 30, morale: 85, maxMorale: 85, path: [], stepProgress: 0,
    };
    sim.labor.patrol = 30;
    actors.actors.push(pat30);
    const d100 = actors.getSettlementGarrisonDisplayInfo(ps);
    assert.equal(d100.totalHp, 100, '50 watch + 20 garrison + 30 patrol = 100 (zero double-count)');
    assert.equal(d100.badgeText, '守 100');

    // 1d. Move 20 garrison away => drops back to 80
    const adjTile = [...sim.bfsGraphDist([ps.anchor_id], false, 2).keys()].find((id) => id !== ps.anchor_id);
    reg20.provId = adjTile;
    assert.equal(actors.getSettlementGarrisonDisplayInfo(ps).totalHp, 80, 'Moving 20 away drops to 80');

    // Move 20 back => 100, then trigger hostile attack on ps.anchor_id and verify ACTUAL battle roster === 100!
    reg20.provId = ps.anchor_id;
    assert.equal(actors.getSettlementGarrisonDisplayInfo(ps).totalHp, 100);
    const attacker = {
      id: 'enemy_siege_test', name: '来犯敌军', faction: 'quwo', role: 'hostile',
      unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: ps.anchor_id,
      hp: 40, maxHp: 40, morale: 80, maxMorale: 80, targetSettlementId: ps.id, path: [], stepProgress: 0,
    };
    actors.actors.push(attacker);
    actors._startCombat(reg20, attacker, { _fromStep: true });
    const cb = actors.getCombatAtProv(ps.anchor_id);
    assert.ok(cb, 'Combat started on player T4 seat');
    const totalDefenderStartHp = (cb.playerUnits || []).reduce((s, u) => s + (u.contributeHp || 0), 0);
    const uniqueDefIds = new Set((cb.playerUnits || []).map((u) => u.id));
    assert.equal(uniqueDefIds.size, cb.playerUnits.length, 'Every defending unit counted exactly once');
    assert.equal(totalDefenderStartHp, 100, `Actual combat defenders must equal 100 (50 watch + 20 reg + 30 patrol), got ${totalDefenderStartHp}`);

    // 1e. Unscouted enemy T4 town shows '守军不明' (no fog leak)
    const enemyTown = sim.settlementById.get('town_guo');
    enemyTown.discoveredByPlayer = false;
    sim.visibleProvIds.delete(enemyTown.anchor_id);
    const hiddenInfo = actors.getSettlementGarrisonDisplayInfo(enemyTown);
    assert.equal(hiddenInfo.known, false);
    assert.equal(hiddenInfo.badgeText, '守军不明');
    console.log('[PASS] 1. Player T4 unified garrison (50->70->100->80->100), combat roster=100 & unscouted enemy=守军不明');
  }

  // =========================================================================
  // 2. Unified 180-day per-settlement draft cooldown (player, vassal, threat militia, NPC, save/load)
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors, eventEngine: events, ledger } = game;
    sim.resources.grain += 500;
    sim.resources.wood += 200;
    sim.resources.wealth += 200;
    sim.stability = 85;
    actors.actors = actors.actors.filter((a) => !(a.faction === 'player' && a.role === 'player_army'));

    // Day 0 draft succeeds
    const d0 = sim.totalDays;
    const r1 = actors.draftMilitiaPolicy({ count: 10, archerCount: 2 });
    assert.equal(r1.ok, true, r1.msg);

    // Same day second draft rejected without spending resources
    const grainBeforeFail = sim.resources.grain;
    const rFailSameDay = actors.draftMilitiaPolicy({ count: 5 });
    assert.equal(rFailSameDay.ok, false);
    assert.equal(rFailSameDay.mode, 'cooldown');
    assert.equal(sim.resources.grain, grainBeforeFail, 'Failed cooldown draft must not deduct grain');

    // Threat militia ('鸣锣征发') also blocked by same 180-day cooldown
    const ps = sim.settlementById.get(sim.playerSettlementId);
    actors.pendingThreat = { settlement: ps, enemy: { id: 'e_th', name: '游骑', hp: 15 } };
    const stabBefore = sim.stability;
    const thRes = actors.resolveThreat('militia');
    assert.equal(thRes?.ok, false);
    assert.equal(sim.stability, stabBefore, 'Cooldown-blocked threat militia must not deduct stability');

    // Day 179 still blocked; save/load does NOT reset cooldown
    sim.totalDays = d0 + 179;
    assert.equal(sim.getSettlementDraftCooldown('player_main').remainingDays, 1);
    assert.equal(actors.draftMilitiaPolicy({ count: 5 }).ok, false);
    const saved = { sim: sim.exportState(), actors: actors.exportActorsState(), events: events.exportState(), warLedger: ledger.export() };
    const reloaded = loadFixture(JSON.stringify(saved), manifest.replaySeeds[0]);
    assert.equal(reloaded.sim.getSettlementDraftCooldown('player_main').remainingDays, 1, 'Reload preserves exact cooldown');

    // Day 180 allowed again!
    sim.totalDays = d0 + 180;
    assert.equal(sim.getSettlementDraftCooldown('player_main').onCooldown, false);
    const r180 = actors.draftMilitiaPolicy({ count: 5 });
    assert.equal(r180.ok, true, 'Day 180 draft must succeed');

    // Independent per-vassal 180-day cooldown
    const v1 = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== ps.id && s.tier <= 2);
    const v2 = sim.settlements.find((s) => s && !s.is_reserved_slot && s.id !== ps.id && s.id !== v1.id && s.tier <= 2);
    v1.owner = 'player'; v1.isVassal = true; v1.vassalLoyalty = 80;
    v2.owner = 'player'; v2.isVassal = true; v2.vassalLoyalty = 80;
    assert.equal(actors.levyVassalMilitia(v1.id).ok, true);
    assert.equal(actors.levyVassalMilitia(v1.id).ok, false, 'v1 on 180d cooldown');
    assert.equal(actors.levyVassalMilitia(v2.id).ok, true, 'v2 has independent cooldown');
    console.log('[PASS] 2. Unified 180-day per-settlement draft cooldown (player, threat militia, vassals & reload)');
  }

  // =========================================================================
  // 3. Legacy Jieyi migration, universal T5+ chariot rule & wartime non-siege patrol replenishment
  // =========================================================================
  {
    const game = loadFixture(ruiBytes, manifest.replaySeeds[0]);
    const { sim, actorsMgr: actors } = game;
    const specs = actors._getAllStandingPatrolSpecs();
    assert.equal(specs.some((s) => s.id === 'ai_jieyi_chariot'), false, 'Legacy hardcoded ai_jieyi_chariot spec removed');
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    const rui = sim.settlementById.get('town_rui');
    assert.equal(actors.isTownChariotEligible(jieyi), (jieyi.tier || 1) >= 5);
    assert.equal(actors.isTownChariotEligible(quwo), (quwo.tier || 1) >= 5);
    assert.equal(actors.isTownChariotEligible(rui), false, 'T4 town not chariot-eligible');

    // Wartime replenishment: hostile town still replenishes when NOT under siege, pauses during active siege, resumes after
    sim.diplomacy.jieyi = 'hostile';
    sim.ensureSettlementStock(jieyi).grain = 2000;
    actors.actors = actors.actors.filter((a) => a.id !== 'ai_jieyi_patrol');
    actors.townPatrolRecovery = { ai_jieyi_patrol: sim.totalDays };

    // Under siege => paused, recovery eligibility NOT dropped!
    actors.combats.push({ id: 'cb_fake_siege', targetSettlement: jieyi, player: { id: 'x', hp: 10 }, enemy: { id: 'y', hp: 10 }, playerUnits: [], enemyUnits: [] });
    actors._respawnTownPatrolsIfDue();
    assert.equal(actors.actors.some((a) => a.id === 'ai_jieyi_patrol'), false, 'Paused during active siege');
    assert.ok(actors.townPatrolRecovery.ai_jieyi_patrol > 0, 'Eligibility preserved during siege');

    // Siege lifted => hostile town replenishes cleanly!
    actors.combats = actors.combats.filter((c) => c.id !== 'cb_fake_siege');
    actors._respawnTownPatrolsIfDue();
    assert.equal(actors.actors.some((a) => a.id === 'ai_jieyi_patrol'), true, 'Replenishes after siege lifts even while hostile');
    console.log('[PASS] 3. Legacy Jieyi migration, universal T5+ chariot & non-siege wartime patrol replenishment');
  }

  // =========================================================================
  // 4. Quarterly grain under-deduction fix (0 old - 15 need + 100 prod = 85) & full-faction grain balance
  // =========================================================================
  {
    const game = loadFixture(hexiBytes, manifest.replaySeeds[0]);
    const { sim } = game;

    // 4a. Exact arithmetic check: old=0, need=15, prod=100 => closing=85, paidFromOld=0, paidFromNew=15, shortfall=0
    const b1 = [];
    const r1 = sim.settleGrainFIFOQuarter(b1, 15, 100);
    assert.equal(r1.paidFromOld, 0);
    assert.equal(r1.paidFromNew, 15);
    assert.equal(r1.closingStock, 85, '0 - 15 + 100 MUST equal 85 (not 100)');
    assert.equal(r1.shortfall, 0);

    // 4b. Partial old + insufficient prod: old=10, need=30, prod=12 => closing=0, shortfall=8
    const b2 = [{ amount: 10, ageSeasons: 0 }];
    const r2 = sim.settleGrainFIFOQuarter(b2, 30, 12);
    assert.equal(r2.paidFromOld, 10);
    assert.equal(r2.paidFromNew, 12);
    assert.equal(r2.closingStock, 0);
    assert.equal(r2.shortfall, 8);

    // 4c. Player 1-year self-production ratio (normal T1 & T3, not hitting arable cap) => calibrated near ~2 years (well below 5-6)
    const measureAnnualRatio = (hhCore, hhSerf, farmHh) => {
      sim.households.core = hhCore;
      sim.households.inlaw = 0;
      sim.households.external = 0;
      sim.households.serf = hhSerf;
      sim.labor.farm = farmHh;
      let yProd = 0;
      let yCons = 0;
      for (let s = 0; s < 4; s++) {
        sim.seasonIndex = s;
        const f = sim.forecastSeason();
        yProd += f.grossPublic;
        yCons += (f.civilianGrainNeed + f.militaryGrainNeed);
      }
      return { yProd: +yProd.toFixed(1), yCons: +yCons.toFixed(1), years: +(yProd / Math.max(1, yCons)).toFixed(2) };
    };
    const t1Stat = measureAnnualRatio(10, 5, 12);
    const t3Stat = measureAnnualRatio(80, 20, 82);
    assert.ok(t1Stat.years >= 1.2 && t1Stat.years <= 3.0, `T1 annual ratio expected ~1.5-2.5y, got ${t1Stat.years}y`);
    assert.ok(t3Stat.years >= 1.4 && t3Stat.years <= 3.2, `T3 annual ratio expected ~1.8-2.8y, got ${t3Stat.years}y`);

    // 4d. Run 1 full year (4 seasons) to confirm unified lastQuarterAudit populates on player + NPC town + NPC village
    for (let s = 0; s < 4; s++) sim.settleSeason();
    assert.ok(sim.granaryLedger?.lastQuarterAudit && Number.isFinite(sim.granaryLedger.lastQuarterAudit.closingStock));
    const townAudit = sim.settlementById.get('town_quwo')?.lastGrainAudit;
    const villAudit = sim.settlementById.get('v_ruijin')?.lastGrainAudit;
    assert.ok(townAudit && Number.isFinite(townAudit.paidFromNew), 'Urban NPC grain audit recorded');
    assert.ok(villAudit && Number.isFinite(villAudit.paidFromNew), 'Rural NPC grain audit recorded');
    console.log(`[PASS] 4. Grain FIFO fix (0-15+100=85) & calibration verified (T1=${t1Stat.years}y, T3=${t3Stat.years}y; audits OK)`);
  }

  console.log('\nALL DEV3 DRAFT, GARRISON & GRAIN BALANCE CHECKS PASSED!');
} finally {
  Math.random = realRandom;
  Date.now = realNow;
}
