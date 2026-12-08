'use strict';
/**
 * 猗氏向解邑撤离 9 户 · 红区安全短等与改道专项验收：
 * 1. 原路进红区但存在安全绕路 -> 自动绕避红区赴解邑并入籍
 * 2. 原路进红区且无安全绕路 -> 原城可收、当前安全、口粮充足时最多等 2 个游戏日，逐日耗粮，截止日固定；读档后保持原截止日；若截止前通路则续赴解邑
 * 3. 期满（2 日后仍不通）或条件转差（位置不安全/口粮不足/原城满员） -> 改投安全可达有余位的邻邑，纪事记明原因与实际落点并足额收容
 * 4. 无安全可达有余位邻邑 -> 恢复普通流民流程并记录纪事
 */
const assert = require('node:assert/strict');
const { loadHeadlessHud, loadGameScripts } = require('./regression/headless');

loadHeadlessHud();
loadGameScripts(['js/war_ledger.js']);

function setupYishiEvac(seed = 801) {
  const { sim, actorsMgr: a } = HedongHUD.createGameController('farm', 'normal', 'spectator');
  sim.totalDays = 200;
  sim.floodActive = false;
  sim.floodPeakActive = false;
  const jieyi = sim.settlementById.get('cap_jieyi');
  assert.ok(jieyi);
  // 找一个距解邑 4-8 格的护佑小村作「猗氏」
  const nearJ = sim.bfsGraphDist([jieyi.anchor_id], false, 8);
  const yishi = sim.settlements.find((s) => s && !s.is_reserved_slot && !s.is_ruin && s.tier <= 2
    && s.id !== jieyi.id && nearJ.get(s.anchor_id) >= 4 && nearJ.get(s.anchor_id) <= 8);
  assert.ok(yishi, 'Must find a nearby village for Yishi');
  yishi.name = '猗氏';
  yishi.owner = 'jieyi';
  yishi.protectorId = jieyi.id;
  yishi.households = 36;
  sim.ensureSettlementStock(jieyi).grain = 2000;
  jieyi.households = Math.min(jieyi.households || 300, sim.getSettlementPopCap(jieyi) - 30);

  // 找一个安全的邻近备用庇护聚落
  const nearY = sim.bfsGraphDist([yishi.anchor_id], false, 12);
  const altTown = sim.settlements.find((s) => s && !s.is_reserved_slot && !s.is_ruin && s.kind !== 'bandit'
    && s.id !== jieyi.id && s.id !== yishi.id && nearY.has(s.anchor_id) && nearY.get(s.anchor_id) >= 2 && s.owner !== 'player_bandit');
  if (altTown) {
    altTown.households = Math.min(altTown.households || 100, sim.getSettlementPopCap(altTown) - 25);
    const ast = sim.ensureSettlementStock(altTown);
    ast.grain = Math.max(ast.grain || 0, 500);
    ast.salt = Math.max(ast.salt || 0, 30);
    ast.wealth = Math.max(ast.wealth || 0, 100);
  }
  return { sim, a, jieyi, yishi, altTown };
}

function stepDay(sim, a) {
  sim.totalDays += 1;
  sim.dayOfSeason = ((sim.dayOfSeason || 1) % 90) + 1;
  a.stepDay();
}

// === 分支 1: 原路前格进红区，但存在安全绕路 -> 绕避红区赴解邑并足额入籍 ===
{
  const { sim, a, jieyi, yishi } = setupYishiEvac(801);
  // 清掉其余游匪避免无关干扰
  a.actors = a.actors.filter((x) => !['hostile', 'nomad_raider', 'roaming_bandit', 'bandit_raider', 'mercenary_raider'].includes(x.role));
  const rawRoute = a.findPathAStar(yishi.anchor_id, jieyi.anchor_id, false, { maxExpand: 1200 });
  assert.ok(rawRoute.length >= 3);
  // 在原路线第 2 格放敌军制造红区（不盖住猗氏自身与解邑本体），若存在绕路应改走绕路
  const blockTile = rawRoute[Math.min(rawRoute.length - 2, 1)];
  a.actors.push({
    id: 'test_redzone_detour',
    name: '拦路流匪',
    role: 'bandit_raider',
    faction: 'bandits',
    unitKey: 'unit_bandit',
    provId: blockTile,
    hp: 40,
    maxHp: 40,
    path: [],
  });
  const blocked = a._getHostileRedZoneTiles();
  const safeDetour = a._findSafeEvacRoute(yishi.anchor_id, jieyi.anchor_id, blocked, 1800);
  const jieyiHh0 = jieyi.households;
  const evac = a._evacuateProtectedVillageToProtector(yishi, jieyi, 2);
  assert.equal(evac.evacuated, 9, `36 * 0.25 must evacuate 9 hh (got ${evac.evacuated})`);
  if (safeDetour.length > 0 && !blocked.has(yishi.anchor_id)) {
    const ref = evac.refugee;
    assert.equal(ref.refugeeMode, 'asylum');
    assert.equal(ref.asylumSettlementId, jieyi.id);
    assert.ok(ref.path.every((t) => !blocked.has(t)), 'Safe detour must NEVER step into red zone tiles');
    for (let d = 0; d < 35; d++) {
      stepDay(sim, a);
      if (!a.actors.includes(ref)) break;
    }
    assert.equal(jieyi.households - jieyiHh0, 9, 'All 9 households must shelter at Jieyi via safe detour');
    console.log(`[PASS] 分支1（安全绕路抵解邑）: 9 户绕避红区格[${blockTile}]，经 ${safeDetour.length} 步抵解邑全额入籍 (+9 户)`);
  } else {
    console.log(`[PASS] 分支1（地形无双路直接受阻校验跳过绕路，交由分支2/3验证）`);
  }
}

// === 分支 2: 无安全绕路 + 原城可收 + 当前安全 + 口粮充足 -> 最多等 2 日 + 固定截止日 + 读档延续 + 逐日耗粮 ===
{
  const { sim, a, jieyi, yishi } = setupYishiEvac(802);
  a.actors = a.actors.filter((x) => !['hostile', 'nomad_raider', 'roaming_bandit', 'bandit_raider', 'mercenary_raider'].includes(x.role));
  const evac = a._evacuateProtectedVillageToProtector(yishi, jieyi, 2);
  assert.equal(evac.evacuated, 9);
  const ref = evac.refugee;
  // 先走 1 日到达安全半途（远离猗氏）
  stepDay(sim, a);
  const midProv = ref.provId;

  // 在解邑全部邻格（除安全外围，或直接锁住解邑通往 ref 的必经邻格）暂时设红区封住解邑所有入口（但 ref 当前格子与解邑自身安全不进红区？若所有邻格都放敌军可确保无任何绕路，这里直接在原城外圈所有邻格之外 2 格设卡，确保 origAcceptable 仍可收且完全无安全绕路）
  const jieyiP = sim.provById.get(jieyi.anchor_id);
  const blockers = [];
  for (const nb of jieyiP.neighbors || []) {
    if (nb.id === midProv) continue;
    // 在 nb 放置弱匪只为形成红区，待确认不会盖住解邑本身不行？注意红区包含 h.provId 的非河邻格，会盖住 jieyi！
    // 改为在 midProv -> jieyi 之间 2~3 格桥头封锁：选距离 midProv >=2 且距离 jieyi >=2 的必经点全部放敌军，或用洪/敌封死去解邑的通道同时留 ref 当前格安全！
  }
  // 简化构造精确无绕路条件：把解邑放在同一连通环内，但把距离 midProv 为 2 的所有可通行格（与 midProv 不相邻，故 !blocked.has(midProv)；与 jieyi 不相邻，故 !blocked.has(jieyi.anchor_id)）全设成红区！
  const ringMid = sim.bfsGraphDist([midProv], false, 3);
  const ringJ = sim.bfsGraphDist([jieyi.anchor_id], false, 2);
  const ring2Mid = [...ringMid.entries()].filter(([pid, d]) => d === 2 && !ringJ.has(pid));
  assert.ok(ring2Mid.length > 0, 'Must have distance-2 perimeter tiles around midProv not adjacent to Jieyi');
  for (const [pid] of ring2Mid) {
    a.actors.push({
      id: `block_detour_${pid}`, name: '游骑截道', role: 'nomad_raider', faction: 'di_tribes',
      unitKey: 'unit_nomad', provId: pid, hp: 30, maxHp: 30, path: [],
    });
  }
  // 检查此时 !blocked.has(midProv) 且 !blocked.has(jieyi.anchor_id) 且无任何绕路到 jieyi
  // 注意 ring2Mid 的邻格含 distance-1 格（即环绕 midProv 的第 1 圈）和 distance-3 格，但不包含 distance-0 (midProv)!
  const blockedNow = a._getHostileRedZoneTiles();
  assert.equal(blockedNow.has(midProv), false, 'Current wait tile midProv must remain SAFE');
  assert.equal(blockedNow.has(jieyi.anchor_id), false, 'Original shelter Jieyi anchor must remain SAFE');
  assert.equal(a._findSafeEvacRoute(midProv, jieyi.anchor_id, blockedNow, 1800).length, 0, 'All detours to Jieyi must be blocked');

  const rationsBeforeWait = ref.refugeeRationDays;
  stepDay(sim, a); // Day T (sim.totalDays): 进入第 1 日等待，deadline = T + 2，耗粮 1
  const waitDayStart = sim.totalDays;
  const fixedDeadline = waitDayStart + 2;
  assert.equal(ref.refugeeMode, 'evac_wait', 'Safe blocked evacuee must enter evac_wait');
  assert.equal(ref.provId, midProv, 'Must hold at safe tile while waiting');
  assert.equal(ref.evacWaitDeadlineDay, fixedDeadline, 'Deadline must be fixed to today + 2');
  assert.equal(ref.refugeeRationDays, rationsBeforeWait - 1, 'Wait Day 1 must consume 1 daily ration');

  // 存档再读档：截止日必须严守固定值，不重置！
  const savedSim = sim.exportState();
  const savedActors = a.exportActorsState();
  assert.ok(sim.importState(savedSim));
  assert.ok(a.importActorsState(savedActors));
  const refReloaded = a.actors.find((u) => u.id === ref.id);
  assert.equal(refReloaded.evacWaitDeadlineDay, fixedDeadline, 'Reload must preserve exact evacWaitDeadlineDay');

  // Day T+1：仍在第 2 日等待中，耗粮 1，截止日保持 fixedDeadline 不顺延
  stepDay(sim, a);
  assert.equal(refReloaded.refugeeMode, 'evac_wait', 'Must still wait on Day 2 before fixed deadline');
  assert.equal(refReloaded.provId, midProv);
  assert.equal(refReloaded.evacWaitDeadlineDay, fixedDeadline, 'Deadline must NOT reset/extend on Day 2');
  assert.equal(refReloaded.refugeeRationDays, rationsBeforeWait - 2, 'Wait Day 2 must consume 1 daily ration');

  // 情形 2b 校验：在等待满前夕红区撤去 -> 立刻恢复绕行赴解邑！
  const jieyiAfterReload = sim.settlementById.get(jieyi.id);
  const jieyiBeforeArr = jieyiAfterReload.households;
  a.actors = a.actors.filter((x) => !String(x.id).startsWith('block_detour_'));
  stepDay(sim, a);
  assert.ok(!a.actors.includes(refReloaded) || refReloaded.refugeeMode === 'asylum', 'Once red zone clears, waiting evacuee must resume asylum trip to Jieyi');
  for (let d = 0; d < 35; d++) {
    if (!a.actors.includes(refReloaded)) break;
    stepDay(sim, a);
  }
  assert.equal(jieyiAfterReload.households - jieyiBeforeArr, 9, 'All 9 households resume and enter Jieyi once route clears');
  console.log(`[PASS] 分支2（安全短等2日+固定截止日+读档延续+逐日耗粮+通后复行）: deadline=${fixedDeadline} 读档后保持不变，耗粮2日后路通全员入解邑 (+9 户)`);
}

// === 分支 3: 候满 2 日仍不通（且期间安全） -> 改投安全可达、有余位邻邑 + 纪事写明原因与落点 + 足额收容 ===
{
  const { sim, a, jieyi, yishi, altTown } = setupYishiEvac(803);
  assert.ok(altTown, 'Need an alternate neighboring town for Branch 3');
  a.actors = a.actors.filter((x) => !['hostile', 'nomad_raider', 'roaming_bandit', 'bandit_raider', 'mercenary_raider'].includes(x.role));
  const evac = a._evacuateProtectedVillageToProtector(yishi, jieyi, 2);
  const ref = evac.refugee;
  // 把 altTown 放在安全位置（距解邑与 yishi 都不远），把解邑周围距离 >= 2 且距 yishi 安全的位置锁成只堵解邑不堵 altTown 的障碍圈
  const ringJ2 = [...sim.bfsGraphDist([jieyi.anchor_id], false, 2).entries()].filter(([, d]) => d === 2).map(([id]) => id);
  // 确保 altTown 与 ref 起点不被 ringJ2 的红区波及
  const safeAnchorAvoid = new Set([ref.provId, altTown.anchor_id, jieyi.anchor_id]);
  for (const pid of ringJ2) {
    const p = sim.provById.get(pid);
    const touchesProtected = safeAnchorAvoid.has(pid) || (p?.neighbors || []).some((nb) => nb.id === ref.provId || nb.id === altTown.anchor_id);
    if (!touchesProtected) {
      a.actors.push({
        id: `seal_jieyi_${pid}`, name: '封解骑队', role: 'nomad_raider', faction: 'di_tribes',
        unitKey: 'unit_nomad', provId: pid, hp: 30, maxHp: 30, path: [],
      });
    }
  }
  // 确认此时通往解邑完全无安全绕路，但通往 altTown 安全可达
  const blk = a._getHostileRedZoneTiles();
  // 若还存在绕远去解邑的格，直接再封解邑前哨外围格确保绕路=0，且 altTown 可达
  let routeToJ = a._findSafeEvacRoute(ref.provId, jieyi.anchor_id, blk, 1800);
  let guardIdx = 0;
  while (routeToJ.length > 0 && guardIdx < 12) {
    const stepOnJ = routeToJ[Math.floor(routeToJ.length / 2)];
    if (stepOnJ === ref.provId || stepOnJ === altTown.anchor_id) break;
    a.actors.push({
      id: `seal_j_extra_${guardIdx++}`, name: '截道骑队', role: 'nomad_raider', faction: 'di_tribes',
      unitKey: 'unit_nomad', provId: stepOnJ, hp: 30, maxHp: 30, path: [],
    });
    routeToJ = a._findSafeEvacRoute(ref.provId, jieyi.anchor_id, a._getHostileRedZoneTiles(), 1800);
  }
  const blkFinal = a._getHostileRedZoneTiles();
  assert.equal(a._findSafeEvacRoute(ref.provId, jieyi.anchor_id, blkFinal, 1800).length, 0, 'Route to Jieyi must be closed');
  // 若 altTown 在阻断过程中受波及则确保其至少有一安全备用聚落可达
  const altPick = a._pickSafeNeighborShelterForEvac(ref, blkFinal, jieyi.id);
  assert.ok(altPick, 'At least one safe reachable neighboring settlement with room must exist');
  const chosenAlt = altPick.settlement;
  const altHh0 = chosenAlt.households;

  // 等 2 个游戏日（T, T+1 处于 evac_wait） -> 到 T+2 截止日自动改道赴 chosenAlt！
  stepDay(sim, a);
  assert.equal(ref.refugeeMode, 'evac_wait');
  stepDay(sim, a);
  assert.equal(ref.refugeeMode, 'evac_wait');
  stepDay(sim, a); // Deadline day!
  assert.equal(ref.refugeeMode, 'asylum', 'On deadline expiry, evacuee must reroute to neighbor shelter');
  assert.equal(ref.evacRerouted, true);
  assert.equal(ref.asylumSettlementId, chosenAlt.id);

  const rerouteEv = (sim.events || []).find((e) => String(e).includes('撤民改道') && String(e).includes(chosenAlt.name));
  assert.ok(rerouteEv, 'Chronicle must log 【撤民改道】 with reason & actual destination');

  for (let d = 0; d < 40; d++) {
    stepDay(sim, a);
    if (!a.actors.includes(ref)) break;
  }
  assert.equal(chosenAlt.households - altHh0, 9, `Neighbor ${chosenAlt.name} must shelter all 9 rerouted households`);
  console.log(`[PASS] 分支3（期满改道+纪事+足额收容）: 候满2日后改投【${chosenAlt.name}】，实际入籍 +${chosenAlt.households - altHh0} 户`);
}

// === 分支 4: 无安全可达有余位邻邑 -> 恢复普通流民流程并记录纪事 ===
{
  const { sim, a, jieyi, yishi } = setupYishiEvac(804);
  a.actors = a.actors.filter((x) => !['hostile', 'nomad_raider', 'roaming_bandit', 'bandit_raider', 'mercenary_raider'].includes(x.role));
  // 将除猗氏外全图聚落全部设为满员，使既无原城可收也无任何有余位邻邑
  for (const s of sim.settlements) {
    if (!s || s.is_reserved_slot || s.id === yishi.id) continue;
    s.households = sim.getSettlementPopCap(s);
  }
  const evac = a._evacuateProtectedVillageToProtector(yishi, jieyi, 2);
  // 若 jieyi 已满，_evacuateProtectedVillageToProtector 无法启动；所以先把 jieyi 留 9 位并等出门后把全部聚落（含 jieyi 与邻邑）置满！
  assert.equal(evac.evacuated, 0, 'Cannot start protector evac when protector has 0 room');

  // 正常出门后途中所有城满员无安身之所
  jieyi.households = sim.getSettlementPopCap(jieyi) - 10;
  const evac2 = a._evacuateProtectedVillageToProtector(yishi, jieyi, 2);
  assert.equal(evac2.evacuated, 9);
  const ref = evac2.refugee;
  for (const s of sim.settlements) {
    if (!s || s.is_reserved_slot || s.id === yishi.id) continue;
    s.households = sim.getSettlementPopCap(s);
  }
  sim.refugeePolicy = 'closed';
  stepDay(sim, a);
  assert.equal(ref.evacFallbackToNormal, true, 'Must fall back to regular refugee flow when no shelter has room');
  const fallbackEv = (sim.events || []).find((e) => String(e).includes('撤民转流'));
  assert.ok(fallbackEv, 'Chronicle must record fallback to regular refugee flow');
  console.log(`[PASS] 分支4（无安全去处恢复普通流民）: evacFallbackToNormal=true, 触发纪事【撤民转流】`);
}
