'use strict';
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
    if (rel === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (rel.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, saves: {} }));
      return;
    }
    const fp = path.join(root, rel === '/' ? 'index.html' : rel);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hedong-govern-e2e-'));
  const debugPort = 9450 + Math.floor(Math.random() * 350);
  const chrome = spawn(chromeExe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${debugPort}`, '--window-size=1440,900',
    `http://127.0.0.1:${port}/index.html`,
  ], { stdio: 'ignore' });

  let cdp = null;
  try {
    cdp = await openCdp(debugPort);
    for (let i = 0; i < 60; i++) {
      if (await cdp.evalJs(`Boolean(document.getElementById('skip-to-sandbox') && window.HedongHUD)`)) break;
      await wait(200);
    }

    // 1. 普通沙盘立邑
    await cdp.evalJs(`document.getElementById('skip-to-sandbox').click()`);
    for (let i = 0; i < 50; i++) {
      if (await cdp.evalJs(`Boolean(window.__chunqiuApp && window.__chunqiuApp.sim)`)) break;
      await wait(150);
    }
    const afterFound = await cdp.evalJs(`(() => {
      document.getElementById('btn-auto-found')?.click();
      document.getElementById('btn-map-confirm-found')?.click();
      document.getElementById('tab-btn-govern')?.click();
      document.getElementById('subtab-govern-build')?.click();
      const btn = document.getElementById('btn-upgrade-main');
      const title = document.getElementById('upgrade-main-title');
      const badge = document.getElementById('upgrade-main-badge');
      const desc = document.getElementById('upgrade-main-desc');
      return {
        phase: window.__chunqiuApp.sim.phase,
        tier: window.__chunqiuApp.sim.settlementById.get(window.__chunqiuApp.sim.playerSettlementId)?.tier,
        hasAll: Boolean(btn && title && badge && desc && btn.contains(title) && btn.contains(badge) && btn.contains(desc)),
        titleText: title?.textContent.trim(),
        badgeText: badge?.textContent.trim(),
        descText: desc?.textContent.trim(),
      };
    })()`);
    assert.equal(afterFound.phase, 'playing', 'Should enter playing phase after founding');
    assert.equal(afterFound.tier, 1);
    assert.equal(afterFound.hasAll, true, 'Upgrade button must retain title, badge, and desc child DOM');
    assert.equal(afterFound.titleText, '营建升阶主邑');
    assert.match(afterFound.badgeText, /T2/);

    // 2. T1 -> T2 升阶刷新保留子元素
    const afterUpgrade = await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      const ps = app.sim.settlementById.get(app.sim.playerSettlementId);
      const spec = app.sim.getNextUpgradeSpec(ps);
      app.sim.households.core += spec.upgradeReq.minHh;
      app.sim.resources.wealth += spec.upgradeReq.wealth + 500;
      app.sim.resources.grain += spec.upgradeReq.grain + 500;
      app.sim.resources.wood += spec.upgradeReq.wood + 500;
      app.sim.reconcileHouseholdsAndLabor();
      window.__HEDONG_GAME__?.refreshAll?.();
      const btn = document.getElementById('btn-upgrade-main');
      const disabledBefore = btn.disabled;
      btn.click();
      const title = document.getElementById('upgrade-main-title');
      const badge = document.getElementById('upgrade-main-badge');
      const desc = document.getElementById('upgrade-main-desc');
      return {
        disabledBefore,
        tierAfter: ps.tier,
        hasAll: Boolean(btn && title && badge && desc && btn.contains(title) && btn.contains(badge) && btn.contains(desc)),
        titleText: title?.textContent.trim(),
        badgeText: badge?.textContent.trim(),
        descText: desc?.textContent.trim(),
      };
    })()`);
    assert.equal(afterUpgrade.disabledBefore, false, 'Upgrade button should be enabled when requirements met');
    assert.equal(afterUpgrade.tierAfter, 2, 'T1 must upgrade to T2 via button click');
    assert.equal(afterUpgrade.hasAll, true, 'After T1->T2 upgrade, child DOM must stay intact');
    assert.equal(afterUpgrade.titleText, '营建升阶主邑');
    assert.match(afterUpgrade.badgeText, /T3/);

    // 3. T4 未请封 -> 显示「遣使请封」但仍保留徽标与说明 -> 点击请封后切回「营建升阶主邑」
    const t4Enfeoff = await cdp.evalJs(`(() => {
      const app = window.__chunqiuApp;
      const ps = app.sim.settlementById.get(app.sim.playerSettlementId);
      ps.tier = 4;
      app.sim.zhouFavor = 85;
      window.__HEDONG_GAME__?.refreshAll?.();
      const btn = document.getElementById('btn-upgrade-main');
      const title = document.getElementById('upgrade-main-title');
      const badge = document.getElementById('upgrade-main-badge');
      const desc = document.getElementById('upgrade-main-desc');
      const before = {
        hasAll: Boolean(btn && title && badge && desc && btn.contains(title) && btn.contains(badge) && btn.contains(desc)),
        disabled: btn.disabled,
        titleText: title?.textContent.trim(),
        badgeText: badge?.textContent.trim(),
        descText: desc?.textContent.trim(),
      };
      btn.click();
      const after = {
        enfeoffed: app.sim.hasZhouEnfeoffment(ps),
        hasAll: Boolean(btn && title && badge && desc && btn.contains(title) && btn.contains(badge) && btn.contains(desc)),
        titleText: title?.textContent.trim(),
        badgeText: badge?.textContent.trim(),
        descText: desc?.textContent.trim(),
      };
      return { before, after };
    })()`);
    assert.equal(t4Enfeoff.before.hasAll, true, 'T4 pre-enfeoffment must preserve badge & desc');
    assert.equal(t4Enfeoff.before.disabled, false);
    assert.equal(t4Enfeoff.before.titleText, '遣使请封');
    assert.equal(t4Enfeoff.before.badgeText, '晋 T5 须先册封');
    assert.equal(t4Enfeoff.after.enfeoffed, true, 'Clicking should grant Zhou enfeoffment');
    assert.equal(t4Enfeoff.after.hasAll, true, 'Post-enfeoffment must preserve badge & desc');
    assert.equal(t4Enfeoff.after.titleText, '营建升阶主邑');
    assert.match(t4Enfeoff.after.badgeText, /T5/);

    assert.deepEqual(cdp.errors, [], `Expected 0 browser errors, got ${JSON.stringify(cdp.errors)}`);
    console.log('[PASS] verify_dev5_govern_panel_e2e: founding, T1->T2 upgrade, T4 enfeoffment & child DOM preserved with 0 errors');
  } finally {
    try { cdp?.ws?.close(); } catch {}
    try { chrome.kill(); } catch {}
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => { console.error('[FAIL] verify_dev5_govern_panel_e2e:', err); process.exit(1); });
