const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'mvp_web', 'data');
const JS_DIR = path.join(ROOT, 'mvp_web', 'js');

global.window = global;
global.performance = { now: () => 25000 };

function createDomAndStorage() {
  const store = new Map();
  const noop = () => {};
  const parentStub = {
    style: {},
    addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
    querySelectorAll: () => [],
  };
  const makeEl = (id = '') => {
    const listeners = new Map();
    const attrs = {};
    return {
      id,
      parentElement: parentStub,
      style: { setProperty: noop },
      dataset: {},
      className: '',
      classList: {
        _set: new Set(),
        toggle(c, force) {
          if (force === undefined) {
            if (this._set.has(c)) { this._set.delete(c); return false; }
            this._set.add(c); return true;
          }
          if (force) this._set.add(c); else this._set.delete(c);
          return Boolean(force);
        },
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
      attributes: attrs,
      children: [],
      textContent: '',
      innerHTML: '',
      value: id === 'winter-labor-select' ? 'craft' : (id === 'new-pop-slot-select' ? 'farm' : (id === 'talent-role-select' ? 'general' : 'smart')),
      checked: false,
      hidden: false,
      disabled: false,
      title: '',
      clientWidth: 1440,
      clientHeight: 900,
      closest: () => null,
      contains: () => false,
      focus: noop,
      setAttribute(k, v) { attrs[k] = String(v); },
      removeAttribute(k) { delete attrs[k]; },
      getAttribute(k) { return attrs[k] ?? null; },
      appendChild: noop,
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      click() {
        const evt = { stopPropagation: noop, target: this, currentTarget: this };
        if (typeof this.onclick === 'function') this.onclick(evt);
        for (const fn of [...(listeners.get('click') || [])]) fn(evt);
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
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
    };
  };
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
    querySelector: () => null,
    addEventListener: noop,
  };
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  global.HedongStorage = {
    getItem: (k) => global.localStorage.getItem(k),
    setItem: (k, v) => { global.localStorage.setItem(k, v); return true; },
    removeItem: (k) => global.localStorage.removeItem(k),
  };
  global.window.addEventListener = noop;
  global.window.removeEventListener = noop;
  global.Audio = class {
    constructor() { this.loop = false; this.volume = 0; this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    addEventListener() {}
  };
  global.Image = class {
    set src(_) { if (this.onload) setImmediate(this.onload); }
  };
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = noop;
  return { store, els };
}

const { store, els } = createDomAndStorage();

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

function createFoundedGame() {
  store.clear();
  els.clear();
  const ctrl = global.HedongHUD.createGameController('farm', 'easy');
  const cand = ctrl.sim.findBestFoundingCandidate();
  assert.ok(cand, 'expected valid founding candidate');
  const ps = ctrl.sim.foundSettlement(cand, 'player');
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: true });
  ctrl.refreshAll();
  return { ...ctrl, ps };
}

function test1DirectDomainBlockedInLogicAndHud() {
  const { sim, renderer, refreshAll } = createFoundedGame();
  sim.prestige = 600;
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();
  if (!sim.tech.unlocked.includes('tech_pol_4')) sim.tech.unlocked.push('tech_pol_4');

  const directJ = sim.settlementById.get('v_yishi');
  const directQ = sim.settlementById.get('v_gujiang');
  assert.strictEqual(directJ.subType, 'direct');
  assert.strictEqual(directQ.subType, 'direct');
  sim.settlementRelations[directJ.id] = 95;
  sim.settlementRelations[directQ.id] = 95;

  const chkJ = sim.canVassalizePeacefully(directJ.id);
  assert.strictEqual(chkJ.ok, false);
  assert.strictEqual(chkJ.track, 'direct');
  assert.strictEqual(chkJ.reason, '系【解邑城】直辖腹心，不可直接招安');

  const chkQ = sim.canVassalizePeacefully(directQ);
  assert.strictEqual(chkQ.ok, false);
  assert.strictEqual(chkQ.track, 'direct');
  assert.strictEqual(chkQ.reason, '系【曲沃邑】直辖腹心，不可直接招安');

  const execJ = sim.vassalizePeacefully(directJ.id);
  const execQ = sim.vassalizeVillagePeacefully(directQ.id);
  assert.strictEqual(execJ.ok, false);
  assert.strictEqual(execQ.ok, false);
  assert.strictEqual(directJ.owner, 'jieyi');
  assert.strictEqual(directQ.owner, 'quwo');

  renderer.selectedProvId = directJ.anchor_id;
  sim.revealAroundProvs([directJ.anchor_id], 1);
  refreshAll();
  const btn = els.get('btn-vassalize-npc');
  const hint = els.get('npc-vassal-hint');
  assert.strictEqual(btn.disabled, true, 'direct village vassalize button must be disabled');
  assert.ok(btn.textContent.includes('直辖腹心不可招安'), `unexpected button text: ${btn.textContent}`);
  assert.strictEqual(hint.hidden, false, 'direct hint box must be visible');
  assert.strictEqual(hint.textContent, '系【解邑城】直辖腹心，须待其饥荒叛立或武力夺取');
  assert.strictEqual(btn.getAttribute('aria-describedby'), 'npc-vassal-hint');

  console.log('[PASS] Assertion 1: Direct domains (Jieyi & Quwo) strictly blocked from peaceful vassalization & HUD explains why');
}

function test2NominalPoachRequiresPlus40PrestigeAndDropsFavorNegative() {
  const { sim, renderer, refreshAll } = createFoundedGame();
  if (!sim.tech.unlocked.includes('tech_pol_4')) sim.tech.unlocked.push('tech_pol_4');
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();

  const nomJ = sim.settlementById.get('v_gengyi');
  const nomQ = sim.settlementById.get('v_baishe');
  const neu = sim.settlementById.get('v_pujin');
  assert.strictEqual(nomJ.subType, 'nominal');
  assert.strictEqual(nomQ.subType, 'nominal');
  assert.strictEqual(neu.subType, 'neutral');
  if ((neu.households || 0) <= 15) neu.households = 22;
  if ((nomJ.households || 0) <= 15) nomJ.households = 22;

  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(neu), 80, 'neutral T1 (>15 hh) threshold remains 80');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold(nomJ), 120, 'nominal T1 (>15 hh) threshold adds +40 -> 120');
  assert.strictEqual(sim.getPeaceVassalPrestigeThreshold({ id: 'weak_nom', tier: 1, households: 12, subType: 'nominal', protectorId: 'cap_jieyi' }), 100, 'weak nominal threshold adds +40 -> 100');

  sim.settlementRelations[nomJ.id] = 80;
  sim.settlementRelations[nomQ.id] = 80;
  sim.prestige = 100;

  const chkLow = sim.canVassalizePeacefully(nomJ.id);
  assert.strictEqual(chkLow.ok, false, '100 prestige cannot poach nominal T1 requiring 120');
  assert.strictEqual(chkLow.track, 'nominal');
  assert.strictEqual(chkLow.prestigeReq, 120);

  sim.revealAroundProvs([nomJ.anchor_id, neu.anchor_id], 1);
  renderer.selectedProvId = nomJ.anchor_id;
  refreshAll();
  const btn = els.get('btn-vassalize-npc');
  const hint = els.get('npc-vassal-hint');
  assert.strictEqual(hint.hidden, false, 'nominal warning banner must be visible');
  assert.ok(hint.textContent.includes('挖角【解邑城】庇护之邑') && hint.textContent.includes('-75'), `unexpected warning text: ${hint.textContent}`);
  assert.ok(btn.textContent.includes('120'), `button should show 120 prestige req: ${btn.textContent}`);

  // Neutral check: hide hint when viewing neutral village
  renderer.selectedProvId = neu.anchor_id;
  refreshAll();
  assert.strictEqual(hint.hidden, true, 'hint hidden on neutral village');
  assert.strictEqual(btn.getAttribute('aria-describedby'), null);

  // Poach nomJ with >= 120 prestige -> Jieyi favor 30 - 75 = -45
  sim.prestige = 125;
  const relJBefore = sim.getSettlementRelScore('cap_jieyi');
  assert.strictEqual(relJBefore, 30);
  const resJ = sim.vassalizePeacefully(nomJ.id);
  assert.strictEqual(resJ.ok, true);
  assert.strictEqual(nomJ.owner, 'player');
  assert.strictEqual(nomJ.subType, 'vassal');
  assert.strictEqual(nomJ.protectorId, null);
  assert.strictEqual(sim.getSettlementRelScore('cap_jieyi'), -45, 'Jieyi favor dropped by 75 into negative territory (30 -> -45)');
  assert.strictEqual(sim.aiSuzerainState.cap_jieyi?.poachedVassalGrudge, true);
  assert.ok(sim.lastToast && sim.lastToast.msg.includes('-75'), 'warning toast emitted on poach');

  // Poach nomQ -> Quwo favor 10 - 75 = -65
  const relQBefore = sim.getSettlementRelScore('town_quwo');
  assert.strictEqual(relQBefore, 10);
  const resQ = sim.vassalizeVillagePeacefully(nomQ.id);
  assert.strictEqual(resQ.ok, true);
  assert.strictEqual(sim.getSettlementRelScore('town_quwo'), -65, 'Quwo favor dropped by 75 into negative territory (10 -> -65)');
  assert.strictEqual(sim.aiSuzerainState.town_quwo?.poachedVassalGrudge, true);

  console.log('[PASS] Assertion 2: Nominal poach +40 prestige, -75 negative favor drop, grudge & UI warning verified');
}

function test3AiSuzerainFabricatesCbAndDispatchesPunitiveWar() {
  const { sim, actorsMgr } = createFoundedGame();
  if (!sim.tech.unlocked.includes('tech_pol_4')) sim.tech.unlocked.push('tech_pol_4');
  sim.households.core = 65;
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 3000;
  sim.resources.salt = 400;
  sim.prestige = 200;

  const nomJ = sim.settlementById.get('v_gengyi');
  sim.settlementRelations[nomJ.id] = 85;
  assert.strictEqual(sim.vassalizePeacefully(nomJ.id).ok, true);
  assert.strictEqual(sim.getSettlementRelScore('cap_jieyi'), -45);

  const pwr = sim.getFactionPowerComparison('cap_jieyi');
  assert.strictEqual(pwr.aiStronger, true, `Jieyi power (${pwr.aiPower}) must exceed player power (${pwr.playerPower})`);

  const capJ = sim.settlementById.get('cap_jieyi');
  sim.ensureSettlementStock(capJ).grain = 600;
  capJ.crisisState = null;

  const origRandom = Math.random;
  Math.random = () => 0.1; // ensure probabilistic triggers fire deterministically in test
  try {
    // Season 1: AI starts 30-day CB fabrication
    sim.settleSeason();
    const st = sim.aiSuzerainState.cap_jieyi;
    assert.ok(st && st.cbFabrication, 'Jieyi starts 30-day CB fabrication when rel <= -40 and stronger');
    assert.strictEqual(st.cbAgainstPlayer, null, 'CB not granted until 30 days complete');

    // Step 30 days -> CB completes & alerts player
    let cbCompleted = false;
    for (let d = 0; d < 35; d += 1) {
      sim.totalDays += 1;
      const tm = sim.stepDailyTimers();
      if (tm.completedAiCbs && tm.completedAiCbs.includes('cap_jieyi')) {
        cbCompleted = true;
        break;
      }
    }
    assert.strictEqual(cbCompleted, true, '30-day AI CB fabrication completes via stepDailyTimers');
    const aiCb = sim.getAiCasusBelliAgainstPlayer('cap_jieyi');
    assert.ok(aiCb && aiCb.remainingDays >= 355, 'AI suzerain granted 360-day CB against player');
    assert.ok(sim.events[0].includes('因与我方交恶日深，已罗织罪名传檄生衅，恐将兴师问罪！'), `unexpected CB alert chronicle: ${sim.events[0]}`);
    assert.ok(sim.lastToast && sim.lastToast.msg.includes('传檄生衅'), 'crisis toast pushed on AI CB completion');
    assert.strictEqual(sim.diplomacy.jieyi === 'hostile', false, 'not hostile yet until war dispatch season');

    // Next season: rel (-45 <= -40) + CB + stronger -> formal war declaration + dispatch queue
    sim.settleSeason();
    assert.strictEqual(sim.diplomacy.jieyi, 'hostile', 'Jieyi formally declares war and flips hostile');
    assert.ok(sim.pendingAiWarDispatches.length >= 1, 'punitive expedition queued');

    actorsMgr.stepDay();
    const jieyiHostiles = actorsMgr.actors.filter((a) => a.faction === 'jieyi' && a.role === 'hostile' && a.targetSettlementId);
    assert.ok(jieyiHostiles.length >= 1, 'Jieyi punitive army dispatched on stepDay()');
    const unit = jieyiHostiles[0];
    assert.strictEqual(unit.targetSettlementId, nomJ.id, 'punitive force prioritizes poached vassal target');
    const startProv = unit.provId;
    assert.ok(Array.isArray(unit.path) && unit.path.length > 0, 'punitive force has valid A* path to target');

    for (let i = 0; i < 6; i += 1) {
      actorsMgr.stepDay();
    }
    assert.notStrictEqual(unit.provId, startProv, 'punitive force marches southward toward player territory');
  } finally {
    Math.random = origRandom;
  }

  console.log('[PASS] Assertion 3: AI suzerain 30d CB fabrication -> 360d CB alert -> formal war & punitive expedition verified');
}

function test4DirectVillageRebellionByFamineAndSuzerainCollapse() {
  const { sim } = createFoundedGame();
  if (!sim.tech.unlocked.includes('tech_pol_4')) sim.tech.unlocked.push('tech_pol_4');
  sim.resources.grain = 3000;
  sim.resources.salt = 400;
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();

  const directJ = sim.settlementById.get('v_yishi');
  assert.strictEqual(directJ.subType, 'direct');

  // Starve directJ twice with zero wealth so self-rescue market purchase cannot save it
  const origRandom = Math.random;
  Math.random = () => 0.1;
  try {
    // Move to winter so harvest seasonShare = 0.05 (near 0)
    sim.seasonIndex = 2; // settleSeason transitions to winter (3)
    directJ.stock = { grain: 0, salt: 0, wealth: 0, wood: 0 };
    sim.settleSeason();
    assert.strictEqual(directJ.famineCrisisStreak, 1, 'first famine season increments streak to 1');
    assert.strictEqual(directJ.subType, 'direct', 'single famine season does not rebel yet');

    // Second famine season -> winter->spring (or spring if small) Keep harvest minimal by staying winter before settleSeason
    sim.seasonIndex = 2;
    directJ.stock = { grain: 0, salt: 0, wealth: 0, wood: 0 };
    sim.settleSeason();

    assert.strictEqual(directJ.subType, 'neutral', 'after 2 famine seasons + 35% roll, direct village rebels to neutral');
    assert.strictEqual(directJ.affiliation, 'neutral');
    assert.strictEqual(directJ.protectorId, null);
    assert.strictEqual(directJ.owner, 'neutral');
    assert.ok(sim.events.some((e) => e.includes(`【${directJ.name}】苦于连年饥馑、宗主不救，逐出城吏自立为乡！`)), 'chronicle broadcasts direct rebellion message');

    // Rebelled village is now eligible for standard neutral peaceful vassalization
    sim.prestige = 160;
    sim.settlementRelations[directJ.id] = 80;
    assert.strictEqual(sim.canVassalizePeacefully(directJ.id).ok, true, 'newly independent village can be peacefully vassalized');
    assert.strictEqual(sim.vassalizePeacefully(directJ.id).ok, true);

    // Part 4B: Suzerain collapse triggers direct rebellion even without famine
    const quwo = sim.settlementById.get('town_quwo');
    const directQ = sim.settlementById.get('v_gujiang');
    quwo.owner = 'player';
    sim.diplomacy.quwo = 'conquered';
    directQ.stock = { grain: 400, salt: 40, wealth: 60, wood: 60 };
    sim.settleSeason();
    assert.strictEqual(directQ.subType, 'neutral', 'Quwo direct village rebels to neutral when Quwo falls');
    assert.strictEqual(directQ.affiliation, 'neutral');
  } finally {
    Math.random = origRandom;
  }

  console.log('[PASS] Assertion 4: Direct village 2-season famine & suzerain collapse rebellion -> neutral -> peaceful vassalization verified');
}

function test5NegativeFavorPersistenceAndV74cSaveCompat() {
  const { sim } = createFoundedGame();
  if (!sim.tech.unlocked.includes('tech_pol_4')) sim.tech.unlocked.push('tech_pol_4');
  sim.prestige = 200;
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();

  sim.settlementRelations.v_gengyi = 85;
  assert.strictEqual(sim.vassalizePeacefully('v_gengyi').ok, true);
  sim.ensureAiSuzerainState('cap_jieyi').cbAgainstPlayer = { reason: '窃邑违礼 · 兴师问罪', expireDay: 400, source: 'ai_fabricate' };
  const directJ = sim.settlementById.get('v_yishi');
  directJ.famineCrisisStreak = 1;

  const exported = sim.exportState();
  assert.strictEqual(exported.version, 'v7.2');
  assert.strictEqual(exported.settlementRelations.cap_jieyi, -45);
  assert.strictEqual(exported.aiSuzerainState.cap_jieyi.poachedVassalGrudge, true);

  // Full roundtrip into fresh SimEngine
  const sim2 = new global.HedongSim.SimEngine(global.BALANCE_CONFIG_V5, global.PROVINCES_V5_META);
  assert.strictEqual(sim2.importState(JSON.parse(JSON.stringify(exported))), true);
  assert.strictEqual(sim2.getSettlementRelScore('cap_jieyi'), -45, 'negative favor preserved across save/load');
  assert.strictEqual(sim2.aiSuzerainState.cap_jieyi.poachedVassalGrudge, true, 'grudge flag preserved');
  assert.ok(sim2.getAiCasusBelliAgainstPlayer('cap_jieyi'), 'AI CB preserved across save/load');
  assert.strictEqual(sim2.settlementById.get('v_yishi').famineCrisisStreak, 1, 'famineCrisisStreak preserved');

  // Backward compat: strip V7.4d fields (simulating v7.4c save) while retaining negative relation
  const v74cLegacy = JSON.parse(JSON.stringify(exported));
  delete v74cLegacy.aiSuzerainState;
  delete v74cLegacy.pendingAiWarDispatches;
  delete v74cLegacy.cachedTroopCounts;
  for (const st of v74cLegacy.settlementsState) {
    delete st.famineCrisisStreak;
    delete st.affiliation;
    delete st.poachedVassalGrudge;
    delete st.formerSuzerainId;
  }
  const sim3 = new global.HedongSim.SimEngine(global.BALANCE_CONFIG_V5, global.PROVINCES_V5_META);
  assert.strictEqual(sim3.importState(v74cLegacy), true, 'v7.4c save imports cleanly without V7.4d fields');
  assert.strictEqual(sim3.getSettlementRelScore('cap_jieyi'), -45, 'legacy negative relation preserved');
  assert.deepStrictEqual(sim3.aiSuzerainState, {});

  console.log('[PASS] Assertion 5: Negative favor, AI suzerain state & v7.4c backward-compatible save/load verified');
}

function test6CloseSurpriseAttackTerrainAndTroopGates() {
  const { sim, actorsMgr, renderer, refreshAll } = createFoundedGame();
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  assert.ok(target, 'expected neutral settlement');
  sim.revealAroundProvs([target.anchor_id], 2);

  // Locate two distinct passable tiles within 2 steps of target.anchor_id; normalize terrain for deterministic gate check
  const d2Map = sim.bfsGraphDist([target.anchor_id], false, 2);
  const d2Passable = [...d2Map.keys()].filter((id) => id !== target.anchor_id && sim.provById.get(id)?.passable);
  assert.ok(d2Passable.length >= 2, 'target must have at least 2 passable neighbor tiles');
  const openTile = sim.provById.get(
    d2Passable.find((id) => {
      const p = sim.provById.get(id);
      return !p.settlement_id && (p.terrain_id === 0 || p.terrain_id === 1);
    }) || d2Passable[0]
  );
  const coverTile = sim.provById.get(
    d2Passable.find((id) => {
      const p = sim.provById.get(id);
      return id !== openTile.id && !p.settlement_id && p.terrain_id >= 2 && p.terrain_id <= 5;
    }) || d2Passable.find((id) => id !== openTile.id)
  );
  assert.ok(openTile && coverTile && openTile.id !== coverTile.id);
  openTile._origTid = openTile.terrain_id;
  coverTile._origTid = coverTile.terrain_id;
  openTile.terrain_id = 0;
  coverTile.terrain_id = 3;

  sim.households.core = 50;
  sim.reconcileHouseholdsAndLabor();
  const army = actorsMgr.mobilizeMilitia(openTile.id, 30, false); // > 20 men
  assert.ok(army && army.hp === 30);

  // > 20 men on open plain (terrain_id 0/1) -> close surprise strictly disabled with exact reason
  const openChk = actorsMgr.canLaunchCloseSurpriseAttack(army, target);
  assert.strictEqual(openChk.ok, false, '>20 men on open plain cannot launch close surprise');
  assert.strictEqual(openChk.reason, '大军列阵平地无处藏形，仅可正面宣战攻伐');
  const blockedRes = actorsMgr.attackVillage(target.id, { mode: 'surprise' });
  assert.strictEqual(blockedRes.ok, false);
  assert.strictEqual(blockedRes.reason, '大军列阵平地无处藏形，仅可正面宣战攻伐');

  // Verify HUD disables surprise button & displays exact explanation
  renderer.selectedProvId = target.anchor_id;
  actorsMgr.selectedActorId = army.id;
  refreshAll();
  assert.strictEqual(els.get('btn-surprise-village').hidden, false);
  assert.strictEqual(els.get('btn-surprise-village').disabled, true);
  assert.ok(els.get('surprise-war-warning').textContent.includes('大军列阵平地无处藏形，仅可正面宣战攻伐'));

  // Cover tile (terrain_id 2..5) enables close surprise even with > 20 men
  army.provId = coverTile.id;
  const coverChk = actorsMgr.canLaunchCloseSurpriseAttack(army, target);
  assert.strictEqual(coverChk.ok, true, '>20 men in hills/forest cover can launch close surprise');
  assert.strictEqual(coverChk.hasTerrainCover, true);

  // Or ambush buff enables close surprise
  army.provId = openTile.id;
  army.ambush = true;
  army.ambushDaysLeft = 2;
  assert.strictEqual(actorsMgr.canLaunchCloseSurpriseAttack(army, target).ok, true, 'ambush buff allows surprise');
  army.ambush = false;
  army.ambushDaysLeft = 0;

  // Or <= 20 men light force on open plain enables close surprise
  army.hp = 18;
  const lightChk = actorsMgr.canLaunchCloseSurpriseAttack(army, target);
  assert.strictEqual(lightChk.ok, true, '<=20 light troop raid allowed even on open plain');
  assert.strictEqual(lightChk.isLightForce, true);

  if (openTile._origTid !== undefined) openTile.terrain_id = openTile._origTid;
  if (coverTile._origTid !== undefined) coverTile.terrain_id = coverTile._origTid;
  console.log('[PASS] Assertion 6: Close surprise gates (>20 open plain blocked, cover/ambush/<=20 light force allowed & HUD synced)');
}

function test7BorderLoiterAlertLocksOutSurprise() {
  const { sim, actorsMgr } = createFoundedGame();
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  assert.ok(target);
  const intrudeTileId = target.tiles.find((tid) => tid !== target.anchor_id) || target.anchor_id;
  const pr = sim.provById.get(intrudeTileId);
  const origTid = pr.terrain_id;
  pr.terrain_id = 3; // give forest cover so only loiter alert can block surprise!

  sim.households.core = 50;
  sim.reconcileHouseholdsAndLabor();
  const army = actorsMgr.mobilizeMilitia(intrudeTileId, 21, false);
  assert.ok(army);

  // Day 1 loiter: tolerated cleanly (borderLoiterDays === 1)
  actorsMgr.stepDay();
  assert.strictEqual(target.borderLoiterDays, 1);
  assert.ok((target.alertedUntilDay || 0) <= sim.totalDays, 'Day 1 loiter does not alert yet');
  assert.strictEqual(actorsMgr.canLaunchCloseSurpriseAttack(army, target).ok, true);

  // Day 2 loiter (> 1 day): triggers 15-day alert lock + chronicle/toast
  sim.totalDays += 1;
  actorsMgr.stepDay();
  assert.strictEqual(target.borderLoiterDays, 2);
  assert.strictEqual(target.alertedUntilDay, sim.totalDays + 15);
  const expectedMsg = `【${target.name}】巡山猎户察觉村心近郊有大军停驻，全村闭栅戒备。`;
  assert.ok(sim.events.some((e) => e.includes(expectedMsg)), 'chronicle logs border loiter alert');
  assert.ok(sim.lastToast && sim.lastToast.msg.includes(expectedMsg), 'toast displays border loiter alert');

  const blocked = actorsMgr.canLaunchCloseSurpriseAttack(army, target);
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(blocked.blockedByAlert, true);
  assert.strictEqual(actorsMgr.attackVillage(target.id, { mode: 'surprise' }).ok, false);

  // Alert state persists across save/load
  const saved = sim.exportState();
  const sim2 = new global.HedongSim.SimEngine(global.BALANCE_CONFIG_V5, global.PROVINCES_V5_META);
  assert.strictEqual(sim2.importState(JSON.parse(JSON.stringify(saved))), true);
  assert.strictEqual(sim2.settlementById.get(target.id).alertedUntilDay, target.alertedUntilDay);

  pr.terrain_id = origTid;
  console.log('[PASS] Assertion 7: Border loitering >1 day sets 15-day village alert lockout & persists');
}

function test8FormalVsSurpriseWarJustificationPenalties() {
  const { sim, actorsMgr } = createFoundedGame();
  sim.households.core = 50;
  sim.reconcileHouseholdsAndLabor();

  const allCandidates = sim.settlements
    .filter((s) => !s.is_reserved_slot && s.owner !== 'player' && s.hierarchy !== 'city' && s.hierarchy !== 'town' && !sim.isWarJustificationExempt(s))
    .sort((a, b) => {
      const rank = (x) => (x.subType === 'nominal' ? 0 : (x.subType === 'neutral' ? 1 : 2));
      return rank(a) - rank(b);
    });
  assert.ok(allCandidates.length >= 6, 'need >=6 non-exempt rural villages');

  // Helper to locate a target village with a non-player non-bandit neutral/nominal neighbor within 8 BFS tiles
  function pickTargetWithNearby(candidates, excludedIds = new Set()) {
    for (const cand of candidates) {
      if (excludedIds.has(cand.id) || sim.isWarJustificationExempt(cand)) continue;
      const d8 = sim.bfsGraphDist([cand.anchor_id], true, 8);
      const near = sim.settlements.find((other) => (
        !other.is_reserved_slot
        && other.owner !== 'player'
        && other.kind !== 'bandit'
        && !sim.isWarJustificationExempt(other)
        && other.id !== cand.id
        && !excludedIds.has(other.id)
        && (other.subType === 'neutral' || other.subType === 'nominal')
        && other.tiles.some((tid) => d8.has(tid))
      ));
      if (near) return { target: cand, near };
    }
    return null;
  }

  // Case A: Formal war WITH Casus Belli -> 0 prestige, 0 stability, 0 nearby favor loss
  const pairA = pickTargetWithNearby(allCandidates);
  assert.ok(pairA, 'expected village with neutral/nominal neighbor within 8 tiles');
  sim.prestige = 200;
  sim.stability = 80;
  const nearARelPre = sim.getSettlementRelScore(pairA.near.id);
  sim.grantCasusBelli(pairA.target.id, '疆界争讼', 360, 'test');

  const evFormalCb = sim.evaluateWarJustification(pairA.target, { isSurprise: false });
  assert.strictEqual(evFormalCb.prestigeDelta, 0);
  assert.strictEqual(evFormalCb.stabilityDelta, 0);
  assert.strictEqual(evFormalCb.nearbyRelDelta, 0);

  const farAnchor = sim.provById.get(sim.settlementById.get(sim.playerSettlementId).anchor_id);
  const armyA = actorsMgr.mobilizeMilitia(farAnchor.id, 25, false);
  const atkFormal = actorsMgr.attackVillage(pairA.target.id, { mode: 'formal' });
  assert.strictEqual(atkFormal.ok, true);
  assert.strictEqual(atkFormal.isSurprise, false);
  assert.strictEqual(sim.prestige, 200, 'CB formal war preserves prestige (0 loss)');
  assert.strictEqual(sim.stability, 80, 'CB formal war preserves stability (0 loss)');
  assert.strictEqual(sim.getSettlementRelScore(pairA.near.id), nearARelPre, 'CB formal war preserves neighbor favor');
  actorsMgr.combats = [];
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.id !== armyA.id);

  // Case B: Close surprise WITH Casus Belli -> still costs -15 prestige, -8 stability, -12 nearby neutral/nominal favor
  const usedIds = new Set([pairA.target.id, pairA.near.id]);
  const pairB = pickTargetWithNearby(allCandidates, usedIds);
  assert.ok(pairB, 'expected second village pair for CB surprise check');
  const d2B = sim.bfsGraphDist([pairB.target.anchor_id], false, 2);
  const closeTileB = [...d2B.keys()].find((tid) => tid !== pairB.target.anchor_id && sim.provById.get(tid)?.passable) || pairB.target.anchor_id;
  const armyB = actorsMgr.mobilizeMilitia(closeTileB, 16, false); // <= 20 light force
  sim.prestige = 200;
  sim.stability = 80;
  const nearBRelPre = sim.getSettlementRelScore(pairB.near.id);
  sim.grantCasusBelli(pairB.target.id, '疆界争讼', 360, 'test');

  const evSurpCb = sim.evaluateWarJustification(pairB.target, { isSurprise: true });
  assert.strictEqual(evSurpCb.prestigeDelta, -15);
  assert.strictEqual(evSurpCb.stabilityDelta, -8);
  assert.strictEqual(evSurpCb.nearbyRelDelta, -12);

  const atkSurpCb = actorsMgr.attackVillage(pairB.target.id, { mode: 'surprise' });
  assert.strictEqual(atkSurpCb.ok, true);
  assert.strictEqual(atkSurpCb.isSurprise, true);
  assert.strictEqual(sim.prestige, 185, 'CB close surprise deducts -15 prestige');
  assert.strictEqual(sim.stability, 72, 'CB close surprise deducts -8 stability');
  assert.strictEqual(sim.getSettlementRelScore(pairB.near.id), nearBRelPre - 12, 'CB close surprise deducts -12 nearby neutral/nominal favor');
  actorsMgr.combats = [];
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.id !== armyB.id);

  // Case C: Close surprise WITHOUT Casus Belli -> costs -30 prestige, -15 stability, -20 nearby village favor
  usedIds.add(pairB.target.id);
  usedIds.add(pairB.near.id);
  const pairC = pickTargetWithNearby(allCandidates, usedIds);
  assert.ok(pairC, 'expected third neutral pair for unjustified surprise check');
  const d2C = sim.bfsGraphDist([pairC.target.anchor_id], false, 2);
  const closeTileC = [...d2C.keys()].find((tid) => tid !== pairC.target.anchor_id && sim.provById.get(tid)?.passable) || pairC.target.anchor_id;
  const armyC = actorsMgr.mobilizeMilitia(closeTileC, 16, false);
  sim.prestige = 200;
  sim.stability = 80;
  const nearCRelPre = sim.getSettlementRelScore(pairC.near.id);

  const evSurpNoCb = sim.evaluateWarJustification(pairC.target, { isSurprise: true });
  assert.strictEqual(evSurpNoCb.prestigeDelta, -30);
  assert.strictEqual(evSurpNoCb.stabilityDelta, -15);
  assert.strictEqual(evSurpNoCb.nearbyRelDelta, -20);

  const atkSurpNoCb = actorsMgr.attackVillage(pairC.target.id, { mode: 'surprise' });
  assert.strictEqual(atkSurpNoCb.ok, true);
  assert.strictEqual(sim.prestige, 170, 'Unjustified close surprise deducts -30 prestige');
  assert.strictEqual(sim.stability, 65, 'Unjustified close surprise deducts -15 stability');
  assert.strictEqual(sim.getSettlementRelScore(pairC.near.id), nearCRelPre - 20, 'Unjustified close surprise deducts -20 nearby village favor');

  console.log('[PASS] Assertion 8: Formal vs surprise war justification split (CB formal=0, CB surprise=-15/-8/-12, No-CB surprise=-30/-15/-20)');
}

function test9ConvergedSurpriseBonusAndRoadScoutRelay() {
  // Part 9A: Close surprise Day 1 attack bonus = +20% (not +35%) & enemy initial morale = -12
  const { sim, actorsMgr } = createFoundedGame();
  const origRandom = Math.random;
  Math.random = () => 0.5; // deterministic 1.0x roll in combat casualties
  try {
    const plainProv = [...sim.provById.values()].find((p) => p.passable && p.combat_terrain_key === 'terr_plains')
      || [...sim.provById.values()].find((p) => p.passable && (p.terrain_id === 0 || p.terrain_id === 1));
    assert.ok(plainProv);

    const pBase = { id: 'p_base', name: '常阵队', faction: 'player', role: 'player_army', unitKey: 'unit_militia_wood', provId: plainProv.id, hp: 50, maxHp: 50, morale: 60, maxMorale: 70, path: [], ambush: false };
    const eBase = { id: 'e_base', name: '常阵敌', faction: 'neutral', role: 'hostile', unitKey: 'unit_militia_wood', provId: plainProv.id, hp: 50, maxHp: 50, morale: 60, maxMorale: 60, path: [] };
    actorsMgr.actors.push(pBase, eBase);
    // Use unit stats with single attack = 10 & neutral morale 60 (1.0x) to distinguish 1.0 (loss=5) vs 1.20 (loss=6) vs 1.35 (loss=7) cleanly
    sim.keyIndex.unit_militia_wood['单人攻击'] = 10;
    actorsMgr._startCombat(pBase, eBase, { surpriseAttack: false });
    const cbBase = actorsMgr.combats[0];
    assert.strictEqual(cbBase.enemy.morale, 60, 'normal combat does not reduce enemy initial morale');
    actorsMgr._tickSingleCombatDay(cbBase);
    const baseEnemyLoss = cbBase.totalEnemyKIA;
    assert.strictEqual(baseEnemyLoss, 5, 'baseline 50*10/100 = 5 KIA on Day 1');

    // Reset combat & verify pure close surprise
    actorsMgr.combats = [];
    const pSurp = { id: 'p_surp', name: '奇袭队', faction: 'player', role: 'player_army', unitKey: 'unit_militia_wood', provId: plainProv.id, hp: 50, maxHp: 50, morale: 60, maxMorale: 70, path: [], ambush: false };
    const eSurp = { id: 'e_surp', name: '受袭敌', faction: 'neutral', role: 'hostile', unitKey: 'unit_militia_wood', provId: plainProv.id, hp: 50, maxHp: 50, morale: 60, maxMorale: 60, path: [] };
    actorsMgr.actors.push(pSurp, eSurp);
    actorsMgr._startCombat(pSurp, eSurp, { surpriseAttack: true });
    const cbSurp = actorsMgr.combats[0];
    assert.strictEqual(cbSurp.enemy.morale, 48, 'close surprise lowers enemy initial morale by exact -12 (60 -> 48)');
    // Restore eSurp morale to 60 only so morSpec stays identical when isolating +20% vs +35% attack modifier
    cbSurp.enemy.morale = 60;
    actorsMgr._tickSingleCombatDay(cbSurp);
    assert.strictEqual(cbSurp.totalEnemyKIA, 6, 'close surprise Day 1 yields +20% attack (6 KIA vs 5 base and NOT 7 from +35%)');
  } finally {
    Math.random = origRandom;
  }

  // Part 9B: Reporting hunter scout stepping onto official road (isRoad / is_official_road) immediately relays report
  const gRoad = createFoundedGame();
  const yishi = gRoad.sim.settlementById.get('v_yishi');
  const jieyiAnchorId = gRoad.sim.settlementById.get('cap_jieyi').anchor_id;
  let roadProv = null;
  let nonRoadAdjId = null;
  for (const candP of gRoad.sim.provById.values()) {
    if (!candP.passable || !candP.is_official_road) continue;
    const adj = (candP.neighbors || []).find((nb) => {
      const p = gRoad.sim.provById.get(nb.id);
      return nb.crossing !== 'river' && p && p.passable && !p.is_official_road && p.id !== jieyiAnchorId;
    });
    if (adj) {
      roadProv = candP;
      nonRoadAdjId = adj.id;
      break;
    }
  }
  assert.ok(roadProv && nonRoadAdjId && yishi);
  const startId = nonRoadAdjId;
  const hScout = {
    id: 'test_road_relay_scout',
    name: '猗氏猎户斥候',
    faction: 'jieyi',
    role: 'hunter_scout',
    homeSettlementId: yishi.id,
    provId: startId,
    hp: 6,
    maxHp: 6,
    morale: 75,
    maxMorale: 75,
    hostileToPlayer: true,
    scoutState: 'reporting_town',
    reportBadge: '报',
    escapeDelayDays: 0,
    path: [roadProv.id, gRoad.sim.settlementById.get('cap_jieyi').anchor_id],
    stepProgress: 0.9,
  };
  gRoad.actorsMgr.actors.push(hScout);
  gRoad.actorsMgr.stepDay();
  assert.strictEqual(yishi.scoutReportedToTown, true, 'stepping reporting_town scout onto official road relays alert immediately');
  assert.strictEqual(gRoad.sim.diplomacy.jieyi, 'hostile', 'Jieyi flips hostile via official road relay');

  // Part 9C: Entering <=4 tiles of Jieyi/Quwo patrol/scout relays report without touching an official road
  const gVis = createFoundedGame();
  const yishiV = gVis.sim.settlementById.get('v_yishi');
  const qPatrol = gVis.actorsMgr.actors.find((u) => u.id === 'ai_quwo_patrol');
  assert.ok(qPatrol);
  const qDist = gVis.sim.bfsGraphDist([qPatrol.provId], false, 5);
  let tileNear4 = null;
  let tileOutside = null;
  for (const [pid, d] of qDist.entries()) {
    if (d !== 5) continue;
    const pOut = gVis.sim.provById.get(pid);
    if (!pOut || !pOut.passable || pOut.is_official_road || pOut.isRoad) continue;
    for (const nb of pOut.neighbors) {
      if (nb.crossing === 'river') continue;
      if (qDist.get(nb.id) !== 4) continue;
      const pNear = gVis.sim.provById.get(nb.id);
      if (pNear && pNear.passable && !pNear.is_official_road && !pNear.isRoad) {
        tileOutside = pOut;
        tileNear4 = pNear;
        break;
      }
    }
    if (tileNear4 && tileOutside) break;
  }
  if (tileNear4 && tileOutside) {
    qPatrol.path = [];
    qPatrol.patrolTargets = [];
    const vScout = {
      id: 'test_vis_relay_scout',
      name: '猗氏接力猎户',
      faction: 'jieyi',
      role: 'hunter_scout',
      homeSettlementId: yishiV.id,
      provId: tileOutside.id,
      hp: 6,
      maxHp: 6,
      morale: 75,
      maxMorale: 75,
      hostileToPlayer: true,
      scoutState: 'reporting_town',
      reportBadge: '报',
      escapeDelayDays: 0,
      path: [tileNear4.id, gVis.sim.settlementById.get('cap_jieyi').anchor_id],
      stepProgress: 0.9,
    };
    gVis.actorsMgr.actors.push(vScout);
    gVis.actorsMgr.stepDay();
    assert.strictEqual(yishiV.scoutReportedToTown, true, 'entering <=4 tile vision of Quwo/Jieyi patrol relays alert immediately');
  }

  console.log('[PASS] Assertion 9: Close surprise converged (+20% atk, -12 enemy morale) & road/4-tile scout relay verified');
}

function test10HostileBanditAndWildEnemyTotalExemption() {
  const { sim, actorsMgr, renderer, refreshAll } = createFoundedGame();
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();
  sim.prestige = 180;
  sim.stability = 75;

  // 1. Bandit stronghold (v_zhongzuo): huge army >20 on open plains, no CB, close range, loiter alert set -> ZERO penalties & allowed!
  const zz = sim.settlementById.get('v_zhongzuo');
  sim.revealAroundProvs([zz.anchor_id], 2);
  zz.alertedUntilDay = sim.totalDays + 15;
  const openProv = sim.provById.get(zz.tiles.find((tid) => tid !== zz.anchor_id) || zz.anchor_id);
  const origTidZz = openProv.terrain_id;
  openProv.terrain_id = 0;

  const bigArmy = actorsMgr.mobilizeMilitia(openProv.id, 45, false); // >20 men on open plain
  assert.strictEqual(sim.isWarJustificationExempt(zz), true);
  const evZz = sim.evaluateWarJustification(zz, { isSurprise: true });
  assert.strictEqual(evZz.exempt, true);
  assert.strictEqual(evZz.prestigeDelta, 0);
  assert.strictEqual(evZz.stabilityDelta, 0);
  assert.strictEqual(evZz.nearbyRelDelta, 0);
  assert.strictEqual(actorsMgr.canLaunchCloseSurpriseAttack(bigArmy, zz).ok, true);

  // Check HUD shows direct attack button with ZERO red warnings
  renderer.selectedProvId = zz.anchor_id;
  actorsMgr.selectedActorId = bigArmy.id;
  refreshAll();
  assert.strictEqual(els.get('cb-war-warning').hidden, true, 'bandit nest hides CB red penalty warning');
  assert.strictEqual(els.get('btn-surprise-village').hidden, true, 'bandit nest does not split/lock surprise button');
  assert.strictEqual(els.get('btn-attack-village').disabled, false);
  assert.ok(els.get('btn-attack-village').textContent.includes('进攻/清剿【中左匪谷】'));

  const atkZz = actorsMgr.attackVillage(zz.id);
  assert.strictEqual(atkZz.ok, true);
  assert.strictEqual(sim.prestige, 180, 'attacking bandit nest costs 0 prestige');
  assert.strictEqual(sim.stability, 75, 'attacking bandit nest costs 0 stability');
  openProv.terrain_id = origTidZz;
  actorsMgr.combats = [];

  // 2. Already hostile neutral/NPC settlement: close huge army on open plain -> ZERO penalties & allowed!
  const neu = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral');
  sim.revealAroundProvs([neu.anchor_id], 2);
  sim.declareHostilityOnVillage(neu);
  const neuTile = sim.provById.get(neu.tiles.find((tid) => tid !== neu.anchor_id) || neu.anchor_id);
  const origTidN = neuTile.terrain_id;
  neuTile.terrain_id = 1;
  bigArmy.provId = neuTile.id;
  bigArmy.deployedInCombatId = null;

  assert.strictEqual(sim.isWarJustificationExempt(neu), true);
  const evHos = sim.evaluateWarJustification(neu, { isSurprise: true });
  assert.strictEqual(evHos.exempt, true);
  assert.strictEqual(evHos.prestigeDelta, 0);
  assert.strictEqual(evHos.stabilityDelta, 0);
  assert.strictEqual(actorsMgr.canLaunchCloseSurpriseAttack(bigArmy, neu).ok, true);

  renderer.selectedProvId = neu.anchor_id;
  refreshAll();
  assert.strictEqual(els.get('cb-war-warning').hidden, true, 'hostile village hides CB red penalty warning');
  assert.strictEqual(els.get('btn-attack-village').disabled, false);

  const atkHos = actorsMgr.attackVillage(neu.id);
  assert.strictEqual(atkHos.ok, true);
  assert.strictEqual(sim.prestige, 180, 'attacking already hostile settlement costs 0 prestige');
  assert.strictEqual(sim.stability, 75, 'attacking already hostile settlement costs 0 stability');
  neuTile.terrain_id = origTidN;
  actorsMgr.combats = [];

  // 3. Wild hostile units (enemy / bandit / nomad): directly interceptable with 0 prestige/stability cost
  const wildUnit = {
    id: 'wild_exempt_bandit', name: '流窜野寇', faction: 'bandit', role: 'hostile',
    provId: openProv.id, hp: 12, maxHp: 12, morale: 60, maxMorale: 60, path: [],
  };
  actorsMgr.actors.push(wildUnit);
  assert.strictEqual(actorsMgr.canAttackWildActor(wildUnit.id).ok, true);
  const wildRes = actorsMgr.orderAttackActor(wildUnit.id);
  assert.strictEqual(wildRes.ok, true);
  assert.strictEqual(sim.prestige, 180, 'wild enemy intercept costs 0 prestige');
  assert.strictEqual(sim.stability, 75, 'wild enemy intercept costs 0 stability');

  console.log('[PASS] Assertion 10: Ironclad exemption for bandit nest, hostile settlements & wild enemies verified');
}

test1DirectDomainBlockedInLogicAndHud();
test2NominalPoachRequiresPlus40PrestigeAndDropsFavorNegative();
test3AiSuzerainFabricatesCbAndDispatchesPunitiveWar();
test4DirectVillageRebellionByFamineAndSuzerainCollapse();
test5NegativeFavorPersistenceAndV74cSaveCompat();
test6CloseSurpriseAttackTerrainAndTroopGates();
test7BorderLoiterAlertLocksOutSurprise();
test8FormalVsSurpriseWarJustificationPenalties();
test9ConvergedSurpriseBonusAndRoadScoutRelay();
test10HostileBanditAndWildEnemyTotalExemption();

console.log('\nALL V7.4d VERIFICATION CHECKS PASSED (10/10)!');
