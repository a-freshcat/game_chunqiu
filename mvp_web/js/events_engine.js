/**
 * events_engine.js — 《河东残鼎》V5.2 108 动态事件调度与效果执行引擎（离线兼容 file:// 与桌面端）
 */
window.HedongEvents = (() => {
  const SEASON_KEYS = ['spring', 'summer', 'autumn', 'winter'];
  const CATEGORY_NAMES = {
    casus_belli: '师出有名 · 争端',
    agriculture: '农桑水利 · 灾异',
    kinship: '宗法授官 · 内部',
    tech: '格物工师 · 偷师',
    trade: '商道盐利 · 黑市',
    scout_spy: '斥候暗战 · 密探',
    bandit: '草莽山砦 · 豪强',
    dynasty: '世系嗣续 · 摄政',
    crisis: '河东风云 · 大势',
  };

  const ACTION_GATED_IDS = new Set([
    'EVT_AGR_01', // 须通过主动「遣猎户荒滩寻盐」或探索概率触发
    'EVT_TECH_01', // 须关联实际「遣子弟游学」行为
    'EVT_TECH_02', // 须关联实际「贿赂偷师」行为
    'EVT_TECH_03', // 须仅在「偷师败露」回调触发
    'EVT_TECH_05', // 须通过主动「遣斥候山麓勘矿」行为触发
  ]);
  const NORMAL_POS_RESOURCE_CAPS = { grain: 30, wealth: 30, salt: 10, wood: 18, metal: 12 };
  const POS_RESOURCE_KEYS = ['grain', 'wealth', 'salt', 'wood', 'metal'];

  const ZHOU_RAID_ID = 'HIST_649_QUANRONG_LUOYI';
  const YUBAN_FIRST_ID = 'HIST_658_BORROW_PATH_1';
  const YUBAN_SECOND_ID = 'HIST_655_BORROW_PATH_2';
  const EXPANSION_CHRONICLES = new Set([ZHOU_RAID_ID, 'HIST_704_RUI_STRIFE', 'HIST_645_HANYUAN', 'HIST_641_QIN_ANNEX_LIANG_RUI']);
  const HEXI_STATES = [
    { owner: 'state_liang', seat: 'town_liang', village: 'v_hanyuan' },
    { owner: 'state_rui', seat: 'town_rui', village: 'v_dali_wang' },
  ];

  class EventEngine {
    constructor(sim, actorsMgr, audio = null) {
      this.sim = sim;
      this.actorsMgr = actorsMgr;
      this.sim._onRoyalRaidEnded = (id, won) => this._finishZhouRelief(id, won);
      this.audio = audio;
      this.events = (window.EVENTS_V5_108 && Array.isArray(window.EVENTS_V5_108.events))
        ? window.EVENTS_V5_108.events
        : [];
      this.chronicleNodes = (window.EVENTS_V5_108 && Array.isArray(window.EVENTS_V5_108.chronicleNodes))
        ? window.EVENTS_V5_108.chronicleNodes
        : [];
      this.firedOnce = new Set();
      this.chronicleState = {};
      this.lastFiredDay = {};
      this.nextRollDay = 75 + Math.floor(this.sim.random() * 31); // 75-105 日首次掷骰
      this.eventCooldownDays = 720; // 普通事件 2 年超长冷却
      this.lastRandomEventDay = -999;
      this.lastRandomEventSeasonKey = '';
      this.pendingEvent = null;
      this.eventQueue = [];
      this.historyLog = [];
    }

    _findEventById(evId) {
      if (!evId) return null;
      return this.events.find((e) => e.id === evId)
        || this.chronicleNodes.find((e) => e.id === evId)
        || null;
    }

    getCategoryLabel(cat) {
      return CATEGORY_NAMES[cat] || (cat === 'chronicle' ? '年代纪大事' : cat) || '春秋纪闻';
    }

    _controlledVillagesCount() {
      return this.sim.settlements.filter(
        (s) => !s.is_reserved_slot && s.owner === 'player'
      ).length;
    }

    _vassalsCount() {
      return this.sim.settlements.filter(
        (s) => !s.is_reserved_slot && s.owner === 'player' && s.id !== this.sim.playerSettlementId
      ).length;
    }

    _findNeighborCandidates(preferBig = false) {
      // V6.3 严格限定：仅返回已被斥候探明的周边非我方非匪聚落，绝不兜底抓取未探迷雾村落
      const pool = this.sim.settlements.filter((s) => (
        !s.is_reserved_slot
        && s.owner !== 'player'
        && s.id !== 'cap_jieyi'
        && s.kind !== 'bandit'
        && s.tiles.some((tid) => this.sim.isExplored(tid))
      ));
      if (preferBig) {
        const big = pool.filter((s) => s.tier >= 2 || s.hierarchy === 'stronghold' || s.owner === 'haochi_npc' || s.id === 'town_quwo');
        if (big.length > 0) return big;
      }
      return pool;
    }

    _findRivalBigCandidates() {
      return this.sim.settlements.filter((s) => (
        !s.is_reserved_slot
        && s.owner !== 'player'
        && s.id !== 'cap_jieyi'
        && s.kind !== 'bandit'
        && (s.tier >= 2 || s.hierarchy === 'stronghold' || s.owner === 'haochi_npc' || s.id === 'town_quwo')
        && s.tiles.some((tid) => this.sim.isExplored(tid))
      ));
    }

    _findRebelNpcCandidates() {
      return this.sim.settlements.filter((s) => (
        !s.is_reserved_slot
        && s.owner !== 'player'
        && s.id !== 'cap_jieyi'
        && (this.sim.isSettlementHostile(s) || s.kind === 'bandit')
        && s.tiles.some((tid) => this.sim.isExplored(tid))
      ));
    }

    _findWarVillageCandidates() {
      return this.sim.settlements.filter((s) => (
        !s.is_reserved_slot
        && s.owner !== 'player'
        && s.id !== 'cap_jieyi'
        && this.sim.isSettlementHostile(s)
      ));
    }

    isPureBenefitEvent(ev) {
      if (!ev || ev.category === 'crisis') return false;
      const choices = ev.choices || [];
      if (choices.length === 0) return false;
      let hasPosRes = false;
      for (const ch of choices) {
        const ef = ch.effects || {};
        for (const [k, v] of Object.entries(ef)) {
          if (typeof v === 'number') {
            if (v < 0) return false;
            if (POS_RESOURCE_KEYS.includes(k) && v > 0) hasPosRes = true;
          }
        }
      }
      return hasPosRes;
    }

    isChallengeEvent(ev) {
      if (!ev || ev.category === 'crisis') return false;
      if (ev.category === 'casus_belli' || ev.category === 'bandit') return true;
      const tr = ev.trigger || {};
      if (tr.disaster || tr.disaster_or_famine || tr.salt_shortage || tr.recent_unjustified_war || tr.has_silent_annex || tr.at_war_major_or_town || tr.at_war_with_jieyi || tr.at_war_with_village) {
        return true;
      }
      const choices = ev.choices || [];
      return choices.length > 0 && choices.every((ch) => Object.values(ch.effects || {}).some((v) => typeof v === 'number' && v < 0));
    }

    getEffectiveChoiceEffects(ev, choice) {
      const raw = choice?.effects || {};
      const cloned = { ...raw };
      const hasResourceCost = POS_RESOURCE_KEYS.some((k) => typeof cloned[k] === 'number' && cloned[k] < 0);
      const isExempt = Boolean(
        ev?.category === 'crisis'
        || EXPANSION_CHRONICLES.has(ev?.id)
        || cloned.trigger_victory
        || cloned.upgrade_to_city
        || (ev?.category === 'trade' && hasResourceCost)
      );
      if (isExempt) return cloned;
      for (const k of POS_RESOURCE_KEYS) {
        if (typeof cloned[k] === 'number' && cloned[k] > 0) {
          const cap = NORMAL_POS_RESOURCE_CAPS[k] || 30;
          cloned[k] = Math.min(cap, Math.max(1, Math.floor(cloned[k] * 0.5)));
        }
      }
      return cloned;
    }

    pickTargetSettlement(ev) {
      if (!ev) return null;
      if (ev.id === 'EVT_TECH_03') {
        const tid = this.sim.flags?.recentTechStealTargetId;
        return tid ? (this.sim.settlementById.get(tid) || null) : null;
      }
      const tr = ev.trigger || {};
      if (tr.at_war_with_jieyi) {
        return this.sim.diplomacy.jieyi === 'hostile' ? (this.sim.settlementById.get('cap_jieyi') || null) : null;
      }
      if (tr.at_war_major_or_town) {
        const majorHostile = ['town_quwo', 'cap_jieyi']
          .map((id) => this.sim.settlementById.get(id))
          .filter((s) => s && this.sim.isSettlementHostile(s));
        return majorHostile.length > 0 ? majorHostile[Math.floor(this.sim.random() * majorHostile.length)] : null;
      }
      if (tr.has_rebel_npc) {
        const rebels = this._findRebelNpcCandidates();
        return rebels.length > 0 ? rebels[Math.floor(this.sim.random() * rebels.length)] : null;
      }
      if (tr.has_neutral_or_rival_big) {
        const bigs = this._findRivalBigCandidates();
        return bigs.length > 0 ? bigs[Math.floor(this.sim.random() * bigs.length)] : null;
      }
      if (tr.at_war_with_village) {
        const wars = this._findWarVillageCandidates();
        return wars.length > 0 ? wars[Math.floor(this.sim.random() * wars.length)] : null;
      }
      if (tr.npc_has_higher_tech) {
        const higher = this.sim.settlements.filter(
          (s) => !s.is_reserved_slot && s.owner !== 'player' && s.tiles.some((tid) => this.sim.isExplored(tid)) && this.sim.getStealableTechs(s.id).length > 0
        );
        return higher.length > 0 ? higher[Math.floor(this.sim.random() * higher.length)] : null;
      }
      if (tr.has_neighbor_village || tr.can_fabricate_cb) {
        let list = this._findNeighborCandidates(false);
        if (tr.can_fabricate_cb) {
          list = list.filter((s) => !this.sim.getCasusBelli(s.id) && !this.sim.cbFabrications.some((f) => f.settlementId === s.id));
        }
        return list.length > 0 ? list[Math.floor(this.sim.random() * list.length)] : null;
      }
      const needsTarget = (ev.choices || []).some((ch) => {
        const ef = ch.effects || {};
        return Boolean(ef.casus_belli_target || ef.relation_target || ef.target_relation || ef.target_defense_debuff || ef.add_extort_village);
      });
      if (needsTarget) {
        const list = this._findNeighborCandidates(false);
        if (list.length > 0) return list[Math.floor(this.sim.random() * list.length)];
        if (this.sim.route === 'bandit') {
          const fallbackBandit = this.sim.settlements.filter((s) => !s.is_reserved_slot && s.owner !== 'player' && s.id !== 'cap_jieyi' && s.kind !== 'bandit');
          if (fallbackBandit.length > 0) return fallbackBandit[Math.floor(this.sim.random() * fallbackBandit.length)];
        }
      }
      return null;
    }

    matchesTrigger(ev, ignoreTiming = false, opts = {}) {
      if (!ev) return false;
      if (ev.chronicleDeprecated && !opts.isForced) return false;
      if (ev.chronicleScheduled && !opts.isChronicle && !opts.isForced) return false;
      const tr = ev.trigger || {};
      if (tr.once && this.firedOnce.has(ev.id)) return false;

      if (!opts.allowActionGated && ACTION_GATED_IDS.has(ev.id)) return false;

      if (!ignoreTiming && this.sim.totalDays < 60 && this.isPureBenefitEvent(ev)) {
        return false;
      }

      const lastDay = this.lastFiredDay[ev.id];
      if (!ignoreTiming && typeof lastDay === 'number' && (this.sim.totalDays - lastDay) < this.eventCooldownDays) {
        return false;
      }

      if (tr.era_gen && tr.era_gen !== 'all') {
        const gen = this.sim.generation || 1;
        if (Array.isArray(tr.era_gen)) {
          if (!tr.era_gen.includes(gen)) return false;
        } else if (gen !== tr.era_gen) {
          return false;
        }
      }
      if (tr.year_min && this.sim.year < tr.year_min) return false;
      if (tr.route && this.sim.route !== tr.route) return false;

      if (tr.season) {
        const curSeason = SEASON_KEYS[this.sim.seasonIndex] || 'spring';
        const list = Array.isArray(tr.season) ? tr.season : [tr.season];
        if (!list.includes(curSeason)) return false;
      }

      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const psProv = ps ? this.sim.provById.get(ps.anchor_id) : null;
      const controlled = this._controlledVillagesCount();
      const vassals = this._vassalsCount();
      const scout = this.actorsMgr.actors.find((a) => a.id === 'player_scout');

      for (const [k, v] of Object.entries(tr)) {
        switch (k) {
          case 'era_gen':
          case 'year_min':
          case 'route':
          case 'season':
          case 'once':
            break;
          case 'has_neighbor_village':
            if (v && this._findNeighborCandidates(false).length === 0) return false;
            break;
          case 'has_neutral_or_rival_big':
            if (v && this._findRivalBigCandidates().length === 0) return false;
            break;
          case 'has_rebel_npc':
            if (v && this._findRebelNpcCandidates().length === 0) return false;
            break;
          case 'protector_friendly':
            if (v && this.sim.diplomacy.jieyi === 'hostile') return false;
            break;
          case 'npc_has_higher_tech': {
            const anyHigher = this.sim.settlements.some(
              (s) => !s.is_reserved_slot && s.owner !== 'player' && s.tiles.some((tid) => this.sim.isExplored(tid)) && this.sim.getStealableTechs(s.id).length > 0
            );
            if (v && !anyHigher) return false;
            break;
          }
          case 'recent_tech_steal':
            if (v && (this.sim.totalDays - (this.sim.flags.recentTechStealDay || -999) > 45)) return false;
            break;
          case 'has_silent_annex': {
            const jieyiCap = this.sim.settlementById.get('cap_jieyi');
            const jieyiAlive = Boolean(jieyiCap && !jieyiCap.is_reserved_slot && jieyiCap.owner === 'jieyi' && this.sim.diplomacy.jieyi !== 'hostile');
            const hasRealIntercept = Boolean(
              this.sim.flags.silentAnnexJieyi
              || this.sim.settlements.some((s) => s.scoutIntercepted && !s.scoutReportedToTown && (s.protectorId === 'cap_jieyi' || s.orig_protectorId === 'cap_jieyi'))
            );
            if (v && (!this.sim.flags.hasSilentAnnex || !hasRealIntercept || !jieyiAlive)) return false;
            break;
          }
          case 'recent_unjustified_war':
            if (v && (this.sim.totalDays - (this.sim.flags.recentUnjustifiedWarDay || -999) > 120)) return false;
            break;
          case 'scout_exploring':
            if (v && !Boolean(scout && scout.autoExplore)) return false;
            break;
          case 'has_tech':
            if (!this.sim.hasTech(v)) return false;
            break;
          case 'has_won_battle':
            if (v && !this.sim.flags.hasWonBattle) return false;
            break;
          case 'at_war_major_or_town':
            if (v && this.sim.diplomacy.jieyi !== 'hostile' && this.sim.diplomacy.quwo !== 'hostile') return false;
            break;
          case 'at_war_with_jieyi':
            if (v && this.sim.diplomacy.jieyi !== 'hostile') return false;
            break;
          case 'at_war_with_village':
            if (v && !this.sim.settlements.some((s) => !s.is_reserved_slot && s.owner !== 'player' && s.id !== 'cap_jieyi' && this.sim.isSettlementHostile(s))) return false;
            break;
          case 'can_fabricate_cb':
            if (v && (this._findNeighborCandidates(false).length === 0 || this.sim.totalDays < this.sim.cbFabricateCooldownDay)) return false;
            break;
          case 'controlled_villages_min':
            if (controlled < v) return false;
            break;
          case 'min_vassals':
            if (vassals < v) return false;
            break;
          case 'min_households':
            if (this.sim.totalHouseholds() < v) return false;
            break;
          case 'min_ext_households':
            if (this.sim.households.external < v) return false;
            break;
          case 'min_serfs':
            if (this.sim.households.serf < v) return false;
            break;
          case 'min_grain':
            if (this.sim.resources.grain < v) return false;
            break;
          case 'min_prestige':
            if (this.sim.prestige < v) return false;
            break;
          case 'min_kin_ext_marriages':
            if ((this.sim.flags.kinExtMarriages || 0) < v) return false;
            break;
          case 'salt_shortage':
            if (v && this.sim.resources.salt > 25) return false;
            break;
          case 'using_bitter_salt':
            if (v && !this.sim.bitterSaltUnlocked) return false;
            break;
          case 'disaster':
            if (v === 'flood' && !this.sim.floodActive) return false;
            if (v !== 'flood' && this.sim.flags.disaster !== v) return false;
            break;
          case 'disaster_or_famine':
            if (v && !(this.sim.floodActive || this.sim.resources.grain < 150 || this.sim.flags.disaster)) return false;
            break;
          case 'has_copper_or_metal':
            if (v && !(this.sim.resources.copper >= 5 || this.sim.tech.controlsMine)) return false;
            break;
          case 'has_ext_official':
            if (v && !Boolean(this.sim.flags.hasExtOfficial)) return false;
            break;
          case 'has_ambushing_unit':
            if (v && !this.actorsMgr.actors.some((a) => a.faction === 'player' && a.ambush)) return false;
            break;
          case 'has_refugees':
            if (v && !this.actorsMgr.actors.some((a) => a.role === 'refugee')) return false;
            break;
          case 'has_road':
          case 'has_road_connected':
            if (v && !psProv?.is_official_road) return false;
            break;
          case 'has_road_project_or_mid':
            if (v && !(this.sim.roadProject?.active || psProv?.is_official_road)) return false;
            break;
          case 'has_second_son':
            if (v && !this.sim.heir?.hasSecondSon) return false;
            break;
          case 'heir_age':
            if ((this.sim.heir?.age || 0) < v) return false;
            break;
          case 'no_direct_heir':
            if (v && Boolean(this.sim.heir?.name && this.sim.heir.age > 0)) return false;
            break;
          case 'lord_in_combat': {
            const recentInjury = (this.sim.totalDays - (this.sim.flags?.pendingLordCombatInjuryDay ?? -999)) <= 2;
            const lordLeading = Boolean(this.actorsMgr.isLordInAnyCombat?.());
            if (v && !(recentInjury || lordLeading)) return false;
            break;
          }
          case 'lord_dying_young_heir':
            if (v && !(this.sim.lord.health <= 35 && this.sim.heir.age < 16 && !this.sim.regency.active)) return false;
            break;
          case 'is_regency':
            if (v && !this.sim.regency.active) return false;
            break;
          case 'regency_end':
            if (!this.sim.regency.active || (this.sim.heir?.age || 0) < 16) return false;
            if (v === 'loyal' && this.sim.regency.ambition >= 45) return false;
            if (v === 'usurp' && this.sim.regency.ambition < 65) return false;
            if (v === 'compromise' && (this.sim.regency.ambition < 45 || this.sim.regency.ambition >= 65)) return false;
            break;
          case 'high_extortion':
            if (v && !this.sim.settlements.some((s) => s.extortLevel === 'high')) return false;
            break;
          case 'ready_to_build_city':
            if (v && !(this.sim.hasTech('tech_build_4') && controlled >= 4 && !this.sim.flags.isCityState && this.sim.resources.grain >= 120 && this.sim.resources.wealth >= 100 && this.sim.resources.wood >= 80)) return false;
            break;
          case 'is_city_state':
            if (v && !this.sim.flags.isCityState) return false;
            break;
          default:
            if (v) return false;
            break;
        }
      }
      return true;
    }

    _pickWeightedEvent(pool) {
      if (!pool || pool.length === 0) return null;
      const isEarly = (this.sim.year || 1) <= 3;
      const weights = pool.map((ev) => {
        if (!isEarly) return 1.0;
        if (this.isChallengeEvent(ev)) return 1.6;
        if (this.isPureBenefitEvent(ev)) return 0.4;
        return 1.0;
      });
      const total = weights.reduce((a, b) => a + b, 0);
      let roll = this.sim.random() * total;
      for (let i = 0; i < pool.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return pool[i];
      }
      return pool[pool.length - 1];
    }

    presentEvent(ev, forcedTargetSid = null, opts = {}) {
      if (!ev) return null;
      const target = forcedTargetSid
        ? this.sim.settlementById.get(forcedTargetSid)
        : this.pickTargetSettlement(ev);
      const targetId = target ? target.id : (forcedTargetSid || null);

      const blockedByOtherModal = Boolean(
        this.pendingEvent
        || ((opts.queueWhenBusy || opts.isExpedition || !opts.isForced) && (
          this.actorsMgr.pendingThreat
          || this.actorsMgr.pendingProtectorEvent
          || this.actorsMgr.pendingConquest
          || this.actorsMgr.combat
        ))
      );
      if (blockedByOtherModal) {
        const dupActive = this.pendingEvent
          && this.pendingEvent.event?.id === ev.id
          && (this.pendingEvent.targetId || null) === targetId;
        const dupQueued = this.eventQueue.some(
          (q) => q.eventId === ev.id && (q.targetId || null) === targetId
        );
        if (!dupActive && !dupQueued) {
          this.eventQueue.push({
            eventId: ev.id,
            targetId,
            day: this.sim.totalDays,
            opts: { ...opts },
          });
          this.sim.pushEvent(`【待决卷宗】「${ev.title}」${target ? `（涉【${target.name}】）` : ''}已排入序列，待当前军政处置完毕即呈报。`);
        }
        return { queued: true, event: ev, targetSettlement: target || null, targetId };
      }

      if (ev.trigger?.once || ev.chronicleScheduled) this.firedOnce.add(ev.id);
      this.lastFiredDay[ev.id] = this.sim.totalDays;
      if (!opts.isForced && !opts.isExpedition && !opts.isChronicle && ev.category !== 'crisis') {
        this.lastRandomEventDay = this.sim.totalDays;
        this.lastRandomEventSeasonKey = `${this.sim.year}_${this.sim.seasonIndex}`;
      }
      if (ev.chronicleScheduled && this.chronicleState[ev.id]) {
        this.chronicleState[ev.id].status = 'pending';
      }
      if (ev.id === ZHOU_RAID_ID && !this.sim.zhouRelief) {
        const raider = this.actorsMgr.spawnNomadRaider?.({ campId: 'camp_rong_weinan', royalRaid: true, men: 52 });
        this.sim.zhouRelief = { status: 'summoned', actorId: raider?.id || null, deadline: null };
      }
      this.pendingEvent = {
        event: ev,
        targetSettlement: target || null,
        targetId,
      };
      this.sim.speed = 0;
      this.audio?.play('alarm');
      return this.pendingEvent;
    }

    buildWarInvitationEvent(inv) {
      if (!inv) return null;
      const nowDay = this.sim?.totalDays || 1;
      const remDays = Math.max(0, (inv.deadlineDay || nowDay) - nowDay);
      const kindLabel = {
        ally_war: '盟邦参战邀约',
        nomad_relief: '蛮族战时求援',
        nomad_punitive_local: '局部联合讨伐邀约',
        nomad_punitive_feudal: '诸侯级联合讨伐檄文',
      }[inv.kind] || '参战邀约';
      const placeLines = [];
      if (inv.rallyName) placeLines.push(`约定会师地：【${inv.rallyName}】`);
      if (inv.targetName) placeLines.push(`作战目标：【${inv.targetName}】`);
      const desc = [
        `【邀请方】${inv.inviterName}（${kindLabel}）`,
        `【战因】${inv.reason}`,
        placeLines.length ? `【地点】${placeLines.join(' · ')}` : '',
        `【回复期限】第 ${inv.deadlineDay} 日前（剩余 ${remDays} 日；逾期未复视作放弃，绝不默认接受）`,
        `【接受后果】${inv.acceptConsequenceText}`,
      ].filter(Boolean).join('\n');
      return {
        id: `WAR_INV_${inv.id}`,
        category: 'diplomacy',
        title: inv.title,
        desc,
        isWarInvitation: true,
        inviteId: inv.id,
        choices: [
          {
            label: '接受邀约（自主调兵参战）',
            desc: '登记加入本次战役与限时联防、共享目标与会师情报；绝不自动征兵、派兵或扣粮。实际参战记功，全程未出兵仅轻扣邀请方关系。',
            effects: {},
            warInviteAction: 'accept',
          },
          {
            label: '婉言拒绝',
            desc: '谢绝本次参战邀约，不加入该场战事（若是正式同盟仅轻扣关系），NPC 联军按其余成员实力照常推进。',
            effects: {},
            warInviteAction: 'refuse',
          },
          {
            label: '稍后处理（暂存待办）',
            desc: '暂不表态、不视为拒绝；在回复期限前可随时从左上待办栏或「礼政 · 外交总览」重新打开决断。',
            effects: {},
            warInviteAction: 'defer',
          },
        ],
      };
    }

    presentNextPlayerWarInvitation() {
      if (this.sim?.spectatorMode) return null;
      if (
        this.pendingEvent
        || this.sim?.pendingFloodWarning
        || this.actorsMgr?.pendingThreat
        || this.actorsMgr?.pendingProtectorEvent
        || this.actorsMgr?.pendingConquest
        || this.actorsMgr?.pendingMajorVictory
        || this.actorsMgr?.combatDrawerOpen
      ) {
        return null;
      }
      const inv = this.sim?.getNextAutoPopupPlayerWarInvitation?.();
      if (!inv) return null;
      return this.openPlayerWarInvitation(inv.id, { fromAutoPopup: true });
    }

    openPlayerWarInvitation(inviteId, opts = {}) {
      if (!inviteId || this.sim?.spectatorMode) return null;
      const inv = (this.sim?.playerWarInvitations || []).find((x) => x && x.id === inviteId);
      const nowDay = this.sim?.totalDays || 1;
      if (!inv || inv.status !== 'pending' || nowDay > (inv.deadlineDay || 0)) return null;
      if (this.pendingEvent && !opts.replaceCurrent) return null;
      inv.popupShown = true;
      inv.deferred = false;
      const ev = this.buildWarInvitationEvent(inv);
      const targetS = inv.inviterSeatId ? (this.sim.settlementById.get(inv.inviterSeatId) || null) : null;
      this.pendingEvent = {
        event: ev,
        targetSettlement: targetS,
        targetId: targetS?.id || inv.inviterSeatId || null,
        isWarInvitation: true,
        inviteId: inv.id,
      };
      this.sim.speed = 0;
      this.audio?.play('alarm');
      return this.pendingEvent;
    }

    popNextQueuedEvent() {
      if (
        this.pendingEvent
        || this.actorsMgr.pendingThreat
        || this.actorsMgr.pendingProtectorEvent
        || this.actorsMgr.pendingConquest
      ) {
        return null;
      }
      const warInv = this.presentNextPlayerWarInvitation();
      if (warInv) return warInv;
      if (this.actorsMgr.combat || this.eventQueue.length === 0) {
        return null;
      }
      while (this.eventQueue.length > 0) {
        const nextItem = this.eventQueue.shift();
        const ev = this._findEventById(nextItem.eventId);
        if (!ev) continue;
        if ((ev.trigger?.once || ev.chronicleScheduled) && this.firedOnce.has(ev.id) && !nextItem.opts?.isChronicle) continue;
        const presentObj = ev.chronicleScheduled ? this._buildChronicleEventPresentation(ev, nextItem.opts?.variant || 'historical') : ev;
        return this.presentEvent(presentObj, nextItem.targetId || null, nextItem.opts || {});
      }
      return null;
    }

    triggerEventById(evId, forcedTargetSid = null, opts = {}) {
      const ev = this._findEventById(evId);
      if (!ev) return null;
      return this.presentEvent(ev, forcedTargetSid, { isForced: true, ...opts });
    }

    triggerRandomEvent(preferredCategory = null) {
      // V6.3 严格校验 trigger，无合条件事件则不触发、绝不兜底乱抓
      const pool = this.events.filter((e) => (!preferredCategory || e.category === preferredCategory) && this.matchesTrigger(e, false));
      if (pool.length === 0) return null;
      const picked = this._pickWeightedEvent(pool);
      return this.presentEvent(picked, null, { isForced: true });
    }

    resolveScoutExpedition(type, forcedRoll = null, opts = {}) {
      const rawRoll = forcedRoll !== null ? forcedRoll : this.sim.random();
      const escorted = Boolean(opts && opts.escorted);
      if (!escorted && ((forcedRoll === null || opts.allowHazard) && rawRoll >= 0.95)) {
        const label = type === 'salt' ? '荒滩寻盐' : '山麓勘矿';
        if (typeof this.sim.deductPlayerHouseholds === 'function') {
          this.sim.deductPlayerHouseholds(1, `${label}民夫遇险失踪`);
        }
        this.sim.pushEvent(`【差遣折损】无斥候护卫，出差${type === 'salt' ? '寻盐' : '勘矿'}的民夫途遇野兽失踪，净损 1 户。`);
        const res = { ok: true, outcome: 'casualty', hhLoss: 1, roll: rawRoll };
        if (type === 'salt') {
          this.sim.recordSaltExpeditionResult?.(res, { escorted });
          const cd = Math.max(0, Number(this.sim.expeditionCooldownSeasons?.salt) || 0);
          this.sim.emitToast?.(`寻盐归报：无护送遇险损 1 户，未找到盐源；${cd > 0 ? `冷却 ${cd} 季后可再遣` : '可派猎户护送再试'}。`);
        }
        return res;
      }
      const roll = escorted ? Math.max(0, rawRoll - 0.15) : rawRoll;
      const teamLabel = escorted ? '斥候率民夫' : '出差民夫';
      if (type === 'salt') {
        if (roll < 0.30) {
          const ev = this.events.find((e) => e.id === 'EVT_AGR_01');
          if (ev && !this.firedOnce.has(ev.id)) {
            const res = { ok: true, outcome: 'event', eventId: ev.id, roll };
            this.sim.recordSaltExpeditionResult?.(res, { escorted });
            this.presentEvent(ev, null, { isExpedition: true });
            return res;
          }
          this.sim.resources.salt = Number((this.sim.resources.salt + 4).toFixed(1));
          this.sim.pushEvent(`【荒滩寻盐收获】${teamLabel}循旧碱滩痕再刮得粗盐 +4！`);
          const res = { ok: true, outcome: 'coarse_salt', saltGain: 4, roll };
          this.sim.recordSaltExpeditionResult?.(res, { escorted });
          const cd = Math.max(0, Number(this.sim.expeditionCooldownSeasons?.salt) || 0);
          this.sim.emitToast?.(`寻盐归报：带回粗盐 +4，未发现新可煎盐源；${cd > 0 ? `冷却 ${cd} 季后可再遣` : '可再遣寻盐'}。`);
          return res;
        }
        if (roll < 0.50) {
          this.sim.resources.salt = Number((this.sim.resources.salt + 3).toFixed(1));
          this.sim.pushEvent(`【荒滩寻盐微获】${teamLabel}在盐泽边缘刮回少许粗盐（+3 盐），未寻见大型碱滩。`);
          const res = { ok: true, outcome: 'coarse_salt', saltGain: 3, roll };
          this.sim.recordSaltExpeditionResult?.(res, { escorted });
          const cd = Math.max(0, Number(this.sim.expeditionCooldownSeasons?.salt) || 0);
          this.sim.emitToast?.(`寻盐归报：带回粗盐 +3，未找到可煎盐源；${cd > 0 ? `冷却 ${cd} 季后可再遣` : '可再遣寻盐'}。`);
          return res;
        }
        this.sim.pushEvent(`【荒滩寻盐无果】${teamLabel}跋涉荒滩十五日未能觅得盐脉，空耗干粮而归。`);
        const res = { ok: true, outcome: 'nothing', roll };
        this.sim.recordSaltExpeditionResult?.(res, { escorted });
        const cd = Math.max(0, Number(this.sim.expeditionCooldownSeasons?.salt) || 0);
        this.sim.emitToast?.(`寻盐归报：此行无果，未找到可煎盐源；${cd > 0 ? `冷却 ${cd} 季后可再遣` : '可再遣寻盐'}，缺盐可先通商周转。`);
        return res;
      }
      if (type === 'mine') {
        if (roll < 0.30) {
          const preferIron = this.sim.generation >= 2 && this.sim.hasTech('tech_build_2') && !this.firedOnce.has('EVT_TECH_06');
          const primaryId = preferIron ? 'EVT_TECH_06' : 'EVT_TECH_05';
          const ev = this.events.find((e) => e.id === primaryId) || this.events.find((e) => e.id === 'EVT_TECH_05');
          const last = ev ? this.lastFiredDay[ev.id] : undefined;
          const onCd = typeof last === 'number' && (this.sim.totalDays - last) < this.eventCooldownDays;
          if (ev && !onCd && (!ev.trigger?.once || !this.firedOnce.has(ev.id))) {
            this.presentEvent(ev, null, { isExpedition: true });
            return { ok: true, outcome: 'event', eventId: ev.id, roll };
          }
          this.sim.resources.copper = Math.round(this.sim.resources.copper + 6);
          this.sim.pushEvent(`【山麓勘矿采石】${teamLabel}带回零星孔雀石铜砂（+6 铜铁）。`);
          return { ok: true, outcome: 'ore_sample', copperGain: 6, roll };
        }
        this.sim.pushEvent(`【山麓勘矿无果】${teamLabel}踏遍山麓岩隙十五日，暂未寻获露头矿脉，空耗干粮而归。`);
        return { ok: true, outcome: 'nothing', roll };
      }
      return { ok: false, outcome: 'invalid' };
    }

    _transferNpcSettlementSafely(sid, newOwner, newProtectorId = null, newSubType = null) {
      const s = this.sim.settlementById.get(sid);
      if (!s || s.is_reserved_slot || s.owner === 'player' || this.sim.getRoyalCapitalAttackBlock(s)) return false;
      s.owner = newOwner;
      s.affiliation = newOwner;
      if (newProtectorId !== undefined) s.protectorId = newProtectorId;
      if (newSubType) s.subType = newSubType;
      s.relation = this.sim.isFactionHostile(newOwner)
        ? 'hostile'
        : (newOwner === 'jieyi' ? 'friendly' : (newOwner === 'quwo' ? 'quwo' : newOwner));
      for (const tid of (s.tiles || [])) {
        const tp = this.sim.provById.get(tid);
        if (tp && tp.owner !== 'player') tp.owner = newOwner;
      }
      this.sim.dirtyTerritory = true;
      return true;
    }

    _buildChronicleEventPresentation(node, variant = 'historical') {
      const evObj = JSON.parse(JSON.stringify(node));
      if (variant === 'player_involved') {
        if (node.altPlayerInvolvedTitle) evObj.title = node.altPlayerInvolvedTitle;
        if (node.altPlayerInvolvedDesc) evObj.desc = node.altPlayerInvolvedDesc;
      }
      return evObj;
    }

    _yubanOrigin() {
      return ['town_quwo', 'cap_yi'].map((id) => this.sim.settlementById.get(id))
        .find((s) => s && !s.is_reserved_slot && ['quwo', 'jin_yi'].includes(s.owner));
    }

    _beginGengHuoWeiCampaign(jinWinnerOwner, action, opts = {}) {
      const sim = this.sim;
      const ledger = sim.warLedger;
      if (!ledger || !jinWinnerOwner) return null;
      const origin = sim.settlementById.get(jinWinnerOwner.suzId) || this._yubanOrigin();
      if (!origin || origin.is_reserved_slot || origin.owner === 'player') return null;
      const war = ledger.openHistorical({
        campaignKey: 'HIST_661_GENG_HUO_WEI',
        title: '晋师征耿、霍、魏',
        attacker: origin.owner,
        originId: origin.id,
        objectiveIds: ['town_geng', 'town_huo', 'town_wei'],
        twoArmies: true,
        allowAllianceRequests: true,
        modeTag: '史实基线 · 晋作二军',
        keepCancelled: true,
        dispatch: (entry) => this.actorsMgr?.dispatchHistoricalTwoArmies
          ? this.actorsMgr.dispatchHistoricalTwoArmies(entry, origin)
          : this.actorsMgr?.dispatchHistoricalArmy?.(entry, origin),
      });
      if (!war) return null;
      if (war.status === 'cancelled') {
        sim.pushEvent('【晋征耿霍魏】兵粮不足，出征取消。');
        return war;
      }
      const invites = ledger.evaluateHistoricalAllianceRequests(war, opts);
      const accepted = invites.filter((i) => i.status === 'accepted');
      const allyText = accepted.length > 0
        ? `；${accepted.map((i) => `${i.allyName}（${i.dispatchedHp} 人·${i.basis}）`).join('、')}已派援军出发。`
        : '；周边诸侯观望或道路受阻，未有援师赴难。';
      const dispatch = war.armyIds.length === 2 ? '分遣上、下二军' : '派出一军';
      sim.pushEvent(`【晋征耿霍魏】${origin.name}${dispatch}进攻耿、霍、魏${allyText}`);
      return war;
    }

    _beginYuban(action, node, playerChoice) {
      const sim = this.sim;
      const first = node.id === YUBAN_FIRST_ID;
      const resultKey = first ? 'yubanStage1Result' : 'yubanStage2Result';
      const origin = this._yubanOrigin();
      const refused = ['y658_blocked', 'y655_defended'].includes(action);
      const target = sim.settlementById.get(first ? 'v_maojin' : 'town_guo');
      const yu = sim.settlementById.get('town_yu');
      const firstOutcome = sim.flags.yubanStage1Result
        || ({ borrowed: 'xiayang_taken', taxed: 'xiayang_taken', blocked: 'refused' })[sim.flags.yubanStage1Outcome];
      const bridgehead = !first && firstOutcome === 'xiayang_taken'
        && sim.settlementById.get('v_maojin')?.owner === origin?.owner;
      const repeatedRefusal = !first && firstOutcome === 'refused' && !playerChoice;
      const passage = bridgehead ? 'v_maojin' : 'town_yu';
      sim.flags[first ? 'yubanStage1Outcome' : 'yubanStage2Outcome'] = action.replace(/^y\d+_/, '');
      if (playerChoice && origin) {
        sim.adjustSettlementRelScore(origin.id, { y658_borrowed: 20, y658_taxed: 8, y658_blocked: -25, y655_defended: -35 }[action] || 0);
        if (first || refused) {
          sim.adjustSettlementRelScore('town_yu', refused ? (first ? 25 : 35) : -15);
          sim.adjustSettlementRelScore('town_guo', refused ? (first ? 25 : 35) : -20);
        }
        if (action === 'y655_defended') {
          sim.grantCasusBelli(origin.id, '扼守虞坂 · 阻晋伐虢', 360, node.id);
          sim.grantCasusBelli(origin.id, '晋师遇阻 · 虞坂问罪', 360, node.id, 'against_player');
        }
      }
      if (refused || !origin || !yu || yu.is_reserved_slot || (!bridgehead
        && !['state_yu', origin.owner, ...(playerChoice ? ['player'] : [])].includes(yu.owner))
        || !target || target.is_reserved_slot || sim.getPolityKeyForSettlement(target) === 'player'
        || repeatedRefusal) {
        sim.flags[resultKey] = refused || repeatedRefusal ? 'refused' : 'altered';
        return refused ? '借道未获准，晋师未向目标宣战。'
          : sim.flags[resultKey] === 'refused' ? '虞沿用上次拒绝借道的决定，晋师未能南下。' : '关隘或目标已易主，晋师未能按原议出征。';
      }
      const ledger = sim.warLedger;
      const objectiveIds = !first && !bridgehead ? ['v_maojin', target.id] : [target.id];
      const war = ledger?.openHistorical({ campaignKey: node.id, title: first ? '晋师假道攻下阳' : '晋师再借道伐虢',
        attacker: origin.owner, originId: origin.id, objectiveIds, passage,
        passageOwner: sim.settlementById.get(passage)?.owner, followUpId: bridgehead ? 'town_yu' : null,
        dispatch: (entry) => this.actorsMgr.dispatchHistoricalArmy(entry, origin), keepCancelled: true });
      if (!war || war.status === 'cancelled') {
        sim.flags[resultKey] = war ? 'repelled' : 'altered';
        return '晋方未能集结军队，出征取消。';
      }
      if (first) sim.flags.yubanFerryTollBoost = true;
      return bridgehead ? '晋获借道，依托已取得的下阳向上阳进军。' : '虞准晋师过境，晋军集结出征。';
    }

    _evaluateChronicleCondition(node) {
      if (!node || !this.sim) return { mode: 'defer', variant: 'historical', reason: 'no_sim' };
      if (this.sim.phase !== 'playing') return { mode: 'defer', variant: 'historical', reason: 'not_playing' };
      const getS = (id) => this.sim.settlementById.get(id) || null;
      const isPlayerOwned = (id) => {
        const s = getS(id);
        return Boolean(s && !s.is_reserved_slot && s.owner === 'player');
      };
      const capYi = getS('cap_yi');
      const townQuwo = getS('town_quwo');
      const hasAiJinContender = Boolean(
        (townQuwo && !townQuwo.is_reserved_slot && townQuwo.owner !== 'player')
        || (capYi && !capYi.is_reserved_slot && capYi.owner !== 'player')
      );

      const hexiTargets = {
        HIST_704_RUI_STRIFE: ['town_rui', 'v_dali_wang', 'town_qin_border'],
        HIST_645_HANYUAN: ['v_hanyuan', 'town_liang'],
        HIST_641_QIN_ANNEX_LIANG_RUI: HEXI_STATES.flatMap(({ seat, village }) => [seat, village]),
        [ZHOU_RAID_ID]: ['v_luoyi_west', 'town_henei', 'v_henei_huai', 'v_henei_zhiguan', 'v_zanmao'],
      };
      if (hexiTargets[node.id]) {
        return { mode: 'popup', variant: hexiTargets[node.id].some(isPlayerOwned) ? 'player_involved' : 'historical',
          targetId: node.targetId };
      }

      switch (node.id) {
        case 'HIST_730_JIN_STRIFE':
          return { mode: 'popup', variant: 'historical', targetId: 'cap_jieyi', reason: '' };

        case 'HIST_724_ZHUANGBO_SLAYS_XIAOHU': {
          const js = this.sim.ensureJinStrifeState?.();
          if (isPlayerOwned('cap_yi') && isPlayerOwned('town_quwo')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '我宗已兼并翼城与曲沃，前 724 年曲沃庄伯伐翼之事未再发生。' };
          }
          if (js && js.outcome !== 'ongoing') {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '翼曲之争已提前定局，前 724 年庄伯弑孝侯旧局无从重演。' };
          }
          const involved = isPlayerOwned('cap_yi') || isPlayerOwned('town_quwo');
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: capYi ? 'cap_yi' : 'town_quwo', reason: '' };
        }

        case 'HIST_718_QUWO_ATTACKS_YI': {
          const js = this.sim.ensureJinStrifeState?.();
          if (isPlayerOwned('cap_yi') && isPlayerOwned('town_quwo')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '我宗已兼并翼城与曲沃，前 718 年曲沃伐翼之战未再发生。' };
          }
          if (js && js.outcome !== 'ongoing') {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '晋室宗争已提前落幕，前 718 年王命虢公伐曲沃之局未再发生。' };
          }
          const involved = isPlayerOwned('cap_yi') || isPlayerOwned('town_quwo') || isPlayerOwned('v_tianma_qucun');
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: capYi ? 'cap_yi' : 'town_quwo', reason: '' };
        }

        case 'HIST_705_WUGONG_KILLS_XIAOZI': {
          const js = this.sim.ensureJinStrifeState?.();
          if (isPlayerOwned('cap_yi') && isPlayerOwned('town_quwo')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '翼曲皆归我宗，前 705 年曲沃武公诱杀小子侯之事已消弭。' };
          }
          if (js && js.outcome !== 'ongoing') {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '翼曲大局已定，前 705 年小子侯之变未再上演。' };
          }
          const involved = isPlayerOwned('cap_yi') || isPlayerOwned('town_quwo') || (js?.playerAidedYi || 0) >= 25;
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: capYi ? 'cap_yi' : 'town_quwo', reason: '' };
        }

        case 'HIST_679_QUWO_UNIFIES_JIN': {
          const allJinOwnedByPlayer = isPlayerOwned('cap_yi') && isPlayerOwned('town_quwo') && isPlayerOwned('v_tianma_qucun');
          if (allJinOwnedByPlayer) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '翼曲两京早已一统于我宗，前 679 年武公受命旧局无从施行。' };
          }
          const involved = isPlayerOwned('cap_yi') || isPlayerOwned('town_quwo') || isPlayerOwned('cap_jieyi');
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: capYi ? 'cap_yi' : 'town_quwo', reason: '' };
        }

        case 'HIST_661_GENG_HUO_WEI': {
          if (isPlayerOwned('town_geng') && isPlayerOwned('town_huo') && isPlayerOwned('town_wei')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'town_huo', reason: '耿、霍、魏三邑皆已归属我宗，前 661 年晋灭三国之事未重演。' };
          }
          if (!hasAiJinContender) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'town_huo', reason: '翼曲晋室主力尽归我宗，晋作二军灭耿霍魏之局已然改写。' };
          }
          const involved = isPlayerOwned('town_geng') || isPlayerOwned('town_huo') || isPlayerOwned('town_wei');
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: 'town_huo', reason: '' };
        }

        case 'HIST_660_DONGSHAN_GAOLUO': {
          const gaoluo = (this.sim.nomadCamps || []).find((c) => c.id === 'camp_exp_gaoluo');
          if (gaoluo) gaoluo.initialHostile = true;
          return { mode: 'popup', variant: 'historical', targetId: 'v_taihang_east', reason: '' };
        }

        case 'HIST_658_BORROW_PATH_1': {
          if (!hasAiJinContender) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'v_maojin', reason: '翼曲二都已入我宗版籍，前 658 年晋假道虞坂灭下阳之谋无从起兵。' };
          }
          if (isPlayerOwned('town_yu') && isPlayerOwned('v_maojin') && isPlayerOwned('town_guo')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'v_maojin', reason: '我宗已尽领虞邑、下阳及上阳北邑，晋假道克下阳之事未生。' };
          }
          const involved = isPlayerOwned('town_yu') || isPlayerOwned('v_maojin') || isPlayerOwned('cap_jieyi');
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: 'v_maojin', reason: '' };
        }

        case 'HIST_655_BORROW_PATH_2': {
          if (this.sim.warLedger?.wars.some((war) => war.campaignKey === YUBAN_FIRST_ID && war.status === 'active')) {
            return { mode: 'defer', variant: 'historical', reason: '第一次下阳之战尚未结束。' };
          }
          if (!hasAiJinContender) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'town_guo', reason: '晋室主邑既已易主，前 655 年再假道灭虢执虞之役不再发生。' };
          }
          if (isPlayerOwned('town_yu') && isPlayerOwned('town_guo')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'town_guo', reason: '虞、虢两邑尽属我宗保境之内，晋再假道灭虢之策无从落子。' };
          }
          const involved = isPlayerOwned('town_yu') || isPlayerOwned('town_guo') || isPlayerOwned('v_maojin');
          return { mode: 'popup', variant: involved ? 'player_involved' : 'historical', targetId: 'town_guo', reason: '' };
        }

        case 'HIST_651_JIN_SUCCESSION': {
          if (isPlayerOwned('cap_yi') && isPlayerOwned('town_quwo') && isPlayerOwned('v_jiangyi')) {
            return { mode: 'record_only', variant: 'player_altered', targetId: 'cap_yi', reason: '翼曲已归我宗，前 651 年晋献公卒后群公子嗣乱之局已消弭。' };
          }
          return { mode: 'popup', variant: 'historical', targetId: capYi ? 'cap_yi' : 'cap_jieyi', reason: '' };
        }

        default:
          return { mode: 'popup', variant: 'historical', targetId: node.targetId || null, reason: '' };
      }
    }

    evaluateChronicleNode(node) {
      return this._evaluateChronicleCondition(node);
    }

    _recordChronicleOutcome(node, status, variant, reason, choiceKey = null) {
      this.chronicleState[node.id] = {
        status,
        choiceKey,
        resolvedYear: this.sim.year,
        resolvedYearBce: this.sim.getHistoricalYearBce ? this.sim.getHistoricalYearBce(this.sim.year) : (730 - (this.sim.year - 1)),
        variant,
        reason,
        firedCount: 1,
      };
      this.firedOnce.add(node.id);
      if (status === 'recorded' || this.sim.isExplored(this.sim.settlementById.get(node.targetId)?.anchor_id)) {
        const line = `【史纲纪年 · 前 ${node.yearBce} 年】${node.title.replace(/^【[^】]+】/, '')}：${reason || node.historySummary}`;
        this.sim.pushEvent(line);
        this.historyLog.unshift({
          day: this.sim.totalDays,
          id: node.id,
          title: node.title,
          choice: choiceKey || '纪年录存',
        });
        if (this.historyLog.length > 25) this.historyLog.length = 25;
      }
    }

    stepChronologicalEvents() {
      if (!this.sim || !Array.isArray(this.chronicleNodes) || this.chronicleNodes.length === 0) return null;
      const y = Math.max(1, Math.round(Number(this.sim.year) || 1));
      const seasonIdx = Math.max(0, Math.round(Number(this.sim.seasonIndex) || 0));
      const day = Math.max(1, Math.round(Number(this.sim.day) || 1));

      for (const node of this.chronicleNodes) {
        const curState = this.chronicleState[node.id];
        if (curState && ((curState.firedCount || 0) >= 1 || curState.status === 'resolved' || curState.status === 'recorded')) {
          continue;
        }
        const earlyRoyalRaid = node.id === ZHOU_RAID_ID && y >= node.minYear - 3
          && (this.sim.getPlayerSeats(4).length > 0 || this.sim.settlementById.get('cap_luoyi')?.alertedUntilDay > this.sim.totalDays);
        if (y < node.minYear && !earlyRoyalRaid) continue;

        if (y > node.maxYear) {
          this._recordChronicleOutcome(node, 'recorded', 'window_passed', `时过境迁（已逾前 ${node.yearBce} 年正窗），按史载留纪竹简。`, 'past_recorded');
          continue;
        }

        if (this.sim.phase !== 'playing') continue;
        const prefSeason = node.preferredSeason ?? 0;
        const trigDay = node.triggerDay ?? 12;
        const reachedMoment = y > node.minYear
          || seasonIdx > prefSeason
          || (seasonIdx === prefSeason && day >= trigDay);
        if (!reachedMoment && !earlyRoyalRaid) continue;

        const evalRes = this._evaluateChronicleCondition(node);
        if (evalRes.mode === 'defer') continue;
        if (evalRes.mode === 'record_only') {
          this._recordChronicleOutcome(node, 'recorded', evalRes.variant, evalRes.reason, 'condition_altered');
          continue;
        }
        if (this.sim.spectatorMode) {
          const specActionMap = {
            HIST_724_ZHUANGBO_SLAYS_XIAOHU: 'y724_neutral',
            HIST_718_QUWO_ATTACKS_YI: 'y718_neutral',
            HIST_705_WUGONG_KILLS_XIAOZI: 'y705_neutral',
            HIST_679_QUWO_UNIFIES_JIN: 'y679_unify_defy',
            HIST_661_GENG_HUO_WEI: 'y661_jin_annex',
            HIST_660_DONGSHAN_GAOLUO: 'y660_gaoluo_trade',
            HIST_651_JIN_SUCCESSION: 'y651_guard_ferries',
          };
          const yuban = node.id === YUBAN_FIRST_ID || node.id === YUBAN_SECOND_ID;
          const defAction = yuban ? (node.id === YUBAN_FIRST_ID ? 'y658_borrowed' : 'y655_fall')
            : specActionMap[node.id] || null;
          let reason = '观战模式按局势自动推演';
          if (yuban) {
            reason = this._beginYuban(defAction, node, false);
          } else if (defAction) {
            this._applyChronicleAction(defAction, node);
          }
          this._recordChronicleOutcome(node, 'resolved', 'historical', reason, defAction || 'spectator_auto');
          continue;
        }
        if (this.sim.warLedger && [YUBAN_FIRST_ID, YUBAN_SECOND_ID].includes(node.id) && evalRes.variant === 'historical') {
          const action = node.id === YUBAN_FIRST_ID ? 'y658_borrowed' : 'y655_fall';
          const reason = this._beginYuban(action, node, false);
          this._recordChronicleOutcome(node, 'resolved', 'historical', reason, action);
          continue;
        }

        const evObj = this._buildChronicleEventPresentation(node, evalRes.variant);
        this.chronicleState[node.id] = {
          status: 'queued',
          choiceKey: null,
          resolvedYear: null,
          variant: evalRes.variant,
          reason: evalRes.reason || '',
          queuedDay: this.sim.totalDays,
          firedCount: 1,
        };
        const res = this.presentEvent(evObj, evalRes.targetId || node.targetId || null, {
          isChronicle: true,
          isForced: true,
          queueWhenBusy: true,
          variant: evalRes.variant,
        });
        if (res && !res.queued) {
          this.chronicleState[node.id].status = 'pending';
        }
        return res;
      }
      return null;
    }

    getUpcomingChronicleForecast(sim = this.sim) {
      if (!sim || !Array.isArray(this.chronicleNodes)) return null;
      const y = Math.max(1, Math.round(Number(sim.year) || 1));
      const curRel = (sid, fallback = 0) => (typeof sim.getSettlementRelScore === 'function' ? sim.getSettlementRelScore(sid) : fallback);
      for (const node of this.chronicleNodes) {
        const st = this.chronicleState?.[node.id];
        if (st && ((st.firedCount || 0) >= 1 || st.status === 'resolved' || st.status === 'recorded')) continue;
        if (y <= node.maxYear && (node.minYear - y) <= 2) {
          const isSoon = y >= node.minYear;
          const tips = [];
          if (node.id === 'HIST_730_JIN_STRIFE') {
            tips.push({ text: `公仓备粮 ≥ 50、盐 ≥ 8 以备接纳流民（当前 ${Math.round(sim.resources.grain)}粮/${sim.resources.salt.toFixed(0)}盐）`, done: sim.resources.grain >= 50 && sim.resources.salt >= 8, tab: 'govern' });
            tips.push({ text: `保持与解邑友好互保（当前好感 ${curRel('cap_jieyi')}）`, done: sim.diplomacy.jieyi !== 'hostile', tab: 'policy' });
          } else if (node.id === 'HIST_718_QUWO_ATTACKS_YI') {
            tips.push({ text: `储备军资（粮 ≥ 110）以策应翼城或曲沃外交表态（当前 ${Math.round(sim.resources.grain)}粮）`, done: sim.resources.grain >= 110, tab: 'govern' });
            tips.push({ text: `翼城(${curRel('cap_yi')}) / 曲沃(${curRel('town_quwo')}) 好感动向将随抉择分化`, done: false, tab: 'inspect' });
          } else if (node.id === 'HIST_658_BORROW_PATH_1' || node.id === 'HIST_655_BORROW_PATH_2') {
            tips.push({ text: `虞坂南渡与茅津渡口即将卷入晋虢争锋，留意南线兵商备储`, done: (sim.resources.grain || 0) >= 100, tab: 'govern' });
            tips.push({ text: `主公军略 ≥ 5 可开启「扼坂拒晋」选项（当前 ${sim.lord?.military ?? 0}）`, done: (sim.lord?.military ?? 0) >= 5, tab: 'policy' });
          } else {
            tips.push({ text: `公仓常备 100 粮 / 65 财以应对晋境时局变迁`, done: sim.resources.grain >= 100 && sim.resources.wealth >= 65, tab: 'govern' });
          }
          return {
            id: `chronicle_${node.id}`,
            urgency: isSoon ? (node.urgency || 'warn') : 'info',
            badge: isSoon ? (node.badge || '纪年将临') : '史纲风声',
            title: node.forecastTitle || node.title,
            timing: node.forecastTiming || `第 ${node.minYear} 年 · 前 ${node.yearBce} 年`,
            history: `史鉴：${node.historySummary || node.desc}`,
            tips,
          };
        }
      }
      return null;
    }

    _finishZhouRelief(actorId, won) {
      const relief = this.sim.zhouRelief;
      if (!relief || !['summoned', 'marching'].includes(relief.status) || relief.actorId !== actorId) return false;
      if (won && relief.deadline !== null && this.sim.totalDays > relief.deadline) won = false;
      relief.status = won ? 'rewarded' : 'failed';
      this.actorsMgr.clearRoyalRaid?.(actorId);
      if (won) {
        const granted = this.sim._grantZhouHeneiFieldsToPlayer();
        this.actorsMgr.reassignTransferredPatrols?.(granted, 'player');
        this.sim.changeZhouFavor(50);
        this.sim.applyPrestigeDelta(60, 'major');
        this.sim.flags.royalInvestitureEligible = true;
        const names = granted.map((id) => this.sim.settlementById.get(id).name);
        this.sim.pushEvent(`【天子锡命 · 赐河内南阳之田】东都解围，周室好感 +50，威望 +60。${names.length ? '赐田：' + names.join('、') + '。' : '河内诸邑已易主，王室以锡命褒功。'}`);
      } else {
        const west = this.sim.settlementById.get('v_luoyi_west');
        if (west?.owner === 'state_zhou') {
          west.households = Math.max(1, west.households - 6);
          const stock = this.sim.ensureSettlementStock(west);
          stock.grain = Math.max(0, stock.grain - 60);
          this.sim.recordNpcBattleLoss(west);
        }
        this.sim.addShortTermLevyModifier?.('cap_luoyi', {
          id: 'zhou_quanrong_shock',
          label: '犬戎犯畿震荡',
          ownerRequired: 'state_zhou',
          basis: '犬戎袭扰洛邑西畿，王畿短期军政受创',
          triggerCondition: '犬戎犯畿未能及时解围',
          clearCondition: '持续 180 日到期自动消退',
          delta: -0.15,
          durationDays: 180,
        });
        this.sim.changeZhouFavor(-15);
        this.sim.applyPrestigeDelta(-10, 'major');
        for (const camp of this.sim.nomadCamps) {
          if (camp.branch === 'quanrong') camp.royalRaidBuffUntilDay = this.sim.totalDays + 180;
        }
        this.sim.pushEvent('【犬戎扰王畿】王城西畿蒙损，周室好感 −15，威望 −10。犬戎袭扰势头持续 180 日。');
      }
      return true;
    }

    _resolveHexiAnnexation(defend, eventId) {
      const sim = this.sim;
      const frontier = sim.settlementById.get('town_qin_border');
      const qinHasFrontier = sim.isDiplomaticNpc(frontier) && frontier.owner === 'state_qin';
      const changed = [];
      for (const { owner, seat, village } of HEXI_STATES) {
        for (const id of [seat, village]) {
          const s = sim.settlementById.get(id);
          if (!sim.isDiplomaticNpc(s) || s.owner !== owner) continue;
          const newOwner = defend ? 'player' : 'state_qin';
          const qinSeat = sim.settlementById.get(seat)?.owner === 'state_qin' ? seat : (qinHasFrontier ? frontier.id : null);
          const protector = !defend && id === village ? qinSeat : null;
          if (!this._transferNpcSettlementSafely(id, newOwner, protector, defend ? 'vassal' : (id === seat ? 'town' : protector ? 'direct' : 'neutral'))) continue;
          changed.push(id);
          if (s.relation !== 'hostile') sim.hostileSettlementIds.delete(id);
          s.campaignDeclared = false;
          delete sim.npcAlliances[id];
          delete sim.playerOffensiveWars[id];
          if (defend) {
            s.suzerainId = null;
            s.suzerainSettlementId = null;
            s.suzerainEntityUid = null;
            s.isVassal = true;
            s.tributeToPlayer = true;
            s.vassalLoyalty = sim._playerSubjectStartingLoyalty(86);
            sim.ensureKinBranchPop(s);
            sim.revealAroundProvs(s.tiles, 3, true);
          }
        }
        if (!sim.settlements.some((s) => !s.is_reserved_slot && s.owner === owner)) {
          sim.diplomacy[owner] = defend ? 'vassalized' : 'conquered';
        }
      }
      this.actorsMgr.reassignTransferredPatrols?.(changed, defend ? 'player' : 'state_qin');
      if (defend && qinHasFrontier && changed.length) {
        sim.adjustSettlementRelScore(frontier.id, -55);
        sim.grantCasusBelli(frontier.id, '拒秦东出 · 保梁芮', 540, eventId);
        sim.grantCasusBelli(frontier.id, '河西争盟 · 问罪护芮梁', 540, eventId, 'against_player');
      }
    }

    _applyChronicleAction(action, ev) {
      if (!action || !this.sim) return;
      const getS = (id) => this.sim.settlementById.get(id);
      const js = this.sim.ensureJinStrifeState?.();
      const jinWinnerOwner = (() => {
        const y = getS('cap_yi');
        const q = getS('town_quwo');
        if (js?.outcome === 'yi_revived' && y && !y.is_reserved_slot && y.owner === 'jin_yi') {
          return { owner: 'jin_yi', suzId: 'cap_yi' };
        }
        if (q && !q.is_reserved_slot && q.owner !== 'player') return { owner: 'quwo', suzId: 'town_quwo' };
        if (y && !y.is_reserved_slot && y.owner !== 'player') return { owner: 'jin_yi', suzId: 'cap_yi' };
        return null;
      })();

      switch (action) {
        case 'jin_strife_refugees':
          if (this.actorsMgr && typeof this.actorsMgr.spawnRefugeeBand === 'function') {
            this.actorsMgr.spawnRefugeeBand();
          }
          break;
        case 'y724_aid_yi':
          this.sim.adjustSettlementRelScore('cap_yi', 25);
          this.sim.adjustSettlementRelScore('town_quwo', -20);
          if (js) js.playerAidedYi = (js.playerAidedYi || 0) + 30;
          this.sim.pushEvent('【声援晋宗】我宗输粮驰援翼城，助晋孝侯稳住城防，遏止庄伯此番攻势！');
          break;
        case 'y724_side_quwo':
          this.sim.adjustSettlementRelScore('town_quwo', 25);
          this.sim.adjustSettlementRelScore('cap_yi', -20);
          if (js) js.playerAidedQuwo = (js.playerAidedQuwo || 0) + 25;
          this.sim.recordJinStrifeRestoration?.({ reason: '前724庄伯弑孝侯 · 晋人立鄂侯', lossFrac: 0.14 });
          this.actorsMgr?.launchQuwoRaidOnYi?.({ name: '庄伯伐翼精锐', campaignKey: 'HIST_724_ZHUANGBO_SLAYS_XIAOHU', storyQuota: 30, storySourceLabel: '曲沃庄伯宗族私兵', storyMission: '前724庄伯伐翼战役' });
          break;
        case 'y724_neutral':
          this.sim.recordJinStrifeRestoration?.({ reason: '前724庄伯弑孝侯 · 晋人立鄂侯', lossFrac: 0.12 });
          this.actorsMgr?.launchQuwoRaidOnYi?.({ name: '庄伯伐翼精锐', campaignKey: 'HIST_724_ZHUANGBO_SLAYS_XIAOHU', storyQuota: 30, storySourceLabel: '曲沃庄伯宗族私兵', storyMission: '前724庄伯伐翼战役' });
          break;
        case 'y718_aid_yi':
          this.sim.adjustSettlementRelScore('cap_yi', 25);
          this.sim.adjustSettlementRelScore('town_quwo', -20);
          this.sim.flags.zhouIntervened718 = 'yi';
          if (js) js.playerAidedYi = (js.playerAidedYi || 0) + 30;
          this.actorsMgr?.launchZhouGuoReliefForYi?.({ name: '王命虢公勤王军', campaignKey: 'HIST_718_QUWO_ATTACKS_YI', storyQuota: 30, storySourceLabel: '王命虢公勤王特遣', storyMission: '前718王命勤王援翼战役' });
          break;
        case 'y718_side_quwo':
          this.sim.adjustSettlementRelScore('town_quwo', 25);
          this.sim.adjustSettlementRelScore('cap_yi', -20);
          this.sim.flags.zhouIntervened718 = 'quwo';
          if (js) {
            js.playerAidedQuwo = (js.playerAidedQuwo || 0) + 30;
            js.zhouAuthority = Math.max(0, (js.zhouAuthority ?? 80) - 22);
          }
          this.actorsMgr?.launchQuwoRaidOnYi?.({ name: '曲沃伐翼联军', campaignKey: 'HIST_718_QUWO_ATTACKS_YI', storyQuota: 30, storySourceLabel: '曲沃伐翼宗族精锐', storyMission: '前718曲沃伐翼战役' });
          break;
        case 'y718_neutral':
          this.sim.flags.zhouIntervened718 = 'neutral';
          this.actorsMgr?.launchQuwoRaidOnYi?.({ name: '曲沃伐翼联军', campaignKey: 'HIST_718_QUWO_ATTACKS_YI', storyQuota: 30, storySourceLabel: '曲沃伐翼宗族精锐', storyMission: '前718曲沃伐翼战役' });
          this.actorsMgr?.launchZhouGuoReliefForYi?.({ name: '王命虢公勤王军', campaignKey: 'HIST_718_QUWO_ATTACKS_YI', storyQuota: 30, storySourceLabel: '王命虢公勤王特遣', storyMission: '前718王命勤王援翼战役' });
          break;
        case 'y705_aid_yi':
          this.sim.adjustSettlementRelScore('cap_yi', 30);
          this.sim.adjustSettlementRelScore('town_quwo', -25);
          if (js) js.playerAidedYi = (js.playerAidedYi || 0) + 35;
          this.sim.relieveYiTurmoil?.(1, '我宗会盟诸姬倾力援翼');
          break;
        case 'y705_side_quwo':
          this.sim.adjustSettlementRelScore('town_quwo', 30);
          this.sim.adjustSettlementRelScore('cap_yi', -25);
          if (js) {
            js.playerAidedQuwo = (js.playerAidedQuwo || 0) + 35;
            js.zhouAuthority = Math.max(0, (js.zhouAuthority ?? 50) - 25);
          }
          this.sim.recordJinStrifeRestoration?.({ reason: '前705武公诱杀小子侯 · 晋侯缗勉立', lossFrac: 0.16 });
          this.actorsMgr?.launchQuwoRaidOnYi?.({ name: '武公伐翼军', campaignKey: 'HIST_705_WUGONG_KILLS_XIAOZI', storyQuota: 35, storySourceLabel: '曲沃武公亲军', storyMission: '前705曲沃伐翼战役' });
          break;
        case 'y705_neutral':
          this.sim.recordJinStrifeRestoration?.({ reason: '前705武公诱杀小子侯 · 晋侯缗勉立', lossFrac: 0.14 });
          this.actorsMgr?.launchQuwoRaidOnYi?.({ name: '武公伐翼军', campaignKey: 'HIST_705_WUGONG_KILLS_XIAOZI', storyQuota: 35, storySourceLabel: '曲沃武公亲军', storyMission: '前705曲沃伐翼战役' });
          break;
        case 'y679_unify_accept':
        case 'y679_unify_defy': {
          const q = getS('town_quwo');
          const y = getS('cap_yi');
          const curYearBce = this.sim.getHistoricalYearBce ? this.sim.getHistoricalYearBce(this.sim.year) : (730 - ((this.sim.year || 1) - 1));
          const finale = this.sim.evaluateJinStrifeFinale();
          // 仅当结局判定时局势仍因玩家直接参战（或玩家直接控有翼曲/曲沃已灭）而改变，才进入改史分支
          if (finale.branch === 'yi_revived') {
            if (action === 'y679_unify_accept') this.sim.adjustSettlementRelScore('cap_yi', 30);
            this.sim.resolveJinRoyalInvestiture678({ yearBce: Math.min(curYearBce, 678) });
            break;
          }
          if (finale.branch === 'player_jin') {
            this.sim.resolveJinRoyalInvestiture678({ yearBce: curYearBce });
            break;
          }
          if (action === 'y679_unify_accept') {
            this.sim.adjustSettlementRelScore('town_quwo', 25);
            this.sim.adjustSettlementRelScore('cap_yi', 25);
          }
          // 阶段一（军事兼并 + 动态转属）：仅转属实际隶属/名义受翼城庇护的城村，绝不误划中立村
          if (q && !q.is_reserved_slot && q.owner === 'quwo') {
            if (!js.militaryAnnexed && y && !y.is_reserved_slot && y.owner === 'jin_yi') {
              const moved = this.sim.transferDefeatedPolitySubjects('jin_yi', 'quwo', 'town_quwo', { fromCapitalId: 'cap_yi' });
              js.militaryAnnexed = true;
              js.militaryAnnexYearBce = curYearBce;
              js.outcome = 'quwo_annexed_pending_mandate';
              this.sim.pushEvent(`【前 ${curYearBce} 年 · 曲沃克翼】曲沃武公军事兼并翼城并收编其实际属邑（共 ${moved.length} 处），待周室册命晋侯。`);
            }
            // 阶段二（周室册命，史载参考前 678 年）：若已至前 678 年或非分步推演则立即册命，否则于前 678 年独立触发册命
            if (!ev?.deferInvestitureTo678 && (curYearBce <= 678 || !ev?.chronicleScheduled)) {
              this.sim.resolveJinRoyalInvestiture678({ yearBce: Math.min(curYearBce, 678) });
            }
          }
          break;
        }
        case 'y661_jin_annex':
        case 'y661_shelter': {
          this._beginGengHuoWeiCampaign(jinWinnerOwner, action);
          break;
        }
        case 'y661_protect':
          this.sim.adjustSettlementRelScore('town_geng', 30);
          this.sim.adjustSettlementRelScore('town_huo', 30);
          this.sim.adjustSettlementRelScore('town_wei', 30);
          if (jinWinnerOwner) this.sim.adjustSettlementRelScore(jinWinnerOwner.suzId, -25);
          break;
        case 'y660_gaoluo_trade':
        case 'y660_gaoluo_guard': {
          const gaoluo = (this.sim.nomadCamps || []).find((c) => c.id === 'camp_exp_gaoluo');
          if (gaoluo) {
            if (action === 'y660_gaoluo_guard') gaoluo.initialHostile = true;
            gaoluo.suppressedUntilDay = Math.max(gaoluo.suppressedUntilDay || 0, (this.sim.totalDays || 1) + 90);
          }
          break;
        }
        case 'y658_borrowed':
        case 'y658_taxed':
        case 'y658_blocked':
        case 'y655_fall':
        case 'y655_refugees':
        case 'y655_defended': {
          const reason = this._beginYuban(action, { id: action.startsWith('y658') ? YUBAN_FIRST_ID : YUBAN_SECOND_ID }, true);
          this.sim.pushEvent('【虞坂借道】' + reason);
          break;
        }
        case 'y651_aid_princes':
        case 'y651_guard_ferries':
          this.sim.flags.jinSuccessionOutcome = action;
          break;
        case 'y704_aid_rui':
          if (getS('town_rui')?.owner === 'state_rui') this.sim.adjustSettlementRelScore('town_rui', 25);
          this.sim.flags.hexiFerryGuardUntilDay = Math.max(this.sim.flags.hexiFerryGuardUntilDay || 0, this.sim.totalDays + 360);
          if (getS('town_qin_border')?.owner === 'state_qin') {
            this.sim.addShortTermLevyModifier?.('town_qin_border', {
              id: 'qin_eastward_muster',
              label: '秦师东出河西动员',
              ownerRequired: 'state_qin',
              basis: '前704年芮伯万之乱，秦遣边军东出河西',
              triggerCondition: '河西纪年战事节点触发',
              clearCondition: '持续 360 日到期自动消退',
              delta: 0.20,
              durationDays: 360,
            });
          }
          break;
        case 'y704_trade_qin':
          if (getS('town_qin_border')?.owner === 'state_qin') {
            this.sim.adjustSettlementRelScore('town_qin_border', 15);
            this.sim.addShortTermLevyModifier?.('town_qin_border', {
              id: 'qin_eastward_muster',
              label: '秦师东出河西动员',
              ownerRequired: 'state_qin',
              basis: '前704年芮伯万之乱，秦遣边军东出河西',
              triggerCondition: '河西纪年战事节点触发',
              clearCondition: '持续 360 日到期自动消退',
              delta: 0.20,
              durationDays: 360,
            });
          }
          break;
        case 'y704_refugees':
        case 'y645_market':
          break;
        case 'y649_relieve': {
          const relief = this.sim.zhouRelief;
          if (!relief || relief.status !== 'summoned') break;
          if ((this.sim.lord?.military || 0) >= 5 || !relief.actorId) {
            this._finishZhouRelief(relief.actorId, true);
          } else {
            relief.status = 'marching';
            relief.deadline = this.sim.totalDays + 90;
            this.sim.pushEvent('【挥师勤王】九十日内截破「犬戎寇周劲旅」。若敌骑先抵洛邑，解围即告失败。');
          }
          break;
        }
        case 'y649_supply': {
          const relief = this.sim.zhouRelief;
          if (relief?.status !== 'summoned') break;
          relief.status = 'supplied';
          this.actorsMgr.clearRoyalRaid?.(relief.actorId);
          this.sim.changeZhouFavor(25);
          this.sim.applyPrestigeDelta(25, 'major');
          this.sim.pushEvent('【输粟助饷】王师获粮续守，天子以青铜彝器嘉奖，礼乐学得以传习。');
          break;
        }
        case 'y649_ignore':
          if (this.sim.zhouRelief?.status === 'summoned') this._finishZhouRelief(this.sim.zhouRelief.actorId, false);
          break;
        case 'y645_guard':
          this.sim.flags.hexiFerryGuardUntilDay = Math.max(this.sim.flags.hexiFerryGuardUntilDay || 0, this.sim.totalDays + 360);
          break;
        case 'y645_aid_qin':
        case 'y645_aid_jin': {
          const qin = getS('town_qin_border')?.owner === 'state_qin' ? 'town_qin_border' : null;
          const jin = jinWinnerOwner?.suzId;
          const friendly = action === 'y645_aid_qin' ? qin : jin;
          const enemy = action === 'y645_aid_qin' ? jin : qin;
          if (friendly) this.sim.adjustSettlementRelScore(friendly, 20);
          if (enemy) this.sim.grantCasusBelli(enemy, '援军韩原 · 大河争锋', 360, ev.id);
          this.sim.applyPrestigeDelta(25, 'major');
          break;
        }
        case 'y641_accept':
        case 'y641_refugees':
        case 'y641_defend':
          this._resolveHexiAnnexation(action === 'y641_defend', ev.id);
          break;
        default:
          break;
      }
      this.sim.pushEvent(`【纪年局势变迁】「${ev?.title || action}」落定，诸邑纪事已入竹简。`);
    }

    stepDay() {
      const relief = this.sim.zhouRelief;
      if (relief?.status === 'marching' && this.sim.totalDays > relief.deadline) this._finishZhouRelief(relief.actorId, false);
      this.stepChronologicalEvents();
      if (this.sim.spectatorMode) return null;
      if (this.pendingEvent || this.actorsMgr.pendingThreat || this.actorsMgr.pendingProtectorEvent || this.actorsMgr.pendingConquest) {
        return null;
      }
      const warInv = this.presentNextPlayerWarInvitation();
      if (warInv) return warInv;
      if ((this.actorsMgr.combats || []).some((combat) => !combat.historicalWarId)) {
        return null;
      }
      if (this.eventQueue.length > 0) {
        return this.popNextQueuedEvent();
      }

      const seasonKey = `${this.sim.year}_${this.sim.seasonIndex}`;
      const randomLocked = (
        (this.lastRandomEventDay >= 0 && (this.sim.totalDays - this.lastRandomEventDay) < 90)
        || this.lastRandomEventSeasonKey === seasonKey
      );

      // V6.3：自动探雾不再保底送 EVT_AGR_01 / EVT_TECH_05；每新开 55 格仅有 25% 概率进行轻量探索检定，且受 90 日随机事件硬锁约束
      if ((this.sim.exploreTilesAccum || 0) >= 55) {
        this.sim.exploreTilesAccum -= 55;
        if (!randomLocked && this.sim.random() < 0.25) {
          const extraExplore = this.events.filter(
            (e) => e.trigger?.scout_exploring && !ACTION_GATED_IDS.has(e.id) && this.matchesTrigger(e, false)
          );
          if (extraExplore.length > 0) {
            return this.presentEvent(extraExplore[Math.floor(this.sim.random() * extraExplore.length)]);
          }
        }
        this.sim.pushEvent('【斥候远探】斥候新辟大片荒野，沿途风平浪静，暂未发现奇珍遗迹。');
        return null;
      }

      if (this.sim.totalDays < this.nextRollDay) return null;
      this.nextRollDay = this.sim.totalDays + 75 + Math.floor(this.sim.random() * 46);

      let pool = this.events.filter((e) => this.matchesTrigger(e, false));
      if (randomLocked) {
        // 每季（90 日）至多 1 次普通随机事件；历史大危机独立结算
        pool = pool.filter((e) => e.category === 'crisis');
      }
      if (pool.length === 0) return null;

      const priorityPool = pool.filter((e) => (
        e.trigger?.recent_unjustified_war
        || e.trigger?.has_silent_annex
        || e.trigger?.recent_tech_steal
        || e.trigger?.heir_age
        || e.trigger?.regency_end
      ));
      const finalPool = priorityPool.length > 0 ? priorityPool : pool;
      const chosen = this._pickWeightedEvent(finalPool);
      return chosen ? this.presentEvent(chosen) : null;
    }

    checkChoiceReq(choice) {
      if (choice?.effects?.chronicleAction === 'y649_relieve'
        && this.sim.zhouRelief?.status === 'summoned' && !this.sim.zhouRelief.actorId
        && (this.sim.lord?.military || 0) < 5 && !this.sim.nomadCamps.some((c) => c.id === 'camp_rong_weinan' && c.cleared)) {
        return { ok: false, label: '军略 ≥5，或已清剿渭南犬戎大帐' };
      }
      if (!choice || !choice.req) return { ok: true, label: '' };
      const { stat, min } = choice.req;
      const cur = this.sim.lord?.[stat] ?? 5;
      const statNames = { dignity: '威仪', admin: '理政', military: '军略', diplomacy: '纵横' };
      const nm = statNames[stat] || stat;
      return {
        ok: cur >= min,
        label: `${nm}≥${min}（当前 ${cur}）`,
      };
    }

    _choiceResourceCosts(ev, choice) {
      const eff = this.getEffectiveChoiceEffects(ev, choice);
      const costs = [];
      const seenKey = new Set();
      const keyMap = {
        grain: { resKey: 'grain', label: '粮' },
        salt: { resKey: 'salt', label: '盐' },
        wealth: { resKey: 'wealth', label: '财' },
        wood: { resKey: 'wood', label: '木石' },
        metal: { resKey: 'copper', label: '铜铁' },
      };
      const vc = choice?.voluntary_cost && typeof choice.voluntary_cost === 'object' ? choice.voluntary_cost : null;
      if (vc) {
        for (const [k, info] of Object.entries(keyMap)) {
          const val = Number(vc[k]);
          if (Number.isFinite(val) && val > 0) {
            seenKey.add(k);
            costs.push({ effKey: k, resKey: info.resKey, label: info.label, amount: val });
          }
        }
      }
      for (const [k, info] of Object.entries(keyMap)) {
        if (seenKey.has(k)) continue;
        if (typeof eff[k] === 'number' && eff[k] < 0) {
          costs.push({ effKey: k, resKey: info.resKey, label: info.label, amount: Math.abs(eff[k]) });
        }
      }
      return { eff, costs, hasExplicitVoluntaryCost: Boolean(vc && seenKey.size > 0) };
    }

    isVoluntaryCostChoice(ev, choice) {
      const { eff, costs, hasExplicitVoluntaryCost } = this._choiceResourceCosts(ev, choice);
      if (costs.length === 0) return false;
      if (hasExplicitVoluntaryCost) return true;
      for (const cKey of POS_RESOURCE_KEYS) {
        if (typeof eff[cKey] === 'number' && eff[cKey] > 0) return true;
      }
      for (const rk of ['prestige', 'stability', 'relation_target', 'target_relation', 'jieyi_relation', 'ext_relation', 'kin_relation', 'di_relation', 'regent_loyalty', 'lord_health']) {
        if (typeof eff[rk] === 'number' && eff[rk] > 0) return true;
      }
      if (typeof eff.storage_loss_bonus === 'number' && eff.storage_loss_bonus !== 0) return true;
      for (const pk of [
        'tech_pts', 'casus_belli_target', 'hire_role', 'unlock_bitter_salt', 'upgrade_to_city',
        'bandit_washed', 'army_reinforce', 'army_morale_bonus', 'target_defense_debuff',
        'tech_steal_roll', 'flood_mitigation', 'drought_mitigation', 'locust_mitigation',
        'agri_bonus_season', 'trigger_victory', 'reveal_fog_radius', 'scout_vision_bonus',
        'households_cap_bonus', 'vassal_loyalty_bonus', 'serf_loyalty', 'serf_obedience',
        'ext_to_kin', 'serf_to_ext', 'ext_households', 'kin_households', 'serfs', 'heir_stat', 'extort_relief',
      ]) {
        if (eff[pk]) return true;
      }
      return false;
    }

    checkChoiceAffordable(ev, choice) {
      const { costs } = this._choiceResourceCosts(ev, choice);
      if (costs.length === 0 || !this.isVoluntaryCostChoice(ev, choice)) {
        return { ok: true, missing: [], msg: '' };
      }
      const missing = [];
      for (const c of costs) {
        const cur = this.sim.resources[c.resKey] ?? 0;
        if (cur < c.amount) {
          missing.push(`${c.label}需${c.amount}(余${Math.floor(cur)})`);
        }
      }
      if (missing.length > 0) {
        return { ok: false, missing, msg: `公仓资粮不足：${missing.join('、')}` };
      }
      return { ok: true, missing: [], msg: '' };
    }

    hasAnyValidChoice(ev) {
      if (!ev || !Array.isArray(ev.choices)) return false;
      return ev.choices.some((ch) => this.checkChoiceReq(ch).ok && this.checkChoiceAffordable(ev, ch).ok);
    }

    formatEffectsPreview(effects = {}, ev = null) {
      const eff = ev ? this.getEffectiveChoiceEffects(ev, { effects }) : (effects || {});
      const tags = [];
      const add = (k, v) => tags.push(`${k}${typeof v === 'number' && v > 0 ? `+${v}` : v}`);
      if (eff.casus_belli_target) tags.push(`⚖获宣战理由(${eff.casus_belli_target}日)`);
      if (eff.grain) add('粮', eff.grain);
      if (eff.salt) add('盐', eff.salt);
      if (eff.wealth) add('财', eff.wealth);
      if (eff.wood) add('木石', eff.wood);
      if (eff.metal) add('铜铁', eff.metal);
      if (typeof eff.stability === 'number' && eff.stability !== 0) {
        const curS = Math.max(0, Math.min(100, Math.round(this.sim.stability ?? 60)));
        const netS = Math.max(0, Math.min(100, curS + eff.stability)) - curS;
        add('稳', netS);
      }
      if (typeof eff.prestige === 'number' && eff.prestige !== 0) {
        const netP = this.sim.previewPrestigeDelta(eff.prestige, Math.abs(eff.prestige) >= 40 ? 'major' : 'mid');
        add('威望', netP);
      }
      if (eff.tech_pts) add('科技点', eff.tech_pts);
      if (eff.tech_steal_roll) tags.push(`🎲偷师掷骰(${Math.round(eff.tech_steal_roll.success_prob * 100)}%)`);
      if (eff.unlock_bitter_salt) tags.push('🔓解锁煎苦盐');
      if (eff.vassal_tribute_debuff) tags.push(`属邑岁贡-${Math.round(eff.vassal_tribute_debuff * 100)}%`);
      if (eff.relation_target || eff.target_relation) add('目标好感', eff.relation_target || eff.target_relation);
      if (eff.jieyi_relation) add('解邑好感', eff.jieyi_relation);
      if (eff.kin_households) add('宗亲户', eff.kin_households);
      if (eff.ext_households) add('外姓户', eff.ext_households);
      if (eff.serfs) add('隶农', eff.serfs);
      if (eff.reveal_fog_radius) tags.push(`🗺破雾+${eff.reveal_fog_radius}格`);
      if (eff.scout_vision_bonus) tags.push(`👁斥候视野+${eff.scout_vision_bonus}`);
      if (eff.hire_role) tags.push(`招揽${eff.hire_role === 'artisan' ? '工师(+35%研速)' : '家宰'}`);
      if (eff.bandit_washed) tags.push('🕊安民洗白');
      if (eff.upgrade_to_city) tags.push('🏯筑城立邑');
      if (eff.trigger_victory) tags.push('🏆终局定鼎');
      return tags.slice(0, 6);
    }

    resolveChoice(idx) {
      const pEv = this.pendingEvent;
      if (!pEv) return { ok: false };
      const ev = pEv.event;
      const targetS = pEv.targetSettlement || (pEv.targetId ? this.sim.settlementById.get(pEv.targetId) : null);

      if (pEv.isWarInvitation || ev?.isWarInvitation) {
        const inviteId = pEv.inviteId || ev.inviteId;
        const choice = typeof idx === 'number' ? ev.choices?.[idx] : null;
        const action = idx === 'defer' ? 'defer' : (choice?.warInviteAction || (idx === 0 ? 'accept' : idx === 1 ? 'refuse' : 'defer'));
        let res = { ok: true };
        if (action === 'accept') {
          res = this.sim.respondPlayerWarInvitation?.(inviteId, true) || { ok: false };
          this.audio?.play('policy');
        } else if (action === 'refuse') {
          res = this.sim.respondPlayerWarInvitation?.(inviteId, false) || { ok: false };
          this.audio?.play('click');
        } else {
          res = this.sim.deferPlayerWarInvitation?.(inviteId) || { ok: true };
          this.audio?.play('click');
        }
        this.pendingEvent = null;
        this.popNextQueuedEvent();
        return res;
      }

      if (idx === -1 || idx === 'fallback') {
        if (this.hasAnyValidChoice(ev)) {
          return { ok: false, msg: '尚有可行之策，请自上方择一定夺。' };
        }
        const isCrisisLoss = this.isChallengeEvent(ev) || ev.category === 'crisis';
        let stabNet = 0;
        if (isCrisisLoss) {
          const sb = Math.max(0, Math.min(100, Math.round(this.sim.stability ?? 60)));
          this.sim.stability = Math.max(0, sb - 2);
          stabNet = this.sim.stability - sb;
        }
        this.sim.pushEvent(`【${ev.title}】因公仓资用匮乏、无可堪行之举而暂罢${stabNet < 0 ? `（民心微震，稳定 ${stabNet}）` : '（无额外奖惩）'}。`);
        if (ev.chronicleScheduled) {
          this.chronicleState[ev.id] = {
            ...(this.chronicleState[ev.id] || {}),
            status: 'resolved',
            choiceKey: 'fallback',
            resolvedYear: this.sim.year,
            firedCount: 1,
          };
        }
        this.historyLog.unshift({ day: this.sim.totalDays, id: ev.id, title: ev.title, choice: '资乏暂罢' });
        if (this.historyLog.length > 25) this.historyLog.length = 25;
        this.pendingEvent = null;
        this.audio?.play('policy');
        this.popNextQueuedEvent();
        return { ok: true, fallback: true, stabNet };
      }

      const choice = ev.choices?.[idx];
      if (!choice) return { ok: false };
      const reqChk = this.checkChoiceReq(choice);
      if (!reqChk.ok) return { ok: false, msg: `不满足条件：${reqChk.label}` };
      const affChk = this.checkChoiceAffordable(ev, choice);
      if (!affChk.ok) return { ok: false, msg: affChk.msg };

      const eff = this.getEffectiveChoiceEffects(ev, choice);
      let chainedStealFailTargetId = null;

      for (const [k, v] of Object.entries(eff)) {
        switch (k) {
          case 'grain':
            this.sim.resources.grain = Math.max(0, Math.round(this.sim.resources.grain + v));
            break;
          case 'salt':
            this.sim.resources.salt = Math.max(0, Number((this.sim.resources.salt + v).toFixed(1)));
            break;
          case 'wealth':
            this.sim.resources.wealth = Math.max(0, Math.round(this.sim.resources.wealth + v));
            break;
          case 'wood':
            this.sim.resources.wood = Math.max(0, Math.round(this.sim.resources.wood + v));
            break;
          case 'metal':
            this.sim.resources.copper = Math.max(0, Math.round(this.sim.resources.copper + v));
            break;
          case 'stability':
            this.sim.stability = Math.max(0, Math.min(100, Math.round((this.sim.stability ?? 60) + v)));
            break;
          case 'prestige':
            this.sim.applyPrestigeDelta(v, Math.abs(v) >= 40 ? 'major' : 'mid');
            break;
          case 'casus_belli_target':
            if (targetS) {
              this.sim.grantCasusBelli(targetS.id, ev.title, Number(v) || 360, ev.id);
            }
            break;
          case 'relation_target':
          case 'target_relation':
            if (targetS) {
              this.sim.adjustSettlementRelScore(targetS.id, v);
            }
            break;
          case 'jieyi_relation':
            this.sim.adjustSettlementRelScore('cap_jieyi', v);
            break;
          case 'jieyi_suspicion':
            this.sim.flags.jieyiSuspicion = (this.sim.flags.jieyiSuspicion ?? 0) + v;
            break;
          case 'di_relation':
            this.sim.flags.diRelation = (this.sim.flags.diRelation ?? -40) + v;
            break;
          case 'ext_relation':
            this.sim.flags.extRelation = (this.sim.flags.extRelation ?? 0) + v;
            break;
          case 'kin_relation':
            this.sim.flags.kinRelation = (this.sim.flags.kinRelation ?? 10) + v;
            break;
          case 'kin_households':
            this.sim.households.core = Math.max(1, (this.sim.households.core ?? 1) + v);
            break;
          case 'ext_households':
            this.sim.households.external = Math.max(0, (this.sim.households.external ?? 0) + v);
            break;
          case 'serfs':
            this.sim.households.serf = Math.max(0, (this.sim.households.serf ?? 0) + v);
            break;
          case 'ext_to_kin': {
            const mv = Math.min(this.sim.households.external ?? 0, v);
            this.sim.households.external = Math.max(0, (this.sim.households.external ?? 0) - mv);
            this.sim.households.inlaw = (this.sim.households.inlaw ?? 0) + mv;
            this.sim.flags.kinExtMarriages = (this.sim.flags.kinExtMarriages ?? 0) + mv;
            break;
          }
          case 'serf_to_ext': {
            const mv = Math.min(this.sim.households.serf ?? 0, v);
            this.sim.households.serf = Math.max(0, (this.sim.households.serf ?? 0) - mv);
            this.sim.households.external = (this.sim.households.external ?? 0) + mv;
            break;
          }
          case 'tech_pts': {
            const targetId = this.sim.tech.activeTechId && !this.sim.hasTech(this.sim.tech.activeTechId) && this.sim.canResearchTech(this.sim.tech.activeTechId)
              ? this.sim.tech.activeTechId
              : null;
            if (targetId) this.sim.addTechProgress(targetId, v, ev.title);
            else this.sim._advanceFirstAvailableTech(v, ev.title);
            break;
          }
          case 'tech_steal_roll': {
            const prob = Math.min(0.95, (v.success_prob ?? 0.72) + ((this.sim.lord.diplomacy ?? 5) - 5) * 0.02);
            if (this.sim.random() <= prob) {
              const stealList = targetS ? this.sim.getStealableTechs(targetS.id) : [];
              const tId = stealList.length > 0 ? stealList[0].key_id : this.sim.tech.activeTechId;
              if (tId && !this.sim.hasTech(tId)) {
                this.sim.addTechProgress(tId, v.tech_pts ?? 170, '重金盗图');
              } else {
                this.sim._advanceFirstAvailableTech(v.tech_pts ?? 170, '重金盗图');
              }
              this.sim.pushEvent(`【偷师掷骰成功】巧匠成功抄绘秘图归来，科技猛进 +${v.tech_pts ?? 170}！`);
            } else {
              if (v.fail_prestige) this.sim.applyPrestigeDelta(v.fail_prestige, 'mid');
              if (v.fail_rel && targetS) this.sim.adjustSettlementRelScore(targetS.id, v.fail_rel);
              this.sim.flags.recentTechStealDay = this.sim.totalDays;
              this.sim.flags.recentTechStealTargetId = targetS ? targetS.id : 'cap_jieyi';
              chainedStealFailTargetId = this.sim.flags.recentTechStealTargetId;
              this.sim.pushEvent('【偷师掷骰败露！】巧匠在作坊被城卫拿获！');
            }
            break;
          }
          case 'unlock_bitter_salt':
            if (v) this.sim.bitterSaltUnlocked = true;
            break;
          case 'reveal_fog_radius': {
            const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
            if (ps) this.sim.revealAroundProvs([ps.anchor_id], Number(v) || 10, false);
            break;
          }
          case 'scout_vision_bonus':
            this.sim.flags.scoutVisionBonus = (this.sim.flags.scoutVisionBonus ?? 0) + v;
            this.sim.refreshVisibility(this.actorsMgr.actors);
            break;
          case 'hire_role':
            if (v === 'artisan') this.sim.tech.hasArtisan = true;
            else if (v === 'steward') this.sim.flags.stewardHired = true;
            this.sim.lord.admin = Math.min(10, (this.sim.lord.admin ?? 5) + 1);
            break;
          case 'agri_bonus_season':
            this.sim.flags.agriBonusSeason = (this.sim.flags.agriBonusSeason ?? 0) + v;
            break;
          case 'flood_mitigation':
            this.sim.flags.floodMitigationBonus = Math.min(0.8, (this.sim.flags.floodMitigationBonus ?? 0) + v);
            break;
          case 'drought_mitigation':
            this.sim.flags.droughtMitigationBonus = Math.min(0.8, (this.sim.flags.droughtMitigationBonus ?? 0) + v);
            break;
          case 'locust_mitigation':
            this.sim.flags.locustMitigationBonus = Math.min(0.8, (this.sim.flags.locustMitigationBonus ?? 0) + v);
            break;
          case 'storage_loss_bonus':
            this.sim.flags.storageLossBonus = (this.sim.flags.storageLossBonus ?? 0) + v;
            break;
          case 'army_morale_bonus':
            this.sim.flags.armyMoraleBonus = (this.sim.flags.armyMoraleBonus ?? 0) + v;
            for (const a of this.actorsMgr.actors) {
              if (a.faction === 'player' && a.role === 'player_army') {
                a.morale = Math.max(0, Math.min(a.maxMorale, (a.morale ?? 50) + v));
              }
            }
            break;
          case 'army_reinforce': {
            const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
            if (ps) this.actorsMgr.mobilizeMilitia(ps.anchor_id, v, false);
            break;
          }
          case 'enemy_supply_hit':
            for (const a of this.actorsMgr.actors) {
              if (a.role === 'hostile') a.morale = Math.max(10, (a.morale ?? 50) - 22);
            }
            break;
          case 'target_defense_debuff':
            if (targetS) {
              this.sim.flags.targetDefenseDebuff[targetS.id] = Math.min(0.45, (this.sim.flags.targetDefenseDebuff[targetS.id] ?? 0) + v);
            }
            break;
          case 'bandit_washed':
            if (v) this.sim.banditWashed = true;
            break;
          case 'add_extort_village':
            if (targetS) targetS.extortLevel = v;
            break;
          case 'extort_relief':
            this.sim.flags.extortRelief = Boolean(v);
            break;
          case 'households_cap_bonus':
            this.sim.flags.householdsCapBonus = (this.sim.flags.householdsCapBonus ?? 0) + v;
            break;
          case 'vassal_loyalty_bonus':
            this.sim.flags.vassalLoyaltyBonus = (this.sim.flags.vassalLoyaltyBonus ?? 0) + v;
            for (const s of this.sim.settlements) {
              if (s.owner === 'player' && s.id !== this.sim.playerSettlementId) {
                s.vassalLoyalty = Math.max(0, Math.min(100, (s.vassalLoyalty ?? 70) + v));
              }
            }
            break;
          case 'vassal_tribute_debuff':
            this.sim.flags.vassalTributeDebuff = Math.min(0.6, Math.max(0, (this.sim.flags.vassalTributeDebuff ?? 0) + (Number(v) || 0)));
            break;
          case 'serf_loyalty':
          case 'serf_obedience':
            this.sim.flags.serfObedience = Math.max(0, Math.min(100, (this.sim.flags.serfObedience ?? 60) + v));
            break;
          case 'heir_stat':
            if (v && typeof v === 'object') {
              for (const [sk, sv] of Object.entries(v)) {
                this.sim.heir.stats[sk] = Math.max(0, (this.sim.heir.stats[sk] ?? 3) + sv);
                this.sim.lord[sk] = Math.max(0, Math.min(10, (this.sim.lord[sk] ?? 5) + Math.ceil(sv / 2)));
              }
            }
            break;
          case 'lord_health':
            this.sim.lord.health = Math.max(0, Math.min(100, (this.sim.lord.health ?? 100) + v));
            break;
          case 'adopt_heir':
            this.sim.heir.name = v === 'brother' ? '姬叔立' : '姬宗英';
            this.sim.heir.age = Math.max(this.sim.heir.age ?? 0, 12);
            break;
          case 'depose_heir':
            if (v) {
              this.sim.heir.name = '姬少贤';
              this.sim.heir.hasSecondSon = false;
            }
            break;
          case 'set_regent':
            this.sim.regency.active = true;
            this.sim.regency.type = v;
            this.sim.regency.loyalty = v === 'loyal_brother' ? 80 : 60;
            this.sim.regency.ambition = v === 'capable_uncle' ? 50 : 25;
            break;
          case 'regent_ambition':
            this.sim.regency.ambition = Math.max(0, Math.min(100, (this.sim.regency.ambition ?? 25) + v));
            break;
          case 'regent_loyalty':
            this.sim.regency.loyalty = Math.max(0, Math.min(100, (this.sim.regency.loyalty ?? 70) + v));
            break;
          case 'end_regency':
            if (v) {
              this.sim.regency.active = false;
              this.sim.lord.name = this.sim.heir.name;
              this.sim.lord.age = Math.max(16, this.sim.heir.age ?? 16);
              this.sim.generation = Math.min(3, (this.sim.generation ?? 1) + 1);
            }
            break;
          case 'brother_ambition':
          case 'coup_check':
            this.sim.regency.ambition = Math.max(0, Math.min(100, (this.sim.regency.ambition ?? 25) + (typeof v === 'number' ? v : 20)));
            break;
          case 'spawn_crisis':
            this.actorsMgr.spawnCrisisRaider(v);
            if (v === 'great_famine' || v === 'quwo_deserters') {
              this.actorsMgr.spawnRefugeeBand();
            }
            break;
          case 'upgrade_to_city': {
            const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
            if (ps) {
              ps.tier = 4;
              ps.hierarchy = 'city';
              ps.sprite_type = 't3_town';
              this.sim.flags.isCityState = true;
              this.sim.dirtyTerritory = true;
            }
            break;
          }
          case 'trigger_victory':
            this.sim.flags.victoryType = v;
            this.sim.pushEvent(`【春秋终局 · ${v === 'royal_charter' ? '奉诏建邑' : '河东霸主'}】${this.sim.lord.name}立社筑城，名列诸侯世谱！`);
            break;
          case 'chronicleAction':
            this._applyChronicleAction(v, ev);
            break;
          default:
            break;
        }
      }

      // 人力六槽硬守恒 + 主邑户籍同步 + 隶农最低守备抽补
      this.sim.reconcileHouseholdsAndLabor();
      if (ev.id === 'EVT_AGR_01') {
        this.sim.recordSaltEventChoice?.(ev.id, choice);
      }

      if (ev.chronicleScheduled) {
        this.chronicleState[ev.id] = {
          ...(this.chronicleState[ev.id] || {}),
          status: 'resolved',
          choiceKey: eff.chronicleAction || `choice_${idx}`,
          resolvedYear: this.sim.year,
          firedCount: 1,
        };
      }
      this.sim.pushEvent(`【${ev.title}】择定「${choice.label}」${targetS ? `（涉【${targetS.name}】）` : ''}。`);
      this.historyLog.unshift({ day: this.sim.totalDays, id: ev.id, title: ev.title, choice: choice.label });
      if (this.historyLog.length > 25) this.historyLog.length = 25;

      this.pendingEvent = null;
      this.audio?.play('policy');

      if (chainedStealFailTargetId && ev.id !== 'EVT_TECH_03') {
        this.triggerEventById('EVT_TECH_03', chainedStealFailTargetId);
      } else {
        this.popNextQueuedEvent();
      }
      return { ok: true, chained: Boolean(chainedStealFailTargetId) };
    }

    exportState() {
      return {
        firedOnce: Array.from(this.firedOnce),
        chronicleState: JSON.parse(JSON.stringify(this.chronicleState || {})),
        lastFiredDay: { ...this.lastFiredDay },
        nextRollDay: this.nextRollDay,
        lastRandomEventDay: this.lastRandomEventDay,
        lastRandomEventSeasonKey: this.lastRandomEventSeasonKey,
        historyLog: [...this.historyLog],
        pendingEvent: this.pendingEvent
          ? {
              eventId: this.pendingEvent.event?.id || null,
              targetId: this.pendingEvent.targetId || this.pendingEvent.targetSettlement?.id || null,
              isWarInvitation: Boolean(this.pendingEvent.isWarInvitation),
              inviteId: this.pendingEvent.inviteId || null,
            }
          : null,
        eventQueue: this.eventQueue.map((q) => ({
          eventId: q.eventId,
          targetId: q.targetId || null,
          day: q.day || this.sim.totalDays,
          opts: q.opts ? { ...q.opts } : {},
        })),
      };
    }

    importState(saved) {
      if (!saved || typeof saved !== 'object' || !Array.isArray(saved.firedOnce)) return false;
      for (const fid of saved.firedOnce) {
        if (typeof fid !== 'string' || !fid) return false;
      }
      if (saved.lastFiredDay !== undefined && (!saved.lastFiredDay || typeof saved.lastFiredDay !== 'object' || Array.isArray(saved.lastFiredDay))) {
        return false;
      }
      if (saved.historyLog !== undefined && !Array.isArray(saved.historyLog)) {
        return false;
      }
      if (saved.eventQueue !== undefined) {
        if (!Array.isArray(saved.eventQueue)) return false;
        for (const q of saved.eventQueue) {
          if (!q || typeof q !== 'object' || typeof q.eventId !== 'string' || !q.eventId) return false;
        }
      }
      if (saved.pendingEvent !== undefined && saved.pendingEvent !== null) {
        if (typeof saved.pendingEvent !== 'object' || typeof saved.pendingEvent.eventId !== 'string' || !saved.pendingEvent.eventId) {
          return false;
        }
      }

      this.firedOnce = new Set(saved.firedOnce);
      this.chronicleState = (saved.chronicleState && typeof saved.chronicleState === 'object' && !Array.isArray(saved.chronicleState))
        ? JSON.parse(JSON.stringify(saved.chronicleState))
        : {};
      if (!saved.chronicleState && this.sim) {
        if (this.firedOnce.has('EVT_CRI_07') || this.sim.year > 15) {
          this.chronicleState.HIST_718_QUWO_ATTACKS_YI = { status: 'recorded', choiceKey: 'legacy_compat', resolvedYear: this.sim.year, firedCount: 1 };
        }
        if (this.firedOnce.has('EVT_CRI_10') && this.sim.year > 78) {
          this.chronicleState.HIST_658_BORROW_PATH_1 = { status: 'recorded', choiceKey: 'legacy_compat', resolvedYear: this.sim.year, firedCount: 1 };
          this.chronicleState.HIST_655_BORROW_PATH_2 = { status: 'recorded', choiceKey: 'legacy_compat', resolvedYear: this.sim.year, firedCount: 1 };
        }
      }
      this.lastFiredDay = { ...(saved.lastFiredDay || {}) };
      this.nextRollDay = typeof saved.nextRollDay === 'number' && Number.isFinite(saved.nextRollDay) ? saved.nextRollDay : 90;
      this.lastRandomEventDay = typeof saved.lastRandomEventDay === 'number' ? saved.lastRandomEventDay : -999;
      this.lastRandomEventSeasonKey = saved.lastRandomEventSeasonKey || '';
      this.historyLog = [...(saved.historyLog || [])];
      this.pendingEvent = null;
      this.eventQueue = [];
      if (saved.pendingEvent && saved.pendingEvent.isWarInvitation && saved.pendingEvent.inviteId) {
        const inv = (this.sim?.playerWarInvitations || []).find((x) => x && x.id === saved.pendingEvent.inviteId);
        const nowDay = this.sim?.totalDays || 1;
        if (inv && inv.status === 'pending' && !inv.deferred && nowDay <= (inv.deadlineDay || 0)) {
          const ev = this.buildWarInvitationEvent(inv);
          const tid = saved.pendingEvent.targetId || inv.inviterSeatId || null;
          const target = tid ? (this.sim.settlementById.get(tid) || null) : null;
          this.pendingEvent = {
            event: ev,
            targetSettlement: target,
            targetId: target ? target.id : tid,
            isWarInvitation: true,
            inviteId: inv.id,
          };
          this.sim.speed = 0;
        }
      } else if (saved.pendingEvent && saved.pendingEvent.eventId) {
        const ev = this._findEventById(saved.pendingEvent.eventId);
        if (ev) {
          const tid = saved.pendingEvent.targetId || null;
          const target = tid ? (this.sim.settlementById.get(tid) || null) : null;
          this.pendingEvent = {
            event: ev,
            targetSettlement: target,
            targetId: target ? target.id : null,
          };
          this.sim.speed = 0;
        }
      }
      if (Array.isArray(saved.eventQueue)) {
        for (const q of saved.eventQueue) {
          if (!q || !q.eventId) continue;
          const qEv = this._findEventById(q.eventId);
          if (!qEv) continue;
          const qTid = q.targetId && this.sim.settlementById.get(q.targetId) ? q.targetId : null;
          this.eventQueue.push({
            eventId: qEv.id,
            targetId: qTid,
            day: typeof q.day === 'number' ? q.day : this.sim.totalDays,
            opts: q.opts ? { ...q.opts } : {},
          });
        }
      }
      return true;
    }
  }

  return { EventEngine, CATEGORY_NAMES };
})();
