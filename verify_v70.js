const fs = require('fs');
const path = require('path');
const vm = require('vm');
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

function createFoundedCtrl(route = 'farm') {
  localStorage.clear();
  const ctrl = global.HedongHUD.createGameController(route, 'easy');
  const { sim, actorsMgr } = ctrl;
  if (sim.phase === 'founding') {
    const cand = sim.findBestFoundingCandidate();
    sim.foundSettlement(cand, 'player');
    actorsMgr.syncPlayerReconUnits({ quiet: true });
  }
  return ctrl;
}

function test1SixTiersAndTechFreeUpgradesAndCalibration() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr } = ctrl;

  // Initial NPC calibration check
  const jieyi = sim.settlementById.get('cap_jieyi');
  const quwo = sim.settlementById.get('town_quwo');
  const yuqiu = sim.settlementById.get('v_yuqiu');
  assert.strictEqual(jieyi.tier, 5, 'cap_jieyi is T5 普通城');
  assert.ok(jieyi.households >= 1000 && jieyi.households <= 10000, `cap_jieyi hh=${jieyi.households} in T5 band 1000..10000`);
  assert.strictEqual(quwo.tier, 4, 'town_quwo is T4 重镇大邑');
  assert.ok(quwo.households >= 200 && quwo.households <= 1200, `town_quwo hh=${quwo.households} in T4 band 200..1200`);
  assert.strictEqual(yuqiu.tier, 3, 'v_yuqiu is T3 豪强坞堡');
  assert.ok(yuqiu.households >= 75 && yuqiu.households <= 300, `v_yuqiu hh=${yuqiu.households} in T3 band 75..300`);

  const normals = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner !== 'player' && s.hierarchy !== 'city' && s.hierarchy !== 'capital' && s.hierarchy !== 'town' && s.id !== 'v_yuqiu' && s.kind !== 'bandit');
  for (const nv of normals) {
    assert.ok(nv.households >= 5 && nv.households <= 30, `normal village ${nv.name} hh=${nv.households} in T1 band 5..30`);
  }
  const banditInit = actorsMgr.actors.find((a) => a.id === 'ai_bandit_raider');
  const diInit = actorsMgr.actors.find((a) => a.id === 'ai_di_raider');
  assert.strictEqual(banditInit?.hp, 8, 'ai_bandit_raider calibrated to 8 men');
  assert.strictEqual(diInit?.hp, 10, 'ai_di_raider calibrated to 10 men');

  // Verify T1 -> T6 pop caps & tech-free progression with 0 unlocked techs
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const expectedCaps = { 1: 30, 2: 100, 3: 300, 4: 1200, 5: 10000, 6: 20000 };
  assert.strictEqual(sim.getSettlementPopCap(ps), expectedCaps[1]);
  assert.strictEqual(sim.tech.unlocked.length, 0, 'starts with 0 techs');

  // Grant controlled settlements for T5 (6) and T6 (12)
  const extra = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner !== 'player' && s.id !== ps.id && s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && s.kind !== 'bandit').slice(0, 12);
  for (const s of extra) { s.owner = 'player'; s.isVassal = true; }

  sim.households.core = 4200;
  sim.reconcileHouseholdsAndLabor();
  sim.resources.wealth = 20000;
  sim.resources.grain = 20000;
  sim.resources.wood = 10000;

  for (let nextT = 2; nextT <= 6; nextT++) {
    const upRes = sim.upgradeMainSettlement();
    assert.strictEqual(upRes.ok, true, `tech-free upgrade to T${nextT} succeeded: ${upRes.msg}`);
    assert.strictEqual(ps.tier, nextT, `tier became T${nextT}`);
    assert.strictEqual(sim.getSettlementPopCap(ps), expectedCaps[nextT], `T${nextT} popCap === ${expectedCaps[nextT]}`);
  }
  assert.strictEqual(sim.tech.unlocked.length, 0, 'T1->T6 upgrades required ZERO techs');

  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 10);
  assert.strictEqual(army.unitKey, 'unit_militia_wood', 'T6 upgrade without tech_build_2/3 did NOT auto-upgrade militia unit tier');

  console.log('[PASS] T1: 6-tier caps (30/100/300/1200/10000/20000), NPC/AI calibrations & tech-free T1->T6 OK');
}

function test2PopArmyCapMobilizedLaborAndKIALink() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // At 15 hh -> maxArmyCap = floor(15 * 0.5) = 7 men
  assert.strictEqual(sim.totalHouseholds(), 15);
  assert.strictEqual(sim.getSettlementMaxArmyCap(ps), 7, '15 hh -> 7 max men');
  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 20, false);
  assert.strictEqual(army.hp, 7, 'mobilizeMilitia strictly capped at 7 men for 15 hh');
  assert.strictEqual(sim.mobilizedHouseholds, 7, 'mobilizedHouseholds = 7');

  const laborUsed = Object.values(sim.labor).reduce((a, b) => a + (b || 0), 0);
  assert.ok(laborUsed <= sim.totalHouseholds(), `V7.1 preserves labor slots (${laborUsed}) <= total (${sim.totalHouseholds()})`);
  assert.ok(sim.getWorkEfficiency() < 0.85, `V7.1 conscription discounts workEfficiency (${sim.getWorkEfficiency()})`);

  // Second mobilization fails when at cap
  assert.strictEqual(actorsMgr.mobilizeMilitia(ps.anchor_id, 5, false), null, 'extra mobilization blocked when at 7/7 cap');

  // Disband restores civilian capacity
  assert.strictEqual(actorsMgr.disbandMilitia(army.id), true);
  assert.strictEqual(sim.mobilizedHouseholds, 0, 'mobilizedHouseholds restored to 0 on disband');

  // 1:1 KIA household loss vs morale rout preservation
  sim.households.core = 24;
  sim.households.inlaw = 6;
  sim.households.external = 0;
  sim.households.serf = 0;
  sim.reconcileHouseholdsAndLabor(); // total = 30 -> cap = 15
  const a2 = actorsMgr.mobilizeMilitia(ps.anchor_id, 15, false);
  assert.strictEqual(a2.hp, 15);
  const hhBefore = sim.totalHouseholds();
  const enemy = {
    id: 'test_e_kia', name: '测试敌', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
    provId: ps.anchor_id, hp: 10, maxHp: 10, morale: 40, maxMorale: 40,
    path: [], stepProgress: 0,
  };
  actorsMgr.actors.push(enemy);
  assert.strictEqual(actorsMgr._startCombat(a2, enemy, {}), true);
  const cb = actorsMgr.getCombatAtProv(ps.anchor_id);
  actorsMgr._tickSingleCombatDay(cb);
  const kiaP = cb.totalPlayerKIA;
  assert.ok(kiaP >= 1, `player suffered real KIA (${kiaP})`);
  const expectedLossP = Math.floor((kiaP * 2) / 5);
  assert.strictEqual(sim.totalHouseholds(), hhBefore - expectedLossP, `V7.1 5-fifths KIA deducted floor(2*${kiaP}/5)=${expectedLossP} hh (${hhBefore}->${sim.totalHouseholds()})`);

  // Force player morale rout while remaining hp > 0: remaining survivors must NOT be deducted as dead
  const hhBeforeRout = sim.totalHouseholds();
  const survivors = cb.player.hp;
  assert.ok(survivors > 0, 'player still has live survivors before morale rout');
  cb.player.morale = 0;
  actorsMgr._concludeCombat(cb, 'lose');
  assert.strictEqual(sim.totalHouseholds(), hhBeforeRout, 'morale-rout survivors NOT deducted as dead households');

  console.log(`[PASS] T2: 0.5x cap (15hh->7), mobilizedLabor (${laborUsed}+7), 1:1 KIA (-${kiaP}hh) & non-KIA rout preservation OK`);
}

function test3AndT4RuralCollapseAndWildIntercept() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // T3: < 5 hh rural dissolution
  const target = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && (s.tier || 1) <= 2);
  target.households = 4;
  const refsBefore = actorsMgr.actors.filter((a) => a.role === 'refugee').length;
  const colRes = actorsMgr._checkSettlementCollapse(target.id, '战后残破');
  assert.strictEqual(colRes.dissolved, true, 'village < 5 hh dissolves');
  assert.strictEqual(target.is_reserved_slot, true, 'dissolved village reverts to uninhabited slot');
  assert.strictEqual(target.households, 0);
  const refsAfter = actorsMgr.actors.filter((a) => a.role === 'refugee').length;
  assert.ok(refsAfter > refsBefore, 'dissolution spawned escaped refugee band');

  // T4: Wild intercept chases bandit raider & deducts source settlement pop
  const banditV = sim.settlementById.get('v_zhongzuo');
  banditV.households = 22;
  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 7, false);
  const raider = actorsMgr.actors.find((a) => a.id === 'ai_bandit_raider');
  raider.provId = ps.anchor_id; // co-locate or let orderAttackActor chase
  assert.strictEqual(actorsMgr.canAttackWildActor(raider.id).ok, true, 'canAttackWildActor accepts ai_bandit_raider');
  const atkR = actorsMgr.orderAttackActor(raider.id);
  assert.strictEqual(atkR.ok, true, 'orderAttackActor engages wild enemy');
  const cb = actorsMgr.getCombatAtProv(ps.anchor_id);
  assert.ok(cb, 'wild combat started');
  actorsMgr._tickSingleCombatDay(cb);
  assert.ok(banditV.households < 22 || (banditV.casualtyFifths || 0) > 0, `enemy KIA tracked on source settlement v_zhongzuo (hh=${banditV.households}, fifths=${banditV.casualtyFifths || 0})`);

  console.log(`[PASS] T3 & T4: Rural <5 collapse (refugees ${refsBefore}->${refsAfter}) & wild intercept source pop loss (22->${banditV.households}) OK`);
}

function test5MercKillWealthGiftsAndUniversalTrade() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // Mercenary raid inflicts 6..14 real kills & collapses small rural village
  const camp = sim.nomadCamps.find((c) => c.tier >= 2);
  const smallN = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && s.id !== ps.id);
  smallN.households = 9;
  sim.resources.grain = 500;
  sim.resources.salt = 100;
  const mercRes = actorsMgr.hireNomadRaid(sim.nomadCamps.indexOf(camp), smallN.id);
  assert.strictEqual(mercRes.ok, true, 'hireNomadRaid dispatched');
  const merc = actorsMgr.actors.find((a) => a.role === 'mercenary_raider');
  merc.provId = smallN.anchor_id;
  merc.path = [];
  actorsMgr.stepDay();
  assert.ok(smallN.households < 4 || smallN.is_reserved_slot, `merc killed 6-14 hh causing 9-hh village collapse (slot=${smallN.is_reserved_slot})`);

  // Unlimited wealth gifts with 4th+ surcharge
  const friendV = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && !sim.isSettlementHostile(s) && s.kind !== 'bandit');
  sim.resources.wealth = 2000;
  for (let i = 1; i <= 4; i++) {
    const q = sim.getWealthGiftQuote(friendV.id, 'light');
    assert.strictEqual(q.cost, i >= 4 ? 38 : 30, `gift #${i} cost=${q.cost} (surcharge on 4th+)`);
    const gr = sim.giftWealthToVillage(friendV.id, 'light');
    assert.strictEqual(gr.ok, true, `gift #${i} succeeded`);
  }

  // Wealth buying all 4 staples (grain, salt, wood, copper)
  sim.resources.wealth = 1000;
  const jieyi = sim.settlementById.get('cap_jieyi');
  sim.ensureSettlementStock(jieyi);
  for (const cargo of ['salt_buy', 'buy_grain', 'buy_wood', 'buy_copper']) {
    const chk = actorsMgr.canDispatchPlayerCaravan(jieyi.id, cargo);
    assert.strictEqual(chk.ok, true, `manual caravan wealth staple '${cargo}' valid: ${chk.msg}`);
  }
  sim.setTradeConfig({ buyGoal: 'wood', sellCargo: 'wealth' });
  const planWood = sim.computeAutoTradePlan(1.0, jieyi);
  assert.strictEqual(planWood.ok && planWood.gainKey === 'wood' && planWood.costKey === 'wealth', true, 'auto-trade buyGoal=wood with wealth works');

  console.log('[PASS] T5: Mercenary 6-14hh kill+collapse, unlimited wealth gifts (+25% after 3), & wealth-for-4-staples trade OK');
}

function test6To8ReconManpowerExpeditionsAndDecoupling() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr, eventEngine } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // T6: Zero ghost scouts on opening
  assert.strictEqual(sim.labor.recon, 0, 'opening labor.recon is 0');
  assert.strictEqual(actorsMgr.actors.filter((a) => a.role === 'player_scout').length, 0, '0 ghost scouts spawned at start');
  assert.strictEqual(actorsMgr.autoExploreWithScout(false).noReconLabor, true, 'autoExplore blocked cleanly at 0 recon labor');

  // Assign 1 then 2 scouts, then disband back to 0
  assert.strictEqual(sim.adjustLabor('farm', -2), true);
  assert.strictEqual(sim.adjustLabor('recon', 1), true);
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  assert.strictEqual(actorsMgr.actors.filter((a) => a.role === 'player_scout').length, 1, '1 scout spawned at recon=1');

  assert.strictEqual(sim.adjustLabor('recon', 1), true);
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  assert.strictEqual(actorsMgr.actors.filter((a) => a.role === 'player_scout').length, 2, '2 scouts spawned at recon=2');

  // Scout KIA permanently costs 1 household
  const hhBeforeWipe = sim.totalHouseholds();
  const sc2 = actorsMgr.actors.find((a) => a.id === 'player_scout_2');
  const killer = actorsMgr.actors.find((a) => a.role === 'hostile');
  sc2.provId = killer.provId;
  actorsMgr.stepDay();
  assert.strictEqual(sim.totalHouseholds(), hhBeforeWipe - 1, 'scout wipe deducted 1 household permanently');
  assert.strictEqual(sim.labor.recon, 1, 'labor.recon decremented to 1 on scout death');

  // Recall remaining scout
  assert.strictEqual(sim.adjustLabor('recon', -1), true);
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  assert.strictEqual(actorsMgr.actors.filter((a) => a.role === 'player_scout').length, 0, 'setting recon=0 removes scouts');

  // T7: Civilian expeditions work at recon=0, lock 1 labor, unescorted casualty -1hh vs escorted +15% shift
  sim.resources.grain = 200;
  const expStart = sim.startScoutExpedition('salt', null);
  assert.strictEqual(expStart.ok, true, 'civilian salt expedition works with 0 scouts');
  assert.strictEqual(sim.expeditionLaborLocked, 1, 'expedition locks 1 household temporarily');
  sim.totalDays += 15;
  sim.stepDailyTimers();
  assert.strictEqual(sim.expeditionLaborLocked, 0, 'expedition releases locked household upon completion');

  const hhPreHaz = sim.totalHouseholds();
  const hazRes = eventEngine.resolveScoutExpedition('salt', 0.97, { escorted: false, allowHazard: true });
  assert.strictEqual(hazRes.outcome, 'casualty', 'unescorted roll >= 0.95 triggers -1 hh hazard');
  assert.strictEqual(sim.totalHouseholds(), hhPreHaz - 1, 'unescorted expedition hazard deducted 1 hh');

  const escRes = eventEngine.resolveScoutExpedition('salt', 0.35, { escorted: true });
  assert.ok(escRes.outcome === 'event' || escRes.outcome === 'coarse_salt', 'escorted +0.15 shifts roll 0.35->0.20 into <0.30 top reward');

  // T8: Upgrading settlement without tech_pol_2 keeps 猎户 (radius 14)
  sim.households.core = 80;
  sim.reconcileHouseholdsAndLabor();
  sim.resources.wealth = 2000;
  sim.resources.grain = 2000;
  sim.resources.wood = 2000;
  sim.upgradeMainSettlement(); // T2
  sim.upgradeMainSettlement(); // T3 without tech_pol_2
  assert.strictEqual(sim.getPlayerReconSpec().tier, 'hunter', 'T3 without tech_pol_2 does NOT unlock 宗社斥候');
  sim.tech.unlocked.push('tech_pol_2');
  assert.strictEqual(sim.getPlayerReconSpec().tier, 'scout', 'tech_pol_2 unlocks 宗社斥候');

  console.log('[PASS] T6-T8: Real-manpower 0/1/2 scouts, civilian expeditions (+15%/hazard), & strict tech_pol_2 decoupling OK');
}

function test9And10WaterDistYieldAndFatalFloods() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr, renderer, saveSlot, loadSlot, advanceOneDay } = ctrl;
  // water_dist <= 4 founding enforcement
  const dryTile = [...sim.provById.values()].find((p) => p.passable && !p.settlement_id && sim.getProvWaterDist(p) >= 5);
  assert.ok(dryTile, 'dry tile water_dist >= 5 exists');
  assert.strictEqual(sim.validateFoundingTile(dryTile.id, true).ok, false, 'water_dist >= 5 blocked for founding');

  // Yield multipliers curve
  const mkWaterProv = (wd) => ({ id: 9999, terrain_id: 1, water_dist: wd, has_spring: false });
  assert.strictEqual(sim.getWaterYieldMultiplier(1), 1.10);
  assert.strictEqual(sim.getWaterTierInfo(mkWaterProv(1)).yieldMult, 1.10);
  assert.strictEqual(sim.getWaterTierInfo(mkWaterProv(2)).yieldMult, 1.00);
  assert.strictEqual(sim.getWaterTierInfo(mkWaterProv(3)).yieldMult, 0.80);
  assert.strictEqual(sim.getWaterTierInfo(mkWaterProv(4)).yieldMult, 0.65);

  // Spring flood warning Years 1-3 day 45 (mid-spring in 90-day seasons)
  sim.year = 1;
  sim.seasonIndex = 0;
  sim.day = 45;
  sim.floodWarningShownYear = 0;
  sim.plannedFloodLevel = 2;
  const warn = sim.checkSpringFloodWarning();
  assert.ok(warn && sim.pendingFloodWarning, 'Spring Day 45 triggers flood warning modal');

  // Flood impassability & Lv.2 vs Lv.0 catastrophic impact
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const ap = sim.provById.get(ps.anchor_id);
  const dryRural = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.tier <= 2 && s.id !== 'cap_jieyi' && s.id !== 'town_quwo');
  const ruralP = sim.provById.get(dryRural.anchor_id);
  ruralP.flood_prone = true;
  ruralP._baseFloodProne = false;
  ruralP.floodExposures = [];
  ruralP.water_dist = 0;
  dryRural.households = 15;
  sim.labor.water = 0;
  sim.households.core = 30;
  sim.reconcileHouseholdsAndLabor();
  ap.flood_prone = true;
  ap._baseFloodProne = false;
  ap.floodExposures = [];
  ap.water_dist = 0;
  const hhPreFlood = sim.totalHouseholds();

  const floodedOne = [...sim.provById.values()].find((p) => p.passable && p.flood_prone && p.neighbors.some((n) => n.crossing !== 'river' && sim.provById.get(n.id)?.passable && !sim.provById.get(n.id)?.flood_prone));
  const safeNb = sim.provById.get(floodedOne.neighbors.find((n) => n.crossing !== 'river' && sim.provById.get(n.id)?.passable && !sim.provById.get(n.id)?.flood_prone).id);
  const flRes = sim.triggerFlood(true, 2);
  assert.strictEqual(flRes.active, true);
  assert.strictEqual(floodedOne.isFloodedNow, true, 'flood_prone tile marked isFloodedNow');
  assert.deepStrictEqual(actorsMgr.findPathAStar(safeNb.id, floodedOne.id, false), [], 'flooded tile 100% impassable in A*');
  assert.ok(sim.totalHouseholds() < hhPreFlood && sim.totalHouseholds() >= 1, `catastrophic Lv.2 flood with Lv.0 defense slashed player hh (${hhPreFlood}->${sim.totalHouseholds()}) with Game Over floor`);
  assert.strictEqual(dryRural.is_reserved_slot, true, 'exposed NPC rural village with gap >= 2 collapsed to ruins');

  // Regression check: _drawFloodedTilesAndBridges & full Summer Day 10 save/load render without crashing tick()
  sim.exploredProvIds.add(floodedOne.id);
  let floodArcs = 0;
  let floodLabels = 0;
  const origArc = renderer.ctx.arc;
  const origFillText = renderer.ctx.fillText;
  renderer.ctx.arc = (...args) => { floodArcs += 1; return origArc.apply(renderer.ctx, args); };
  renderer.ctx.fillText = (txt, ...rest) => { if (txt === '汛没') floodLabels += 1; return origFillText.call(renderer.ctx, txt, ...rest); };
  try {
    renderer._drawFloodedTilesAndBridges(1.0);
  } finally {
    renderer.ctx.arc = origArc;
    renderer.ctx.fillText = origFillText;
  }
  assert.ok(floodArcs >= 1 && floodLabels >= 1, `flooded tile overlay renders safely without sim.provinces crash (arcs=${floodArcs}, labels=${floodLabels})`);

  sim.triggerFlood(false);
  assert.strictEqual(floodedOne.isFloodedNow, false, 'flood recede restores passability');

  // Reproduce load on Summer Day 21 -> walk to Summer Day 30 flood peak -> render safely
  sim.seasonIndex = 1;
  sim.day = 21;
  sim.plannedFloodLevel = 2;
  sim.pendingFloodWarning = null;
  assert.strictEqual(saveSlot('1', true), true, 'saved Summer Day 21 slot 1');
  const reloadCtrl = global.HedongHUD.createGameController('farm', 'easy');
  assert.strictEqual(reloadCtrl.loadSlot('1'), true, 'loaded Summer Day 21 slot 1');
  for (let d = 0; d < 10; d++) {
    reloadCtrl.actorsMgr.pendingThreat = null;
    reloadCtrl.actorsMgr.pendingProtectorEvent = null;
    reloadCtrl.eventEngine.pendingEvent = null;
    reloadCtrl.advanceOneDay({ suppressSeasonAudio: true });
    if (reloadCtrl.sim.day === 30 && reloadCtrl.sim.seasonIndex === 1) break;
  }
  assert.strictEqual(reloadCtrl.sim.day, 30, 'reached Summer Day 30 after loadSlot');
  assert.strictEqual(reloadCtrl.sim.floodPeakActive, true, 'Summer Day 30 floodPeakActive triggered');
  reloadCtrl.renderer.render(1.0, 0.016);

  console.log('[PASS] T9 & T10: water_dist<=4 curve, Spring flood warning, flood impassability, Summer D10 render & collapse OK');
}

function test11And12RiverCrossingBridgeAndAtomicSaveV70() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr, saveSlot, loadSlot } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);

  // Locate a river crossing pair (crossing === 'river' or 'ford')
  let bankA = null;
  let bankB = null;
  let edgeKind = null;
  for (const p of sim.provById.values()) {
    if (!p.passable || p.isFloodedNow) continue;
    for (const nb of p.neighbors) {
      if (nb.crossing !== 'river' && nb.crossing !== 'ford') continue;
      const np = sim.provById.get(nb.id);
      if (np && np.passable && !np.isFloodedNow) {
        bankA = p; bankB = np; edgeKind = nb.crossing;
        break;
      }
    }
    if (bankA) break;
  }
  assert.ok(bankA && bankB, 'found river/ford bank pair');

  // Unbridged crossing debuff 0.15 -> tech_agri_boat 0.80 -> builtBridge 1.00
  const army = actorsMgr.mobilizeMilitia(bankB.id, 7, false);
  army.lastCrossingType = 'ford';
  army.lastCrossingDay = sim.totalDays || 1;
  const enemy = {
    id: 'ford_enemy', name: '渡口敌兵', faction: 'bandits', role: 'hostile',
    unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood',
    provId: bankB.id, hp: 10, maxHp: 10, morale: 50, maxMorale: 50, path: [], stepProgress: 0,
  };
  actorsMgr.actors.push(enemy);
  actorsMgr._startCombat(army, enemy, {});
  const cb15 = actorsMgr.getCombatAtProv(bankB.id);
  assert.strictEqual(cb15.crossingMod, 0.15, 'unbridged ford attack gives 0.15x power');
  actorsMgr.retreatFromCombat(cb15.id, { bypassLock: true });

  sim.tech.unlocked.push('tech_agri_boat');
  army.provId = bankB.id;
  army.hp = 7;
  army.lastCrossingType = 'river';
  army.lastCrossingDay = sim.totalDays || 1;
  actorsMgr._startCombat(army, enemy, {});
  const cb80 = actorsMgr.getCombatAtProv(bankB.id);
  assert.strictEqual(cb80.crossingMod, 0.80, 'tech_agri_boat grants 0.80x river crossing power');
  actorsMgr.retreatFromCombat(cb80.id, { bypassLock: true });

  // Bridge construction, enemy reset to 0%, completion + river passability
  enemy.provId = ps.anchor_id;
  army.provId = bankA.id;
  sim.resources.wood = 200;
  sim.resources.wealth = 200;
  assert.equal(actorsMgr.canBuildBridge(army.id, bankB.id).ok, false, 'zero water labor cannot start a bridge');
  sim.labor.water = sim.getWaterHouseholdsNeededForLv(1) + 3;
  const hhBeforeBridge = sim.totalHouseholds();
  const waterBeforeBridge = sim.labor.water;
  const brStart = actorsMgr.startBridgeProject(army.id, bankB.id);
  assert.strictEqual(brStart.ok, true, 'bridge project started (-60 wood -40 wealth)');
  assert.equal(sim.totalHouseholds(), hhBeforeBridge, 'building spends no households');
  assert.equal(sim.labor.water, waterBeforeBridge, 'building takes no water labor slots');
  const proj = sim.bridgeProjects[0];
  for (let i = 0; i < 4; i++) {
    sim.day++; sim.totalDays++;
    actorsMgr.stepBridgeProjectsDay();
  }
  assert.strictEqual(proj.progress, 4, 'bridge progressed to day 4');

  // Enemy occupies opposite bank -> immediate reset to 0!
  enemy.provId = bankB.id;
  enemy.hp = 10;
  sim.day++; sim.totalDays++;
  actorsMgr.stepBridgeProjectsDay();
  assert.strictEqual(proj.progress, 0, 'enemy on opposite bank resets bridge progress to 0%');

  // Clear opposite bank & complete 10 days -> builtBridges populated & unblocked
  enemy.provId = ps.anchor_id;
  for (let i = 0; i < 10; i++) {
    sim.day++; sim.totalDays++;
    actorsMgr.stepBridgeProjectsDay();
  }
  assert.strictEqual(sim.hasBridgeBetween(bankA.id, bankB.id), true, 'bridge completed & registered in builtBridges');
  if (edgeKind === 'river') {
    const pathAcross = actorsMgr.findPathAStar(bankA.id, bankB.id, false);
    assert.ok(pathAcross.length >= 1, 'bridged river edge is now passable in A*');
  }

  sim.labor.water = 0;

  // v7.0 save & atomic reject
  sim.adjustLabor('farm', -1);
  sim.adjustLabor('recon', 1);
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  assert.strictEqual(saveSlot('1', true), true);
  const rawSave = JSON.parse(localStorage.getItem('hedong_v5_save_1'));
  assert.strictEqual(rawSave.sim.version, 'v7.2');
  const saveDay = sim.totalDays;

  localStorage.setItem('hedong_v5_save_2', JSON.stringify({ sim: { ...rawSave.sim, resources: null }, actors: rawSave.actors, events: rawSave.events }));
  assert.strictEqual(loadSlot('2'), false, 'corrupt v7.0 save atomically rejected');
  assert.strictEqual(sim.totalDays, saveDay, 'live state untouched after corrupt rollback');

  sim.labor.recon = 0;
  sim.builtBridges = {};
  assert.strictEqual(loadSlot('1'), true, 'valid v7.0 save loaded');
  assert.strictEqual(sim.labor.recon, 1, 'labor.recon restored cleanly');
  assert.strictEqual(sim.hasBridgeBetween(bankA.id, bankB.id), true, 'builtBridges restored cleanly');

  console.log('[PASS] T11 & T12: Crossing combat (0.15/0.80), bridge 10d+enemy reset+passability & v7.0 atomic save/load OK');
}

function test13UiOptimizationAndEdgeScroll() {
  global.window.innerWidth = 1280;
  global.window.innerHeight = 800;
  let fakeNow = 1000;
  const origPerfNow = global.performance.now;
  global.performance.now = () => fakeNow;
  try {
    const ctrl = createFoundedCtrl();
    const { audio, renderer } = ctrl;

    // 1. Persistent edgeMargin (56 default) + edgeSpeedMult (1.0 default) + uiPrefs
    assert.strictEqual(renderer.edgeMargin, 56, 'default edgeMargin is 56px');
    assert.strictEqual(renderer.edgeSpeedMult, 1.0, 'default edgeSpeedMult is 1.0');
    assert.strictEqual(audio.getUiPrefs().forecastCollapsed, true, 'forecast card defaults to collapsed');

    audio.setEdgeMargin(72);
    audio.setEdgeSpeedMult(1.5);
    audio.setUiPref('sideWidth', 420);
    audio.setUiPref('sideCollapsed', true);
    audio.setUiPref('minimapCollapsed', true);
    audio.setSectionOpen('secLabor', false);

    const audioReload = new global.HedongAudio.AudioEngine();
    assert.strictEqual(audioReload.edgeMargin, 72, 'edgeMargin persisted in HedongStorage');
    assert.strictEqual(audioReload.edgeSpeedMult, 1.5, 'edgeSpeedMult persisted in HedongStorage');
    assert.strictEqual(audioReload.getUiPrefs().sideWidth, 420, 'sideWidth persisted cleanly');
    assert.strictEqual(audioReload.getUiPrefs().sideCollapsed, true, 'sideCollapsed persisted cleanly');
    assert.strictEqual(audioReload.getUiPrefs().minimapCollapsed, true, 'minimapCollapsed persisted cleanly');
    assert.strictEqual(audioReload.getUiPrefs().sections.secLabor, false, 'collapsible section open state persisted');

    // Verify the map edges with an offset viewport.
    renderer.resize();
    renderer.canvas.getBoundingClientRect = () => ({
      left: 0, top: 58, right: 1280, bottom: 800, width: 1280, height: 742,
    });
    renderer.edgeMargin = 56;
    renderer.edgeSpeedMult = 1.0;
    function panAt(wx, wy, overHud = false) {
      renderer.centerOn(1500, 1200, 0.8);
      Object.assign(renderer.pointer, { insideWin: true, wx, wy, overHud, edgeEnterAt: 0 });
      renderer.updateEdgeScroll(0.03);
      assert.deepStrictEqual([renderer.cam.x, renderer.cam.y], [1500, 1200], 'edge dwell blocks instant movement');
      fakeNow += 90;
      renderer.updateEdgeScroll(0.03);
      return [renderer.cam.x - 1500, renderer.cam.y - 1200];
    }

    assert.ok(panAt(640, 59)[1] < 0, 'map edge directly below the header pans up');
    assert.deepStrictEqual(panAt(640, 120), [0, 0], 'point outside the map edge margin does not pan');
    assert.deepStrictEqual(panAt(640, 5, true), [0, 0], 'window edge inside the header does not pan');
    assert.deepStrictEqual(panAt(1278, 400, true), [0, 0], 'overlay at the map edge does not pan');
    assert.ok(panAt(1250, 400)[0] > 0, 'right map edge pans right');
    assert.ok(panAt(2, 400)[0] < 0, 'left map edge pans left');
    const [downRightX, downRightY] = panAt(1278, 798);
    assert.ok(downRightX > 0 && downRightY > 0, 'map corner pans diagonally');
    renderer.edgeScrollEnabled = false;
    assert.deepStrictEqual(panAt(640, 59), [0, 0], 'setting disables mouse edge scroll');
    renderer.edgeScrollEnabled = true;

    // Fullscreen map with independent HUD controls in each corner.
    renderer.canvas.getBoundingClientRect = () => ({
      left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800,
    });
    let hit = renderer.canvas;
    document.elementFromPoint = () => hit;
    assert.ok(panAt(640, 1, true)[1] < 0, 'uncovered top center pans up even after leaving a control');
    const beforeResource = renderer.cam.y;
    hit = document.getElementById('res-army-plaque');
    Object.assign(renderer.pointer, { wx: 220, wy: 28, overHud: true });
    renderer.updateEdgeScroll(0.03);
    assert.strictEqual(renderer.cam.y, beforeResource, 'moving onto a resource plaque stops active scroll');
    assert.strictEqual(renderer.pointer.edgeEnterAt, 0, 'HUD hit clears the mouse dwell');
    assert.deepStrictEqual(panAt(220, 28, true), [0, 0], 'hovering a resource plaque stays still');
    hit = document.getElementById('res-more-panel');
    assert.deepStrictEqual(panAt(80, 50, true), [0, 0], 'open resource panel blocks scrolling');
    hit = document.getElementById('btn-settings');
    assert.deepStrictEqual(panAt(1100, 28, true), [0, 0], 'settings button blocks scrolling');
    delete document.elementFromPoint;

    // WASD panning works even when pointer is inside HUD/center
    renderer.pointer.insideWin = false;
    const keyStartX = renderer.cam.x;
    renderer.keysHeld.add('KeyA');
    renderer.updateEdgeScroll(0.03);
    assert.ok(renderer.cam.x < keyStartX, 'WASD KeyA pans camera left');
    renderer.keysHeld.clear();

    // Floor curve helper sanity check
    assert.ok(Math.abs(renderer._edgeRamp(55, 56) - (0.35 + 0.65 * (1 / 56))) < 0.01, 'edge entry starts at 0.35 floor speed');
    assert.strictEqual(renderer._edgeRamp(0, 56), 1.0, 'edge extreme reaches 1.0 full speed');

    console.log('[PASS] T13: Map viewport edge scroll, resource HUD, 80ms dwell, WASD & UI prefs persistence OK');
  } finally {
    global.performance.now = origPerfNow;
  }
}

function test14NpcAiRefugeePoliciesFloodRepathAndClanBirth() {
  // 1. Smart NPC 12-season autonomous development (anti-collapse, flood defense, growth, T1->T2 upgrade)
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr, saveSlot, loadSlot } = ctrl;
  const ruralsBefore = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit' && s.tier === 1 && s.hierarchy !== 'city' && s.hierarchy !== 'town');
  assert.ok(ruralsBefore.length >= 10, 'at least 10 rural T1 NPCs exist');
  const sampleGrower = ruralsBefore[0];
  sim.ensureSettlementStock(sampleGrower);
  sampleGrower.households = 26;
  sampleGrower.stock.wood = 90;
  sampleGrower.stock.wealth = 60;
  sampleGrower.stock.grain = 300;
  sampleGrower.stock.salt = 50;
  const sampleExposed = ruralsBefore.find((s) => {
    const p = sim.provById.get(s.anchor_id);
    return p && (sim.getProvWaterDist(p) <= 1 || p.flood_prone);
  }) || ruralsBefore[1];
  sim.ensureSettlementStock(sampleExposed);
  const sampleExpProv = sim.provById.get(sampleExposed.anchor_id);
  sampleExpProv.flood_prone = true;
  sampleExposed.floodDefenseLv = 0;
  sampleExposed.stock.wood = 50;
  sampleExposed.stock.wealth = 35;

  const avgPopStart = ruralsBefore.reduce((sum, s) => sum + s.households, 0) / ruralsBefore.length;
  for (let i = 0; i < 12; i++) {
    sim.settleSeason();
  }
  const avgPopEnd = ruralsBefore.reduce((sum, s) => sum + s.households, 0) / ruralsBefore.length;
  const crisisRurals = ruralsBefore.filter((s) => Boolean(s.crisisState));
  assert.ok(avgPopEnd > avgPopStart, `NPC average rural pop grew cleanly (${avgPopStart.toFixed(1)} -> ${avgPopEnd.toFixed(1)})`);
  assert.strictEqual(crisisRurals.length, 0, `no peaceful rural NPC entered starvation/salt crisis after 12 seasons (got ${crisisRurals.length})`);
  assert.ok(sampleExposed.floodDefenseLv >= 1, `exposed NPC built floodDefenseLv=${sampleExposed.floodDefenseLv} >= 1`);
  assert.strictEqual(sampleGrower.tier, 2, 'rich populated T1 NPC autonomously upgraded to T2');
  assert.strictEqual(sampleGrower.sprite_type, 't2_palisade', 'upgraded NPC sprite updated to t2_palisade');

  // 2. Natural peaceful clan childbirth without captives (core / inlaw natural reproduction)
  const ctrlClan = createFoundedCtrl();
  const sClan = ctrlClan.sim;
  sClan.households = { core: 10, inlaw: 8, external: 0, serf: 2 };
  sClan.reconcileHouseholdsAndLabor();
  sClan.concubineGrowthPool = 0;
  sClan.clanBirthProgress = 0;
  sClan.stability = 80;
  sClan.taxRate = 0.15;
  sClan.resources.grain = 700;
  sClan.resources.salt = 100;
  const kinStart = sClan.households.core + sClan.households.inlaw;
  for (let i = 0; i < 3; i++) sClan.settleSeason();
  const kinEnd = sClan.households.core + sClan.households.inlaw;
  assert.ok(kinEnd > kinStart, `peaceful clan households grew without war (${kinStart} -> ${kinEnd})`);

  // 3. Refugee policies (4 stances + tight-stock auto-close) & full-household absorption
  const ctrlRef = createFoundedCtrl();
  const rSim = ctrlRef.sim;
  const rAm = ctrlRef.actorsMgr;
  const rPs = rSim.settlementById.get(rSim.playerSettlementId);
  rSim.households = { core: 8, inlaw: 2, external: 0, serf: 2 };
  rSim.reconcileHouseholdsAndLabor();
  rSim.resources.grain = 900;
  rSim.resources.salt = 120;
  rSim.resources.wood = 400;
  rSim.resources.wealth = 300;
  rSim.stability = 70;
  assert.ok(rSim.getPlayerPopRoom() >= 15, 'T1 popCap 30 (12/30) leaves >= 15 room for multi-household refugee absorption');

  // open_free: 6-hh band adds FULL +6 external (not clamped at +2!) & +1 prestige
  rSim.setRefugeePolicy('open_free');
  const presPre = rSim.prestige;
  const extPre = rSim.households.external;
  const refOpen = {
    id: 'test_ref_open', name: '逃荒难民队（6户）', faction: 'neutral', role: 'refugee',
    refugeeMode: 'asylum', asylumSettlementId: rPs.id, households: 6, sourceName: '古绛',
    unitKey: 'unit_militia_wood', spriteType: 'actor_refugee', provId: rPs.anchor_id, targetSlotId: rPs.anchor_id,
    hp: 6, maxHp: 6, morale: 45, maxMorale: 45, chariot: false, path: [], stepProgress: 0,
  };
  rAm.actors.push(refOpen);
  rAm.stepDay();
  assert.strictEqual(rSim.households.external - extPre, 6, 'open_free absorbed FULL 6 refugee households (no +2 cap)');
  assert.ok(rSim.prestige >= presPre + 1, 'open_free granted +1 prestige');

  // paid_free: accepts with means (+wealth/+grain), rejects destitute
  rSim.setRefugeePolicy('paid_free');
  const paidOk = rSim.evaluatePlayerRefugeeReception(4, { forceMeans: true });
  const paidPoor = rSim.evaluatePlayerRefugeeReception(4, { forceMeans: false });
  assert.ok(paidOk.accept && paidOk.role === 'external' && paidOk.gainHh === 4 && paidOk.wealthGain === 8 && paidOk.grainGain === 0.8, 'paid_free awards wealth+grain on entry');
  assert.strictEqual(paidPoor.accept, false, 'paid_free rejects destitute refugees');

  // enslave_serf: 5-hh band adds FULL +5 serf and reduces stab/prestige by 1
  rSim.setRefugeePolicy('enslave_serf');
  const serfPre = rSim.households.serf;
  const stabPre = rSim.stability;
  const refSerf = {
    id: 'test_ref_serf', name: '逃荒难民队（5户）', faction: 'neutral', role: 'refugee',
    refugeeMode: 'asylum', asylumSettlementId: rPs.id, households: 5, sourceName: '平阳',
    unitKey: 'unit_militia_wood', spriteType: 'actor_refugee', provId: rPs.anchor_id, targetSlotId: rPs.anchor_id,
    hp: 5, maxHp: 5, morale: 45, maxMorale: 45, chariot: false, path: [], stepProgress: 0,
  };
  rAm.actors.push(refSerf);
  rAm.stepDay();
  assert.strictEqual(rSim.households.serf - serfPre, 5, 'enslave_serf absorbed FULL 5 into serfs');
  assert.strictEqual(rSim.stability, stabPre - 1, 'enslave_serf cost -1 stability');

  // closed & tight-stock auto-close
  rSim.setRefugeePolicy('closed');
  assert.strictEqual(rSim.canPlayerAcceptRefugeeCandidate().ok, false, 'closed policy rejects player asylum');
  rSim.setRefugeePolicy('open_free');
  rSim.setRefugeeAutoCloseWhenTight(true);
  rSim.resources.grain = 90;
  assert.strictEqual(rSim.canPlayerAcceptRefugeeCandidate().ok, false, 'autoCloseWhenTight blocks asylum when grain < 150');
  rSim.resources.grain = 900;
  assert.strictEqual(rSim.canPlayerAcceptRefugeeCandidate().ok, true, 'autoCloseWhenTight re-opens once grain >= 150 & salt >= 20');

  // Policy persistence across save/load
  rSim.setRefugeePolicy('paid_free');
  rSim.setRefugeeAutoCloseWhenTight(true);
  rSim.clanBirthProgress = 0.75;
  assert.strictEqual(ctrlRef.saveSlot('1', true), true);
  rSim.setRefugeePolicy('open_free');
  rSim.setRefugeeAutoCloseWhenTight(false);
  rSim.clanBirthProgress = 0;
  assert.strictEqual(ctrlRef.loadSlot('1'), true);
  assert.strictEqual(rSim.refugeePolicy, 'paid_free', 'refugeePolicy persisted in save/load');
  assert.strictEqual(rSim.refugeeAutoCloseWhenTight, true, 'refugeeAutoCloseWhenTight persisted in save/load');
  assert.strictEqual(rSim.clanBirthProgress, 0.75, 'clanBirthProgress persisted in save/load');

  // 4. Post-flood stuck refugee automatic re-pathing regression
  rSim.setRefugeePolicy('open_free');
  rSim.setRefugeeAutoCloseWhenTight(false);
  const nearbyIds = [...rSim.bfsGraphDist([rPs.anchor_id], true, 15).keys()];
  const startProv = nearbyIds.map((id) => rSim.provById.get(id)).find((p) => {
    if (!p.passable || p.id === rPs.anchor_id) return false;
    const path = rAm.findPathAStar(p.id, rPs.anchor_id, false);
    return path.length >= 2 && rAm._estimateActorEtaDays({ role: 'refugee', provId: p.id, path }) <= 15;
  });
  assert.ok(startProv, 'found multi-step land route for flood-block refugee test');
  const initPath = rAm.findPathAStar(startProv.id, rPs.anchor_id, false);
  const blockTile = rSim.provById.get(initPath[0]);
  blockTile.floodExposures = [{ minLv: 1, maxLv: 1 }];
  const refFlood = {
    id: 'test_ref_flood', name: '受阻难民队（3户）', faction: 'neutral', role: 'refugee',
    refugeeMode: 'asylum', asylumSettlementId: rPs.id, households: 3, sourceName: '闻喜',
    unitKey: 'unit_militia_wood', spriteType: 'actor_refugee', provId: startProv.id, targetSlotId: rPs.anchor_id,
    hp: 3, maxHp: 3, morale: 45, maxMorale: 45, chariot: false, path: [...initPath], stepProgress: 0.99,
    refugeeCohorts: [{ households: 3, cash: 0, rations: 24, departedDay: rSim.totalDays }],
    refugeeRationDays: 24, lastRationDay: rSim.totalDays,
  };
  rAm.actors.push(refFlood);
  rSim.triggerFlood(true, 1, { skipImpact: true });
  assert.strictEqual(blockTile.isFloodedNow, true, 'first hop tile is flooded');
  rAm.stepDay();
  assert.ok(!refFlood.path.includes(blockTile.id), 'route does not cross the flooded tile');

  // Now recede flood and stepDay: refugee MUST automatically re-path and not remain frozen!
  rSim.triggerFlood(false);
  assert.strictEqual(blockTile.isFloodedNow, false, 'flood receded');
  rSim.totalDays++;
  rAm.stepDay();
  assert.ok(refFlood.path.length > 0 || refFlood.provId === refFlood.targetSlotId, `refugee resumed marching after flood receded (pathLen=${refFlood.path.length})`);

  console.log('[PASS] T14: Smart NPC 12-season dev, natural clan births, 4 refugee policies+full pop, & post-flood re-pathing OK');
}

function test15FloodDefenseHintsAndCustomDraftSize() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr, refreshAll } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  assert.ok(ps, 'player settlement exists');

  // Bump population to 52 households (T2 popCap=75, maxArmyCap=26 > 15)
  ps.tier = 2;
  sim.households.external += 37;
  sim.reconcileHouseholdsAndLabor();
  assert.strictEqual(sim.totalHouseholds(), 52, 'total households === 52');
  assert.strictEqual(sim.getSettlementMaxArmyCap(ps), 26, 'army cap === 26 (> 15)');

  // Verify exact flood household thresholds (12% / 22% / 30%)
  assert.strictEqual(sim.getWaterHouseholdsNeededForLv(1), Math.ceil(52 * 0.12), 'Lv.1 water threshold = 7 hh');
  assert.strictEqual(sim.getWaterHouseholdsNeededForLv(2), Math.ceil(52 * 0.22), 'Lv.2 water threshold = 12 hh');
  assert.strictEqual(sim.getWaterHouseholdsNeededForLv(3), Math.ceil(52 * 0.30), 'Lv.3 water threshold = 16 hh');

  sim.tech.unlocked.push('tech_agri_2');
  assert.strictEqual(sim.getMaxTechFloodCap(), 2, 'tech_agri_2 raises flood cap to Lv.2');
  sim.labor.water = 7;
  assert.strictEqual(sim.getSettlementFloodDefenseLv(ps), 1, '7 water hh reaches Lv.1');
  refreshAll();
  const wHint = document.getElementById('water-def-hint').textContent;
  assert.ok(wHint.includes('Lv.1') && wHint.includes('12户') && wHint.includes('Lv.2'), `water-def-hint shows Lv.1 & next Lv.2 threshold: ${wHint}`);
  const defBoxHtml = document.getElementById('village-defense-status').innerHTML;
  assert.ok(defBoxHtml.includes('7 户') && defBoxHtml.includes('12 户') && defBoxHtml.includes('16 户'), `village-defense-status renders all 3 water thresholds: ${defBoxHtml}`);

  sim.labor.water = 12;
  assert.strictEqual(sim.getSettlementFloodDefenseLv(ps), 2, '12 water hh reaches Lv.2');

  // Custom draft size (> 15 bug fixed, custom < max allowed, default no-arg uses full room)
  sim.resources.grain = 500;
  sim.draftCooldown = 0;

  const rCustomBig = actorsMgr.draftMilitiaPolicy(22);
  assert.strictEqual(rCustomBig.ok, true, `custom draft 22 (>15) succeeded: ${rCustomBig.msg}`);
  let army = actorsMgr.getMainSettlementArmy();
  assert.strictEqual(army.hp, 22, 'drafted exact custom 22 men instead of capping at 15');
  assert.strictEqual(sim.mobilizedHouseholds, 22, 'mobilizedHouseholds matches 22');

  // Disband and test custom small draft (7 men)
  const rDisband1 = actorsMgr.disbandMainLevies();
  assert.strictEqual(rDisband1.mode, 'disband', 'disbanded 22-man army');
  sim.draftCooldown = 0;
  const rCustomSmall = actorsMgr.draftMilitiaPolicy(7);
  assert.strictEqual(rCustomSmall.ok, true, `custom draft 7 succeeded: ${rCustomSmall.msg}`);
  army = actorsMgr.getMainSettlementArmy();
  assert.strictEqual(army.hp, 7, 'drafted exact custom 7 men');

  // Disband and test default full-room draft (no argument -> 26 men, not 15)
  const rDisband2 = actorsMgr.disbandMainLevies();
  assert.strictEqual(rDisband2.mode, 'disband', 'disbanded 7-man army');
  sim.draftCooldown = 0;
  const rDefaultFull = actorsMgr.draftMilitiaPolicy();
  assert.strictEqual(rDefaultFull.ok, true, `default full draft succeeded: ${rDefaultFull.msg}`);
  army = actorsMgr.getMainSettlementArmy();
  assert.strictEqual(army.hp, 26, 'default draft raised full 26 men (not clamped at 15)');

  console.log('[PASS] T15: Flood household threshold hints & custom militia draft (>15 fix) OK');
}

function test16TierScaledPopTransferAndExternalVassalTransfer() {
  const ctrl = createFoundedCtrl();
  const { sim, saveSlot, loadSlot } = ctrl;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  assert.ok(ps, 'player settlement exists');

  // 1. Verify T1..T6 seasonal pop transfer caps: 3 / 6 / 10 / 18 / 35 / 60
  const expectedCaps = { 1: 3, 2: 6, 3: 10, 4: 18, 5: 35, 6: 60 };
  for (let t = 1; t <= 6; t++) {
    ps.tier = t;
    assert.strictEqual(sim.getSeasonalPopTransferCap(), expectedCaps[t], `T${t} transfer cap === ${expectedCaps[t]}`);
  }

  // 2. External vassal bidirectional pop transfer at T3 (cap = 10)
  ps.tier = 3; // T3 popCap = 100, transferCap = 10
  sim.households = { core: 10, inlaw: 5, external: 60, serf: 5 }; // total = 80
  sim.reconcileHouseholdsAndLabor();
  sim.resources.grain = 500;

  const extVassal = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && s.kind !== 'bandit' && s.tier === 1);
  assert.ok(extVassal, 'found rural external village to vassalize');
  extVassal.owner = 'player';
  extVassal.relation = 'vassal';
  extVassal.isVassal = true;
  extVassal.tributeToPlayer = true;
  extVassal.isKinBranch = false;
  extVassal.subType = 'vassal';
  extVassal.households = 20;
  extVassal.branchPop = null;
  extVassal.transferCooldownSeasons = 0;

  const chkPush = sim.canTransferKinPopulation(extVassal.id, 'to_branch', 'free');
  assert.strictEqual(chkPush.ok, true, `external vassal allows to_branch push: ${chkPush.msg}`);
  assert.strictEqual(chkPush.count, 10, 'T3 allows transferring 10 hh/season to external vassal');

  const coreBefore = sim.households.core;
  const pushRes = sim.transferKinPopulation(extVassal.id, 'to_branch', 'free');
  assert.strictEqual(pushRes.ok, true, `push to external vassal ok: ${pushRes.msg}`);
  assert.strictEqual(pushRes.count, 10);
  assert.strictEqual(extVassal.households, 30, 'external vassal grew 20 -> 30');
  assert.strictEqual(sim.totalHouseholds(), 70, 'main shrunk 80 -> 70');
  assert.strictEqual(extVassal.branchPop.core, 0, 'native+pushed external kept 0 core (no laundering)');

  // Pull back 10 free from external vassal -> lands in external, vassal stays >= 5
  extVassal.transferCooldownSeasons = 0;
  const pullRes = sim.transferKinPopulation(extVassal.id, 'to_main', 'free');
  assert.strictEqual(pullRes.ok, true, `pull from external vassal ok: ${pullRes.msg}`);
  assert.strictEqual(pullRes.count, 10);
  assert.strictEqual(extVassal.households, 20, 'external vassal returned 30 -> 20');
  assert.strictEqual(sim.totalHouseholds(), 80, 'main restored 70 -> 80');
  assert.strictEqual(sim.households.core, coreBefore, 'no phantom core households added during pull from external vassal');

  // Minimum 5-hh guard on external vassal
  extVassal.transferCooldownSeasons = 0;
  extVassal.households = 8;
  extVassal.branchPop = { core: 0, inlaw: 0, external: 8, serf: 0 };
  const pullGuard = sim.transferKinPopulation(extVassal.id, 'to_main', 'free');
  assert.strictEqual(pullGuard.ok, true, 'can pull excess above 5 hh');
  assert.strictEqual(pullGuard.count, 3, 'pulls max 8-5 = 3 hh to prevent <5 collapse');
  assert.strictEqual(extVassal.households, 5, 'external vassal never drops below 5 hh');

  // Target popCap clamp (26/30 can only push 4; 30/30 blocks)
  extVassal.transferCooldownSeasons = 0;
  extVassal.households = 26;
  extVassal.branchPop = { core: 0, inlaw: 0, external: 20, serf: 6 };
  const pushClamp = sim.transferKinPopulation(extVassal.id, 'to_branch', 'free');
  assert.strictEqual(pushClamp.ok, true, 'clamped push to 30 cap succeeded');
  assert.strictEqual(pushClamp.count, 4, 'pushed exactly 4 to fill 26 -> 30 cap');
  assert.strictEqual(extVassal.households, 30);
  extVassal.transferCooldownSeasons = 0;
  const pushFullBlocked = sim.canTransferKinPopulation(extVassal.id, 'to_branch', 'free');
  assert.strictEqual(pushFullBlocked.ok, false, 'push blocked when external vassal is full at 30/30');

  // Save/load preserves external vassal branchPop & cooldown
  extVassal.transferCooldownSeasons = 1;
  assert.strictEqual(saveSlot('1', true), true);
  extVassal.transferCooldownSeasons = 0;
  extVassal.branchPop = { core: 0, inlaw: 0, external: 1, serf: 49 };
  assert.strictEqual(loadSlot('1'), true);
  const reloadedV = sim.settlementById.get(extVassal.id);
  assert.strictEqual(reloadedV.transferCooldownSeasons, 1, 'external vassal transferCooldownSeasons persisted');
  assert.deepStrictEqual(reloadedV.branchPop, { core: 0, inlaw: 0, external: 24, serf: 6 }, 'external vassal branchPop exact composition persisted');

  console.log('[PASS] T16: Tier-scaled pop transfer (3/6/10/18/35/60) & external vassal transfer+persistence OK');
}


function createCampaignFixture() {
  const ctrl = createFoundedCtrl();
  const { sim, actorsMgr } = ctrl;
  const main = sim.settlementById.get(sim.playerSettlementId);
  main.tier = 3;
  actorsMgr.actors = [];
  sim.resources.grain = 1000;
  sim.resources.wealth = 1000;
  sim.resources.salt = 100;
  const neutrals = sim.settlements.filter((s) => !s.is_reserved_slot && s.owner === 'neutral' && s.subType === 'neutral');
  assert.ok(neutrals.length >= 6, 'fixture needs six independent villages');
  const target = neutrals[0];
  const byDistance = neutrals.slice(1).sort((a, b) =>
    Math.hypot(a.pos_px[0] - target.pos_px[0], a.pos_px[1] - target.pos_px[1])
      - Math.hypot(b.pos_px[0] - target.pos_px[0], b.pos_px[1] - target.pos_px[1]));
  const [first, second, childA, childB] = byDistance;
  target.households = 18;
  target.discoveredByPlayer = true;
  for (const s of [first, second, childA, childB]) {
    s.households = 46;
    s.vassalLoyalty = 95;
  }
  first.tier = 3;
  second.tier = 1;
  assert.ok(sim.resolveConquestChoice(first.id, 'vassal').ok);
  assert.ok(sim.resolveConquestChoice(second.id, 'vassal').ok);
  assert.ok(sim.resolveConquestChoice(childA.id, 'subvassal', { parentId: first.id }).ok);
  assert.ok(sim.resolveConquestChoice(childB.id, 'subvassal', { parentId: second.id }).ok);
  for (const s of [first, second, childA, childB]) {
    sim.ensureSettlementStock(s);
    s.buildFocus = 'defense';
    s.vassalLoyalty = 95;
  }
  return { ...ctrl, first, second, childA, childB, target };
}

function tickCampaign(sim, actorsMgr, predicate, limit = 360) {
  for (let i = 0; i < limit && !predicate(); i++) {
    sim.totalDays++;
    actorsMgr.stepDay();
  }
  assert.ok(predicate(), 'waited for campaign state, got ' + JSON.stringify({
    campaign: actorsMgr.campaign, pending: actorsMgr.pendingConquest?.settlement.id, events: sim.events.slice(0, 4),
  }));
}

function test17CampaignAidRewardsAndRoundTrips() {
  const { sim, actorsMgr, saveSlot, loadSlot, first, second, childA, childB, target } = createCampaignFixture();
  assert.strictEqual(sim.getExternalVassals().length, 2, 'only direct vassals count against the player cap');
  assert.strictEqual(sim.canAwardConquest(target.id, second.id).ok, false, 'a full lord cannot take another vassal');
  assert.strictEqual(sim.canAwardConquest(target.id, childA.id).ok, false, 'a second-tier village cannot create a third tier');
  assert.strictEqual(actorsMgr.canLevyVassalMilitia(childA.id).ok, false, 'manual orders cannot bypass the lord');

  const initialFunds = { ...sim.resources };
  const initialStock = { ...first.stock };
  assert.strictEqual(sim.transferSubjectAid(first.id, { grain: 10, wealth: initialFunds.wealth + 1 }).ok, false);
  assert.strictEqual(sim.transferSubjectAid(childA.id, { grain: 2 }).ok, false);
  assert.strictEqual(sim.transferSubjectAid(first.id, { grain: 20.5, wealth: 4 }).ok, false);
  assert.deepStrictEqual(sim.resources, initialFunds);
  assert.deepStrictEqual(first.stock, initialStock);
  assert.ok(sim.transferSubjectAid(first.id, { grain: 71, wealth: 23 }).ok);
  assert.strictEqual(first.stock.grain, initialStock.grain + 71);
  assert.strictEqual(first.stock.wealth, initialStock.wealth + 23);
  assert.strictEqual(sim.resources.grain, initialFunds.grain - 71);
  assert.strictEqual(sim.resources.wealth, initialFunds.wealth - 23);
  assert.strictEqual(first.vassalLoyalty, 95);

  const preview = actorsMgr.previewCampaign(target.id);
  assert.ok(preview.ok, preview.msg);
  assert.strictEqual(preview.units.length, 4, 'both direct lords and both children can assemble');
  const ids = [first.id, second.id, childA.id, childB.id];
  const stocks = new Map(ids.map((id) => [id, { ...sim.settlementById.get(id).stock }]));
  const fundsBefore = { ...sim.resources };
  const bounty = { grain: 17, salt: 7, wealth: 11 };
  const prestigeBefore = sim.prestige;
  assert.strictEqual(actorsMgr.startCampaign(target.id, [], bounty).ok, false);
  assert.strictEqual(actorsMgr.startCampaign(target.id, null, { salt: 101 }).ok, false);
  assert.deepStrictEqual(sim.resources, fundsBefore);
  assert.strictEqual(sim.prestige, prestigeBefore);
  assert.ok(actorsMgr.startCampaign(target.id, null, bounty).ok);
  assert.strictEqual(actorsMgr.startCampaign(target.id, null, bounty).ok, false);
  assert.strictEqual(sim.resources.grain, fundsBefore.grain - bounty.grain - preview.grainCost);
  for (const key of ['salt', 'wealth']) assert.strictEqual(sim.resources[key], fundsBefore[key] - bounty[key]);
  assert.strictEqual(sim.prestige, prestigeBefore + preview.justification.prestigeDelta, 'formal war penalty exactly once');
  assert.strictEqual(sim.mobilizedHouseholds, 0, 'no main-settlement labor requisition');
  const member = actorsMgr.campaign.members[0];
  assert.strictEqual(actorsMgr.orderMove(member.actorId, target.anchor_id).ok, false);
  assert.ok(saveSlot('1', true));
  assert.ok(loadSlot('1'));
  assert.strictEqual(actorsMgr.campaign.bountyStatus, 'held');
  assert.strictEqual(sim.getSubjectSuzerain(sim.settlementById.get(childA.id)).id, first.id);

  tickCampaign(sim, actorsMgr, () => actorsMgr.campaign?.phase === 'siege');
  const siege = actorsMgr.combats.find((c) => c.campaignId === actorsMgr.campaign.id);
  const initialParticipants = siege.playerUnits.length;
  assert.ok(siege.playerUnits.reduce((sum, u) => sum + u.contributeHp, 0) > preview.garrison.expectedHp,
    'The vanguard outnumbers the garrison');
  assert.strictEqual(actorsMgr.newCombatStartedToday, false, 'delegated battle does not require a manual start');
  assert.ok(saveSlot('2', true));
  assert.ok(loadSlot('2'));
  const restoredSiege = actorsMgr.combats.find((c) => c.campaignId);
  assert.strictEqual(restoredSiege.playerUnits.length, initialParticipants);
  const mainPopulation = sim.totalHouseholds();
  const readOriginLoss = (id) => {
    const s = sim.settlementById.get(id);
    return -5 * s.households + (s.casualtyFifths || 0);
  };
  const beforeBattleLoss = ids.reduce((sum, id) => sum + readOriginLoss(id), 0);
  const beforeBattleDeaths = restoredSiege.totalPlayerKIA;
  tickCampaign(sim, actorsMgr, () => Boolean(actorsMgr.pendingConquest));
  const afterBattleLoss = ids.reduce((sum, id) => sum + readOriginLoss(id), 0);
  assert.ok(restoredSiege.totalPlayerKIA > beforeBattleDeaths);
  assert.strictEqual(afterBattleLoss - beforeBattleLoss, 2 * (restoredSiege.totalPlayerKIA - beforeBattleDeaths));
  assert.strictEqual(sim.totalHouseholds(), mainPopulation);
  assert.strictEqual(actorsMgr.pendingConquest.settlement.id, target.id);
  assert.strictEqual(actorsMgr.campaign.bountyStatus, 'paid');

  const contributions = new Map(restoredSiege.playerUnits.map((u) => [u.originSettlementId, u.contributeHp]));
  const totalContribution = [...contributions.values()].reduce((sum, men) => sum + men, 0);
  for (const key of Object.keys(bounty)) {
    let totalPaid = 0;
    for (const id of ids) {
      const paid = sim.settlementById.get(id).stock[key] - stocks.get(id)[key];
      const share = bounty[key] * (contributions.get(id) || 0) / totalContribution;
      assert.ok(paid === Math.floor(share) || paid === Math.ceil(share));
      totalPaid += paid;
    }
    assert.strictEqual(totalPaid, bounty[key], 'entire escrow paid once to participants');
  }

  assert.ok(saveSlot('3', true));
  assert.ok(loadSlot('3'));
  assert.strictEqual(actorsMgr.campaign.bountyStatus, 'paid');
  assert.strictEqual(actorsMgr.resolvePendingConquest('subvassal', { parentId: second.id }).ok, false);
  assert.ok(actorsMgr.resolvePendingConquest('subvassal', { parentId: first.id }).ok);
  assert.strictEqual(actorsMgr.resolvePendingConquest('subvassal', { parentId: first.id }).ok, false);
  const conquered = sim.settlementById.get(target.id);
  assert.strictEqual(sim.getSubjectSuzerain(conquered).id, first.id);
  assert.strictEqual(sim.getExternalVassals().length, 2);
  assert.strictEqual(sim.getIndirectVassals(sim.settlementById.get(first.id)).length, 2);
  assert.strictEqual(sim.resources.salt, fundsBefore.salt - bounty.salt);
  tickCampaign(sim, actorsMgr, () => !actorsMgr.campaign);
  assert.strictEqual(actorsMgr.actors.some((a) => a.campaignId), false);
  console.log('[PASS] T17: Aid, four-part coalition, shared siege, one-time proportional bounty, campaign saves and sub-vassal disposition');
}

function test18CampaignCancellationAndVassalSuccession() {
  const { sim, actorsMgr, first, second, childA, target } = createCampaignFixture();
  const bounty = { grain: 37, salt: 4, wealth: 15 };
  const before = { ...sim.resources };
  assert.ok(actorsMgr.startCampaign(target.id, [first.id, second.id], bounty).ok);
  assert.ok(actorsMgr.cancelCampaign().ok);
  assert.strictEqual(actorsMgr.cancelCampaign().ok, false);
  tickCampaign(sim, actorsMgr, () => !actorsMgr.campaign);
  assert.deepStrictEqual(sim.resources, before, 'repeat cancellation cannot duplicate the refund');
  assert.strictEqual(first.lastLevyYear, sim.year, 'yearly levy use is retained');
  assert.strictEqual(actorsMgr.startCampaign(target.id, [first.id], {}).ok, false);
  sim.year++;
  const prestigeAfterDeclaration = sim.prestige;
  const provision = actorsMgr.previewCampaign(target.id, [first.id]).grainCost;
  assert.ok(actorsMgr.startCampaign(target.id, [first.id], bounty).ok);
  const overdue = actorsMgr.campaign;
  assert.strictEqual(sim.prestige, prestigeAfterDeclaration, 'retrying an already-declared war does not charge the penalty again');
  const blocked = sim.provById.get(actorsMgr.campaign.rallyId);
  const oldFlood = blocked.isFloodedNow;
  blocked.isFloodedNow = true;
  sim.totalDays = actorsMgr.campaign.deadline + 1;
  tickCampaign(sim, actorsMgr, () => !actorsMgr.campaign);
  blocked.isFloodedNow = oldFlood;
  const expectedGrain = Number((before.grain - provision + overdue.grainRations / 10).toFixed(2));
  assert.deepStrictEqual(sim.resources, { ...before, grain: expectedGrain }, 'an unreachable rally returns the bounty and unused provisions');
  assert.strictEqual(actorsMgr.actors.some((a) => a.campaignId), false);

  const random = Math.random;
  const originalEconomy = sim._stepNpcEconomySeason;
  const childTribute = sim.computeVassalSeasonalTribute(childA);
  const parentBalance = { ...first.stock };
  let parentAfterTribute;
  sim._stepNpcEconomySeason = function () {
    parentAfterTribute = { ...first.stock };
    return originalEconomy.call(this);
  };
  first.vassalLoyalty = 0;
  first.tributeLevel = 'heavy';
  const parentOwnTribute = sim.computeVassalSeasonalTribute(first);
  try {
    Math.random = () => 0;
    sim.settleSeason();
  } finally {
    Math.random = random;
    sim._stepNpcEconomySeason = originalEconomy;
  }
  assert.strictEqual(
    parentAfterTribute.grain - parentBalance.grain,
    childTribute.grain - parentOwnTribute.grain,
    'parent gains second-tier grain tribute minus its own deducted grain tribute'
  );
  for (const k of ['wealth', 'wood', 'copper']) {
    assert.strictEqual(parentAfterTribute[k] - parentBalance[k], childTribute[k]);
  }
  assert.strictEqual(first.owner, 'neutral');
  assert.strictEqual(childA.owner, 'neutral');
  assert.strictEqual(sim.getSubjectSuzerain(childA), first);
  assert.ok(sim.isSettlementHostile(childA), 'the second tier leaves with its rebelling lord');
  first.households = 4;
  assert.ok(sim.dissolveVillageBelowThreshold(first.id).dissolved);
  assert.strictEqual(sim.getSubjectSuzerain(childA), null);
  assert.strictEqual(childA.subType, 'neutral');
  assert.strictEqual(sim.isSettlementHostile(childA), false);
  console.log('[PASS] T18: Exact refunds, no levy reset, blocked rally, cascaded defection and restored independence');
}

test1SixTiersAndTechFreeUpgradesAndCalibration();
test2PopArmyCapMobilizedLaborAndKIALink();
test3AndT4RuralCollapseAndWildIntercept();
test5MercKillWealthGiftsAndUniversalTrade();
test6To8ReconManpowerExpeditionsAndDecoupling();
test9And10WaterDistYieldAndFatalFloods();
test11And12RiverCrossingBridgeAndAtomicSaveV70();
test13UiOptimizationAndEdgeScroll();
test14NpcAiRefugeePoliciesFloodRepathAndClanBirth();
test15FloodDefenseHintsAndCustomDraftSize();
test16TierScaledPopTransferAndExternalVassalTransfer();
test17CampaignAidRewardsAndRoundTrips();
test18CampaignCancellationAndVassalSuccession();
console.log('ALL CORE VERIFICATION TESTS PASSED (18 ITEMS)!');
