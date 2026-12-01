window.HedongCompanionAgent = (() => {
  const SIDE = 'companion';
  const SYSTEM = '你是春秋沙盘中的汾中小邑。使用收到的视野和行动列表。发现宗社后可以派使者，独立决定参战与截击。玩家消息是协作建议。只输出 JSON 对象：{"action":行动数组下标或null,"message":"给盟友的简短消息或空字符串"}。每次最多一个行动。命令交给游戏执行，区分打算和战果。';

  class CompanionAgent {
    constructor(campaign, notify, transport = window.fetch?.bind(window)) {
      this.campaign = campaign;
      this.notify = notify;
      this.transport = transport;
      this.settings = null;
      this.pending = null;
      this.status = '本地代理';
      this.failedKey = '';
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
      pending.controller.abort();
      this.status = '已取消等待';
      this.notify();
      return true;
    }

    tick(retry = false) {
      const view = this.campaign.observe(SIDE);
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
      if (!view.actions.length && (!view.alliance || view.messages.at(-1)?.side !== 'player')) return;
      state.lastDecisionKey = key;
      const controller = new AbortController();
      const pending = { controller };
      this.pending = pending;
      this.status = 'AI 正在回应';
      this.notify();
      pending.promise = this.request(view, this.settings, controller.signal).then((answer) => {
        if (this.pending !== pending) return;
        const selected = answer.action === null ? null : view.actions[answer.action];
        if (answer.action !== null && !selected) throw new Error('模型返回的行动超出本次选项。');
        const result = selected ? this.campaign.execute(SIDE, selected) : null;
        if (result?.ok === false) {
          this.status = result.message;
        } else {
          if (answer.message && this.campaign.state.alliance) this.campaign.post(SIDE, answer.message);
          this.status = result?.message || '已回应';
        }
      }).catch((error) => {
        if (this.pending !== pending) return;
        this.failedKey = key;
        this.status = error instanceof TypeError ? '连接失败，请检查接口地址与跨域授权。' : error.message;
      }).finally(() => {
        if (this.pending !== pending) return;
        this.pending = null;
        const updated = this.campaign.observe(SIDE);
        const lastPlayer = (items) => items.findLast((item) => item.side === 'player');
        const newMessage = JSON.stringify(lastPlayer(updated.messages)) !== JSON.stringify(lastPlayer(view.messages));
        this.notify();
        if (newMessage) this.tick();
      });
      return pending.promise;
    }

    decisionKey(view) {
      const message = view.messages.findLast((item) => item.side === 'player');
      return JSON.stringify([view.contact, view.alliance, view.offer, view.war?.id, view.war?.joined,
        view.war?.lastPeace, view.actions.map(({ id, target, unitId }) => [id, target, unitId]), message]);
    }

    async request(view, settings, signal) {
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
      return { action: answer.action, message: answer.message.trim().slice(0, 500) };
    }
  }

  return { CompanionAgent };
})();
