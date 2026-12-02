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
  const els = new Map();
  const makeEl = (id = '') => {
    const listeners = new Map();
    return {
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
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      click: function () {
        for (const fn of listeners.get('click') || []) {
          fn({ currentTarget: this, target: this, stopPropagation: noop, preventDefault: noop });
        }
      },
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
    };
  };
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
  };
  global.Image = class {};
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = () => 1;
  return { els };
}

const dom = installDomStub();
for (const name of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/atlas_v5.js',
  'data/events_v5_108.js',
  'data/companion_start.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/audio_sfx.js',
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

let seed = 9501;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

function makeWorld() {
  seed = 9501;
  const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy');
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  const actors = new HedongActors.ActorsManager(sim);
  actors.actors = [];
  const main = sim.settlementById.get(sim.playerSettlementId);
  return { sim, actors, main };
}

function makeBanditCamp(sim, actors, garrison = 10, households = 5) {
  const hill = [...sim.provById.values()].find((p) => sim.canFoundBanditCamp(p.id));
  assert.ok(hill, 'expected valid bandit camp tile');
  const band = {
    id: `band_${garrison}_${households}_${hill.id}`,
    role: 'roaming_bandit',
    faction: 'bandits',
    name: '游荡劫匪',
    provId: hill.id,
    hp: garrison,
    maxHp: garrison,
    banditHouseholds: households,
    carryingLoot: { grain: 140, wealth: 90 },
    successfulRaids: 1,
    banditTruces: {},
    banditRaidCooldowns: {},
  };
  const camp = sim.foundTempBanditCamp(hill.id, band);
  assert.ok(camp, 'bandit camp founded');
  return camp;
}

// 1. Vassal levy disband (corps dock + vassal panel button + stability invariant)
{
  const html = fs.readFileSync(path.join(__dirname, 'mvp_web', 'index.html'), 'utf8');
  assert.ok(html.includes('id="btn-vassal-disband"'), 'index.html includes #btn-vassal-disband');

  const ctrl = HedongHUD.createGameController('farm', 'easy', 'sandbox');
  const { sim, actorsMgr } = ctrl;
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  const vassal = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && s.id !== sim.playerSettlementId && (s.tier || 1) === 1);
  assert.ok(vassal);
  vassal.owner = 'player';
  vassal.subType = 'vassal';
  vassal.isVassal = true;
  vassal.vassalLoyalty = 80;
  vassal.households = 30;
  sim.reconcileHouseholdsAndLabor();
  sim.stability = 50;

  // Test A: Disband via corps dock action
  const levyA = actorsMgr.levyVassalMilitia(vassal.id);
  assert.equal(levyA.ok, true, levyA.msg);
  assert.ok(actorsMgr.getDeployedMenForSettlement(vassal.id) > 0);
  const vassalCorpsId = `corps_vassal_${vassal.id}`;
  ctrl.refreshAll();
  const dockHtml = dom.els.get('commander-dock').innerHTML;
  assert.ok(dockHtml.includes(`data-disband-corps="${vassalCorpsId}"`), 'vassal corps renders disband button');
  assert.ok(!dockHtml.includes(`data-disband-corps="${vassalCorpsId}" disabled`), 'idle vassal corps disband button is enabled');

  const disbandCorpsRes = actorsMgr.disbandCommanderArmies(vassalCorpsId);
  assert.equal(disbandCorpsRes.ok, true, disbandCorpsRes.msg);
  assert.equal(disbandCorpsRes.isVassal, true);
  assert.equal(actorsMgr.getDeployedMenForSettlement(vassal.id), 0, 'vassal deployed headcount released');
  assert.equal(sim.stability, 50, 'disbanding vassal levies does not farm main stability +2');

  // Test B: Disband via vassal management panel button (#btn-vassal-disband)
  vassal.lastLevyYear = 0;
  const levyB = actorsMgr.levyVassalMilitia(vassal.id);
  assert.equal(levyB.ok, true, levyB.msg);
  assert.ok(actorsMgr.getDeployedMenForSettlement(vassal.id) > 0);
  sim.revealAroundProvs([vassal.anchor_id], 2, true);
  ctrl.renderer.cb.onLeftClick(sim.provById.get(vassal.anchor_id), null);
  ctrl.refreshAll();
  const vDisbandBtn = dom.els.get('btn-vassal-disband');
  assert.equal(vDisbandBtn.hidden, false, '#btn-vassal-disband visible when vassal levies active');
  assert.equal(vDisbandBtn.disabled, false, '#btn-vassal-disband enabled when idle');
  assert.equal(vDisbandBtn.dataset.sid, vassal.id);

  vDisbandBtn.click();
  assert.equal(actorsMgr.getDeployedMenForSettlement(vassal.id), 0, 'clicking #btn-vassal-disband releases all idle vassal levies');
  assert.equal(sim.stability, 50, 'clicking #btn-vassal-disband does not grant +2 main stability');
  assert.equal(dom.els.get('btn-vassal-disband').hidden, true, '#btn-vassal-disband hides after disband');

  console.log('[PASS] 1. Vassal levies can be disbanded from corps dock & vassal panel without farming main stability');
}

// 2. 2 player militia attacking 10-man / 5-household bandit camp: camp survives intact
{
  const { sim, actors, main } = makeWorld();
  const camp = makeBanditCamp(sim, actors, 10, 5);
  const twoMen = actors.mobilizeMilitia(main.anchor_id, 2, false);
  assert.ok(twoMen && twoMen.hp === 2);
  twoMen.provId = camp.anchor_id;

  assert.equal(actors._beginVillageSiege(twoMen, camp), true);
  for (let d = 0; d < 20 && actors.combats.length > 0; d++) {
    sim.totalDays += 1;
    actors._tickCombatDay();
  }
  assert.equal(actors.combats.length, 0);
  assert.equal(actors.pendingConquest, null, '2 militia lose siege against 10 defenders');
  assert.equal(camp.is_reserved_slot, false, 'bandit camp must NOT collapse into ruins when 2 militia lose');
  assert.equal(camp.kind, 'bandit');
  assert.ok(camp.banditGarrison >= 8, `banditGarrison stayed intact or barely chipped (${camp.banditGarrison})`);
  assert.equal(sim.settlementById.get(camp.id), camp);

  console.log('[PASS] 2. 2 militia attacking 10-man / 5-household bandit camp cannot collapse or cheese it');
}

// 3. Bandit camp reduced below 5 hh does NOT dissolve on loss/retreat/direct check; dissolves only at 0
{
  const { sim, actors, main } = makeWorld();
  const camp = makeBanditCamp(sim, actors, 8, 5);
  camp.households = 3; // below 5 households, still has 8 defenders
  assert.equal(sim.isSettlementBelowCollapseThreshold(camp), false);
  assert.equal(sim.dissolveVillageBelowThreshold(camp.id, 'test').dissolved, false, 'bandit camp with defenders survives <5 hh');

  const smallScout = actors.mobilizeMilitia(main.anchor_id, 2, false);
  smallScout.provId = camp.anchor_id;
  assert.equal(actors._beginVillageSiege(smallScout, camp), true);
  while (actors.combats.length > 0) {
    sim.totalDays += 1;
    actors._tickCombatDay();
  }
  assert.equal(camp.is_reserved_slot, false, 'bandit camp with <5 hh and surviving garrison does not collapse on siege loss');

  // Direct check on v_zhongzuo (<5 hh with hh > 0 vs hh === 0)
  const zz = sim.settlementById.get('v_zhongzuo');
  zz.households = 3;
  assert.equal(sim.isSettlementBelowCollapseThreshold(zz), false);
  assert.equal(sim.dissolveVillageBelowThreshold('v_zhongzuo').dissolved, false);
  zz.households = 0;
  assert.equal(sim.isSettlementBelowCollapseThreshold(zz), true);
  sim.pendingNpcRefugeeSpawns = [];
  assert.equal(sim.dissolveVillageBelowThreshold('v_zhongzuo').dissolved, true);
  assert.equal(sim.pendingNpcRefugeeSpawns.length, 0, 'wiped-out bandit camp spawns 0 phantom refugees');

  // Camp dissolves ONLY when garrison hits 0, spawning 0 refugees
  camp.banditGarrison = 0;
  assert.equal(sim.isSettlementBelowCollapseThreshold(camp), true);
  assert.equal(sim.dissolveVillageBelowThreshold(camp.id, 'wiped').dissolved, true);
  assert.equal(camp.is_reserved_slot, true);
  assert.equal(sim.pendingNpcRefugeeSpawns.length, 0);

  console.log('[PASS] 3. Bandit camps never dissolve at <5 households; dissolve only when fully wiped with 0 phantom refugees');
}

// 4. Proper player victory over bandit camp still triggers pendingConquest disposition
{
  const { sim, actors, main } = makeWorld();
  const camp = makeBanditCamp(sim, actors, 8, 5);
  const strongForce = actors.mobilizeMilitia(main.anchor_id, 20, false);
  strongForce.unitKey = 'unit_inf_bronze';
  strongForce.morale = 80;
  strongForce.maxMorale = 80;
  strongForce.provId = camp.anchor_id;
  assert.equal(actors._beginVillageSiege(strongForce, camp), true);
  for (let d = 0; d < 40 && actors.combats.length > 0; d++) {
    sim.totalDays += 1;
    actors._tickCombatDay();
  }
  assert.equal(actors.combats.length, 0);
  assert.ok(actors.pendingConquest && actors.pendingConquest.settlement?.id === camp.id, 'defeating bandit camp opens pendingConquest');

  console.log('[PASS] 4. Full siege victory over bandit camp still opens pendingConquest');
}

// 5. Bandit raid dispatch keeps stay-behind garrison (>=5) and 6-man camp does not empty itself
{
  const { sim, actors, main } = makeWorld();
  const camp10 = makeBanditCamp(sim, actors, 10, 5);
  // Ensure there is an eligible nearby non-player, non-city village with grain >= 40
  const villageTarget = sim.settlements.find((s) => !s.is_reserved_slot && s.id !== camp10.id && s.id !== main.id && s.hierarchy === 'village');
  assert.ok(villageTarget);
  sim.ensureSettlementStock(villageTarget).grain = 100;
  // Move camp10 within 16 steps of villageTarget if needed
  const nearTile = [...sim.bfsGraphDist([villageTarget.anchor_id], true, 6).keys()].find((tid) => {
    const t = sim.provById.get(tid);
    return tid !== villageTarget.anchor_id && t?.passable;
  });
  camp10.anchor_id = nearTile;
  camp10.tiles = [nearTile];

  const raider = actors.spawnHungryBanditRaider({ banditId: camp10.id, men: 8 });
  assert.ok(raider, '10-man camp dispatches raider while keeping reserve');
  assert.ok(camp10.banditGarrison >= 5, `10-man camp retains >=5 garrison (${camp10.banditGarrison})`);
  assert.equal(raider.hp + camp10.banditGarrison, 10, 'raider + garrison sum matches original 10');

  // Clear active raider and check 6-man camp refuses to empty itself
  actors._removeActor(raider.id);
  const camp6 = makeBanditCamp(sim, actors, 6, 5);
  camp6.anchor_id = nearTile;
  const blocked = actors.spawnHungryBanditRaider({ banditId: camp6.id, men: 7 });
  assert.equal(blocked, null, '6-man camp does not dispatch raid leaving <5 stay-behind defenders');
  assert.equal(camp6.banditGarrison, 6);

  console.log('[PASS] 5. Bandit raid retains >=5 stay-behind defenders and 6-man camp does not empty itself');
}
