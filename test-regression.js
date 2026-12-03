'use strict';

const { execFile } = require('node:child_process');
const { readdirSync } = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { promisify } = require('node:util');
const { groups, fullTask } = require('./regression/catalog');

const exec = promisify(execFile);
const root = __dirname;

function parseArgs(args) {
  const selections = [];
  let jobs = 2;
  for (const arg of args) {
    if (arg.startsWith('--jobs=')) {
      const value = arg.slice('--jobs='.length);
      jobs = Number(value);
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(jobs)) {
        throw new Error('--jobs requires a positive integer.');
      }
    } else if (arg === 'full' || arg === 'list' || Object.hasOwn(groups, arg)) {
      selections.push(arg);
    } else {
      throw new Error('Unknown selection: ' + arg + '. Run node test-regression.js list.');
    }
  }
  if (!selections.length) selections.push('quick');
  if (selections.includes('list') && selections.length !== 1) throw new Error('Use list on its own.');
  return { selections, jobs };
}

function plan(selections, files) {
  const tasks = selections.includes('full')
    ? files.flatMap(fullTask)
    : selections.flatMap((name) => groups[name]);
  const merged = new Map();
  for (const task of tasks) {
    if (!files.includes(task.file)) throw new Error('Verification script is missing: ' + task.file);
    const key = (task.serial ? 'serial:' : '') + task.file;
    const current = merged.get(key);
    if (!current || !task.cases.length) {
      merged.set(key, { ...task, cases: [...task.cases] });
    } else if (current.cases.length) {
      current.cases = [...new Set([...current.cases, ...task.cases])];
    }
  }
  if (!merged.size) throw new Error('No verification scripts found.');
  return [...merged.values()];
}

function secondsSince(start) {
  return ((performance.now() - start) / 1000).toFixed(2) + 's';
}

async function run(task) {
  const args = task.cases.map((name) => '--case=' + name);
  if (task.skipDesktop) args.push('--skip-desktop');
  const label = task.file + (task.cases.length ? ' [' + task.cases.join(', ') + ']' : '');
  const start = performance.now();
  try {
    const { stdout } = await exec(process.execPath, [path.join(root, task.file), ...args], {
      cwd: root,
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    console.log('[PASS] ' + label + ' · ' + secondsSince(start));
    if (task.serial && stdout.trim()) console.log(stdout.trim());
    return true;
  } catch (error) {
    console.error('[FAIL] ' + label + ' · ' + secondsSince(start));
    if (error.stdout?.trim()) console.error(error.stdout.trim());
    console.error(error.stderr?.trim() || error.message);
    return false;
  }
}

async function main() {
  const { selections, jobs } = parseArgs(process.argv.slice(2));
  if (selections[0] === 'list') {
    console.log('node test-regression.js [quick|full|list|<feature> ...] [--jobs=2]');
    console.log('Selections: full, ' + Object.keys(groups).join(', '));
    for (const [group, tasks] of Object.entries(groups)) {
      const labels = tasks.map(({ file, cases }) => file + (cases.length ? ' (' + cases.join(', ') + ')' : ''));
      console.log(group + '  ' + labels.join(', '));
    }
    return;
  }

  const files = readdirSync(root, { withFileTypes: true })
    .filter((item) => item.isFile() && /^verify_.*\.(?:js|cjs)$/.test(item.name))
    .map((item) => item.name)
    .sort();
  const tasks = plan(selections, files);
  const queue = tasks.filter((task) => !task.serial);
  const serialTasks = tasks.filter((task) => task.serial);
  const ordinaryJobs = Math.min(jobs, queue.length);
  const start = performance.now();
  let passed = 0;

  console.log('Running ' + tasks.length + ' tasks (' + ordinaryJobs + ' workers, ' + serialTasks.length + ' serial).');
  await Promise.all(Array.from({ length: ordinaryJobs }, async () => {
    while (queue.length) {
      if (await run(queue.shift())) passed++;
    }
  }));
  for (const task of serialTasks) {
    if (await run(task)) passed++;
  }

  const failed = tasks.length - passed;
  console.log(passed + ' passed, ' + failed + ' failed · ' + secondsSince(start));
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
