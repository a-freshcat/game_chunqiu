/**
 * verify_sandbox_companion.js
 * 自动化验收（模拟/可控模型）：《河东残鼎》AI 沙盘陪玩全链路核心规则
 * 覆盖：
 * 1. 沙盘初始化无临晋固定剧本预置城邑与部队；角色卡生成/编辑/锁定；密钥绝不入存档、日志或提示词
 * 2. 两套不同开局条件（垦荒宽裕 vs 占山硬核）下由可控模型各选不同合法城址并执行经营动作，零污染玩家资源与领地；季结共享收支
 * 3. 候选失效/冲突二次校验后强制重选（绝不静默代选）；API 超时不静默切本地脚本且手动重试成功；不每游戏日高频请求模型
 * 4. 接触后中立可聊；口头同意结盟不改外交状态；提出结盟与正式生效分离并切「盟友」；转为他方附庸显示双标签（对玩家关系 + 宗主附庸）；存读档完整一致且不导出密钥
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

global.window = {};
for (const file of [
  'data/balance_config_v5.js',
  'data/provinces_v5_meta.js',
  'data/events_v5_108.js',
  'data/companion_start.js',
  'js/sim_engine.js',
  'js/actors_combat.js',
  'js/events_engine.js',
  'js/war_ledger.js',
  'js/companion_campaign.js',
  'js/companion_agent.js',
]) {
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'mvp_web', file), 'utf8'), { filename: file });
}

const SECRET_KEY = 'sk-hedong-secret-never-export-987654';
const MOCK_ENDPOINT = 'http://127.0.0.1:8099/chat/completions';

const jsonReply = (obj) => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }),
});

function createSandboxWorld(route = 'farm', difficulty = 'easy', personaCard = null) {
  const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim.initCampaign(route, difficulty, { companionSandbox: true });
  const actors = new window.HedongActors.ActorsManager(sim, null);
  const events = new window.HedongEvents.EventEngine(sim, actors, null);
  const ledger = new window.HedongWar.WarLedger(sim, actors);
  sim.warLedger = ledger;
  const campaign = new window.HedongCompanion.SandboxCompanionCampaign(sim, actors, events, ledger, { personaCard });
  return { sim, actors, events, ledger, campaign };
}

async function testPersonaGenerationEditAndNoFallback() {
  const seenPrompts = [];
  const apiCfg = { endpoint: MOCK_ENDPOINT, model: 'mock-model', key: SECRET_KEY, thinking: 'none' };

  // 0) URL normalization & model list fetching (base URL, /v1, Ollama /api/tags fallback, LAN HTTP)
  const normOllama = window.HedongCompanionAgent.normalizeApiEndpoint('http://127.0.0.1:11434/v1');
  assert.equal(normOllama.chatUrl, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(normOllama.modelsUrl, 'http://127.0.0.1:11434/v1/models');
  const normLan = window.HedongCompanionAgent.normalizeApiEndpoint('http://192.168.1.25:1234');
  assert.equal(normLan.chatUrl, 'http://192.168.1.25:1234/v1/chat/completions');
  assert.equal(normLan.modelsUrl, 'http://192.168.1.25:1234/v1/models');

  const fetchedOpenAi = await window.HedongCompanionAgent.fetchModelList(
    { endpoint: 'http://127.0.0.1:1234/v1', key: SECRET_KEY },
    async (url, opts) => {
      assert.equal(url, 'http://127.0.0.1:1234/v1/models');
      assert.equal(opts.method, 'GET');
      assert.equal(opts.headers.Authorization, 'Bearer ' + SECRET_KEY);
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ id: 'qwen2.5-7b' }, { id: 'llama3.1-8b' }] }) };
    }
  );
  assert.deepEqual(fetchedOpenAi.models, ['qwen2.5-7b', 'llama3.1-8b']);
  assert.equal(fetchedOpenAi.chatUrl, 'http://127.0.0.1:1234/v1/chat/completions');

  const fetchedOllamaFallback = await window.HedongCompanionAgent.fetchModelList(
    { endpoint: 'http://localhost:11434' },
    async (url) => {
      if (url.endsWith('/v1/models')) return { ok: false, status: 404, text: async () => 'not found' };
      assert.equal(url, 'http://localhost:11434/api/tags');
      return { ok: true, status: 200, text: async () => JSON.stringify({ models: [{ name: 'qwen3:8b' }] }) };
    }
  );
  assert.deepEqual(fetchedOllamaFallback.models, ['qwen3:8b']);

  // 1) Failure must NOT silently fall back to local script
  await assert.rejects(
    () => window.HedongCompanionAgent.generatePersonaCard(
      '重农慎战小宗',
      apiCfg,
      async () => { throw new TypeError('network down'); },
      200
    ),
    /连接模型接口失败/,
    'persona generation error surfaces retryable failure without local fallback'
  );

  // 2) Controlled API generates previewable/editable card; key never enters prompt body
  const card = await window.HedongCompanionAgent.generatePersonaCard(
    '重农守信的河东小宗，偏好修路固堤，重视书面契约。',
    apiCfg,
    async (_url, wire) => {
      assert.equal(wire.headers.Authorization, 'Bearer ' + SECRET_KEY);
      assert.equal(wire.body.includes(SECRET_KEY), false, 'API key must never appear in request body/prompt');
      seenPrompts.push(wire.body);
      return jsonReply({
        name: '汾阳守农宗',
        traits: '沉稳务实、重信守诺',
        speechStyle: '简明古雅、言出必践',
        priorities: '先稳农耕与基建，再图睦邻结盟',
        taboos: '不背盟、不轻启无名之战',
        summary: '重农积粟、先守后交的河东小宗。',
      });
    }
  );
  assert.equal(card.name, '汾阳守农宗');
  assert.equal(card.confirmed, false);
  // Player edits and confirms card
  card.name = '汾阳恪农氏';
  card.traits = '沉稳务实、极重契约';
  assert.equal(seenPrompts.length, 1);
  return card;
}

async function runConditionScenario({ route, difficulty, personaCard, pickIndex, customName }) {
  const { sim, actors, events, ledger, campaign } = createSandboxWorld(route, difficulty, personaCard);

  // Criterion 1: No Linjin fixture pre-baked settlements/units
  assert.equal(sim.phase, 'founding', `${route}/${difficulty} starts in founding phase`);
  assert.equal(sim.playerSettlementId, null);
  assert.equal(sim.companionSeat.settlementId, null);
  assert.equal(actors.actors.some((u) => ['alliance_scout', 'alliance_army', 'alliance_player'].includes(u.id)), false,
    'no Linjin fixture units present in sandbox companion');
  const fenmid = sim.settlementById.get('slot_w_fenmid');
  assert.ok(!fenmid || fenmid.is_reserved_slot || fenmid.owner !== 'companion',
    'slot_w_fenmid is NOT pre-assigned to companion like Linjin fixture');

  // Player founds first
  const playerTile = sim.findBestFoundingCandidate();
  assert.ok(playerTile, 'found valid player founding tile');
  const pHome = sim.foundSettlement(playerTile, 'player');
  assert.ok(pHome && sim.phase === 'playing');

  // Snapshot player resources & territory before AI acts
  const pResBefore = { ...sim.resources };
  const pLaborBefore = { ...sim.labor };
  const pTilesBefore = [...pHome.tiles];

  const requests = [];
  let turn = 0;
  const agent = new window.HedongCompanionAgent.CompanionAgent(
    campaign,
    () => {},
    async (_url, wire) => {
      assert.equal(wire.body.includes(SECRET_KEY), false, 'API key never enters LLM prompt');
      const parsed = JSON.parse(wire.body);
      const sys = parsed.messages[0].content;
      const view = JSON.parse(parsed.messages[1].content);
      assert.ok(sys.includes(personaCard.name), 'locked persona card injected into system prompt');
      requests.push({ sys, view });
      turn += 1;
      if (view.phase === 'ai_founding') {
        const idx = Math.min(pickIndex, view.actions.length - 1);
        return jsonReply({ action: idx, message: '', intent: '择良地立邑。', name: customName, waitDays: 15 });
      }
      // Pick first construction action if available, else labor shift
      const buildIdx = view.actions.findIndex((a) => a.id === 'construct');
      const shiftIdx = view.actions.findIndex((a) => a.id === 'labor_shift');
      const chosenIdx = buildIdx >= 0 ? buildIdx : shiftIdx;
      assert.ok(chosenIdx >= 0, 'at least one legal management action available');
      return jsonReply({ action: chosenIdx, message: '', intent: '稳固邑政基建。', waitDays: 30 });
    }
  );

  // Without API configured, sandbox agent must NOT silently run local script
  agent.tick();
  assert.equal(sim.companionSeat.settlementId, null, 'unconfigured API never silently runs local founding script');

  agent.configure({ endpoint: MOCK_ENDPOINT, model: 'mock-model', key: SECRET_KEY, thinking: 'none' });
  await agent.tick(); // Founding turn

  const aiHome = campaign.getAiSettlement();
  assert.ok(aiHome, 'AI founded settlement from legal candidates');
  assert.equal(aiHome.owner, 'companion');
  assert.equal(aiHome.name, customName);
  assert.notEqual(aiHome.anchor_id, pHome.anchor_id);

  // Cadence check: advancing 5 ordinary days MUST NOT call LLM every game day
  const callsAfterFounding = requests.length;
  for (let d = 0; d < 5; d++) {
    sim.totalDays += 1;
    sim.day += 1;
    campaign.step();
    agent.tick();
  }
  assert.equal(requests.length, callsAfterFounding, 'AI does NOT call model every game day');

  // Advance to AI's scheduled decision day (waitDays=15) -> AI executes management action
  sim.totalDays += 12;
  sim.day += 12;
  const aiResBeforeAction = { ...sim.companionSeat.resources };
  const aiLaborBeforeAction = { ...sim.companionSeat.labor };
  await agent.tick();
  assert.equal(requests.length, callsAfterFounding + 1, 'AI decides when cadence matures');

  // Verify AI actually changed its own state (construction or labor)
  const aiChanged =
    JSON.stringify(sim.companionSeat.resources) !== JSON.stringify(aiResBeforeAction) ||
    JSON.stringify(sim.companionSeat.labor) !== JSON.stringify(aiLaborBeforeAction) ||
    Boolean(sim.companionSeat.roadProject?.active) ||
    (aiHome.floodDefenseLv || 0) > 0 ||
    (aiHome.addons || []).includes('addon_cellar');
  assert.equal(aiChanged, true, 'AI executed at least one real management action');

  // Verify player's resources, labor, and territory are 100% untouched!
  assert.deepEqual(sim.resources, pResBefore, 'AI actions never mutate player resources');
  assert.deepEqual(sim.labor, pLaborBefore, 'AI actions never mutate player labor');
  assert.deepEqual(pHome.tiles, pTilesBefore, 'AI actions never mutate player territory');

  // Verify shared seasonal settlement updates AI resources independently
  const aiGrainPreSeason = sim.companionSeat.resources.grain;
  const aiWoodPreSeason = sim.companionSeat.resources.wood;
  sim.seasonIndex = 2; // Autumn harvest
  sim.settleSeason();
  assert.ok(
    sim.companionSeat.resources.grain !== aiGrainPreSeason || sim.companionSeat.resources.wood !== aiWoodPreSeason,
    'shared settleSeason updates AI seat economy'
  );

  return { sim, actors, events, ledger, campaign, agent, aiHome, pHome, requests };
}

async function testCandidateInvalidationAndTimeoutRetry(personaCard) {
  const { sim, campaign } = createSandboxWorld('farm', 'easy', personaCard);
  const pTile = sim.findBestFoundingCandidate();
  sim.foundSettlement(pTile, 'player');

  // Part A: Candidate invalidation mid-flight -> rejects & re-asks AI, NEVER silently picks another tile
  let releaseFirst;
  let calls = 0;
  let invalidatedTileId = null;
  let secondChosenTileId = null;
  const agentInv = new window.HedongCompanionAgent.CompanionAgent(
    campaign,
    () => {},
    async (_url, wire) => {
      calls += 1;
      const view = JSON.parse(JSON.parse(wire.body).messages[1].content);
      if (calls === 1) {
        invalidatedTileId = view.actions[0].target;
        return new Promise((resolve) => {
          releaseFirst = () => resolve(jsonReply({ action: 0, message: '', name: '冲突旧址邑' }));
        });
      }
      // On re-ask, invalidated tile must not be chosen and receipts must include the rejection
      assert.ok(view.receipts.some((r) => !r.ok && r.code === 'invalid_candidate'),
        're-ask view carries invalid_candidate rejection receipt');
      assert.equal(view.actions.some((a) => a.target === invalidatedTileId), false,
        'invalidated candidate removed from refreshed legal candidates');
      secondChosenTileId = view.actions[0].target;
      return jsonReply({ action: 0, message: '', name: '重选安邑' });
    }
  );
  agentInv.configure({ endpoint: MOCK_ENDPOINT, model: 'mock-model', key: SECRET_KEY, thinking: 'none' });

  const inFlight = agentInv.tick();
  assert.ok(invalidatedTileId != null);
  // Invalidate candidate tile while model call is in flight (e.g. another village takes it)
  const blocker = sim.foundSettlement(invalidatedTileId, 'neutral', '先占村');
  assert.ok(blocker, 'simulated concurrent occupation of candidate tile');
  releaseFirst();
  await inFlight;
  if (agentInv.pending) await agentInv.pending.promise;

  assert.equal(calls, 2, 'invalidated candidate triggers explicit AI re-choice');
  const aiHome = campaign.getAiSettlement();
  assert.ok(aiHome && aiHome.anchor_id === secondChosenTileId, 'AI settled on its own re-chosen tile');
  assert.equal(aiHome.name, '重选安邑');

  // Part B: API timeout -> NO silent local fallback -> manual retry succeeds
  const w2 = createSandboxWorld('farm', 'easy', personaCard);
  w2.sim.foundSettlement(w2.sim.findBestFoundingCandidate(), 'player');
  let attempt = 0;
  let abortedFirst = false;
  const agentTo = new window.HedongCompanionAgent.CompanionAgent(
    w2.campaign,
    () => {},
    (_url, wire) => {
      attempt += 1;
      if (attempt === 1) {
        wire.signal.addEventListener('abort', () => { abortedFirst = true; });
        return new Promise(() => {}); // Hang to force timeout
      }
      const view = JSON.parse(JSON.parse(wire.body).messages[1].content);
      return Promise.resolve(jsonReply({ action: 0, message: '', name: '重试新邑' }));
    },
    40
  );
  agentTo.configure({ endpoint: MOCK_ENDPOINT, model: 'mock-model', key: SECRET_KEY, thinking: 'none' });

  await agentTo.tick();
  assert.equal(abortedFirst, true, 'timed-out request aborted cleanly');
  assert.match(agentTo.status, /超时/, 'status reports timeout');
  assert.equal(w2.campaign.getAiSettlement(), null, 'timeout NEVER silently falls back to local script');
  assert.equal(agentTo.tick(), undefined, 'same failed context waits for explicit retry');

  await agentTo.tick(true); // Manual retry
  assert.ok(w2.campaign.getAiSettlement(), 'manual retry after timeout succeeds');
  assert.equal(w2.campaign.getAiSettlement().name, '重试新邑');
}

async function testDiplomacyChatVassalDualBadgesAndSaveLoad(personaCard) {
  const { sim, actors, events, ledger, campaign } = createSandboxWorld('farm', 'easy', personaCard);
  const pHome = sim.foundSettlement(sim.findBestFoundingCandidate(), 'player');
  const candidates = sim.getSeatFoundingCandidates('companion', { limit: 4 });
  const founded = campaign.execute('companion', { id: 'found_settlement', target: candidates[0].tileId, name: '汾阳小邑' });
  assert.ok(founded.ok);
  const aiHome = campaign.getAiSettlement();

  // Before contact: cannot chat
  assert.equal(campaign.sendMessage('尚未相见，试投一书。').ok, false, 'chat locked before diplomatic contact');

  // Establish contact (e.g. player explores AI settlement anchor) -> chat immediately allowed while NEUTRAL!
  sim.revealAroundProvs([aiHome.anchor_id], 1);
  campaign.updateSight(true);
  assert.equal(Boolean(campaign.state.contact), true, 'contact established upon vision/exploration');
  assert.deepEqual(
    campaign.getDiplomaticStatus().tags.map((t) => t.text),
    ['中立'],
    'initial diplomatic badge is 中立'
  );

  // Neutral chat + verbal "愿与你结盟" MUST NOT change real alliance state!
  let replyMode = 'verbal_only';
  const agent = new window.HedongCompanionAgent.CompanionAgent(
    campaign,
    () => {},
    async (_url, wire) => {
      const view = JSON.parse(JSON.parse(wire.body).messages[1].content);
      if (replyMode === 'verbal_only') {
        return jsonReply({ action: null, message: '善！我愿与你结盟，共谋河东！' });
      }
      if (replyMode === 'accept_formal') {
        const idx = view.actions.findIndex((a) => a.id === 'accept_alliance');
        assert.ok(idx >= 0, 'formal accept_alliance action available when player proposed');
        return jsonReply({ action: idx, message: '今正式歃血为盟。' });
      }
      return jsonReply({ action: null, message: '' });
    }
  );
  agent.configure({ endpoint: MOCK_ENDPOINT, model: 'mock-model', key: SECRET_KEY, thinking: 'none' });

  const msgRec = campaign.sendMessage('贵邑初立，可愿结盟互通有无？');
  assert.equal(msgRec.ok, true, 'chat allowed while neutral after contact');
  await agent.tick();
  assert.ok(campaign.state.messages.some((m) => m.side === 'companion' && m.text.includes('愿与你结盟')));
  assert.equal(campaign.state.alliance, false, 'verbal agreement in chat NEVER alters real alliance state');
  assert.equal(sim.getNpcAlliance(aiHome.id), null, 'engine alliance remains null after verbal chat');
  assert.deepEqual(campaign.getDiplomaticStatus().tags.map((t) => t.text), ['中立'], 'badge stays 中立 after verbal chat');

  // Step 2 of 3: Player formally proposes alliance -> pending, still NOT allied yet!
  const proposeChoice = campaign.actions('player').find((a) => a.id === 'propose_alliance');
  assert.ok(proposeChoice, 'player has formal propose_alliance action');
  assert.equal(campaign.execute('player', proposeChoice).ok, true);
  assert.equal(campaign.state.allianceProposal.status, 'pending');
  assert.equal(campaign.state.alliance, false, 'proposing alliance does not immediately activate alliance');
  assert.deepEqual(campaign.getDiplomaticStatus().tags.map((t) => t.text), ['中立']);

  // Step 3 of 3: AI formally executes accept_alliance -> real alliance activates & badge flips to 盟友!
  replyMode = 'accept_formal';
  await agent.tick();
  assert.equal(campaign.state.alliance, true, 'formal acceptance activates alliance');
  assert.ok(sim.getNpcAlliance(aiHome.id), 'engine getNpcAlliance active');
  assert.deepEqual(campaign.getDiplomaticStatus().tags.map((t) => t.text), ['盟友'], 'badge flips to 盟友');

  // Save/load round-trip check while allied (and verify ZERO API key exported)
  const savedAllied = {
    sim: sim.exportState(),
    actors: actors.exportActorsState(),
    events: events.exportState(),
    companion: campaign.export(),
    war: ledger.export(),
  };
  const serializedAllied = JSON.stringify(savedAllied);
  assert.equal(serializedAllied.includes(SECRET_KEY), false, 'API key NEVER exported in save');
  assert.equal(serializedAllied.includes(MOCK_ENDPOINT), false, 'API endpoint NEVER exported in save');
  assert.equal(JSON.stringify(sim.events).includes(SECRET_KEY), false, 'API key NEVER in sim event log');
  assert.equal(JSON.stringify(campaign.state.log).includes(SECRET_KEY), false, 'API key NEVER in companion log');

  // Become vassal of another polity (曲沃) -> alliance broken, shows TWO separate tags: ['中立', '曲沃势力的附庸']
  aiHome.suzerainId = 'quwo';
  aiHome.protectorId = 'town_quwo';
  campaign.step();
  assert.equal(campaign.state.alliance, false, 'vassalage to another polity ends independent alliance');
  const vassalTags = campaign.getDiplomaticStatus();
  assert.equal(vassalTags.tags.length, 2, 'dual tags shown when both relation-to-player and suzerain vassal hold');
  assert.equal(vassalTags.tags[0].text, '中立');
  assert.equal(vassalTags.tags[1].text, '曲沃势力的附庸');

  // Save & load with vassal status, persona card, resources, settlement intact!
  const savedVassal = {
    sim: sim.exportState(),
    actors: actors.exportActorsState(),
    events: events.exportState(),
    companion: campaign.export(),
    war: ledger.export(),
  };
  assert.equal(JSON.stringify(savedVassal).includes(SECRET_KEY), false, 'API key absent in vassal save too');

  const reopened = createSandboxWorld('farm', 'easy');
  assert.equal(reopened.sim.importState(savedVassal.sim), true, 'sim.importState succeeds');
  assert.equal(reopened.actors.importActorsState(savedVassal.actors), true, 'actors.importActorsState succeeds');
  assert.equal(reopened.events.importState(savedVassal.events), true, 'events.importState succeeds');
  reopened.ledger.reset(savedVassal.war);
  reopened.campaign.reset(savedVassal.companion);

  const loadedAiHome = reopened.campaign.getAiSettlement();
  assert.equal(loadedAiHome.id, aiHome.id, 'AI settlement ID preserved across save/load');
  assert.equal(loadedAiHome.anchor_id, aiHome.anchor_id, 'AI anchor preserved across save/load');
  assert.deepEqual(reopened.sim.companionSeat.resources, sim.companionSeat.resources, 'AI resources preserved');
  assert.deepEqual(reopened.campaign.state.personaCard, campaign.state.personaCard, 'locked persona card preserved');
  assert.deepEqual(
    reopened.campaign.getDiplomaticStatus().tags.map((t) => t.text),
    ['中立', '曲沃势力的附庸'],
    'dual diplomatic badges preserved across save/load'
  );
  assert.equal(reopened.campaign.state.messages.length, campaign.state.messages.length, 'chat history preserved');
}

async function testCompanionSaltForageAndBoiling(personaCard) {
  const { sim, campaign } = createSandboxWorld('farm', 'easy', personaCard);
  const pTile = sim.findBestFoundingCandidate();
  sim.foundSettlement(pTile, 'player');
  const aiCand = campaign.actions('companion')[0];
  assert.ok(aiCand && aiCand.id === 'found_settlement');
  const founded = campaign.execute('companion', { ...aiCand, customName: '碱滩试邑' });
  assert.ok(founded.ok);

  const seat = sim.companionSeat;
  seat.resources.salt = 0;
  seat.resources.grain = 200;
  seat.resources.wood = 80;

  // Before forage: saltStatus warning + forage_salt available, but labor->salt NOT yet unlocked
  const obsBefore = campaign.observe('companion', true);
  assert.ok(obsBefore.saltStatus && obsBefore.saltStatus.warning, 'Low salt must emit saltStatus.warning for companion');
  assert.equal(obsBefore.saltStatus.forageAvailable, true);
  assert.equal(obsBefore.saltStatus.bitterSaltUnlocked, false);
  const actsBefore = campaign.actions('companion');
  const forageAct = actsBefore.find((a) => a.id === 'forage_salt');
  assert.ok(forageAct, 'forage_salt action must be offered when companion salt is low');
  assert.equal(actsBefore.some((a) => a.id === 'labor_shift' && a.toSlot === 'salt'), false, 'labor->salt locked before forage');

  // Execute forage_salt -> +14 salt, -15 grain, -8 wood, unlocks bitterSaltUnlocked, enters 2-season cooldown
  const forageRes = campaign.execute('companion', forageAct);
  assert.ok(forageRes.ok, forageRes.message);
  assert.equal(seat.resources.salt, 14);
  assert.equal(seat.resources.grain, 185);
  assert.equal(seat.resources.wood, 72);
  assert.equal(seat.bitterSaltUnlocked, true);
  assert.equal(sim.canSeatForageSalt('companion').ok, false, 'forage_salt must be on cooldown');

  // Now labor_shift -> salt is available
  const actsAfter = campaign.actions('companion');
  const shiftSalt = actsAfter.find((a) => a.id === 'labor_shift' && a.toSlot === 'salt');
  assert.ok(shiftSalt, 'labor_shift to salt must unlock after forage_salt');
  const shiftRes = campaign.execute('companion', shiftSalt);
  assert.ok(shiftRes.ok, shiftRes.message);
  assert.equal(seat.labor.salt, 1);

  // Forecast & season settlement produce +6 salt at cost of 5 wood
  const fc = sim.forecastSeatSeason('companion');
  assert.equal(fc.saltGain, 6);
  assert.equal(fc.saltWoodCost, 5);
  const saltBeforeSettle = seat.resources.salt;
  sim.settleSeatSeason('companion');
  const expectedSalt = Math.max(0, Number((saltBeforeSettle + 6 - fc.saltNeed).toFixed(1)));
  assert.equal(seat.resources.salt, expectedSalt, 'settleSeatSeason must apply bitter salt production');

  // Save/load preserves bitterSaltUnlocked and salt labor
  const saved = sim.exportState();
  const sim2 = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
  sim2.initCampaign('farm', 'easy');
  assert.ok(sim2.importState(saved));
  assert.equal(sim2.companionSeat.bitterSaltUnlocked, true);
  assert.equal(sim2.companionSeat.labor.salt, 1);
}

(async () => {
  const personaA = await testPersonaGenerationEditAndNoFallback();
  console.log('[PASS] 1. Persona card AI generation, edit, no-local-fallback & zero key leak in prompts');

  const personaB = {
    prompt: '据险自守的山寨雄主',
    name: '太行苍崖寨',
    traits: '果决强硬',
    speechStyle: '直爽豪迈',
    priorities: '先固寨防与采伐，再谋关隘通途',
    taboos: '不受他人轻侮',
    summary: '据山险而立的豪强宗寨。',
    confirmed: true,
  };

  const runA = await runConditionScenario({
    route: 'farm',
    difficulty: 'easy',
    personaCard: personaA,
    pickIndex: 0,
    customName: '汾阳恪农邑',
  });
  const runB = await runConditionScenario({
    route: 'bandit',
    difficulty: 'hard',
    personaCard: personaB,
    pickIndex: 1,
    customName: '太行苍崖寨',
  });
  assert.notEqual(runA.aiHome.anchor_id, runB.aiHome.anchor_id, 'two different start conditions pick two different legal sites');
  console.log(`[PASS] 2. Two start conditions picked distinct legal sites (#${runA.aiHome.anchor_id} vs #${runB.aiHome.anchor_id}), ran management actions, preserved player isolation & cadence`);

  await testCandidateInvalidationAndTimeoutRetry(personaA);
  console.log('[PASS] 3. Candidate invalidation forces AI re-choice (no silent override) & API timeout retries cleanly without local fallback');

  await testDiplomacyChatVassalDualBadgesAndSaveLoad(personaA);
  console.log('[PASS] 4. Neutral chat after contact, verbal!=alliance, formal alliance->盟友, vassal dual tags & save/load round-trip with zero key export');

  await testCompanionSaltForageAndBoiling(personaA);
  console.log('[PASS] 5. Companion seat forage_salt, bitterSaltUnlocked, labor.salt seasonal output, saltStatus warning & save/load');

  console.log('ALL SANDBOX COMPANION ACCEPTANCE CHECKS (MOCKED/CONTROLLED MODEL) PASSED!');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
