/**
 * prologue.js — 初始主界面、存档扫描、局外设置、30 秒序幕绘卷、路线抉择与安全退出调度
 */
(() => {
  const acts = [
    { start: 0, duration: 6, title: '宗祀将绝', lines: ['周室陵夷，姬姓疏支失邑，宗族不容。', '所余残鼎一尊、断简半卷，率众出奔河东。'] },
    { start: 6, duration: 7, title: '朔风负族', lines: ['朔风卷雪，十三户宗亲蹈冰而行，沿途拢二户旧部。', '共十五户勉力西渡，饥寒之际不敢相弃。'] },
    { start: 13, duration: 8, title: '山泽有主', lines: ['汾水曲折，盐池映日，中条诸峰横绝。', '沃土未必无主，山险亦非无人所争。'] },
    { start: 21, duration: 9, title: '一桩定命', lines: ['鼎虽残，谱未绝，旧族微命尚可续。', '垦荒以复宗，抑或凭险聚众，今夜当决。'] },
  ];
  const total = 30;
  const decisionStart = 28.5;

  const el = (id) => document.getElementById(id);
  const titleShell = el('title-shell');
  const exitScreen = el('exit-screen');
  const prologueShell = el('prologue-shell');
  const gameShell = el('game-shell');
  const video = el('prologue-video');
  const cover = el('cover');
  const reel = el('reel');
  const setupPanel = el('setup-panel');
  const transport = el('transport');
  const chapter = el('chapter');
  const captions = el('captions');
  const playBtn = el('playback');
  const playIcon = el('play-icon');
  const clock = el('clock');
  const chapters = [...(document.querySelectorAll?.('.timeline button') || [])];
  const tracks = chapters.map((b) => b.querySelector('.track > span'));

  let selectedRoute = 'farm';
  let selectedDiff = 'easy';
  let selectedPlayMode = 'solo';
  let selectedControlMode = 'api';
  let setupPersonaCard = null;
  let frame = 0;
  let displayedAct = -1;
  let launched = false;
  let videoReturnMode = 'setup';
  let preGameSettingsAbort = null;
  let activeConfirmCleanup = null;
  const AI_META_STORAGE_KEY = 'hedong_companion_api_v1';

  const clamp = (v) => Math.max(0, Math.min(1, v));
  const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };

  function getSharedAudio() {
    if (!window.__HEDONG_SHARED_AUDIO__ && window.HedongAudio?.AudioEngine) {
      window.__HEDONG_SHARED_AUDIO__ = new window.HedongAudio.AudioEngine();
    }
    return window.__HEDONG_SHARED_AUDIO__ || null;
  }

  function startMenuBgmIfReady() {
    const audio = getSharedAudio();
    if (!audio) return;
    if (launched) return;
    if (exitScreen && !exitScreen.hidden) return;
    if (reel && !reel.hidden && video && !video.paused) return;
    audio.startBgmIfEnabled?.();
  }

  const onMenuGesture = () => {
    const audio = getSharedAudio();
    if (!audio || launched) return;
    audio.unlock?.();
    startMenuBgmIfReady();
  };
  window.addEventListener?.('pointerdown', onMenuGesture, { passive: true });
  window.addEventListener?.('keydown', onMenuGesture, { passive: true });

  function getStorage() {
    return window.HedongStorage || window.localStorage;
  }

  function saveKeyFor(mode, slotKey) {
    return mode === 'solo' ? `hedong_v5_save_${slotKey}` : `hedong_v5_${mode}_save_${slotKey}`;
  }

  function scanAllSaves() {
    const store = getStorage();
    if (!store || typeof store.getItem !== 'function') return [];
    const results = [];
    const slotDefs = [
      { key: 'auto', label: '季末自动存档' },
      { key: '1', label: '手动存档槽 一' },
      { key: '2', label: '手动存档槽 二' },
      { key: '3', label: '手动存档槽 三' },
    ];
    for (const mode of ['solo', 'sandbox_companion', 'companion', 'spectator']) {
      const modeLabel = mode === 'solo'
        ? '单人沙盘'
        : (mode === 'sandbox_companion'
          ? 'AI 陪玩 · 沙盘'
          : (mode === 'spectator' ? 'AI 观战' : '临晋之盟 · 固定剧本'));
      for (const slot of slotDefs) {
        const storageKey = saveKeyFor(mode, slot.key);
        try {
          const raw = store.getItem(storageKey);
          if (!raw) continue;
          const p = JSON.parse(raw);
          const sim = p?.sim;
          if (!sim || !Array.isArray(sim.settlementsState) || sim.settlementsState.length === 0 || !sim.resources) continue;
          const ps = sim.playerSettlementId
            ? sim.settlementsState.find((s) => s.id === sim.playerSettlementId)
            : null;
          const sName = '春夏秋冬'[sim.seasonIndex || 0] || '春';
          const savedAt = sim.savedAt || '';
          const savedAtMs = savedAt ? (Date.parse(savedAt) || 0) : 0;
          results.push({
            mode,
            modeLabel,
            slotKey: slot.key,
            slotLabel: slot.label,
            storageKey,
            year: sim.year || 1,
            seasonIndex: sim.seasonIndex || 0,
            seasonName: sName,
            day: sim.day || 1,
            totalDays: sim.totalDays || 0,
            savedAt,
            savedAtMs,
            route: sim.route || 'farm',
            difficulty: sim.difficulty || 'easy',
            controlMode: p?.companion?.controlMode === 'bridge' ? 'bridge' : 'api',
            mainName: mode === 'spectator' ? '河东全图' : ps?.name || '河东宗社',
            grain: Math.round(sim.resources.grain ?? 0),
            prestige: Math.round(sim.prestige ?? 0),
          });
        } catch (_err) {}
      }
    }
    results.sort((a, b) => (b.savedAtMs - a.savedAtMs) || (b.totalDays - a.totalDays));
    return results;
  }

  function formatSavedTime(savedAt) {
    if (!savedAt || typeof savedAt !== 'string') return '';
    return savedAt.slice(5, 16).replace('T', ' ');
  }

  function refreshTitleSaves() {
    const saves = scanAllSaves();
    const latest = saves[0] || null;
    const contBtn = el('btn-title-continue');
    const contSub = el('title-continue-sub');
    const metaEl = el('title-latest-save-meta');
    const detailEl = el('title-latest-save-detail');

    if (latest) {
      if (contBtn) contBtn.disabled = false;
      const dt = formatSavedTime(latest.savedAt);
      const summary = `${latest.modeLabel} · ${latest.mainName} · 第${latest.year}年${latest.seasonName}${latest.day}日`;
      if (contSub) contSub.textContent = summary;
      if (metaEl) metaEl.textContent = `${latest.mainName}（${latest.modeLabel} · ${latest.slotLabel}）`;
      if (detailEl) {
        const stock = latest.mode === 'spectator' ? '' : ` · 公仓 ${latest.grain} 粮 · 威望 ${latest.prestige}`;
        detailEl.textContent = `第 ${latest.year} 年 ${latest.seasonName}第 ${latest.day} 日${stock}${dt ? ` · 保存于 ${dt}` : ''}`;
      }
    } else {
      if (contBtn) contBtn.disabled = true;
      if (contSub) contSub.textContent = '尚无可用本地存档';
      if (metaEl) metaEl.textContent = '尚未立社启卷';
      if (detailEl) detailEl.textContent = '点击左侧「开始新游戏」或「直入沙盘」，率十五户宗族残部西渡入河东。';
    }
    return saves;
  }

  function renderTitleLoadDialog() {
    const listEl = el('title-load-list');
    if (!listEl) return;
    const store = getStorage();
    const groups = [
      { mode: 'solo', label: '单人沙盘卷宗' },
      { mode: 'sandbox_companion', label: 'AI 陪玩 · 沙盘卷宗' },
      { mode: 'companion', label: '临晋之盟 · 固定剧本卷宗' },
      { mode: 'spectator', label: 'AI 观战 · 河东全图卷宗' },
    ];
    const slotDefs = [
      { key: 'auto', name: '季末自动存档' },
      { key: '1', name: '手动存档槽 一' },
      { key: '2', name: '手动存档槽 二' },
      { key: '3', name: '手动存档槽 三' },
    ];
    const parts = [];
    for (const g of groups) {
      parts.push(`<div class="title-load-group-head">${g.label}</div>`);
      for (const sl of slotDefs) {
        let metaText = '空卷宗（尚无记录）';
        let hasData = false;
        let route = 'farm';
        let difficulty = 'easy';
        let controlMode = 'api';
        try {
          const raw = store?.getItem?.(saveKeyFor(g.mode, sl.key));
          if (raw) {
            const p = JSON.parse(raw);
            if (p?.sim && Array.isArray(p.sim.settlementsState) && p.sim.settlementsState.length > 0) {
              hasData = true;
              route = p.sim.route || 'farm';
              difficulty = p.sim.difficulty || 'easy';
              controlMode = p?.companion?.controlMode === 'bridge' ? 'bridge' : 'api';
              const sName = '春夏秋冬'[p.sim.seasonIndex || 0] || '春';
              const dt = formatSavedTime(p.sim.savedAt);
              const ps = p.sim.playerSettlementId
                ? p.sim.settlementsState.find((s) => s.id === p.sim.playerSettlementId)
                : null;
              const name = g.mode === 'spectator' ? '河东全图' : ps?.name || '未立社';
              const stock = g.mode === 'spectator' ? '' : ` · ${Math.round(p.sim.resources?.grain ?? 0)}粮/${Math.round(p.sim.prestige ?? 0)}威望`;
              metaText = `${name} · 第${p.sim.year}年${sName}${p.sim.day || 1}日${stock}${dt ? ` (${dt})` : ''}`;
            }
          }
        } catch (_err) {}
        parts.push(`
          <div class="save-slot-row">
            <div class="save-slot-info"><b>${sl.name}</b><small>${metaText}</small></div>
            <div class="save-slot-btns">
              <button type="button" data-title-load-mode="${g.mode}" data-title-load-slot="${sl.key}" data-title-load-route="${route}" data-title-load-diff="${difficulty}" data-title-load-control-mode="${controlMode}" ${hasData ? '' : 'disabled'}>读取</button>
            </div>
          </div>
        `);
      }
    }
    listEl.innerHTML = parts.join('');
    listEl.querySelectorAll('[data-title-load-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dlg = el('title-load-dialog');
        if (dlg) {
          if (typeof dlg.close === 'function' && dlg.open) dlg.close('load');
          else { dlg.open = false; dlg.hidden = true; }
        }
        enterSandbox(
          btn.dataset.titleLoadRoute || 'farm',
          btn.dataset.titleLoadDiff || 'easy',
          btn.dataset.titleLoadMode || 'solo',
          {
            loadSlotKey: btn.dataset.titleLoadSlot,
            controlMode: btn.dataset.titleLoadControlMode || 'api',
          }
        );
      });
    });
  }

  function openLoadDialog() {
    const dlg = el('title-load-dialog');
    if (!dlg) return;
    getSharedAudio()?.unlock?.();
    getSharedAudio()?.play?.('click');
    renderTitleLoadDialog();
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.hidden = false;
      dlg.open = true;
    }
  }

  function renderVideoOverlay() {
    if (!video) return;
    const t = Math.min(total, video.currentTime || 0);
    const act = acts.findLastIndex((a) => t >= a.start);
    const local = t - acts[Math.max(0, act)].start;
    if (act >= 0 && act !== displayedAct) {
      displayedAct = act;
      if (el('chapter-index')) el('chapter-index').textContent = `第${'一二三四'[act]}幕`;
      if (el('chapter-name')) el('chapter-name').textContent = acts[act].title;
      if (el('caption-first')) el('caption-first').textContent = acts[act].lines[0];
      if (el('caption-second')) el('caption-second').textContent = acts[act].lines[1];
      chapters.forEach((b, i) => b.setAttribute('aria-current', i === act ? 'step' : 'false'));
    }
    if (clock?.firstChild) clock.firstChild.nodeValue = `00:${String(Math.floor(t)).padStart(2, '0')} `;
    tracks.forEach((tr, i) => {
      if (tr) tr.style.transform = `scaleX(${clamp((t - acts[i].start) / acts[i].duration)})`;
    });
    const closing = t >= decisionStart;
    if (chapter) chapter.hidden = closing;
    const fadeIn = ease((local - (act === 0 ? 0.6 : 0.18)) / 0.37);
    if (captions) {
      captions.hidden = closing || fadeIn <= 0;
      captions.style.opacity = fadeIn;
    }
  }

  function tick() {
    if (!video || video.paused) return;
    renderVideoOverlay();
    frame = requestAnimationFrame(tick);
  }

  function stopPrologueVideo() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    try { video?.pause?.(); } catch (_err) {}
    if (playIcon) playIcon.textContent = '▶';
  }

  function showTitleScreen() {
    launched = false;
    stopPrologueVideo();
    openPreGameSettings(false);
    if (prologueShell) prologueShell.hidden = true;
    if (gameShell) gameShell.hidden = true;
    if (exitScreen) exitScreen.hidden = true;
    if (titleShell) titleShell.hidden = false;
    refreshTitleSaves();
    startMenuBgmIfReady();
  }

  function loadSavedApiMeta() {
    try {
      const raw = getStorage()?.getItem?.(AI_META_STORAGE_KEY);
      if (!raw) return;
      const rec = JSON.parse(raw);
      if (rec?.endpoint && el('setup-ai-endpoint')) el('setup-ai-endpoint').value = rec.endpoint;
      if (rec?.model && el('setup-ai-model')) el('setup-ai-model').value = rec.model;
      if (rec?.thinking && el('setup-ai-thinking')) el('setup-ai-thinking').value = rec.thinking;
    } catch (_err) {}
  }

  function readSetupApiConfig() {
    const endpoint = el('setup-ai-endpoint')?.value?.trim() || '';
    const model = el('setup-ai-model')?.value?.trim() || '';
    const key = el('setup-ai-key')?.value?.trim() || '';
    const thinking = el('setup-ai-thinking')?.value || 'deepseek';
    if (!endpoint || !model) return null;
    return { endpoint, model, key, thinking };
  }

  function persistNonSecretApiMeta(cfg) {
    if (!cfg) return;
    try {
      // 严禁把 API 密钥写入本地存储或存档，仅记住非敏感接口地址与模型名
      getStorage()?.setItem?.(AI_META_STORAGE_KEY, JSON.stringify({
        endpoint: cfg.endpoint,
        model: cfg.model,
        thinking: cfg.thinking,
      }));
    } catch (_err) {}
  }

  function populatePersonaEditor(card) {
    if (!card) return;
    if (el('setup-card-name')) el('setup-card-name').value = card.name || '';
    if (el('setup-card-traits')) el('setup-card-traits').value = card.traits || '';
    if (el('setup-card-speech')) el('setup-card-speech').value = card.speechStyle || '';
    if (el('setup-card-priorities')) el('setup-card-priorities').value = card.priorities || '';
    if (el('setup-card-taboos')) el('setup-card-taboos').value = card.taboos || '';
    if (el('setup-card-summary')) el('setup-card-summary').value = card.summary || '';
    if (el('setup-persona-card-editor')) el('setup-persona-card-editor').hidden = false;
  }

  function readPersonaEditor(confirmed = false) {
    const name = el('setup-card-name')?.value?.trim() || '';
    const prompt = el('setup-ai-persona-prompt')?.value?.trim() || '';
    if (!name && !prompt) return null;
    const normFn = window.HedongCompanion?.normalizePersonaCard;
    const raw = {
      prompt,
      name: name || '河东客宗',
      traits: el('setup-card-traits')?.value?.trim() || '',
      speechStyle: el('setup-card-speech')?.value?.trim() || '',
      priorities: el('setup-card-priorities')?.value?.trim() || '',
      taboos: el('setup-card-taboos')?.value?.trim() || '',
      summary: el('setup-card-summary')?.value?.trim() || prompt,
      confirmed: Boolean(confirmed),
      lockedAt: confirmed ? new Date().toISOString() : null,
    };
    return typeof normFn === 'function' ? normFn(raw) : raw;
  }

  function setSetupControlMode(controlMode = 'api') {
    selectedControlMode = controlMode === 'bridge' ? 'bridge' : 'api';
    const isBridge = selectedControlMode === 'bridge';
    document.querySelectorAll?.('.setup-source-btn')?.forEach((b) => {
      b.classList.toggle('active', b.dataset.controlMode === selectedControlMode);
    });
    if (el('setup-ai-api-col')) el('setup-ai-api-col').hidden = isBridge;
    if (el('setup-ai-bridge-col')) el('setup-ai-bridge-col').hidden = !isBridge;
    if (el('btn-setup-generate-persona')) el('btn-setup-generate-persona').hidden = isBridge;
    if (isBridge && el('setup-persona-card-editor')) {
      el('setup-persona-card-editor').hidden = false;
      if (el('setup-ai-persona-status')) {
        el('setup-ai-persona-status').textContent = '外部陪玩模式无需 API：可直接填写名号与人设并点击「确认并锁定角色卡」，或留空入局由外部陪玩自行发挥。';
      }
    }
  }

  function setSetupPlayMode(playMode = 'solo') {
    selectedPlayMode = playMode === 'sandbox_companion' ? 'sandbox_companion' : 'solo';
    const isAi = selectedPlayMode === 'sandbox_companion';
    document.querySelectorAll?.('.setup-mode-btn')?.forEach((b) => {
      b.classList.toggle('active', b.dataset.playMode === selectedPlayMode);
    });
    const aiSec = el('setup-ai-config-section');
    if (aiSec) aiSec.hidden = !isAi;
    const kicker = el('setup-topbar-kicker');
    if (kicker) {
      kicker.textContent = isAi
        ? 'AI 沙盘陪玩 · 择立足路线、配模型接口或外部桥接与角色卡'
        : '启卷定策 · 选择立足路线与离乡余资';
    }
    const enterBtn = el('enter-world');
    if (enterBtn) {
      enterBtn.textContent = isAi ? '入主河东 · 开启 AI 沙盘陪玩 ▸' : '入主河东 · 踏勘立社 ▸';
    }
    if (isAi) {
      loadSavedApiMeta();
      setSetupControlMode(selectedControlMode);
    }
  }

  function showSetup(opts = {}) {
    stopPrologueVideo();
    if (titleShell) titleShell.hidden = true;
    if (exitScreen) exitScreen.hidden = true;
    if (gameShell) gameShell.hidden = true;
    if (prologueShell) prologueShell.hidden = false;
    if (cover) cover.hidden = true;
    if (reel) reel.hidden = true;
    if (transport) transport.hidden = true;
    if (setupPanel) setupPanel.hidden = false;
    setSetupPlayMode(opts?.playMode || 'solo');
    startMenuBgmIfReady();
  }

  function playPrologueVideo(returnMode = 'setup') {
    videoReturnMode = returnMode;
    getSharedAudio()?.unlock?.();
    getSharedAudio()?.bgm?.pause?.();
    if (titleShell) titleShell.hidden = true;
    if (exitScreen) exitScreen.hidden = true;
    if (gameShell) gameShell.hidden = true;
    if (prologueShell) prologueShell.hidden = false;
    if (setupPanel) setupPanel.hidden = true;
    if (cover) cover.hidden = true;
    if (reel) reel.hidden = false;
    if (transport) transport.hidden = false;
    if (video) {
      video.currentTime = 0;
      video.play?.().catch(() => {});
      if (playIcon) playIcon.textContent = 'Ⅱ';
      frame = requestAnimationFrame(tick);
    }
  }

  function syncPreGameSettingsUi() {
    const audio = getSharedAudio();
    if (!audio) return;
    const s = audio.getSettings();
    if (el('set-bgm-vol')) el('set-bgm-vol').value = String(Math.round(s.bgmVolume * 100));
    if (el('set-bgm-val')) el('set-bgm-val').textContent = `${Math.round(s.bgmVolume * 100)}%`;
    if (el('set-bgm-toggle')) {
      el('set-bgm-toggle').textContent = s.bgmEnabled ? '开启' : '静音';
      el('set-bgm-toggle').classList.toggle('active', s.bgmEnabled);
    }
    if (el('set-sfx-vol')) el('set-sfx-vol').value = String(Math.round(s.sfxVolume * 100));
    if (el('set-sfx-val')) el('set-sfx-val').textContent = `${Math.round(s.sfxVolume * 100)}%`;
    if (el('set-sfx-toggle')) {
      el('set-sfx-toggle').textContent = s.sfxEnabled ? '开启' : '关闭';
      el('set-sfx-toggle').classList.toggle('active', s.sfxEnabled);
    }
    if (el('set-edge-toggle')) {
      el('set-edge-toggle').textContent = s.edgeScrollEnabled ? '已开启' : '已关闭';
      el('set-edge-toggle').classList.toggle('active', s.edgeScrollEnabled);
    }
    if (el('set-edge-margin')) el('set-edge-margin').value = String(s.edgeMargin ?? 56);
    if (el('set-edge-margin-val')) el('set-edge-margin-val').textContent = `${s.edgeMargin ?? 56}px`;
    if (el('set-edge-speed')) el('set-edge-speed').value = String(Math.round((s.edgeSpeedMult ?? 1.0) * 100));
    if (el('set-edge-speed-val')) el('set-edge-speed-val').textContent = `${(s.edgeSpeedMult ?? 1.0).toFixed(1)}×`;
  }

  function abortPreGameSettings() {
    if (preGameSettingsAbort) {
      preGameSettingsAbort.abort();
      preGameSettingsAbort = null;
    }
  }

  function openPreGameSettings(show) {
    if (launched) return;
    const modal = el('settings-modal');
    if (!modal) return;
    abortPreGameSettings();
    modal.hidden = !show;
    if (!show) return;

    if (el('setting-row-tutorial')) el('setting-row-tutorial').hidden = true;
    if (el('settings-save-block')) el('settings-save-block').hidden = true;
    if (el('settings-session-block')) el('settings-session-block').hidden = true;

    const audio = getSharedAudio();
    syncPreGameSettingsUi();

    preGameSettingsAbort = new AbortController();
    const { signal } = preGameSettingsAbort;

    const closeModal = () => {
      audio?.play?.('click');
      openPreGameSettings(false);
    };
    el('settings-close-x')?.addEventListener('click', closeModal, { signal });
    el('settings-close')?.addEventListener('click', closeModal, { signal });
    el('settings-reset')?.addEventListener('click', () => {
      audio?.resetDefaults?.();
      audio?.play?.('click');
      syncPreGameSettingsUi();
    }, { signal });
    el('set-bgm-vol')?.addEventListener('input', (e) => {
      audio?.unlock?.();
      audio?.setBgmVolume?.(Number(e.target.value) / 100);
      syncPreGameSettingsUi();
    }, { signal });
    el('set-sfx-vol')?.addEventListener('input', (e) => {
      audio?.unlock?.();
      audio?.setSfxVolume?.(Number(e.target.value) / 100);
      syncPreGameSettingsUi();
    }, { signal });
    el('set-sfx-vol')?.addEventListener('change', () => audio?.play?.('click'), { signal });
    el('set-bgm-toggle')?.addEventListener('click', () => {
      audio?.unlock?.();
      audio?.toggleBgm?.();
      audio?.play?.('click');
      syncPreGameSettingsUi();
    }, { signal });
    el('set-sfx-toggle')?.addEventListener('click', () => {
      audio?.unlock?.();
      audio?.toggleSfx?.();
      syncPreGameSettingsUi();
    }, { signal });
    el('set-edge-toggle')?.addEventListener('click', () => {
      audio?.unlock?.();
      if (audio) audio.setEdgeScrollEnabled?.(!audio.edgeScrollEnabled);
      audio?.play?.('click');
      syncPreGameSettingsUi();
    }, { signal });
    el('set-edge-margin')?.addEventListener('input', (e) => {
      audio?.unlock?.();
      audio?.setEdgeMargin?.(Number(e.target.value));
      syncPreGameSettingsUi();
    }, { signal });
    el('set-edge-speed')?.addEventListener('input', (e) => {
      audio?.unlock?.();
      audio?.setEdgeSpeedMult?.(Number(e.target.value) / 100);
      syncPreGameSettingsUi();
    }, { signal });
    el('set-fullscreen-btn')?.addEventListener('click', (e) => {
      audio?.unlock?.();
      audio?.play?.('click');
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
      e.currentTarget?.blur?.();
    }, { signal });
    document.addEventListener?.('keydown', (e) => {
      if (launched || modal.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        openPreGameSettings(false);
      }
    }, { signal });
  }

  function openLeaveConfirm({ action = 'return_title', canAutoSave = false, onConfirm } = {}) {
    const dlg = el('confirm-leave-dialog');
    if (!dlg) {
      if (typeof onConfirm === 'function') onConfirm('leave');
      return;
    }
    if (activeConfirmCleanup) {
      activeConfirmCleanup();
      activeConfirmCleanup = null;
    }

    const titleEl = el('confirm-leave-title');
    const descEl = el('confirm-leave-desc');
    const saveBtn = el('confirm-leave-save-btn');
    const directBtn = el('confirm-leave-direct-btn');
    const cancelBtn = el('confirm-leave-cancel-btn');

    if (action === 'quit_game') {
      if (titleEl) titleEl.textContent = '确认结束游戏？';
      if (descEl) {
        descEl.textContent = canAutoSave
          ? '即将退出《河东残鼎》。是否先将当前局势存入「季末自动存档」再退出？'
          : '即将封存卷宗并退出《河东残鼎》。';
      }
      if (saveBtn) {
        saveBtn.hidden = !canAutoSave;
        saveBtn.textContent = '自动存档并退出';
      }
      if (directBtn) directBtn.textContent = canAutoSave ? '不保存退出' : '确认退出';
    } else {
      if (titleEl) titleEl.textContent = '确认退回初始界面？';
      if (descEl) {
        descEl.textContent = canAutoSave
          ? '即将退出当前对局并返回初始主界面。是否先存入「季末自动存档」？'
          : '尚未正式立社启卷，退回初始界面不会保留当前选址草图。';
      }
      if (saveBtn) {
        saveBtn.hidden = !canAutoSave;
        saveBtn.textContent = '自动存档并返回';
      }
      if (directBtn) directBtn.textContent = canAutoSave ? '不保存返回' : '确认返回';
    }

    let resolved = false;
    const ac = new AbortController();
    const finish = (choice) => {
      if (resolved) return;
      resolved = true;
      dlg.returnValue = '';
      ac.abort();
      activeConfirmCleanup = null;
      if ((choice === 'save_leave' || choice === 'leave') && typeof onConfirm === 'function') {
        onConfirm(choice);
      }
    };

    dlg.returnValue = '';
    dlg.addEventListener('close', () => finish(dlg.returnValue || 'cancel'), { signal: ac.signal });

    // Fallback for headless DOM stubs without native form[method=dialog] close behavior
    const wireFallback = (btn, val) => {
      btn?.addEventListener('click', () => {
        if (typeof dlg.showModal !== 'function') {
          dlg.open = false;
          dlg.hidden = true;
          dlg.returnValue = val;
          finish(val);
        }
      }, { signal: ac.signal });
    };
    wireFallback(cancelBtn, 'cancel');
    wireFallback(saveBtn, 'save_leave');
    wireFallback(directBtn, 'leave');

    activeConfirmCleanup = () => ac.abort();

    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.hidden = false;
      dlg.open = true;
    }
  }

  function performQuit() {
    launched = false;
    stopPrologueVideo();
    openPreGameSettings(false);
    const audio = getSharedAudio();
    try { audio?.bgm?.pause?.(); } catch (_err) {}
    if (titleShell) titleShell.hidden = true;
    if (prologueShell) prologueShell.hidden = true;
    if (gameShell) gameShell.hidden = true;
    if (el('settings-modal')) el('settings-modal').hidden = true;
    if (exitScreen) exitScreen.hidden = false;
    try { window.close?.(); } catch (_err) {}
  }

  function enterSandbox(route = selectedRoute, difficulty = selectedDiff, mode = 'solo', opts = {}) {
    if (launched) return null;
    launched = true;
    abortPreGameSettings();
    stopPrologueVideo();
    if (titleShell) titleShell.hidden = true;
    if (prologueShell) prologueShell.hidden = true;
    if (exitScreen) exitScreen.hidden = true;
    if (gameShell) gameShell.hidden = false;
    const ctrl = window.HedongHUD.createGameController(route, difficulty, mode, opts);
    ctrl.start();
    if (opts.loadSlotKey && typeof ctrl.loadSlot === 'function') {
      ctrl.loadSlot(opts.loadSlotKey);
    }
    ctrl.audio?.unlock?.();
    window.__HEDONG_GAME__ = ctrl;
    return ctrl;
  }

  el('btn-title-continue')?.addEventListener('click', () => {
    const saves = scanAllSaves();
    const latest = saves[0];
    if (!latest) return;
    getSharedAudio()?.play?.('click');
    enterSandbox(latest.route || 'farm', latest.difficulty || 'easy', latest.mode || 'solo', {
      loadSlotKey: latest.slotKey,
      controlMode: latest.controlMode || 'api',
    });
  });
  el('btn-title-load')?.addEventListener('click', openLoadDialog);
  el('btn-title-new')?.addEventListener('click', () => {
    getSharedAudio()?.unlock?.();
    getSharedAudio()?.play?.('click');
    showSetup();
  });
  el('btn-title-settings')?.addEventListener('click', () => {
    getSharedAudio()?.unlock?.();
    getSharedAudio()?.play?.('click');
    openPreGameSettings(el('settings-modal')?.hidden !== false);
  });
  el('btn-title-quit')?.addEventListener('click', () => {
    getSharedAudio()?.unlock?.();
    getSharedAudio()?.play?.('click');
    openLeaveConfirm({
      action: 'quit_game',
      canAutoSave: false,
      onConfirm: () => performQuit(),
    });
  });
  el('btn-title-motion-toggle')?.addEventListener('click', (e) => {
    const bgMap = el('title-bg-map');
    if (!bgMap) return;
    const paused = bgMap.classList.toggle('motion-paused');
    e.currentTarget.textContent = paused ? '开启动态' : '暂停背景';
  });
  el('btn-exit-back-title')?.addEventListener('click', () => {
    getSharedAudio()?.play?.('click');
    showTitleScreen();
  });
  el('btn-setup-back-title')?.addEventListener('click', () => {
    getSharedAudio()?.play?.('click');
    showTitleScreen();
  });
  el('btn-cover-back-title')?.addEventListener('click', () => {
    getSharedAudio()?.play?.('click');
    showTitleScreen();
  });
  el('btn-setup-watch-prologue')?.addEventListener('click', () => {
    getSharedAudio()?.play?.('click');
    playPrologueVideo('setup');
  });

  el('start-prologue')?.addEventListener('click', () => playPrologueVideo('setup'));
  el('skip-to-sandbox')?.addEventListener('click', () => enterSandbox('farm', 'easy'));
  el('enter-sandbox-companion')?.addEventListener('click', () => {
    getSharedAudio()?.unlock?.();
    getSharedAudio()?.play?.('click');
    showSetup({ playMode: 'sandbox_companion' });
  });
  el('enter-spectator')?.addEventListener('click', () => enterSandbox('farm', 'easy', 'spectator'));
  el('skip-prologue')?.addEventListener('click', () => showSetup({ playMode: selectedPlayMode }));
  for (const id of ['enter-companion', 'setup-companion']) {
    el(id)?.addEventListener('click', () => enterSandbox('farm', selectedDiff, 'companion'));
  }
  for (const id of ['enter-ai-test', 'setup-ai-test']) {
    el(id)?.addEventListener('click', () => enterSandbox('farm', 'easy', 'test'));
  }
  for (const btn of document.querySelectorAll?.('.setup-mode-btn') || []) {
    btn.addEventListener('click', () => setSetupPlayMode(btn.dataset.playMode));
  }
  for (const btn of document.querySelectorAll?.('.setup-source-btn') || []) {
    btn.addEventListener('click', () => setSetupControlMode(btn.dataset.controlMode));
  }
  el('setup-ai-model-select')?.addEventListener('change', (e) => {
    const val = e.target?.value || '';
    if (val && el('setup-ai-model')) el('setup-ai-model').value = val;
  });
  el('btn-setup-fetch-models')?.addEventListener('click', async () => {
    const btn = el('btn-setup-fetch-models');
    const statusEl = el('setup-ai-api-status');
    const endpoint = el('setup-ai-endpoint')?.value?.trim() || '';
    const key = el('setup-ai-key')?.value?.trim() || '';
    const thinking = el('setup-ai-thinking')?.value || 'deepseek';
    if (!endpoint) {
      if (statusEl) statusEl.textContent = '请先填写模型接口地址（例如 http://127.0.0.1:11434/v1）。';
      return;
    }
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = '正在测试连接并拉取模型列表…';
    try {
      const res = await window.HedongCompanionAgent.fetchModelList({ endpoint, key, thinking });
      const selRow = el('setup-ai-model-select-row');
      const sel = el('setup-ai-model-select');
      const modelInput = el('setup-ai-model');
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
          if (!cur || !res.models.includes(cur)) {
            modelInput.value = res.models[0];
          }
          sel.value = modelInput.value;
        }
      }
      persistNonSecretApiMeta({ endpoint: res.chatUrl, model: modelInput?.value?.trim() || res.models[0] || '', thinking });
      const proxyNote = res.viaProxy ? '（经桌面端同源转发防跨域）' : '';
      if (statusEl) {
        statusEl.textContent = res.models.length > 0
          ? `连接成功${proxyNote}！获取到 ${res.models.length} 个模型，聊天接口：${res.chatUrl}`
          : `连接成功${proxyNote}，但接口返回空模型列表，请手动填写模型名。`;
      }
    } catch (error) {
      if (statusEl) statusEl.textContent = error.message || '连接失败，请检查地址与本地服务状态。';
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  el('btn-setup-edit-persona-manual')?.addEventListener('click', () => {
    const editor = el('setup-persona-card-editor');
    if (editor) editor.hidden = false;
    if (!el('setup-card-name')?.value && el('setup-ai-persona-prompt')?.value?.trim()) {
      if (el('setup-card-summary')) el('setup-card-summary').value = el('setup-ai-persona-prompt').value.trim();
    }
  });
  el('btn-setup-generate-persona')?.addEventListener('click', async () => {
    const statusEl = el('setup-ai-persona-status');
    const genBtn = el('btn-setup-generate-persona');
    const prompt = el('setup-ai-persona-prompt')?.value?.trim() || '';
    const apiCfg = readSetupApiConfig();
    if (!apiCfg) {
      if (statusEl) statusEl.textContent = '请先填写完整的模型请求地址与模型名称，再生成角色卡（不会切换本地脚本）。';
      return;
    }
    if (!prompt) {
      if (statusEl) statusEl.textContent = '请先输入简短人设描述。';
      return;
    }
    if (genBtn) genBtn.disabled = true;
    if (statusEl) statusEl.textContent = '正在请求外部模型生成角色卡…';
    try {
      persistNonSecretApiMeta(apiCfg);
      const card = await window.HedongCompanionAgent.generatePersonaCard(prompt, apiCfg);
      setupPersonaCard = card;
      populatePersonaEditor(card);
      if (statusEl) statusEl.textContent = `已生成角色卡预览【${card.name}】，可直接编辑后点击「确认并锁定角色卡」。`;
    } catch (error) {
      if (statusEl) statusEl.textContent = `${error.message || '生成失败'}（可调整配置后重试）`;
    } finally {
      if (genBtn) genBtn.disabled = false;
    }
  });
  el('btn-setup-confirm-persona')?.addEventListener('click', () => {
    const card = readPersonaEditor(true);
    const statusEl = el('setup-ai-persona-status');
    if (!card) {
      if (statusEl) statusEl.textContent = '请先填写势力/人物名号或简短人设后再确认。';
      return;
    }
    setupPersonaCard = card;
    if (statusEl) statusEl.textContent = `角色卡【${card.name}】已确认并锁定，入局后聊天与行动将共用此角色卡。`;
  });

  playBtn?.addEventListener('click', () => {
    if (!video) return;
    if (video.paused) {
      if (cover) cover.hidden = true;
      video.play?.().catch(() => {});
      if (playIcon) playIcon.textContent = 'Ⅱ';
      frame = requestAnimationFrame(tick);
    } else {
      video.pause?.();
      if (playIcon) playIcon.textContent = '▶';
    }
  });

  el('audio-toggle')?.addEventListener('click', (e) => {
    if (!video) return;
    video.muted = !video.muted;
    e.currentTarget.setAttribute('aria-pressed', String(!video.muted));
  });

  chapters.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      if (!video) return;
      if (cover) cover.hidden = true;
      video.currentTime = acts[idx].start;
      video.play?.().catch(() => {});
      if (playIcon) playIcon.textContent = 'Ⅱ';
      frame = requestAnimationFrame(tick);
    });
  });

  video?.addEventListener?.('ended', () => {
    if (videoReturnMode === 'setup') showSetup();
    else showTitleScreen();
  });

  for (const btn of document.querySelectorAll?.('.route-card') || []) {
    btn.addEventListener('click', () => {
      selectedRoute = btn.dataset.route;
      document.querySelectorAll('.route-card').forEach((b) => b.classList.toggle('active', b === btn));
    });
  }

  for (const btn of document.querySelectorAll?.('.diff-card') || []) {
    btn.addEventListener('click', () => {
      selectedDiff = btn.dataset.diff;
      document.querySelectorAll('.diff-card').forEach((b) => b.classList.toggle('active', b === btn));
    });
  }

  el('enter-world')?.addEventListener('click', () => {
    if (selectedPlayMode === 'sandbox_companion') {
      let apiConfig = null;
      if (selectedControlMode !== 'bridge') {
        apiConfig = readSetupApiConfig();
        if (apiConfig) {
          try {
            window.HedongCompanionAgent?.validateApiSettings?.(apiConfig);
            persistNonSecretApiMeta(apiConfig);
          } catch (err) {
            if (el('setup-ai-persona-status')) el('setup-ai-persona-status').textContent = err.message;
            return;
          }
        }
      }
      const editorVisible = el('setup-persona-card-editor') && !el('setup-persona-card-editor').hidden;
      const personaCard = setupPersonaCard?.confirmed
        ? setupPersonaCard
        : (editorVisible ? readPersonaEditor(true) : (setupPersonaCard ? { ...setupPersonaCard, confirmed: true } : null));
      enterSandbox(selectedRoute, selectedDiff, 'sandbox_companion', {
        apiConfig,
        personaCard,
        controlMode: selectedControlMode,
      });
      return;
    }
    enterSandbox(selectedRoute, selectedDiff, 'solo');
  });

  document.addEventListener?.('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (setupPanel && !setupPanel.hidden && (e.key === '1' || e.key === '2')) {
      selectedRoute = e.key === '1' ? 'farm' : 'bandit';
      document.querySelectorAll('.route-card').forEach((b) => b.classList.toggle('active', b.dataset.route === selectedRoute));
    }
  });

  refreshTitleSaves();

  window.HedongTitleMenu = {
    scanAllSaves,
    refreshTitleSaves,
    showTitleScreen,
    showSetup,
    openPreGameSettings,
    openLoadDialog,
    openLeaveConfirm,
    performQuit,
    enterSandbox,
    isLaunched: () => launched,
  };
})();
