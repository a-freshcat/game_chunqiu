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
    const chatHeading = byId('companion-chat-heading');
    const messages = byId('companion-messages');
    const log = byId('companion-log');
    const wars = byId('companion-wars');
    const debug = byId('companion-debug');
    const relationBadges = byId('companion-relation-badges');
    const personaSummary = byId('companion-persona-summary');
    let currentAgent = agent;
    const spectator = mode === 'spectator';
    const sandbox = mode === 'sandbox_companion';
    const isBridgeMode = () => Boolean(sandbox && (campaign?.state?.controlMode === 'bridge' || currentAgent?.isExternalBridge));
    const hasApiModeNow = () => mode === 'companion' || (sandbox && !isBridgeMode());
    const normal = mode === 'solo' || spectator;
    const test = mode === 'test';
    const bridgeBox = byId('companion-bridge-box');
    const bridgeMeta = byId('companion-bridge-meta');
    let side = test ? 'companion' : 'player';
    let result = '';
    let signature = '';
    let focusOnClose = null;

    byId('companion-mode-tools').hidden = !test;
    byId('companion-debug-wrap').hidden = !test;
    byId('companion-log-wrap').hidden = !test;
    byId('companion-side').value = side;
    panel.hidden = !test;
    byId('companion-api-settings').hidden = !hasApiModeNow();
    if (bridgeBox) bridgeBox.hidden = !isBridgeMode();
    main.hidden = normal;
    if (relationBadges?.replaceChildren) relationBadges.replaceChildren();
    else if (relationBadges) relationBadges.innerHTML = '';
    if (personaSummary) personaSummary.hidden = true;
    byId('companion-title').textContent = test ? 'AI 测试面板' : normal ? '战争簿' : (sandbox ? (campaign?.getAiName?.() || 'AI 陪玩') : '汾中盟约');
    byId('btn-companion').textContent = test ? 'AI 测试' : normal ? '战争簿' : (sandbox ? 'AI 陪玩' : '盟约');
    function syncApiSettings() {
      if (!hasApiModeNow()) return;
      if (sandbox) {
        byId('companion-use-api').checked = true;
        byId('companion-use-api').disabled = true;
        if (currentAgent?.settings) {
          byId('companion-endpoint').value = currentAgent.settings.endpoint || '';
          byId('companion-model').value = currentAgent.settings.model || '';
          byId('companion-thinking').value = currentAgent.settings.thinking || 'deepseek';
        }
      }
      try {
        const record = JSON.parse(localStorage.getItem(AI_CONFIG) || 'null');
        if (record) {
          if (!byId('companion-endpoint').value && record.endpoint) byId('companion-endpoint').value = record.endpoint;
          if (!byId('companion-model').value && record.model) byId('companion-model').value = record.model;
          if (record.thinking) byId('companion-thinking').value = record.thinking;
          if (mode === 'companion' && record.endpoint && record.model) {
            if (record.key) byId('companion-key').value = record.key;
            byId('companion-use-api').checked = true;
            currentAgent.configure(record);
          }
        }
      } catch {}
    }
    syncApiSettings();

    function show(message) {
      result = message;
      render();
    }

    function execute(choice) {
      const receipt = campaign.execute(side, choice);
      show(receipt.message);
      refresh();
      if (hasApiModeNow() || isBridgeMode()) currentAgent?.tick();
      return receipt;
    }

    function renderWar(war) {
      const article = el('article', undefined, 'companion-war');
      const targetStatus = { pending: '宣战目标', occupied: '已占领 · 待议和', settled: '已结算',
        razed: '已夷平', repelled: '守住', changed: '目标易手', unsettled: '未取得' };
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
      const invitation = sandbox
        ? (campaign?.state.allianceProposal?.status === 'pending' && campaign?.state.allianceProposal?.proposer === 'companion')
        : (campaign?.state.offer === 'delivered');
      const ongoing = ledger.knownHistoricalWars().filter((war) => war.status === 'active').length;
      byId('btn-companion').textContent = test
        ? 'AI 测试'
        : normal
          ? '战争簿' + (ongoing ? ' · ' + ongoing : '')
          : sandbox
            ? (invitation ? 'AI 提议结盟' : 'AI 陪玩')
            : (invitation ? '使者来访' : '盟约');
      byId('companion-api-settings').hidden = !hasApiModeNow();
      if (bridgeBox) bridgeBox.hidden = !isBridgeMode();
      if (panel.hidden) return;
      const view = campaign?.observe(side);
      const warView = ledger.view();
      const record = (!normal && campaign?.state.log.slice(-16)) || [];
      const newSignature = JSON.stringify([view, warView, record, result, currentAgent?.status, Boolean(currentAgent?.pending), isBridgeMode()]);
      if (!agentUpdated && signature === newSignature) return;
      signature = newSignature;
      status.textContent = currentAgent?.pending ? currentAgent.status : result || currentAgent?.status || '';
      if (sandbox && view) {
        const curBridge = isBridgeMode();
        if (bridgeBox) {
          if (curBridge && bridgeMeta) {
            const br = campaign?.state?.bridge;
            const pendingText = br?.pendingTurn
              ? `等待回复：第 #${br.pendingTurn.turnId} 轮（${br.pendingTurn.reason} · 时钟已暂停）`
              : `空闲（已完成 ${br?.consumedTurns?.length || 0} 轮）`;
            bridgeMeta.textContent = `局号：${br?.sessionId || '-'} ｜ ${pendingText} ｜ 桌面端目录：bridge/state.json ↔ bridge/command.json`;
          }
          if (byId('btn-bridge-copy-state')) byId('btn-bridge-copy-state').disabled = false;
          if (byId('btn-bridge-cancel-wait')) byId('btn-bridge-cancel-wait').disabled = !campaign?.state?.bridge?.pendingTurn;
        }
        byId('companion-title').textContent = view.aiName || 'AI 陪玩';
        if (relationBadges) {
          const tags = view.diplomacy?.tags || [];
          const nodes = tags.map((t) => {
            const cls = t.kind === 'vassal' ? 'rel-badge rel-vassal' : `rel-badge rel-${t.key || 'neutral'}`;
            const badge = el('span', t.text, cls);
            if (badge.dataset) badge.dataset.badgeKind = t.kind;
            return badge;
          });
          if (typeof relationBadges.replaceChildren === 'function') relationBadges.replaceChildren(...nodes);
          else relationBadges.textContent = tags.map((t) => t.text).join(' · ');
        }
        if (personaSummary) {
          const card = view.personaCard;
          if (card) {
            personaSummary.hidden = false;
            personaSummary.textContent = `角色卡 · ${card.name}：${card.traits}｜偏好：${card.priorities}`;
          } else {
            personaSummary.hidden = true;
          }
        }
        const phaseDesc = view.phase === 'waiting_player_founding'
          ? '待你先确认立社选址，AI 将随后择址建邑'
          : (view.phase === 'ai_founding'
            ? 'AI 正在从合法候选中自主择址建邑'
            : (view.contact
              ? (view.home ? `已建邑【${view.home.name}】（T${view.home.tier} · ${view.home.households} 户）` : '已立邑')
              : 'AI 已在河东某处立邑（尚未建立外交接触，遣斥候探图即可通使）'));
        const propText = view.allianceProposal?.status === 'pending'
          ? (view.allianceProposal.proposer === 'player' ? ' · 已提出结盟，等待对方答复' : ' · 对方正式提出结盟，请答复')
          : '';
        state.replaceChildren(
          el('p', `第 ${view.year} 年${view.season} · 第 ${view.day} 日`),
          el('p', phaseDesc + propText)
        );
        commands.replaceChildren(...view.actions.map((choice) => button(choice.label, () => execute(choice), choice.id)));
        if (!commands.childElementCount) {
          commands.append(el('p', view.contact ? '当前无待处理正式外交提议，可直接下方书信往来。' : '建立外交接触后可开启书信与正式外交。'));
        }
        if (chatHeading) chatHeading.textContent = '外交书信';
        chat.hidden = !view.contact;
        const aiLabel = view.aiName || 'AI';
        messages.replaceChildren(...view.messages.map(({ side: sender, text }) =>
          el('li', (sender === 'player' ? '宗社' : aiLabel) + ' · ' + text)));
        messages.scrollTop = messages.scrollHeight;
      } else if (view) {
        if (relationBadges?.replaceChildren) relationBadges.replaceChildren();
    else if (relationBadges) relationBadges.innerHTML = '';
        if (personaSummary) personaSummary.hidden = true;
        if (chatHeading) chatHeading.textContent = '盟约聊天';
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
      byId('companion-cancel').disabled = !currentAgent?.pending;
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
        if (hasApiModeNow() || isBridgeMode()) currentAgent?.tick();
      }
    });
    byId('btn-bridge-request-turn')?.addEventListener('click', () => {
      if (!isBridgeMode() || !currentAgent?.requestTurn) return;
      void currentAgent.requestTurn('manual_wait').then(() => {
        render(true);
        refresh();
      });
    });
    byId('btn-bridge-copy-state')?.addEventListener('click', async () => {
      if (!isBridgeMode() || !currentAgent?.getLatestStateJson) return;
      const jsonText = currentAgent.getLatestStateJson();
      const manualStatus = byId('bridge-manual-status');
      if (!jsonText) {
        if (manualStatus) manualStatus.textContent = '当前暂无待回复的状态包，请先点击「等外部陪玩行动」。';
        return;
      }
      try {
        await navigator.clipboard?.writeText?.(jsonText);
        if (manualStatus) manualStatus.textContent = '已复制当前轮次状态 JSON，可直接发给聊天中的外部代理/GPT。';
      } catch {
        if (manualStatus) manualStatus.textContent = '剪贴板写入受限，请直接读取游戏目录下 bridge/state.json。';
      }
    });
    byId('btn-bridge-cancel-wait')?.addEventListener('click', () => {
      if (!isBridgeMode()) return;
      if (typeof currentAgent?.skipTurn === 'function') {
        void currentAgent.skipTurn('player_skipped').then((res) => {
          show(res?.message || currentAgent.status);
          render(true);
          refresh();
        });
      } else if (currentAgent?.cancel?.()) {
        show(currentAgent.status);
        refresh();
      }
    });
    byId('btn-bridge-apply-command')?.addEventListener('click', async () => {
      if (!isBridgeMode() || !currentAgent?.submitCommand) return;
      const input = byId('bridge-manual-input');
      const manualStatus = byId('bridge-manual-status');
      const raw = input?.value?.trim() || '';
      if (!raw) {
        if (manualStatus) manualStatus.textContent = '请先粘贴外部陪玩返回的指令 JSON。';
        return;
      }
      const receipt = await currentAgent.submitCommand(raw);
      if (manualStatus) manualStatus.textContent = receipt.message;
      if (receipt.ok && input) input.value = '';
      render(true);
      refresh();
    });
    byId('companion-model-select')?.addEventListener('change', (event) => {
      const val = event.target?.value || '';
      if (val && byId('companion-model')) byId('companion-model').value = val;
    });
    byId('companion-fetch-models')?.addEventListener('click', async () => {
      if (!hasApiMode) return;
      const btn = byId('companion-fetch-models');
      const testStatus = byId('companion-api-test-status');
      const endpoint = byId('companion-endpoint')?.value?.trim() || '';
      const key = byId('companion-key')?.value?.trim() || '';
      const thinking = byId('companion-thinking')?.value || 'deepseek';
      if (!endpoint) {
        if (testStatus) testStatus.textContent = '请先填写请求地址。';
        return;
      }
      if (btn) btn.disabled = true;
      if (testStatus) testStatus.textContent = '正在测试连接并获取模型列表…';
      try {
        const res = await window.HedongCompanionAgent.fetchModelList({ endpoint, key, thinking });
        const selRow = byId('companion-model-select-row');
        const sel = byId('companion-model-select');
        const modelInput = byId('companion-model');
        if (sel && selRow) {
          sel.innerHTML = '';
          for (const m of res.models) {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = m;
            sel.appendChild(opt);
          }
          selRow.hidden = res.models.length === 0;
          if (res.models.length > 0 && modelInput) {
            const cur = modelInput.value.trim();
            if (!cur || !res.models.includes(cur)) modelInput.value = res.models[0];
            sel.value = modelInput.value;
          }
        }
        const proxyNote = res.viaProxy ? '（桌面端同源转发）' : '';
        if (testStatus) {
          testStatus.textContent = res.models.length > 0
            ? `连接成功${proxyNote}：获取到 ${res.models.length} 个模型，点击「保存模型配置」生效。`
            : `连接成功${proxyNote}，未返回模型列表，请手动填写模型名。`;
        }
      } catch (error) {
        if (testStatus) testStatus.textContent = error.message || '连接失败。';
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    byId('companion-api-form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (!hasApiMode) return;
      try {
        const useApi = sandbox ? true : byId('companion-use-api').checked;
        const settings = useApi ? { endpoint: byId('companion-endpoint').value,
          model: byId('companion-model').value, key: byId('companion-key').value,
          thinking: byId('companion-thinking').value } : null;
        currentAgent?.configure?.(settings);
        if (settings) {
          // 仅存非敏感地址与模型名，密钥留在内存不落盘
          localStorage.setItem(AI_CONFIG, JSON.stringify({
            endpoint: settings.endpoint,
            model: settings.model,
            thinking: settings.thinking,
          }));
        } else {
          localStorage.removeItem(AI_CONFIG);
          byId('companion-key').value = '';
        }
        show(currentAgent?.status || '');
        currentAgent?.tick(true);
      } catch (error) { show(error.message); }
    });
    byId('companion-cancel').addEventListener('click', () => {
      if (currentAgent?.cancel()) show(currentAgent.status);
    });
    byId('companion-retry').addEventListener('click', () => {
      result = '';
      currentAgent?.tick(true);
      render();
    });
    panel.addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
        || event.target instanceof HTMLSelectElement) event.stopPropagation();
    });

    return {
      render,
      setAgent(nextAgent) {
        currentAgent = nextAgent;
        syncApiSettings();
        render(true);
      },
    };
  }

  return { create };
})();
