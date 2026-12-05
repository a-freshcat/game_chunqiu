'use strict';

const assert = require('node:assert/strict');
const { loadGameScripts } = require('./regression/headless');

global.window = global;
loadGameScripts(['js/war_ledger.js']);
const { WarLedger } = window.HedongWar;
const sim = { totalDays: 1000, flags: {}, settlementById: new Map() };
const ledger = new WarLedger(sim, null);
ledger.opponent = (target) => target.owner;

const oldest = { id: 'war_4', status: 'closed', started: 980, ended: 985, enemy: 'rival',
  truceUntil: 1250, campaignKey: 'HIST_RETENTION_ONESHOT', warKind: 'historical', battles: [{ id: 'old' }] };
const secondOldest = { id: 'war_8', status: 'cancelled', started: 990, enemy: 'rival', truceUntil: 1210 };
const active = { id: 'war_1', status: 'active', started: 1 };
const retained = Array.from({ length: 100 }, (_, i) => ({
  id: 'war_' + (i + 20), status: i % 3 === 0 ? 'cancelled' : 'closed', started: 1 + i,
  ended: 995 + Math.floor(i / 25),
  battles: [{ id: 'retained_' + i, day: 950 + i }], talks: [{ reason: 'record' }],
}));
ledger.reset({ sequence: 130, wars: [active, oldest, ...retained, secondOldest] });
assert.equal(ledger.wars.length, 101);
assert.deepEqual(new Set(ledger.wars.map(({ id }) => id)), new Set([active, ...retained].map(({ id }) => id)));
assert.deepEqual(ledger.find('war_20').battles, retained[0].battles);
assert.equal(ledger.find(oldest.id), undefined);
assert.equal(ledger.truceDays({ owner: 'rival' }), 250);
assert.equal(ledger.openHistorical({ campaignKey: oldest.campaignKey }), null);
assert.equal(ledger.sequence, 130);

const restored = new WarLedger(sim, null);
restored.opponent = ledger.opponent;
restored.reset(JSON.parse(JSON.stringify(ledger.export())));
assert.equal(restored.truceDays({ owner: 'rival' }), 250);
assert.equal(restored.openHistorical({ campaignKey: oldest.campaignKey }), null);
assert.equal(restored.sequence, 130);

restored.wars.push({ id: 'war_131', status: 'closed', ended: sim.totalDays, targets: [{}] });
restored.recordMilestone('peace', restored.wars.at(-1));
assert.equal(restored.wars.length, 101, 'cap applies immediately when a war concludes');
assert.equal(restored.find('war_20'), undefined, 'earliest conclusion, then oldest serial, is removed');
assert.ok(restored.find('war_1'), 'ongoing war is never removed');

sim.totalDays = 1250;
assert.equal(restored.truceDays({ owner: 'rival' }), 0);
assert.deepEqual(restored.export().archivedTruces, []);
assert.equal(restored.openHistorical({ campaignKey: oldest.campaignKey }), null);
console.log('[PASS] war history cap, active/retained reports, last-date order, truce and one-shot event across save/load');

