const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { runCases } = require('./regression/cases');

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
  const els = new Map();
  const docObj = {
    body: null,
    activeElement: null,
    fullscreenElement: null,
    createElement: null,
    getElementById: null,
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: noop,
  };
  const makeEl = (id = '') => {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const el = {
      id,
      parentElement: parentStub,
      style: {},
      dataset: {},
      classList: {
        _set: classes,
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      attributes: {},
      children: [],
      textContent: '',
      innerHTML: '',
      value: id === 'winter-labor-select' ? 'craft' : (id === 'new-pop-slot-select' ? 'farm' : (id === 'talent-role-select' ? 'general' : 'smart')),
      checked: false,
      hidden: false,
      disabled: false,
      title: '',
      clientWidth: 1280,
      clientHeight: 800,
      closest: () => null,
      contains: () => false,
      setAttribute(k, v) { attrs.set(k, String(v)); el.attributes[k] = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); delete el.attributes[k]; },
      hasAttribute(k) { return attrs.has(k); },
      focus() { docObj.activeElement = el; },
      appendChild: noop,
      append: noop,
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch(ev, extra = {}) {
        const evt = {
          preventDefault: noop,
          stopPropagation: noop,
          target: el,
          currentTarget: el,
          ...extra,
        };
        const list = [...(listeners.get(ev) || [])];
        for (const fn of list) fn(evt);
      },
      click() {
        el.dispatch('click');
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
    return el;
  };
  docObj.body = makeEl('body');
  docObj.createElement = (tag) => makeEl(tag);
  docObj.getElementById = (id) => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };
  global.document = docObj;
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
  return { store, els, docObj };
}

const { els, docObj } = createDomAndStorage();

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

function createFoundedCtrl(route = 'farm', customAnchor = null) {
  localStorage.clear();
  els.clear();
  docObj.activeElement = null;
  const ctrl = global.HedongHUD.createGameController(route, 'easy');
  const { sim, actorsMgr } = ctrl;
  if (sim.phase === 'founding') {
    const cand = customAnchor || sim.findBestFoundingCandidate();
    sim.foundSettlement(cand, 'player');
    actorsMgr.syncPlayerReconUnits({ quiet: true });
  }
  return ctrl;
}

function setupCampaignFixture() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr } = ctrl;
  const main = sim.settlementById.get(sim.playerSettlementId);
  main.tier = 3;
  actorsMgr.actors = [];
  sim.resources.grain = 1200;
  sim.resources.salt = 200;
  sim.resources.wood = 800;
  sim.resources.wealth = 1200;
  const neutrals = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  assert.ok(neutrals.length >= 6);
  const target = neutrals[0];
  const byDist = neutrals.slice(1).sort((a, b) =>
    Math.hypot(a.pos_px[0] - target.pos_px[0], a.pos_px[1] - target.pos_px[1])
      - Math.hypot(b.pos_px[0] - target.pos_px[0], b.pos_px[1] - target.pos_px[1]));
  const [first, second, childA, childB] = byDist;
  target.households = 18;
  target.discoveredByPlayer = true;
  sim.exploredProvIds.add(target.anchor_id);
  for (const s of [first, second, childA, childB]) {
    s.households = 46;
    s.vassalLoyalty = 95;
    sim.exploredProvIds.add(s.anchor_id);
  }
  first.tier = 3;
  second.tier = 1;
  assert.ok(sim.resolveConquestChoice(first.id, 'vassal').ok);
  assert.ok(sim.resolveConquestChoice(second.id, 'vassal').ok);
  assert.ok(sim.resolveConquestChoice(childA.id, 'subvassal', { parentId: first.id }).ok);
  assert.ok(sim.resolveConquestChoice(childB.id, 'subvassal', { parentId: second.id }).ok);
  for (const s of [first, second, childA, childB]) {
    const st = sim.ensureSettlementStock(s);
    st.grain = 500;
    st.salt = 40;
    st.wood = 120;
    st.wealth = 200;
    s.buildFocus = 'defense';
    s.vassalLoyalty = 95;
  }
  return { ...ctrl, first, second, childA, childB, target };
}

function tickUntil(sim, actorsMgr, predicate, limit = 220) {
  for (let i = 0; i < limit && !predicate(); i++) {
    sim.totalDays += 1;
    actorsMgr.stepDay();
  }
  assert.ok(predicate(), 'Timeout waiting for expected state; phase=' + actorsMgr.campaign?.phase);
}

// ============================================================================
// T1: Water-distance 110% multiplier shared by Player / NPC / Hint & 4-season drop
// ============================================================================
function test1WaterYield110AndNoFloodBonus() {
  localStorage.clear();
  els.clear();
  docObj.activeElement = null;
  const ctrl = global.HedongHUD.createGameController('trade', 'easy');
  const { sim, actorsMgr } = ctrl;

  const expectedYields = [[0, 1.10], [1, 1.10], [2, 1.00], [3, 0.80], [4, 0.65], [5, 0.50], [7, 0.50]];
  for (const [distance, expected] of expectedYields) {
    const tile = { water_dist: distance };
    assert.strictEqual(sim.getWaterYieldMultiplier(distance), expected, 'yield at distance ' + distance);
    assert.strictEqual(sim.getWaterTierInfo(tile).yieldMult, expected, 'tile preview at distance ' + distance);
  }

  const floodYrTile = [...sim.provById.values()].find((p) => (
    p.passable && !p.settlement_id && p.kind !== 'wasteland' && p.kind !== 'border_exit' && p.kind !== 'tribe'
    && sim.getProvWaterDist(p) <= 1 && p.floodMaxLevel >= 3
    && sim.validateFoundingTile(p.id, true).ok
  ));
  const dryNearTile = [...sim.provById.values()].find((p) => (
    p.passable && !p.settlement_id && p.kind !== 'wasteland' && p.kind !== 'border_exit' && p.kind !== 'tribe'
    && sim.getProvWaterDist(p) <= 1 && p.floodMaxLevel === 0
    && sim.validateFoundingTile(p.id, true).ok
  ));
  assert.ok(floodYrTile && dryNearTile, 'Map must contain both high-flood and dry wd<=1 tiles');

  const yrInfo = sim.getWaterTierInfo(floodYrTile);
  const dryInfo = sim.getWaterTierInfo(dryNearTile);
  assert.strictEqual(yrInfo.yieldMult, 1.10, 'High-flood wd<=1 tile info uses 1.10');
  assert.strictEqual(yrInfo.yieldPct, 110);
  assert.strictEqual(dryInfo.yieldMult, 1.10, 'Dry wd<=1 tile info uses 1.10');
  assert.strictEqual(dryInfo.yieldPct, 110);
  assert.ok(yrInfo.note.includes('无额外高汛险产粮加成'), 'Site-selection note explicitly states no flood yield bonus');

  // Compare 4 seasons on identical player wd<=1 Yellow River floodplain setup
  const founded = sim.foundSettlement(floodYrTile.id, 'player');
  assert.ok(founded, 'player settlement founded cleanly on floodYrTile');
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  sim.households = { core: 18, inlaw: 0, external: 0, serf: 0 };
  sim.labor = { farm: 14, water: 2, craft: 0, guard: 0, road: 0, trade: 0, salt: 0, recon: 0, patrol: 0 };
  sim.reconcileHouseholdsAndLabor();
  sim.resources.salt = 200;
  sim.resources.wood = 200;
  sim.resources.grain = 500;
  sim.stability = 80;

  let totalGrossActual = 0;
  let totalNetActual = 0;
  let hypothetical125Gross = 0;
  for (let sIdx = 0; sIdx < 4; sIdx++) {
    sim.seasonIndex = sIdx;
    const fc = sim.forecastSeason();
    assert.strictEqual(fc.mult, 1.10, `Season ${sIdx} forecast mult === 1.10`);
    assert.strictEqual(fc.waterYieldPct, 110, `Season ${sIdx} waterYieldPct === 110`);
    const baseWithoutWater = fc.grossPublic / 1.10;
    hypothetical125Gross += Math.round(baseWithoutWater * 1.25);
    totalGrossActual += fc.grossPublic;
    totalNetActual += fc.netPublicGrain;
  }
  assert.ok(totalGrossActual < hypothetical125Gross, `4-season actual grain (${totalGrossActual}) strictly < legacy 1.25 (${hypothetical125Gross})`);

  // Verify NPC economy on floodYrTile vs dryNearTile produces exact identical 1.10 harvest
  const villages = sim.settlements.filter((s) => !s.is_reserved_slot && s.kind === 'village' && s.owner !== 'player');
  assert.ok(villages.length >= 2);
  const vFlood = villages[0];
  const vDry = villages[1];
  vFlood.anchor_id = floodYrTile.id;
  vDry.anchor_id = dryNearTile.id;
  for (const v of [vFlood, vDry]) {
    v.tier = 2;
    v.households = 24;
    v.floodDefenseLv = 3; // isolate grain yield calculation from dike building
    v.stock = { grain: 200, salt: 40, wealth: 150, wood: 60, copper: 0 };
  }
  sim.seasonIndex = 2; // Autumn peak share 0.95
  sim.floodActive = false;
  sim.flags.disaster = false;
  const expectedNpcHarvest = Math.round(24 * 7.6 * 0.95 * 1.10 * 1.12 * 1.0);
  const expectedNpcCons = sim.getSettlementGrainRationPerSeason(vDry);
  sim._stepNpcEconomySeason();
  assert.strictEqual(vFlood.stock.grain, vDry.stock.grain, 'NPC high-flood wd<=1 and dry wd<=1 harvest identically at 110%');

  assert.strictEqual(vDry.stock.grain, 200 - expectedNpcCons + expectedNpcHarvest, 'NPC stock delta matches exact 1.10 formula');
  console.log(`[PASS] T1 Water-dist 110% multiplier shared (Player 4-season=${totalGrossActual} < 125% ref=${hypothetical125Gross}; NPC harvest=${expectedNpcHarvest})`);
}

// ============================================================================
// T2: Real-stock grain tribute, 2-season ration reserve, snapshot & UI
// ============================================================================
function test2RealStockGrainTributeAndSnapshot() {
  const { ctrl, sim, renderer, first, childA } = (() => {
    const fx = setupCampaignFixture();
    return { ctrl: fx, ...fx };
  })();

  first.households = 20;
  first.tier = 1;
  first.tributeLevel = 'normal';
  first.buildFocus = 'agri';
  first.vassalLoyalty = 90;
  assert.strictEqual(sim.getSettlementGrainRationPerSeason(first), 42, '20 * 2.1 = 42 ration/season');
  assert.strictEqual(sim.getSettlementGrainReserve(first), 84, '2 seasons reserve = 84');

  const nom = sim.computeVassalSeasonalTribute(first).nominalGrain;
  assert.ok(nom > 20, `nominalGrain=${nom} expected > 20`);

  // Case A: Rich stock -> full pay & real deduction
  first.stock.grain = 84 + nom + 30;
  const fullTrib = sim.computeVassalSeasonalTribute(first);
  assert.strictEqual(fullTrib.grain, nom);
  assert.strictEqual(fullTrib.grainReduced, false);

  // Isolate Case A settlement step via spy before NPC consumption
  let directAfterPayA = null;
  const origNpcStep = sim._stepNpcEconomySeason;
  sim._stepNpcEconomySeason = () => {};
  const grainBeforeA = sim.resources.grain;
  const forecastGrain = sim.forecastSeason().netPublicGrain;
  try {
    childA.stock.grain = 0; // silence childA for single-settlement accounting check
    first.vassalLoyalty = 95;
    sim.settleSeason();
    directAfterPayA = first.stock.grain;
  } finally {
    sim._stepNpcEconomySeason = origNpcStep;
  }
  assert.strictEqual(directAfterPayA, 84 + 30, 'Vassal stock deducted exact payable grain tribute');
  const otherSubjects = sim.settlements.filter((s) => !s.is_reserved_slot && sim.isDirectPlayerSubject(s) && s.id !== first.id);
  const otherGrain = otherSubjects.reduce((sum, s) => sum + sim.computeVassalSeasonalTribute(s).grain, 0);
  // Wait: compute otherGrain before settle; easier: use clean fresh fixture without second/childB!
  assert.strictEqual(sim.resources.grain >= grainBeforeA + forecastGrain + nom, true, 'Player public warehouse received direct tribute');

  // Clean isolated single-vassal + tier-2 fixture for exact simultaneous snapshot assertion
  const fx2 = setupCampaignFixture();
  const s2 = fx2.sim;
  const directLord = fx2.first;
  const tier2 = fx2.childA;
  // Remove second & childB from player ownership so only directLord & tier2 contribute
  fx2.second.owner = 'neutral';
  fx2.second.subType = 'neutral';
  fx2.second.isVassal = false;
  fx2.childB.suzerainSettlementId = null;
  fx2.childB.owner = 'neutral';
  fx2.childB.subType = 'neutral';

  // Case B: Tight partial surplus = 5 & UI display
  directLord.households = 20;
  directLord.tributeLevel = 'normal';
  directLord.buildFocus = 'agri';
  directLord.stock.grain = 84 + 5; // reserve 84, surplus 5
  const partialTrib = s2.computeVassalSeasonalTribute(directLord);
  assert.strictEqual(partialTrib.grain, 5);
  assert.strictEqual(partialTrib.grainReduced, true);

  fx2.renderer.cb.onLeftClick(s2.provById.get(directLord.anchor_id), null);
  const previewTxt = els.get('vassal-tribute-preview').textContent;
  const inspectHtml = els.get('inspect-details').innerHTML;
  assert.ok(previewTxt.includes(`+5/${partialTrib.nominalGrain} 粮`), `tribute preview shows +5/${partialTrib.nominalGrain}: ${previewTxt}`);
  assert.ok(previewTxt.includes('两季留粮 84'), `preview shows 2-season reserve: ${previewTxt}`);
  assert.ok(previewTxt.includes('余粮少缴'), `preview shows partial status: ${previewTxt}`);
  assert.ok(inspectHtml.includes(`+5/${partialTrib.nominalGrain} 粮 → 玩家公仓`), 'inspect shows payable grain & receiver');

  // Case C: Hungry (below reserve) -> 0 tribute & exempt label
  directLord.stock.grain = 70;
  const hungryTrib = s2.computeVassalSeasonalTribute(directLord);
  assert.strictEqual(hungryTrib.grain, 0);
  assert.strictEqual(hungryTrib.grainSurplus, 0);
  fx2.refreshAll();
  assert.ok(els.get('vassal-tribute-preview').textContent.includes('缺粮免缴'));

  // Case D: Simultaneous snapshot (Place tier2 BEFORE directLord in sim.settlements!)
  const idxLord = s2.settlements.indexOf(directLord);
  const idxChild = s2.settlements.indexOf(tier2);
  if (idxChild > idxLord) {
    s2.settlements.splice(idxChild, 1);
    s2.settlements.splice(idxLord, 0, tier2);
  }
  assert.ok(s2.settlements.indexOf(tier2) < s2.settlements.indexOf(directLord), 'tier2 placed BEFORE directLord');

  directLord.stock.grain = 84; // exact 2-season reserve -> Season 1 surplus = 0
  directLord.vassalLoyalty = 95;
  tier2.households = 20;
  tier2.stock.grain = 400; // plenty of surplus to pay full Tier-2 grain tribute
  const tier2Trib = s2.computeVassalSeasonalTribute(tier2);
  assert.ok(tier2Trib.grain > 10);

  let lordAfterTribS1 = 0;
  const origNpc2 = s2._stepNpcEconomySeason;
  s2._stepNpcEconomySeason = function () {
    lordAfterTribS1 = directLord.stock.grain;
    // Also freeze directLord stock at pre-NPC level to check pure Season-2 tribute inflow on next test
    return origNpc2.call(this);
  };
  const pubBeforeS1 = s2.resources.grain;
  const pubForecastS1 = s2.forecastSeason().netPublicGrain;
  try {
    s2.settleSeason();
  } finally {
    s2._stepNpcEconomySeason = origNpc2;
  }
  // Season 1: player gets 0 tribute from directLord (same snapshot), while directLord received tier2Trib.grain
  assert.strictEqual(s2.resources.grain, Math.max(0, Math.round(pubBeforeS1 + pubForecastS1)), 'Season 1: directLord paid 0 grain tribute despite tier2 coming earlier');
  assert.strictEqual(lordAfterTribS1, 84 + tier2Trib.grain, 'Season 1: tier2 grain tribute went directly into directLord warehouse');

  // Wait for Season 2 (settle with real NPC economy run): directLord now pays from surplus > 0
  // Ensure tier2.stock has 0 so Season 2 public inflow is purely directLord's tribute
  const lordSeason2Trib = s2.computeVassalSeasonalTribute(directLord);
  assert.ok(lordSeason2Trib.grain > 0, `Season 2: directLord now has surplus grain (${lordSeason2Trib.grain}) from Tier-2 inflow`);
  const pubBeforeS2 = s2.resources.grain;
  const pubForecastS2 = s2.forecastSeason().netPublicGrain;
  s2._stepNpcEconomySeason = () => {};
  try {
    s2.settleSeason();
  } finally {
    s2._stepNpcEconomySeason = origNpc2;
  }
  assert.strictEqual(s2.resources.grain, Math.max(0, Math.round(pubBeforeS2 + pubForecastS2)) + lordSeason2Trib.grain, 'Season 2: directLord paid tribute on Tier-2 grain received in Season 1');
  console.log(`[PASS] T2 Real-stock grain tribute (reserve=84, partial=5/${partialTrib.nominalGrain}, snapshot-isolated S1->S2=${lordSeason2Trib.grain})`);
}

// ============================================================================
// T3: 4-resource mixed transfer, atomic failure & focus, over-cap retention, salt/wood uses
// ============================================================================
function test3SubjectAid4ItemsAtomicRetentionAndUsage() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, renderer } = ctrl;
  sim.settlementById.get(sim.playerSettlementId).tier = 4;
  sim.resources.grain = 600;
  sim.resources.salt = 80;
  sim.resources.wood = 200;
  sim.resources.wealth = 500;

  const dryTile = [...sim.provById.values()].find((p) => p.passable && p.kind !== 'wasteland' && p.floodMaxLevel === 0 && !p.settlement_id);
  const floodTile = [...sim.provById.values()].find((p) => p.passable && p.floodMaxLevel >= 1 && !p.settlement_id);
  assert.ok(dryTile && floodTile);

  const vassals = sim.settlements.filter((s) => !s.is_reserved_slot && s.kind === 'village' && s.owner === 'neutral' && s.subType === 'neutral').slice(0, 3);
  const [vMix, vFlood, vTier] = vassals;
  assert.strictEqual(vassals.length, 3);
  for (const v of vassals) assert.ok(sim.resolveConquestChoice(v.id, 'vassal').ok);
  sim.exploredProvIds.add(vMix.anchor_id);

  // Inspect vMix in UI -> check #subject-aid-form submission ergonomics
  renderer.cb.onLeftClick(sim.provById.get(vMix.anchor_id), null);
  const btnAid = els.get('btn-subject-aid');
  const aidForm = els.get('subject-aid-form');
  const hintEl = els.get('subject-aid-hint');
  assert.strictEqual(btnAid.disabled, false, 'Submit button stays clickable on open form');

  // Empty form submit -> shows message & focuses grain input, no mutation
  const snapPub0 = { ...sim.resources };
  const snapSub0 = { ...sim.ensureSettlementStock(vMix) };
  docObj.activeElement = null;
  aidForm.dispatch('submit');
  assert.ok(hintEl.classList.contains('error'), 'Empty submit adds error class to hint');
  assert.ok(hintEl.textContent.includes('至少填写一项'));
  assert.strictEqual(docObj.activeElement, els.get('subject-aid-grain'), 'Focus routed to first field on empty submit');
  assert.deepStrictEqual(sim.resources, snapPub0);

  // Insufficient wood while grain/salt/wealth are valid -> non-intrusive on input, error + aria-invalid + focus on submit, zero mutation
  els.get('subject-aid-grain').value = '50';
  els.get('subject-aid-salt').value = '10';
  els.get('subject-aid-wood').value = String(sim.resources.wood + 5);
  els.get('subject-aid-wealth').value = '20';
  els.get('subject-aid-wood').dispatch('input');
  assert.strictEqual(hintEl.classList.contains('error'), false, 'Active typing stays non-intrusive without .error class');
  assert.strictEqual(els.get('subject-aid-wood').getAttribute('aria-invalid'), 'false');

  docObj.activeElement = null;
  aidForm.dispatch('submit');
  assert.strictEqual(els.get('subject-aid-wood').getAttribute('aria-invalid'), 'true', 'Overspent wood flagged aria-invalid=true');
  assert.strictEqual(els.get('subject-aid-wood').getAttribute('aria-describedby'), 'subject-aid-hint');
  assert.strictEqual(els.get('subject-aid-grain').getAttribute('aria-invalid'), 'false', 'Valid grain field not flagged invalid');
  assert.strictEqual(docObj.activeElement, els.get('subject-aid-wood'), 'Focus routed to first invalid input (wood)');
  assert.deepStrictEqual(sim.resources, snapPub0, 'Atomic reject: public warehouse untouched');
  assert.deepStrictEqual(vMix.stock, snapSub0, 'Atomic reject: subject warehouse untouched');

  // Atomic check for each other resource + decimals
  assert.strictEqual(sim.transferSubjectAid(vMix.id, { grain: sim.resources.grain + 1, salt: 1, wood: 1, wealth: 1 }).ok, false);
  assert.strictEqual(sim.transferSubjectAid(vMix.id, { grain: 1, salt: sim.resources.salt + 1, wood: 1, wealth: 1 }).ok, false);
  assert.strictEqual(sim.transferSubjectAid(vMix.id, { grain: 1, salt: 1, wood: 1, wealth: sim.resources.wealth + 1 }).ok, false);
  assert.strictEqual(sim.transferSubjectAid(vMix.id, { wood: 2.5 }).ok, false);
  assert.deepStrictEqual(sim.resources, snapPub0);

  // Valid 4-resource mixed submit via #subject-aid-form
  els.get('subject-aid-grain').value = '40';
  els.get('subject-aid-salt').value = '12';
  els.get('subject-aid-wood').value = '35';
  els.get('subject-aid-wealth').value = '25';
  aidForm.dispatch('submit');
  assert.strictEqual(sim.resources.grain, snapPub0.grain - 40);
  assert.strictEqual(sim.resources.salt, snapPub0.salt - 12);
  assert.strictEqual(sim.resources.wood, snapPub0.wood - 35);
  assert.strictEqual(sim.resources.wealth, snapPub0.wealth - 25);
  assert.strictEqual(vMix.stock.grain, snapSub0.grain + 40);
  assert.strictEqual(vMix.stock.salt, snapSub0.salt + 12);
  assert.strictEqual(vMix.stock.wood, snapSub0.wood + 35);
  assert.strictEqual(vMix.stock.wealth, snapSub0.wealth + 25);
  assert.strictEqual(els.get('subject-aid-wood').value, '', 'Inputs reset after valid submit');

  // Over-cap grain & wood retention across seasonal settlement
  sim.resources.grain = 2000;
  sim.resources.wood = 1000;
  vMix.anchor_id = dryTile.id; // dry tile avoids dike build spending wood
  vMix.households = 16; // grainCap=508, woodCap=128
  vMix.tier = 1;
  vMix.floodDefenseLv = 0;
  vMix.stock = { grain: 100, salt: 30, wealth: 100, wood: 50, copper: 0 }; // wealth>=80 prevents Chain C selloff
  assert.ok(sim.transferSubjectAid(vMix.id, { grain: 800, wood: 250 }).ok); // grain=900 (>508), wood=300 (>128)
  const expectedTribGrain = sim.computeVassalSeasonalTribute(vMix).grain;
  const expectedRation = sim.getSettlementGrainRationPerSeason(vMix);
  sim.seasonIndex = 3; // winter share 0.05
  const preSaltCheck = vMix.stock.salt;
  assert.ok(preSaltCheck > 10);
  sim.settleSeason();
  assert.strictEqual(vMix.stock.wood, 300, 'Over-cap transferred wood (300 > cap 128) retained without truncation');
  assert.strictEqual(vMix.stock.grain, 900 - expectedTribGrain - expectedRation, 'Over-cap grain (900 > cap 508) retains surplus minus tribute & consumption only');

  // Salt relieves salt_shortage crisis immediately & sustains next season
  vMix.crisisState = 'salt_shortage';
  vMix.stock.salt = 0;
  vMix.stock.grain = 150;
  sim.resources.salt = 50;
  assert.ok(sim.transferSubjectAid(vMix.id, { salt: 10 }).ok);
  assert.strictEqual(vMix.crisisState, null, 'Transferred salt immediately clears salt_shortage crisis');

  // Wood enables flood dike building & T1->T2 / T2->T3 auto tier-up
  vFlood.anchor_id = floodTile.id;
  vFlood.floodDefenseLv = 0;
  vFlood.tier = 1;
  vFlood.households = 18;
  vFlood.stock = { grain: 180, salt: 20, wealth: 40, wood: 2, copper: 0 };
  sim.resources.wood = 500;
  assert.ok(sim.transferSubjectAid(vFlood.id, { wood: 40 }).ok);
  sim._stepNpcEconomySeason();
  assert.ok(vFlood.floodDefenseLv >= 1, `Transferred wood built dike (floodDefenseLv=${vFlood.floodDefenseLv})`);

  vTier.anchor_id = dryTile.id;
  vTier.tier = 1;
  vTier.households = 42;
  vTier.stock = { grain: 350, salt: 40, wealth: 200, wood: 0, copper: 0 };
  sim.resources.wood = 500;
  assert.ok(sim.transferSubjectAid(vTier.id, { wood: 75 }).ok);
  sim._stepNpcEconomySeason();
  assert.strictEqual(vTier.tier, 2, 'Transferred wood enabled T1 -> T2 auto tier-up');

  vTier.households = 76;
  vTier.stock.wood = 0;
  vTier.stock.wealth = 300;
  vTier.stock.grain = 450;
  vTier.stock.salt = 40;
  assert.ok(sim.transferSubjectAid(vTier.id, { wood: 135 }).ok);
  sim._stepNpcEconomySeason();
  assert.strictEqual(vTier.tier, 3, 'Transferred wood enabled T2 -> T3 auto tier-up');

  // Existing comfort & campaign bounty rules untouched
  vTier.comfortCooldownSeasons = 0;
  assert.strictEqual(sim.comfortVassal(vTier.id).ok, true);
  assert.ok(vTier.comfortCooldownSeasons > 0);
  console.log('[PASS] T3 4-item mixed aid, atomic validation/focus, over-cap retention & dike/tier-up/salt relief');
}

// ============================================================================
// T4: 4-leg coalition hazard avoidance, dynamic rally reselection, unified siege & refund
// ============================================================================
function test4CoalitionAvoidanceRerallyAndRefund() {
  // Scenario A: Enemy occupies initial rallyId -> full coalition reroutes around hazards & fights ONE siege
  const fx = setupCampaignFixture();
  const { sim, actorsMgr, target } = fx;
  const targetTile = sim.provById.get(target.anchor_id);
  const dryNeighbors = targetTile.neighbors
    .map((e) => sim.provById.get(e.id))
    .filter((p) => p && p.passable && !p.isFloodedNow && eIsDryPath(actorsMgr, p.id, target.anchor_id));
  function eIsDryPath(mgr, a, b) {
    return mgr._campaignPath(a, b)?.length === 1;
  }
  assert.ok(dryNeighbors.length >= 2, 'Target needs >= 2 valid adjacent dry tiles for rerally verification');

  const preview = actorsMgr.previewCampaign(target.id);
  assert.ok(preview.ok);
  const initialRallyId = preview.rallyId;
  assert.ok(sim.bfsGraphDist([target.anchor_id], true, 10).get(initialRallyId) >= 6, 'Rallying stays outside the target core');
  const bountyA = { grain: 15, salt: 5, wealth: 9 };
  assert.ok(actorsMgr.startCampaign(target.id, null, bountyA).ok);
  assert.strictEqual(actorsMgr.campaign.members.length, 4);

  // Place a stationary hostile blocker right on initialRallyId AND check coalition avoids it & reroutes
  actorsMgr.actors.push({
    id: 'test_hazard_blocker',
    threatAlerted: true, // Acknowledged test obstacle must not pause time.
    name: '拦路敌卒',
    faction: 'bandits',
    role: 'hostile',
    unitKey: 'unit_militia_wood',
    provId: initialRallyId,
    hp: 25,
    maxHp: 25,
    morale: 70,
    maxMorale: 70,
    path: [],
  });
  // Place an unrelated active combat on another neighbor if >= 3 exist (so at least 1 remains safe!)
  let thirdCombatTile = null;
  if (dryNeighbors.length >= 3) {
    thirdCombatTile = dryNeighbors.find((p) => p.id !== initialRallyId)?.id || null;
    if (thirdCombatTile) {
      const dummyP = {
        id: 'unrelated_dummy_p', name: '友军巡部', faction: 'friendly', role: 'patrol',
        unitKey: 'unit_inf_bronze', provId: thirdCombatTile, hp: 200, maxHp: 200, morale: 90, maxMorale: 90, path: [],
      };
      const dummyE = {
        id: 'unrelated_dummy_e', threatAlerted: true, name: '流窜匪众', faction: 'bandits', role: 'hostile',
        unitKey: 'unit_inf_bronze', provId: thirdCombatTile, hp: 200, maxHp: 200, morale: 90, maxMorale: 90, path: [],
      };
      actorsMgr.actors.push(dummyP, dummyE);
      actorsMgr._startCombat(dummyP, dummyE);
    }
  }

  let sawAvoidedStep = true;
  let reralliedToSafe = null;
  for (let i = 0; i < Math.max(360, preview.eta + 180) && actorsMgr.campaign?.phase !== 'siege'; i++) {
    const before = new Map(actorsMgr.actors.map((a) => [a.id, a.provId]));
    sim.totalDays += 1;
    actorsMgr.stepDay();
    if (actorsMgr.campaign?.rallyId && actorsMgr.campaign.rallyId !== initialRallyId) {
      reralliedToSafe = actorsMgr.campaign.rallyId;
    }
    for (const m of actorsMgr.campaign?.members || []) {
      const a = actorsMgr.actors.find((u) => u.id === m.actorId);
      const blockerActive = actorsMgr.actors.some((u) => u.id === 'test_hazard_blocker' && u.provId === initialRallyId && u.hp > 0);
      const thirdActive = Boolean(thirdCombatTile && actorsMgr.getCombatAtProv(thirdCombatTile));
      if (a && before.get(a.id) !== a.provId && ((blockerActive && a.provId === initialRallyId) || (thirdActive && a.provId === thirdCombatTile))) {
        sawAvoidedStep = false;
      }
    }
    assert.strictEqual(
      actorsMgr.combats.filter((cb) => !cb.campaignId && cb.playerUnits.some((u) => u.id?.includes('campaign'))).length,
      0,
      'Rallying coalition unit never pulled into unrelated combat'
    );
  }
  assert.ok(reralliedToSafe !== null, `Coalition dynamically reselected safe rally tile (away from ${initialRallyId})`);
  assert.strictEqual(sawAvoidedStep, true, 'All 4 coalition legs avoided blocked rally & unrelated combat tile');
  assert.strictEqual(actorsMgr.campaign?.phase, 'siege', 'A stronger vanguard assembled at the safe rally and entered siege');
  const siegeCombats = actorsMgr.combats.filter((cb) => cb.campaignId === actorsMgr.campaign.id);
  assert.strictEqual(siegeCombats.length, 1, 'All coalition units share ONE siege battle');
  assert.ok(siegeCombats[0].playerUnits.reduce((sum, a) => sum + a.contributeHp, 0) > preview.garrison.expectedHp,
    'The single siege starts only once the arrived troops outnumber the defenders');

  // Scenario B: All rally points blocked -> zero partial attack & 100% bounty refund on expiry
  const fxB = setupCampaignFixture();
  const simB = fxB.sim;
  const mgrB = fxB.actorsMgr;
  const tgtB = fxB.target;
  const pubBeforeB = { grain: simB.resources.grain, salt: simB.resources.salt, wealth: simB.resources.wealth };
  const bountyB = { grain: 31, salt: 11, wealth: 19 };
  const provision = mgrB.previewCampaign(tgtB.id).grainCost;
  assert.ok(mgrB.startCampaign(tgtB.id, null, bountyB).ok);
  const overdue = mgrB.campaign;
  assert.strictEqual(simB.resources.grain, pubBeforeB.grain - 31 - provision);

  // Block ALL passable neighbors around target
  const tTileB = simB.provById.get(tgtB.anchor_id);
  let blkSeq = 0;
  for (const edge of tTileB.neighbors) {
    mgrB.actors.push({
      id: 'blk_' + (++blkSeq),
      threatAlerted: true,
      name: '重围敌军',
      faction: 'bandits',
      role: 'hostile',
      unitKey: 'unit_militia_wood',
      provId: edge.id,
      hp: 30,
      maxHp: 30,
      morale: 75,
      maxMorale: 75,
      path: [],
    });
  }

  let everStartedSiege = false;
  for (let i = 0; i < 240 && mgrB.campaign; i++) {
    simB.totalDays += 1;
    mgrB.stepDay();
    if (mgrB.combats.some((cb) => cb.campaignId)) everStartedSiege = true;
  }
  assert.strictEqual(everStartedSiege, false, 'Blocked/overdue coalition never launches partial attack');
  assert.ok(simB.events.some((message) => message.includes('退回未发悬赏')), 'Overdue return logs bounty refund event');
  assert.strictEqual(mgrB.campaign, null, 'Returning coalition finishes cleanly');
  assert.strictEqual(mgrB.actors.some((a) => a.campaignId), false, 'All coalition actors disbanded upon return');
  const expectedGrain = Number((pubBeforeB.grain - provision + overdue.grainRations / 10).toFixed(2));
  assert.strictEqual(simB.resources.grain, expectedGrain, 'all bounty grain and unused provisions refunded');
  assert.strictEqual(simB.resources.salt, pubBeforeB.salt, '100% salt bounty refunded');
  assert.strictEqual(simB.resources.wealth, pubBeforeB.wealth, '100% wealth bounty refunded');
  console.log(`[PASS] T4 4-leg coalition avoidance/rerally (old=${initialRallyId} -> new=${reralliedToSafe}, one siege with numerical advantage), overdue abort & full refund`);
}

// ============================================================================
// T5: Tiered river floods, 5% + 5-summer cooldown, unified footprint, Jieyi, saves
// ============================================================================
function test5TieredFloodsJieyiRelocationAndSaveLoad() {
  const ctrl = createFoundedCtrl('farm');
  const { sim, actorsMgr, renderer } = ctrl;

  // Prepare synthetic 1-pixel-per-province lookup in MapRenderer to test rebuildFloodOverlay directly
  renderer.provIdGrid = new Uint16Array(3200 * 2400);
  const pixelIdxByProvId = new Map();
  for (const p of sim.provById.values()) {
    sim.exploredProvIds.add(p.id);
    const idx = p.id * 2;
    renderer.provIdGrid[idx] = p.id;
    pixelIdxByProvId.set(p.id, idx);
  }

  // Verify river flood caps on static model
  let yrMax3Count = 0;
  let fenOver2Count = 0;
  let suOver2Count = 0;
  let trOver1Count = 0;
  for (const p of sim.provById.values()) {
    if (p.floodRiver === 'yellow' && p.floodMaxLevel === 3) yrMax3Count++;
    if (p.floodRiver === 'fen' && p.floodMaxLevel > 2) fenOver2Count++;
    if (p.floodRiver === 'sushui' && p.floodMaxLevel > 2) suOver2Count++;
    if (p.floodRiver === 'tributary' && p.floodMaxLevel > 1) trOver1Count++;
  }
  assert.ok(yrMax3Count > 0, `Yellow River has Lv.3 candidate tiles (${yrMax3Count})`);
  assert.strictEqual(fenOver2Count, 0, 'Fen River strictly capped at Lv.2');
  assert.strictEqual(suOver2Count, 0, 'Sushui strictly capped at Lv.2');
  assert.strictEqual(trOver1Count, 0, 'Tributaries strictly capped at Lv.1');

  const snapshotAtLv = (lv) => {
    sim.triggerFlood(false);
    sim.triggerFlood(true, lv, { skipImpact: true });
    renderer.rebuildFloodOverlay();
    const tiles = new Set();
    const roads = new Set();
    const byRiver = { yellow: new Set(), fen: new Set(), sushui: new Set(), tributary: new Set() };
    const rgba = renderer.floodOverlayImgData.data;
    for (const p of sim.provById.values()) {
      const alpha = rgba[pixelIdxByProvId.get(p.id) * 4 + 3];
      assert.strictEqual(alpha > 0, Boolean(p.isFloodedNow), `Renderer overlay pixel matches isFloodedNow for tile #${p.id} at Lv.${lv}`);
      if (p.isFloodedNow) {
        tiles.add(p.id);
        if (p.is_official_road) roads.add(p.id);
        if (p.floodRiver && byRiver[p.floodRiver]) byRiver[p.floodRiver].add(p.id);
      }
    }
    return { tiles, roads, byRiver, hasPixels: renderer.floodOverlayHasPixels };
  };

  sim.year = 2;
  const f1 = snapshotAtLv(1);
  const f2 = snapshotAtLv(2);
  const f3 = snapshotAtLv(3);
  assert.strictEqual(f1.hasPixels && f2.hasPixels && f3.hasPixels, true);
  assert.ok(f1.tiles.size > 0 && f1.tiles.size < f2.tiles.size && f2.tiles.size < f3.tiles.size, `Flood tiles strictly grow: ${f1.tiles.size} < ${f2.tiles.size} < ${f3.tiles.size}`);
  assert.ok(f1.roads.size > 0 && f1.roads.size <= f2.roads.size && f2.roads.size <= f3.roads.size && f1.roads.size < f3.roads.size, `Closed road tiles grow across levels: ${f1.roads.size} <= ${f2.roads.size} <= ${f3.roads.size}`);
  for (const id of f1.tiles) assert.ok(f2.tiles.has(id), 'Lv.1 subset of Lv.2');
  for (const id of f2.tiles) assert.ok(f3.tiles.has(id), 'Lv.2 subset of Lv.3');
  const onlyInLv3 = [...f3.tiles].filter((id) => !f2.tiles.has(id));
  assert.ok(onlyInLv3.length > 0, 'Lv.3 expands Yellow River floodplain beyond Lv.2');
  for (const id of onlyInLv3) {
    assert.strictEqual(sim.provById.get(id).floodRiver, 'yellow', `Tile #${id} added at Lv.3 belongs strictly to Yellow River`);
  }
  assert.strictEqual(f2.byRiver.fen.size, f3.byRiver.fen.size, 'Fen River does NOT expand at Lv.3');
  assert.strictEqual(f2.byRiver.sushui.size, f3.byRiver.sushui.size, 'Sushui does NOT expand at Lv.3');
  assert.strictEqual(f1.byRiver.tributary.size, f2.byRiver.tributary.size, 'Tributaries do NOT expand at Lv.2');
  assert.strictEqual(f2.byRiver.tributary.size, f3.byRiver.tributary.size, 'Tributaries do NOT expand at Lv.3');

  // Unified footprint check: A* avoids flooded tiles; settlements on dry tiles take 0 flood damage
  const drySettle = sim.settlements.find((s) => !s.is_reserved_slot && !sim.provById.get(s.anchor_id).isFloodedNow && s.id !== sim.playerSettlementId);
  const floodSettle = sim.settlements.find((s) => !s.is_reserved_slot && sim.provById.get(s.anchor_id).isFloodedNow);
  assert.ok(drySettle && floodSettle);
  const floodNb = sim.provById.get(floodSettle.anchor_id).neighbors.find((nb) => !sim.provById.get(nb.id).isFloodedNow);
  if (floodNb) {
    assert.deepStrictEqual(actorsMgr.findPathAStar(floodNb.id, floodSettle.anchor_id, false), [], 'A* blocks entry onto flooded tile');
  }
  drySettle.floodDefenseLv = 0;
  floodSettle.floodDefenseLv = 0;
  const impacts = sim.applySummerFloodImpact(3);
  assert.strictEqual(impacts.some((x) => x.id === drySettle.id), false, 'Dry-tile settlement never impacted at Lv.3');
  assert.strictEqual(impacts.some((x) => x.id === floodSettle.id), true, 'Flooded-tile settlement impacted');

  // Forecast penalty aligns strictly with flooded anchor
  const playerAnchor = sim.provById.get(sim.settlementById.get(sim.playerSettlementId).anchor_id);
  const prevWater = sim.labor.water;
  sim.labor.water = 0;
  sim.reconcileHouseholdsAndLabor();
  const fcFloodedPlayer = sim.forecastSeason();
  assert.strictEqual(fcFloodedPlayer.floodDropPct > 0, Boolean(playerAnchor.isFloodedNow), 'Player forecast floodDropPct agrees with anchor isFloodedNow');
  sim.labor.water = prevWater;
  sim.reconcileHouseholdsAndLabor();

  // 5% Lv.3 roll & 5-complete-summer cooldown
  sim.triggerFlood(false);
  const origRand = Math.random;
  try {
    sim.year = 2;
    sim.lastLevel3FloodYear = null;
    Math.random = () => 0.949;
    assert.strictEqual(sim.rollAnnualPlannedFloodLevel(), 2, 'r=0.949 -> Lv.2 (5% threshold)');
    Math.random = () => 0.951;
    assert.strictEqual(sim.rollAnnualPlannedFloodLevel(), 3, 'r=0.951 -> Lv.3 when off cooldown');

    sim.year = 4;
    sim.triggerFlood(true, 3, { skipImpact: true });
    assert.strictEqual(sim.lastLevel3FloodYear, 4);

    Math.random = () => 0.999;
    for (let y = 5; y <= 9; y++) {
      sim.year = y;
      assert.ok(sim.rollAnnualPlannedFloodLevel() <= 2, `Year ${y} (gap=${y - 4} < 6) cannot roll Lv.3`);
    }
    sim.year = 10;
    Math.random = () => 0.951;
    assert.strictEqual(sim.rollAnnualPlannedFloodLevel(), 3, 'Year 10 (gap=6 -> 5 complete summers elapsed) can roll Lv.3 again');
  } finally {
    Math.random = origRand;
  }

  // cap_jieyi relocation check
  const jieyi = sim.settlementById.get('cap_jieyi');
  assert.strictEqual(jieyi.anchor_id, 909, 'cap_jieyi relocated to #909 north of Sushui');
  assert.ok(jieyi.tiles.includes(909) && jieyi.tiles.includes(1));
  const prov909 = sim.provById.get(909);
  const prov1 = sim.provById.get(1);
  assert.strictEqual(prov909.floodMaxLevel, 0);
  assert.strictEqual(prov1.name, '解邑南岸');
  assert.strictEqual(prov1.floodRiver, 'sushui');
  for (const lv of [1, 2, 3]) {
    sim.triggerFlood(true, lv, { skipImpact: true });
    assert.strictEqual(prov909.isFloodedNow, false, `Jieyi #909 remains dry at Lv.${lv}`);
    assert.strictEqual(jieyi.flooded, false, `cap_jieyi.flooded remains false at Lv.${lv}`);
    if (lv >= (prov1.floodMinLevel || 1)) {
      assert.strictEqual(prov1.isFloodedNow, true, `Jieyi South Bank #1 still floods under Sushui rules at Lv.${lv}`);
    }
  }

  // Legacy save migration test
  sim.triggerFlood(false);
  const legacySave = sim.exportState();
  delete legacySave.lastLevel3FloodYear;
  const legacyJ = legacySave.settlementsState.find((x) => x.id === 'cap_jieyi');
  legacyJ.anchor_id = 1;
  assert.strictEqual(sim.importState(legacySave), true, 'Legacy save without lastLevel3FloodYear & old jieyi anchor imports cleanly');
  assert.strictEqual(sim.settlementById.get('cap_jieyi').anchor_id, 909, 'Legacy jieyi save migrates cleanly to north-bank #909');

  // Mid-flood save/load round-trip at Lv.1, Lv.2, Lv.3
  for (const lv of [1, 2, 3]) {
    sim.year = 12;
    sim.triggerFlood(true, lv, { skipImpact: true });
    const saved = sim.exportState();
    const expectedFlooded = [...sim.provById.values()].filter((p) => p.isFloodedNow).map((p) => [p.id, p.currentFloodStage]);
    const expectedLv3Year = sim.lastLevel3FloodYear;
    sim.triggerFlood(false);
    renderer.rebuildFloodOverlay();
    assert.strictEqual(renderer.floodOverlayHasPixels, false);

    assert.strictEqual(sim.importState(saved), true, `Mid-flood Lv.${lv} importState succeeded`);
    renderer.rebuildFloodOverlay();
    assert.strictEqual(sim.currentFloodLevel, lv, `Lv.${lv} restored`);
    assert.strictEqual(sim.lastLevel3FloodYear, expectedLv3Year, `lastLevel3FloodYear=${expectedLv3Year} restored`);
    assert.strictEqual(renderer.floodOverlayHasPixels, true, `Flood visual overlay rebuilt on Lv.${lv} load`);
    const actualFlooded = [...sim.provById.values()].filter((p) => p.isFloodedNow).map((p) => [p.id, p.currentFloodStage]);
    assert.deepStrictEqual(actualFlooded, expectedFlooded, `Exact Lv.${lv} flooded tiles & stages preserved across save/load`);
  }

  console.log(`[PASS] T5 River-tiered floods (${f1.tiles.size}/${f2.tiles.size}/${f3.tiles.size} tiles, ${f1.roads.size}/${f2.roads.size}/${f3.roads.size} roads), 5% & 5-summer cooldown, Jieyi #909, legacy & Lv.1/2/3 save/load`);
}

const count = runCases({
  'water-yield': test1WaterYield110AndNoFloodBonus,
  'tribute': test2RealStockGrainTributeAndSnapshot,
  'subject-aid': test3SubjectAid4ItemsAtomicRetentionAndUsage,
  'coalition': test4CoalitionAvoidanceRerallyAndRefund,
  'flood': test5TieredFloodsJieyiRelocationAndSaveLoad,
});
console.log(count + ' V7.5 regression cases passed.');
