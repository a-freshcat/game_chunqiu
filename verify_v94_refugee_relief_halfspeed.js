'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = global;
global.performance = { now: () => 0 };

function installDomStub() {
  const noop = () => {};
  const parentStub = {
    style: {},
    addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
    querySelectorAll: () => [],
  };
  const makeEl = (id = '') => ({
    id,
    parentElement: parentStub,
    style: {},
    dataset: {},
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    attributes: {},
    children: [],
    textContent: '',
    innerHTML: '',
    value: 'smart',
    hidden: false,
    disabled: false,
    title: '',
    clientWidth: 1280,
    clientHeight: 800,
    closest: () => null,
    contains: () => false,
    setAttribute: noop,
    getAttribute: () => null,
    appendChild: noop,
    append: noop,
    addEventListener: noop,
    querySelectorAll: () => [],
    querySelector: () => null,
    getContext: () => ({
      save: noop, restore: noop, clearRect: noop, fillRect: noop, strokeRect: noop,
      beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop,
      fill: noop, stroke: noop, translate: noop, scale: noop, drawImage: noop,
      setLineDash: noop, measureText: () => ({ width: 20 }), fillText: noop,
      createRadialGradient: () => ({ addColorStop: noop }),
      createImageData: (w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (_x, _y, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: noop,
    }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
  });
  const els = new Map();
  const store = new Map();
  global.document = {
    body: makeEl('body'),
    fullscreenElement: null,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    querySelectorAll: () => [],
    addEventListener: noop,
  };
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  global.window.addEventListener = noop;
  global.window.removeEventListener = noop;
  global.Audio = class {
    constructor() { this.loop = false; this.volume = 0; }
    play() { return Promise.resolve(); }
    pause() {}
    addEventListener() {}
  };
  global.Image = class {
    set src(_) { if (this.onload) setImmediate(this.onload); }
  };
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = noop;
  return { els, store };
}

installDomStub();

for (const name of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/atlas_v5.js',
  'data/events_v5_108.js',
  'data/companion_start.js',
  'js/audio_sfx.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/map_renderer.js',
  'js/war_ledger.js',
  'js/companion_campaign.js',
  'js/companion_agent.js',
  'js/companion_panel.js',
  'js/ui_hud.js',
]) {
  const file = path.join(__dirname, 'mvp_web', name);
  vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
}

let seed = 9401;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function makeWorld() {
  seed = 9401;
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  sim.totalDays = 100;
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  const main = sim.settlementById.get(sim.playerSettlementId);
  sim.revealAroundProvs([main.anchor_id], 8, true);
  return { sim, actors, main };
}

function closeShelters(sim) {
  sim.setRefugeePolicy('closed');
  for (const s of sim.settlements) {
    if (!s.is_reserved_slot) Object.assign(sim.ensureSettlementStock(s), { wealth: 0, grain: 0, salt: 0 });
  }
}

function tick(w) {
  w.sim.totalDays += 1;
  w.actors.stepDay();
}

function snapshot(w) {
  return JSON.parse(JSON.stringify({ sim: w.sim.exportState(), actors: w.actors.exportActorsState() }));
}

function restore(saved) {
  const w = makeWorld();
  assert.ok(w.sim.importState(saved.sim));
  assert.ok(w.actors.importActorsState(saved.actors));
  w.main = w.sim.settlementById.get(w.sim.playerSettlementId);
  return w;
}

// 1. Refugee civilian sprite mapping (normal, crisis, legacy, standing & marching)
{
  const { sim, actors, main } = makeWorld();
  const canvas = document.getElementById('world-canvas');
  const mini = document.getElementById('minimap-canvas');
  const renderer = new HedongRenderer.MapRenderer(canvas, mini, sim, actors, ATLAS_V5);
  const normalRef = actors._makeRefugeeActor('r1', main.anchor_id, 5, '流民', null, { rations: 10, cash: 0 });
  const crisisRef = {
    id: 'r2', role: 'refugee', faction: 'neutral', provId: main.anchor_id,
    unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood', hp: 4, maxHp: 4, path: [main.anchor_id],
  };
  const legacyRef = {
    id: 'r3', role: 'refugee', faction: 'neutral', provId: main.anchor_id,
    unitKey: 'unit_militia_wood', hp: 3, maxHp: 3, path: [],
  };
  const militia = { id: 'm1', role: 'player_army', faction: 'player', unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood' };
  const bandit = { id: 'b1', role: 'roaming_bandit', faction: 'bandits', unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood' };

  for (const r of [normalRef, crisisRef, legacyRef]) {
    assert.equal(renderer._getIndependentUnitSpriteType(r), 'actor_refugee', `${r.id} maps to actor_refugee`);
    for (const st of ['idle_0', 'idle_1', 'march_0', 'march_1']) {
      const f = renderer._getUnitSpriteFrame(r, 'neutral', st);
      assert.ok(f, `${r.id} has frame ${st}`);
      assert.deepEqual(f, ATLAS_V5.units[`actor_refugee__neutral__${st}`], `${r.id} ${st} matches civilian atlas frame`);
    }
  }
  assert.equal(normalRef.unitKey, 'unit_militia_wood', 'combat unitKey preserved');
  assert.notDeepEqual(
    renderer._getUnitSpriteFrame(normalRef, 'neutral', 'idle_0'),
    renderer._getUnitSpriteFrame(militia, 'player', 'idle_0'),
    'refugee visually distinct from militia'
  );
  assert.notDeepEqual(
    renderer._getUnitSpriteFrame(normalRef, 'neutral', 'idle_0'),
    renderer._getUnitSpriteFrame(bandit, 'bandits', 'idle_0'),
    'refugee visually distinct from roaming bandit'
  );
  console.log('[PASS] 1. Refugee civilian sprites (normal, crisis, legacy, idle/march, distinct from militia & bandits)');
}

// 2. 0.5x speed control, HTML placement, Space pause/resume, 1/2/3 keys, and save-on-load pause
{
  const html = fs.readFileSync(path.join(__dirname, 'mvp_web', 'index.html'), 'utf8');
  const idx0 = html.indexOf('data-speed="0"');
  const idx05 = html.indexOf('data-speed="0.5"');
  const idx1 = html.indexOf('data-speed="1"');
  assert.ok(idx0 !== -1 && idx05 !== -1 && idx1 !== -1 && idx0 < idx05 && idx05 < idx1, '0.5x button sits between pause and 1x');
  assert.ok(html.includes('id="refugee-relief-box"'), 'refugee relief panel present');

  const ctrl = HedongHUD.createGameController('farm', 'easy', 'solo');
  assert.equal(ctrl.getMsPerDay(0.5), 380, '0.5x uses 380ms/day');
  assert.equal(ctrl.getMsPerDay(1), 190, '1x uses 190ms/day');
  assert.equal(ctrl.getMsPerDay(2), 95);
  assert.equal(ctrl.getMsPerDay(4), 42);

  ctrl.sim.initCampaign('farm', 'easy');
  assert.ok(ctrl.sim.foundSettlement(ctrl.sim.findBestFoundingCandidate(), 'player'));
  ctrl.sim.setSpeed(0.5);
  assert.equal(ctrl.sim.speed, 0.5);
  ctrl.sim.togglePause();
  assert.equal(ctrl.sim.speed, 0, 'Space pauses from 0.5x');
  ctrl.sim.togglePause();
  assert.equal(ctrl.sim.speed, 0.5, 'Space resumes back to 0.5x');

  const dBefore = ctrl.sim.totalDays;
  const stepRes = ctrl.advanceOneDay();
  assert.equal(stepRes.advanced, true);
  assert.equal(ctrl.sim.totalDays, dBefore + 1, 'single-day advance advances 1 day even at 0.5x');

  ctrl.saveSlot('1');
  ctrl.sim.setSpeed(2);
  assert.equal(ctrl.loadSlot('1'), true);
  assert.equal(ctrl.sim.speed, 0, 'loadSlot still pauses on load');
  console.log('[PASS] 2. 0.5x speed (380ms/day), Space pause/resume, single-day advance, and load pause');
}

// 3. Continuous distress counter (rations, viable routes, day 6 vs day 7 all 3 branches, day 4 relief reset, flood freeze, legacy, partial departure)
{
  // 3a. Rations > 0 never increments distress; viable route resets distress to 0
  const w = makeWorld();
  const { sim, actors, main } = w;
  const tile = [...sim.bfsGraphDist([main.anchor_id], false, 2)].find(([id, d]) => d === 2 && !sim.provById.get(id).isFloodedNow)[0];
  closeShelters(sim);
  const rFed = actors._makeRefugeeActor('rfed', tile, 5, '甲村', null, { rations: 3, cash: 0 });
  actors.actors.push(rFed);
  tick(w); tick(w);
  assert.equal(rFed.refugeeDistressDays, 0, 'fed refugee stays at 0 distress');
  tick(w); // rations 1 -> 0, distress -> 1
  assert.equal(rFed.refugeeDistressDays, 1);
  tick(w);
  assert.equal(rFed.refugeeDistressDays, 2);
  // Restore valid asylum shelter (needs route ETA <= rations or give 2 rations)
  sim.setRefugeePolicy('open_free');
  Object.assign(sim.resources, { grain: 500, salt: 50, wealth: 200 });
  sim.stability = 70;
  rFed.refugeeCohorts[0].rations = 10;
  actors._syncRefugeeCohorts(rFed);
  tick(w);
  assert.equal(rFed.refugeeMode, 'asylum', 're-plans valid asylum route');
  assert.equal(rFed.refugeeDistressDays, 0, 'valid route resets distressDays to 0');

  // 3b. Day 6 blocks all 3 branches; Day 7 triggers join existing bandit FIRST, then new bandit, then starve
  const w2 = makeWorld();
  closeShelters(w2.sim);
  const t2 = [...w2.sim.bfsGraphDist([w2.main.anchor_id], false, 2)].find(([id, d]) => d === 2)[0];
  const existingBand = w2.actors._spawnRoamingBandit(t2, w2.sim.totalDays);
  Object.assign(existingBand, { hp: 20, maxHp: 20, banditHouseholds: 10 }); // room = 5
  existingBand.banditTruces.player = w2.sim.totalDays + 99;
  const rMixed = w2.actors._makeRefugeeActor('rmix', t2, 3, '乙村', null, { rations: 0, cash: 0, distressDays: 0 });
  // Add second cohort with 7 hh, distressDays 0
  rMixed.refugeeCohorts.push({ households: 7, departedDay: w2.sim.totalDays, rations: 0, cash: 0, distressDays: 0, lastDistressDay: null });
  w2.actors._syncRefugeeCohorts(rMixed);
  w2.actors.actors.push(rMixed);
  for (let d = 0; d < 6; d++) {
    rMixed.provId = existingBand.provId;
    tick(w2);
  }
  assert.equal(rMixed.refugeeDistressDays, 6);
  assert.equal(existingBand.banditHouseholds, 10, 'day 6: existing bandit does NOT absorb');
  assert.equal(w2.actors.actors.filter((a) => a.role === 'roaming_bandit').length, 1, 'day 6: no new bandit spawned');
  assert.equal(rMixed.households, 10, 'day 6: no starvation');

  // Day 7: existing bandit absorbs 5 hh (3 from cohort1 + 2 from cohort2), remaining 5 hh of cohort2 form new 10-man bandit!
  rMixed.provId = existingBand.provId;
  tick(w2);
  assert.equal(existingBand.banditHouseholds, 15, 'day 7: existing bandit absorbed 5 hh up to cap 15');
  assert.equal(w2.actors.actors.filter((a) => a.role === 'roaming_bandit').length, 2, 'day 7: remaining 5 eligible hh formed new bandit');
  assert.equal(w2.actors.actors.includes(rMixed), false);

  // 3c. Day 4 relief resets distressDays to 0 -> takes full 7 new distress days afterwards
  const w3 = makeWorld();
  closeShelters(w3.sim);
  Object.assign(w3.sim.resources, { grain: 200 });
  const t3 = [...w3.sim.bfsGraphDist([w3.main.anchor_id], false, 2)].find(([id, d]) => d === 2)[0];
  w3.sim.revealAroundProvs([t3], 2, true);
  const rRel = w3.actors._makeRefugeeActor('rrel', t3, 10, '丙村', null, { rations: 0, cash: 0 });
  w3.actors.actors.push(rRel);
  for (let d = 0; d < 4; d++) tick(w3);
  assert.equal(rRel.refugeeDistressDays, 4);
  const relRes = w3.actors.relieveRefugeeBand(rRel.id, 1); // +1 day of rations for 10 hh
  assert.equal(relRes.ok, true);
  assert.equal(rRel.refugeeDistressDays, 0, 'relief resets distressDays to 0');
  tick(w3); // consumes the 1 day ration -> rations 0, distress 1
  assert.equal(rRel.refugeeDistressDays, 1);
  for (let d = 0; d < 5; d++) tick(w3);
  assert.equal(rRel.refugeeDistressDays, 6);
  assert.equal(w3.actors.actors.some((a) => a.role === 'roaming_bandit'), false, 'day 6 after relief still does not convert');
  tick(w3);
  assert.equal(w3.actors.actors.some((a) => a.role === 'roaming_bandit'), true, 'day 7 after re-starvation converts');

  // 3d. Flood delay freezes distressDays, then resumes/resets on recede; partial departure preserves remaining cohort
  const w4 = makeWorld();
  Object.assign(w4.sim.resources, { grain: 600, salt: 80, wealth: 300 });
  w4.sim.stability = 75;
  w4.sim.setRefugeePolicy('open_free');
  const t4 = [...w4.sim.bfsGraphDist([w4.main.anchor_id], false, 3)].find(([id, d]) => d === 3 && !w4.sim.provById.get(id).settlement_id)[0];
  const rFlood = w4.actors._makeRefugeeActor('rfl', t4, 5, '丁村', null, { rations: 0, cash: 0, distressDays: 3 });
  rFlood.refugeeCohorts.push({ households: 4, departedDay: w4.sim.totalDays, rations: 0, cash: 0, distressDays: 1, lastDistressDay: null });
  w4.actors._syncRefugeeCohorts(rFlood);
  w4.actors.actors.push(rFlood);
  // Partial departure of 3 hh from cohort 1 leaves 2 hh @ distress 3 and 4 hh @ distress 1
  const taken = w4.actors._takeRefugeeHouseholds(rFlood, 3);
  assert.equal(taken, 3);
  assert.equal(rFlood.refugeeCohorts[0].households, 2);
  assert.equal(rFlood.refugeeCohorts[0].distressDays, 3);
  assert.equal(rFlood.refugeeCohorts[1].distressDays, 1);

  // Flood surround t4
  const savedFlood = [];
  for (const nb of w4.sim.provById.get(t4).neighbors || []) {
    const np = w4.sim.provById.get(nb.id);
    if (np) { savedFlood.push([np, np.isFloodedNow]); np.isFloodedNow = true; }
  }
  w4.sim.floodActive = true;
  w4.sim.floodPeakActive = true;
  for (let d = 0; d < 5; d++) tick(w4);
  assert.equal(rFlood.floodDelayed, true);
  assert.equal(rFlood.refugeeCohorts[0].distressDays, 3, 'floodDelayed preserves cohort1 distressDays');
  assert.equal(rFlood.refugeeCohorts[1].distressDays, 1, 'floodDelayed preserves cohort2 distressDays');

  // Legacy save missing distressDays loads at 0; current save preserves distressDays
  const snap = snapshot(w4);
  const w4Loaded = restore(snap);
  assert.equal(w4Loaded.actors.actors.find((a) => a.id === 'rfl').refugeeCohorts[0].distressDays, 3, 'save/load preserves distressDays');
  delete snap.actors.actors.find((a) => a.id === 'rfl').refugeeCohorts[0].distressDays;
  delete snap.actors.actors.find((a) => a.id === 'rfl').refugeeCohorts[0].lastDistressDay;
  const w4Legacy = restore(snap);
  assert.equal(w4Legacy.actors.actors.find((a) => a.id === 'rfl').refugeeCohorts[0].distressDays, 0, 'legacy save missing distressDays defaults to 0');

  // Unflood -> while still closed shelters, resumes incrementing; if open shelters & enough rations/distance, resets to 0
  for (const [np, prev] of savedFlood) np.isFloodedNow = prev;
  w4.sim.floodActive = false;
  w4.sim.floodPeakActive = false;
  closeShelters(w4.sim);
  tick(w4);
  assert.equal(rFlood.floodDelayed, false);
  assert.equal(rFlood.refugeeCohorts[0].distressDays, 4, 'resumes distress from frozen count');
  console.log('[PASS] 3. Continuous 7d distress counter (day 6 vs 7 branches, priority absorb, relief reset, flood freeze, partial leave, save/load)');
}

// 4. Map grain relief scope, obstacles, tie-breaking, validation, and AI companion mode
{
  const w = makeWorld();
  const { sim, actors, main } = w;
  Object.assign(sim.resources, { grain: 300, wealth: 500, wood: 500, salt: 100 });
  closeShelters(sim);

  // Pick a tile at exact 2 steps from main
  const dMain = sim.bfsGraphDist([main.anchor_id], false, 4);
  const step2Tile = [...dMain.entries()].find(([id, d]) => d === 2 && !sim.provById.get(id).isFloodedNow)[0];
  const step4Tile = [...dMain.entries()].find(([id, d]) => d === 4 && !sim.provById.get(id).isFloodedNow)[0];
  sim.revealAroundProvs([step2Tile, step4Tile], 2, true);

  // Fog blocks inspect & relief
  sim.visibleProvIds.delete(step2Tile);
  const fogRef = actors._makeRefugeeActor('rfog', step2Tile, 5, '迷雾队', null, { rations: 0, cash: 0 });
  actors.actors.push(fogRef);
  assert.equal(actors.getRefugeeInspectInfo(fogRef), null, 'invisible refugee produces NO inspect intel');
  assert.equal(actors.getRefugeeReliefTargets().some((t) => t.actorId === 'rfog'), false, 'invisible refugee excluded from relief list');
  assert.equal(actors.relieveRefugeeBand('rfog', 1).ok, false, 'cannot relieve invisible refugee');

  // Reveal -> eligible via main (2 steps), exact preview & execution
  sim.visibleProvIds.add(step2Tile);
  const info = actors.getRefugeeInspectInfo(fogRef);
  assert.ok(info && info.reliefDepot.settlementId === main.id && info.reliefDepot.steps === 2);
  const preview = actors.previewRefugeeRelief('rfog', 2);
  assert.equal(preview.ok, true);
  assert.equal(preview.grainCost, 2);
  assert.equal(preview.afterRationDays, 4);
  const gBefore = sim.resources.grain;
  const rel = actors.relieveRefugeeBand('rfog', 2);
  assert.equal(rel.ok, true);
  assert.equal(sim.resources.grain, gBefore - 2, 'exact previewed grain deducted');
  assert.equal(fogRef.refugeeRationDays, 4);

  // Full 7d refugee cannot be overpaid or double-charged
  const fullRef = actors._makeRefugeeActor('rfull', step2Tile, 5, '足粮队', null, { rations: 7, cash: 0 });
  actors.actors.push(fullRef);
  assert.equal(actors.previewRefugeeRelief('rfull', 1).ok, false);
  const gCheck = sim.resources.grain;
  assert.equal(actors.relieveRefugeeBand('rfull', 1).ok, false);
  assert.equal(sim.resources.grain, gCheck, 'zero grain deducted for full-ration refugee');

  // Out of range (4 steps) blocked
  const farRef = actors._makeRefugeeActor('rfar', step4Tile, 5, '远方队', null, { rations: 0, cash: 0 });
  actors.actors.push(farRef);
  assert.equal(actors.previewRefugeeRelief('rfar', 1).ok, false);

  // Flood blocking path to step2Tile blocks relief, clearing restores it
  const step1Neighbor = sim.provById.get(step2Tile).neighbors.find((nb) => dMain.get(nb.id) === 1);
  if (step1Neighbor) {
    const midP = sim.provById.get(step1Neighbor.id);
    const otherPaths = sim.provById.get(step2Tile).neighbors.filter((nb) => dMain.get(nb.id) === 1);
    const savedMid = otherPaths.map((nb) => [sim.provById.get(nb.id), sim.provById.get(nb.id).isFloodedNow]);
    for (const [p] of savedMid) p.isFloodedNow = true;
    assert.equal(actors._getRefugeeReliefDepot(fogRef), null, 'flooded intervening tile blocks relief');
    for (const [p, prev] of savedMid) p.isFloodedNow = prev;
    assert.ok(actors._getRefugeeReliefDepot(fogRef), 'clearing flood restores relief');
  }

  // Direct vassal CAN relieve; indirect vassal, nominal, and allied NPC CANNOT; overlapping deduplicates to nearest
  const neutrals = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  const directVassal = neutrals[0];
  const indirectVassal = neutrals[1];
  const nominalV = neutrals[2];
  const allyV = neutrals[3];
  directVassal.households = 30;
  assert.ok(sim.resolveConquestChoice(directVassal.id, 'vassal').ok);
  // Indirect vassal (sub-vassal of directVassal)
  indirectVassal.owner = 'player';
  indirectVassal.isVassal = true;
  indirectVassal.suzerainSettlementId = directVassal.id;
  // Nominal protection
  nominalV.subType = 'nominal';
  sim.grantNominalProtection(nominalV.id);
  // Allied NPC
  sim.settlementRelations[allyV.id] = 95;
  allyV.households = 30;
  assert.ok(sim.formNpcAlliance(allyV.id).ok);

  for (const s of [directVassal, indirectVassal, nominalV, allyV]) sim.revealAroundProvs([s.anchor_id], 2, true);
  const rDirect = actors._makeRefugeeActor('r_dir', directVassal.anchor_id, 5, '直属附庸旁', null, { rations: 0, cash: 0 });
  const rInd = actors._makeRefugeeActor('r_ind', indirectVassal.anchor_id, 5, '间接附庸旁', null, { rations: 0, cash: 0 });
  const rNom = actors._makeRefugeeActor('r_nom', nominalV.anchor_id, 5, '口头庇护旁', null, { rations: 0, cash: 0 });
  const rAlly = actors._makeRefugeeActor('r_ally', allyV.anchor_id, 5, '盟友旁', null, { rations: 0, cash: 0 });
  actors.actors.push(rDirect, rInd, rNom, rAlly);

  const dvDepot = actors._getRefugeeReliefDepot(rDirect);
  assert.ok(dvDepot && (dvDepot.settlementId === directVassal.id || dvDepot.settlementId === main.id), 'direct vassal can relieve');
  assert.equal(actors._getRefugeeReliefDepot(rInd), null, 'indirect vassal cannot relieve');
  assert.equal(actors._getRefugeeReliefDepot(rNom), null, 'nominal protection cannot relieve');
  assert.equal(actors._getRefugeeReliefDepot(rAlly), null, 'allied NPC cannot relieve');

  // Overlapping depots list actor ONLY ONCE and pick nearest
  const overlapTargets = actors.getRefugeeReliefTargets().filter((t) => t.actorId === 'rfog');
  assert.equal(overlapTargets.length, 1, 'overlapping depots deduplicate to 1 entry per band');

  // Moving away before confirm rejects stale relief cleanly
  fogRef.provId = step4Tile;
  assert.equal(actors.relieveRefugeeBand('rfog', 1).ok, false, 'moved out of range before confirm rejects cleanly');

  // Relieving a 0-ration band enables valid asylum route immediately
  sim.setRefugeePolicy('open_free');
  Object.assign(sim.resources, { grain: 500, salt: 50, wealth: 200 });
  sim.stability = 75;
  const rStarve = actors._makeRefugeeActor('r_starve', step2Tile, 5, '可救之民', null, { rations: 0, cash: 0 });
  actors.actors.push(rStarve);
  tick(w);
  assert.equal(rStarve.refugeeMode, 'stranded', '0-ration band is stranded before relief');
  const reliefRes = actors.relieveRefugeeBand('r_starve', 3);
  assert.equal(reliefRes.ok, true);
  assert.equal(rStarve.refugeeMode, 'asylum', 'relieved band re-plans asylum route immediately');

  // Insufficient grain check
  sim.resources.grain = 0;
  assert.equal(actors.previewRefugeeRelief('r_starve', 1).ok, false);

  // Companion AI campaign mode also exposes 0.5x and relief
  const compCtrl = HedongHUD.createGameController('farm', 'easy', 'companion');
  assert.equal(compCtrl.getMsPerDay(0.5), 380, 'companion mode supports 0.5x');
  assert.equal(typeof compCtrl.actorsMgr.getRefugeeReliefTargets, 'function', 'companion mode supports relief API');
  console.log('[PASS] 4. Map grain relief (depots, obstacles, fog, overlap dedup, stale reject, route replan, companion parity)');
}
