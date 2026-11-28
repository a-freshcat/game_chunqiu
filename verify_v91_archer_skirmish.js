'use strict';
const assert = require('node:assert/strict');
const { runCases } = require('./regression/cases');
const { loadGameScripts } = require('./regression/headless');
global.window = global;
loadGameScripts(['data/balance_config_v5.js', 'data/provinces_v5_meta.js', 'js/sim_engine.js', 'js/actors_combat.js']);
let seed = 722;
Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
const keys = { militia: 'unit_militia_wood', bronze: 'unit_inf_bronze', archers: 'unit_archer', riders: 'unit_nomad', bandits: 'unit_militia_wood' };
const clone = value => JSON.parse(JSON.stringify(value));
function world() {
  seed = 722;
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  assert.ok(sim.foundSettlement(sim.findBestFoundingCandidate(), 'player'));
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  return { sim, actors, main: sim.settlementById.get(sim.playerSettlementId) };
}
function makeArmy(w, side, composition, tile) {
  return Object.entries(composition).map(([name, hp], i) => {
    const unitKey = keys[name];
    const band = name === 'bandits';
    const morale = band ? 40 : w.sim.keyIndex[unitKey]['基础士气'];
    const actor = {
      id: side + i, name, unitKey, role: band ? 'roaming_bandit' : side === 'player' ? 'player_army' : 'hostile',
      faction: side, hp, maxHp: hp, morale, maxMorale: morale, provId: tile.id, path: [],
      sourceSettlementId: side === 'player' ? w.main.id : null,
    };
    if (band) actor.carryingLoot = { grain: 0, wealth: 0 };
    w.actors.actors.push(actor);
    return actor;
  });
}
function start(w, p, e, terrain) {
  const tile = [...w.sim.provById.values()].find((item) => item.passable && item.combat_terrain_key === terrain);
  const player = makeArmy(w, 'player', p, tile);
  const enemy = makeArmy(w, 'enemy', e, tile);
  assert.ok(w.actors._startCombat(player[0], enemy[0]));
  const combat = w.actors.combats[0];
  for (const a of player.slice(1)) assert.ok(w.actors._joinExistingCombat(combat, a, true));
  for (const a of enemy.slice(1)) assert.ok(w.actors._joinExistingCombat(combat, a, false));
  return { player, enemy, combat };
}
function advance(w) {
  w.sim.totalDays++;
  w.actors._tickCombatDay();
}

function restore(saved) {
  const w=world();
  assert.ok(w.sim.importState(saved.sim));
  assert.ok(w.actors.importActorsState(saved.actors));
  return w;
}

function testFixedScenarios() {
  const { actors: math, sim } = world();
  const pool = (hp, defense, remainder = 0) => ({ hp, defense, remainder });
  const hit = (f, b, H1, H2 = 0) => math.resolveFormationDamage(f, b, H1, H2);
  const losses = ({ lossF, lossB, remF, remB }) => [lossF, lossB, remF, remB];
  assert.deepEqual(losses(hit(pool(5,9), pool(5,3), 9)), [5,3,0,0]);
  assert.deepEqual(losses(hit(pool(5,9,2/3), pool(5,3), 9)), [5,5,0,0]);
  assert.deepEqual(losses(hit(pool(5,9), pool(5,3), 7.5)), [5,0,0,0]);
  assert.deepEqual(losses(hit(pool(5,9,2/3), pool(0,3), 0.4999999999999999)), [1,0,0,0]);
  assert.deepEqual(losses(hit(pool(0,9), pool(5,3), 1)), [0,2,0,0]);
  const guarded = hit(pool(10,6), pool(10,3), 99*6, 7);
  assert.equal(guarded.S1, 1);
  assert.equal(guarded.S2, 0.5);
  assert.equal(guarded.rawFront, 99*6 + 3.5);
  const fresh = world();
  const swarm = start(fresh, { militia: 99, riders: 1 }, { militia: 10, archers: 10 }, 'terr_plains');
  const outgoing = fresh.actors._formationAttack(fresh.actors._formationStats(swarm.combat, 'player'), { '轻步兵战力倍率': 1, '游猎骑步倍率': 1 }, 100);
  assert.equal(outgoing.normal, 594);
  assert.equal(outgoing.flank, 7);
  assert.equal(sim.keyIndex.unit_archer.combatRole, 'backline');
  assert.equal(sim.keyIndex.unit_archer.breachRatio, 1);
  assert.equal(hit(pool(10,6), pool(10,3), 6).rawBack, 0);
  assert.equal(hit(pool(0,6), pool(5,3), 1, 1).lossB, 4);
  assert.equal(hit(pool(5,6), pool(0,3), 1, 1).lossF, 2);
  assert.equal(hit(pool(5,9),pool(0,3),1).remF,2/3);
  console.log('[PASS] separate normal/flank cohorts, frozen cover, exact overflow, EPS and empty formations');

  {
    const w = world();
    const { sim, main, actors } = w;
    Object.assign(sim.resources,{wood:100,wealth:100});
    assert.equal(actors.recruitArchers(main.id,2).ok,false);
    main.tier = 3;
    const recruited = actors.recruitArchers(main.id,2);
    assert.ok(recruited.ok);
    assert.equal(recruited.army.unitKey,'unit_archer');
    assert.equal(sim.resources.wood,94);
    assert.equal(sim.resources.wealth,96);
    assert.equal(actors.mobilizeMilitia(main.anchor_id,2).unitKey,'unit_militia_wood');
    assert.equal(actors.actors.filter((a)=>a.unitKey==='unit_archer').length,1);
    assert.ok(sim._getArcherUpkeep()>0);
  }
  {
    const w=world();
    Object.assign(w.sim.households,{core:60,inlaw:0,external:0,serf:0});
    w.sim.reconcileHouseholdsAndLabor();
    const { combat } = start(w,{bronze:10,archers:5},{riders:10},'terr_plains');
    combat.frontDamageRemainder=2/3;
    combat.backDamageRemainder=0.25;
    combat.enemy.frontDamageRemainder=0.125;
    assert.equal(combat.roamingBanditDamageRemainder,2/3);
    const saved=clone({sim:w.sim.exportState(),actors:w.actors.exportActorsState()});
    saved.actors.combatState.roamingBanditDamageRemainder=0.9;
    const resumed=restore(saved);
    const c=resumed.actors.combats[0];
    assert.equal(c.frontDamageRemainder,2/3);
    assert.equal(c.backDamageRemainder,0.25);
    assert.equal(c.enemy.frontDamageRemainder,0.125);
    const originalSeed=seed;
    advance(w);
    seed=originalSeed;
    advance(resumed);
    assert.deepEqual(resumed.actors.exportActorsState().combatState,w.actors.exportActorsState().combatState);
    delete saved.actors.combatState.frontDamageRemainder;
    saved.actors.combatState.roamingBanditDamageRemainder=2/3;
    const legacy=restore(saved).actors.combats[0];
    assert.equal(legacy.frontDamageRemainder,2/3);
    assert.equal(legacy.roamingBanditDamageRemainder,2/3);
    assert.equal(legacy.enemy.backDamageRemainder,0);
  }
  console.log('[PASS] T3 recruit, costs, distinct levies, mid-battle replay and legacy remainder precedence');
}

function testBattleMatrix() {
  const scenarios = [
    ['25 乡勇 / 30 游匪',{militia:25},{bandits:30}],
    ['20 乡勇 / 30 游匪',{militia:20},{bandits:30}],
    ['20 乡勇 + 10 弓箭手 / 40 游匪',{militia:20,archers:10},{bandits:40}],
    ['10 乡勇 + 10 弓箭手 / 30 游匪',{militia:10,archers:10},{bandits:30}],
    ['20 乡勇 / 20 春秋游骑',{militia:20},{riders:20}],
    ['10 青铜步兵 / 10 春秋游骑',{bronze:10},{riders:10}],
    ['10 乡勇 + 10 弓箭手 / 20 春秋游骑',{militia:10,archers:10},{riders:20}],
  ];
  const stats=[];
  const seeds=Array.from({length:32},(_,i)=> Math.imul(i+1,1234567891)>>>0);
  for (const [scenario, p, e] of scenarios) {
    const attackValues = p.archers ? [10,11] : [10];
    for (const attack of attackValues) for (const terrain of ['terr_plains','terr_hills_forest']) {
      const w=world();
      const {sim, actors, main}=w;
      sim.keyIndex={...sim.keyIndex,unit_archer:{...sim.keyIndex.unit_archer,'单人攻击':attack}};
      let won=0,tied=0,front=0,back=0,exposed=0;
      const rounds=[];
      for (const startingSeed of seeds) {
        seed=startingSeed;
        actors.actors=[];actors.combats=[];sim.casualtyFifths=0;main.casualtyFifths=0;sim.totalDays=100;sim.stability=60;
        Object.assign(sim.households,{core:80,inlaw:0,external:0,serf:0});sim.reconcileHouseholdsAndLabor();
        const {player,enemy,combat}=start(w,p,e,terrain);
        let leaked=false;
        for (let turn=0;turn<64 && actors.combats.length;turn++) {
          const cover=actors.getFormationCoverage(combat,'player');
          leaked ||= Boolean(cover.back && (e.riders ? cover.flank : cover.normal)<1);
          advance(w);
        }
        assert.equal(actors.combats.length,0);
        const allied=player.filter(a=>actors.actors.includes(a));
        const survivingFront=allied.reduce((sum,a)=>sum+(a.unitKey==='unit_archer'?0:a.hp),0);
        const survivingBack=allied.reduce((sum,a)=>sum+(a.unitKey==='unit_archer'?a.hp:0),0);
        const wonThis=allied.length>0 && !enemy.some(a=>actors.actors.includes(a));
        const tiedThis=allied.length===0 && !enemy.some(a=>actors.actors.includes(a));
        won+=Number(wonThis);tied+=Number(tiedThis);front+=survivingFront;back+=survivingBack;exposed+=Number(leaked);
        rounds.push([startingSeed, wonThis?'win':tiedThis?'tie':'lose',survivingFront,survivingBack,leaked]);
      }
      const result={scenario,attack,terrain,wins:won,ties:tied,avgFront:front/32,avgBack:back/32,exposed,rounds};
      if (attack===10) {
        if (scenario.startsWith('25 ')||scenario.startsWith('20 乡勇 +')||scenario.startsWith('10 青铜')) assert.equal(won,32,scenario);
        if (scenario==='20 乡勇 / 30 游匪') assert.equal(won,0);
        if (scenario.startsWith('20 乡勇 +')) assert.ok(result.avgBack>=9);
        if (scenario==='10 乡勇 + 10 弓箭手 / 30 游匪') {
          assert.ok(won>=28);
          assert.ok(exposed>=28);
          assert.ok(result.avgBack>1&&result.avgBack<6);
        }
        if (scenario==='20 乡勇 / 20 春秋游骑') assert.ok(won>=16);
        if (scenario.endsWith('/ 20 春秋游骑')&&p.archers) {
          assert.equal(exposed,32);
          assert.ok(result.avgBack<=5);
        }
      }
      stats.push(result);
    }
  }
  console.log('| 对阵 | 弓攻 | 地形 | 胜 / 平（32 局） | 平均前排 | 平均后排 | 漏防局数 |');
  console.log('|---|---:|---|---:|---:|---:|---:|');
  for(const x of stats) console.log('| '+[x.scenario,x.attack,x.terrain,x.wins+'/'+x.ties,x.avgFront.toFixed(2),x.avgBack.toFixed(2),x.exposed].join(' | ')+' |');
  if(process.argv.includes('--json')) console.log('V91_SEEDS '+JSON.stringify({seeds,stats}));
}

runCases({ fixed: testFixedScenarios, matrix: testBattleMatrix },
  process.argv.slice(2).filter((arg) => arg !== '--json'));
