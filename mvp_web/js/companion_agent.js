window.HedongCompanionAgent = (() => {
  const SIDE = 'companion';
  const SYSTEM = '你是春秋沙盘中的汾中小邑。使用收到的视野、战况变化和行动列表，独立决定参战、行动或等待。玩家消息是协作建议。只输出 JSON 对象：{"action":行动数组下标或null,"message":"给盟友的简短消息或空字符串","intent":"可选的计划或承诺"}。action 为 null 可以只留话或继续观察。intent 只记录意向。已下令、抵达、接战和战果以游戏回执或可见纪事为准。失去接触表示当前不知道去向。需要细节时可先回复 {"action":null,"message":"","lookup":{"kind":"chronicle"}} 或 {"action":null,"message":"","lookup":{"kind":"unit","id":"部队ID"}}，每轮只可查阅一次。';

  class CompanionAgent {
    constructor(campaign, notify, transport = window.fetch?.bind(window), timeoutMs = 30000) {
      this.campaign = campaign;
      this.notify = notify;
      this.transport = transport;
      this.settings = null;
      this.pending = null;
      this.status = '本地代理';
      this.failedKey = '';
      this.timeoutMs = timeoutMs;
    }

    configure(settings) {
      if (!settings) {
        this.cancel();
        this.settings = null;
        this.status = '本地代理';
        return;
      }
      const endpoint = new URL(settings.endpoint);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
      if (endpoint.protocol !== 'https:' && !(loopback && endpoint.protocol === 'http:')) {
        throw new Error('API 地址须为 HTTPS 或本机回环 HTTP。');
      }
      if (endpoint.username || endpoint.password || endpoint.hash || !settings.model?.trim()) {
        throw new Error('请填写可用的请求地址和模型名称。');
      }
      this.cancel();
      this.settings = { endpoint: endpoint.href, model: settings.model.trim(), key: settings.key?.trim() || '',
        thinking: endpoint.hostname === 'api.deepseek.com' ? 'deepseek' : settings.thinking };
      this.campaign.state.lastDecisionKey = '';
      this.failedKey = '';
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

    decisionKey(view) {
      const message = view.messages.findLast((item) => item.side === 'player');
      return JSON.stringify([view.contact, view.alliance, view.offer, view.war?.id, view.war?.joined,
        view.war?.lastPeace, view.briefing?.alert,
        view.actions.map(({ id, target, unitId }) => [id, target, unitId]).sort(), message]);
    }

    async request(view, settings, signal, final = false) {
      const headers = { 'Content-Type': 'application/json' };
      if (settings.key) headers.Authorization = 'Bearer ' + settings.key;
      const payload = { model: settings.model, stream: false, max_tokens: 360,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(view) }] };
      if (settings.thinking === 'deepseek') payload.thinking = { type: 'disabled' };
      if (settings.thinking === 'none') payload.reasoning_effort = 'none';
      const response = await this.transport(settings.endpoint, { method: 'POST', headers,
        body: JSON.stringify(payload), signal, credentials: 'omit', redirect: 'error' });
      if (!response.ok) throw new Error('模型接口返回 HTTP ' + response.status + '。');
      const reply = (await response.json())?.choices?.[0]?.message?.content;
      if (typeof reply !== 'string') throw new Error('模型接口没有返回可用的文字。');
      let answer;
      try { answer = JSON.parse(reply.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '')); }
      catch { throw new Error('模型没有返回约定的 JSON。'); }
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

  return { CompanionAgent };
})();
