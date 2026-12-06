'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let fakeNow = 1000;
global.window = global;
global.performance = { now: () => fakeNow };

function installRichDomStub(htmlText) {
  const noop = () => {};
  const els = new Map();
  const subTabEls = [];
  const subPanelEls = [];
  const mainTabEls = [];
  const mainPanelEls = [];
  const railTabEls = [];

  const parentStub = {
    style: {},
    addEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900 }),
    querySelectorAll: () => [],
  };
  const makeEl = (id = '', extra = {}) => {
    const listeners = new Map();
    const attrs = { ...(extra.attrs || {}) };
    const classes = new Set(extra.classes || []);
    const el = {
      id,
      tagName: extra.tagName || 'DIV',
      parentElement: extra.parentElement !== undefined ? extra.parentElement : parentStub,
      style: {},
      dataset: { ...(extra.dataset || {}) },
      classList: {
        toggle: (c, f) => {
          if (f === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
          else if (f) classes.add(c);
          else classes.delete(c);
        },
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      attributes: attrs,
      children: [],
      textContent: '',
      innerHTML: '',
      value: extra.value ?? 'smart',
      hidden: Boolean(extra.hidden),
      disabled: false,
      open: Boolean(extra.open),
      checked: Boolean(extra.checked),
      tabIndex: extra.tabIndex ?? 0,
      title: '',
      clientWidth: 1440,
      clientHeight: 900,
      scrollIntoViewCalled: 0,
      focusCalled: 0,
      closest: () => null,
      contains: () => false,
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => { delete attrs[k]; },
      appendChild: (c) => { el.children.push(c); return c; },
      append: (...cs) => { cs.forEach((c) => el.children.push(c)); },
      focus: () => { el.focusCalled += 1; global.document.activeElement = el; },
      scrollIntoView: () => { el.scrollIntoViewCalled += 1; },
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      click: function () {
        for (const fn of listeners.get('click') || []) {
          fn({ currentTarget: this, target: this, stopPropagation: noop, preventDefault: noop });
        }
      },
      dispatch: function (ev, payload = {}) {
        for (const fn of listeners.get(ev) || []) {
          fn({ currentTarget: this, target: this, stopPropagation: noop, preventDefault: noop, ...payload });
        }
      },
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
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1440, height: 900, bottom: 40 }),
    };
    if (id) els.set(id, el);
    return el;
  };

  for (const tab of ['govern', 'policy', 'tech', 'inspect']) {
    mainTabEls.push(makeEl(`tab-btn-${tab}`, {
      tagName: 'BUTTON',
      dataset: { tab },
      attrs: { role: 'tab', 'aria-selected': tab === 'govern' ? 'true' : 'false' },
    }));
    mainPanelEls.push(makeEl(`tabpanel-${tab}`, {
      tagName: 'SECTION',
      hidden: tab !== 'govern',
      attrs: { role: 'tabpanel' },
    }));
    railTabEls.push(makeEl(`rail-tab-${tab}`, { tagName: 'BUTTON', dataset: { railTab: tab } }));
  }

  const subDefs = {
    govern: ['labor', 'build', 'households'],
    policy: ['decrees', 'draft', 'status'],
    tech: ['tree', 'clan'],
    inspect: ['diplomacy', 'commerce', 'military'],
  };
  for (const [parent, subs] of Object.entries(subDefs)) {
    subs.forEach((sub, idx) => {
      subTabEls.push(makeEl(`subtab-${parent}-${sub}`, {
        tagName: 'BUTTON',
        dataset: { parentTab: parent, subtab: sub },
        attrs: { role: 'tab', 'aria-selected': idx === 0 ? 'true' : 'false', tabindex: idx === 0 ? '0' : '-1' },
      }));
      subPanelEls.push(makeEl(`subpanel-${parent}-${sub}`, {
        tagName: 'DIV',
        hidden: idx !== 0,
        dataset: { subpanel: `${parent}:${sub}` },
        attrs: { role: 'tabpanel' },
      }));
    });
  }

  // Ensure details tags have tagName === 'DETAILS'
  for (const dId of ['govern-locked-details', 'refugee-fold', 'govern-vassals-wrap', 'vassal-batch-wrap', 'npc-market-more', 'vassal-aid-fold', 'vassal-kin-fold', 'campaign-order-wrap', 'inspect-details-fold']) {
    makeEl(dId, { tagName: 'DETAILS', open: false });
  }
  const batchWrap = els.get('vassal-batch-wrap');
  const aidFold = els.get('vassal-aid-fold');
  const kinFold = els.get('vassal-kin-fold');
  const aidBox = makeEl('subject-aid', { parentElement: aidFold });
  const kinWrap = makeEl('kin-transfer-wrap', { parentElement: kinFold });
  makeEl('btn-subject-aid', { tagName: 'BUTTON', parentElement: aidBox });
  makeEl('subject-aid-grain', { tagName: 'INPUT', parentElement: aidBox, value: '' });
  makeEl('subject-aid-salt', { tagName: 'INPUT', parentElement: aidBox, value: '' });
  makeEl('subject-aid-wood', { tagName: 'INPUT', parentElement: aidBox, value: '' });
  makeEl('subject-aid-wealth', { tagName: 'INPUT', parentElement: aidBox, value: '' });
  makeEl('transfer-count-input', { tagName: 'INPUT', parentElement: kinWrap, value: '' });
  makeEl('btn-vassal-disband', { tagName: 'BUTTON', hidden: true });
  makeEl('vassals-overview-popover', { hidden: true });
  makeEl('res-more-panel', { hidden: true });
  makeEl('locator-modal', { hidden: true });
  makeEl('state-founding-modal', { hidden: true });
  makeEl('money-recruit-modal', { hidden: true });
  makeEl('settings-modal', { hidden: true });
  makeEl('help-modal', { hidden: true });

  const store = new Map();
  global.document = {
    body: makeEl('body'),
    activeElement: null,
    fullscreenElement: null,
    createElement: (tag) => makeEl('', { tagName: String(tag || 'DIV').toUpperCase() }),
    getElementById: (id) => (els.has(id) ? els.get(id) : makeEl(id)),
    querySelector: (sel) => {
      if (sel === '.insp-tablist[role="tablist"]') return makeEl('main-tablist');
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === '.insp-tab[role="tab"]') return mainTabEls;
      if (sel === '.insp-tabpanel[role="tabpanel"]') return mainPanelEls;
      if (sel === '.rail-tab[data-rail-tab]') return railTabEls;
      if (sel.startsWith('.sub-tab[data-parent-tab="')) {
        const p = sel.match(/data-parent-tab="([^"]+)"/)?.[1];
        return subTabEls.filter((b) => b.dataset.parentTab === p);
      }
      if (sel.startsWith('.sub-tabpanel[data-subpanel^="')) {
        const p = sel.match(/data-subpanel\^="([^:]+):/)?.[1];
        return subPanelEls.filter((b) => b.dataset.subpanel.startsWith(p + ':'));
      }
      if (sel === '.sub-tab[data-subtab]') return subTabEls;
      return [];
    },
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
  };
  global.Image = class {};
  global.fetch = async () => ({ ok: false });
  global.requestAnimationFrame = () => 1;
  return { els, store, subTabEls, subPanelEls, mainTabEls, mainPanelEls };
}

const htmlPath = path.join(__dirname, 'mvp_web', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const dom = installRichDomStub(html);

for (const name of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/atlas_v5.js',
  'data/events_v5_108.js',
  'data/companion_start.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/audio_sfx.js',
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

let seed = 9601;
Math.random = () => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

// 1. HTML structure, 11 sub-tabs, single-mount IDs & preserved test contracts
{
  const idMatches = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const counts = new Map();
  for (const id of idMatches) counts.set(id, (counts.get(id) || 0) + 1);
  const dupes = [...counts.entries()].filter(([, c]) => c > 1);
  assert.deepEqual(dupes, [], 'Duplicate HTML IDs found: ' + JSON.stringify(dupes));

  for (const subPanelId of [
    'subpanel-govern-labor', 'subpanel-govern-build', 'subpanel-govern-households',
    'subpanel-policy-decrees', 'subpanel-policy-draft', 'subpanel-policy-status',
    'subpanel-tech-tree', 'subpanel-tech-clan',
    'subpanel-inspect-diplomacy', 'subpanel-inspect-commerce', 'subpanel-inspect-military',
  ]) {
    assert.ok(html.includes(`id="${subPanelId}"`), `Missing subpanel ${subPanelId}`);
  }
  assert.ok(html.includes('id="act-raise-title">征召<'), 'Preserved act-raise-title exact text');
  assert.ok(html.includes('id="res-army-plaque"'), 'Preserved #res-army-plaque');
  assert.ok(html.includes('id="res-pop-plaque"'), 'Added #res-pop-plaque in more panel');
  assert.ok(html.includes('id="res-tech-plaque"'), 'Added #res-tech-plaque in more panel');
  assert.ok(html.indexOf('id="res-more-panel"') < html.indexOf('id="res-army-plaque"'), '#res-army-plaque is inside #res-more-panel');
  assert.ok(html.includes('id="npc-stock-grid"'), 'Added 5-col stock strip in commerce');
  console.log('[PASS] 1. HTML structural integrity, 11 sub-tabs & zero duplicate IDs');
}

// 2. Pause-state immediate switching across 4 tabs & 11 sub-tabs + 13 tech nodes + +-5 clamping
{
  dom.store.clear();
  const ctrl = HedongHUD.createGameController('farm', 'easy', 'solo');
  const { sim } = ctrl;
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: true });
  sim.setSpeed(0);
  ctrl.refreshAll();

  assert.equal(sim.getTechRows().length, 13, '13 tech nodes at runtime');
  assert.ok(sim.getTechRows().some((r) => r['科技节点名称'] === '舟楫渡河术'), '舟楫渡河术 present');

  const expectedSubs = {
    govern: ['labor', 'build', 'households'],
    policy: ['decrees', 'draft', 'status'],
    tech: ['tree', 'clan'],
    inspect: ['diplomacy', 'commerce', 'military'],
  };
  for (const [tab, subs] of Object.entries(expectedSubs)) {
    ctrl.switchTab(tab, false);
    for (const sub of subs) {
      assert.equal(ctrl.setSubTab(tab, sub), true, `setSubTab(${tab}, ${sub}) works while paused`);
      const st = ctrl.getUiState();
      assert.equal(st.activeTab, tab);
      assert.equal(st.activeSubTabs[tab], sub);
      assert.equal(dom.els.get(`subpanel-${tab}-${sub}`).hidden, false, `${tab}:${sub} visible`);
      for (const other of subs.filter((x) => x !== sub)) {
        assert.equal(dom.els.get(`subpanel-${tab}-${other}`).hidden, true, `${tab}:${other} hidden`);
      }
    }
  }
  // Verify #res-pop & #res-tech-rate updated
  assert.ok(dom.els.get('res-pop').textContent.includes('/'), '#res-pop displays tot/cap');
  assert.ok(dom.els.get('res-tech-rate').textContent.includes('/季'), '#res-tech-rate displays +rate/季');
  console.log('[PASS] 2. Pause-state immediate switching across 4 main tabs & 11 sub-tabs + 13 tech nodes');
}

// 3. Target switching memory vs fallback, draft preservation, explicit jump & tutorial Step 5
{
  const ctrl = HedongHUD.createGameController('farm', 'easy', 'solo');
  const { sim, actorsMgr } = ctrl;
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  actorsMgr.syncPlayerReconUnits({ quiet: true });
  sim.setSpeed(0);

  const npcA = sim.settlementById.get('cap_yicheng') || sim.settlements.find((s) => !s.is_reserved_slot && sim.isDiplomaticNpc(s));
  const npcB = sim.settlementById.get('town_quwo') || sim.settlements.find((s) => !s.is_reserved_slot && sim.isDiplomaticNpc(s) && s.id !== npcA.id);
  assert.ok(npcA && npcB, 'Two distinct NPC settlements exist');
  sim.revealAroundProvs([npcA.anchor_id, npcB.anchor_id], 1, true);

  // Select NPC A -> defaults to diplomacy -> switch to commerce
  ctrl.renderer.cb.onLeftClick(sim.provById.get(npcA.anchor_id), null);
  assert.equal(ctrl.getUiState().activeTab, 'inspect');
  assert.equal(ctrl.getUiState().activeSubTabs.inspect, 'diplomacy', 'NPC target defaults to diplomacy');
  ctrl.setSubTab('inspect', 'commerce');
  assert.equal(dom.els.get('inspect-sticky-name').textContent, sim.getPlayerSettlementLabel(npcA));

  // Switch to same-type NPC B -> must PRESERVE commerce sub-tab!
  ctrl.renderer.cb.onLeftClick(sim.provById.get(npcB.anchor_id), null);
  assert.equal(ctrl.getUiState().activeSubTabs.inspect, 'commerce', 'Same target kind preserves commerce sub-tab');
  assert.equal(dom.els.get('inspect-sticky-name').textContent, sim.getPlayerSettlementLabel(npcB));

  // Create/promote a direct vassal & switch to it -> must fall back to military!
  const vassal = sim.settlements.find((s) => !s.is_reserved_slot && s.subType === 'neutral' && s.id !== sim.playerSettlementId && s.id !== npcA.id && s.id !== npcB.id);
  assert.ok(vassal);
  vassal.owner = 'player';
  vassal.subType = 'vassal';
  vassal.isVassal = true;
  vassal.vassalLoyalty = 80;
  vassal.stability = 0;
  vassal.households = 30;
  sim.reconcileHouseholdsAndLabor();
  sim.revealAroundProvs([vassal.anchor_id], 1, true);

  ctrl.renderer.cb.onLeftClick(sim.provById.get(vassal.anchor_id), null);
  assert.equal(ctrl.getUiState().activeSubTabs.inspect, 'military', 'Switching to direct subject falls back to military');
  assert.equal(dom.els.get('vassal-manage-wrap').hidden, false);
  assert.match(dom.els.get('inspect-sticky-stab').textContent, /稳定 0\/100/);
  assert.match(dom.els.get('vassal-stability-value').textContent, /属邑稳定：0 \/ 100/);
  assert.match(dom.els.get('vassal-loyalty-label').textContent, /80 \/ 100/);

  // Preserve drafts when switching sub-tabs on the same target
  dom.els.get('subject-aid-grain').value = '35';
  ctrl.setSubTab('inspect', 'diplomacy');
  ctrl.setSubTab('inspect', 'military');
  assert.equal(dom.els.get('subject-aid-grain').value, '35', 'Same-target subtab switch preserves subject-aid draft');

  // Explicit quick jump overrides default even if switching back to NPC
  const res = ctrl.navigateTo({ tab: 'inspect', subtab: 'commerce', provId: npcA.anchor_id, targetId: 'btn-send-caravan' });
  assert.equal(res.tab, 'inspect');
  assert.equal(res.subtab, 'commerce', 'Explicit navigateTo subtab overrides default diplomacy');

  // Explicit jump to vassal-batch-wrap
  const batchRes = ctrl.navigateTo({ tab: 'policy', subtab: 'draft', targetId: 'vassal-batch-wrap', expandIds: ['vassal-batch-wrap'] });
  assert.equal(batchRes.tab, 'policy');
  assert.equal(batchRes.subtab, 'draft');
  assert.equal(dom.els.get('vassal-batch-wrap').open, true);

  // Tutorial Step 5 routes to policy:draft #act-raise-army
  ctrl.sim.adjustLabor('farm', -1);
  ctrl.sim.adjustLabor('recon', 1);
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: false });
  ctrl.actorsMgr.autoExploreWithScout(false);
  ctrl.sim.setWinterLaborTarget('water');
  ctrl.sim.adjustLabor('farm', -2);
  ctrl.sim.adjustLabor('trade', 2);
  ctrl.sim.recordSaltTradeDelivery?.(10, '解邑城');
  ctrl.refreshAll();
  ctrl.tutorial.confirmWaterSafe();
  if (ctrl.tutorial.getState().step === 3) {
    ctrl.sim.adjustLabor('farm', -1);
    ctrl.sim.adjustLabor('water', 1);
    ctrl.refreshAll();
  }
  const st5 = ctrl.tutorial.getState();
  assert.equal(st5.step, 4, 'Tutorial at step 5');
  const levyAct = st5.steps[4].actions.find((a) => a.id === 'tut-go-levy');
  assert.ok(levyAct, 'tut-go-levy action exists');
  assert.equal(levyAct.tab, 'policy', 'Step 5 routes to policy');
  assert.equal(levyAct.subtab, 'draft', 'Step 5 routes to draft sub-tab');
  assert.equal(levyAct.targetId, 'act-raise-army', 'Step 5 targets #act-raise-army');
  console.log('[PASS] 3. Target memory/fallback, same-target draft retention, explicit jump & tutorial Step 5');
}

// 4. 4x auto-refresh skips hidden sub-tabs, throttles 120ms, keeps core HUD live & defers collapsed sidebar
{
  const ctrl = HedongHUD.createGameController('farm', 'easy', 'solo');
  const { sim } = ctrl;
  const cand = sim.findBestFoundingCandidate();
  assert.ok(sim.foundSettlement(cand, 'player'));
  ctrl.actorsMgr.syncPlayerReconUnits({ quiet: true });
  ctrl.tutorial.skip();

  // Navigate to govern:labor and start 4x
  ctrl.navigateTo({ tab: 'govern', subtab: 'labor' });
  sim.setSpeed(4);
  ctrl.perf.ui.reset();

  // Spy on hidden panels textContent changes
  const beforePolicyTitle = dom.els.get('sticky-pol-stab').textContent;
  const beforeTechDone = dom.els.get('sticky-tech-done').textContent;

  const startGrain = dom.els.get('res-grain').textContent;
  sim.resources.grain += 77;
  sim.pushEvent('【测试事件】粮仓新增七十七石。');

  // Tick 1 at t=2000 (initial flush happens)
  fakeNow = 2000;
  ctrl.advanceOneDay();
  ctrl.refreshAutoTick(fakeNow, 1);
  // Tick 2 at t=2042 (<120ms -> throttled skip!)
  fakeNow = 2042;
  ctrl.advanceOneDay();
  ctrl.refreshAutoTick(fakeNow, 1);
  // Tick 3 at t=2084 (<120ms -> throttled skip!)
  fakeNow = 2084;
  ctrl.advanceOneDay();
  ctrl.refreshAutoTick(fakeNow, 1);
  // Tick 4 at t=2130 (>=120ms -> flush govern:labor!)
  fakeNow = 2130;
  ctrl.advanceOneDay();
  ctrl.refreshAutoTick(fakeNow, 1);

  assert.equal(ctrl.perf.ui.hiddenSubpanelRenders, 0, 'Zero hidden subpanels rendered during 4x auto-advance');
  const keysRendered = Object.keys(ctrl.perf.ui.subpanelRenderCounts);
  assert.deepEqual(keysRendered, ['govern:labor'], 'Only active subpanel govern:labor was flushed');
  assert.ok(ctrl.perf.ui.sideSkippedThrottle >= 2, '120ms throttle skipped intermediate 4x frames');
  assert.notEqual(dom.els.get('res-grain').textContent, startGrain, 'Top grain plaque updated immediately on auto-tick');
  assert.equal(dom.els.get('event-ticker').textContent, sim.events[0], 'Event ticker immediately shows the latest event, including new events during simulation');
  // Hidden policy/tech panels were untouched during auto-advance
  sim.stability = 33;
  fakeNow = 2300;
  ctrl.advanceOneDay();
  ctrl.refreshAutoTick(fakeNow, 1);
  assert.equal(dom.els.get('sticky-pol-stab').textContent, beforePolicyTitle, 'Hidden policy panel was NOT updated during govern auto-advance');
  assert.equal(dom.els.get('sticky-tech-done').textContent, beforeTechDone, 'Hidden tech panel was NOT updated during govern auto-advance');

  // Collapsed sidebar deferral + immediate flush on restore
  dom.els.get('btn-side-collapse').click();
  assert.equal(ctrl.getUiState().sideCollapsed, true, 'Sidebar collapsed');
  const flushesBeforeCollapsed = ctrl.perf.ui.sideFlushes;
  sim.adjustLabor('farm', -1); // mutate state while collapsed without calling refreshAll
  const expectedFree = String(Math.max(0, sim.totalHouseholds() - (sim.labor.farm + sim.labor.water + sim.labor.craft + sim.labor.guard + sim.labor.road + (sim.labor.trade || 0) + (sim.labor.salt || 0) + (sim.labor.recon || 0) + (sim.labor.patrol || 0))));
  fakeNow = 2600;
  ctrl.advanceOneDay();
  ctrl.refreshAutoTick(fakeNow, 1);
  assert.ok(ctrl.perf.ui.sideSkippedCollapsed >= 1, 'Collapsed sidebar skipped auto DOM flush');
  assert.equal(ctrl.perf.ui.sideFlushes, flushesBeforeCollapsed, 'No sideFlush occurred while collapsed');

  // Restore via collapse button toggle
  dom.els.get('btn-side-collapse').click();
  assert.equal(ctrl.getUiState().sideCollapsed, false, 'Sidebar restored');
  assert.equal(String(dom.els.get('labor-free').textContent), expectedFree, 'Restoring sidebar immediately flushed deferred labor-free update');

  // Wild / razed tile inspection across diplomacy & military sub-tabs must not throw (floodBadge scope regression check)
  const wildTile = [...sim.provById.values()].find((tp) => tp && tp.passable && !tp.settlement_id && tp.kind !== 'tribe');
  assert.ok(wildTile, 'Wild non-settlement tile exists');
  sim.exploredProvIds.add(wildTile.id);
  ctrl.navigateTo({ tab: 'inspect', subtab: 'diplomacy', provId: wildTile.id, focus: false });
  assert.ok(String(dom.els.get('inspect-sticky-rel').textContent || '').length > 0, 'Sticky flood badge populated for wild/razed tile');

  console.log('[PASS] 4. 4x auto-refresh skips hidden sub-tabs, enforces 120ms throttle, flushes on restore & wild/razed inspect safe');
}

// 5. Held city retains a usable relocation entry after the conquest window closes.
{
  const ctrl = HedongHUD.createGameController('farm', 'easy', 'solo');
  const { sim } = ctrl;
  const oldHome = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
  oldHome.tier = 2;
  sim.households = { core: 5, inlaw: 4, external: 8, serf: 2 };
  sim.resources.grain = 500;
  sim.reconcileHouseholdsAndLabor();
  const city = sim.settlementById.get('town_quwo');
  city.households = sim.getSettlementPopCap(city);
  assert.ok(sim.holdConqueredTown(city).ok);
  ctrl.renderer.cb.onLeftClick(sim.provById.get(city.anchor_id), null);
  assert.equal(ctrl.getUiState().activeSubTabs.inspect, 'military');
  assert.equal(dom.els.get('inspect-capital-move-card').hidden, false);
  assert.equal(dom.els.get('inspect-capital-move').disabled, true);
  assert.match(dom.els.get('inspect-capital-move-desc').textContent, /空额不足/);
  const oldConfirm = window.confirm;
  window.confirm = () => true;
  try {
    dom.els.get('inspect-capital-make-room').click();
    assert.equal(dom.els.get('inspect-capital-move').disabled, false);
    dom.els.get('inspect-capital-move').click();
    assert.equal(sim.playerSettlementId, city.id);
    assert.equal(dom.els.get('inspect-capital-move-card').hidden, true);
  } finally { window.confirm = oldConfirm; ctrl.destroy(); }
  console.log('[PASS] 5. Held city: open Military, show capacity block, free space and click to relocate');
}

console.log('ALL V9.6 SIDEBAR UI VERIFICATION CHECKS PASSED!');
