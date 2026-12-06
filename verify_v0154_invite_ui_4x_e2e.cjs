'use strict';
/**
 * 隔离无头浏览器端到端验收（真实 Chrome + 临时 Profile + 独立回环端口，不碰原存档与正在玩的游戏）：
 * 4× 倍速下真实触发盟友参战邀约 → 自动暂停并弹出复用事件窗 → 验证展示字段（邀请方/战因/目标/期限/接受后果）
 * → 稍后处理不视作拒绝并留在待办入口可重开 → 存读档不重弹不默认接受 → 分别验证接受（不代兵扣粮）与拒绝 → 0 报错
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, 'mvp_web');
const chromeExe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
};

function startStaticServer() {
  const srv = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (rel.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, saves: {} }));
      return;
    }
    const fp = path.join(root, rel === '/' ? 'index.html' : rel);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404);
      res.end('Not found: ' + rel);
      return;
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ server: srv, port: srv.address().port })));
}

async function openCdp(debugPort) {
  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const resp = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const list = await resp.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (_) {}
    await wait(200);
  }
  if (!wsUrl) throw new Error('Chrome CDP endpoint not ready');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
    } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
      errors.push(msg.params.entry.text || 'Log error');
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'Eval failed');
    }
    return r.result?.value;
  };
  return { ws, send, evalJs, errors };
}

async function main() {
  assert.ok(fs.existsSync(chromeExe), `Chrome not found at ${chromeExe}`);
  const { server, port } = await startStaticServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedong-v0154-e2e-'));
  const debugPort = 9300 + Math.floor(Math.random() * 400);
  const chrome = spawn(chromeExe, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${debugPort}`,
    '--window-size=1440,900',
    `http://127.0.0.1:${port}/index.html`,
  ], { stdio: 'ignore' });

  let cdp = null;
  try {
    cdp = await openCdp(debugPort);
    // 等待主界面就绪并进入新局
    for (let i = 0; i < 60; i++) {
      const ready = await cdp.evalJs(`Boolean(document.getElementById('skip-to-sandbox') && window.HedongHUD)`);
      if (ready) break;
      await wait(250);
    }
    const titleVersion = await cdp.evalJs(`document.querySelector('.title-version')?.textContent || ''`);
    assert.match(titleVersion, /v0\.1\.5\.4/, `Expected v0.1.5.4 version text, got ${titleVersion}`);

    // 启动单人局并立社
    await cdp.evalJs(`(() => {
      document.getElementById('skip-to-sandbox').click();
      return true;
    })()`);
    for (let i = 0; i < 50; i++) {
      const up = await cdp.evalJs(`Boolean(window.__chunqiuApp && window.__chunqiuApp.sim)`);
      if (up) break;
      await wait(200);
    }
    const founded = await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      const cand = app.sim.findBestFoundingCandidate();
      const ok = app.sim.foundSettlement(cand, 'player');
      // 与霍邑结为盟友，切 4× 倍速
      const huo = app.sim.getPolityCapital('state_huo');
      const wei = app.sim.getPolityCapital('state_wei');
      app.sim.adjustSettlementRelScore(huo.id, 65);
      app.sim.formPolityAlliance('player', 'state_huo');
      document.querySelector('.spd-btn[data-speed="4"]')?.click();
      return { ok, speed: app.sim.speed, huoId: huo.id, weiId: wei.id };
    })()`);
    assert.ok(founded.ok, 'Player must found settlement');
    assert.equal(founded.speed, 4, 'Game must be running at 4x speed');

    // 在 4× 倍速下真实触发盟友（霍邑）遭他国（魏国）真实出兵宣战求援
    await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      const huo = app.sim.getPolityCapital('state_huo');
      const wei = app.sim.getPolityCapital('state_wei');
      app.sim.ensureSettlementStock(wei).grain = 5000;
      app.ledger.declareExpansionWar({
        attacker: 'state_wei',
        originId: wei.id,
        objectiveIds: [huo.id],
        summonAllies: true,
        dispatch: (w, orig) => app.actors.dispatchHistoricalArmy(w, orig, { maxMen: 80, minMen: 20 }),
      });
      return true;
    })()`);

    // 等待 4× 主循环自动推进并弹出盟友邀约事件弹窗（若恰逢开局编年事件先行弹出则先结清）
    let modalState = null;
    for (let i = 0; i < 60; i++) {
      modalState = await cdp.evalJs(`(() => {
        const app = window.__chunqiuApp;
        const m = document.getElementById('dynamic-event-modal');
        const visible = Boolean(m && !m.hidden);
        if (visible && !app.eventEngine.pendingEvent?.isWarInvitation) {
          document.querySelector('#dyn-ev-choices [data-dyn-choice="0"]')?.click();
          document.querySelector('.spd-btn[data-speed="4"]')?.click();
          return { visible: false, skippedOpeningEvent: true };
        }
        return {
          visible,
          isWarInvitation: Boolean(app.eventEngine.pendingEvent?.isWarInvitation),
          speed: app.sim.speed,
          day: app.sim.totalDays,
          invCount: (app.sim.playerWarInvitations || []).length,
          inv0: (app.sim.playerWarInvitations || [])[0] ? { id: app.sim.playerWarInvitations[0].id, status: app.sim.playerWarInvitations[0].status, shown: app.sim.playerWarInvitations[0].popupShown } : null,
          pendingFlood: Boolean(app.sim.pendingFloodWarning),
          pendingEvId: app.eventEngine.pendingEvent?.event?.id || null,
          title: document.getElementById('dyn-ev-title')?.textContent || '',
          desc: document.getElementById('dyn-ev-desc')?.textContent || '',
          choices: [...document.querySelectorAll('#dyn-ev-choices .choice-btn b')].map((b) => b.textContent),
          deferBtnVisible: !document.getElementById('dyn-ev-defer-btn')?.hidden,
        };
      })()`);
      if (modalState.visible && modalState.isWarInvitation) break;
      await wait(150);
    }
    assert.ok(modalState?.visible && modalState?.isWarInvitation, 'Ally invitation modal MUST appear automatically at 4x speed: ' + JSON.stringify(modalState));
    assert.equal(modalState.speed, 0, '4x speed MUST pause when ally invitation modal appears');
    assert.match(modalState.desc, /霍邑/, 'Modal must show inviter name');
    assert.match(modalState.desc, /回复期限/, 'Modal must show reply deadline');
    assert.match(modalState.desc, /绝不自动征兵|自主/, 'Modal must show Q3 accept consequence');
    assert.ok(modalState.choices.some((c) => /接受/.test(c)), 'Modal must have Accept button');
    assert.ok(modalState.choices.some((c) => /拒绝/.test(c)), 'Modal must have Refuse button');
    assert.ok(modalState.deferBtnVisible, 'Modal must expose Defer button');

    // 1) 点「稍后处理」：不视为拒绝，左上待办入口可见且可重开
    const afterDefer = await cdp.evalJs(`(() => {
      document.getElementById('dyn-ev-defer-btn').click();
      const app = window.__chunqiuApp;
      const inv = app.sim.playerWarInvitations[0];
      return {
        modalHidden: document.getElementById('dynamic-event-modal').hidden,
        todoVisible: !document.getElementById('war-invite-todo-dock').hidden,
        status: inv.status,
        deferred: inv.deferred,
        inviteId: inv.id,
      };
    })()`);
    assert.equal(afterDefer.modalHidden, true, 'Defer must close modal');
    assert.equal(afterDefer.todoVisible, true, 'Pending todo dock must remain visible');
    assert.equal(afterDefer.status, 'pending', 'Defer must NOT refuse invitation');
    assert.equal(afterDefer.deferred, true);

    // 2) 存档并读档：验证不重复弹窗、不默认接受，且可从待办重新打开
    const afterReload = await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      // 用隔离临时浏览器 localStorage 存档（不碰真实用户存档）
      document.getElementById('btn-settings')?.click();
      document.querySelector('[data-save-key="1"]')?.click();
      document.querySelector('[data-load-key="1"]')?.click();
      app.eventEngine.stepDay();
      const inv = app.sim.playerWarInvitations.find((x) => x.id === ${JSON.stringify(afterDefer.inviteId)});
      return {
        modalHidden: document.getElementById('dynamic-event-modal').hidden,
        todoVisible: !document.getElementById('war-invite-todo-dock').hidden,
        status: inv?.status,
        deferred: inv?.deferred,
      };
    })()`);
    assert.equal(afterReload.modalHidden, true, 'Reload must NOT re-pop deferred invitation');
    assert.equal(afterReload.todoVisible, true, 'Todo dock must stay available after reload');
    assert.equal(afterReload.status, 'pending', 'Reload must NOT default to accept');

    // 从待办入口重开并点击「接受邀约」：验证不代派兵、不扣资源
    const afterAccept = await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      const g0 = app.sim.resources.grain;
      const w0 = app.sim.resources.wealth;
      const a0 = app.actors.actors.filter((a) => a.faction === 'player' && a.role === 'player_army').length;
      document.getElementById('btn-war-invite-todo').click();
      const reopened = !document.getElementById('dynamic-event-modal').hidden;
      document.querySelector('#dyn-ev-choices [data-dyn-choice="0"]').click();
      const inv = app.sim.playerWarInvitations.find((x) => x.id === ${JSON.stringify(afterDefer.inviteId)});
      return {
        reopened,
        status: inv?.status,
        grainSame: app.sim.resources.grain === g0,
        wealthSame: app.sim.resources.wealth === w0,
        armiesSame: app.actors.actors.filter((a) => a.faction === 'player' && a.role === 'player_army').length === a0,
        todoHidden: document.getElementById('war-invite-todo-dock').hidden,
      };
    })()`);
    assert.equal(afterAccept.reopened, true, 'Todo button must reopen invitation modal');
    assert.equal(afterAccept.status, 'accepted', 'Clicking Accept must accept invitation');
    assert.equal(afterAccept.grainSame, true, 'Accept must NOT deduct grain');
    assert.equal(afterAccept.wealthSame, true, 'Accept must NOT deduct wealth');
    assert.equal(afterAccept.armiesSame, true, 'Accept must NOT auto-dispatch armies');
    assert.equal(afterAccept.todoHidden, true, 'Todo dock hides when no pending invites remain');

    // 3) 再触发一条联军邀约并点击「婉言拒绝」
    const afterRefuse = await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      const huo = app.sim.getPolityCapital('state_huo');
      const inv = app.sim.queuePlayerWarInvitation({
        kind: 'nomad_punitive_local',
        dedupKey: 'e2e_refuse_case',
        inviterPolity: 'state_huo',
        inviterSeatId: huo.id,
        inviterName: huo.name,
        title: '霍邑邀约局部讨伐北原大帐',
        reason: '北原大帐270日内两度实掠霍邑防区。',
        rallyName: huo.name,
        targetName: '北原大帐',
        replyDays: 12,
      });
      app.eventEngine.openPlayerWarInvitation(inv.id);
      // 触发渲染
      document.getElementById('btn-war-invite-todo')?.click();
      document.querySelector('#dyn-ev-choices [data-dyn-choice="1"]')?.click();
      return { status: inv.status, todoHidden: document.getElementById('war-invite-todo-dock').hidden };
    })()`);
    assert.equal(afterRefuse.status, 'refused', 'Clicking Refuse must refuse invitation');
    assert.equal(afterRefuse.todoHidden, true);

    assert.equal(cdp.errors.length, 0, `Browser console/runtime errors: ${cdp.errors.join('; ')}`);
    console.log('[PASS] Isolated 4x-speed Chrome E2E: ally invite modal / pause / defer / todo reopen / save-load no-repop / accept(Q3) / refuse / 0 errors');
  } finally {
    try { cdp?.ws?.close(); } catch (_) {}
    try { chrome.kill(); } catch (_) {}
    try { server.close(); } catch (_) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error('[FAIL] verify_v0154_invite_ui_4x_e2e:', err);
  process.exit(1);
});
