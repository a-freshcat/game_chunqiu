'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const testRoot = process.env.HEDONG_TEST_ROOT || __dirname;
const {loadHeadlessHud, loadGameScripts} = require(path.join(testRoot, 'regression/headless.js'));
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function fixture() {
  let seed = 145065;
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const {sim, actorsMgr: actors} = HedongHUD.createGameController('farm', 'normal', 'spectator');
  sim.totalDays = 1900;
  const village = sim.settlementById.get('v_weiyuan');
  const quwo = sim.getPolityCapital('quwo');
  const yi = sim.getPolityCapital('jin_yi');
  const camp = sim.nomadCamps.find(c => c.id === 'camp_605');
  actors.actors = [];
  for (const s of sim.settlements) {
    const stock = sim.ensureSettlementStock(s);
    if (stock) stock.grain = 0;
  }
  const makePatrol = (town, tile, hp) => {
    const p = {id: 'check_' + town.id, name: town.name + '检查巡军', role: 'patrol', sourceSettlementId: town.id,
      faction: town.owner, provId: tile, hp, maxHp: hp, morale: 80, maxMorale: 80, path: [], stepProgress: 0};
    actors.actors.push(p);
    return p;
  };
  const makeExpedition = (site, tile, hp) => {
    const id = 'check_court';
    const rider = {id: 'check_rider', name: '测试王庭军', faction: 'di_tribes', role: 'nomad_raider',
      sourceCampId: camp.id, unitKey: 'unit_nomad', provId: tile, hp, maxHp: hp, morale: 85, maxMorale: 85,
      path: [...(actors._npcResponseRoute(tile, site.anchor_id) || [])], stepProgress: 0,
      nomadState: 'expedition', nomadExpeditionId: id, targetSettlementId: site.id};
    actors.actors.push(rider);
    const expedition = {id, courtCall: true, phase: 'march', campId: camp.id,
      goal: {kind: 'settlement', id: site.id, uid: site.entityUid, provId: site.anchor_id}};
    const war = sim.warLedger.openNomadExpedition(expedition, camp, {site, provId: site.anchor_id});
    expedition.warId = war.id;
    sim.nomadExpeditions.push(expedition);
    return {rider, expedition};
  };
  const near = [...sim.bfsGraphDist([village.anchor_id], false, 1)]
    .find(([id, dist]) => dist === 1 && actors._npcResponseRoute(id, village.anchor_id)?.length === 1)[0];
  return {sim, actors, village, quwo, yi, camp, near, makePatrol, makeExpedition};
}

{
  const {actors, village, quwo, near, makePatrol, makeExpedition} = fixture();
  const p = makePatrol(quwo, near, 250);
  const {rider, expedition} = makeExpedition(village, village.anchor_id, 590);
  assert.ok(actors._beginVillageSiege(rider, village, null, {warId: expedition.warId, defender: village.owner}));
  const combat = actors.getCombatAtProv(village.anchor_id);
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider], combat);
  assert.equal(p.nomadResponse.dest, village.anchor_id, 'direct village gets a patrol on the first battle day');
  assert.equal(p.path.length, 1);
  p.provId = village.anchor_id;
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider], combat);
  assert.ok(combat.enemyUnits.some(u => u.id === p.id), 'patrol joins the actual village battle');
}

{
  const {actors, village, quwo, near, makePatrol, makeExpedition} = fixture();
  const p = makePatrol(quwo, near, 120);
  const {rider, expedition} = makeExpedition(village, village.anchor_id, 590);
  assert.ok(actors._beginVillageSiege(rider, village, null, {warId: expedition.warId, defender: village.owner}));
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider], actors.getCombatAtProv(village.anchor_id));
  assert.equal(p.nomadResponse, undefined, 'a patrol does not charge into a force at least three times stronger');
}

{
  const {sim, actors, village, quwo, yi, near, makePatrol, makeExpedition} = fixture();
  const p = makePatrol(yi, near, 250);
  const {rider, expedition} = makeExpedition(village, village.anchor_id, 590);
  assert.ok(!sim.arePolitiesAllied('quwo', 'jin_yi'));
  assert.ok(!actors._npcNomadDefenseArea(yi).has(village.anchor_id));
  const area = actors._npcNomadDefenseArea(yi);
  assert.ok(!area.has(village.anchor_id));
  const homePatrol = makePatrol(quwo, near, 250);
  assert.ok(actors._beginVillageSiege(rider, village, null, {warId: expedition.warId, defender: village.owner}));
  const combat = actors.getCombatAtProv(village.anchor_id);
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider], combat);
  assert.equal(homePatrol.nomadResponse.dest, village.anchor_id);
  assert.equal(p.nomadResponse, undefined, 'unallied neighbor ignores an attack outside its area');
  // Model the same approach through an overlap created by a newly protected settlement.
  const protectedSite = sim.settlements.find(s => s.owner === 'neutral' && !s.is_reserved_slot && s.tier < 4);
  assert.ok(protectedSite);
  protectedSite.protectorId = yi.id;
  protectedSite.tiles = [...protectedSite.tiles, village.anchor_id];
  assert.ok(actors._npcNomadDefenseArea(yi).has(village.anchor_id), 'protected ground extends Yi defense area');
  sim.totalDays++;
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider], combat);
  assert.equal(p.nomadResponse.dest, village.anchor_id, 'unallied neighbor responds inside its overlapping defense area');
  p.provId = village.anchor_id;
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider], combat);
  assert.ok(combat.enemyUnits.some(u => u.id === p.id), 'overlap defender joins the same defense');
}

{
  const {sim, actors, village, yi, near, makePatrol, makeExpedition} = fixture();
  sim.formPolityAlliance('quwo', 'jin_yi');
  const p = makePatrol(yi, near, 250);
  const {rider, expedition} = makeExpedition(village, near, 300);
  assert.ok(!actors._npcNomadDefenseArea(yi).has(village.anchor_id));
  const spotter = {id: 'yi_scout_test', role: 'town_scout', faction: yi.owner, sourceSettlementId: yi.id,
    provId: near, hp: 2};
  actors.actors.push(spotter);
  const realSight = actors._detectNpcDefenseThreat.bind(actors);
  let routeVisible = false;
  actors._detectNpcDefenseThreat = (a, site, town, ...rest) => town !== yi ? realSight(a, site, town, ...rest)
    : {detected: true, source: 'scout', visibleTiles: new Map([[near, 0], ...(routeVisible ? [[village.anchor_id, 1]] : [])])};
  const events = [];
  const realPush = sim.pushEvent.bind(sim);
  sim.pushEvent = (message, ...rest) => { events.push(message); return realPush(message, ...rest); };
  // Sight of the unit alone cannot confirm a destination that remains outside all visible route tiles.
  const destination = rider.path;
  rider.path = [];
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider]);
  assert.ok(events.some(message => message.includes('盟友通报')));
  assert.equal(expedition.npcConfirmedDefenseUid, undefined);
  assert.equal(p.nomadResponse, undefined);
  sim.totalDays++;
  routeVisible = true;
  rider.path = destination;
  actors._stepNpcNomadDefense(expedition, {site: village}, [rider]);
  assert.equal(expedition.npcConfirmedDefenseUid, village.entityUid);
  assert.equal(p.nomadResponse.dest, village.anchor_id, 'shared target warning dispatches formal ally outside its own area');
  assert.ok(events.some(message => message.includes('共享军情')));
}

{
  const {sim, actors, village, yi, camp, makePatrol, makeExpedition} = fixture();
  const tile = [...actors._npcNomadDefenseArea(yi)].find(([id, d]) =>
    d === 2 && !sim.settlements.some(s => s.anchor_id === id) && !sim.nomadCamps.some(c => c.anchor_id === id))[0];
  const p = makePatrol(yi, tile, 250);
  const {rider, expedition} = makeExpedition(village, tile, 750);
  rider.path = [];
  actors._stepNomadTransitIntercept(expedition, camp, village, [rider]);
  assert.equal(p.nomadTransitOrder, undefined, 'exactly triple is too strong for a short interception');
  rider.hp = 590;
  sim.totalDays++;
  actors._stepNomadTransitIntercept(expedition, camp, village, [rider]);
  assert.equal(p.nomadTransitOrder.dest, tile, 'patrol engages a stronger force within the limit');
}

{
  const {sim, actors, village, quwo, yi, makePatrol, makeExpedition} = fixture();
  const tile = [...actors._npcNomadDefenseArea(quwo)].find(([id, d]) =>
    d === 2 && !actors._npcNomadDefenseArea(yi).has(id) && !sim.settlements.some(s => s.anchor_id === id)
    && !sim.nomadCamps.some(c => c.anchor_id === id))[0];
  const {rider} = makeExpedition(village, tile, 400);
  const q = makePatrol(quwo, tile, 250);
  assert.ok(actors._tryNpcNomadFieldContact(q, true));
  const combat = actors.getCombatAtProv(tile);
  const y = makePatrol(yi, tile, 150);
  assert.equal(actors._tryNpcNomadFieldContact(y, true), false, 'no field join past unaffiliated borders');
  yi.tiles = [...yi.tiles, tile];
  assert.ok(actors._tryNpcNomadFieldContact(y, true), 'overlapping territorial patrols join the same field battle');
  assert.ok(combat.enemyUnits.some(u => u.id === y.id));
  assert.ok(combat.playerUnits.some(u => u.id === rider.id));
}

console.log('PASS same-day relief, threefold limit, overlapping and unrelated areas, shared warning, and joint field combat');
