#!/usr/bin/env node
'use strict';

/**
 * 《河东残鼎》现役回归测试一键入口
 * 用法：
 *   node run_regression.js          # 运行现役核心回归套件（24 项）
 *   node run_regression.js --e2e    # 追加运行无头浏览器 E2E 验收
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const CORE_SUITES = [
  'verify_dev3_bridge_scout_road.js',
  'verify_nomad_patrol_outpost.js',
  'verify_real_trade_and_seat_caravan.js',
  'verify_external_bridge.js',
  'verify_war_history_cap.js',
  'verify_v0145_diplomacy.js',
  'verify_capital_relocation_v0145.js',
  'verify_sandbox_companion.js',
  'verify_ui_sidebar_v96.js',
  'verify_title_menu.js',
  'verify_claim_cooldowns.js',
  'verify_settlement_capacity.js',
  'verify_money_recruit_auto.js',
  'verify_historical_campaigns.js',
  'verify_hegemon_spectator_v98.js',
  'verify_levy_pool_v98.js',
  'verify_patrol_sectors.js',
  'verify_recon_rules.js',
  'verify_territory_rings_v98.js',
  'verify_v97_town_garrison_and_ranks.js',
  'verify_vassal_dispute_alerts.js',
  'verify_vassal_warfare.js',
  'verify_actor_motion.js',
  'verify_army_merge_ledger.js',
];

const E2E_SUITES = [
  'verify_sandbox_companion_e2e.js',
];

const includeE2E = process.argv.includes('--e2e');
const suites = includeE2E ? [...CORE_SUITES, ...E2E_SUITES] : CORE_SUITES;

let passed = 0;
let failed = 0;
const failures = [];
const t0All = Date.now();

console.log(`=== 《河东残鼎》现役回归测试（共 ${suites.length} 项） ===`);
for (const file of suites) {
  const full = path.join(__dirname, file);
  const t0 = Date.now();
  const res = spawnSync(process.execPath, [full], {
    cwd: __dirname,
    timeout: 60000,
    encoding: 'utf8',
  });
  const ms = Date.now() - t0;
  if (res.status === 0) {
    passed += 1;
    console.log(`[PASS] ${file} (${ms}ms)`);
  } else {
    failed += 1;
    const errLine = (res.stderr || res.stdout || '')
      .split(/\r?\n/)
      .find((l) => /AssertionError|Error:|FAIL|\[FAIL\]/.test(l)) || `exit=${res.status}`;
    failures.push({ file, err: errLine.trim() });
    console.log(`[FAIL] ${file} (${ms}ms) -> ${errLine.trim()}`);
  }
}

console.log(`\n=== 汇总：PASS ${passed}/${suites.length} · FAIL ${failed} · 耗时 ${((Date.now() - t0All) / 1000).toFixed(1)}s ===`);
if (failures.length > 0) {
  process.exit(1);
}
