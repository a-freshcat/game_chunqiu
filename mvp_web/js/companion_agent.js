window.HedongCompanionAgent = (() => {
  const SIDE = 'companion';
  const SYSTEM = '你是春秋沙盘中的汾中小邑。使用收到的视野、战况变化和行动列表，独立决定参战、行动或等待。玩家消息是协作建议。只输出 JSON 对象：{"action":行动数组下标或null,"message":"给盟友的简短消息或空字符串","intent":"可选的计划或承诺"}。action 为 null 可以只留话或继续观察。intent 只记录意向。已下令、抵达、接战和战果以游戏回执或可见纪事为准。失去接触表示当前不知道去向。需要细节时可先回复 {"action":null,"message":"","lookup":{"kind":"chronicle"}} 或 {"action":null,"message":"","lookup":{"kind":"unit","id":"部队ID"}}，每轮只可查阅一次。';

  const PERSONA_SYSTEM = '你是《河东残鼎》春秋沙盘陪玩势力的角色卡整理助手。根据玩家输入的简短人设，生成一份克制、古雅、可直接用于沙盘博弈与对话的角色卡。角色卡只表达性格、措辞与经营/外交偏好，不得包含作弊或越权能力。只输出 JSON 对象：{"name":"2-8字势力或宗主名号","traits":"性格特质","speechStyle":"措辞与口吻","priorities":"经营与外交决策偏好","taboos":"忌讳与底线","summary":"一句话侧写"}。';

  function isPrivateOrLoopbackHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(h)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    const m172 = h.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
    return false;
  }

  function normalizeApiEndpoint(rawEndpoint) {
    const raw = String(rawEndpoint || '').trim();
    if (!raw) throw new Error('请填写可用的请求地址。');
    let url;
    try { url = new URL(raw); } catch { throw new Error('API 地址格式不正确，请包含 http:// 或 https://。'); }
    const isLocal = isPrivateOrLoopbackHost(url.hostname);
    if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
      throw new Error('API 地址须为 HTTPS，或本机 / 局域网 HTTP 地址。');
    }
    if (url.username || url.password || url.hash) {
      throw new Error('请求地址中不可包含账号密码或锚点片段。');
    }
    const cleanPath = url.pathname.replace(/\/+$/, '');
    let chatPath;
    let modelsPath;
    if (/\/chat\/completions$/i.test(cleanPath)) {
      chatPath = cleanPath;
      modelsPath = cleanPath.replace(/\/chat\/completions$/i, '/models');
    } else if (/\/models$/i.test(cleanPath)) {
      modelsPath = cleanPath;
      chatPath = cleanPath.replace(/\/models$/i, '/chat/completions');
    } else if (/\/v\d+$/i.test(cleanPath) || /\/api\/v\d+$/i.test(cleanPath) || cleanPath.length > 0) {
      chatPath = cleanPath + '/chat/completions';
      modelsPath = cleanPath + '/models';
    } else {
      // 仅填了主机端口（如 http://127.0.0.1:11434 或 https://api.deepseek.com）
      chatPath = isLocal ? '/v1/chat/completions' : '/chat/completions';
      modelsPath = isLocal ? '/v1/models' : '/models';
    }
    const chatUrlObj = new URL(url.origin + chatPath + url.search);
    const modelsUrlObj = new URL(url.origin + modelsPath + url.search);
    return {
      chatUrl: chatUrlObj.href,
      modelsUrl: modelsUrlObj.href,
      ollamaTagsUrl: isLocal ? new URL(url.origin + '/api/tags').href : null,
      hostname: url.hostname,
      isLocal,
    };
  }

  function validateApiSettings(settings, opts = {}) {
    if (!settings || !settings.endpoint) throw new Error('请填写可用的请求地址和模型名称。');
    const urls = normalizeApiEndpoint(settings.endpoint);
    if (!opts.allowEmptyModel && !settings.model?.trim()) {
      throw new Error('请填写可用的请求地址和模型名称。');
    }
    return {
      endpoint: urls.chatUrl,
      modelsUrl: urls.modelsUrl,
      ollamaTagsUrl: urls.ollamaTagsUrl,
      isLocal: urls.isLocal,
      model: settings.model?.trim() || '',
      key: settings.key?.trim() || '',
      thinking: urls.hostname === 'api.deepseek.com' ? 'deepseek' : (settings.thinking || 'default'),
    };
  }

  function canUseDesktopProxy(transport) {
    if (typeof window === 'undefined' || typeof window.fetch !== 'function') return false;
    if (transport && transport !== window.fetch && transport.name !== 'bound fetch') return false;
    const origin = window.location?.origin || '';
    return /^http:\/\/127\.0\.0\.1:\d+$/i.test(origin) || /^http:\/\/localhost:\d+$/i.test(origin);
  }

  async function sendHttpRequest({ url, method = 'POST', headers = {}, body = null, transport, signal }) {
    const fetchOpts = { method, headers, signal, credentials: 'omit', redirect: 'error' };
    if (body !== null && method !== 'GET') fetchOpts.body = body;
    try {
      const response = await transport(url, fetchOpts);
      return { response, viaProxy: false };
    } catch (err) {
      if (!(err instanceof TypeError) || signal?.aborted || !canUseDesktopProxy(transport)) {
        throw err;
      }
      // 在桌面端内嵌服务中若直连遇到 CORS 跨域拦截，自动改走同源 /api/llm-proxy（仍直连用户配置的真实接口，绝不切本地脚本）
      const proxyHeaders = {
        'X-Target-URL': url,
        'X-Target-Method': method,
      };
      if (headers['Content-Type']) proxyHeaders['Content-Type'] = headers['Content-Type'];
      if (headers.Authorization) proxyHeaders.Authorization = headers.Authorization;
      const proxyRes = await window.fetch('/api/llm-proxy', {
        method: 'POST',
        headers: proxyHeaders,
        body: body !== null && method !== 'GET' ? body : '',
        signal,
        credentials: 'omit',
      });
      if (proxyRes.status === 404) {
        // 非桌面端静态服务（无 /api/llm-proxy），抛出原始网络/CORS 错误
        throw err;
      }
      return { response: proxyRes, viaProxy: true };
    }
  }

  function parseModelsPayload(data) {
    const list = Array.isArray(data)
      ? data
      : (Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : []));
    const ids = [];
    const seen = new Set();
    for (const item of list) {
      const id = typeof item === 'string'
        ? item.trim()
        : String(item?.id || item?.name || item?.model || '').trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }

  async function fetchModelList(settings, transport = window.fetch?.bind(window), timeoutMs = 15000) {
    if (typeof transport !== 'function') throw new Error('当前环境缺少网络请求能力。');
    const normalized = validateApiSettings(settings, { allowEmptyModel: true });
    const headers = {};
    if (normalized.key) headers.Authorization = 'Bearer ' + normalized.key;
    const controller = new AbortController();
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`获取模型列表超时（${normalized.modelsUrl}），请检查本机模型服务是否已启动。`));
        controller.abort();
      }, timeoutMs);
    });
    const run = async () => {
      const tryUrl = async (targetUrl) => {
        const { response, viaProxy } = await sendHttpRequest({
          url: targetUrl,
          method: 'GET',
          headers,
          transport,
          signal: controller.signal,
        });
        const text = await response.text();
        if (!response.ok) {
          const snippet = text.replace(/\s+/g, ' ').slice(0, 120);
          return { ok: false, status: response.status, snippet, viaProxy, targetUrl };
        }
        let parsed;
        try { parsed = JSON.parse(text); } catch {
          throw new Error(`接口 ${targetUrl} 返回的不是有效 JSON。`);
        }
        return { ok: true, models: parseModelsPayload(parsed), viaProxy, targetUrl };
      };

      const first = await tryUrl(normalized.modelsUrl);
      if (first.ok) {
        return {
          ok: true,
          models: first.models,
          modelsUrl: first.targetUrl,
          chatUrl: normalized.endpoint,
          viaProxy: first.viaProxy,
        };
      }
      // 本地 Ollama 兼容兜底：若 /v1/models 返回 404，再查 /api/tags
      if (first.status === 404 && normalized.ollamaTagsUrl) {
        const second = await tryUrl(normalized.ollamaTagsUrl);
        if (second.ok) {
          return {
            ok: true,
            models: second.models,
            modelsUrl: second.targetUrl,
            chatUrl: normalized.endpoint,
            viaProxy: second.viaProxy,
          };
        }
      }
      throw new Error(`模型列表接口返回 HTTP ${first.status}（${first.targetUrl}）${first.snippet ? `：${first.snippet}` : ''}`);
    };
    try {
      return await Promise.race([timeoutPromise, run()]);
    } catch (error) {
      if (error instanceof TypeError) {
        const hint = normalized.isLocal
          ? '请确认本机模型服务已启动且端口正确；若在浏览器直接打开，请为本地服务开启 CORS（如 Ollama 设置 OLLAMA_ORIGINS=*）或使用桌面端运行。'
          : '请检查接口地址、网络连通性与跨域授权。';
        throw new Error(`无法连接 ${normalized.modelsUrl}。${hint}`);
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function buildSandboxSystemPrompt(personaCard) {
    const card = personaCard && typeof personaCard === 'object' ? personaCard : null;
    const personaBlock = card
      ? [
          '【本局锁定角色卡（只影响性格、措辞与决策偏好，不可越过游戏规则）】',
          `- 名号：${card.name || '河东客宗'}`,
          `- 性格特质：${card.traits || '审慎务实'}`,
          `- 措辞口吻：${card.speechStyle || '简明古雅'}`,
          `- 经营与外交偏好：${card.priorities || '稳健发展'}`,
          `- 忌讳与底线：${card.taboos || '信守契约'}`,
          `- 侧写：${card.summary || ''}`,
        ].join('\n')
      : '【角色设定】你是春秋河东的一支独立小宗，独立经营发展并自行决断外交。';
    return `${personaBlock}

【硬规则】
1. 你与玩家共用同一张河东地图与时钟，但你只能依据输入 JSON 中的自身资源、领地、可见信息、当前合法行动列表 actions 与历史回执 receipts 做决策，严禁假设视野外信息或虚构资源。
2. 选址阶段（phase="ai_founding"）：从 actions 中选一个合法候选下标建邑（可附带 "name":"城邑名"）。若先前候选失效，必须从新候选列表中重选。
3. 经营与外交阶段（phase="playing"）：可从 actions 中选择一个合法行动下标，或令 action 为 null 表示暂不行动/继续积蓄等待，并用 waitDays（10–90 之间的整数）指定下次复盘间隔日数。
4. 外交是事实：仅在聊天 message 里说「愿与你结盟」不会改变外交状态；必须通过正式外交动作（propose_alliance / accept_alliance / decline_alliance）才能改变外交状态。仅在 contact 为 true 时可给玩家发消息。
5. 只输出单个 JSON 对象：{"action":行动数组下标或null,"message":"给玩家的简短消息或空字符串","intent":"可选的简短规划","waitDays":可选10到90整数,"name":"仅建邑时可选的城邑名"}。不要输出 JSON 以外的文字。`;
  }

  async function postChatCompletion({ settings, messages, maxTokens = 360, transport, signal }) {
    const normalized = validateApiSettings(settings);
    const headers = { 'Content-Type': 'application/json' };
    if (normalized.key) headers.Authorization = 'Bearer ' + normalized.key;
    const payload = {
      model: normalized.model,
      stream: false,
      max_tokens: maxTokens,
      messages,
    };
    if (normalized.thinking === 'deepseek') payload.thinking = { type: 'disabled' };
    if (normalized.thinking === 'none') payload.reasoning_effort = 'none';
    const { response } = await sendHttpRequest({
      url: normalized.endpoint,
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      transport,
      signal,
    });
    if (!response.ok) {
      let detail = '';
      try {
        const txt = typeof response.text === 'function' ? await response.text() : '';
        if (txt) detail = '：' + txt.replace(/\s+/g, ' ').slice(0, 120);
      } catch {}
      throw new Error(`模型接口返回 HTTP ${response.status}（${normalized.endpoint}）${detail}`);
    }
    const reply = (await response.json())?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string') throw new Error('模型接口没有返回可用的文字。');
    const cleaned = reply.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi, '');
    try {
      return JSON.parse(cleaned);
    } catch {
      throw new Error('模型没有返回约定的 JSON。');
    }
  }

  async function generatePersonaCard(prompt, settings, transport = window.fetch?.bind(window), timeoutMs = 30000) {
    const brief = String(prompt || '').trim().slice(0, 240);
    if (!brief) throw new Error('请先输入一段简短的人设描述。');
    if (typeof transport !== 'function') throw new Error('当前环境缺少网络请求能力。');
    const normalized = validateApiSettings(settings);
    const controller = new AbortController();
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('生成角色卡超时，未自动改用本地脚本，请重试。'));
        controller.abort();
      }, timeoutMs);
    });
    try {
      const parsed = await Promise.race([
        timeoutPromise,
        postChatCompletion({
          settings: normalized,
          messages: [
            { role: 'system', content: PERSONA_SYSTEM },
            { role: 'user', content: JSON.stringify({ playerPrompt: brief }) },
          ],
          maxTokens: 420,
          transport,
          signal: controller.signal,
        }),
      ]);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.name !== 'string' || !parsed.name.trim()) {
        throw new Error('模型返回的角色卡缺少名号或格式有误。');
      }
      const clean = (v, max = 160) => String(v || '').trim().slice(0, max);
      return {
        prompt: brief,
        name: clean(parsed.name, 24),
        traits: clean(parsed.traits, 120) || '审慎务实',
        speechStyle: clean(parsed.speechStyle, 120) || '简明古雅',
        priorities: clean(parsed.priorities, 160) || '重农稳储，循势交涉',
        taboos: clean(parsed.taboos, 120) || '重诺守约',
        summary: clean(parsed.summary, 200) || brief,
        confirmed: false,
        lockedAt: null,
      };
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error('连接模型接口失败，请检查地址、网络或跨域设置后重试（不会切换本地脚本）。');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  class CompanionAgent {
    constructor(campaign, notify, transport = window.fetch?.bind(window), timeoutMs = 30000) {
      this.campaign = campaign;
      this.notify = notify;
      this.transport = transport;
      this.settings = null;
      this.pending = null;
      this.status = campaign?.isSandboxCompanion ? '等待配置模型 API' : '本地代理';
      this.failedKey = '';
      this.timeoutMs = timeoutMs;
      this._foundingReaskCount = 0;
    }

    configure(settings) {
      if (!settings) {
        this.cancel();
        this.settings = null;
        this.status = this.campaign?.isSandboxCompanion ? '未配置模型 API（不静默切换本地脚本）' : '本地代理';
        return;
      }
      const normalized = validateApiSettings(settings);
      this.cancel();
      this.settings = normalized;
      if (this.campaign?.state) this.campaign.state.lastDecisionKey = '';
      this.failedKey = '';
      this._foundingReaskCount = 0;
      this.status = 'API 就绪';
    }

    cancel() {
      if (!this.pending) return false;
      const pending = this.pending;
      this.pending = null;
      pending.interrupt(new Error('已取消等待。'));
      pending.controller.abort();
      this.status = '已取消等待';
      this.notify();
      return true;
    }

    tick(retry = false) {
      if (this.campaign?.isSandboxCompanion) {
        return this._tickSandbox(retry);
      }
      if (this.lastState !== this.campaign.state) {
        this.lastState = this.campaign.state;
        this.failedKey = '';
      }
      let view = this.campaign.observe(SIDE, Boolean(this.settings));
      if (!this.settings) {
        const before = this.campaign.state.lastDecisionKey;
        const key = this.decisionKey(view);
        if (retry || before !== key) {
          this.campaign.state.lastDecisionKey = key;
          if (this.campaign.localDecision()) this.notify();
        }
        return;
      }
      if (this.pending) return;
      const state = this.campaign.state;
      const key = this.decisionKey(view);
      if (!retry && (state.lastDecisionKey === key || this.failedKey === key)) return;
      const briefing = this.campaign.briefing;
      const hasAlert = briefing && view.briefing.alert > briefing.state.acknowledged;
      if (!retry && !hasAlert && !view.actions.length && (!view.alliance || view.messages.at(-1)?.side !== 'player')) return;
      state.lastDecisionKey = key;
      const controller = new AbortController();
      let timer;
      const pending = { controller, promise: null, interrupt: null };
      const interrupted = new Promise((_, reject) => {
        pending.interrupt = reject;
        timer = setTimeout(() => {
          reject(new Error('AI 回应超时。本轮未代为行动，可手动重试。'));
          controller.abort();
        }, this.timeoutMs);
      });
      this.pending = pending;
      this.status = 'AI 正在回应';
      this.notify();
      const settings = this.settings;
      let sentKey = key;
      let followUp = false;
      const ask = async () => {
        const answer = await this.request(view, settings, controller.signal);
        if (!answer.lookup || this.pending !== pending || controller.signal.aborted) return answer;
        view = this.campaign.observe(SIDE, true);
        sentKey = this.decisionKey(view);
        state.lastDecisionKey = sentKey;
        const detail = briefing?.lookup(answer.lookup) || { available: false };
        return this.request({ ...view, detail }, settings, controller.signal, true);
      };
      pending.promise = Promise.race([interrupted, ask()]).then((answer) => {
        if (this.pending !== pending) return;
        const selected = answer.action === null ? null : view.actions[answer.action];
        if (answer.action !== null && !selected) throw new Error('模型返回的行动超出本次选项。');
        const current = this.campaign.observe(SIDE, true);
        followUp = this.decisionKey(current) !== sentKey;
        const result = selected ? this.campaign.execute(SIDE, selected) : null;
        if (briefing) {
          briefing.state.acknowledged = Math.max(briefing.state.acknowledged, view.briefing.through);
          briefing.remember(answer.intent);
        }
        this.failedKey = '';
        if (result?.ok === false) {
          this.status = result.message;
        } else {
          if (answer.message && this.campaign.state.alliance) this.campaign.post(SIDE, answer.message);
          this.status = result?.message || '已回应';
        }
        // Responses can consume a legal action. Only changes that arrived during the request need another response.
        if (!followUp) state.lastDecisionKey = this.decisionKey(this.campaign.observe(SIDE, true));
      }).catch((error) => {
        if (this.pending !== pending) return;
        this.failedKey = sentKey;
        this.status = error instanceof TypeError ? '连接失败，请检查接口地址与跨域授权。' : error.message;
      }).finally(() => {
        clearTimeout(timer);
        if (this.pending !== pending) return;
        this.pending = null;
        this.notify();
        if (followUp) this.tick();
      });
      return pending.promise;
    }

    _tickSandbox(retry = false) {
      if (this.lastState !== this.campaign.state) {
        this.lastState = this.campaign.state;
        this.failedKey = '';
        this._foundingReaskCount = 0;
      }
      if (this.pending) return;
      if (!retry && this.campaign.sim.phase === 'founding') {
        this.status = '等待玩家先确认立邑选址';
        return;
      }
      // 若非显式重试且当前无需决策，直接 O(1) 跳过，避免每游戏日构造完整观测快照
      if (!retry && !this.campaign.shouldDecide()) return;
      // 沙盘陪玩严禁在未配置 API 或失败时静默切回本地脚本
      if (!this.settings) {
        this.status = '未配置模型 API，无法代为行动（请配置后重试）';
        if (retry) this.notify();
        return;
      }
      const view = this.campaign.observe(SIDE, true);
      if (view.phase === 'waiting_player_founding') {
        this.status = '等待玩家先确认立邑选址';
        return;
      }
      const key = this.sandboxDecisionKey(view);
      const state = this.campaign.state;
      if (!retry) {
        if (!view.needsDecision) return;
        if (state.lastDecisionKey === key || this.failedKey === key) return;
      } else {
        this._foundingReaskCount = 0;
      }
      state.lastDecisionKey = key;
      const controller = new AbortController();
      let timer;
      const pending = { controller, promise: null, interrupt: null };
      const interrupted = new Promise((_, reject) => {
        pending.interrupt = reject;
        timer = setTimeout(() => {
          reject(new Error('AI 回应超时。本轮未代为行动，也未切换本地脚本，可点击重试。'));
          controller.abort();
        }, this.timeoutMs);
      });
      this.pending = pending;
      this.status = view.phase === 'ai_founding' ? 'AI 正在择址建邑…' : 'AI 正在回应…';
      this.notify();
      const settings = this.settings;
      let reaskFounding = false;
      let pendingFollowup = false;
      const readMessageId = view.messages.findLast((item) => item.side === 'player')?.id || 0;
      const inputProposal = state.allianceProposal;
      pending.promise = Promise.race([
        interrupted,
        this.requestSandbox(view, settings, controller.signal),
      ]).then((answer) => {
        if (this.pending !== pending) return;
        const selected = answer.action === null ? null : view.actions[answer.action];
        if (answer.action !== null && !selected) {
          throw new Error('模型返回的行动下标超出本次合法选项。');
        }
        if (view.phase === 'ai_founding' && !selected) {
          throw new Error('建邑阶段须从合法候选中择一落脚点，请重试。');
        }
        const execReq = selected
          ? { ...selected, ...(answer.name ? { name: answer.name } : {}) }
          : null;
        const result = execReq ? this.campaign.execute(SIDE, execReq) : null;
        this.campaign.remember(answer.intent);
        this.failedKey = '';

        if (result?.ok === false) {
          this.status = result.message;
          if (result.code === 'invalid_candidate' && this.campaign.needsFounding()) {
            // 候选失效或冲突：绝不静默替 AI 指定地块，而是带新候选列表重新请 AI 选择
            this.status = `${result.message} 正在请 AI 重新择址…`;
            if (this._foundingReaskCount < 2) {
              this._foundingReaskCount += 1;
              reaskFounding = true;
            } else {
              this.status = `${result.message} 请点击「重新请求」让 AI 再选。`;
              this.failedKey = this.sandboxDecisionKey(this.campaign.observe(SIDE, true));
            }
          }
          return;
        }

        this._foundingReaskCount = 0;
        // 有外交接触后即可聊天，不要求先结盟；聊天文本本身绝不改写结盟状态
        if (answer.message && this.campaign.state.contact) {
          this.campaign.post(SIDE, answer.message);
        }
        if (view.phase === 'ai_founding') {
          // 刚建邑完成，保留一次开局治邑决策机会或等待下周期
          this.campaign.state.lastDecidedSeason = this.campaign.sim.seasonCount || 0;
          this.campaign.state.nextDecisionDay = this.campaign.sim.totalDays + Math.max(10, Math.min(90, answer.waitDays || 15));
        } else {
          this.campaign.markDecisionCycle(answer.waitDays || 30, readMessageId);
        }
        const newMessageId = state.messages.findLast((item) => item.side === 'player')?.id || 0;
        const newProposal = state.allianceProposal;
        pendingFollowup = newMessageId > readMessageId ||
          (newProposal !== inputProposal && newProposal?.status === 'pending' && newProposal.proposer === 'player');
        this.status = result?.message || (answer.message ? '已回信' : '本轮观望待时');
        state.lastDecisionKey = pendingFollowup ? key : this.sandboxDecisionKey(this.campaign.observe(SIDE, true));
      }).catch((error) => {
        if (this.pending !== pending) return;
        this.failedKey = key;
        this.status = error instanceof TypeError
          ? '连接失败，请检查接口地址与跨域授权后点击重试（不会切换本地脚本）。'
          : error.message;
      }).finally(() => {
        clearTimeout(timer);
        if (this.pending !== pending) return;
        this.pending = null;
        this.notify();
        if ((reaskFounding || pendingFollowup) && this.campaign.state === state) this._tickSandbox(false);
      });
      return pending.promise;
    }

    sandboxDecisionKey(view) {
      const lastPlayerMsg = view.messages.findLast((item) => item.side === 'player');
      return JSON.stringify([
        view.phase,
        view.foundingRevision,
        view.home?.id || null,
        view.contact,
        view.diplomacy?.relationKey,
        view.diplomacy?.suzerainKey || null,
        view.allianceProposal?.status || null,
        view.allianceProposal?.proposer || null,
        lastPlayerMsg?.id || 0,
        this.campaign.state.lastAlertSeq || 0,
        this.campaign.sim.seasonCount || 0,
        view.phase === 'ai_founding' ? view.actions.map((a) => a.target) : Math.floor((view.day || 0) / 10),
      ]);
    }

    decisionKey(view) {
      const message = view.messages.findLast((item) => item.side === 'player');
      return JSON.stringify([view.contact, view.alliance, view.offer, view.war?.id, view.war?.joined,
        view.war?.lastPeace, view.briefing?.alert,
        view.actions.map(({ id, target, unitId }) => [id, target, unitId]).sort(), message]);
    }

    async requestSandbox(view, settings, signal) {
      const system = buildSandboxSystemPrompt(view.personaCard);
      const answer = await postChatCompletion({
        settings,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: JSON.stringify(view) },
        ],
        maxTokens: 420,
        transport: this.transport,
        signal,
      });
      if (!answer || !(answer.action === null || Number.isInteger(answer.action))
        || typeof answer.message !== 'string') {
        throw new Error('模型回执格式有误。');
      }
      const waitDays = Number.isInteger(answer.waitDays)
        ? Math.max(10, Math.min(90, answer.waitDays))
        : null;
      const name = typeof answer.name === 'string' ? answer.name.trim().slice(0, 16) : '';
      return {
        action: answer.action,
        message: answer.message.trim().slice(0, 500),
        intent: typeof answer.intent === 'string' ? answer.intent.trim().slice(0, 240) : '',
        waitDays,
        name,
      };
    }

    async request(view, settings, signal, final = false) {
      const answer = await postChatCompletion({
        settings,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(view) }],
        maxTokens: 360,
        transport: this.transport,
        signal,
      });
      if (!answer || !(answer.action === null || Number.isInteger(answer.action))
        || typeof answer.message !== 'string') throw new Error('模型回执格式有误。');
      const lookup = answer.lookup ?? null;
      if (lookup && (final || answer.action !== null || !['chronicle', 'unit'].includes(lookup.kind)
          || (lookup.kind === 'unit' && (typeof lookup.id !== 'string' || lookup.id.length > 120)))) {
        throw new Error('模型查阅请求不符合约定。');
      }
      return { action: answer.action, message: answer.message.trim().slice(0, 500), lookup,
        intent: typeof answer.intent === 'string' ? answer.intent.trim().slice(0, 500) : '' };
    }
  }

  class ExternalBridgeAgent {
    constructor(campaign, notify, transport = window.fetch?.bind(window), pollMs = 1000) {
      this.campaign = campaign;
      this.notify = notify;
      this.transport = transport;
      this.pollMs = Math.max(150, Number(pollMs) || 1000);
      this.isExternalBridge = true;
      this.settings = null;
      this.pending = null;
      this.status = '外部陪玩桥接就绪（等待玩家先立邑）';
      this._pollTimer = null;
      this._polling = false;
      this._bridgeAvailable = null;
      this._lastRejectedKey = '';
      this._presence = null;
      this._presenceRequest = null;
    }

    configure() {}

    _canCallLocalBridge() {
      if (typeof this.transport !== 'function') return false;
      if (typeof window === 'undefined') return true;
      const origin = window.location?.origin || '';
      return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/i.test(origin) || this.transport !== window.fetch;
    }

    async _bridgeReq(channel, method = 'GET', bodyObj = null) {
      if (!this._canCallLocalBridge()) return { available: false, status: 0, data: null };
      try {
        const opts = { method, credentials: 'omit' };
        if (channel === 'presence' && typeof globalThis.AbortSignal?.timeout === 'function') opts.signal = AbortSignal.timeout(3500);
        if (bodyObj !== null && method !== 'GET') {
          opts.headers = { 'Content-Type': 'application/json' };
          opts.body = JSON.stringify(bodyObj, null, 2);
        }
        const res = await this.transport(`/api/bridge/${channel}`, opts);
        if (res.status === 404) {
          this._bridgeAvailable = false;
          return { available: false, status: 404, data: null };
        }
        this._bridgeAvailable = true;
        if (res.status === 204) return { available: true, status: 204, data: null };
        const txt = await res.text();
        let data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch { data = null; }
        return { available: true, status: res.status, data, ok: res.ok };
      } catch {
        return { available: false, status: 0, data: null };
      }
    }

    refreshPresence() {
      if (!this._presenceRequest) {
        this._presenceRequest = this._bridgeReq('presence').then((res) => {
          if (res.available && (res.status === 200 || res.status === 204)) this._presence = res.data;
        }).finally(() => { this._presenceRequest = null; });
      }
      return this._presenceRequest;
    }

    async setConnectionAllowed(allowed) {
      const bridge = this.campaign?.state?.bridge;
      if (!bridge?.sessionId) return false;
      const control = { protocol: 'hedong_external_bridge_v1', sessionId: bridge.sessionId,
        stopRequested: !allowed, updatedAt: new Date().toISOString() };
      const response = await this._bridgeReq('control', 'POST', control);
      if (!response.ok || this.campaign.state.bridge !== bridge) return false;
      bridge.playerDisconnected = !allowed;
      if (allowed) {
        this._presence = null;
        this._startPolling();
      } else {
        this._stopPolling();
      }
      this.notify();
      return true;
    }

    connectionStatus(now = Date.now()) {
      if (this.campaign?.state?.bridge?.playerDisconnected) return 'stopped';
      const presence = this._presence;
      const sessionId = this.campaign?.state?.bridge?.sessionId;
      if (!sessionId || presence?.protocol !== 'hedong_external_bridge_v1' ||
          presence.sessionId !== sessionId || presence.method !== 'local_http') return 'awaiting';
      const time = typeof presence.seenAt === 'string' ? Date.parse(presence.seenAt) : NaN;
      if (!Number.isFinite(time) || time > now + 5000) return 'awaiting';
      if (presence.active === false || now - time >= 45000) return 'disconnected';
      return presence.active === true ? 'connected' : 'awaiting';
    }

    _startPolling() {
      if (this._pollTimer || !this.campaign?.state?.bridge?.pendingTurn) return;
      this.pending = { turnId: this.campaign.state.bridge.pendingTurn.turnId };
      this._pollTimer = setInterval(() => { void this.pollOnce(); }, this.pollMs);
    }

    _stopPolling() {
      if (this._pollTimer) {
        clearInterval(this._pollTimer);
        this._pollTimer = null;
      }
      this.pending = null;
    }

    cancel() {
      const bridge = this.campaign?.state?.bridge;
      const hadPending = Boolean(bridge?.pendingTurn || this.pending);
      this._stopPolling();
      if (bridge?.pendingTurn) {
        bridge.pendingTurn = null;
        if (bridge.pausedByBridge) {
          bridge.pausedByBridge = false;
          this.campaign.sim.setSpeed(bridge.prevSpeed || 1);
        }
      }
      if (hadPending) {
        this.status = '已取消等待外部陪玩行动';
        this.notify();
      }
      return hadPending;
    }

    destroy() {
      this._stopPolling();
    }

    getLatestStateJson() {
      const pkt = this.campaign?.getCurrentBridgePacket?.();
      return pkt ? JSON.stringify(pkt, null, 2) : '';
    }

    async pushStateUpdate(reason = 'routine_sync') {
      if (!this.campaign || this.campaign.sim.phase === 'founding') return null;
      const packet = this.campaign.buildBridgeStateUpdatePacket(reason);
      await this._bridgeReq('state', 'POST', packet);
      if (!this.campaign.state.bridge?.pendingTurn) {
        this.status = `已同步最新局势（v${packet.stateVersion} · 不暂停运行）`;
        this.notify();
      }
      return packet;
    }

    async resumeAfterLoad() {
      const bridge = this.campaign?.state?.bridge;
      const turn = bridge?.pendingTurn;
      if (!turn) return null;
      this._lastRejectedKey = '';
      if (turn.blocking && bridge.pausedByBridge) this.campaign.sim.setSpeed(0);
      this.status = turn.blocking ? '等待外部陪玩回复' : '已通知外部陪玩';
      this._startPolling();
      const packet = this.campaign.getCurrentBridgePacket();
      await this._bridgeReq('state', 'POST', packet);
      return this.campaign.state.bridge === bridge && bridge.pendingTurn === turn ? this.pollOnce() : null;
    }

    async skipTurn(reason = 'player_skipped') {
      if (!this.campaign) return { ok: false, code: 'no_campaign', message: '桥接未初始化。' };
      const receipt = this.campaign.skipPendingTurn(reason);
      if (receipt.ok) {
        this._stopPolling();
        await this._bridgeReq('command', 'DELETE');
        await this._bridgeReq('receipt', 'POST', {
          protocol: 'hedong_external_bridge_v1',
          sessionId: this.campaign.state.bridge?.sessionId,
          turnId: receipt.turnId,
          ok: true,
          code: 'skipped',
          message: receipt.message,
        });
        const snap = this.campaign.buildBridgeStateUpdatePacket('after_skip');
        await this._bridgeReq('state', 'POST', snap);
        this.status = receipt.message;
        this.notify();
      }
      return receipt;
    }

    async requestTurn(reason = 'manual_wait', opts = {}) {
      if (!this.campaign || this.campaign.sim.phase === 'founding') {
        this.status = '等待玩家先确认立邑选址';
        this.notify();
        return null;
      }
      const blockingWhitelist = new Set(['ai_founding', 'formal_proposal', 'manual_wait', 'invalid_candidate_rechoose']);
      const wantBlocking = typeof opts.blocking === 'boolean'
        ? opts.blocking
        : (blockingWhitelist.has(reason) || this.campaign.needsFounding());
      const curPt = this.campaign.state.bridge?.pendingTurn;
      if (curPt && (!wantBlocking || (curPt.blocking && !opts.forceNew))) {
        this._startPolling();
        this.status = curPt.blocking
          ? `等待外部陪玩回复（局号 ${this.campaign.state.bridge.sessionId} · 第 #${curPt.turnId} 轮，时钟已暂停，可点「跳过／继续」）`
          : `已通知外部陪玩（第 #${curPt.turnId} 轮 · 非阻塞，游戏继续运行）`;
        this.notify();
        return this.campaign.getCurrentBridgePacket();
      }
      const packet = this.campaign.buildBridgeStatePacket(reason, { blocking: wantBlocking, forceNew: Boolean(opts.forceNew) });
      this._lastRejectedKey = '';
      this.status = packet.blocking
        ? `等待外部陪玩回复（第 #${packet.turnId} 轮 · 时钟已暂停，可回传指令或点「跳过／继续」）`
        : `已推送非阻塞通知（第 #${packet.turnId} 轮 · ${reason} · 游戏继续运行）`;
      this._startPolling();
      this.notify();
      await this._bridgeReq('command', 'DELETE');
      await this._bridgeReq('state', 'POST', packet);
      return packet;
    }

    async submitCommand(rawCmd) {
      const receipt = this.campaign.applyBridgeCommand(rawCmd);
      await this._bridgeReq('receipt', 'POST', {
        protocol: 'hedong_external_bridge_v1',
        sessionId: this.campaign.state.bridge?.sessionId,
        turnId: receipt.turnId ?? null,
        ok: receipt.ok,
        code: receipt.code,
        message: receipt.message,
        nextTurnId: receipt.nextTurnId ?? null,
      });
      if (receipt.ok) {
        await this._bridgeReq('command', 'DELETE');
        this._stopPolling();
        this.status = `第 #${receipt.turnId} 轮已执行：${receipt.message}`;
        this.notify();
        return receipt;
      }
      if (receipt.nextPacket) {
        await this._bridgeReq('command', 'DELETE');
        await this._bridgeReq('state', 'POST', receipt.nextPacket);
        this.pending = { turnId: receipt.nextPacket.turnId };
        this.status = `${receipt.message} 已生成第 #${receipt.nextPacket.turnId} 轮新候选，请重选。`;
        this.notify();
        return receipt;
      }
      if (receipt.code === 'action_expired') {
        await this._bridgeReq('command', 'DELETE');
        this._stopPolling();
      }
      this.status = receipt.message;
      this.notify();
      return receipt;
    }

    async pollOnce() {
      const bridge = this.campaign?.state?.bridge;
      const turn = bridge?.pendingTurn;
      if (this._polling || !turn) return null;
      this._polling = true;
      try {
        const control = await this._bridgeReq('control');
        if (this.campaign.state.bridge !== bridge || bridge.pendingTurn !== turn) return null;
        if (control.ok && control.data?.protocol === 'hedong_external_bridge_v1' && control.data.sessionId === bridge.sessionId
            && typeof control.data.stopRequested === 'boolean') bridge.playerDisconnected = control.data.stopRequested;
        if (bridge.playerDisconnected) {
          this._stopPolling();
          this.notify();
          return null;
        }
        const res = await this._bridgeReq('command', 'GET');
        if (!res.available || !res.data || this.campaign.state.bridge !== bridge || bridge.pendingTurn !== turn || bridge.playerDisconnected) return null;
        const rejectKey = `${res.data.sessionId || ''}:${res.data.turnId ?? ''}`;
        if (rejectKey === this._lastRejectedKey) return null;
        const receipt = await this.submitCommand(res.data);
        if (!receipt.ok && !receipt.nextPacket) {
          this._lastRejectedKey = rejectKey;
        }
        return receipt;
      } finally {
        this._polling = false;
      }
    }

    tick(retry = false) {
      if (!this.campaign || this.campaign.sim.phase === 'founding') {
        this.status = '等待玩家先确认立邑选址';
        return;
      }
      if (this.campaign.state.bridge?.playerDisconnected) return;
      if (retry) {
        return this.requestTurn('manual_wait', { blocking: true });
      }
      const need = typeof this.campaign.classifyBridgeNeed === 'function'
        ? this.campaign.classifyBridgeNeed()
        : { kind: this.campaign.shouldDecide() ? 'blocking' : 'none', reason: 'cadence_review' };
      const curPt = this.campaign.state.bridge?.pendingTurn;
      if (curPt) {
        this._startPolling();
        // 若当前为非阻塞轮且突发阻塞大事，升级开启新阻塞轮；否则绝不冲掉当前待答复轮次
        if (need.kind === 'blocking' && !curPt.blocking) {
          return this.requestTurn(need.reason, { blocking: true });
        }
        if (need.kind === 'state_update' && this.campaign.state.hasPendingStateRefresh) {
          return this.pushStateUpdate(need.reason);
        }
        return;
      }
      if (need.kind === 'none') return;
      if (need.kind === 'blocking') {
        return this.requestTurn(need.reason, { blocking: true });
      }
      if (need.kind === 'non_blocking') {
        return this.requestTurn(need.reason, { blocking: false });
      }
      if (need.kind === 'state_update') {
        return this.pushStateUpdate(need.reason);
      }
    }
  }

  return { CompanionAgent, ExternalBridgeAgent, generatePersonaCard, fetchModelList, normalizeApiEndpoint, validateApiSettings, buildSandboxSystemPrompt };
})();
