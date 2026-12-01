'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const webDir = path.join(__dirname, 'mvp_web');
const htmlText = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
const cssText = fs.readFileSync(path.join(webDir, 'styles.css'), 'utf8');

// 1. HTML & CSS structural checks
{
  const idMatches = [...htmlText.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const counts = new Map();
  for (const id of idMatches) counts.set(id, (counts.get(id) || 0) + 1);
  const dupIds = [...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id);
  assert.deepEqual(dupIds, [], `index.html must have 0 duplicate IDs (found: ${dupIds.join(', ')})`);

  for (const reqId of [
    'title-shell', 'btn-title-continue', 'btn-title-load', 'btn-title-new',
    'btn-title-settings', 'btn-title-quit', 'skip-to-sandbox', 'enter-companion', 'enter-ai-test',
    'btn-title-motion-toggle', 'title-bg-map', 'title-latest-save-card',
    'exit-screen', 'btn-exit-back-title',
    'prologue-shell', 'btn-setup-back-title', 'btn-setup-watch-prologue',
    'setting-row-tutorial', 'settings-save-block', 'settings-session-block',
    'btn-settings-return-title', 'btn-settings-quit-game',
    'title-load-dialog', 'title-load-list',
    'confirm-leave-dialog', 'confirm-leave-cancel-btn', 'confirm-leave-save-btn', 'confirm-leave-direct-btn',
  ]) {
    assert.ok(counts.has(reqId), `missing required element #${reqId}`);
  }

  assert.match(htmlText, /<div id="title-shell" class="title-shell">/);
  assert.match(htmlText, /<div id="prologue-shell" class="prologue-shell" hidden>/);
  assert.match(htmlText, /<div id="game-shell" class="game-shell" hidden>/);
  assert.match(htmlText, /<div id="exit-screen" class="exit-screen" hidden>/);
  assert.match(htmlText, /<dialog id="title-load-dialog"[^>]*aria-labelledby="title-load-title"/);
  assert.match(htmlText, /<dialog id="confirm-leave-dialog"[^>]*aria-labelledby="confirm-leave-title"/);
  assert.doesNotMatch(htmlText, /<dialog[^>]+(role="dialog"|aria-modal)/);

  assert.match(cssText, /dialog\.hedong-dialog:modal\s*\{\s*overscroll-behavior:\s*contain;/);
  assert.match(cssText, /dialog\.hedong-dialog::backdrop[\s\S]*overflow:\s*hidden;\s*overscroll-behavior:\s*contain;/);
  assert.match(cssText, /@media \(prefers-reduced-motion: no-preference\)[\s\S]*\.title-bg-map:not\(\.motion-paused\)/);
  console.log('[PASS] 1. HTML 零重复 ID、初始界面/退出屏/原生 <dialog> 与 CSS 规范校验');
}

// 2. Full flow test in headless DOM stub
let windowCloseCount = 0;
let bgmPlayCount = 0;
let bgmPauseCount = 0;
const store = new Map();

function buildDomEnv() {
  const noop = () => {};
  const els = new Map();

  const makeEl = (id = '', extra = {}) => {
    const listeners = new Map();
    const classes = new Set(extra.classes || []);
    const attrs = { ...(extra.attrs || {}) };
    const el = {
      id,
      tagName: extra.tagName || 'DIV',
      style: {},
      dataset: { ...(extra.dataset || {}) },
      classList: {
        toggle: (c, f) => {
          if (f === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (f) { classes.add(c); return true; }
          classes.delete(c); return false;
        },
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      attributes: attrs,
      children: [],
      textContent: extra.textContent || '',
      innerHTML: '',
      value: extra.value ?? 'smart',
      hidden: Boolean(extra.hidden),
      disabled: Boolean(extra.disabled),
      open: Boolean(extra.open),
      returnValue: '',
      paused: true,
      muted: false,
      currentTime: 0,
      clientWidth: 1440,
      clientHeight: 900,
      firstChild: { nodeValue: '' },
      parentElement: { style: {}, addEventListener: noop, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }), querySelectorAll: () => [] },
      closest: () => null,
      contains: () => false,
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => { delete attrs[k]; },
      appendChild: (c) => { el.children.push(c); return c; },
      append: (...cs) => { cs.forEach((c) => el.children.push(c)); },
      focus: noop,
      scrollIntoView: noop,
      addEventListener: (ev, fn, opts) => {
        if (opts && typeof opts === 'object' && opts.signal) {
          if (opts.signal.aborted) return;
          opts.signal.addEventListener('abort', () => {
            const arr = listeners.get(ev) || [];
            listeners.set(ev, arr.filter((f) => f !== fn));
          });
        }
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      removeEventListener: (ev, fn) => {
        const arr = listeners.get(ev) || [];
        listeners.set(ev, arr.filter((f) => f !== fn));
      },
      click: function () {
        if (el.disabled) return;
        for (const fn of [...(listeners.get('click') || [])]) {
          fn({ currentTarget: this, target: this, stopPropagation: noop, preventDefault: noop });
        }
      },
      dispatch: function (ev, payload = {}) {
        for (const fn of [...(listeners.get(ev) || [])]) {
          fn({ currentTarget: this, target: this, stopPropagation: noop, preventDefault: noop, ...payload });
        }
      },
      querySelectorAll: (sel) => {
        if (sel === '[data-title-load-slot]' && id === 'title-load-list') return el._loadBtns || [];
        return [];
      },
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
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900, bottom: 40 }),
    };
    if (id) els.set(id, el);
    return el;
  };

  makeEl('title-shell', { hidden: false });
  makeEl('prologue-shell', { hidden: true });
  makeEl('game-shell', { hidden: true });
  makeEl('exit-screen', { hidden: true });
  makeEl('reel', { hidden: true });
  makeEl('setup-panel', { hidden: true });
  makeEl('transport', { hidden: true });
  makeEl('cover', { hidden: false });
  makeEl('settings-modal', { hidden: true });
  makeEl('btn-title-continue', { disabled: true });
  makeEl('title-bg-map');
  makeEl('btn-title-motion-toggle', { textContent: '暂停背景' });
  makeEl('title-load-dialog', { tagName: 'DIALOG' });
  makeEl('confirm-leave-dialog', { tagName: 'DIALOG' });

  const loadList = makeEl('title-load-list');
  Object.defineProperty(loadList, 'innerHTML', {
    get: () => loadList._html || '',
    set: (val) => {
      loadList._html = String(val);
      loadList._loadBtns = [];
      const re = /data-title-load-mode="([^"]+)"\s+data-title-load-slot="([^"]+)"\s+data-title-load-route="([^"]+)"\s+data-title-load-diff="([^"]+)"([^>]*)>/g;
      for (const m of loadList._html.matchAll(re)) {
        const disabled = m[5].includes('disabled');
        const b = makeEl('', {
          tagName: 'BUTTON',
          disabled,
          dataset: {
            titleLoadMode: m[1],
            titleLoadSlot: m[2],
            titleLoadRoute: m[3],
            titleLoadDiff: m[4],
          },
        });
        loadList._loadBtns.push(b);
      }
    },
  });

  // Mock showModal/close on dialogs to mimic native <dialog> behavior
  for (const did of ['title-load-dialog', 'confirm-leave-dialog']) {
    const dlg = els.get(did);
    dlg.showModal = () => { dlg.open = true; dlg.hidden = false; };
    dlg.close = (rv) => {
      if (rv !== undefined) dlg.returnValue = rv;
      dlg.open = false;
      dlg.dispatch('close');
    };
  }
  for (const [bid, val] of [
    ['confirm-leave-cancel-btn', 'cancel'],
    ['confirm-leave-save-btn', 'save_leave'],
    ['confirm-leave-direct-btn', 'leave'],
  ]) {
    const btn = makeEl(bid, { tagName: 'BUTTON' });
    const origClick = btn.click.bind(btn);
    btn.click = () => {
      origClick();
      const dlg = els.get('confirm-leave-dialog');
      if (dlg.open) dlg.close(val);
    };
  }

  global.window = global;
  global.__HEDONG_HEADLESS_TEST__ = true;
  global.innerWidth = 1440;
  global.innerHeight = 900;
  global.performance = { now: () => 1000 };
  global.requestAnimationFrame = noop;
  global.cancelAnimationFrame = noop;
  global.window.close = () => { windowCloseCount += 1; };
  global.window.location = { protocol: 'http:', reload: () => { throw new Error('unexpected reload in headless test'); } };
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  global.Audio = class {
    constructor() { this.loop = false; this.volume = 0; this.paused = true; }
    play() { this.paused = false; bgmPlayCount += 1; return Promise.resolve(); }
    pause() { this.paused = true; bgmPauseCount += 1; }
    addEventListener() {}
  };
  global.Image = class {
    set src(_) { if (this.onload) setImmediate(this.onload); }
  };
  global.fetch = async () => ({ ok: false });

  const docListeners = new Map();
  global.document = {
    body: makeEl('body'),
    fullscreenElement: null,
    activeElement: null,
    createElement: (tag) => makeEl('', { tagName: String(tag).toUpperCase() }),
    getElementById: (id) => {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: (ev, fn, opts) => {
      if (opts && typeof opts === 'object' && opts.signal) {
        if (opts.signal.aborted) return;
        opts.signal.addEventListener('abort', () => {
          const arr = docListeners.get(ev) || [];
          docListeners.set(ev, arr.filter((f) => f !== fn));
        });
      }
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    dispatch: (ev, payload = {}) => {
      for (const fn of [...(docListeners.get(ev) || [])]) fn(payload);
    },
  };
  global.window.addEventListener = (ev, fn, opts) => global.document.addEventListener(ev, fn, opts);
  return els;
}

const els = buildDomEnv();
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/events_v5_108.js',
  'data/atlas_v5.js',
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
  'js/prologue.js',
]) {
  vm.runInThisContext(fs.readFileSync(path.join(webDir, file), 'utf8'), { filename: file });
}

// Test A: initial title screen with no saves
assert.equal(els.get('title-shell').hidden, false);
assert.equal(els.get('btn-title-continue').disabled, true);
assert.match(els.get('title-latest-save-meta').textContent, /尚未立社启卷/);

// Test B: motion toggle without aria-pressed
els.get('btn-title-motion-toggle').click();
assert.equal(els.get('title-bg-map').classList.contains('motion-paused'), true);
assert.equal(els.get('btn-title-motion-toggle').textContent, '开启动态');
assert.equal(els.get('btn-title-motion-toggle').getAttribute('aria-pressed'), null);
els.get('btn-title-motion-toggle').click();
assert.equal(els.get('title-bg-map').classList.contains('motion-paused'), false);
assert.equal(els.get('btn-title-motion-toggle').textContent, '暂停背景');

// Test C: pre-game settings opens modal, hides in-game-only rows, persists settings
els.get('btn-title-settings').click();
assert.equal(els.get('settings-modal').hidden, false);
assert.equal(els.get('setting-row-tutorial').hidden, true);
assert.equal(els.get('settings-save-block').hidden, true);
assert.equal(els.get('settings-session-block').hidden, true);
els.get('set-bgm-vol').value = '65';
els.get('set-bgm-vol').dispatch('input', { target: els.get('set-bgm-vol') });
assert.equal(els.get('set-bgm-val').textContent, '65%');
const savedSettings = JSON.parse(store.get('hedong_v5_settings'));
assert.equal(savedSettings.bgmVolume, 0.65, 'pre-game settings persisted to storage');
els.get('settings-close').click();
assert.equal(els.get('settings-modal').hidden, true);

// Test D: New Game -> Setup Panel -> Back to Title -> Start Game
els.get('btn-title-new').click();
assert.equal(els.get('title-shell').hidden, true);
assert.equal(els.get('prologue-shell').hidden, false);
assert.equal(els.get('setup-panel').hidden, false);
els.get('btn-setup-back-title').click();
assert.equal(els.get('title-shell').hidden, false);
assert.equal(els.get('prologue-shell').hidden, true);

els.get('btn-title-new').click();
els.get('enter-world').click();
assert.equal(els.get('game-shell').hidden, false);
assert.ok(window.__HEDONG_GAME__, 'game controller launched');
assert.equal(window.__HEDONG_GAME__.audio.bgmVolume, 0.65, 'pre-game settings carried into game');

// Test E: In-game settings reveals session block; founding phase hides auto-save in confirm dialog
els.get('btn-settings').click();
assert.equal(els.get('settings-modal').hidden, false);
assert.equal(els.get('setting-row-tutorial').hidden, false);
assert.equal(els.get('settings-save-block').hidden, false);
assert.equal(els.get('settings-session-block').hidden, false);
assert.equal(window.__HEDONG_GAME__.sim.phase, 'founding');
els.get('btn-settings-return-title').click();
assert.equal(els.get('confirm-leave-dialog').open, true);
assert.equal(els.get('confirm-leave-save-btn').hidden, true, 'founding phase hides auto-save button');
els.get('confirm-leave-cancel-btn').click();
assert.equal(els.get('confirm-leave-dialog').open, false);
assert.equal(els.get('confirm-leave-dialog').returnValue, '', 'returnValue reset after close');
assert.equal(els.get('game-shell').hidden, false, 'cancel keeps player in game');

// Test F: Found settlement -> return to title with auto-save -> updates latest save & Continue button
const ctrl1 = window.__HEDONG_GAME__;
const cand = ctrl1.sim.findBestFoundingCandidate();
assert.ok(ctrl1.sim.foundSettlement(cand, 'player'));
assert.equal(ctrl1.sim.phase, 'playing');
ctrl1.sim.resources.grain = 777;
els.get('btn-settings-return-title').click();
assert.equal(els.get('confirm-leave-save-btn').hidden, false, 'playing phase offers auto-save & return');
els.get('confirm-leave-save-btn').click();
assert.equal(els.get('game-shell').hidden, true);
assert.equal(els.get('title-shell').hidden, false);
assert.equal(els.get('btn-title-continue').disabled, false, 'auto-save enables Continue button');
assert.ok(store.has('hedong_v5_save_auto'), 'auto save written before returning');

// Test G: Continue loads saved game seamlessly
els.get('btn-title-continue').click();
assert.equal(els.get('game-shell').hidden, false);
assert.equal(window.__HEDONG_GAME__.sim.resources.grain, 777, 'Continue restores auto-saved grain');
window.__HEDONG_GAME__.returnToTitle({ autoSave: false });
assert.equal(els.get('title-shell').hidden, false);

// Test H: Title load dialog lists save and loads it
els.get('btn-title-load').click();
assert.equal(els.get('title-load-dialog').open, true);
const enabledLoadBtns = els.get('title-load-list').querySelectorAll('[data-title-load-slot]').filter((b) => !b.disabled);
assert.ok(enabledLoadBtns.length >= 1, 'load dialog shows saved slot');
enabledLoadBtns[0].click();
assert.equal(els.get('title-load-dialog').open, false);
assert.equal(els.get('game-shell').hidden, false);
assert.equal(window.__HEDONG_GAME__.sim.resources.grain, 777, 'load dialog restores saved game');

// Test I: Quit game from in-game settings -> stops BGM, calls window.close(), shows exit-screen, allows returning
const closeBefore = windowCloseCount;
const pauseBefore = bgmPauseCount;
els.get('btn-settings').click();
els.get('btn-settings-quit-game').click();
assert.equal(els.get('confirm-leave-dialog').open, true);
els.get('confirm-leave-direct-btn').click();
assert.equal(windowCloseCount, closeBefore + 1, 'quit calls window.close()');
assert.ok(bgmPauseCount > pauseBefore, 'quit pauses BGM');
assert.equal(els.get('game-shell').hidden, true);
assert.equal(els.get('title-shell').hidden, true);
assert.equal(els.get('exit-screen').hidden, false, 'exit screen shown as web fallback');

els.get('btn-exit-back-title').click();
assert.equal(els.get('exit-screen').hidden, true);
assert.equal(els.get('title-shell').hidden, false);

console.log('[PASS] 2. 初始界面、继续/读档、局外设置、退回主界面、结束游戏与落幕屏全流程校验');
console.log('ALL TITLE MENU & SESSION LIFECYCLE CHECKS PASSED!');
