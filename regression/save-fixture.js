'use strict';

const assert = require('node:assert/strict');

function assertRejectedSave(loadSlot, slot, invalidSave, readLiveState, message) {
  const before = readLiveState();
  global.localStorage.setItem('hedong_v5_save_' + slot, JSON.stringify(invalidSave));
  assert.equal(loadSlot(slot), false, message);
  assert.deepEqual(readLiveState(), before, message + ' — live state changed');
}

module.exports = { assertRejectedSave };
