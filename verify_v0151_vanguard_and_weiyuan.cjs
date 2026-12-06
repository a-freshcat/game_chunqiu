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
  const ps = sim.foundSettlement(4545, 'player');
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
  if (actors.pendingThreat) actors.pendingThreat = null;
  if ((actors.combats || []).length > 0) actors._tickCombatDay();
}

try {
  // =========================================================================
  // 1. Exact Repro: Jieyi (153 main inf/archers + 10 vanguard cav) -> Quwo
  // =========================================================================
  {
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    jieyi.households = 1280;
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.ensureSettlementStock(jieyi).wealth = 5000;

    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [quwo.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 153, minMen: 20, name: '解邑步弓主力' }),
    });
    assert.ok(war && war.status === 'active', 'Expedition must launch');
    const mainArmy = actors.actors.find((a) => a.id === war.armyId);
    const cavArmy = war.armyIds
      .map((id) => actors.actors.find((a) => a.id === id))
      .find((a) => a && ledger.isVanguardDetachment(a, war));
    assert.equal(mainArmy.hp, 153, 'Main force has 153 infantry/archers');
    assert.equal(cavArmy.hp, 10, 'Vanguard detachment has 10 cavalry');

    let vanguardLostDay = null;
    let formalSiegeStartedDay = null;
    let mainHpAtVanguardLoss = 0;
    let formalSiegeAtkHp = 0;
    let formalSiegeDefHp = 0;

    for (let d = 1; d <= 120; d++) {
      advanceDay(sim, actors);
      const activeCb = actors.combats.find((c) => c.historicalWarId === war.id);
      if (activeCb && !activeCb.isVanguardSkirmish && !formalSiegeStartedDay) {
        formalSiegeStartedDay = d;
        formalSiegeAtkHp = activeCb.player.hp;
        formalSiegeDefHp = activeCb.enemy.hp;
      }
      if (!vanguardLostDay && war.battles.some((b) => b.engagementKind === 'vanguard' && b.disposition === '先遣失利')) {
        vanguardLostDay = d;
        assert.equal(war.status, 'active', 'War MUST remain active after 10 vanguard cavalry lose');
        assert.equal(war.targets[0].state, 'pending', 'Quwo target MUST stay pending after vanguard loss');
        const liveMain = actors.actors.find((a) => a.id === mainArmy.id);
        assert.ok(liveMain && liveMain.hp >= 150 && (liveMain.path?.length || 0) > 0, '153 main infantry still marching on road');
        mainHpAtVanguardLoss = liveMain.hp;
      }
      if (war.status !== 'active') break;
    }

    assert.ok(vanguardLostDay !== null, '10 vanguard cavalry fought and lost first');
    assert.ok(formalSiegeStartedDay !== null && formalSiegeStartedDay > vanguardLostDay, '153 main force continued advancing and launched formal siege later');
    assert.ok(formalSiegeAtkHp >= 100, `Main force actually reached Quwo walls (atk=${formalSiegeAtkHp}, def=${formalSiegeDefHp})`);
    assert.equal(war.status, 'closed', 'Expedition ends cleanly AFTER main force formal siege is repelled');
    assert.equal(war.targets[0].state, 'repelled', 'Quwo marked repelled only after main force fails');
    assert.equal(war.battles.length, 2, 'Two distinct battles recorded: vanguard skirmish + formal siege');
    assert.equal(war.battles[0].disposition, '先遣失利');
    assert.equal(war.battles[1].disposition, '攻坚受挫');
    console.log(`[PASS] 1. 10-cav vanguard lost on D${vanguardLostDay} (main=${mainHpAtVanguardLoss} still en route); 153 main force launched formal siege on D${formalSiegeStartedDay} (atk=${formalSiegeAtkHp} vs def=${formalSiegeDefHp}) and settled cleanly`);
  }

  // =========================================================================
  // 2. Main Force Grain Exhaustion Aborts Expedition After Vanguard Loss
  // =========================================================================
  {
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    jieyi.households = 1280;
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.ensureSettlementStock(jieyi).wealth = 5000;

    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [quwo.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 153, minMen: 20, name: '解邑断粮测试军' }),
    });
    const mainArmy = actors.actors.find((a) => a.id === war.armyId);
    let starved = false;
    for (let d = 1; d <= 60; d++) {
      advanceDay(sim, actors);
      if (war.battles.some((b) => b.engagementKind === 'vanguard') && mainArmy.marchGrain > 0) {
        mainArmy.marchGrain = 0;
      }
      if (war.status !== 'active') {
        starved = war.talks.some((t) => String(t.reason).includes('余粮不足'));
        break;
      }
    }
    assert.equal(starved, true, 'Exhausted main-force marchGrain must cleanly terminate expedition');
    console.log('[PASS] 2. Main-force grain exhaustion cleanly terminates expedition without stalling');
  }

  // =========================================================================
  // 3. Main Force Arriving Mid-Skirmish Upgrades Vanguard Battle to Formal Siege
  // =========================================================================
  {
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const quwo = sim.settlementById.get('town_quwo');
    jieyi.households = 1280;
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.ensureSettlementStock(jieyi).wealth = 5000;

    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [quwo.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 153, minMen: 20, name: '解邑合流主力' }),
    });
    const mainArmy = actors.actors.find((a) => a.id === war.armyId);
    const cavArmy = war.armyIds
      .map((id) => actors.actors.find((a) => a.id === id))
      .find((a) => a && ledger.isVanguardDetachment(a, war));
    // Place cav at Quwo and main 1 tile away -> cav starts vanguard skirmish, main joins & upgrades!
    cavArmy.provId = quwo.anchor_id;
    cavArmy.path = [];
    const adjToQuwo = [...sim.bfsGraphDist([quwo.anchor_id], false, 1).keys()].find((id) => id !== quwo.anchor_id);
    mainArmy.provId = adjToQuwo;
    mainArmy.path = [quwo.anchor_id];
    cavArmy.hp = 40;
    cavArmy.maxHp = 40;

    ledger.stepHistorical();
    const cb = actors.combats.find((c) => c.historicalWarId === war.id);
    assert.ok(cb && cb.isVanguardSkirmish === true, 'Cav alone starts vanguard skirmish');
    mainArmy.provId = quwo.anchor_id;
    mainArmy.path = [];
    ledger.stepHistorical();
    assert.equal(cb.isVanguardSkirmish, false, 'Main force joining upgrades skirmish to formal siege');
    assert.ok(cb.playerUnits.some((u) => u.id === mainArmy.id), 'Main force joined combat units');
    console.log('[PASS] 3. Main force arriving mid-skirmish joins and upgrades combat to formal siege');
  }

  // =========================================================================
  // 4. Weiyuan Relief Audit: AI Infantry Attack & Player Attack Both Saved by Quwo
  // =========================================================================
  {
    // 4a. Jieyi pure infantry (140 men) -> v_weiyuan
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const weiyuan = sim.settlementById.get('v_weiyuan');
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.ensureSettlementStock(jieyi).wealth = 5000;
    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [weiyuan.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 140, minMen: 20, name: '解邑步弓伐魏原' }),
    });
    const cav = war.armyIds.map((id) => actors.actors.find((a) => a.id === id)).find((a) => a && ledger.isVanguardDetachment(a, war));
    if (cav) {
      actors._removeActor(cav.id);
      war.armyIds = war.armyIds.filter((id) => id !== cav.id);
    }

    let reliefJoined = false;
    let reliefMaxMorale = 0;
    for (let d = 1; d <= 60; d++) {
      advanceDay(sim, actors);
      const cb = actors.combats.find((c) => c.historicalWarId === war.id);
      if (cb && cb.enemyUnits.some((u) => String(u.name).includes('曲沃'))) {
        reliefJoined = true;
        reliefMaxMorale = Math.max(reliefMaxMorale, cb.enemy.maxMorale || 0);
      }
      if (war.status !== 'active') break;
    }
    const threat = sim.flags?.npcDefenseThreats?.['town_quwo::v_weiyuan'];
    assert.ok(threat && threat.acted, 'Quwo MUST detect marching historical_army and trigger defense relief');
    assert.equal(reliefJoined, true, 'Quwo relief force MUST join Weiyuan defense combat');
    assert.ok(reliefMaxMorale >= 80, `Relief regulars must retain full morale cap (>=80), got ${reliefMaxMorale}`);
    assert.equal(weiyuan.owner, 'quwo', 'Quwo relief successfully saves Weiyuan from 140-man infantry attack');
    console.log(`[PASS] 4a. Jieyi 140-inf -> Weiyuan: Quwo triggered (${threat.mode}, src=${threat.detectSource}), relief joined (maxMorale=${reliefMaxMorale}), Weiyuan saved (owner=quwo)`);
  }

  {
    // 4b. Player 120-man formal attack -> v_weiyuan
    const { sim, actors, ps } = createWorld(145065);
    const weiyuan = sim.settlementById.get('v_weiyuan');
    sim.households.core = 500;
    sim.reconcileHouseholdsAndLabor();
    sim.resources.grain = 5000;
    const atk = actors.mobilizeMilitia(ps.anchor_id, 120, false);
    actors.selectedActorId = atk.id;
    const res = actors.attackVillage(weiyuan.id, { mode: 'formal' });
    assert.equal(res.ok, true);

    let quwoPatrolCount = 0;
    for (let d = 1; d <= 65; d++) {
      advanceDay(sim, actors);
      const cb = actors.combats.find((c) => c.targetSettlement?.id === weiyuan.id);
      if (cb) {
        const cnt = cb.enemyUnits.filter((u) => String(u.name).includes('曲沃')).length;
        if (cnt > quwoPatrolCount) quwoPatrolCount = cnt;
      }
      if (weiyuan.owner !== 'quwo' || !actors.actors.includes(atk)) break;
    }
    assert.ok(quwoPatrolCount >= 2, `Quwo must dispatch >=2 patrols to cover 120-man threat, got ${quwoPatrolCount}`);
    assert.equal(weiyuan.owner, 'quwo', 'Quwo patrols save Weiyuan from 120-man player army');
    console.log(`[PASS] 4b. Player 120-man -> Weiyuan: Quwo dispatched ${quwoPatrolCount} chariot patrols, co-located into defense roster, Weiyuan saved (owner=quwo)`);
  }

  {
    // 4c. Jieyi mixed (10 cav + 140 inf) -> v_weiyuan: verify defense trigger fires (no trigger leak!)
    const { sim, actors, ledger } = createWorld(145065);
    const jieyi = sim.settlementById.get('cap_jieyi');
    const weiyuan = sim.settlementById.get('v_weiyuan');
    sim.ensureSettlementStock(jieyi).grain = 5000;
    sim.ensureSettlementStock(jieyi).wealth = 5000;
    const war = ledger.declareExpansionWar({
      attacker: 'jieyi',
      originId: jieyi.id,
      objectiveIds: [weiyuan.id],
      summonAllies: false,
      dispatch: (w, o) => actors.dispatchHistoricalArmy(w, o, { maxMen: 140, minMen: 20, name: '解邑混编伐魏原' }),
    });
    for (let d = 1; d <= 45; d++) {
      advanceDay(sim, actors);
      if (war.status !== 'active') break;
    }
    const threat = sim.flags?.npcDefenseThreats?.['town_quwo::v_weiyuan'];
    assert.ok(threat && threat.acted === true, 'Even in mixed cav+inf raid on Weiyuan, Quwo defense trigger MUST fire (acted=true)');
    console.log(`[PASS] 4c. Jieyi mixed (10 cav + 140 inf) -> Weiyuan: Quwo trigger fired (acted=${threat.acted}, mode=${threat.mode}, atkEta=${threat.attackerEta}d) — fast cav racing ahead of distant patrols is pure travel-time math, zero trigger leak`);
  }

  console.log('\nALL V0.1.5.1 VANGUARD EXPEDITION & WEIYUAN RELIEF CHECKS PASSED!');
} catch (err) {
  console.error(err);
  process.exit(1);
}
