const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const { spawn } = require('child_process');
const assert = require('assert');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

global.window = global;
global.performance = { now: () => 0 };

function createDomAndStorage() {
  const store = new Map();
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
  return { store, els };
}

createDomAndStorage();

for (const f of [
  path.join(DATA_DIR, 'balance_config_v5.js'),
  path.join(DATA_DIR, 'provinces_v5_meta.js'),
  path.join(DATA_DIR, 'atlas_v5.js'),
  path.join(DATA_DIR, 'events_v5_108.js'),
  path.join(JS_DIR, 'sim_engine.js'),
  path.join(JS_DIR, 'audio_sfx.js'),
  path.join(JS_DIR, 'actors_combat.js'),
  path.join(JS_DIR, 'events_engine.js'),
  path.join(JS_DIR, 'map_renderer.js'),
  path.join(JS_DIR, 'ui_hud.js'),
]) {
  vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: f });
}

function createCtrl() {
  const ctrl = global.HedongHUD.createGameController('farm', 'easy');
  const cand = ctrl.sim.findBestFoundingCandidate();
  ctrl.sim.foundSettlement(cand, 'player');
  ctrl.actorsMgr.ensurePlayerStarterScout();
  return ctrl;
}

// 1. Unlock siege of cap_jieyi & town_quwo + full battle & capture closure
function testReq1MajorCityAndTownSiege() {
  const { sim, actorsMgr } = createCtrl();
  const quwo = sim.settlementById.get('town_quwo');
  const jieyi = sim.settlementById.get('cap_jieyi');
  assert.strictEqual(actorsMgr.canAttackVillage('town_quwo').targetAllowed, true, 'town_quwo attack allowed');
  assert.strictEqual(actorsMgr.canAttackVillage('cap_jieyi').targetAllowed, true, 'cap_jieyi attack allowed');

  // Fabricate CB allowed on both major targets
  sim.resources.wealth = 500;
  sim.resources.grain = 1200;
  assert.strictEqual(sim.startFabricateCb('town_quwo').ok, true, 'can fabricate CB on town_quwo');
  assert.strictEqual(sim.startFabricateCb('cap_jieyi').ok, true, 'different polities fabricate concurrently');

  // Attack town_quwo directly -> triggers quwo hostility, T3 garrison + fortMult=1.25
  const army = actorsMgr.mobilizeMilitia(quwo.anchor_id, 45, false);
  const atkQuwo = actorsMgr.attackVillage('town_quwo');
  assert.strictEqual(atkQuwo.ok, true, 'attackVillage(town_quwo) succeeds');
  assert.strictEqual(sim.diplomacy.quwo, 'hostile', 'quwo turns hostile immediately');
  assert.ok(actorsMgr.combat && actorsMgr.combat.enemy.hp >= 48, `T3 Quwo garrison hp=${actorsMgr.combat?.enemy?.hp} >= 48`);
  assert.strictEqual(actorsMgr.combat.enemy.fortMult, 1.25, 'Quwo fortMult = 1.25');

  // Win siege against Quwo -> ai_quwo_patrol purged, pendingConquest -> resolve vassal with bonus rewards
  actorsMgr.combat.enemy.hp = 1;
  actorsMgr.combat.player.hp = 45;
  actorsMgr._tickCombatDay();
  assert.strictEqual(actorsMgr.actors.some((a) => a.faction === 'quwo'), false, 'Quwo patrol purged on capture');
  assert.strictEqual(actorsMgr.pendingConquest?.settlement?.id, 'town_quwo', 'Quwo enters pendingConquest');
  const resQ = actorsMgr.resolvePendingConquest('vassal');
  assert.strictEqual(resQ.ok, true, 'Quwo post-conquest vassal succeeds');
  assert.strictEqual(resQ.majorTownCaptured, true, 'Quwo marked majorTownCaptured');
  assert.strictEqual(sim.flags.quwoConquered, true, 'quwoConquered flag set');
  assert.strictEqual(quwo.owner, 'player', 'town_quwo transferred to player');

  // Separate save test for enslaving town_quwo (no crash, frees tiles cleanly)
  const gEns = createCtrl();
  const q2 = gEns.sim.settlementById.get('town_quwo');
  const qArmy = gEns.actorsMgr.mobilizeMilitia(q2.anchor_id, 45, false);
  qArmy.provId = q2.anchor_id;
  assert.strictEqual(gEns.actorsMgr.attackVillage('town_quwo').ok, true);
  gEns.actorsMgr.combat.enemy.hp = 1;
  gEns.actorsMgr.combat.player.hp = 45;
  gEns.actorsMgr._tickCombatDay();
  const resEnsQ = gEns.actorsMgr.resolvePendingConquest('enslave');
  assert.strictEqual(resEnsQ.ok, true, 'town_quwo enslave mode closes cleanly');
  assert.strictEqual(q2.is_reserved_slot, true, 'destroyed town_quwo releases tiles cleanly');

  // Attack cap_jieyi directly -> triggers jieyi hostility, T4 chariot garrison (hp=72, fortMult=1.45)
  const armyJ = actorsMgr.actors.find((a) => a.role === 'player_army') || actorsMgr.mobilizeMilitia(jieyi.anchor_id, 45, false);
  armyJ.provId = jieyi.anchor_id;
  armyJ.hp = 45;
  const atkJieyi = actorsMgr.attackVillage('cap_jieyi');
  assert.strictEqual(atkJieyi.ok, true, 'attackVillage(cap_jieyi) succeeds');
  assert.strictEqual(sim.diplomacy.jieyi, 'hostile', 'jieyi turns hostile immediately');
  assert.ok(actorsMgr.combat && actorsMgr.combat.enemy.hp >= 72, `T4 Jieyi garrison hp=${actorsMgr.combat?.enemy?.hp} >= 72`);
  assert.strictEqual(actorsMgr.combat.enemy.unitKey, 'unit_chariot_town', 'Jieyi spawns chariot guard unit_chariot_town');
  assert.strictEqual(actorsMgr.combat.enemy.fortMult, 1.45, 'Jieyi fortMult = 1.45');

  // Win siege against Jieyi -> lifts salt monopoly, grants +80 salt, sets pendingMajorVictory, saves/restores cleanly
  const saltBefore = sim.resources.salt;
  actorsMgr.combat.enemy.hp = 1;
  actorsMgr.combat.player.hp = 45;
  actorsMgr._tickCombatDay();
  assert.strictEqual(actorsMgr.actors.some((a) => a.faction === 'jieyi'), false, 'Jieyi patrols/chariots purged on capture');
  assert.strictEqual(jieyi.owner, 'player', 'cap_jieyi owned by player');
  assert.strictEqual(sim.flags.saltMonopolyBroken, true, 'Jieyi salt monopoly lifted');
  assert.ok(sim.resources.salt >= saltBefore + 80, 'Jieyi conquest awards +80 salt');
  assert.strictEqual(actorsMgr.pendingMajorVictory?.settlement?.id, 'cap_jieyi', 'pendingMajorVictory modal triggered');

  // Save/restore pendingMajorVictory + verify seasonal +25 salt dividend
  const snapActors = actorsMgr.exportActorsState();
  assert.strictEqual(snapActors.pendingMajorVictoryState?.settlementId, 'cap_jieyi');
  actorsMgr.pendingMajorVictory = null;
  assert.strictEqual(actorsMgr.importActorsState(snapActors), true);
  assert.strictEqual(actorsMgr.pendingMajorVictory?.settlement?.id, 'cap_jieyi', 'pendingMajorVictory restored');

  sim.resources.salt = 100;
  const forecast = sim.forecastSeason();
  sim.settleSeason();
  const expectedSalt = Number((100 - forecast.saltNeed + 25).toFixed(1));
  assert.strictEqual(sim.resources.salt, expectedSalt, 'seasonal salt monopoly dividend +25 applied');

  console.log('[PASS] Req 1: cap_jieyi & town_quwo attack unlocked, T3/T4 garrisons, salt monopoly lifted & closure OK');
}

// 2. P0 #1 Desktop disk storage across process restarts & different ports
function httpRequest(port, method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const data = body !== null ? Buffer.from(body, 'utf8') : null;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers: data ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length } : {},
      timeout: 5000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function startDesktopServer(exePath, port, savesDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(exePath, [`--serve-only`, `--port=${port}`, `--saves-dir=${savesDir}`], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Timeout starting desktop server on port ${port}: ${out}`)), 8000);
    child.stdout.on('data', (d) => {
      out += d.toString('utf8');
      if (out.includes(`LISTENING:${port}`)) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on('data', (d) => { out += d.toString('utf8'); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Desktop server exited early (${code}): ${out}`));
    });
  });
}

function killChild(child) {
  return new Promise((resolve) => {
    if (!child || child.killed || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill();
    setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 1000);
  });
}

async function testReq2DesktopDiskPersistenceAcrossPortChange() {
  const exePath = path.join(ROOT, '河东残鼎_桌面端.exe');
  assert.ok(fs.existsSync(exePath), 'Desktop EXE must exist');
  const tmpSaves = fs.mkdtempSync(path.join(ROOT, '_tmp_desktop_saves_'));
  let p1 = null;
  let p2 = null;
  try {
    const payloadStr = JSON.stringify({
      sim: { year: 12, totalDays: 390, resources: { grain: 888, salt: 66, wealth: 222, wood: 180 } },
      label: '跨进程不同端口实测存档',
    });

    p1 = await startDesktopServer(exePath, 48621, tmpSaves);
    const ping1 = await httpRequest(48621, 'GET', '/api/storage/ping');
    assert.strictEqual(ping1.status, 200);
    assert.ok(ping1.body.includes('desktop_disk'));

    const post1 = await httpRequest(48621, 'POST', '/api/storage/hedong_v5_save_1', payloadStr);
    assert.strictEqual(post1.status, 200, `POST status=${post1.status}`);
    await killChild(p1);
    p1 = null;

    // Restart #1 on different port 48622
    p2 = await startDesktopServer(exePath, 48622, tmpSaves);
    const get2 = await httpRequest(48622, 'GET', '/api/storage/hedong_v5_save_1');
    assert.strictEqual(get2.status, 200, 'Restart 1 reads slot 1 from disk on port 48622');
    assert.strictEqual(get2.body, payloadStr, 'Restart 1 save content matches identically');
    await killChild(p2);
    p2 = null;

    // Restart #2 on another port 48623
    p2 = await startDesktopServer(exePath, 48623, tmpSaves);
    const get3 = await httpRequest(48623, 'GET', '/api/storage/hedong_v5_save_1');
    assert.strictEqual(get3.status, 200, 'Restart 2 reads slot 1 from disk on port 48623');
    assert.strictEqual(get3.body, payloadStr, 'Restart 2 save content matches identically');
    await killChild(p2);
    p2 = null;

    console.log('[PASS] Req 2 (P0 #1): Desktop EXE disk storage persists identically across 2 restarts & 3 different ports (48621->48622->48623) OK');
  } finally {
    await killChild(p1);
    await killChild(p2);
    fs.rmSync(tmpSaves, { recursive: true, force: true });
  }
}

// 3. P0 #2 Atomic corrupt-save rejection + 4x speed preservation
function testReq3CorruptSaveAtomicRollbackPreservesSpeed() {
  global.localStorage.clear();
  const ctrl = createCtrl();
  ctrl.sim.year = 5;
  ctrl.sim.resources.grain = 654;
  ctrl.sim.setSpeed(4);
  assert.strictEqual(ctrl.sim.speed, 4);
  assert.strictEqual(ctrl.sim.lastNonZeroSpeed, 4);

  const goodPack = {
    sim: ctrl.sim.exportState(),
    actors: ctrl.actorsMgr.exportActorsState(),
    events: ctrl.eventEngine.exportState(),
  };

  // Case A: Missing resources.wealth
  const badWealth = JSON.parse(JSON.stringify(goodPack));
  delete badWealth.sim.resources.wealth;
  global.localStorage.setItem('hedong_v5_save_1', JSON.stringify(badWealth));
  assert.strictEqual(ctrl.loadSlot('1'), false, 'reject save missing resources.wealth');
  assert.strictEqual(ctrl.sim.speed, 4, 'speed=4 preserved after Case A');
  assert.strictEqual(ctrl.sim.lastNonZeroSpeed, 4, 'lastNonZeroSpeed=4 preserved after Case A');
  assert.strictEqual(ctrl.sim.resources.grain, 654);

  // Case B: Actor with non-existent provId 999999
  const badActorProv = JSON.parse(JSON.stringify(goodPack));
  badActorProv.actors.actors[0].provId = 999999;
  global.localStorage.setItem('hedong_v5_save_2', JSON.stringify(badActorProv));
  assert.strictEqual(ctrl.loadSlot('2'), false, 'reject save with non-existent actor provId');
  assert.strictEqual(ctrl.sim.speed, 4, 'speed=4 preserved after Case B');
  assert.strictEqual(ctrl.sim.lastNonZeroSpeed, 4, 'lastNonZeroSpeed=4 preserved after Case B');

  // Case C: Non-array firedOnce
  const badEvents = JSON.parse(JSON.stringify(goodPack));
  badEvents.events.firedOnce = 'corrupt_string';
  global.localStorage.setItem('hedong_v5_save_3', JSON.stringify(badEvents));
  assert.strictEqual(ctrl.loadSlot('3'), false, 'reject save with non-array firedOnce');
  assert.strictEqual(ctrl.sim.speed, 4, 'speed=4 preserved after Case C');
  assert.strictEqual(ctrl.sim.lastNonZeroSpeed, 4, 'lastNonZeroSpeed=4 preserved after Case C');
  assert.strictEqual(ctrl.sim.year, 5);

  console.log('[PASS] Req 3 (P0 #2): Missing wealth, invalid provId & non-array firedOnce all rejected atomically with 4x speed preserved OK');
}

// 4. P1 #3 Season-end autosave preserves day-31 expedition event modal
function testReq4SeasonEndAutoSaveFullDay() {
  global.localStorage.clear();
  const ctrl = createCtrl();
  const { sim, actorsMgr, advanceOneDay } = ctrl;
  const scout = actorsMgr.actors.find((a) => a.id === 'player_scout');
  const dps = sim.daysPerSeason || 90;
  sim.day = dps;
  sim.totalDays = dps;
  assert.strictEqual(sim.startScoutExpedition('salt', scout).ok, true);
  sim.scoutExpedition.finishDay = dps + 1; // settles on season rollover day!

  const origRand = Math.random;
  Math.random = () => 0.1; // force < 0.30 -> EVT_AGR_01
  try {
    advanceOneDay({ suppressSeasonAudio: true });
  } finally {
    Math.random = origRand;
  }
  assert.strictEqual(ctrl.eventEngine.pendingEvent?.event?.id, 'EVT_AGR_01', 'EVT_AGR_01 triggered on rollover day');

  // Load auto slot into fresh controller -> must already contain day-31 EVT_AGR_01!
  const ctrl2 = createCtrl();
  assert.strictEqual(ctrl2.loadSlot('auto'), true, 'auto slot loads cleanly');
  assert.strictEqual(ctrl2.sim.day, 1);
  assert.strictEqual(ctrl2.sim.seasonIndex, 1);
  assert.strictEqual(ctrl2.eventEngine.pendingEvent?.event?.id, 'EVT_AGR_01', 'auto slot preserves EVT_AGR_01 settled on rollover day');

  console.log('[PASS] Req 4 (P1 #3): Season-end autosave runs after full day settlement & preserves EVT_AGR_01 OK');
}

// 5. P1 #4 Kin branch transfer preserves external vs inlaw exactly
function testReq5KinTransferNoExternalLaundering() {
  const { sim } = createCtrl();
  sim.households = { core: 10, inlaw: 2, external: 3, serf: 6 }; // total 21
  sim.resources.grain = 600;
  sim.resources.wood = 400;
  sim.resources.salt = 80;
  const slot = sim.settlements.find((s) => s.is_reserved_slot && sim.validateFoundingTile(s.anchor_id, true).ok);
  const fk = sim.foundKinBranchVillage(slot.anchor_id);
  assert.strictEqual(fk.ok, true);
  const b = fk.settlement;
  // Sent 3 core + 2 serf -> main = { core: 7, inlaw: 2, external: 3, serf: 4 }
  assert.deepStrictEqual(sim.households, { core: 7, inlaw: 2, external: 3, serf: 4 });

  // Push 3 free -> cuts 3 external into branch.external
  const pushRes = sim.transferKinPopulation(b.id, 'to_branch', 'free');
  assert.strictEqual(pushRes.ok, true);
  assert.strictEqual(pushRes.count, 3);
  assert.strictEqual(sim.households.external, 0);
  assert.strictEqual(sim.households.inlaw, 2);
  assert.strictEqual(b.branchPop.external, 3, 'branch stores external separately (never mixed into inlaw)');
  assert.strictEqual(b.branchPop.inlaw, 0);

  // Pull 3 free back -> exact external restored, 0 inlaw laundering!
  b.transferCooldownSeasons = 0;
  const pullRes = sim.transferKinPopulation(b.id, 'to_main', 'free');
  assert.strictEqual(pullRes.ok, true);
  assert.strictEqual(pullRes.count, 3);
  assert.deepStrictEqual(sim.households, { core: 7, inlaw: 2, external: 3, serf: 4 }, 'round-trip restores exact external/inlaw counts');
  assert.deepStrictEqual(b.branchPop, { core: 3, inlaw: 0, external: 0, serf: 2 });

  console.log('[PASS] Req 5 (P1 #4): Kin branch round-trip preserves external vs inlaw counts with zero laundering OK');
}

// 6. P1 #5 0-wealth blocks EVT_TECH_03 voluntary ransom choice
function testReq6ZeroWealthBlocksEvtTech03Ransom() {
  const { sim, eventEngine } = createCtrl();
  const targetS = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.id !== 'cap_jieyi');
  sim.resources.wealth = 0;
  const t1 = eventEngine.triggerEventById('EVT_TECH_03', targetS.id);
  assert.ok(t1 && t1.event?.id === 'EVT_TECH_03');
  const ev = eventEngine.pendingEvent?.event;
  assert.ok(ev && ev.choices[0].voluntary_cost?.wealth === 70, 'EVT_TECH_03 ch0 carries explicit voluntary_cost=70');
  assert.strictEqual(eventEngine.checkChoiceAffordable(ev, ev.choices[0]).ok, false, '0 wealth fails ch0 affordability');
  const r0 = eventEngine.resolveChoice(0);
  assert.strictEqual(r0.ok, false, 'resolveChoice(0) blocked at 0 wealth');
  assert.strictEqual(eventEngine.pendingEvent?.event?.id, 'EVT_TECH_03', 'event stays pending after blocked ch0');
  assert.strictEqual(eventEngine.resolveChoice(2).ok, true, 'zero-cost defensive ch2 remains selectable');

  // Verify disaster pure-loss EVT_CRI_03 ch2 still allowed at 0 grain
  sim.resources.grain = 0;
  const t2 = eventEngine.triggerEventById('EVT_CRI_03');
  assert.ok(t2 && t2.event?.id === 'EVT_CRI_03');
  const evCri = eventEngine.pendingEvent?.event;
  assert.strictEqual(eventEngine.checkChoiceAffordable(evCri, evCri.choices[2]).ok, true, 'pure disaster loss remains allowed at 0 grain');
  assert.strictEqual(eventEngine.resolveChoice(2).ok, true);

  console.log('[PASS] Req 6 (P1 #5): EVT_TECH_03 ch0 (70 wealth) blocked at 0 wealth while disaster loss still clamps OK');
}

// 7. P1 #6 Auto-caravan strictAvoid red zones + 6-day stranded winding_down clean abort
function testReq7AutoCaravanRedZoneStrictAvoidAndStrandedAbort() {
  const { sim, actorsMgr } = createCtrl();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.anchor_id !== ps.anchor_id);
  const psP = sim.provById.get(ps.anchor_id);
  const farTile = Array.from(sim.provById.values()).find((p) => {
    if (!p.passable || p.id === ps.anchor_id) return false;
    const dist = sim.bfsGraphDist([ps.anchor_id], false, 8).get(p.id);
    return dist >= 4 && dist <= 7;
  });
  assert.ok(farTile, 'found distant tile 4..7 hops from player home');

  // Place a returning auto caravan at farTile, with all neighbors of farTile walled off by hostile guards (hp=20)
  const farP = sim.provById.get(farTile.id);
  const wallProvs = farP.neighbors.filter((n) => n.crossing !== 'river').map((n) => n.id);
  const hostileIds = [];
  for (let i = 0; i < wallProvs.length; i++) {
    const pid = wallProvs[i];
    const hid = `test_block_hostile_${i}`;
    actorsMgr.actors.push({
      id: hid,
      name: '封路敌军',
      faction: 'di_tribes',
      role: 'hostile',
      unitKey: 'unit_nomad',
      spriteType: 'unit_nomad',
      provId: pid,
      hp: 20,
      maxHp: 20,
      morale: 80,
      maxMorale: 80,
      chariot: false,
      threatAlerted: true, // suppress threat modal during caravan test
      path: [],
      stepProgress: 0,
    });
    hostileIds.push(hid);
  }

  const caravan = {
    id: 'auto_caravan_stranded_test',
    name: `轻装商队(${target.name})`,
    faction: 'player',
    role: 'player_caravan',
    isAutoCaravan: true,
    isLightCaravan: true,
    disbandOnReturn: true,
    guards: 0,
    unitKey: 'unit_supply',
    spriteType: 'actor_caravan',
    provId: farTile.id,
    hp: 4,
    maxHp: 4,
    morale: 55,
    maxMorale: 55,
    chariot: false,
    ambush: false,
    ambushDaysLeft: 0,
    ambushMoving: false,
    facing: 1,
    caravanState: 'returning',
    targetKind: 'settlement',
    targetSettlementId: target.id,
    targetAnchorId: target.anchor_id,
    targetName: target.name,
    homeSettlementId: ps.id,
    tradeSpec: { costKey: 'grain', cost: 40, costLabel: '粮', gainKey: 'salt', gain: 20, gainLabel: '盐' },
    path: [...wallProvs], // intentionally seeded with red-zone tile to test _syncCaravanState cleanup!
    stepProgress: 0,
  };
  actorsMgr.actors.push(caravan);
  sim.labor.trade = 0; // winding_down with 0 slots!

  const redZone = actorsMgr._getHostileRedZoneTiles();
  const saltBefore = sim.resources.salt;

  // Step 5 days -> must wait in place at farTile, NEVER enter redZone!
  for (let d = 1; d <= 5; d++) {
    sim.totalDays += 1;
    actorsMgr.stepDay();
    assert.strictEqual(redZone.has(caravan.provId) && caravan.provId !== farTile.id, false);
    assert.strictEqual(caravan.provId, farTile.id, `day ${d}: caravan holds safely outside red zone`);
    assert.strictEqual(actorsMgr.autoTradeStatus.state, 'winding_down');
  }

  // Day 6 -> cleanly aborts once, frees slot, autoTradeStatus -> stopped!
  sim.totalDays += 1;
  actorsMgr.stepDay();
  assert.strictEqual(caravan._settled, true, 'stranded caravan marked _settled=true');
  assert.strictEqual(actorsMgr.actors.some((a) => a.id === caravan.id), false, 'stranded caravan removed on day 6');
  assert.strictEqual(actorsMgr.autoTradeStatus.state, 'stopped', 'winding_down cleanly transitions to stopped');
  const expectedSaltAfter = Number((saltBefore + 14).toFixed(1)); // 20 * 0.7 salvage
  assert.strictEqual(sim.resources.salt, expectedSaltAfter, 'caravan settled exactly once with 70% salvage');

  // Extra stepDays must not double-settle
  assert.strictEqual(actorsMgr._abortStrandedCaravan(caravan, ps, 'dup'), false, '_settled prevents duplicate settlement');
  assert.strictEqual(sim.resources.salt, expectedSaltAfter);

  console.log('[PASS] Req 7 (P1 #6): Auto-caravan strictly avoids red zone & aborts winding_down on day 6 with single settlement OK');
}

// 8. P1 #7 Mercenary raider auto-retreats on vassalization & never raises <=8 hh village to 8
function testReq8MercRaiderVassalCancelAndLowPopLoss() {
  const { sim, actorsMgr } = createCtrl();
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && s.kind !== 'bandit' && s.subType !== 'direct');
  const campIdx = sim.nomadCamps.findIndex((c) => c.nomadType !== 'nomad_band' && c.tier >= 2);
  assert.ok(campIdx >= 0);

  sim.resources.grain = 600;
  sim.resources.salt = 60;
  assert.strictEqual(actorsMgr.hireNomadRaid(campIdx, target.id).ok, true);
  assert.strictEqual(actorsMgr.actors.some((a) => a.role === 'mercenary_raider' && a.targetSettlementId === target.id), true);

  // Vassalize peacefully + purge -> raider immediately cancelled
  sim.prestige = 200;
  sim.households.core = Math.max(40, Math.ceil((target.households || 24) * 2));
  sim.settlementRelations[target.id] = 80;
  const vasRes = sim.vassalizePeacefully(target.id);
  assert.strictEqual(vasRes.ok, true);
  actorsMgr.purgeSettlementFormerUnits(target.id);
  assert.strictEqual(actorsMgr.actors.some((a) => a.role === 'mercenary_raider' && a.targetSettlementId === target.id), false, 'raider cancelled immediately on vassalization');

  // Defensive arrival check: even if raider spawned later targeting already-owned vassal, arrival aborts without docking hh
  const hhBefore = target.households;
  actorsMgr.actors.push({
    id: 'merc_late_check',
    name: '迟到游骑',
    faction: 'di_tribes',
    role: 'mercenary_raider',
    unitKey: 'unit_nomad',
    spriteType: 'unit_nomad',
    provId: target.anchor_id,
    hp: 20,
    maxHp: 20,
    morale: 75,
    maxMorale: 75,
    targetSettlementId: target.id,
    path: [],
    stepProgress: 0,
  });
  sim.totalDays += 1;
  actorsMgr.stepDay();
  assert.strictEqual(actorsMgr.actors.some((a) => a.id === 'merc_late_check'), false, 'raider retreats on arriving at player vassal');
  assert.strictEqual(target.households, hhBefore, 'vassal households untouched');

  // Low-population village (households = 5) MUST decrease, NEVER jump up to 8!
  const smallTarget = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.owner !== 'player_bandit' && s.id !== sim.playerSettlementId && s.id !== target.id && s.id !== 'cap_jieyi' && s.id !== 'town_quwo');
  smallTarget.households = 5;
  actorsMgr.actors.push({
    id: 'merc_small_raid',
    name: '狄部游骑',
    faction: 'di_tribes',
    role: 'mercenary_raider',
    unitKey: 'unit_nomad',
    spriteType: 'unit_nomad',
    provId: smallTarget.anchor_id,
    hp: 20,
    maxHp: 20,
    morale: 75,
    maxMorale: 75,
    targetSettlementId: smallTarget.id,
    path: [],
    stepProgress: 0,
  });
  sim.totalDays += 1;
  actorsMgr.stepDay();
  assert.ok(smallTarget.is_reserved_slot && smallTarget.households === 0, `5-hh village collapsed below 5 to ruins after heavy merc raid (hh=${smallTarget.households})`);

  console.log(`[PASS] Req 8 (P1 #7): Merc raider cancelled on vassalization & 5-hh village raided & collapsed OK`);
}

// 9. Audit P0 #1: Desktop disk POST 500 failure must return false, preserve backup, and GET 200 old save must NOT overwrite backup
function testAuditP0DiskWriteFailurePreservesBackup() {
  global.localStorage.clear();
  const prevLoc = global.window.location;
  const prevXhr = global.window.XMLHttpRequest;
  const oldSaveStr = JSON.stringify({
    sim: { year: 2, day: 1, totalDays: 31, seasonIndex: 0, resources: { grain: 333, salt: 30, wealth: 80, wood: 100 } },
    actors: { actors: [] },
    events: { firedOnce: [] },
  });

  try {
    global.window.location = { protocol: 'http:' };
    global.window.XMLHttpRequest = class MockXhr {
      open(method, url) {
        this.method = method;
        this.url = url;
        this.status = 0;
        this.responseText = '';
      }
      setRequestHeader() {}
      send() {
        if (this.url === '/api/storage/ping') {
          this.status = 200;
          this.responseText = JSON.stringify({ ok: true, mode: 'desktop_disk', port: 48615 });
        } else if (this.method === 'GET' && this.url.endsWith('hedong_v5_save_1')) {
          this.status = 200;
          this.responseText = oldSaveStr;
        } else if (this.method === 'POST') {
          this.status = 500;
          this.responseText = JSON.stringify({ ok: false, error: 'disk_full' });
        } else {
          this.status = 404;
          this.responseText = '';
        }
      }
    };
    global.HedongStorage.resetProbe();
    assert.strictEqual(global.HedongStorage.isDesktopDiskMode(), true, 'mocked desktop disk mode active');
    global.localStorage.setItem('hedong_v5_save_1', oldSaveStr);

    const ctrl = createCtrl();
    ctrl.sim.year = 7;
    ctrl.sim.resources.grain = 999;
    const savedOk = ctrl.saveSlot('1', false);
    assert.strictEqual(savedOk, false, 'HUD saveSlot returns false when desktop POST returns 500');
    assert.strictEqual(global.localStorage.getItem('hedong_v5_save_1'), oldSaveStr, 'canonical slot mirror keeps old save when POST fails');

    const backupBeforeRead = global.HedongStorage.getRecoveryBackup('hedong_v5_save_1');
    assert.ok(backupBeforeRead && JSON.parse(backupBeforeRead).sim.resources.grain === 999, 'new progress preserved in recovery backup');

    const fetched = global.HedongStorage.getItem('hedong_v5_save_1');
    assert.strictEqual(fetched, oldSaveStr, 'GET still reads old disk save');
    const backupAfterRead = global.HedongStorage.getRecoveryBackup('hedong_v5_save_1');
    assert.strictEqual(backupAfterRead, backupBeforeRead, 'reading old disk save MUST NOT overwrite unsynced new recovery backup');
  } finally {
    global.window.location = prevLoc;
    global.window.XMLHttpRequest = prevXhr;
    global.HedongStorage.resetProbe();
  }
  console.log('[PASS] Audit P0 #1: Disk POST 500 returns false & preserves recoverable new backup across stale GET 200 OK');
}

// 10. Audit P1 #2: When red zones clear (avoidTiles.size === 0), strict auto-caravan resumes full return
function testAuditP1RedZoneClearedCaravanResumesFullReturn() {
  const { sim, actorsMgr } = createCtrl();
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.anchor_id !== ps.anchor_id);
  const midTile = Array.from(sim.provById.values()).find((p) => {
    if (!p.passable || p.id === ps.anchor_id) return false;
    const dist = sim.bfsGraphDist([ps.anchor_id], false, 6).get(p.id);
    return dist >= 3 && dist <= 5;
  });
  assert.ok(midTile);

  // First remove existing far roamers so only our temporary wall controls avoidTiles
  actorsMgr._removeActorsWhere((a) => a.role === 'hostile');
  actorsMgr.pendingThreat = null;

  const midP = sim.provById.get(midTile.id);
  const wallProvs = midP.neighbors.filter((n) => n.crossing !== 'river').map((n) => n.id);
  const wallIds = [];
  for (let i = 0; i < wallProvs.length; i++) {
    const id = `wall_temp_${i}`;
    wallIds.push(id);
    actorsMgr.actors.push({
      id, name: '暂阻敌骑', faction: 'di_tribes', role: 'hostile', unitKey: 'unit_nomad',
      provId: wallProvs[i], hp: 20, maxHp: 20, morale: 75, maxMorale: 75, threatAlerted: true, path: [], stepProgress: 0,
    });
  }

  const caravan = {
    id: 'auto_caravan_resume_test',
    name: `轻装商队(${target.name})`,
    faction: 'player', role: 'player_caravan', isAutoCaravan: true, isLightCaravan: true,
    disbandOnReturn: false, guards: 0, unitKey: 'unit_supply', spriteType: 'actor_caravan',
    provId: midTile.id, hp: 4, maxHp: 4, morale: 55, maxMorale: 55,
    caravanState: 'returning', targetKind: 'settlement', targetSettlementId: target.id,
    targetAnchorId: target.anchor_id, targetName: target.name, homeSettlementId: ps.id,
    tradeSpec: { costKey: 'grain', cost: 40, costLabel: '粮', gainKey: 'salt', gain: 9, gainLabel: '盐' },
    path: [], stepProgress: 0,
  };
  actorsMgr.actors.push(caravan);
  const saltBefore = sim.resources.salt;

  // Blocked for 3 days -> waits in place without taking damage
  for (let d = 0; d < 3; d++) {
    sim.totalDays += 1;
    actorsMgr.stepDay();
    assert.strictEqual(caravan.provId, midTile.id);
  }
  assert.strictEqual(caravan.blockedDays, 3);

  // Red zones vanish (avoidTiles.size === 0)
  actorsMgr._removeActorsWhere((a) => wallIds.includes(a.id));
  assert.strictEqual(actorsMgr._getHostileRedZoneTiles().size, 0, 'red zones cleared (size=0)');

  // Now caravan MUST find path home under strict mode and deliver FULL +9 salt (not 6.3 salvage!)
  for (let d = 0; d < 40; d++) {
    sim.totalDays += 1;
    actorsMgr.stepDay();
    if (!actorsMgr.actors.includes(caravan)) break;
  }
  assert.strictEqual(actorsMgr.actors.includes(caravan), false, 'caravan completed return trip');
  assert.strictEqual(sim.resources.salt, Number((saltBefore + 9).toFixed(1)), 'full +9 salt delivered (not 6.3 abort salvage)');

  console.log('[PASS] Audit P1 #2: Clearing red zone (avoidTiles.size=0) lets strict caravan path home for full +9 salt OK');
}

// 11. Audit P1 #3: Mutual wipe on Jieyi siege MUST NOT purge cap_jieyi faction patrols/chariots/scouts
function testAuditP1MutualWipeDoesNotPurgeMajorFaction() {
  const { sim, actorsMgr } = createCtrl();
  const jieyi = sim.settlementById.get('cap_jieyi');
  const army = actorsMgr.mobilizeMilitia(jieyi.anchor_id, 45, false);
  assert.strictEqual(actorsMgr.attackVillage('cap_jieyi').ok, true);
  assert.ok(actorsMgr.combat, 'combat active at cap_jieyi');

  // Force mutual wipe
  actorsMgr.combat.player.hp = 1;
  actorsMgr.combat.enemy.hp = 1;
  actorsMgr._tickCombatDay();

  assert.strictEqual(actorsMgr.combat, null, 'combat ended on mutual wipe');
  assert.strictEqual(jieyi.owner, 'jieyi', 'cap_jieyi remains owned by jieyi');
  assert.strictEqual(Boolean(sim.flags.jieyiConquered), false, 'jieyiConquered not set');
  assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_jieyi_patrol'), 'ai_jieyi_patrol preserved on mutual wipe');
  assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_jieyi_chariot'), 'ai_jieyi_chariot preserved on mutual wipe');
  assert.ok(actorsMgr.actors.some((a) => a.id === 'ai_jieyi_town_scout'), 'ai_jieyi_town_scout preserved on mutual wipe');

  console.log('[PASS] Audit P1 #3: Mutual wipe at cap_jieyi leaves city ownership & faction garrisons intact OK');
}

// 12. Audit P1 #4: Rebuilding on razed town_quwo anchor yields T1 village (10 hp, no extra T3 town bonus loot)
function testAuditP1QuwoRebuiltSlotIsT1NotT3() {
  const { sim, actorsMgr } = createCtrl();
  const quwo = sim.settlementById.get('town_quwo');
  const army = actorsMgr.mobilizeMilitia(quwo.anchor_id, 45, false);
  assert.strictEqual(actorsMgr.attackVillage('town_quwo').ok, true);
  actorsMgr.combat.enemy.hp = 1;
  actorsMgr.combat.player.hp = 45;
  actorsMgr._tickCombatDay();
  const r1 = actorsMgr.resolvePendingConquest('enslave');
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.majorTownCaptured, true);
  assert.strictEqual(sim.flags.quwoConquered, true);
  assert.strictEqual(quwo.is_reserved_slot, true);

  // Rebuild ordinary T1 village on the same razed town_quwo anchor
  const rebuilt = sim.foundSettlement(quwo.anchor_id, 'neutral', '曲沃废墟新村', 5, { requireWater: false });
  assert.ok(rebuilt && rebuilt.id === 'town_quwo', 'slot id reused geographically');
  assert.notStrictEqual(rebuilt.entityUid, 'town_quwo_0', 'fresh entityUid assigned');
  assert.strictEqual(sim.isOriginalMajorTown(rebuilt), false, 'rebuilt village is NOT original Quwo town');
  const spec = actorsMgr._getSiegeGarrisonSpec(rebuilt);
  assert.strictEqual(spec.expectedHp, 10, `rebuilt T1 garrison hp=${spec.expectedHp} === 10 (not 48!)`);
  assert.strictEqual(spec.fortMult, 1.0, 'rebuilt T1 fortMult === 1.0');

  const grainBefore = sim.resources.grain;
  const expRebuilt = sim.computeRazePlunderPreview(rebuilt);
  const res2 = sim.resolveConquestChoice(rebuilt.id, 'enslave');
  assert.strictEqual(res2.ok, true);
  assert.strictEqual(Boolean(res2.majorTownCaptured), false, 'no second Quwo major town bonus awarded');
  assert.strictEqual(sim.resources.grain, grainBefore + expRebuilt.lootGrain, 'only standard rebuilt village lootGrain granted (never +80 town bonus)');

  console.log('[PASS] Audit P1 #4: Rebuilt village on razed Quwo slot uses T1 (10hp) garrison & no duplicate T3 loot OK');
}

(async () => {
  testReq1MajorCityAndTownSiege();
  await testReq2DesktopDiskPersistenceAcrossPortChange();
  testReq3CorruptSaveAtomicRollbackPreservesSpeed();
  testReq4SeasonEndAutoSaveFullDay();
  testReq5KinTransferNoExternalLaundering();
  testReq6ZeroWealthBlocksEvtTech03Ransom();
  testReq7AutoCaravanRedZoneStrictAvoidAndStrandedAbort();
  testReq8MercRaiderVassalCancelAndLowPopLoss();
  testAuditP0DiskWriteFailurePreservesBackup();
  testAuditP1RedZoneClearedCaravanResumesFullReturn();
  testAuditP1MutualWipeDoesNotPurgeMajorFaction();
  testAuditP1QuwoRebuiltSlotIsT1NotT3();
  console.log('ALL V6.5 FINAL CLOSURE + AUDIT REGRESSION CHECKS (12 ITEMS) PASSED!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
