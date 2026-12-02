'use strict';
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless.js');
const seedStart = Number(process.argv[2]);
let seed = seedStart;
Math.random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32);
loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);
const game = HedongHUD.createGameController('farm', 'easy', 'spectator');
const { sim } = game;
const starting = new Set(sim.settlements.filter((s) => !s.is_reserved_slot).map((s) => s.entityUid));
const sites = new Map();
const distances = sim.bfsGraphDist([6723], true, 24);
const events = new Map();
for (let i = 0; i < 2160; i++) {
  const step = game.advanceOneDay();
  if (!step.advanced) throw Error('Unexpected pause on day ' + sim.totalDays);
  for (const site of sim.settlements) {
    if (site.is_reserved_slot || !site.entityUid || starting.has(site.entityUid)) continue;
    const prev = sites.get(site.entityUid);
    if (prev) prev.last = sim.totalDays;
    else sites.set(site.entityUid, { day: sim.totalDays, last: sim.totalDays, name: site.name,
      distanceFromPudong: distances.get(site.anchor_id) ?? '>24', state: site.banditState || site.subType,
      anchor: site.anchor_id });
  }
  if (i % 10 === 0) {
    for (const line of sim.events) {
      if (/拓立|拓村|立村|游匪|匪寨|临时营地/.test(line)) events.set(line, true);
    }
  }
}
console.log(JSON.stringify({ seed: seedStart, days: sim.totalDays - 1,
  telemetry: sim.migrationTelemetry, sites: [...sites.values()], events: [...events.keys()].slice(0, 18) }));
