window.HedongWarLedgerPanel = (() => {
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
  function create(ledger, refresh) {
    if (!ledger) return null;
    const panel = byId('war-ledger-panel');
    const toggle = byId('btn-war-ledger');
    const close = byId('war-ledger-close');
    const wars = byId('war-ledger-records');
    const status = byId('war-ledger-status');
    panel.hidden = true;
    let signature;

    function show(message) {
      status.textContent = message || '';
      render();
    }

    function renderWar(war) {
      const article = el('article', undefined, 'war-ledger-war');
      const targetStatus = { pending: '宣战目标', occupied: '已占领 · 待议和', settled: '已结算',
        repelled: '守住', changed: '目标易手', unsettled: '未取得' };
      article.dataset.warId = war.id;
      article.append(el('h3', (war.campaignKey ? war.title : '对' + war.name + '之战') + ' · ' + (war.status === 'active' ? '交战中'
        : '已停战')));
      article.append(el('p', war.targets.map((target) => target.name + ' · '
        + (targetStatus[target.state] || (target.held ? '已掌握' : '未取得'))).join('　')));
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
      if (war.participants.length) article.append(table);
      if (war.battles.length) {
        const battles = el('details');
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
      if (war.campaignKey && war.status === 'active') {
        for (const target of war.targets.filter((item) => item.state === 'pending')) {
          const options = el('div', undefined, 'war-ledger-actions');
          for (const faction of [war.attacker, target.defender]) {
            options.append(button('派所选部队助' + ledger.name(faction) + ' · ' + target.name, () => {
              show(ledger.supportHistorical(war.id, target.id, faction).message);
              refresh();
            }));
          }
          article.append(options);
        }
      } else if (war.status === 'active') {
        const negotiate = (id) => {
          const receipt = ledger.negotiate(war.id, id === 'surrender');
          show(receipt.message);
          refresh();
        };
        const options = el('div', undefined, 'war-ledger-actions');
        options.append(button('提出停战', () => negotiate('peace'), 'war-peace'),
          button('我方认输停战', () => {
            if (window.confirm('确定认输并按当前战果停战？')) negotiate('surrender');
          }, 'war-surrender'));
        article.append(options);
      }
      return article;
    }

    function render() {
      const active = ledger.knownHistoricalWars().filter((war) => war.status === 'active').length;
      toggle.textContent = '战争簿' + (active ? ' · ' + active : '');
      if (panel.hidden) return;
      const view = ledger.view();
      const next = JSON.stringify(view);
      if (signature === next) return;
      signature = next;
      const opened = new Set([...wars.querySelectorAll('article details[open]')]
        .map((detail) => detail.closest('article').dataset.warId));
      const own = view.filter((war) => !war.campaignKey || war.participants.some((entry) => entry.id === 'player'));
      const others = view.filter((war) => !own.includes(war));
      wars.replaceChildren(...own.map(renderWar));
      if (others.length) wars.append(el('h3', '其他战争 · ' + others.length), ...others.map(renderWar));
      if (!view.length) wars.append(el('p', '暂无战争记录。'));
      for (const detail of wars.querySelectorAll('article details')) detail.open = opened.has(detail.closest('article').dataset.warId);
    }

    function setOpen(open) {
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) render();
      (open ? close : toggle).focus();
    }
    toggle.addEventListener('click', () => setOpen(panel.hidden));
    close.addEventListener('click', () => setOpen(false));
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
    });
    return { render };
  }
  return { create };
})();
