'use strict';

const assert = require('node:assert/strict');
const { loadGameScripts } = require('./regression/headless.js');

global.window = global;
loadGameScripts(['js/map_renderer.js']);
const renderer = Object.create(HedongRenderer.MapRenderer.prototype);
const actor = { id: 'test-army', faction: 'player', provId: 1, path: [2, 3], stepProgress: 0.75 };
const provinces = [
  { id: 1, centroid_px: [0, 0] },
  { id: 2, centroid_px: [100, 0] },
  { id: 3, centroid_px: [100, 100] },
  { id: 4, centroid_px: [0, 0] },
  { id: 5, centroid_px: [600, 600] },
];
renderer.sim = { provById: new Map(provinces.map((p) => [p.id, p])), isVisible: () => false };
renderer.actorsMgr = { actors: [actor] };
renderer.actorMotion = new Map();
renderer.drawnActorHits = [];

const display = () => renderer._actorDisplayPose(renderer.captureActorPoses().get(actor.id));
const position = () => {
  const p = display();
  return [Math.round(p.x), Math.round(p.y)];
};

const beforeCorner = renderer.captureActorPoses();
Object.assign(actor, { provId: 2, prevProvId: 1, path: [3], stepProgress: 0.25 });
renderer.beginActorMotion(beforeCorner);
assert.deepEqual(position(), [75, 0], 'start at the previously confirmed position');
renderer.advanceActorMotion(47.5, 190);
assert.deepEqual(position(), [88, 0]);
renderer.advanceActorMotion(47.5, 190);
assert.deepEqual(position(), [100, 0], 'cross the real tile center');
renderer.advanceActorMotion(47.5, 190);
assert.deepEqual(position(), [100, 13]);
assert.equal(Math.floor(display().gait), 1, 'walking pose follows displayed travel');

const paused = display();
assert.deepEqual(display(), paused, 'drawing alone leaves pose and position frozen');
renderer.advanceActorMotion(23.75, 95);
assert.deepEqual(position(), [100, 25], 'a speed change consumes the remaining fraction');

actor.path = [4];
actor.stepProgress = 0;
renderer.advanceActorMotion(190, 190);
assert.deepEqual(position(), [100, 25], 'replacing an order does not continue the old movement');
const beforeReroute = renderer.captureActorPoses();
actor.stepProgress = 0.25;
renderer.beginActorMotion(beforeReroute);
renderer.advanceActorMotion(95, 190);
assert.deepEqual(position(), [100, 0], 'the retargeted unit turns through the tile center');
renderer.advanceActorMotion(95, 190);
assert.deepEqual(position(), [75, 0]);

const beforeArrival = renderer.captureActorPoses();
Object.assign(actor, { provId: 4, prevProvId: 2, path: [], stepProgress: 0 });
renderer.beginActorMotion(beforeArrival);
renderer.advanceActorMotion(190, 190);
assert.deepEqual(position(), [0, 0]);

const beforeRelocation = renderer.captureActorPoses();
actor.provId = 5;
renderer.beginActorMotion(beforeRelocation);
assert.deepEqual(position(), [600, 600], 'unrelated relocations do not animate across the map');
renderer.drawnActorHits = [{ a: actor, ax: 550, ay: 600, bobY: 0 }];
assert.equal(renderer.pickDrawnActor(550, 610), actor, 'the drawn plate is clickable');
assert.equal(renderer.pickDrawnActor(600, 600), null, 'the old logical anchor is not the hit target');
actor.deployedInCombatId = 'fight';
assert.equal(renderer.pickDrawnActor(550, 610), null, 'battle deployment invalidates the map sprite');
actor.deployedInCombatId = null;
renderer.actorsMgr.actors = [];
assert.equal(renderer.pickDrawnActor(550, 610), null, 'removed actors cannot be selected');
renderer.resetActorMotion();
assert.equal(renderer.actorMotion.size, 0);
assert.equal(renderer.drawnActorHits.length, 0);

console.log('PASS confirmed movement, corners, gait, freeze/resume, reroute, arrival, relocation and actor hits');
