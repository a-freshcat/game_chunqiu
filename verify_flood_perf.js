'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance: nodePerf } = require('node:perf_hooks');

const IS_BASELINE = process.env.FLOOD_PERF_BASELINE === '1';

global.window = global;
global.performance = nodePerf;

function installDomStub() {
  const noop = () => {};
  const parentStub = {
    style: {},
    addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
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
    clientWidth: 1440,
    clientHeight: 900,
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
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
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
    querySelector: () => null,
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

let seed = 20261126;
function nextRand() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}
Math.random = nextRand;

function setupHighDensityFloodWorld() {
  seed = 20261126;
  const ctrl = HedongHUD.createGameController('farm', 'easy', 'solo');
  const { sim, actorsMgr, eventEngine } = ctrl;
  sim.randomSource = nextRand;

  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'), 'player settlement founded');
  const main = sim.settlementById.get(sim.playerSettlementId);
  main.tier = 5;
  main.floodDefenseLv = 3;
  Object.assign(sim.households, { core: 55, inlaw: 15, external: 10, serf: 5 });
  sim.reconcileHouseholdsAndLabor();
  Object.assign(sim.labor, { farm: 25, craft: 12, water: 1, trade: 6, patrol: 12, road: 0, rest: 0 });
  sim.reconcileHouseholdsAndLabor();
  Object.assign(sim.resources, { grain: 20000, salt: 1200, wealth: 12000, wood: 6000 });
  sim.stability = 88;
  sim.setRefugeePolicy('open_free');
  sim.setRefugeeAutoCloseWhenTight(false);

  // Ensure >= 35 non-reserved settlements
  let nonReserved = sim.settlements.filter((s) => !s.is_reserved_slot);
  if (nonReserved.length < 35) {
    const allProvs = [...sim.provById.values()];
    for (let i = 0; i < allProvs.length && nonReserved.length < 38; i += 19) {
      const p = allProvs[i];
      if (!p || !p.passable || p.settlement_id) continue;
      const plan = sim.previewSettlementFounding(p.id, true, { main: false });
      if (!plan.ok) continue;
      const created = sim.foundSettlement(p.id, 'neutral', null, undefined, {
        requireWater: true,
        customHouseholds: 18,
      });
      if (created) nonReserved = sim.settlements.filter((s) => !s.is_reserved_slot);
    }
  }
  assert.ok(nonReserved.length >= 35, `expected >= 35 non-reserved settlements, got ${nonReserved.length}`);

  // Reveal all settlements & surrounding area
  sim.revealAroundProvs([main.anchor_id], 12, true);
  for (const s of nonReserved) {
    sim.exploredProvIds.add(s.anchor_id);
    s.discoveredByPlayer = true;
  }

  // Pick floodplain NPC villages to collapse on Day 30 (protect main & others)
  const floodVillages = nonReserved.filter((s) => (
    s.owner === 'neutral'
    && s.id !== main.id
    && !sim.isOriginalMajorCapital(s)
    && !sim.isOriginalMajorTown(s)
    && sim.getTileFloodStage(sim.provById.get(s.anchor_id), 3) >= 2
  ));
  assert.ok(floodVillages.length >= 2, 'at least 2 floodplain NPC villages found');
  const collapseIds = new Set(floodVillages.slice(0, 5).map((s) => s.id));
  for (const s of nonReserved) {
    if (collapseIds.has(s.id)) {
      s.floodDefenseLv = 0;
      s.households = 14;
    } else {
      s.floodDefenseLv = 3;
    }
  }

  // Sync patrol & scouts
  actorsMgr.syncPatrolGuardFromLabor();
  actorsMgr.syncPlayerReconUnits({ quiet: true });

  // Ensure >= 6 caravans in transit (auto + manual)
  actorsMgr._tickAutoTradeManager();
  const tradeTargets = nonReserved.filter((s) => (
    s.id !== main.id
    && s.owner !== 'player'
    && !sim.isSettlementHostile(s)
    && !collapseIds.has(s.id)
    && sim.getTileFloodStage(sim.provById.get(s.anchor_id), 3) === 0
  ));
  let caravanIdx = 0;
  while (actorsMgr.actors.filter((a) => a.role === 'player_caravan').length < 6 && caravanIdx < tradeTargets.length) {
    const tgt = tradeTargets[caravanIdx++];
    const p = actorsMgr.findPathAStar(main.anchor_id, tgt.anchor_id, false, { isCaravan: true });
    if (!p.length) continue;
    actorsMgr.actors.push({
      id: `perf_caravan_${caravanIdx}`,
      name: `测试商队(${tgt.name})`,
      faction: 'player',
      role: 'player_caravan',
      isAutoCaravan: false,
      isLightCaravan: true,
      unitKey: 'unit_supply',
      spriteType: 'actor_caravan',
      provId: main.anchor_id,
      hp: 8,
      maxHp: 8,
      morale: 60,
      maxMorale: 60,
      chariot: false,
      ambush: false,
      facing: 1,
      caravanState: 'outbound',
      targetKind: 'settlement',
      targetSettlementId: tgt.id,
      targetAnchorId: tgt.anchor_id,
      targetName: tgt.name,
      homeSettlementId: main.id,
      tradeSpec: { costKey: 'grain', cost: 40, gainKey: 'wealth', gain: 45, label: '粮换财' },
      path: p,
      stepProgress: 0,
    });
  }

  // Spawn >= 8 refugees (some on floodplain tiles, some wealthy/provisioned so floodDelayed triggers)
  const floodTiles = [...sim.provById.values()].filter((p) => (
    p && p.passable && p.kind !== 'wasteland' && sim.getTileFloodStage(p, 3) >= 2 && !p.settlement_id
  ));
  assert.ok(floodTiles.length >= 10, 'enough floodplain tiles for refugees');
  for (let i = 0; i < 6; i++) {
    const t = floodTiles[(i * 7) % floodTiles.length];
    actorsMgr.spawnNpcCrisisRefugee({
      anchorId: t.id,
      sourceId: floodVillages[0].id,
      sourceName: floodVillages[0].name,
      households: 5,
      provisions: i < 2 ? { rations: 20, cash: 8 } : { rations: 7, cash: 0 },
    });
  }
  // Add 3 stranded wealthy refugees on dry tiles isolated by Lv.3 river/flood to guarantee floodDelayed
  const safeIsolatedTile = [...sim.provById.values()].find((p) => (
    p && p.passable && p.kind !== 'wasteland' && !p.settlement_id && sim.getTileFloodStage(p, 3) === 0
    && (p.neighbors || []).some((nb) => sim.getTileFloodStage(sim.provById.get(nb.id), 3) >= 1)
  )) || main;
  for (let i = 0; i < 3; i++) {
    const t = floodTiles[(i * 13 + 3) % floodTiles.length];
    const r = actorsMgr._makeRefugeeActor(
      `perf_ref_rich_${i}`,
      t.id,
      6,
      '洪区逃民',
      null,
      { rations: 22, cash: 9 }
    );
    actorsMgr.actors.push(r);
  }
  if (safeIsolatedTile && safeIsolatedTile.id) {
    // Also place one wealthy refugee on a dry tile near floodwaters
    const rDry = actorsMgr._makeRefugeeActor(
      'perf_ref_dry_rich',
      safeIsolatedTile.id,
      6,
      '河畔逃民',
      null,
      { rations: 22, cash: 9 }
    );
    actorsMgr.actors.push(rDry);
  }

  // Spawn >= 4 roaming bandits
  const dryTiles = [...sim.provById.values()].filter((p) => (
    p && p.passable && p.kind !== 'wasteland' && sim.getTileFloodStage(p, 3) === 0 && !p.settlement_id
  ));
  for (let i = 0; i < 5; i++) {
    const t = dryTiles[(i * 97 + 11) % dryTiles.length];
    actorsMgr._spawnRoamingBandit(t.id, sim.totalDays || 1);
  }

  // Attach vassals & start a vassal coalition campaign
  const vassalCands = nonReserved.filter((s) => (
    s.owner === 'neutral'
    && s.subType === 'neutral'
    && !collapseIds.has(s.id)
    && sim.getTileFloodStage(sim.provById.get(s.anchor_id), 3) === 0
  ));
  const attached = [];
  for (const v of vassalCands) {
    if (attached.length >= 3) break;
    const res = sim.resolveConquestChoice(v.id, 'vassal');
    if (res.ok) {
      v.tier = 4;
      v.households = 80;
      v.vassalLoyalty = 95;
      attached.push(v);
    }
  }
  const campaignTargets = vassalCands.filter((s) => !attached.includes(s));
  for (const tgt of campaignTargets) {
    if (attached.length >= 2) {
      const startRes = actorsMgr.startCampaign(tgt.id, [attached[0].id, attached[1].id], {}, attached[0]);
      if (startRes.ok) break;
    }
  }

  // Ensure >= 30 total actors
  while (actorsMgr.actors.length < 32) {
    const t = dryTiles[(actorsMgr.actors.length * 43) % dryTiles.length];
    actorsMgr._spawnRoamingBandit(t.id, sim.totalDays || 1);
  }

  // Position calendar right before Summer Day 29 -> 30 flood peak
  sim.year = 2;
  sim.seasonIndex = 1;
  sim.day = 28;
  sim.totalDays = 118;
  sim.plannedFloodLevel = 3;
  sim.floodWarningShownYear = sim.year;
  sim.pendingFloodWarning = null;
  eventEngine.pendingEvent = null;
  if (Array.isArray(eventEngine.eventQueue)) eventEngine.eventQueue.length = 0;

  return { ctrl, sim, actorsMgr, eventEngine, nonReserved, floodVillages };
}

function clearBlockers(ctrl) {
  const { sim, actorsMgr, eventEngine } = ctrl;
  sim.pendingFloodWarning = null;
  if (actorsMgr.pendingThreat) actorsMgr.resolveThreat('fortify');
  actorsMgr.pendingProtectorEvent = null;
  actorsMgr.pendingConquest = null;
  actorsMgr.pendingMajorVictory = null;
  if (actorsMgr.getProtectedAttackNotice()) {
    for (const item of sim.pendingProtectedAttackState || []) item.status = 'resolved';
  }
  if (actorsMgr.getBanditExtortionNotice()) {
    for (const a of actorsMgr.actors) {
      if (a.banditDemand?.state === 'pending') a.banditDemand.state = 'resolved';
    }
  }
  if (eventEngine.pendingEvent) eventEngine.pendingEvent = null;
  if (Array.isArray(eventEngine.eventQueue)) eventEngine.eventQueue.length = 0;
}

function runSuite() {
  const { ctrl, sim, actorsMgr, nonReserved } = setupHighDensityFloodWorld();
  const watchdogMs = IS_BASELINE ? 60000 : 2000;

  const actorCountStart = actorsMgr.actors.length;
  assert.ok(actorCountStart >= 30, `expected >= 30 actors, got ${actorCountStart}`);

  const dayTimings = [];
  let floodPeakDayMs = 0;
  let sawFloodDelayedDuringFlood = false;
  let day30FloodedActorsAfter = -1;

  // Advance day 28 -> 29 -> 30 ... -> 90 (62 days total: Day 29..90)
  for (let step = 0; step < 62; step++) {
    clearBlockers(ctrl);
    const prevDay = sim.day;
    const t0 = nodePerf.now();
    const res = ctrl.advanceOneDay({ suppressSeasonAudio: true });
    const dtMs = nodePerf.now() - t0;
    assert.equal(res.advanced, true, `day step ${step} (from day ${prevDay}) must advance`);
    assert.ok(dtMs <= watchdogMs, `watchdog exceeded on day ${sim.day}: ${dtMs.toFixed(2)}ms > ${watchdogMs}ms`);

    if (sim.seasonIndex === 1 && sim.day === 30) {
      floodPeakDayMs = dtMs;
      assert.equal(sim.floodPeakActive, true, 'floodPeakActive must be true on Summer Day 30');
      const floodedActors = actorsMgr.actors.filter((a) => (a.hp ?? 0) > 0 && sim.provById.get(a.provId)?.isFloodedNow);
      day30FloodedActorsAfter = floodedActors.length;
      if (!IS_BASELINE) {
        assert.equal(day30FloodedActorsAfter, 0, 'zero living actors left on flooded tiles after day-30 evacuation');
      }
    }

    if (sim.seasonIndex === 1 && sim.day >= 30 && sim.day <= 59) {
      dayTimings.push({ day: sim.day, ms: dtMs });
      const refugees = actorsMgr.actors.filter((a) => a.role === 'refugee' && (a.hp ?? 0) > 0);
      if (refugees.some((r) => r.floodDelayed === true)) sawFloodDelayedDuringFlood = true;
      if (!IS_BASELINE) {
        for (const r of refugees) {
          const rp = sim.provById.get(r.provId);
          assert.ok(rp && rp.passable && !rp.isFloodedNow, `refugee ${r.id} on valid dry tile during flood day ${sim.day}`);
        }
      }
    }

    // Correctness cross-checks on Summer Day 35 (mid-flood)
    if (!IS_BASELINE && sim.seasonIndex === 1 && sim.day === 35) {
      const conn = sim.getDryConnectivity?.();
      assert.ok(conn, 'getDryConnectivity returns connectivity cache during flood');

      const allIds = [...sim.provById.keys()];
      // (a) 300 random tiles: _dryComponentSize(t, 4) === reference BFS capped at 4
      const refDrySize4 = (startId) => {
        const sp = sim.provById.get(startId);
        if (!sp || !sp.passable || sp.isFloodedNow) return 0;
        const seen = new Set([startId]);
        const q = [startId];
        for (let i = 0; i < q.length && seen.size < 4; i++) {
          const cur = q[i];
          const cp = sim.provById.get(cur);
          for (const edge of cp?.neighbors || []) {
            if (seen.has(edge.id) || !actorsMgr._canCrossDryEdge(cur, edge.id)) continue;
            seen.add(edge.id);
            q.push(edge.id);
            if (seen.size >= 4) break;
          }
        }
        return seen.size;
      };
      for (let i = 0; i < 300; i++) {
        const tid = allIds[Math.floor(nextRand() * allIds.length)];
        assert.equal(
          actorsMgr._dryComponentSize(tid, 4),
          refDrySize4(tid),
          `_dryComponentSize(${tid}, 4) matches reference BFS`
        );
      }

      // (b) 200 random valid foot pairs: path exists iff same dryCompId
      const dryIds = allIds.filter((id) => conn.footId[id] >= 0);
      for (let i = 0; i < 200; i++) {
        const a = dryIds[Math.floor(nextRand() * dryIds.length)];
        const b = dryIds[Math.floor(nextRand() * dryIds.length)];
        if (a === b) continue;
        const pathRes = actorsMgr.findPathAStar(a, b, false);
        const sameComp = conn.footId[a] === conn.footId[b];
        assert.equal(pathRes.length > 0, sameComp, `foot reachability (${a} -> ${b}) matches dryCompId`);
        // (c) Verify every step obeys edge/flood/bridge rules
        let prev = a;
        for (const stepId of pathRes) {
          const prevP = sim.provById.get(prev);
          const stepP = sim.provById.get(stepId);
          const nb = prevP.neighbors.find((n) => n.id === stepId);
          assert.ok(nb, `step ${prev} -> ${stepId} is neighbor`);
          assert.ok(nb.crossing !== 'river' || sim.hasBridgeBetween(prev, stepId), `step ${prev} -> ${stepId} not unbridged river`);
          assert.ok(stepP && stepP.passable && !stepP.isFloodedNow, `step ${stepId} passable & unflooded`);
          prev = stepId;
        }
      }

      // (c2) Verify 50 chariot pairs respect chariot_forbidden && !is_official_road
      const chariotIds = allIds.filter((id) => conn.chariotId[id] >= 0);
      for (let i = 0; i < 50; i++) {
        const a = chariotIds[Math.floor(nextRand() * chariotIds.length)];
        const b = chariotIds[Math.floor(nextRand() * chariotIds.length)];
        if (a === b) continue;
        const pathRes = actorsMgr.findPathAStar(a, b, true);
        const sameComp = conn.chariotId[a] === conn.chariotId[b];
        assert.equal(pathRes.length > 0, sameComp, `chariot reachability (${a} -> ${b}) matches chariotId`);
        let prev = a;
        for (const stepId of pathRes) {
          const prevP = sim.provById.get(prev);
          const stepP = sim.provById.get(stepId);
          const nb = prevP.neighbors.find((n) => n.id === stepId);
          assert.ok(nb && (nb.crossing !== 'river' || sim.hasBridgeBetween(prev, stepId)));
          assert.ok(stepP && stepP.passable && !stepP.isFloodedNow);
          assert.ok(!(stepP.chariot_forbidden && !stepP.is_official_road), `chariot path step ${stepId} respects chariot_forbidden`);
          prev = stepId;
        }
      }
    }
  }

  assert.equal(sim.seasonIndex, 1, 'still in summer');
  assert.equal(sim.day, 90, 'advanced cleanly through Summer Day 90');
  assert.equal(sim.floodPeakActive, false, 'flood receded after Day 78');

  if (!IS_BASELINE) {
    assert.ok(sawFloodDelayedDuringFlood, 'at least 1 refugee had floodDelayed=true during flood');
    const postFloodDelayed = actorsMgr.actors.filter((a) => a.role === 'refugee' && a.floodDelayed);
    assert.equal(postFloodDelayed.length, 0, 'all refugees clear floodDelayed after day 78 recession');
    assert.ok(floodPeakDayMs < 80, `Day-30 flood settlement too slow: ${floodPeakDayMs.toFixed(2)}ms (target < 80ms)`);
  }

  const maxFloodDayMs = Math.max(...dayTimings.map((d) => d.ms));
  const avgFloodDayMs = dayTimings.reduce((s, d) => s + d.ms, 0) / dayTimings.length;

  const perfSummary = {
    mode: IS_BASELINE ? 'BASELINE' : 'OPTIMIZED',
    settlements: nonReserved.length,
    actorsStart: actorCountStart,
    actorsEnd: actorsMgr.actors.length,
    day30Ms: Number(floodPeakDayMs.toFixed(2)),
    floodPeakSettleMs: ctrl.perf?.floodPeakSettleMs ?? null,
    floodMaxMs: Number(maxFloodDayMs.toFixed(2)),
    floodAvgMs: Number(avgFloodDayMs.toFixed(2)),
    connRebuilds: sim.connRebuildCount ?? null,
    astarFastFailTotal: ctrl.perf?.totalAstarFastFail ?? null,
    astarCallsTotal: ctrl.perf?.totalAstarCalls ?? null,
    astarCapHitsTotal: ctrl.perf?.totalAstarCapHits ?? null,
    day30FloodedActorsAfter,
    sawFloodDelayedDuringFlood,
  };

  if (!IS_BASELINE) {
    assert.ok((perfSummary.astarFastFailTotal || 0) > 0, 'A* O(1) fast-fail triggered during flood');
  }

  console.log('=== FLOOD PERF SUMMARY ===');
  console.table([perfSummary]);
  console.log('[PASS] verify_flood_perf.js completed');
}

runSuite();
