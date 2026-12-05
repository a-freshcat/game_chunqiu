/**
 * verify_external_bridge.js
 * 自动化验收：「外部陪玩席位（本地 JSON 桥接）」完整协议、去重防重放、候选失效重选、自动暂停恢复、外交与存读档
 */
'use strict';
const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');
loadHeadlessHud();
loadGameScripts([
  'data/companion_start.js',
  'js/war_ledger.js',
  'js/companion_campaign.js',
  'js/companion_agent.js',
  'js/companion_panel.js',
]);

function createBridgeMockTransport() {
  const store = { state: null, command: null, receipt: null, presence: null, control: null };
  const transport = async (url, opts = {}) => {
    const m = String(url).match(/\/api\/bridge\/(state|command|receipt|presence|control|ping)$/);
    if (!m) return { ok: false, status: 404, text: async () => '' };
    const ch = m[1];
    const method = (opts.method || 'GET').toUpperCase();
    if (ch === 'ping') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, protocol: 'hedong_external_bridge_v1' }) };
    }
    if (method === 'GET') {
      if (store[ch] === null) return { ok: true, status: 204, text: async () => '' };
      return { ok: true, status: 200, text: async () => JSON.stringify(store[ch]) };
    }
    if (method === 'POST' || method === 'PUT') {
      store[ch] = opts.body ? JSON.parse(opts.body) : null;
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    }
    if (method === 'DELETE') {
      store[ch] = null;
      return { ok: true, status: 200, text: async () => '{"ok":true}' };
    }
    return { ok: false, status: 405, text: async () => '' };
  };
  return { store, transport };
}

(async () => {
  const persona = {
    prompt: '聊天里的艾豆，重诺务实、善于审时度势。',
    name: '艾豆客宗',
    traits: '机敏务实、重信守诺',
    speechStyle: '平和自然',
    priorities: '先稳粮储与基建，再谋结盟',
    taboos: '不背盟',
    summary: '通过本地 JSON 桥接加入同局的外部陪玩席位。',
    confirmed: true,
  };

  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign('farm', 'easy', { companionSandbox: true });
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  const campaign = new window.HedongCompanion.SandboxCompanionCampaign(sim, actors, events, ledger, {
    personaCard: persona,
    controlMode: 'bridge',
  });
  const { store, transport } = createBridgeMockTransport();
  const agent = new window.HedongCompanionAgent.ExternalBridgeAgent(campaign, () => {}, transport, 60000);

  try {
    // 1. Player founds first; before player founding, bridge does not write state
    agent.tick();
    assert.equal(store.state, null, 'no bridge state written while player is still founding');

    const pHome = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
    assert.ok(pHome && sim.speed === 1);
    const pResBefore = { ...sim.resources };
    const pTilesBefore = [...pHome.tiles];

    // 2. Player founded -> bridge pauses clock & writes state.json (turn #1)
    await agent.tick();
    assert.equal(sim.speed, 0, 'clock automatically paused at external decision point');
    assert.ok(store.state && store.state.protocol === 'hedong_external_bridge_v1');
    const sid = store.state.sessionId;
    const now = Date.now();
    const presence = { protocol: 'hedong_external_bridge_v1', sessionId: sid, method: 'local_http', active: true,
      seenAt: new Date(now).toISOString() };
    await agent.refreshPresence();
    assert.equal(agent.connectionStatus(now), 'awaiting');
    store.presence = { ...presence, sessionId: 'different_session' };
    await agent.refreshPresence();
    assert.equal(agent.connectionStatus(now), 'awaiting');
    store.presence = presence;
    await agent.refreshPresence();
    assert.equal(agent.connectionStatus(now + 44000), 'connected');
    assert.equal(agent.connectionStatus(now + 45000), 'disconnected');
    assert.equal(agent.connectionStatus(now - 6000), 'awaiting');
    store.presence = { ...presence, active: false };
    await agent.refreshPresence();
    assert.equal(agent.connectionStatus(now), 'disconnected');
    assert.equal(await agent.setConnectionAllowed(false), true);
    assert.equal(agent.connectionStatus(now), 'stopped');
    assert.equal(store.control.stopRequested, true);
    store.command = { sessionId: sid, turnId: 1, action: 0, message: '' };
    assert.equal(await agent.pollOnce(), null, 'a stopped connection must not apply a queued command');
    store.command = null;
    assert.equal(await agent.setConnectionAllowed(true), true);
    assert.equal(store.control.stopRequested, false);
    assert.equal(store.state.turnId, 1);
    assert.equal(store.state.view.phase, 'ai_founding');
    assert.ok(store.state.view.actions.length >= 2);

    // 3. Reject wrong sessionId & stale turnId
    const badSess = await agent.submitCommand({ sessionId: 'wrong_session', turnId: 1, action: 0, message: '' });
    assert.equal(badSess.ok, false);
    assert.equal(badSess.code, 'session_mismatch');
    const badTurn = await agent.submitCommand({ sessionId: sid, turnId: 99, action: 0, message: '' });
    assert.equal(badTurn.ok, false);
    assert.equal(badTurn.code, 'stale_turn');
    assert.equal(campaign.getAiSettlement(), null);

    // 4. Candidate invalidation -> rejects without silently picking another tile, advances to turn #2
    const invalidatedTile = store.state.view.actions[0].target;
    assert.ok(sim.foundSettlement(invalidatedTile, 'neutral', '先占小村'), 'occupy candidate #0');
    const invRes = await agent.submitCommand({ sessionId: sid, turnId: 1, action: 0, message: '', name: '冲突邑' });
    assert.equal(invRes.ok, false);
    assert.equal(invRes.code, 'invalid_candidate');
    assert.equal(campaign.getAiSettlement(), null, 'never silently assigns another tile on conflict');
    assert.equal(store.state.turnId, 2, 'refreshed state.json issued as turn #2');
    assert.equal(store.state.view.actions.some((a) => a.target === invalidatedTile), false);

    // 5. External companion drops command.json for turn #2 -> pollOnce executes & resumes clock
    store.command = { sessionId: sid, turnId: 2, action: 0, message: '', intent: '择水而立', name: '艾豆新邑', waitDays: 30 };
    const foundRes = await agent.pollOnce();
    assert.equal(foundRes.ok, true);
    assert.equal(store.command, null, 'consumed command.json cleared');
    assert.equal(store.receipt.ok, true);
    assert.equal(sim.speed, 1, 'clock resumed after external command applied');
    const aiHome = campaign.getAiSettlement();
    assert.ok(aiHome && aiHome.name === '艾豆新邑' && aiHome.owner === 'companion');

    // Duplicate replay of turn #2 must be rejected cleanly
    const dupRes = await agent.submitCommand({ sessionId: sid, turnId: 2, action: 0, message: '' });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.code, 'duplicate_turn');

    // 6. Contact + neutral chat (verbal "愿与你结盟" does NOT activate alliance)
    sim.revealAroundProvs([aiHome.anchor_id], 1);
    campaign.updateSight(true);
    assert.equal(campaign.sendMessage('艾豆你好，可愿互通有无？').ok, true);
    await agent.tick();
    assert.equal(store.state.turnId, 3);
    store.command = { sessionId: sid, turnId: 3, action: null, message: '收到！口头上愿与你结盟，待正式递盟书。', waitDays: 30 };
    const chatRes = await agent.pollOnce();
    assert.equal(chatRes.ok, true);
    assert.equal(campaign.state.alliance, false);
    assert.deepEqual(campaign.getDiplomaticStatus().tags.map((t) => t.text), ['中立']);

    // 7. Formal alliance proposal -> external companion accepts -> badge becomes 盟友
    const propose = campaign.actions('player').find((a) => a.id === 'propose_alliance');
    assert.ok(campaign.execute('player', propose).ok);
    await agent.tick();
    assert.equal(store.state.turnId, 4);
    const accIdx = store.state.view.actions.findIndex((a) => a.id === 'accept_alliance');
    assert.ok(accIdx >= 0);
    store.command = { sessionId: sid, turnId: 4, action: accIdx, message: '正式缔约！', waitDays: 30 };
    assert.equal((await agent.pollOnce()).ok, true);
    assert.equal(campaign.state.alliance, true);
    assert.deepEqual(campaign.getDiplomaticStatus().tags.map((t) => t.text), ['盟友']);

    // 8. Manual "等外部陪玩行动" -> execute management action without touching player state
    await agent.requestTurn('manual_wait');
    assert.equal(store.state.turnId, 5);
    const mgmtIdx = store.state.view.actions.findIndex((a) => a.id === 'construct' || a.id === 'labor_shift');
    assert.ok(mgmtIdx >= 0);
    store.command = { sessionId: sid, turnId: 5, action: mgmtIdx, message: '', waitDays: 30 };
    assert.equal((await agent.pollOnce()).ok, true);
    assert.deepEqual(sim.resources, pResBefore, 'player resources untouched');
    assert.deepEqual(pHome.tiles, pTilesBefore, 'player territory untouched');

    // 9. Save/load round-trip preserves bridge sessionId, turnId, consumedTurns, persona & diplomacy
    const saved = { sim: sim.exportState(), actors: actors.exportActorsState(), companion: campaign.export() };
    const sim2 = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
    assert.equal(sim2.importState(saved.sim), true);
    const actors2 = new window.HedongActors.ActorsManager(sim2, null);
    assert.equal(actors2.importActorsState(saved.actors), true);
    const camp2 = new window.HedongCompanion.SandboxCompanionCampaign(sim2, actors2, events, ledger);
    camp2.reset(saved.companion);
    assert.equal(camp2.state.controlMode, 'bridge');
    assert.equal(camp2.state.bridge.sessionId, sid);
    assert.equal(camp2.state.bridge.turnId, 5);
    assert.deepEqual(camp2.state.bridge.consumedTurns, [1, 2, 3, 4, 5]);
    assert.equal(camp2.state.personaCard.name, '艾豆客宗');
    assert.deepEqual(camp2.getDiplomaticStatus().tags.map((t) => t.text), ['盟友']);

    // 10. Re-entering through the HUD swaps the running agent and restores the bridge panel.
    localStorage.setItem('hedong_v5_sandbox_companion_save_1', JSON.stringify({
      ...saved, events: events.exportState(), warLedger: ledger.export(),
    }));
    const priorFetch = window.fetch;
    window.fetch = transport;
    const rejoined = window.HedongHUD.createGameController('farm', 'easy', 'sandbox_companion', { controlMode: 'api' });
    try {
      assert.equal(rejoined.campaign.state.controlMode, 'api');
      assert.equal(Boolean(rejoined.companionAgent.isExternalBridge), false);
      document.getElementById('companion-panel').hidden = false;
      assert.equal(rejoined.loadSlot('1'), true);
      assert.equal(rejoined.campaign.state.controlMode, 'bridge');
      assert.equal(rejoined.campaign.state.bridge.sessionId, sid);
      assert.equal(rejoined.companionAgent.isExternalBridge, true);
      assert.equal(document.getElementById('companion-bridge-box').hidden, false);
      assert.equal(document.getElementById('companion-bridge-connection').dataset.state, 'awaiting');
      assert.equal(document.getElementById('btn-bridge-request-turn').hidden, false);
      assert.equal(document.getElementById('btn-bridge-cancel-wait').hidden, true);
      assert.equal(document.getElementById('companion-api-settings').hidden, true);
      await agent.requestTurn('manual_wait');
      const waiting = campaign.state.bridge.pendingTurn;
      const loadedTurn = { sim: sim.exportState(), actors: actors.exportActorsState(),
        companion: campaign.export(), events: events.exportState(), warLedger: ledger.export() };
      localStorage.setItem('hedong_v5_sandbox_companion_save_2', JSON.stringify(loadedTurn));
      store.command = { sessionId: sid, turnId: waiting.turnId, action: null, message: '', waitDays: 30 };
      assert.equal(rejoined.loadSlot('2'), true);
      for (let tries = 0; tries < 12 && store.receipt?.turnId !== waiting.turnId; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(store.receipt.turnId, waiting.turnId);
      assert.equal(store.receipt.code, 'applied');
      assert.equal(rejoined.campaign.state.bridge.pendingTurn, null);
    } finally {
      rejoined.destroy();
      window.fetch = priorFetch;
      localStorage.removeItem('hedong_v5_sandbox_companion_save_2');
      localStorage.removeItem('hedong_v5_sandbox_companion_save_1');
    }

    console.log('[PASS] verify_external_bridge: session/turn dedup, invalid-candidate re-choice, pause/resume, neutral chat, formal alliance, management & save/load all passed!');
  } finally {
    agent.destroy();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
