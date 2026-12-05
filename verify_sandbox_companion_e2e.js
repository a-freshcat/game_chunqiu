/**
 * verify_sandbox_companion_e2e.js
 * 端到端浏览器验收（真实无头 Chrome + 本机回环 HTTP 模拟模型接口）：
 * 主菜单点「AI 陪玩」→ 配置 API/人设 → AI 生成角色卡 → 玩家编辑并锁定 → 选址入局（无临晋预置）
 * → 玩家先立社 → AI 自主选址建邑 → 接触后中立聊天（口头同意不改盟约）→ 正式提出并接受结盟（切「盟友」）
 * → 转为曲沃附庸（双标签显示）→ 存读档一致且不导出 API 密钥 → 0 控制台报错
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, 'mvp_web');
const chromeExe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SECRET_KEY = 'sk-e2e-never-persist-secret-424242';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.mp4': 'video/mp4',
};

function startStaticServer() {
  const srv = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    const fp = path.join(root, rel === '/' ? 'index.html' : rel);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ server: srv, port: srv.address().port })));
}

function startMockLlmServer() {
  const log = [];
  const srv = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && (req.url || '').includes('/models')) {
      assert.equal(req.headers.authorization, 'Bearer ' + SECRET_KEY, 'models GET carries Authorization header');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'e2e-mock-model' }, { id: 'e2e-backup-model' }] }));
      return;
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      assert.equal(req.headers.authorization, 'Bearer ' + SECRET_KEY, 'Authorization header carries API key');
      assert.equal(body.includes(SECRET_KEY), false, 'API key never appears in prompt body');
      const parsed = JSON.parse(body);
      const sys = parsed.messages?.[0]?.content || '';
      const user = JSON.parse(parsed.messages?.[1]?.content || '{}');
      log.push({ sys, user });

      let reply;
      if (user.playerPrompt) {
        reply = {
          name: '绛水客宗',
          traits: '谨严重诺、务实耕战',
          speechStyle: '简古平和',
          priorities: '先固农桑基建，后图结盟',
          taboos: '不违盟约',
          summary: '务实自守的河东客宗。',
        };
      } else if (user.phase === 'ai_founding') {
        reply = { action: 0, message: '', intent: '择近水之地立邑。', name: '绛水新邑', waitDays: 30 };
      } else if (user.allianceProposal?.status === 'pending' && user.allianceProposal?.proposer === 'player') {
        const accIdx = (user.actions || []).findIndex((a) => a.id === 'accept_alliance');
        reply = { action: accIdx >= 0 ? accIdx : null, message: '盟约既定，愿与宗社守望相助。', waitDays: 30 };
      } else if ((user.messages || []).at(-1)?.side === 'player') {
        // 中立聊天中口头说「愿与你结盟」，但 action 为 null，绝不能直接改写盟约状态
        reply = { action: null, message: '多谢来书，我口头上愿与你结盟，待正式递交盟议再定。', waitDays: 30 };
      } else {
        const buildIdx = (user.actions || []).findIndex((a) => a.id === 'construct' || a.id === 'labor_shift');
        reply = { action: buildIdx >= 0 ? buildIdx : null, message: '', intent: '稳步经营。', waitDays: 30 };
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ server: srv, port: srv.address().port, log })));
}

(async () => {
  if (!fs.existsSync(chromeExe)) {
    throw new Error('Chrome executable not found at ' + chromeExe);
  }
  const web = await startStaticServer();
  const llm = await startMockLlmServer();
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'hedong-e2e-'));
  const dbgPort = 9300 + Math.floor(Math.random() * 400);
  const chrome = spawn(chromeExe, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--window-size=1440,900',
    `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${path.join(scratch, 'profile')}`,
    `http://127.0.0.1:${web.port}/index.html`,
  ], { windowsHide: true, stdio: 'ignore' });

  let socket;
  const cleanup = () => {
    try { socket?.close(); } catch {}
    try { chrome?.kill(); } catch {}
    try { web.server.close(); } catch {}
    try { llm.server.close(); } catch {}
  };

  try {
    let wsUrl;
    for (let i = 0; i < 60; i++) {
      try {
        const resp = await fetch(`http://127.0.0.1:${dbgPort}/json/version`);
        if (resp.ok) { wsUrl = (await resp.json()).webSocketDebuggerUrl; break; }
      } catch {}
      await wait(150);
    }
    assert.ok(wsUrl, 'Chrome CDP ready');

    let seq = 0;
    let sessionId;
    const pending = new Map();
    const errors = [];
    socket = new WebSocket(wsUrl);
    await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej; });
    socket.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        errors.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || 'Runtime exception');
      }
    };
    const send = (method, params = {}, tab = true) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(tab ? { sessionId } : {}) }));
    });
    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result?.value;
    };

    const { targetInfos } = await send('Target.getTargets', {}, false);
    const pageTarget = targetInfos.find((t) => t.type === 'page');
    sessionId = (await send('Target.attachToTarget', { targetId: pageTarget.targetId, flatten: true }, false)).sessionId;
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // 1. Wait for main menu & verify split entries
    for (let i = 0; i < 80; i++) {
      const ok = await evaluate(`Boolean(window.HedongTitleMenu && document.getElementById('enter-sandbox-companion'))`);
      if (ok) break;
      await wait(150);
    }
    const menuState = await evaluate(`(() => ({
      titleHidden: document.getElementById('title-shell')?.hidden,
      sandboxBtn: document.getElementById('enter-sandbox-companion')?.textContent?.trim(),
      linjinBtn: document.getElementById('enter-companion')?.textContent?.trim(),
      testBtn: document.getElementById('enter-ai-test')?.textContent?.trim(),
    }))()`);
    assert.equal(menuState.titleHidden, false);
    assert.equal(menuState.sandboxBtn, 'AI 陪玩');
    assert.match(menuState.linjinBtn, /临晋之盟/);
    assert.match(menuState.testBtn, /AI 测试/);

    // 2. Click 「AI 陪玩」 from main menu -> verify API, persona, route & difficulty visible before start
    await evaluate(`document.getElementById('enter-sandbox-companion').click()`);
    await wait(200);
    const setupCheck = await evaluate(`(() => ({
      setupHidden: document.getElementById('setup-panel')?.hidden,
      aiBoxHidden: document.getElementById('setup-ai-config-section')?.hidden,
      hasRoute: Boolean(document.querySelector('.route-card[data-route="farm"]')),
      hasApi: Boolean(document.getElementById('setup-ai-endpoint') && document.getElementById('setup-ai-key')),
      hasPersona: Boolean(document.getElementById('setup-ai-persona-prompt')),
    }))()`);
    assert.deepEqual(setupCheck, { setupHidden: false, aiBoxHidden: false, hasRoute: true, hasApi: true, hasPersona: true });

    // 3. Configure loopback base URL (/v1) + test connection / fetch models + generate persona card + edit & lock
    await evaluate(`(() => {
      document.getElementById('setup-ai-endpoint').value = 'http://127.0.0.1:${llm.port}/v1';
      document.getElementById('setup-ai-model').value = '';
      document.getElementById('setup-ai-key').value = '${SECRET_KEY}';
      document.getElementById('btn-setup-fetch-models').click();
    })()`);
    for (let i = 0; i < 40; i++) {
      const ok = await evaluate(`!document.getElementById('setup-ai-model-select-row')?.hidden && document.getElementById('setup-ai-model').value === 'e2e-mock-model'`);
      if (ok) break;
      await wait(120);
    }
    const fetchedModels = await evaluate(`({
      selected: document.getElementById('setup-ai-model').value,
      options: [...document.querySelectorAll('#setup-ai-model-select option')].map((o) => o.value),
      status: document.getElementById('setup-ai-api-status')?.textContent?.trim(),
    })`);
    assert.equal(fetchedModels.selected, 'e2e-mock-model');
    assert.deepEqual(fetchedModels.options, ['e2e-mock-model', 'e2e-backup-model']);
    assert.match(fetchedModels.status, /连接成功/);

    await evaluate(`(() => {
      document.getElementById('setup-ai-persona-prompt').value = '重农守信的河东客宗，稳扎稳打。';
      document.getElementById('btn-setup-generate-persona').click();
    })()`);
    for (let i = 0; i < 40; i++) {
      const shown = await evaluate(`!document.getElementById('setup-persona-card-editor')?.hidden`);
      if (shown) break;
      await wait(120);
    }
    const genName = await evaluate(`document.getElementById('setup-card-name').value`);
    assert.equal(genName, '绛水客宗');
    await evaluate(`(() => {
      document.getElementById('setup-card-name').value = '绛水守信宗';
      document.getElementById('btn-setup-confirm-persona').click();
      document.getElementById('enter-world').click();
    })()`);
    await wait(400);

    // 4. Verify new sandbox companion game has NO Linjin fixture & starts in founding phase
    const startCheck = await evaluate(`(() => {
      const app = window.__chunqiuApp;
      const fenmid = app.sim.settlementById.get('slot_w_fenmid');
      return {
        mode: app.mode,
        phase: app.sim.phase,
        playerSettlementId: app.sim.playerSettlementId,
        aiSettlementId: app.sim.companionSeat?.settlementId,
        hasLinjinUnits: app.actors.actors.some((u) => ['alliance_scout', 'alliance_army', 'alliance_player'].includes(u.id)),
        fenmidIsCompanion: Boolean(fenmid && !fenmid.is_reserved_slot && fenmid.owner === 'companion'),
        personaName: app.campaign?.state?.personaCard?.name,
      };
    })()`);
    assert.deepEqual(startCheck, {
      mode: 'sandbox_companion',
      phase: 'founding',
      playerSettlementId: null,
      aiSettlementId: null,
      hasLinjinUnits: false,
      fenmidIsCompanion: false,
      personaName: '绛水守信宗',
    });

    // 5. Player founds first -> AI automatically chooses & founds via loopback HTTP
    await evaluate(`(() => {
      document.getElementById('btn-auto-found').click();
    })()`);
    await wait(150);
    await evaluate(`document.getElementById('btn-map-confirm-found').click()`);
    for (let i = 0; i < 50; i++) {
      const settled = await evaluate(`Boolean(window.__chunqiuApp.sim.companionSeat?.settlementId)`);
      if (settled) break;
      await wait(120);
    }
    const postFound = await evaluate(`(() => {
      const app = window.__chunqiuApp;
      const ai = app.campaign.getAiSettlement();
      return {
        pId: app.sim.playerSettlementId,
        aiId: ai?.id,
        aiName: ai?.name,
        aiOwner: ai?.owner,
      };
    })()`);
    assert.ok(postFound.pId && postFound.aiId && postFound.pId !== postFound.aiId);
    assert.equal(postFound.aiOwner, 'companion');
    assert.equal(postFound.aiName, '绛水新邑');

    // 6. Open companion panel, establish contact, verify neutral chat & verbal!=alliance
    await evaluate(`(() => {
      const app = window.__chunqiuApp;
      const ai = app.campaign.getAiSettlement();
      app.sim.revealAroundProvs([ai.anchor_id], 1);
      app.campaign.updateSight(true);
      document.getElementById('btn-companion').click();
    })()`);
    await wait(200);
    const neutralPanel = await evaluate(`(() => ({
      title: document.getElementById('companion-title')?.textContent?.trim(),
      badges: [...document.querySelectorAll('#companion-relation-badges .rel-badge')].map((n) => n.textContent.trim()),
      chatHidden: document.getElementById('companion-chat')?.hidden,
      personaVisible: !document.getElementById('companion-persona-summary')?.hidden,
    }))()`);
    assert.equal(neutralPanel.title, '绛水守信宗');
    assert.deepEqual(neutralPanel.badges, ['中立']);
    assert.equal(neutralPanel.chatHidden, false, 'chat unlocked while neutral after contact');
    assert.equal(neutralPanel.personaVisible, true);

    // Send neutral chat -> AI verbally says "愿与你结盟" -> badge MUST remain 中立
    await evaluate(`(() => {
      document.getElementById('companion-message').value = '贵邑初立，可愿互通有无？';
      document.getElementById('companion-chat-form').requestSubmit();
    })()`);
    for (let i = 0; i < 40; i++) {
      const replied = await evaluate(`window.__chunqiuApp.campaign.state.messages.some((m) => m.side === 'companion' && m.text.includes('愿与你结盟'))`);
      if (replied) break;
      await wait(120);
    }
    await wait(150);
    const afterVerbal = await evaluate(`(() => ({
      badges: [...document.querySelectorAll('#companion-relation-badges .rel-badge')].map((n) => n.textContent.trim()),
      alliance: window.__chunqiuApp.campaign.state.alliance,
      msgs: window.__chunqiuApp.campaign.state.messages.map((m) => m.text),
    }))()`);
    assert.deepEqual(afterVerbal.badges, ['中立']);
    assert.equal(afterVerbal.alliance, false);
    assert.ok(afterVerbal.msgs.some((t) => t.includes('愿与你结盟')), JSON.stringify({ afterVerbal, status: await evaluate('window.__chunqiuApp.companionAgent.status') }));

    // 7. Click formal 「提出结盟」 -> AI formally accepts -> badge changes to 盟友
    await evaluate(`document.querySelector('#companion-commands button[data-command="propose_alliance"]').click()`);
    for (let i = 0; i < 40; i++) {
      const allied = await evaluate(`window.__chunqiuApp.campaign.state.alliance === true`);
      if (allied) break;
      await wait(120);
    }
    await wait(150);
    const afterAlliance = await evaluate(`[...document.querySelectorAll('#companion-relation-badges .rel-badge')].map((n) => n.textContent.trim())`);
    assert.deepEqual(afterAlliance, ['盟友']);

    // 8. Become vassal of 曲沃 -> panel shows TWO separate badges: ['中立', '曲沃势力的附庸']
    await evaluate(`(() => {
      const app = window.__chunqiuApp;
      const ai = app.campaign.getAiSettlement();
      ai.suzerainId = 'quwo';
      ai.protectorId = 'town_quwo';
      app.campaign.step();
      window.__HEDONG_GAME__.refreshAll();
    })()`);
    await wait(150);
    const vassalBadges = await evaluate(`[...document.querySelectorAll('#companion-relation-badges .rel-badge')].map((n) => n.textContent.trim())`);
    assert.deepEqual(vassalBadges, ['中立', '曲沃势力的附庸']);

    // 9. Save & Load -> verify zero API key in save/localStorage and full persistence
    const saveResult = await evaluate(`(() => {
      window.__HEDONG_GAME__.saveSlot('1');
      const rawSave = localStorage.getItem('hedong_v5_sandbox_companion_save_1') || '';
      const rawApiMeta = localStorage.getItem('hedong_companion_api_v1') || '';
      const okLoad = window.__HEDONG_GAME__.loadSlot('1');
      const badges = [...document.querySelectorAll('#companion-relation-badges .rel-badge')].map((n) => n.textContent.trim());
      return {
        okLoad,
        saveHasSecret: rawSave.includes('${SECRET_KEY}'),
        metaHasSecret: rawApiMeta.includes('${SECRET_KEY}'),
        badges,
        aiName: window.__chunqiuApp.campaign.getAiSettlement()?.name,
        personaName: window.__chunqiuApp.campaign.state.personaCard?.name,
      };
    })()`);
    assert.equal(saveResult.okLoad, true);
    assert.equal(saveResult.saveHasSecret, false, 'save JSON contains ZERO API key');
    assert.equal(saveResult.metaHasSecret, false, 'localStorage API meta contains ZERO API key');
    assert.deepEqual(saveResult.badges, ['中立', '曲沃势力的附庸']);
    assert.equal(saveResult.aiName, '绛水新邑');
    assert.equal(saveResult.personaName, '绛水守信宗');

    assert.deepEqual(errors, [], `zero runtime console errors (got ${JSON.stringify(errors)})`);
    console.log(`[PASS] verify_sandbox_companion_e2e: full main-menu E2E passed with ${llm.log.length} loopback LLM calls and 0 browser errors`);
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
