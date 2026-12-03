/**
 * verify_bandit_founding.js
 * 回归验收：「占山成王」自选山险立寨（terrain 2-5 不限水距、中左清空为空置遗址、T2 山寨木砦 + T6 山地预留、存档读档与垦荒隔离）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function loadEnv() {
  const root = __dirname;
  const ctx = {
    window: {},
    console,
    Math, Date, Map, Set, Array, Object, Number, String, Boolean, JSON, Intl, RegExp,
    parseInt, parseFloat, isNaN, isFinite,
    setTimeout, clearTimeout,
  };
  ctx.window = ctx;
  const files = [
    'mvp_web/data/balance_config_v5.js',
    'mvp_web/data/provinces_v5_meta.js',
    'mvp_web/data/events_v5_108.js',
    'mvp_web/js/sim_engine.js',
    'mvp_web/js/actors_combat.js',
  ];
  for (const rel of files) {
    vm.runInNewContext(fs.readFileSync(path.join(root, rel), 'utf8'), ctx, { filename: rel });
  }
  return ctx;
}

function createWorld(ctx, route = 'bandit', diff = 'easy') {
  const sim = new ctx.HedongSim.SimEngine(ctx.BALANCE_CONFIG_V5, ctx.PROVINCES_V5_META);
  sim.initCampaign(route, diff);
  const audio = { play() {}, unlock() {} };
  const actors = new ctx.HedongActors.ActorsManager(sim, audio);
  return { sim, actors };
}

(function run() {
  // This fixture checks the distribution of generated candidates as well as the founding rules.
  let seed = 9703;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const ctx = loadEnv();

  // 1. Bandit campaign enters founding & clears v_zhongzuo to empty reserved slot
  const w1 = createWorld(ctx, 'bandit', 'easy');
  assert.strictEqual(w1.sim.phase, 'founding', 'bandit route starts in founding phase');
  assert.strictEqual(w1.sim.playerSettlementId, null, 'no settlement assigned before founding');
  const zz = w1.sim.settlementById.get('v_zhongzuo');
  assert.ok(zz && zz.is_reserved_slot === true, 'v_zhongzuo is cleared to is_reserved_slot');
  assert.strictEqual(zz.owner, 'unclaimed', 'v_zhongzuo owner is unclaimed');
  assert.strictEqual(zz.households, 0, 'v_zhongzuo households cleared to 0');
  assert.strictEqual(w1.sim.hostileSettlementIds.has('v_zhongzuo'), false, 'v_zhongzuo removed from hostileSettlementIds');
  assert.strictEqual(w1.sim.getClassicBanditStartTileId(), zz.anchor_id, 'classic Zhongzuo shortcut returns anchor_id');

  // 2. Terrain eligibility: plains (0/1) & alkali/cliff (6/7) rejected; hills/forest/valley/deep mountain (2-5) accepted without water requirement
  const plainTile = [...w1.sim.provById.values()].find((p) => p.passable && (p.terrain_id === 0 || p.terrain_id === 1) && !p.settlement_id && p.kind !== 'border_exit' && p.kind !== 'tribe');
  assert.ok(plainTile, 'found plain tile');
  const plainPrev = w1.sim.previewSettlementFounding(plainTile.id, false, { main: true, banditStronghold: true });
  assert.strictEqual(plainPrev.ok, false, 'plains rejected for bandit stronghold');
  const plainOcc = w1.sim.inspectFoundingOccupancy(plainTile.id);
  assert.strictEqual(plainOcc.ok, false, 'inspectFoundingOccupancy rejects plains');
  assert.strictEqual(plainOcc.status, 'wrong_terrain', 'plains flagged as wrong_terrain');

  // Find a dry deep mountain (rejected) and a near-water mountain/valley tile (accepted) for bandit founding
  let dryMountainTile = null;
  let wetMountainTile = null;
  let validByTerrain = { 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const p of w1.sim.provById.values()) {
    if (!p.passable || p.terrain_id < 2 || p.terrain_id > 5) continue;
    const wInfo = w1.sim.getWaterTierInfo(p);
    if (p.terrain_id === 5 && p.id !== zz.anchor_id && !wInfo.okForFounding && !dryMountainTile) {
      dryMountainTile = p;
    }
    const prev = w1.sim.previewSettlementFounding(p.id, true, { main: true, banditStronghold: true });
    if (prev.ok) {
      validByTerrain[p.terrain_id]++;
      if (p.terrain_id >= 4 && p.id !== zz.anchor_id && wInfo.okForFounding && !wetMountainTile) {
        wetMountainTile = p;
      }
    }
  }
  assert.ok(validByTerrain[2] > 50 && validByTerrain[3] >= 25 && validByTerrain[4] >= 5 && validByTerrain[5] >= 30,
    `near-water terrain 2-4 have ample bandit candidates: ${JSON.stringify(validByTerrain)}`);
  assert.ok(dryMountainTile, 'found dry deep-mountain (terrain 5, waterDist > 4) tile');
  assert.strictEqual(w1.sim.inspectFoundingOccupancy(dryMountainTile.id).ok, false, 'inspectFoundingOccupancy rejects dry deep-mountain tile');
  assert.ok(wetMountainTile, 'found near-water mountain bandit candidate');
  assert.strictEqual(w1.sim.inspectFoundingOccupancy(wetMountainTile.id).ok, true, 'inspectFoundingOccupancy accepts near-water mountain tile');

  // Auto-find rotates across distinct mountains when excludeTileId is passed
  const auto1 = w1.sim.findBestFoundingCandidate();
  assert.ok(auto1, 'auto-find returns a valid mountain tile');
  const auto2 = w1.sim.findBestFoundingCandidate({ excludeTileId: auto1 });
  assert.ok(auto2 && auto2 !== auto1, 'auto-find rotates to a different mountain tile');

  // 3. Founding on a custom near-water mountain (non-Zhongzuo): T2 bandit stronghold + Zhongzuo stays empty ruin
  const customBase = w1.sim.foundSettlement(wetMountainTile.id, 'player');
  assert.ok(customBase, 'custom deep-mountain bandit founding succeeded');
  assert.strictEqual(w1.sim.phase, 'playing', 'phase transitions to playing');
  assert.strictEqual(w1.sim.playerSettlementId, customBase.id, 'playerSettlementId set to custom base');
  assert.notStrictEqual(customBase.id, 'v_zhongzuo', 'custom base has its own id');
  assert.strictEqual(customBase.kind, 'bandit', 'custom base kind is bandit');
  assert.strictEqual(customBase.hierarchy, 'bandit', 'custom base hierarchy is bandit');
  assert.strictEqual(customBase.tier, 2, 'custom base starts at T2');
  assert.strictEqual(customBase.sprite_type, 'bandit_camp', 'custom base uses bandit_camp sprite');
  assert.strictEqual(customBase.households, 15, 'custom base starts with 15 households');
  assert.strictEqual(customBase.tiles.length, 1, 'T2 bandit stronghold starts occupying 1 tile');
  assert.strictEqual(customBase.territoryReserve.length, 1, 'T2 bandit stronghold does not lock giant T6 reserve');
  assert.strictEqual(zz.is_reserved_slot, true, 'v_zhongzuo remains empty reserved slot when player picks another mountain');
  assert.strictEqual(w1.actors.spawnHungryBanditRaider({ banditId: 'v_zhongzuo', men: 7 }), null,
    'empty v_zhongzuo does not spawn NPC hungry bandit raiders');

  // 4. Save / load round-trip & T3-T6 expansion compatibility on deep-mountain stronghold
  const saved = w1.sim.exportState();
  const w1Reload = createWorld(ctx, 'farm', 'easy');
  w1Reload.sim.importState(saved);
  const loadedBase = w1Reload.sim.settlementById.get(w1Reload.sim.playerSettlementId);
  assert.ok(loadedBase && loadedBase.id === customBase.id && loadedBase.tier === 2 && loadedBase.kind === 'bandit',
    'custom bandit stronghold survives save/load');
  for (const tier of [3, 4, 5, 6]) {
    const exp = w1Reload.sim.previewSettlementExpansion(loadedBase, tier);
    assert.strictEqual(exp.ok, true, `mountain stronghold can expand cleanly to T${tier}: ${exp.msg || ''}`);
  }

  // 5. Founding on classic v_zhongzuo slot still works & reuses id/name
  const w2 = createWorld(ctx, 'bandit', 'easy');
  const zzAnchor = w2.sim.getClassicBanditStartTileId();
  const zzBase = w2.sim.foundSettlement(zzAnchor, 'player');
  assert.ok(zzBase && zzBase.id === 'v_zhongzuo' && zzBase.name === '中左匪谷', 'classic Zhongzuo founding reuses id and name');
  assert.strictEqual(zzBase.tier, 2, 'classic Zhongzuo is T2');
  assert.strictEqual(zzBase.kind, 'bandit', 'classic Zhongzuo kind is bandit');

  // 6. Farm route founding remains strictly unchanged (terrain 5 still rejected, T1 start)
  const wFarm = createWorld(ctx, 'farm', 'easy');
  assert.strictEqual(wFarm.sim.phase, 'founding', 'farm route starts in founding');
  assert.strictEqual(wFarm.sim.previewSettlementFounding(dryMountainTile.id, true, { main: true }).ok, false,
    'farm route still rejects terrain 5 deep mountain');
  const farmBest = wFarm.sim.findBestFoundingCandidate();
  const farmBase = wFarm.sim.foundSettlement(farmBest, 'player');
  assert.ok(farmBase && farmBase.tier === 1 && farmBase.kind === 'village', 'farm route still starts as T1 village');

  console.log(`[PASS] verify_bandit_founding: all 6 checks passed (valid candidates by terrain=${JSON.stringify(validByTerrain)})`);
})();
