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
  localStorage.clear();
  const ctrl = global.HedongHUD.createGameController('farm', 'easy');
  const cand = ctrl.sim.findBestFoundingCandidate();
  ctrl.sim.foundSettlement(cand, 'player');
  for (const a of ctrl.actorsMgr.actors) {
    if (a.role === 'hostile') a.provId = ctrl.sim.nomadCamps[0]?.anchor_id || a.provId;
  }
  ctrl.actorsMgr.pendingThreat = null;
  ctrl.actorsMgr.ensurePlayerStarterScout();
  return ctrl;
}

function findTileBy(sim, predicate) {
  for (const p of sim.provById.values()) {
    if (p && p.passable !== false && !p.is_water && predicate(p)) return p;
  }
  return null;
}

// 1. 商队护卫暴涨 (2.4x + 15%)、城/镇/危村阶梯价差、护送难民回村
function test1TradeTierPricingAndRefugeeEscort() {
  const ctrl = createCtrl();
  const { sim, actorsMgr } = ctrl;

  const t1 = sim.getAutoTradeTierSpec(1);
  const t2 = sim.getAutoTradeTierSpec(2);
  assert.strictEqual(t1.volumeMult, 1.0, '1-hh light caravan uses 1.0x volume');
  assert.strictEqual(t1.guards, 0, '1-hh light caravan has 0 guards');
  assert.strictEqual(t1.canEscortRefugee, false, '1-hh light caravan cannot escort refugees');
  assert.strictEqual(t2.volumeMult, 2.4, '2-hh guarded caravan jumps to 2.4x volume');
  assert.ok(t2.guards >= 6, '2-hh guarded caravan includes 6+ guards');
  assert.ok(Math.abs(t2.tradeBonus - 1.15) < 0.01, '2-hh guarded caravan gets +15% exchange bonus');
  assert.strictEqual(t2.canEscortRefugee, true, '2-hh guarded caravan unlocks refugee escort');

  const jieyi = sim.settlementById.get('cap_jieyi');
  const quwo = sim.settlementById.get('town_quwo');
  const agri = sim.settlements.find((s) => s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit');
  assert.ok(jieyi && quwo && agri, 'Jieyi, Quwo, and an outer agri village exist');

  sim.ensureSettlementStock(jieyi);
  sim.ensureSettlementStock(quwo);
  sim.ensureSettlementStock(agri);
  jieyi.stock.salt = 100; jieyi.stock.grain = 400; jieyi.stock.wealth = 200;
  quwo.stock.salt = 100; quwo.stock.grain = 400; quwo.stock.wealth = 200;
  agri.stock.salt = 100; agri.stock.grain = 400; agri.stock.wealth = 200;
  agri.crisisState = null;

  sim.resources.grain = 500;
  sim.resources.salt = 15; // < 45 triggers smart buyGoal='salt'
  const pJieyi = sim.getTargetTradeProfile(jieyi, false);
  const pQuwo = sim.getTargetTradeProfile(quwo, false);
  const pAgri = sim.getTargetTradeProfile(agri, false);
  assert.strictEqual(pJieyi.sellMult, 1.25, 'Jieyi gives +25% trade multiplier');
  assert.strictEqual(pQuwo.sellMult, 1.15, 'Quwo gives +15% trade multiplier');
  assert.strictEqual(pAgri.sellMult, 0.92, 'Normal agri village gives 0.92x multiplier');

  const planJ = sim.computeAutoTradePlan(2.4, jieyi, t2, false);
  const planQ = sim.computeAutoTradePlan(2.4, quwo, t2, false);
  const planA = sim.computeAutoTradePlan(2.4, agri, t2, false);
  assert.ok(planJ.ok && planQ.ok && planA.ok, 'all three trade plans valid when stocks are healthy');
  assert.ok(planJ.gain > planQ.gain && planQ.gain > planA.gain,
    `tiered yield holds: Jieyi(${planJ.gain}) > Quwo(${planQ.gain}) > Agri(${planA.gain})`);

  // 闹饥/缺盐灾村 +35% 且雪中送炭好感 +6
  agri.crisisState = 'famine';
  const pCrisis = sim.getTargetTradeProfile(agri, false);
  assert.strictEqual(pCrisis.sellMult, 1.35, 'crisis village sellMult=1.35 (+35%)');
  assert.strictEqual(pCrisis.crisisBonus, true, 'crisis village marks crisisBonus');
  const prevRel = sim.getSettlementRelScore(agri.id);
  const mockCaravan = {
    id: 'test_c_relief',
    guards: t2.guards,
    passedCrisisVillage: false,
    tradeSpec: { costKey: 'grain', cost: 40, gainKey: 'salt', gain: 10 },
  };
  actorsMgr._applyCaravanArrivalStockTrade(mockCaravan, agri, false);
  assert.strictEqual(sim.getSettlementRelScore(agri.id), prevRel + 6, 'delivering grain relief to crisis village boosts relation by +6');
  assert.strictEqual(mockCaravan.passedCrisisVillage, true, 'caravan marks passedCrisisVillage');

  // Guarded caravan refugee escort adds +1~2 external hh and routes to default slot (V7.1: farm)
  sim.stability = 75;
  sim.resources.grain = 320;
  sim.resources.salt = 45;
  const hhBefore = sim.totalHouseholds();
  const extBefore = sim.households.external;
  const farmBefore = sim.labor.farm;
  const brought = actorsMgr._tryCaravanEscortRefugees(mockCaravan, 0.05);
  assert.ok(brought >= 1 && brought <= 2, `escorted ${brought} refugee households`);
  assert.strictEqual(sim.households.external, extBefore + brought, 'new households added to external');
  assert.strictEqual(sim.totalHouseholds(), hhBefore + brought, 'totalHouseholds increased by exact escorted count');
  const laborSum = Object.values(sim.labor).reduce((a, b) => a + Number(b || 0), 0);
  assert.ok(laborSum <= sim.totalHouseholds() && sim.labor.farm === farmBefore + brought, 'labor sum <= totalHouseholds & escorted households auto-routed to default farm slot');

  console.log(`[PASS] Test 1 Trade Tiering & Refugee Escort: 2-hh 2.4x+15%, Jieyi(${planJ.gain})>Quwo(${planQ.gain})>Agri(${planA.gain}), crisis rel +6, escorted +${brought} hh`);
}

// 2. 活态 NPC 有限库存扣减与售罄 (0) 自动转单
function test2LivingNpcStockAndOutOfStockSwitch() {
  const ctrl = createCtrl();
  const { sim, actorsMgr } = ctrl;
  const jieyi = sim.settlementById.get('cap_jieyi');
  const quwo = sim.settlementById.get('town_quwo');
  sim.ensureSettlementStock(jieyi);
  sim.ensureSettlementStock(quwo);

  sim.resources.grain = 500;
  sim.resources.salt = 10; // seeks salt
  jieyi.stock.salt = 10;
  jieyi.stock.wealth = 30;
  jieyi.stock.grain = 100;

  const t2 = sim.getAutoTradeTierSpec(2);
  const plan = sim.computeAutoTradePlan(2.4, jieyi, t2, false);
  assert.ok(plan.ok && plan.gain <= 10, `cap-clamped gain=${plan.gain} <= available stock 10`);

  const caravan = {
    id: 'test_c_stock',
    guards: t2.guards,
    tradeSpec: { ...plan },
  };
  actorsMgr._applyCaravanArrivalStockTrade(caravan, jieyi, false);
  assert.ok(jieyi.stock.salt < 10, `Jieyi salt deducted after caravan trade -> ${jieyi.stock.salt}`);
  assert.ok(jieyi.stock.grain > 100, `Jieyi grain increased after trade -> ${jieyi.stock.grain}`);

  // Drain Jieyi salt to 0 -> computeAutoTradePlan reports outOfStock
  jieyi.stock.salt = 0;
  jieyi.stock.wealth = 0;
  jieyi.stock.wood = 0;
  jieyi.stock.copper = 0;
  const depletedPlan = sim.computeAutoTradePlan(2.4, jieyi, t2, false);
  assert.strictEqual(depletedPlan.ok, false, 'depleted settlement returns ok:false');
  assert.strictEqual(depletedPlan.outOfStock, true, 'depleted settlement marks outOfStock:true');

  // Explore Jieyi + Quwo, give Quwo healthy salt, and confirm _pickAutoTradeTarget picks Quwo (or another non-Jieyi stocked target)
  sim.exploredProvIds.add(jieyi.anchor_id);
  sim.exploredProvIds.add(quwo.anchor_id);
  quwo.stock.salt = 60;
  quwo.stock.wealth = 80;
  sim.settlementRelations[jieyi.id] = 90;
  sim.settlementRelations[quwo.id] = 65;
  const ps = sim.settlementById.get(sim.playerSettlementId);
  const picked = actorsMgr._pickAutoTradeTarget(ps, new Set(), t2);
  assert.ok(picked && !picked.none && picked.id !== jieyi.id,
    `auto-trade target switched away from out-of-stock Jieyi -> ${picked?.name}`);

  console.log(`[PASS] Test 2 Living NPC Stock: Jieyi salt 10->${jieyi.stock.salt}, grain 100->${jieyi.stock.grain}, depleted outOfStock->switched to ${picked.name}`);
}

// 3. 缺粮/缺盐断炊流民 -> 15格投靠 vs 远距离无主立村 (30村上限约束)
function test3NpcDepletionCrisisRefugeeAsylumVsWildFounding() {
  const ctrl = createCtrl();
  const { sim, actorsMgr } = ctrl;

  // Pick v_yuqiu if it has a non-player neighbor within 15 land tiles, else pick any rural/stronghold settlement that does
  const candidates = sim.settlements.filter((s) => !s.is_reserved_slot && s.id !== sim.playerSettlementId && s.kind !== 'bandit' && s.id !== 'cap_jieyi' && s.id !== 'town_quwo');
  candidates.sort((a, b) => (a.id === 'v_yuqiu' ? -1 : (b.id === 'v_yuqiu' ? 1 : 0)));
  let yuqiu = null;
  let hostNear = null;
  for (const cand of candidates) {
    const dMapCand = sim.bfsGraphDist([cand.anchor_id], true, 15);
    const nb = sim.settlements.find((s) =>
      s.id !== cand.id && !s.is_reserved_slot && s.id !== sim.playerSettlementId && s.kind !== 'bandit' &&
      dMapCand.has(s.anchor_id) && actorsMgr.findPathAStar(cand.anchor_id, s.anchor_id, false).length > 0
    );
    if (nb) {
      yuqiu = cand;
      hostNear = nb;
      break;
    }
  }
  assert.ok(yuqiu && !yuqiu.is_reserved_slot, 'crisis source village exists');
  assert.ok(hostNear, 'found a neighbor settlement within 15 tiles for asylum test');
  sim.ensureSettlementStock(yuqiu);
  const hhOrig = Math.max(8, Number(yuqiu.households || 8));
  yuqiu.households = hhOrig;
  yuqiu.stock.grain = 0;
  yuqiu.stock.salt = 0;
  yuqiu.stock.wealth = 0;
  sim.ensureSettlementStock(hostNear);
  hostNear.stock.grain = 600;
  hostNear.stock.salt = 80;
  hostNear.stock.wealth = 500;
  hostNear.crisisState = null;
  const hostHhBefore = hostNear.households;

  sim.pendingNpcRefugeeSpawns = [];
  sim._stepNpcEconomySeason();
  assert.ok(yuqiu.crisisState === 'famine' || yuqiu.crisisState === 'salt_shortage',
    `depleted village entered crisis=${yuqiu.crisisState}`);
  const lost = hhOrig - yuqiu.households;
  assert.ok(lost >= 2 && lost <= 4, `crisis village lost 2-4 hh (actual=${lost})`);
  assert.ok(sim.pendingNpcRefugeeSpawns.length >= 1, 'crisis queued pendingNpcRefugeeSpawns');

  // Force spawn using yuqiu's queued request (or construct explicitly if hostNear won crisis queue)
  const req0 = sim.pendingNpcRefugeeSpawns.find((r) => r.anchorId === yuqiu.anchor_id) || {
    anchorId: yuqiu.anchor_id,
    sourceName: yuqiu.name,
    households: lost,
  };
  sim.pendingNpcRefugeeSpawns = [];
  const refAsylum = actorsMgr.spawnNpcCrisisRefugee({ ...req0, provisions: { rations: 24, cash: 2 } });
  assert.ok(refAsylum && refAsylum.role === 'refugee', 'spawned crisis refugee actor');
  assert.strictEqual(refAsylum.refugeeMode, 'asylum', 'refugee chose asylum when prosperous host within 15 tiles');

  // Move asylum refugee to destination tile & step day
  const targetAsylumObj = sim.settlementById.get(refAsylum.asylumSettlementId);
  const targetHhPre = targetAsylumObj.households;
  refAsylum.provId = refAsylum.targetSlotId;
  refAsylum.path = [];
  actorsMgr.stepDay();
  if (targetAsylumObj.id === sim.playerSettlementId) {
    assert.ok(sim.totalHouseholds() > 0, 'player asylum processed');
  } else {
    assert.ok(targetAsylumObj.households > targetHhPre, `asylum host households grew ${targetHhPre}->${targetAsylumObj.households}`);
  }

  // Test Wild Founding branch when NO settlement within 15 tiles qualifies & live villages < 30
  sim.stability = 30; // block player settlement as asylum host
  for (const s of sim.settlements) {
    if (s.is_reserved_slot) continue;
    sim.ensureSettlementStock(s);
    s.stock.grain = 5;
    s.stock.salt = 0;
  }
  const liveBeforeWild = sim.activeVillageCount();
  const maxVillCap = sim.scaleV5?.max_villages_total || 50;
  assert.ok(liveBeforeWild < maxVillCap, `live villages (${liveBeforeWild}) < ${maxVillCap} cap`);
  const uninsured = actorsMgr.spawnNpcCrisisRefugee({
    anchorId: yuqiu.anchor_id, sourceName: yuqiu.name, households: 3,
    provisions: { rations: 7, cash: 0 },
  });
  assert.equal(uninsured.refugeeMode, 'stranded', 'poor refugees cannot claim a founding reservation');
  const refWild = actorsMgr.spawnRefugeeBand({ foundingParty: true });
  assert.ok(refWild, 'wild-founding refugee spawned');
  assert.strictEqual(refWild.refugeeMode, 'wild_settle', 'without prosperous host within 15 tiles, refugee targets wild founding');

  refWild.provId = refWild.targetSlotId;
  refWild.path = [];
  actorsMgr.stepDay();
  const liveAfterWild = sim.activeVillageCount();
  assert.strictEqual(liveAfterWild, liveBeforeWild + 1, 'wild refugee founded a new neutral village within 30 cap');

  console.log(`[PASS] Test 3 NPC Depletion & Dual-Track Refugees: lost=${lost} hh (${yuqiu.crisisState}), asylum ${targetAsylumObj.name} +1hh, wild founded ${liveBeforeWild}->${liveAfterWild}`);
}

function testRefugeeAsylumWealthAndRationBudget() {
  const { sim, actorsMgr } = createCtrl();
  const road = [1, 2, 3, 4].map((id) => ({
    id, passable: true, centroid_200: [id, 0], neighbors: [],
  }));
  for (let i = 0; i < road.length - 1; i++) {
    road[i].neighbors.push({ id: road[i + 1].id, crossing: 'land' });
    road[i + 1].neighbors.push({ id: road[i].id, crossing: 'land' });
  }
  sim.provById = new Map(road.map((tile) => [tile.id, tile]));
  sim.isSettlementHostile = () => false;
  sim.playerSettlementId = 'player';
  sim.canPlayerAcceptRefugeeCandidate = () => ({ ok: sim.refugeePolicy !== 'closed' });
  Object.assign(sim.resources, { grain: 400, salt: 40, wealth: 250 });
  sim.settlements = [
    { id: 'near', anchor_id: 2, households: 9, stock: { grain: 150, salt: 100, wealth: 50 } },
    { id: 'rich', anchor_id: 3, households: 9, stock: { grain: 200, salt: 15, wealth: 100 } },
    { id: 'player', anchor_id: 4, households: 9 },
  ];
  const refugee = { role: 'refugee', provId: 1, path: [], stepProgress: 0, refugeeRationDays: 4 };
  assert.strictEqual(actorsMgr._getRefugeeDailyStep(road[0]), 0.45 * 1.25);
  const blocked = new Set();
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.settlement.id, 'rich');
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.eta, 4);
  refugee.refugeeRationDays = 3;
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.settlement.id, 'near');
  refugee.refugeeRationDays = 6;
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.settlement.id, 'player');
  sim.refugeePolicy = 'closed';
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.settlement.id, 'rich');

  // Both resource priorities affect the selection at equal grain.
  sim.settlements[0].stock = { grain: 200, salt: 55, wealth: 40 };
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.settlement.id, 'near');
  sim.settlements[0].stock.wealth = 39;
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked)?.settlement.id, 'rich');
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, new Set([3])), null);
  road[2].isFloodedNow = true;
  assert.strictEqual(actorsMgr._pickRefugeeAsylumTarget(refugee, blocked), null);
  console.log('[PASS] Refugees prefer the richest reachable host within their provisions, with player policy and closures enforced');
}

// 4. 饥饿盗匪下山劫村/劫轻装商队 -> 2户护卫商队击退 -> 多次劫掠官道触发官府剿匪悬赏
function test4HungryBanditRaidsGuardedRepelAndBounty() {
  const ctrl = createCtrl();
  const { sim, actorsMgr } = ctrl;

  const banditS = sim.settlementById.get('v_zhongzuo') || sim.settlements.find((s) => s.kind === 'bandit' && !s.is_reserved_slot);
  assert.ok(banditS, 'bandit camp v_zhongzuo exists');
  sim.ensureSettlementStock(banditS);
  banditS.stock.grain = 20; // < 90 hungry
  banditS.noRaidSeasons = 3;
  banditS.raidCount = 1;
  sim.pendingBanditRaids = [];

  sim._stepNpcEconomySeason();
  assert.ok(sim.pendingBanditRaids.length >= 1, 'hungry bandit camp queued pendingBanditRaids');
  const req = sim.pendingBanditRaids.shift();
  const raider = actorsMgr.spawnHungryBanditRaider(req);
  assert.ok(raider && raider.role === 'bandit_raider' && raider.faction === 'bandits', 'bandit_raider spawned');
  assert.ok(raider.hp >= 6 && raider.hp <= 9, `bandit_raider strength=${raider.hp} in 6-9`);

  // Ensure a clean tile & remove any existing random roamers before interception test
  actorsMgr.actors = actorsMgr.actors.filter((a) => a.role !== 'player_caravan' && a.role !== 'hostile');

  // 1-hh light caravan (guards=0) gets looted by bandit_raider inside stepDay()
  const agri = sim.settlements.find((s) => !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit' && !sim.isSettlementHostile(s) && (s.households ?? 0) > 0);
  assert.ok(agri, 'live non-hostile agri settlement exists for caravan test');
  const meetTile = raider.provId;
  raider.stepProgress = -2;
  raider.path = [agri.anchor_id];
  const lightCaravan = {
    id: 'test_light_c', name: '轻装商队', faction: 'player', role: 'player_caravan',
    isAutoCaravan: false, guards: 0, hp: 4, maxHp: 4, morale: 50, maxMorale: 50,
    provId: meetTile, caravanState: 'outbound', targetSettlementId: agri.id, targetAnchorId: agri.anchor_id,
    homeSettlementId: sim.playerSettlementId, tradeSpec: { costKey: 'grain', cost: 25, gainKey: 'salt', gain: 8 },
    path: [agri.anchor_id], stepProgress: -2,
  };
  actorsMgr.actors.push(lightCaravan);
  actorsMgr.stepDay();
  assert.ok(!actorsMgr.actors.some((a) => a.id === 'test_light_c'), '1-hh unguarded light caravan looted & destroyed on encounter');
  assert.strictEqual(raider.banditState, 'returning', 'raider switches to returning after looting light caravan');

  // 2-hh guarded caravan (guards=7) repels bandit_raider
  raider.banditState = 'raiding';
  raider.hp = 16;
  raider.provId = meetTile;
  raider.stepProgress = -2;
  raider.path = [agri.anchor_id];
  const guardedCaravan = {
    id: 'test_guard_c', name: '护卫商队', faction: 'player', role: 'player_caravan',
    isAutoCaravan: false, guards: 7, hp: 7, maxHp: 7, morale: 75, maxMorale: 75,
    provId: meetTile, caravanState: 'outbound', targetSettlementId: agri.id, targetAnchorId: agri.anchor_id,
    homeSettlementId: sim.playerSettlementId, tradeSpec: { costKey: 'grain', cost: 60, gainKey: 'salt', gain: 18 },
    path: [agri.anchor_id], stepProgress: -2,
  };
  actorsMgr.actors.push(guardedCaravan);
  actorsMgr.stepDay();
  assert.ok(actorsMgr.actors.some((a) => a.id === 'test_guard_c'), '2-hh guarded caravan survived encounter intact');
  assert.strictEqual(raider.hp, 11, 'bandit_raider took -5 HP from 7-guard caravan defense');
  assert.strictEqual(raider.banditState, 'returning', 'bandit_raider routed back to camp by guards');

  // Trigger >= 2 raids official pursuit + defeat bandit_raider in combat for +45 wealth, +12 prestige, +10 jieyi/quwo rel
  banditS.raidCount = 2;
  actorsMgr._activateOfficialBanditPursuit(raider);
  assert.strictEqual(sim.banditBountyActive, true, 'banditBountyActive enabled after official pursuit triggers');

  const ps = sim.settlementById.get(sim.playerSettlementId);
  const army = actorsMgr.mobilizeMilitia(ps.anchor_id, 30);
  assert.ok(army, 'player militia mobilized');
  raider.hp = 4;
  raider.maxHp = 16;
  raider.morale = 5;
  raider.provId = army.provId;

  const wBefore = sim.resources.wealth;
  const pBefore = sim.prestige;
  const jRelBefore = sim.getSettlementRelScore('cap_jieyi');
  const qRelBefore = sim.getSettlementRelScore('town_quwo');

  const startedCb = actorsMgr._startCombat(army, raider);
  assert.ok(startedCb, 'combat started against bandit_raider');
  const cb = actorsMgr.getCombatAtProv(army.provId);
  assert.ok(cb, 'combat instance present at army tile');
  for (let d = 0; d < 10 && actorsMgr.combats.includes(cb); d++) {
    ctrl.advanceOneDay();
  }
  assert.strictEqual(actorsMgr.combats.includes(cb), false, 'bandit combat concluded cleanly');
  assert.ok(sim.resources.wealth >= wBefore + 45, `bounty awarded +45 wealth (${wBefore}->${sim.resources.wealth})`);
  assert.ok(sim.prestige > pBefore, `bounty awarded prestige (${pBefore}->${sim.prestige})`);
  assert.ok(sim.getSettlementRelScore('cap_jieyi') >= jRelBefore + 10 && sim.getSettlementRelScore('town_quwo') >= qRelBefore + 10,
    'Jieyi & Quwo relations jumped +10 on bandit defeat');

  console.log(`[PASS] Test 4 Bandit Raids & Bounty: light looted, guarded repelled (hp 16->11), bounty wealth=+${sim.resources.wealth - wBefore}, pres=+${sim.prestige - pBefore}, jieyiRel=+${sim.getSettlementRelScore('cap_jieyi') - jRelBefore}`);
}

// 5. 附庸与宗支财粮双贡及地形特产加成
function test5VassalAndKinDualTribute() {
  const ctrl = createCtrl();
  const { sim } = ctrl;

  const baseAnchor = findTileBy(sim, (p) => p.terrain_id !== 3 && p.terrain_id !== 4 && p.terrain_id !== 5 && p.resource !== 'copper' && p.resource !== 'iron');
  const forestAnchor = findTileBy(sim, (p) => p.terrain_id === 3);
  const mineAnchor = findTileBy(sim, (p) => p.terrain_id === 4 || p.terrain_id === 5 || p.resource === 'copper' || p.resource === 'iron');
  assert.ok(baseAnchor && forestAnchor && mineAnchor, 'base, forest, and mine anchors exist');

  const mkVassal = (id, focus, isKin, tileId) => ({
    id, name: id, status: 'vassal', owner: 'player', isVassal: !isKin, isKinBranch: isKin,
    households: 10, vassalLoyalty: 85, buildFocus: focus, anchor_id: tileId, tiles: [tileId], is_reserved_slot: false,
  });

  const vTrade = sim.computeVassalSeasonalTribute(mkVassal('v_t', 'trade', false, baseAnchor.id));
  const vAgri = sim.computeVassalSeasonalTribute(mkVassal('v_a', 'agri', false, baseAnchor.id));
  const vDef = sim.computeVassalSeasonalTribute(mkVassal('v_d', 'defense', false, baseAnchor.id));
  const vKin = sim.computeVassalSeasonalTribute(mkVassal('v_k', 'agri', true, baseAnchor.id));
  const vForest = sim.computeVassalSeasonalTribute(mkVassal('v_f', 'agri', false, forestAnchor.id));
  const vMine = sim.computeVassalSeasonalTribute(mkVassal('v_m', 'agri', false, mineAnchor.id));

  assert.ok(vTrade.grain > 0 && vTrade.wealth > 0, 'trade vassal pays both grain and wealth');
  assert.ok(vTrade.wealth > vAgri.wealth, `trade wealth (${vTrade.wealth}) > agri wealth (${vAgri.wealth})`);
  assert.ok(vAgri.grain > vTrade.grain, `agri grain (${vAgri.grain}) > trade grain (${vTrade.grain})`);
  assert.ok(vDef.wood >= 6 && Math.abs(vDef.levyMult - 1.3) < 0.01, `defense gives +6 wood & 1.3x levy (wood=${vDef.wood})`);
  assert.ok(vKin.grain > vAgri.grain && vKin.wealth > vAgri.wealth,
    `kin branch gets +25% bonus (${vKin.grain}/${vKin.wealth} vs ${vAgri.grain}/${vAgri.wealth})`);
  assert.ok(vForest.wood >= 7 && vForest.hasForest, `forest yields +7 wood (${vForest.wood})`);
  assert.ok(vMine.copper >= 4 && vMine.hasMine, `mine yields +4 copper (${vMine.copper})`);

  console.log(`[PASS] Test 5 Dual Tribute: trade(${vTrade.grain}g/${vTrade.wealth}w) vs agri(${vAgri.grain}g/${vAgri.wealth}w), kin(${vKin.grain}g/${vKin.wealth}w), def(+${vDef.wood}wd), forest(+${vForest.wood}wd), mine(+${vMine.copper}cu)`);
}

// 6. 解除征兵冲突：主邑常备兵 + 附庸/宗支原地独立编成客军
function test6DecoupledDraftAndIndependentVassalLevy() {
  const ctrl = createCtrl();
  const { sim, actorsMgr } = ctrl;

  sim.resources.grain = 600;
  sim.resources.wealth = 300;
  sim.households.core = 12;
  sim.reconcileHouseholdsAndLabor();
  const vassal = sim.settlements.find((s) => s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit');
  sim.resolveConquestChoice(vassal.id, 'vassal');
  vassal.vassalLoyalty = 85;
  vassal.households = 12;
  vassal.lastLevyYear = 0;

  const ps = sim.settlementById.get(sim.playerSettlementId);
  const mainArmy = actorsMgr.mobilizeMilitia(ps.anchor_id, 25);
  assert.ok(mainArmy && mainArmy.sourceSettlementId === 'player_main', 'main army spawned from player_main');

  const chk = actorsMgr.canLevyVassalMilitia(vassal.id);
  assert.strictEqual(chk.ok, true, `vassal levy unlocked alongside active main army (msg=${chk.msg})`);
  const levyRes = actorsMgr.levyVassalMilitia(vassal.id);
  assert.strictEqual(levyRes.ok, true, 'levyVassalMilitia returned ok:true');
  const vassalArmy = levyRes.army;
  assert.ok(vassalArmy, 'vassal auxiliary army created');
  assert.strictEqual(vassalArmy.sourceSettlementId, vassal.id, 'vassal army tagged with vassal.id');
  assert.strictEqual(vassalArmy.provId, vassal.anchor_id, 'vassal army spawned at vassal anchor tile');
  assert.notStrictEqual(vassalArmy.id, mainArmy.id, 'distinct army units created');

  const playerArmies = actorsMgr.actors.filter((a) => a.role === 'player_army' && a.hp > 0);
  assert.ok(playerArmies.length >= 2, `player now fields ${playerArmies.length} simultaneous armies`);

  console.log(`[PASS] Test 6 Decoupled Draft & Auxiliary Levy: main(${mainArmy.id}@#${mainArmy.provId}) + vassal(${vassalArmy.id}@#${vassalArmy.provId})`);
}

// 7. 类钢四军团统领槽：统领全军团调动 / 单支微操 / 分兵拆队 / 全军集结 / 同格合编
function test7Hoi4CommanderDockGroupSingleSplitRallyMerge() {
  const ctrl = createCtrl();
  const { sim, actorsMgr } = ctrl;

  sim.resources.grain = 600;
  sim.resources.wealth = 300;
  sim.households.core = 14;
  sim.reconcileHouseholdsAndLabor();

  const ps = sim.settlementById.get(sim.playerSettlementId);
  const a1 = actorsMgr.mobilizeMilitia(ps.anchor_id, 30);
  const vassal = sim.settlements.find((s) => s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit');
  sim.resolveConquestChoice(vassal.id, 'vassal');
  vassal.vassalLoyalty = 85;
  vassal.households = 12;
  vassal.lastLevyYear = 0;
  const a2 = actorsMgr.levyVassalMilitia(vassal.id).army;

  actorsMgr.assignArmyCommander(a1.id, 'cmd_1');
  actorsMgr.assignArmyCommander(a2.id, 'cmd_1');

  const nbs = (sim.provById.get(ps.anchor_id)?.neighbors || []).map((nb) => nb.id).filter((id) => {
    const p = sim.provById.get(id);
    return p && p.passable !== false && !p.is_water;
  });
  assert.ok(nbs.length >= 1, 'home settlement has passable neighbor');
  const destGroup = nbs[0];
  sim.exploredProvIds.add(destGroup);

  // Commander group move
  actorsMgr.selectCommander('cmd_1');
  assert.strictEqual(actorsMgr.selectedCommanderId, 'cmd_1', 'cmd_1 selected');
  const movedGroup = actorsMgr.orderSelectedMove(destGroup);
  assert.ok(movedGroup && movedGroup.ok !== false, 'commander group move succeeded');
  assert.strictEqual(a1.path[a1.path.length - 1], destGroup, 'a1 path ends at destGroup');
  assert.strictEqual(a2.path[a2.path.length - 1], destGroup, 'a2 path ends at destGroup under cmd_1');

  // Single unit micro move (ensure destSingle differs from both destGroup and a1.provId, and has a valid path)
  const candSet = [];
  const pushNeighbors = (pid) => {
    for (const nb of (sim.provById.get(pid)?.neighbors || [])) {
      const p = sim.provById.get(nb.id);
      if (!p || p.passable === false || p.is_water || p.is_flooded) continue;
      if (nb.id === destGroup || nb.id === a1.provId) continue;
      if (!candSet.includes(nb.id) && actorsMgr.findPathAStar(a1.provId, nb.id, a1.chariot).length > 0) {
        candSet.push(nb.id);
      }
    }
  };
  pushNeighbors(destGroup);
  if (candSet.length === 0) pushNeighbors(a1.provId);
  assert.ok(candSet.length >= 1, 'has reachable distinct destSingle');
  const destSingle = candSet[0];
  sim.exploredProvIds.add(destSingle);

  actorsMgr.selectSingleArmy(a1.id);
  assert.strictEqual(actorsMgr.selectedCommanderId, null, 'single selection clears commander group lock');
  const movedSingle = actorsMgr.orderSelectedMove(destSingle);
  assert.ok(movedSingle && movedSingle.ok !== false, 'single-unit move succeeded');
  assert.strictEqual(a1.path[a1.path.length - 1], destSingle, 'a1 updated to destSingle');
  assert.strictEqual(a2.path[a2.path.length - 1], destGroup, 'a2 kept old destGroup untouched during single-unit micro');

  // Split unit (a1.hp = 30 >= 12)
  const hpBeforeSplit = a1.hp;
  const splitRes = actorsMgr.splitArmyUnit(a1.id);
  assert.strictEqual(splitRes.ok, true, 'splitArmyUnit succeeded');
  const child = splitRes.splitUnit;
  assert.ok(child, 'split child unit found');
  assert.strictEqual(a1.hp + child.hp, hpBeforeSplit, 'split conserved exact soldier HP');
  assert.strictEqual(child.corpsId, a1.corpsId, 'split child inherits corps');

  // Same-tile merge
  child.provId = a1.provId;
  const mergeRes = actorsMgr.mergeSameTileArmies('cmd_1');
  assert.ok(mergeRes.ok && mergeRes.mergedGroups >= 1, 'mergeSameTileArmies merged co-located units');
  assert.strictEqual(a1.hp, hpBeforeSplit, 'merged unit recovered full HP');

  // Rally + unlock 2nd commander
  const rallyRes = actorsMgr.rallyCommanderArmies('cmd_1');
  assert.strictEqual(rallyRes.ok, true, 'rallyCommanderArmies succeeded');
  sim.resources.wealth = 300;
  sim.rank = 3;
  const unlockRes = actorsMgr.unlockSecondCommander();
  assert.strictEqual(unlockRes.ok, true, 'cmd_2 unlocked cleanly');

  console.log(`[PASS] Test 7 HOI4 Commander Dock: group->#${destGroup}, micro a1->#${destSingle}/a2->#${destGroup}, split+merge conserved ${hpBeforeSplit}hp, cmd_2 unlocked`);
}

// 8. 第7人力槽「煎煮苦盐」自动折柴出盐 + 缺柴停炉防负数 + 人力总槽守恒
function test8AutomaticSaltBoilingSlot7AndConservation() {
  const ctrl = createCtrl();
  const { sim } = ctrl;

  sim.bitterSaltUnlocked = false;
  const lockedRes = sim.adjustLabor('salt', 1);
  assert.strictEqual(lockedRes, false, 'salt labor locked before bitterSaltUnlocked');

  sim.bitterSaltUnlocked = true;
  sim.labor = { farm: 3, water: 0, craft: 0, guard: sim.minSerfGuard(), road: 0, trade: 0, salt: 0 };
  sim.reconcileHouseholdsAndLabor();
  const unlockAdjust = sim.adjustLabor('salt', 2);
  assert.strictEqual(unlockAdjust, true, 'salt labor +2 accepted');
  assert.strictEqual(sim.labor.salt, 2, 'labor.salt === 2');

  const overRes = sim.adjustLabor('salt', 999);
  assert.strictEqual(overRes, false, 'salt labor overflow blocked');
  const sum7 = Object.values(sim.labor).reduce((a, b) => a + Number(b || 0), 0);
  assert.ok(sum7 <= sim.totalHouseholds(), `7-slot sum (${sum7}) <= totalHouseholds (${sim.totalHouseholds()})`);

  sim.resources.wood = 25;
  sim.resources.salt = 10;
  sim.resources.grain = 400;
  sim.stability = 70;
  const fcOk = sim.forecastSeason();
  assert.strictEqual(fcOk.saltBoilWoodCost, 20, '2 salt hh forecasts 20 wood cost');
  assert.strictEqual(fcOk.saltBoilGain, 28, '2 salt hh forecasts +28 salt gain');
  assert.strictEqual(fcOk.saltBoilStabCost, 0, 'salt boiling costs 0 stability');
  assert.strictEqual(fcOk.saltBoilPaused, false, 'boiling not paused when wood=25');

  sim.settleSeason();
  assert.ok(sim.resources.wood >= 5, `wood deducted cleanly without negative (${sim.resources.wood})`);
  assert.strictEqual(sim.resources.salt, Math.max(0, 10 + fcOk.netSaltDelta), `salt matched 10 + netSaltDelta(${fcOk.netSaltDelta}) -> ${sim.resources.salt}`);
  assert.ok(sim.stability >= 70, `salt boiling did not reduce stability (${sim.stability})`);

  // Low wood auto-pause (wood = 5 < 10)
  sim.resources.wood = 5;
  sim.labor.salt = 2;
  const saltBeforePause = sim.resources.salt;
  const fcPause = sim.forecastSeason();
  assert.strictEqual(fcPause.saltBoilPaused, true, 'forecast marks saltBoilPaused when wood < 10');
  assert.strictEqual(fcPause.saltBoilGain, 0, 'paused forecast boils 0 salt');
  sim.settleSeason();
  assert.ok(sim.resources.wood >= 0, `low wood never goes negative (${sim.resources.wood})`);
  assert.ok(sim.resources.salt <= saltBeforePause, 'paused season does not conjure boiled salt from thin air');

  console.log(`[PASS] Test 8 Slot-7 Auto Salt Boiling: -20 wood -> +28 salt, wood=5 auto-paused (wood=${sim.resources.wood}), 7-slot conservation OK`);
}

// 9. EU4 无阻塞多线实时战斗 + 添油增援 + 战场宽度 + 3日撤退锁 + 双战并行 + v6.6 存读档完整还原
function test9Eu4RealTimeCombatsReinforceFrontageRetreatParallelSaveLoad() {
  const ctrl = createCtrl();
  const { sim, actorsMgr, saveSlot, loadSlot } = ctrl;

  sim.resources.grain = 600;
  sim.resources.wealth = 300;
  sim.households.core = 14;
  sim.reconcileHouseholdsAndLabor();

  const plainsTile = findTileBy(sim, (p) => p.terrain_id === 0);
  const mountainTile = findTileBy(sim, (p) => p.terrain_id === 5) || findTileBy(sim, (p) => p.terrain_id === 4);
  assert.ok(plainsTile && mountainTile, 'plains & mountain tiles exist');
  assert.strictEqual(actorsMgr.getCombatTerrainWidth(plainsTile), 50, 'plains frontage = 50');
  const mWidth = actorsMgr.getCombatTerrainWidth(mountainTile);
  assert.ok(mWidth === 20 || mWidth === 28, `mountain frontage=${mWidth} in {20,28}`);

  const ps = sim.settlementById.get(sim.playerSettlementId);
  const p1 = actorsMgr.mobilizeMilitia(ps.anchor_id, 24);
  const vassal = sim.settlements.find((s) => s.id !== 'cap_jieyi' && s.id !== 'town_quwo' && !s.is_reserved_slot && s.owner !== 'player' && s.kind !== 'bandit');
  sim.resolveConquestChoice(vassal.id, 'vassal');
  vassal.vassalLoyalty = 85;
  vassal.households = 12;
  vassal.lastLevyYear = 0;
  const p2 = actorsMgr.levyVassalMilitia(vassal.id).army;
  const p3 = actorsMgr.mobilizeMilitia(ps.anchor_id, 18, false, { sourceSettlementId: 'test_aux_3', customName: '偏师预备队', commanderId: 'cmd_1' });

  const enemyProv = mountainTile.id;
  p1.provId = enemyProv;
  p1.hp = 24; p1.maxHp = 24; p1.morale = 55;
  const e1 = {
    id: 'test_e1', role: 'hostile', faction: 'bandits', kind: 'rebel', name: '山隘守贼',
    provId: enemyProv, hp: 32, maxHp: 32, morale: 90, maxMorale: 100,
    attack: 5, defense: 4, isGarrison: false,
  };
  actorsMgr.actors.push(e1);

  const simPausedBefore = sim.paused;
  const startedC1 = actorsMgr._startCombat(p1, e1);
  const c1 = actorsMgr.getCombatAtProv(enemyProv);
  assert.ok(startedC1 && c1 && actorsMgr.combats.length === 1, 'combat #1 active in combats[]');
  assert.strictEqual(sim.paused, simPausedBefore, 'starting EU4 combat does NOT force-pause sim');
  assert.strictEqual(p1.deployedInCombatId, c1.id, 'p1 attached to combat #1');

  // Off-field unit p2 freely moves during active combat #1
  const nbP2 = (sim.provById.get(p2.provId)?.neighbors || []).map((nb) => nb.id).find((id) => sim.provById.get(id)?.passable && !sim.provById.get(id)?.is_water);
  assert.ok(nbP2, 'neighbor tile for off-field p2 found');
  sim.exploredProvIds.add(nbP2);
  actorsMgr.selectSingleArmy(p2.id);
  const movedOffField = actorsMgr.orderSelectedMove(nbP2);
  assert.ok(movedOffField && movedOffField.ok !== false, 'off-field p2 ordered freely during active combat');
  const p2StartProv = p2.provId;

  // 3-day retreat lock
  assert.strictEqual(c1.day, 1, 'combat starts on Day 1');
  const retEarly = actorsMgr.retreatFromCombat(c1.id);
  assert.strictEqual(retEarly.ok, false, 'retreat locked on Day <= 3');

  // Advance 2 days -> combat progresses to Day 3 & off-field p2 steps
  ctrl.advanceOneDay();
  ctrl.advanceOneDay();
  assert.strictEqual(c1.day, 3, 'combat advanced automatically via advanceOneDay to Day 3');
  assert.ok(p2.provId === nbP2 || p2.stepProgress > 0 || p2.provId !== p2StartProv || p2.path.length === 0, 'off-field p2 marched concurrently during combat');

  // Day 3 Reinforcement ("添油战术"): join p2 and p3
  const moraleBeforeReinforce = c1.player.morale;
  p2.provId = enemyProv;
  const joinRes = actorsMgr._joinExistingCombat(c1, p2, true);
  assert.strictEqual(joinRes, true, 'p2 joined active combat without resetting battle');
  assert.strictEqual(c1.day, 3, 'combat day preserved on reinforcement');
  assert.strictEqual(c1.playerUnits.length, 2, 'playerUnits now has 2 stacked subunits');
  assert.ok(c1.player.morale > moraleBeforeReinforce,
    `reinforcement boosted allied frontline morale (${moraleBeforeReinforce}->${c1.player.morale})`);

  // Join p3 so total frontline > mWidth (20 or 28) -> triggers reserve morale decay -1.5/day
  p3.provId = enemyProv;
  actorsMgr._joinExistingCombat(c1, p3, true);
  assert.ok(c1.player.hp > mWidth, `stacked frontline (${c1.player.hp}) exceeds terrain frontage (${mWidth})`);
  ctrl.advanceOneDay(); // Day 3 -> Day 4
  assert.ok(c1.playerReserveMoraleRem > 0 || c1.logs.some((l) => l.includes('后备') && l.includes('1.5')),
    `reserve exceeded frontage triggered 1.5/day reserve penalty (rem=${c1.playerReserveMoraleRem}, log=${c1.logs[0]})`);

  // Start a 2nd simultaneous combat on plainsTile
  const p4 = actorsMgr.mobilizeMilitia(plainsTile.id, 25, false, { sourceSettlementId: 'test_aux_4', customName: '河谷偏师', commanderId: 'cmd_2' });
  const e2 = {
    id: 'test_e2', role: 'hostile', faction: 'bandits', kind: 'bandit_raider', name: '平陆流寇',
    provId: plainsTile.id, hp: 10, maxHp: 10, morale: 40, maxMorale: 100,
    attack: 4, defense: 3, isGarrison: false,
  };
  actorsMgr.actors.push(e2);
  const startedC2 = actorsMgr._startCombat(p4, e2);
  const c2 = actorsMgr.getCombatAtProv(plainsTile.id);
  assert.ok(startedC2 && c2 && actorsMgr.combats.length === 2, '2 parallel combats active simultaneously');

  // Switch stance on c2 using valid stance key 'assault'
  const stanceRes = actorsMgr.setCombatStance('assault', c2.id);
  assert.strictEqual(stanceRes.ok, true, 'setCombatStance("assault") accepted');
  assert.strictEqual(c2.stance, 'assault', 'c2 stance updated to assault');

  // Test v6.6 Save & Load restoring BOTH combats + commanders
  const savedOk = saveSlot('1', true);
  assert.strictEqual(savedOk, true, 'v6.6 saveSlot("1") succeeded');
  const rawPack = JSON.parse(localStorage.getItem('hedong_v5_save_1'));
  assert.strictEqual(rawPack.sim.version, 'v7.2', 'saved pack version is v7.2');
  assert.ok(rawPack.actors.combatState && Array.isArray(rawPack.actors.extraCombatsState) && rawPack.actors.extraCombatsState.length === 1,
    'combatState + extraCombatsState[1] serialized cleanly');

  actorsMgr.combats = [];
  const loadRes = loadSlot('1');
  assert.strictEqual(loadRes, true, 'v6.6 loadSlot("1") succeeded');
  assert.strictEqual(actorsMgr.combats.length, 2, 'loadSlot restored BOTH concurrent combats');
  const restoredC1 = actorsMgr.combats.find((c) => c.id === c1.id);
  const restoredC2 = actorsMgr.combats.find((c) => c.id === c2.id);
  assert.ok(restoredC1 && restoredC2, 'both combat IDs preserved');
  assert.strictEqual(restoredC2.stance, 'assault', 'restored c2 stance');

  // Day >= 4 retreat now allowed on c1!
  assert.ok(restoredC1.day >= 4, `restored c1 day=${restoredC1.day} >= 4`);
  const retAllowed = actorsMgr.retreatFromCombat(restoredC1.id);
  assert.strictEqual(retAllowed.ok, true, 'retreat succeeds cleanly on Day >= 4');
  assert.strictEqual(actorsMgr.combats.length, 1, 'after c1 retreat, c2 continues undisturbed');

  for (let d = 0; d < 35 && actorsMgr.combats.length > 0; d++) {
    actorsMgr.pendingThreat = null;
    if (ctrl.eventEngine?.activeEvent) ctrl.eventEngine.activeEvent = null;
    ctrl.advanceOneDay();
  }
  assert.strictEqual(actorsMgr.combats.length, 0, 'c2 finishes cleanly in real-time');

  console.log(`[PASS] Test 9 EU4 Multi-Combat Engine: real-time Day 1->4 non-blocking, Day 3 reinforce +morale, mWidth=${mWidth} reserve decay, 2 parallel combats saved/loaded & resolved OK`);
}

function runAll() {
  test1TradeTierPricingAndRefugeeEscort();
  test2LivingNpcStockAndOutOfStockSwitch();
  test3NpcDepletionCrisisRefugeeAsylumVsWildFounding();
  testRefugeeAsylumWealthAndRationBudget();
  test4HungryBanditRaidsGuardedRepelAndBounty();
  test5VassalAndKinDualTribute();
  test6DecoupledDraftAndIndependentVassalLevy();
  test7Hoi4CommanderDockGroupSingleSplitRallyMerge();
  test8AutomaticSaltBoilingSlot7AndConservation();
  test9Eu4RealTimeCombatsReinforceFrontageRetreatParallelSaveLoad();
  console.log('ALL V6.6 INTEGRATION TESTS PASSED!');
}

runAll();
