'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { execFileSync, spawn } = require('node:child_process');
const net = require('node:net');

const exe = path.join(__dirname, '河东残鼎_桌面端.exe');
assert.ok(fs.existsSync(exe), 'Desktop test requires the unpacked Windows EXE.');

async function unusedPort() {
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, 'exit');
  child.kill();
  await done;
}

async function withServer(saves, port, use) {
  const child = spawn(exe, ['--serve-only', '--port=' + port, '--saves-dir=' + saves], {
    cwd: __dirname, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      let log = '';
      let done = false;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Desktop startup timeout: ' + log)), 12000);
      child.on('error', finish);
      child.on('exit', code => finish(new Error('Desktop stopped early (' + code + '): ' + log)));
      child.stderr.on('data', data => { log += data; });
      child.stdout.on('data', data => {
        log += data;
        if (log.includes('LISTENING:' + port + ' SAVES:')) finish();
      });
    });
    return await use('http://127.0.0.1:' + port);
  } finally {
    await stop(child);
  }
}

(async () => {
  const temp = fs.realpathSync(os.tmpdir());
  const scratch = fs.mkdtempSync(path.join(temp, 'hedong-desktop-regression-'));
  try {
    const saves = path.join(scratch, 'saves');
    const bootPort = await unusedPort();
    const output = execFileSync(exe, ['--self-test', '--port=' + bootPort, '--saves-dir=' + saves], {
      cwd: __dirname, windowsHide: true, timeout: 30000, encoding: 'utf8',
    });
    assert.match(output, /\[PASS\].*Embedded Server, Assets & Disk Storage API/);
    const slot = '/api/storage/_regression_restart_slot';
    const payload = JSON.stringify({ sim: { year: 12, totalDays: 390, resources: { grain: 888 } } });
    const request = (url, options) => fetch(url, { signal: AbortSignal.timeout(5000), ...options });
    const writePort = await unusedPort();
    await withServer(saves, writePort, async base => {
      const pong = await request(base + '/api/storage/ping');
      assert.equal(pong.status, 200);
      assert.equal((await pong.json()).mode, 'desktop_disk');
      const empty = await request(base + slot + '?empty=204');
      assert.equal(empty.status, 204);
      const write = await request(base + slot, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
      assert.equal(write.status, 200);
    });

    let readPort;
    do { readPort = await unusedPort(); } while (readPort === writePort);
    await withServer(saves, readPort, async base => {
      const response = await request(base + slot);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), payload);
    });
    console.log('[PASS] Embedded self-test and byte-identical isolated disk save after restart on a different port.');
  } finally {
    if (path.dirname(scratch) === temp && path.basename(scratch).startsWith('hedong-desktop-regression-')) {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
