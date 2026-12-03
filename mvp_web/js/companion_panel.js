window.HedongCompanionPanel = (() => {
  const byId = (id) => document.getElementById(id);
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (text, activate, testId = '') => {
    const node = el('button', text);
    node.type = 'button';
    if (testId) node.dataset.command = testId;
    node.addEventListener('click', activate);
    return node;
  };
  const AI_CONFIG = 'hedong_companion_api_v1';

  function create({ campaign, ledger, agent, mode, advance, reloadFixture, replay, refresh }) {
    const panel = byId('companion-panel');
    const main = byId('companion-main');
    const status = byId('companion-status');
    const state = byId('companion-state');
    const commands = byId('companion-commands');
    const chat = byId('companion-chat');
    const messages = byId('companion-messages');
    const log = byId('companion-log');
    const wars = byId('companion-wars');
    const debug = byId('companion-debug');
    const spectator = mode === 'spectator';
    const normal = mode === 'solo' || spectator;
    const test = mode === 'test';
    let side = test ? 'companion' : 'player';
    let result = '';
    let signature = '';
    let focusOnClose = null;

    byId('companion-mode-tools').hidden = !test;
    byId('companion-debug-wrap').hidden = !test;
    byId('companion-log-wrap').hidden = !test;
    byId('companion-side').value = side;
    panel.hidden = !test;
    byId('companion-api-settings').hidden = mode !== 'companion';
    main.hidden = normal;
    byId('companion-title').textContent = test ? 'AI 测试面板' : normal ? '战争簿' : '汾中盟约';
    byId('btn-companion').textContent = test ? 'AI 测试' : normal ? '战争簿' : '盟约';
    if (mode === 'companion') {
      try {
        const record = JSON.parse(localStorage.getItem(AI_CONFIG) || 'null');
        if (record) {
          byId('companion-endpoint').value = record.endpoint;
          byId('companion-model').value = record.model;
          byId('companion-key').value = record.key;
          byId('companion-thinking').value = record.thinking;
          byId('companion-use-api').checked = true;
          agent.configure(record);
        }
      } catch {}
    }

    function show(message) {
      result = message;
      render();
    }

    function execute(choice) {
      const receipt = campaign.execute(side, choice);
      show(receipt.message);
      refresh();
      if (mode === 'companion') agent.tick();
      return receipt;
    }

    function renderWar(war) {
      const article = el('article', undefined, 'companion-war');
      const targetStatus = { pending: '宣战目标', occupied: '已占领 · 待议和', settled: '已结算',
        repelled: '守住', changed: '目标易手', unsettled: '未取得' };
      article.dataset.warId = war.id;
      const statusLabel = war.status === 'cancelled' ? '出征取消'
        : war.observationOnly ? (war.status === 'active' ? '出兵中' : '已结案')
          : war.status === 'active' ? '交战中' : war.sharedVictory ? '共同胜利' : '已停战';
      article.append(el('h3', (war.title || '对' + war.name + '之战') + ' · ' + statusLabel));
      article.append(el('p', war.targets.map((target) => target.name + ' · '
        + (targetStatus[target.state] || (target.held ? '已掌握' : '未取得'))).join('　')));
      if (war.twoArmies && war.status !== 'cancelled') {
        const dispatched = war.armyIds?.length || (war.armyId ? 1 : 0);
        article.append(el('p', '实际出征 · ' + dispatched + ' 路'));
      }
      if (war.allianceInvites?.length) {
        const diplomacy = el('details');
        diplomacy.dataset.reportKind = 'alliance';
        diplomacy.append(el('summary', '战时求盟 · ' + war.allianceInvites.length));
        const invitations = el('ul');
        for (const invite of war.allianceInvites) {
          const outcome = invite.status === 'refused' ? '婉拒 · ' + invite.reason
            : ['已派 ' + invite.dispatchedHp + ' 人出发',
              invite.arrivedDay != null ? '第 ' + invite.arrivedDay + ' 日抵达' : '',
              invite.engagedDay != null ? '第 ' + invite.engagedDay + ' 日接战' : '无接战记录'].filter(Boolean).join(' · ');
          invitations.append(el('li', ledger.name(invite.requester) + '向' + ledger.name(invite.ally)
            + '求援 · ' + outcome));
        }
        diplomacy.append(invitations);
        article.append(diplomacy);
      }
      const table = el('table');
      const head = el('thead');
      const header = el('tr');
      for (const label of ['参战方', '阵亡', '歼敌', '缴获 粮／财／盐', '目标']) {
        const entry = el('th', label);
        entry.scope = 'col';
        header.append(entry);
      }
      head.append(header);
      table.append(head);
      const body = el('tbody');
      for (const side of war.participants) {
        const row = el('tr');
        for (const value of [side.name, side.losses, side.inflicted, [side.grain, side.wealth, side.salt].join('／'), side.objectives]) {
          row.append(el('td', value));
        }
        body.append(row);
      }
      table.append(body);
      if (war.participants.length && war.status !== 'cancelled') article.append(table);
      if (war.battles.length) {
        const battles = el('details');
        battles.dataset.reportKind = 'battles';
        battles.append(el('summary', '战报 · ' + war.battles.length));
        const list = el('ul');
        for (const battle of war.battles) {
          const losses = Object.entries(battle.losses).map(([side, count]) => ledger.name(side) + ' ' + count + ' 人');
          list.append(el('li', '第 ' + battle.day + ' 日 · ' + battle.place + ' · ' + battle.result
            + (losses.length ? ' · 阵亡 ' + losses.join('，') : '') + (battle.disposition ? ' · ' + battle.disposition : '')));
        }
        battles.append(list);
        article.append(battles);
      }
      const lastTalk = war.talks.at(-1);
      if (lastTalk) article.append(el('p', lastTalk.reason));
      if (!spectator && war.campaignKey && war.status === 'active' && side === 'player') {
        for (const target of war.targets.filter((item) => item.state === 'pending')) {
          const options = el('div', undefined, 'companion-tools');
          for (const faction of [war.attacker, target.defender]) {
            options.append(button('派所选部队助' + ledger.name(faction) + ' · ' + target.name, () => {
              show(ledger.supportHistorical(war.id, target.id, faction).message);
              refresh();
            }));
          }
          article.append(options);
        }
      } else if (!spectator && war.status === 'active' && side === 'player') {
        const negotiate = (id) => {
          const choice = campaign?.actions('player').find((item) => item.id === id && item.target === war.id);
          const receipt = choice ? campaign.execute('player', choice) : ledger.negotiate(war.id, id === 'surrender');
          show(receipt.message);
          refresh();
        };
        const options = el('div', undefined, 'companion-tools');
        options.append(button('提出停战', () => negotiate('peace'), 'war-peace'),
          button('我方认输停战', () => {
            if (window.confirm('确定认输并按当前战果停战？')) negotiate('surrender');
          }, 'war-surrender'));
        article.append(options);
      }
      return article;
    }

    function render(agentUpdated = false) {
      if (agentUpdated) result = '';
      const invitation = campaign?.state.offer === 'delivered';
      const ongoing = ledger.knownHistoricalWars().filter((war) => war.status === 'active').length;
      byId('btn-companion').textContent = test ? 'AI 测试' : normal ? '战争簿' + (ongoing ? ' · ' + ongoing : '') : invitation ? '使者来访' : '盟约';
      if (panel.hidden) return;
      const view = campaign?.observe(side);
      const warView = ledger.view();
      const record = (!normal && campaign?.state.log.slice(-16)) || [];
      const newSignature = JSON.stringify([view, warView, record, result, agent?.status, Boolean(agent?.pending)]);
      if (signature === newSignature) return;
      signature = newSignature;
      status.textContent = agent?.pending ? agent.status : result || agent?.status || '';
      if (view) {
        state.replaceChildren(el('p', '第 ' + view.day + ' 日 · ' + (view.home || '在野')
          + ' · ' + (view.alliance ? '盟约生效' : invitation ? '使者等候答复' : '正在接触')));
        const deployment = view.ownedUnits.map((unit) => {
          const phaseText = unit.fighting ? ' · 接战'
            : unit.marching ? (' · 行军' + (unit.etaText ? `（${unit.etaText}）` : ''))
              : (' · 驻扎' + (test && unit.waitReason ? `（${unit.waitReason}）` : ''));
          return unit.name + ' ' + unit.troops + ' 人' + phaseText;
        }).join('　');
        state.append(el('p', deployment));
        if (test && view.briefing) {
          const digestLines = view.briefing.digest || [];
          const summaryBox = el('div', undefined, 'companion-briefing-digest');
          if (digestLines.length) {
            for (const line of digestLines.slice(-6)) summaryBox.append(el('p', line));
          } else {
            summaryBox.append(el('p', '变化摘要：暂无新变化。'));
          }
          state.append(summaryBox);
        }
        commands.replaceChildren(...view.actions.filter((choice) => !['peace', 'surrender'].includes(choice.id))
          .map((choice) => button(choice.label, () => execute(choice), choice.id)));
        if (!commands.childElementCount) commands.append(el('p', test ? '可推进一日等待行军或交涉结果。' : '暂无可执行的盟约行动。'));
        chat.hidden = !view.alliance;
        messages.replaceChildren(...view.messages.map(({ side: sender, text }) =>
          el('li', (sender === 'player' ? '宗社' : '汾中') + ' · ' + text)));
        messages.scrollTop = messages.scrollHeight;
        if (test) {
          log.replaceChildren(...record.slice().reverse().map((entry) =>
            el('li', '第 ' + entry.day + ' 日 · ' + entry.message)));
          debug.textContent = JSON.stringify(view, null, 2);
        }
      }
      const reportKey = (detail) => detail.closest('article').dataset.warId + ':' + detail.dataset.reportKind;
      const openedReports = new Set([...wars.querySelectorAll('article details[open]')].map(reportKey));
      const ownWars = spectator ? warView
        : warView.filter((war) => !war.campaignKey || war.participants.some((entry) => entry.id === 'player'));
      const otherWars = warView.filter((war) => !ownWars.includes(war));
      wars.replaceChildren(...ownWars.map(renderWar));
      if (otherWars.length) {
        wars.append(el('h3', '其他战争 · ' + otherWars.length), ...otherWars.map(renderWar));
      }
      [...wars.querySelectorAll('article details')].forEach((detail) => { detail.open = openedReports.has(reportKey(detail)); });
      if (!warView.length) wars.append(el('p', '暂无战争记录。'));
      byId('companion-cancel').disabled = !agent?.pending;
    }

    byId('btn-companion').addEventListener('click', (event) => {
      focusOnClose = event.currentTarget;
      panel.hidden = !panel.hidden;
      render();
      if (!panel.hidden) byId('companion-close').focus();
    });
    byId('companion-close').addEventListener('click', () => {
      panel.hidden = true;
      focusOnClose?.focus();
    });
    byId('companion-side').addEventListener('change', (event) => {
      side = event.target.value;
      result = '';
      render();
    });
    byId('companion-next').addEventListener('click', () => {
      if (test) campaign?.acknowledgeBriefing?.(side);
      if (test && advance().advanced) show('已推进一日。');
      else show('请先处理当前游戏事件。');
      refresh();
    });
    byId('companion-fixture').addEventListener('click', () => {
      if (!test) return;
      reloadFixture();
      show('已重载前 658 年固定剧本。');
    });
    byId('companion-playback').addEventListener('click', () => {
      if (test) show(replay().message);
    });
    byId('companion-replay').addEventListener('click', () => {
      if (!test) return;
      const payload = JSON.stringify({ situation: campaign.observe(side), orders: campaign.state.log, replay: campaign.export().replay, wars: ledger.view() }, null, 2);
      const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
      const link = el('a');
      link.href = url;
      link.download = '临晋盟军-验收回执.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      show('已导出局势、指令轨迹和战报。');
    });
    byId('companion-chat-form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (!campaign) return;
      const input = byId('companion-message');
      const receipt = campaign.sendMessage(input.value);
      show(receipt.message);
      if (receipt.ok) {
        input.value = '';
        if (mode === 'companion') agent.tick();
      }
    });
    byId('companion-api-form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (mode !== 'companion') return;
      try {
        const settings = byId('companion-use-api').checked ? { endpoint: byId('companion-endpoint').value,
          model: byId('companion-model').value, key: byId('companion-key').value,
          thinking: byId('companion-thinking').value } : null;
        agent.configure(settings);
        if (settings) localStorage.setItem(AI_CONFIG, JSON.stringify(settings));
        else {
          localStorage.removeItem(AI_CONFIG);
          byId('companion-key').value = '';
        }
        show(agent.status);
        agent.tick(true);
      } catch (error) { show(error.message); }
    });
    byId('companion-cancel').addEventListener('click', () => {
      if (agent?.cancel()) show(agent.status);
    });
    byId('companion-retry').addEventListener('click', () => {
      result = '';
      agent?.tick(true);
      render();
    });
    panel.addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
        || event.target instanceof HTMLSelectElement) event.stopPropagation();
    });

    return { render };
  }

  return { create };
})();
