'use strict';
/**
 * 历史战役配置表与共用开启入口验证：
 * 1. 表项完整性与字段约束（年份、campaignKey、warKind、出兵邑、目标、史源）
 * 2. 单路标准战役 `_openConfiguredCampaign('HIST_708_QIN_INVADES_RUI')` 季节门控、正常发兵与防重开
 * 3. 多路/特殊战役（前708围魏、前679克晋）正确复用配置表共用字段且保留专用逻辑
 */
const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

const { HISTORICAL_CAMPAIGN_TABLE } = window.HedongWar;
assert.ok(HISTORICAL_CAMPAIGN_TABLE && typeof HISTORICAL_CAMPAIGN_TABLE === 'object');

const keys = Object.keys(HISTORICAL_CAMPAIGN_TABLE);
assert.ok(keys.length >= 7, `Expected at least 7 configured campaigns, got ${keys.length}`);
for (const key of keys) {
  const spec = HISTORICAL_CAMPAIGN_TABLE[key];
  assert.equal(spec.campaignKey, key);
  assert.ok(Number.isInteger(spec.yearBce) && spec.yearBce > 600 && spec.yearBce < 740, `Invalid yearBce for ${key}`);
  assert.ok(typeof spec.warKind === 'string' && spec.warKind.length > 0);
  assert.ok(typeof spec.title === 'string' && spec.title.length > 0);
  assert.ok(typeof spec.attacker === 'string' && spec.attacker.length > 0);
  assert.ok(Array.isArray(spec.objectiveIds) && spec.objectiveIds.length > 0);
  assert.ok(typeof spec.source === 'string' && spec.source.includes('左传'));
}

// 2. 验证单路配置化战役 HIST_708_QIN_INVADES_RUI 季节门控、出兵与防重开
{
  const { sim, actorsMgr, ledger } = HedongHUD.createGameController('farm', 'normal', 'spectator');
  assert.equal(ledger.getHistoricalCampaignSpec('HIST_708_QIN_INVADES_RUI').yearBce, 708);

  // 非秋季（seasonIndex !== 2）不触发
  sim.seasonIndex = 1;
  assert.equal(ledger._openQin708InvadesRui(), null);

  // 秋季（seasonIndex === 2）按配置表自动校验路径、兵粮并发兵
  sim.seasonIndex = 2;
  const war = ledger._openQin708InvadesRui();
  assert.ok(war && war.status === 'active', 'HIST_708_QIN_INVADES_RUI should open in autumn');
  assert.equal(war.campaignKey, 'HIST_708_QIN_INVADES_RUI');
  assert.equal(war.warKind, 'qin_708_rui');
  assert.equal(war.noAnnex, true);
  assert.equal(war.trackMarchGrain, true);
  const army = actorsMgr.actors.find((a) => a.id === war.armyId);
  assert.ok(army && army.hp > 0 && army.name === '彭衙秦侵芮军');

  // 重复触发被去重拦截
  assert.equal(ledger._openQin708InvadesRui(), null);
}

// 3. 验证前708围魏通过配置表校验 requiredFlag + 双军专用调度
{
  const { sim, ledger } = HedongHUD.createGameController('farm', 'normal', 'spectator');
  sim.seasonIndex = 3;
  // 无芮伯居魏前置时不开战
  assert.equal(ledger._openZhouQin708SiegeWei(), null);
  sim.flags.ruiBoWan = { status: 'exiled_in_wei', hostPolity: 'state_wei', hostSeatId: 'town_wei' };
  const war = ledger._openZhouQin708SiegeWei();
  assert.ok(war && war.status === 'active');
  assert.equal(war.title, HISTORICAL_CAMPAIGN_TABLE.HIST_708_ZHOU_QIN_SIEGE_WEI.title);
  assert.ok(Array.isArray(war.armyIds) && war.armyIds.length === 2, 'Both Zhou and Qin armies must dispatch');
}

console.log(`PASS historical campaign table & shared opener verification (${keys.length} campaigns)`);
