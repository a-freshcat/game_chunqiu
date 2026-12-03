'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.resolve(process.argv[2] || __dirname);
const exe = process.env.HEDONG_CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((candidate) => fs.existsSync(candidate));
assert.ok(exe && fs.existsSync(exe), 'Set HEDONG_CHROME_PATH to a supported Chrome or Edge executable.');
assert.equal(typeof WebSocket, 'function', 'The browser check requires a Node.js version with WebSocket.');
const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'hedong-space-'));
let server, chrome, socket;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const budget = setTimeout(() => {
  console.error('Space key CDP test timed out.');
  reportBrowserLogs();
  cleanup();
  process.exit(124);
}, 60000);

function reportBrowserLogs() {
  for (const name of ['chrome.stdout.log', 'chrome.stderr.log']) {
    const file = path.join(scratch, name);
    if (fs.existsSync(file)) console.error(fs.readFileSync(file, 'utf8'));
  }
}

function cleanup() {
  clearTimeout(budget);
  try { socket?.close(); } catch {}
  try { chrome?.kill(); } catch {}
  try { server?.kill(); } catch {}
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
}

async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Timed out waiting for condition');
    await wait(120);
  }
}

let seq = 0;
let sessionId;
const pending = new Map();
function send(method, params = {}, tab = true) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(tab ? { sessionId } : {}) }));
  });
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
}

async function pressKey({ key, code, windowsVirtualKeyCode, text = '' }) {
  await send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode,
    nativeVirtualKeyCode: windowsVirtualKeyCode,
    ...(text ? { text, unmodifiedText: text } : {}),
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode,
    nativeVirtualKeyCode: windowsVirtualKeyCode,
  });
  await wait(80);
}

(async () => {
  const webPort = 48910 + (process.pid % 700);
  server = spawn(path.join(root, '河东残鼎_桌面端.exe'),
    ['--serve-only', '--port=' + webPort, '--saves-dir=' + path.join(scratch, 'saves')],
    { cwd: root, windowsHide: true, stdio: 'ignore' });
  const base = 'http://127.0.0.1:' + webPort;
  await until(async () => {
    try { return (await fetch(base + '/api/storage/ping')).ok; } catch { return false; }
  });

  const profile = path.join(scratch, 'chrome-profile');
  const stdout = fs.openSync(path.join(scratch, 'chrome.stdout.log'), 'w');
  const stderr = fs.openSync(path.join(scratch, 'chrome.stderr.log'), 'w');
  try {
    chrome = spawn(exe, [
      '--headless=new', '--disable-background-networking', '--disable-extensions',
      '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
      '--user-data-dir=' + profile, '--window-size=1440,900', 'about:blank',
    ], { cwd: root, windowsHide: true, stdio: ['ignore', stdout, stderr] });
  } finally {
    fs.closeSync(stdout);
    fs.closeSync(stderr);
  }

  const portFile = path.join(profile, 'DevToolsActivePort');
  const endpoint = await until(() => {
    try {
      const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
      return wsPath && 'ws://127.0.0.1:' + port + wsPath;
    } catch { return false; }
  });

  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, false);
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }, false));
  for (const ch of ['Runtime', 'Page']) await send(ch + '.enable');
  await send('Page.navigate', { url: base + '/index.html?client=desktop' });
  await until(() => evaluate("Boolean(window.HedongHUD && document.readyState === 'complete')"));

  await evaluate("document.getElementById('skip-to-sandbox').click()");
  await until(() => evaluate("Boolean(window.__HEDONG_GAME__?.sim)"), 15000);
  await evaluate("document.getElementById('btn-auto-found').click(); document.getElementById('btn-confirm-found').click()");
  await until(() => evaluate("window.__HEDONG_GAME__.sim.phase === 'playing'"));
  await evaluate("(() => { const g = window.__HEDONG_GAME__; g.tutorial?.skip?.(); g.sim.setSpeed(0); window.__fsClicks = { top: 0, set: 0 }; document.getElementById('btn-fullscreen').addEventListener('click', () => window.__fsClicks.top++); document.getElementById('set-fullscreen-btn').addEventListener('click', () => window.__fsClicks.set++); })()");

  // 1. 速度为 0，按空格 -> 继续 (speed > 0)
  await pressKey({ key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  const s1 = await evaluate('window.__HEDONG_GAME__.sim.speed');
  assert.ok(s1 > 0, `1. 空格应恢复播放，当前 speed=${s1}`);

  // 2. 再按一次空格 -> 暂停 (speed === 0)
  await pressKey({ key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  const s2 = await evaluate('window.__HEDONG_GAME__.sim.speed');
  assert.equal(s2, 0, `2. 再次按空格应暂停，当前 speed=${s2}`);

  // 3. 焦点停在 #btn-fullscreen 上按空格 -> 暂停状态切换，且未触发全屏按钮 click
  await evaluate("document.getElementById('btn-fullscreen').focus()");
  await pressKey({ key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  const r3 = await evaluate('({ speed: window.__HEDONG_GAME__.sim.speed, clicks: window.__fsClicks.top })');
  assert.ok(r3.speed > 0, `3. 焦点在顶栏全屏按钮时空格仍应切换暂停，当前 speed=${r3.speed}`);
  assert.equal(r3.clicks, 0, `3. 空格不得触发顶栏全屏按钮 click，当前 clicks=${r3.clicks}`);

  // 4. 焦点停在 #set-fullscreen-btn 上按空格 -> 暂停状态切换，且未触发设置全屏按钮 click
  await evaluate("document.getElementById('set-fullscreen-btn').focus()");
  await pressKey({ key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  const r4 = await evaluate('({ speed: window.__HEDONG_GAME__.sim.speed, clicks: window.__fsClicks.set })');
  assert.equal(r4.speed, 0, `4. 焦点在设置全屏按钮时空格仍应暂停，当前 speed=${r4.speed}`);
  assert.equal(r4.clicks, 0, `4. 空格不得触发设置全屏按钮 click，当前 clicks=${r4.clicks}`);

  // 5. 按 '2' -> 切到 2 倍速
  await pressKey({ key: '2', code: 'Digit2', windowsVirtualKeyCode: 50, text: '2' });
  const s5 = await evaluate('window.__HEDONG_GAME__.sim.speed');
  assert.equal(s5, 2, `5. 按 2 应切至 2 倍速，当前 speed=${s5}`);

  // 6. 打开 confirm-leave-dialog 后按空格应被拦截，关闭后恢复正常
  await evaluate("document.getElementById('confirm-leave-dialog').showModal()");
  await pressKey({ key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  const s6Open = await evaluate('window.__HEDONG_GAME__.sim.speed');
  assert.equal(s6Open, 2, `6. 确认退出弹窗打开时空格应被拦截，当前 speed=${s6Open}`);
  await evaluate("document.getElementById('confirm-leave-dialog').close()");
  await pressKey({ key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
  const s6Closed = await evaluate('window.__HEDONG_GAME__.sim.speed');
  assert.equal(s6Closed, 0, `6. 关闭弹窗后空格应恢复暂停，当前 speed=${s6Closed}`);

  console.log('ALL 6 REAL-BROWSER SPACE KEY & FULLSCREEN CHECKS PASSED!', { s1, s2, r3, r4, s5, s6Open, s6Closed });
  cleanup();
  process.exit(0);
})().catch((err) => {
  console.error(err);
  reportBrowserLogs();
  cleanup();
  process.exit(1);
});
