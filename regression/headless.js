'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const webDir = path.join(__dirname, '..', 'mvp_web');

function loadGameScripts(names) {
  for (const name of names) {
    if (name === 'js/actors_combat.js' && !global.HedongEmergencyMobilization) {
      const emFile = path.join(webDir, 'js/emergency_mobilization.js');
      vm.runInThisContext(fs.readFileSync(emFile, 'utf8'), { filename: emFile });
    }
    const file = path.join(webDir, name);
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
  }
}

function loadHeadlessHud() {
  global.window = global;
  global.performance = { now: () => 0 };
  createDomAndStorage();
  loadGameScripts([
    'data/balance_config_v5.js',
    'data/provinces_v5_meta.js',
    'data/atlas_v5.js',
    'data/events_v5_108.js',
    'js/sim_engine.js',
    'js/audio_sfx.js',
    'js/emergency_mobilization.js',
    'js/actors_combat.js',
    'js/events_engine.js',
    'js/map_renderer.js',
    'js/ui_hud.js',
  ]);
}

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
    replaceChildren: noop,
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

module.exports = { loadGameScripts, loadHeadlessHud };
