'use strict';

const assert = require('node:assert/strict');
const { loadGameScripts } = require('./regression/headless');

global.window = global;
loadGameScripts(['data/balance_config_v5.js', 'js/sim_engine.js', 'js/actors_combat.js']);

// Tile 1 is home, so tile n is n - 1 steps from the friendly anchor.
const provinces = Array.from({ length: 39 }, (_, index) => {
  const id = index + 1;
  const neighbors = [id - 1, id + 1].filter((tile) => tile >= 1 && tile <= 39);
  return {
    id, rgb: [id, 0, 0], centroid_px: [id * 10, 0], passable: true,
    neighbors: neighbors.map((tile) => ({ id: tile })),
  };
});
const sim = new HedongSim.SimEngine(BALANCE_CONFIG_V5, { provinces, settlements: [], nomad_camps: [] });
const home = { id: 'player_main', anchor_id: 1, owner: 'player', tier: 1 };
sim.settlements.push(home);
sim.settlementById.set(home.id, home);
sim.playerSettlementId = home.id;
sim.phase = 'playing';
sim.labor.recon = 1;
const actors = new HedongActors.ActorsManager(sim);

const rules = [
  { tier: 1, tech: false, kind: 'hunter', radius: 14, vision: 3, speed: 1.15 },
  { tier: 3, tech: false, kind: 'hunter', radius: 14, vision: 3, speed: 1.15 },
  { tier: 1, tech: true, kind: 'scout', radius: 35, vision: 4, speed: 1.35 },
  { tier: 3, tech: true, kind: 'scout', radius: 35, vision: 4, speed: 1.35 },
  { tier: 5, tech: true, kind: 'scout', radius: Infinity, vision: 4, speed: 1.35 },
];
for (const { tier, tech, kind, radius, vision, speed } of rules) {
  home.tier = tier;
  sim.tech.unlocked = tech ? ['tech_pol_2'] : [];
  const { reconTier, maxExploreRadius, scoutRange, moveSpeedMult } = actors.syncPlayerReconTier(true);
  assert.deepEqual({ reconTier, maxExploreRadius, scoutRange, moveSpeedMult }, {
    reconTier: kind, maxExploreRadius: radius, scoutRange: vision, moveSpeedMult: speed,
  }, 'recon rules at T' + tier + ', technology unlocked: ' + tech);
}

function revealThrough(lastTile) {
  sim.exploredProvIds = new Set(provinces.slice(0, lastTile).map(({ id }) => id));
}

const scout = actors.syncPlayerReconTier(true);
for (const { tier, tech, radius } of [rules[0], rules[3]]) {
  home.tier = tier;
  sim.tech.unlocked = tech ? ['tech_pol_2'] : [];
  actors.syncPlayerReconTier(true);

  const edgeTile = radius + 1;
  revealThrough(edgeTile);
  const frontier = actors.findBestFrontierTile(scout);
  assert.equal(frontier?.tileId, edgeTile, 'frontier at radius ' + radius + ' is reachable');
  assert.equal(frontier.path.length, radius);
  revealThrough(edgeTile + 1);
  assert.equal(actors.findBestFrontierTile(scout), null, 'frontier beyond radius ' + radius + ' is blocked');
  const capped = actors.autoExploreWithScout(true);
  assert.equal(capped.radiusCapped, true, 'automatic exploration reports the cap');
  assert.equal(scout.autoExplore, false);
}

home.tier = 5;
actors.syncPlayerReconTier(true);
revealThrough(37);
const resumed = actors.autoExploreWithScout(true);
assert.equal(resumed.ok, true, 'T5 can resume exploration beyond the 35-tile limit');
assert.equal(resumed.targetId, 37);
console.log('[PASS] Recon technology, sight, speed, 14/35-tile frontiers, and T5 uncapped exploration');
