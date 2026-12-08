'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

function parseArgs(argv) {
  const opts = {
    source: process.cwd(),
    out: path.join(process.cwd(), 'dist'),
    version: null,
    skipChecks: false,
  };
  for (const arg of argv) {
    if (arg.startsWith('--source=')) {
      opts.source = path.resolve(arg.slice('--source='.length));
    } else if (arg.startsWith('--out=')) {
      opts.out = path.resolve(arg.slice('--out='.length));
    } else if (arg.startsWith('--version=')) {
      opts.version = arg.slice('--version='.length).trim();
    } else if (arg === '--skip-checks') {
      opts.skipChecks = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/pack_release.js [--source=.] [--out=dist] [--version=vX.Y.Z] [--skip-checks]');
      process.exit(0);
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }
  return opts;
}

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function walkFiles(baseDir, subDir, filterFn) {
  const start = path.join(baseDir, subDir);
  if (!fs.existsSync(start)) return [];
  const results = [];
  const stack = [start];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const rel = toPosix(path.relative(baseDir, full));
        if (!filterFn || filterFn(rel, full)) {
          results.push(rel);
        }
      }
    }
  }
  return results;
}

function detectAndVerifyVersion(sourceDir, requestedVersion) {
  const indexPath = path.join(sourceDir, 'mvp_web', 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error('Missing mvp_web/index.html in source directory: ' + sourceDir);
  }
  const html = fs.readFileSync(indexPath, 'utf8');
  const titleMatch = html.match(/<title>[^<]*?(v\d+\.\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9._-]+)?)[^<]*<\/title>/);
  const badgeMatch = html.match(/class="title-version"[^>]*>\s*(v\d+\.\d+\.\d+(?:\.\d+)?(?:-[a-zA-Z0-9._-]+)?)/);
  if (!titleMatch || !badgeMatch) {
    throw new Error('Could not parse version from <title> and .title-version in mvp_web/index.html');
  }
  const titleVer = titleMatch[1];
  const badgeVer = badgeMatch[1];
  if (titleVer !== badgeVer) {
    throw new Error(`Version mismatch in mvp_web/index.html: <title> has ${titleVer}, .title-version has ${badgeVer}`);
  }
  if (requestedVersion && requestedVersion !== titleVer) {
    throw new Error(`Requested --version=${requestedVersion} does not match mvp_web/index.html (${titleVer})`);
  }
  return titleVer;
}

function verifyDesktopAndAssets(sourceDir) {
  const csPath = path.join(sourceDir, 'HedongDesktop.cs');
  const exePath = path.join(sourceDir, '河东残鼎_桌面端.exe');
  if (!fs.existsSync(exePath)) {
    throw new Error('Missing desktop executable: ' + exePath);
  }
  if (fs.existsSync(csPath)) {
    const csMtime = fs.statSync(csPath).mtimeMs;
    const exeMtime = fs.statSync(exePath).mtimeMs;
    if (exeMtime + 1000 < csMtime) {
      throw new Error('Desktop EXE is older than HedongDesktop.cs; rebuild 河东残鼎_桌面端.exe before packaging.');
    }
  }
  const deprecated = [
    'mvp_web/assets/hedong_v5_base_relief.png',
    'mvp_web/assets/bgm_guqin_open.wav',
  ];
  for (const rel of deprecated) {
    if (fs.existsSync(path.join(sourceDir, rel))) {
      throw new Error('Deprecated uncompressed asset still present in source: ' + rel);
    }
  }
}

function readGitMetadata(sourceDir) {
  try {
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: sourceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: sourceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return { commit, branch, dirty: status.length > 0 };
  } catch {
    return null;
  }
}

function runGate(sourceDir, label, command, args) {
  const start = performance.now();
  console.log(`[GATE] Running ${label}: ${command} ${args.join(' ')}`);
  const out = execFileSync(command, args, {
    cwd: sourceDir,
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
  const seconds = Number(((performance.now() - start) / 1000).toFixed(2));
  const summaryLine = out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || 'OK';
  console.log(`[PASS] ${label} (${seconds}s) — ${summaryLine}`);
  return { name: label, passed: true, seconds, summary: summaryLine };
}

function collectPlayFiles(sourceDir, version) {
  const files = new Set();
  for (const rel of walkFiles(sourceDir, 'mvp_web')) files.add(rel);
  files.add('河东残鼎_桌面端.exe');
  if (fs.existsSync(path.join(sourceDir, 'README.md'))) files.add('README.md');
  const notesName = `《河东残鼎》${version}-更新说明.md`;
  if (fs.existsSync(path.join(sourceDir, notesName))) files.add(notesName);
  return [...files].sort();
}

function collectEngineeringFiles(sourceDir, version) {
  const files = new Set();
  const rootStatic = [
    'HedongDesktop.cs',
    'README.md',
    'test-regression.js',
    'run_regression.js',
    '.gitignore',
    '.gitattributes',
    `《河东残鼎》${version}-更新说明.md`,
  ];
  for (const rel of rootStatic) {
    if (fs.existsSync(path.join(sourceDir, rel))) files.add(rel);
  }
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (entry.isFile() && /^verify_.*\.(?:js|cjs)$/.test(entry.name)) {
      files.add(entry.name);
    }
  }
  const mvpRootFiles = ['mvp_web/index.html', 'mvp_web/spectator-worker.html', 'mvp_web/styles.css'];
  for (const rel of mvpRootFiles) {
    if (fs.existsSync(path.join(sourceDir, rel))) files.add(rel);
  }
  for (const rel of walkFiles(sourceDir, 'mvp_web/js')) files.add(rel);
  for (const rel of walkFiles(sourceDir, 'mvp_web/data')) files.add(rel);
  for (const rel of walkFiles(sourceDir, 'mvp_web/assets', (r) => r.endsWith('.json'))) files.add(rel);
  for (const rel of walkFiles(sourceDir, 'regression')) files.add(rel);
  for (const rel of walkFiles(sourceDir, 'test-fixtures')) files.add(rel);
  for (const rel of walkFiles(sourceDir, 'scripts')) files.add(rel);
  for (const rel of walkFiles(sourceDir, 'legacy_tests')) files.add(rel);
  return [...files].sort();
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function buildZip(sourceDir, zipPath, relFiles) {
  const tmpList = path.join(os.tmpdir(), `hedong_ziplist_${process.pid}_${Date.now()}.json`);
  fs.writeFileSync(tmpList, JSON.stringify({ sourceDir, zipPath, relFiles }), 'utf8');
  const pyCode = [
    'import json, os, sys, zipfile',
    'cfg = json.load(open(sys.argv[1], "r", encoding="utf-8"))',
    'with zipfile.ZipFile(cfg["zipPath"], "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:',
    '    for rel in cfg["relFiles"]:',
    '        full = os.path.join(cfg["sourceDir"], rel.replace("/", os.sep))',
    '        zf.write(full, rel)',
  ].join('\n');
  try {
    execFileSync('python', ['-c', pyCode, tmpList], {
      cwd: sourceDir,
      encoding: 'utf8',
      windowsHide: true,
    });
  } finally {
    if (fs.existsSync(tmpList)) fs.unlinkSync(tmpList);
  }
  const bytes = fs.statSync(zipPath).size;
  const sha256 = sha256File(zipPath);
  const entries = relFiles.map((rel) => ({
    path: rel,
    bytes: fs.statSync(path.join(sourceDir, rel)).size,
  }));
  return {
    file: path.basename(zipPath),
    bytes,
    fileCount: relFiles.length,
    sha256,
    entries,
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const version = detectAndVerifyVersion(opts.source, opts.version);
  verifyDesktopAndAssets(opts.source);
  const git = readGitMetadata(opts.source);

  const checks = [];
  if (!opts.skipChecks) {
    checks.push(runGate(opts.source, 'quick', process.execPath, ['test-regression.js', 'quick']));
    checks.push(runGate(opts.source, 'desktop', process.execPath, ['verify_desktop_runtime.cjs']));
  } else {
    console.log('[WARN] --skip-checks specified; pre-pack regression gates skipped.');
  }

  fs.mkdirSync(opts.out, { recursive: true });
  const playFiles = collectPlayFiles(opts.source, version);
  const engFiles = collectEngineeringFiles(opts.source, version);

  const playZipPath = path.join(opts.out, `hedong-${version}-play.zip`);
  const engZipPath = path.join(opts.out, `hedong-${version}-engineering.zip`);
  const playMeta = buildZip(opts.source, playZipPath, playFiles);
  const engMeta = buildZip(opts.source, engZipPath, engFiles);

  const sumsName = `hedong-${version}-SHA256SUMS.txt`;
  const sumsContent = [
    `${playMeta.sha256}  ${playMeta.file}`,
    `${engMeta.sha256}  ${engMeta.file}`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(opts.out, sumsName), sumsContent, 'utf8');

  const manifestName = `hedong-${version}-manifest.json`;
  const manifest = {
    version,
    createdAt: new Date().toISOString(),
    sourceDir: opts.source,
    git,
    checksSkipped: opts.skipChecks,
    checks,
    artifacts: {
      play: playMeta,
      engineering: engMeta,
    },
  };
  fs.writeFileSync(path.join(opts.out, manifestName), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`[DONE] Packed ${version} into ${opts.out}`);
  console.log(`  play:        ${playMeta.file} (${(playMeta.bytes / 1048576).toFixed(2)} MiB, ${playMeta.fileCount} files, sha256=${playMeta.sha256.slice(0, 12)}...)`);
  console.log(`  engineering: ${engMeta.file} (${(engMeta.bytes / 1048576).toFixed(2)} MiB, ${engMeta.fileCount} files, sha256=${engMeta.sha256.slice(0, 12)}...)`);
  console.log(`  checksums:   ${sumsName}`);
  console.log(`  manifest:    ${manifestName}`);
}

try {
  main();
} catch (err) {
  console.error('[ERROR]', err && err.message ? err.message : err);
  process.exit(1);
}
