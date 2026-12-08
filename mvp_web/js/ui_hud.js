/**
 * ui_hud.js — P 社桌面端三页签 HUD、空格暂停、全局音效/BGM、政策冷却、猎户告警与攻村事件绑定
 */
window.HedongHUD = (() => {
  function createGameController(route = 'farm', difficulty = 'easy', mode = 'solo', opts = {}) {
    const audio = (typeof window !== 'undefined' && window.__HEDONG_SHARED_AUDIO__)
      ? window.__HEDONG_SHARED_AUDIO__
      : new window.HedongAudio.AudioEngine();
    if (typeof window !== 'undefined') window.__HEDONG_SHARED_AUDIO__ = audio;
    let destroyed = false;
    const spectator = mode === 'spectator';
    const sandboxCompanion = mode === 'sandbox_companion';
    let warJump = null;
    let lastJumpMilestone = null;
    let observedActorId = null;
    const sim = new window.HedongSim.SimEngine(window.BALANCE_CONFIG_V5, window.PROVINCES_V5_META);
    sim.initCampaign(route, difficulty, { spectator, companionSandbox: sandboxCompanion });
    const actorsMgr = new window.HedongActors.ActorsManager(sim, audio);
    const eventEngine = new window.HedongEvents.EventEngine(sim, actorsMgr, audio);
    const ledger = window.HedongWar ? new window.HedongWar.WarLedger(sim, actorsMgr) : null;
    sim.warLedger = ledger;
    const campaign = (mode === 'solo' || mode === 'spectator')
      ? null
      : (sandboxCompanion
        ? new window.HedongCompanion.SandboxCompanionCampaign(sim, actorsMgr, eventEngine, ledger, {
          personaCard: opts?.personaCard || null,
          controlMode: opts?.controlMode === 'bridge' ? 'bridge' : 'api',
        })
        : new window.HedongCompanion.CompanionCampaign(sim, actorsMgr, eventEngine, ledger, mode));
    if (mode === 'test') sim.randomSource = () => campaign.random();
    if (campaign && !sandboxCompanion) campaign.loadFixture();
    let companionPanel;
    let companionAgent = null;
    function syncCompanionAgentMode() {
      if (!sandboxCompanion || !campaign) return;
      const wantBridge = campaign.state?.controlMode === 'bridge';
      const isCurrentlyBridge = Boolean(companionAgent?.isExternalBridge);
      if (companionAgent && isCurrentlyBridge === wantBridge) return;
      companionAgent?.destroy?.();
      if (wantBridge) {
        companionAgent = new window.HedongCompanionAgent.ExternalBridgeAgent(campaign, () => {
          companionPanel?.render(true);
          refreshAll();
        });
      } else {
        companionAgent = new window.HedongCompanionAgent.CompanionAgent(campaign, () => {
          companionPanel?.render(true);
          refreshAll();
        });
      }
      if (typeof window !== 'undefined' && window.__chunqiuApp) {
        window.__chunqiuApp.companionAgent = companionAgent;
      }
      companionPanel?.setAgent?.(companionAgent);
    }

    if (sandboxCompanion && campaign?.state?.controlMode === 'bridge') {
      companionAgent = new window.HedongCompanionAgent.ExternalBridgeAgent(campaign, () => {
        companionPanel?.render(true);
        refreshAll();
      });
    } else if (mode === 'companion' || sandboxCompanion) {
      companionAgent = new window.HedongCompanionAgent.CompanionAgent(campaign, () => {
        companionPanel?.render(true);
        if (sandboxCompanion) refreshAll();
      });
      if (sandboxCompanion && opts?.apiConfig) {
        try { companionAgent.configure(opts.apiConfig); } catch (err) { companionAgent.status = err.message; }
      }
    }
    if (typeof window !== 'undefined') {
      window.__chunqiuApp = { sim, actors: actorsMgr, eventEngine, ledger, mode, campaign, companionAgent };
    }
    const saveKey = (slot) => mode === 'solo' ? 'hedong_v5_save_' + slot : 'hedong_v5_' + mode + '_save_' + slot;

    // V7.0：取消开局零成本白嫖斥候；仅于人力槽分配 1–2 户后实人成编（占山初始先由同步校验决定）
    if (sim.playerSettlementId) {
      actorsMgr.syncPlayerReconUnits({ quiet: true });
    }

    const $ = (id) => document.getElementById(id);
    const tooltip = $('map-tooltip');
    const shell = $('game-shell');
    shell.dataset.spectator = String(spectator);
    const observerControls = $('spectator-controls');
    if (observerControls) observerControls.hidden = !spectator;
    for (const id of ['hud-resources', 'top-left-stack', 'side-panel', 'side-rail', 'commander-dock',
      'locator-zhou-actions', 'combat-command-controls']) {
      const panel = $(id);
      if (panel) panel.inert = spectator;
    }
    const mapHome = $('btn-minimap-home');
    if (mapHome) mapHome.title = spectator ? '回到河东全图' : '居中主邑';
    let selectedFoundTileId = null;
    let patrolRouteEditMode = false;
    let outpostBuildMode = false;
    let selectedWildActorId = null;
    let inspectedProvId = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId)?.anchor_id : null;
    let inspectedOutpostId = null;
    let currentTab = 'govern';
    const SUBTABS = {
      govern: ['labor', 'build', 'households'],
      policy: ['decrees', 'draft', 'status'],
      tech: ['tree', 'clan'],
      inspect: ['diplomacy', 'commerce', 'military'],
    };
    const activeSubTabs = { govern: 'labor', policy: 'decrees', tech: 'tree', inspect: 'diplomacy' };
    let lastInspectTargetKind = null;
    let laborPrefsExpanded = false;
    let selectedTechDetailId = null;
    let lastRefugeeTargetCount = 0;
    let uiPrefs = typeof audio.getUiPrefs === 'function' ? audio.getUiPrefs() : {
      sideCollapsed: false,
      sideHidden: false,
      sideWidth: 356,
      minimapCollapsed: false,
      forecastCollapsed: true,
      bannerCompact: false,
      chronicleExpanded: false,
      hudHidden: false,
      tutorialDismissed: false,
      tutorialCollapsed: false,
      tutorialCompleted: false,
      tutorialStep: 0,
      sections: { secHh: true, secLabor: true, secTax: true, secActions: true, secDefense: true },
    };
    let forecastCollapsed = typeof uiPrefs.forecastCollapsed === 'boolean' ? uiPrefs.forecastCollapsed : true;
    let forecastAutoTimer = null;
    let lastForecastUrgencyKey = null;
    let chronicleFilter = 'all';
    let lastAnnouncedEventText = null;
    let lastSeenToastId = null;
    let toastTimer = null;
    let dayAccumMs = 0;
    const getPerfNow = () => ((typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : 0);
    const SIDE_THROTTLE_MS = 120;
    let sideDirty = false;
    let lastSideRenderMs = 0;
    let prevSideObscured = Boolean(uiPrefs.sideCollapsed || uiPrefs.sideHidden || uiPrefs.hudHidden);
    const createUiPerf = () => ({
      autoTicks: 0,
      daysAdvanced: 0,
      coreHudUpdates: 0,
      sideFlushes: 0,
      sideSkippedThrottle: 0,
      sideSkippedCollapsed: 0,
      hiddenSubpanelRenders: 0,
      subpanelRenderCounts: {},
      autoHudSamples: [],
      reset() {
        this.autoTicks = 0;
        this.daysAdvanced = 0;
        this.coreHudUpdates = 0;
        this.sideFlushes = 0;
        this.sideSkippedThrottle = 0;
        this.sideSkippedCollapsed = 0;
        this.hiddenSubpanelRenders = 0;
        this.subpanelRenderCounts = {};
        this.autoHudSamples = [];
      },
    });
    const perf = {
      last: null,
      days: [],
      maxSimDayMs: 0,
      floodPeakSettleMs: null,
      totalAstarCalls: 0,
      totalAstarFastFail: 0,
      totalAstarCapHits: 0,
      ui: createUiPerf(),
    };
    if (typeof window !== 'undefined') {
      window.__hedongPerf = perf;
      window.hedongPerfReport = () => console.table(perf.days.slice(-30));
    }
    let customDraftCount = null;
    let customDraftUserEdited = false;
    let customArcherCount = 0;
    let customVassalArcherCount = 0;
    let lastVassalLevySid = null;
    let customTransferCount = null;
    let customTransferUserEdited = false;
    let lastTransferTargetSid = null;
    let selectedReliefActorId = null;
    let customReliefGrain = null;
    let customReliefUserEdited = false;
    const getMsPerDay = (spd) => (spd === 4 ? 42 : (spd === 2 ? 95 : (spd === 0.5 ? 380 : 190)));
    let tutWinterTouched = false;
    let tutSaltExpTriggered = false;
    let tutWaterChecked = false;
    let tutWaterBaseline = null;
    let tutReviewActive = false;

    const getInspectedTransferBounds = () => {
      const sid = $('btn-kin-pull')?.dataset?.sid || $('btn-kin-push')?.dataset?.sid || lastTransferTargetSid;
      if (!sid) return { maxPull: 0, maxPush: 0, maxTr: 0 };
      const trKind = $('kin-transfer-kind')?.value === 'serf' ? 'serf' : 'free';
      const pullChk = sim.canTransferKinPopulation(sid, 'to_main', trKind);
      const pushChk = sim.canTransferKinPopulation(sid, 'to_branch', trKind);
      const maxPull = pullChk.ok ? pullChk.count : 0;
      const maxPush = pushChk.ok ? pushChk.count : 0;
      return { maxPull, maxPush, maxTr: Math.max(maxPull, maxPush) };
    };

    const getPlayerDraftRoom = (psArg = null) => {
      const ps = psArg || (sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null);
      if (!ps) return 0;
      const maxCap = sim.getSettlementMaxArmyCap(ps);
      const deployed = actorsMgr.getDeployedMenForSettlement('player_main');
      return Math.max(0, maxCap - deployed);
    };

    const syncDraftSizeUI = (drArg = null) => {
      const ps = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      const room = getPlayerDraftRoom(ps);
      if (!customDraftUserEdited || customDraftCount == null) {
        customDraftCount = room;
      }
      if (room > 0) {
        customDraftCount = Math.max(1, Math.min(room, Math.round(customDraftCount)));
      } else {
        customDraftCount = 0;
      }
      const archerUnlocked = Boolean(ps && (ps.tier || 1) >= 3);
      customArcherCount = (archerUnlocked && room > 0)
        ? Math.max(0, Math.min(customDraftCount, Math.round(Number(customArcherCount) || 0)))
        : 0;
      const dr = drArg || actorsMgr.getMainDraftStatus(customDraftCount > 0 ? customDraftCount : null, customArcherCount);
      const draftBox = $('draft-size-box');
      if (room <= 0 || sim.phase !== 'playing' || dr.mode === 'full') {
        if (draftBox) draftBox.hidden = true;
        return 0;
      }
      if (draftBox) draftBox.hidden = false;
      const rangeEl = $('draft-count-range');
      const inputEl = $('draft-count-input');
      const labelEl = $('draft-size-label');
      if (rangeEl) {
        rangeEl.min = '1';
        rangeEl.max = String(room);
        rangeEl.value = String(customDraftCount);
      }
      if (inputEl) {
        inputEl.min = '1';
        inputEl.max = String(room);
        if (typeof document === 'undefined' || document.activeElement !== inputEl) {
          inputEl.value = String(customDraftCount);
        }
      }
      if (labelEl) {
        labelEl.textContent = `${customDraftCount} / ${room} 人（还可续征 ${room}）`;
      }
      const minVal = Math.min(room, 5);
      const halfVal = Math.max(1, Math.floor(room / 2));
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('.draft-preset-btn[data-draft-preset]').forEach((btn) => {
          const p = btn.dataset?.draftPreset;
          if (p === 'min') {
            btn.textContent = `少部(${minVal})`;
            btn.classList?.toggle('active', customDraftCount === minVal && minVal !== room);
          } else if (p === 'half') {
            btn.textContent = `半编(${halfVal})`;
            btn.classList?.toggle('active', customDraftCount === halfVal && halfVal !== room);
          } else if (p === 'max') {
            btn.textContent = `满编(${room})`;
            btn.classList?.toggle('active', customDraftCount === room);
          }
        });
      }

      const frontCount = Math.max(0, customDraftCount - customArcherCount);
      const splitSec = $('draft-split-section');
      const splitLabel = $('draft-split-label');
      const archerRange = $('draft-archer-range');
      const archerInput = $('draft-archer-input');
      const archerHint = $('draft-archer-hint');
      if (splitSec) splitSec.classList?.toggle('is-locked', !archerUnlocked);
      if (splitLabel) {
        splitLabel.textContent = archerUnlocked
          ? `前排 ${frontCount}（${dr.unitTierName || '乡勇'}） / 弓箭手 ${customArcherCount}`
          : `前排 ${frontCount}（${dr.unitTierName || '乡勇'}） · T3解锁弓手`;
      }
      if (archerRange) {
        archerRange.min = '0';
        archerRange.max = String(archerUnlocked ? customDraftCount : 0);
        archerRange.value = String(customArcherCount);
        archerRange.disabled = !archerUnlocked;
      }
      if (archerInput) {
        archerInput.min = '0';
        archerInput.max = String(archerUnlocked ? customDraftCount : 0);
        archerInput.disabled = !archerUnlocked;
        if (typeof document === 'undefined' || document.activeElement !== archerInput) {
          archerInput.value = String(customArcherCount);
        }
      }
      if (archerHint) {
        archerHint.textContent = archerUnlocked
          ? (customArcherCount > 0
            ? `对步/弓需前排 ≥ 1:1 护阵；对游骑/战车需前排 ≥ 2:1 · 弓箭手另耗 ${customArcherCount * 3} 木石 / ${customArcherCount * 2} 财`
            : '对步/弓需前排 ≥ 1:1 护阵；对游骑/战车需前排 ≥ 2:1 · 弓箭手每名另耗 3 木石 / 2 财')
          : 'T3 垒壁大鄙解锁弓箭手（每名另耗 3 木石 / 2 财）';
      }
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        const g2Val = Math.floor(customDraftCount / 3);
        const g1Val = Math.floor(customDraftCount / 2);
        document.querySelectorAll('.draft-split-preset-btn[data-draft-split]').forEach((btn) => {
          btn.disabled = !archerUnlocked;
          const sp = btn.dataset?.draftSplit;
          if (sp === 'none') btn.classList?.toggle('active', customArcherCount === 0);
          else if (sp === 'guard2') btn.classList?.toggle('active', archerUnlocked && customArcherCount === g2Val && g2Val > 0);
          else if (sp === 'guard1') btn.classList?.toggle('active', archerUnlocked && customArcherCount === g1Val && g1Val > 0 && g1Val !== g2Val);
        });
      }

      const drNow = actorsMgr.getMainDraftStatus(customDraftCount, customArcherCount);
      const raiseBtn = $('act-raise-army');
      const raiseTitleEl = $('act-raise-title');
      const raiseBadgeEl = $('act-raise-badge');
      const raiseDescEl = $('act-raise-desc');
      if (raiseBtn) {
        raiseBtn.disabled = sim.phase !== 'playing' || !drNow.ok;
        raiseBtn.title = drNow.hoverText || drNow.label;
      }
      if (raiseTitleEl) raiseTitleEl.textContent = drNow.title;
      if (raiseBadgeEl) {
        raiseBadgeEl.textContent = drNow.mode === 'full'
          ? '已满编'
          : (drNow.ok ? (drNow.curMen > 0 ? '续招' : '征发') : (drNow.reasonCode === 'archer_res' ? '资财不足' : '粮不足'));
      }
      if (raiseDescEl) {
        raiseDescEl.innerHTML = drNow.descHtml || drNow.label;
      }
      return customDraftCount;
    };

    const flushToast = () => {
      const el = $('game-toast');
      if (!el || !sim.lastToast || sim.lastToast.id === lastSeenToastId) return;
      lastSeenToastId = sim.lastToast.id;
      el.textContent = sim.lastToast.msg;
      el.hidden = false;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if ($('game-toast')) $('game-toast').hidden = true;
      }, 4800);
    };

    const emitCommandFeedback = (res, fallbackKind = 'march', fallbackProvId = null) => {
      if (!res || !res.ok) return;
      const kind = res.orderKind || fallbackKind || 'march';
      const provId = res.destProvId || fallbackProvId;
      if (provId && typeof renderer.spawnCommandRipple === 'function') {
        renderer.spawnCommandRipple(provId, kind);
      }
      audio.play(kind === 'attack' || kind === 'intercept' ? 'alarm' : 'march');
      const who = res.groupName || res.unitName || '我军';
      const hpTag = res.totalHp ? ` (${res.totalHp}人)` : '';
      const eta = Math.max(1, Number(res.etaDays) || 1);
      let msg = '';
      if (kind === 'attack') {
        msg = `【${who}${hpTag}】已开拔进攻【${res.settlementName || '敌寨'}】，预计 ${eta} 日抵达`;
      } else if (kind === 'intercept') {
        msg = res.engagedNow
          ? `【${who}${hpTag}】已就地截杀接战【${res.enemyName || '敌军'}】！`
          : `【${who}${hpTag}】已出动追击【${res.enemyName || '敌军'}】，预计 ${eta} 日追及`;
      } else if (kind === 'reinforce') {
        msg = `【${who}${hpTag}】正疾驰增援【${res.destName || '战场'}】，预计 ${eta} 日抵达`;
      } else if (kind === 'patrol_return') {
        msg = `【${who}${hpTag}】正归城巡防【${res.destName || '主邑'}】，预计 ${eta} 日回营`;
      } else {
        msg = `【${who}${hpTag}】已启程开往【${res.destName || '目标地'}】，预计 ${eta} 日抵达`;
      }
      showBriefToast(msg, 3600);
    };

    const showBriefToast = (msg, ms = 4200) => {
      const el = $('game-toast');
      if (!el || !msg) return;
      el.textContent = msg;
      el.hidden = false;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if ($('game-toast')) $('game-toast').hidden = true;
      }, ms);
    };

    const applyUiLayout = () => {
      const shell = $('game-shell');
      const sp = $('side-panel');
      const rail = $('side-rail');
      const restoreSide = $('btn-side-restore');
      const restoreHud = $('btn-hud-restore');
      const mmDock = $('minimap-dock');
      const mmWrap = $('minimap-wrap');
      const mmToggle = $('btn-minimap-toggle');
      const banner = $('map-banner');
      const bannerBtn = $('btn-banner-compact');
      const chrDrawer = $('chronicle-drawer');
      const chrToggle = $('btn-chronicle-toggle');

      const foundingPhase = !spectator && sim.phase === 'founding';
      const w = Math.max(300, Math.min(480, Number(uiPrefs.sideWidth) || 356));
      const mmCollapsed = Boolean(uiPrefs.minimapCollapsed);
      const sideCollapsed = Boolean(uiPrefs.sideCollapsed);
      const sideHidden = Boolean(uiPrefs.sideHidden) || foundingPhase;
      const hudHidden = !spectator && Boolean(uiPrefs.hudHidden);

      shell?.classList?.toggle('hud-clean-hide', hudHidden);
      if (restoreHud) restoreHud.hidden = !hudHidden;

      if (sp) {
        sp.style?.setProperty?.('--side-w', `${w}px`);
        sp.style?.setProperty?.('--side-bottom', mmCollapsed ? '58px' : '226px');
        sp.classList?.toggle('is-collapsed', sideCollapsed || sideHidden);
        sp.hidden = sideHidden;
      }
      if (rail) rail.hidden = sideHidden;
      if (restoreSide) restoreSide.hidden = !Boolean(uiPrefs.sideHidden) || hudHidden || foundingPhase;
      const collapseBtn = $('btn-side-collapse');
      if (collapseBtn) {
        collapseBtn.textContent = sideCollapsed ? '◂' : '▸';
        collapseBtn.setAttribute('aria-expanded', String(!sideCollapsed));
      }

      if (mmDock) mmDock.classList?.toggle('is-collapsed', mmCollapsed);
      if (mmWrap) mmWrap.hidden = mmCollapsed;
      if (mmToggle) mmToggle.setAttribute('aria-expanded', String(!mmCollapsed));

      const effectiveCompact = Boolean(uiPrefs.bannerCompact && sim.phase !== 'founding');
      if (banner) banner.classList?.toggle('is-compact', effectiveCompact);
      if (bannerBtn) {
        bannerBtn.hidden = sim.phase === 'founding';
        bannerBtn.textContent = effectiveCompact ? '▸' : '▾';
        bannerBtn.setAttribute('aria-expanded', String(!effectiveCompact));
      }

      const chrOpen = Boolean(uiPrefs.chronicleExpanded);
      if (chrDrawer) chrDrawer.hidden = !chrOpen;
      if (chrToggle) {
        chrToggle.textContent = chrOpen ? '纪事 ▾' : '纪事 ▴';
        chrToggle.setAttribute('aria-expanded', String(chrOpen));
      }

      if (typeof document.querySelectorAll === 'function' && uiPrefs.sections) {
        document.querySelectorAll('details.collapsible-sec[data-sec]').forEach((dEl) => {
          const sk = dEl.dataset?.sec;
          if (sk && typeof uiPrefs.sections[sk] === 'boolean') {
            dEl.open = uiPrefs.sections[sk];
          }
        });
      }
      const nowSideObscured = Boolean(sideCollapsed || sideHidden || hudHidden);
      const wasObscured = prevSideObscured;
      prevSideObscured = nowSideObscured;
      if (wasObscured && !nowSideObscured && sideDirty && typeof flushActiveSidePanel === 'function') {
        flushActiveSidePanel(getPerfNow(), false);
      }
    };

    const syncSubTabDom = (mainTab) => {
      const sub = activeSubTabs[mainTab] || SUBTABS[mainTab]?.[0];
      if (!sub || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      document.querySelectorAll(`.sub-tab[data-parent-tab="${mainTab}"]`).forEach((btn) => {
        const active = btn.dataset.subtab === sub;
        btn.setAttribute?.('aria-selected', String(active));
        if (typeof btn.tabIndex === 'number') btn.tabIndex = active ? 0 : -1;
        btn.setAttribute?.('tabindex', active ? '0' : '-1');
      });
      document.querySelectorAll(`.sub-tabpanel[data-subpanel^="${mainTab}:"]`).forEach((panel) => {
        panel.hidden = panel.dataset?.subpanel !== `${mainTab}:${sub}`;
      });
    };

    const setSubTab = (mainTab, subTab, { withSound = false, render = true } = {}) => {
      const allowed = SUBTABS[mainTab];
      if (!allowed || !allowed.includes(subTab)) return false;
      activeSubTabs[mainTab] = subTab;
      syncSubTabDom(mainTab);
      if (withSound) audio.play('tab');
      if (render) {
        if (currentTab === mainTab) flushActiveSidePanel(getPerfNow(), false);
        else refreshAll();
      }
      return true;
    };

    const getInspectTargetKind = (prov) => {
      if (!prov || sim.phase === 'founding' || !sim.isExplored(prov.id)) return 'unexplored';
      const s = prov.settlement_id ? sim.settlementById.get(prov.settlement_id) : null;
      if (s && !s.is_reserved_slot) {
        if (s.id === sim.playerSettlementId) return 'player_main';
        if (sim.isDirectPlayerSubject(s)) return 'direct_subject';
        if (sim.isHeldPlayerTown(s)) return 'player_city';
        return 'npc_settlement';
      }
      if (prov.kind === 'tribe') return 'nomad_camp';
      return 'wild_tile';
    };

    const getDefaultInspectSubTab = (kind) => (kind === 'npc_settlement' ? 'diplomacy' : 'military');

    const isSubTabApplicableForTarget = (subtab, kind) => {
      if (subtab === 'military') return true;
      return kind === 'npc_settlement' && (subtab === 'diplomacy' || subtab === 'commerce');
    };

    const applyInspectTargetSwitch = (provId, { subtab = null, explicitJump = false, outpostId = null } = {}) => {
      inspectedProvId = provId;
      inspectedOutpostId = outpostId;
      const prov = provId ? sim.provById.get(provId) : null;
      const nextKind = getInspectTargetKind(prov);
      if (explicitJump && subtab && SUBTABS.inspect.includes(subtab)) {
        activeSubTabs.inspect = subtab;
      } else if (lastInspectTargetKind !== nextKind || !isSubTabApplicableForTarget(activeSubTabs.inspect, nextKind)) {
        activeSubTabs.inspect = getDefaultInspectSubTab(nextKind);
      }
      lastInspectTargetKind = nextKind;
      syncSubTabDom('inspect');
      return nextKind;
    };

    const switchTab = (tabName, withSound = false, autoExpand = true) => {
      currentTab = tabName;
      if (autoExpand && (uiPrefs.sideCollapsed || uiPrefs.sideHidden)) {
        uiPrefs.sideCollapsed = false;
        uiPrefs.sideHidden = false;
        audio.setUiPref?.('sideCollapsed', false);
        audio.setUiPref?.('sideHidden', false);
        applyUiLayout();
      }
      document.querySelectorAll('.insp-tab[role="tab"]').forEach((btn) => {
        const active = btn.dataset.tab === tabName;
        btn.setAttribute('aria-selected', String(active));
        btn.setAttribute('tabindex', active ? '0' : '-1');
      });
      document.querySelectorAll('.rail-tab[data-rail-tab]').forEach((btn) => {
        btn.classList?.toggle('active', btn.dataset.railTab === tabName);
      });
      document.querySelectorAll('.insp-tabpanel[role="tabpanel"]').forEach((panel) => {
        panel.hidden = panel.id !== `tabpanel-${tabName}`;
      });
      syncSubTabDom(tabName);
      if (sideDirty && !(uiPrefs.sideCollapsed || uiPrefs.sideHidden || uiPrefs.hudHidden)) {
        flushActiveSidePanel(getPerfNow(), false);
      }
      if (withSound) audio.play('tab');
    };

    const flashJumpTarget = (el) => {
      if (!el || !el.classList) return;
      el.classList.remove('jump-flash-target');
      el.classList.add('jump-flash-target');
      setTimeout(() => el.classList?.remove('jump-flash-target'), 1400);
    };

    const navigateTo = ({
      tab = currentTab,
      subtab = null,
      targetId = null,
      expandIds = [],
      focus = false,
      scroll = true,
      withSound = false,
      provId = null,
    } = {}) => {
      if (provId != null) {
        applyInspectTargetSwitch(provId, { subtab, explicitJump: Boolean(subtab) });
      }
      if (uiPrefs.sideCollapsed || uiPrefs.sideHidden) {
        uiPrefs.sideCollapsed = false;
        uiPrefs.sideHidden = false;
        audio.setUiPref?.('sideCollapsed', false);
        audio.setUiPref?.('sideHidden', false);
        applyUiLayout();
      }
      if (tab && SUBTABS[tab]) {
        switchTab(tab, withSound, true);
      }
      const effTab = tab && SUBTABS[tab] ? tab : currentTab;
      if (subtab && SUBTABS[effTab]?.includes(subtab)) {
        setSubTab(effTab, subtab, { withSound: false, render: false });
      }
      for (const expId of expandIds || []) {
        const expEl = $(expId);
        if (!expEl) continue;
        if (expEl.tagName === 'DETAILS' || 'open' in expEl) expEl.open = true;
        if (expEl.id === 'labor-prefs-drawer') {
          laborPrefsExpanded = true;
          expEl.hidden = false;
          $('btn-labor-prefs-toggle')?.setAttribute?.('aria-expanded', 'true');
        }
      }
      refreshAll();
      if (targetId) {
        const tgtEl = $(targetId);
        if (tgtEl) {
          let cur = tgtEl;
          while (cur) {
            if (cur.tagName === 'DETAILS') cur.open = true;
            if (cur.id === 'labor-prefs-drawer') {
              laborPrefsExpanded = true;
              cur.hidden = false;
              $('btn-labor-prefs-toggle')?.setAttribute?.('aria-expanded', 'true');
            }
            cur = cur.parentElement;
          }
          if (scroll) tgtEl.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
          flashJumpTarget(tgtEl);
          if (focus) tgtEl.focus?.();
        }
      }
      return { tab: currentTab, subtab: activeSubTabs[currentTab], inspectedProvId };
    };

    const renderer = new window.HedongRenderer.MapRenderer(
      $('world-canvas'),
      $('minimap-canvas'),
      sim,
      actorsMgr,
      window.ATLAS_V5,
      {
        onHover(prov, sx, sy) {
          if (!prov) {
            tooltip.hidden = true;
            return;
          }
          if (sim.phase === 'founding') {
            const occ = sim.inspectFoundingOccupancy(prov.id);
            const isBanditFound = sim.route === 'bandit';
            tooltip.innerHTML = isBanditFound ? `
              <div class="tt-title">${occ.isClassicZhongzuo ? '中左匪谷旧址' : '未探山域'}</div>
              <div class="tt-sub">立寨前全图迷雾 · 仅可勘察人烟与山势</div>
              <div class="tt-row"><span>山势 / 人烟</span><b style="color:${occ.status === 'occupied' ? '#ff6b57' : (occ.ok ? '#7fc087' : '#e6c366')}">${occ.label}</b></div>
              <div class="tt-row"><span>立寨踏勘</span><b style="color:${occ.ok ? '#7fc087' : '#e07b68'}">${occ.ok ? '无人山险 · 可占山立寨' : occ.reason}</b></div>
            ` : `
              <div class="tt-title">未探荒域</div>
              <div class="tt-sub">立社前全图迷雾 · 仅可勘察人烟</div>
              <div class="tt-row"><span>人烟情况</span><b style="color:${occ.status === 'occupied' ? '#ff6b57' : (occ.ok ? '#7fc087' : '#e6c366')}">${occ.label}</b></div>
              <div class="tt-row"><span>立社踏勘</span><b style="color:${occ.ok ? '#7fc087' : '#e07b68'}">${occ.ok ? '无人近水 · 可立社' : occ.reason}</b></div>
            `;
            tooltip.style.left = `${Math.min(sx + 16, window.innerWidth - 295)}px`;
            tooltip.style.top = `${Math.min(sy + 16, window.innerHeight - 170)}px`;
            tooltip.hidden = false;
            return;
          }
          if (!sim.isExplored(prov.id)) {
            tooltip.innerHTML = `
              <div class="tt-title">未探疆域（战争迷雾）</div>
              <div class="tt-sub">斥候尚未涉足 · 地貌与聚落虚实不明</div>
              <div class="tt-row"><span>探查方式</span><b style="color:#7fc087">左键点【宗社斥候】右键行经即明</b></div>
            `;
            tooltip.style.left = `${Math.min(sx + 16, window.innerWidth - 295)}px`;
            tooltip.style.top = `${Math.min(sy + 16, window.innerHeight - 160)}px`;
            tooltip.hidden = false;
            return;
          }
          const terrainName = sim.getTerrainName(prov.terrain_id);
          const settle = prov.settlement_id ? sim.settlementById.get(prov.settlement_id) : null;
          const stance = sim.getFactionStance(settle ? settle.owner : prov.owner, settle);
          const wInfo = sim.getWaterTierInfo(prov);
          const nc = prov.kind === 'tribe' ? sim.nomadCamps.find((x) => !x.cleared && x.anchor_id === prov.id) : null;
          const nt = nc ? sim.getNomadTierInfo(nc) : null;
          const settleLabel = settle
            ? `${settle.name} · ${settle.isKinBranch ? '宗亲分封' : (settle.isVassal ? '外姓附庸' : stance.label)}`
            : (nt ? `${nt.label} · ${nomadRiderSummary(nc)}` : stance.label);
          tooltip.innerHTML = `
            <div class="tt-title">${/^(?:晋原|河东原|野地)_\d+$/.test(prov.name || "") ? sim._makeRegionalVillageName(prov, { occupied: new Set() }) : prov.name}${prov.has_spring ? ` · 🏔 ${prov.spring_name || '山麓古泉'}` : ''}</div>
            <div class="tt-sub">${terrainName} · ${['内圈', '中圈', '外圈', '解池红线'][prov.zone] || '边陲'}</div>
            ${renderer.filterMode === 'terrain' && prov.passable ? `<div class="tt-row"><span>地形宽度</span><b>${actorsMgr.getCombatTerrainWidth(prov)} 人</b></div>` : ''}
            <div class="tt-row"><span>道路等级</span><b>${prov.is_official_road ? '官道干线 (+35%速)' : '非官道荒径'}</b></div>
            <div class="tt-row"><span>水网 / 汛患</span><b>${wInfo.tag}${prov.has_spring ? ' · 山麓古泉' : ''} · ${sim.getTileFloodRiskLabel ? sim.getTileFloodRiskLabel(prov) : (prov.flood_prone ? '低洼易涝' : '高爽避涝')}</b></div>
            <div class="tt-row"><span>外交 / 归属</span><b style="color:${stance.color}">${settleLabel}</b></div>
          `;
          tooltip.style.left = `${Math.min(sx + 16, window.innerWidth - 295)}px`;
          tooltip.style.top = `${Math.min(sy + 16, window.innerHeight - (renderer.filterMode === 'terrain' ? 235 : 210))}px`;
          tooltip.hidden = false;
        },

        onLeftClick(prov, hitActor, hitOutpost) {
          if (destroyed) return;
          audio.unlock();
          if (spectator) {
            observedActorId = hitActor?.id ?? null;
            inspectedProvId = hitActor?.provId ?? prov?.id ?? null;
            renderSpectatorSelection();
            return;
          }
          if (sim.phase === 'founding') {
            if (prov) {
              selectedFoundTileId = prov.id;
              renderer.foundPreviewProvId = prov.id;
              audio.play('click');
              refreshAll();
            }
            return;
          }
          const visibleHit = hitActor && (
            hitActor.faction === 'player'
            || sim.isVisible(hitActor.provId)
            || actorsMgr.actors.some((pa) => pa.faction === 'player' && pa.interceptTargetId === hitActor.id)
          ) ? hitActor : null;
          if (hitOutpost && !outpostBuildMode && !patrolRouteEditMode) {
            selectedWildActorId = null;
            applyInspectTargetSwitch(hitOutpost.anchor_id, { subtab: 'military', explicitJump: true, outpostId: hitOutpost.id });
            switchTab('inspect', true);
            refreshAll();
            return;
          }
          if (visibleHit) {
            if (visibleHit.faction === 'player') {
              selectedWildActorId = null;
              actorsMgr.selectSingleArmy(visibleHit.id);
            } else {
              actorsMgr.selectedActorId = visibleHit.id;
              selectedWildActorId = actorsMgr.canAttackWildActor(visibleHit.id).ok ? visibleHit.id : null;
            }
            inspectedProvId = visibleHit.provId;
            if (visibleHit.role === 'refugee') {
              const rInfo = actorsMgr.getRefugeeInspectInfo?.(visibleHit);
              sim.pushEvent(rInfo
                ? `选中算子：${rInfo.name}（口粮 ${rInfo.rationDays} 日 · ${rInfo.statusReason}）。`
                : `选中算子：${visibleHit.name}。`);
            } else {
              const controllable = !visibleHit.campaignId && !actorsMgr._isAllianceUnitLocked(visibleHit) && visibleHit.faction === 'player' && (visibleHit.role === 'player_army' || visibleHit.role === 'player_scout');
              sim.pushEvent(`选中算子：${visibleHit.name}（兵 ${visibleHit.hp}，士气 ${visibleHit.morale}/${visibleHit.maxMorale}）${controllable ? ' — 右键地图单独调遣（点下方统领卡可全军联控）。' : (selectedWildActorId ? ' — 右键此敌或于侧栏点「⚔ 追击截杀」迎击。' : '。')}`);
            }
            applyInspectTargetSwitch(visibleHit.provId);
            switchTab('inspect', true);
            refreshAll();
            return;
          }
          if (prov) {
            if (outpostBuildMode) {
              const bRes = sim.buildOutpost(prov.id);
              if (bRes.ok) {
                outpostBuildMode = false;
                audio.play('found');
              } else {
                sim.pushEvent(`无法筑哨：${bRes.msg}`);
                sim.emitToast?.(bRes.msg);
                audio.play('click');
              }
              refreshAll();
              return;
            }
            if (patrolRouteEditMode) {
              const wpRes = sim.addPlayerPatrolWaypoint(prov.id);
              if (wpRes.ok) {
                actorsMgr.applyPlayerCustomPatrolRoute?.();
                sim.pushEvent(`【巡逻航点】${wpRes.msg}`);
                audio.play('policy');
              } else {
                sim.emitToast?.(wpRes.msg);
                audio.play('click');
              }
              refreshAll();
              return;
            }
            selectedWildActorId = null;
            applyInspectTargetSwitch(prov.id);
            audio.play('click');
            if (currentTab === 'govern' && sim.isExplored(prov.id)) {
              const pSt = prov.settlement_id ? sim.settlementById.get(prov.settlement_id) : null;
              if (pSt && pSt.id !== sim.playerSettlementId) switchTab('inspect', false);
            }
            refreshAll();
          }
        },

        onCombatClick(cb) {
          audio.unlock();
          if (cb && cb.id) {
            actorsMgr.focusedCombatId = cb.id;
            actorsMgr.combatDrawerOpen = true;
            inspectedProvId = cb.prov?.id || inspectedProvId;
          }
          audio.play('click');
          refreshAll();
        },

        onRightClick(prov, hitActor = null, hitOutpost = null) {
          if (spectator) return;
          audio.unlock();
          if (sim.phase !== 'playing' || !prov) return;
          const rightClickSt = sim.settlementById.get(prov.settlement_id);
          const outpost = hitOutpost || (!rightClickSt || rightClickSt.is_reserved_slot || rightClickSt.anchor_id !== prov.id
            ? sim.getFrontierOutpostAtTile(prov.id) : null);
          if (sim.isOutpostHostileToPlayer(outpost)) {
            attackInspectedOutpost(outpost.id);
            return;
          }
          if (hitActor && actorsMgr.canAttackWildActor(hitActor.id).ok) {
            const r = actorsMgr.orderAttackActor(hitActor.id);
            if (!r.ok) {
              sim.pushEvent(`无法截击：${r.msg}`);
              audio.play('click');
            } else {
              emitCommandFeedback(r, 'intercept', hitActor.provId);
            }
            refreshAll();
            return;
          }
          if (
            rightClickSt && !rightClickSt.is_reserved_slot
            && prov.id === rightClickSt.anchor_id
            && sim.isSettlementHostile(rightClickSt)
            && actorsMgr.canAttackVillage(rightClickSt.id).ok
          ) {
            const r = actorsMgr.attackVillage(rightClickSt.id);
            if (!r.ok) {
              sim.pushEvent(`无法攻城：${r.msg}`);
              audio.play('click');
            } else {
              emitCommandFeedback(r, 'attack', rightClickSt.anchor_id);
            }
            refreshAll();
            return;
          }
          const activeGroup = actorsMgr.selectedCorpsId || actorsMgr.selectedCommanderId;
          if (activeGroup && actorsMgr.getCommanderArmies(activeGroup, { includePatrol: true }).length > 0) {
            const res = actorsMgr.orderSelectedMove(prov.id);
            if (!res.ok) {
              sim.pushEvent(`无法行军：${res.reason}`);
              audio.play('click');
            } else {
              emitCommandFeedback(res, 'march', prov.id);
            }
            refreshAll();
            return;
          }
          let sel = actorsMgr.actors.find((a) => a.id === actorsMgr.selectedActorId);
          const isControllable = (a) => a && a.faction === 'player' && (a.role === 'player_army' || a.role === 'player_scout');
          if (!isControllable(sel)) {
            sel = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_army')
              || actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_scout');
            if (sel) actorsMgr.selectedActorId = sel.id;
          }
          if (!sel) {
            sim.pushEvent('当前无选中可调度部队或斥候（可在「执政」配属斥候人户或「礼政」征发乡勇）。');
            refreshAll();
            return;
          }
          const res = actorsMgr.orderMove(sel.id, prov.id);
          if (!res.ok) {
            sim.pushEvent(`无法行军：${res.reason}`);
            audio.play('click');
          } else {
            emitCommandFeedback(res, 'march', prov.id);
          }
          refreshAll();
        },
      }
    );

    function renderClockAndAudio() {
      const cal = typeof sim.getCalendarInfo === 'function' ? sim.getCalendarInfo() : null;
      $('hud-date').textContent = cal
        ? cal.dateText
        : `第 ${sim.year} 年 · ${'春夏秋冬'[sim.seasonIndex]} · 第 ${sim.day} 日`;
      if ($('hud-year-bce')) {
        $('hud-year-bce').textContent = cal ? cal.historicalYearText : `前 ${(sim.startYearBce || 730) - (Math.max(1, sim.year || 1) - 1)} 年`;
      }
      $('speed-pips').dataset.speed = String(sim.speed);
      document.querySelectorAll('.spd-btn[data-speed]').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.speed) === sim.speed);
      });
      const bgmBtn = $('btn-bgm');
      bgmBtn.classList.toggle('active', audio.bgmEnabled);
      bgmBtn.setAttribute('aria-pressed', String(audio.bgmEnabled));
      const sfxBtn = $('btn-sfx');
      sfxBtn.classList.toggle('active', audio.sfxEnabled);
      sfxBtn.setAttribute('aria-pressed', String(audio.sfxEnabled));
      const edgeBtn = $('btn-edge-scroll');
      edgeBtn.classList.toggle('active', renderer.edgeScrollEnabled);
      edgeBtn.setAttribute('aria-pressed', String(renderer.edgeScrollEnabled));
    }

    function renderTopAndClock() {
      renderClockAndAudio();
      $('hud-faction-name').textContent = `河东宗族 · ${sim.route === 'farm' ? '垦荒复宗' : '占山成王'}`;
      const hVillages = sim.settlements.filter((s) => !s.is_reserved_slot && sim.isSettlementHostile(s));
      const fmtDip = (name, st) => (st === 'hostile'
        ? `${name}:交战`
        : st === 'warned'
          ? `${name}:警告`
          : st === 'investigating'
            ? `${name}:探查`
            : st === 'neutral'
              ? `${name}:中立`
              : `${name}:友好`);
      const dipTag = $('hud-diplomacy-tag');
      const jTown = sim.settlementById?.get('cap_jieyi');
      const jPolityKey = jTown ? (sim.getPolityKeyForSettlement(jTown) || jTown.owner || 'jieyi') : 'jieyi';
      const jDipState = jTown?.owner === 'jieyi'
        ? sim.diplomacy.jieyi
        : (sim.isSettlementHostile?.(jTown) ? 'hostile' : (sim.diplomacy[jPolityKey] || 'friendly'));
      const jLabel = jTown?.owner === 'state_wei' ? '古魏·解邑' : '解邑城';
      dipTag.textContent = `${fmtDip(jLabel, jDipState)} · ${fmtDip('曲沃邑', sim.diplomacy.quwo)}${hVillages.length > 0 ? ` · 敌村:${hVillages.length}` : ' · 诸村中立'}`;
      dipTag.classList.toggle('alert', jDipState === 'hostile' || sim.diplomacy.quwo === 'hostile' || sim.diplomacy.jieyi === 'warned' || hVillages.length > 1);
      $('res-grain').textContent = Math.round(sim.resources.grain);
      $('res-salt').textContent = sim.resources.salt.toFixed(0);
      $('res-wealth').textContent = sim.resources.wealth;
      $('res-wood').textContent = sim.resources.wood;
      $('res-copper').textContent = sim.resources.copper;
      $('res-stab').textContent = Math.round(sim.stability);
      $('res-pres').textContent = Math.round(sim.prestige);
      if ($('res-army')) {
        const psMainTop = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
        const isT4Top = Boolean(psMainTop && (psMainTop.tier || 1) >= 4);
        const patrolCount = isT4Top ? Math.max(0, Math.round(Number(sim.labor?.patrol) || 0)) : 0;
        const patrolCapTop = isT4Top && typeof sim.getPatrolGuardCap === 'function' ? sim.getPatrolGuardCap(psMainTop) : 0;
        const levyCount = actorsMgr.getDeployedMenForSettlement('player_main');
        const levyCapTop = psMainTop ? sim.getSettlementMaxArmyCap(psMainTop) : (sim.getMainLevyCap ? sim.getMainLevyCap() : 0);
        $('res-army-patrol').hidden = !isT4Top;
        $('res-army-patrol-count').textContent = `${patrolCount}/${patrolCapTop}`;
        $('res-army-levy').textContent = `征兵 ${levyCount}/${levyCapTop}`;
      }
      const psTopPop = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      const topPopCap = psTopPop ? sim.getSettlementPopCap(psTopPop) : 50;
      if ($('res-pop')) $('res-pop').textContent = `${sim.totalHouseholds()}/${topPopCap}`;
      if ($('res-tech-rate')) $('res-tech-rate').textContent = `+${sim.getSeasonalTechOutput()}/季`;
      const capacity = sim.getSettlementCapacity();
      $('res-villages').textContent = `${capacity.active}/${capacity.limit}`;
      $('res-villages').title = `在途预留 ${capacity.reserved} 席`;
      $('res-vassals').textContent = `${sim.getVassalSlotsUsed()}/${sim.getMaxVassalsCap()}`;
      $('res-kin').textContent = String(sim.getKinBranches().length);

      const f = sim.forecastSeason();
      const gd = $('res-grain-delta');
      gd.textContent = `${f.netPublicGrain >= 0 ? '+' : ''}${f.netPublicGrain}`;
      gd.className = `res-delta ${f.netPublicGrain >= 0 ? 'pos' : 'neg'}`;
      const sd = $('res-salt-delta');
      sd.textContent = `${f.netSaltDelta >= 0 ? '+' : ''}${f.netSaltDelta.toFixed(0)}`;
      sd.className = `res-delta ${f.netSaltDelta >= 0 ? 'pos' : 'neg'}`;
      const wd = $('res-wood-delta');
      wd.textContent = `${f.netWoodDelta >= 0 ? '+' : ''}${f.netWoodDelta}`;
      wd.className = `res-delta ${f.netWoodDelta >= 0 ? 'pos' : 'neg'}`;

    }

    function renderMapBanner() {
      if (sim.phase === 'founding') {
        const isBanditFound = sim.route === 'bandit';
        if ($('banner-title')) {
          $('banner-title').textContent = isBanditFound
            ? '第一步 · 择山立寨：于丘陵林谷择一无人险地'
            : '第一步 · 素图盲勘：从无人之处择一立社';
        }
        if ($('banner-desc')) {
          $('banner-desc').textContent = isBanditFound
            ? '占山成王须择近水之丘陵、密林、溪谷或深山险隘立 T2 山寨（距河 ≤ 4 格、距湖 ≤ 2 格或山泉）；也可一键选中「中左匪谷」旧址。'
            : '全图尚在迷雾之中，点击地图仅知「有人 / 无人」；立社后再遣斥候四方探图。';
        }
        return;
      }
      const ps = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      if (ps) {
        const rSpecBanner = sim.getPlayerReconSpec();
        if ($('banner-title')) $('banner-title').textContent = `${sim.getPlayerSettlementLabel(ps)}（${ps.households}/${sim.getSettlementPopCap(ps)} 户 · 兵限 ${sim.getSettlementMaxArmyCap(ps)}）`;
        if ($('banner-desc')) {
          $('banner-desc').textContent = actorsMgr.selectedActorId
            ? '已选中算子 · 右键地图调兵 · 鼠移视口边缘可 P 社滚屏 · [Space] 暂停'
            : `移鼠至四边含右下角滚屏 · [Space] 暂停 · 拨1–2户斥候探雾（当前${rSpecBanner.name}）`;
        }
      }
    }

    function buildVassalOverviewRows(container) {
      if (!container) return;
      const managedAll = [...sim.getExternalVassals(), ...sim.getKinBranches()];
      const protectedAll = sim.getPlayerNominalProtections();
      const directAll=sim.getDirectHoldings();
      if (managedAll.length === 0 && protectedAll.length === 0 && directAll.length===0) {
        container.innerHTML = '<p class="hint-text" style="margin:4px 0;">尚无辖下外姓附庸或宗支半直辖分邑。</p>';
        return;
      }
      const tribLbl = { light: '轻赋', normal: '常赋', heavy: '重赋' };
      container.innerHTML = managedAll.map((ms) => {
        const det = sim.getVassalLoyaltyDetail(ms);
        const tb = sim.computeVassalSeasonalTribute(ms);
        const children = sim.getIndirectVassals(ms);
        const cap = sim.getVassalAwardCapacity(ms).cap;
        const upgrade = sim.canUpgradeVassal(ms);
        const tbExtra = `${tb.wood > 0 ? `+${tb.wood}木` : ''}${tb.copper > 0 ? `+${tb.copper}金` : ''}`;
        const grainNote = tb.grainReduced ? `${tb.grain}/${tb.nominalGrain}粮` : `${tb.grain}粮`;
        const dispute = sim.vassalDisputes[ms.id];
        let disputeCard = '';
        if (dispute) {
          const origin = sim.settlementById.get(dispute.originId);
          const terms = sim.getVassalDisputeTerms(dispute);
          const status = dispute.phase === 'war'
            ? `已发兵争还本邑 · ${sim.totalDays < dispute.arrivalDay ? `预计 ${dispute.arrivalDay - sim.totalDays} 日抵达` : '查看战报或增援'}`
            : (dispute.phase === 'deferred' ? `发兵暂缓 · ${dispute.reason} · ${dispute.retryDay - sim.totalDays} 日后再议`
              : `索还本邑 · 余 ${Math.max(0, dispute.replyBy - sim.totalDays)} 日答复`);
          const payment = terms.accepts ? `赔礼 ${terms.wealth} 财 / ${terms.grain} 粮` : '旧宗主只接受交还';
          disputeCard = `<div class="npc-card">
            <b>附庸争端 · ${origin?.name || '旧宗主'}</b><p class="hint-text">${status}</p>
            <button type="button" class="npc-btn" data-dispute="return" data-sid="${ms.id}">交还属邑</button>
            <button type="button" class="npc-btn" data-dispute="pay" data-sid="${ms.id}" ${terms.accepts && terms.affordable ? '' : 'disabled'}>${payment}</button>
            ${dispute.phase === 'reply' ? `<button type="button" class="npc-btn" data-dispute="refuse" data-sid="${ms.id}">拒绝交还</button>` : ''}
          </div>`;
        }
        return `
          <div class="vassal-ov-item">
            <div class="vassal-ov-row-wrap">
              <button type="button" class="vassal-ov-row" data-jump-sid="${ms.id}">
                <span class="vassal-ov-left">
                  <i class="vassal-dot" style="background:${det.color}"></i>
                  <b>${sim.getPlayerSettlementLabel(ms)}</b>
                  <small style="color:#a99f89">${det.isKin ? '宗支分邑' : '外姓附庸'}·${ms.households ?? 24}户·实贡+${grainNote}/+${tb.wealth}财${tbExtra ? `/${tbExtra}` : ''} · 辖附 ${children.length}/${cap}</small>
                </span>
                <span>
                  <b style="color:${det.color}">忠心 ${det.loyalty}</b>
                  <small style="color:#bba87a">(${det.actualDeltaStr})·${tribLbl[ms.tributeLevel || 'normal']}</small>
                  <small class="vassal-stability-stat">稳定 ${Math.round(sim.getNpcStability(ms))}/100</small>
                </span>
              </button>
              ${!det.isKin ? `<button type="button" class="vassal-release-mini" data-vassal-release="${ms.id}" title="主动解除外姓附庸并释放 1 席名额">解除附庸</button>` : ''}
            </div>
            ${disputeCard}
            ${upgrade.next ? `<div class="npc-card">
              <p class="hint-text">${upgradeVassalLabel(upgrade)}</p>
              <button class="npc-btn gold" data-vassal-upgrade="${ms.id}" type="button" ${upgrade.ok ? '' : 'disabled'}>🏗 赐资代升（升至 T${upgrade.next.tier}）</button>
            </div>` : ''}
            ${children.map((child) => {
              const cTb = sim.computeVassalSeasonalTribute(child);
              return `<button type="button" class="vassal-ov-row vassal-ov-child" data-jump-sid="${child.id}"><span>↳ ${sim.getPlayerSettlementLabel(child)} · 实贡领主 +${cTb.grain}/${cTb.nominalGrain}粮</span><span><b>忠心 ${sim.getVassalLoyaltyDetail(child).loyalty}</b><small class="vassal-stability-stat">稳定 ${Math.round(sim.getNpcStability(child))}/100</small></span></button>`;
            }).join('')}
          </div>
        `;
      }).join('') + protectedAll.map((village) =>
        `<button type="button" class="vassal-ov-row" data-jump-sid="${village.id}"><span>${sim.getPlayerSettlementLabel(village)}</span><b>好感 ${sim.getSettlementRelScore(village.id)}</b></button>`
      ).join('');
      container.querySelectorAll('[data-dispute]').forEach((btn) => btn.addEventListener('click', () => {
        const result = sim.answerVassalDispute(btn.dataset.sid, btn.dataset.dispute);
        showBriefToast(result.msg);
        refreshAll();
      }));
      container.querySelectorAll('[data-vassal-release]').forEach((btn) => btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        audio.unlock();
        audio.play('click');
        $('vassals-overview-popover').hidden = true;
        openVassalConfirmModal('release', btn.dataset.vassalRelease);
      }));
      for(const site of directAll){const button=document.createElement('button');button.className='npc-btn';button.dataset.jumpSid=site.id;button.textContent='直属 · '+site.name;container.appendChild(button);}
      container.querySelectorAll('[data-vassal-upgrade]').forEach((btn) => btn.addEventListener('click', () => {
        const result = sim.upgradeVassalSettlement(btn.dataset.vassalUpgrade);
        showBriefToast(result.msg);
        refreshAll();
      }));
      container.querySelectorAll('[data-jump-sid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetS = sim.settlementById.get(btn.dataset.jumpSid);
          if (!targetS) return;
          audio.unlock();
          audio.play('click');
          inspectedProvId = targetS.anchor_id;
          renderer.selectedProvId = targetS.anchor_id;
          renderer.centerOn(targetS.pos_px[0], targetS.pos_px[1], Math.max(0.75, renderer.cam.zoom));
          $('vassals-overview-popover').hidden = true;
          const targetSub = sim.isDirectPlayerSubject(targetS) ? 'military' : 'diplomacy';
          navigateTo({ tab: 'inspect', subtab: targetSub, provId: targetS.anchor_id });
        });
      });
    }

    function renderVassalsOverviewPopover() {
      renderCampaignStatus();
      buildVassalOverviewRows($('vassals-overview-list'));
    }

    function renderFoundingMapCard() {
      if (destroyed) return;
      const card = $('founding-map-card');
      if (!card) return;
      if (spectator || sim.phase !== 'founding') {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      const isBanditFound = sim.route === 'bandit';
      const hintEl = $('founding-map-hint');
      const detailEl = $('founding-map-detail');
      const titleEl = $('founding-map-title');
      const statusEl = $('founding-map-status');
      const reasonEl = $('founding-map-reason');
      const confirmBtn = $('btn-map-confirm-found');
      const autoBtn = $('btn-auto-found');
      const zzBtn = $('btn-found-zhongzuo');
      if (autoBtn) {
        autoBtn.textContent = isBanditFound ? '寻一处无人山险' : '寻一处无人良地';
        autoBtn.title = isBanditFound ? '寻一处无人山险（可连点换山）' : '寻一处无人良地（可连点换地）';
      }
      if (zzBtn) {
        const classicTileId = isBanditFound && typeof sim.getClassicBanditStartTileId === 'function'
          ? sim.getClassicBanditStartTileId()
          : null;
        zzBtn.hidden = !classicTileId;
      }
      if (!selectedFoundTileId) {
        if (hintEl) {
          hintEl.hidden = false;
          hintEl.textContent = '点击地图勘察地块，选好后确认建立。';
        }
        if (detailEl) detailEl.hidden = true;
        if (confirmBtn) {
          confirmBtn.textContent = isBanditFound ? '在此占山立寨' : '在此立桩建村';
          confirmBtn.disabled = true;
        }
        return;
      }
      const occ = sim.inspectFoundingOccupancy(selectedFoundTileId);
      if (hintEl) hintEl.hidden = true;
      if (detailEl) detailEl.hidden = false;
      if (titleEl) {
        titleEl.textContent = isBanditFound && occ.isClassicZhongzuo
          ? `中左匪谷旧址（地块 #${selectedFoundTileId}）`
          : `待勘地块 #${selectedFoundTileId}`;
      }
      if (statusEl) {
        statusEl.textContent = occ.label || '';
        statusEl.style.color = occ.status === 'occupied' ? '#ff6b57' : (occ.ok ? '#7fc087' : '#e6c366');
      }
      if (reasonEl) {
        reasonEl.textContent = occ.reason || '';
        reasonEl.className = `founding-map-reason ${occ.ok ? 'ok' : 'bad'}`;
      }
      if (confirmBtn) {
        confirmBtn.textContent = isBanditFound ? '在此占山立寨' : '在此立桩建村';
        confirmBtn.disabled = !occ.ok;
      }
    }

    function isTownInfrastructureVisible(site) {
      return Boolean(site && !site.is_reserved_slot && !site.polityCollapsed && site.kind !== 'bandit' && (site.tier || 1) >= 4
        && (sim.spectatorMode || site.owner === 'player' || sim.isVisible(site.anchor_id)));
    }

    function formatTownProjectCost(cost) {
      const items = [['wood', '木石'], ['wealth', '财'], ['copper', '铜'], ['grain', '粮'], ['salt', '盐']];
      return items.filter(([key]) => (cost?.[key] || 0) > 0)
        .map(([key, label]) => cost[key] + ' ' + label).join(' · ');
    }

    function renderTownInfrastructure(prefix, site) {
      const card = $(prefix + '-infrastructure');
      if (!card) return;
      card.hidden = !isTownInfrastructureVisible(site) || typeof sim.getTownWallLevel !== 'function';
      if (card.hidden) return;

      const own = !sim.spectatorMode && site.owner === 'player' && sim.phase === 'playing';
      const wallLevel = sim.getTownWallLevel(site);
      const wallBonus = Math.round(sim.getTownWallDefense(site) * 100);
      $(prefix + '-wall-level').textContent = 'Lv.' + wallLevel;
      $(prefix + '-wall-info').textContent = '守城防御 +' + wallBonus + '% · 无维护费 · 不挡洪水';

      const dikeBlock = $(prefix + '-dike-block');
      dikeBlock.hidden = typeof sim.getTownDikeLevel !== 'function';
      if (!dikeBlock.hidden) {
        const dikeLevel = sim.getTownDikeLevel(site);
        const effectiveLevel = sim.getSettlementFloodDefenseLv(site);
        $(prefix + '-dike-level').textContent = 'Lv.' + dikeLevel;
        $(prefix + '-dike-info').textContent = '当前防汛 Lv.' + effectiveLevel
          + (own && site.id === sim.playerSettlementId ? ' · 营造上限 Lv.' + sim.getMaxTechFloodCap() : '')
          + ' · 城堤不提供守军防御';
      }

      const specs = [
        ['wall', '城墙', own && sim.getTownWallUpgradePreview(site)],
        ['dike', '城堤', own && !dikeBlock.hidden && sim.getTownDikeUpgradePreview(site)],
      ];
      for (const [kind, label, quote] of specs) {
        const btn = $(prefix + '-' + kind + '-upgrade');
        const next = $(prefix + '-' + kind + '-next');
        btn.hidden = next.hidden = !quote;
        btn.disabled = !quote?.ok;
        btn.dataset.sid = quote ? site.id : '';
        if (!quote) continue;
        const price = formatTownProjectCost(quote.cost);
        const effect = kind === 'wall' && quote.nextLevel && Number.isFinite(quote.nextDefense)
          ? '建成后守城防御 +' + Math.round(quote.nextDefense * 100) + '%' : '';
        btn.textContent = quote.nextLevel ? (quote.level > 0 ? '升级' : '修筑') + label + '至 Lv.' + quote.nextLevel : label + '已满级';
        const requirements = [quote.requires, !quote.ok && quote.reason !== quote.requires ? quote.reason : ''];
        next.textContent = [quote.nextLevel ? quote.name : '', effect, price ? '一次消耗 ' + price : '', ...requirements].filter(Boolean).join(' · ');
        btn.title = next.textContent;
      }
    }

    function renderGovernTab(onlySubtab = null) {
      const settlePanel = $('panel-settlement');

      if (sim.phase === 'founding') {
        if (settlePanel) settlePanel.hidden = true;
        renderMapBanner();
        return;
      }

      if (settlePanel) settlePanel.hidden = false;
      const ps = sim.settlementById.get(sim.playerSettlementId);
      if (ps) {
        const zName = ['内圈', '中圈', '外圈'][ps.zone] || '河东';
        const tierLabel = ps.kind === 'bandit'
          ? 'T2 山寨木砦'
          : ({ 1: 'T1 野鄙小聚', 2: 'T2 筑栅鄙村', 3: 'T3 垒壁大鄙', 4: 'T4 邑', 5: 'T5 大城', 6: 'T6 诸侯国都' }[ps.tier] || `T${ps.tier} 宗聚`);
        $('settle-zone-tag').textContent = `${zName} · 占地 ${ps.tiles.length} 块 / ${sim.getTerritoryArea(ps.tiles)} 面积`;
        $('settle-name').textContent = sim.getPlayerSettlementLabel(ps);
        $('settle-tier').textContent = tierLabel;
      }

      const tot = sim.totalHouseholds();
      const popCap = ps ? sim.getSettlementPopCap(ps) : 50;
      if ($('sticky-pop-cap')) $('sticky-pop-cap').textContent = `${tot}/${popCap}`;
      const effPctSticky = typeof sim.getWorkEfficiency === 'function' ? Math.round(sim.getWorkEfficiency() * 100) : 100;
      if ($('sticky-work-eff')) $('sticky-work-eff').textContent = `${effPctSticky}%`;
      const used = sim.labor.farm + sim.labor.water + sim.labor.craft + sim.labor.guard + sim.labor.road + (sim.labor.trade || 0) + (sim.labor.salt || 0) + (sim.labor.recon || 0) + (sim.labor.patrol || 0);
      const lockedOcc = (sim.mobilizedHouseholds || 0) + (sim.expeditionLaborLocked || 0);
      const restOcc = sim.seasonIndex === 3 ? (sim.winterRestHouseholds || 0) : 0;
      const freeHhDisp = Math.max(0, tot - used - (sim.expeditionLaborLocked || 0) - restOcc);
      $('labor-free').textContent = restOcc > 0 ? `${freeHhDisp} (冬休${restOcc})` : freeHhDisp;

      const doLabor = !onlySubtab || onlySubtab === 'labor';
      const doBuild = !onlySubtab || onlySubtab === 'build';
      const doHouseholds = !onlySubtab || onlySubtab === 'households';
      const f = (doLabor || doHouseholds) ? sim.forecastSeason() : null;

      if (doHouseholds) {
      $('hh-total').textContent = `${tot}/${popCap}${lockedOcc > 0 ? ` (征兵${sim.mobilizedHouseholds || 0})` : ''}`;
      $('hh-core').textContent = sim.households.core;
      $('hh-inlaw').textContent = sim.households.inlaw;
      $('hh-ext').textContent = sim.households.external;
      $('hh-serf').textContent = sim.households.serf;

      const capBanner = $('captive-slave-banner');
      if (capBanner) {
        const capCount = Math.max(0, Math.round(Number(sim.captiveSlaves) || 0));
        capBanner.hidden = capCount <= 0;
        if (capCount > 0) {
          const capTxt = $('captive-slave-text');
          if (capTxt) capTxt.textContent = `⛓ 待售俘奴：${capCount} 户（可经商队出货或折现）`;
          const capBtn = $('btn-sell-captives-quick');
          if (capBtn) capBtn.disabled = sim.phase !== 'playing';
        }
      }

      const clanBanner = $('clan-birth-banner');
      if (clanBanner) {
        const { hasSupply, hasRoom, paths } = sim.getPlayerNaturalGrowth();
        const progress = paths.map(({ label, key }) => `${label} ${Math.min(100, Math.floor(sim[key] * 100 + 1e-6))}%`).join(' · ');
        const status = !hasRoom ? ' · 户数已满' : (!hasSupply ? ' · 缺粮盐，暂缓' : '');
        clanBanner.textContent = `主邑生息 · ${progress || '暂无可自然成户的自由户'}${status}`;
        clanBanner.title = '进度满 100% 时可新增一户。外姓优先与核心宗亲通婚，新户记为姻亲。外户数超过核心宗亲与姻亲之和时，超出的户数可在外姓内部成户。';
      }

      const refPol = sim.refugeePolicy || 'open_free';
      const refChk = $('chk-refugee-auto-close');
      if (refChk) refChk.checked = Boolean(sim.refugeeAutoCloseWhenTight);
      if (typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('.ref-pol-btn[data-ref-policy]').forEach((btn) => {
          btn.classList?.toggle('active', btn.dataset.refPolicy === refPol);
        });
      }
      const refDescEl = $('refugee-policy-desc');
      if (refDescEl) {
        const policyDescs = {
          open_free: '一视同仁：有空余户籍且库藏达标时，接纳流民编为外姓。',
          paid_free: '纳资编户：每户缴 2 财、0.2 粮，可编为外姓。',
          enslave_serf: '悉充隶农：将全部来投流民编为私属隶农，需护卫看管（每批 稳-1 · 威望-1）。',
          closed: '闭关拒纳：严封寨门，一切外来难民不予收容（改赴他邑或荒野寻地立村）。',
        };
        const tightWarn = (sim.refugeeAutoCloseWhenTight && ((sim.resources?.grain || 0) < 150 || (sim.resources?.salt || 0) < 20))
          ? ' 【当前公仓紧张·限流已生效】'
          : '';
        refDescEl.textContent = `${policyDescs[refPol] || policyDescs.open_free}${tightWarn}`;
      }

      const syncRefugeeReliefUI = () => {
        const box = $('refugee-relief-box');
        if (!box) return;
        const countEl = $('refugee-relief-count');
        const emptyEl = $('refugee-relief-empty');
        const ctrlEl = $('refugee-relief-controls');
        const selEl = $('refugee-relief-target');
        const rangeEl = $('refugee-relief-range');
        const inputEl = $('refugee-relief-input');
        const prevEl = $('refugee-relief-preview');
        const btnEl = $('btn-confirm-refugee-relief');

        const targets = sim.phase === 'playing' && typeof actorsMgr.getRefugeeReliefTargets === 'function'
          ? actorsMgr.getRefugeeReliefTargets()
          : [];
        if (countEl) countEl.textContent = `${targets.length} 队`;
        if ($('refugee-fold-badge')) {
          $('refugee-fold-badge').textContent = targets.length > 0 ? `${targets.length} 队待济` : '0 队待济 · 可收折';
        }
        const refFold = $('refugee-fold');
        if (refFold && targets.length !== lastRefugeeTargetCount) {
          refFold.open = targets.length > 0;
          lastRefugeeTargetCount = targets.length;
        }
        if (targets.length === 0) {
          selectedReliefActorId = null;
          customReliefGrain = null;
          customReliefUserEdited = false;
          if (emptyEl) emptyEl.hidden = false;
          if (ctrlEl) ctrlEl.hidden = true;
          return;
        }
        if (emptyEl) emptyEl.hidden = true;
        if (ctrlEl) ctrlEl.hidden = false;
        if (!targets.some((t) => t.actorId === selectedReliefActorId)) {
          selectedReliefActorId = targets[0].actorId;
          customReliefUserEdited = false;
          customReliefGrain = null;
        }
        if (selEl) {
          const optKey = targets.map((t) => `${t.actorId}:${t.households}:${t.currentRationDays}:${t.depot.settlementId}:${t.depot.steps}`).join('|');
          if (selEl.dataset.optionsKey !== optKey) {
            selEl.innerHTML = '';
            for (const t of targets) {
              const opt = document.createElement('option');
              opt.value = t.actorId;
              opt.textContent = `${t.name} · 粮${t.currentRationDays}日（${t.depot.name} ${t.depot.steps}步）`;
              selEl.appendChild(opt);
            }
            selEl.dataset.optionsKey = optKey;
          }
          if (selEl.value !== selectedReliefActorId) selEl.value = selectedReliefActorId;
        }
        const curTgt = targets.find((t) => t.actorId === selectedReliefActorId) || targets[0];
        const maxBound = Math.max(1, curTgt.maxGrain || curTgt.maxNeededGrain || 1);
        if (!customReliefUserEdited || customReliefGrain == null) {
          customReliefGrain = curTgt.maxGrain >= 1 ? curTgt.maxGrain : 1;
        }
        customReliefGrain = Math.max(1, Math.min(maxBound, Math.round(customReliefGrain)));
        if (rangeEl) {
          rangeEl.min = '1';
          rangeEl.max = String(maxBound);
          rangeEl.value = String(customReliefGrain);
          rangeEl.disabled = !curTgt.canRelieve;
        }
        if (inputEl) {
          inputEl.min = '1';
          inputEl.max = String(maxBound);
          inputEl.disabled = !curTgt.canRelieve;
          if (typeof document === 'undefined' || document.activeElement !== inputEl) {
            inputEl.value = String(customReliefGrain);
          }
        }
        const quote = typeof actorsMgr.previewRefugeeRelief === 'function'
          ? actorsMgr.previewRefugeeRelief(curTgt.actorId, customReliefGrain)
          : { ok: false, msg: '' };
        if (prevEl) {
          if (quote.ok) {
            prevEl.textContent = `接济点：${quote.depot.name}（${quote.depot.steps}步）｜ 预计扣公仓 ${quote.grainCost} 粮 → 口粮 ${quote.beforeRationDays}→${quote.afterRationDays} 日`;
          } else {
            prevEl.textContent = `接济点：${curTgt.depot.name}（${curTgt.depot.steps}步）｜ ${quote.msg}`;
          }
        }
        if (btnEl) {
          btnEl.disabled = !quote.ok;
          btnEl.textContent = quote.ok ? `确认拨付 ${quote.grainCost} 粮接济` : '无法拨粮接济';
        }
      };
      syncRefugeeReliefUI();

      const concPrev = sim.getConcubineGrowthPreview();
      const concBanner = $('concubine-growth-banner');
      if (concPrev.active) {
        concBanner.hidden = false;
        concBanner.textContent = concPrev.text;
      } else {
        concBanner.hidden = true;
      }

      const fifthsBanner = $('casualty-fifths-banner');
      if (fifthsBanner) {
        const fVal = Number(sim.casualtyFifths ?? (ps ? ps.casualtyFifths : 0)) || 0;
        fifthsBanner.textContent = `战损孤寡累积：${fVal}/5（满 5 折 1 户 · 阵亡5人损2户 · 4人斥候全灭另扣1户）`;
      }

      const postsBar = $('village-posts-bar');
      if (postsBar && typeof sim.getVillagePostsSpec === 'function') {
        const specs = sim.getVillagePostsSpec();
        postsBar.innerHTML = specs.map((sp) => {
          const unlocked = tot >= sp.minHh;
          const active = Boolean(sim.villagePosts?.[sp.key]);
          const cls = active ? 'unlocked' : '';
          const stateText = active ? '在任' : (unlocked ? '暂停' : `${sp.minHh}户启`);
          return `<button type="button" class="vpost-pill ${cls}" data-vpost="${sp.key}" ${unlocked ? '' : 'disabled'} title="${sp.effect}（${sp.minHh}户解锁 · 点击切换启用）"><b>${sp.name}</b><span>${stateText}</span></button>`;
        }).join('');
        if (typeof postsBar.querySelectorAll === 'function') {
          postsBar.querySelectorAll('[data-vpost]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const k = btn.dataset.vpost;
              const cur = Boolean(sim.villagePosts?.[k]);
              const r = sim.setVillagePost(k, !cur);
              if (!r.ok && r.msg) sim.pushEvent(r.msg);
              audio.play('click');
              refreshAll();
            });
          });
        }
      }

      // 辖下属邑总览（治邑·民户折叠区）
      const managedAll = [...sim.getExternalVassals(), ...sim.getKinBranches()];
      const protectedAll = sim.getPlayerNominalProtections();
      const indirectTotal = managedAll.reduce((sum, s) => sum + sim.getIndirectVassals(s).length, 0);
      $('govern-vassals-count').textContent = `直属 ${sim.getDirectHoldings().length}/${sim.getMaxDirectHoldingsCap()} · 附庸 ${managedAll.length}/${sim.getMaxVassalsCap()} · 间接 ${indirectTotal}`;
      renderCampaignStatus();
      buildVassalOverviewRows($('govern-vassals-list'));
      document.querySelectorAll('.tax-btn').forEach((b) => {
        b.classList.toggle('active', Math.abs(Number(b.dataset.tax) - sim.taxRate) < 0.01);
      });
      const sp = f.spoilagePreview;
      const spoilLine = sp?.enabled
        ? (sp.nextExpireSeasons != null
          ? `<div><span>陈粮折损/过期</span><b style="color:#e2a45a">${sp.nextDecaySeasons != null ? `${sp.nextDecaySeasons}季后折损~${sp.nextDecayAmount} · ` : ''}${sp.nextExpireSeasons}季后到期~${sp.nextExpireAmount}</b></div>`
          : (sp.nextDecaySeasons != null ? `<div><span>陈粮折损</span><b style="color:#e2a45a">${sp.nextDecaySeasons}季后折损 ~${sp.nextDecayAmount} 粮</b></div>` : `<div><span>陈粮状态</span><b style="color:#7fc087">两年内新粮免损</b></div>`))
        : '';
      const runwayLabel = (f.granarySeasonsLeft >= 99) ? '盈余充裕' : `约 ${f.granarySeasonsLeft} 季`;
      $('season-forecast').innerHTML = `
        <div><span>驻地地貌 / 耕地上限</span><b>${f.locName} (×${f.mult}) · 耕户上限 ${f.arableCap} 户${f.overflowNonFarmHh > 0 ? `（非农 ${f.overflowNonFarmHh} 户）` : ''}</b></div>
        <div><span>夏汛抗涝评价</span><b style="color:${f.floodDropPct > 0 ? '#e2a45a' : '#7fc087'}">${f.floodImmune ? '高爽免涝' : (f.floodDropPct > 0 ? `受淹减产 -${f.floodDropPct}%` : '低洼平安')}</b></div>
        <div><span>粮仓来源（自产/贡粮/买粮）</span><b>+${Math.round(f.selfGrainProd || 0)} / +${f.expectedTributeGrain || 0} / +${f.expectedTradeBuyGrain || 0}${f.inTransitGrain > 0 ? `（在途 ${f.inTransitGrain}）` : ''}</b></div>
        <div><span>粮仓支出（民食/军粮）</span><b>-${f.civilianGrainNeed || 0} / -${f.militaryGrainNeed || 0} · 存粮可撑 ${runwayLabel}</b></div>
        ${spoilLine}
        <div><span>本季公仓净收支 / 盐木</span><b style="color:${f.netPublicGrain >= 0 ? '#7fc087' : '#d96b58'}">${f.netPublicGrain >= 0 ? '+' : ''}${f.netPublicGrain} 粮 · -${f.saltNeed} 盐 / +${f.woodGain} 木石</b></div>
      `;
      }

      const reconVal = sim.labor.recon || 0;
      const waterHh = sim.labor.water || 0;
      const defLvNow = ps ? sim.getSettlementFloodDefenseLv(ps) : 0;
      const defCapNow = sim.getMaxTechFloodCap();
      const townDikeLv = ps && (ps.tier || 1) >= 4 && typeof sim.getTownDikeLevel === 'function' ? sim.getTownDikeLevel(ps) : null;
      const needFlood1 = sim.getWaterHouseholdsNeededForLv(1);
      const needFlood2 = sim.getWaterHouseholdsNeededForLv(2);
      const needFlood3 = sim.getWaterHouseholdsNeededForLv(3);
      if (doLabor) {
      const effBanner = $('work-efficiency-banner');
      if (effBanner && typeof sim.getWorkEfficiency === 'function') {
        const effPct = Math.round(sim.getWorkEfficiency() * 100);
        const mobHh = sim.mobilizedHouseholds || 0;
        effBanner.classList?.toggle('discounted', effPct < 100);
        effBanner.textContent = effPct < 100
          ? `战时征丁劳作效率：${effPct}%（征召在营 ${mobHh} 人 · 常驻巡卫/守备/斥候不计入折减）`
          : '战时征丁劳作效率：100%（常驻巡卫、守备与斥候均豁免折减）';
      }
      $('lb-farm').textContent = sim.labor.farm;
      $('lb-water').textContent = waterHh;
      if ($('water-def-hint')) {
        if (townDikeLv != null && defLvNow >= townDikeLv && townDikeLv < defCapNow) {
          $('water-def-hint').textContent = `(当前抗洪 Lv.${defLvNow} · 城堤 Lv.${townDikeLv}，先到「营建」修堤)`;
        } else if (defLvNow < defCapNow) {
          const nextLv = defLvNow + 1;
          const nextNeed = sim.getWaterHouseholdsNeededForLv(nextLv);
          const diff = Math.max(0, nextNeed - waterHh);
          $('water-def-hint').textContent = `(Lv.${defLvNow} · 需${nextNeed}户升Lv.${nextLv}，差${diff}户)`;
        } else if (defCapNow < 3) {
          const techNextLv = defCapNow + 1;
          const techNextNeed = sim.getWaterHouseholdsNeededForLv(techNextLv);
          $('water-def-hint').textContent = `(Lv.${defLvNow}/上限Lv.${defCapNow} · Lv.${techNextLv}需${techNextNeed}户及营造科技)`;
        } else {
          $('water-def-hint').textContent = `(Lv.3 已满 · 抵御特大洪峰)`;
        }
      }
      $('lb-craft').textContent = sim.labor.craft;
      $('lb-guard').textContent = sim.labor.guard;
      $('lb-road').textContent = sim.labor.road;
      $('lb-trade').textContent = sim.labor.trade || 0;
      if ($('lb-recon')) $('lb-recon').textContent = reconVal;
      if ($('hint-labor-recon')) {
        const rs = sim.getPlayerReconSpec();
        $('hint-labor-recon').textContent = reconVal <= 0
          ? `(0/2户 · 未派${rs.name}出营)`
          : `(${reconVal}/2户 · 视野${rs.vision}格·${rs.radiusLabel})`;
      }
      const rawGuardNeed = typeof sim.rawSerfGuardNeed === 'function' ? sim.rawSerfGuardNeed() : sim.minSerfGuard();
      const patrolCov = typeof sim.getPatrolGuardSerfCoverage === 'function' ? Math.min(rawGuardNeed, sim.getPatrolGuardSerfCoverage()) : 0;
      const minGuardNow = sim.minSerfGuard();
      const guardRow = $('labor-row-guard');
      if (guardRow) {
        guardRow.hidden = rawGuardNeed <= 0 && (sim.labor.guard || 0) <= 0;
      }
      const patrolRow = $('labor-row-patrol');
      if (patrolRow) {
        const isT4Gov = Boolean(ps && (ps.tier || 1) >= 4);
        patrolRow.hidden = !isT4Gov;
        const pVal = isT4Gov ? Math.max(0, Math.round(Number(sim.labor?.patrol) || 0)) : 0;
        const pCap = isT4Gov && typeof sim.getPatrolGuardCap === 'function' ? sim.getPatrolGuardCap(ps) : 0;
        const patRad = isT4Gov && typeof sim.getPatrolRadiusForSettlement === 'function' ? sim.getPatrolRadiusForSettlement(ps) : 14;
        if ($('lb-patrol')) $('lb-patrol').textContent = `${pVal}/${pCap}`;
        if (typeof patrolRow.querySelectorAll === 'function') {
          patrolRow.querySelectorAll('button[data-labor="patrol"]').forEach((b) => {
            const d = Number(b.dataset?.delta || 0);
            if (d > 0) b.disabled = pVal >= pCap;
            else if (d < 0) b.disabled = pVal <= 0;
          });
        }
        if ($('hint-labor-patrol')) {
          const eqP = typeof sim.computeStabilityEquilibrium === 'function' ? sim.computeStabilityEquilibrium() : { patrolBonus: 0 };
          const pGrain = Math.round(pVal * 1.2);
          const inCamp = sim.patrolGuardState?.mode === 'campaign';
          const inDefZone = sim.patrolGuardState?.inDefenseZone !== false;
          const covNote = !inCamp && inDefZone && patrolCov > 0 ? ` · 兼管隶农省${patrolCov}户` : '';
          $('hint-labor-patrol').textContent = pVal <= 0
            ? `(上限${pCap}人 · 巡防${patRad}格/视野4格 · 满编稳+12 / 空城-8 · 助守主城)`
            : `(常驻${pVal}/${pCap}人 · 巡防${patRad}格 · 季耗${pGrain}粮 · ${(inCamp || !inDefZone) ? `出征/离防(50空城 · 稳${eqP.patrolBonus})` : `稳+${eqP.patrolBonus}`}${covNote} · 免折减)`;
        }
      }
      const saltRow = $('labor-row-salt');
      const fSalt = sim.forecastSeason();
      if (saltRow) {
        saltRow.hidden = !sim.bitterSaltUnlocked;
        if (sim.bitterSaltUnlocked) {
          $('lb-salt').textContent = sim.labor.salt || 0;
          $('hint-labor-salt').textContent = fSalt.saltBoilPaused
            ? '(柴薪不足停炉 · 需≥10木)'
            : `(每户耗10木产14盐·本季+${fSalt.saltBoilGain}盐)`;
          $('hint-labor-salt').style.color = fSalt.saltBoilPaused ? '#df7058' : '';
        }
      }
      $('serf-guard-hint').textContent = patrolCov >= rawGuardNeed && rawGuardNeed > 0
        ? `(已由巡逻卫队兼任看管 · 省${patrolCov}户)`
        : (patrolCov > 0
          ? `(需${rawGuardNeed}户 · 巡卫兼任${patrolCov}户 · 另占${minGuardNow}户)`
          : '(5:1自动看管 · T4巡逻卫队可兼任替代)');

      const tradeTier = sim.getAutoTradeTierSpec();
      $('trade-tier-hint').textContent = `(${tradeTier.label})`;
      const tCfg = sim.tradeConfig || { buyGoal: 'smart', sellCargo: 'smart', routePref: 'smart', priorityTargetId: null };
      if ($('trade-buy-select').value !== tCfg.buyGoal) $('trade-buy-select').value = tCfg.buyGoal;
      if ($('trade-sell-select').value !== tCfg.sellCargo) $('trade-sell-select').value = tCfg.sellCargo;
      if ($('trade-route-select').value !== tCfg.routePref) $('trade-route-select').value = tCfg.routePref;
      if ($('winter-labor-select') && $('winter-labor-select').value !== (sim.winterLaborTarget || 'craft')) {
        $('winter-labor-select').value = sim.winterLaborTarget || 'craft';
      }
      if ($('new-pop-slot-select') && $('new-pop-slot-select').value !== (sim.newPopDefaultSlot || 'farm')) {
        $('new-pop-slot-select').value = sim.newPopDefaultSlot || 'farm';
      }

      const tStatusEl = $('auto-trade-status');
      const liveAutoCount = actorsMgr.actors.filter((a) => a.role === 'player_caravan' && a.isAutoCaravan).length;
      const priName = tCfg.priorityTargetId ? (sim.settlementById.get(tCfg.priorityTargetId)?.name || tCfg.priorityTargetId) : null;
      const priSuffix = priName ? ` · 优先【${priName}】` : '';
      let tradeStatusText = '';
      let tradeStatusCls = 'trade-status-line';
      const expPol = sim.getPlayerExportPolicy ? sim.getPlayerExportPolicy() : null;
      const exportSummaryParts = [];
      if (expPol) {
        const resLabels = { grain: '粮', salt: '盐', wealth: '财', wood: '木', copper: '铜' };
        let blockedCount = 0;
        for (const k of ['grain', 'salt', 'wealth', 'wood', 'copper']) {
          const rule = expPol[k] || { allowSell: true, floor: 0 };
          if (!rule.allowSell) blockedCount += 1;
          exportSummaryParts.push(rule.allowSell ? `${resLabels[k]}${rule.floor}` : `${resLabels[k]}禁售`);
          const cb = $(`export-allow-${k}`);
          if (cb) cb.checked = Boolean(rule.allowSell);
          const inp = $(`export-floor-${k}`);
          if (inp && document.activeElement !== inp) inp.value = String(rule.floor);
          const surEl = $(`export-surplus-${k}`);
          if (surEl) {
            const sur = sim.getPlayerTradableSurplus(k);
            surEl.textContent = rule.allowSell ? `可售 ${sur}` : '已禁售';
          }
        }
        const polSum = $('export-policy-summary');
        if (polSum) polSum.textContent = blockedCount > 0 ? `已禁售 ${blockedCount} 项` : '超出留底可售';
      }
      const floorLine = exportSummaryParts.length ? exportSummaryParts.slice(0, 4).join(' · ') : '粮200 · 盐25 · 财60 · 木60';
      if (tradeTier.households <= 0) {
        tradeStatusCls += liveAutoCount > 0 ? ' standby' : ' stopped';
        tradeStatusText = liveAutoCount > 0
          ? `已停配（0户）· 在途 ${liveAutoCount} 支返乡交货后解编 ｜ 底线：${floorLine}`
          : `停运（0户）｜ 对外底线：${floorLine}`;
      } else {
        const st = actorsMgr.autoTradeStatus;
        if (st && st.activeCount > 0) {
          tradeStatusText = `${st.text}${priSuffix} ｜ 累计${actorsMgr.autoTradeStats?.completedTrips || 0}趟`;
        } else {
          const previewPlan = sim.computeAutoTradePlan(tradeTier.volumeMult);
          if (!previewPlan.ok) {
            tradeStatusCls += ' standby';
            tradeStatusText = `${previewPlan.reason}${priSuffix}`;
          } else if (st && st.state === 'resting') {
            tradeStatusText = `${st.text}${priSuffix}`;
          } else if (st && st.standbyReason && st.state === 'standby') {
            tradeStatusCls += ' standby';
            tradeStatusText = `${st.standbyReason}${priSuffix}`;
          } else {
            tradeStatusText = `准备发车：${previewPlan.label}${priSuffix}（红线：粮150/盐20/财30/木30）`;
          }
        }
      }
      tStatusEl.className = tradeStatusCls;
      tStatusEl.textContent = tradeStatusText;

      const rp = sim.roadProject;
      const roadRow = $('labor-row-road');
      if (rp && rp.active) {
        roadRow.hidden = false;
        $('road-speed-hint').textContent = sim.labor.road > 0
          ? `(${sim.labor.road}户 · 约${Math.ceil(100 / (sim.labor.road * 8))}日/格)`
          : '(0户 · 请调拨民夫)';
      } else {
        roadRow.hidden = true;
      }
      const winterLblMap = { craft: '采伐', salt: '煎盐', road: '修路', water: '水利', rest: '冬藏' };
      const newPopLblMap = { farm: '农耕', craft: '采伐', water: '水利', idle: '闲置' };
      const routeLblMap = { smart: '智能', cities: '大城', local: '近邻' };
      if ($('labor-prefs-summary')) {
        $('labor-prefs-summary').textContent = `冬闲:${winterLblMap[sim.winterLaborTarget || 'craft'] || '采伐'} · 新户:${newPopLblMap[sim.newPopDefaultSlot || 'farm'] || '农耕'} · 商队:${routeLblMap[tCfg.routePref || 'smart'] || '智能'}`;
      }
      if ($('labor-prefs-drawer')) $('labor-prefs-drawer').hidden = !laborPrefsExpanded;
      if ($('btn-labor-prefs-toggle')) $('btn-labor-prefs-toggle').setAttribute?.('aria-expanded', String(laborPrefsExpanded));
      if ($('farm-yield-hint')) $('farm-yield-hint').textContent = `季产 +${Math.round(f.grossPublic || 0)} 粮（净 ${f.netPublicGrain >= 0 ? '+' : ''}${f.netPublicGrain}）`;
      if ($('craft-yield-hint')) $('craft-yield-hint').textContent = `季产 +${f.woodGain || 0} 木石${f.copperGain ? ` / +${f.copperGain}铜` : ''}`;

      const lockedItems = [];
      if (!sim.bitterSaltUnlocked) lockedItems.push({ name: '🧂 煎熬苦盐', req: '需在「方舆」荒滩寻盐或研习启盐解锁' });
      if (!ps || (ps.tier || 1) < 4) lockedItems.push({ name: '🛡 常驻巡逻卫队', req: '需主邑晋升 T4「邑」开启' });
      if (!sim.hasTech('tech_pol_3')) lockedItems.push({ name: '📜 爰田释奴授田', req: '需点亮「礼法军政 · 爰田改制」（位于礼政 · 名分）' });
      const lockedFold = $('govern-locked-details');
      const lockedList = $('govern-locked-list');
      const lockedCount = $('locked-gov-count');
      if (lockedCount) lockedCount.textContent = lockedItems.length > 0 ? `${lockedItems.length} 项` : '已全解';
      if (lockedList) {
        lockedList.innerHTML = lockedItems.length > 0
          ? lockedItems.map((it) => `<div class="locked-gov-item"><b>${it.name}</b><span>${it.req}</span></div>`).join('')
          : '<div class="locked-gov-item"><b>高阶政务皆已开启</b><span>可在上方直接调编</span></div>';
      }
      if (lockedFold && lockedItems.length === 0) lockedFold.open = false;
      }

      if (doBuild) {
      renderTownInfrastructure('govern', ps);
      const rp = sim.roadProject;
      const roadBtn = $('btn-road-project');
      const roadWrap = $('road-progress-wrap');
      const roadPickRow = $('road-route-pick-row');
      const roadSel = $('road-route-select');
      if (rp && rp.active) {
        $('road-project-title').textContent = (sim.isRoadProjectMissingBridge() ? '筑路暂停 · 待重架断桥：' : '筑路中：') + rp.title;
        roadBtn.textContent = '停工撤人';
        roadBtn.disabled = false;
        roadBtn.classList.add('active');
        roadWrap.hidden = false;
        if (roadPickRow) roadPickRow.hidden = true;
        const doneCount = rp.builtIds.length;
        const totalCount = Math.max(1, rp.totalTiles);
        const pct = Math.min(100, ((doneCount + rp.tileProgress / 100) / totalCount) * 100);
        $('road-progress-bar').style.width = `${pct.toFixed(1)}%`;
        $('road-progress-meta').textContent = `已通 ${doneCount}/${totalCount} 格 · 本格 ${Math.floor(rp.tileProgress)}%（${sim.labor.road > 0 ? `日进 +${sim.labor.road * 8}%` : '暂无人手，进度停滞'}）`;
      } else {
        roadWrap.hidden = true;
        roadBtn.classList.remove('active');
        const roadOptions = typeof sim.getRoadConstructionOptions === 'function'
          ? sim.getRoadConstructionOptions('player', { limit: 8 })
          : [];
        if (roadPickRow && roadSel) {
          roadPickRow.hidden = roadOptions.length <= 1;
          const optKey = roadOptions.map((o) => `${o.key}:${o.distance}`).join('|');
          if (roadSel.dataset.optionsKey !== optKey) {
            const prevVal = roadSel.value;
            roadSel.innerHTML = roadOptions.map((o) => `<option value="${o.key}">${o.title}（${o.distance}格）</option>`).join('');
            roadSel.dataset.optionsKey = optKey;
            if (roadOptions.some((o) => o.key === prevVal)) roadSel.value = prevVal;
          }
        }
        const selectedKey = roadSel?.value || null;
        const plan = sim.findRoadConstructionPlan(selectedKey);
        if (plan) {
          $('road-project-title').textContent = `可修：${plan.title}（${plan.pendingIds.length}细地）`;
          roadBtn.textContent = '动工修路（耗20木石）';
          roadBtn.disabled = sim.resources.wood < 20;
        } else {
          $('road-project-title').textContent = '周边已探明诸村皆已贯通官道';
          roadBtn.textContent = '已全部通途';
          roadBtn.disabled = true;
        }
      }

      const pArmiesAll = actorsMgr.actors.filter((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      const totalArmyMen = ps ? actorsMgr.getDeployedMenForSettlement('player_main') : 0;
      const maxArmyCap = ps ? sim.getSettlementMaxArmyCap(ps) : 0;
      const pScouts = actorsMgr.actors.filter((a) => a.faction === 'player' && a.role === 'player_scout' && (a.hp ?? 0) > 0);
      const rSpec = sim.getPlayerReconSpec();
      const scoutDesc = pScouts.length === 0
        ? `未配属（人力槽拨 1–2 户即可派出【${rSpec.name}】）`
        : pScouts.map((sc) => `${sc.name}(视野${rSpec.vision}·${rSpec.speedMult}×·${rSpec.radiusLabel})`).join(' / ');
      const nextFloodHint = townDikeLv != null && defLvNow >= townDikeLv && townDikeLv < defCapNow
        ? ` · 先建城堤 Lv.${townDikeLv + 1}`
        : defLvNow < defCapNow
          ? ` · 再调 +${Math.max(0, sim.getWaterHouseholdsNeededForLv(defLvNow + 1) - waterHh)} 户升 Lv.${defLvNow + 1}`
          : (defCapNow < 3 ? ` · 营造科技可提上限至 Lv.${defCapNow + 1}` : ' · 已达最高防洪等级');
      const patrolMenNow = (ps && (ps.tier || 1) >= 4) ? Math.max(0, Math.round(Number(sim.labor?.patrol) || 0)) : 0;
      const patrolCapNow = (ps && (ps.tier || 1) >= 4 && typeof sim.getPatrolGuardCap === 'function') ? sim.getPatrolGuardCap(ps) : 0;

      // 巡逻路线画线与 T4 边防前哨管理卡片
      const pOutposts = typeof sim.getPlayerOutposts === 'function' ? sim.getPlayerOutposts() : [];
      const effTierMain = ps && typeof sim.getEffectiveDisplayTier === 'function' ? sim.getEffectiveDisplayTier(ps) : (ps?.tier || 1);
      const maxOutposts = typeof sim.getMaxPlayerOutposts === 'function' ? sim.getMaxPlayerOutposts() : 2;
      if ($('outpost-count-badge')) $('outpost-count-badge').textContent = `${pOutposts.length}/${maxOutposts} 前哨`;
      const editRouteBtn = $('btn-patrol-route-edit');
      if (editRouteBtn) {
        editRouteBtn.classList.toggle('active', patrolRouteEditMode);
        editRouteBtn.textContent = patrolRouteEditMode ? '✓ 完成画线（点地图加航点）' : '🗺 地图画巡逻线';
      }
      const resetRouteBtn = $('btn-patrol-route-reset');
      if (resetRouteBtn) resetRouteBtn.disabled = (sim.customPatrolWaypoints?.length || 0) === 0;
      if ($('patrol-route-hint')) {
        const wps = sim.customPatrolWaypoints || [];
        const baseOp = sim.patrolBaseOutpostId ? pOutposts.find((o) => o.id === sim.patrolBaseOutpostId) : null;
        $('patrol-route-hint').textContent = patrolRouteEditMode
          ? `画线中（已选 ${wps.length}/8 航点）：左键点击巡逻半径内地块依次添加航点。`
          : (wps.length >= 2
            ? `已启用自定义巡逻线（${wps.length} 航点 · 基地：${baseOp ? baseOp.name : '主邑'}）。`
            : `自动护边巡逻（优先：蛮族 → 土匪 → 治政倾向 · 基地：${baseOp ? baseOp.name : '主邑'}）。`);
      }
      const buildOpBtn = $('btn-outpost-build-mode');
      if (buildOpBtn) {
        buildOpBtn.classList.toggle('active', outpostBuildMode);
        buildOpBtn.disabled = effTierMain < 4 || pOutposts.length >= maxOutposts || (sim.resources?.wood || 0) < 40 || (sim.resources?.wealth || 0) < 30;
        buildOpBtn.textContent = outpostBuildMode
          ? '✗ 取消选点（左键点击主邑/附庸/盟友周边筑哨）'
          : (effTierMain < 4
            ? `🏯 筑前哨（需主邑达 T4，当前 T${effTierMain}）`
            : (pOutposts.length >= maxOutposts
              ? `🏯 前哨已满（${pOutposts.length}/${maxOutposts}，升主邑扩上限）`
              : '🏯 地图选点筑前哨（40木 30财）'));
      }
      const opListEl = $('outpost-manage-list');
      if (opListEl) {
        if (pOutposts.length === 0) {
          opListEl.innerHTML = '<div class="hint-text">尚未筑前哨（达 T4 后可于主邑、附庸或盟友周边边境立哨，支持3级扩建、屯兵拉军、前置巡逻与商队总部）。</div>';
        } else {
          opListEl.innerHTML = pOutposts.map((op) => {
            const isPatBase = sim.patrolBaseOutpostId === op.id;
            const isCarBase = sim.caravanHomeOutpostId === op.id;
            const lv = Math.max(1, Math.min(3, Math.round(op.level || 1)));
            const spec = typeof sim.getOutpostLevelSpec === 'function'
              ? sim.getOutpostLevelSpec(lv)
              : { name: '烽燧木哨', maxGarrison: op.maxGarrison || 40, alertRadius: op.alertRadius || 3, patrolRadius: op.patrolRadius || 12 };
            const maxG = op.maxGarrison || spec.maxGarrison;
            const upCheck = typeof sim.canUpgradeOutpost === 'function'
              ? sim.canUpgradeOutpost(op.id)
              : { ok: false, msg: '已满级', nextSpec: null };
            const uc = upCheck.nextSpec?.upgradeCost || null;
            const upBtnHtml = lv >= 3
              ? `<button class="npc-btn" type="button" disabled>★ 已满级</button>`
              : `<button class="npc-btn" type="button" data-op-act="upgrade" data-op-id="${op.id}" ${upCheck.ok ? '' : 'disabled'} title="${upCheck.msg || ''}">⬆ 升Lv.${lv + 1}${uc ? `（${uc.wood}木${uc.wealth}财${uc.copper ? `${uc.copper}铜` : ''}）` : ''}</button>`;
            return `<div class="npc-card" style="padding:6px;margin-top:4px">
              <div class="act-head"><b>🏯 ${op.name}</b><span class="badge-tag">Lv.${lv} ${spec.name}</span><span class="badge-tag">驻军 ${op.garrisonMen || 0}/${maxG}</span></div>
              <div class="hint-text" style="margin:2px 0 0;font-size:11px">协防 ${op.alertRadius || spec.alertRadius} 格 · 巡防 ${op.patrolRadius || spec.patrolRadius} 格</div>
              <div class="exp-action-row" style="margin-top:4px;flex-wrap:wrap;gap:4px">
                <button class="npc-btn" type="button" data-op-act="add10" data-op-id="${op.id}" ${(op.garrisonMen || 0) >= maxG ? 'disabled' : ''}>+10屯兵</button>
                <button class="npc-btn" type="button" data-op-act="sub10" data-op-id="${op.id}" ${(op.garrisonMen || 0) <= 0 ? 'disabled' : ''}>-10撤兵</button>
                <button class="npc-btn" type="button" data-op-act="fill" data-op-id="${op.id}" ${(op.garrisonMen || 0) >= maxG ? 'disabled' : ''}>满编</button>
                <button class="npc-btn warn" type="button" data-op-act="mobilize" data-op-id="${op.id}" ${(op.garrisonMen || 0) <= 0 ? 'disabled' : ''}>⚔ 就地拉兵</button>
                ${upBtnHtml}
                <button class="npc-btn ${isPatBase ? 'active' : ''}" type="button" data-op-act="patrol_base" data-op-id="${op.id}">${isPatBase ? '★ 巡卫基地' : '设巡卫基地'}</button>
                <button class="npc-btn ${isCarBase ? 'active' : ''}" type="button" data-op-act="caravan_hq" data-op-id="${op.id}">${isCarBase ? '★ 商队总部' : '设商队总部'}</button>
              </div>
            </div>`;
          }).join('');
        }
      }
      const patrolRadNow = (ps && (ps.tier || 1) >= 4 && typeof sim.getPatrolRadiusForSettlement === 'function') ? sim.getPatrolRadiusForSettlement(ps) : 14;
      const levyMenNow = actorsMgr.getDeployedMenForSettlement('player_main');
      const patrolModeTxt = sim.patrolGuardState?.mode === 'campaign'
        ? '出征中(主城空城)'
        : (sim.patrolGuardState?.inSiegeZone ? '在城协防(<=3格)' : '外巡远郊(>3格)');
      const mainDefInfo = (ps && (ps.tier || 1) >= 4 && typeof actorsMgr.getSettlementGarrisonDisplayInfo === 'function')
        ? actorsMgr.getSettlementGarrisonDisplayInfo(ps)
        : null;
      const mainGarrisonLine = mainDefInfo
        ? mainDefInfo.detailText
        : '民丁乡勇守村（T4「邑」起改为 50 城卒 + 巡卫 + 驻军）';
      $('village-defense-status').innerHTML = `
        <div><b>主邑征兵：</b>${levyMenNow}/${maxArmyCap} 人（非脱产民户 ${(sim.totalHouseholds() - patrolMenNow - (sim.labor?.recon || 0))}×${(sim.totalWarSeasonsLeft || 0) > 0 ? '0.68' : '0.50'}）</div>
        <div><b>常驻巡卫：</b>${(ps && (ps.tier || 1) >= 4) ? `${patrolMenNow}/${patrolCapNow} 人（${patrolModeTxt} · 巡防${patrolRadNow}格/视野4格 · 于「治邑」调户 · 免劳作折减）` : '未解锁（T4 邑开启）'}</div>
        <div><b>主邑守备：</b>${mainGarrisonLine}</div>
        <div><b>征召占役：</b>征召 ${sim.mobilizedHouseholds || 0} 人（按效率折减不拆槽） · 出差 ${sim.expeditionLaborLocked || 0} 户</div>
        <div><b>抗洪堤防：</b>Lv.${defLvNow} / 科技上限 Lv.${defCapNow}（当前治水 ${waterHh} 户${townDikeLv != null ? ` · 已建城堤 Lv.${townDikeLv}` : ''}${nextFloodHint}）${sim.floodPeakActive ? `（🌊 ${sim.currentFloodLevel} 级洪峰过境！）` : ''}</div>
        <div class="sub-note" style="font-size:11px;color:#b8aa8a;margin-top:2px;">堤防户数门槛：Lv.1 需 ${needFlood1} 户(12%) · Lv.2 需 ${needFlood2} 户(22%${defCapNow < 2 ? '·需科技' : ''}) · Lv.3 需 ${needFlood3} 户(30%${defCapNow < 3 ? '·需科技' : ''})</div>
        <div><b>斥候编组：</b>${scoutDesc}</div>
        ${sim.fortifySeasonsLeft > 0 ? `<div style="color:#7fc087"><b>闭栅固守生效：</b>剩 ${sim.fortifySeasonsLeft} 季（受掠减半，守战防+35%）</div>` : ''}
      `;

      const upBtn = $('btn-upgrade-main');
      const upTitle = $('upgrade-main-title') || upBtn?.querySelector?.('.act-head b');
      const upBadge = $('upgrade-main-badge');
      const upDesc = $('upgrade-main-desc');
      if (upTitle) upTitle.textContent = '营建升阶主邑';
      if (upBtn && ps?.tier === 4 && !sim.hasZhouEnfeoffment(ps)) {
        const q = sim.getZhouEnfeoffmentQuote(ps);
        if (upTitle) upTitle.textContent = '遣使请封';
        upBtn.disabled = !q.ok;
        if (upBadge) upBadge.textContent = '晋 T5 须先册封';
        if (upDesc) upDesc.textContent = q.ok ? '周室好感已达 80，可遣使请封。获封后再按原条件营建升阶。' : q.msg;
      } else if (upBtn && ps) {
        const nextSpec = sim.getNextUpgradeSpec(ps);
        const popCapNow = sim.getSettlementPopCap(ps);
        if (!nextSpec || ps.tier >= 6) {
          upBtn.disabled = true;
          if (upBadge) upBadge.textContent = '已臻极境';
          if (upDesc) upDesc.textContent = `主邑已臻 T6 诸侯国都（人口上限 ${popCapNow} 户 · 附庸上限 ${sim.getMaxVassalsCap()} 席）`;
        } else {
          const req = nextSpec.upgradeReq;
          const ctrlCnt = sim.getControlledSettlementCount();
          const missing = [];
          if (tot < req.minHh) missing.push(`户≥${req.minHh}`);
          if ((req.minControlled || 0) > 0 && ctrlCnt < req.minControlled) missing.push(`控邑${ctrlCnt}/${req.minControlled}`);
          if (sim.resources.wealth < req.wealth) missing.push(`财${req.wealth}`);
          if (sim.resources.grain < req.grain) missing.push(`粮${req.grain}`);
          if (sim.resources.wood < req.wood) missing.push(`木${req.wood}`);
          const expansion = sim.previewSettlementExpansion(ps, nextSpec.tier);
          if (!expansion.ok) missing.push(expansion.msg);
          const canUp = missing.length === 0;
          upBtn.disabled = !canUp;
          if (upBadge) upBadge.textContent = canUp ? `可晋T${nextSpec.tier}` : `待达T${nextSpec.tier}`;
          if (upDesc) {
            upDesc.textContent = canUp
              ? `耗 ${req.wealth} 财 · ${req.grain} 粮 · ${req.wood} 木 → 晋 T${nextSpec.tier}【${nextSpec.name}】（领地 ${expansion.area} · 户限 ${nextSpec.popCap} · 附庸 ${nextSpec.vassalCap} 席）`
              : `晋 T${nextSpec.tier}【${nextSpec.name}】欠：${missing.join(' / ')}（无科技锁）`;
          }
        }
      }

      const brBadge = $('govern-bridge-badge');
      const brDesc = $('govern-bridge-desc');
      const brGoBtn = $('btn-goto-bridge');
      if (brBadge && brDesc && brGoBtn) {
        const brProj = actorsMgr.bridgeProject;
        if (brProj) {
          const bSpec = sim.getBridgeSpec(brProj.targetResistance ?? 0);
          brBadge.textContent = `在建 ${brProj.progress}/${brProj.totalDays}日`;
          brDesc.textContent = `正在架设${bSpec?.name || '浮桥'}通往【${brProj.oppName}】，需部队驻守河岸方格。`;
          brGoBtn.hidden = false;
          brGoBtn.dataset.bridgeProvId = String(brProj.provA || '');
        } else {
          const brChk = typeof actorsMgr.canBuildBridge === 'function' ? actorsMgr.canBuildBridge() : { crossings: [] };
          const candBr = brChk.target || brChk.crossings?.[0];
          if (candBr) {
            brBadge.textContent = '可架桥';
            brDesc.textContent = `部队已临河津，可前往「方舆 · 军政」对【${candBr.oppName}】架桥。`;
            brGoBtn.hidden = false;
            brGoBtn.dataset.bridgeProvId = String(candBr.provA || inspectedProvId || '');
          } else {
            brBadge.textContent = '待调军临岸';
            brDesc.textContent = '遣征召兵或巡卫驻守可渡河岸后，即可于「方舆 · 军政」动工架桥。';
            brGoBtn.hidden = true;
          }
        }
      }
      }
    }


    function upgradeVassalLabel(check) {
      const req = check.req;
      if (!req) return check.msg;
      return `需 ${req.minHh} 户 · ${req.wealth} 财 · ${req.grain} 粮 · ${req.wood} 木石${check.ok ? ' · 领地 ' + check.expansion.area + ' · 忠心 +15' : ' · ' + check.msg}`;
    }

    function showDiplomaticSettlement(s) {
      if (!s || s.is_reserved_slot) return;
      sim.revealAroundProvs([s.anchor_id], 0);
      renderer.selectedProvId = s.anchor_id;
      renderer.centerOn(s.pos_px[0], s.pos_px[1], Math.max(0.75, renderer.cam.zoom));
      applyInspectTargetSwitch(s.anchor_id, { subtab: sim.isDirectPlayerSubject(s) ? 'military' : 'diplomacy', explicitJump: true });
      switchTab('inspect', false);
    }

    function renderZhouPolicies() {
      const favor = `周室好感 ${sim.zhouFavor}`;
      $('zhou-favor').textContent = favor;
      $('locator-zhou-favor').textContent = favor;
      const relief = sim.zhouRelief;
      $('zhou-tribute-status').textContent = relief?.status === 'marching'
        ? `勤王诏 · 余 ${Math.max(0, relief.deadline - sim.totalDays)} 日截击犬戎寇周劲旅`
        : (sim.flags.offendedZhouRoyal ? '王室已记擅犯王畿。' : '每四季可朝贡一次，周室好感 +18、威望 +15。');
      for (const button of document.querySelectorAll('[data-zhou-tribute]')) {
        const quote = sim.getZhouTributeQuote(button.dataset.zhouTribute);
        button.disabled = !quote.ok;
        button.title = quote.msg || '遣使贡洛邑';
      }
      const peaceBox = $('zhou-royal-peace-box');
      if (peaceBox && typeof sim.getZhouRoyalPeaceQuote === 'function') {
        const pq = sim.getZhouRoyalPeaceQuote();
        peaceBox.hidden = !pq.ok;
        if (pq.ok) {
          const p = pq.prices;
          const inc = pq.income;
          const sub = pq.annualizedSubtotals;
          const royalNames = pq.royalSitesToReturn.length ? pq.royalSitesToReturn.map((r) => r.name).join('、') : '无';
          const cedeText = pq.canAfford
            ? `可足额赔财 ${pq.totalIndemnity}（现存 ${pq.currentWealth} 财）`
            : (pq.vassalsToCede.length
              ? `财不足，将交出全部 ${pq.vassalsToCede.length} 处附庸（${pq.vassalsToCede.map((v) => `${v.name}→${v.willBecomeIndependent ? '独立' : '归还原主'}`).join('、')}），保留主邑`
              : '⚠ 财不足且无附庸可割：确认后将交出主邑并进入游戏结束！');
          $('zhou-royal-peace-summary').textContent =
            `统计 ${pq.countableDays} 日${pq.isLegacyPartial ? '（旧档可核实流水）' : ''} · 年化×${pq.annualizeMult} | `
            + `财${inc.wealth}×${p.wealth}=${sub.wealth} · 粮${inc.grain}×${p.grain}=${sub.grain} · 盐${inc.salt}×${p.salt}=${sub.salt} · 木石${inc.wood}×${p.wood}=${sub.wood} | `
            + `总赔额 ${pq.totalIndemnity} 财 | 须归还王畿：${royalNames} | 结算：${cedeText}`;
        }
      }
    }

    function renderStatePolicies() {
      renderZhouPolicies();
      const stateCheck = sim.canFoundState();
      const found = $('act-found-state');
      found.disabled = !stateCheck.ok;
      found.classList.toggle('buff-active', stateCheck.ok);
      const heg = sim.getHegemonStatus ? sim.getHegemonStatus() : null;
      const hegBadge = heg?.polityKey === 'player' ? ' 🏆 T7春秋霸主' : '';
      $('state-policy-badge').textContent = (sim.getPlayerStateName() || (stateCheck.ok ? '可建号' : '未建号')) + hegBadge;
      const hegHint = heg ? ` · 当世霸主：${heg.name}` : '';
      $('state-policy-desc').textContent = sim.playerState.founded
        ? `第 ${sim.playerState.foundedYear} 年建号 · 直属 ${sim.getDirectHoldings().length}/${sim.getMaxDirectHoldingsCap()} · 附庸 ${sim.getVassalSlotsUsed()}/${sim.getMaxVassalsCap()}${hegHint}`
        : `${stateCheck.ok ? `立都于${stateCheck.capital.name} · 耗 300 财、150 粮` : stateCheck.msg}${hegHint}`;
      $('act-money-recruit').disabled = sim.phase !== 'playing';
      const mrBadge = $('money-recruit-policy-badge');
      const mrDesc = $('money-recruit-policy-desc');
      if (mrBadge || mrDesc) {
        const cfg = sim.moneyRecruitConfig || { enabled: false, wealthReserve: 600 };
        const ov = typeof sim.getMoneyRecruitOverview === 'function'
          ? sim.getMoneyRecruitOverview(null, { withFullDist: false })
          : { readyCount: 0, actionableCount: 0, cooldownCount: 0, outOfRangeCount: 0, room: 0, mainRange: 16, sources: [] };
        if (mrBadge) {
          if (sim.phase !== 'playing') {
            mrBadge.textContent = '未立社';
          } else if (cfg.enabled) {
            mrBadge.textContent = ov.readyCount > 0 ? `自动开 · 可招${ov.readyCount}` : '自动开';
          } else if (ov.room <= 0) {
            mrBadge.textContent = '主邑满户';
          } else if (ov.readyCount > 0) {
            mrBadge.textContent = `可招 ${ov.readyCount} 邑`;
          } else if (ov.cooldownCount > 0) {
            mrBadge.textContent = `本季已招 ${ov.cooldownCount}`;
          } else {
            mrBadge.textContent = '暂无近邻';
          }
        }
        if (mrDesc) {
          const autoTxt = cfg.enabled ? `自动招户已启（留底${cfg.wealthReserve}财）` : '支持手动连招与自动招户';
          mrDesc.textContent = `主邑辐射 ${ov.mainRange || 16} 格（${ov.sources?.length || 1} 处据点）· ${autoTxt}`;
        }
      }
    }

    function populateMoneyRecruitTargets(preferredId = null, explicitTarget = null) {
      const select = $('money-recruit-target');
      if (!select) return null;
      const ov = typeof sim.getMoneyRecruitOverview === 'function'
        ? sim.getMoneyRecruitOverview(explicitTarget, { withFullDist: true })
        : { candidates: [] };
      select.innerHTML = '';

      const groups = [
        { key: 'ready', label: '可立即招户', prefix: '✅' },
        { key: 'cooldown', label: '本季已招（下季复可用）', prefix: '⏳' },
        { key: 'out_of_range', label: '超出辐射范围', prefix: '🚫' },
        { key: 'other', label: '稳度或户数不符', prefix: '⏸' },
      ];
      const byBucket = { ready: [], cooldown: [], out_of_range: [], other: [] };
      for (const item of ov.candidates) {
        (byBucket[item.bucket] || byBucket.other).push(item);
      }

      const validIds = new Set();
      for (const grp of groups) {
        const list = byBucket[grp.key];
        if (!list.length) continue;
        const groupEl = document.createElement('optgroup');
        groupEl.label = `${grp.label}（${list.length} 邑）`;
        for (const { settlement: target, preview } of list) {
          const opt = document.createElement('option');
          opt.value = target.id;
          const distStr = Number.isFinite(preview.dist) ? `${preview.dist}格` : '远隔';
          const statusTail = grp.key === 'ready'
            ? `${target.households}户`
            : (grp.key === 'cooldown'
              ? '本季已招'
              : (grp.key === 'out_of_range'
                ? `超${preview.reachLimit || ov.maxRange}格限`
                : (preview.stability >= 60 ? '稳≥60' : '≤5户')));
          opt.textContent = `${grp.prefix} ${target.name} · 稳${preview.stability} · ${distStr} · ${statusTail}`;
          groupEl.appendChild(opt);
          validIds.add(target.id);
        }
        select.appendChild(groupEl);
      }

      const nextId = (preferredId && validIds.has(preferredId))
        ? preferredId
        : (byBucket.ready[0]?.id || ov.candidates[0]?.id || '');
      select.value = nextId;
      return ov;
    }

    function showMoneyRecruit(s = null) {
      const select = $('money-recruit-target');
      const ov = populateMoneyRecruitTargets(s?.id || null, s);
      const fb = $('money-recruit-feedback');
      if (fb) {
        fb.hidden = true;
        fb.textContent = '';
      }
      sim.setSpeed(0);
      $('money-recruit-modal').hidden = false;
      renderMoneyRecruit(ov);
      select.focus?.();
    }

    function renderMoneyRecruit(precomputedOv = null) {
      const modal = $('money-recruit-modal');
      if (modal.hidden) return;
      const select = $('money-recruit-target');
      const target = sim.settlementById.get(select.value);
      const ov = precomputedOv || (typeof sim.getMoneyRecruitOverview === 'function'
        ? sim.getMoneyRecruitOverview(target || null, { withFullDist: true })
        : null);

      const reachBadge = $('money-recruit-reach-badge');
      if (reachBadge && ov) {
        const subCnt = Math.max(0, (ov.sources?.length || 1) - 1);
        reachBadge.textContent = subCnt > 0
          ? `主邑 ${ov.mainRange} 格 + ${subCnt} 属邑`
          : `主邑半径 ${ov.mainRange || 16} 格`;
      }
      const summaryEl = $('money-recruit-summary');
      if (summaryEl && ov) {
        const roomHtml = ov.room <= 0 ? '<b class="is-warn">0（已满）</b>' : `<b>${ov.room} 户</b>`;
        summaryEl.innerHTML =
          `<span>可招 <b>${ov.readyCount}</b> 邑</span>` +
          `<span>已招 <b>${ov.cooldownCount}</b> 邑</span>` +
          `<span>超距 <b>${ov.outOfRangeCount}</b> 邑</span>` +
          `<span>主邑余位 ${roomHtml}</span>` +
          `<span>公仓 <b>${ov.wealth}</b> 财</span>`;
      }

      const hint = $('money-recruit-note');
      if (target) {
        const probe = sim.previewMoneyRecruit(target, 150, ov?.reachInfo ? { reachInfo: ov.reachInfo } : { withExactDist: true });
        const distInfo = probe.reachSource && Number.isFinite(probe.dist)
          ? `距【${probe.reachSource.name}】(T${probe.reachSource.tier}) ${probe.dist}/${probe.reachSource.range} 格`
          : '超出辐射范围';
        hint.textContent = `${target.name} · 稳定 ${probe.stability}/100 · 现有 ${target.households} 户 · ${distInfo}`;
      } else {
        hint.textContent = '目前未发现稳定度低于 60 的已探明聚落（可从列表择一开启下方「自动重金招户」待命）。';
      }

      for (const amount of [150, 400, 900]) {
        const preview = sim.previewMoneyRecruit(target, amount, ov?.reachInfo ? { reachInfo: ov.reachInfo } : { withExactDist: true });
        const btn = $('money-recruit-spend-' + amount);
        btn.disabled = !preview.ok;
        $('money-recruit-preview-' + amount).textContent = preview.ok
          ? `成功 ${Math.round(preview.prob * 100)}% · 成功可招 ${preview.min}–${preview.max} 户 · ${preview.relationPenalty > 0 ? `好感 -${preview.relationPenalty}` : '城镇不损好感'}`
          : preview.msg;
      }

      const cfg = sim.moneyRecruitConfig || { enabled: false, tier: 400, wealthReserve: 600, diploPolicy: 'skip_friendly', maxPerSeason: 3 };
      const stats = sim.moneyRecruitAutoStats || {};
      const toggleBtn = $('btn-auto-money-recruit-toggle');
      if (toggleBtn) {
        toggleBtn.textContent = cfg.enabled ? '已开启' : '已关闭';
        toggleBtn.classList?.toggle('is-on', Boolean(cfg.enabled));
        toggleBtn.setAttribute('aria-pressed', cfg.enabled ? 'true' : 'false');
      }
      if ($('auto-mr-tier')) $('auto-mr-tier').value = String(cfg.tier);
      if ($('auto-mr-reserve')) $('auto-mr-reserve').value = String(cfg.wealthReserve);
      if ($('auto-mr-diplo')) $('auto-mr-diplo').value = String(cfg.diploPolicy);
      if ($('auto-mr-cap')) $('auto-mr-cap').value = String(cfg.maxPerSeason);

      const statusEl = $('auto-mr-status');
      if (statusEl) {
        const capLabel = cfg.maxPerSeason > 0 ? `${stats.seasonAttempts || 0}/${cfg.maxPerSeason} 邑` : `${stats.seasonAttempts || 0} 邑(不限)`;
        if (!cfg.enabled) {
          statusEl.className = 'trade-status-line stopped';
          statusEl.textContent = `已关闭（档位 ${cfg.tier} 财 · 留底 ${cfg.wealthReserve} 财 · 累计招入 ${stats.totalMoved || 0} 户）`;
        } else if (stats.standbyReason) {
          statusEl.className = 'trade-status-line standby';
          statusEl.textContent = `待命：${stats.standbyReason} ｜ 本季 ${capLabel}·+${stats.seasonMoved || 0}户 ｜ 累计+${stats.totalMoved || 0}户`;
        } else {
          statusEl.className = 'trade-status-line';
          statusEl.textContent = `巡检中（单次 ${cfg.tier} 财 · 留底 ${cfg.wealthReserve} 财）｜ 本季 ${capLabel}·+${stats.seasonMoved || 0}户 ｜ 累计+${stats.totalMoved || 0}户`;
        }
      }
    }

    function renderPolicyTab(onlySubtab = null) {
      const psPol = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      const tierLabelPol = psPol ? ({ 1: 'T1 野鄙小聚', 2: 'T2 筑栅鄙村', 3: 'T3 垒壁大鄙', 4: 'T4 邑', 5: 'T5 大城', 6: 'T6 诸侯国都' }[psPol.tier] || `T${psPol.tier} 宗聚`) : '未立社';
      if ($('policy-sticky-title')) $('policy-sticky-title').textContent = psPol ? sim.getPlayerSettlementLabel(psPol) : '主邑礼政';
      if ($('policy-sticky-tier')) $('policy-sticky-tier').textContent = tierLabelPol;
      if ($('sticky-pol-stab')) $('sticky-pol-stab').textContent = String(Math.round(sim.stability));
      if ($('sticky-pol-pres')) $('sticky-pol-pres').textContent = String(Math.round(sim.prestige));
      const levyNowPol = actorsMgr.getDeployedMenForSettlement('player_main');
      const levyCapPol = psPol ? sim.getSettlementMaxArmyCap(psPol) : (sim.getMainLevyCap ? sim.getMainLevyCap() : 0);
      if ($('sticky-pol-levy')) $('sticky-pol-levy').textContent = `${levyNowPol}/${levyCapPol}`;

      const doDecrees = !onlySubtab || onlySubtab === 'decrees';
      const doDraft = !onlySubtab || onlySubtab === 'draft';
      const doStatus = !onlySubtab || onlySubtab === 'status';

      if (doStatus) {
        renderStatePolicies();
        const saltBtn = $('btn-brew-salt');
        if (saltBtn) saltBtn.hidden = true;
        const serfBtn = $('btn-free-serfs');
        if (serfBtn) {
          serfBtn.hidden = !sim.hasTech('tech_pol_3');
          if (sim.hasTech('tech_pol_3')) serfBtn.disabled = sim.households.serf < 2;
        }
      }

      if (doDraft) {
        renderVassalBatch();
        const isT4Pol = Boolean(psPol && (psPol.tier || 1) >= 4);
        const patMenPol = isT4Pol ? Math.max(0, Math.round(Number(sim.labor?.patrol) || 0)) : 0;
        const patCapPol = isT4Pol && typeof sim.getPatrolGuardCap === 'function' ? sim.getPatrolGuardCap(psPol) : 0;
        const patRadPol = isT4Pol && typeof sim.getPatrolRadiusForSettlement === 'function' ? sim.getPatrolRadiusForSettlement(psPol) : 14;
        if ($('policy-patrol-badge')) $('policy-patrol-badge').textContent = isT4Pol ? `${patMenPol}/${patCapPol} 人` : '需 T4';
        if ($('policy-patrol-status')) {
          $('policy-patrol-status').textContent = isT4Pol
            ? `当前常驻巡卫 ${patMenPol}/${patCapPol} 人（巡防${patRadPol}格 · ${sim.patrolGuardState?.mode === 'campaign' ? '出征中(主城变50空城)' : (sim.patrolGuardState?.inSiegeZone ? '在防协守(50+' + patMenPol + ')' : '外巡远郊(城内50)')}），点此直达「治邑 · 人力」增减编制。`
            : 'T4「邑」开启常驻脱产巡卫，解锁后可于「治邑 · 人力」调编。';
        }
      }
      const pArmy = (doDraft) ? actorsMgr.getMainSettlementArmy() : null;

      if (doDraft) {
        const reqPreview = customDraftUserEdited && customDraftCount != null ? customDraftCount : null;
        const dr = actorsMgr.getMainDraftStatus(reqPreview, customArcherCount);
        $('act-raise-army').disabled = sim.phase !== 'playing' || !dr.ok;
        $('act-raise-army').title = dr.hoverText || dr.label;
        $('act-raise-title').textContent = dr.title;
        $('act-raise-badge').textContent = dr.mode === 'full' ? '已满编' : (dr.ok ? (dr.curMen > 0 ? '续招' : '征发') : (dr.reasonCode === 'archer_res' ? '资财不足' : '粮不足'));
        $('act-raise-desc').innerHTML = dr.descHtml || dr.label;
        syncDraftSizeUI(dr);
        const disbandLevyBtn = $('act-disband-levy');
        if (disbandLevyBtn) {
          const curLevyMen = actorsMgr.getDeployedMenForSettlement('player_main');
          const hasMainLevy = curLevyMen > 0 && Boolean(actorsMgr.getMainSettlementArmy());
          disbandLevyBtn.hidden = curLevyMen <= 0;
          disbandLevyBtn.disabled = sim.phase !== 'playing' || !hasMainLevy;
        }

        // V0.1.2 游骑（T5 · ≤10%）与战车（T6+车战科技 · ≤5% · 整乘 · 校车马）征召面板
        if ($('special-branch-draft-box') && psPol) {
          const availHorses = sim.getAvailableHorses(psPol.id);
          if ($('special-horse-badge')) $('special-horse-badge').textContent = `车马 ${availHorses} 匹`;
          const cavInput = $('draft-cavalry-input');
          const reqCav = Math.max(1, Math.round(Number(cavInput?.value) || 5));
          const cavQ = actorsMgr.getCavalryRecruitment(psPol.id, reqCav);
          const cavBtn = $('btn-recruit-cavalry');
          if (cavBtn) cavBtn.disabled = sim.phase !== 'playing' || !cavQ.ok;
          if ($('draft-cavalry-hint')) {
            $('draft-cavalry-hint').textContent = cavQ.ok
              ? `可征名额 ${cavQ.maxRecruitable} 人（在编 ${cavQ.cavalryMen}/${cavQ.totalMen} · 上限 10%）· 本次占 ${cavQ.count} 兵员，耗 ${cavQ.grainCost} 粮 / ${cavQ.wealthCost} 财（季耗 ${cavQ.seasonGrainUpkeep} 粮）。`
              : `${cavQ.msg}（可征名额 ${cavQ.maxRecruitable ?? 0} 人）`;
          }
          const chInput = $('draft-chariot-input');
          const reqCh = Math.max(1, Math.round(Number(chInput?.value) || 1));
          const chQ = actorsMgr.getChariotRecruitment(psPol.id, reqCh);
          const chBtn = $('btn-recruit-chariot');
          if (chBtn) chBtn.disabled = sim.phase !== 'playing' || !chQ.ok;
          if ($('draft-chariot-hint')) {
            $('draft-chariot-hint').textContent = chQ.ok
              ? `可征 ${chQ.maxChariotsRecruitable} 乘（在编 ${chQ.chariotCount} 乘 / ${chQ.chariotMen} 人 · 上限 5%）· 本次 ${chQ.chariots} 乘占 ${chQ.men} 兵员、${chQ.needHorses} 匹战马、${chQ.grainCost} 粮（季耗 ${chQ.seasonGrainUpkeep} 粮）。`
              : `${chQ.msg}（可征 ${chQ.maxChariotsRecruitable ?? 0} 乘 · 车马 ${chQ.availHorses ?? availHorses} 匹）`;
          }
        }

        const amb = sim.getAmbushStatus(pArmy);
        $('act-ambush').disabled = sim.phase !== 'playing' || !amb.ok;
        $('act-ambush').title = amb.hoverText || amb.label;
        $('act-ambush').classList.toggle('buff-active', Boolean(amb.active));
        $('act-ambush-title').textContent = amb.title;
        $('act-ambush-badge').textContent = amb.active ? '生效中' : (amb.ok ? '可设伏' : '不可');
        $('act-ambush-desc').innerHTML = amb.descHtml || amb.label;
      }

      if (doDecrees) {
        const rel = sim.getReliefStatus();
        $('act-relief').disabled = sim.phase !== 'playing' || !rel.ok;
        $('act-relief').title = rel.hoverText || rel.label;
        $('act-relief-badge').textContent = rel.ok ? '可用' : '受限';
        $('act-relief-desc').innerHTML = rel.descHtml || `${rel.label} · ${rel.hint}`;

        const sac = sim.getSacrificeStatus();
        $('act-sacrifice').disabled = sim.phase !== 'playing' || !sac.ok;
        $('act-sacrifice').title = sac.hoverText || sac.label;
        $('act-sacrifice-badge').textContent = sac.ok ? '可祭' : '非时';
        $('act-sacrifice-desc').innerHTML = sac.descHtml || `${sac.label} · ${sac.hint}`;

        const eqInfo = typeof sim.computeStabilityEquilibrium === 'function' ? sim.computeStabilityEquilibrium() : { equilibrium: 65 };
        if ($('stab-eq-badge')) $('stab-eq-badge').textContent = `均衡 ${eqInfo.equilibrium} / 现${Math.round(sim.stability)}`;
        if ($('pres-floor-badge')) {
          const fl = typeof sim.getPrestigeFloor === 'function' ? sim.getPrestigeFloor() : 30;
          const aura = typeof sim.getPrestigeAuraBonus === 'function' ? sim.getPrestigeAuraBonus() : 0;
          $('pres-floor-badge').textContent = `底盘 ${fl}${aura > 0 ? ` · 士气+${aura}` : ''}`;
        }
        if (typeof sim.getCorveeStatus === 'function' && $('act-corvee')) {
          const cv = sim.getCorveeStatus();
          $('act-corvee').disabled = sim.phase !== 'playing' || !cv.ok;
          $('act-corvee').classList?.toggle('buff-active', (sim.corveeActiveSeasons || 0) > 0);
          $('act-corvee-badge').textContent = (sim.corveeActiveSeasons || 0) > 0 ? '生效中' : cv.label;
          $('act-corvee-desc').textContent = cv.desc;
        }
        if (typeof sim.getTotalWarStatus === 'function' && $('act-total-war')) {
          const tw = sim.getTotalWarStatus();
          $('act-total-war').disabled = sim.phase !== 'playing' || !tw.ok;
          $('act-total-war').classList?.toggle('buff-active', (sim.totalWarSeasonsLeft || 0) > 0);
          $('act-total-war-badge').textContent = (sim.totalWarSeasonsLeft || 0) > 0 ? `0.68×(${sim.totalWarSeasonsLeft}季)` : tw.label;
          $('act-total-war-desc').textContent = tw.desc;
        }
        if (typeof sim.getReformStatus === 'function' && $('act-reform')) {
          const rf = sim.getReformStatus();
          $('act-reform').disabled = sim.phase !== 'playing' || !rf.ok;
          $('act-reform-badge').textContent = rf.label;
          $('act-reform-desc').textContent = rf.desc;
        }
        if ($('talent-role-select') && $('talent-role-select').value !== (sim.talentSearchTarget || 'steward')) {
          $('talent-role-select').value = sim.talentSearchTarget || 'steward';
        }
        if (typeof sim.getTalentDecreeStatus === 'function' && $('act-talent-decree')) {
          const td = sim.getTalentDecreeStatus();
          $('act-talent-decree').disabled = sim.phase !== 'playing' || !td.ok;
          $('act-talent-badge').textContent = td.label;
          $('act-talent-desc').textContent = td.desc;
        }
        if (typeof sim.getRallyCrusadeStatus === 'function' && $('act-rally-crusade')) {
          const rc = sim.getRallyCrusadeStatus();
          $('act-rally-crusade').disabled = sim.phase !== 'playing' || !rc.ok;
          $('act-rally-crusade').classList?.toggle('buff-active', (sim.rallyCrusadeActiveSeasons || 0) > 0);
          $('act-rally-badge').textContent = (sim.rallyCrusadeActiveSeasons || 0) > 0 ? '士气120' : rc.label;
          $('act-rally-desc').textContent = rc.desc;
        }

        const tScout = actorsMgr.actors.find((a) => a.id === 'ai_jieyi_town_scout');
        const tScoutProv = tScout ? sim.provById.get(tScout.provId) : null;
        const jTownOv = sim.settlementById?.get('cap_jieyi');
        const wTownOv = sim.settlementById?.get('town_wei');
        const isWeiOwnedJieyi = jTownOv?.owner === 'state_wei';
        const jStance = sim.getFactionStance(isWeiOwnedJieyi ? 'state_wei' : 'jieyi', isWeiOwnedJieyi ? wTownOv : jTownOv);
        const qStance = sim.getFactionStance('quwo');
        const hostileNames = sim.settlements
          .filter((s) => !s.is_reserved_slot && sim.isSettlementHostile(s))
          .map((s) => s.name);
        const pendingWarInvites = sim.getPendingPlayerWarInvitations ? sim.getPendingPlayerWarInvitations() : [];
        const inviteRowHtml = pendingWarInvites.length > 0
          ? `<div style="display:flex;flex-direction:column;gap:4px;"><span>待决参战邀约（${pendingWarInvites.length}）</span>${pendingWarInvites.map((inv) => {
            const rem = Math.max(0, (inv.deadlineDay || sim.totalDays) - (sim.totalDays || 1));
            return `<button class="npc-btn gold" type="button" data-open-war-invite="${inv.id}" style="width:100%;text-align:left;">📜 ${inv.inviterName}：${inv.title}（余 ${rem} 日）</button>`;
          }).join('')}</div>`
          : '';
        $('diplomacy-overview').innerHTML = `
          ${inviteRowHtml}
          <div><span>${isWeiOwnedJieyi ? `古魏（T${wTownOv?.tier || 5} 魏邑 · T${jTownOv?.tier || 4} 解邑盐邑）` : '解邑城（T5 大城 · 蓝）'}</span><b style="color:${jStance.color}">${jStance.label}</b></div>
          <div><span>曲沃邑（T5 大城 · 青紫）</span><b style="color:${qStance.color}">${qStance.label}</b></div>
          <div><span>河东诸村与敌对名单</span><b style="color:${hostileNames.length > 0 ? '#ff6b57' : '#e6c366'}">${hostileNames.length > 0 ? `敌对(${hostileNames.length})：${hostileNames.slice(0, 4).join('、')}` : '诸村安靖（直辖连坐 · 虚封无波）'}</b></div>
          <div><span>北境戎狄与中条山匪</span><b style="color:#ff5d4a">赤红敌对（散户可互市 / 部落可雇）</b></div>
          <div><span>解邑官道斥候</span><b>${tScout && sim.isVisible(tScout.provId) && tScoutProv ? `${tScoutProv.name} (${tScoutProv.is_official_road ? '官道+50%速' : '巡路'})` : '视野之外巡哨中'}</b></div>
        `;
        $('diplomacy-overview').querySelectorAll('[data-open-war-invite]').forEach((btn) => {
          btn.addEventListener('click', () => {
            audio.unlock();
            eventEngine.openPlayerWarInvitation(btn.dataset.openWarInvite, { replaceCurrent: false });
            refreshAll();
          });
        });
      }
    }

    function updateTechDetailBar(tid) {
      const node = tid ? sim.getTechNode(tid) : null;
      const titleEl = $('tech-detail-title');
      const descEl = $('tech-detail-desc');
      if (!titleEl || !descEl) return;
      if (!node) {
        titleEl.textContent = '点选任意可研科技切换主研方向';
        descEl.textContent = '营造技术可解锁堤防和城墙，施工仍需分别动工；亦可在「方舆 · 商学」游学或偷师。';
        return;
      }
      const unlocked = sim.hasTech(node.key_id);
      const active = sim.tech.activeTechId === node.key_id;
      const effCost = sim.getEffectiveTechCost(node.key_id);
      const prog = Math.floor(sim.tech.progress[node.key_id] || 0);
      const effDesc = node['核心玩法解锁效果_v5'] || node['核心玩法解锁效果'] || '';
      const preNode = node.前置节点 ? sim.getTechNode(node.前置节点) : null;
      const preStr = preNode ? `前置：${preNode['科技节点名称']} · ` : '';
      titleEl.textContent = `${node['科技节点名称']}（${node.科技分支} · ${node.阶层}）`;
      descEl.textContent = unlocked
        ? `已解锁 · ${effDesc}`
        : `${active ? '主研中' : '可研习'} ${prog}/${effCost} · ${preStr}无惩罚前${node['无惩罚年份']}年 · ${effDesc}`;
    }

    function renderTechTab(onlySubtab = null) {
      const rows = sim.getTechRows();
      const doneCount = rows.filter((r) => sim.hasTech(r.key_id)).length;
      const qOut = sim.getSeasonalTechOutput();
      const poolPts = Math.floor(sim.tech.pool || 0);
      if ($('sticky-tech-out')) $('sticky-tech-out').textContent = `+${qOut} 点`;
      if ($('sticky-tech-done')) $('sticky-tech-done').textContent = `${doneCount}/${rows.length}`;
      if ($('sticky-tech-pool')) $('sticky-tech-pool').textContent = `${poolPts} 点`;

      const doTree = !onlySubtab || onlySubtab === 'tree';
      const doClan = !onlySubtab || onlySubtab === 'clan';

      if (doClan) {
        const lord = sim.lord;
        const heir = sim.heir;
        $('lord-summary-card').innerHTML = `
          <div><span>当代家主(第${sim.generation}代)</span><b>${lord.name} · ${lord.age}岁</b></div>
          <div><span>嗣子(${sim.regency.active ? '摄政中' : '在学'})</span><b>${heir.name} · ${heir.age}岁</b></div>
          <div><span>威仪 / 纵横</span><b>${lord.dignity} / ${lord.diplomacy}</b></div>
          <div><span>理政 / 军略</span><b>${lord.admin} / ${lord.military}</b></div>
        `;
        const leadersList = typeof actorsMgr.getAvailableLeaders === 'function' ? actorsMgr.getAvailableLeaders() : [];
        if ($('clan-officers-count')) $('clan-officers-count').textContent = `${leadersList.length} 位`;
        if ($('clan-officers-list')) {
          $('clan-officers-list').innerHTML = leadersList.length > 0
            ? leadersList.map((l) => `<div><span>${l.icon || '⚔'} ${l.name}</span><b>+${l.moraleBonus} 士气 · ${l.assignedCorpsName || '空闲待命'}</b></div>`).join('')
            : '<div><span>宗室将领</span><b>暂无在册将领，可赴礼政发求贤令延揽</b></div>';
        }
      }

      if (doTree) {
        const boostTags = [sim.tech.hasArtisan ? '工师+35%' : null, sim.tech.controlsMine ? '控矿+25%' : null].filter(Boolean).join(' · ');
        $('tech-output-banner').textContent = `每季产出：+${qOut} 点${boostTags ? `（${boostTags}）` : ''} · 主研：${sim.tech.activeTechId ? (sim.getTechNode(sim.tech.activeTechId)?.['科技节点名称'] || '已定') : '待选'}`;

        const grid = $('tech-tree-grid');
        const techSig = rows.map((node) => {
          const tid = node.key_id;
          return `${tid}:${sim.hasTech(tid) ? 1 : 0}:${sim.canResearchTech(tid) ? 1 : 0}:${sim.tech.activeTechId === tid ? 1 : 0}:${Math.floor(sim.tech.progress[tid] || 0)}:${sim.getEffectiveTechCost(tid)}`;
        }).join('|');
        if (grid && grid.dataset.renderSig !== techSig) {
          grid.dataset.renderSig = techSig;
          const branches = [...new Set(rows.map((row) => row.科技分支))];
          grid.innerHTML = branches.map((br) => {
            const list = rows.filter((r) => r.科技分支 === br);
            const nodesHtml = list.map((node) => {
              const tid = node.key_id;
              const unlocked = sim.hasTech(tid);
              const avail = sim.canResearchTech(tid);
              const active = sim.tech.activeTechId === tid;
              const effCost = sim.getEffectiveTechCost(tid);
              const prog = Math.floor(sim.tech.progress[tid] || 0);
              const pct = unlocked ? 100 : Math.min(100, Math.round((prog / Math.max(1, effCost)) * 100));
              const cls = unlocked ? 'unlocked' : (active ? 'active available' : (avail ? 'available' : 'locked'));
              const preNode = node.前置节点 ? sim.getTechNode(node.前置节点) : null;
              const statusTag = unlocked ? '已解锁' : (active ? `主研 ${prog}/${effCost}` : (avail ? `可研 ${prog}/${effCost}` : (preNode ? `需${preNode['科技节点名称'].slice(0, 4)}` : `前${node['无惩罚年份']}年`)));
              return `
                <button class="tech-node ${cls}" type="button" data-tech-id="${tid}" title="${node['科技节点名称']}：${node['核心玩法解锁效果_v5'] || node['核心玩法解锁效果']}" ${avail || active ? '' : 'aria-disabled="true"'}>
                  <span class="tech-node-top"><b>${node['科技节点名称']}</b><span>${statusTag}</span></span>
                  <span class="tech-node-bar"><span class="tech-node-fill" style="width:${pct}%"></span></span>
                </button>
              `;
            }).join('');
            return `<div class="tech-branch"><div class="tech-branch-title">${br}</div><div class="tech-nodes-col">${nodesHtml}</div></div>`;
          }).join('');

          grid.querySelectorAll('.tech-node[data-tech-id]').forEach((btn) => {
            btn.addEventListener('mouseenter', () => updateTechDetailBar(btn.dataset.techId));
            btn.addEventListener('focus', () => updateTechDetailBar(btn.dataset.techId));
            btn.addEventListener('click', () => {
              audio.unlock();
              selectedTechDetailId = btn.dataset.techId;
              const r = sim.setActiveTech(btn.dataset.techId);
              if (r.ok) {
                audio.play('click');
                refreshAll();
              } else {
                updateTechDetailBar(btn.dataset.techId);
              }
            });
          });
        }
        updateTechDetailBar(selectedTechDetailId || sim.tech.activeTechId || rows[0]?.key_id);
      }
    }


    const bountyKeys = ['grain', 'salt', 'wealth'];
    const aidKeys = ['grain', 'salt', 'wood', 'wealth'];
    let campaignDraftTarget = null;
    let responderSignature = '';
    let campaignQuote = null;
    let campaignQuoteKey = '';
    const withheldLeaders = new Set();
    const withheldBatch = new Set();
    let batchCount = null;
    let batchArchers = 0;

    function batchEligibleIds() {
      return actorsMgr.getCampaignResponders().filter(({ leader, quote }) => quote.ok && !withheldBatch.has(leader.id))
        .map(({ leader }) => leader.id);
    }

    function renderVassalBatch() {
      if (!$('vassal-batch-wrap').open) return;
      const ids = batchEligibleIds();
      const capacity = actorsMgr.quoteVassalBatch(ids);
      const men = Math.min(capacity.max, Math.max(1, batchCount ?? capacity.max));
      const limit = actorsMgr.quoteVassalBatch(ids, men).maxArchers;
      batchArchers = Math.min(batchArchers, limit);
      const quote = actorsMgr.quoteVassalBatch(ids, men, batchArchers);
      const list = $('vassal-batch-list');
      list.textContent = '';
      for (const { settlement, quote: levy } of quote.rows) {
        const assigned = quote.orders?.find((order) => order.settlement.id === settlement.id);
        const row = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.batchSettlement = settlement.id;
        input.disabled = !levy.ok;
        input.checked = levy.ok && ids.includes(settlement.id);
        const text = document.createElement('span');
        text.textContent = `${settlement.name} · ${levy.ok
          ? `可征 ${levy.actualGain} 人${assigned?.count ? `，分配 ${assigned.count} 人（弓 ${assigned.archerCount}）` : ''}`
          : levy.msg}`;
        row.append(input, text);
        list.appendChild(row);
      }
      for (const [id, max, value] of [['count', capacity.max, men], ['archers', limit, batchArchers]]) {
        for (const suffix of ['', '-range']) {
          const input = $('vassal-batch-' + id + suffix);
          input.max = String(max);
          input.disabled = max === 0;
          if (input !== document.activeElement) input.value = String(value);
        }
      }
      $('vassal-batch-submit').disabled = !quote.ok;
      $('vassal-batch-preview').textContent = quote.ok
        ? `前排 ${men - batchArchers} 人、弓手 ${batchArchers} 人 · 弓手用 ${quote.woodCost} 木石、${quote.wealthCost} 财`
        : quote.msg;
    }

    function readResourceAmounts(prefix, keys) {
      return Object.fromEntries(keys.map((key) => {
        const input = $(prefix + '-' + key);
        if (!input) return [key, 0];
        return [key, input.validity?.badInput ? NaN : Number(input.value || 0)];
      }));
    }

    function renderCampaignStatus() {
      const c = actorsMgr.campaign;
      const labels = { rally: '集结中', march: '进军中', siege: '围攻中', disposition: '待处置', awaitingOrder: '战后待命', returning: '返乡中' };
      for (const id of ['govern-campaign-status', 'vassals-campaign-status']) {
        const panel = $(id);
        panel.hidden = !c;
        if (!c) continue;
        const text = panel.querySelector('[data-campaign-status]');
        const button = panel.querySelector('[data-campaign-cancel]');
        const next = panel.querySelector('[data-campaign-continue]');
        if (text) {
          const deployed = c.members.filter((m) => actorsMgr.actors.some((a) => a.id === m.actorId && a.faction === 'player'));
          const names = deployed.map((m) => m.name).join('、');
          const escrow = c.bountyStatus === 'held'
            ? ' · 预扣 ' + c.bounty.grain + ' 粮 / ' + c.bounty.salt + ' 盐 / ' + c.bounty.wealth + ' 财' : '';
          const target = sim.settlementById.get(c.targetId);
          const rally = sim.provById.get(c.rallyId);
          let muster = '';
          if (c.phase === 'rally' && target) {
            const allies = new Set(actorsMgr._alliedAttackUnits(c.targetId));
            const ready = actorsMgr.actors.filter((army) => army.provId === c.rallyId && !actorsMgr.isActorInCombat(army.id) &&
              (army.campaignId === c.id || allies.has(army)));
            muster = ' · ' + (rally?.name || '集结地') + ' · 已到 ' + actorsMgr._assembledMen(ready) +
              ' 人 / 守军 ' + actorsMgr._getSiegeGarrisonSpec(target).expectedHp + ' 人';
          }
          const grain = c.grainRations == null ? '' : ` · 随军粮 ${c.grainRations / 10}`;
          text.textContent = '【' + c.targetName + '】' + labels[c.phase] + muster + (names ? ' · ' + names : '') + escrow + grain;
        }
        if (button) {
          button.hidden = c.phase === 'disposition' || c.phase === 'returning';
          button.textContent = c.phase === 'awaitingOrder' ? '班师返乡' : '撤回征讨令';
        }
        if (next) next.hidden = c.phase !== 'awaitingOrder';
      }
    }

    function renderCampaignForm(target) {
      const wrap = $('campaign-order-wrap');
      const continuing = actorsMgr.campaign?.phase === 'awaitingOrder';
      const title = continuing ? '联军续征' : '会盟征讨';
      const selectionChanged = campaignDraftTarget?.entityUid !== target?.entityUid || $('campaign-order-title').textContent !== title;
      campaignDraftTarget = target;
      $('campaign-order-title').textContent = title;
      $('campaign-responders').hidden = continuing;
      wrap.hidden = !actorsMgr.isCampaignTarget(target) || (Boolean(actorsMgr.campaign) && !continuing);
      if (selectionChanged) {
        wrap.open = false;
        withheldLeaders.clear();
        responderSignature = '';
        campaignQuoteKey = '';
        for (const key of bountyKeys) $('campaign-bounty-' + key).value = '';
      }
      if (wrap.hidden || !wrap.open) return;

      const groups = continuing ? [] : actorsMgr.getCampaignResponders();
      const signature = JSON.stringify(groups.map(({ leader, quote, children }) => [
        leader.id, quote.ok, quote.actualGain, quote.msg,
        children.map(({ settlement, quote }) => [settlement.id, quote.ok, quote.actualGain, quote.msg]),
      ]));
      if (signature !== responderSignature) {
        responderSignature = signature;
        campaignQuoteKey = '';
        const list = $('campaign-responder-list');
        list.textContent = '';
        for (const { leader, quote, children } of groups) {
          const label = document.createElement('label');
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.dataset.campaignLeader = leader.id;
          input.disabled = !quote.ok;
          input.checked = quote.ok && !withheldLeaders.has(leader.id);
          const details = document.createElement('span');
          details.textContent = leader.name + ' T' + (leader.tier || 1) + ' · ' + (quote.ok
            ? '可出 ' + quote.actualGain + ' 人' + ((leader.tier || 1) >= (target.tier || 1) ? ' · 可带队' : ' · 随军')
            : quote.msg);
          if (children.length) {
            const childrenLine = document.createElement('small');
            childrenLine.textContent = '辖下 ' + children.map(({ settlement, quote }) =>
              settlement.name + (quote.ok ? ' ' + quote.actualGain + ' 人' : ' 待命')).join('、');
            details.appendChild(childrenLine);
          }
          label.append(input, details);
          list.appendChild(label);
        }
      }

      const selected = groups.filter(({ leader, quote }) => quote.ok && !withheldLeaders.has(leader.id)).map(({ leader }) => leader.id);
      const quoteKey = JSON.stringify([target.entityUid, sim.totalDays, selected, continuing]);
      if (quoteKey !== campaignQuoteKey) {
        campaignQuoteKey = quoteKey;
        campaignQuote = continuing ? actorsMgr.previewCampaignContinuation(target.id) : actorsMgr.previewCampaign(target.id, selected);
      }
      const funds = sim.quotePublicTransfer(readResourceAmounts('campaign-bounty', bountyKeys), bountyKeys);
      const preview = campaignQuote;
      const button = $('btn-campaign-start');
      const hasGrain = Boolean(preview?.ok && funds.ok && sim.resources.grain >= preview.grainCost + funds.transfer.grain);
      button.disabled = !hasGrain;
      button.dataset.sid = target.id;
      button.textContent = continuing ? '确认并发布续征令' : '宣战并发布征讨令';
      const rally = preview?.ok && (continuing ? '原地出发' : '赴【' + (sim.provById.get(preview.rallyId)?.name || '村外集结地') + '】');
      const armyDetails = preview?.units?.map(({ settlement, quote }) => settlement.name + ' ' + quote.actualGain + ' 人').join('、');
      const cost = preview?.ok ? ` · ${continuing ? '加拨' : '预拨'}军粮 ${preview.grainCost}（公仓 ${Math.floor(sim.resources.grain)}）` : '';
      $('campaign-order-preview').textContent = preview?.ok
        ? `${rally} · 约 ${preview.eta} 日 · ${preview.troops} 人${armyDetails ? `（${armyDetails}）` : ''} · 守军约 ${preview.garrison.expectedHp} 人${cost} · ${preview.justification.reasonLabel}`
          + (!funds.ok ? ' ' + funds.msg : hasGrain ? '' : ' · 军粮不足。')
        : preview?.msg || '选择参与征讨的直属属邑。';
    }

    function renderSubjectAid(settlementId, showFieldErrors = false, requireNonZero = false) {
      const action = $('btn-subject-aid');
      if (!action) return null;
      if (action.dataset.sid !== settlementId) {
        action.dataset.sid = settlementId || '';
        for (const key of aidKeys) {
          const inp = $('subject-aid-' + key);
          if (inp) {
            inp.value = '';
            inp.setAttribute?.('aria-invalid', 'false');
            inp.removeAttribute?.('aria-describedby');
          }
        }
      }
      const amounts = readResourceAmounts('subject-aid', aidKeys);
      const quote = sim.quotePublicTransfer(amounts, aidKeys);
      const totalAmt = aidKeys.reduce((sum, key) => sum + (Number.isFinite(amounts[key]) ? amounts[key] : 0), 0);
      let firstBadInput = null;
      for (const key of aidKeys) {
        const inp = $('subject-aid-' + key);
        if (!inp) continue;
        const val = amounts[key];
        const isInvalid = !Number.isSafeInteger(val) || val < 0 || !Number.isFinite(sim.resources[key]) || sim.resources[key] < val;
        if (isInvalid && !firstBadInput) firstBadInput = inp;
        if (showFieldErrors && isInvalid) {
          inp.setAttribute?.('aria-invalid', 'true');
          inp.setAttribute?.('aria-describedby', 'subject-aid-hint');
        } else {
          inp.setAttribute?.('aria-invalid', 'false');
          inp.removeAttribute?.('aria-describedby');
        }
      }
      action.disabled = !settlementId;
      const hintEl = $('subject-aid-hint');
      if (hintEl) {
        const missingAmount = showFieldErrors && requireNonZero && quote.ok && totalAmt <= 0;
        const showErr = showFieldErrors && (!quote.ok || missingAmount);
        hintEl.classList?.toggle('error', showErr);
        hintEl.textContent = !showErr
          ? `主邑公仓：${Math.floor(sim.resources.grain)} 粮 · ${Number(sim.resources.salt || 0).toFixed(1).replace(/\.0$/, '')} 盐 · ${Math.floor(sim.resources.wood)} 木石 · ${Math.floor(sim.resources.wealth)} 财（一次性转入本邑本地仓库）。`
          : (missingAmount ? '请至少填写一项要拨给的物资。' : quote.msg);
      }
      return { quote, amounts, totalAmt, firstBadInput };
    }

    function renderCapitalRelocationOption(buttonId, descId, settlementId, options = {}) {
      const control = $(buttonId);
      if (!control) return false;
      const preview = sim.getCapitalRelocationPreview(settlementId, options);
      control.hidden = !preview.city;
      control.disabled = !preview.ok;
      const details = $(descId);
      if (details) details.textContent = preview.ok
        ? `保留城中原有 ${preview.residentsTotal} 户，迁来 ${preview.core} 户宗亲、${preview.inlaw} 户姻亲；新主邑 ${preview.occupied}/${preview.capacity} 户，旧邑留 ${preview.remaining} 户（宗亲 ${preview.originPop.core} 户）治地。${preview.movementLimited ? '受名额或留守限制，仍有部分姻亲留在旧邑。' : ''}`
        : preview.reason;
      return preview.city;
    }

    function afterCapitalRelocation(result) {
      if (!result?.ok) {
        if (result?.msg) sim.emitToast(result.msg);
        return;
      }
      const home = result.settlement;
      if (!home) return;
      inspectedProvId = home.anchor_id;
      inspectedOutpostId = null;
      renderer.centerOn(home.pos_px[0], home.pos_px[1], 1.12);
    }

    function renderConquestAward(pending) {
      const wrap = $('conquest-subvassal-wrap');
      wrap.hidden = !pending?.campaignId;
      if (wrap.hidden) return;
      const select = $('conquest-subvassal-parent');
      const picked = select.value;
      const options = [...sim.getExternalVassals(), ...sim.getKinBranches()].map((parent) => ({
        parent, ...sim.getVassalAwardCapacity(parent),
        allowed: sim.canAwardConquest(pending.settlement.id, parent.id).ok,
      }));
      select.textContent = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = '选择接收属邑';
      select.appendChild(placeholder);
      for (const { parent, used, cap, allowed } of options) {
        const option = document.createElement('option');
        option.value = parent.id;
        option.textContent = parent.name + '（' + used + '/' + cap + (allowed ? '' : '，不可接收') + '）';
        option.disabled = !allowed;
        select.appendChild(option);
      }
      select.value = options.some(({ parent, allowed }) => allowed && parent.id === picked) ? picked : '';
      $('conquest-opt-subvassal').disabled = !select.value;
      $('conquest-subvassal-hint').textContent = options.some((o) => o.allowed)
        ? '战败村占用该属邑的一席附庸名额，并向它上贡。' : '当前没有仍效忠且有空位的属邑。';
    }

    function renderInspectTab(onlySubtab = null) {
      const doDiplomacy = !onlySubtab || onlySubtab === 'diplomacy';
      const doCommerce = !onlySubtab || onlySubtab === 'commerce';
      const doMilitary = !onlySubtab || onlySubtab === 'military';
      const outliner = $('unit-outliner');
      const pArmy = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && !a.campaignId);
      const pScout = doMilitary ? actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_scout') : null;
      if (doMilitary) {
      const escapingScouts = actorsMgr.actors.filter(
        (a) => a.role === 'hunter_scout' && a.hostileToPlayer && a.scoutState === 'reporting_town'
      );
      const notableActors = actorsMgr.actors.filter((a) => {
        if (a.deployedInCombatId) return false;
        if (a.faction === 'player') return !a.campaignId;
        if (a.role === 'hunter_scout' && a.hostileToPlayer && a.scoutState === 'reporting_town') return true;
        return sim.isVisible(a.provId) && (a.role === 'town_scout' || a.role === 'hostile' || a.role === 'bandit_raider' || a.faction === 'jieyi');
      });
      outliner.innerHTML = notableActors.map((a) => {
        const sel = a.id === actorsMgr.selectedActorId;
        const rel = renderer._getActorRelation(a);
        const icon = a.role === 'hunter_scout' && a.scoutState === 'reporting_town'
          ? '报'
          : (rel === 'hostile'
              ? '敌'
              : (a.role === 'player_scout'
                  ? (a.reconTier === 'hunter' ? '猎户' : '斥')
                  : (a.role === 'hunter_scout' || a.role === 'town_scout'
                      ? '斥'
                      : (rel === 'friendly' ? '友' : '兵'))));
        const dir = a.facing === -1 ? '←' : '→';
        const relCls = rel === 'hostile' ? 'hostile' : (rel === 'friendly' ? 'friendly' : '');
        return `<button class="unit-chip ${relCls} ${sel ? 'selected' : ''}" type="button" data-actor-id="${a.id}">${icon} ${a.name} (${a.hp}) ${dir}</button>`;
      }).join('');

      const scoutWrap = $('scout-action-wrap');
      const scoutBtn = $('btn-auto-scout');
      if (sim.phase === 'playing') {
        scoutWrap.hidden = false;
        const rSpec = sim.getPlayerReconSpec();
        const radiusTxt = Number.isFinite(rSpec.maxExploreRadius) ? `半径${rSpec.maxExploreRadius}格` : '全图';
        const saltSt = sim.getExpeditionStatus('salt', pScout);
        const mineSt = sim.getExpeditionStatus('mine', pScout);
        const hasReconManpower = (sim.labor?.recon || 0) > 0 && pScout;
        const activeAuto = actorsMgr.actors.some((a) => a.faction === 'player' && a.role === 'player_scout' && a.autoExplore);
        scoutBtn.disabled = !hasReconManpower;
        scoutBtn.textContent = !hasReconManpower
          ? '🧭 尚未配属斥候人户（请至「执政→人力」拨 1–2 户）'
          : (activeAuto
              ? `🧭 【${rSpec.name}】自动探雾中（${radiusTxt} · 点击暂停待命）`
              : `🧭 遣【${rSpec.name}】自动探查未知迷雾（视野${rSpec.vision}格·${radiusTxt}）`);
        const saltBtn = $('btn-exp-salt');
        const mineBtn = $('btn-exp-mine');
        const escortTag = hasReconManpower ? '·有斥候护卫+15%' : '·无护卫有险';
        saltBtn.disabled = !saltSt.ok;
        saltBtn.title = saltSt.reason;
        saltBtn.textContent = saltSt.busy && sim.scoutExpedition?.type === 'salt'
          ? `🧂 民夫荒滩寻盐中 (余${saltSt.remainingDays}日)`
          : `🧂 遣民夫荒滩寻盐 (1户·10粮·15日${escortTag})`;
        mineBtn.disabled = !mineSt.ok;
        mineBtn.title = mineSt.reason;
        mineBtn.textContent = mineSt.busy && sim.scoutExpedition?.type === 'mine'
          ? `⛏ 民夫山麓勘矿中 (余${mineSt.remainingDays}日)`
          : `⛏ 遣民夫山麓勘矿 (1户·10粮·15日${escortTag})`;
        $('exp-status-note').textContent = sim.scoutExpedition
          ? `${saltSt.reason}（临时占 1 户民夫）`
          : `${saltSt.ok ? '寻盐待命' : saltSt.label} ｜ ${mineSt.ok ? '勘矿待命' : mineSt.label}`;
      } else {
        scoutWrap.hidden = true;
      }

      const interceptWrap = $('intercept-wrap');
      const interceptBtn = $('btn-intercept-scout');
      if (pArmy && escapingScouts.length > 0 && sim.phase === 'playing') {
        const targetScout = escapingScouts[0];
        interceptWrap.hidden = false;
        interceptBtn.dataset.scoutId = targetScout.id;
        interceptBtn.textContent = `⚡ 急追截杀逃信斥候【${targetScout.name}】（1.45倍速 · 截获即消弭解邑知情）`;
      } else {
        interceptWrap.hidden = true;
        interceptBtn.dataset.scoutId = '';
      }

      outliner.querySelectorAll('.unit-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const aid = btn.dataset.actorId;
          const act = actorsMgr.actors.find((it) => it.id === aid);
          if (!act) return;
          if (act.faction === 'player') {
            selectedWildActorId = null;
            actorsMgr.selectSingleArmy(act.id);
          } else {
            actorsMgr.selectedActorId = act.id;
            selectedWildActorId = actorsMgr.canAttackWildActor(act.id).ok ? act.id : null;
          }
          inspectedProvId = act.provId;
          const p = sim.provById.get(act.provId);
          if (p) renderer.centerOn(p.centroid_px[0], p.centroid_px[1]);
          audio.play('click');
          refreshAll();
        });
      });
      }

      const pid = inspectedProvId || renderer.selectedProvId;
      const p = pid ? sim.provById.get(pid) : null;
      const outpost = sim.frontierOutposts.find((op) => op.id === inspectedOutpostId && op.anchor_id === pid);
      $('outpost-inspect-card').hidden = true;
      const capitalCard = $('inspect-capital-move-card');
      if (capitalCard) capitalCard.hidden = true;
      renderTownInfrastructure('inspect', null);
      const wrap = $('village-action-wrap');
      const setInspectSticky = ({ kicker = '方舆 · 地块与列邦', name = '未选定目标', tier = '地图择境', owner = '-', rel = '-', stab = '-' } = {}) => {
        if ($('inspect-sticky-kicker')) $('inspect-sticky-kicker').textContent = kicker;
        if ($('inspect-sticky-name')) $('inspect-sticky-name').textContent = name;
        if ($('inspect-sticky-tier')) $('inspect-sticky-tier').textContent = tier;
        if ($('inspect-sticky-owner')) $('inspect-sticky-owner').textContent = owner;
        if ($('inspect-sticky-rel')) $('inspect-sticky-rel').textContent = rel;
        if ($('inspect-sticky-stab')) $('inspect-sticky-stab').textContent = stab;
      };
      const hideAllInspectCards = (emptyMsg = '当前选中目标非外邦邦交聚落，请切换至「军政」查看治理或地块操作。') => {
        renderCampaignForm(null);
        $('npc-interaction-wrap').hidden = true;
        if ($('npc-commerce-wrap')) $('npc-commerce-wrap').hidden = true;
        if ($('inspect-dip-empty')) {
          $('inspect-dip-empty').hidden = false;
          if ($('inspect-dip-empty-msg')) $('inspect-dip-empty-msg').textContent = emptyMsg;
        }
        if ($('inspect-com-empty')) {
          $('inspect-com-empty').hidden = false;
          if ($('inspect-com-empty-msg')) $('inspect-com-empty-msg').textContent = emptyMsg;
        }
        $('vassal-manage-wrap').hidden = true;
        $('wild-kin-found-wrap').hidden = true;
        $('nomad-interaction-wrap').hidden = true;
        if ($('wild-actor-wrap')) $('wild-actor-wrap').hidden = true;
        if ($('bridge-build-wrap')) $('bridge-build-wrap').hidden = true;
        wrap.hidden = true;
      };

      if (!p) {
        setInspectSticky();
        if (doMilitary) $('inspect-details').innerHTML = '<div><span>当前地块</span><b>请点击大地图任意细碎地块</b></div>';
        hideAllInspectCards();
        return;
      }

      if (sim.phase === 'founding' || !sim.isExplored(p.id)) {
        setInspectSticky({ kicker: '未探迷雾疆域', name: '未知地格', tier: '战争迷雾', owner: '未知', rel: '待探', stab: '-' });
        if (doMilitary) {
          $('inspect-details').innerHTML = `
            <div><span>疆域状态</span><b style="color:#e6c366">未探迷雾疆域（尚无详情）</b></div>
            <div><span>斥候勘察</span><b>请拨人力于「治邑·人力」配属斥候出营，或遣部队探图</b></div>
          `;
        }
        hideAllInspectCards('该处尚处于战争迷雾之中，请遣斥候探明后再查看或交互。');
        return;
      }

      if (outpost) {
        const home = sim.settlementById.get(outpost.homeSettlementId);
        const lv = Math.max(1, Math.min(3, Math.round(outpost.level || 1)));
        const spec = typeof sim.getOutpostLevelSpec === 'function' ? sim.getOutpostLevelSpec(lv) : { name: '烽燧木哨' };
        const alertR = outpost.alertRadius || 3;
        const defense = outpost.garrisonMen > 0 ? `协防 ${alertR} 格内受庇村落` : '暂无驻军可驰援';
        hideAllInspectCards('当前选中卫戍前哨。点选村落以查看村落的外交和贸易。');
        setInspectSticky({
          kicker: '边地卫戍', name: outpost.name, tier: `Lv.${lv} ${spec.name}`,
          owner: home?.name || sim.warLedger?.name(outpost.owner) || outpost.owner,
          rel: outpost.garrisonMen > 0 ? '驻守' : '空哨',
        });
        $('inspect-details').replaceChildren();
        $('outpost-inspect-garrison').textContent = `驻军 ${outpost.garrisonMen}/${outpost.maxGarrison}`;
        $('outpost-inspect-owner').textContent = defense;
        const ownActs = $('outpost-inspect-actions');
        if (ownActs) {
          if (outpost.owner === 'player') {
            const maxG = outpost.maxGarrison || sim.getOutpostLevelSpec(outpost.level).maxGarrison;
            const upCheck = typeof sim.canUpgradeOutpost === 'function'
              ? sim.canUpgradeOutpost(outpost.id)
              : { ok: false, msg: '已满级', nextSpec: null };
            const uc = upCheck.nextSpec?.upgradeCost || null;
            const isPatBase = sim.patrolBaseOutpostId === outpost.id;
            const isCarBase = sim.caravanHomeOutpostId === outpost.id;
            ownActs.innerHTML = `
              <button class="npc-btn warn" type="button" data-op-act="mobilize" data-op-id="${outpost.id}" ${(outpost.garrisonMen || 0) <= 0 ? 'disabled' : ''}>⚔ 就地拉兵出征</button>
              <button class="npc-btn" type="button" data-op-act="add10" data-op-id="${outpost.id}" ${(outpost.garrisonMen || 0) >= maxG ? 'disabled' : ''}>+10屯兵</button>
              <button class="npc-btn" type="button" data-op-act="sub10" data-op-id="${outpost.id}" ${(outpost.garrisonMen || 0) <= 0 ? 'disabled' : ''}>-10撤兵</button>
              <button class="npc-btn" type="button" data-op-act="fill" data-op-id="${outpost.id}" ${(outpost.garrisonMen || 0) >= maxG ? 'disabled' : ''}>满编</button>
              ${lv >= 3
                ? '<button class="npc-btn" type="button" disabled>★ 已满级</button>'
                : `<button class="npc-btn" type="button" data-op-act="upgrade" data-op-id="${outpost.id}" ${upCheck.ok ? '' : 'disabled'} title="${upCheck.msg || ''}">⬆ 升Lv.${lv + 1}${uc ? `（${uc.wood}木${uc.wealth}财${uc.copper ? `${uc.copper}铜` : ''}）` : ''}</button>`}
              <button class="npc-btn ${isPatBase ? 'active' : ''}" type="button" data-op-act="patrol_base" data-op-id="${outpost.id}">${isPatBase ? '★ 巡卫基地' : '设巡卫基地'}</button>
              <button class="npc-btn ${isCarBase ? 'active' : ''}" type="button" data-op-act="caravan_hq" data-op-id="${outpost.id}">${isCarBase ? '★ 商队总部' : '设商队总部'}</button>
            `;
            ownActs.hidden = false;
          } else {
            ownActs.innerHTML = '';
            ownActs.hidden = true;
          }
        }
        const attack = $('btn-attack-outpost');
        const hint = $('outpost-assault-hint');
        const check = outpost.owner !== 'player' ? actorsMgr.canAttackOutpost(outpost.id) : null;
        attack.hidden = !check;
        attack.disabled = !check?.ok;
        attack.textContent = outpost.garrisonMen > 0 ? '⚔ 攻拔此卫戍' : '🔥 拆除敌方空哨';
        hint.hidden = !check?.msg;
        hint.textContent = check?.msg || '';
        $('outpost-inspect-card').hidden = false;
        return;
      }

      const s = p.settlement_id ? sim.settlementById.get(p.settlement_id) : null;
      renderTownInfrastructure('inspect', s);
      const subjectParent = sim.getSubjectSuzerain(s);
      if (capitalCard && sim.isHeldPlayerTown(s)) {
        capitalCard.hidden = false;
        const men = $('direct-draft-men'), bows = $('direct-draft-archers');
        const submit = $('direct-draft-submit'), draftSummary = $('direct-draft-summary');
        if (men.dataset.sid !== s.id) { men.dataset.sid = s.id; men.value = '1'; bows.value = '0'; }
        const renderDraft = () => {
          const deployed = actorsMgr.getDeployedMenForSettlement(s.id);
          const rawMen = Math.max(1, Math.round(Number(men.value) || 1));
          const rawBows = Math.max(0, Math.round(Number(bows.value) || 0));
          const quote = sim.getDraftStatus(deployed, deployed, rawMen, rawBows, s.id);
          const fighting = Boolean(actorsMgr.getCombatAtProv(s.anchor_id));
          men.max = String(Math.max(1, quote.remaining || 1));
          bows.disabled = !quote.archerUnlocked;
          bows.max = String(quote.archerUnlocked ? quote.reqCount || 0 : 0);
          if (!quote.archerUnlocked) bows.value = '0';
          submit.disabled = !quote.ok || fighting;
          submit.textContent = quote.ok ? '就地征召 ' + quote.reqCount + ' 人' : '就地征召';
          draftSummary.textContent = fighting ? '本邑交战中，暂不能普通征召。' : (quote.ok
            ? '已征 ' + quote.curMen + '/' + quote.cap + ' 人；本次耗本邑 ' + quote.grainCost + ' 粮、' + quote.woodCost + ' 木石、' + quote.wealthCost + ' 财，稳定 -' + quote.stabCost + '。'
            : quote.label || '本邑暂不可征召。');
        };
        men.oninput = bows.oninput = renderDraft;
        submit.onclick = () => {
          const r = actorsMgr.draftMilitiaPolicy({ settlementId: s.id, count: Math.max(1, Math.round(Number(men.value) || 1)), archerCount: Math.max(0, Math.round(Number(bows.value) || 0)) });
          if (r.msg) showBriefToast(r.msg);
          audio.play(r.ok ? 'march' : 'click');
          refreshAll();
        };
        renderDraft();
        const names={grain:'粮',salt:'盐',wood:'木',copper:'铜',wealth:'财'};
        const shipments=sim.grainShipments.filter(sh=>sh.fromId===s.id&&sh.directResource);
        $('direct-resource-summary').textContent='可调余量：'+Object.keys(names).map(k=>names[k]+sim.getDirectResourceSurplus(s,k)).join('／')
          +' · 在途：'+(shipments.map(sh=>names[sh.directResource]+sh.amount).join('、')||'无');
        $('direct-resource-send').onclick=()=>{
          const key=$('direct-resource-kind').value, amount=Number($('direct-resource-qty').value);
          const sh=sim.dispatchDirectResource(s,sim.settlementById.get(sim.playerSettlementId),key,amount);
          showBriefToast(sh?'已扣库起运，抵达后入主邑仓。':'无法调运：无可调余量、路线受阻或城邑告急。');
          refreshAll();
        };
        const migration = $('inspect-capital-move');
        const roomButton = $('inspect-capital-make-room');
        migration.dataset.sid = s.id;
        roomButton.dataset.sid = s.id;
        renderCapitalRelocationOption('inspect-capital-move', 'inspect-capital-move-desc', s.id);
        const quote = sim.canTransferKinPopulation(s.id, 'to_main', 'free', { readOnly: true });
        roomButton.disabled = !quote.ok;
        roomButton.textContent = quote.ok ? '调 ' + quote.count + ' 户自由户到现主邑' : '调户腾位';
        $('inspect-capital-make-room-desc').textContent = quote.ok
          ? '耗 10 粮，按本季名额迁户。两地户口总数不变。' : quote.msg;
      }
      if (doMilitary) renderCampaignForm(s);
      const stance = sim.getFactionStance(s ? s.owner : p.owner, s);
      const wInfo = sim.getWaterTierInfo(p);
      const floodBadge = sim.getTileFloodRiskLabel ? sim.getTileFloodRiskLabel(p) : (p.flood_prone ? '低洼易涝' : '高爽避涝');
      const ncInfo = p.kind === 'tribe' ? sim.nomadCamps.find((x) => !x.cleared && x.anchor_id === p.id) : null;
      const ntInfo = ncInfo ? sim.getNomadTierInfo(ncInfo) : null;
      const actorsHere = actorsMgr.actors.filter((a) => !a.deployedInCombatId && a.provId === p.id && (a.faction === 'player' || sim.isVisible(a.provId)));
      const actorStr = actorsHere.length > 0
        ? actorsHere.map((a) => `${a.name}(${a.hp}人${a.ambush ? ` · 设伏剩${a.ambushDaysLeft}日` : ''}${describeHistoricalSiegeHost(a)})`).join('、')
        : (sim.isVisible(p.id) ? '无部队驻扎' : '处于已探暗影（暂无我方即时视野）');

      if (doMilitary) {
      // 野外截击卡（选定或同格存在敌军野战单位时激活）
      const wildActorWrap = $('wild-actor-wrap');
      if (wildActorWrap) {
        const wildCandId = (selectedWildActorId && actorsMgr.canAttackWildActor(selectedWildActorId).ok)
          ? selectedWildActorId
          : (actorsHere.find((a) => actorsMgr.canAttackWildActor(a.id).ok)?.id || null);
        const wildEnemy = wildCandId ? actorsMgr.actors.find((a) => a.id === wildCandId) : null;
        wildActorWrap.hidden = !(sim.phase === 'playing' && wildEnemy);
        if (wildEnemy && sim.phase === 'playing') {
          $('wild-actor-title').textContent = `敌部：${wildEnemy.name}${describeHistoricalSiegeHost(wildEnemy)}`;
          $('wild-actor-stats').textContent = `${wildEnemy.hp}人 · 士气${wildEnemy.morale}/${wildEnemy.maxMorale ?? wildEnemy.morale}`;
          $('btn-attack-wild-actor').dataset.actorId = wildEnemy.id;
        }
      }

      const brWrap = $('bridge-build-wrap');
      if (brWrap) {
        const bankSelect = $('bridge-crossing-select');
        let check = actorsMgr.canBuildBridge(null, Number(bankSelect.value) || null);
        const crossings = check.crossings || [];
        if (!check.target && !check.building && crossings.length) check = actorsMgr.canBuildBridge();
        const project = check.project;
        const target = check.target;
        const optionsKey = crossings.map((crossing) => crossing.provB + ':' + crossing.resistance + ':' + crossing.oppName).join('|');
        if (bankSelect.dataset.optionsKey !== optionsKey) {
          bankSelect.innerHTML = '';
          for (const crossing of crossings) {
            const option = document.createElement('option');
            option.value = String(crossing.provB);
            const spec = sim.getBridgeSpec(crossing.resistance);
            option.textContent = crossing.oppName + ' · ' + (spec ? spec.name + '（抗 ' + crossing.resistance + ' 级）' : '未架桥');
            bankSelect.appendChild(option);
          }
          bankSelect.dataset.optionsKey = optionsKey;
        }
        bankSelect.value = String(target?.provB ?? project?.provB ?? '');
        bankSelect.hidden = crossings.length < 2;
        bankSelect.disabled = Boolean(project && !target);
        brWrap.hidden = sim.phase !== 'playing' || (!target && !project);
        if (!brWrap.hidden) {
          const btn = $('btn-build-bridge');
          const hint = $('bridge-action-hint');
          const cost = $('bridge-build-cost');
          btn.disabled = !check.ok;
          if (project) {
            const resistance = project.targetResistance ?? 0;
            const name = sim.getBridgeSpec(resistance).name;
            const water = sim.getBridgeWaterRequirement(resistance);
            cost.textContent = project.progress + '/' + project.totalDays + ' 日';
            btn.textContent = (water ? '暂停施工 · ' : '施工中 · ') + name + ' → ' + project.oppName;
            hint.textContent = water || '施工部队须驻守原岸。对岸遇敌时工程进度归零。';
          } else if (check.targetResistance !== undefined) {
            const resistance = check.targetResistance;
            cost.textContent = check.needWood + '木·' + check.needWealth + '财·' + check.totalDays + '日';
            btn.textContent = (resistance > 0 ? '升级为' : '架设') + check.name + ' → ' + target.oppName;
            hint.textContent = (check.ok ? '需水利 Lv.' + (resistance + 1) + '，不会扣除人户或占用水利名额。' : check.msg)
              + ' 耐汛 ' + resistance + ' 级。';
          } else {
            cost.textContent = target.resistance === null ? '' : '抗 ' + target.resistance + ' 级';
            btn.textContent = (sim.getBridgeSpec(target.resistance)?.name || '架桥') + ' → ' + target.oppName;
            hint.textContent = check.msg;
          }
          const actor = actorsMgr.actors.find((a) => a.id === actorsMgr.selectedActorId && a.faction === 'player');
          const operation = actor ? actorsMgr.getBridgeOperation(actor.id, target?.provB) : null;
          const capture = $('btn-capture-bridge');
          const demolish = $('btn-demolish-bridge');
          const status = $('bridge-operation-status');
          capture.hidden = !(operation?.target && operation.target.owner !== actor.faction);
          capture.disabled = !operation?.canCapture;
          demolish.hidden = !operation?.target;
          demolish.disabled = !operation?.canDemolish;
          status.hidden = !operation?.target;
          if (operation?.target) {
            const job = operation.project?.kind === 'demolition' ? operation.project : null;
            const owner = sim.warLedger?.name(operation.target.owner) || operation.target.owner;
            demolish.textContent = job ? '继续拆桥' : `拆桥（${operation.days} 日）`;
            status.textContent = `归属 ${owner}`
              + (job ? ` · ${job.paused ? '拆除暂停' : '拆除中'} ${job.progress}/${job.totalDays} 日` : '')
              + (operation.msg ? ` · ${operation.msg}` : '');
          }
        }
      }

      const protectorName = s?.protectorId
        ? (sim.settlementById.get(s.protectorId)?.name || (s.protectorId === 'town_quwo' ? '曲沃邑' : '解邑城'))
        : '解邑城';
      const isHegemonCap = s && sim.isHegemonCapital ? sim.isHegemonCapital(s) : false;
      const gInspInfo = (s && !s.is_reserved_slot && ((s.tier || 1) >= 4 || actorsMgr.isPolityCurrentCapital?.(s)) && typeof actorsMgr.getSettlementGarrisonDisplayInfo === 'function')
        ? actorsMgr.getSettlementGarrisonDisplayInfo(s)
        : null;
      const inspDefTag = gInspInfo
        ? (gInspInfo.known ? ` · ${gInspInfo.detailText}` : ' · 守军不明')
        : '';
      const settleScopeStr = s
        ? (s.is_reserved_slot
            ? '待垦荒野留白位（未建村）'
            : `约 ${s.households ?? 25} 户 · ${
                s.isKinBranch
                  ? '宗亲分封分邑（不占附庸槽）'
                  : subjectParent
                    ? `${subjectParent.name}的附庸（忠心 ${s.vassalLoyalty ?? 72}）`
                    : s.isVassal
                      ? `外姓附庸（忠诚 ${s.vassalLoyalty ?? 72}）`
                    : (s.id === 'cap_luoyi' || s.subType === 'royal_capital')
                      ? `T7 王畿·周王城（东周王畿 · 紫金宫阙 · 禁卫严防${inspDefTag}）`
                      : isHegemonCap
                        ? `🏆 T7 春秋霸主盟都（T6 诸侯国都基底 · 军政财用冠绝诸侯${inspDefTag}）`
                        : ((Number(s.tier) || 1) >= 6 || s.hierarchy === 'capital')
                          ? `${sim.getNpcSettlementScaleLabel(s, false)}（重城外廓${inspDefTag}）`
                          : (sim.isOriginalMajorCapital(s) || sim.isOriginalMajorTown(s) || s.hierarchy === 'city' || (Number(s.tier) || 1) === 5)
                            ? `T5 大城（重城高垣${inspDefTag}）`
                            : (s.hierarchy === 'town' || (Number(s.tier) || 1) === 4)
                              ? `T4 邑（夯土城垣${inspDefTag}）`
                              : ((Number(s.tier) || 1) === 3 && String(s.id || '').startsWith('town_'))
                                ? `T3 边鄙要塞（雄关甲士守御${inspDefTag}）`
                                : (s.subType === 'stronghold' || s.owner === 'haochi_npc')
                                  ? 'T3 垒壁大鄙（孤立重防）'
                                  : s.subType === 'direct'
                                    ? `${protectorName}直辖腹心鄙村（打即交恶）`
                                    : s.subType === 'nominal'
                                      ? `${protectorName}口头庇护村（打不惊动大城）`
                                      : (sim.isSettlementHostile(s) ? '已将我宗标为敌对' : '远方中立诸鄙')
              }`)
        : null;

      let npcStockHtml = '';
      if (s && !s.is_reserved_slot && s.id !== sim.playerSettlementId) {
        const st = sim.ensureSettlementStock(s);
        const prof = sim.getTargetTradeProfile(s, false);
        if (st) {
          const soldOutItems = [];
          if ((st.grain || 0) <= 0) soldOutItems.push('粮');
          if ((st.salt || 0) <= 0) soldOutItems.push('盐');
          if ((st.wealth || 0) <= 0) soldOutItems.push('财');
          const soldOutWarn = soldOutItems.length > 0 ? `<span style="color:#ff7b6b">（${soldOutItems.join('/')}存货告罄 · 待下季补货）</span>` : '';
          npcStockHtml = `
            <div><span>市集行情</span><b style="color:${prof.isCrisis ? '#ff9d5c' : '#e6c366'}">${prof.label}</b></div>
            <div><span>实时库存</span><b>粮${Math.round(st.grain)} · 盐${Math.round(st.salt)} · 财${Math.round(st.wealth)} · 木${Math.round(st.wood)} · 铜${Math.round(st.copper)}${soldOutWarn}</b></div>
          `;
        }
        if (subjectParent || sim.isDirectPlayerSubject(s)) {
          const tbSub = sim.computeVassalSeasonalTribute(s);
          const receiverTxt = subjectParent ? `领主【${subjectParent.name}】仓` : '玩家公仓';
          const statusTxt = tbSub.grain === 0
            ? '余粮不足免缴'
            : (tbSub.grainReduced ? '余粮有限少缴' : '足额缴纳');
          npcStockHtml += `<div><span>本季实缴粮贡</span><b style="color:${tbSub.grainReduced ? '#e2a45a' : '#7fc087'}">+${tbSub.grain}/${tbSub.nominalGrain} 粮 → ${receiverTxt}（存${tbSub.grainStock}−留${tbSub.grainReserve}=余${tbSub.grainSurplus} · ${statusTxt}）</b></div>`;
        }
      } else if (ncInfo) {
        const nst = sim.ensureNomadStock(ncInfo);
        if (nst) {
          npcStockHtml = `<div><span>游牧库存</span><b>皮毛财货 ${Math.round(nst.wealth)} · 岩盐 ${Math.round(nst.salt)}（唯收粮食）</b></div>`;
        }
      }

      const settleTraits = (s && !s.is_reserved_slot && typeof sim.getSettlementTraits === 'function')
        ? sim.getSettlementTraits(s)
        : [];
      const settleTraitsHtml = settleTraits.length > 0
        ? `<div><span>城邑特质</span><div class="settlement-trait-badges">${settleTraits.map((tr) => `<span class="settlement-trait-badge is-${tr.kind || 'neutral'}" title="${String(tr.detail || '').replace(/"/g, '&quot;')}"><b>${tr.name}</b><small>${tr.summary}</small></span>`).join('')}</div></div>`
        : '';

      $('inspect-details').innerHTML = `
        <div><span>地块名称</span><b>${p.name} (#${p.id})${p.has_spring ? ` · 🏔 ${p.spring_name}` : ''}</b></div>
        <div><span>地貌 / 水网</span><b>${sim.getTerrainName(p.terrain_id)} · ${wInfo.tag} · ${floodBadge}</b></div>
        <div><span>道路系统</span><b style="color:${p.is_official_road ? '#f2d497' : '#aba18d'}">${p.road_label}</b></div>
        <div><span>地形设伏掩体</span><b style="color:${sim.isAmbushEligibleTerrain(p) ? '#7fc087' : '#d96b58'}">${sim.getAmbushTerrainDesc(p)}</b></div>
        <div><span>外交与归属</span><b style="color:${stance.color}">${s ? `${sim.getPlayerSettlementLabel(s)} · ` : (ntInfo ? `${ntInfo.label} · ` : '')}${stance.label}</b></div>
        ${settleScopeStr ? `<div><span>聚落阶层 / 实情</span><b>${settleScopeStr}</b></div>` : ''}
        ${settleTraitsHtml}
        ${s && !s.is_reserved_slot ? `<div><span>实占领地</span><b>${s.tiles.length} 块 · ${sim.getTerritoryArea(s.tiles)} 面积</b></div>` : ''}
        ${npcStockHtml}
        ${ntInfo ? `<div><span>戎狄实情 · 战备</span><b>${ntInfo.label} · ${nomadRiderSummary(ncInfo)} · ${ntInfo.defText}</b></div>` : ''}
        <div><span>驻扎算子</span><b>${actorStr}</b></div>
      `;
      const visibleRefugeesHere = actorsHere.filter((a) => a.role === 'refugee' && sim.isVisible(a.provId));
      const focusRefugee = visibleRefugeesHere.find((a) => a.id === actorsMgr.selectedActorId) || visibleRefugeesHere[0] || null;
      const refInfo = (focusRefugee && typeof actorsMgr.getRefugeeInspectInfo === 'function')
        ? actorsMgr.getRefugeeInspectInfo(focusRefugee)
        : null;
      if (refInfo) {
        const settleLeftTxt = refInfo.floodDelayed
          ? '洪汛冻结中（退水后再计）'
          : (refInfo.daysUntilSettle !== null
            ? `持续困境 ${refInfo.distressDays}/7 日（距结算剩 ${refInfo.daysUntilSettle} 日）`
            : '未入持续困境（有粮或有去路）');
        const reliefRowTxt = refInfo.reliefDepot
          ? (refInfo.reliefPreview?.ok
            ? `可由【${refInfo.reliefDepot.name}】（${refInfo.reliefDepot.steps}步）拨粮接济，最多需 ${refInfo.reliefPreview.maxNeededGrain} 粮`
            : `近邻【${refInfo.reliefDepot.name}】（${refInfo.reliefDepot.steps}步）：${refInfo.reliefPreview?.msg || '暂不可拨'}`)
          : '超出主邑/直属附庸 3 步陆路接济范围';
        $('inspect-details').innerHTML += `
          <div><span>流民情状</span><b>${refInfo.name}（来自 ${refInfo.sourceName}）· 口粮 ${refInfo.rationDays} 日</b></div>
          <div><span>流向 / 滞留因</span><b>${refInfo.statusReason}</b></div>
          <div><span>困境倒计时</span><b>${settleLeftTxt}</b></div>
          <div><span>拨粮接济</span><b>${reliefRowTxt}</b></div>
        `;
      }
      const targetKindFold = getInspectTargetKind(p);
      if ($('inspect-details-fold')) {
        $('inspect-details-fold').open = (targetKindFold === 'wild_tile' || targetKindFold === 'nomad_camp' || targetKindFold === 'player_main' || targetKindFold === 'unexplored' || visibleRefugeesHere.length > 0);
      }
      }

      const targetKindNow = getInspectTargetKind(p);
      const isDirectSubjectNow = sim.isDirectPlayerSubject(s);
      if (s && !s.is_reserved_slot) {
        const tierNm = s.id === 'cap_luoyi' || s.subType === 'royal_capital' ? 'T7 王畿·周王城'
          : (sim.isHegemonCapital?.(s) ? 'T7 春秋霸主盟都'
          : sim.getNpcSettlementScaleLabel(s, false));
        const relSticky = isDirectSubjectNow
          ? `忠心 ${sim.getVassalLoyaltyDetail(s).loyalty}/100`
          : (s.id === sim.playerSettlementId ? '我宗主邑' : `好感 ${sim.getSettlementRelScore(s.id) >= 0 ? '+' : ''}${sim.getSettlementRelScore(s.id)}`);
        const stabSticky = s.id === sim.playerSettlementId
          ? `稳定 ${Math.round(sim.stability)}`
          : `稳定 ${Math.round(sim.getNpcStability(s))}/100${isDirectSubjectNow ? ` · ${s.households ?? 0} 户` : ''}`;
        setInspectSticky({
          kicker: sim.getTerrainName(p.terrain_id) + ' · ' + wInfo.tag,
          name: sim.getPlayerSettlementLabel(s),
          tier: tierNm,
          owner: stance.label,
          rel: relSticky,
          stab: stabSticky,
        });
      } else if (ncInfo && ntInfo) {
        setInspectSticky({
          kicker: sim.getTerrainName(p.terrain_id) + ' · 戎狄营寨',
          name: ntInfo.label,
          tier: ncInfo.cultureLabel || '游牧',
          owner: stance.label,
          rel: nomadRiderSummary(ncInfo),
          stab: ncInfo.cleared ? '已清剿' : '活跃',
        });
      } else {
        setInspectSticky({
          kicker: sim.getTerrainName(p.terrain_id) + ' · ' + wInfo.tag,
          name: p.name,
          tier: p.is_official_road ? '官道' : '野地',
          owner: stance.label,
          rel: floodBadge,
          stab: actorsHere.length > 0 ? `${actorsHere.length} 支算子` : '空地',
        });
      }

      // 深度 NPC 聚落交互面板（外交 + 商学分离，统一由 isNpcInteractable 控制）
      const npcWrap = $('npc-interaction-wrap');
      const npcComWrap = $('npc-commerce-wrap');
      const isNpcInteractable = Boolean(sim.phase === 'playing' && s && !s.is_reserved_slot && s.owner !== 'player' && s.owner !== 'player_bandit');
      const nonNpcMsg = isDirectSubjectNow
        ? `【${s.name}】为我宗直属属邑，请前往「军政」办理岁贡、征发、安抚与迁户。`
        : (s && s.id === sim.playerSettlementId
            ? '当前所选为我宗主邑，请前往「治邑」/「礼政」调度政务，或点「军政」查看驻军。'
            : '当前目标非外邦邦交聚落，请切换至「军政」查看地块详情与野外操作。');
      if (doDiplomacy) {
        npcWrap.hidden = !isNpcInteractable;
        if ($('inspect-dip-empty')) {
          $('inspect-dip-empty').hidden = isNpcInteractable;
          if ($('inspect-dip-empty-msg')) $('inspect-dip-empty-msg').textContent = nonNpcMsg;
        }
      }
      if (doCommerce) {
        if (npcComWrap) npcComWrap.hidden = !isNpcInteractable;
        if ($('inspect-com-empty')) {
          $('inspect-com-empty').hidden = isNpcInteractable;
          if ($('inspect-com-empty-msg')) $('inspect-com-empty-msg').textContent = nonNpcMsg;
        }
      }
      if (isNpcInteractable && (doDiplomacy || doCommerce)) {
        if (doCommerce) {
        const stNpc = sim.ensureSettlementStock(s);
        const profNpc = sim.getTargetTradeProfile(s, false);
        if ($('npc-market-profile-tag')) $('npc-market-profile-tag').textContent = profNpc?.isCrisis ? '危局市集' : '常态市集';
        if ($('npc-market-summary')) {
          $('npc-market-summary').textContent = profNpc?.label || '正常贸易往来';
          $('npc-market-summary').style.color = profNpc?.isCrisis ? '#ff9d5c' : '#cfc2a4';
        }
        const inflightEl = $('npc-caravan-inflight');
        if (inflightEl) {
          const inflight = actorsMgr.actors.filter((a) => (
            (a.role === 'player_caravan' || a.role === 'seat_caravan')
            && !a._settled
            && (a.targetSettlementId === s.id || a.homeSettlementId === s.id)
          ));
          inflightEl.hidden = inflight.length === 0;
          inflightEl.textContent = inflight.length > 0
            ? `🚛 在途商队：${inflight.map((c) => `${c.name}（${c.caravanState === 'returning' ? '返程已交割' : '去程未抵'} · ${c.tradeSpec?.label || '行商'}）`).join('；')}`
            : '';
        }
        for (const [k, elId] of [['grain', 'npc-stock-grain'], ['salt', 'npc-stock-salt'], ['wealth', 'npc-stock-wealth'], ['wood', 'npc-stock-wood'], ['copper', 'npc-stock-copper']]) {
          const cell = $(elId);
          if (!cell || !stNpc) continue;
          const val = Math.round(Number(stNpc[k]) || 0);
          const isEmpty = val <= 0;
          cell.classList?.toggle('is-empty', isEmpty);
          const lbl = { grain: '粮', salt: '盐', wealth: '财', wood: '木', copper: '铜' }[k];
          cell.innerHTML = `<span>${lbl}</span><b>${val}</b><small>告罄</small>`;
        }
        if ($('npc-market-more-list') && stNpc) {
          $('npc-market-more-list').innerHTML = `
            <div><span>聚落规模</span><b>约 ${s.households ?? 0} 户 · ${s.tiles?.length || 1} 格</b></div>
            <div><span>市集行市</span><b>${profNpc?.label || '常市'}</b></div>
            <div><span>商队红线</span><b>免留底红线按主邑自动商队统一核算</b></div>
          `;
        }
        }
        const activeSpy = sim.spyMissions.find((m) => m.settlementId === s.id);
        const activeCbJob = sim.cbFabrications.find((f) => f.settlementId === s.id);

        if (doCommerce) {
          const npcTechIds = s.techUnlocked || [];
          const stealable = sim.getStealableTechs(s.id);
          $('npc-tech-badges').innerHTML = npcTechIds.length > 0
            ? npcTechIds.map((tid) => {
                const node = sim.getTechNode(tid);
                const leads = !sim.hasTech(tid);
                return `<span class="npc-tech-chip ${leads ? 'lead' : ''}">${leads ? '★' : ''}${node ? node['科技节点名称'] : tid}</span>`;
              }).join('')
            : '<span class="npc-tech-chip">仅掌握基础木石农作</span>';

          const statusLines = [];
          if (activeSpy) {
            statusLines.push(`🕵 潜伏偷师《${activeSpy.techName}》进行中：距结案余 ${Math.max(1, activeSpy.finishDay - sim.totalDays)} 日（推算成率 ${Math.round(activeSpy.prob * 100)}%）`);
          }
          if (activeCbJob) {
            statusLines.push(`⚖ 遣使生衅交涉中：距授予宣战理由余 ${Math.max(1, activeCbJob.finishDay - sim.totalDays)} 日`);
          }
          $('npc-mission-status').textContent = statusLines.join(' ｜ ');

          const techSel = $('npc-tech-select');
          const techPickRow = $('npc-tech-pick-row');
          if (stealable.length > 0) {
            techPickRow.hidden = false;
            const prevVal = techSel.value;
            techSel.innerHTML = stealable.map((t) => `<option value="${t.key_id}">★ 可学/可偷：${t['科技节点名称']} (${t.阶层})</option>`).join('');
            if (stealable.some((t) => t.key_id === prevVal)) techSel.value = prevVal;
          } else {
            techPickRow.hidden = true;
            techSel.innerHTML = '';
          }

          const isHostile = sim.isSettlementHostile(s);
          const sellVal = $('npc-caravan-sell-select')?.value || 'grain';
          const buyVal = $('npc-caravan-buy-select')?.value || 'wealth';
          const caravanChk = actorsMgr.canDispatchPlayerCaravan(s.id, { sellKey: sellVal, buyKey: buyVal });
          const sendCaravanBtn = $('btn-send-caravan');
          sendCaravanBtn.dataset.sid = s.id;
          sendCaravanBtn.disabled = !caravanChk.ok;
          sendCaravanBtn.title = caravanChk.ok ? (caravanChk.tradeSpec?.label || '立即加派一趟') : caravanChk.msg;
          const quotePrev = $('npc-caravan-quote-preview');
          if (quotePrev) {
            quotePrev.textContent = caravanChk.ok
              ? `预计货单：${caravanChk.tradeSpec.label}（往返免留底红线）`
              : caravanChk.msg;
          }
          const priBtn = $('btn-set-trade-priority');
          const isPri = sim.tradeConfig?.priorityTargetId === s.id;
          priBtn.dataset.sid = s.id;
          priBtn.disabled = isHostile;
          priBtn.classList.toggle('active', isPri);
          priBtn.textContent = isPri ? '★ 已设自动商队优先目标（点取消）' : '★ 设为自动商队优先目标';

          const studyTechId = $('npc-tech-select')?.value || null;
          const studyChk = sim.canPublicStudyAtNpc(s.id, studyTechId);
          const studyBtn = $('btn-public-study');
          studyBtn.dataset.sid = s.id;
          studyBtn.disabled = !studyChk.ok;
          studyBtn.title = studyChk.ok ? '备 60 财 50 粮遣子弟公开游学（定向+120点）' : studyChk.msg;

          $('btn-steal-tech').dataset.sid = s.id;
          $('btn-steal-tech').disabled = stealable.length === 0 || Boolean(activeSpy) || sim.resources.wealth < 50;

          $('btn-steal-tech-heavy').dataset.sid = s.id;
          $('btn-steal-tech-heavy').disabled = stealable.length === 0 || Boolean(activeSpy) || sim.resources.wealth < 80;
        }
        if (doDiplomacy) {
        const relScore = sim.getSettlementRelScore(s.id);
        const stability = sim.getNpcStability(s);
        $('npc-stability').textContent = `${stability}/100${stability < 60 ? ' · 民心动摇' : ''}`;
        $('npc-stability').style.color = stability < 60 ? '#e5a553' : '#9ec690';
        const nominal = sim.isPlayerNominal(s);
        const quote = sim.canGrantNominalProtection(s);
        const protect = $('btn-nominal-protection');
        protect.hidden = true;
        $('npc-nominal-hint').hidden = true;
        protect.dataset.sid = s.id;
        protect.disabled = !nominal && !quote.ok;
        const sponsor = sim.getNominalProtector(s);
        const request = s.nominalProtectionRequest?.untilSeason > sim.seasonCount;
        protect.textContent = nominal ? '解除名义庇护' : request ? '应允村落求庇' : '授予名义庇护';
        $('npc-nominal-hint').textContent = sponsor
          ? (nominal ? (sim.getPlayerStateName() || '我方') + '庇护 · 招安威望门槛 -15' : sponsor.seat.name + '庇护')
            + ' · ' + actorsMgr.getVillageOutpostSupport(s)
          : '庇护 ' + quote.used + '/' + quote.cap + ' 村' + (quote.msg ? ' · ' + quote.msg : '');
        const mrBtn = $('btn-money-recruit-npc');
        if (mrBtn) {
          mrBtn.dataset.sid = s.id;
          const mrCheck = sim.previewMoneyRecruit(s, 150, { withExactDist: true });
          const mrTag = mrCheck.ok
            ? `可招·${mrCheck.dist}格`
            : (mrCheck.reasonCode === 'season_cooldown'
              ? '本季已招'
              : (mrCheck.reasonCode === 'out_of_range'
                ? `超距${Number.isFinite(mrCheck.dist) ? mrCheck.dist + '格' : ''}`
                : (mrCheck.reasonCode === 'stable'
                  ? '稳定≥60'
                  : (mrCheck.reasonCode === 'pop_full'
                    ? '主邑满户'
                    : (mrCheck.reasonCode === 'no_wealth' ? '待足150财' : '受限')))));
          mrBtn.textContent = `重金招户（${mrTag}）`;
          mrBtn.title = mrCheck.ok
            ? `距【${mrCheck.reachSource?.name || '主邑'}】${mrCheck.dist} 格 · 点击打开招徕与自动招户设置`
            : `${mrCheck.msg}（点击仍可查看总览或配置自动招户）`;
        }
        const alliance = sim.getNpcAlliance(s.id);
        const marriageDays = sim.getMarriagePactDaysRemaining(s.id);
        const truce = sim.getAllianceTruceDays(s);
        $('npc-rel-badge').textContent = '好感 ' + (relScore > 0 ? '+' : '') + relScore
          + (marriageDays > 0 ? ' · 联姻余 ' + marriageDays + ' 日' : '') + (alliance ? ' · 已结盟' : '')
          + (truce > 0 ? ' · 互不侵犯余 ' + truce + ' 日' : '');
        $('npc-rel-badge').style.color = relScore >= 20 ? '#7fc087' : (relScore <= -20 ? '#ff6b57' : '#e6c366');

        const cbInfo = sim.evaluateWarJustification(s, false);
        const cbBadge = $('npc-cb-badge');
        if (cbBadge) {
          cbBadge.hidden = Boolean(cbInfo.exempt);
          cbBadge.className = `cb-badge ${cbInfo.hasCb && !cbInfo.pactBroken ? 'valid' : 'invalid'}`;
          cbBadge.textContent = cbInfo.reasonLabel;
        }
        $('btn-gift-grain').dataset.sid = s.id;
        $('btn-gift-grain').disabled = sim.resources.grain < 80 || (sim.giftGrainCooldowns[s.id] || 0) > sim.totalDays;

        const wHint = $('wealth-gift-hint');
        let lastSeasonCnt = 0;
        for (const [tierKey, shortLabel] of [['light', '馈帛'], ['medium', '厚币'], ['heavy', '重聘']]) {
          const gBtn = $(`btn-gift-wealth-${tierKey}`);
          if (!gBtn) continue;
          const q = sim.getWealthGiftQuote(s.id, tierKey);
          lastSeasonCnt = q.seasonCount || 0;
          gBtn.dataset.sid = s.id;
          gBtn.disabled = !q.ok;
          gBtn.textContent = `${shortLabel} ${q.cost}财 (+${q.relGain})`;
          gBtn.title = q.ok ? `${q.label}（耗 ${q.cost} 财货，好感 +${q.relGain}）` : q.reason;
        }
        if (wHint) {
          wHint.textContent = lastSeasonCnt >= 3
            ? `本季已馈赠该邑 ${lastSeasonCnt} 次，当前触发溢出溢价 +${(lastSeasonCnt - 2) * 25}%（不限次数直至 +100 满好感）`
            : `币帛通好（不限次数 · 本季已用 ${lastSeasonCnt}/3 原价次，满100好感止）`;
        }


        const marriage = sim.canMarryWithVillage(s.id);
        const marryBtn = $('btn-marry-npc');
        marryBtn.dataset.sid = s.id;
        marryBtn.disabled = !marriage.ok;
        marryBtn.title = marriage.ok ? '好感 +30 · 聘礼 35 财、30 粮 · 外交婚约五年' : marriage.msg;

        const allianceCheck = sim.canFormNpcAlliance(s.id);
        const rivals = typeof sim.getSettlementRivals === 'function' ? sim.getSettlementRivals(s.id) : [];
        const allianceBtn = $('btn-ally-npc');
        allianceBtn.dataset.sid = s.id;
        allianceBtn.disabled = !alliance && !allianceCheck.ok;
        allianceBtn.textContent = alliance ? '解除盟约' : '缔结联盟（好感 70）';
        const rivalWarnTxt = rivals.length > 0
          ? `（注意：结盟将令宿敌 ${rivals.map((r) => `${r.name}好感-${r.penalty}`).join('、')}）`
          : '';
        allianceBtn.title = alliance ? '撤销本盟约的互不侵犯与盟友支援；其他独立条约仍有效' : (allianceCheck.ok
          ? `缔结五年互不侵犯条约${rivalWarnTxt}`
          : allianceCheck.msg);
        const expAlertEl = $('npc-expansion-alert-line');
        if (expAlertEl && typeof sim.getExpansionAlertStatus === 'function') {
          const pStatus = sim.getExpansionAlertStatus('player');
          const sPolity = sim.getPolityKeyForSettlement(s);
          const nStatus = sPolity && sPolity !== 'player' && sPolity !== 'neutral'
            ? sim.getExpansionAlertStatus(sPolity)
            : null;
          const showStatus = (nStatus && nStatus.activeCount > 0) ? nStatus : (pStatus.activeCount > 0 ? pStatus : null);
          if (showStatus) {
            const who = showStatus.expanderKey === 'player' ? '我方扩张警戒' : `${s.name}所属势力扩张警戒`;
            const recTxt = showStatus.records.map((r) => `${r.settlementName}(余${r.remainingDays}日)`).join('、');
            const warTxt = showStatus.activeWar
              ? ` · 有限联军战事：${showStatus.activeWar.members.map((m) => m.name).join('、')}要求还城`
              : (showStatus.level < 3 ? ` · 下一档：${showStatus.nextThreshold} 镇` : ' · 已达联军警戒线');
            expAlertEl.textContent = `⚠ ${who}（${showStatus.level} 档 · 有效 ${showStatus.activeCount} 镇）：${recTxt}${warTxt}`;
            expAlertEl.style.color = showStatus.level >= 2 ? '#e28879' : '#d6b67c';
            expAlertEl.hidden = false;
          } else {
            expAlertEl.textContent = '';
            expAlertEl.hidden = true;
          }
        }
        const rivalsEl = $('npc-rivals-line');
        if (rivalsEl) {
          if (rivals.length > 0) {
            const listTxt = rivals.map((r) => `${r.name}（${r.atWar ? '交战中 · 结盟-35' : `宿怨 ${r.rel} · 结盟-25`}）`).join('、');
            rivalsEl.textContent = allianceCheck.conflictRival
              ? `⚔ 宿敌势力：${listTxt} · 冲突：${allianceCheck.msg}`
              : `⚔ 宿敌势力：${listTxt}`;
            rivalsEl.style.color = allianceCheck.conflictRival ? '#e28879' : '#d6b67c';
            rivalsEl.hidden = false;
          } else {
            rivalsEl.textContent = '';
            rivalsEl.hidden = true;
          }
        }

        const declaration = sim.canDeclareNpcWar(s.id);
        const warBtn = $('btn-declare-npc-war');
        warBtn.dataset.sid = s.id;
        warBtn.disabled = !declaration.ok;
        warBtn.textContent = declaration.isHegemonClaimWar ? '🏆 争霸宣战（免罚）' : '正式宣战';
        warBtn.title = declaration.ok
          ? (declaration.isHegemonClaimWar
            ? '凭「争霸宣称」向在位霸主正式宣战（免扣稳定与威望），随后可邀请盟友参战'
            : '正式宣战，随后可邀请盟友参战')
          : declaration.msg;

        const support = $('npc-alliance-support');
        support.hidden = !alliance;
        if (alliance) {
          const selector = $('npc-alliance-war-select');
          const wars = sim.getPlayerOffensiveWarTargets();
          const optionKey = wars.map((war) => war.id + ':' + war.name).join('|');
          if (selector.dataset.optionsKey !== optionKey) {
            const lastSelected = selector.value;
            selector.innerHTML = '';
            for (const war of wars) {
              const opt = document.createElement('option');
              opt.value = war.id;
              opt.textContent = war.name;
              selector.appendChild(opt);
            }
            selector.dataset.optionsKey = optionKey;
            selector.value = wars.some((war) => war.id === lastSelected) ? lastSelected : (wars[0]?.id || '');
          }
          const warId = selector.value;
          const war = sim.getPlayerOffensiveWar(warId);
          const joined = Boolean(war && alliance.wars[warId] === war.uid);
          selector.disabled = !wars.length;
          const invite = $('btn-invite-npc-ally');
          invite.dataset.sid = s.id;
          invite.disabled = !war || joined;
          invite.textContent = joined ? '盟友已参战' : '邀请盟友参战';
          $('npc-alliance-hint').textContent = wars.length
            ? (joined ? '可借兵由你指挥，或委托盟友独立攻打此敌。' : '已结盟可直接借兵整备；邀请参战后亦可委托盟友独立攻打。')
            : '已结盟，可直接借兵整备奇袭；宣战后亦可邀请参战或委托攻打。';
          const aidBtn = $('btn-npc-allied-aid');
          if (aidBtn) {
            aidBtn.hidden = false;
            aidBtn.dataset.sid = s.id;
            const aidQuote = actorsMgr.quoteNpcAllySupport(s.id, joined ? warId : '', 'aid');
            aidBtn.disabled = !aidQuote.ok;
            aidBtn.title = aidQuote.ok
              ? (aidQuote.peacetimeAid
                ? '和平借兵至主邑听候调遣（可供机动/奇袭，整队返乡前不计入本邑募兵）'
                : '整队返乡前不计入本邑募兵')
              : aidQuote.msg;
            const aidTag = aidQuote.peacetimeAid ? '和平借兵' : '借兵';
            aidBtn.textContent = aidQuote.men
              ? `${aidTag}（${aidQuote.men} 人 · ${aidQuote.fee.wealth}财 ${aidQuote.fee.grain}粮 ${aidQuote.fee.salt}盐）`
              : aidTag;
            if (!aidQuote.ok) $('npc-alliance-hint').textContent = aidQuote.msg;
          }
          const atkBtn = $('btn-npc-allied-attack');
          if (atkBtn) {
            atkBtn.hidden = !joined;
            atkBtn.dataset.sid = s.id;
            if (joined) {
              const atkQuote = actorsMgr.quoteNpcAllySupport(s.id, warId, 'attack');
              atkBtn.disabled = !atkQuote.ok;
              atkBtn.title = atkQuote.ok ? '由盟友独立发兵攻打目标' : atkQuote.msg;
              atkBtn.textContent = atkQuote.men
                ? `委托攻打（${atkQuote.men} 人 · ${atkQuote.fee.wealth}财 ${atkQuote.fee.grain}粮 ${atkQuote.fee.salt}盐）`
                : '委托攻打';
            }
          }
        }

        const vassalChk = sim.canVassalizePeacefully(s.id);
        const vassalizeBtn = $('btn-vassalize-npc');
        const vassalHintEl = $('npc-vassal-hint');
        const presReq = vassalChk.prestigeReq || sim.getPeaceVassalPrestigeThreshold?.(s) || 160;
        vassalizeBtn.dataset.sid = s.id;
        vassalizeBtn.disabled = !vassalChk.ok;
        if (vassalChk.track === 'direct') {
          vassalizeBtn.textContent = '🚫 直辖腹心不可招安';
          vassalizeBtn.title = vassalChk.uiHint || vassalChk.msg;
          if (vassalHintEl) {
            vassalHintEl.hidden = false;
            vassalHintEl.className = 'npc-vassal-hint blocked';
            vassalHintEl.textContent = vassalChk.uiHint || `系【${vassalChk.suzerainName || '宗主'}】直辖腹心，须待其饥荒叛立或武力夺取`;
          }
          vassalizeBtn.setAttribute?.('aria-describedby', 'npc-vassal-hint');
        } else if (vassalChk.track === 'nominal') {
          vassalizeBtn.textContent = (presReq > 0 && presReq < 9999)
            ? `🕊 挖角招安(≥${presReq}望)`
            : '🕊 挖角招安庇护村';
          const warnTxt = vassalChk.nominalWarning || '⚠ 此邑受别国庇护，招安后可能发生归属争端。';
          vassalizeBtn.title = vassalChk.ok ? `${warnTxt}（${vassalChk.curVassals + 1}/${vassalChk.cap}）` : `${vassalChk.msg} ｜ ${warnTxt}`;
          if (vassalHintEl) {
            vassalHintEl.hidden = false;
            vassalHintEl.className = 'npc-vassal-hint warn';
            vassalHintEl.textContent = warnTxt;
          }
          vassalizeBtn.setAttribute?.('aria-describedby', 'npc-vassal-hint');
        } else {
          vassalizeBtn.textContent = (presReq > 0 && presReq < 9999)
            ? `🕊 和平招安附庸(≥${presReq}望)`
            : '🕊 和平招安附庸';
          vassalizeBtn.title = vassalChk.ok
            ? `和平招安为外姓附庸（需威望≥${presReq} · ${vassalChk.curVassals + 1}/${vassalChk.cap}）`
            : vassalChk.msg;
          if (vassalHintEl) {
            vassalHintEl.hidden = true;
            vassalHintEl.className = 'npc-vassal-hint';
            vassalHintEl.textContent = '';
          }
          vassalizeBtn.removeAttribute?.('aria-describedby');
        }

        const fabricateButton = $('btn-fabricate-cb');
        const fabStatus = sim.getFabricateCbStatus(s);
        fabricateButton.dataset.sid = s.id;
        fabricateButton.disabled = !fabStatus.ok;
        fabricateButton.textContent = fabStatus.buttonLabel;
        fabricateButton.title = fabStatus.title || fabStatus.hint;
        const fabHintEl = $('npc-fabricate-hint');
        if (fabHintEl) {
          const showFabHint = !fabStatus.ok && fabStatus.reasonCode !== 'invalid' && Boolean(fabStatus.hint);
          fabHintEl.hidden = !showFabHint;
          fabHintEl.textContent = showFabHint ? `⚖ ${fabStatus.hint}` : '';
        }
        }
      }

      if (!doMilitary) return;
      // 附庸 / 宗亲分封三要素 + 忠心好感 + 双向调拨治理面板
      const vassalWrap = $('vassal-manage-wrap');
      const isManagedVassal = sim.phase === 'playing' && sim.isDirectPlayerSubject(s);
      vassalWrap.hidden = !isManagedVassal;
      if (isManagedVassal) {
        renderSubjectAid(s.id);
        const det = sim.getVassalLoyaltyDetail(s);
        $('vassal-autonomous-wrap').hidden = det.isKin;
        const autonomy = $('vassal-autonomous-warfare');
        autonomy.dataset.sid = s.id;
        autonomy.checked = s.autonomousWarfare !== false;
        const ownWar = actorsMgr.autonomousCampaign;
        $('vassal-autonomous-status').textContent = ownWar?.sponsorId === s.id
          ? `本邑征讨 ${ownWar.targetName} · 随军粮 ${(ownWar.grainRations || 0) / 10}`
          : '本邑自行选敌、支付军粮并取得战果。';
        $('vassal-manage-title').textContent = `属邑治理 · ${s.name}`;
        $('vassal-manage-type').textContent = det.isKin
          ? `宗支半直辖 (${s.households ?? 5}户·不占附庸槽)`
          : `外姓附庸 (${s.households ?? 24}户)`;
        $('vassal-manage-type').style.color = det.isKin ? '#9ef0ba' : '#8fd6a8';

        $('vassal-loyalty-label').textContent = `${det.isKin ? '宗亲好感' : '忠心 / 好感'}：${det.loyalty} / 100（每季 ${det.actualDeltaStr} · ${det.tierText}）`;
        $('vassal-stability-value').textContent = `属邑稳定：${Math.round(sim.getNpcStability(s))} / 100`;
        const ambBadge = $('vassal-ambition-badge');
        ambBadge.textContent = det.ambitionLabel;
        ambBadge.className = det.ambitionActive ? 'ambition-badge high' : 'ambition-badge';
        const lBar = $('vassal-loyalty-bar');
        lBar.style.width = `${det.loyalty}%`;
        lBar.style.background = det.color;
        lBar.className = det.tier === 'critical' ? 'loyalty-bar-fill critical' : 'loyalty-bar-fill';
        $('vassal-loyalty-breakdown').textContent = `${det.breakdown.join(' ｜ ')}${det.tributePenaltyHalf ? ' ｜ ⚠ 跌破40岁贡减半且拒征乡勇' : ''}${det.loyalty < 20 ? ' ｜ 🚨 <20随时叛离' : ''}`;

        const comfortBtn = $('btn-vassal-comfort');
        comfortBtn.dataset.sid = s.id;
        const canPayComfort = (sim.resources.wealth >= 15 && sim.resources.salt >= 5) || sim.resources.grain >= 25;
        const comfortGainPreview = Math.max(0, Math.min(100, det.loyalty + 12) - det.loyalty);
        comfortBtn.disabled = (s.comfortCooldownSeasons || 0) > 0 || det.loyalty >= 100 || !canPayComfort;
        comfortBtn.textContent = (s.comfortCooldownSeasons || 0) > 0
          ? `🎁 安抚冷却中（余 ${s.comfortCooldownSeasons} 季）`
          : (det.loyalty >= 100 ? '🎁 忠心/好感已臻圆满 (100)' : `🎁 赐盐帛安抚 (15财5盐或25粮 → 忠心+${comfortGainPreview})`);

        const trib = s.tributeLevel || 'normal';
        const foc = s.buildFocus || 'agri';
        for (const lv of ['light', 'normal', 'heavy']) {
          const b = $(`btn-vassal-trib-${lv}`);
          b.dataset.sid = s.id;
          b.classList.toggle('active', trib === lv);
        }
        for (const fc of ['agri', 'defense', 'trade']) {
          const b = $(`btn-vassal-focus-${fc}`);
          b.dataset.sid = s.id;
          b.classList.toggle('active', foc === fc);
        }
        const tribPreviewEl = $('vassal-tribute-preview');
        if (tribPreviewEl) {
          const tb = sim.computeVassalSeasonalTribute(s);
          const extraTxt = `${tb.wood > 0 ? ` · +${tb.wood} 木石` : ''}${tb.copper > 0 ? ` · +${tb.copper} 金铜` : ''}`;
          const focusDesc = foc === 'trade' ? '（通商财+85%）' : (foc === 'defense' ? '（筑防+木·兵+30%）' : '（农耕粮+35%）');
          const statusNote = tb.grain === 0
            ? '缺粮免缴'
            : (tb.grainReduced ? '余粮少缴' : '足额缴纳');
          tribPreviewEl.textContent = `本季实缴：+${tb.grain}/${tb.nominalGrain} 粮 · +${tb.wealth} 财${extraTxt} ${focusDesc} ｜ 存粮 ${tb.grainStock} − 两季留粮 ${tb.grainReserve} = 余粮 ${tb.grainSurplus}（${statusNote}）`;
        }
        const upgrade = sim.canUpgradeVassal(s);
        const upgradeBtn = $('btn-vassal-upgrade');
        upgradeBtn.dataset.sid = s.id;
        upgradeBtn.disabled = !upgrade.ok;
        upgradeBtn.textContent = upgrade.next ? '🏗 赐资代升（升至 T' + upgrade.next.tier + '）' : '已达最高等阶';
        $('vassal-upgrade-checklist').textContent = upgradeVassalLabel(upgrade);
        if (lastVassalLevySid !== s.id) {
          lastVassalLevySid = s.id;
          customVassalArcherCount = 0;
        }
        const levyBaseChk = actorsMgr.canLevyVassalMilitia(s.id, { archerCount: 0 });
        const vassalMaxMen = levyBaseChk.actualGain || 0;
        const vassalArcherUnlocked = Boolean((s.tier || 1) >= 3);
        customVassalArcherCount = vassalArcherUnlocked
          ? Math.max(0, Math.min(vassalMaxMen, Math.round(Number(customVassalArcherCount) || 0)))
          : 0;
        const levyChk = actorsMgr.canLevyVassalMilitia(s.id, { archerCount: customVassalArcherCount });
        const vSplitBox = $('vassal-draft-split-box');
        if (vSplitBox) {
          vSplitBox.hidden = vassalMaxMen <= 0 || levyChk.yearDone || levyChk.refuseLevy || levyChk.fullCap;
          vSplitBox.classList?.toggle('is-locked', !vassalArcherUnlocked);
        }
        const vSplitLbl = $('vassal-split-label');
        if (vSplitLbl) {
          vSplitLbl.textContent = vassalArcherUnlocked
            ? `前排 ${levyChk.frontCount} / 弓箭手 ${levyChk.archerCount}`
            : `前排 ${vassalMaxMen} · T3解锁弓手`;
        }
        const vRange = $('vassal-archer-range');
        const vInput = $('vassal-archer-input');
        if (vRange) {
          vRange.min = '0';
          vRange.max = String(vassalArcherUnlocked ? vassalMaxMen : 0);
          vRange.value = String(customVassalArcherCount);
          vRange.disabled = !vassalArcherUnlocked;
        }
        if (vInput) {
          vInput.min = '0';
          vInput.max = String(vassalArcherUnlocked ? vassalMaxMen : 0);
          vInput.disabled = !vassalArcherUnlocked;
          if (typeof document === 'undefined' || document.activeElement !== vInput) {
            vInput.value = String(customVassalArcherCount);
          }
        }
        const vHint = $('vassal-archer-hint');
        if (vHint) {
          vHint.textContent = vassalArcherUnlocked
            ? (customVassalArcherCount > 0
              ? `本次弓箭手另耗主邑 ${levyChk.woodCost} 木石 / ${levyChk.wealthCost} 财`
              : '拖动配比弓箭手（每名另耗主邑 3 木石 / 2 财）')
            : '该属邑需升至 T3 垒壁大鄙方可编练弓箭手';
        }
        const levyBtn = $('btn-vassal-levy');
        levyBtn.dataset.sid = s.id;
        levyBtn.disabled = !levyChk.ok;
        levyBtn.title = levyChk.ok
          ? `于【${s.name}】征召前排 ${levyChk.frontCount} + 弓手 ${levyChk.archerCount}（忠心-6）`
          : levyChk.msg;
        levyBtn.textContent = levyChk.yearDone
          ? `⚔ 本年已从【${s.name}】征发过协军`
          : (levyChk.refuseLevy
              ? `⚔ 忠心/好感(${det.loyalty})<40 离心拒应征`
              : (levyChk.fullCap
                  ? `⚔ 已达人口兵力上限（${levyChk.deployed}/${levyChk.maxCap}人）`
                  : (levyChk.archerResShort
                      ? `⚔ 主邑资财不足（需 ${levyChk.woodCost}木石/${levyChk.wealthCost}财）`
                      : (levyChk.archerCount > 0
                          ? `⚔ 征召【${s.name}】前排${levyChk.frontCount}+弓${levyChk.archerCount}（忠心-6）`
                          : `⚔ 征召【${s.name}】+${levyChk.actualGain}名协军（本邑立旗·忠心-6）`))));
        $('vassal-manage-note').textContent = det.isKin
          ? '宗亲分邑是附庸，占附庸名额，不占直属名额；可通过下方双向迁户。'
          : `外姓附庸计入总名额（当前 ${sim.getVassalSlotsUsed()}/${sim.getMaxVassalsCap()}）；可通过下方双向迁户互济民口，勿长期重赋致忠心跌破 40。`;
        const vDisbandBtn = $('btn-vassal-disband');
        if (vDisbandBtn) {
          const vassalUnits = actorsMgr.actors.filter((u) => (
            u.faction === 'player'
            && u.role === 'player_army'
            && !u.isPatrolGuard
            && !u.campaignId
            && !actorsMgr._isAllianceUnitLocked(u)
            && actorsMgr._matchSourceSid(u.originSettlementId || u.sourceSettlementId, s.id)
          ));
          const totalVassalMen = vassalUnits.reduce((sum, u) => sum + Math.max(0, u.hp || 0), 0);
          const idleVassalMen = vassalUnits
            .filter((u) => !actorsMgr.isActorInCombat(u.id) && !u.deployedInCombatId)
            .reduce((sum, u) => sum + Math.max(0, u.hp || 0), 0);
          vDisbandBtn.hidden = totalVassalMen <= 0;
          vDisbandBtn.dataset.sid = s.id;
          vDisbandBtn.disabled = sim.phase !== 'playing' || idleVassalMen <= 0;
          vDisbandBtn.textContent = idleVassalMen > 0
            ? `🌾 遣散【${s.name}】在外协军（${idleVassalMen}人）`
            : `🌾 【${s.name}】协军交战中暂不可遣散`;
          vDisbandBtn.title = idleVassalMen > 0
            ? `遣散【${s.name}】未交战在外协军（共 ${idleVassalMen} 人），释还该邑兵额`
            : '交战中协军须待战局结束后方可遣散';
        }
        const directBtn = $('btn-administer-direct');
        directBtn.hidden = false;
        const directCheck=sim.canDirectlyAdministerVassal(s.id);
        directBtn.disabled=!directCheck.ok;
        directBtn.title=directCheck.msg || '改设直属将占用一个直属名额，释放一个附庸名额。';
        directBtn.onclick=()=>{const result=sim.administerVassalDirectly(s.id);if(result.ok) renderInspectTab();};
        const vReleaseBtn = $('btn-vassal-release');
        if (vReleaseBtn) {
          const isForeignV = typeof sim.isDirectForeignVassal === 'function' ? sim.isDirectForeignVassal(s) : (!det.isKin);
          vReleaseBtn.hidden = !isForeignV;
          vReleaseBtn.dataset.sid = s.id;
          if (isForeignV) {
            const relPrev = sim.previewReleaseForeignVassal?.(s.id, actorsMgr);
            vReleaseBtn.disabled = false;
            vReleaseBtn.title = relPrev?.ok
              ? `和平解除【${s.name}】附庸关系，释放 1 席名额并享一季停战`
              : (relPrev?.msg || '点击查看解除附庸前置条件');
          }
        }

        const kinTrWrap = $('kin-transfer-wrap');
        if (kinTrWrap) {
          kinTrWrap.hidden = false;
          if (lastTransferTargetSid !== s.id) {
            lastTransferTargetSid = s.id;
            customTransferUserEdited = false;
            customTransferCount = null;
          }
          const psMain = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
          const mainTier = psMain ? (psMain.tier || 1) : 1;
          const trCap = sim.getSeasonalPopTransferCap();
          if ($('kin-transfer-head')) {
            $('kin-transfer-head').textContent = `三、主邑 ↔ ${det.isKin ? '宗支分邑' : '外姓附庸'}双向迁户（T${mainTier} 每季上限 ${trCap} 户 · 耗10粮 · 冷却1季）`;
          }
          const rawKind = $('kin-transfer-kind')?.value;
          const trKind = rawKind === 'serf' ? 'serf' : 'free';
          const pullChk = sim.canTransferKinPopulation(s.id, 'to_main', trKind);
          const pushChk = sim.canTransferKinPopulation(s.id, 'to_branch', trKind);
          const maxPull = pullChk.ok ? pullChk.count : 0;
          const maxPush = pushChk.ok ? pushChk.count : 0;
          const maxTr = Math.max(maxPull, maxPush);

          const trBox = $('transfer-size-box');
          if (maxTr <= 0 || sim.phase !== 'playing') {
            if (trBox) trBox.hidden = true;
            customTransferCount = 0;
          } else {
            if (trBox) trBox.hidden = false;
            if (!customTransferUserEdited || customTransferCount == null) {
              customTransferCount = maxTr;
            }
            customTransferCount = Math.max(1, Math.min(maxTr, Math.round(customTransferCount)));
            const rangeEl = $('transfer-count-range');
            const inputEl = $('transfer-count-input');
            const labelEl = $('transfer-size-label');
            if (rangeEl) {
              rangeEl.min = '1';
              rangeEl.max = String(maxTr);
              rangeEl.value = String(customTransferCount);
            }
            if (inputEl) {
              inputEl.min = '1';
              inputEl.max = String(maxTr);
              if (typeof document === 'undefined' || document.activeElement !== inputEl) {
                inputEl.value = String(customTransferCount);
              }
            }
            if (labelEl) {
              labelEl.textContent = `${customTransferCount} / ${maxTr} 户`;
            }
            const minPreset = maxTr >= 10 ? 5 : 1;
            const halfPreset = Math.max(1, Math.floor(maxTr / 2));
            if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
              document.querySelectorAll('.draft-preset-btn[data-transfer-preset]').forEach((btn) => {
                const pKey = btn.dataset?.transferPreset;
                if (pKey === 'min') {
                  btn.textContent = `少量(${minPreset})`;
                  btn.classList?.toggle('active', customTransferCount === minPreset && minPreset !== maxTr);
                } else if (pKey === 'half') {
                  btn.textContent = `半数(${halfPreset})`;
                  btn.classList?.toggle('active', customTransferCount === halfPreset && halfPreset !== maxTr);
                } else if (pKey === 'max') {
                  btn.textContent = `最大(${maxTr})`;
                  btn.classList?.toggle('active', customTransferCount === maxTr);
                }
              });
            }
          }

          const pullBtn = $('btn-kin-pull');
          const pushBtn = $('btn-kin-push');
          const kindTxt = trKind === 'serf' ? '隶农' : '自由户';
          const targetRoleTxt = det.isKin ? '分邑' : '附庸';
          const pullCountDisp = pullChk.ok ? Math.min(pullChk.count, customTransferCount || pullChk.count) : 0;
          const pushCountDisp = pushChk.ok ? Math.min(pushChk.count, customTransferCount || pushChk.count) : 0;
          pullBtn.dataset.sid = s.id;
          pushBtn.dataset.sid = s.id;
          pullBtn.disabled = !pullChk.ok;
          pullBtn.title = pullChk.ok ? `自【${s.name}】调回 ${pullCountDisp} 户${kindTxt}（当次上限 ${pullChk.count} 户）` : pullChk.msg;
          pullBtn.textContent = pullChk.ok ? `⬅ 迁民实主邑 (+${pullCountDisp}户)` : '⬅ 迁民实主邑 (不可用)';
          pushBtn.disabled = !pushChk.ok;
          pushBtn.title = pushChk.ok ? `自本邑实拨 ${pushCountDisp} 户${kindTxt}援建【${s.name}】（当次上限 ${pushChk.count} 户）` : pushChk.msg;
          pushBtn.textContent = pushChk.ok ? `➡ 拨户援${targetRoleTxt} (+${pushCountDisp}户)` : `➡ 拨户援${targetRoleTxt} (不可用)`;
          const bp = typeof sim._peekKinBranchPop === 'function' ? sim._peekKinBranchPop(s) : sim.ensureKinBranchPop(s);
          const cdTr = (s.transferCooldownSeasons || 0) > 0;
          const mainPopCap = psMain ? sim.getSettlementPopCap(psMain) : 50;
          const subPopCap = sim.getSettlementPopCap(s);
          $('kin-transfer-note').textContent = `主邑 ${sim.totalHouseholds()}/${mainPopCap} 户 ↔ 【${s.name}】${s.households ?? 5}/${subPopCap} 户[宗${bp.core}/姻${bp.inlaw}/外${bp.external || 0}/隶${bp.serf}]${cdTr ? `（调拨冷却余 ${s.transferCooldownSeasons} 季）` : (det.isKin ? '（强干弱枝 · 耗10粮）' : '（互济民口 · 留底≥5户 · 耗10粮）')}`;
          const clearBtn = $('btn-vassal-clear-abandon');
          if (clearBtn) {
            const isForeignV = typeof sim.isDirectForeignVassal === 'function' ? sim.isDirectForeignVassal(s) : (!det.isKin);
            clearBtn.hidden = !isForeignV;
            clearBtn.dataset.sid = s.id;
            if (isForeignV) {
              const caPrev = sim.previewClearAndAbandonVassal?.(s.id, actorsMgr);
              clearBtn.disabled = false;
              clearBtn.textContent = caPrev?.ok
                ? `🏚 迁清并撤邑（迁走全部 ${caPrev.totalHh} 户 · 释放 1 席）`
                : `🏚 迁清并撤邑（余 ${caPrev?.totalHh ?? (s.households || 0)} 户 · 点击查条件）`;
              clearBtn.title = caPrev?.ok
                ? `一次迁走自由户 ${caPrev.freeCount} + 隶农 ${caPrev.serfCount} 户，废弃旧址并释放 1 席名额`
                : (caPrev?.msg || '查看迁清并撤邑条件');
            }
          }
        }
      }

      // 远野/废墟纯血宗亲分封面板
      const wildWrap = $('wild-kin-found-wrap');
      const isWildCandidate = Boolean(sim.phase === 'playing' && (!s || s.is_reserved_slot) && p.kind !== 'tribe' && p.passable);
      wildWrap.hidden = !isWildCandidate;
      if (isWildCandidate) {
        const valChk = sim.previewSettlementFounding(p.id, true, { main: false });
        const affChk = sim.canAffordKinBranch(true);
        const capacity = sim.getSettlementCapacity();
        $('wild-kin-cap-tag').textContent = `在籍 ${capacity.active}/${capacity.limit} · 在途预留 ${capacity.reserved}`;
        const btnWild = $('btn-found-kin-wild');
        btnWild.dataset.tileId = String(p.id);
        btnWild.disabled = !(valChk.ok && affChk.ok);
        $('wild-kin-status').textContent = (!valChk.ok ? `此地不宜分封：${valChk.reason}` : (!affChk.ok ? `资财户籍不足：${affChk.reason}` : `${valChk.reason} 预留领地 ${valChk.area} 面积，可升至 T5。拨 3 宗亲${affChk.sentSerfs ? `+${affChk.sentSerfs} 隶农` : ''}于此立分邑（主邑余 ${sim.totalHouseholds() - (affChk.sentTotal || 3)} 户）！`));
      }

      // 北境戎狄三级营寨交互（散户 / 部落 / 大部落）
      const nomadWrap = $('nomad-interaction-wrap');
      const campIdx = p.kind === 'tribe' ? sim.nomadCamps.findIndex((nc) => !nc.cleared && nc.anchor_id === p.id) : -1;
      nomadWrap.hidden = !(sim.phase === 'playing' && campIdx >= 0);
      if (campIdx >= 0) {
        const nc = sim.nomadCamps[campIdx];
        const nt = sim.getNomadTierInfo(nc);
        const pill = $('nomad-tier-pill');
        pill.textContent = nt.label;
        pill.className = `nomad-tier-pill ${nc.nomadType === 'nomad_great' || nc.tier >= 3 ? 'great' : (nc.nomadType === 'nomad_tribe' || nc.tier === 2 ? 'tribe' : 'band')}`;
        const patron = sim.nomadCamps.find((camp) => camp.id === nc.nomadPledgeId);
        const court = sim.nomadCourt;
        const disputes = court.holderId === nc.id && court.challengeUntilDay
          ? ` · 争位余 ${Math.max(0, court.challengeUntilDay - sim.totalDays)} 日` : '';
        const call = court.holderId === nc.id ? (court.lastCallYear === sim.year ? ' · 本年已举军令' : ' · 本年军令未用') : '';
        const rep = typeof sim.getNomadCampReport === 'function' ? sim.getNomadCampReport(nc) : null;
        const repLine = rep
          ? (rep.known
            ? ` · 存粮 ${rep.grain}（季耗 ${rep.grainNeed} · 可撑 ${rep.seasonsLeft} 季 · 牧产 ${rep.grainProd}） · 近季人口 ${rep.netPop >= 0 ? '+' : ''}${rep.netPop}（自增+${rep.naturalGrowth}/迁+${rep.migrantsIn}/俘+${rep.captivesIn}/散-${rep.refugeesOut}） · ${rep.reasonText}`
            : ` · ${rep.grainText}`)
          : '';
        $('nomad-tier-desc').textContent = nc.cleared ? nt.defText
          : `${nc.cultureLabel ? nc.cultureLabel + ' · ' : ''}${nc.households} 户（待安置 ${nc.unsettledHouseholds}） · ${nomadRiderSummary(nc)}${patron ? ` · 服从${patron.name}` : ''}${disputes}${call}${repLine}`;

        const isBand = nc.nomadType === 'nomad_band' || nc.tier === 1;
        const isGreat = nc.nomadType === 'nomad_great' || nc.tier >= 3;
        const quanrong = nc.branch === 'quanrong';
        $('nomad-quanrong-actions').hidden = !quanrong || nc.cleared;
        const dongshanTrade = sim.isDongshanBorderCamp(nc);
        $('nomad-band-actions').hidden = nc.cleared || ((!isBand && !dongshanTrade) || quanrong);
        $('btn-nomad-subjugate').hidden = !isBand;
        $('nomad-tribe-actions').hidden = isBand || nc.cleared;
        $('nomad-great-actions').hidden = !isGreat || quanrong;
        if (quanrong) {
          $('btn-quanrong-barter').dataset.campIdx = String(campIdx);
          $('btn-quanrong-barter').disabled = nc.lastTradeSeasonKey === `${sim.year}_${sim.seasonIndex}` || sim.resources.grain < 25;
          $('btn-assault-quanrong').dataset.campIdx = String(campIdx);
          $('btn-assault-quanrong').disabled = !pArmy || nc.cleared;
        }

        if (dongshanTrade) {
          $('btn-nomad-barter').dataset.campIdx = String(campIdx);
          $('btn-nomad-barter').disabled = nc.lastTradeSeasonKey === `${sim.year}_${sim.seasonIndex}` || sim.resources.grain < 25;
        }
        if (isBand) {
          const sk = `${sim.year}_${sim.seasonIndex}`;
          $('btn-nomad-barter').dataset.campIdx = String(campIdx);
          $('btn-nomad-barter').disabled = nc.lastTradeSeasonKey === sk || sim.resources.grain < 25;
          $('btn-nomad-subjugate').dataset.campIdx = String(campIdx);
          $('btn-nomad-subjugate').disabled = (nc.subjugateCooldownSeasons || 0) > 0
            || (!(pArmy && pArmy.hp >= 15) && sim.prestige < 60)
            || sim.resources.grain < 20;
        } else {
          const targets = sim.settlements.filter((it) => actorsMgr.canHireNomadRaidAgainst(it));
          const sel = $('nomad-target-select');
          const old = sel.value;
          sel.innerHTML = targets.map((t) => {
            const mDeb = Math.round((sim.getMercDefenseDebuff?.(t.id) || 0) * 100);
            const aDays = sim.getSettlementMercAlertRemainingDays?.(t.id) || 0;
            const tag = `${mDeb > 0 ? ` · 雇防-${mDeb}%` : ''}${aDays > 0 ? ` · 戒备${aDays}日` : ''}`;
            return `<option value="${t.id}">目标：${t.name}${tag}</option>`;
          }).join('');
          if (targets.some((t) => t.id === old)) sel.value = old;
          $('btn-hire-nomad').dataset.campIdx = String(campIdx);
          $('btn-hire-nomad').disabled = targets.length === 0 || sim.resources.grain < (isGreat ? 90 : 60)
            || sim.resources.salt < (isGreat ? 15 : 10);
        }
        if (isGreat) {
          $('btn-nomad-great-bounty').dataset.campIdx = String(campIdx);
          $('btn-nomad-great-bounty').disabled = Boolean(nc.bountyClaimed) || sim.resources.grain < 30 || sim.prestige < 20;
        }
      }

      const atkChk = s ? actorsMgr.canAttackVillage(s.id) : { targetAllowed: false, canExecute: false };
      const canAttackTarget = Boolean(sim.phase === 'playing' && s && atkChk.targetAllowed);
      wrap.hidden = !canAttackTarget;
      renderAssaultApproaches(s,canAttackTarget,atkChk.playerArmy||null,atkChk.attackUnits?.length||0);
      if (!canAttackTarget && s && sim.getRoyalCapitalAttackBlock(s) && sim.phase === 'playing') {
        const info = $('cb-war-warning');
        wrap.hidden = false;
        $('btn-attack-village').hidden = true;
        $('btn-surprise-village').hidden = true;
        $('surprise-war-warning').hidden = true;
        info.hidden = false;
        info.textContent = atkChk.msg;
      }
      if (canAttackTarget) {
        const btn = $('btn-attack-village');
        const surpBtn = $('btn-surprise-village');
        btn.hidden = false;
        surpBtn.hidden = false;
        const warnEl = $('cb-war-warning');
        const surpWarnEl = $('surprise-war-warning');
        const leadArmy = atkChk.playerArmy || pArmy || null;
        const activeUnits = (atkChk.attackUnits && atkChk.attackUnits.length > 0) ? atkChk.attackUnits : (leadArmy ? [leadArmy] : []);
        const isExempt = typeof sim.isWarJustificationExempt === 'function' && sim.isWarJustificationExempt(s);
        const distToTarget = leadArmy ? (sim.bfsGraphDist([leadArmy.provId], false, 4).get(s.anchor_id) ?? 99) : 99;

        btn.dataset.targetSid = s.id;
        btn.dataset.mode = 'formal';
        btn.disabled = !atkChk.ok;

        if (isExempt) {
          if (warnEl) warnEl.hidden = true;
          if (surpWarnEl) surpWarnEl.hidden = true;
          if (surpBtn) {
            surpBtn.hidden = true;
            surpBtn.removeAttribute?.('aria-describedby');
          }
          const isBanditNest = s.kind === 'bandit' || s.id === 'v_zhongzuo';
          btn.textContent = leadArmy
            ? `⚔ ${isBanditNest ? '进攻/清剿' : '进攻'}【${s.name}】`
            : `⚔ ${isBanditNest ? '进攻/清剿' : '进攻'}【${s.name}】（需先征发部队）`;
          btn.title = atkChk.ok ? `${isBanditNest ? '清剿匪巢' : '已交战势力'}：直接攻打，豁免宣战理由与礼法罚` : atkChk.msg;
        } else {
          const formalCheck = sim.evaluateWarJustification(s, { isSurprise: false });
          if (warnEl) {
            warnEl.hidden = false;
            warnEl.className = `cb-badge ${formalCheck.hasCb && !formalCheck.pactBroken ? 'valid' : 'invalid'}`;
            warnEl.textContent = formalCheck.reasonLabel;
          }
          btn.title = !atkChk.ok
            ? atkChk.msg
            : (formalCheck.hasCb && !formalCheck.pactBroken ? '持有正当理由正式宣战：0 威望/稳定/好感惩罚' : `正式宣战预警：${formalCheck.reasonLabel}`);

          btn.textContent = !leadArmy
            ? `⚔️ 进攻【${s.name}】（需先征发部队）`
            : `⚔️ 正式宣战【${s.name}】（隔${distToTarget === 99 ? '>4' : distToTarget}格）`;

          if (surpBtn && surpWarnEl) {
            const showSurpSlot = Boolean(leadArmy && distToTarget <= 2);
            if (!showSurpSlot) {
              surpBtn.hidden = true;
              surpWarnEl.hidden = true;
              surpBtn.removeAttribute?.('aria-describedby');
            } else {
              const surpChk = actorsMgr.canLaunchCloseSurpriseAttack(activeUnits, s);
              const surpWarCheck = sim.evaluateWarJustification(s, { isSurprise: true });
              surpBtn.hidden = false;
              surpBtn.dataset.targetSid = s.id;
              surpBtn.disabled = !atkChk.ok || !surpChk.ok;
              surpBtn.textContent = `⚡ 近距奇袭【${s.name}】（首日攻+20% · 敌士气-12）`;
              surpWarnEl.hidden = false;
              surpWarnEl.className = 'cb-badge invalid';
              if (!surpChk.ok) {
                surpWarnEl.textContent = `🚫 ${surpChk.reason}`;
                surpBtn.title = surpChk.reason;
              } else {
                surpWarnEl.textContent = surpWarCheck.reasonLabel;
                surpBtn.title = surpWarCheck.reasonLabel;
              }
              surpBtn.setAttribute?.('aria-describedby', 'surprise-war-warning');
            }
          }
        }
        const esc = sim.evaluateVillageAttackEscalation(s);
        const hintEl = $('attack-village-hint');
        const gSpec = atkChk.garrisonSpec;
        if (isExempt) {
          hintEl.style.color = '';
          hintEl.textContent = `${s.kind === 'bandit' || s.id === 'v_zhongzuo' ? '山匪据点' : '已翻红敌对聚落'}（守军 ${gSpec ? `${gSpec.expectedHp} 人 · ${gSpec.fortLabel}` : '敌军据守'}）：直接进攻或清剿，不计任何宣战/奇袭礼法惩罚。`;
        } else if (atkChk.isMajorCity && gSpec) {
          hintEl.style.color = '#ff7b6b';
          hintEl.textContent = `${gSpec.riskLabel}｜守军 ${gSpec.expectedHp} 人 · ${gSpec.fortLabel}｜攻此大城国都本体将致其全境及直辖鄙全面翻红征讨！`;
        } else {
          hintEl.style.color = '';
          hintEl.textContent = esc.mode === 'direct_hostile'
            ? `⚠ 核心警告：【${s.name}】乃【${esc.parentName}】直辖近郊村！一旦动兵或奇袭，即刻触发【${esc.parentName}】全面翻红并遣大军征讨！`
            : esc.reason === 'nominal_protection'
              ? `虚封口头庇护村：受【${esc.parentName}】名义庇护，攻伐此村不惊动上邦、不引发大城庇护探查，破寨后可二选一处置（纳为外姓附庸 / 破村掳口实主邑）。`
              : `远方中立鄙村 / 垒壁大鄙${gSpec ? `（守军 ${gSpec.expectedHp} 人 · ${gSpec.fortLabel}）` : ''}：无大城直辖连坐，克城破寨后可择「纳为外姓附庸 / 破村掳口实主邑」（不可直接空降宗亲）。`;
        }
      }
    }

    let assaultChoice = { siteId:null, ids:[], hover:null, path:[] };

    function siegeLaneEffects(l) {
      const percent = n => Math.round(100*(n||0));
      if (l.breachOpen) return '缺口已开（城未破） · 城墙压制 0%／守军士气缓冲 0%';
      return '城墙压制 '+percent(l.wallReduction)+'%／守军士气缓冲 '+percent(l.defenderMoraleReduction)+'%';
    }

    function renderAssaultApproaches(site, show, army = null, unitCount = 0) {
      const panel=$(sim.spectatorMode?'spectator-siege-approach-panel':'siege-approach-panel');
      if(!panel)return;
      const known=Boolean(show && site && !site.is_reserved_slot && site.kind!=='bandit' &&
        (sim.spectatorMode || sim.isExplored(site.anchor_id)));
      if(!known){
        panel.hidden=true;
        renderer.siegeApproachOverlay=null;
        if(!site || site.id!==assaultChoice.siteId) assaultChoice={siteId:null,ids:[],hover:null,path:[]};
        return;
      }
      if(assaultChoice.siteId!==site.id)assaultChoice={siteId:site.id,ids:[],hover:null,path:[]};
      const fronts=actorsMgr.getSettlementAssaultFronts(site);
      const legal=fronts.filter(f=>f.pass);
      const frontLimit=actorsMgr.getSettlementAssaultFrontLimit(site);
      const maxChoice=Math.min(frontLimit,unitCount,legal.length);
      assaultChoice.ids=assaultChoice.ids.filter(id=>legal.some(f=>f.id===id)).slice(0,maxChoice);
      panel.hidden=false;
      const ex=actorsMgr.combats.find(c=>c.isVillageAttack&&c.targetSettlement?.id===site.id);
      const busy=new Map(actorsMgr._getSiegeLaneSummary(ex||{}).map(f=>[f.id,f]));
      panel.innerHTML='<header><span>攻城方向</span><span>'+legal.length+' 面可攻 · 同时最多 '+Math.min(frontLimit,legal.length)+' 面</span></header>'+
        '<div class="siege-approach-list">'+fronts.map(f=>{
          const lane=busy.get(f.id);
          const marching=army&&actorsMgr.actors.some(u=>u.faction==='player'&&u.targetAttackSettlementId===site.id
            && f.entryTiles.includes((u.path?.length===1 ? u.provId : u.path?.at(-2))));
          const status=lane ? '交战中' : marching ? '赶赴中' : f.pass ? '可进攻' : '仅可封锁';
          const selected=assaultChoice.ids.includes(f.id);
          const title=selected?(assaultChoice.ids[0]===f.id?'主攻 · ':'侧攻 · '):'';
          return '<button type="button" class="siege-approach-btn '+(f.pass?'':'siege-closed')+'" data-siege-front="'+f.id+
            '" aria-pressed="'+selected+'">'+title+f.label+' ｜ '+status+
            (f.pass?' ｜ 正面 '+(lane?.width ?? f.width)+' 人':' ｜ '+f.reason)+(lane?' ｜ '+siegeLaneEffects(lane):'')+'</button>';
        }).join('')+'</div><small>'+(maxChoice>0?
        '点进路标到地图；每个方向至少需要一支部队。未选则按原路线进军。':
        (sim.spectatorMode?'点击方向，在地图上查看入口。':'点击方向，在地图上查看入口；选中部队后可指定进攻方向。'))+'</small>';
      renderer.siegeApproachOverlay={siteId:site.id,anchorId:site.anchor_id,fronts,chosen:[...assaultChoice.ids],
        hover:assaultChoice.hover,path:assaultChoice.path};
      for(const button of panel.querySelectorAll('[data-siege-front]'))button.onclick=()=>{
        const front=fronts.find(f=>f.id===Number(button.dataset.siegeFront));
        if(!front)return;
        assaultChoice.hover=front.id;
        assaultChoice.path=[];
        if(front.pass && army){
          const path=army.provId===front.tileId?[]:actorsMgr.findPathAStar(army.provId,front.tileId,Boolean(army.chariot),{
            avoidTiles:new Set([site.anchor_id]),strictAvoid:true,avoidGoalToo:true
          });
          if(path?.length||army.provId===front.tileId)assaultChoice.path=[army.provId,...path,site.anchor_id];
        }
        if(front.pass&&maxChoice>0){
          if(assaultChoice.ids.includes(front.id))assaultChoice.ids=assaultChoice.ids.filter(id=>id!==front.id);
          else if(assaultChoice.ids.length<maxChoice)assaultChoice.ids.push(front.id);
          else assaultChoice.ids.splice(maxChoice-1,1,front.id);
        }
        renderAssaultApproaches(site,show,army,unitCount);
        renderer.render(performance.now()/1000,0);
      };
    }

    function categorizeChronicleLine(line) {
      if (/[战攻袭截降破匪兵胜败甲戈]/.test(line)) return 'war';
      if (/[汛涝饥灾溃塌瘟旱]/.test(line)) return 'disaster';
      if (/[盟贡宗封使婚好交恶附庸]/.test(line)) return 'diplomacy';
      if (/[粮盐商工路木矿田财]/.test(line)) return 'economy';
      return 'all';
    }

    function renderChronicleDrawer() {
      const list = $('chronicle-history-list');
      if (!list || !uiPrefs.chronicleExpanded) return;
      const items = (sim.events || []).slice(0, 20).filter((line) => (
        chronicleFilter === 'all' || categorizeChronicleLine(line) === chronicleFilter
      ));
      list.innerHTML = items.length > 0
        ? items.map((line) => `<div class="chronicle-history-item">${line}</div>`).join('')
        : '<div class="chronicle-history-item">暂无该类别近期纪事。</div>';
    }

    function renderRailBadges() {
      const govBadge = $('rail-badge-govern');
      const polBadge = $('rail-badge-policy');
      const techBadge = $('rail-badge-tech');
      const used = (sim.labor?.farm || 0) + (sim.labor?.water || 0) + (sim.labor?.craft || 0) + (sim.labor?.guard || 0)
        + (sim.labor?.road || 0) + (sim.labor?.trade || 0) + (sim.labor?.salt || 0) + (sim.labor?.recon || 0) + (sim.labor?.patrol || 0);
      const lockedOcc = sim.expeditionLaborLocked || 0;
      const freeHh = Math.max(0, sim.totalHouseholds() - used - lockedOcc);
      const govAlert = sim.phase === 'playing' && ((sim.resources.salt || 0) < 20 || (sim.resources.grain || 0) < 120 || sim.floodPeakActive || freeHh > 0);
      const polAlert = sim.phase === 'playing' && ((sim.stability || 0) < 42 || (sim.policyCooldowns?.relief <= 0 && sim.stability < 55));
      const refugeeCount = sim.phase === 'playing' && typeof actorsMgr.getRefugeeReliefTargets === 'function'
        ? actorsMgr.getRefugeeReliefTargets().length : 0;
      const govReason = [];
      if (freeHh > 0) govReason.push(`空闲民夫 ${freeHh} 户`);
      if (refugeeCount > 0) govReason.push(`待接济流民 ${refugeeCount} 队`);
      if ((sim.resources.salt || 0) < 20) govReason.push('食盐偏紧');
      if ((sim.resources.grain || 0) < 120) govReason.push('公仓粮紧');
      if (sim.floodPeakActive) govReason.push('夏汛洪峰过境');

      const pendingWarInvites = (!spectator && sim.phase === 'playing' && typeof sim.getPendingPlayerWarInvitations === 'function')
        ? sim.getPendingPlayerWarInvitations()
        : [];
      const polReason = [];
      if (pendingWarInvites.length > 0) polReason.push(`待决参战邀约 ${pendingWarInvites.length} 件`);
      if ((sim.stability || 0) < 42) polReason.push('稳定偏低');
      if (sim.policyCooldowns?.relief <= 0 && (sim.stability || 0) < 55) polReason.push('可开仓赈济');
      if (sim.canFoundState?.().ok && !sim.playerState?.founded) polReason.push('可筑城称国');

      const techReady = sim.phase === 'playing' && !sim.tech?.activeTechId && (sim.tech?.pool || 0) > 0;
      const techReason = techReady ? ['有待分科技点数待选主研'] : [];

      const govShow = sim.phase === 'playing' && (govAlert || refugeeCount > 0);
      const polShow = sim.phase === 'playing' && (polAlert || polReason.length > 0);
      if (govBadge) { govBadge.hidden = !govShow; govBadge.title = govReason.join(' · '); }
      if (polBadge) { polBadge.hidden = !polShow; polBadge.title = polReason.join(' · '); }
      if (techBadge) { techBadge.hidden = !techReady; techBadge.title = techReason.join(' · '); }

      const setDot = (dotId, tabBtnId, show, reasonArr, isAlert) => {
        const dot = $(dotId);
        const tabBtn = $(tabBtnId);
        if (dot) {
          dot.hidden = !show;
          dot.classList?.toggle('is-alert', Boolean(isAlert));
          dot.title = show ? reasonArr.join(' · ') : '';
        }
        if (tabBtn) {
          const baseName = { 'tab-btn-govern': '治邑', 'tab-btn-policy': '礼政', 'tab-btn-tech': '格物', 'tab-btn-inspect': '方舆' }[tabBtnId] || '';
          tabBtn.title = show ? `${baseName}（${reasonArr.join(' · ')}）` : baseName;
        }
      };
      setDot('tab-dot-govern', 'tab-btn-govern', govShow, govReason, (sim.resources.salt || 0) < 20 || (sim.resources.grain || 0) < 120 || sim.floodPeakActive);
      setDot('tab-dot-policy', 'tab-btn-policy', polShow, polReason, (sim.stability || 0) < 42 || pendingWarInvites.length > 0);
      setDot('tab-dot-tech', 'tab-btn-tech', techReady, techReason, false);
      setDot('tab-dot-inspect', 'tab-btn-inspect', false, [], false);
    }

    function renderChronicleAndModals() {
      const banditNotice = actorsMgr.getBanditExtortionNotice();
      $('bandit-extortion-modal').hidden = !banditNotice;
      if (banditNotice) {
        $('bandit-extortion-detail').textContent = `${banditNotice.troops} 名劫匪逼近【${banditNotice.target.name}】核心三格，索要钱粮。`;
        $('bandit-extortion-terms').textContent = `交 ${banditNotice.wealth} 财、${banditNotice.grain} 粮 · 稳定 -4 · 停袭 30 日`;
        $('bandit-extortion-pay').disabled = !banditNotice.affordable;
      }

      const notice = actorsMgr.getProtectedAttackNotice();
      const protectionModal = $('protected-attack-modal');
      protectionModal.hidden = !notice;
      if (notice) {
        const demand = actorsMgr.getProtectedAttackDemand(notice);
        $('protected-attack-detail').textContent = `${notice.aggressorName}进攻受我方庇护的${notice.villageName}，请裁决。`;
        $('protected-attack-demand-preview').textContent = `索赔 ${demand.wealth} 财、${demand.grain} 粮。若对方拒赔，即获 360 日正当宣称。`;
      }
      renderMoneyRecruit();
      const latestEv = sim.events[0] || '【序幕】河东山川如故，静候立社定邦。';
      $('event-ticker').textContent = latestEv;
      $('event-sub-ticker').textContent = sim.events[1] || '提示：官道（金虚线）巡逻提速+35%；他方算子箭头标示下一步去向。';
      if (latestEv !== lastAnnouncedEventText) {
        lastAnnouncedEventText = latestEv;
        if (/(洪峰|战败|破寨|克城|灭顶|殉职|坍塌|合龙)/.test(latestEv) && (!sim.lastToast || sim.lastToast.id === lastSeenToastId)) {
          showBriefToast(latestEv, 4200);
        }
      }
      renderChronicleDrawer();
      renderRailBadges();

      const th = actorsMgr.pendingThreat;
      const threatModal = $('threat-modal');
      if (th) {
        threatModal.hidden = false;
        $('threat-kicker').textContent = `烽火告警 · 猎户急报敌迫近 ${th.settlement.name} ${th.dist} 格 · 时间已暂停`;
        $('threat-title').textContent = `敌部【${th.enemy.name}】逼近村界！`;
        $('threat-desc').textContent = th.unbribable
          ? `【${th.enemy.name}】（${th.enemy.hp}人）奉北地王庭联合南掠军令压境，绝不接受花钱消灾或纳粮赎买！请宗主即刻决断迎战或固守：`
          : `村外猎户斥候于【${th.prov?.name || '近郊'}】窥见 ${th.enemy.name}（${th.enemy.hp}人），已飞奔回村告警。请宗主调兵迎敌，或闭栅固守：`;
        const bribeBtn = $('threat-opt-bribe');
        if (bribeBtn) {
          const canPay = actorsMgr.canPayNomadVillageProtection(th.settlement, th.enemy);
          bribeBtn.hidden = !canPay;
          bribeBtn.disabled = !canPay;
        }
      } else {
        threatModal.hidden = true;
      }

      const pev = actorsMgr.pendingProtectorEvent;
      const pModal = $('protector-modal');
      if (pev) {
        pModal.hidden = false;
        $('protector-kicker').textContent = `宗主庇护 · 解邑遣使探查吞并【${pev.settlement.name}】 · 时间已暂停`;
        $('protector-title').textContent = `【解邑】遣使探查兼并【${pev.settlement.name}】之事`;
        $('protector-desc').textContent = `我宗既已兼并同受【解邑】庇护的【${pev.settlement.name}】，村猎奔报解邑宗庭。鉴于我宗尚属小村，解邑暂不直接交恶，特遣使者临境探查：奉上 ${pev.bribeWealth} 财税钱贿赂可结束探查；若拒交贿赂（当前余财 ${sim.resources.wealth}），对方将严词警告，再犯即直接交恶！`;
        $('protector-bribe-desc').textContent = sim.resources.wealth >= pev.bribeWealth
          ? `提交 ${pev.bribeWealth} 财货物打点使者（当前余 ${sim.resources.wealth} 财），结束本次探查，维持【解邑】蓝色友好`
          : `公仓财货不足（需 ${pev.bribeWealth} 财，当前仅 ${sim.resources.wealth} 财），难以贿赂`;
      } else {
        pModal.hidden = true;
      }

      const pq = actorsMgr.pendingConquest;
      const cModal = $('conquest-modal');
      renderConquestAward(pq);
      if (pq && pq.settlement && !(mode === 'test' && pq.settlement.id === 'v_linjin')) {
        cModal.hidden = false;
        const cs = pq.settlement;
        const curV = sim.getVassalSlotsUsed();
        const capV = sim.getMaxVassalsCap();
        const survHh = Number.isFinite(pq.survivingHouseholds)
          ? pq.survivingHouseholds
          : Math.max(0, Math.round(Number(cs.households) || 0));
        const preHh = Number.isFinite(pq.preSiegeHouseholds)
          ? pq.preSiegeHouseholds
          : (Number.isFinite(cs.preSiegeHouseholds) ? cs.preSiegeHouseholds : survHh);
        const lostHh = Number.isFinite(pq.siegeLostHouseholds)
          ? pq.siegeLostHouseholds
          : Math.max(0, preHh - survHh);
        const p = sim.computeRazePlunderPreview(cs);

        $('conquest-title').textContent = `已破【${cs.name}】，请定战后处置`;
        const canShowMigration = renderCapitalRelocationOption('conquest-opt-capital', 'conquest-capital-desc', cs.id, { capture: true });
        const holdBtn = $('conquest-opt-hold-town');
        if (holdBtn) {
          holdBtn.hidden = !sim.isCapitalTown(cs);
          holdBtn.disabled = sim.getDirectHoldings().length >= sim.getMaxDirectHoldingsCap();
          holdBtn.title = holdBtn.disabled ? '直属名额已满' : '设为直属城邑，不占附庸名额';
        }
        $('conquest-desc').textContent = `战前 ${preHh} 户 · 此役战损 -${lostHh} 户 · 现存 ${p.survivingHouseholds} 户。可纳为外姓附庸，或夷平掳口${canShowMigration ? '；也可先保留城邑，待有空位再迁都，或直接迁宗立邑' : '（不可直接派宗亲接管外姓败村）'}。`;
        const enslaveDescEl = $('conquest-enslave-desc');
        if (enslaveDescEl) {
          const serfHtml = p.overflowSerfs > 0
            ? `实纳 <strong>+${p.admittedSerfs} 户隶农</strong>（超主邑上限 ${p.overflowSerfs} 户折 <strong>+${p.overflowRansomWealth} 财</strong>）`
            : `男丁充 <strong>+${p.admittedSerfs} 户隶农</strong>`;
          const refHtml = p.fleeingRefugees >= 2 ? `、余众 <strong>${p.fleeingRefugees} 户</strong>流散逃荒` : '';
          enslaveDescEl.innerHTML = `拆毁除籍释放空位（全图乡聚 -1），按战后现存 ${p.survivingHouseholds} 户实算：${serfHtml}、女口入<strong>纳室广嗣 +${p.capturedConcubinePool} 储备</strong>（逐季育本族自由户），实额抄没 <strong>+${p.lootGrain}粮 / +${p.lootWealthBase}财 / +${p.lootSalt}盐</strong>${refHtml}（威望 -8）。`;
        }
        $('conquest-cap-info').textContent = `直属 ${sim.getDirectHoldings().length}/${sim.getMaxDirectHoldingsCap()} · 附庸 ${curV}/${capV} · 主邑现 ${sim.totalHouseholds()} 户（空额 ${p.popRoom} 户）· 粮 ${Math.round(sim.resources.grain)}`;
        $('conquest-opt-vassal').disabled = curV >= capV;
        $('conquest-opt-vassal').title = curV >= capV ? `外姓附庸已满（${curV}/${capV}），请升阶主邑或择「破村掳口」` : '纳为外姓附庸，留村岁贡';
      } else {
        cModal.hidden = true;
      }

      const pmv = actorsMgr.pendingMajorVictory;
      const mvModal = $('major-victory-modal');
      if (mvModal) {
        if (pmv && pmv.settlement) {
          mvModal.hidden = false;
          renderCapitalRelocationOption('major-victory-capital', 'major-victory-capital-desc', pmv.settlement.id);
          $('major-victory-title').textContent = `已克国都【${pmv.settlement.name}】！解池盐利归于我宗！`;
          $('major-victory-stats').textContent = `+${pmv.saltGain || 80} 盐 · +${pmv.wealthGain || 180} 财 · +${pmv.grainGain || 220} 粮 · 威望 +${pmv.prestigeNet || 0} · 每季解池盐利 +25`;
        } else {
          mvModal.hidden = true;
        }
      }

      const warInvDock = $('war-invite-todo-dock');
      if (warInvDock) {
        const pendingInvs = (!spectator && sim.phase === 'playing' && typeof sim.getPendingPlayerWarInvitations === 'function')
          ? sim.getPendingPlayerWarInvitations()
          : [];
        if (pendingInvs.length > 0) {
          const topInv = pendingInvs[0];
          const remDays = Math.max(0, (topInv.deadlineDay || sim.totalDays) - (sim.totalDays || 1));
          warInvDock.hidden = false;
          if ($('war-invite-todo-badge')) $('war-invite-todo-badge').textContent = `邀约 ${pendingInvs.length}`;
          if ($('war-invite-todo-headline')) $('war-invite-todo-headline').textContent = `${topInv.inviterName} · ${topInv.title}`;
          if ($('war-invite-todo-caret')) $('war-invite-todo-caret').textContent = `余 ${remDays} 日 · 打开 ▸`;
          const btnTodo = $('btn-war-invite-todo');
          if (btnTodo) btnTodo.dataset.inviteId = topInv.id;
        } else {
          warInvDock.hidden = true;
        }
      }

      const dynModal = $('dynamic-event-modal');
      const dynEv = eventEngine.pendingEvent;
      if (dynEv && mode !== 'test') {
        dynModal.hidden = false;
        const ev = dynEv.event;
        const tgt = dynEv.targetSettlement;
        const qCount = eventEngine.eventQueue ? eventEngine.eventQueue.length : 0;
        const extraPendingInv = Math.max(0, (sim.getPendingPlayerWarInvitations?.().length || 0) - (dynEv.isWarInvitation ? 1 : 0));
        $('dyn-ev-kicker').textContent = `${eventEngine.getCategoryLabel(ev.category)}${tgt ? ` · 涉【${tgt.name}】` : ''}${(qCount + extraPendingInv) > 0 ? ` · 另有 ${qCount + extraPendingInv} 件待决` : ''} · 时间已暂停`;
        $('dyn-ev-title').textContent = ev.title;
        $('dyn-ev-id').textContent = ev.id;
        const descEl = $('dyn-ev-desc');
        if (descEl) {
          descEl.style.whiteSpace = dynEv.isWarInvitation ? 'pre-line' : '';
          descEl.textContent = ev.desc;
        }
        const deferBtn = $('dyn-ev-defer-btn');
        if (deferBtn) deferBtn.hidden = !dynEv.isWarInvitation;
        const choicesEl = $('dyn-ev-choices');
        const hasValid = eventEngine.hasAnyValidChoice(ev);
        let html = (ev.choices || []).map((ch, idx) => {
          const reqChk = eventEngine.checkChoiceReq(ch);
          const affChk = eventEngine.checkChoiceAffordable(ev, ch);
          const canPick = reqChk.ok && affChk.ok;
          const tags = eventEngine.formatEffectsPreview(ch.effects, ev);
          const reqTag = ch.req ? ` [${reqChk.label}]` : '';
          const affTag = !affChk.ok ? ` [不足: ${affChk.missing.join('·')}]` : '';
          return `
            <button class="choice-btn" type="button" data-dyn-choice="${idx}" ${canPick ? '' : 'disabled'} title="${!canPick ? (reqChk.ok ? affChk.msg : reqChk.label) : ''}">
              <b>${ch.label}${reqTag}${affTag}</b>
              <small>${ch.desc || ''}</small>
              ${tags.length > 0 ? `<span class="dyn-effect-tags">${tags.map((t) => `<span class="dyn-eff-pill">${t}</span>`).join('')}</span>` : ''}
            </button>
          `;
        }).join('');
        if (!hasValid) {
          html += `
            <button class="choice-btn" type="button" data-dyn-choice="fallback">
              <b>资粮竭蹶 · 暂罢其议</b>
              <small>当前公仓余资或家主四维不足以行上方诸策，谨择暂罢（无奖赏亦不越界白嫖）。</small>
            </button>
          `;
        }
        choicesEl.innerHTML = html;
        choicesEl.querySelectorAll('[data-dyn-choice]').forEach((btn) => {
          btn.addEventListener('click', () => {
            audio.unlock();
            const rawIdx = btn.dataset.dynChoice === 'fallback' ? 'fallback' : Number(btn.dataset.dynChoice);
            const r = eventEngine.resolveChoice(rawIdx);
            if (!r.ok && r.msg) sim.pushEvent(r.msg);
            refreshAll();
          });
        });
      } else {
        dynModal.hidden = true;
      }

      const fwModal = $('flood-warning-modal');
      if (fwModal) {
        const pw = sim.pendingFloodWarning;
        if (pw) {
          fwModal.hidden = false;
          $('flood-warn-title').textContent = `第 ${pw.year} 年春水情预警 · 今夏预计 ${pw.plannedFloodLevel} 级洪峰`;
          $('flood-warn-desc').textContent = pw.exposed
            ? `主邑水距 ${pw.waterDist} 格（易泛区），今夏预计来袭 ${pw.plannedFloodLevel} 级洪峰！当前抗洪 Lv.${pw.curDefLv}，须达 Lv.${pw.needDefLv}（调拨水利民夫 ≥ ${pw.needWaterHh} 户${pw.needTech ? ` · 且须点亮${pw.needTech}` : ''}）方可周全护田保口；若缺口 ≥ 2 级恐致当季颗粒无收、民户损散六成！`
            : `主邑水距 ${pw.waterDist} 格，今夏河谷预计出现 ${pw.plannedFloodLevel} 级洪峰；虽非近河首冲，仍须防备低洼漫溢及夏汛中后期河谷道路断航。`;
          const affected = pw.caravans || [];
          const caravanPanel = $('flood-warn-caravans');
          caravanPanel.replaceChildren?.();
          for (const caravan of affected) {
            const row = document.createElement('div');
            row.textContent = `${caravan.name} · 途经${caravan.location || '预计漫水路段'}`;
            if (caravan.canRecall) {
              const button = document.createElement('button');
              button.type = 'button';
              button.className = 'npc-btn';
              button.textContent = '召回商队';
              button.addEventListener('click', () => {
                const ok = actorsMgr.recallFloodExposedCaravan(caravan.id);
                showBriefToast(ok ? '商队已折返。' : '商队当前无法折返。');
                caravan.canRecall = false;
                refreshAll();
              });
              row.appendChild(button);
            }
            caravanPanel.appendChild(row);
          }
        } else {
          fwModal.hidden = true;
        }
      }

      const modal = $('combat-modal');
      const pill = $('combat-minimized-pill');
      const combats = (actorsMgr.combats || []).filter((combat) => (!combat.historicalWarId && !combat.isNpcNomadField) || sim.isVisible(combat.prov?.id));
      const c = combats.find((combat) => combat.id === actorsMgr.focusedCombatId) || combats[0];
      if (!c || combats.length === 0) {
        if (modal) modal.hidden = true;
        if (pill) pill.hidden = true;
        return;
      }
      if (!actorsMgr.combatDrawerOpen) {
        if (modal) modal.hidden = true;
        if (pill) {
          pill.hidden = false;
          pill.textContent = `⚔ 交战中 (${combats.length}场 · ${c.prov?.name || ''} 第${c.day}日 · 点击观战)`;
        }
        return;
      }
      if (pill) pill.hidden = true;
      if (modal) modal.hidden = false;

      const tabsRow = $('combat-tabs-row');
      if (tabsRow) {
        if (combats.length > 1) {
          tabsRow.hidden = false;
          tabsRow.innerHTML = combats.map((cb) => (
            `<button type="button" class="combat-tab-btn ${cb.id === c.id ? 'active' : ''}" data-focus-combat="${cb.id}">⚔ ${cb.prov?.name || cb.id} (D${cb.day})</button>`
          )).join('');
          tabsRow.querySelectorAll('[data-focus-combat]').forEach((b) => {
            b.addEventListener('click', () => {
              audio.unlock();
              actorsMgr.focusedCombatId = b.dataset.focusCombat;
              audio.play('click');
              refreshAll();
            });
          });
        } else {
          tabsRow.hidden = true;
          tabsRow.innerHTML = '';
        }
      }

      const width = c.combatWidth || actorsMgr.getCombatTerrainWidth(c.prov);
      const resP = Math.max(0, (c.player?.hp || 0) - width);
      const resE = Math.max(0, (c.enemy?.hp || 0) - width);
      $('combat-loc').textContent = `${c.prov.name}（${c.tRow['地形区块']}） · 大地图实时交锋`;
      $('combat-title').textContent = `${c.player.name} VS ${c.enemy.name}`;
      $('combat-day').textContent = c.day <= 1 ? '开战 · 未交锋' : '已交锋 '+(c.day-1)+' 轮';
      const laneUI=$('combat-siege-approaches');
      if(laneUI){
        const fronts=actorsMgr._getSiegeLaneSummary(c);
        const opening=c.openingBattleStats;
        laneUI.hidden=!fronts.length&&!opening;
        laneUI.textContent=[opening?'开战时：攻 '+opening.player[0]+' 人／士气 '+opening.player[1]+' · 守 '+opening.enemy[0]+' 人／士气 '+opening.enemy[1]:'',
          ...fronts.map(l=>l.label+'（宽 '+l.width+'）攻方 '+l.player+' 人／士气 '+(l.playerMorale??'—')+' '+l.playerState+
            ' ｜ 守方 '+l.enemy+' 人／士气 '+(l.enemyMorale??'—')+' '+l.enemyState+
            ' · '+siegeLaneEffects(l) +
            (c.historicalSiegeHost ? ' · 攻寨军在阵 '+(l.specialistsFront||0)+' 人（城墙压制抵消 '+Math.round((l.specialistOffset||0)*100)+' 个百分点）'
              +(l.breachOpen ? '' : ' · 破垣 '+(l.worksDays||0)+'/3') : ''))].filter(Boolean).join('　•　');
      }
      const cBanner = $('combat-crossing-banner');
      if (cBanner) {
        if ((c.crossingMod ?? 1.0) < 0.99 && c.crossingNote) {
          cBanner.hidden = false;
          cBanner.className = `crossing-debuff-banner ${(c.crossingMod ?? 1) >= 0.5 ? 'boat' : ''}`;
          cBanner.textContent = c.crossingNote;
        } else {
          cBanner.hidden = true;
        }
      }
      const pMorSpec = typeof actorsMgr.getMoraleCombatMultipliers === 'function'
        ? actorsMgr.getMoraleCombatMultipliers(c.player.morale)
        : { label: '常规', atkMult: 1, defTakenMult: 1 };
      const eMorSpec = typeof actorsMgr.getMoraleCombatMultipliers === 'function'
        ? actorsMgr.getMoraleCombatMultipliers(c.enemy.morale)
        : { label: '常规', atkMult: 1, defTakenMult: 1 };
      const pUnits = c.playerUnits || [];
      const firstPu = pUnits[0];
      const primaryAct = firstPu ? actorsMgr.actors.find((a) => a.id === firstPu.id) : null;
      const combatLeaderId = firstPu?.leaderId ?? primaryAct?.leaderId ?? null;
      const combatLeaderSpec = typeof actorsMgr.computeUnitMoraleSpec === 'function'
        ? actorsMgr.computeUnitMoraleSpec(c.player.unitKey, combatLeaderId, Boolean(c.player.isPatrolGuard && c.player.patrolMode !== 'campaign'))
        : { leaderBonusLabel: '无将领 (+0)' };
      const formationBadges = ['player', 'enemy'].map((side) => {
        const cover = actorsMgr.getFormationCoverage(c, side);
        if (!cover.back) return '';
        const label = side === 'player' ? '我军' : '敌军';
        const exposed = cover.normal < 1 || cover.flank < 1;
        return `<span class="c-badge${exposed ? ' formation-exposed' : ''}">${label}前 ${cover.front}／后 ${cover.back} · 步弓 ${Math.round(100 * cover.normal)}%／侧袭 ${Math.round(100 * cover.flank)}%${exposed ? ' · 漏防，后排承伤' : ''}</span>`;
      }).join('');
      $('combat-modifiers').innerHTML = `
        ${formationBadges}
        <span class="c-badge">将领加成：${combatLeaderSpec.leaderBonusLabel}</span>
        <span class="c-badge">步卒倍率 ×${c.tRow['轻步兵战力倍率']}</span>
        <span class="c-badge">战车适应：${c.prov.chariot_forbidden ? '禁绝战车' : `×${c.tRow['战车战力倍率'] ?? 1.0}`}</span>
        <span class="c-badge">正面宽 ${width}</span>
        <span class="c-badge">我军士气「${pMorSpec.label}」攻×${pMorSpec.atkMult.toFixed(2)} 损×${pMorSpec.defTakenMult.toFixed(2)}</span>
        ${c.ambushTriggered ? '<span class="c-badge">伏击先手：首日攻+35%</span>' : ''}
        ${c.surpriseTriggered ? '<span class="c-badge">近距奇袭：首日攻+35% 敌士气-20</span>' : ''}
        ${c.assaultState?.player?.queued ? '<span class="c-badge formation-exposed">我军全军突击（本回合：攻+20% 前排承伤+25%）</span>' : ''}
        ${c.assaultState?.enemy?.queued ? '<span class="c-badge formation-exposed">敌军全军突击（本回合：攻+20% 前排承伤+25%）</span>' : ''}
        ${actorsMgr.getSiegeMoraleResilience?.(c, 'enemy')?.active ? '<span class="c-badge">守城抗溃（守方）：城防与前排完好，战损士气-20%</span>' : ''}
        ${actorsMgr.getSiegeMoraleResilience?.(c, 'player')?.active ? '<span class="c-badge">守城抗溃（我方）：城防与前排完好，战损士气-20%</span>' : ''}
        ${sim.fortifySeasonsLeft > 0 ? '<span class="c-badge">闭栅减伤：伤亡-28%</span>' : ''}
      `;
      const widthLineEl = $('combat-width-line');
      if (widthLineEl) {
        const faces=actorsMgr._getSiegeLaneSummary(c);
        const engagedP=faces.reduce((n,f)=>n+f.player,0),engagedE=faces.reduce((n,f)=>n+f.enemy,0);
        widthLineEl.textContent = faces.length
          ? '攻面 '+faces.length+' / 2 ｜ 攻方阵中 '+engagedP+' / 未在阵 '+Math.max(0,c.player.hp-engagedP)+
            ' · 守方阵中 '+engagedE+' / 未在阵 '+Math.max(0,c.enemy.hp-engagedE)
          : '正面交战宽度：'+width+' 人 ｜ 我军前线 '+Math.min(c.player.hp,width)+' / 后备 '+resP+
            ' · 敌军前线 '+Math.min(c.enemy.hp,width)+' / 后备 '+resE;
      }

      $('c-p-name').textContent = `我军 · ${c.player.name}${describeHistoricalSiegeHost(actorsMgr.actors.find(a => a.id === c.player.id) || c.player)}`;
      $('c-p-hp').textContent = `${c.player.hp} / ${c.player.maxHp} 人`;
      $('c-p-hp-bar').style.width = `${Math.max(0, (c.player.hp / Math.max(1, c.player.maxHp)) * 100)}%`;
      $('c-p-mor').textContent = `${c.player.morale} / ${c.player.maxMorale} (攻×${pMorSpec.atkMult.toFixed(2)}·损×${pMorSpec.defTakenMult.toFixed(2)})`;
      $('c-p-mor-bar').style.width = `${Math.max(0, (c.player.morale / Math.max(1, c.player.maxMorale)) * 100)}%`;
      const pUnitsEl = $('c-p-units');
      if (pUnitsEl) {
        const pu = c.playerUnits || [{ name: c.player.name, contributeHp: c.player.hp }];
        pUnitsEl.innerHTML = pu.map((u) => `• ${u.name}(原${u.contributeHp}人)`).join('<br>');
      }

      $('c-e-name').textContent = `敌军 · ${c.enemy.name}${describeHistoricalSiegeHost(actorsMgr.actors.find(a => a.id === c.enemy.id) || c.enemy)}`;
      $('c-e-hp').textContent = `${c.enemy.hp} / ${c.enemy.maxHp} 人`;
      $('c-e-hp-bar').style.width = `${Math.max(0, (c.enemy.hp / Math.max(1, c.enemy.maxHp)) * 100)}%`;
      $('c-e-mor').textContent = `${c.enemy.morale} / ${c.enemy.maxMorale} (攻×${eMorSpec.atkMult.toFixed(2)}·损×${eMorSpec.defTakenMult.toFixed(2)})`;
      $('c-e-mor-bar').style.width = `${Math.max(0, (c.enemy.morale / Math.max(1, c.enemy.maxMorale)) * 100)}%`;
      const eUnitsEl = $('c-e-units');
      if (eUnitsEl) {
        const eu = c.enemyUnits || [{ name: c.enemy.name, contributeHp: c.enemy.hp }];
        eUnitsEl.innerHTML = eu.map((u) => `• ${u.name}(原${u.contributeHp}人)`).join('<br>');
      }

      const autonomous = spectator || Boolean(c.isNpcNomadField || c.historicalWarId || actorsMgr._campaignFor(c.campaignId)?.sponsorId);
      const holdElig = typeof actorsMgr.getHoldPassEligibility === 'function'
        ? actorsMgr.getHoldPassEligibility(c, 'player')
        : { ok: false, reasonCode: 'no_combat', kind: null, label: '', msg: '不可用' };
      const activeStance = (c.stance === 'hold' && holdElig.ok) ? 'hold' : 'steady';
      document.querySelectorAll('.cmd-btn[data-stance]').forEach((btn) => {
        const isHoldBtn = btn.dataset.stance === 'hold';
        btn.classList.toggle('active', activeStance === btn.dataset.stance);
        btn.disabled = autonomous || (isHoldBtn && !holdElig.ok);
        if (isHoldBtn) {
          btn.title = autonomous
            ? (c.historicalWarId ? '交战诸侯自主指挥' : '发兵属邑自行指挥')
            : holdElig.msg;
        }
      });
      const holdHint = $('combat-hold-hint');
      if (holdHint) {
        if (autonomous) {
          holdHint.textContent = c.historicalWarId ? '诸侯自主指挥' : '属邑自行指挥';
        } else if (holdElig.ok) {
          holdHint.textContent = `${holdElig.label} · 攻-20% 伤-40%`;
        } else if (holdElig.reasonCode === 'siege_attacker') {
          holdHint.textContent = '不可用：主动攻城方';
        } else if (holdElig.reasonCode === 'attacker_forbidden') {
          holdHint.textContent = '不可用：仅防守方可用';
        } else if (holdElig.reasonCode === 'not_bridge_attack') {
          holdHint.textContent = '不可用：非隔桥来攻';
        } else {
          holdHint.textContent = '不可用：须守深林/山地/桥';
        }
      }
      const assaultBtn = $('btn-combat-assault');
      const assaultHint = $('combat-assault-hint');
      if (assaultBtn) {
        const aStatus = typeof actorsMgr.getAllOutAssaultStatus === 'function'
          ? actorsMgr.getAllOutAssaultStatus(c, 'player')
          : { ok: false, reasonCode: 'no_combat', msg: '不可用', used: false, queued: false, extraMoraleCap: 8 };
        assaultBtn.classList.toggle('active', Boolean(aStatus.queued));
        assaultBtn.classList.toggle('assault-armed', Boolean(aStatus.queued));
        assaultBtn.classList.toggle('assault-used', Boolean(aStatus.used && !aStatus.queued));
        assaultBtn.disabled = autonomous || !aStatus.ok;
        assaultBtn.title = autonomous
          ? (c.historicalWarId ? '交战诸侯自主指挥' : '发兵属邑自行指挥')
          : aStatus.msg;
        if (assaultHint) {
          if (autonomous) {
            assaultHint.textContent = c.historicalWarId ? '诸侯自主指挥' : '属邑自行指挥';
          } else if (aStatus.queued) {
            assaultHint.textContent = '本回合生效(攻+20%/前排伤+25%)';
          } else if (aStatus.used) {
            assaultHint.textContent = '本场已用(不可刷新)';
          } else if (aStatus.reasonCode === 'low_morale') {
            assaultHint.textContent = `士气须≥60(现${aStatus.morale})`;
          } else if (aStatus.reasonCode === 'front_depleted') {
            assaultHint.textContent = `前排须≥${aStatus.minFrontHp}(现${aStatus.frontHp})`;
          } else {
            assaultHint.textContent = `-8士气 攻+20% 前排伤+25% 压≤${aStatus.extraMoraleCap}`;
          }
        }
      }
      const retBtn = $('btn-combat-retreat');
      const retHint = $('combat-retreat-hint');
      if (retBtn) {
        const locked = (c.day || 1) <= 3;
        retBtn.disabled = locked || autonomous;
        if (retHint) {
          retHint.textContent = c.historicalWarId ? '交战诸侯指挥' : autonomous ? '发兵属邑自行指挥'
            : locked ? `前3日锁死(余${Math.max(1, 4 - (c.day || 1))}日)` : '弃10%兵脱战撤离';
        }
      }
      $('combat-log').innerHTML = (c.logs || []).map((l) => `<div>• ${l}</div>`).join('');
    }

    function renderForecast() {
      const dock = $('forecast-dock');
      if (sim.phase === 'founding') {
        dock.hidden = true;
        return;
      }
      dock.hidden = false;
      const ev = sim.getUpcomingMajorEvent(eventEngine);
      const urgKey = `${ev.urgency}:${ev.title}`;
      if (ev.urgency === 'danger' && urgKey !== lastForecastUrgencyKey) {
        lastForecastUrgencyKey = urgKey;
        if (forecastCollapsed) {
          forecastCollapsed = false;
          if (forecastAutoTimer) clearTimeout(forecastAutoTimer);
          forecastAutoTimer = setTimeout(() => {
            forecastAutoTimer = null;
            if (!uiPrefs.forecastCollapsed) return;
            forecastCollapsed = true;
            renderForecast();
          }, 5000);
        }
      } else if (ev.urgency !== 'danger') {
        lastForecastUrgencyKey = urgKey;
      }
      const tgl = $('btn-forecast-toggle');
      tgl.className = `forecast-toggle ${ev.urgency}`;
      tgl.setAttribute('aria-expanded', String(!forecastCollapsed));
      $('forecast-badge').textContent = ev.badge;
      $('forecast-headline').textContent = ev.title;
      const doneCnt = Array.isArray(ev.tips) ? ev.tips.filter((t) => t.done).length : 0;
      const totCnt = Array.isArray(ev.tips) ? ev.tips.length : 0;
      $('forecast-caret').textContent = forecastCollapsed ? `备战 (${doneCnt}/${totCnt}) ▸` : '收起 ▾';

      const card = $('forecast-card');
      card.hidden = forecastCollapsed;
      $('forecast-timing').textContent = ev.timing;
      $('forecast-history').textContent = ev.history;

      const tabNames = { govern: '赴治邑', policy: '赴礼政', inspect: '看方舆' };
      $('forecast-tips').innerHTML = ev.tips.map((t) => `
        <div class="fc-tip ${t.done ? 'done' : 'todo'}">
          <span>${t.done ? '✔' : '○'} ${t.text}</span>
          <button class="fc-tip-go" type="button" data-go-tab="${t.tab}">${tabNames[t.tab] || '前往'}</button>
        </div>
      `).join('');
      $('forecast-tips').querySelectorAll('[data-go-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          const goTab = btn.dataset.goTab;
          const tipTxt = btn.closest?.('.fc-tip')?.textContent || '';
          let goSub = null;
          if (goTab === 'govern') goSub = /修路|升阶|筑城/.test(tipTxt) ? 'build' : 'labor';
          else if (goTab === 'policy') goSub = /征|兵|甲/.test(tipTxt) ? 'draft' : 'decrees';
          else if (goTab === 'inspect') goSub = 'military';
          navigateTo({ tab: goTab, subtab: goSub, withSound: true });
        });
      });
    }

    // ======================== V7.4 非阻塞「宗社初立 · 五步引路」新手引导 ========================
    const clearTutorialHighlights = () => {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      document.querySelectorAll('.tut-pulse-target').forEach((el) => {
        el.classList?.remove('tut-pulse-target');
      });
    };

    const getTutorialSnapshot = () => {
      const ps = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      const founded = sim.phase !== 'founding' && Boolean(ps);
      const farmOk = founded && (sim.labor?.farm || 0) >= 1;
      const scoutCount = (sim.labor?.recon || 0) >= 1;
      const autoScoutOn = actorsMgr.actors.some((a) => a.faction === 'player' && a.role === 'player_scout' && a.autoExplore);
      const reconAutoOk = scoutCount && autoScoutOn;
      const winterOk = tutWinterTouched || Boolean(sim.winterLaborTarget && sim.winterLaborTarget !== 'craft');

      const saltGuide = typeof sim.getSaltGuidanceStatus === 'function'
        ? sim.getSaltGuidanceStatus(actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_scout') || null)
        : null;
      const tradeOk = founded && (
        Boolean(saltGuide?.tradeDelivered)
        || Boolean(sim.flags?.saltMonopolyBroken)
      );
      const saltExpOk = founded && (
        Boolean(sim.bitterSaltUnlocked) && (sim.labor?.salt || 0) >= 1
      );

      const ap = ps && ps.anchor_id ? sim.provById.get(ps.anchor_id) : null;
      const wd = ap && typeof sim.getProvWaterDist === 'function' ? sim.getProvWaterDist(ap) : 2;
      const floodExposed = Boolean((ap?.floodMaxLevel || 0) >= 1 || ap?.flood_prone);
      const curStepIdx = Math.max(0, Math.min(5, Math.floor(Number(uiPrefs.tutorialStep) || 0)));
      if (curStepIdx >= 3 && tutWaterBaseline === null && founded) {
        tutWaterBaseline = sim.labor?.water || 0;
      }
      const effWaterBase = tutWaterBaseline !== null ? tutWaterBaseline : (sim.labor?.water || 0);
      const waterRaised = curStepIdx >= 3 && founded && (sim.labor?.water || 0) >= Math.max(1, effWaterBase + 1);
      const floodDefOk = curStepIdx >= 3 && founded && (ps?.floodDefenseLv || 0) >= 1;
      const waterSafeConfirm = curStepIdx >= 3 && founded && !floodExposed && tutWaterChecked;
      const waterExposedCheck = curStepIdx >= 3 && founded && floodExposed && tutWaterChecked && (sim.labor?.water || 0) >= 1;

      const corpsList = typeof actorsMgr.getActiveCorpsList === 'function'
        ? actorsMgr.getActiveCorpsList({ includeDeployed: true })
        : [];
      const levyOk = founded && corpsList.some((c) => !c.isPatrolGuard && (c.totalHp || 0) > 0);
      const leaderOk = founded && corpsList.some((c) => Boolean(c.leaderId));

      return [
        {
          id: 'found',
          title: '第 1 步 · 择水立社',
          desc: '选址看「距水 1–2 格」：临河沃土高产需防汛，2 格台地稳健避涝；点击大地图高亮空地立社建村。',
          done: founded,
          chips: [{ text: '择水立社建村', done: founded }],
          highlights: [],
          actions: [],
        },
        {
          id: 'farm_recon_winter',
          title: '第 2 步 · 力农探雾与冬闲托管',
          desc: '于「治邑」保留农耕人力、派 1 户斥候/猎户并设定「冬闲副业去向」，再于「方舆」开启自动探雾。',
          done: farmOk && reconAutoOk && winterOk,
          chips: [
            { text: '保留农耕', done: farmOk },
            { text: '派猎户+自动探雾', done: reconAutoOk },
            { text: '设冬闲去向', done: winterOk },
          ],
          highlights: (!farmOk || !scoutCount || !winterOk)
            ? [currentTab !== 'govern' ? '#tab-btn-govern' : null, !scoutCount ? '#labor-row-recon' : (!winterOk ? '#labor-prefs-bar' : null)]
            : [currentTab !== 'inspect' ? '#tab-btn-inspect' : null, '#btn-auto-scout'],
          actions: [
            (!farmOk || !scoutCount || !winterOk)
              ? { id: 'tut-go-govern', label: '赴治邑调度', primary: true, tab: 'govern', subtab: 'labor', targetId: !scoutCount ? 'labor-row-recon' : 'labor-prefs-drawer', expandIds: !winterOk ? ['labor-prefs-drawer'] : [] }
              : { id: 'tut-go-inspect', label: '赴方舆自动探雾', primary: true, tab: 'inspect', subtab: 'military', targetId: 'btn-auto-scout' },
          ],
        },
        {
          id: 'salt_supply',
          title: '第 3 步 · 寻盐开炉或购盐入库',
          desc: sim.bitterSaltUnlocked && (sim.labor?.salt || 0) < 1
            ? '已发现盐碱滩！请赴「治邑·人力」为「煎熬苦盐」分配至少 1 户开炉产盐。'
            : (sim.scoutExpedition?.type === 'salt'
              ? `民夫正在荒滩寻盐途中（余 ${Math.max(1, sim.scoutExpedition.finishDay - sim.totalDays)} 日），期间可安排行商购盐周转。`
              : '盐是必需物资。请于「方舆·军政」遣民夫「荒滩寻盐」并在解锁后分配煎盐人力，或安排行商实际购盐入库。'),
          done: tradeOk || saltExpOk,
          chips: [
            { text: sim.bitterSaltUnlocked ? '分配煎盐 ≥1 户' : '寻盐解锁并开炉煎盐（或）', done: saltExpOk },
            { text: '行商实际购盐入库', done: tradeOk },
          ],
          highlights: sim.bitterSaltUnlocked && (sim.labor?.salt || 0) < 1
            ? [currentTab !== 'govern' ? '#tab-btn-govern' : '#labor-row-salt']
            : [
                currentTab === 'inspect' ? '#btn-exp-salt' : '#tab-btn-inspect',
                currentTab !== 'govern' ? '#tab-btn-govern' : '#lb-trade',
              ],
          actions: sim.bitterSaltUnlocked && (sim.labor?.salt || 0) < 1
            ? [{ id: 'tut-go-salt-labor', label: '治邑配煎盐人力', primary: true, tab: 'govern', subtab: 'labor', targetId: 'labor-row-salt' }]
            : [
                { id: 'tut-go-salt-exp', label: '方舆荒滩寻盐', primary: true, tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt' },
                { id: 'tut-go-trade', label: '治邑加派行商购盐', primary: false, tab: 'govern', subtab: 'labor', targetId: 'lb-trade' },
              ],
        },
        {
          id: 'flood_prep',
          title: '第 4 步 · 筑堤备汛',
          desc: floodExposed
            ? `本村距水较近（距水 ${wd} 格），须于春季在「治邑·人力」加派水利防灾人力提升抗洪等级，防夏汛减产。`
            : `本村居高避涝（距水 ${wd} 格台地），仍可于左上查看汛兆或在「治邑·人力」加派水利防灾以稳御外洼。`,
          done: floodDefOk || waterRaised || waterSafeConfirm || waterExposedCheck,
          chips: [
            {
              text: floodExposed ? '加派水利/升抗洪Lv' : '核查安全线或加派水利',
              done: floodDefOk || waterRaised || waterSafeConfirm || waterExposedCheck,
            },
          ],
          highlights: [
            '#btn-forecast-toggle',
            currentTab === 'govern' ? 'button[data-labor="water"][data-delta="1"]' : '#tab-btn-govern',
          ],
          actions: [
            { id: 'tut-go-water', label: '赴治邑设水利', primary: floodExposed, tab: 'govern', subtab: 'labor', targetId: 'labor-row-water' },
            ...(!floodExposed ? [{ id: 'tut-confirm-safe', label: '确认台地免涝', primary: true, confirmSafe: true }] : []),
          ],
        },
        {
          id: 'levy_commander',
          title: '第 5 步 · 征兵挂帅与外拓',
          desc: '于「礼政·征募」征发首支乡勇，并点开底部军团卡将家主委任入将领槽；右键敌村显朱红攻势路径，点选他村可于「方舆」招安或生衅。',
          done: levyOk && leaderOk,
          chips: [
            { text: '征发首支乡勇', done: levyOk },
            { text: '委任家主入将领槽', done: leaderOk },
          ],
          highlights: !levyOk
            ? [currentTab !== 'policy' ? '#tab-btn-policy' : '#act-raise-army']
            : ['#commander-dock', '.leader-slot-btn'],
          actions: !levyOk
            ? [{ id: 'tut-go-levy', label: '赴礼政征募', primary: true, tab: 'policy', subtab: 'draft', targetId: 'act-raise-army' }]
            : [{ id: 'tut-focus-cmd', label: '去底部军团委任将领', primary: true, focusCmd: true }],
        },
      ];
    };

    const syncTutorialState = () => {
      const steps = getTutorialSnapshot();
      let step = Math.max(0, Math.min(5, Math.floor(Number(uiPrefs.tutorialStep) || 0)));

      if (!uiPrefs.tutorialDismissed && !uiPrefs.tutorialCompleted && !tutReviewActive) {
        while (step < steps.length && steps[step].done) {
          step += 1;
          if (step === 3 && tutWaterBaseline === null) {
            tutWaterBaseline = sim.labor?.water || 0;
          }
        }
        if (step !== uiPrefs.tutorialStep) {
          uiPrefs.tutorialStep = step;
          audio.setUiPref?.('tutorialStep', step);
        }
        if (step >= steps.length) {
          uiPrefs.tutorialCompleted = true;
          audio.setUiPref?.('tutorialCompleted', true);
          const doneMsg = '【宗社初立】五步引路已尽数完成，纵横河东乱世由此启程！';
          sim.pushEvent(doneMsg);
          showBriefToast(doneMsg, 4800);
        }
      }
      return { steps, step };
    };

    function renderSaltGuideCard() {
      const card = $('salt-guide-card');
      if (!card || typeof sim.getSaltGuidanceStatus !== 'function') return;
      if (spectator || sim.phase !== 'playing') {
        card.hidden = true;
        return;
      }
      const pScout = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_scout') || null;
      const sg = sim.getSaltGuidanceStatus(pScout);
      if (!sg.showBanner) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      const dismissButton = $('btn-salt-guide-dismiss');
      if (dismissButton) dismissButton.hidden = sg.stage === 'shortage';
      const titleEl = $('salt-guide-title');
      const descEl = $('salt-guide-desc');
      const actEl = $('salt-guide-actions');
      if (titleEl) titleEl.textContent = sg.title || '食盐引导';
      if (descEl) descEl.textContent = sg.desc || '';
      if (!actEl) return;

      const btns = [];
      if (sg.stage === 'shortage') {
        btns.push({ label: '安排行商购盐周转', primary: true, tab: 'govern', subtab: 'labor', targetId: 'lb-trade' });
        btns.push(sg.boilUnlocked
          ? { label: '调配煎盐人力', tab: 'govern', subtab: 'labor', targetId: 'labor-row-salt' }
          : { label: '查看荒滩寻盐', tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt' });
      } else if (sg.stage === 'found_need_labor') {
        btns.push({ label: '去治邑配煎盐人力', primary: true, tab: 'govern', subtab: 'labor', targetId: 'labor-row-salt' });
      } else if (sg.stage === 'in_progress') {
        btns.push({ label: '查看寻盐进度', primary: false, tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt' });
        btns.push({ label: '安排行商购盐周转', primary: true, tab: 'govern', subtab: 'labor', targetId: 'lb-trade' });
      } else if (sg.stage === 'result_followup') {
        if (sg.lastResult?.choiceMade !== 'gift_jieyi') {
          btns.push({ label: sg.cooldownSeasons > 0 ? `荒滩寻盐(冷却${sg.cooldownSeasons}季)` : '再次荒滩寻盐', primary: sg.cooldownSeasons <= 0 && Boolean(sg.expStatus?.ok), tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt' });
        }
        btns.push({ label: '行商购盐周转', primary: sg.lastResult?.choiceMade === 'gift_jieyi' || sg.cooldownSeasons > 0, tab: 'govern', subtab: 'labor', targetId: 'lb-trade' });
      } else if (sg.stage === 'unmet') {
        if (sg.unmetKind === 'labor' || sg.unmetKind === 'grain') {
          btns.push({ label: sg.unmetKind === 'grain' ? '去治邑看口粮/农耕' : '去治邑调配民夫', primary: true, tab: 'govern', subtab: 'labor', targetId: 'lb-farm' });
        }
        btns.push({ label: '查看荒滩寻盐', primary: false, tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt' });
        btns.push({ label: '购盐周转', primary: false, tab: 'govern', subtab: 'labor', targetId: 'lb-trade' });
      } else {
        btns.push({ label: '去荒滩寻盐', primary: true, tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt' });
        btns.push({ label: '行商购盐周转', primary: false, tab: 'govern', subtab: 'labor', targetId: 'lb-trade' });
      }

      actEl.innerHTML = btns.map((b, i) => (
        `<button type="button" class="npc-btn ${b.primary ? 'gold' : ''}" data-sg-idx="${i}">${b.label}</button>`
      )).join('');
      actEl.querySelectorAll('[data-sg-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = btns[Number(btn.dataset.sgIdx)];
          if (!item) return;
          audio.unlock();
          navigateTo({ tab: item.tab, subtab: item.subtab, targetId: item.targetId, withSound: true });
        });
      });
    }

    function renderTutorialDock() {
      const dock = $('tutorial-dock');
      const { steps, step } = syncTutorialState();
      clearTutorialHighlights();
      if (!dock) return;

      const visible = !uiPrefs.tutorialDismissed && !uiPrefs.tutorialCompleted && step < steps.length;
      dock.hidden = !visible;
      if (!visible) return;

      const cur = steps[step];
      const collapsed = Boolean(uiPrefs.tutorialCollapsed);
      dock.classList?.toggle('is-collapsed', collapsed);
      const colBtn = $('btn-tut-collapse');
      if (colBtn) {
        colBtn.textContent = collapsed ? '▸' : '▾';
        colBtn.setAttribute('aria-expanded', String(!collapsed));
      }
      if ($('tut-badge')) $('tut-badge').textContent = tutReviewActive ? '重温引路' : '五步引路';
      if ($('tut-progress-num')) $('tut-progress-num').textContent = `第 ${step + 1}/5 步`;
      if ($('tut-title')) $('tut-title').textContent = cur.title;
      if ($('tut-desc')) $('tut-desc').textContent = cur.desc;

      if ($('tut-dots')) {
        $('tut-dots').innerHTML = steps.map((st, idx) => {
          const cls = idx < step || st.done ? 'tut-dot done' : (idx === step ? 'tut-dot active' : 'tut-dot');
          return `<span class="${cls}"></span>`;
        }).join('');
      }
      if ($('tut-checklist')) {
        $('tut-checklist').innerHTML = cur.chips.map((ch) => (
          `<span class="tut-chip ${ch.done ? 'done' : ''}">${ch.done ? '✔' : '○'} ${ch.text}</span>`
        )).join('');
      }

      const actionsEl = $('tut-actions');
      if (actionsEl) {
        const btns = [...(cur.actions || [])];
        if (tutReviewActive) {
          btns.push({
            id: 'tut-review-next',
            label: step < steps.length - 1 ? '下一条 ▸' : '完成重温',
            primary: false,
            reviewNext: true,
          });
        }
        actionsEl.innerHTML = btns.map((b) => (
          `<button type="button" class="tut-act-btn ${b.primary ? 'primary' : ''}" id="${b.id}" data-tut-act="${b.id}">${b.label}</button>`
        )).join('');
        actionsEl.querySelectorAll?.('[data-tut-act]')?.forEach((btn) => {
          btn.addEventListener('click', () => {
            audio.unlock();
            audio.play('click');
            const act = btns.find((x) => x.id === btn.dataset.tutAct);
            if (!act) return;
            if (act.tab) {
              navigateTo({ tab: act.tab, subtab: act.subtab || null, targetId: act.targetId || null, expandIds: act.expandIds || [], withSound: false });
            } else if (act.confirmSafe) {
              tutWaterChecked = true;
              refreshAll();
            } else if (act.focusCmd) {
              const firstLeaderBtn = typeof document.querySelector === 'function' ? document.querySelector('#commander-dock .leader-slot-btn') : null;
              firstLeaderBtn?.focus?.();
            } else if (act.reviewNext) {
              if (step + 1 < steps.length) {
                uiPrefs.tutorialStep = step + 1;
                audio.setUiPref?.('tutorialStep', uiPrefs.tutorialStep);
              } else {
                tutReviewActive = false;
                uiPrefs.tutorialCompleted = true;
                uiPrefs.tutorialStep = steps.length;
                audio.setUiPref?.('tutorialStep', steps.length);
                audio.setUiPref?.('tutorialCompleted', true);
              }
              refreshAll();
            }
          });
        });
      }

      if (!collapsed && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
        for (const sel of cur.highlights || []) {
          if (!sel) continue;
          const targetEl = document.querySelector(sel);
          if (targetEl && !targetEl.hidden && !targetEl.disabled) {
            targetEl.classList?.add('tut-pulse-target');
          }
        }
      }
    }

    const restartTutorial = () => {
      const wasCompleted = Boolean(uiPrefs.tutorialCompleted);
      tutWinterTouched = false;
      tutSaltExpTriggered = false;
      tutWaterChecked = false;
      tutWaterBaseline = null;
      uiPrefs.tutorialDismissed = false;
      uiPrefs.tutorialCollapsed = false;
      uiPrefs.tutorialCompleted = false;
      uiPrefs.tutorialStep = 0;
      tutReviewActive = wasCompleted;
      audio.setUiPref?.('tutorialDismissed', false);
      audio.setUiPref?.('tutorialCollapsed', false);
      audio.setUiPref?.('tutorialCompleted', false);
      audio.setUiPref?.('tutorialStep', 0);
      refreshAll();
    };

    renderer.edgeScrollEnabled = audio.edgeScrollEnabled;
    renderer.edgeMargin = audio.edgeMargin ?? 56;
    renderer.edgeSpeedMult = audio.edgeSpeedMult ?? 1.0;

    function syncSettingsUi() {
      const s = audio.getSettings();
      $('set-bgm-vol').value = String(Math.round(s.bgmVolume * 100));
      $('set-bgm-val').textContent = `${Math.round(s.bgmVolume * 100)}%`;
      $('set-bgm-toggle').textContent = s.bgmEnabled ? '开启' : '静音';
      $('set-bgm-toggle').classList.toggle('active', s.bgmEnabled);

      $('set-sfx-vol').value = String(Math.round(s.sfxVolume * 100));
      $('set-sfx-val').textContent = `${Math.round(s.sfxVolume * 100)}%`;
      $('set-sfx-toggle').textContent = s.sfxEnabled ? '开启' : '关闭';
      $('set-sfx-toggle').classList.toggle('active', s.sfxEnabled);

      renderer.edgeScrollEnabled = s.edgeScrollEnabled;
      renderer.edgeMargin = s.edgeMargin ?? 56;
      renderer.edgeSpeedMult = s.edgeSpeedMult ?? 1.0;
      $('set-edge-toggle').textContent = s.edgeScrollEnabled ? '已开启' : '已关闭';
      $('set-edge-toggle').classList.toggle('active', s.edgeScrollEnabled);
      if ($('set-edge-margin')) $('set-edge-margin').value = String(renderer.edgeMargin);
      if ($('set-edge-margin-val')) $('set-edge-margin-val').textContent = `${renderer.edgeMargin}px`;
      if ($('set-edge-speed')) $('set-edge-speed').value = String(Math.round(renderer.edgeSpeedMult * 100));
      if ($('set-edge-speed-val')) $('set-edge-speed-val').textContent = `${renderer.edgeSpeedMult.toFixed(1)}×`;
      const tutStateEl = $('set-tutorial-state');
      if (tutStateEl) {
        if (uiPrefs.tutorialCompleted) tutStateEl.textContent = '状态：已完成（共 5 步）';
        else if (uiPrefs.tutorialDismissed) tutStateEl.textContent = '状态：已跳过（可点右侧重开）';
        else tutStateEl.textContent = `状态：进行中（第 ${Math.min(5, (uiPrefs.tutorialStep || 0) + 1)}/5 步）`;
      }
    }

    function saveSlot(slotKey = '1', quiet = false) {
      const slotLabel = slotKey === 'auto' ? '季末自动档' : `存档槽 ${slotKey}`;
      try {
        const key = saveKey(slotKey);
        const payload = {
          sim: sim.exportState(),
          actors: actorsMgr.exportActorsState(),
          events: eventEngine.exportState(),
          warLedger: ledger?.export() || null,
          companion: campaign?.export() || null,
        };
        const store = window.HedongStorage || window.localStorage;
        const savedOk = store.setItem(key, JSON.stringify(payload));
        if (savedOk === false) {
          if (!quiet) {
            sim.emitToast(`保存失败：「${slotLabel}」磁盘写入失败，原存档槽未更新，新进度已暂存本地恢复备份。`);
            sim.pushEvent(`【存档写入失败】「${slotLabel}」桌面磁盘写入未成功，原槽内容未覆盖，新进度已保留恢复备份。`);
            audio.play('alarm');
            renderSaveSlots();
          }
          return false;
        }
        if (!quiet) {
          sim.pushEvent(`【宗社存档】已保存卷宗至「${slotLabel}」（第 ${sim.year} 年）。`);
          audio.play('click');
          renderSaveSlots();
        }
        return true;
      } catch (_err) {
        if (!quiet) {
          sim.emitToast(`保存异常：「${slotLabel}」未能写入磁盘，原槽未更新。`);
        }
        return false;
      }
    }

    function loadSlot(slotKey = '1') {
      let backup = null;
      const prevSpeed = sim.speed;
      const prevLastNonZeroSpeed = sim.lastNonZeroSpeed;
      try {
        const store = window.HedongStorage || window.localStorage;
        const raw = store.getItem(saveKey(slotKey));
        if (!raw) return false;
        const payload = JSON.parse(raw);
        if (
          !payload || typeof payload !== 'object'
          || !payload.sim || typeof payload.sim !== 'object'
          || Boolean(payload.sim.spectatorMode) !== spectator
          || !Array.isArray(payload.sim.settlementsState) || payload.sim.settlementsState.length === 0
          || !payload.sim.resources || typeof payload.sim.resources !== 'object'
          || typeof payload.sim.resources.grain !== 'number' || !Number.isFinite(payload.sim.resources.grain)
          || typeof payload.sim.resources.wealth !== 'number' || !Number.isFinite(payload.sim.resources.wealth)
          || !payload.sim.heir || typeof payload.sim.heir !== 'object'
          || typeof payload.sim.totalDays !== 'number' || !Number.isFinite(payload.sim.totalDays)
          || !payload.actors || !Array.isArray(payload.actors.actors)
          || !payload.events || typeof payload.events !== 'object'
        ) {
          sim.emitToast('读档失败：存档格式不完整或关键资粮字段损坏，已保留当前对局与倍速。');
          flushToast();
          return false;
        }

        // 先于隔离沙盒预校验，确认聚落/省格/算子/路径/事件全数合法再提交主实例（零副作用）
        const sandboxSim = new window.HedongSim.SimEngine(sim.config, sim.meta);
        if (!sandboxSim.importState(payload.sim)) {
          sim.emitToast('读档中止：存档数据校验未通过（资源或地块无效），当前对局未受任何影响。');
          flushToast();
          return false;
        }
        const sandboxActors = new window.HedongActors.ActorsManager(sandboxSim, null);
        if (!sandboxActors.importActorsState(payload.actors)) {
          sim.emitToast('读档中止：部队清单、行军路径或战斗记录无效，当前对局未受任何影响。');
          flushToast();
          return false;
        }
        const sandboxEvents = new window.HedongEvents.EventEngine(sandboxSim, sandboxActors, null);
        if (!sandboxEvents.importState(payload.events)) {
          sim.emitToast('读档中止：事件卷宗结构校验失败，当前对局未受任何影响。');
          flushToast();
          return false;
        }

        // 备份当前状态用于原子回滚
        backup = {
          sim: sim.exportState(),
          actors: actorsMgr.exportActorsState(),
          events: eventEngine.exportState(),
          warLedger: ledger?.export() || null,
          companion: campaign?.export() || null,
        };

        renderer.disposeTerritoryWorker?.();
        const okSim = sim.importState(payload.sim);
        if (!okSim) throw new Error('sim.importState returned false');
        const okAct = actorsMgr.importActorsState(payload.actors);
        if (!okAct) throw new Error('actorsMgr.importActorsState returned false');
        const okEv = eventEngine.importState(payload.events);
        if (!okEv) throw new Error('eventEngine.importState returned false');
        if (warJump) warJump.cancelled = true;
        lastJumpMilestone = null;
        observedActorId = null;
        ledger?.reset(payload.warLedger);
        for (const target of sim.getPlayerOffensiveWarTargets()) ledger?.open(target);
        sim.reconcileHegemonAfterLoad?.(actorsMgr);
        if (campaign) {
          companionAgent?.cancel();
          campaign.reset(payload.companion);
          if (!sandboxCompanion) {
            campaign.state.lastDecisionKey = '';
            companionAgent?.tick();
          } else {
            syncCompanionAgentMode();
            void companionAgent?.resumeAfterLoad?.();
            companionPanel?.render(true);
          }
        }

        renderer.resetActorMotion();
        dayAccumMs = 0;
        selectedFoundTileId = null;
        inspectedOutpostId = null;
        renderer.foundPreviewProvId = null;
        const ps = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
        inspectedProvId = ps ? ps.anchor_id : null;
        if (ps) renderer.centerOn(ps.pos_px[0], ps.pos_px[1], 1.12);
        sim.pushEvent(`【开启旧档】已读取「${slotKey === 'auto' ? '季末自动档' : `存档槽 ${slotKey}`}」（第 ${sim.year} 年）。`);
        audio.play('tab');
        openSettingsModal(false);
        refreshAll();
        return true;
      } catch (_err) {
        if (backup) {
          renderer.resetActorMotion();
          try {
            sim.importState(backup.sim);
            actorsMgr.importActorsState(backup.actors);
            eventEngine.importState(backup.events);
            ledger?.reset(backup.warLedger);
            campaign?.reset(backup.companion);
            syncCompanionAgentMode();
          } catch (_rollbackErr) {}
        }
        sim.speed = prevSpeed;
        sim.lastNonZeroSpeed = prevLastNonZeroSpeed;
        sim.emitToast('读档异常中止：已原子回滚并完整保留当前对局与倍速。');
        if (backup) refreshAll();
        else flushToast();
        return false;
      }
    }

    function renderSaveSlots() {
      const wrap = $('save-slots-wrap');
      if (!wrap) return;
      const store = window.HedongStorage || window.localStorage;
      const slots = [
        { key: 'auto', name: '季末自动存档' },
        { key: '1', name: '手动存档槽 一' },
        { key: '2', name: '手动存档槽 二' },
        { key: '3', name: '手动存档槽 三' },
      ];
      wrap.innerHTML = slots.map((sl) => {
        let metaText = '空卷宗（尚无记录）';
        let hasData = false;
        try {
          const key = saveKey(sl.key);
          const raw = store.getItem(key);
          const hasBackup = Boolean(store.getRecoveryBackup && store.getRecoveryBackup(key));
          if (raw) {
            const p = JSON.parse(raw);
            if (p?.sim) {
              hasData = true;
              const sName = '春夏秋冬'[p.sim.seasonIndex || 0];
              const dt = p.sim.savedAt ? p.sim.savedAt.slice(5, 16).replace('T', ' ') : '';
              const summary = spectator ? '河东全图' : `${p.sim.resources?.grain ?? 0}粮/${p.sim.prestige ?? 0}威望`;
              metaText = `第${p.sim.year}年${sName} · ${summary} ${dt ? `(${dt})` : ''}${hasBackup ? ' · ⚠含未同步恢复备份' : ''}`;
            }
          } else if (hasBackup) {
            metaText = '原槽空 · ⚠含未同步本地恢复备份';
          }
        } catch (_err) {}
        return `
          <div class="save-slot-row">
            <div class="save-slot-info"><b>${sl.name}</b><small>${metaText}</small></div>
            <div class="save-slot-btns">
              ${sl.key !== 'auto' ? `<button type="button" data-save-key="${sl.key}" ${sim.phase === 'founding' ? 'disabled' : ''}>保存</button>` : ''}
              <button type="button" data-load-key="${sl.key}" ${hasData ? '' : 'disabled'}>读取</button>
            </div>
          </div>
        `;
      }).join('');
      wrap.querySelectorAll('[data-save-key]').forEach((b) => {
        b.addEventListener('click', () => saveSlot(b.dataset.saveKey, false));
      });
      wrap.querySelectorAll('[data-load-key]').forEach((b) => {
        b.addEventListener('click', () => loadSlot(b.dataset.loadKey));
      });
    }

    function openSettingsModal(show) {
      const modal = $('settings-modal');
      modal.hidden = !show;
      if (show) {
        if ($('setting-row-tutorial')) $('setting-row-tutorial').hidden = false;
        if ($('settings-save-block')) $('settings-save-block').hidden = false;
        if ($('settings-session-block')) $('settings-session-block').hidden = false;
        syncSettingsUi();
        renderSaveSlots();
      }
    }

    let openFallbackLeaderMenuId = null;

    function closeAllLeaderMenus(exceptId = null) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
      document.querySelectorAll('.leader-menu-pop').forEach((menuEl) => {
        if (exceptId && menuEl.id === exceptId) return;
        if (typeof menuEl.hidePopover === 'function') {
          try { menuEl.hidePopover(); } catch (_) {}
        }
        menuEl.classList?.remove('is-open');
        const trig = document.querySelector(`[data-leader-trigger][aria-controls="${menuEl.id}"]`);
        if (trig) trig.setAttribute('aria-expanded', 'false');
      });
      if (!exceptId) openFallbackLeaderMenuId = null;
    }

    function positionLeaderMenu(triggerEl, menuEl) {
      if (!triggerEl || !menuEl || typeof triggerEl.getBoundingClientRect !== 'function') return;
      const tr = triggerEl.getBoundingClientRect();
      const vw = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1280;
      const vh = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 720;
      const mw = Math.max(248, menuEl.offsetWidth || 260);
      const mh = Math.min(260, menuEl.offsetHeight || 180);
      const left = Math.max(8, Math.min(vw - mw - 8, tr.left));
      const topAbove = tr.top - mh - 6;
      const top = topAbove >= 8 ? topAbove : Math.min(vh - mh - 8, tr.bottom + 6);
      menuEl.style.left = `${Math.round(left)}px`;
      menuEl.style.top = `${Math.round(top)}px`;
    }

    function renderCommanderDock() {
      const dock = $('commander-dock');
      if (!dock) return;
      actorsMgr.syncCommanders();
      const corpsList = typeof actorsMgr.getActiveCorpsList === 'function'
        ? actorsMgr.getActiveCorpsList({ includeDeployed: true })
        : [];
      if (sim.phase !== 'playing' || corpsList.length === 0) {
        closeAllLeaderMenus();
        dock.dataset.renderSig = '';
        dock.hidden = true;
        dock.innerHTML = '';
        return;
      }
      dock.hidden = false;
      const leaders = typeof actorsMgr.getAvailableLeaders === 'function' ? actorsMgr.getAvailableLeaders() : [];
      const eqInfo = typeof sim.computeStabilityEquilibrium === 'function' ? sim.computeStabilityEquilibrium() : { patrolBonus: 0 };
      const selCorpsId = actorsMgr.selectedCorpsId || (actorsMgr.selectedCommanderId ? actorsMgr._resolveCorpsIdFromCmdOrId?.(actorsMgr.selectedCommanderId) : null);

      const renderSig = JSON.stringify({
        selCorpsId,
        selActorId: actorsMgr.selectedActorId,
        patBonus: eqInfo.patrolBonus,
        leaders: leaders.map((l) => [l.id, l.moraleBonus, l.assignedCorpsId]),
        corps: corpsList.map((c) => [
          c.id,
          c.totalHp,
          c.avgMorale,
          c.maxMorale,
          c.leaderId,
          c.patrolMode,
          c.hasAttachedPatrol,
          c.inCombat,
          c.orderMeta?.orderKind || 'idle',
          c.orderMeta?.statusText || '',
          c.units.map((u) => {
            const um = typeof actorsMgr.getActorOrderMeta === 'function' ? actorsMgr.getActorOrderMeta(u) : null;
            return [u.id, u.hp, u.provId, u.attachedArmyId || '', u.patrolMode || '', um?.statusText || ''];
          }),
        ]),
      });
      const anyOpenMenu = typeof document !== 'undefined' && typeof document.querySelector === 'function'
        && Boolean(document.querySelector('.leader-menu-pop.is-open, .leader-menu-pop:popover-open'));
      if (dock.dataset.renderSig === renderSig || (anyOpenMenu && dock.dataset.corpsIds === corpsList.map((c) => c.id).join(','))) {
        return;
      }
      dock.dataset.renderSig = renderSig;
      dock.dataset.corpsIds = corpsList.map((c) => c.id).join(',');

      const hasNativeFocusGroup = typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
      const levyCorpsList = corpsList.filter((oc) => !oc.isPatrolGuard);
      const canNewCorps = levyCorpsList.length > 0;

      dock.innerHTML = corpsList.map((c) => {
        const isGroupActive = selCorpsId === c.id;
        const isCampaign = c.patrolMode === 'campaign';
        const cOrder = c.orderMeta || (typeof actorsMgr.getCorpsOrderMeta === 'function' ? actorsMgr.getCorpsOrderMeta(c) : { orderKind: 'idle', statusText: '⏸ 待命' });
        const cardCls = c.isPatrolGuard
          ? `army-corps-card patrol-guard-card ${isCampaign ? 'campaign' : ''} ${isGroupActive ? 'active' : ''}`
          : `army-corps-card ${isGroupActive ? 'active' : ''}`;
        const statusPillText = (c.isPatrolGuard && !isCampaign && cOrder.orderKind === 'patrol')
          ? (eqInfo.patrolBonus < 0 ? `⚠ 离防/空城${eqInfo.patrolBonus}稳` : `🛡 本土巡防+${eqInfo.patrolBonus}稳`)
          : cOrder.statusText;
        const countTag = c.isPatrolGuard ? '' : ` · ${c.units.length}队`;
        const triggerId = `leader-btn-${c.id}`;
        const menuId = `leader-menu-${c.id}`;
        const leaderText = c.leader
          ? `${c.leader.icon} 将领：${c.leader.name} (+${c.leader.moraleBonus}士气)`
          : '👤 将领：空（点击委任 +0）';

        const menuItemsHtml = leaders.map((l) => {
          const isCur = c.leaderId === l.id;
          const locTxt = isCur ? '现任此军' : (l.assignedCorpsName ? `正领 ${l.assignedCorpsName}` : '空闲待命');
          return `
            <button type="button" role="menuitem" class="leader-opt-btn ${isCur ? 'active' : ''}" data-assign-corps="${c.id}" data-assign-leader="${l.id}">
              <span>${l.icon} ${l.name}</span>
              <span class="leader-opt-meta">+${l.moraleBonus}士气 · ${locTxt}</span>
            </button>
          `;
        }).join('') + (c.leaderId
          ? `<button type="button" role="menuitem" class="leader-opt-btn unassign" data-assign-corps="${c.id}" data-assign-leader=""><span>✖ 卸任将领（置空）</span><span class="leader-opt-meta">+0 士气</span></button>`
          : '');

        const patrolAttachControlHtml = (c.isPatrolGuard && levyCorpsList.length > 0)
          ? (isCampaign
            ? (levyCorpsList.length === 1
              ? `<button type="button" class="cmd-mini-btn" data-attach-patrol="${levyCorpsList[0].id}" ${c.inCombat ? 'disabled' : ''} title="将巡逻卫队直接并入现有征召军团统一指挥">↪ 并入${levyCorpsList[0].name.replace(/^征召 · /, '')}</button>`
              : `<select class="cmd-mini-sel" data-attach-patrol-sel aria-label="巡卫并入军团" ${c.inCombat ? 'disabled' : ''}>
                  <option value="INDEPENDENT" selected>独立成军</option>
                  ${levyCorpsList.map((lc) => `<option value="${lc.id}">↪ 并入 ${lc.name}</option>`).join('')}
                </select>`)
            : '')
          : '';

        const canDisbandCorps = !c.inCombat && c.units.some((u) => (
          !u.isPatrolGuard
          && !actorsMgr.isActorInCombat(u.id)
          && !u.deployedInCombatId
          && !u.campaignId
          && !actorsMgr._isAllianceUnitLocked(u)
        ));
        const patFormation = typeof actorsMgr.getPlayerPatrolFormation === 'function' ? actorsMgr.getPlayerPatrolFormation() : 'split';
        const patNextFormation = patFormation === 'split' ? 'concentrated' : 'split';
        const patFormationBtnHtml = !isCampaign
          ? `<button type="button" class="cmd-mini-btn" data-patrol-formation="${patNextFormation}" ${c.inCombat ? 'disabled' : ''} title="${patFormation === 'split' ? '当前：分路巡哨（T5+且≥80人自动留守30%并分多路官道）；点击切为集结单队' : '当前：集结单队（全员集中巡防）；点击切为分路巡哨'}">${patFormation === 'split' ? '🔀 分路巡哨' : '🛡 集结单队'}</button>`
          : '';
        const corpsTiles = new Set(c.units.filter((u) => !u.isPatrolGuard && !u.alliedDeployment).map((u) => u.provId));
        const hasCrossSameTileMerge = !c.isPatrolGuard && corpsTiles.size > 0 && actorsMgr.actors.some((o) => (
          o.faction === 'player'
          && o.role === 'player_army'
          && !o.isPatrolGuard
          && !o.alliedDeployment
          && !o.campaignId
          && (o.hp ?? 0) > 0
          && !o.deployedInCombatId
          && !actorsMgr.isActorInCombat(o.id)
          && corpsTiles.has(o.provId)
          && actorsMgr._getDefaultCorpsIdForActor(o) !== c.id
          && c.units.some((cu) => !cu.isPatrolGuard && !cu.alliedDeployment && cu.provId === o.provId && (cu.unitKey || 'unit_militia_wood') === (o.unitKey || 'unit_militia_wood'))
        ));
        const canMergeCorps = !c.inCombat && (c.units.length >= 2 || hasCrossSameTileMerge);
        const actionsHtml = c.isPatrolGuard
          ? `
            <div class="cmd-slot-actions">
              ${isCampaign
                ? `<button type="button" class="cmd-mini-btn" data-patrol-mode="patrol" ${c.inCombat ? 'disabled' : ''}>🛡 归城巡防</button>`
                : `<button type="button" class="cmd-mini-btn" data-patrol-mode="campaign" ${c.inCombat ? 'disabled' : ''} title="${levyCorpsList.length > 0 ? `智能并入 ${levyCorpsList[0].name} 协同征战（暂停本土稳盘）` : '转为野战编制出征（暂停本土稳盘）'}">⚔ 编入征战</button>`}
              ${patFormationBtnHtml}
              ${patrolAttachControlHtml}
              <button type="button" class="cmd-mini-btn" data-goto-govern="patrol" title="在「治邑 → 🛡 巡逻卫队」增减常驻户数">⚙ 治邑调编</button>
            </div>
          `
          : `
            <div class="cmd-slot-actions">
              <button type="button" class="cmd-mini-btn" data-rally-corps="${c.id}" ${c.inCombat ? 'disabled' : ''}>🚩 集结</button>
              <button type="button" class="cmd-mini-btn" data-merge-corps="${c.id}" ${!canMergeCorps ? 'disabled' : ''} title="${hasCrossSameTileMerge ? '一键合并本军团及同格其他己方同兵种征召兵（内部保留各邑来源账本）' : '一键按兵种合并同格分队（支持主邑与属邑合编，内部保留来源账本）'}">${hasCrossSameTileMerge ? '⚔ 一键合兵' : '⚔ 合编'}</button>
              ${!selCorpsId && c.units.some((u) => u.id === actorsMgr.selectedActorId)
                ? `<button type="button" class="cmd-mini-btn" data-disband-unit="${actorsMgr.selectedActorId}" ${!actorsMgr.getDisbandableUnit(actorsMgr.selectedActorId) ? 'disabled' : ''}>解散分队</button>`
                : `<button type="button" class="cmd-mini-btn" data-disband-corps="${c.id}" ${!canDisbandCorps || selCorpsId !== c.id ? 'disabled' : ''} title="选中军团后解散该军团的可遣散兵">军团解甲</button>`}
            </div>
          `;

        const unitChipsHtml = c.units.map((u) => {
          const isSingleSel = !selCorpsId && actorsMgr.selectedActorId === u.id;
          const inCb = actorsMgr.isActorInCombat(u.id) || Boolean(u.deployedInCombatId);
          const uMeta = typeof actorsMgr.getActorOrderMeta === 'function'
            ? actorsMgr.getActorOrderMeta(u)
            : { orderKind: 'idle', shortStatus: '待命' };
          const otherLevyCorps = levyCorpsList.filter((oc) => oc.id !== c.id);
          if (u.isPatrolGuard && !c.isPatrolGuard) {
            const patNext = otherLevyCorps[0]?.id || 'INDEPENDENT';
            const patTitle = otherLevyCorps.length > 0
              ? `调拨巡卫转入 ${otherLevyCorps[0].name}`
              : '将巡卫析出为独立征战军团';
            const detachBtn = !inCb
              ? `<button type="button" class="chip-tool detach" data-patrol-detach="${u.id}" title="脱离征战并归城巡防（立即恢复本土稳盘加成）">🛡 脱离归城</button>`
              : '';
            const patMoveBtn = !inCb
              ? `<button type="button" class="chip-tool" data-move-corps-unit="${u.id}" data-to-corps="${patNext}" title="${patTitle}">⇄</button>`
              : '';
            return `
              <div class="cmd-subunit-chip patrol-subchip ${isSingleSel ? 'selected-single' : ''} ${inCb ? 'in-combat' : ''}" data-select-unit="${u.id}">
                <span>🛡 ${u.name} (${u.hp})</span>
                <span class="chip-order-tag kind-${uMeta.orderKind}">${uMeta.shortStatus}</span>
                ${detachBtn}${patMoveBtn}
              </div>
            `;
          }
          const splitBtn = (!c.isPatrolGuard && !inCb && u.hp >= 12)
            ? `<button type="button" class="chip-tool" data-split-unit="${u.id}" title="对半分兵拆为两队">✂</button>`
            : '';
          const moveTarget = otherLevyCorps[0]?.id || 'NEW';
          const moveTitle = otherLevyCorps.length > 0
            ? `调拨此分队至 ${otherLevyCorps[0].name}`
            : '单列新编为独立军团';
          const transferBtn = (!c.isPatrolGuard && !inCb && canNewCorps && (c.units.length > 1 || otherLevyCorps.length > 0))
            ? `<button type="button" class="chip-tool" data-move-corps-unit="${u.id}" data-to-corps="${moveTarget}" title="${moveTitle}">⇄</button>`
            : '';
          const bdTxt = typeof actorsMgr.formatOriginBreakdownText === 'function' ? actorsMgr.formatOriginBreakdownText(u) : '';
          const bdTitleAttr = bdTxt ? ` title="兵员来源：${bdTxt}"` : '';
          return `
            <div class="cmd-subunit-chip ${isSingleSel ? 'selected-single' : ''} ${inCb ? 'in-combat' : ''}" data-select-unit="${u.id}"${bdTitleAttr}>
              <span>${inCb ? '⚔ ' : ''}${u.name} (${u.hp})</span>
              ${uMeta.orderKind !== 'idle' ? `<span class="chip-order-tag kind-${uMeta.orderKind}">${uMeta.shortStatus}</span>` : ''}
              ${splitBtn}${transferBtn}
            </div>
          `;
        }).join('');

        return `
          <div class="${cardCls}" data-corps-card="${c.id}">
            <div class="cmd-slot-head" data-select-corps="${c.id}" title="点击选中整支军团，右键大地图可全军协同进军">
              <b>${c.isPatrolGuard ? '🛡' : '⚔'} ${c.name}</b>
              <span class="corps-status-pill kind-${cOrder.orderKind}">${statusPillText}</span>
              <span>${c.totalHp}人 · 士气${c.avgMorale}/${c.maxMorale}${countTag}</span>
            </div>
            <div class="leader-slot-wrap">
              <button type="button" class="leader-slot-btn ${c.leader ? 'assigned' : ''}" id="${triggerId}" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}" commandfor="${menuId}" command="toggle-popover" data-leader-trigger="${c.id}" ${c.inCombat ? 'disabled title="交战中不可调换将领"' : 'title="点击委任/更换将领（每位将领同时仅领一军）"'}>
                <span>${leaderText}</span>
                <span aria-hidden="true">▾</span>
              </button>
              <div class="leader-menu-pop" id="${menuId}" popover="auto" role="menu" aria-labelledby="${triggerId}">
                <div class="leader-menu-list" focusgroup="menu nomemory">
                  ${menuItemsHtml}
                </div>
              </div>
            </div>
            ${actionsHtml}
            <div class="cmd-subunit-list">${unitChipsHtml}</div>
          </div>
        `;
      }).join('');

      const supportsPopover = typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
      const supportsCommandFor = typeof HTMLButtonElement !== 'undefined' && 'commandForElement' in HTMLButtonElement.prototype;

      dock.querySelectorAll('.leader-menu-pop').forEach((menuEl) => {
        const trig = dock.querySelector(`[data-leader-trigger][aria-controls="${menuEl.id}"]`);
        const openFallback = () => {
          closeAllLeaderMenus(menuEl.id);
          menuEl.classList.add('is-open');
          positionLeaderMenu(trig, menuEl);
          if (trig) trig.setAttribute('aria-expanded', 'true');
          openFallbackLeaderMenuId = menuEl.id;
          const firstItem = menuEl.querySelector('[role="menuitem"]');
          firstItem?.focus?.();
        };
        const closeFallback = (restoreFocus = false) => {
          menuEl.classList.remove('is-open');
          if (trig) {
            trig.setAttribute('aria-expanded', 'false');
            if (restoreFocus) trig.focus?.();
          }
          if (openFallbackLeaderMenuId === menuEl.id) openFallbackLeaderMenuId = null;
        };

        if (supportsPopover) {
          menuEl.addEventListener('toggle', (ev) => {
            const isOpen = ev.newState === 'open';
            if (trig) trig.setAttribute('aria-expanded', String(isOpen));
            if (isOpen) {
              closeAllLeaderMenus(menuEl.id);
              positionLeaderMenu(trig, menuEl);
              const firstItem = menuEl.querySelector('[role="menuitem"]');
              firstItem?.focus?.();
            } else if (document.activeElement && menuEl.contains(document.activeElement)) {
              trig?.focus?.();
            }
          });
        }
        if (trig && (!supportsPopover || !supportsCommandFor)) {
          trig.addEventListener('click', (e) => {
            e.stopPropagation();
            if (supportsPopover && typeof menuEl.togglePopover === 'function') {
              menuEl.togglePopover();
            } else if (menuEl.classList.contains('is-open')) {
              closeFallback(true);
            } else {
              openFallback();
            }
          });
        }
        menuEl.addEventListener('keydown', (e) => {
          const items = Array.from(menuEl.querySelectorAll('[role="menuitem"]:not([disabled])'));
          if (items.length === 0) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            if (supportsPopover && typeof menuEl.hidePopover === 'function') {
              try { menuEl.hidePopover(); } catch (_) {}
              trig?.focus?.();
            } else {
              closeFallback(true);
            }
            return;
          }
          if (!hasNativeFocusGroup && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            e.preventDefault();
            const idx = items.indexOf(document.activeElement);
            let nextIdx = 0;
            if (e.key === 'ArrowDown') nextIdx = (idx + 1 + items.length) % items.length;
            else if (e.key === 'ArrowUp') nextIdx = (idx - 1 + items.length) % items.length;
            else if (e.key === 'End') nextIdx = items.length - 1;
            items[nextIdx]?.focus?.();
          }
        });
      });

      dock.querySelectorAll('[data-assign-corps]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const cid = btn.dataset.assignCorps;
          const lid = btn.dataset.assignLeader || null;
          closeAllLeaderMenus();
          const r = actorsMgr.assignCorpsLeader(cid, lid);
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          dock.dataset.renderSig = '';
          audio.play(r.ok ? 'policy' : 'click');
          refreshAll();
        });
      });

      dock.querySelectorAll('[data-patrol-formation]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.setPatrolFormation?.(btn.dataset.patrolFormation);
          if (r && !r.ok && r.msg) sim.pushEvent(r.msg);
          dock.dataset.renderSig = '';
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-patrol-mode]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.setPatrolGuardMode(btn.dataset.patrolMode);
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          else if (r.ok && r.orderMeta?.destProvId && r.orderMeta.orderKind === 'patrol_return') {
            emitCommandFeedback({ ok: true, orderKind: 'patrol_return', destProvId: r.orderMeta.destProvId, etaDays: r.orderMeta.etaDays, unitName: '城镇巡逻卫队', destName: '主邑' });
          }
          dock.dataset.renderSig = '';
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-attach-patrol]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.setPatrolGuardMode('campaign', { targetCorpsId: btn.dataset.attachPatrol });
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          dock.dataset.renderSig = '';
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-attach-patrol-sel]').forEach((sel) => {
        sel.addEventListener('change', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.setPatrolGuardMode('campaign', { targetCorpsId: sel.value || 'INDEPENDENT' });
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          dock.dataset.renderSig = '';
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-patrol-detach]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.setPatrolGuardMode('patrol');
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          else if (r.ok && r.orderMeta?.destProvId) {
            emitCommandFeedback({ ok: true, orderKind: 'patrol_return', destProvId: r.orderMeta.destProvId, etaDays: r.orderMeta.etaDays || 1, unitName: '城镇巡逻卫队', destName: '主邑' });
          }
          dock.dataset.renderSig = '';
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-goto-govern]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const slotKey = btn.dataset.gotoGovern;
          const psPat = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
          const isT4Pat = Boolean(psPat && (psPat.tier || 1) >= 4);
          const tgt = slotKey === 'patrol' ? (isT4Pat ? 'labor-row-patrol' : 'govern-locked-details') : null;
          navigateTo({ tab: 'govern', subtab: 'labor', targetId: tgt, expandIds: !isT4Pat ? ['govern-locked-details'] : [], withSound: true });
        });
      });
      dock.querySelectorAll('[data-select-corps]').forEach((el) => {
        el.addEventListener('click', () => {
          audio.unlock();
          actorsMgr.selectCorps(el.dataset.selectCorps);
          audio.play('click');
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-rally-corps]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          actorsMgr.rallyCommanderArmies(el.dataset.rallyCorps);
          audio.play('march');
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-merge-corps]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          let r = actorsMgr.mergeSameTileArmies(el.dataset.mergeCorps);
          if (!r.ok) {
            const cross = actorsMgr.mergeSameTileArmies(el.dataset.mergeCorps, { crossCorps: true });
            if (cross.ok) r = cross;
          }
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          dock.dataset.renderSig = '';
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-disband-corps]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const corpsId = actorsMgr.selectedCorpsId
            || (actorsMgr.selectedCommanderId && actorsMgr._resolveCorpsIdFromCmdOrId(actorsMgr.selectedCommanderId));
          if (corpsId !== el.dataset.disbandCorps) return;
          audio.unlock();
          const r = actorsMgr.disbandCommanderArmies(corpsId);
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          audio.play('click');
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-disband-unit]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const actorId = el.dataset.disbandUnit;
          if (!actorsMgr.selectedCorpsId && actorsMgr.selectedActorId === actorId && actorsMgr.disbandMilitia(actorId)) {
            audio.play('click');
          }
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-split-unit]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.splitArmyUnit(btn.dataset.splitUnit);
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-move-corps-unit]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          audio.unlock();
          const r = actorsMgr.moveUnitToCorps(btn.dataset.moveCorpsUnit, btn.dataset.toCorps || 'NEW');
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
          refreshAll();
        });
      });
      dock.querySelectorAll('[data-select-unit]').forEach((el) => {
        el.addEventListener('click', () => {
          audio.unlock();
          const uid = el.dataset.selectUnit;
          actorsMgr.selectSingleArmy(uid);
          const u = actorsMgr.actors.find((x) => x.id === uid);
          if (u) inspectedProvId = u.provId;
          audio.play('click');
          refreshAll();
        });
      });
    }

    function flushActiveSidePanel(nowMs = getPerfNow(), isAuto = false) {
      const tab = currentTab || 'govern';
      const sub = activeSubTabs[tab] || SUBTABS[tab]?.[0] || null;
      if (isAuto) {
        const key = `${tab}:${sub}`;
        perf.ui.subpanelRenderCounts[key] = (perf.ui.subpanelRenderCounts[key] || 0) + 1;
        if (tab !== currentTab || sub !== activeSubTabs[tab]) {
          perf.ui.hiddenSubpanelRenders += 1;
        }
        perf.ui.sideFlushes += 1;
      }
      if (tab === 'govern') renderGovernTab(sub);
      else if (tab === 'policy') renderPolicyTab(sub);
      else if (tab === 'tech') renderTechTab(sub);
      else if (tab === 'inspect') renderInspectTab(sub);
      sideDirty = false;
      lastSideRenderMs = Number(nowMs) || getPerfNow();
    }

    function describeHistoricalSiegeHost(actor) {
      if (actor?.unitKey !== 'unit_nomad_siege') return '';
      return ` · 王庭专募 · 下马攻坚 · ${actor.historicalSiegeMode === 'siege' ? '已下马攻城' : '骑行携具'}`;
    }

    function nomadRiderSummary(camp) {
      if (!camp) return '';
      if (!spectator && !sim.isVisible(camp.anchor_id)) return '留营和在外兵力不明';
      const {home,away,total}=actorsMgr.getNomadCampRiderBreakdown(camp);
      return `留营 ${home} 骑 · 在外 ${away} 骑 · 总计 ${total} 骑`;
    }

    function renderSpectatorSelection() {
      const actor = observedActorId ? actorsMgr.actors.find((unit) => unit.id === observedActorId && unit.hp > 0) : null;
      const tile = sim.provById?.get(actor?.provId ?? inspectedProvId);
      const settlement = tile?.settlement_id ? sim.settlementById.get(tile.settlement_id) : null;
      const label = $('spectator-selection');
      if (!label) return;
      const owner = settlement ? sim.getPolityKeyForSettlement?.(settlement) : null;
      const place = settlement ? `${settlement.name} · T${settlement.tier || 1} · ${settlement.households ?? 0} 户${owner ? ' · ' + ledger?.name(owner) : ''}` : tile?.name || '';
      const force = actor ? (actor.role === 'refugee' ? actor.name : `${actor.name} · ${actor.hp} 人${describeHistoricalSiegeHost(actor)}`) : '';
      const wall = !actor && isTownInfrastructureVisible(settlement) && typeof sim.getTownWallLevel === 'function'
        ? '城墙 Lv.' + sim.getTownWallLevel(settlement) + ' · 守城防御 +' + Math.round(sim.getTownWallDefense(settlement) * 100) + '%' : '';
      const camp = tile?.kind === 'tribe' ? sim.nomadCamps.find(n => !n.cleared && n.anchor_id === tile.id) : null;
      const riders = camp ? `${sim.getNomadTierInfo(camp).label} · ${nomadRiderSummary(camp)}` : '';
      label.textContent = [force, place, wall, riders].filter(Boolean).join(' ｜ ') || '点击城邑、部落或军队查看';
      renderAssaultApproaches(settlement, Boolean(settlement && !actor));
    }

    function refreshSpectator() {
      renderClockAndAudio();
      renderSpectatorSelection();
      renderChronicleAndModals();
      flushToast();
      companionPanel?.render();
    }

    function refreshAll() {
      if (spectator) {
        refreshSpectator();
        syncSettingsUi();
        applyUiLayout();
        return;
      }
      actorsMgr.syncPlayerReconTier(false);
      eventEngine.popNextQueuedEvent();
      renderTopAndClock();
      renderMapBanner();
      renderFoundingMapCard();
      renderGovernTab();
      renderPolicyTab();
      renderTechTab();
      renderInspectTab();
      renderVassalsOverviewPopover();
      if ($('batch-transfer-modal') && !$('batch-transfer-modal').hidden) {
        renderBatchTransferModal();
      }
      if ($('vassal-action-confirm-modal') && !$('vassal-action-confirm-modal').hidden) {
        renderVassalConfirmModal();
      }
      renderCommanderDock();
      renderForecast();
      renderTutorialDock();
      renderSaltGuideCard();
      renderChronicleAndModals();
      flushToast();
      syncSettingsUi();
      sideDirty = false;
      lastSideRenderMs = getPerfNow();
      applyUiLayout();
      companionPanel?.render();
    }

    function refreshAutoTick(nowMs, advancedDaysCount = 1) {
      perf.ui.autoTicks += 1;
      perf.ui.daysAdvanced += advancedDaysCount;
      const hudT0 = getPerfNow();
      if (spectator) {
        refreshSpectator();
        perf.ui.coreHudUpdates += 1;
        const hudDomMs = Number((getPerfNow() - hudT0).toFixed(3));
        if (perf.last) perf.last.hudDomMs = hudDomMs;
        return hudDomMs;
      }
      renderTopAndClock();
      renderMapBanner();
      renderFoundingMapCard();
      renderCommanderDock();
      renderForecast();
      renderTutorialDock();
      renderSaltGuideCard();
      renderChronicleAndModals();
      flushToast();
      if ($('vassals-overview-popover') && !$('vassals-overview-popover').hidden) {
        renderVassalsOverviewPopover();
      if ($('batch-transfer-modal') && !$('batch-transfer-modal').hidden) {
        renderBatchTransferModal();
      }
      if ($('vassal-action-confirm-modal') && !$('vassal-action-confirm-modal').hidden) {
        renderVassalConfirmModal();
      }
      }
      if ($('locator-modal') && !$('locator-modal').hidden) {
        renderZhouPolicies();
      }
      companionPanel?.render();
      perf.ui.coreHudUpdates += 1;

      const isObscured = Boolean(uiPrefs.sideCollapsed || uiPrefs.sideHidden || uiPrefs.hudHidden);
      if (isObscured) {
        sideDirty = true;
        perf.ui.sideSkippedCollapsed += 1;
      } else if (sim.speed >= 2 && lastSideRenderMs > 0 && (nowMs - lastSideRenderMs) < SIDE_THROTTLE_MS) {
        sideDirty = true;
        perf.ui.sideSkippedThrottle += 1;
      } else {
        flushActiveSidePanel(nowMs, true);
      }

      const hudDomMs = Number((getPerfNow() - hudT0).toFixed(3));
      if (perf.last) perf.last.hudDomMs = hudDomMs;
      perf.ui.autoHudSamples.push(hudDomMs);
      if (perf.ui.autoHudSamples.length > 500) perf.ui.autoHudSamples.shift();
      return hudDomMs;
    }

    // ======================== 事件绑定 ========================

    $('act-found-state').addEventListener('click', () => {
      const quote = sim.canFoundState();
      if (!quote.ok) return;
      sim.setSpeed(0);
      $('state-founding-info').textContent = `以${quote.capital.name}为都。自立需 300 财、150 粮，附庸上限 +2。`;
      const royalQuote = sim.canFoundState('royal_investiture');
      $('state-royal-submit').disabled = !royalQuote.ok;
      $('state-royal-info').textContent = `册封需 350 财、180 粮、周室好感 ≥30，属邑忠心 +10。当前好感 ${sim.zhouFavor}。${royalQuote.ok ? '' : royalQuote.msg}`;
      $('state-founding-error').textContent = '';
      $('state-founding-modal').hidden = false;
      $('state-founding-name').focus?.();
    });
    document.querySelectorAll('[data-state-name]').forEach((btn) => {
      btn.addEventListener('click', () => { $('state-founding-name').value = btn.dataset.stateName; });
    });
    $('state-founding-form').addEventListener('submit', (event) => {
      event.preventDefault();
      const result = sim.foundPlayerState($('state-founding-name').value, event.submitter?.value || 'hegemon');
      if (!result.ok) { $('state-founding-error').textContent = result.msg; return; }
      $('state-founding-modal').hidden = true;
      showBriefToast(result.msg);
      refreshAll();
    });
    for (const button of document.querySelectorAll('[data-zhou-tribute]')) {
      button.addEventListener('click', () => {
        const result = sim.payTributeToZhou(button.dataset.zhouTribute);
        showBriefToast(result.ok ? '遣使贡洛邑，王室嘉之。' : result.msg);
        refreshAll();
      });
    }
    $('state-founding-close').addEventListener('click', () => { $('state-founding-modal').hidden = true; });
    $('act-money-recruit').addEventListener('click', () => showMoneyRecruit());
    $('btn-money-recruit-npc').addEventListener('click', (event) => showMoneyRecruit(sim.settlementById.get(event.currentTarget.dataset.sid)));
    $('money-recruit-target').addEventListener('change', () => renderMoneyRecruit());
    $('money-recruit-close').addEventListener('click', () => { $('money-recruit-modal').hidden = true; });
    for (const amount of [150, 400, 900]) {
      $('money-recruit-spend-' + amount).addEventListener('click', () => {
        const curTargetId = $('money-recruit-target').value;
        const result = sim.executeMoneyRecruit(curTargetId, amount);
        showBriefToast(result.msg);
        const fb = $('money-recruit-feedback');
        if (fb) {
          fb.hidden = false;
          fb.className = `mr-feedback${(!result.ok || result.moved === 0) ? ' is-warn' : ''}`;
          fb.textContent = result.ok
            ? `${result.msg}（已保留窗口，可继续招揽下一方）`
            : result.msg;
        }
        if (result.ok) {
          populateMoneyRecruitTargets(null);
        }
        refreshAll();
      });
    }
    $('btn-auto-money-recruit-toggle')?.addEventListener('click', () => {
      const nextEnabled = !(sim.moneyRecruitConfig?.enabled);
      sim.setMoneyRecruitConfig({ enabled: nextEnabled });
      let runRes = null;
      if (nextEnabled && sim.phase === 'playing') {
        runRes = sim.stepAutoMoneyRecruit({ trigger: 'toggle' });
      }
      const fb = $('money-recruit-feedback');
      if (fb) {
        fb.hidden = false;
        if (!nextEnabled) {
          fb.className = 'mr-feedback is-warn';
          fb.textContent = '已关闭自动重金招户。';
        } else if (runRes && runRes.attempted > 0) {
          fb.className = 'mr-feedback';
          fb.textContent = `已开启自动招户，并立即向 ${runRes.attempted} 邑散财 ${runRes.spent}，招入 ${runRes.moved} 户！`;
        } else {
          fb.className = 'mr-feedback';
          fb.textContent = `已开启自动重金招户${runRes?.standbyReason ? '（当前待命：' + runRes.standbyReason + '）' : '，将于换季及敌邑动摇时自动执行'}。`;
        }
      }
      showBriefToast(nextEnabled ? '已开启自动重金招户' : '已关闭自动重金招户');
      if (nextEnabled && runRes && runRes.attempted > 0) {
        populateMoneyRecruitTargets(null);
      }
      refreshAll();
    });
    for (const [elId, field, parser] of [
      ['auto-mr-tier', 'tier', Number],
      ['auto-mr-reserve', 'wealthReserve', Number],
      ['auto-mr-diplo', 'diploPolicy', String],
      ['auto-mr-cap', 'maxPerSeason', Number],
    ]) {
      $(elId)?.addEventListener('change', (ev) => {
        sim.setMoneyRecruitConfig({ [field]: parser(ev.target.value) });
        refreshAll();
      });
    }
    $('btn-nominal-protection').addEventListener('click', (event) => {
      const id = event.currentTarget.dataset.sid;
      const result = sim.isPlayerNominal(sim.settlementById.get(id))
        ? sim.releaseNominalProtection(id) : sim.grantNominalProtection(id);
      showBriefToast(result.msg);
      refreshAll();
    });
    $('btn-vassal-upgrade').addEventListener('click', (event) => {
      const result = sim.upgradeVassalSettlement(event.currentTarget.dataset.sid);
      showBriefToast(result.msg);
      refreshAll();
    });
    for (const choice of ['pay', 'fight']) {
      $('bandit-extortion-' + choice).addEventListener('click', () => {
        const result = actorsMgr.resolveBanditExtortion(choice);
        showBriefToast(result.msg);
        refreshAll();
      });
    }
    for (const choice of ['demand', 'claim']) {
      $('protected-attack-' + choice).addEventListener('click', () => {
        const result = actorsMgr.resolveProtectedAttack(choice);
        showBriefToast(result.msg);
        if (result.ok && !result.paid) showDiplomaticSettlement(sim.settlementById.get(result.aggressorId));
        refreshAll();
      });
    }

    const wireTablistRovingKeydown = (tablistEl, selector, onActivate) => {
      if (!tablistEl || typeof tablistEl.addEventListener !== 'function') return;
      tablistEl.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        const tabs = Array.from(tablistEl.querySelectorAll(selector));
        if (tabs.length === 0) return;
        const idx = tabs.indexOf(document.activeElement);
        if (idx < 0) return;
        e.preventDefault();
        let next = idx;
        if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        const targetBtn = tabs[next];
        if (targetBtn) {
          audio.unlock();
          onActivate(targetBtn);
          targetBtn.focus?.();
        }
      });
    };

    const mainTablist = document.querySelector?.('.insp-tablist[role="tablist"]');
    wireTablistRovingKeydown(mainTablist, '.insp-tab[role="tab"]', (btn) => switchTab(btn.dataset.tab, true));

    document.querySelectorAll('.insp-tab[role="tab"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.unlock();
        switchTab(btn.dataset.tab, true);
      });
    });

    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.sub-tablist[role="tablist"]').forEach((subList) => {
        wireTablistRovingKeydown(subList, '.sub-tab[role="tab"]', (btn) => {
          setSubTab(btn.dataset.parentTab, btn.dataset.subtab, { withSound: true, render: true });
        });
      });
      document.querySelectorAll('.sub-tab[data-subtab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          setSubTab(btn.dataset.parentTab, btn.dataset.subtab, { withSound: true, render: true });
        });
      });
      $('res-salt-plaque')?.addEventListener('click', () => {
        audio.unlock();
        setResourceMenuOpen(false);
        if (sim.phase !== 'playing') return;
        if (sim.bitterSaltUnlocked) {
          navigateTo({ tab: 'govern', subtab: 'labor', targetId: 'labor-row-salt', withSound: true });
        } else {
          navigateTo({ tab: 'inspect', subtab: 'military', targetId: 'btn-exp-salt', withSound: true });
        }
      });

      $('btn-salt-guide-dismiss')?.addEventListener('click', () => {
        audio.unlock();
        audio.play('click');
        sim.setSaltGuideDismissed?.(true);
        renderSaltGuideCard();
        showBriefToast('已关闭食盐引导（后续仍可点击顶栏盐牌直达寻盐或煎盐）。');
      });

      document.querySelectorAll('.res-plaque-jump[data-jump-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          setResourceMenuOpen(false);
          navigateTo({
            tab: btn.dataset.jumpTab,
            subtab: btn.dataset.jumpSubtab || null,
            targetId: btn.dataset.jumpTarget || null,
            withSound: true,
          });
        });
      });
      document.querySelectorAll('[data-inspect-jump-sub]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          setSubTab('inspect', btn.dataset.inspectJumpSub, { withSound: true, render: true });
        });
      });
    }

    $('btn-labor-prefs-toggle')?.addEventListener('click', () => {
      audio.unlock();
      laborPrefsExpanded = !laborPrefsExpanded;
      const drawer = $('labor-prefs-drawer');
      if (drawer) drawer.hidden = !laborPrefsExpanded;
      $('btn-labor-prefs-toggle')?.setAttribute?.('aria-expanded', String(laborPrefsExpanded));
      audio.play('click');
    });
    $('btn-goto-vassal-batch')?.addEventListener('click', () => {
      audio.unlock();
      navigateTo({ tab: 'policy', subtab: 'draft', targetId: 'vassal-batch-wrap', expandIds: ['vassal-batch-wrap'], withSound: true });
    });
    $('btn-goto-patrol')?.addEventListener('click', () => {
      audio.unlock();
      const psPat = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      const isT4Pat = Boolean(psPat && (psPat.tier || 1) >= 4);
      navigateTo({
        tab: 'govern',
        subtab: 'labor',
        targetId: isT4Pat ? 'labor-row-patrol' : 'govern-locked-details',
        expandIds: !isT4Pat ? ['govern-locked-details'] : [],
        withSound: true,
      });
    });
    $('btn-goto-bridge')?.addEventListener('click', (e) => {
      audio.unlock();
      const targetPid = Number(e.currentTarget.dataset.bridgeProvId) || null;
      navigateTo({
        tab: 'inspect',
        subtab: 'military',
        targetId: 'bridge-build-wrap',
        provId: targetPid,
        withSound: true,
      });
    });
    $('btn-goto-inspect-marry')?.addEventListener('click', () => {
      audio.unlock();
      navigateTo({ tab: 'inspect', subtab: 'diplomacy', targetId: 'btn-marry-npc', withSound: true });
    });
    $('btn-clan-goto-talent')?.addEventListener('click', () => {
      audio.unlock();
      navigateTo({ tab: 'policy', subtab: 'decrees', targetId: 'act-talent-decree', withSound: true });
    });
    $('btn-clan-focus-cmd')?.addEventListener('click', () => {
      audio.unlock();
      const btn = typeof document.querySelector === 'function' ? document.querySelector('#commander-dock .leader-slot-btn') : null;
      if (btn) {
        flashJumpTarget(btn);
        btn.focus?.();
      } else {
        showBriefToast('当前暂无已征发军团，可至「礼政 · 征募」征召乡勇后委任将领。');
      }
    });

    $('btn-bgm').addEventListener('click', () => {
      audio.unlock();
      audio.toggleBgm();
      audio.play('click');
      refreshAll();
    });
    $('btn-sfx').addEventListener('click', () => {
      audio.unlock();
      audio.toggleSfx();
      audio.play('click');
      refreshAll();
    });
    $('btn-edge-scroll').addEventListener('click', () => {
      audio.unlock();
      audio.setEdgeScrollEnabled(!audio.edgeScrollEnabled);
      renderer.edgeScrollEnabled = audio.edgeScrollEnabled;
      audio.play('click');
      refreshAll();
    });
    $('btn-fullscreen').addEventListener('click', (e) => {
      audio.unlock();
      audio.play('click');
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
      e.currentTarget?.blur?.();
    });
    $('btn-settings').addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      openSettingsModal($('settings-modal').hidden);
    });
    $('settings-close-x').addEventListener('click', () => {
      audio.play('click');
      openSettingsModal(false);
    });
    $('settings-close').addEventListener('click', () => {
      audio.play('click');
      openSettingsModal(false);
    });
    $('settings-reset').addEventListener('click', () => {
      audio.resetDefaults();
      renderer.edgeScrollEnabled = audio.edgeScrollEnabled;
      renderer.edgeMargin = audio.edgeMargin ?? 56;
      renderer.edgeSpeedMult = audio.edgeSpeedMult ?? 1.0;
      uiPrefs = audio.getUiPrefs ? audio.getUiPrefs() : uiPrefs;
      forecastCollapsed = Boolean(uiPrefs.forecastCollapsed);
      tutWinterTouched = false;
      tutSaltExpTriggered = false;
      tutWaterChecked = false;
      tutWaterBaseline = null;
      tutReviewActive = false;
      audio.play('click');
      refreshAll();
    });
    $('set-tutorial-restart')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      restartTutorial();
      openSettingsModal(false);
    });
    $('set-edge-margin')?.addEventListener('input', (e) => {
      audio.unlock();
      renderer.edgeMargin = audio.setEdgeMargin ? audio.setEdgeMargin(Number(e.target.value)) : Number(e.target.value);
      syncSettingsUi();
    });
    $('set-edge-speed')?.addEventListener('input', (e) => {
      audio.unlock();
      renderer.edgeSpeedMult = audio.setEdgeSpeedMult ? audio.setEdgeSpeedMult(Number(e.target.value) / 100) : (Number(e.target.value) / 100);
      syncSettingsUi();
    });
    $('set-bgm-vol').addEventListener('input', (e) => {
      audio.unlock();
      audio.setBgmVolume(Number(e.target.value) / 100);
      refreshAll();
    });
    $('set-sfx-vol').addEventListener('input', (e) => {
      audio.unlock();
      audio.setSfxVolume(Number(e.target.value) / 100);
      syncSettingsUi();
    });
    $('set-sfx-vol').addEventListener('change', () => {
      audio.play('click');
    });
    $('set-bgm-toggle').addEventListener('click', () => {
      audio.unlock();
      audio.toggleBgm();
      audio.play('click');
      refreshAll();
    });
    $('set-sfx-toggle').addEventListener('click', () => {
      audio.unlock();
      audio.toggleSfx();
      refreshAll();
    });
    $('set-edge-toggle').addEventListener('click', () => {
      audio.unlock();
      audio.setEdgeScrollEnabled(!audio.edgeScrollEnabled);
      renderer.edgeScrollEnabled = audio.edgeScrollEnabled;
      audio.play('click');
      refreshAll();
    });
    $('set-fullscreen-btn').addEventListener('click', (e) => {
      audio.unlock();
      audio.play('click');
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
      e.currentTarget?.blur?.();
    });

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      renderer.disposeTerritoryWorker?.();
      if ($('founding-map-card')) $('founding-map-card').hidden = true;
      document.removeEventListener?.('visibilitychange', resetFrameClockOnVisibilityChange);
      if (warJump) warJump.cancelled = true;
      sim.speed = 0;
      if (forecastAutoTimer) {
        clearTimeout(forecastAutoTimer);
        forecastAutoTimer = null;
      }
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      companionPanel?.destroy?.();
      companionAgent?.cancel?.();
      companionAgent?.destroy?.();
      try { audio.bgm?.pause?.(); } catch (_err) {}
    }

    function returnToTitle({ autoSave = false } = {}) {
      if (autoSave && sim.phase !== 'founding') {
        saveSlot('auto', true);
      }
      destroy();
      openSettingsModal(false);
      if ($('game-shell')) $('game-shell').hidden = true;
      if (typeof window !== 'undefined') window.__HEDONG_GAME__ = null;
      const proto = typeof window !== 'undefined' && window.location ? (window.location.protocol || '') : '';
      const useReload = typeof window !== 'undefined'
        && !window.__HEDONG_HEADLESS_TEST__
        && typeof window.location?.reload === 'function'
        && /^https?:|^file:/.test(proto);
      if (useReload) {
        window.location.reload();
        return;
      }
      window.HedongTitleMenu?.showTitleScreen?.();
    }

    function quitGame({ autoSave = false } = {}) {
      if (autoSave && sim.phase !== 'founding') {
        saveSlot('auto', true);
      }
      destroy();
      openSettingsModal(false);
      if ($('game-shell')) $('game-shell').hidden = true;
      if (typeof window !== 'undefined') window.__HEDONG_GAME__ = null;
      if (window.HedongTitleMenu?.performQuit) {
        window.HedongTitleMenu.performQuit();
      } else if ($('exit-screen')) {
        $('exit-screen').hidden = false;
      }
    }

    $('btn-settings-return-title')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      if (sim.speed > 0) {
        sim.lastNonZeroSpeed = sim.speed;
        sim.speed = 0;
        refreshAll();
      }
      const canSave = sim.phase !== 'founding';
      if (window.HedongTitleMenu?.openLeaveConfirm) {
        window.HedongTitleMenu.openLeaveConfirm({
          action: 'return_title',
          canAutoSave: canSave,
          onConfirm: (choice) => returnToTitle({ autoSave: choice === 'save_leave' }),
        });
      } else {
        returnToTitle({ autoSave: canSave });
      }
    });

    $('btn-settings-quit-game')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      if (sim.speed > 0) {
        sim.lastNonZeroSpeed = sim.speed;
        sim.speed = 0;
        refreshAll();
      }
      const canSave = sim.phase !== 'founding';
      if (window.HedongTitleMenu?.openLeaveConfirm) {
        window.HedongTitleMenu.openLeaveConfirm({
          action: 'quit_game',
          canAutoSave: canSave,
          onConfirm: (choice) => quitGame({ autoSave: choice === 'save_leave' }),
        });
      } else {
        quitGame({ autoSave: canSave });
      }
    });

    $('btn-dbg-toggle').addEventListener('click', () => {
      audio.unlock();
      const pop = $('dbg-popover');
      const open = pop.hidden;
      pop.hidden = !open;
      $('btn-dbg-toggle').setAttribute('aria-expanded', String(open));
      audio.play('click');
    });

    $('btn-forecast-toggle').addEventListener('click', () => {
      audio.unlock();
      if (forecastAutoTimer) {
        clearTimeout(forecastAutoTimer);
        forecastAutoTimer = null;
      }
      forecastCollapsed = !forecastCollapsed;
      uiPrefs.forecastCollapsed = forecastCollapsed;
      audio.setUiPref?.('forecastCollapsed', forecastCollapsed);
      if ((uiPrefs.tutorialStep || 0) === 3) tutWaterChecked = true;
      audio.play('click');
      renderForecast();
      renderTutorialDock();
    });

    $('btn-tut-collapse')?.addEventListener('click', () => {
      audio.unlock();
      uiPrefs.tutorialCollapsed = !uiPrefs.tutorialCollapsed;
      audio.setUiPref?.('tutorialCollapsed', uiPrefs.tutorialCollapsed);
      audio.play('click');
      renderTutorialDock();
    });
    $('btn-tut-skip')?.addEventListener('click', () => {
      audio.unlock();
      uiPrefs.tutorialDismissed = true;
      tutReviewActive = false;
      audio.setUiPref?.('tutorialDismissed', true);
      audio.play('click');
      renderTutorialDock();
      syncSettingsUi();
    });

    // ======================== V7.1 UI 面板收放、导轨、调宽、纪事筛查与资源提示 ========================
    const openHelpModal = (show) => {
      const m = $('help-modal');
      if (m) m.hidden = !show;
    };
    $('btn-help-top')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      openHelpModal($('help-modal')?.hidden !== false);
    });
    $('help-close-x')?.addEventListener('click', () => { audio.play('click'); openHelpModal(false); });
    $('help-close')?.addEventListener('click', () => { audio.play('click'); openHelpModal(false); });

    const toggleHudCleanHide = (forceState = null) => {
      const next = forceState !== null ? Boolean(forceState) : !uiPrefs.hudHidden;
      uiPrefs.hudHidden = next;
      if (next) {
        setResourceMenuOpen(false);
        vassalsOverview.hidden = true;
      }
      audio.setUiPref?.('hudHidden', next);
      applyUiLayout();
    };
    $('btn-hud-restore')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      toggleHudCleanHide(false);
    });

    const toggleMinimapCollapse = (forceState = null) => {
      const next = forceState !== null ? Boolean(forceState) : !uiPrefs.minimapCollapsed;
      uiPrefs.minimapCollapsed = next;
      audio.setUiPref?.('minimapCollapsed', next);
      applyUiLayout();
    };
    $('btn-minimap-toggle')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      toggleMinimapCollapse();
    });

    $('btn-banner-compact')?.addEventListener('click', () => {
      audio.unlock();
      uiPrefs.bannerCompact = !uiPrefs.bannerCompact;
      audio.setUiPref?.('bannerCompact', uiPrefs.bannerCompact);
      audio.play('click');
      applyUiLayout();
    });

    const toggleChronicleDrawer = (forceState = null) => {
      const next = forceState !== null ? Boolean(forceState) : !uiPrefs.chronicleExpanded;
      uiPrefs.chronicleExpanded = next;
      audio.setUiPref?.('chronicleExpanded', next);
      applyUiLayout();
      renderChronicleDrawer();
    };
    $('btn-chronicle-toggle')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      toggleChronicleDrawer();
    });
    $('chronicle-drawer-close')?.addEventListener('click', () => {
      audio.play('click');
      toggleChronicleDrawer(false);
    });
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.chronicle-flt-btn[data-cflt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          chronicleFilter = btn.dataset.cflt || 'all';
          document.querySelectorAll('.chronicle-flt-btn[data-cflt]').forEach((b) => {
            b.classList?.toggle('active', b === btn);
          });
          audio.play('click');
          renderChronicleDrawer();
        });
      });

      document.querySelectorAll('.rail-tab[data-rail-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          const tName = btn.dataset.railTab;
          if (!uiPrefs.sideCollapsed && !uiPrefs.sideHidden && currentTab === tName) {
            uiPrefs.sideCollapsed = true;
            audio.setUiPref?.('sideCollapsed', true);
            audio.play('tab');
            applyUiLayout();
          } else {
            switchTab(tName, true, true);
          }
        });
      });

      document.querySelectorAll('details.collapsible-sec[data-sec]').forEach((dEl) => {
        dEl.addEventListener('toggle', () => {
          const sk = dEl.dataset?.sec;
          if (sk) audio.setSectionOpen?.(sk, Boolean(dEl.open));
        });
      });

      document.addEventListener('click', (e) => {
        if (!openFallbackLeaderMenuId) return;
        const t = e.target;
        if (t?.closest?.('.leader-menu-pop') || t?.closest?.('[data-leader-trigger]')) return;
        closeAllLeaderMenus();
      });
    }

    $('btn-side-collapse')?.addEventListener('click', () => {
      audio.unlock();
      uiPrefs.sideCollapsed = !uiPrefs.sideCollapsed;
      audio.setUiPref?.('sideCollapsed', uiPrefs.sideCollapsed);
      audio.play('tab');
      applyUiLayout();
    });
    $('btn-side-hide')?.addEventListener('click', () => {
      audio.unlock();
      uiPrefs.sideHidden = true;
      audio.setUiPref?.('sideHidden', true);
      audio.play('tab');
      applyUiLayout();
    });
    $('btn-side-restore')?.addEventListener('click', () => {
      audio.unlock();
      uiPrefs.sideHidden = false;
      uiPrefs.sideCollapsed = false;
      audio.setUiPref?.('sideHidden', false);
      audio.setUiPref?.('sideCollapsed', false);
      audio.play('tab');
      applyUiLayout();
    });

    // 右侧政务浮窗左沿拖拽调宽 (300–480px)
    const sideResizer = $('side-resizer');
    if (sideResizer && typeof window !== 'undefined' && window.addEventListener) {
      let resizingSide = false;
      sideResizer.addEventListener('mousedown', (e) => {
        e.preventDefault();
        resizingSide = true;
        sideResizer.classList?.add('dragging');
      });
      window.addEventListener('mousemove', (e) => {
        if (!resizingSide) return;
        const w = Math.max(300, Math.min(480, Math.round((window.innerWidth || 1280) - 56 - e.clientX)));
        uiPrefs.sideWidth = w;
        $('side-panel')?.style?.setProperty?.('--side-w', `${w}px`);
      });
      window.addEventListener('mouseup', () => {
        if (!resizingSide) return;
        resizingSide = false;
        sideResizer.classList?.remove('dragging');
        audio.setUiPref?.('sideWidth', uiPrefs.sideWidth || 356);
      });
    }

    const resourceDock = $('hud-resources');
    const resMoreButton = $('btn-res-more');
    const resMorePanel = $('res-more-panel');
    const resTipEl = $('res-tooltip');
    const vassalsOverview = $('vassals-overview-popover');

    function setResourceMenuOpen(open, restoreFocus = false) {
      resMorePanel.hidden = !open;
      resMoreButton.setAttribute('aria-expanded', String(open));
      resTipEl.hidden = true;
      if (open) vassalsOverview.hidden = true;
      if (restoreFocus) resMoreButton.focus();
    }

    resMoreButton.addEventListener('click', () => {
      setResourceMenuOpen(resMorePanel.hidden);
      audio.play('click');
    });
    document.addEventListener('click', (e) => {
      if (!resMorePanel.hidden && !resourceDock.contains(e.target) && !resTipEl.contains(e.target)) {
        setResourceMenuOpen(false);
      }
    });

    // 资源悬停与键盘聚焦共用同一份季结明细。
    let resTipTimer = null;
    const buildResTooltipHtml = (key) => {
      const f = sim.forecastSeason();
      const totalHh = sim.totalHouseholds();
      switch (key) {
        case 'grain': {
          const spTip = f.spoilagePreview;
          const runwayTip = (f.granarySeasonsLeft >= 99) ? '盈余充裕' : `约 ${f.granarySeasonsLeft} 季`;
          const spHtml = spTip?.enabled
            ? `<div class="rt-line"><span>下一次陈粮折损</span><strong>${spTip.nextDecaySeasons != null ? `${spTip.nextDecaySeasons}季后 -${spTip.nextDecayAmount}` : '暂无'}${spTip.nextExpireSeasons != null ? ` · ${spTip.nextExpireSeasons}季后到期 -${spTip.nextExpireAmount}` : ''}</strong></div>`
            : '';
          return `<b>公仓存粮（可耕上限 ${f.arableCap} 户）</b><div class="rt-line"><span>当前结余 / 可支撑</span><strong>${Math.round(sim.resources.grain)}（${runwayTip}）</strong></div><div class="rt-line"><span>直属郊田预计自产</span><strong>+${Math.round(f.selfGrainProd || 0)}</strong></div><div class="rt-line"><span>属村预计贡粮 / 买粮</span><strong>+${f.expectedTributeGrain || 0} / +${f.expectedTradeBuyGrain || 0}${f.inTransitGrain > 0 ? `（在途 ${f.inTransitGrain}）` : ''}</strong></div><div class="rt-line"><span>民食支出（隶农+非农）</span><strong>-${f.civilianGrainNeed || 0}/季</strong></div><div class="rt-line"><span>军粮支出（巡卫+征召+弓手）</span><strong>-${f.militaryGrainNeed || 0}/季</strong></div>${spHtml}<div class="rt-line"><span>公仓净收支</span><strong>${f.netPublicGrain >= 0 ? '+' : ''}${f.netPublicGrain}/季</strong></div>`;
        }
        case 'army': {
          const psArmy = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
          const isT4Tip = Boolean(psArmy && (psArmy.tier || 1) >= 4);
          const pCnt = isT4Tip ? Math.max(0, Math.round(Number(sim.labor?.patrol) || 0)) : 0;
          const pCapTip = isT4Tip && typeof sim.getPatrolGuardCap === 'function' ? sim.getPatrolGuardCap(psArmy) : 0;
          const pRadTip = isT4Tip && typeof sim.getPatrolRadiusForSettlement === 'function' ? sim.getPatrolRadiusForSettlement(psArmy) : 14;
          const lCnt = actorsMgr.getDeployedMenForSettlement('player_main');
          const lCap = psArmy ? sim.getSettlementMaxArmyCap(psArmy) : (sim.getMainLevyCap ? sim.getMainLevyCap() : 0);
          const effP = Math.round((sim.getWorkEfficiency ? sim.getWorkEfficiency() : 1) * 100);
          return `<b>宗族兵力（脱产与征召分离）</b>${isT4Tip ? `<div class="rt-line"><span>常驻巡卫</span><strong>${pCnt}/${pCapTip} 人（巡防${pRadTip}格 · 季耗 ${f.patrolGrainCost || 0} 粮 · 不折减劳作）</strong></div>` : '<div class="rt-line"><span>常驻巡卫</span><strong>T4「邑」开启</strong></div>'}<div class="rt-line"><span>征召乡勇</span><strong>${lCnt} / ${lCap} 人${f.levyGrainCost > 0 ? `（季耗 ${f.levyGrainCost} 粮）` : ''}</strong></div><div class="rt-line"><span>全邑劳作效率</span><strong>${effP}%</strong></div>`;
        }
        case 'salt': {
          const pScoutTip = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_scout') || null;
          const sg = typeof sim.getSaltGuidanceStatus === 'function' ? sim.getSaltGuidanceStatus(pScoutTip) : null;
          const runway = sg?.runwayText || (sim.resources.salt < 20 ? '偏紧（注意补盐）' : '充足');
          const supplyRow = sg?.supplied && sg?.desc
            ? `<div class="rt-line"><span>供给来源</span><strong>${sg.desc}</strong></div>`
            : `<div class="rt-line"><span>快捷入口</span><strong>点击直达「${sim.bitterSaltUnlocked ? '治邑·煎盐' : '方舆·荒滩寻盐'}」</strong></div>`;
          return `<b>食盐储备</b><div class="rt-line"><span>当前结余</span><strong>${sim.resources.salt.toFixed(1)}</strong></div><div class="rt-line"><span>全村季耗与产</span><strong>${f.netSaltDelta >= 0 ? '+' : ''}${f.netSaltDelta.toFixed(1)}/季</strong></div><div class="rt-line"><span>预计余量</span><strong>${runway}</strong></div>${supplyRow}`;
        }
        case 'wealth':
          return `<b>财货（贝币/布帛）</b><div class="rt-line"><span>当前结余</span><strong>${sim.resources.wealth}</strong></div><div class="rt-line"><span>用途</span><strong>行商通兑·架桥·犒赏</strong></div>`;
        case 'wood':
          return `<b>木石建材</b><div class="rt-line"><span>当前结余</span><strong>${sim.resources.wood}</strong></div><div class="rt-line"><span>季净增耗（含煎盐）</span><strong>${f.netWoodDelta >= 0 ? '+' : ''}${f.netWoodDelta}/季</strong></div>`;
        case 'pop': {
          const psPopTip = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
          const capPopTip = psPopTip ? sim.getSettlementPopCap(psPopTip) : 50;
          return `<b>宗邑户籍明细</b><div class="rt-line"><span>当前总户 / 上限</span><strong>${totalHh} / ${capPopTip}</strong></div><div class="rt-line"><span>核心 / 姻亲</span><strong>${sim.households.core} / ${sim.households.inlaw} 户</strong></div><div class="rt-line"><span>外姓 / 隶农</span><strong>${sim.households.external} / ${sim.households.serf} 户</strong></div>`;
        }
        case 'tech':
          return `<b>格物研习进度</b><div class="rt-line"><span>每季产出</span><strong>+${sim.getSeasonalTechOutput()} 点/季</strong></div><div class="rt-line"><span>待分科技点</span><strong>${Math.floor(sim.tech?.pool || 0)} 点</strong></div><div class="rt-line"><span>当前主研</span><strong>${sim.tech?.activeTechId ? (sim.getTechNode(sim.tech.activeTechId)?.['科技节点名称'] || '已定') : '未定（点击直达）'}</strong></div>`;
        case 'copper':
          return `<b>铜矿/青铜</b><div class="rt-line"><span>当前存量</span><strong>${sim.resources.copper}</strong></div><div class="rt-line"><span>用途</span><strong>升阶高阶城邑·军械</strong></div>`;
        case 'stab': {
          const eq = typeof sim.computeStabilityEquilibrium === 'function' ? sim.computeStabilityEquilibrium() : null;
          const eqRows = eq
            ? eq.items.map((it) => `<div class="rt-line"><span>${it.label}</span><strong>${it.val >= 0 ? `+${it.val}` : it.val}</strong></div>`).join('')
            : '';
          const curStab = Math.round(sim.stability);
          const regText = eq && curStab > eq.equilibrium
            ? `高于均衡点（每超10点每季回归 -0.7）`
            : (curStab >= 95 ? '盛世溢流态（超100溢流每3点→同化/科技+15/属邑忠心+1）' : (curStab >= 80 ? '高稳红利态（农伐产出 +10%）' : '稳态蓄势中'));
          return `<b>宗族稳定度明细</b>
            <div class="rt-line"><span>当前稳定 / 均衡点</span><strong>${curStab} / ${eq ? eq.equilibrium : 65}</strong></div>
            ${eqRows}
            <div class="rt-line"><span>季结趋向</span><strong>${regText}</strong></div>
            <div class="rt-line"><span>征募上限关联</span><strong>${sim.getMilitaryCap ? sim.getMilitaryCap() : Math.floor(totalHh * 0.5)} 兵 / ${totalHh} 户</strong></div>`;
        }
        case 'pres': {
          const fl = typeof sim.getPrestigeFloor === 'function' ? sim.getPrestigeFloor() : 30;
          const aura = typeof sim.getPrestigeAuraBonus === 'function' ? sim.getPrestigeAuraBonus() : 0;
          const dig = Number(sim.lord?.dignity ?? 5);
          return `<b>宗氏威望明细</b>
            <div class="rt-line"><span>当前威望 / 名位底盘</span><strong>${Math.round(sim.prestige)} / ${fl}</strong></div>
            <div class="rt-line"><span>家主「威仪」年产</span><strong>+${dig * 2} 威望/年（每季+${(dig * 0.5).toFixed(1)}）</strong></div>
            <div class="rt-line"><span>士气光环</span><strong>+${aura} 上限（每百威望+4）</strong></div>
            <div class="rt-line"><span>超底盘季衰</span><strong>${sim.prestige > fl ? (sim.prestigeDecayFrozenYear === sim.year ? '今年已行社祭（免衰减）' : '-2%/季（行秋冬季祭祀可冻结）') : '受底盘庇护免衰'}</strong></div>`;
        }
        case 'villages': {
          const cap = sim.getSettlementCapacity();
          return `<b>全图在籍聚落</b><div class="rt-line"><span>在籍 / 上限</span><strong>${cap.active} / ${cap.limit}</strong></div><div class="rt-line"><span>在途流民预留</span><strong>${cap.reserved} 席</strong></div>`;
        }
        case 'vassals':
          return `<b>辖下属邑与宗支</b><div class="rt-line"><span>外姓附庸</span><strong>${sim.getVassalSlotsUsed()} / ${sim.getMaxVassalsCap()}</strong></div><div class="rt-line"><span>宗亲分封</span><strong>${sim.getKinBranches().length} 邑</strong></div><div class="rt-line"><span>提示</span><strong>点击展开跳转总览</strong></div>`;
        default:
          return '';
      }
    };
    const showResTooltip = (anchorEl) => {
      if (!resTipEl || !anchorEl) return;
      const key = anchorEl.dataset?.tipKey;
      const html = buildResTooltipHtml(key);
      if (!html) return;
      if (resTipTimer) { clearTimeout(resTipTimer); resTipTimer = null; }
      resTipEl.innerHTML = html;
      resTipEl.hidden = false;
      const rect = anchorEl.getBoundingClientRect?.();
      if (rect) {
        const vw = window.innerWidth || 1280;
        const left = Math.max(8, Math.min(vw - 260, rect.left));
        const bottom = resMorePanel.hidden ? rect.bottom : resMorePanel.getBoundingClientRect().bottom;
        resTipEl.style.left = `${left}px`;
        resTipEl.style.top = `${bottom + 6}px`;
      }
    };
    const scheduleHideResTooltip = () => {
      if (resTipTimer) clearTimeout(resTipTimer);
      resTipTimer = setTimeout(() => { if (resTipEl) resTipEl.hidden = true; }, 120);
    };
    if (resTipEl && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.res-plaque[data-tip-key]').forEach((el) => {
        el.addEventListener('mouseenter', () => showResTooltip(el));
        el.addEventListener('focusin', () => showResTooltip(el));
        el.addEventListener('mouseleave', scheduleHideResTooltip);
        el.addEventListener('focusout', scheduleHideResTooltip);
      });
      resTipEl.addEventListener('mouseenter', () => {
        if (resTipTimer) { clearTimeout(resTipTimer); resTipTimer = null; }
      });
      resTipEl.addEventListener('mouseleave', scheduleHideResTooltip);
    }

    function confirmSelectedFounding() {
      if (destroyed) return false;
      audio.unlock();
      if (sim.phase !== 'founding' || !selectedFoundTileId) return false;
      const occ = sim.inspectFoundingOccupancy(selectedFoundTileId);
      if (!occ?.ok) return false;
      const targetTileId = selectedFoundTileId;
      const created = sim.foundSettlement(targetTileId, 'player');
      if (created) {
        selectedFoundTileId = null;
        actorsMgr.syncPlayerReconUnits({ quiet: true });
        renderer.foundPreviewProvId = null;
        inspectedProvId = created.anchor_id;
        const defZoom = typeof renderer.getDefaultZoom === 'function' ? renderer.getDefaultZoom() : 0.68;
        renderer.centerOn(created.pos_px[0], created.pos_px[1], defZoom);
        audio.play('found');
        refreshAll();
        if (sandboxCompanion) {
          companionPanel?.render();
          companionAgent?.tick();
        }
        return true;
      }
      return false;
    }

    $('btn-map-confirm-found')?.addEventListener('click', confirmSelectedFounding);

    $('btn-auto-found')?.addEventListener('click', () => {
      if (destroyed || sim.phase !== 'founding') return;
      audio.unlock();
      const bestId = sim.findBestFoundingCandidate({ excludeTileId: selectedFoundTileId });
      if (bestId) {
        selectedFoundTileId = bestId;
        renderer.foundPreviewProvId = bestId;
        const p = sim.provById.get(bestId);
        const defZoom = typeof renderer.getDefaultZoom === 'function' ? renderer.getDefaultZoom() : 0.68;
        if (p) renderer.centerOn(p.centroid_px[0], p.centroid_px[1], defZoom);
        audio.play('click');
        refreshAll();
      }
    });

    $('btn-found-zhongzuo')?.addEventListener('click', () => {
      if (destroyed || sim.phase !== 'founding') return;
      audio.unlock();
      const zzTileId = typeof sim.getClassicBanditStartTileId === 'function' ? sim.getClassicBanditStartTileId() : null;
      if (zzTileId) {
        selectedFoundTileId = zzTileId;
        renderer.foundPreviewProvId = zzTileId;
        const p = sim.provById.get(zzTileId);
        const defZoom = typeof renderer.getDefaultZoom === 'function' ? renderer.getDefaultZoom() : 0.68;
        if (p) renderer.centerOn(p.centroid_px[0], p.centroid_px[1], defZoom);
        audio.play('click');
        refreshAll();
      }
    });

    document.querySelectorAll('.stepper button').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.unlock();
        const slot = btn.dataset.labor;
        const rawDelta = Number(btn.dataset.delta);
        let ok = sim.adjustLabor(slot, rawDelta);
        if (!ok && Math.abs(rawDelta) > 1) {
          const sign = rawDelta > 0 ? 1 : -1;
          for (let step = rawDelta - sign; step !== 0; step -= sign) {
            if (sim.adjustLabor(slot, step)) { ok = true; break; }
          }
        }
        if (ok) {
          if (slot === 'recon') {
            actorsMgr.syncPlayerReconUnits({ quiet: false });
          }
          if (slot === 'water' && rawDelta > 0 && (uiPrefs.tutorialStep || 0) === 3) {
            tutWaterChecked = true;
          }
          audio.play('click');
          refreshAll();
        }
      });
    });

    document.querySelectorAll('.tax-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.unlock();
        sim.taxRate = Number(btn.dataset.tax);
        sim.pushEvent(`调整自由户田租为 ${Math.round(sim.taxRate * 100)}%。`);
        audio.play('click');
        refreshAll();
      });
    });

    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.ref-pol-btn[data-ref-policy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          const pol = btn.dataset.refPolicy;
          if (typeof sim.setRefugeePolicy === 'function') sim.setRefugeePolicy(pol);
          const labels = {
            open_free: '一视同仁（库藏达标可纳外姓）',
            paid_free: '纳资编户（献财粮入外姓）',
            enslave_serf: '悉充隶农（强编为私属）',
            closed: '闭关拒纳（谢绝流民入境）',
          };
          sim.pushEvent(`【流民政令】主邑定流民收容之策为「${labels[pol] || pol}」。`);
          audio.play('policy');
          refreshAll();
        });
      });
    }
    $('chk-refugee-auto-close')?.addEventListener('change', (e) => {
      audio.unlock();
      if (typeof sim.setRefugeeAutoCloseWhenTight === 'function') {
        sim.setRefugeeAutoCloseWhenTight(Boolean(e.target.checked));
      }
      sim.pushEvent(`【流民限流】${sim.refugeeAutoCloseWhenTight ? '已开启' : '已取消'}「公仓粮<150或盐<20自动闭门限流」。`);
      audio.play('click');
      refreshAll();
    });
    $('refugee-relief-target')?.addEventListener('change', (e) => {
      selectedReliefActorId = e.target.value || null;
      customReliefUserEdited = false;
      customReliefGrain = null;
      audio.play('click');
      refreshAll();
    });
    $('refugee-relief-range')?.addEventListener('input', (e) => {
      customReliefUserEdited = true;
      customReliefGrain = Math.max(1, Math.round(Number(e.target.value) || 1));
      refreshAll();
    });
    const onReliefGrainInput = (e) => {
      const raw = Number(e.target.value);
      if (!Number.isFinite(raw)) return;
      customReliefUserEdited = true;
      customReliefGrain = Math.max(1, Math.round(raw));
      refreshAll();
    };
    $('refugee-relief-input')?.addEventListener('input', onReliefGrainInput);
    $('refugee-relief-input')?.addEventListener('change', onReliefGrainInput);
    $('btn-confirm-refugee-relief')?.addEventListener('click', () => {
      audio.unlock();
      if (!selectedReliefActorId) return;
      const r = actorsMgr.relieveRefugeeBand(selectedReliefActorId, customReliefGrain);
      if (r.ok) {
        customReliefUserEdited = false;
        customReliefGrain = null;
      } else if (r.msg) {
        sim.pushEvent(`无法拨粮接济：${r.msg}`);
      }
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });

    $('road-route-select')?.addEventListener('change', () => {
      refreshAll();
    });
    $('btn-road-project').addEventListener('click', () => {
      audio.unlock();
      if (sim.roadProject && sim.roadProject.active) {
        sim.cancelRoadProject();
        audio.play('click');
      } else {
        const selectedKey = $('road-route-select')?.value || null;
        const res = sim.startRoadProject(selectedKey);
        if (!res.ok && res.msg) sim.pushEvent(`无法修路：${res.msg}`);
        audio.play(res.ok ? 'found' : 'click');
      }
      refreshAll();
    });

    $('btn-patrol-route-edit')?.addEventListener('click', () => {
      audio.unlock();
      outpostBuildMode = false;
      patrolRouteEditMode = !patrolRouteEditMode;
      renderer.patrolRouteEditMode = patrolRouteEditMode;
      audio.play('click');
      refreshAll();
    });
    $('btn-patrol-route-reset')?.addEventListener('click', () => {
      audio.unlock();
      patrolRouteEditMode = false;
      renderer.patrolRouteEditMode = false;
      const r = sim.clearPlayerPatrolWaypoints();
      actorsMgr.applyPlayerCustomPatrolRoute?.();
      if (r.msg) sim.pushEvent(`【巡逻路线】${r.msg}`);
      audio.play('click');
      refreshAll();
    });
    $('btn-outpost-build-mode')?.addEventListener('click', () => {
      audio.unlock();
      patrolRouteEditMode = false;
      renderer.patrolRouteEditMode = false;
      outpostBuildMode = !outpostBuildMode;
      audio.play('click');
      refreshAll();
    });
    const handleOutpostActionClick = (e) => {
      const btn = e.target.closest?.('button[data-op-act]');
      if (!btn) return;
      audio.unlock();
      const act = btn.dataset.opAct;
      const opId = btn.dataset.opId;
      let res = null;
      if (act === 'add10') res = sim.assignOutpostGarrison(opId, 10);
      else if (act === 'sub10') res = sim.assignOutpostGarrison(opId, -10);
      else if (act === 'add5') res = sim.assignOutpostGarrison(opId, 5);
      else if (act === 'sub5') res = sim.assignOutpostGarrison(opId, -5);
      else if (act === 'fill') {
        const op = (sim.getPlayerOutposts?.() || []).find((o) => o.id === opId);
        const need = op ? Math.max(0, (op.maxGarrison || 40) - (op.garrisonMen || 0)) : 0;
        res = need > 0 ? sim.assignOutpostGarrison(opId, need) : { ok: false, msg: '该前哨已满编。' };
      } else if (act === 'upgrade') {
        res = typeof sim.upgradeOutpost === 'function' ? sim.upgradeOutpost(opId) : { ok: false, msg: '不支持升级。' };
        if (res?.ok && sim.patrolBaseOutpostId === opId) actorsMgr.applyPlayerCustomPatrolRoute?.();
      } else if (act === 'mobilize') {
        res = actorsMgr.mobilizeFromOutpost(opId);
        if (res?.ok && res.army) {
          selectedActorId = res.army.id;
          inspectedOutpostId = null;
          inspectedProvId = res.army.provId;
        }
      } else if (act === 'patrol_base') {
        res = sim.setPatrolBaseOutpost(sim.patrolBaseOutpostId === opId ? null : opId);
        actorsMgr.applyPlayerCustomPatrolRoute?.();
      } else if (act === 'caravan_hq') {
        res = sim.setCaravanHomeOutpost(sim.caravanHomeOutpostId === opId ? null : opId);
      }
      if (res && !res.ok && res.msg) sim.emitToast?.(res.msg);
      audio.play(res?.ok ? 'policy' : 'click');
      refreshAll();
    };
    $('outpost-manage-list')?.addEventListener('click', handleOutpostActionClick);
    $('outpost-inspect-actions')?.addEventListener('click', handleOutpostActionClick);

    $('act-relief').addEventListener('click', () => {
      audio.unlock();
      const r = sim.applyPolicy('relief');
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('act-sacrifice').addEventListener('click', () => {
      audio.unlock();
      const r = sim.applyPolicy('sacrifice');
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('draft-count-range')?.addEventListener('input', (e) => {
      const room = getPlayerDraftRoom();
      customDraftUserEdited = true;
      customDraftCount = Math.max(1, Math.min(Math.max(1, room), Math.round(Number(e.target.value) || 1)));
      customArcherCount = Math.max(0, Math.min(customDraftCount, customArcherCount));
      syncDraftSizeUI();
    });
    const onDraftInputChanged = (e) => {
      const room = getPlayerDraftRoom();
      const raw = Number(e.target.value);
      if (!Number.isFinite(raw)) return;
      customDraftUserEdited = true;
      customDraftCount = Math.max(1, Math.min(Math.max(1, room), Math.round(raw)));
      customArcherCount = Math.max(0, Math.min(customDraftCount, customArcherCount));
      syncDraftSizeUI();
    };
    $('draft-count-input')?.addEventListener('input', onDraftInputChanged);
    $('draft-count-input')?.addEventListener('change', onDraftInputChanged);
    $('draft-archer-range')?.addEventListener('input', (e) => {
      const total = Math.max(1, customDraftCount || getPlayerDraftRoom() || 1);
      customArcherCount = Math.max(0, Math.min(total, Math.round(Number(e.target.value) || 0)));
      syncDraftSizeUI();
    });
    const onArcherInputChanged = (e) => {
      const total = Math.max(1, customDraftCount || getPlayerDraftRoom() || 1);
      const raw = Number(e.target.value);
      if (!Number.isFinite(raw)) return;
      customArcherCount = Math.max(0, Math.min(total, Math.round(raw)));
      syncDraftSizeUI();
    };
    $('draft-archer-input')?.addEventListener('input', onArcherInputChanged);
    $('draft-archer-input')?.addEventListener('change', onArcherInputChanged);
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.draft-preset-btn[data-draft-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          audio.play('click');
          const room = Math.max(1, getPlayerDraftRoom());
          const p = btn.dataset.draftPreset;
          if (p === 'min') {
            customDraftUserEdited = true;
            customDraftCount = Math.min(room, 5);
          } else if (p === 'half') {
            customDraftUserEdited = true;
            customDraftCount = Math.max(1, Math.floor(room / 2));
          } else {
            customDraftUserEdited = false;
            customDraftCount = room;
          }
          customArcherCount = Math.max(0, Math.min(customDraftCount, customArcherCount));
          syncDraftSizeUI();
        });
      });
      document.querySelectorAll('.draft-split-preset-btn[data-draft-split]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          audio.play('click');
          const total = Math.max(1, customDraftCount || getPlayerDraftRoom() || 1);
          const sp = btn.dataset.draftSplit;
          if (sp === 'none') customArcherCount = 0;
          else if (sp === 'guard2') customArcherCount = Math.floor(total / 3);
          else if (sp === 'guard1') customArcherCount = Math.floor(total / 2);
          syncDraftSizeUI();
        });
      });
    }
    $('act-raise-army').addEventListener('click', () => {
      audio.unlock();
      const reqCount = customDraftUserEdited ? customDraftCount : null;
      const r = actorsMgr.draftMilitiaPolicy({ count: reqCount, archerCount: customArcherCount });
      if (r.ok) {
        customDraftUserEdited = false;
        customDraftCount = null;
        customArcherCount = 0;
      }
      if (!r.ok && r.msg) sim.pushEvent(`无法征召：${r.msg}`);
      audio.play(r.ok ? 'march' : 'click');
      refreshAll();
    });
    $('btn-sell-captives-quick')?.addEventListener('click', () => {
      audio.unlock();
      const r = sim.liquidateCaptiveSlaves();
      if (r.msg) showBriefToast(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('act-disband-levy')?.addEventListener('click', () => {
      audio.unlock();
      const r = actorsMgr.disbandMainLevies();
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('btn-recruit-cavalry')?.addEventListener('click', () => {
      audio.unlock();
      const req = Math.max(1, Math.round(Number($('draft-cavalry-input')?.value) || 1));
      const r = actorsMgr.recruitCavalry(sim.playerSettlementId, req);
      if (r.msg) showBriefToast(r.msg);
      audio.play(r.ok ? 'march' : 'click');
      refreshAll();
    });
    $('btn-recruit-chariot')?.addEventListener('click', () => {
      audio.unlock();
      const req = Math.max(1, Math.round(Number($('draft-chariot-input')?.value) || 1));
      const r = actorsMgr.recruitChariots(sim.playerSettlementId, req);
      if (r.msg) showBriefToast(r.msg);
      audio.play(r.ok ? 'march' : 'click');
      refreshAll();
    });
    $('draft-cavalry-input')?.addEventListener('input', () => refreshAll());
    $('draft-chariot-input')?.addEventListener('input', () => refreshAll());
    $('act-ambush').addEventListener('click', () => {
      audio.unlock();
      const r = actorsMgr.activateAmbush();
      if (!r.ok && r.msg) sim.pushEvent(`无法设伏：${r.msg}`);
      refreshAll();
    });
    $('act-corvee')?.addEventListener('click', () => {
      audio.unlock();
      const r = sim.applyPolicy('corvee');
      if (!r.ok && r.msg) sim.pushEvent(`无法大兴徭役：${r.msg}`);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('act-total-war')?.addEventListener('click', () => {
      audio.unlock();
      const r = sim.applyPolicy('total_war');
      if (!r.ok && r.msg) sim.pushEvent(`无法倾邑死战：${r.msg}`);
      audio.play(r.ok ? 'march' : 'click');
      refreshAll();
    });
    $('act-reform')?.addEventListener('click', () => {
      audio.unlock();
      const r = sim.applyPolicy('reform');
      if (!r.ok && r.msg) sim.pushEvent(`无法强推变法：${r.msg}`);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('talent-role-select')?.addEventListener('change', (e) => {
      sim.talentSearchTarget = e.target.value;
      audio.play('click');
      refreshAll();
    });
    $('act-talent-decree')?.addEventListener('click', () => {
      audio.unlock();
      const role = $('talent-role-select')?.value || sim.talentSearchTarget || 'steward';
      const r = sim.applyPolicy('talent_decree', { role });
      if (!r.ok && r.msg) sim.pushEvent(`无法发求贤令：${r.msg}`);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('act-rally-crusade')?.addEventListener('click', () => {
      audio.unlock();
      const r = actorsMgr.activateRallyCrusade();
      if (!r.ok && r.msg) sim.pushEvent(`无法誓师讨逆：${r.msg}`);
      audio.play(r.ok ? 'march' : 'click');
      refreshAll();
    });

    for (const prefix of ['govern', 'inspect']) {
      for (const [kind, action] of [['wall', 'upgradeTownWall'], ['dike', 'upgradeTownDike']]) {
        const btn = $(prefix + '-' + kind + '-upgrade');
        btn?.addEventListener('click', () => {
          if (!btn.dataset.sid || sim.phase !== 'playing' || typeof sim[action] !== 'function') return;
          const site = sim.settlementById.get(btn.dataset.sid);
          if (!site || site.owner !== 'player') return;
          audio.unlock();
          const result = sim[action](site);
          if (!result.ok && (result.reason || result.msg)) sim.emitToast(result.reason || result.msg);
          audio.play(result.ok ? 'found' : 'click');
          refreshAll();
        });
      }
    }

    $('btn-upgrade-main').addEventListener('click', () => {
      audio.unlock();
      const ps=sim.settlementById.get(sim.playerSettlementId);
      const r=ps?.tier===4 && !sim.hasZhouEnfeoffment(ps) ? sim.requestZhouEnfeoffment(ps) : sim.upgradeMainSettlement();
      if (r.ok) actorsMgr.syncPlayerReconUnits({ quiet: false });
      if (!r.ok && r.msg) sim.pushEvent(`无法升阶：${r.msg}`);
      audio.play(r.ok ? 'found' : 'click');
      refreshAll();
    });
    $('trade-buy-select').addEventListener('change', (e) => {
      sim.setTradeConfig({ buyGoal: e.target.value });
      audio.play('click');
      refreshAll();
    });
    $('trade-sell-select').addEventListener('change', (e) => {
      sim.setTradeConfig({ sellCargo: e.target.value });
      audio.play('click');
      refreshAll();
    });
    $('trade-route-select').addEventListener('change', (e) => {
      sim.setTradeConfig({ routePref: e.target.value });
      audio.play('click');
      refreshAll();
    });
    for (const k of ['grain', 'salt', 'wealth', 'wood', 'copper']) {
      $(`export-allow-${k}`)?.addEventListener('change', (e) => {
        audio.unlock();
        sim.setPlayerExportRule(k, { allowSell: Boolean(e.target.checked) });
        audio.play('click');
        refreshAll();
      });
      $(`export-floor-${k}`)?.addEventListener('change', (e) => {
        const val = Math.max(0, Math.round(Number(e.target.value) || 0));
        sim.setPlayerExportRule(k, { floor: val });
        refreshAll();
      });
    }
    $('winter-labor-select')?.addEventListener('change', (e) => {
      sim.setWinterLaborTarget(e.target.value);
      tutWinterTouched = true;
      sim.pushEvent(`【冬闲预案】冬季转岗副业已设为「${e.target.options?.[e.target.selectedIndex]?.text || e.target.value}」。`);
      audio.play('click');
      refreshAll();
    });
    $('new-pop-slot-select')?.addEventListener('change', (e) => {
      sim.setNewPopDefaultSlot(e.target.value);
      sim.pushEvent(`【新户落槽】新增人口默认去向已设为「${e.target.options?.[e.target.selectedIndex]?.text || e.target.value}」。`);
      audio.play('click');
      refreshAll();
    });
    $('btn-brew-salt').addEventListener('click', () => {
      audio.unlock();
      const r = sim.brewBitterSalt();
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play('click');
      refreshAll();
    });
    $('btn-free-serfs').addEventListener('click', () => {
      audio.unlock();
      const r = sim.freeSerfsReform();
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });

    $('npc-caravan-sell-select')?.addEventListener('change', () => {
      audio.play('click');
      refreshAll();
    });
    $('npc-caravan-buy-select')?.addEventListener('change', () => {
      audio.play('click');
      refreshAll();
    });
    $('btn-send-caravan').addEventListener('click', (e) => {
      audio.unlock();
      const sellKey = $('npc-caravan-sell-select')?.value || 'grain';
      const buyKey = $('npc-caravan-buy-select')?.value || 'wealth';
      const r = actorsMgr.dispatchPlayerCaravan(e.currentTarget.dataset.sid, { sellKey, buyKey });
      if (!r.ok && r.msg) sim.pushEvent(`无法派商：${r.msg}`);
      refreshAll();
    });
    for (const tierKey of ['light', 'medium', 'heavy']) {
      $(`btn-gift-wealth-${tierKey}`)?.addEventListener('click', (e) => {
        audio.unlock();
        const r = sim.giftWealthToVillage(e.currentTarget.dataset.sid, tierKey);
        if (!r.ok && r.msg) sim.pushEvent(r.msg);
        audio.play(r.ok ? 'policy' : 'click');
        refreshAll();
      });
    }
    $('btn-attack-wild-actor')?.addEventListener('click', (e) => {
      audio.unlock();
      const aid = e.currentTarget.dataset.actorId;
      const r = actorsMgr.orderAttackActor(aid);
      if (!r.ok && r.msg) {
        sim.pushEvent(`无法截击：${r.msg}`);
        audio.play('click');
      } else if (r.ok) {
        emitCommandFeedback(r, 'intercept');
      }
      refreshAll();
    });
    function attackInspectedOutpost(outpostId) {
      const result = actorsMgr.orderAttackOutpost(outpostId);
      if (result.ok) emitCommandFeedback(result, 'attack', result.outpost.anchor_id);
      else if (result.msg) sim.pushEvent(result.msg);
      refreshAll();
    }

    $('btn-attack-outpost')?.addEventListener('click', () => {
      if (!inspectedOutpostId) return;
      audio.unlock();
      attackInspectedOutpost(inspectedOutpostId);
    });

    $('bridge-crossing-select')?.addEventListener('change', () => renderInspectTab());
    for (const [id, action] of [['btn-capture-bridge', 'captureBridge'], ['btn-demolish-bridge', 'startBridgeDemolition']]) {
      $(id)?.addEventListener('click', () => {
        audio.unlock();
        const actor = actorsMgr.actors.find((a) => a.id === actorsMgr.selectedActorId && a.faction === 'player');
        if (!actor) return;
        const result = actorsMgr[action](actor.id, Number($('bridge-crossing-select').value));
        if (!result.ok && result.msg) sim.pushEvent(result.msg);
        refreshAll();
      });
    }
    $('btn-build-bridge')?.addEventListener('click', () => {
      audio.unlock();
      const r = actorsMgr.startBridgeProject(null, Number($('bridge-crossing-select').value) || null);
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      refreshAll();
    });
    $('flood-warn-go-water')?.addEventListener('click', () => {
      audio.unlock();
      sim.pendingFloodWarning = null;
      navigateTo({ tab: 'govern', subtab: 'labor', targetId: 'labor-row-water', withSound: true });
    });
    $('flood-warn-confirm')?.addEventListener('click', () => {
      audio.unlock();
      sim.pendingFloodWarning = null;
      audio.play('click');
      refreshAll();
    });
    $('btn-set-trade-priority').addEventListener('click', (e) => {
      audio.unlock();
      const sid = e.currentTarget.dataset.sid;
      if (!sid) return;
      const s = sim.settlementById.get(sid);
      const removing = sim.tradeConfig?.priorityTargetId === sid;
      sim.setTradeConfig({ priorityTargetId: removing ? null : sid });
      sim.pushEvent(removing
        ? `【取消商路优先】自动商队恢复按全局商路偏好择优通行。`
        : `【指定优先商路】已将【${s?.name || sid}】设为自动商队优先往来目标。`);
      audio.play('click');
      refreshAll();
    });
    $('btn-gift-grain').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.giftGrainToVillage(e.currentTarget.dataset.sid);
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('btn-public-study').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.publicStudyAtNpc(e.currentTarget.dataset.sid, $('npc-tech-select').value || null);
      if (!r.ok && r.msg) sim.pushEvent(`游学受阻：${r.msg}`);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('btn-steal-tech').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.startTechStealMission(e.currentTarget.dataset.sid, $('npc-tech-select').value || null, false);
      if (!r.ok && r.msg) sim.pushEvent(`潜入受阻：${r.msg}`);
      audio.play('click');
      refreshAll();
    });
    $('btn-steal-tech-heavy').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.startTechStealMission(e.currentTarget.dataset.sid, $('npc-tech-select').value || null, true);
      if (!r.ok && r.msg) sim.pushEvent(`重金偷师受阻：${r.msg}`);
      audio.play('click');
      refreshAll();
    });
    $('btn-marry-npc').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.marryWithVillage(e.currentTarget.dataset.sid);
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('npc-alliance-war-select').addEventListener('change', renderInspectTab);
    const applyNpcDiplomacy = (command) => (e) => {
      audio.unlock();
      const result = command(e.currentTarget.dataset.sid, $('npc-alliance-war-select').value);
      if (!result.ok && result.msg) sim.pushEvent(result.msg);
      audio.play(result.ok ? 'policy' : 'click');
      refreshAll();
    };
    $('btn-ally-npc').addEventListener('click', (e) => {
      const id = e.currentTarget.dataset.sid;
      if (!sim.getNpcAlliance(id)) return applyNpcDiplomacy((sid) => sim.formNpcAlliance(sid))(e);
      const name = sim.settlementById.get(id)?.name || '该邑';
      if (!window.confirm(`确定与【${name}】解除盟约？本盟约的互不侵犯与盟友支援将结束，其他条约不变。`)) return;
      applyNpcDiplomacy((sid) => sim.dissolveNpcAlliance(sid))(e);
    });
    $('btn-declare-npc-war').addEventListener('click', applyNpcDiplomacy((id) => sim.declareNpcWar(id)));
    $('btn-invite-npc-ally').addEventListener('click', applyNpcDiplomacy((id, war) => sim.inviteNpcAlly(id, war)));
    $('btn-npc-allied-aid').addEventListener('click', applyNpcDiplomacy((id, war) => actorsMgr.requestNpcAllySupport(id, war, 'aid')));
    $('btn-npc-allied-attack').addEventListener('click', applyNpcDiplomacy((id, war) => actorsMgr.requestNpcAllySupport(id, war, 'attack')));
    $('btn-vassalize-npc').addEventListener('click', (e) => {
      audio.unlock();
      const sid = e.currentTarget.dataset.sid;
      const r = sim.vassalizePeacefully(sid);
      if (r.ok) {
        actorsMgr.purgeSettlementFormerUnits(sid);
      } else if (r.msg) {
        sim.pushEvent(`无法招安：${r.msg}`);
      }
      audio.play(r.ok ? 'found' : 'click');
      refreshAll();
    });
    $('res-vassals-plaque').addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      setResourceMenuOpen(false);
      vassalsOverview.hidden = false;
      refreshAll();
      $('vassals-pop-close').focus();
    });
    $('vassals-pop-close').addEventListener('click', () => {
      audio.play('click');
      vassalsOverview.hidden = true;
      resMoreButton.focus();
    });

    $('vassal-batch-open').addEventListener('click', () => {
      vassalsOverview.hidden = true;
      navigateTo({ tab: 'policy', subtab: 'draft', targetId: 'vassal-batch-wrap', expandIds: ['vassal-batch-wrap'], withSound: true });
    });

    // ======================== 批量迁户弹窗 ========================
    let batchTransferState = {
      popKind: 'free',
      totalTarget: null,
      selectedMap: {},
      rowCountMap: {},
      submitting: false,
    };

    function _buildBatchTransferPlanFromState() {
      const subjects = [...sim.getExternalVassals(), ...sim.getKinBranches()];
      const items = subjects.map((s) => {
        const hasSel = Object.prototype.hasOwnProperty.call(batchTransferState.selectedMap, s.id);
        const hasCnt = Object.prototype.hasOwnProperty.call(batchTransferState.rowCountMap, s.id);
        return {
          settlementId: s.id,
          selected: hasSel ? Boolean(batchTransferState.selectedMap[s.id]) : true,
          requestedCount: hasCnt ? batchTransferState.rowCountMap[s.id] : null,
        };
      });
      return {
        popKind: batchTransferState.popKind,
        totalTarget: batchTransferState.totalTarget,
        items,
      };
    }

    function openBatchTransferModal() {
      const modal = $('batch-transfer-modal');
      if (!modal || sim.phase !== 'playing') return;
      batchTransferState = {
        popKind: 'free',
        totalTarget: null,
        selectedMap: {},
        rowCountMap: {},
        submitting: false,
      };
      if ($('batch-transfer-kind')) $('batch-transfer-kind').value = 'free';
      modal.hidden = false;
      renderBatchTransferModal();
    }

    function closeBatchTransferModal() {
      const modal = $('batch-transfer-modal');
      if (modal) modal.hidden = true;
      batchTransferState.submitting = false;
    }

    function renderBatchTransferModal() {
      const modal = $('batch-transfer-modal');
      if (!modal || modal.hidden || typeof sim.previewBatchTransferToMain !== 'function') return;
      const plan = _buildBatchTransferPlanFromState();
      const prev = sim.previewBatchTransferToMain(plan);
      const totalInput = $('batch-transfer-total');
      if (totalInput) {
        totalInput.max = String(prev.maxPossibleAcrossSelected);
        if (typeof document === 'undefined' || document.activeElement !== totalInput) {
          totalInput.value = String(prev.totalAssigned);
        }
      }
      const listEl = $('batch-transfer-list');
      if (listEl) {
        if (prev.rows.length === 0) {
          listEl.innerHTML = '<p class="hint-text">当前尚无直属外姓附庸或宗支分邑可供迁入。</p>';
        } else {
          listEl.innerHTML = prev.rows.map((r) => `
            <div class="batch-transfer-row ${r.eligible ? '' : 'is-disabled'}">
              <input type="checkbox" data-bt-chk="${r.settlementId}" ${r.selected ? 'checked' : ''} ${r.eligible ? '' : 'disabled'} aria-label="选择${r.name}" />
              <div>
                <b>${r.name}</b> <small style="color:#a99f89">(${r.isKin ? '宗支' : '外姓'} · ${r.beforeHh}户 → ${r.afterHh}户)</small>
                ${r.eligible
                  ? `<div style="font-size:11px;color:#b8ae96;">本季可迁 ≤${r.perMax} 户 · 冷却 1 季 · 路粮 ${r.grainCost} 粮</div>`
                  : `<div style="font-size:11px;color:#e5a58d;">不可参加：${r.ineligibleReason}</div>`}
              </div>
              <input type="number" data-bt-cnt="${r.settlementId}" min="0" max="${r.perMax}" value="${r.assigned}" ${r.eligible && r.selected ? '' : 'disabled'} aria-label="${r.name}迁入户数" />
            </div>
          `).join('');
          listEl.querySelectorAll('[data-bt-chk]').forEach((el) => {
            el.addEventListener('change', () => {
              batchTransferState.selectedMap[el.dataset.btChk] = el.checked;
              if (!el.checked) delete batchTransferState.rowCountMap[el.dataset.btChk];
              renderBatchTransferModal();
            });
          });
          listEl.querySelectorAll('[data-bt-cnt]').forEach((el) => {
            el.addEventListener('change', () => {
              const sid = el.dataset.btCnt;
              const v = Math.max(0, Math.round(Number(el.value) || 0));
              batchTransferState.rowCountMap[sid] = v;
              batchTransferState.totalTarget = null;
              renderBatchTransferModal();
            });
          });
        }
      }
      const sumEl = $('batch-transfer-summary');
      if (sumEl) {
        const kindTxt = prev.popKind === 'serf' ? '隶农' : '自由户';
        sumEl.innerHTML = `
          <p>本次合计迁入：<b>${prev.totalAssigned}</b> 户${kindTxt}（涉及 ${prev.activeSources} 座属邑，各进 1 季迁户冷却）</p>
          <p>主邑人口变化：${prev.mainBefore} → <b>${prev.mainAfter}</b> / ${prev.mainCap} 户（迁后余容 ${prev.mainRoomAfter} 户）</p>
          <p>总路粮消耗：<b>${prev.totalGrainCost}</b> 粮（公仓现存 ${prev.grainAvailable} 粮）</p>
          ${prev.msg ? `<p class="confirm-preview-warn">${prev.msg}</p>` : ''}
        `;
      }
      const subBtn = $('btn-batch-transfer-submit');
      if (subBtn) {
        subBtn.disabled = !prev.ok || batchTransferState.submitting;
      }
    }

    $('vassal-batch-transfer-open')?.addEventListener('click', () => {
      audio.unlock();
      audio.play('click');
      vassalsOverview.hidden = true;
      openBatchTransferModal();
    });
    $('btn-batch-transfer-close')?.addEventListener('click', closeBatchTransferModal);
    $('btn-batch-transfer-cancel')?.addEventListener('click', closeBatchTransferModal);
    $('batch-transfer-kind')?.addEventListener('change', (ev) => {
      batchTransferState.popKind = ev.target.value === 'serf' ? 'serf' : 'free';
      batchTransferState.rowCountMap = {};
      batchTransferState.totalTarget = null;
      renderBatchTransferModal();
    });
    $('batch-transfer-total')?.addEventListener('change', (ev) => {
      batchTransferState.rowCountMap = {};
      batchTransferState.totalTarget = Math.max(0, Math.round(Number(ev.target.value) || 0));
      renderBatchTransferModal();
    });
    $('btn-batch-transfer-submit')?.addEventListener('click', () => {
      if (batchTransferState.submitting) return;
      batchTransferState.submitting = true;
      const btn = $('btn-batch-transfer-submit');
      if (btn) btn.disabled = true;
      try {
        audio.unlock();
        const plan = _buildBatchTransferPlanFromState();
        const r = sim.executeBatchTransferToMain(plan);
        audio.play(r.ok ? 'policy' : 'click');
        showBriefToast(r.msg || (r.ok ? '批量迁户完成' : '批量迁户失败'));
        if (r.ok) {
          closeBatchTransferModal();
        } else {
          batchTransferState.submitting = false;
          renderBatchTransferModal();
        }
        refreshAll();
      } finally {
        batchTransferState.submitting = false;
      }
    });

    // ======================== 解除附庸 / 迁清撤邑 确认弹窗 ========================
    let vassalConfirmState = { mode: null, sid: null, submitting: false };

    function openVassalConfirmModal(mode, sid) {
      const modal = $('vassal-action-confirm-modal');
      if (!modal || !sid) return;
      vassalConfirmState = { mode, sid, submitting: false };
      modal.hidden = false;
      renderVassalConfirmModal();
    }

    function closeVassalConfirmModal() {
      const modal = $('vassal-action-confirm-modal');
      if (modal) modal.hidden = true;
      vassalConfirmState = { mode: null, sid: null, submitting: false };
    }

    function renderVassalConfirmModal() {
      const modal = $('vassal-action-confirm-modal');
      if (!modal || modal.hidden || !vassalConfirmState.sid) return;
      const { mode, sid } = vassalConfirmState;
      const kickerEl = $('vassal-confirm-kicker');
      const titleEl = $('vassal-confirm-title');
      const bodyEl = $('vassal-confirm-body');
      const submitBtn = $('btn-vassal-confirm-submit');

      if (mode === 'release') {
        const prev = sim.previewReleaseForeignVassal?.(sid, actorsMgr);
        if (kickerEl) kickerEl.textContent = '外姓附庸 · 和平解约确认';
        if (titleEl) titleEl.textContent = `解除【${prev?.settlementName || sid}】附庸之约`;
        if (bodyEl && prev) {
          const tb = prev.tribute || { grain: 0, wealth: 0, wood: 0, copper: 0 };
          const childHtml = prev.children?.length > 0
            ? `<p class="confirm-preview-warn">一并脱离的下辖子属邑（保持隶属原母城）：${prev.children.map((c) => `${c.name}(${c.households}户)`).join('、')}</p>`
            : '<p>下辖子属邑：无</p>';
          bodyEl.innerHTML = `
            <p>附庸名额变化：${prev.curVassals}/${prev.cap} → <b>${prev.afterVassals}/${prev.cap}</b>（立即释放 1 席，可按原条件招安新城镇）</p>
            <p>失去现有岁贡：每季 -${tb.grain} 粮、-${tb.wealth} 财${tb.wood > 0 ? `、-${tb.wood} 木` : ''}${tb.copper > 0 ? `、-${tb.copper} 金` : ''}；同步失去迁户与征调协军权限</p>
            <p>解约后归属：保留户口（${prev.households}户）、库存与城阶，转为<b>${prev.nextOwnerLabel}</b></p>
            ${childHtml}
            <p>外交与冷却：不改变稳定、威望与当前好感（${prev.currentRel}）；享一季双向停战（${prev.truceDays}日），同邑 ${prev.reattachCooldownDays} 日内不可重附</p>
            ${!prev.ok ? `<p class="confirm-preview-warn">拦截原因：${prev.msg}</p>` : ''}
          `;
        }
        if (submitBtn) {
          submitBtn.textContent = '确认解除附庸';
          submitBtn.disabled = !prev?.ok || vassalConfirmState.submitting;
        }
      } else if (mode === 'clear_abandon') {
        const prev = sim.previewClearAndAbandonVassal?.(sid, actorsMgr);
        if (kickerEl) kickerEl.textContent = '外姓附庸 · 迁清并撤邑确认';
        if (titleEl) titleEl.textContent = `迁清【${prev?.settlementName || sid}】并撤销旧邑`;
        if (bodyEl && prev) {
          const childHtml = prev.children?.length > 0
            ? `<p class="confirm-preview-warn">撤邑后恢复自主的下辖子属邑：${prev.children.map((c) => `${c.name}(${c.households}户)`).join('、')}</p>`
            : '<p>下辖子属邑：无</p>';
          bodyEl.innerHTML = `
            <p>迁走人口（保留原户类）：自由户 <b>${prev.freeCount}</b> 户 + 隶农 <b>${prev.serfCount}</b> 户 = 共 <b>${prev.totalHh}</b> 户（本季迁户上限 ${prev.transferCap} 户）</p>
            <p>主邑容量变化：${prev.mainBefore} → <b>${prev.mainAfter}</b> / ${prev.mainCap} 户（迁后余容 ${prev.mainRoomAfter} 户）</p>
            <p>路粮与冷却：耗 <b>${prev.grainCost}</b> 粮（现存 ${prev.grainAvailable} 粮），记为一次迁户</p>
            <p>旧邑与名额：旧邑归 0 户并转为可重新开拓的废弃旧址，立即释放 1 席附庸名额（${prev.curVassals}/${prev.cap} → <b>${prev.afterVassals}/${prev.cap}</b>）</p>
            ${childHtml}
            <p>资源说明：只办理迁户，不获旧邑库存、战利品、俘口或额外威望，不产生流民。</p>
            ${!prev.ok ? `<p class="confirm-preview-warn">拦截原因：${prev.msg}</p>` : ''}
          `;
        }
        if (submitBtn) {
          submitBtn.textContent = '确认迁清并撤邑';
          submitBtn.disabled = !prev?.ok || vassalConfirmState.submitting;
        }
      }
    }

    $('btn-vassal-release')?.addEventListener('click', (e) => {
      const sid = e.currentTarget.dataset.sid;
      if (!sid) return;
      audio.unlock();
      audio.play('click');
      openVassalConfirmModal('release', sid);
    });
    $('btn-vassal-clear-abandon')?.addEventListener('click', (e) => {
      const sid = e.currentTarget.dataset.sid;
      if (!sid) return;
      audio.unlock();
      audio.play('click');
      openVassalConfirmModal('clear_abandon', sid);
    });
    $('btn-vassal-confirm-close')?.addEventListener('click', closeVassalConfirmModal);
    $('btn-vassal-confirm-cancel')?.addEventListener('click', closeVassalConfirmModal);
    $('btn-vassal-confirm-submit')?.addEventListener('click', () => {
      if (vassalConfirmState.submitting || !vassalConfirmState.sid) return;
      vassalConfirmState.submitting = true;
      const btn = $('btn-vassal-confirm-submit');
      if (btn) btn.disabled = true;
      try {
        audio.unlock();
        const { mode, sid } = vassalConfirmState;
        const r = mode === 'release'
          ? sim.releaseForeignVassalPeacefully(sid, actorsMgr)
          : sim.clearAndAbandonVassal(sid, actorsMgr);
        audio.play(r.ok ? 'policy' : 'click');
        showBriefToast(r.msg || (r.ok ? '操作已完成' : '操作失败'));
        if (r.ok) {
          closeVassalConfirmModal();
        } else {
          vassalConfirmState.submitting = false;
          renderVassalConfirmModal();
        }
        refreshAll();
      } finally {
        vassalConfirmState.submitting = false;
      }
    });
    $('vassal-batch-wrap').addEventListener('toggle', renderVassalBatch);
    $('vassal-batch-list').addEventListener('change', (event) => {
      const id = event.target.dataset.batchSettlement;
      if (!id) return;
      if (event.target.checked) withheldBatch.delete(id);
      else withheldBatch.add(id);
      renderVassalBatch();
    });
    for (const id of ['count', 'archers']) {
      for (const suffix of ['', '-range']) {
        $('vassal-batch-' + id + suffix).addEventListener('input', (event) => {
          if (event.currentTarget.value === '') return;
          const value = Number(event.currentTarget.value);
          if (!Number.isFinite(value)) return;
          if (id === 'count') batchCount = Math.max(1, Math.round(value));
          else batchArchers = Math.max(0, Math.round(value));
          renderVassalBatch();
        });
        $('vassal-batch-' + id + suffix).addEventListener('blur', renderVassalBatch);
      }
    }
    $('vassal-batch-submit').addEventListener('click', () => {
      const result = actorsMgr.levyVassalBatch(batchEligibleIds(), Number($('vassal-batch-count-range').value), batchArchers);
      showBriefToast(result.msg);
      if (result.ok) {
        batchCount = null;
        batchArchers = 0;
      }
      refreshAll();
    });
    $('vassal-autonomous-warfare').addEventListener('change', (event) => {
      const setting = event.currentTarget;
      const settlement = sim.settlementById.get(setting.dataset.sid);
      if (!sim.isDirectPlayerSubject(settlement) || settlement.isKinBranch) return;
      settlement.autonomousWarfare = setting.checked;
      const war = actorsMgr.autonomousCampaign;
      if (!setting.checked && war?.sponsorId === settlement.id) actorsMgr._endCampaignOrders('宗主收回自主用兵许可。', war);
      refreshAll();
    });

    $('campaign-order-wrap').addEventListener('toggle', () => renderCampaignForm(campaignDraftTarget));
    $('campaign-responder-list').addEventListener('change', (event) => {
      const id = event.target.dataset.campaignLeader;
      if (!id) return;
      if (event.target.checked) withheldLeaders.delete(id);
      else withheldLeaders.add(id);
      renderCampaignForm(campaignDraftTarget);
    });
    for (const key of bountyKeys) {
      $('campaign-bounty-' + key).addEventListener('input', () => renderCampaignForm(campaignDraftTarget));
    }
    $('btn-campaign-start').addEventListener('click', (event) => {
      const selected = actorsMgr.getCampaignResponders()
        .filter(({ leader, quote }) => quote.ok && !withheldLeaders.has(leader.id))
        .map(({ leader }) => leader.id);
      const targetId = event.currentTarget.dataset.sid;
      const funds = readResourceAmounts('campaign-bounty', bountyKeys);
      const result = actorsMgr.campaign?.phase === 'awaitingOrder'
        ? actorsMgr.continueCampaign(targetId, funds)
        : actorsMgr.startCampaign(targetId, selected, funds);
      campaignQuoteKey = '';
      showBriefToast(result.msg);
      refreshAll();
    });
    document.querySelectorAll('[data-campaign-cancel]').forEach((button) => button.addEventListener('click', () => {
      const awaitingOrder = actorsMgr.campaign?.phase === 'awaitingOrder';
      const result = actorsMgr.cancelCampaign();
      if (result.ok) showBriefToast(awaitingOrder ? '联军已奉令班师。' : '已撤回征讨令，幸存联军将返乡。');
      else showBriefToast(result.msg);
      refreshAll();
    }));
    document.querySelectorAll('[data-campaign-continue]').forEach((button) => button.addEventListener('click', () => {
      vassalsOverview.hidden = true;
      navigateTo({ tab: 'inspect', subtab: 'military', targetId: 'campaign-order-wrap', withSound: true });
      showBriefToast('点击下一处目标，在方舆发布续征令。');
    }));
    for (const key of aidKeys) {
      const aidInput = $('subject-aid-' + key);
      if (aidInput) {
        aidInput.addEventListener('input', () => renderSubjectAid($('btn-subject-aid')?.dataset?.sid, false, false));
        aidInput.addEventListener('blur', () => renderSubjectAid($('btn-subject-aid')?.dataset?.sid, true, false));
      }
    }
    const handleSubjectAidSubmit = () => {
      const aidFold = $('vassal-aid-fold');
      if (aidFold) aidFold.open = true;
      const sid = $('btn-subject-aid')?.dataset?.sid;
      const check = renderSubjectAid(sid, true, true);
      if (!check?.quote?.ok || check.totalAmt <= 0) {
        const msg = check?.quote?.ok && check.totalAmt <= 0
          ? '请至少填写一项要拨给的物资。'
          : (check?.quote?.msg || '请检查拨给数量。');
        const hintEl = $('subject-aid-hint');
        if (hintEl) {
          hintEl.classList?.toggle('error', true);
          hintEl.textContent = msg;
        }
        (check?.firstBadInput || $('subject-aid-grain'))?.focus?.();
        showBriefToast(msg);
        return;
      }
      const result = sim.transferSubjectAid(sid, check.amounts);
      if (result.ok) {
        for (const key of aidKeys) {
          const inp = $('subject-aid-' + key);
          if (inp) {
            inp.value = '';
            inp.setAttribute?.('aria-invalid', 'false');
            inp.removeAttribute?.('aria-describedby');
          }
        }
        audio.play('policy');
      }
      showBriefToast(result.msg);
      refreshAll();
    };
    const aidFormEl = $('subject-aid-form');
    if (aidFormEl && typeof aidFormEl.addEventListener === 'function') {
      aidFormEl.addEventListener('submit', (event) => {
        event.preventDefault();
        handleSubjectAidSubmit();
      });
    } else {
      $('btn-subject-aid')?.addEventListener('click', () => handleSubjectAidSubmit());
    }
    $('conquest-subvassal-parent').addEventListener('change', (event) => {
      const pending = actorsMgr.pendingConquest;
      $('conquest-opt-subvassal').disabled = !sim.canAwardConquest(pending?.settlement.id, event.currentTarget.value).ok;
    });
    $('conquest-opt-subvassal').addEventListener('click', () => {
      const result = actorsMgr.resolvePendingConquest('subvassal', { parentId: $('conquest-subvassal-parent').value, keepCampaign: true });
      if (!result.ok) showBriefToast(result.msg);
      if (result.ok && actorsMgr.campaign?.phase === 'awaitingOrder') vassalsOverview.hidden = false;
      refreshAll();
    });

    $('btn-fabricate-cb').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.startFabricateCb(e.currentTarget.dataset.sid);
      if (!r.ok && r.msg) sim.pushEvent(`生衅受阻：${r.msg}`);
      audio.play('click');
      refreshAll();
    });
    const openLocatorModal = (open) => {
      const m = $('locator-modal');
      m.hidden = !open;
      if (open) {
        const activeS = sim.settlements.filter((s) => !s.is_reserved_slot);
        const cityCnt = activeS.filter((s) => s.hierarchy === 'city' || s.hierarchy === 'capital').length;
        const townCnt = activeS.filter((s) => s.hierarchy === 'town').length;
        const strongCnt = activeS.filter((s) => s.hierarchy === 'stronghold').length;
        const capacity = sim.getSettlementCapacity();
        $('locator-stats-line').textContent = `全境格局：${cityCnt}城都（解邑·曲沃·翼城·洛邑） · ${townCnt}邦邑 · ${strongCnt}垒壁大鄙 · 在籍聚落 ${capacity.active}/${capacity.limit} · 在途预留 ${capacity.reserved} · 附庸 ${sim.getVassalSlotsUsed()}/${sim.getMaxVassalsCap()} · 宗亲分封 ${sim.getKinBranches().length} 邑 · 北狄/东山/西戎营寨 ${sim.nomadCamps.filter((c) => !c.cleared).length} 处`;
      }
    };
    $('btn-locator-top').addEventListener('click', () => { audio.unlock(); audio.play('click'); openLocatorModal(true); });
    $('btn-locator-mini').addEventListener('click', () => { audio.unlock(); audio.play('click'); openLocatorModal(true); });
    $('locator-close').addEventListener('click', () => { audio.play('click'); openLocatorModal(false); });
    $('locator-close-x').addEventListener('click', () => { audio.play('click'); openLocatorModal(false); });

    $('btn-vassal-comfort').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.comfortVassal(e.currentTarget.dataset.sid);
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('kin-transfer-kind')?.addEventListener('change', () => {
      customTransferUserEdited = false;
      customTransferCount = null;
      audio.play('click');
      refreshAll();
    });
    const onTransferInputChanged = (ev) => {
      const maxTr = Math.max(1, getInspectedTransferBounds().maxTr || 1);
      const val = Math.round(Number(ev.target.value));
      if (!Number.isFinite(val)) return;
      customTransferUserEdited = true;
      customTransferCount = Math.max(1, Math.min(maxTr, val));
      refreshAll();
    };
    $('transfer-count-range')?.addEventListener('input', onTransferInputChanged);
    $('transfer-count-input')?.addEventListener('input', onTransferInputChanged);
    $('transfer-count-input')?.addEventListener('change', onTransferInputChanged);
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.draft-preset-btn[data-transfer-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          audio.unlock();
          audio.play('click');
          const maxTr = Math.max(1, getInspectedTransferBounds().maxTr || 1);
          const pKey = btn.dataset.transferPreset;
          if (pKey === 'min') {
            customTransferUserEdited = true;
            customTransferCount = Math.min(maxTr, maxTr >= 10 ? 5 : 1);
          } else if (pKey === 'half') {
            customTransferUserEdited = true;
            customTransferCount = Math.max(1, Math.floor(maxTr / 2));
          } else {
            customTransferUserEdited = false;
            customTransferCount = maxTr;
          }
          refreshAll();
        });
      });
    }
    $('btn-kin-pull').addEventListener('click', (e) => {
      audio.unlock();
      const trKind = $('kin-transfer-kind')?.value === 'serf' ? 'serf' : 'free';
      const reqCnt = customTransferUserEdited ? customTransferCount : null;
      const r = sim.transferKinPopulation(e.currentTarget.dataset.sid, 'to_main', trKind, reqCnt);
      if (r.ok) {
        customTransferUserEdited = false;
        customTransferCount = null;
      }
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });
    $('btn-kin-push').addEventListener('click', (e) => {
      audio.unlock();
      const trKind = $('kin-transfer-kind')?.value === 'serf' ? 'serf' : 'free';
      const reqCnt = customTransferUserEdited ? customTransferCount : null;
      const r = sim.transferKinPopulation(e.currentTarget.dataset.sid, 'to_branch', trKind, reqCnt);
      if (r.ok) {
        customTransferUserEdited = false;
        customTransferCount = null;
      }
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'policy' : 'click');
      refreshAll();
    });

    for (const lv of ['light', 'normal', 'heavy']) {
      $(`btn-vassal-trib-${lv}`).addEventListener('click', (e) => {
        audio.unlock();
        const r = sim.setVassalTributeLevel(e.currentTarget.dataset.sid, lv);
        if (!r.ok && r.msg) sim.pushEvent(r.msg);
        audio.play('click');
        refreshAll();
      });
    }
    for (const fc of ['agri', 'defense', 'trade']) {
      $(`btn-vassal-focus-${fc}`).addEventListener('click', (e) => {
        audio.unlock();
        const r = sim.setVassalBuildFocus(e.currentTarget.dataset.sid, fc);
        if (!r.ok && r.msg) sim.pushEvent(r.msg);
        audio.play('click');
        refreshAll();
      });
    }
    $('vassal-archer-range')?.addEventListener('input', (e) => {
      const sid = $('btn-vassal-levy')?.dataset?.sid;
      const maxMen = sid ? (actorsMgr.canLevyVassalMilitia(sid).actualGain || 0) : 0;
      customVassalArcherCount = Math.max(0, Math.min(maxMen, Math.round(Number(e.target.value) || 0)));
      refreshAll();
    });
    const onVassalArcherInput = (e) => {
      const raw = Number(e.target.value);
      if (!Number.isFinite(raw)) return;
      const sid = $('btn-vassal-levy')?.dataset?.sid;
      const maxMen = sid ? (actorsMgr.canLevyVassalMilitia(sid).actualGain || 0) : 0;
      customVassalArcherCount = Math.max(0, Math.min(maxMen, Math.round(raw)));
      refreshAll();
    };
    $('vassal-archer-input')?.addEventListener('input', onVassalArcherInput);
    $('vassal-archer-input')?.addEventListener('change', onVassalArcherInput);
    $('btn-vassal-levy').addEventListener('click', (e) => {
      audio.unlock();
      const r = actorsMgr.levyVassalMilitia(e.currentTarget.dataset.sid, { archerCount: customVassalArcherCount });
      if (r.ok) customVassalArcherCount = 0;
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      refreshAll();
    });
    $('btn-vassal-disband')?.addEventListener('click', (e) => {
      audio.unlock();
      const r = actorsMgr.disbandVassalLevies(e.currentTarget.dataset.sid);
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play('click');
      refreshAll();
    });

    $('btn-found-kin-wild').addEventListener('click', (e) => {
      audio.unlock();
      const tid = Number(e.currentTarget.dataset.tileId);
      const r = sim.foundKinBranchVillage(tid);
      if (!r.ok) {
        if (r.msg) sim.pushEvent(r.msg);
        audio.play('click');
      } else {
        if (r.settlement) actorsMgr.ensureVillageHunterScout(r.settlement.id);
        audio.play('found');
      }
      refreshAll();
    });

    for (const id of ['btn-nomad-barter', 'btn-quanrong-barter']) {
      $(id).addEventListener('click', (e) => {
        audio.unlock();
        const r = sim.barterWithNomad(Number(e.currentTarget.dataset.campIdx));
        if (!r.ok && r.msg) sim.pushEvent(r.msg);
        audio.play(r.ok ? 'policy' : 'click');
        refreshAll();
      });
    }
    $('btn-assault-quanrong').addEventListener('click', (e) => {
      const result = actorsMgr.assaultQuanrongCamp(Number(e.currentTarget.dataset.campIdx));
      if (!result.ok && result.msg) showBriefToast(result.msg);
      refreshAll();
    });
    $('btn-nomad-subjugate').addEventListener('click', (e) => {
      audio.unlock();
      const pArmy = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && !a.campaignId);
      const r = sim.subjugateNomadBand(Number(e.currentTarget.dataset.campIdx), Boolean(pArmy && pArmy.hp >= 15));
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'found' : 'click');
      refreshAll();
    });
    $('btn-nomad-great-bounty').addEventListener('click', (e) => {
      audio.unlock();
      const r = sim.claimNomadGreatBounty(Number(e.currentTarget.dataset.campIdx));
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      audio.play(r.ok ? 'found' : 'click');
      refreshAll();
    });

    $('btn-hire-nomad').addEventListener('click', (e) => {
      audio.unlock();
      const idx = Number(e.currentTarget.dataset.campIdx);
      const tSid = $('nomad-target-select').value;
      const mode = $('nomad-raid-mode-select')?.value === 'assault' ? 'assault' : 'harass';
      const r = actorsMgr.hireNomadRaid(idx, tSid, { mode });
      if (!r.ok && r.msg) sim.pushEvent(r.msg);
      refreshAll();
    });

    $('btn-attack-village').addEventListener('click', (e) => {
      audio.unlock();
      const sid = e.currentTarget.dataset.targetSid;
      const mode = e.currentTarget.dataset.mode || 'formal';
      const r = actorsMgr.attackVillage(sid, { mode, frontIds: assaultChoice.siteId===sid ? assaultChoice.ids : [] });
      if (!r.ok) {
        sim.pushEvent(`无法攻村：${r.msg}`);
        audio.play('click');
      } else {
        emitCommandFeedback(r, 'attack');
      }
      refreshAll();
    });
    $('btn-surprise-village')?.addEventListener('click', (e) => {
      audio.unlock();
      const sid = e.currentTarget.dataset.targetSid;
      const r = actorsMgr.attackVillage(sid, { mode: 'surprise', frontIds: assaultChoice.siteId===sid ? assaultChoice.ids : [] });
      if (!r.ok) {
        sim.pushEvent(`无法奇袭：${r.msg}`);
        audio.play('click');
      } else {
        emitCommandFeedback(r, 'attack');
      }
      refreshAll();
    });

    $('btn-auto-scout').addEventListener('click', () => {
      audio.unlock();
      const anyAuto = actorsMgr.actors.some((a) => a.faction === 'player' && a.role === 'player_scout' && a.autoExplore);
      if (anyAuto) {
        actorsMgr.stopAutoExplore();
        audio.play('click');
      } else {
        const r = actorsMgr.autoExploreWithScout(false);
        if (!r.ok && r.msg && !r.radiusCapped) {
          sim.pushEvent(r.msg);
          sim.emitToast(r.msg);
        }
      }
      refreshAll();
    });
    $('btn-scout-dir-go')?.addEventListener('click', () => {
      audio.unlock();
      const dirKey = $('scout-dir-select')?.value || 'E';
      const r = actorsMgr.dispatchDirectionalScout(dirKey);
      if (!r.ok && r.msg) {
        sim.pushEvent(r.msg);
        sim.emitToast(r.msg);
      }
      audio.play(r.ok ? 'march' : 'click');
      refreshAll();
    });
    for (const [elId, expType] of [['btn-exp-salt', 'salt'], ['btn-exp-mine', 'mine']]) {
      $(elId).addEventListener('click', () => {
        audio.unlock();
        const pScout = actorsMgr.actors.find((a) => a.faction === 'player' && a.role === 'player_scout' && (a.hp ?? 0) > 0) || null;
        const r = sim.startScoutExpedition(expType, pScout);
        if (r.ok && expType === 'salt') tutSaltExpTriggered = true;
        if (!r.ok && r.msg) sim.pushEvent(r.msg);
        audio.play(r.ok ? 'policy' : 'click');
        refreshAll();
      });
    }

    $('btn-intercept-scout').addEventListener('click', (e) => {
      audio.unlock();
      const scoutId = e.currentTarget.dataset.scoutId;
      const r = actorsMgr.orderInterceptScout(scoutId);
      if (!r.ok && r.msg) sim.pushEvent(`无法截杀：${r.msg}`);
      audio.play('click');
      refreshAll();
    });

    $('threat-opt-militia').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.resolveThreat('militia');
      refreshAll();
    });
    $('threat-opt-fortify').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.resolveThreat('fortify');
      refreshAll();
    });
    $('threat-opt-bribe').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.resolveThreat('bribe');
      refreshAll();
    });

    $('protector-opt-bribe').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.resolveProtectorEvent('bribe');
      refreshAll();
    });
    $('protector-opt-refuse').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.resolveProtectorEvent('refuse');
      refreshAll();
    });

    for (const [elId, mode] of [['conquest-opt-enslave', 'enslave'], ['conquest-opt-vassal', 'vassal'], ['conquest-opt-hold-town', 'hold_town']]) {
      $(elId).addEventListener('click', () => {
        audio.unlock();
        const r = actorsMgr.resolvePendingConquest(mode, { keepCampaign: true });
        if (!r.ok && r.msg) sim.pushEvent(r.msg);
        if (r.ok && actorsMgr.campaign?.phase === 'awaitingOrder') vassalsOverview.hidden = false;
        refreshAll();
      });
    }
    $('conquest-opt-capital')?.addEventListener('click', () => {
      audio.unlock();
      afterCapitalRelocation(actorsMgr.resolvePendingConquest('capital', { keepCampaign: true }));
      refreshAll();
    });
    $('inspect-capital-move')?.addEventListener('click', (event) => {
      const sid = event.currentTarget.dataset.sid;
      const plan = sim.getCapitalRelocationPreview(sid);
      if (!plan.ok) { sim.emitToast(plan.reason); refreshAll(); return; }
      if (!window.confirm('确定迁都至【' + plan.target.name + '】？将迁入 ' + plan.core + ' 户宗亲与 '
          + plan.inlaw + ' 户姻亲，旧邑仍归你治理。')) return;
      audio.unlock();
      afterCapitalRelocation(sim.relocatePlayerCapital(sid));
      refreshAll();
    });
    $('inspect-capital-make-room')?.addEventListener('click', (event) => {
      const sid = event.currentTarget.dataset.sid;
      if (!sim.isHeldPlayerTown(sim.settlementById.get(sid))) return;
      const quote = sim.canTransferKinPopulation(sid, 'to_main', 'free', { readOnly: true });
      if (!quote.ok) { sim.emitToast(quote.msg); refreshAll(); return; }
      if (!window.confirm('花费 10 粮，将 ' + quote.count + ' 户自由户调往现主邑？旧城将腾出等量空位。')) return;
      const result = sim.transferKinPopulation(sid, 'to_main', 'free', quote.count);
      if (!result.ok) sim.emitToast(result.msg);
      refreshAll();
    });
    $('major-victory-capital')?.addEventListener('click', () => {
      const victory = actorsMgr.pendingMajorVictory;
      if (!victory?.settlement) return;
      audio.unlock();
      const result = sim.relocatePlayerCapital(victory.settlement.id);
      if (result.ok) {
        actorsMgr.pendingMajorVictory = null;
        audio.play('found');
      }
      afterCapitalRelocation(result);
      refreshAll();
    });
    $('btn-zhou-royal-peace')?.addEventListener('click', () => {
      audio.unlock();
      const pq = sim.getZhouRoyalPeaceQuote?.();
      if (!pq?.ok) return;
      const royalNames = pq.royalSitesToReturn.length ? pq.royalSitesToReturn.map((r) => r.name).join('、') : '无';
      const consequence = pq.canAfford
        ? `支付赔额 ${pq.totalIndemnity} 财`
        : (pq.vassalsToCede.length
          ? `无力支付 ${pq.totalIndemnity} 财，将交出全部 ${pq.vassalsToCede.length} 处附庸（${pq.vassalsToCede.map((v) => v.name).join('、')}），保留主邑`
          : `无力支付 ${pq.totalIndemnity} 财且无附庸，将交出主邑并直接游戏结束！`);
      const promptMsg = `【向周室认罚议和确认】\n归还王畿据点：${royalNames}\n结算结果：${consequence}\n确认立即议和并撤回各路王命讨伐军？`;
      if (typeof window.confirm === 'function' && !window.confirm(promptMsg)) return;
      const res = sim.settleZhouRoyalPeace(actorsMgr);
      if (res?.msg) sim.pushEvent(res.msg);
      refreshAll();
    });

    $('major-victory-claim')?.addEventListener('click', () => {
      audio.unlock();
      sim.flags.victoryType = 'conquest_jieyi';
      sim.pushEvent('【定鼎河东 · 霸业永铭】已将攻克解邑城、破除盐池专卖之事勒石铭鼎（可继续巡视沙盘）。');
      actorsMgr.pendingMajorVictory = null;
      if (actorsMgr.campaign?.phase === 'awaitingOrder') vassalsOverview.hidden = false;
      audio.play('found');
      refreshAll();
    });
    $('major-victory-sandbox')?.addEventListener('click', () => {
      audio.unlock();
      sim.pushEvent('【破城立威 · 续拓河东】宗主暂不封鼎，继续经营河东全境。');
      actorsMgr.pendingMajorVictory = null;
      if (actorsMgr.campaign?.phase === 'awaitingOrder') vassalsOverview.hidden = false;
      audio.play('click');
      refreshAll();
    });

    document.querySelectorAll('.spd-btn[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.unlock();
        if (actorsMgr.pendingThreat || actorsMgr.pendingProtectorEvent || actorsMgr.getProtectedAttackNotice() || actorsMgr.getBanditExtortionNotice() || actorsMgr.pendingConquest || actorsMgr.pendingMajorVictory || eventEngine.pendingEvent) return;
        if (warJump) warJump.cancelled = true;
        sim.setSpeed(Number(btn.dataset.speed));
        dayAccumMs = 0;
        audio.play(sim.speed === 0 ? 'pause' : 'click');
        refreshAll();
      });
    });

    function _checkCombatInjuryEventHook() {
      const injDay = sim.flags?.pendingLordCombatInjuryDay ?? -999;
      if (injDay >= 0 && sim.totalDays - injDay <= 2) {
        const lastDyn03 = eventEngine.lastFiredDay?.EVT_DYN_03;
        const onCd = typeof lastDyn03 === 'number' && (sim.totalDays - lastDyn03) < 180;
        sim.flags.pendingLordCombatInjuryDay = -999;
        if (!onCd) {
          eventEngine.triggerEventById('EVT_DYN_03', null, { queueWhenBusy: true });
        }
      }
    }

    function advanceOneDay(opts = {}) {
      if (
        sim.phase !== 'playing'
        || sim.pendingFloodWarning
        || actorsMgr.pendingThreat
        || actorsMgr.pendingProtectorEvent
        || actorsMgr.getProtectedAttackNotice() || actorsMgr.getBanditExtortionNotice()
        || actorsMgr.pendingConquest
        || actorsMgr.pendingMajorVictory
        || eventEngine.pendingEvent
      ) {
        return { stopped: true, advanced: false, newCombatStarted: false, seasonSettled: false, floodStarted: false, builtTile: false };
      }
      if (!opts.animateActorMotion && renderer.actorMotion.size) renderer.resetActorMotion();
      const dayStartMs = getPerfNow();
      actorsMgr.resetDailyPerf?.();
      sim.day += 1;
      sim.totalDays += 1;
      if (!spectator) sim.stepFarmAttendanceDay();
      let seasonSettled = false;
      let floodStarted = false;
      let needAutoSave = false;
      if (sim.day > (sim.daysPerSeason || 90)) {
        sim.day = 1;
        const beforeFlood = sim.floodActive;
        sim.settleSeason();
        seasonSettled = true;
        floodStarted = !beforeFlood && sim.floodActive;
        // 仅非洪汛大灾年或非洪季后的晋南动荡秋收季按季触发外来流民入晋；洪汛期间与退水当季不凭空刷流民
        const refugeeWindow = !beforeFlood && !sim.floodActive && (sim.flags.disaster || (sim.year >= 1 && sim.year <= 3 && sim.seasonIndex === 2));
        if (!spectator && refugeeWindow && sim.random() < 0.35) {
          actorsMgr.spawnRefugeeBand();
        }
        needAutoSave = true;
        if (!opts.suppressSeasonAudio) {
          audio.play(floodStarted ? 'flood' : 'season');
        }
      }
      const floodWarn = sim.spectatorMode ? false : sim.checkSpringFloodWarning();
      if (floodWarn) {
        sim.speed = 0;
        if (!opts.suppressSeasonAudio) audio.play('alarm');
      }
      if (sim.seasonIndex === 1 && sim.day === 30 && sim.plannedFloodLevel >= 1 && !sim.floodPeakActive) {
        const settleT0 = getPerfNow();
        const fl = sim.triggerFlood(true, sim.plannedFloodLevel);
        actorsMgr.handlePendingCollapses();
        actorsMgr.evacuateFloodedActors();
        perf.floodPeakSettleMs = Number((getPerfNow() - settleT0).toFixed(3));
        if (fl?.active) {
          floodStarted = true;
          if (!opts.suppressSeasonAudio) audio.play('flood');
        }
      } else if (sim.seasonIndex === 1 && sim.day === 78 && sim.floodPeakActive) {
        sim.triggerFlood(false);
      }
      const tm = sim.stepDailyTimers();
      if (Array.isArray(tm.completedAiCbs) && tm.completedAiCbs.length > 0 && !opts.suppressSeasonAudio) {
        audio.play('alarm');
      }
      if (tm.completedExpedition) {
        eventEngine.resolveScoutExpedition(tm.completedExpedition.type, null, {
          escorted: Boolean(tm.completedExpedition.escorted),
        });
      }
      for (const fail of tm.completedSpyFails || []) {
        eventEngine.triggerEventById('EVT_TECH_03', fail.settlementId, { queueWhenBusy: true });
      }
      const rr = sim.stepRoadProjectDay();
      if (rr.builtTile) audio.play('found');
      sim.stepVassalDisputes();
      actorsMgr.stepDay();
      campaign?.step();
      companionAgent?.tick();
      _checkCombatInjuryEventHook();
      eventEngine.stepDay();
      if (spectator) ledger?.updateJinStrifeObservations();
      eventEngine.popNextQueuedEvent();
      if (!spectator && !eventEngine.pendingEvent) {
        eventEngine.presentNextPlayerWarInvitation?.();
      }
      if (needAutoSave) {
        saveSlot('auto', true);
      }
      const newCombatStarted = Boolean(actorsMgr.newCombatStartedToday);
      const stopped = Boolean(
        sim.pendingFloodWarning
        || actorsMgr.pendingThreat
        || actorsMgr.pendingProtectorEvent
        || actorsMgr.getProtectedAttackNotice() || actorsMgr.getBanditExtortionNotice()
        || actorsMgr.pendingConquest
        || actorsMgr.pendingMajorVictory
        || eventEngine.pendingEvent
      );
      const simDayMs = Number((getPerfNow() - dayStartMs).toFixed(3));
      const ap = actorsMgr.perf || {};
      const rec = {
        day: sim.totalDays,
        season: sim.seasonIndex,
        seasonDay: sim.day,
        simDayMs,
        pathfindMs: Number((ap.pathfindMs || 0).toFixed(3)),
        astarCalls: ap.astarCalls || 0,
        astarFastFail: ap.astarFastFail || 0,
        astarCapHits: ap.astarCapHits || 0,
        hudDomMs: 0,
      };
      perf.last = rec;
      if (simDayMs > perf.maxSimDayMs) perf.maxSimDayMs = simDayMs;
      perf.totalAstarCalls += rec.astarCalls;
      perf.totalAstarFastFail += rec.astarFastFail;
      perf.totalAstarCapHits += rec.astarCapHits;
      perf.days.push(rec);
      if (perf.days.length > 120) perf.days.shift();
      return { stopped, advanced: true, newCombatStarted, seasonSettled, floodStarted, builtTile: rr.builtTile };
    }

    $('btn-next-season').addEventListener('click', () => {
      if (warJump) return;
      audio.unlock();
      if (sim.pendingFloodWarning || actorsMgr.pendingThreat || actorsMgr.pendingProtectorEvent || actorsMgr.getProtectedAttackNotice() || actorsMgr.getBanditExtortionNotice() || actorsMgr.pendingConquest || actorsMgr.pendingMajorVictory || eventEngine.pendingEvent || sim.phase === 'founding') return;
      const steps = Math.max(1, (sim.daysPerSeason || 90) + 1 - (sim.day || 1));
      let anySeason = false;
      let anyFlood = false;
      for (let i = 0; i < steps; i++) {
        const res = advanceOneDay({ suppressSeasonAudio: true });
        if (res.seasonSettled) anySeason = true;
        if (res.floodStarted) anyFlood = true;
        if (res.stopped || res.newCombatStarted) {
          if (res.newCombatStarted) sim.speed = 0;
          dayAccumMs = 0;
          break;
        }
      }
      if (anySeason) audio.play(anyFlood ? 'flood' : 'season');
      else audio.play('click');
      refreshAll();
    });

    document.querySelectorAll('.flt-btn[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.unlock();
        document.querySelectorAll('.flt-btn[data-filter]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderer.filterMode = btn.dataset.filter;
        sim.dirtyTerritory = true;
        audio.play('click');
      });
    });

    const recenterCamera = () => {
      audio.unlock();
      const ps = sim.playerSettlementId ? sim.settlementById.get(sim.playerSettlementId) : null;
      const [legOx, legOy] = sim.meta?.legacy_origin_px || [0, 0];
      const defZoom = typeof renderer.getDefaultZoom === 'function' ? renderer.getDefaultZoom() : 0.64;
      const jieyiPos = sim.settlementById?.get('cap_jieyi')?.pos_px;
      if (spectator) renderer.centerOn(renderer.worldW / 2, renderer.worldH / 2, renderer.minZoom);
      else if (ps) renderer.centerOn(ps.pos_px[0], ps.pos_px[1], defZoom);
      else if (['v9_true_geo', 'v92_zhou_hexi_r2'].includes(sim.meta?.geoVersion) && Array.isArray(jieyiPos)) {
        renderer.centerOn(
          jieyiPos[0] + Math.round(renderer.worldW * 0.043),
          jieyiPos[1] - Math.round(renderer.worldH * 0.060),
          defZoom
        );
      } else renderer.centerOn(1386 + legOx, 1320 + legOy, defZoom);
      audio.play('click');
    };
    $('dbg-recenter').addEventListener('click', recenterCamera);
    $('btn-minimap-home').addEventListener('click', recenterCamera);

    $('dbg-flood').addEventListener('click', () => {
      audio.unlock();
      sim.triggerFlood(!sim.floodActive);
      audio.play(sim.floodActive ? 'flood' : 'season');
      refreshAll();
    });
    $('dbg-refugee').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.spawnRefugeeBand({ foundingParty: true });
      audio.play('click');
      refreshAll();
    });
    $('dbg-skirmish').addEventListener('click', () => {
      audio.unlock();
      actorsMgr.spawnThreatRaider();
      refreshAll();
    });
    $('dbg-event-rand').addEventListener('click', () => {
      audio.unlock();
      eventEngine.triggerRandomEvent();
      refreshAll();
    });
    $('dbg-event-trigger').addEventListener('click', () => {
      audio.unlock();
      const eid = ($('dbg-event-id').value || '').trim().toUpperCase();
      const ev = eventEngine.triggerEventById(eid);
      if (!ev) sim.pushEvent(`未找到编号为「${eid}」的春秋事件！`);
      refreshAll();
    });

    $('combat-minimized-pill')?.addEventListener('click', () => {
      audio.unlock();
      actorsMgr.combatDrawerOpen = true;
      audio.play('click');
      refreshAll();
    });
    $('btn-combat-drawer-close')?.addEventListener('click', () => {
      audio.unlock();
      actorsMgr.combatDrawerOpen = false;
      audio.play('click');
      refreshAll();
    });
    document.querySelectorAll('.cmd-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (spectator) return;
        audio.unlock();
        if (btn.dataset.stance) {
          const r = actorsMgr.setCombatStance(btn.dataset.stance);
          if (r && !r.ok && r.msg) sim.pushEvent(r.msg);
        } else if (btn.dataset.cmd === 'cmd_disengage') {
          const r = actorsMgr.retreatFromCombat(actorsMgr.focusedCombatId);
          if (!r.ok && r.msg) sim.pushEvent(r.msg);
        } else if (btn.dataset.cmd) {
          const r = actorsMgr.issueCombatCommand(btn.dataset.cmd);
          if (r && !r.ok && r.msg) sim.pushEvent(r.msg);
        }
        _checkCombatInjuryEventHook();
        refreshAll();
      });
    });

    $('btn-war-invite-todo')?.addEventListener('click', () => {
      audio.unlock();
      const targetId = $('btn-war-invite-todo')?.dataset?.inviteId || sim.getPendingPlayerWarInvitations?.()?.[0]?.id;
      if (targetId) {
        eventEngine.openPlayerWarInvitation(targetId, { replaceCurrent: false });
        refreshAll();
      }
    });
    $('dyn-ev-defer-btn')?.addEventListener('click', () => {
      audio.unlock();
      if (eventEngine.pendingEvent?.isWarInvitation) {
        eventEngine.resolveChoice('defer');
        refreshAll();
      }
    });

    const FULLSCREEN_BTN_IDS = new Set(['btn-fullscreen', 'set-fullscreen-btn']);
    window.addEventListener('keydown', (e) => {
      if (destroyed || $('game-shell').hidden) return;
      if ((e.code === 'Space' || e.key === ' ') && FULLSCREEN_BTN_IDS.has(document.activeElement?.id)) {
        e.preventDefault();
      }
      const confirmDlg = $('confirm-leave-dialog');
      if (confirmDlg?.open) return;
      if (resTipEl && !resTipEl.hidden && e.key === 'Escape') {
        resTipEl.hidden = true;
      }
      if (actorsMgr.getProtectedAttackNotice()) return;
      for (const id of ['state-founding-modal', 'money-recruit-modal']) {
        const modal = $(id);
        if (modal.hidden) continue;
        if (e.key === 'Escape') { modal.hidden = true; e.preventDefault(); }
        return;
      }
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'F1') {
        e.preventDefault();
        audio.unlock();
        audio.play('click');
        openHelpModal($('help-modal')?.hidden !== false);
        return;
      }
      if (e.key === 'Escape') {
        if (eventEngine.pendingEvent?.isWarInvitation && $('dynamic-event-modal') && !$('dynamic-event-modal').hidden) {
          eventEngine.resolveChoice('defer');
          refreshAll();
          e.preventDefault();
          return;
        }
        if ($('vassal-action-confirm-modal') && !$('vassal-action-confirm-modal').hidden) { $('vassal-action-confirm-modal').hidden = true; return; }
        if ($('batch-transfer-modal') && !$('batch-transfer-modal').hidden) { $('batch-transfer-modal').hidden = true; return; }
        if ($('help-modal') && !$('help-modal').hidden) { openHelpModal(false); return; }
        if (!vassalsOverview.hidden) {
          vassalsOverview.hidden = true;
          resMoreButton.focus();
          return;
        }
        if (!resMorePanel.hidden) { setResourceMenuOpen(false, true); return; }
        if (!$('locator-modal').hidden) { openLocatorModal(false); return; }
        if ($('chronicle-drawer') && !$('chronicle-drawer').hidden) { toggleChronicleDrawer(false); return; }
        if ($('dbg-popover') && !$('dbg-popover').hidden) { $('dbg-popover').hidden = true; $('btn-dbg-toggle')?.setAttribute('aria-expanded', 'false'); return; }
        if (!spectator && !uiPrefs.sideCollapsed && !uiPrefs.sideHidden && $('settings-modal').hidden) {
          uiPrefs.sideCollapsed = true;
          audio.setUiPref?.('sideCollapsed', true);
          applyUiLayout();
          return;
        }
        openSettingsModal($('settings-modal').hidden);
        return;
      }
      if (!$('settings-modal').hidden || !$('locator-modal').hidden || ($('help-modal') && !$('help-modal').hidden)) return;
      if (!spectator && e.key === 'Tab') {
        if (resourceDock.contains(document.activeElement)) return;
        e.preventDefault();
        audio.unlock();
        if (uiPrefs.sideHidden) {
          uiPrefs.sideHidden = false;
          uiPrefs.sideCollapsed = false;
        } else {
          uiPrefs.sideHidden = true;
        }
        audio.setUiPref?.('sideHidden', uiPrefs.sideHidden);
        audio.setUiPref?.('sideCollapsed', uiPrefs.sideCollapsed);
        audio.play('tab');
        applyUiLayout();
        return;
      }
      if (!spectator && e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        audio.unlock();
        audio.play('click');
        toggleHudCleanHide();
        return;
      }
      if (e.code === 'KeyM' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        audio.unlock();
        audio.play('click');
        toggleMinimapCollapse();
        return;
      }
      if (actorsMgr.pendingThreat || actorsMgr.pendingProtectorEvent || actorsMgr.getProtectedAttackNotice() || actorsMgr.getBanditExtortionNotice() || actorsMgr.pendingConquest || actorsMgr.pendingMajorVictory || eventEngine.pendingEvent) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        audio.unlock();
        if (warJump) warJump.cancelled = true;
        else sim.togglePause();
        dayAccumMs = 0;
        audio.play('pause');
        refreshAll();
      } else if (e.key === '1') {
        audio.unlock();
        if (warJump) warJump.cancelled = true;
        sim.setSpeed(1);
        dayAccumMs = 0;
        audio.play('click');
        refreshAll();
      } else if (e.key === '2') {
        audio.unlock();
        if (warJump) warJump.cancelled = true;
        sim.setSpeed(2);
        dayAccumMs = 0;
        audio.play('click');
        refreshAll();
      } else if (e.key === '3') {
        audio.unlock();
        if (warJump) warJump.cancelled = true;
        sim.setSpeed(4);
        dayAccumMs = 0;
        audio.play('click');
        refreshAll();
      }
    });

    window.addEventListener('resize', () => renderer.resize());

    let lastNow = performance.now();

    function resetFrameClockOnVisibilityChange() {
      lastNow = performance.now();
    }
    document.addEventListener('visibilitychange', resetFrameClockOnVisibilityChange);

    function tick(now) {
      if (destroyed) return;
      const elapsedMs = Math.max(0, now - lastNow);
      const dtMs = Math.min(80, elapsedMs);
      lastNow = now;
      try {
        // Keep the in-flight interpolated pose across dropped frames and backgrounding.

        if (!warJump && sim.speed > 0 && sim.phase === 'playing' && !sim.pendingFloodWarning && !actorsMgr.pendingThreat && !actorsMgr.pendingProtectorEvent && !actorsMgr.getProtectedAttackNotice() && !actorsMgr.getBanditExtortionNotice() && $('state-founding-modal').hidden && $('money-recruit-modal').hidden && ($('batch-transfer-modal')?.hidden !== false) && ($('vassal-action-confirm-modal')?.hidden !== false) && !actorsMgr.pendingConquest && !actorsMgr.pendingMajorVictory && !eventEngine.pendingEvent) {
          const msPerDay = getMsPerDay(sim.speed);
          dayAccumMs += dtMs;
          let remainingMs = dtMs;
          let advancedCount = 0;
          let stoppedByModal = false;
          while (dayAccumMs >= msPerDay) {
            dayAccumMs -= msPerDay;
            const untilStep = Math.max(0, remainingMs - dayAccumMs);
            renderer.advanceActorMotion(untilStep, msPerDay);
            remainingMs -= untilStep;
            const before = renderer.captureActorPoses();
            const res = advanceOneDay({ animateActorMotion: true });
            if (res.advanced) {
              advancedCount += 1;
              if (!spectator) {
                actorsMgr.syncPlayerReconTier(false);
                eventEngine.popNextQueuedEvent();
              }
              renderer.beginActorMotion(before);
            }
            if (res.stopped) {
              dayAccumMs = 0;
              stoppedByModal = true;
              break;
            }
          }
          if (!stoppedByModal) renderer.advanceActorMotion(remainingMs, msPerDay);
          if (advancedCount > 0) {
            refreshAutoTick(now, advancedCount);
            if (stoppedByModal && sideDirty && !(uiPrefs.sideCollapsed || uiPrefs.sideHidden || uiPrefs.hudHidden)) {
              flushActiveSidePanel(now, true);
            }
          } else if (sideDirty && !(uiPrefs.sideCollapsed || uiPrefs.sideHidden || uiPrefs.hudHidden) && (now - lastSideRenderMs) >= SIDE_THROTTLE_MS) {
            flushActiveSidePanel(now, true);
          }
        } else if (sideDirty && !(uiPrefs.sideCollapsed || uiPrefs.sideHidden || uiPrefs.hudHidden) && (now - lastSideRenderMs) >= SIDE_THROTTLE_MS) {
          flushActiveSidePanel(now, true);
        }
        renderer.render(now / 1000, dtMs / 1000);
      } catch (err) {
        console.error('[HedongLoop]', err);
      } finally {
        if (!destroyed) requestAnimationFrame(tick);
      }
    }

    async function start() {
      audio.startBgmIfEnabled();
      await renderer.loadAssets();
      const defZoom = typeof renderer.getDefaultZoom === 'function' ? renderer.getDefaultZoom() : 0.64;
      if (spectator) {
        renderer.centerOn(renderer.worldW / 2, renderer.worldH / 2, renderer.minZoom);
      } else if (sim.playerSettlementId) {
        const ps = sim.settlementById.get(sim.playerSettlementId);
        if (ps) renderer.centerOn(ps.pos_px[0], ps.pos_px[1], defZoom);
      } else {
        const jieyiPos = sim.settlementById?.get('cap_jieyi')?.pos_px;
        if (['v9_true_geo', 'v92_zhou_hexi_r2'].includes(sim.meta?.geoVersion) && Array.isArray(jieyiPos)) {
          renderer.centerOn(
            jieyiPos[0] + Math.round(renderer.worldW * 0.043),
            jieyiPos[1] - Math.round(renderer.worldH * 0.060),
            defZoom
          );
        } else {
          const [legOx, legOy] = sim.meta?.legacy_origin_px || [0, 0];
          renderer.centerOn(1386 + legOx, 1320 + legOy, defZoom);
        }
      }
      refreshAll();
      requestAnimationFrame(tick);
    }

    const tutorial = {
      getState: () => ({
        step: uiPrefs.tutorialStep || 0,
        completed: Boolean(uiPrefs.tutorialCompleted),
        dismissed: Boolean(uiPrefs.tutorialDismissed),
        collapsed: Boolean(uiPrefs.tutorialCollapsed),
        reviewActive: tutReviewActive,
        steps: getTutorialSnapshot(),
      }),
      skip: () => {
        uiPrefs.tutorialDismissed = true;
        tutReviewActive = false;
        audio.setUiPref?.('tutorialDismissed', true);
        renderTutorialDock();
        syncSettingsUi();
      },
      setCollapsed: (flag) => {
        uiPrefs.tutorialCollapsed = Boolean(flag);
        audio.setUiPref?.('tutorialCollapsed', uiPrefs.tutorialCollapsed);
        renderTutorialDock();
      },
      restart: () => restartTutorial(),
      confirmWaterSafe: () => {
        tutWaterChecked = true;
        refreshAll();
      },
      sync: () => renderTutorialDock(),
    };

    const reloadFixture = () => {
      renderer.resetActorMotion();
      campaign.loadFixture();
      dayAccumMs = 0;
      const home = sim.settlementById.get(sim.playerSettlementId);
      inspectedProvId = home.anchor_id;
      renderer.centerOn(home.pos_px[0], home.pos_px[1], renderer.getDefaultZoom());
      refreshAll();
    };
    const replayFixture = () => {
      const snapshot = { sim: sim.exportState(), actors: actorsMgr.exportActorsState(), events: eventEngine.exportState(),
        companion: campaign.export(), ledger: ledger.export() };
      const endDay = sim.totalDays;
      const expected = JSON.stringify(ledger.view());
      renderer.resetActorMotion();
      campaign.loadFixture();
      try {
        for (const step of snapshot.companion.replay) {
          while (sim.totalDays < step.day) {
            if (!advanceOneDay().advanced) throw new Error('回放遇到未记录的游戏事件。');
          }
          const result = step.action ? campaign.execute(step.side, step.action) : campaign.sendMessage(step.message);
          if (!result.ok) throw new Error(result.message);
        }
        while (sim.totalDays < endDay) {
          if (!advanceOneDay().advanced) throw new Error('回放遇到未记录的游戏事件。');
        }
        if (JSON.stringify(ledger.view()) !== expected) throw new Error('战报与上次不同。');
        return { ok: true, message: '回放完成，战报与上次一致。' };
      } catch (error) {
        sim.importState(snapshot.sim);
        actorsMgr.importActorsState(snapshot.actors);
        eventEngine.importState(snapshot.events);
        ledger.reset(snapshot.ledger);
        campaign.reset(snapshot.companion);
        if (sandboxCompanion) syncCompanionAgentMode();
        return { ok: false, message: error.message + ' 已恢复回放前进度。' };
      } finally {
        refreshAll();
      }
    };
    companionPanel = window.HedongCompanionPanel?.create({ campaign, ledger, agent: companionAgent, mode,
      advance: advanceOneDay, reloadFixture, replay: replayFixture, refresh: refreshAll,
      locateRoyalArmy: (id) => {
        const a = actorsMgr.actors.find(u => u.id === id && u.hp > 0);
        if (!a || (!spectator && !sim.isVisible(a.provId))) return false;
        const p = sim.provById.get(a.provId);
        if (!p?.centroid_px) return false;
        actorsMgr.selectedActorId = a.id;
        renderer.centerOn(p.centroid_px[0], p.centroid_px[1], Math.max(0.75, renderer.cam.zoom));
        return true;
      },
    });
    companionAgent?.tick();
    const testPanel = mode === 'test' ? Object.freeze({
      observe: (side = 'player') => campaign.observe(side),
      execute: (side, command) => {
        const receipt = campaign.execute(side, command);
        refreshAll();
        return receipt;
      },
      advanceOneDay: () => {
        const receipt = advanceOneDay();
        refreshAll();
        return receipt;
      },
      reloadFixture, replayFixture,
      readWarLedger: () => ledger.view(),
      readTrace: () => campaign.export().log,
    }) : undefined;
    const specJumpBtn = $('btn-spectator-jump');
    const jumpStatus = $('spectator-jump-status');
    const milestoneLabels = { declare: '宣战', peace: '战争结算', mobilize: '出兵', conclude: '出兵结束' };
    const jumpToNextWarEvent = async ({ maxDays = 1800 } = {}) => {
      if (!spectator || !ledger) return { ok: false, reason: '仅全图观战支持战争快进。' };
      if (warJump) {
        warJump.cancelled = true;
        return { ok: false, reason: '正在停止快进。' };
      }
      const startDay = sim.totalDays;
      const limit = Number.isFinite(maxDays) ? Math.max(0, Math.floor(maxDays)) : 1800;
      const token = { cancelled: false };
      warJump = token;
      sim.setSpeed(0);
      dayAccumMs = 0;
      renderer.resetActorMotion();
      const cursor = lastJumpMilestone?.day === startDay ? lastJumpMilestone.id : ledger.milestoneSequence;
      let milestone = ledger.milestones.find((entry) => entry.id > cursor);
      let blocked = false;
      const showProgress = (message) => { if (jumpStatus) jumpStatus.textContent = message; };
      if (specJumpBtn) specJumpBtn.textContent = '取消快进';
      if ($('btn-next-season')) $('btn-next-season').disabled = true;
      showProgress('正在查找下一项战事…');
      renderClockAndAudio();
      try {
        while (!token.cancelled && !milestone && !blocked && sim.totalDays - startDay < limit) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (token.cancelled) break;
          const batchStart = getPerfNow();
          for (let n = 0; n < 24 && sim.totalDays - startDay < limit; n++) {
            const day = advanceOneDay({ suppressSeasonAudio: true });
            milestone = ledger.milestones.find((entry) => entry.id > cursor);
            blocked = !day.advanced || day.stopped;
            if (milestone || blocked || getPerfNow() - batchStart >= 12) break;
          }
          showProgress(`已快进 ${sim.totalDays - startDay} 日…`);
          renderClockAndAudio();
        }
        const endDay = sim.totalDays;
        const steps = endDay - startDay;
        if (!token.cancelled && milestone) {
          lastJumpMilestone = milestone;
          const war = ledger.find(milestone.warId);
          const title = war?.title || (war?.name ? `对${war.name}之战` : '战事');
          const msg = `${title} · ${milestoneLabels[milestone.type]} · ${steps ? `快进 ${steps} 日` : '同日战事'}`;
          showProgress(msg);
          sim.pushEvent(`【观战停点】${msg}。`);
        } else if (!destroyed) {
          showProgress(token.cancelled ? `已取消快进 · 推进 ${steps} 日` : blocked
            ? `已暂停 · 推进 ${steps} 日`
            : `${steps} 日内暂无新战事，可再次快进`);
        }
        return { ok: !token.cancelled && Boolean(milestone), stoppedBy: token.cancelled ? null : milestone?.type ?? null,
          warId: token.cancelled ? null : milestone?.warId ?? null, cancelled: token.cancelled, startDay, endDay, steps };
      } finally {
        warJump = null;
        if (!destroyed) {
          if (specJumpBtn) specJumpBtn.textContent = '下次战事';
          if ($('btn-next-season')) $('btn-next-season').disabled = false;
          refreshAll();
        }
      }
    };
    if (specJumpBtn) {
      specJumpBtn.hidden = !spectator;
      specJumpBtn.onclick = () => {
        if (warJump) warJump.cancelled = true;
        else void jumpToNextWarEvent().catch((error) => {
          if (jumpStatus) jumpStatus.textContent = '快进中断，已保留当前进度。';
          console.error('[HedongSpectatorJump]', error);
        });
      };
    }
    const getUiState = () => ({
      activeTab: currentTab,
      activeSubTabs: { ...activeSubTabs },
      sideCollapsed: Boolean(uiPrefs.sideCollapsed),
      sideHidden: Boolean(uiPrefs.sideHidden),
      inspectedProvId,
      lastInspectTargetKind,
    });
    return { sim, actorsMgr, renderer, audio, eventEngine, ledger, campaign,
      get companionAgent() { return companionAgent; },
      start, destroy, returnToTitle, quitGame, refreshAll, refreshAutoTick, flushActiveSidePanel, saveSlot, loadSlot, advanceOneDay, jumpToNextWarEvent, getMsPerDay, tutorial, testPanel, perf, navigateTo, setSubTab, switchTab, getUiState };
  }

  return { createGameController };
})();
