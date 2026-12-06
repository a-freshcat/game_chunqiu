/**
 * actors_combat.js — 大地图实体 A* 寻路、官道斥候巡逻、猎户双路汇报、攻村庇护与限时山地设伏
 */
window.HedongActors = (() => {
  const REFUGEE_SPEED_MULT = 1.25;
  const LEGACY_REFUGEE_RATION_DAYS = 7;
  const ROAMING_BANDIT_MORALE = 40;
  const BANDIT_LOCAL_RANGE = 12;
  const BANDIT_TRAVEL_RANGE = 24;
  const BANDIT_SEARCH_INTERVAL = 5;
  const BANDIT_DISBAND_DAYS = 30;
  const MILITIA_DEFENSE_BASELINE = 6;
  const FORMATION_EPS = 1e-9;
  const FLOOD_PATH_RETRY_DAYS = 5;
  const REGULAR_UNIT_KEYS = new Set(['unit_inf_bronze', 'unit_guard_iron', 'unit_chariot_town', 'unit_chariot_major']);
  const CAPITAL_EMERGENCY_CONFIG = {
    formalThreatMinMen: 25,
    batchRatios: [0.40, 0.35, 0.25],
    batchIntervalDaysNormal: 2,
    batchIntervalDaysSiege: 7,
    minGrainFloorMult: 0.45,
    sortieStayMult: 1.5,
    sortiePowerMult: 1.25,
    liftSiegeClearDays: 5,
    liftSiegeSafeRadius: 4,
    demobBatchCount: 2,
    demobIntervalDays: 3,
  };

  class ActorsManager {
    constructor(sim, audio = null) {
      this.sim = sim;
      this.audio = audio;
      this.actors = [];
      this.selectedActorId = null;
      this.combats = [];
      this._combatSeq = 0;
      this.focusedCombatId = null;
      this.combatDrawerOpen = false;
      this.newCombatStartedToday = false;
      this.combatFloatTexts = [];
      this.corpsLeaders = {}; // corpsId -> leaderId | null
      this.selectedCorpsId = null;
      this.activeCorpsId = 'corps_levy_1';
      this.commanders = [
        { id: 'cmd_1', slot: 1, name: '第一军团', title: '主力编组', icon: '⚔', unlocked: true, bonusAtk: 0.05 },
        { id: 'cmd_2', slot: 2, name: '第二军团', title: '偏师编组', icon: '🛡', unlocked: false, officerName: null, bonusSpeed: 0.08 },
      ];
      this.activeCommanderId = 'cmd_1';
      this.selectedCommanderId = null;
      this.pendingThreat = null; // 敌军逼近玩家聚落 <= 3 格触发的中心告警事件
      this.pendingProtectorEvent = null; // 庇护者探查事件
      this.banditPurgeUntil = {};
      this.campaign = null;
      this.autonomousCampaign = null;
      this._campaignSeq = 0;
      this._nomadRaidSeq = 0;
      this._purgeSeq = 0;
      this.townPatrolRecovery = {};
      this.capitalEmergencyConfig = { ...CAPITAL_EMERGENCY_CONFIG, batchRatios: [...CAPITAL_EMERGENCY_CONFIG.batchRatios] };
      this.capitalEmergencies = {};
      this.pendingConquest = null; // 攻克村落后战后处置弹窗
      this.pendingMajorVictory = null; // 攻克国都【解邑城】霸业/自由沙盘里程碑弹窗
      this.autoCaravanRestUntil = []; // 自动商队返乡 4 日休整队列
      this.autoTradeStats = { completedTrips: 0, totalGainByKey: {} };
      this.autoTradeStatus = { state: 'stopped', text: '行商未启用（0户）', activeCount: 0, targetCount: 0, restingCount: 0, standbyReason: '' };
      this.perf = { pathfindMs: 0, astarCalls: 0, astarFastFail: 0, astarCapHits: 0 };
      this._patrolZoneCache = new Map();
      this._patrolRouteCache = new Map();
      this._floodSafeMemo = null;
      this._evacMapRef = null;
      this._evacMaxId = -1;
      this._evacProvArr = null;
      this._evacQueue = null;
      this._evacDepth = null;
      this._evacStamp = null;
      this._evacStampId = 0;
      this._astarMapRef = null;
      this._astarMaxId = -1;
      this._astarProvArr = null;
      this._astarGStamp = null;
      this._astarClosedStamp = null;
      this._astarSeqStamp = null;
      this._astarG = null;
      this._astarF = null;
      this._astarCame = null;
      this._astarSeq = null;
      this._astarStampId = 0;
      this._astarHeapNode = new Int32Array(4096);
      this._astarHeapF = new Float64Array(4096);
      this._astarHeapSeq = new Int32Array(4096);
      this._reconcilingCap = false;
      this.sim._onCapOrPopChanged = () => {
        if (!this._reconcilingCap) this.reconcileOvercapArmies();
      };
      this.sim._onPatrolLaborChanged = () => {
        if (!this._syncingPatrol) this.syncPatrolGuardFromLabor();
      };
      this.sim._getArcherUpkeep = () => {
        const count = this.actors.reduce((sum, a) => {
          if (a.faction !== 'player' || a.role !== 'player_army') return sum;
          const unit = a.deployedInCombatId && this.combats.find((combat) => combat.id === a.deployedInCombatId)
            ?.playerUnits.find((entry) => entry.id === a.id);
          return sum + (unit?.liveArchers ?? (a.unitKey === 'unit_archer' ? a.hp : a.archerCount) ?? 0);
        }, 0);
        const rate = this.sim.keyIndex.unit_archer?.['日耗粮(每10人)'] ?? 4.5;
        return Math.round(count * rate / 10);
      };
      this.sim._isPatrolInCombat = () => {
        const g = this.getPatrolGuard();
        return Boolean(g && (this.isActorInCombat(g.id) || g.deployedInCombatId));
      };
      this.sim._onSettlementSubjectReleased = (sid) => this._releaseCampaignOrigin(sid);
      this.sim._onSettlementRebelled = (sid) => this.handleSettlementRebellion(sid);
      this.sim._onGrainShortageForLevies = (info) => this.handleLevyGrainShortage(info);
      this.sim._actorsMgr = this;
      this._initWorldActors();
    }

    get combat() {
      if (!this.combats || this.combats.length === 0) return null;
      return this.combats.find((c) => c.id === this.focusedCombatId) || this.combats[0] || null;
    }

    set combat(val) {
      if (!val) {
        for (const c of this.combats || []) {
          for (const pu of c.playerUnits || []) {
            const act = this.actors.find((a) => a.id === pu.id);
            if (act) act.deployedInCombatId = null;
          }
        }
        this.combats = [];
        this.focusedCombatId = null;
        this.combatDrawerOpen = false;
        return;
      }
      if (!val.id) val.id = `cb_${++this._combatSeq}`;
      this.combats = [val];
      this.focusedCombatId = val.id;
    }

    getCombatById(combatId) {
      if (!combatId) return this.combat;
      return (this.combats || []).find((c) => c.id === combatId) || null;
    }

    getCombatAtProv(provId) {
      if (!provId) return null;
      return (this.combats || []).find((c) => c.prov && c.prov.id === provId) || null;
    }

    getPlayerCombatVisionProvince() {
      const focused = this.getCombatById(this.focusedCombatId);
      if (focused && !focused.historicalWarId) return focused.prov?.id || null;
      return this.combats.find((combat) => !combat.historicalWarId)?.prov?.id || null;
    }

    isActorInCombat(actorId) {
      if (!actorId || !this.combats || this.combats.length === 0) return false;
      for (const c of this.combats) {
        if (c.player?.id === actorId || c.enemy?.id === actorId) return true;
        if ((c.playerUnits || []).some((u) => u.id === actorId)) return true;
        if ((c.enemyUnits || []).some((u) => u.id === actorId)) return true;
      }
      return false;
    }

    _resolveCorpsIdFromCmdOrId(id) {
      if (id === 'cmd_1') return 'corps_levy_1';
      if (id === 'cmd_2') return 'corps_levy_2';
      return id || 'corps_levy_1';
    }

    _getDefaultCorpsIdForActor(a) {
      if (!a) return 'corps_levy_1';
      if (a.isPatrolGuard) {
        if (a.patrolMode === 'campaign' && a.attachedArmyId && a.attachedArmyId !== 'corps_patrol') {
          return a.attachedArmyId;
        }
        return 'corps_patrol';
      }
      if (a.corpsId) return a.corpsId;
      if (a.commanderId === 'cmd_2') return 'corps_levy_2';
      const orig = String(a.originSettlementId || a.sourceSettlementId || 'player_main').replace(/(_split)+$/, '');
      if (orig !== 'player_main' && orig !== 'player' && orig !== 'player_split' && orig !== this.sim.playerSettlementId) {
        return `corps_vassal_${orig}`;
      }
      return 'corps_levy_1';
    }

    _findDefaultLevyCorpsId() {
      const levyUnits = this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && !a.isPatrolGuard && !a.campaignId
        && (a.hp ?? 0) > 0
      ));
      if (levyUnits.length === 0) return null;
      const cids = levyUnits.map((u) => this._getDefaultCorpsIdForActor(u));
      if (cids.includes('corps_levy_1')) return 'corps_levy_1';
      const levyCid = cids.find((cid) => cid.startsWith('corps_levy_'));
      return levyCid || cids[0];
    }

    getPlayerSeatDefenseRoster(s) {
      if (!s || s.is_reserved_slot || s.owner !== 'player') {
        return { watchHp: 0, patrolHp: 0, garrisonHp: 0, totalHp: 0, patrolActors: [], garrisonActors: [], allActorIds: [] };
      }
      const isTown = (s.tier || 1) >= 4 || s.hierarchy === 'capital' || s.hierarchy === 'city' || s.hierarchy === 'town';
      const debuff = typeof this.sim.getEffectiveDefenseDebuff === 'function'
        ? this.sim.getEffectiveDefenseDebuff(s.id)
        : Math.min(0.45, this.sim.flags?.targetDefenseDebuff?.[s.id] || 0);
      const watchHp = isTown ? Math.max(2, Math.round(50 * (1 - debuff))) : 0;
      const seen = new Set();
      const patDef = isTown ? this._getHomePatrolDefenseState(s) : { patrolActors: [] };
      const patrolActors = [];
      for (const pa of patDef.patrolActors || []) {
        if (!pa || (pa.hp ?? 0) <= 0 || seen.has(pa.id)) continue;
        if (this.isActorInCombat(pa.id) || pa.deployedInCombatId) continue;
        seen.add(pa.id);
        patrolActors.push(pa);
      }
      const garrisonActors = [];
      for (const ga of this.actors || []) {
        if (!ga || ga.faction !== 'player' || ga.role !== 'player_army' || (ga.hp ?? 0) <= 0) continue;
        if (ga.isPatrolGuard || ga.campaignId) continue;
        if (ga.provId !== s.anchor_id || seen.has(ga.id)) continue;
        if (this.isActorInCombat(ga.id) || ga.deployedInCombatId) continue;
        seen.add(ga.id);
        garrisonActors.push(ga);
      }
      const patrolHp = patrolActors.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
      const garrisonHp = garrisonActors.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
      return {
        watchHp,
        patrolHp,
        garrisonHp,
        totalHp: watchHp + patrolHp + garrisonHp,
        patrolActors,
        garrisonActors,
        allActorIds: [...seen],
      };
    }

    getSettlementGarrisonDisplayInfo(s) {
      if (!s || s.is_reserved_slot) return null;
      const isNpcCurrentCap = s.owner !== 'player' && this.isPolityCurrentCapital(s);
      if ((s.tier || 1) < 4 && !isNpcCurrentCap) return null;
      if (s.owner === 'player') {
        const r = this.getPlayerSeatDefenseRoster(s);
        const standingHp = r.watchHp + r.patrolHp;
        const musteredLevyHp = r.garrisonHp;
        const enRouteReliefHp = this.actors
          .filter((a) => (
            a && a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0
            && a.provId !== s.anchor_id && !this.isActorInCombat(a.id)
            && Array.isArray(a.path) && a.path.length > 0 && a.path[a.path.length - 1] === s.anchor_id
          ))
          .reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
        const parts = [`常备守军 ${standingHp}`];
        if (musteredLevyHp > 0) parts.push(`已集结驻军 ${musteredLevyHp}`);
        if (enRouteReliefHp > 0) parts.push(`在途援军 ${enRouteReliefHp}`);
        return {
          known: true,
          watchHp: r.watchHp,
          patrolHp: r.patrolHp,
          garrisonHp: r.garrisonHp,
          standingHp,
          musteredLevyHp,
          enRouteReliefHp,
          musteringHp: 0,
          nextBatchEtaDays: null,
          totalHp: r.totalHp,
          badgeText: `守 ${r.totalHp}`,
          detailText: `${r.totalHp} 人（${parts.join(' / ')}）`,
          roster: r,
        };
      }
      const isKnown = Boolean(this.sim.spectatorMode || this.sim.isVisible?.(s.anchor_id) || s.discoveredByPlayer);
      if (!isKnown) {
        return {
          known: false,
          watchHp: null,
          patrolHp: null,
          garrisonHp: null,
          standingHp: null,
          musteredLevyHp: null,
          enRouteReliefHp: null,
          musteringHp: null,
          nextBatchEtaDays: null,
          totalHp: null,
          badgeText: '守军不明',
          detailText: '守军不明',
          roster: null,
        };
      }
      const spec = this._getSiegeGarrisonSpec(s);
      const patrolHp = spec?.patrolHp || 0;
      const gateReserveHp = spec?.gateReserveHp || 0;
      const garrisonHp = spec?.garrisonHp || 0;
      const totalHp = spec?.expectedHp || 0;
      const watchHp = Math.max(0, totalHp - patrolHp - gateReserveHp - garrisonHp);

      // 细拆：同格驻军中区分「已回城的常备巡卫」与「已集结征召兵/驰援军」
      const garrisonIds = Array.isArray(spec?.garrisonActorIds) ? spec.garrisonActorIds : [];
      let arrivedRecalledPatrolHp = 0;
      let musteredLevyHp = 0;
      for (const gid of garrisonIds) {
        const ga = this.actors.find((a) => a.id === gid && (a.hp ?? 0) > 0);
        if (!ga) continue;
        if (ga.role === 'patrol' || Boolean(ga.patrolSpecId)) {
          arrivedRecalledPatrolHp += Math.max(0, Math.round(ga.hp || 0));
        } else {
          musteredLevyHp += Math.max(0, Math.round(ga.hp || 0));
        }
      }
      const standingHp = watchHp + gateReserveHp + patrolHp + arrivedRecalledPatrolHp;

      // 在途援军（回援途中巡卫 + 在途驰援军 + 在途属村合编余兵；严禁计入 totalHp 当场守军）
      const onSiteSet = new Set([...(spec?.patrolActorIds || []), ...garrisonIds]);
      const enRouteReliefHp = this.actors
        .filter((a) => {
          if (!a || (a.hp ?? 0) <= 0 || onSiteSet.has(a.id) || this.isActorInCombat(a.id) || a.deployedInCombatId) return false;
          if (a.dutyTask?.isSortie) return false;
          const headingHere = (a.dutyTask?.type === 'relief' && a.dutyTask.destProvId === s.anchor_id && a.provId !== s.anchor_id)
            || (a.nomadResponse?.isTownDefense && a.nomadResponse.dest === s.anchor_id && a.nomadResponse.state !== 'return' && a.provId !== s.anchor_id)
            || (a.role === 'vassal_muster' && a.vassalMuster?.townId === s.id && a.vassalMuster?.state !== 'returning_home');
          return Boolean(headingHere && (a.faction === s.owner || a.nomadResponse?.townId === s.id || a.vassalMuster?.townId === s.id));
        })
        .reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);

      // 正在集结中的紧急动员未成军批次（严禁计入 totalHp 当场守军）
      const em = this.capitalEmergencies?.[s.id];
      let musteringHp = 0;
      let nextBatchEtaDays = null;
      if (em && em.status === 'active' && em.owner === s.owner && em.townUid === s.entityUid) {
        const pendingBatches = (em.batches || []).filter((b) => b.status === 'pending');
        musteringHp = pendingBatches.reduce((sum, b) => sum + Math.max(0, Math.round(b.men || 0)), 0);
        if (pendingBatches.length > 0) {
          const underSiege = this.combats.some((c) => c.targetSettlement?.id === s.id);
          const cfg = this.capitalEmergencyConfig || CAPITAL_EMERGENCY_CONFIG;
          const needDays = underSiege ? cfg.batchIntervalDaysSiege : cfg.batchIntervalDaysNormal;
          nextBatchEtaDays = Math.max(1, needDays - (em.batchProgressDays || 0));
        }
      }

      const parts = [`常备守军 ${standingHp}`];
      if (musteredLevyHp > 0) parts.push(`已集结征召兵 ${musteredLevyHp}`);
      if (enRouteReliefHp > 0) parts.push(`在途援军 ${enRouteReliefHp}`);
      if (musteringHp > 0) parts.push(`集结中 ${musteringHp}${nextBatchEtaDays ? `(约${nextBatchEtaDays}日)` : ''}`);
      return {
        known: true,
        watchHp,
        gateReserveHp,
        patrolHp: patrolHp + arrivedRecalledPatrolHp,
        garrisonHp,
        standingHp,
        musteredLevyHp,
        enRouteReliefHp,
        musteringHp,
        nextBatchEtaDays,
        emergencyActive: Boolean(em && em.owner === s.owner && em.townUid === s.entityUid),
        totalHp,
        badgeText: `守 ${totalHp}`,
        detailText: (gateReserveHp + patrolHp + garrisonHp + enRouteReliefHp + musteringHp) > 0
          ? `${totalHp} 人（${parts.join(' / ')}）`
          : `空城 ${totalHp} 人（仅余 ${watchHp} 城卒）`,
        roster: null,
      };
    }

    _spawnPlayerTownWatchDefender(ps, pSpec, watchHp) {
      const watchDefender = {
        id: `town_watch_${ps.id}_${Date.now().toString(36)}`,
        name: pSpec?.name || `${ps.name}城卒`,
        faction: 'player',
        role: 'player_town_defender',
        isCityWatch: true,
        homeSettlementId: ps.id,
        unitKey: pSpec?.unitKey || 'unit_inf_bronze',
        spriteType: pSpec?.spriteType || 'unit_inf_bronze',
        provId: ps.anchor_id,
        hp: watchHp,
        maxHp: watchHp,
        archerCount: Math.floor(watchHp * 0.25),
        morale: pSpec?.morale || 72,
        maxMorale: pSpec?.morale || 72,
        fortMult: pSpec?.fortMult || 1.38,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        facing: 1,
        path: [],
        stepProgress: 0,
      };
      this.actors.push(watchDefender);
      return watchDefender;
    }

    _getHomePatrolDefenseState(s) {
      if (!s || s.is_reserved_slot || (s.tier || 1) < 4 || s.id === 'cap_luoyi') {
        return { inDefenseZone: false, inSiegeZone: false, liveHp: 0, liveDefenseHp: 0, patrolActors: [] };
      }
      const isPlayerMain = Boolean(s.owner === 'player' && (s.id === this.sim.playerSettlementId || s.id === 'player_main'));
      if (isPlayerMain) {
        const guard = this.getPatrolGuard();
        if (!guard || (guard.hp ?? 0) <= 0 || (guard.patrolMode || 'patrol') === 'campaign' || guard.campaignId) {
          return { inDefenseZone: false, inSiegeZone: false, liveHp: 0, liveDefenseHp: 0, patrolActors: [] };
        }
        const curHp = Math.max(0, Math.round(guard.hp || 0));
        if (!guard.targetAttackSettlementId && guard.provId === s.anchor_id) {
          const ready = !this.isActorInCombat(guard.id) && !guard.deployedInCombatId;
          return {
            inDefenseZone: true,
            inSiegeZone: ready,
            liveHp: ready ? curHp : 0,
            liveDefenseHp: curHp,
            patrolActors: ready ? [guard] : [],
          };
        }
        const radius = typeof this.sim.getPatrolRadiusForSettlement === 'function' ? this.sim.getPatrolRadiusForSettlement(s) : 14;
        const patZone = this._getSettlementPatrolZone(s, 'player', radius, { avoidForeign: false });
        const inPatrolZone = Boolean(!guard.targetAttackSettlementId && patZone.has(guard.provId));
        let inSiegeZone = false;
        if (!this.isActorInCombat(guard.id) && !guard.deployedInCombatId) {
          inSiegeZone = this.sim.bfsGraphDist([s.anchor_id], false, 3).has(guard.provId);
        }
        return {
          inDefenseZone: inPatrolZone,
          inSiegeZone,
          liveHp: inSiegeZone ? curHp : 0,
          liveDefenseHp: inPatrolZone ? curHp : 0,
          patrolActors: inSiegeZone ? [guard] : [],
        };
      }
      const candidates = this.actors.filter((a) => (
        (a.role === 'patrol' || (a.role === 'hostile' && a.threatAlerted && !a.targetSettlementId && Array.isArray(a.patrolTargets)))
        && a.sourceSettlementId === s.id
        && a.faction === s.owner
        && (a.hp ?? 0) > 0
        && !a.campaignId
        && !a.nomadResponse
        && !this.isActorDutyOccupied(a)
        && !a.deployedInCombatId
        && !this.isActorInCombat(a.id)
      ));
      if (candidates.length === 0) {
        return { inDefenseZone: false, inSiegeZone: false, liveHp: 0, liveDefenseHp: 0, patrolActors: [] };
      }
      const siegeZone = this.sim.bfsGraphDist([s.anchor_id], false, 3);
      const patrolActors = candidates.filter((a) => siegeZone.has(a.provId));
      const liveHp = patrolActors.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
      return {
        inDefenseZone: liveHp > 0,
        inSiegeZone: liveHp > 0,
        liveHp,
        liveDefenseHp: liveHp,
        patrolActors,
      };
    }

    isActorDutyOccupied(actor) {
      return Boolean(actor?.dutyTask && !actor.dutyTask.released);
    }

    assignActorDutyTask(actor, {
      type = 'relief',
      taskId = null,
      originId = null,
      outpostId = null,
      men = null,
      targetSiteId = null,
      destProvId = null,
      isCapitalEmergency = false,
      isSortie = false,
      sortieTargetId = null,
      allowOverride = false,
    } = {}) {
      if (!actor) return false;
      if (!allowOverride && this.isActorDutyOccupied(actor)) {
        if (taskId && actor.dutyTask.taskId === taskId) return true;
        return false;
      }
      const assignedMen = Math.max(0, Math.round(men ?? actor.hp ?? 0));
      actor.dutyTask = {
        type,
        taskId: taskId || `${type}_${actor.id}_${this.sim.totalDays || 1}`,
        originId: originId || actor.sourceSettlementId || null,
        outpostId: outpostId || null,
        targetSiteId: targetSiteId || null,
        destProvId: destProvId ?? null,
        isCapitalEmergency: Boolean(isCapitalEmergency),
        isSortie: Boolean(isSortie),
        sortieTargetId: sortieTargetId || null,
        men: assignedMen,
        assignedDay: this.sim.totalDays || 1,
        released: false,
        refilled: false,
      };
      return true;
    }

    releaseActorDutyTask(actor, { survivingMen = null, refillOutpost = true } = {}) {
      if (!actor?.dutyTask || actor.dutyTask.released) return false;
      const dt = actor.dutyTask;
      dt.released = true;
      if (refillOutpost && dt.outpostId && !dt.refilled) {
        const op = (this.sim.frontierOutposts || []).find((p) => p.id === dt.outpostId && (!actor.faction || p.owner === actor.faction));
        const returnHp = Math.max(0, Math.round(survivingMen ?? actor.hp ?? 0));
        if (op && returnHp > 0) {
          op.garrisonMen = Math.min(op.maxGarrison || Infinity, (op.garrisonMen || 0) + returnHp);
        }
        dt.refilled = true;
      }
      return true;
    }

    _getSettlementHomeReserveFloor(s) {
      if (!s) return 8;
      const cap = Math.max(0, this.sim.getSettlementMaxArmyCap(s));
      const baseFloor = (s.tier || 1) >= 4 ? 50 : 8;
      return Math.min(cap, Math.max(baseFloor, Math.ceil(cap * 0.30)));
    }

    _syncPatrolGuardStateMirror(guardOverride = undefined) {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const unlocked = Boolean(ps && (ps.tier || 1) >= 4);
      const guard = guardOverride === undefined ? this.getPatrolGuard() : guardOverride;
      const mode = guard
        ? (guard.patrolMode === 'campaign' ? 'campaign' : 'patrol')
        : (this.sim.patrolGuardState?.mode === 'campaign' ? 'campaign' : 'patrol');
      const attachedArmyId = guard && mode === 'campaign'
        ? (guard.attachedArmyId || null)
        : (mode === 'campaign' ? (this.sim.patrolGuardState?.attachedArmyId || null) : null);
      const def = unlocked && ps ? this._getHomePatrolDefenseState(ps) : { inDefenseZone: false, inSiegeZone: false, liveDefenseHp: 0 };
      const isLiveHomeland = Boolean(unlocked && guard && (guard.hp ?? 0) > 0 && mode !== 'campaign' && !guard.campaignId && def.inDefenseZone);
      this.sim.patrolGuardState = {
        unlocked,
        hp: guard ? Math.max(0, Math.round(guard.hp || 0)) : 0,
        mode,
        attachedArmyId,
        inDefenseZone: isLiveHomeland,
        inSiegeZone: Boolean(unlocked && guard && mode !== 'campaign' && def.inSiegeZone),
        liveDefenseHp: isLiveHomeland ? Math.max(0, Math.round(guard.hp || 0)) : 0,
      };
      return this.sim.patrolGuardState;
    }

    _getUnitBranchSpeedMult(unitKey, prov = null) {
      if (unitKey === 'unit_nomad') return 1.35;
      if (unitKey && String(unitKey).startsWith('unit_chariot')) {
        if (prov?.is_official_road) return 1.30;
        const tKey = prov?.combat_terrain_key || 'terr_plains';
        if (tKey === 'terr_plains' || tKey === 'terr_terrace') return 1.25;
        return 0.70;
      }
      return 1.00;
    }

    _getActorEffectiveUnitKeys(a) {
      if (!a) return ['unit_militia_wood'];
      const keys = [];
      if (a.unitKey) keys.push(a.unitKey);
      if (Array.isArray(a.mixedUnitKeys)) {
        for (const k of a.mixedUnitKeys) if (k) keys.push(k);
      }
      if ((a.archerCount || 0) > 0) keys.push('unit_archer');
      if (Array.isArray(a.marchGroupUnitKeys)) {
        for (const k of a.marchGroupUnitKeys) if (k) keys.push(k);
      }
      return keys.length ? keys : ['unit_militia_wood'];
    }

    _actorHasChariot(a) {
      if (!a) return false;
      if (a.chariot) return true;
      return this._getActorEffectiveUnitKeys(a).some((k) => String(k).startsWith('unit_chariot'));
    }

    _getActorDailyStep(a, curP) {
      if (!a || !curP) return 0.45;
      if (a.role === 'refugee') return this._getRefugeeDailyStep(curP);
      const cRow = this.sim.keyIndex[curP.combat_terrain_key] || {};
      const spd = Number(cRow['移速倍率']) || 1.0;
      const roadMult = curP.is_official_road ? (a.role === 'town_scout' ? 1.50 : 1.35) : 1.0;
      const scoutMult = a.role === 'player_scout'
        ? (a.moveSpeedMult || (a.reconTier === 'hunter' ? 1.15 : 1.35))
        : ((a.role === 'hunter_scout' || a.role === 'town_scout' || a.role === 'companion_scout') ? 1.35 : 1.0);
      if (a.role === 'player_scout') {
        return Math.max(0.55, 0.75 * spd * roadMult * scoutMult);
      }
      if (a.role === 'player_caravan' && a.isAutoCaravan) {
        return 0.55 * spd * roadMult;
      }
      const chaseMult = (a.interceptTargetId || a.pursuitTargetId) ? 1.45 : 1.0;
      const unitKeys = this._getActorEffectiveUnitKeys(a);
      // 混编按队伍中最慢兵种在当前路况下的速度倍率执行
      let branchMult = Infinity;
      for (const k of unitKeys) {
        const bm = this._getUnitBranchSpeedMult(k, curP);
        if (bm < branchMult) branchMult = bm;
      }
      if (!Number.isFinite(branchMult)) branchMult = 1.0;
      return Math.max(0.08, 0.45 * spd * roadMult * scoutMult * chaseMult * branchMult);
    }

    _estimateActorEtaDays(a) {
      if (!a || !Array.isArray(a.path) || a.path.length === 0) return 0;
      let travelDays = 0;
      let progress = a.stepProgress || 0;
      let fromId = a.provId;
      for (const nextId of a.path) {
        const curP = this.sim.provById.get(fromId);
        const speed = Math.max(0.05, this._getActorDailyStep(a, curP));
        // 与 stepDay 逐日行军严格共用 1 格/日与余量结转规则
        do {
          travelDays++;
          progress += speed;
        } while (progress < 1.0);
        progress -= 1.0;
        fromId = nextId;
      }
      return Math.max(1, travelDays);
    }

    estimatePathEtaDays(actor, path) {
      if (!actor || !Array.isArray(path) || path.length === 0) return null;
      return this._estimateActorEtaDays({ ...actor, path, stepProgress: 0 });
    }

    findDirectionalScoutTarget(scout, dirKey, opts = {}) {
      if (!scout || !dirKey) return null;
      const maxDist = Math.max(4, Math.min(18, Number(opts.maxDist) || 9));
      const minDist = Math.max(2, Math.min(maxDist - 1, Number(opts.minDist) || 3));
      const exploredSet = opts.exploredSet instanceof Set ? opts.exploredSet : new Set();
      const ring = this.sim.bfsGraphDist([scout.provId], false, maxDist);
      const candidates = [];
      for (const [tid, dist] of ring.entries()) {
        if (dist < minDist || tid === scout.provId) continue;
        const p = this.sim.provById.get(tid);
        if (!p || !p.passable) continue;
        const dir = this.sim.getCompassDirection(scout.provId, tid);
        if (dir.key !== dirKey) continue;
        const unexplored = !exploredSet.has(tid);
        candidates.push({ tid, dist, unexplored, dir });
      }
      if (candidates.length === 0) return null;
      candidates.sort((a, b) => (Number(b.unexplored) - Number(a.unexplored)) || (b.dist - a.dist));
      for (const cand of candidates.slice(0, 6)) {
        const path = this.findPathAStar(scout.provId, cand.tid, false);
        if (!path || path.length === 0) continue;
        const etaDays = this.estimatePathEtaDays(scout, path);
        const knownPlace = exploredSet.has(cand.tid) ? (this.sim.provById.get(cand.tid)?.name || '') : '';
        return {
          tileId: cand.tid,
          dirKey: cand.dir.key,
          direction: cand.dir.label,
          distance: path.length,
          etaDays,
          unexplored: cand.unexplored,
          knownPlace,
          path,
        };
      }
      return null;
    }

    dispatchDirectionalScout(dirKey, targetScoutId = null) {
      if ((this.sim.labor?.recon || 0) <= 0) {
        return { ok: false, noReconLabor: true, msg: '尚未编组斥候人户（请先于主邑「人力分配」调拨 1–2 户充任斥候）。' };
      }
      this.syncPlayerReconUnits({ quiet: true });
      const scouts = this.actors.filter((a) => a.faction === 'player' && a.role === 'player_scout' && (a.hp ?? 0) > 0);
      const scout = (targetScoutId ? scouts.find((s) => s.id === targetScoutId) : null)
        || (this.selectedActorId ? scouts.find((s) => s.id === this.selectedActorId) : null)
        || scouts[0]
        || this.ensurePlayerStarterScout();
      if (!scout) return { ok: false, msg: '需先立社定居并分配斥候人户方能定向探察。' };
      const maxDist = Number.isFinite(scout.maxExploreRadius) ? Math.min(12, Math.max(5, scout.maxExploreRadius)) : 12;
      const target = this.findDirectionalScoutTarget(scout, dirKey, {
        exploredSet: this.sim.exploredProvIds,
        maxDist,
        minDist: 3,
      });
      if (!target) {
        const labelMap = { N: '北', NE: '东北', E: '东', SE: '东南', S: '南', SW: '西南', W: '西', NW: '西北' };
        return { ok: false, msg: `向${labelMap[dirKey] || '该'}方向暂无可达探查路线。` };
      }
      const res = this.orderMove(scout.id, target.tileId, {
        keepAuto: false,
        quiet: true,
        precomputedPath: target.path,
      });
      if (!res.ok) return { ok: false, msg: res.reason || '斥候行进受阻。' };
      scout.autoExplore = false;
      scout.reportBadge = '探';
      scout.scoutMission = {
        dirKey: target.dirKey,
        direction: target.direction,
        targetId: target.tileId,
        distance: target.distance,
        etaDays: target.etaDays,
        startDay: this.sim.totalDays || 1,
        seenBefore: new Set(this.sim.settlements.filter((s) => !s.is_reserved_slot && s.discoveredByPlayer).map((s) => s.id)),
      };
      this.selectedActorId = scout.id;
      const etaText = Number.isFinite(target.etaDays) ? `预计 ${target.etaDays} 日` : '预计未知';
      const msg = `【定向侦察】${scout.name}向${target.direction}探查，约 ${target.distance} 格，${etaText}。`;
      this.sim.pushEvent(msg);
      return { ok: true, msg, target, scoutId: scout.id };
    }

    getActorOrderMeta(a) {
      if (!a) {
        return {
          orderKind: 'idle',
          statusText: '⏸ 待命',
          shortStatus: '待命',
          badgeGlyph: '',
          color: '#9aa4ad',
          etaDays: 0,
          targetName: '',
          destProvId: null,
        };
      }
      const hasPath = Array.isArray(a.path) && a.path.length > 0;
      const destId = hasPath ? a.path[a.path.length - 1] : null;
      const etaDays = hasPath ? this._estimateActorEtaDays(a) : 0;

      if (this.isActorInCombat(a.id) || a.deployedInCombatId) {
        return {
          orderKind: 'combat',
          statusText: '🔥 激战中',
          shortStatus: '激战',
          badgeGlyph: '⚔',
          color: '#ff3b30',
          etaDays: 0,
          targetName: this.sim.provById.get(a.provId)?.name || '',
          destProvId: a.provId,
        };
      }
      if (a.targetAttackSettlementId) {
        const ts = this.sim.settlementById.get(a.targetAttackSettlementId);
        const sName = ts?.name || a.targetAttackSettlementId;
        const text = hasPath ? `⚔ 进攻【${sName}】· 约 ${etaDays} 日` : `⚔ 攻抵【${sName}】`;
        return {
          orderKind: 'attack',
          statusText: text,
          shortStatus: `攻·${etaDays || 1}日`,
          badgeGlyph: '⚔',
          color: '#ff3b30',
          etaDays,
          targetName: sName,
          destProvId: ts?.anchor_id || destId,
        };
      }
      if (a.targetActorId || a.interceptTargetId || a.pursuitTargetId) {
        const eid = a.targetActorId || a.interceptTargetId || a.pursuitTargetId;
        const te = this.actors.find((x) => x.id === eid);
        const eName = te?.name || '敌军';
        const text = hasPath ? `🎯 追击【${eName}】· 约 ${etaDays} 日` : `🎯 截击【${eName}】`;
        return {
          orderKind: 'intercept',
          statusText: text,
          shortStatus: `追·${etaDays || 1}日`,
          badgeGlyph: '⚔',
          color: '#ff3b30',
          etaDays,
          targetName: eName,
          destProvId: te?.provId || destId,
        };
      }
      if (a.role === 'town_purge') {
        const camp = (this.sim.nomadCamps || []).find((c) => c.id === a.targetCampId);
        const homeS = a.homeSettlementId ? this.sim.settlementById.get(a.homeSettlementId) : null;
        const label = a.purgeState === 'returning'
          ? `🛡 班师归【${homeS?.name || '本城'}】`
          : `⚔ 赴北清剿【${camp?.name || '戎狄'}】`;
        return {
          orderKind: a.purgeState === 'returning' ? 'patrol_return' : 'attack',
          statusText: hasPath ? `${label} · 约 ${etaDays} 日` : label,
          shortStatus: a.purgeState === 'returning' ? '班师' : '清剿',
          badgeGlyph: '⚔',
          color: a.purgeState === 'returning' ? '#66c2ff' : '#ff9d5c',
          etaDays,
          targetName: a.purgeState === 'returning' ? (homeS?.name || '') : (camp?.name || ''),
          destProvId: destId,
        };
      }
      if (a.role === 'nomad_raider') {
        const ts = a.targetSettlementId ? this.sim.settlementById.get(a.targetSettlementId) : null;
        const label = a.nomadState === 'returning'
          ? '🐎 携赃返营'
          : (a.isAutumnRaid ? `🏹 打秋风→【${ts?.name || '乡邑'}】` : `🏹 掠食→【${ts?.name || '乡邑'}】`);
        return {
          orderKind: 'attack',
          statusText: hasPath ? `${label} · 约 ${etaDays} 日` : label,
          shortStatus: a.nomadState === 'returning' ? '归营' : '掠境',
          badgeGlyph: '⚔',
          color: '#ff3b30',
          etaDays,
          targetName: ts?.name || '',
          destProvId: destId,
        };
      }
      if (hasPath) {
        const destCombat = destId ? this.getCombatAtProv(destId) : null;
        if (destCombat) {
          return {
            orderKind: 'reinforce',
            statusText: `⚔ 驰援战场 · 约 ${etaDays} 日`,
            shortStatus: `援·${etaDays}日`,
            badgeGlyph: '⚔',
            color: '#ffcc33',
            etaDays,
            targetName: destCombat.prov?.name || '战场',
            destProvId: destId,
          };
        }
        if ((a.isPatrolGuard && (a.patrolMode || 'patrol') !== 'campaign') || a.retreatingToAnchor) {
          return {
            orderKind: 'patrol_return',
            statusText: `🛡 归城巡防 · 约 ${etaDays} 日`,
            shortStatus: `归·${etaDays}日`,
            badgeGlyph: '➔',
            color: '#66c2ff',
            etaDays,
            targetName: '主邑',
            destProvId: destId,
          };
        }
        const dp = destId ? this.sim.provById.get(destId) : null;
        const dName = dp ? (this.sim.isExplored(destId) ? dp.name : '未探之地') : '';
        return {
          orderKind: 'march',
          statusText: `➔ 行军中 · 约 ${etaDays} 日`,
          shortStatus: `行·${etaDays}日`,
          badgeGlyph: '➔',
          color: '#38f2b8',
          etaDays,
          targetName: dName,
          destProvId: destId,
        };
      }
      if (a.isPatrolGuard && (a.patrolMode || 'patrol') !== 'campaign') {
        return {
          orderKind: 'patrol',
          statusText: '🛡 本土巡防',
          shortStatus: '巡防',
          badgeGlyph: '',
          color: '#66c2ff',
          etaDays: 0,
          targetName: '主邑境内',
          destProvId: a.provId,
        };
      }
      return {
        orderKind: 'idle',
        statusText: '⏸ 待命',
        shortStatus: '待命',
        badgeGlyph: '',
        color: '#9aa4ad',
        etaDays: 0,
        targetName: '',
        destProvId: null,
      };
    }

    getCorpsOrderMeta(corps) {
      const units = corps?.units || [];
      if (units.length === 0) return this.getActorOrderMeta(null);
      const rank = {
        combat: 7,
        attack: 6,
        intercept: 5,
        reinforce: 4,
        march: 3,
        patrol_return: 2,
        patrol: 1,
        idle: 0,
      };
      let best = null;
      let bestRank = -1;
      for (const u of units) {
        const m = this.getActorOrderMeta(u);
        u.orderStatusText = m.statusText;
        const r = rank[m.orderKind] ?? 0;
        if (r > bestRank) {
          bestRank = r;
          best = m;
        }
      }
      return best || this.getActorOrderMeta(null);
    }

    getCorpsDefaultName(corpsId) {
      if (corpsId === 'corps_patrol') return '常驻 · 城镇巡逻卫队';
      if (corpsId === 'corps_levy_1') return '征召 · 第一乡勇军';
      if (corpsId === 'corps_levy_2') return '征召 · 第二偏师军';
      if (String(corpsId).startsWith('corps_levy_')) {
        const idx = corpsId.slice('corps_levy_'.length);
        return `征召 · 第${idx}乡勇军`;
      }
      if (String(corpsId).startsWith('corps_vassal_')) {
        const sid = corpsId.slice('corps_vassal_'.length);
        const s = this.sim.settlementById?.get(sid);
        return `属邑协军 · ${s?.name || sid}`;
      }
      return '宗族军团';
    }

    getAvailableLeaders() {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const lordMil = Math.max(0, Number(this.sim.lord?.military ?? 5));
      const list = [
        {
          id: 'leader_lord',
          name: `家主·${this.sim.lord?.name || '姬伯残'}`,
          shortName: this.sim.lord?.name || '家主',
          title: '当代家主',
          icon: '👑',
          moraleBonus: lordMil * 2,
          allowBreak110: true,
          isLord: true,
        },
      ];
      const talents = Array.isArray(this.sim.recruitedTalents) ? this.sim.recruitedTalents : [];
      talents.forEach((t, idx) => {
        if (t && t.role === 'general') {
          const lid = t.id || `leader_talent_${idx}`;
          list.push({
            id: lid,
            name: `武官·${t.name || '客将'}`,
            shortName: t.name || '客将',
            title: '求贤武官',
            icon: '🗡',
            moraleBonus: Number(t.moraleBonus || 12),
            allowBreak110: true,
            isLord: false,
          });
        }
      });
      if (this.sim.villagePosts?.wuzhang) {
        list.push({
          id: 'leader_wuzhang',
          name: '伍长·乡兵统率',
          shortName: '伍长',
          title: '基层武职',
          icon: '🛡',
          moraleBonus: 8,
          allowBreak110: false,
          isLord: false,
        });
      }
      const hasSubClan = Boolean(
        this.sim.flags?.secondCommanderUnlocked
        || this.sim.hasTech('tech_pol_2')
        || this.sim.flags?.stewardHired
        || (ps && (ps.tier || 1) >= 3)
      );
      if (hasSubClan) {
        list.push({
          id: 'leader_subclan',
          name: '宗室偏将',
          shortName: '宗室偏将',
          title: '宗室将校',
          icon: '⚔',
          moraleBonus: 6,
          allowBreak110: false,
          isLord: false,
        });
      }
      const holderByLeader = new Map();
      for (const [cid, lid] of Object.entries(this.corpsLeaders || {})) {
        if (!lid) continue;
        const hasUnits = this.actors.some(
          (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === cid
        );
        if (hasUnits) {
          holderByLeader.set(lid, cid);
        } else {
          this.corpsLeaders[cid] = null;
        }
      }
      return list.map((it) => {
        const assignedCorpsId = holderByLeader.get(it.id) || null;
        return {
          ...it,
          assignedCorpsId,
          assignedCorpsName: assignedCorpsId ? this.getCorpsDefaultName(assignedCorpsId) : null,
        };
      });
    }

    getLeaderSpec(leaderId) {
      if (!leaderId) return null;
      if (leaderId === 'cmd_1') {
        const lordMil = Math.max(0, Number(this.sim.lord?.military ?? 5));
        return {
          id: 'cmd_1',
          name: `家主·${this.sim.lord?.name || '姬伯残'}`,
          shortName: '家主',
          title: '中军主将',
          icon: '👑',
          moraleBonus: lordMil * 2,
          allowBreak110: true,
          isLord: true,
        };
      }
      if (leaderId === 'cmd_2') {
        return {
          id: 'cmd_2',
          name: '宗室偏将',
          shortName: '偏将',
          title: '偏师将校',
          icon: '⚔',
          moraleBonus: 6,
          allowBreak110: false,
          isLord: false,
        };
      }
      return this.getAvailableLeaders().find((l) => l.id === leaderId) || null;
    }

    getActiveCorpsList(opts = {}) {
      const units = this.actors.filter(
        (a) => a.faction === 'player' && a.role === 'player_army' && !a.campaignId && (a.hp ?? 0) > 0 && (opts.includeDeployed || !a.deployedInCombatId)
      );
      if (units.length === 0) {
        if (!opts.preserveLeadersWhenEmpty) {
          for (const k of Object.keys(this.corpsLeaders || {})) {
            if (!this.actors.some((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === k)) {
              this.corpsLeaders[k] = null;
            }
          }
        }
        return [];
      }
      const map = new Map();
      const leaders = this.getAvailableLeaders();
      const leaderById = new Map(leaders.map((l) => [l.id, l]));
      for (const u of units) {
        const cid = this._getDefaultCorpsIdForActor(u);
        u.corpsId = cid;
        if (!map.has(cid)) {
          const lid = this.corpsLeaders[cid] ?? u.leaderId ?? null;
          this.corpsLeaders[cid] = lid;
          map.set(cid, {
            id: cid,
            name: this.getCorpsDefaultName(cid),
            kind: cid === 'corps_patrol' ? 'patrol' : (cid.startsWith('corps_vassal_') ? 'vassal' : 'levy'),
            isPatrolGuard: cid === 'corps_patrol',
            patrolMode: u.patrolMode || (this.sim.patrolGuardState?.mode || 'patrol'),
            leaderId: lid,
            leader: lid ? (leaderById.get(lid) || null) : null,
            units: [],
            totalHp: 0,
            totalMaxHp: 0,
            weightedMorale: 0,
            avgMorale: 0,
            maxMorale: 0,
            inCombat: false,
          });
        }
        const entry = map.get(cid);
        const effLid = entry.leaderId || null;
        if (u.leaderId !== effLid) u.leaderId = effLid;
        entry.units.push(u);
        entry.totalHp += Math.max(0, u.hp || 0);
        entry.totalMaxHp += Math.max(1, u.maxHp || u.hp || 1);
        entry.weightedMorale += Math.max(0, u.hp || 0) * (u.morale ?? 55);
        entry.maxMorale = Math.max(entry.maxMorale, u.maxMorale ?? 55);
        if (this.isActorInCombat(u.id) || u.deployedInCombatId) entry.inCombat = true;
      }
      const list = Array.from(map.values()).map((c) => {
        c.avgMorale = c.totalHp > 0 ? Math.round(c.weightedMorale / c.totalHp) : 0;
        c.hasAttachedPatrol = c.units.some((u) => Boolean(u.isPatrolGuard));
        c.orderMeta = this.getCorpsOrderMeta(c);
        return c;
      });
      list.sort((a, b) => {
        if (a.isPatrolGuard !== b.isPatrolGuard) return a.isPatrolGuard ? -1 : 1;
        return a.id.localeCompare(b.id);
      });
      return list;
    }

    _recalcUnitMoraleForLeaderChange(u, oldLeaderId, newLeaderId) {
      if (!u) return;
      const isPatrolFlag = Boolean(u.isPatrolGuard && u.patrolMode !== 'campaign');
      const oldSpec = this.computeUnitMoraleSpec(u.unitKey, oldLeaderId ?? null, isPatrolFlag);
      const newSpec = this.computeUnitMoraleSpec(u.unitKey, newLeaderId ?? null, isPatrolFlag);
      u.leaderId = newLeaderId ?? null;
      const prevMor = Number.isFinite(u.morale) ? u.morale : oldSpec.maxMorale;
      const delta = newSpec.maxMorale - oldSpec.maxMorale;
      u.maxMorale = newSpec.maxMorale;
      u.morale = Math.max(15, Math.min(newSpec.maxMorale, Math.round(prevMor + delta)));
    }

    _vacateCorpsLeaderIfEmpty(corpsId) {
      if (!corpsId) return;
      const stillExists = this.actors.some(
        (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === corpsId
      );
      if (!stillExists && this.corpsLeaders) {
        this.corpsLeaders[corpsId] = null;
      }
      if (!stillExists && this.selectedCorpsId === corpsId) {
        this.selectedCorpsId = null;
      }
    }

    assignCorpsLeader(corpsId, leaderId = null) {
      if (!corpsId) return { ok: false, msg: '无效军团槽。' };
      const targetUnits = this.actors.filter(
        (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === corpsId
      );
      if (targetUnits.length === 0) return { ok: false, msg: '该军团尚无成建制兵力。' };
      if (targetUnits.some((u) => this.isActorInCombat(u.id) || u.deployedInCombatId)) {
        return { ok: false, msg: '军团正在阵前交锋中，休战后方可调换将领！' };
      }
      const nextLid = leaderId || null;
      let chosenLeader = null;
      if (nextLid) {
        chosenLeader = this.getAvailableLeaders().find((l) => l.id === nextLid);
        if (!chosenLeader) return { ok: false, msg: '未找到该可用将领（或尚未解锁）。' };
      }

      if (nextLid) {
        for (const [otherCid, otherLid] of Object.entries(this.corpsLeaders || {})) {
          if (otherCid !== corpsId && otherLid === nextLid) {
            const otherUnits = this.actors.filter(
              (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === otherCid
            );
            if (otherUnits.some((u) => this.isActorInCombat(u.id) || u.deployedInCombatId)) {
              return { ok: false, msg: `【${chosenLeader.name}】正统率他军交战中，休战后方可改派！` };
            }
            this.corpsLeaders[otherCid] = null;
            for (const ou of otherUnits) {
              this._recalcUnitMoraleForLeaderChange(ou, otherLid, null);
            }
          }
        }
      }

      const oldLid = this.corpsLeaders[corpsId] ?? targetUnits[0]?.leaderId ?? null;
      this.corpsLeaders[corpsId] = nextLid;
      for (const u of targetUnits) {
        this._recalcUnitMoraleForLeaderChange(u, oldLid, nextLid);
      }
      const corpsName = this.getCorpsDefaultName(corpsId);
      if (chosenLeader) {
        this.sim.pushEvent(`【委任军将】派【${chosenLeader.name}】统率【${corpsName}】（+${chosenLeader.moraleBonus} 士气加持）。`);
      } else if (oldLid) {
        this.sim.pushEvent(`【罢免军将】解除【${corpsName}】现役将领，部队暂归无将自守状态。`);
      }
      this.audio?.play('policy');
      return { ok: true, corpsId, leaderId: nextLid, leader: chosenLeader };
    }

    isLordInAnyCombat() {
      for (const cb of this.combats || []) {
        for (const pu of cb.playerUnits || []) {
          const act = this.actors.find((a) => a.id === pu.id);
          const lid = pu.leaderId ?? act?.leaderId ?? null;
          if (lid === 'leader_lord') return true;
        }
      }
      return false;
    }

    syncCommanders() {
      const cmd2 = this.commanders.find((c) => c.id === 'cmd_2');
      if (!cmd2) return;
      if (!cmd2.unlocked) {
        const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
        if ((ps && ps.tier >= 3) || this.sim.hasTech('tech_pol_2') || this.sim.flags?.stewardHired || this.sim.flags?.secondCommanderUnlocked) {
          cmd2.unlocked = true;
          cmd2.officerName = cmd2.officerName || '宗室偏将';
        }
      }
    }

    unlockSecondCommander(payWealth = true) {
      const cmd2 = this.commanders.find((c) => c.id === 'cmd_2');
      if (!cmd2) return { ok: false, msg: '无效统领槽。' };
      if (cmd2.unlocked) return { ok: true, already: true, msg: '【宗室偏将】已解锁。' };
      if (payWealth) {
        if ((this.sim.resources?.wealth || 0) < 60) {
          return { ok: false, msg: '拔擢宗室偏将需备 60 财货安家（或晋升 T3 豪强坞 / 点亮《斥候烽火与山地战法》免费开启）。' };
        }
        this.sim.resources.wealth -= 60;
      }
      cmd2.unlocked = true;
      cmd2.officerName = '宗室偏将';
      this.sim.flags.secondCommanderUnlocked = true;
      this.sim.pushEvent('【拔擢宗室偏将】新增可选将领「宗室偏将」（可于底部军团将领槽委任）。');
      this.audio?.play('policy');
      return { ok: true, msg: '宗室偏将已加入可选将领！' };
    }

    getMainSettlementArmy() {
      return this.actors.find(
        (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && !a.deployedInCombatId
          && !a.isPatrolGuard
          && (!a.sourceSettlementId || a.sourceSettlementId === 'player_main' || String(a.sourceSettlementId).startsWith('player'))
      ) || null;
    }

    getPatrolGuard() {
      return this.actors.find(
        (a) => a.faction === 'player' && a.role === 'player_army' && a.isPatrolGuard && (a.hp ?? 0) > 0
      ) || null;
    }

    getCommanderArmies(corpsOrCmdId, opts = {}) {
      const targetCorpsId = this._resolveCorpsIdFromCmdOrId(corpsOrCmdId);
      return this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && (a.hp ?? 0) > 0
        && (!a.isPatrolGuard || targetCorpsId === 'corps_patrol' || a.patrolMode === 'campaign' || opts.includePatrol)
        && (opts.includeDeployed || !a.deployedInCombatId)
        && !a.campaignId
        && this._getDefaultCorpsIdForActor(a) === targetCorpsId
      ));
    }

    selectCorps(corpsId) {
      const targetId = this._resolveCorpsIdFromCmdOrId(corpsId);
      const units = this.getCommanderArmies(targetId, { includePatrol: true });
      if (units.length === 0) return { ok: false, msg: '该军团当前无在野部队。' };
      this.selectedCorpsId = targetId;
      this.selectedCommanderId = corpsId === 'cmd_2' ? 'cmd_2' : (corpsId === 'cmd_1' ? 'cmd_1' : targetId);
      this.activeCommanderId = this.selectedCommanderId;
      this.activeCorpsId = targetId;
      this.selectedActorId = units[0].id;
      return { ok: true, corpsId: targetId, count: units.length };
    }

    selectCommander(cmdId) {
      const targetCorpsId = this._resolveCorpsIdFromCmdOrId(cmdId);
      this.selectedCorpsId = targetCorpsId;
      this.selectedCommanderId = cmdId;
      this.activeCommanderId = cmdId;
      const units = this.getCommanderArmies(targetCorpsId);
      if (units.length > 0) {
        this.selectedActorId = units[0].id;
      }
      return { ok: true, cmd: this.commanders.find((c) => c.id === cmdId) || { id: targetCorpsId }, count: units.length };
    }

    selectSingleArmy(actorId) {
      const a = this.actors.find((it) => it.id === actorId && it.faction === 'player' && (it.hp ?? 0) > 0);
      if (!a) return { ok: false, msg: '未找到该分队。' };
      if (a.campaignId) return { ok: false, msg: '会盟联军由属邑自行指挥。' };
      this.selectedCommanderId = null;
      this.selectedCorpsId = null;
      this.selectedActorId = a.id;
      if (a.role === 'player_army') {
        this.activeCorpsId = this._getDefaultCorpsIdForActor(a);
      }
      return { ok: true, actor: a };
    }

    _findProv(name) {
      for (const p of this.sim.provById.values()) {
        if (p.name === name) return p;
      }
      return null;
    }

    _updateActorFacing(a) {
      if (!a || !a.path || a.path.length === 0) return;
      const curP = this.sim.provById.get(a.provId);
      const nextP = this.sim.provById.get(a.path[0]);
      if (!curP || !nextP) return;
      const dx = nextP.centroid_px[0] - curP.centroid_px[0];
      if (dx < -1.5) a.facing = -1;
      else if (dx > 1.5) a.facing = 1;
    }

    _getPolityKeyForPatrol(ownerOrFaction) {
      if (!ownerOrFaction) return 'neutral';
      if (ownerOrFaction === 'player_bandit') return 'player';
      return ownerOrFaction;
    }

    _getForeignTerritoryTilesForPatrol(polityKey) {
      const pKey = this._getPolityKeyForPatrol(polityKey);
      const ownerSig = this._getPatrolOwnerSig();
      const cKey = `${pKey}|${ownerSig}`;
      if (!this._patrolForeignCache) this._patrolForeignCache = new Map();
      if (this._patrolForeignCache.has(cKey)) return this._patrolForeignCache.get(cKey);
      if (this._patrolForeignCache.size > 32) this._patrolForeignCache.clear();
      const foreign = new Set();
      for (const s of this.sim.settlements || []) {
        if (s.is_reserved_slot || !s.owner || s.owner === 'neutral') continue;
        const sPolity = this._getPolityKeyForPatrol(s.owner);
        if (sPolity === pKey) continue;
        if (pKey === 'player' && (s.isVassal || s.isKinBranch || s.suzerainId === 'player')) continue;
        if (s.protectorId && this._getPolityKeyForPatrol(this.sim.settlementById.get(s.protectorId)?.owner) === pKey) continue;
        if (s.suzerainId && this._getPolityKeyForPatrol(s.suzerainId) === pKey) continue;
        if (s.anchor_id != null) foreign.add(s.anchor_id);
        for (const tid of s.tiles || []) foreign.add(tid);
      }
      this._patrolForeignCache.set(cKey, foreign);
      return foreign;
    }

    _getPatrolOwnerSig() {
      let sig = '';
      for (const s of this.sim.settlements || []) {
        if (!s.is_reserved_slot) sig += `${s.id}:${s.owner}:${s.suzerainId || ''};`;
      }
      return sig;
    }

    _getSettlementPatrolZone(settlement, polityKey, radius, opts = {}) {
      if (!settlement || !settlement.anchor_id) return new Map();
      const r = Math.max(1, Math.round(Number(radius) || 14));
      const pKey = this._getPolityKeyForPatrol(polityKey || settlement.owner);
      const avoidForeign = opts.avoidForeign !== false;
      const passVer = typeof this.sim.getPassabilityVersion === 'function' ? this.sim.getPassabilityVersion() : 0;
      const ownerSig = this._getPatrolOwnerSig();
      const cacheKey = `${settlement.id}|${pKey}|${r}|${avoidForeign ? 1 : 0}|${passVer}|${ownerSig}`;
      if (!this._patrolZoneCache) this._patrolZoneCache = new Map();
      if (this._patrolZoneCache.has(cacheKey)) return this._patrolZoneCache.get(cacheKey);
      if (this._patrolZoneCache.size > 64) this._patrolZoneCache.clear();

      const foreignTiles = avoidForeign ? this._getForeignTerritoryTilesForPatrol(pKey) : null;
      const zone = new Map([[settlement.anchor_id, 0]]);
      const qIds = [settlement.anchor_id];
      const qDists = [0];
      const hasBridgeFn = typeof this.sim.hasBridgeBetween === 'function'
        && this.sim.builtBridges && Object.keys(this.sim.builtBridges).length > 0;
      const provById = this.sim.provById;
      for (let head = 0; head < qIds.length; head++) {
        const u = qIds[head];
        const d = qDists[head];
        if (d >= r) continue;
        const up = provById.get(u);
        if (!up) continue;
        const nbs = up.neighbors;
        for (let i = 0; i < nbs.length; i++) {
          const nb = nbs[i];
          const nid = nb.id;
          if (zone.has(nid)) continue;
          if (nb.crossing === 'river' && !(hasBridgeFn && this.sim.hasBridgeBetween(u, nid))) continue;
          const np = provById.get(nid);
          if (!np || !np.passable || np.isFloodedNow) continue;
          if (foreignTiles && foreignTiles.has(nid)) continue;
          zone.set(nid, d + 1);
          qIds.push(nid);
          qDists.push(d + 1);
        }
      }
      this._patrolZoneCache.set(cacheKey, zone);
      return zone;
    }

    _buildRoadPatrolTargets(settlement, polityKey, radius, isChariot = false) {
      if (!settlement || !settlement.anchor_id) return [];
      const r = Math.max(2, Math.round(Number(radius) || 14));
      const pKey = this._getPolityKeyForPatrol(polityKey || settlement.owner);
      const customWps = pKey === 'player' ? (this.sim.customPatrolWaypoints || []) : [];
      const playerBaseAnchor = pKey === 'player' && typeof this.sim.getPatrolBaseAnchorId === 'function'
        ? (this.sim.getPatrolBaseAnchorId() || settlement.anchor_id)
        : settlement.anchor_id;
      if (pKey === 'player' && customWps.length >= 2) {
        return [playerBaseAnchor, ...customWps.filter((id) => id !== playerBaseAnchor)];
      }
      const passVer = typeof this.sim.getPassabilityVersion === 'function' ? this.sim.getPassabilityVersion() : 0;
      const ownerSig = this._getPatrolOwnerSig();
      const baseSig = pKey === 'player' ? `${playerBaseAnchor}:${this.sim.patrolBaseOutpostId || ''}` : settlement.anchor_id;
      const cacheKey = `${settlement.id}|${pKey}|${r}|${isChariot ? 1 : 0}|${passVer}|${ownerSig}|${baseSig}`;
      if (!this._patrolRouteCache) this._patrolRouteCache = new Map();
      if (this._patrolRouteCache.has(cacheKey)) return [...this._patrolRouteCache.get(cacheKey)];
      if (this._patrolRouteCache.size > 64) this._patrolRouteCache.clear();

      const anchorId = pKey === 'player' ? playerBaseAnchor : settlement.anchor_id;
      const ap = this.sim.provById.get(anchorId);
      if (!ap) return [anchorId];
      const baseObj = pKey === 'player' && anchorId !== settlement.anchor_id
        ? { ...settlement, anchor_id: anchorId, tiles: [anchorId] }
        : settlement;
      const zone = this._getSettlementPatrolZone(baseObj, pKey, r, { avoidForeign: true });
      const foreignTiles = this._getForeignTerritoryTilesForPatrol(pKey);

      // 巡逻路线三层优先级：1. 蛮族方向 > 2. 土匪方向 > 3. 诸侯自身倾向（官道/属邑）
      const activeNomads = (this.sim.nomadCamps || [])
        .filter((c) => !c.cleared && c.anchor_id)
        .map((c) => this.sim.provById.get(c.anchor_id))
        .filter((cp) => cp?.centroid_200 && Math.hypot(cp.centroid_200[0] - ap.centroid_200[0], cp.centroid_200[1] - ap.centroid_200[1]) <= 42);
      const activeBandits = activeNomads.length === 0
        ? (this.sim.settlements || [])
            .filter((s) => !s.is_reserved_slot && s.kind === 'bandit' && s.anchor_id)
            .map((s) => this.sim.provById.get(s.anchor_id))
            .filter((bp) => bp?.centroid_200 && Math.hypot(bp.centroid_200[0] - ap.centroid_200[0], bp.centroid_200[1] - ap.centroid_200[1]) <= 36)
        : [];
      const friendlyOutpostAnchors = new Set(
        (this.sim.frontierOutposts || [])
          .filter((o) => o.homeSettlementId === settlement.id || o.polityKey === pKey)
          .map((o) => o.anchor_id)
      );

      const ownedAnchors = new Set();
      for (const s of this.sim.settlements || []) {
        if (s.is_reserved_slot || s.id === settlement.id) continue;
        const sp = this._getPolityKeyForPatrol(s.owner);
        if (sp === pKey || s.protectorId === settlement.id || (pKey === 'player' && (s.isVassal || s.isKinBranch || s.suzerainId === 'player'))) {
          if (s.anchor_id) ownedAnchors.add(s.anchor_id);
        }
      }

      const roadList = [];
      const fallbackList = [];
      for (const [pid, dist] of zone.entries()) {
        if (pid === anchorId || dist < 2) continue;
        const p = this.sim.provById.get(pid);
        if (!p || !p.passable || p.isFloodedNow) continue;
        if (isChariot && p.chariot_forbidden && !p.is_official_road) continue;
        const angle = Math.atan2(p.centroid_200[1] - ap.centroid_200[1], p.centroid_200[0] - ap.centroid_200[0]);
        const ownedBonus = ownedAnchors.has(pid) ? 4 : 0;
        const outpostBonus = friendlyOutpostAnchors.has(pid) ? 14 : 0;
        let threatBonus = 0;
        if (activeNomads.length > 0 && p.centroid_200) {
          let minD = Infinity;
          for (const cp of activeNomads) {
            const d = Math.hypot(p.centroid_200[0] - cp.centroid_200[0], p.centroid_200[1] - cp.centroid_200[1]);
            if (d < minD) minD = d;
          }
          threatBonus = 24 / (minD + 2);
        } else if (activeBandits.length > 0 && p.centroid_200) {
          let minD = Infinity;
          for (const bp of activeBandits) {
            const d = Math.hypot(p.centroid_200[0] - bp.centroid_200[0], p.centroid_200[1] - bp.centroid_200[1]);
            if (d < minD) minD = d;
          }
          threatBonus = 18 / (minD + 2);
        } else {
          // 既无蛮族又无土匪：按官道与属邑分布巡防
          threatBonus = p.is_official_road ? 5 : 0;
        }
        const item = { id: pid, dist, score: dist + ownedBonus + outpostBonus + threatBonus, angle };
        if (p.is_official_road || friendlyOutpostAnchors.has(pid)) roadList.push(item);
        else fallbackList.push(item);
      }

      const pickSectorStops = (candidates, numSectors, preferRoadRoute = false) => {
        const buckets = Array.from({ length: numSectors }, () => []);
        for (const c of candidates) {
          const idx = Math.min(numSectors - 1, Math.max(0, Math.floor(((c.angle + Math.PI) / (Math.PI * 2)) * numSectors)));
          buckets[idx].push(c);
        }
        const chosen = [];
        for (const b of buckets) {
          if (!b.length) continue;
          b.sort((a, b2) => b2.score - a.score || b2.dist - a.dist);
          if (!preferRoadRoute) {
            for (let i = 0; i < Math.min(2, b.length); i++) {
              const cand = b[i];
              const path = this.findPathAStar(anchorId, cand.id, isChariot, {
                preferRoad: true,
                avoidTiles: foreignTiles,
                strictAvoid: true,
              });
              if (path.length > 0) {
                chosen.push({ id: cand.id, roadRatio: 0, roadSteps: 0, ownedBonus: cand.score - cand.dist });
                break;
              }
            }
            continue;
          }
          let bestStop = null;
          const sampleIndices = b.length <= 2 ? b.map((_, idx) => idx) : [0, Math.floor(b.length * 0.5)];
          const seenIdx = new Set();
          for (const i of sampleIndices) {
            if (seenIdx.has(i)) continue;
            seenIdx.add(i);
            const cand = b[i];
            const path = this.findPathAStar(anchorId, cand.id, isChariot, {
              preferRoad: true,
              avoidTiles: foreignTiles,
              strictAvoid: true,
            });
            if (path.length === 0) continue;
            let roadSteps = 0;
            for (let j = 0; j < path.length; j++) {
              if (this.sim.provById.get(path[j])?.is_official_road) roadSteps += 1;
            }
            const roadRatio = roadSteps / path.length;
            const lengthBonus = Math.min(18, path.length);
            const score = roadRatio * 200 + Math.min(18, roadSteps) * 4 + lengthBonus + (cand.score - cand.dist) * 2;
            if (!bestStop || score > bestStop.score) {
              bestStop = { id: cand.id, roadRatio, roadSteps, score };
            }
            if (roadRatio >= 0.45 && path.length >= 4) break;
          }
          if (bestStop) chosen.push(bestStop);
        }
        if (preferRoadRoute && chosen.length > 1) {
          chosen.sort((a, b) => b.roadRatio - a.roadRatio || b.roadSteps - a.roadSteps);
        }
        return chosen.map((x) => x.id);
      };

      let sectorStops = pickSectorStops(roadList, 6, true);
      if (sectorStops.length === 0) {
        sectorStops = pickSectorStops(fallbackList, 4, false);
      }

      const route = [anchorId];
      for (const stopId of sectorStops) {
        if (stopId !== anchorId) {
          route.push(stopId);
          if (sectorStops.length >= 2) route.push(anchorId);
        }
      }
      if (route.length >= 2 && route[route.length - 1] === anchorId) {
        route.pop();
      }
      const finalRoute = route.length >= 2 ? route : (sectorStops.length > 0 ? [anchorId, sectorStops[0]] : [anchorId]);
      this._patrolRouteCache.set(cacheKey, finalRoute);
      return [...finalRoute];
    }

    _buildSectorPatrolRoutes(settlement, polityKey, radius, sectorCount = 1, isChariot = false) {
      const count = Math.max(1, Math.min(4, Math.round(Number(sectorCount) || 1)));
      const fullLoop = this._buildRoadPatrolTargets(settlement, polityKey, radius, isChariot);
      if (count <= 1 || !settlement || !settlement.anchor_id) return [fullLoop];

      const r = Math.max(2, Math.round(Number(radius) || 14));
      const pKey = this._getPolityKeyForPatrol(polityKey || settlement.owner);
      const passVer = typeof this.sim.getPassabilityVersion === 'function' ? this.sim.getPassabilityVersion() : 0;
      const ownerSig = this._getPatrolOwnerSig();
      const cacheKey = `sec|${settlement.id}|${pKey}|${r}|${count}|${isChariot ? 1 : 0}|${passVer}|${ownerSig}`;
      if (!this._patrolRouteCache) this._patrolRouteCache = new Map();
      if (this._patrolRouteCache.has(cacheKey)) {
        return this._patrolRouteCache.get(cacheKey).map((arr) => [...arr]);
      }

      const anchorId = settlement.anchor_id;
      const ap = this.sim.provById.get(anchorId);
      if (!ap) return Array.from({ length: count }, () => [anchorId]);

      const uniqueStops = [];
      const seen = new Set();
      for (const pid of fullLoop) {
        if (pid !== anchorId && !seen.has(pid)) {
          seen.add(pid);
          uniqueStops.push(pid);
        }
      }

      if (uniqueStops.length < 2) {
        const zone = this._getSettlementPatrolZone(settlement, pKey, r, { avoidForeign: true });
        const extras = [];
        for (const [pid, dist] of zone.entries()) {
          if (pid === anchorId || dist < 3 || seen.has(pid)) continue;
          const p = this.sim.provById.get(pid);
          if (!p || !p.passable || p.isFloodedNow) continue;
          if (isChariot && p.chariot_forbidden && !p.is_official_road) continue;
          extras.push({ id: pid, score: (p.is_official_road ? 10 : 0) + dist });
        }
        extras.sort((a, b) => b.score - a.score);
        for (const ex of extras) {
          if (uniqueStops.length >= count * 2) break;
          seen.add(ex.id);
          uniqueStops.push(ex.id);
        }
      }

      if (uniqueStops.length === 0) {
        const emptyRoutes = Array.from({ length: count }, () => [anchorId]);
        this._patrolRouteCache.set(cacheKey, emptyRoutes);
        return emptyRoutes.map((arr) => [...arr]);
      }

      const sorted = uniqueStops
        .map((pid) => {
          const p = this.sim.provById.get(pid);
          const ang = p && p.centroid_200
            ? Math.atan2(p.centroid_200[1] - ap.centroid_200[1], p.centroid_200[0] - ap.centroid_200[0])
            : 0;
          return { pid, ang };
        })
        .sort((a, b) => a.ang - b.ang);

      const routes = [];
      for (let i = 0; i < count; i++) {
        const startIdx = Math.floor((i * sorted.length) / count);
        const endIdx = Math.max(startIdx + 1, Math.floor(((i + 1) * sorted.length) / count));
        const slice = sorted.slice(startIdx, endIdx).map((x) => x.pid);
        if (slice.length === 0) slice.push(sorted[i % sorted.length].pid);
        const chosen = slice.slice(0, 2);
        routes.push([anchorId, ...chosen, anchorId]);
      }

      this._patrolRouteCache.set(cacheKey, routes);
      return routes.map((arr) => [...arr]);
    }

    _assessPatrolThreats(unit, homeSettlement, patZone, visionRadius = 4, hostiles = [], opts = {}) {
      if (!unit || !hostiles || hostiles.length === 0) {
        return { outnumberedThreat: null, bestInterceptTarget: null };
      }
      const unitHp = Math.max(0, Number(unit.hp) || 0);
      const visZone = this.sim.bfsGraphDist([unit.provId], false, Math.max(1, visionRadius));
      const nearby = [];
      for (const e of hostiles) {
        if (!e || (e.hp ?? 0) <= 0 || e.deployedInCombatId || this.isActorInCombat(e.id)) continue;
        if (!patZone.has(e.provId) && !visZone.has(e.provId)) continue;
        nearby.push(e);
      }
      if (nearby.length === 0) {
        return { outnumberedThreat: null, bestInterceptTarget: null };
      }

      const unitP = this.sim.provById.get(unit.provId);
      const factionCounts = new Map();
      for (const h of hostiles) {
        const fk = h.faction || h.role || 'hostile';
        factionCounts.set(fk, (factionCounts.get(fk) || 0) + 1);
      }

      let outnumberedThreat = null;
      let bestThreatScore = Infinity;
      let bestInterceptTarget = null;
      let bestInterceptScore = Infinity;

      let interceptForeign = null;
      let interceptStrictAvoid = false;
      const conn = typeof this.sim.getDryConnectivity === 'function' ? this.sim.getDryConnectivity() : null;
      const compArr = conn ? (unit.chariot ? conn.chariotId : conn.footId) : null;
      const unitComp = compArr && unit.provId < compArr.length ? compArr[unit.provId] : -1;

      for (const e of nearby) {
        const fk = e.faction || e.role || 'hostile';
        let clusterHp = Math.max(0, Number(e.hp) || 0);
        let clusterCount = 1;
        if ((factionCounts.get(fk) || 0) > 1) {
          const clusterKey = `${e.provId}|${fk}`;
          let cached = opts.clusterCache ? opts.clusterCache.get(clusterKey) : null;
          if (!cached) {
            const clusterZone = this.sim.bfsGraphDist([e.provId], false, 3);
            let chp = 0;
            let ccnt = 0;
            for (const other of hostiles) {
              if (!other || (other.hp ?? 0) <= 0 || other.deployedInCombatId || this.isActorInCombat(other.id)) continue;
              if ((other.faction || other.role || 'hostile') !== fk) continue;
              if (!clusterZone.has(other.provId)) continue;
              chp += Math.max(0, Number(other.hp) || 0);
              ccnt += 1;
            }
            cached = { chp, ccnt };
            if (opts.clusterCache) opts.clusterCache.set(clusterKey, cached);
          }
          clusterHp = cached.chp;
          clusterCount = cached.ccnt;
        }
        const eP = this.sim.provById.get(e.provId);
        const pxDist = (unitP && eP)
          ? Math.hypot(eP.centroid_px[0] - unitP.centroid_px[0], eP.centroid_px[1] - unitP.centroid_px[1])
          : 0;
        if (clusterHp > unitHp) {
          const threatScore = pxDist - clusterHp * 2;
          if (!outnumberedThreat || threatScore < bestThreatScore) {
            bestThreatScore = threatScore;
            outnumberedThreat = { actor: e, clusterHp, clusterCount, name: e.name || '敌军' };
          }
          continue;
        }
        if (patZone.has(e.provId)) {
          if (unit.provId !== e.provId && compArr && unitComp >= 0 && e.provId < compArr.length && compArr[e.provId] !== unitComp) continue;
          if (!interceptForeign) {
            interceptForeign = this._getForeignTerritoryTilesForPatrol(
              unit.isPatrolGuard ? 'player' : (unit.faction || homeSettlement?.owner)
            );
            interceptStrictAvoid = !interceptForeign.has(unit.provId);
          }
          const path = unit.provId === e.provId ? [] : this.findPathAStar(unit.provId, e.provId, Boolean(unit.chariot), {
            preferRoad: true,
            avoidTiles: interceptForeign,
            strictAvoid: interceptStrictAvoid,
            avoidGoalToo: true,
          });
          if (unit.provId !== e.provId && path.length === 0) continue;
          const prioBonus = (opts.preferRoamingBandit && e.role === 'roaming_bandit') ? -1000 : 0;
          const score = (unit.provId === e.provId ? 0 : path.length) + prioBonus;
          if (score < bestInterceptScore) {
            bestInterceptScore = score;
            bestInterceptTarget = { actor: e, path };
          }
        }
      }
      return { outnumberedThreat, bestInterceptTarget };
    }

    isTownChariotEligible(town) {
      return Boolean(town && (town.tier || 1) >= 5);
    }

    _getAllStandingPatrolSpecs() {
      const mkChariot = (townId) => {
        const t = this.sim?.settlementById?.get(townId);
        return this.isTownChariotEligible(t);
      };
      return [
        {
          id: 'ai_jieyi_patrol', townId: 'cap_jieyi', faction: 'jieyi', name: '解邑巡防军',
          unitKey: mkChariot('cap_jieyi') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('cap_jieyi') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 82, chariot: mkChariot('cap_jieyi'), facing: -1, startSid: 'cap_jieyi',
        },
        {
          id: 'ai_quwo_patrol', townId: 'town_quwo', faction: 'quwo', name: '曲沃精锐',
          unitKey: mkChariot('town_quwo') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_quwo') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 90, chariot: mkChariot('town_quwo'), facing: -1, startSid: 'v_ruijin',
        },
        {
          id: 'ai_yi_patrol', townId: 'cap_yi', faction: 'jin_yi', name: '翼城宗军',
          unitKey: mkChariot('cap_yi') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('cap_yi') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 76, chariot: mkChariot('cap_yi'), facing: -1, startSid: 'cap_yi',
        },
        {
          id: 'ai_huo_patrol', townId: 'town_huo', faction: 'state_huo', name: '霍邑防戍兵',
          unitKey: mkChariot('town_huo') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_huo') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 80, chariot: mkChariot('town_huo'), facing: -1, startSid: 'town_huo',
        },
        {
          id: 'ai_yu_patrol', townId: 'town_yu', faction: 'state_yu', name: '虞邑渡口卫',
          unitKey: mkChariot('town_yu') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_yu') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 78, chariot: mkChariot('town_yu'), facing: 1, startSid: 'town_yu',
        },
        {
          id: 'ai_henei_patrol', townId: 'town_henei', faction: 'state_zhou', name: '河内温邑守卫',
          unitKey: mkChariot('town_henei') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_henei') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 80, chariot: mkChariot('town_henei'), facing: -1, startSid: 'town_henei',
        },
        {
          id: 'ai_qin_border_patrol', townId: 'town_qin_border', faction: 'state_qin', name: '彭衙秦戍',
          unitKey: mkChariot('town_qin_border') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_qin_border') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 84, chariot: mkChariot('town_qin_border'), facing: 1, startSid: 'town_qin_border',
        },
        {
          id: 'ai_guo_patrol', townId: 'town_guo', faction: 'state_guo', name: '上阳虢卫',
          unitKey: mkChariot('town_guo') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_guo') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 86, chariot: mkChariot('town_guo'), facing: -1, startSid: 'town_guo',
        },
        {
          id: 'ai_geng_patrol', townId: 'town_geng', faction: 'state_geng', name: '耿邑巡卒',
          unitKey: mkChariot('town_geng') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_geng') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 76, chariot: mkChariot('town_geng'), facing: -1, startSid: 'town_geng',
        },
        {
          id: 'ai_wei_patrol', townId: 'town_wei', faction: 'state_wei', name: '魏邑巡卒',
          unitKey: mkChariot('town_wei') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_wei') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 76, chariot: mkChariot('town_wei'), facing: 1, startSid: 'town_wei',
        },
        {
          id: 'ai_luoyi_guard', townId: 'cap_luoyi', faction: 'state_zhou', name: '王城禁卫',
          unitKey: mkChariot('cap_luoyi') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('cap_luoyi') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 90, chariot: mkChariot('cap_luoyi'), facing: 1, startSid: 'cap_luoyi',
        },
        {
          id: 'ai_liang_patrol', townId: 'town_liang', faction: 'state_liang', name: '少梁巡部',
          unitKey: mkChariot('town_liang') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_liang') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 78, chariot: mkChariot('town_liang'), facing: 1, startSid: 'town_liang',
        },
        {
          id: 'ai_rui_patrol', townId: 'town_rui', faction: 'state_rui', name: '大荔巡部',
          unitKey: mkChariot('town_rui') ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: mkChariot('town_rui') ? 'unit_chariot' : 'unit_inf_bronze',
          morale: 76, chariot: mkChariot('town_rui'), facing: 1, startSid: 'town_rui',
        },
      ];
    }

    _computeStandingPatrolHp(town, spec) {
      // 常备巡军直接沿用按人口计算的巡防上限，解除固定折算比例与征召倍率联动
      const cap = this.sim.getPatrolGuardCapForHouseholds(town?.households || 0);
      return Math.max(10, cap);
    }

    _getTownPatrolDivisionPlan(town, totalHp, spec) {
      const tier = Number(town?.tier) || 4;
      if (tier < 5 || totalHp < 55) {
        return { gateReserve: 0, squadCount: 1, squadHps: [totalHp], sectorCount: 1, sectorOffset: 0 };
      }
      const reserveRatio = tier >= 6 ? 0.35 : (town.id === 'town_yu' ? 0.30 : 0.35);
      const gateReserve = Math.round(totalHp * reserveRatio);
      const fieldPool = Math.max(20, totalHp - gateReserve);
      let squadCount = 2;
      if (tier >= 6 && totalHp >= 120) squadCount = 3;
      else if (tier === 5 && totalHp >= 180) squadCount = 3;
      const baseHp = Math.max(12, Math.floor(fieldPool / squadCount));
      let rem = Math.max(0, fieldPool - baseHp * squadCount);
      const squadHps = [];
      for (let i = 0; i < squadCount; i++) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        squadHps.push(baseHp + extra);
      }
      return { gateReserve, squadCount, squadHps, sectorCount: squadCount, sectorOffset: 0 };
    }

    _spawnStandingPatrolSquads(town, spec, opts = {}) {
      const totalHp = this._computeStandingPatrolHp(town, spec);
      const plan = this._getTownPatrolDivisionPlan(town, totalHp, spec);
      // 同一常备巡防的驻守（城门留守）与野战分队分别计账，禁止重复累加
      town.gateGarrisonMaxHp = plan.gateReserve;
      if (!(opts.preserveGate && Number.isFinite(town.gateGarrisonHp))) {
        town.gateGarrisonHp = plan.gateReserve;
      }
      const radius = this.sim.getPatrolRadiusForSettlement(town);
      const sectorRoutes = this._buildSectorPatrolRoutes(town, spec.faction, radius, plan.sectorCount, spec.chariot);
      const dirLabels = ['东路', '南路', '西路', '北路'];
      const created = [];
      for (let i = 0; i < plan.squadCount; i++) {
        const actorId = i === 0 ? spec.id : `${spec.id}_s${i + 1}`;
        if (this.actors.some((a) => a.id === actorId)) continue;
        const secIdx = (plan.sectorOffset + i) % sectorRoutes.length;
        const targets = sectorRoutes[secIdx] || [town.anchor_id];
        const hp = plan.squadHps[i];
        const startProv = (i === 0 && opts.startProvOverride)
          ? opts.startProvOverride
          : (targets.length >= 2 && i > 0 ? targets[1] : town.anchor_id);
        const squadName = plan.squadCount > 1 ? `${spec.name}·${dirLabels[i % dirLabels.length]}` : spec.name;
        const unit = {
          id: actorId,
          name: squadName,
          faction: spec.faction,
          role: 'patrol',
          sourceSettlementId: spec.townId,
          homeSettlementId: spec.townId,
          patrolSpecId: spec.id,
          patrolSectorIdx: secIdx,
          patrolSectorCount: plan.sectorCount,
          unitKey: spec.unitKey,
          spriteType: spec.spriteType,
          provId: startProv,
          hp,
          maxHp: hp,
          morale: spec.morale,
          maxMorale: spec.morale,
          chariot: spec.chariot,
          ambush: false,
          ambushDaysLeft: 0,
          ambushMoving: false,
          facing: spec.facing,
          path: [],
          stepProgress: 0,
          patrolTargets: targets.length >= 2 ? targets : [town.anchor_id],
          patrolIdx: i === 0 && opts.patrolIdxOverride ? opts.patrolIdxOverride : 0,
          patrolRouteRadius: radius,
        };
        this.actors.push(unit);
        created.push(unit);
      }
      return created;
    }

    _assignNextPatrolPath(a) {
      if (!a.patrolTargets || a.patrolTargets.length < 2) return;
      const isTownPatrol = Boolean(a.isPatrolGuard || a.role === 'patrol');
      const passVer = isTownPatrol && typeof this.sim.getPassabilityVersion === 'function' ? this.sim.getPassabilityVersion() : 0;
      const foreignTiles = isTownPatrol
        ? this._getForeignTerritoryTilesForPatrol(a.isPatrolGuard ? 'player' : a.faction)
        : null;
      const pathOpts = isTownPatrol
        ? {
            preferRoad: true,
            avoidTiles: foreignTiles,
            strictAvoid: !foreignTiles.has(a.provId),
            avoidGoalToo: true,
            maxExpand: this.sim.floodActive ? 600 : 1200,
          }
        : null;
      const tryTargets = () => {
        const conn = typeof this.sim.getDryConnectivity === 'function' ? this.sim.getDryConnectivity() : null;
        const compArr = conn ? (a.chariot ? conn.chariotId : conn.footId) : null;
        const srcComp = compArr && a.provId < compArr.length ? compArr[a.provId] : -1;
        for (let tries = 0; tries < a.patrolTargets.length; tries++) {
          const nextTarget = a.patrolTargets[a.patrolIdx % a.patrolTargets.length];
          a.patrolIdx = (a.patrolIdx + 1) % a.patrolTargets.length;
          if (!nextTarget || nextTarget === a.provId) continue;
          if (pathOpts?.strictAvoid && foreignTiles.has(nextTarget)) continue;
          if (compArr && srcComp >= 0 && nextTarget < compArr.length && compArr[nextTarget] !== srcComp) continue;
          const p = this.findPathAStar(a.provId, nextTarget, a.chariot, pathOpts);
          if (p.length > 0) {
            a.path = p;
            this._updateActorFacing(a);
            return true;
          }
        }
        return false;
      };
      const rebuildTownTargets = () => {
        const homeSid = a.isPatrolGuard ? this.sim.playerSettlementId : a.sourceSettlementId;
        const homeTown = homeSid ? this.sim.settlementById.get(homeSid) : null;
        if (!homeTown || homeTown.is_reserved_slot) return false;
        const polityKey = a.isPatrolGuard ? 'player' : a.faction;
        const radius = this.sim.getPatrolRadiusForSettlement(homeTown);
        const secCount = Math.max(1, Number(a.patrolSectorCount) || 1);
        const secIdx = Math.max(0, Number(a.patrolSectorIdx) || 0);
        const rebuilt = secCount > 1
          ? (this._buildSectorPatrolRoutes(homeTown, polityKey, radius, secCount, Boolean(a.chariot))[secIdx % secCount] || [])
          : this._buildRoadPatrolTargets(homeTown, polityKey, radius, Boolean(a.chariot));
        a.patrolRouteConnVer = passVer;
        if (rebuilt.length >= 2) {
          a.patrolTargets = rebuilt;
          a.patrolIdx = 0;
          a.patrolRouteRadius = radius;
          return true;
        }
        return false;
      };
      if (isTownPatrol && a.patrolRouteConnVer !== undefined && a.patrolRouteConnVer !== passVer) {
        if (rebuildTownTargets() && tryTargets()) return;
      } else if (tryTargets()) {
        return;
      }
      if (isTownPatrol) {
        if (a._patrolRebuildFailVer === passVer) return;
        if (rebuildTownTargets() && tryTargets()) return;
        a._patrolRebuildFailVer = passVer;
      }
    }

    applyPlayerCustomPatrolRoute() {
      if (this._patrolRouteCache) this._patrolRouteCache.clear();
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!ps) return false;
      const radius = typeof this.sim.getPatrolBaseRadius === 'function'
        ? this.sim.getPatrolBaseRadius()
        : (this.sim.patrolBaseOutpostId ? 12 : this.sim.getPatrolRadiusForSettlement(ps));
      const targets = this._buildRoadPatrolTargets(ps, 'player', radius, false);
      const guards = this.actors.filter((a) => a.isPatrolGuard && (a.hp ?? 0) > 0);
      for (const g of guards) {
        g.patrolTargets = targets.length >= 2 ? [...targets] : [this.sim.getPatrolBaseAnchorId() || ps.anchor_id];
        g.patrolIdx = 0;
        g.patrolRouteRadius = radius;
        if ((g.patrolMode || 'patrol') !== 'campaign') {
          this._assignNextPatrolPath(g);
        }
      }
      return true;
    }

    getPatrolRouteDisplayPoints(settlementOrActor) {
      if (!settlementOrActor) return [];
      if (Array.isArray(settlementOrActor.patrolTargets) && settlementOrActor.patrolTargets.length >= 2) {
        return [...settlementOrActor.patrolTargets];
      }
      const sid = typeof settlementOrActor === 'string' ? settlementOrActor : settlementOrActor.id;
      const s = sid ? this.sim.settlementById.get(sid) : null;
      if (!s || s.is_reserved_slot) return [];
      const livePatrol = this.actors.find((a) => (
        (a.hp ?? 0) > 0
        && ((s.id === this.sim.playerSettlementId && a.isPatrolGuard)
          || (a.role === 'patrol' && a.sourceSettlementId === s.id))
        && Array.isArray(a.patrolTargets) && a.patrolTargets.length >= 2
      ));
      if (livePatrol) return [...livePatrol.patrolTargets];
      if ((s.tier || 1) >= 4 || this.sim.isOriginalMajorCapital(s) || this.sim.isOriginalMajorTown(s)) {
        const pKey = s.id === this.sim.playerSettlementId ? 'player' : (s.owner || 'neutral');
        const radius = this.sim.getPatrolRadiusForSettlement(s);
        return this._buildRoadPatrolTargets(s, pKey, radius, false);
      }
      return [];
    }

    mobilizeFromOutpost(outpostId, count = null) {
      const op = (this.sim.getPlayerOutposts?.() || []).find((o) => o.id === outpostId);
      if (!op) return { ok: false, msg: '未找到指定我方前哨。' };
      const avail = Math.max(0, Math.round(op.garrisonMen || 0));
      const men = count == null ? avail : Math.min(avail, Math.max(1, Math.round(Number(count) || 0)));
      if (men <= 0) return { ok: false, msg: `「${op.name}」当前无驻扎征召兵可拉出。` };
      const army = this.mobilizeMilitia(op.anchor_id, men, false, {
        sourceSettlementId: this.sim.playerSettlementId,
        originSettlementId: this.sim.playerSettlementId,
        customName: `${op.name}戍军`,
        keepPos: true,
        separate: true,
      });
      if (!army) {
        return { ok: false, msg: '本邑可征兵额已满，前哨驻军暂无法拉出成编。' };
      }
      const actualMen = Math.max(1, Math.min(avail, Math.round(army.hp || men)));
      op.garrisonMen = Math.max(0, avail - actualMen);
      this.sim.pushEvent(`【前哨出兵】自「${op.name}」就地拉出 ${actualMen} 名戍军成编出征（前哨余驻 ${op.garrisonMen} 人）！`);
      return { ok: true, army, men: actualMen };
    }

    _outpostReliefRoute(from, to, range = 3) {
      if (this.sim.provById.get(from)?.isFloodedNow) return null;
      const paths = new Map([[from, []]]);
      const queue = [from];
      for (const id of queue) {
        const path = paths.get(id);
        if (id === to) return path;
        if (path.length >= range) continue;
        for (const edge of this.sim.provById.get(id)?.neighbors || []) {
          if (paths.has(edge.id) || !this._canCrossDryEdge(id, edge.id)) continue;
          paths.set(edge.id, [...path, edge.id]);
          queue.push(edge.id);
        }
      }
      return null;
    }

    _outpostReliefRoutes(site) {
      const protector = this.sim.getNominalProtector(site);
      if (!protector) return [];
      const routes = [];
      for (const op of this.sim.frontierOutposts || []) {
        const home = this.sim.settlementById.get(op.homeSettlementId);
        if (!home || home.owner !== op.owner || this.sim.getProtectionSponsorKey(home) !== protector.key) continue;
        if (this.getCombatAtProv(op.anchor_id)?.enemy.outpostId === op.id) continue;
        const path = this._outpostReliefRoute(op.anchor_id, site.anchor_id, op.alertRadius || 3);
        if (!path) continue;
        const days = this._estimateActorEtaDays({ provId: op.anchor_id, path, unitKey: 'unit_inf_bronze' });
        routes.push({ op, home, path, days });
      }
      return routes.sort((a, b) => a.days - b.days || b.op.garrisonMen - a.op.garrisonMen);
    }

    getVillageOutpostSupport(site) {
      if (this.actors.some((a) => a.role === 'outpost_relief' && !a.returningOutpost
        && a.reliefSiteId === site.id && a.reliefSiteUid === site.entityUid)) return '前哨已派队驰援';
      const ready = this._outpostReliefRoutes(site).find(({ op }) => op.garrisonMen > 0);
      return ready ? ready.op.name + '可驰援' : '暂无驻军可驰援';
    }

    _outpostThreatSite(threat) {
      if (threat.role === 'nomad_raider') {
        const expedition = this.sim.nomadExpeditions.find((e) => e.id === threat.nomadExpeditionId);
        if (expedition) {
          const site = this.sim.settlementById.get(expedition.goal.id);
          return expedition.phase === 'march' && expedition.goal.kind === 'settlement'
            && site?.entityUid === expedition.goal.uid ? site : null;
        }
        if (threat.nomadState !== 'raiding' || threat.royalRaid) return null;
      }
      const war = threat.historicalWarId && this.sim.warLedger?.find(threat.historicalWarId);
      if (war?.status === 'active') {
        const goal = war.targets.find((target) => target.id === threat.assignedTargetId && target.state === 'pending');
        const site = this.sim.settlementById.get(goal?.id);
        if (site && goal.uid === site.entityUid && threat.path?.at(-1) === site.anchor_id) return site;
      }
      if (threat.role === 'bandit_raider' && threat.banditState !== 'raiding') return null;
      const siteId = threat.role === 'roaming_bandit' ? threat.banditTargetId
        : threat.targetAttackSettlementId || threat.targetSettlementId;
      const site = this.sim.settlementById.get(siteId);
      const uid = threat.banditTargetUid ?? threat.targetSettlementUid;
      return uid != null && (site?.entityUid || site?.id) !== uid ? null : site;
    }

    _sendOutpostRelief(site, threat) {
      const protector = this.sim.getNominalProtector(site);
      if (!protector || site.households <= 0 || threat.hp <= 0 || protector.seat.owner === threat.faction) return;
      if (this.actors.some((a) => a.role === 'outpost_relief' && !a.returningOutpost && a.reliefSiteUid === site.entityUid)) return;
      const eta = threat.provId === site.anchor_id ? 0 : this._estimateActorEtaDays(threat);
      const option = this._outpostReliefRoutes(site).find(({ op, days }) => op.garrisonMen > 0 && (days === 0 || days < eta)
        && !this.actors.some((a) => a.id === 'outpost_relief_' + op.id));
      if (!option) return;
      const { op, home, path } = option;
      const men = op.garrisonMen;
      op.garrisonMen = 0;
      const unit = {
        id: 'outpost_relief_' + op.id, name: op.name + '戍援', role: 'outpost_relief', faction: op.owner,
        unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', hp: men, maxHp: men, morale: 75, maxMorale: 75,
        provId: op.anchor_id, pos_px: [...this.sim.provById.get(op.anchor_id).centroid_px],
        path, stepProgress: 0, facing: 1, sourceSettlementId: home.id, reliefOutpostId: op.id,
        reliefSiteId: site.id, reliefSiteUid: site.entityUid, reliefThreatId: threat.id,
      };
      this.assignActorDutyTask(unit, { type: 'outpost_relief', taskId: `outpost_relief_${op.id}_${site.id}`, originId: home.id, outpostId: op.id, men });
      this.actors.push(unit);
      if (site.discoveredByPlayer || op.owner === 'player') this.sim.pushEvent(`【前哨驰援】${op.name}遣 ${men} 人赴${site.name}守村。`);
    }

    _stepOutpostRelief() {
      for (const threat of [...this.actors]) {
        if (threat.hp <= 0 || threat.deployedInCombatId || !['nomad_raider', 'bandit_raider', 'roaming_bandit', 'mercenary_raider',
          'player_army', 'historical_army', 'hostile', 'town_purge'].includes(threat.role)) continue;
        this._sendOutpostRelief(this._outpostThreatSite(threat), threat);
      }
    }

    _getArrivedOutpostRelief(site, threat) {
      this._sendOutpostRelief(site, threat);
      const protector = this.sim.getNominalProtector(site);
      return protector && this.actors.find((a) => a.role === 'outpost_relief' && !a.returningOutpost && a.hp > 0
        && a.reliefSiteUid === site.entityUid && a.provId === site.anchor_id && !this.isActorInCombat(a.id)
        && this.sim.getProtectionSponsorKey(this.sim.settlementById.get(a.sourceSettlementId)) === protector.key);
    }

    _returnOutpostRelief(unit, liveHp = unit.hp) {
      unit.hp = Math.max(0, liveHp);
      unit.deployedInCombatId = null;
      unit.returningOutpost = true;
      unit.path = [];
      unit.stepProgress = 0;
      this._stepOutpostReliefUnit(unit);
    }

    _stepOutpostReliefUnit(unit) {
      const op = this.sim.frontierOutposts.find((p) => p.id === unit.reliefOutpostId && p.owner === unit.faction);
      if (!op || unit.hp <= 0) {
        this._removeActor(unit.id);
        return;
      }
      if (!unit.returningOutpost) {
        const threat = this.actors.find((a) => a.id === unit.reliefThreatId && a.hp > 0);
        const site = this.sim.settlementById.get(unit.reliefSiteId);
        if (!threat || this._outpostThreatSite(threat) !== site || site?.entityUid !== unit.reliefSiteUid
          || this.sim.getNominalProtector(site)?.key !== this.sim.getProtectionSponsorKey(this.sim.settlementById.get(unit.sourceSettlementId))) {
          this._returnOutpostRelief(unit);
          return;
        }
        if (!unit.path.length && unit.provId !== site.anchor_id) {
          unit.path = this._outpostReliefRoute(unit.provId, site.anchor_id, op.alertRadius || 3) || [];
          if (!unit.path.length) this._returnOutpostRelief(unit);
        }
        return;
      }
      if (unit.provId === op.anchor_id) {
        if (unit.dutyTask && !unit.dutyTask.released) {
          this.releaseActorDutyTask(unit, { survivingMen: unit.hp, refillOutpost: true });
        } else if (!unit.dutyTask) {
          op.garrisonMen = Math.min(op.maxGarrison || Infinity, op.garrisonMen + unit.hp);
        }
        this._removeActor(unit.id);
      } else if (!unit.path.length) {
        unit.path = this.findPathAStar(unit.provId, op.anchor_id, false);
      }
    }

    _interceptProtectedRaid(threat, site) {
      const unit = this._getArrivedOutpostRelief(site, threat);
      if (!unit) return false;
      const enemyLoss = Math.min(threat.hp, Math.max(1, Math.round(unit.hp * 0.7)));
      const guardLoss = Math.min(unit.hp, Math.max(1, Math.round(threat.hp * 0.2)));
      threat.hp -= enemyLoss;
      this._returnOutpostRelief(unit, unit.hp - guardLoss);
      const repelled = threat.hp <= Math.max(5, Math.round((threat.maxHp || 20) * 0.35));
      if (site.discoveredByPlayer || unit.faction === 'player') {
        this.sim.pushEvent(`【前哨协防】${unit.name}于${site.name}${repelled ? '击退' : '阻击'}${threat.name}，戍军损 ${guardLoss}，敌军损 ${enemyLoss}。`);
      }
      return repelled;
    }

    _checkOutpostInterception(raider) {
      const isActiveMerc = raider?.role === 'mercenary_raider' && raider.mercState !== 'returning';
      if (!raider || (raider.hp ?? 0) <= 0 || (!isActiveMerc && raider.nomadState !== 'raiding')) return false;
      const outposts = this.sim.frontierOutposts || [];
      if (outposts.length === 0) return false;
      const nowDay = this.sim.totalDays || 1;
      for (const op of outposts) {
        if (!op || (op.garrisonMen || 0) < 6 || !op.anchor_id) continue;
        if (this.getCombatAtProv(op.anchor_id)?.enemy.outpostId === op.id) continue;
        const target = this.sim.settlementById.get(raider.targetSettlementId);
        if (target?.anchor_id === raider.provId) continue;
        if (isActiveMerc && op.owner === 'player') continue;
        if ((op._lastInterceptDay || 0) === nowDay) continue;
        const dMap = this.sim.bfsGraphDist([op.anchor_id], false, op.alertRadius || 3);
        if (!dMap.has(raider.provId)) continue;
        op._lastInterceptDay = nowDay;
        const dmg = Math.min(raider.hp, Math.max(4, Math.round(op.garrisonMen * 0.45)));
        const opLoss = Math.min(Math.max(1, Math.floor(op.garrisonMen * 0.25)), Math.max(1, Math.round(dmg * 0.25)));
        raider.hp = Math.max(0, raider.hp - dmg);
        op.garrisonMen = Math.max(0, op.garrisonMen - opLoss);
        // 示警并引主城巡逻队合围
        const parentTown = op.homeSettlementId ? this.sim.settlementById.get(op.homeSettlementId) : null;
        if (parentTown) this._raiseTownBeaconAlert?.(parentTown, raider);
        if (raider.hp <= 6 || raider.hp < (raider.maxHp || 20) * 0.4) {
          const camp = (this.sim.nomadCamps || []).find((c) => c.id === raider.sourceCampId);
          this.sim.pushEvent(`【前哨截退蛮骑】「${op.name}」戍卒迎击 ${raider.name}，斩伤 ${dmg} 骑（戍卒损 ${opLoss}），迫其溃退返营！`);
          if (!isActiveMerc && typeof this.sim.recordFrontierNomadOutcome === 'function') {
            this.sim.recordFrontierNomadOutcome(this.sim.getNomadFrontierRegion(camp), { kind: 'repel', raidId: raider.id, campId: camp?.id || null });
          }
          if (isActiveMerc) {
            this._resolveMercCaptiveIntel(raider, target || parentTown, raider.hp <= 0 ? 'wiped' : 'rout', raider.hp > 0);
            if (raider.hp <= 0) this._removeActor(raider.id);
            else this._returnMercRaider(raider, camp);
          } else if (raider.hp <= 0) {
            this._removeActor(raider.id);
          } else {
            this._returnNomadRaider(raider, camp);
          }
          return true;
        }
        this.sim.pushEvent(`【前哨阻击】「${op.name}」戍卒在隘口阻击 ${raider.name}（伤敌 ${dmg} 骑，戍卒损 ${opLoss}）并举烽示警！`);
        return true;
      }
      return false;
    }

    canAttackOutpost(outpostId, actorId = null) {
      const outpost = this.sim.frontierOutposts.find((op) => op.id === outpostId);
      if (this.sim.phase !== 'playing' || !outpost || !this.sim.isExplored(outpost.anchor_id)) {
        return { ok: false, msg: '此前哨已不存在或尚未探明。' };
      }
      if (!this.sim.isOutpostHostileToPlayer(outpost)) return { ok: false, msg: '需先与所属势力交战方可拔除。' };
      if (this.getCombatAtProv(outpost.anchor_id)?.enemy.outpostId === outpost.id) {
        return { ok: false, msg: '我军正在攻拔此哨。' };
      }
      const group = this.selectedCorpsId || this.selectedCommanderId;
      const chosen = actorId || this.selectedActorId;
      const candidates = actorId || (!group && chosen)
        ? this.actors.filter((a) => a.id === chosen)
        : group ? this.getCommanderArmies(group) : this.actors;
      const armies = candidates.filter((a) => a.faction === 'player' && a.role === 'player_army' && a.hp > 0
        && !a.campaignId && !a.isPatrolGuard && !this._isAllianceUnitLocked(a) && !a.deployedInCombatId && !this.isActorInCombat(a.id));
      if (!armies.length) return { ok: false, msg: '须选择一支可调遣且未交战的军队。' };
      if (this.sim.provById.get(outpost.anchor_id)?.isFloodedNow) return { ok: false, msg: '前哨所在处正遭水淹。' };
      for (const army of armies) {
        const path = this.findPathAStar(army.provId, outpost.anchor_id, this._actorHasChariot(army));
        if (path.length || army.provId === outpost.anchor_id) return { ok: true, outpost, army, path };
      }
      return { ok: false, msg: '我军没有可通往此前哨的路线。' };
    }

    orderAttackOutpost(outpostId, actorId = null) {
      const check = this.canAttackOutpost(outpostId, actorId);
      if (!check.ok) return check;
      const { outpost, army, path } = check;
      const march = this.orderMove(army.id, outpost.anchor_id, { singleOnly: true, precomputedPath: path, quiet: true });
      if (!march.ok) return { ok: false, msg: march.reason };
      army.targetOutpostId = outpost.id;
      this.sim.pushEvent(`【前哨军令】${army.name}奉命拔除【${outpost.name}】。`);
      this._stepOutpostAssault(army);
      return { ...march, outpost };
    }

    _stepOutpostAssault(army) {
      const outpost = this.sim.frontierOutposts.find((op) => op.id === army.targetOutpostId);
      if (!this.sim.isOutpostHostileToPlayer(outpost)) {
        this._clearOutpostAssaultOrder(army);
        this.sim.pushEvent(`【前哨军令取消】${army.name}的目标已失效或停战。`);
        return;
      }
      if (army.provId !== outpost.anchor_id) {
        if (!army.path.length) army.path = this.findPathAStar(army.provId, outpost.anchor_id, this._actorHasChariot(army));
        return;
      }
      if (this.sim.provById.get(army.provId)?.isFloodedNow || this.getCombatAtProv(army.provId)) return;
      if (outpost.garrisonMen <= 0) {
        // 同格敌军必须先由普通野战处理，空哨不会绕过敌方部队。
        if (this.actors.some((a) => a.provId === army.provId && this._isFieldHostileActor(a)
          && !(['roaming_bandit', 'bandit_raider'].includes(a.role) && this._banditKeepsPeaceWithPlayer(a)))) return;
        this._demolishEnemyOutpost(outpost, true);
        return;
      }
      const defender = {
        id: 'outpost_garrison_' + outpost.id, name: outpost.name + '守军', role: 'outpost_garrison',
        faction: outpost.owner, outpostId: outpost.id, sourceSettlementId: outpost.homeSettlementId,
        unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', provId: outpost.anchor_id,
        hp: outpost.garrisonMen, maxHp: outpost.garrisonMen, morale: 72, maxMorale: 72, fortMult: 1.18,
        path: [], stepProgress: 0, facing: -1,
      };
      this.actors.push(defender);
      if (this._startCombat(army, defender, { _fromStep: true })) {
        this._clearOutpostAssaultOrder(army);
      } else {
        this._removeActor(defender.id);
      }
    }

    _demolishEnemyOutpost(outpost, wasEmpty) {
      if (!this.sim.isOutpostHostileToPlayer(outpost)) return false;
      const msg = wasEmpty ? `我军捣毁敌方空哨【${outpost.name}】` : `我军击破守军并拆除【${outpost.name}】`;
      if (!this.sim.removeFrontierOutpost(outpost.id, `【拔除敌哨】${msg}，缴获 15 木石、10 财！`)) return false;
      this.sim.resources.wood += 15;
      this.sim.resources.wealth += 10;
      return true;
    }

    _clearOutpostAssaultOrder(army) {
      delete army.targetOutpostId;
      army.path = [];
      army.stepProgress = 0;
      army.orderStatusText = '';
    }

    onFrontierOutpostRemoved(outpost) {
      this._patrolZoneCache.clear();
      this._patrolRouteCache.clear();
      for (const army of this.actors) {
        if (army.targetOutpostId === outpost.id) this._clearOutpostAssaultOrder(army);
      }
      this._removeActorsWhere((a) => a.role === 'outpost_relief' && a.reliefOutpostId === outpost.id && !this.isActorInCombat(a.id));
    }

    _removeActor(actorOrId) {
      const id = typeof actorOrId === 'string' ? actorOrId : actorOrId?.id;
      if (!id) return false;
      const removedObj = this.actors.find((it) => it.id === id) || null;
      const before = this.actors.length;
      this.actors = this.actors.filter((it) => it.id !== id);
      if (this.actors.length === before) return false;
      if (removedObj?.nomadDeployed || removedObj?.nomadCaptives?.length) this._settleRemovedNomadRaider(removedObj);
      if (removedObj?.dutyTask && !removedObj.dutyTask.released) {
        removedObj.dutyTask.released = true;
        removedObj.dutyTask.refilled = true;
      }
      this.sim.releaseRefugeeTerritory(id);
      if (this.selectedActorId === id) this.selectedActorId = null;
      if (removedObj && removedObj.role === 'player_army') {
        this._vacateCorpsLeaderIfEmpty(this._getDefaultCorpsIdForActor(removedObj));
      }
      if (this.pendingThreat && this.pendingThreat.enemy?.id === id) this.pendingThreat = null;
      for (const other of this.actors) {
        if (other.interceptTargetId === id) other.interceptTargetId = null;
        if (other.reportedEnemyId === id) other.reportedEnemyId = null;
        if (other.monitoredEnemyId === id) other.monitoredEnemyId = null;
      }
      return true;
    }

    _removeActorsWhere(pred) {
      const removedIds = new Set();
      const removedCorps = new Set();
      this.actors = this.actors.filter((a) => {
        if (pred(a)) {
          removedIds.add(a.id);
          this.sim.releaseRefugeeTerritory(a.id);
          if (a.role === 'player_army') removedCorps.add(this._getDefaultCorpsIdForActor(a));
          return false;
        }
        return true;
      });
      if (removedIds.size > 0) {
        if (removedIds.has(this.selectedActorId)) this.selectedActorId = null;
        for (const cid of removedCorps) this._vacateCorpsLeaderIfEmpty(cid);
        if (this.pendingThreat && removedIds.has(this.pendingThreat.enemy?.id)) this.pendingThreat = null;
        for (const other of this.actors) {
          if (other.interceptTargetId && removedIds.has(other.interceptTargetId)) other.interceptTargetId = null;
          if (other.reportedEnemyId && removedIds.has(other.reportedEnemyId)) other.reportedEnemyId = null;
          if (other.monitoredEnemyId && removedIds.has(other.monitoredEnemyId)) other.monitoredEnemyId = null;
        }
      }
      return removedIds;
    }

    _createHunterScout(settlement, initialProvId = null) {
      if (!settlement) return null;
      const id = settlement.owner === 'player' || settlement.owner === 'player_bandit'
        ? 'player_hunter_scout'
        : `hunter_${settlement.id}`;
      const existing = this.actors.find((a) => a.id === id);
      if (existing) return existing;

      const faction = settlement.owner === 'player_bandit' ? 'player' : settlement.owner;
      const anchorId = settlement.anchor_id;
      const anchorP = this.sim.provById.get(anchorId);
      // 择一临近外缘地块作为猎户常规巡边点
      let outerTile = null;
      if (anchorP) {
        for (const nb of anchorP.neighbors) {
          if (nb.crossing === 'river') continue;
          const np = this.sim.provById.get(nb.id);
          if (np && np.passable) {
            outerTile = np.id;
            if (!settlement.tiles.includes(np.id)) break;
          }
        }
      }
      const startId = initialProvId || outerTile || anchorId;
      const scout = {
        id,
        name: `${settlement.name}猎户斥候`,
        faction,
        role: 'hunter_scout',
        unitKey: 'unit_militia_wood',
        spriteType: 'unit_militia_wood',
        provId: startId,
        hp: 4,
        maxHp: 4,
        morale: 65,
        maxMorale: 65,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        scoutRange: 4,
        homeSettlementId: settlement.id,
        protectorTownId: 'cap_jieyi',
        scoutState: 'patrolling',
        reportBadge: null,
        reportedEnemyId: null,
        path: [],
        stepProgress: 0,
        patrolTargets: outerTile && outerTile !== anchorId ? [anchorId, outerTile] : [anchorId],
        patrolIdx: 0,
      };
      this._assignNextPatrolPath(scout);
      this.actors.push(scout);
      return scout;
    }

    ensureVillageHunterScout(settlementId) {
      const s = this.sim.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot) return null;
      if (s.owner === 'player' || s.owner === 'player_bandit') {
        return this.ensurePlayerStarterScout();
      }
      return this._createHunterScout(s);
    }

    ensurePlayerStarterScout() {
      if ((this.sim.labor?.recon || 0) <= 0) return null;
      const list = this.syncPlayerReconUnits({ quiet: true });
      return list[0] || null;
    }

    syncPlayerReconTier(quiet = false) {
      const list = this.syncPlayerReconUnits({ quiet });
      return list[0] || null;
    }

    _matchSourceSid(originSid, targetSid) {
      if (!originSid || !targetSid) return false;
      const normOrigin = String(originSid).replace(/(_split)+$/, '');
      const isTargetMain = targetSid === 'player_main' || targetSid === this.sim.playerSettlementId;
      if (isTargetMain) {
        return normOrigin === 'player_main'
          || normOrigin === 'player'
          || normOrigin === 'player_split'
          || (this.sim.playerSettlementId && normOrigin === this.sim.playerSettlementId);
      }
      return normOrigin === targetSid;
    }

    _normalizeOriginSid(rawSid) {
      const cleaned = String(rawSid || 'player_main').replace(/(_split)+$/, '');
      if (!cleaned || cleaned === 'player' || cleaned === 'player_main' || cleaned === 'player_split'
          || (this.sim.playerSettlementId && cleaned === this.sim.playerSettlementId)) {
        return 'player_main';
      }
      return cleaned;
    }

    _rebalanceOriginBreakdownToHp(u, targetHpOverride = null) {
      const targetHp = Math.max(0, Math.round(Number(targetHpOverride ?? u?.hp) || 0));
      if (!u) return {};
      const fallbackSid = this._normalizeOriginSid(u.originSettlementId || u.sourceSettlementId || 'player_main');
      if (targetHp <= 0) {
        u.originBreakdown = {};
        return {};
      }
      const raw = (u.originBreakdown && typeof u.originBreakdown === 'object') ? u.originBreakdown : null;
      const entries = raw
        ? Object.entries(raw)
            .map(([k, v]) => [this._normalizeOriginSid(k), Math.max(0, Number(v) || 0)])
            .filter(([, v]) => v > 0)
        : [];
      if (entries.length === 0) {
        const single = { [fallbackSid]: targetHp };
        u.originBreakdown = single;
        return { ...single };
      }
      // 合并重复归一化 key
      const merged = new Map();
      for (const [k, v] of entries) merged.set(k, (merged.get(k) || 0) + v);
      const list = Array.from(merged.entries());
      const curSum = list.reduce((s, [, v]) => s + v, 0);
      if (curSum === targetHp) {
        const out = Object.fromEntries(list);
        u.originBreakdown = out;
        return { ...out };
      }
      // 按比例同步分摊战损/变更，余数补给占比最大项
      const scaled = list.map(([k, v]) => {
        const exact = (v * targetHp) / Math.max(1, curSum);
        const floored = Math.floor(exact);
        return { k, v: floored, frac: exact - floored, orig: v };
      });
      let rem = targetHp - scaled.reduce((s, it) => s + it.v, 0);
      scaled.sort((a, b) => b.frac - a.frac || b.orig - a.orig);
      for (let i = 0; i < scaled.length && rem > 0; i++) {
        scaled[i].v += 1;
        rem -= 1;
      }
      const out = {};
      let dominantSid = fallbackSid;
      let dominantVal = -1;
      for (const it of scaled) {
        if (it.v > 0) {
          out[it.k] = it.v;
          if (it.v > dominantVal) {
            dominantVal = it.v;
            dominantSid = it.k;
          }
        }
      }
      u.originBreakdown = out;
      u.originSettlementId = dominantSid;
      return { ...out };
    }

    getUnitOriginBreakdown(u) {
      if (!u) return {};
      return this._rebalanceOriginBreakdownToHp(u);
    }

    formatOriginBreakdownText(u) {
      const bd = this.getUnitOriginBreakdown(u);
      const entries = Object.entries(bd).filter(([, v]) => v > 0);
      if (entries.length === 0) return '';
      entries.sort((a, b) => (a[0] === 'player_main' ? -1 : (b[0] === 'player_main' ? 1 : b[1] - a[1])));
      return entries.map(([sid, cnt]) => {
        if (sid === 'player_main') return `主邑${cnt}`;
        const s = this.sim.settlementById.get(sid);
        return `${s ? s.name : sid}${cnt}`;
      }).join(' · ');
    }

    getDeployedMenForSettlement(sourceSid) {
      if (!sourceSid) return 0;
      const isTargetMain = sourceSid === 'player_main'
        || sourceSid === 'player'
        || sourceSid === 'player_split'
        || (this.sim.playerSettlementId && sourceSid === this.sim.playerSettlementId);
      const targetS = isTargetMain
        ? (this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null)
        : this.sim.settlementById.get(sourceSid);
      const isTargetPlayer = Boolean(isTargetMain || (targetS && targetS.owner === 'player'));

      const inCombatIds = new Set();
      for (const cb of this.combats || []) {
        if (cb.player?.id) inCombatIds.add(cb.player.id);
        if (cb.enemy?.id) inCombatIds.add(cb.enemy.id);
        for (const pu of cb.playerUnits || []) inCombatIds.add(pu.id);
        for (const eu of cb.enemyUnits || []) inCombatIds.add(eu.id);
      }

      const targetNormSid = this._normalizeOriginSid(sourceSid);
      let sum = 0;
      for (const a of this.actors) {
        if (a.role === 'outpost_relief' && this._matchSourceSid(a.sourceSettlementId, sourceSid)) {
          sum += Math.max(0, a.hp || 0);
          continue;
        }
        if ((a.hp ?? 0) <= 0 || a.deployedInCombatId || inCombatIds.has(a.id)) continue;
        if (isTargetPlayer || a.alliedDeployment) {
          if (a.faction === 'player' && a.role === 'player_army') {
            if (isTargetMain && a.isPatrolGuard) continue;
            if (a.originBreakdown && typeof a.originBreakdown === 'object' && Object.keys(a.originBreakdown).length > 0) {
              const bd = this.getUnitOriginBreakdown(a);
              sum += Math.max(0, bd[targetNormSid] || 0);
            } else {
              const origin = (a.sourceSettlementId && a.sourceSettlementId !== 'player_main' && !String(a.sourceSettlementId).endsWith('_split'))
                ? a.sourceSettlementId
                : (a.originSettlementId || a.sourceSettlementId || 'player_main');
              if (this._matchSourceSid(origin, sourceSid)) {
                sum += Math.max(0, a.hp || 0);
              }
            }
          }
        } else if (a.faction !== 'player' && (a.role === 'hostile' || a.role === 'patrol' || a.role === 'bandit_raider' || a.role === 'nomad_raider' || a.role === 'town_purge' || a.role === 'vassal_muster' || a.role === 'historical_army' || a.role === 'historical_ally')) {
          if (a.originBreakdown && typeof a.originBreakdown === 'object' && Object.keys(a.originBreakdown).length > 0) {
            const bdTot = Math.max(1, Object.values(a.originBreakdown).reduce((acc, v) => acc + (Number(v) || 0), 0));
            const bdPart = Number(a.originBreakdown[sourceSid]) || 0;
            if (bdPart > 0) sum += Math.max(0, a.hp || 0) * (bdPart / bdTot);
          } else if (a.sourceSettlementId && this._matchSourceSid(a.sourceSettlementId, sourceSid)) {
            sum += Math.max(0, a.hp || 0);
          }
        }
      }

      // NPC 常备巡防的驻守人数（gateGarrisonHp）与野战分队分别计账；若已化为围城战中的 gate_garrison 单位则由下方战局循环计入，不重复计账
      if (!isTargetPlayer && targetS && (targetS.gateGarrisonHp || 0) > 0) {
        const gateInCombat = (this.combats || []).some((cb) => (cb.enemyUnits || []).some((eu) => {
          const act = this.actors.find((x) => x.id === eu.id);
          return act && act.role === 'gate_garrison' && this._matchSourceSid(act.sourceSettlementId, sourceSid);
        }));
        if (!gateInCombat) {
          sum += Math.max(0, Math.round(targetS.gateGarrisonHp || 0));
        }
      }
      // 主城紧急动员尚未集结完成的批次同步占池，防止其他渠道重复超征同一兵源池
      if (!isTargetPlayer && targetS) {
        const em = this.capitalEmergencies?.[targetS.id];
        if (em && em.status === 'active' && em.owner === targetS.owner && em.townUid === targetS.entityUid) {
          for (const b of (em.batches || [])) {
            if (b.status === 'pending') sum += Math.max(0, Math.round(b.men || 0));
          }
        }
      }

      for (const cb of this.combats || []) {
        const pUnits = cb.playerUnits || [];
        const pTotalContrib = pUnits.reduce((acc, u) => acc + Math.max(1, u.contributeHp || 1), 0) || 1;
        const pLiveHp = Math.max(0, cb.player?.hp || 0);
        for (const pu of pUnits) {
          const act = this.actors.find((x) => x.id === pu.id);
          if (act && (act.faction === 'player') !== isTargetPlayer) continue;
          if (isTargetMain && (pu.isPatrolGuard || act?.isPatrolGuard)) continue;
          const shareHp = pLiveHp * (Math.max(1, pu.contributeHp || 1) / pTotalContrib);
          if (act?.originBreakdown && Object.keys(act.originBreakdown).length > 0) {
            const bdTot = Math.max(1, Object.values(act.originBreakdown).reduce((acc, v) => acc + (Number(v) || 0), 0));
            const bdPart = Number(act.originBreakdown[targetNormSid]) || 0;
            if (bdPart > 0) sum += shareHp * (bdPart / bdTot);
          } else {
            const origin = pu.originSettlementId || act?.originSettlementId || act?.sourceSettlementId || 'player_main';
            if (this._matchSourceSid(origin, sourceSid)) {
              sum += shareHp;
            }
          }
        }
        if (!isTargetPlayer) {
          const eUnits = cb.enemyUnits || [];
          const eTotalContrib = eUnits.reduce((acc, u) => acc + Math.max(1, u.contributeHp || 1), 0) || 1;
          const eLiveHp = Math.max(0, cb.enemy?.hp || 0);
          for (const eu of eUnits) {
            const act = this.actors.find((x) => x.id === eu.id);
            if (act && act.faction === 'player') continue;
            const shareHp = eLiveHp * (Math.max(1, eu.contributeHp || 1) / eTotalContrib);
            if (act?.originBreakdown && Object.keys(act.originBreakdown).length > 0) {
              const bdTot = Math.max(1, Object.values(act.originBreakdown).reduce((acc, v) => acc + (Number(v) || 0), 0));
              const bdPart = Number(act.originBreakdown[sourceSid]) || 0;
              if (bdPart > 0) sum += shareHp * (bdPart / bdTot);
            } else {
              const origin = eu.sourceSettlementId || act?.sourceSettlementId || act?.banditHomeId;
              if (origin && this._matchSourceSid(origin, sourceSid)) {
                sum += shareHp;
              }
            }
          }
        }
      }
      return Math.round(sum);
    }

    getMainDraftStatus(customReqCount = null, customArcherCount = 0) {
      const deployed = this.getDeployedMenForSettlement('player_main');
      return this.sim.getDraftStatus(deployed > 0, deployed, customReqCount, customArcherCount);
    }

    reconcileOvercapArmies() {
      if (this._reconcilingCap) return 0;
      this._reconcilingCap = true;
      let totalCut = 0;
      try {
        const trimOrigin = (targetSid, settlementObj, labelName) => {
          if (!settlementObj || settlementObj.is_reserved_slot || settlementObj.owner !== 'player') return 0;
          const maxCap = Math.max(0, this.sim.getSettlementMaxArmyCap(settlementObj));
          const deployed = this.getDeployedMenForSettlement(targetSid);
          let excess = deployed - maxCap;
          if (excess <= 0) return 0;

          const candidates = this.actors.filter((a) => (
            a.faction === 'player'
            && a.role === 'player_army'
            && !a.isPatrolGuard
            && (a.hp ?? 0) > 0
            && !a.deployedInCombatId
            && !this.isActorInCombat(a.id)
            && this._matchSourceSid(a.originSettlementId || a.sourceSettlementId || 'player_main', targetSid)
          ));
          candidates.sort((a, b) => {
            const splitDiff = (a.levyKind === 'split' ? 0 : 1) - (b.levyKind === 'split' ? 0 : 1);
            if (splitDiff !== 0) return splitDiff;
            return (a.hp || 0) - (b.hp || 0);
          });
          let cutSum = 0;
          for (const a of candidates) {
            if (excess <= 0) break;
            const cut = Math.min(excess, Math.max(0, a.hp || 0));
            if (cut <= 0) continue;
            if ((a.hp || 0) <= cut) {
              this._removeActor(a.id);
            } else {
              a.hp -= cut;
              a.maxHp = Math.max(a.hp, a.maxHp || a.hp);
            }
            excess -= cut;
            cutSum += cut;
          }
          if (cutSum > 0) {
            this.sim.pushEvent(`【裁汰超额兵员】因人口减员或国策期满，【${labelName}】现役兵限缩为 ${maxCap} 人，已自动遣散超限在野兵卒 -${cutSum} 人。`);
          }
          return cutSum;
        };

        const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
        if (ps && ps.owner === 'player') {
          totalCut += trimOrigin('player_main', ps, ps.name);
        }
        for (const s of this.sim.settlements || []) {
          if (!s.is_reserved_slot && s.owner === 'player' && s.id !== this.sim.playerSettlementId && (s.isVassal || s.isKinBranch || s.subType === 'kin_branch')) {
            totalCut += trimOrigin(s.id, s, s.name);
          }
        }
        this.sim.mobilizedHouseholds = this.getDeployedMenForSettlement('player_main');
        this._syncPatrolGuardStateMirror();
      } finally {
        this._reconcilingCap = false;
      }
      return totalCut;
    }

    handleSettlementRebellion(sid) {
      if (!sid) return 0;
      const s = this.sim.settlementById.get(sid);
      const rebelName = s ? `${s.name}叛军` : '叛离乡军';
      let defected = 0;

      for (const a of this.actors) {
        if (a.faction !== 'player' || a.role !== 'player_army') continue;
        if (a.alliedDeployment) continue;
        const origin = (a.originSettlementId || a.sourceSettlementId || 'player_main').replace(/(_split)+$/, '');
        if (origin !== sid) continue;

        if (a.deployedInCombatId) {
          const cb = (this.combats || []).find((c) => c.id === a.deployedInCombatId);
          if (cb) {
            const pUnits = cb.playerUnits || [];
            const idx = pUnits.findIndex((u) => u.id === a.id);
            if (idx >= 0) {
              const u = pUnits[idx];
              const totContrib = Math.max(1, pUnits.reduce((acc, it) => acc + Math.max(1, it.contributeHp || 1), 0));
              const keepHp = Math.max(0, Math.round((cb.player?.hp || 0) * (1 - Math.max(1, u.contributeHp || 1) / totContrib)));
              const leftShare = Math.max(1, Math.round((cb.player?.hp || 1) - keepHp));
              pUnits.splice(idx, 1);
              if (cb.player) cb.player.hp = keepHp;
              a.hp = Math.min(a.hp || leftShare, leftShare);
              if (keepHp > 0 && cb.player === a && pUnits.length) {
                const replacement = this.actors.find((unit) => unit.id === pUnits[0].id);
                if (replacement) {
                  replacement.hp = keepHp;
                  replacement.maxHp = Math.max(keepHp, ...pUnits.map((unit) => unit.origMaxHp || 1));
                  replacement.morale = a.morale;
                  pUnits[0].isPrimary = true;
                  cb.player = replacement;
                }
              }
              if (pUnits.length === 0 || keepHp <= 0) {
                for (const u of pUnits) this._removeActor(u.id);
                this._distributeEnemyUnitsAfterEnd(cb);
                this.combats = this.combats.filter((c) => c.id !== cb.id);
                if (this.focusedCombatId === cb.id) {
                  this.focusedCombatId = this.combats[0]?.id || null;
                  if (!this.focusedCombatId) this.combatDrawerOpen = false;
                }
              }
            }
          }
        }

        delete a.campaignId;
        a.faction = 'rebel';
        a.role = 'hostile';
        a.name = rebelName;
        a.commanderId = null;
        a.leaderId = null;
        a.corpsId = null;
        a.deployedInCombatId = null;
        a.sourceSettlementId = sid;
        a.originSettlementId = sid;
        a.path = [];
        a.targetAttackSettlementId = null;
        a.interceptTargetId = null;
        if (s?.anchor_id) a.patrolTargets = [s.anchor_id];
        if (this.selectedActorId === a.id) this.selectedActorId = null;
        defected += 1;
      }

      if (defected > 0) {
        this.syncMobilizedLabor();
        this.sim.pushEvent(`【协军反叛！】原【${s?.name || sid}】在外协军已倒戈脱离节制，转为敌对叛军！`);
      }
      return defected;
    }

    syncMobilizedLabor() {
      if (!this._reconcilingCap) {
        this.reconcileOvercapArmies();
      }
      const totalMainMen = this.getDeployedMenForSettlement('player_main');
      this.sim.mobilizedHouseholds = Math.max(0, Math.round(totalMainMen));
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const guard = this.getPatrolGuard();
      const guardInCombat = Boolean(guard && (this.isActorInCombat(guard.id) || guard.deployedInCombatId));
      if (!guardInCombat) {
        if (!ps || (ps.tier || 1) < 4) {
          if (guard) this._removeActor(guard.id);
          if (this.sim.labor) this.sim.labor.patrol = 0;
        } else if (guard && this.sim.labor && (guard.hp ?? 0) !== (this.sim.labor.patrol || 0) && !this._syncingPatrol) {
          this.syncPatrolGuardFromLabor();
        } else if (!guard && ps && (ps.tier || 1) >= 4 && (this.sim.labor?.patrol || 0) > 0 && !this._syncingPatrol) {
          this.syncPatrolGuardFromLabor();
        }
      }
      const liveGuard = this.getPatrolGuard();
      this._syncPatrolGuardStateMirror(liveGuard);
      if (!liveGuard && ps && (ps.tier || 1) >= 4 && (this.sim.labor?.patrol || 0) > 0) {
        this.sim.patrolGuardState.hp = Math.max(0, Math.round(this.sim.labor.patrol || 0));
      }
      if (!this._reconcilingCap && typeof this.sim.reconcileHouseholdsAndLabor === 'function') {
        this._reconcilingCap = true;
        try {
          this.sim.reconcileHouseholdsAndLabor();
        } finally {
          this._reconcilingCap = false;
        }
      }
      return this.sim.mobilizedHouseholds;
    }

    syncPlayerReconUnits(opts = {}) {
      const quiet = Boolean(opts && opts.quiet);
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const desired = (this.sim.phase === 'playing' && ps)
        ? Math.max(0, Math.min(2, Math.round(this.sim.labor?.recon || 0)))
        : 0;
      const spec = this.sim.getPlayerReconSpec ? this.sim.getPlayerReconSpec() : {
        tier: 'hunter',
        name: '猎户',
        vision: 3,
        speedMult: 1.15,
        maxExploreRadius: 14,
        unlockedPro: false,
      };
      const visionRange = spec.vision ?? spec.scoutRange ?? 3;
      const spdMult = spec.speedMult ?? 1.15;
      const slotIds = ['player_scout', 'player_scout_2'];
      let changedAny = false;
      let upgradedToPro = false;
      let unlockedFullMap = false;

      // 移除多余或超出配额的我军斥候槽位
      for (let idx = 0; idx < slotIds.length; idx++) {
        const sid = slotIds[idx];
        const existing = this.actors.find((a) => a.id === sid);
        if (idx + 1 > desired) {
          if (existing) {
            this._removeActor(sid);
            changedAny = true;
          }
          continue;
        }
        const labelName = idx === 0 ? spec.name : `${spec.name}·乙`;
        if (!existing) {
          const scout = {
            id: sid,
            name: labelName,
            faction: 'player',
            role: 'player_scout',
            reconTier: spec.tier,
            slotIndex: idx + 1,
            unitKey: 'unit_militia_wood',
            spriteType: 'unit_militia_wood',
            provId: ps.anchor_id,
            homeSettlementId: ps.id,
            hp: 4,
            maxHp: 4,
            morale: 85,
            maxMorale: 85,
            scoutRange: visionRange,
            moveSpeedMult: spdMult,
            maxExploreRadius: spec.maxExploreRadius,
            chariot: false,
            ambush: false,
            ambushDaysLeft: 0,
            ambushMoving: false,
            facing: 1,
            autoExplore: false,
            exploreTargetTile: null,
            tempBlacklist: {},
            stuckDays: 0,
            lastProvId: ps.anchor_id,
            path: [],
            stepProgress: 0,
          };
          this.actors.push(scout);
          if (!this.selectedActorId) this.selectedActorId = scout.id;
          changedAny = true;
        } else {
          if (existing.reconTier !== spec.tier) {
            if (spec.tier === 'scout') upgradedToPro = true;
            changedAny = true;
          }
          if (Number.isFinite(existing.maxExploreRadius) && !Number.isFinite(spec.maxExploreRadius)) {
            unlockedFullMap = true;
            changedAny = true;
          }
          existing.name = labelName;
          existing.reconTier = spec.tier;
          existing.slotIndex = idx + 1;
          existing.unitKey = 'unit_militia_wood';
          existing.spriteType = 'unit_militia_wood';
          existing.scoutRange = visionRange;
          existing.moveSpeedMult = spdMult;
          existing.maxExploreRadius = spec.maxExploreRadius;
          existing.homeSettlementId = ps.id;
        }
      }

      if (!quiet && upgradedToPro) {
        const msg = '【宗社斥候成编】已点亮《斥候烽火与山地战法》（tech_pol_2），「猎户」升编为专业【宗社斥候】（视野 4 格 · 移速 1.35× · 自动探雾 35 格）！';
        this.sim.pushEvent(msg);
        this.sim.emitToast?.(msg);
        this.audio?.play('found');
      } else if (!quiet && unlockedFullMap) {
        const msg = '【T5 筑城立邑】「宗社斥候」放开河东全图无限制自动探雾！';
        this.sim.pushEvent(msg);
        this.sim.emitToast?.(msg);
      }
      if (changedAny) {
        this.sim.refreshVisibility(this.actors, this.getPlayerCombatVisionProvince());
      }
      return this.actors.filter((a) => a.faction === 'player' && a.role === 'player_scout' && (a.hp ?? 0) > 0);
    }

    _applySideKIALoss(sideUnits, kiaCount, isPlayerSide = false, combatTargetSettlement = null, combatEnemyActor = null) {
      const kia = Math.max(0, Math.round(kiaCount || 0));
      if (kia <= 0) return [];
      const collapsedSettlements = [];

      if (isPlayerSide) {
        const units = (sideUnits && sideUnits.length > 0)
          ? sideUnits
          : [{ id: 'player_militia', contributeHp: 1, originSettlementId: 'player_main' }];
        const totalContrib = units.reduce((acc, u) => acc + Math.max(1, u.contributeHp || 1), 0) || 1;
        let rem = kia;
        const allocations = [];
        for (let i = 0; i < units.length; i++) {
          const u = units[i];
          const share = i === units.length - 1
            ? rem
            : Math.min(rem, Math.round((kia * Math.max(1, u.contributeHp || 1)) / totalContrib));
          rem = Math.max(0, rem - share);
          if (share > 0) allocations.push({ unit: u, loss: share });
        }
        for (const item of allocations) {
          const act = this.actors.find((x) => x.id === item.unit.id);
          if (act && act.faction !== 'player') continue;
          const originSid = (item.unit.originSettlementId || act?.originSettlementId || act?.sourceSettlementId || 'player_main').replace(/(_split)+$/, '');
          if (originSid === 'player_main' || originSid === 'player' || originSid === this.sim.playerSettlementId) {
            if (typeof this.sim.applyCombatKIAFifths === 'function') {
              this.sim.applyCombatKIAFifths('player_main', item.loss, '战阵减丁');
            }
          } else {
            const auxS = this.sim.settlementById.get(originSid);
            const allied = act?.alliedDeployment;
            const sameAlly = allied && auxS && (auxS.entityUid || auxS.id) === allied.allyUid && auxS.owner === allied.allyOwner;
            if (auxS && !auxS.is_reserved_slot && (auxS.owner === 'player' || sameAlly)) {
              if (typeof this.sim.applyCombatKIAFifths === 'function') {
                this.sim.applyCombatKIAFifths(auxS, item.loss, '战阵减丁');
              } else {
                auxS.households = Math.max(0, Math.round((auxS.households || 0) - item.loss));
              }
              if ((auxS.households || 0) < 5 && (auxS.tier || 1) <= 3 && auxS.id !== this.sim.playerSettlementId) {
                collapsedSettlements.push(auxS);
              }
            }
          }
        }
        return collapsedSettlements;
      }

      if (combatEnemyActor?.role === 'village_defender' && combatTargetSettlement && !combatTargetSettlement.is_reserved_slot) {
        if (typeof this.sim.applyCombatKIAFifths === 'function') {
          this.sim.applyCombatKIAFifths(combatTargetSettlement, kia, '守军战损');
        } else {
          combatTargetSettlement.households = Math.max(0, Math.round((combatTargetSettlement.households || 0) - kia));
        }
        if (combatTargetSettlement.banditGarrison != null) {
          combatTargetSettlement.banditGarrison = Math.max(0, combatTargetSettlement.banditGarrison - kia);
        }
        return collapsedSettlements;
      }

      const units = (sideUnits && sideUnits.length > 0)
        ? sideUnits
        : (combatEnemyActor ? [{ id: combatEnemyActor.id, contributeHp: Math.max(1, combatEnemyActor.hp || 1) }] : []);
      const totalContrib = units.reduce((acc, u) => acc + Math.max(1, u.contributeHp || 1), 0) || 1;
      let rem = kia;
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        const share = i === units.length - 1
          ? rem
          : Math.min(rem, Math.round((kia * Math.max(1, u.contributeHp || 1)) / totalContrib));
        rem = Math.max(0, rem - share);
        if (share <= 0) continue;
        const act = this.actors.find((x) => x.id === u.id) || combatEnemyActor;
        if (!act) continue;
        if (act.sourceSettlementId) {
          const s = this.sim.settlementById.get(act.sourceSettlementId);
          if (s && !s.is_reserved_slot && s.id !== this.sim.playerSettlementId) {
            if (typeof this.sim.applyCombatKIAFifths === 'function') {
              this.sim.applyCombatKIAFifths(s, share, '战阵减丁');
            } else {
              s.households = Math.max(0, Math.round((s.households || 0) - share));
            }
            if ((s.tier || 1) <= 3 && this.sim.isSettlementBelowCollapseThreshold(s)) {
              collapsedSettlements.push(s);
            }
          }
        } else if (act.sourceCampId) {
          const nc = (this.sim.nomadCamps || []).find((c) => c.id === act.sourceCampId);
          if (nc) {
            const curFifths = Math.max(0, Math.round(nc.casualtyFifths || 0)) + share * 2;
            const cutHh = Math.floor(curFifths / 5);
            nc.casualtyFifths = curFifths % 5;
            if (cutHh > 0) nc.households = Math.max(0, Math.round((nc.households || 0) - cutHh));
          }
        }
      }
      return collapsedSettlements;
    }

    _checkSettlementCollapse(settlementOrId, reason = '丁口跌破5户瓦解', options = {}) {
      const sid = typeof settlementOrId === 'string' ? settlementOrId : settlementOrId?.id;
      const settlement = sid ? this.sim.settlementById.get(sid) : null;
      if (!settlement || settlement.is_reserved_slot || settlement.id === this.sim.playerSettlementId) return null;
      if (typeof this.sim.dissolveVillageBelowThreshold !== 'function') return null;
      const res = this.sim.dissolveVillageBelowThreshold(sid, reason, options);
      if (res && res.dissolved) {
        this._releaseCampaignOrigin(sid);
        this.purgeSettlementFormerUnits(sid, { keepPendingConquest: false });
        if (Array.isArray(this.sim.pendingNpcRefugeeSpawns) && this.sim.pendingNpcRefugeeSpawns.length > 0) {
          const list = this.sim.pendingNpcRefugeeSpawns.splice(0, this.sim.pendingNpcRefugeeSpawns.length);
          for (const info of list) this.spawnNpcCrisisRefugee(info);
        }
      }
      return res;
    }

    handlePendingCollapses() {
      const ids = Array.isArray(this.sim._pendingCollapseSettlementIds)
        ? this.sim._pendingCollapseSettlementIds.splice(0)
        : [];
      const results = [];
      for (const sid of ids) {
        const s = this.sim.settlementById.get(sid);
        if (s && !s.is_reserved_slot) {
          const r = this._checkSettlementCollapse(s.id, '遭灾伤耗瓦解成墟');
          if (r && r.dissolved) results.push(r);
        } else if (sid) {
          this._releaseCampaignOrigin(sid);
          this.purgeSettlementFormerUnits(sid, { keepPendingConquest: false });
        }
      }
      if (Array.isArray(this.sim.pendingNpcRefugeeSpawns) && this.sim.pendingNpcRefugeeSpawns.length > 0) {
        const list = this.sim.pendingNpcRefugeeSpawns.splice(0, this.sim.pendingNpcRefugeeSpawns.length);
        const prevMemo = this._floodSafeMemo;
        this._floodSafeMemo = prevMemo || new Map();
        try {
          for (const info of list) this.spawnNpcCrisisRefugee(info);
        } finally {
          this._floodSafeMemo = prevMemo;
        }
      }
      return results;
    }

    _isFieldHostileActor(a) {
      if (a?.protectedRetreatSettlementId) return false;
      if (!a || (a.hp ?? 0) <= 0) return false;
      return (
        a.role === 'hostile'
        || a.role === 'bandit_raider'
        || a.role === 'roaming_bandit'
        || a.role === 'nomad_raider'
        || (a.role === 'patrol' && this.sim.isFactionHostile(a.faction))
        || (a.role === 'town_purge' && this.sim.isFactionHostile(a.faction))
      );
    }

    canAttackWildActor(actorId) {
      const e = this.actors.find((a) => a.id === actorId);
      if (!e || (e.hp ?? 0) <= 0) return { ok: false, msg: '目标部队已覆灭或不存在。' };
      const home = this.sim.settlementById.get(e.sourceSettlementId || e.homeSettlementId);
      if (this.sim.getAllianceTruceDays(home) > 0) return { ok: false, msg: '该部队受互不侵犯条约保护。' };
      const isEnemy = this._isFieldHostileActor(e)
        || ((e.faction === 'enemy' || e.faction === 'bandit' || e.faction === 'bandits') && e.role !== 'caravan');
      if (!isEnemy) {
        return { ok: false, msg: '仅可主动截击敌对或交恶势力野外部队。' };
      }
      const armies = this.actors.filter((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      if (armies.length === 0) return { ok: false, msg: '当前无可用出征部队，请先动员乡勇。' };
      return { ok: true, enemy: e };
    }

    orderAttackActor(actorId, opts = {}) {
      const chk = this.canAttackWildActor(actorId);
      if (!chk.ok) return chk;
      const enemy = chk.enemy;
      let units = [];
      const activeGroupId = this.selectedCorpsId || this.selectedCommanderId;
      if (activeGroupId) {
        units = this.getCommanderArmies(activeGroupId, { includePatrol: true }).filter((u) => !this.isActorInCombat(u.id) && !this._isAllianceUnitLocked(u));
      }
      if (units.length === 0 && this.selectedActorId) {
        const single = this.actors.find((a) => a.id === this.selectedActorId && a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && !a.deployedInCombatId && !this._isAllianceUnitLocked(a));
        if (single) units = [single];
      }
      if (units.length === 0) {
        const fallback = this.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && !a.campaignId && (a.hp ?? 0) > 0 && !a.deployedInCombatId && !this._isAllianceUnitLocked(a));
        if (fallback) units = [fallback];
      }
      if (units.length === 0) return { ok: false, msg: '无可调遣的我军机动部队。' };

      let engagedNow = false;
      let maxEtaDays = 0;
      let totalHp = 0;
      for (const u of units) {
        if (u.isPatrolGuard && u.patrolMode !== 'campaign') {
          this.setPatrolGuardMode('campaign', { targetCorpsId: u.attachedArmyId || 'INDEPENDENT', quiet: true });
        }
        u.targetAttackSettlementId = null;
        u.interceptTargetId = null;
        u.surpriseAttack = false;
        u.targetActorId = enemy.id;
        totalHp += Math.max(0, u.hp || 0);
        if (u.provId === enemy.provId && !this.isActorInCombat(u.id)) {
          u.orderStatusText = this.getActorOrderMeta(u).statusText;
          const cb = this.getCombatAtProv(enemy.provId);
          if (cb) this._joinExistingCombat(cb, u, true);
          else this._startCombat(u, enemy, { isVillageAttack: false });
          engagedNow = true;
          continue;
        }
        const path = this.findPathAStar(u.provId, enemy.provId, u.chariot);
        u.path = path;
        this._updateActorFacing(u);
        const meta = this.getActorOrderMeta(u);
        u.orderStatusText = meta.statusText;
        maxEtaDays = Math.max(maxEtaDays, meta.etaDays || 0);
      }
      const groupName = activeGroupId
        ? this.getCorpsDefaultName(this._resolveCorpsIdFromCmdOrId(activeGroupId))
        : (units[0]?.name || '我军');
      if (!opts.quiet) {
        this.sim.pushEvent(`【野外截击】${groupName}（${units.length} 路 · ${totalHp}人）追击拦截【${enemy.name}】！`);
      }
      this.audio?.play('alarm');
      return {
        ok: true,
        enemyId: enemy.id,
        enemyName: enemy.name,
        unitCount: units.length,
        totalHp,
        groupName,
        destProvId: enemy.provId,
        etaDays: maxEtaDays,
        orderKind: 'intercept',
        engagedNow,
      };
    }

    getFordCrossingAt(provId) {
      const p = this.sim.provById.get(provId);
      if (!p) return [];
      const list = [];
      for (const nb of p.neighbors || []) {
        if (nb.crossing !== 'ford' && nb.crossing !== 'river') continue;
        const np = this.sim.provById.get(nb.id);
        if (!np || !np.passable || np.kind === 'wasteland' || np.isFloodedNow) continue;
        list.push({
          provA: provId,
          provB: nb.id,
          oppName: np.name,
          crossing: nb.crossing,
          resistance: this.sim.getBridgeResistance(provId, nb.id),
          owner: this.sim.getBridgeOwner(provId, nb.id),
        });
      }
      list.sort((a, b) => (a.crossing === 'ford' ? -1 : 1) - (b.crossing === 'ford' ? -1 : 1));
      return list;
    }

    canBuildBridge(actorId = null, oppProvId = null) {
      const a = (actorId
        ? this.actors.find((x) => x.id === actorId && x.faction === 'player' && x.role === 'player_army' && (x.hp ?? 0) > 0)
        : null) || (this.selectedActorId
        ? this.actors.find((x) => x.id === this.selectedActorId && x.faction === 'player' && x.role === 'player_army' && (x.hp ?? 0) > 0)
        : null) || this.getMainSettlementArmy();
      if (!a) return { ok: false, msg: '需选中驻扎于渡口河畔的我军分队方可架桥。' };
      if (this.isActorInCombat(a.id)) return { ok: false, msg: '交战中的部队不可施工架桥。' };
      const p = this.sim.provById.get(a.provId);
      if (!p || p.isFloodedNow) return { ok: false, msg: '洪峰淹没地格暂不可架设浮桥。' };

      const crossings = this.getFordCrossingAt(a.provId);
      const activeProj = (this.sim.bridgeProjects || []).find((bp) => bp.armyId === a.id && bp.kind !== 'demolition');
      if (activeProj) return { ok: false, building: true, project: activeProj, crossings };

      const findEdgeProject = (c) => (this.sim.bridgeProjects || []).find((p) =>
        this.sim.bridgeEdgeKey(p.provA, p.provB) === this.sim.bridgeEdgeKey(c.provA, c.provB)
      );
      const available = crossings.filter((c) => c.resistance !== 2 && !findEdgeProject(c));
      const target = oppProvId ? crossings.find((c) => c.provB === oppProvId)
        : available.find((c) => c.resistance !== null) || available[0] || crossings[0];
      if (!target) return { ok: false, crossings, msg: '当前河岸没有可施工的对岸。' };
      const result = { crossings, target };
      if (target.owner && target.owner !== a.faction) return { ...result, ok: false, msg: '先夺取该桥的控制权。' };
      const project = findEdgeProject(target);
      if (project?.kind === 'demolition') return { ...result, ok: false, msg: '此桥正在拆除。' };
      if (project) return { ...result, ok: false, building: true, project };
      if (target.resistance === 2) {
        return { ...result, ok: false, msg: '已达耐汛上限，可抵御当地 2 级汛没。' };
      }

      const targetResistance = (target.resistance ?? -1) + 1;
      const spec = this.sim.getBridgeSpec(targetResistance);
      Object.assign(result, spec, { targetResistance });
      const waterRequirement = this.sim.getBridgeWaterRequirement(targetResistance);
      if (waterRequirement) return { ...result, ok: false, msg: waterRequirement };
      if ((this.sim.resources?.wood || 0) < spec.needWood || (this.sim.resources?.wealth || 0) < spec.needWealth) {
        return { ...result, ok: false, msg: '施工材料不足。' };
      }
      return { ...result, ok: true, army: a };
    }

    startBridgeProject(actorId = null, oppProvId = null) {
      const chk = this.canBuildBridge(actorId, oppProvId);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      this.sim.resources.wood = Math.round((this.sim.resources.wood || 0) - chk.needWood);
      this.sim.resources.wealth = Math.round((this.sim.resources.wealth || 0) - chk.needWealth);
      chk.army.path = [];
      const proj = {
        id: `br_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}`,
        armyId: chk.army.id,
        provA: chk.target.provA,
        provB: chk.target.provB,
        oppName: chk.target.oppName,
        progress: 0,
        totalDays: chk.totalDays,
        targetResistance: chk.targetResistance,
      };
      this.sim.bridgeProjects = this.sim.bridgeProjects || [];
      this.sim.bridgeProjects.push(proj);
      const ap = this.sim.provById.get(proj.provA);
      const action = chk.targetResistance > 0 ? '加固' : '架设';
      this.sim.pushEvent('【临津' + action + '】' + chk.army.name + '在【' + (ap?.name || proj.provA) + ' ↔ ' + proj.oppName
        + '】施工' + chk.name + '（木 ' + chk.needWood + ' · 财 ' + chk.needWealth + ' · ' + chk.totalDays + ' 日）。');
      this.audio?.play('policy');
      return { ok: true, project: proj };
    }

    _hasEnemyMilitaryAtProv(provId) {
      return this.actors.some((e) => (
        e.provId === provId
        && (e.role === 'village_defender' || this._isFieldHostileActor(e))
      ));
    }

    _areBridgeFactionsHostile(faction, other) {
      if (other === faction) return false;
      if (faction === 'player') return this.sim.isFactionHostile(other);
      if (other === 'player') return this.sim.isFactionHostile(faction);
      return this.sim.warLedger?.wars.some((war) => war.status === 'active' && war.targets.some((target) =>
        (war.attacker === faction && target.defender === other) || (war.attacker === other && target.defender === faction))) || false;
    }

    _hasHostileBridgeGuard(provId, faction) {
      return this.actors.some((unit) => unit.provId === provId && unit.hp > 0 &&
        ['player_army', 'patrol', 'hostile', 'town_purge', 'historical_army', 'village_defender', 'outpost_relief',
          'nomad_raider', 'bandit_raider', 'roaming_bandit'].includes(unit.role) &&
        (this._areBridgeFactionsHostile(faction, unit.faction) || (faction === 'player' && this._isFieldHostileActor(unit))));
    }

    getBridgeOperation(actorId = this.selectedActorId, oppProvId = null) {
      const army = this.actors.find((a) => a.id === actorId && a.hp > 0);
      if (!army || !['player_army', 'patrol', 'historical_army', 'town_purge', 'hostile'].includes(army.role)) {
        return { ok: false, msg: '须选择一支驻于桥头的军队。' };
      }
      const target = this.getFordCrossingAt(army.provId).find((c) => c.provB === oppProvId && c.resistance !== null);
      if (!target) return { ok: false, msg: '须选择相邻的人工桥。' };
      const key = this.sim.bridgeEdgeKey(target.provA, target.provB);
      const project = this.sim.bridgeProjects.find((p) => this.sim.bridgeEdgeKey(p.provA, p.provB) === key);
      const read = { target, army, project, days: target.resistance + 1 };
      if (this.isActorInCombat(army.id) || army.deployedInCombatId || this.sim.provById.get(army.provId)?.isFloodedNow
        || this._hasHostileBridgeGuard(army.provId, army.faction)) {
        return { ...read, ok: false, msg: '桥头失控、泛滥或正在交战。' };
      }
      const otherProject = this.sim.bridgeProjects.some((p) => p !== project && p.armyId === army.id);
      const foreign = target.owner !== army.faction;
      const hostile = !foreign || this._areBridgeFactionsHostile(army.faction, target.owner);
      if (!hostile || otherProject) return { ...read, ok: false, msg: '未与桥梁所属势力交恶，或该队正在执行其他工程。' };
      return { ...read, ok: true,
        canCapture: foreign && !this._hasHostileBridgeGuard(target.provB, army.faction),
        canDemolish: !project || (project.kind === 'demolition' && project.faction === army.faction) };
    }

    captureBridge(actorId, oppProvId) {
      const check = this.getBridgeOperation(actorId, oppProvId);
      if (!check.canCapture) return { ok: false, msg: check.msg || '须两端均无敌军方可夺桥。' };
      const { target, army } = check;
      const key = this.sim.bridgeEdgeKey(target.provA, target.provB);
      this.sim.builtBridges[key] = { resistance: target.resistance, owner: army.faction };
      this.sim.bridgeProjects = this.sim.bridgeProjects.filter((p) => p.kind === 'demolition'
        || this.sim.bridgeEdgeKey(p.provA, p.provB) !== key);
      this.sim.pushEvent(`【夺取桥梁】${army.name} 控制通往【${target.oppName}】的桥梁。`);
      return { ok: true };
    }

    onBridgeRemoved(from, to) {
      if (this._canCrossDryEdge(from, to)) return;
      const edgeKey = this.sim.bridgeEdgeKey(from, to);
      for (const actor of this.actors) {
        let prev = actor.provId;
        const affected = actor.path?.some((step) => {
          const same = this.sim.bridgeEdgeKey(prev, step) === edgeKey;
          prev = step;
          return same;
        });
        if (!affected) continue;
        const destination = actor.path.at(-1);
        const caravan = ['player_caravan', 'seat_caravan'].includes(actor.role);
        const reliefOp = actor.role === 'outpost_relief'
          ? (this.sim.frontierOutposts || []).find((p) => p.id === actor.reliefOutpostId)
          : null;
        const route = actor.role === 'outpost_relief' && !actor.returningOutpost
          ? this._outpostReliefRoute(actor.provId, destination, reliefOp?.alertRadius || 3) || []
          : this.findPathAStar(actor.provId, destination, this._actorHasChariot(actor), { isCaravan: caravan });
        if (route[0] !== actor.path[0]) actor.stepProgress = 0;
        actor.path = route;
        if (!route.length && actor.faction === 'player') this.sim.pushEvent(`【前路中断】${actor.name}原路断桥，驻地待命。`);
      }
    }

    startBridgeDemolition(actorId, oppProvId) {
      const check = this.getBridgeOperation(actorId, oppProvId);
      if (!check.canDemolish) return { ok: false, msg: check.msg || '已存在另一项桥梁工程。' };
      const { target, army } = check;
      const project = check.project || { kind: 'demolition', faction: army.faction, progress: 0, totalDays: check.days };
      Object.assign(project, { armyId: army.id, provA: target.provA, provB: target.provB, oppName: target.oppName, paused: false });
      if (!check.project) this.sim.bridgeProjects.push(project);
      army.path = [];
      army.stepProgress = 0;
      this.sim.pushEvent(`【拆桥施工】${army.name} 开始拆除通往【${target.oppName}】的桥梁，余 ${project.totalDays - project.progress} 日。`);
      return { ok: true, project };
    }

    stepBridgeProjectsDay() {
      const list = this.sim.bridgeProjects || [];
      if (list.length === 0) return;
      const keep = [];
      for (const proj of list) {
        const army = this.actors.find((a) => a.id === proj.armyId && (a.hp ?? 0) > 0);
        if (proj.kind === 'demolition') {
          if (!this.sim.hasBridgeBetween(proj.provA, proj.provB)) continue;
          const check = army?.provId === proj.provA ? this.getBridgeOperation(army.id, proj.provB) : null;
          proj.paused = !check?.canDemolish;
          if (!proj.paused) proj.progress++;
          if (proj.progress < proj.totalDays) keep.push(proj);
          else if (this.sim.removeBuiltBridge(proj.provA, proj.provB)) {
            this.sim.pushEvent(`【拆桥完成】通往【${proj.oppName}】的人工桥已拆除。`);
          }
          continue;
        }
        if (!army || army.provId !== proj.provA || this.isActorInCombat(army.id)) {
          this.sim.pushEvent(`【架桥中辍】施工部队已离开渡口或陷入接战，通往【${proj.oppName}】的浮桥工程作废！`);
          continue;
        }
        const resistance = proj.targetResistance ?? 0;
        const spec = this.sim.getBridgeSpec(resistance);
        const prior = this.sim.getBridgeResistance(proj.provA, proj.provB);
        if (!spec || prior !== (resistance === 0 ? null : resistance - 1)) continue;
        const oppP = this.sim.provById.get(proj.provB);
        if (!oppP || oppP.isFloodedNow || this.sim.provById.get(proj.provA)?.isFloodedNow) {
          proj.progress = 0;
          keep.push(proj);
          continue;
        }
        if (this._hasEnemyMilitaryAtProv(proj.provB)) {
          if (proj.progress > 0) {
            this.sim.pushEvent(`【半渡阻击 · 架桥归零】敌军占领对岸【${proj.oppName}】，我军浮桥建造进度立即重置为 0%！`);
          }
          proj.progress = 0;
          keep.push(proj);
          continue;
        }
        if (this.sim.getBridgeWaterRequirement(resistance)) {
          keep.push(proj);
          continue;
        }
        const corveeBridgeStep = (this.sim.corveeActiveSeasons || 0) > 0 ? 2 : 1;
        proj.progress += corveeBridgeStep;
        if (proj.progress >= proj.totalDays) {
          const edgeKey = this.sim.bridgeEdgeKey(proj.provA, proj.provB);
          this.sim.builtBridges[edgeKey] = {
            resistance, owner: this.sim.getBridgeOwner(proj.provA, proj.provB) || army.faction,
          };
          this.sim._passVersion = this.sim.getPassabilityVersion() + 1;
          this.sim.getDryConnectivity?.();
          this.sim.pushEvent('【桥梁告竣】' + army.name + '在【' + proj.oppName + '】建成' + spec.name
            + '（耐汛 ' + resistance + ' 级），过桥免受半渡战力折损。');
          this.sim.emitToast?.(spec.name + '完工：' + proj.oppName);
          this.audio?.play('found');
        } else {
          keep.push(proj);
        }
      }
      this.sim.bridgeProjects = keep;
    }

    resetDailyPerf() {
      this.perf.pathfindMs = 0;
      this.perf.astarCalls = 0;
      this.perf.astarFastFail = 0;
      this.perf.astarCapHits = 0;
    }

    _ensureEvacBuffers() {
      const map = this.sim.provById;
      if (this._evacMapRef === map) return this._evacMaxId >= 0;
      this._evacMapRef = map;
      let maxId = 0;
      for (const id of map.keys()) {
        if (!Number.isInteger(id) || id < 0) {
          this._evacMaxId = -1;
          return false;
        }
        if (id > maxId) maxId = id;
      }
      this._evacMaxId = maxId;
      const n = maxId + 1;
      this._evacProvArr = new Array(n);
      for (const [id, p] of map.entries()) this._evacProvArr[id] = p;
      this._evacQueue = new Int32Array(n);
      this._evacDepth = new Int32Array(n);
      this._evacStamp = new Uint32Array(n);
      this._evacStampId = 0;
      return true;
    }

    _bumpEvacStamp() {
      if (this._evacStampId >= 0x7fffffff) {
        this._evacStamp.fill(0);
        this._evacStampId = 0;
      }
      return ++this._evacStampId;
    }

    _bfsDryUnblockedStamp(originId, maxDepth, blocked) {
      const stamp = this._bumpEvacStamp();
      const provArr = this._evacProvArr;
      const queue = this._evacQueue;
      const depth = this._evacDepth;
      const evacStamp = this._evacStamp;
      const hasBridgeFn = typeof this.sim.hasBridgeBetween === 'function'
        && this.sim.builtBridges && Object.keys(this.sim.builtBridges).length > 0;

      let head = 0;
      let tail = 0;
      evacStamp[originId] = stamp;
      depth[originId] = 0;
      queue[tail++] = originId;
      while (head < tail) {
        const u = queue[head++];
        const d = depth[u];
        if (d >= maxDepth) continue;
        const nbs = provArr[u]?.neighbors;
        if (!nbs) continue;
        for (let i = 0; i < nbs.length; i++) {
          const nb = nbs[i];
          const vid = nb.id;
          if (evacStamp[vid] === stamp) continue;
          if (blocked?.has(vid)) continue;
          if (nb.crossing === 'river' && !(hasBridgeFn && this.sim.hasBridgeBetween(u, vid))) continue;
          const pv = provArr[vid];
          if (!pv || !pv.passable || pv.isFloodedNow) continue;
          evacStamp[vid] = stamp;
          depth[vid] = d + 1;
          queue[tail++] = vid;
        }
      }
      return { stamp, evacStamp };
    }

    _bfsAllowRiverStamp(originId, maxDepth) {
      const stamp = this._bumpEvacStamp();
      const provArr = this._evacProvArr;
      const queue = this._evacQueue;
      const depth = this._evacDepth;
      const evacStamp = this._evacStamp;

      let head = 0;
      let tail = 0;
      evacStamp[originId] = stamp;
      depth[originId] = 0;
      queue[tail++] = originId;
      while (head < tail) {
        const u = queue[head++];
        const d = depth[u];
        if (d >= maxDepth) continue;
        const nbs = provArr[u]?.neighbors;
        if (!nbs) continue;
        for (let i = 0; i < nbs.length; i++) {
          const nb = nbs[i];
          const vid = nb.id;
          if (evacStamp[vid] === stamp) continue;
          const pv = provArr[vid];
          if (!pv || !pv.passable) continue;
          evacStamp[vid] = stamp;
          depth[vid] = d + 1;
          queue[tail++] = vid;
        }
      }
      return { stamp, evacStamp };
    }

    _floodSafeCandidates(originId, allowRiver, stopOpts = null) {
      if (!Number.isInteger(originId) || originId < 0 || !this._ensureEvacBuffers() || originId > this._evacMaxId) {
        const dMap = this.sim.bfsGraphDist([originId], allowRiver, 32);
        const list = [];
        for (const [tid] of dMap.entries()) {
          const tp = this.sim.provById.get(tid);
          if (tp && tp.passable && tp.kind !== 'wasteland' && !tp.isFloodedNow) {
            list.push(tid);
          }
        }
        return list;
      }
      const stamp = this._bumpEvacStamp();
      const provArr = this._evacProvArr;
      const queue = this._evacQueue;
      const depth = this._evacDepth;
      const evacStamp = this._evacStamp;
      const conn = stopOpts?.conn || null;
      const stopMode = stopOpts?.mode || null;
      const blocked = stopOpts?.blocked || null;
      let foundDry4 = false;

      let head = 0;
      let tail = 0;
      evacStamp[originId] = stamp;
      depth[originId] = 0;
      queue[tail++] = originId;
      const list = [];
      const originP = provArr[originId];
      if (originP && originP.passable && originP.kind !== 'wasteland' && !originP.isFloodedNow) {
        list.push(originId);
        if (stopMode === 'non_refugee' && conn && originId < conn.footSize.length && conn.footSize[originId] >= 2) {
          return list;
        }
        if (stopMode === 'refugee' && !blocked?.has(originId) && conn && originId < conn.footSize.length && conn.footSize[originId] >= 4) {
          foundDry4 = true;
        }
      }

      while (head < tail) {
        const u = queue[head++];
        const d = depth[u];
        if (d >= 32) continue;
        const pu = provArr[u];
        const nbs = pu?.neighbors;
        if (!nbs) continue;
        let stopNow = false;
        for (let i = 0; i < nbs.length; i++) {
          const nb = nbs[i];
          const vid = nb.id;
          if (evacStamp[vid] === stamp) continue;
          if (!allowRiver && nb.crossing === 'river') continue;
          const pv = provArr[vid];
          if (!pv || !pv.passable) continue;
          evacStamp[vid] = stamp;
          depth[vid] = d + 1;
          queue[tail++] = vid;
          if (pv.kind !== 'wasteland' && !pv.isFloodedNow) {
            list.push(vid);
            if (stopMode === 'non_refugee' && conn && vid < conn.footSize.length && conn.footSize[vid] >= 2) {
              stopNow = true;
              break;
            }
            if (stopMode === 'refugee') {
              if (!foundDry4 && !blocked?.has(vid) && conn && vid < conn.footSize.length && conn.footSize[vid] >= 4) {
                foundDry4 = true;
              }
              if (list.length >= 40 && foundDry4) {
                stopNow = true;
                break;
              }
            }
          }
        }
        if (stopNow) break;
      }
      return list;
    }

    _dryComponentSize(startTileId, limit = 6) {
      const conn = this.sim.getDryConnectivity?.();
      if (conn && Number.isInteger(startTileId) && startTileId >= 0 && startTileId < conn.footSize.length) {
        const startP = this.sim.provById.get(startTileId);
        if (!startP || !startP.passable || startP.isFloodedNow) return 0;
        return Math.min(limit, conn.footSize[startTileId] || 0);
      }
      const startP = this.sim.provById.get(startTileId);
      if (!startP || !startP.passable || startP.isFloodedNow) return 0;
      const seen = new Set([startTileId]);
      const queue = [startTileId];
      for (let i = 0; i < queue.length && seen.size < limit; i++) {
        const cur = queue[i];
        const cp = this.sim.provById.get(cur);
        for (const edge of cp?.neighbors || []) {
          if (seen.has(edge.id) || !this._canCrossDryEdge(cur, edge.id)) continue;
          seen.add(edge.id);
          queue.push(edge.id);
          if (seen.size >= limit) break;
        }
      }
      return seen.size;
    }

    _findNearestFloodSafeTile(originId, opts = {}) {
      if (originId == null) return null;
      const blocked = opts.blocked || null;
      const forRefugee = Boolean(opts.forRefugee);
      let memoKey = null;
      if (this._floodSafeMemo) {
        let actorSig = '';
        if (forRefugee) {
          const a = opts.probeActor;
          if (a) {
            let minCash = 0;
            if (Array.isArray(a.refugeeCohorts) && a.refugeeCohorts.length > 0) {
              minCash = Infinity;
              for (let i = 0; i < a.refugeeCohorts.length; i++) {
                const c = a.refugeeCohorts[i].cash;
                if (c < minCash) minCash = c;
              }
            }
            actorSig = `${a.sourceSettlementId || ''}|${a.refugeeRationDays ?? 24}|${minCash}|${a.households ?? 5}`;
          } else {
            actorSig = 'default';
          }
        }
        const blockedSig = blocked && blocked.size > 0
          ? [...blocked].sort((x, y) => Number(x) - Number(y)).join(',')
          : '';
        memoKey = `${originId}|${forRefugee ? 1 : 0}|${actorSig}|${blockedSig}`;
        if (this._floodSafeMemo.has(memoKey)) return this._floodSafeMemo.get(memoKey);
      }

      const finish = (res) => {
        if (memoKey !== null && this._floodSafeMemo) this._floodSafeMemo.set(memoKey, res);
        return res;
      };

      const conn = this.sim.getDryConnectivity?.() || null;
      const stopOpts = forRefugee
        ? { mode: 'refugee', conn, blocked }
        : { mode: 'non_refugee', conn };
      let cands = this._floodSafeCandidates(originId, false, stopOpts);
      if (cands.length === 0) cands = this._floodSafeCandidates(originId, true, stopOpts);
      if (cands.length === 0) return finish(null);

      if (forRefugee) {
        const probeBase = opts.probeActor || {
          id: 'probe_refugee',
          role: 'refugee',
          households: 5,
          refugeeRationDays: 24,
          refugeeCohorts: [{ households: 5, rations: 24, cash: 0, departedDay: this.sim.totalDays || 1 }],
          sourceSettlementId: null,
        };
        const hasRations = !Number.isFinite(probeBase.refugeeRationDays) || probeBase.refugeeRationDays >= 0;
        if (hasRations) {
          const eligibleByComp = conn ? new Map() : null;
          const eligibleAll = conn ? null : [];
          for (const s of this.sim.settlements) {
            if (!s || blocked?.has(s.anchor_id)) continue;
            const stock = this._getRefugeeAsylumStock(s, probeBase.sourceSettlementId);
            if (!stock || !this._canUseRefugeeAsylum(probeBase, s, 0)) continue;
            if (conn) {
              const cid = s.anchor_id < conn.footId.length ? conn.footId[s.anchor_id] : -1;
              if (cid < 0) continue;
              let bucket = eligibleByComp.get(cid);
              if (!bucket) {
                bucket = [];
                eligibleByComp.set(cid, bucket);
              }
              bucket.push({ s, stock });
            } else {
              eligibleAll.push({ s, stock });
            }
          }
          const hasAnyEligible = conn ? eligibleByComp.size > 0 : eligibleAll.length > 0;
          if (hasAnyEligible) {
            const maxProbe = Math.min(cands.length, 40);
            for (let i = 0; i < maxProbe; i++) {
              const tid = cands[i];
              if (blocked?.has(tid)) continue;
              const pre = conn
                ? (tid < conn.footId.length ? eligibleByComp.get(conn.footId[tid]) : null)
                : eligibleAll;
              if (!pre || pre.length === 0) continue;
              const host = this._pickRefugeeAsylumTarget(
                { ...probeBase, provId: tid, path: [], stepProgress: 0 },
                blocked,
                null,
                { anyMatch: true, prefiltered: pre }
              );
              if (host) return finish(tid);
            }
          }
        }
        for (const tid of cands) {
          if (!blocked?.has(tid) && this._dryComponentSize(tid, 4) >= 4) return finish(tid);
        }
      } else {
        for (const tid of cands) {
          if (this._dryComponentSize(tid, 2) >= 2) return finish(tid);
        }
      }
      return finish(cands[0]);
    }

    evacuateFloodedActors() {
      let movedCount = 0;
      const blocked = this._getHostileRedZoneTiles();
      const prevMemo = this._floodSafeMemo;
      this._floodSafeMemo = prevMemo || new Map();
      try {
        for (const a of this.actors) {
          const p = this.sim.provById.get(a.provId);
          if (!p || !p.isFloodedNow) continue;
          const safeId = this._findNearestFloodSafeTile(a.provId, {
            forRefugee: a.role === 'refugee',
            blocked: a.role === 'refugee' ? blocked : null,
            probeActor: a,
          });
          if (safeId) {
            a.provId = safeId;
            a.path = [];
            a.stepProgress = 0;
            if (a.role === 'refugee') {
              this._planRefugeeTravel(a, blocked);
            }
            movedCount += 1;
          }
        }
      } finally {
        this._floodSafeMemo = prevMemo;
      }
      return movedCount;
    }

    computeFriendlyAnchorDistMap() {
      const seeds = [];
      for (const s of this.sim.settlements) {
        if (s.is_reserved_slot || !s.anchor_id) continue;
        if (s.owner === 'player') {
          seeds.push(s.anchor_id);
          continue;
        }
        if (!this.sim.isSettlementHostile(s) && (s.discoveredByPlayer || this.sim.isExplored(s.anchor_id))) {
          const relScore = this.sim.settlementRelations?.[s.id] || 0;
          const isFriendlyTown = (s.id === 'cap_jieyi' && this.sim.diplomacy.jieyi === 'friendly')
            || (s.id === 'town_quwo' && this.sim.diplomacy.quwo === 'friendly');
          const activePact = Boolean(this.sim.getNpcAlliance(s.id))
            || ((this.sim.marriagePacts?.[s.id] || 0) > this.sim.totalDays);
          if (isFriendlyTown || relScore >= 40 || activePact) {
            seeds.push(s.anchor_id);
          }
        }
      }
      for (const a of this.actors) {
        if (a.faction === 'player' && a.role === 'player_army' && a.provId) {
          seeds.push(a.provId);
        }
      }
      if (seeds.length === 0 && this.sim.playerSettlementId) {
        const ps = this.sim.settlementById.get(this.sim.playerSettlementId);
        if (ps) seeds.push(ps.anchor_id);
      }
      return this.sim.bfsGraphDist(seeds, false, 999);
    }

    _isFrontierTile(pid) {
      const p = this.sim.provById.get(pid);
      if (!p || !p.passable || p.kind === 'wasteland' || !this.sim.isExplored(pid)) return false;
      for (const nb of p.neighbors) {
        if (nb.crossing === 'river') continue;
        const np = this.sim.provById.get(nb.id);
        if (np && np.passable && np.kind !== 'wasteland' && !this.sim.isExplored(nb.id)) {
          return true;
        }
      }
      return false;
    }

    findBestFrontierTile(scout) {
      if (!scout) return null;
      this.syncPlayerReconTier(true);
      const nowDay = this.sim.totalDays || 1;
      scout.tempBlacklist = scout.tempBlacklist || {};
      for (const k of Object.keys(scout.tempBlacklist)) {
        if (scout.tempBlacklist[k] <= nowDay) delete scout.tempBlacklist[k];
      }

      const maxR = scout.maxExploreRadius ?? 14;
      const hasRadiusCap = Number.isFinite(maxR);
      const friendlyDist = this.computeFriendlyAnchorDistMap();
      let allowedSet = null;
      if (hasRadiusCap) {
        allowedSet = new Set();
        for (const [tid, fd] of friendlyDist.entries()) {
          if (fd <= maxR) allowedSet.add(tid);
        }
      }

      // 规避敌对强军 1 格警戒范围
      const dangerTiles = new Set();
      for (const h of this.actors) {
        if (h.role === 'hostile' && h.hp >= 15) {
          dangerTiles.add(h.provId);
          const hp = this.sim.provById.get(h.provId);
          if (hp) {
            for (const nb of hp.neighbors) {
              if (nb.crossing !== 'river') dangerTiles.add(nb.id);
            }
          }
        }
      }

      const distMap = new Map([[scout.provId, 0]]);
      const cameFrom = new Map([[scout.provId, null]]);
      const q = [scout.provId];
      let head = 0;
      const frontiers = [];

      while (head < q.length) {
        const u = q[head++];
        const d = distMap.get(u);
        const pu = this.sim.provById.get(u);
        if (!pu) continue;
        const fdu = friendlyDist.get(u) ?? 9999;

        if ((!hasRadiusCap || fdu <= maxR) && d >= 1 && !scout.tempBlacklist[u] && !dangerTiles.has(u) && this._isFrontierTile(u)) {
          frontiers.push({ id: u, dist: d, friendlyDist: fdu });
        }

        for (const nb of pu.neighbors) {
          if (nb.crossing === 'river' || distMap.has(nb.id)) continue;
          const np = this.sim.provById.get(nb.id);
          if (!np || !np.passable || np.kind === 'wasteland' || np.isFloodedNow) continue;
          if (dangerTiles.has(nb.id) && !dangerTiles.has(u)) continue;
          const fdNb = friendlyDist.get(nb.id) ?? 9999;
          // 严格限制在半径内寻路（若斥候当前在圈外则仅允许向圈内贴近）
          if (hasRadiusCap && fdNb > maxR && fdNb >= fdu) continue;
          distMap.set(nb.id, d + 1);
          cameFrom.set(nb.id, u);
          q.push(nb.id);
        }
      }

      if (frontiers.length === 0) return null;

      // 优先近距离且周围 3 格内未探迷雾密度 >= 2 的前沿格，杜绝贴边打转
      const candidates = frontiers.slice(0, 42);
      const scored = [];
      for (const f of candidates) {
        const localMap = this.sim.bfsGraphDist([f.id], true, 3);
        let fogCount3 = 0;
        for (const nid of localMap.keys()) {
          const np = this.sim.provById.get(nid);
          if (np && np.passable && np.kind !== 'wasteland' && !this.sim.isExplored(nid)) {
            fogCount3 += 1;
          }
        }
        const penalty = fogCount3 >= 2 ? 0 : 12;
        const moveDist = f.dist === 0 ? 1.5 : f.dist;
        const score = moveDist * 1.4 - Math.min(20, fogCount3) * 0.45 + penalty;
        scored.push({ id: f.id, dist: f.dist, fogCount3, score });
      }
      scored.sort((a, b) => a.score - b.score);

      for (const cand of scored.slice(0, 12)) {
        const bfsPath = [];
        let cur = cand.id;
        while (cur !== null && cur !== scout.provId) {
          bfsPath.push(cur);
          cur = cameFrom.get(cur) ?? null;
        }
        bfsPath.reverse();
        if (cur === scout.provId && bfsPath.length > 0) {
          return { tileId: cand.id, path: bfsPath, fogCount3: cand.fogCount3 };
        }
      }
      return null;
    }

    autoExploreWithScout(quiet = false, targetScoutId = null) {
      if ((this.sim.labor?.recon || 0) <= 0) {
        return { ok: false, noReconLabor: true, msg: '尚未编组斥候人户（请先于主邑「人力分配」调拨 1–2 户充任斥候）。' };
      }
      this.syncPlayerReconUnits({ quiet: true });
      const scouts = this.actors.filter((a) => a.faction === 'player' && a.role === 'player_scout' && (a.hp ?? 0) > 0);
      const scout = (targetScoutId ? scouts.find((s) => s.id === targetScoutId) : null)
        || (this.selectedActorId ? scouts.find((s) => s.id === this.selectedActorId) : null)
        || scouts.find((s) => !s.autoExplore)
        || scouts[0]
        || this.ensurePlayerStarterScout();
      if (!scout) return { ok: false, msg: '需先立社定居并分配斥候人户方能自动探雾。' };
      if ((scout.hp ?? 0) <= 0) return { ok: false, msg: '侦察人员已溃散。' };
      const best = this.findBestFrontierTile(scout);
      if (!best) {
        scout.autoExplore = false;
        scout.exploreTargetTile = null;
        scout.stuckDays = 0;
        scout.reportBadge = null;
        const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
        if (ps && scout.provId !== ps.anchor_id) {
          this.orderMove(scout.id, ps.anchor_id, { keepAuto: false, quiet: true });
        }
        let msg;
        scout.scoutMode = 'frontier_watch';
        if (scout.reconTier === 'hunter') {
          msg = '【前沿警戒】猎户已探明方圆 14 格，转入前沿警戒与林野捕猎（视野 4 格、识破 3 格内伏兵、每季补贴粮财）；点亮《斥候烽火与山地战法》可解锁远探。';
        } else if (Number.isFinite(scout.maxExploreRadius)) {
          msg = `【前沿警戒】宗社斥候已探明方圆 ${scout.maxExploreRadius} 格，转入前沿警戒与林野捕猎（视野 4 格、识破伏兵、每季补贴粮财）；升城或分封可继续远探。`;
        } else {
          msg = '【河东探明 · 前沿警戒】疆域已尽数探明，宗社斥候转入前沿警戒与林野捕猎（视野 4 格、识破 3 格内伏兵、每季补贴粮财）！';
        }
        this.sim.pushEvent(msg);
        this.sim.emitToast(msg);
        return { ok: false, radiusCapped: Number.isFinite(scout.maxExploreRadius), msg };
      }

      const keepProgress = Boolean(quiet && scout.autoExplore && scout.path && scout.path.length > 0);
      const res = this.orderMove(scout.id, best.tileId, {
        keepAuto: true,
        quiet,
        precomputedPath: best.path,
        preserveProgress: keepProgress,
      });
      if (!res.ok) {
        scout.tempBlacklist[best.tileId] = (this.sim.totalDays || 1) + 30;
        return { ok: false, msg: res.reason };
      }
      scout.autoExplore = true;
      scout.exploreTargetTile = best.tileId;
      scout.stuckDays = 0;
      scout.lastProvId = scout.provId;
      scout.reportBadge = '探';
      this.selectedActorId = scout.id;
      if (!quiet) {
        const radiusNote = Number.isFinite(scout.maxExploreRadius) ? `（方圆 ${scout.maxExploreRadius} 格内）` : '';
        this.sim.pushEvent(`【Frontier 探雾】${scout.name}锁定前沿迷雾区${radiusNote}，附近 ${best.fogCount3} 未探格，阔步推进！`);
      }
      return { ok: true, targetId: best.tileId, scoutId: scout.id };
    }

    stopAutoExplore(targetScoutId = null) {
      const targets = this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_scout'
        && (!targetScoutId || a.id === targetScoutId)
      ));
      if (targets.length === 0) return false;
      for (const scout of targets) {
        scout.autoExplore = false;
        scout.exploreTargetTile = null;
        scout.stuckDays = 0;
        scout.reportBadge = null;
        scout.path = [];
      }
      this.sim.pushEvent(`【召回待命】${targets.map((s) => s.name).join('、')}已停止自动探雾，原地待命。`);
      return true;
    }

    _getCampAnchorById(campId, fallbackType = null) {
      const camps = this.sim.nomadCamps || [];
      const exact = campId ? camps.find((c) => c.id === campId) : null;
      if (exact?.anchor_id) return exact.anchor_id;
      const byType = fallbackType ? camps.find((c) => c.nomadType === fallbackType) : null;
      if (byType?.anchor_id) return byType.anchor_id;
      return camps[0]?.anchor_id || 1;
    }

    _getExpansionStandingSpecs() {
      const legacyIds = new Set(['ai_jieyi_patrol', 'ai_jieyi_chariot', 'ai_quwo_patrol']);
      return this._getAllStandingPatrolSpecs().filter((spec) => !legacyIds.has(spec.id));
    }

    _ensureExpansionActorsOnce() {
      const hasYi = Boolean(this.sim.settlementById.get('cap_yi') && !this.sim.settlementById.get('cap_yi').is_reserved_slot);
      if (!hasYi) return;
      for (const spec of this._getExpansionStandingSpecs()) {
        const hasAnySquad = this.actors.some((a) => (
          a.id === spec.id
          || a.patrolSpecId === spec.id
          || (typeof a.id === 'string' && a.id.startsWith(`${spec.id}_s`))
        ));
        const hasRecovery = Object.keys(this.townPatrolRecovery || {}).some((k) => (
          k === spec.id || k === `${spec.id}_gate` || k.startsWith(`${spec.id}_s`)
        ));
        if (hasAnySquad || hasRecovery) continue;
        const town = this.sim.settlementById.get(spec.townId);
        if (!town || town.is_reserved_slot || town.owner !== spec.faction) continue;
        this._spawnStandingPatrolSquads(town, spec, { preserveGate: true });
      }
      if (!this.actors.some((a) => a.id === 'ai_jin_north_caravan')) {
        const stops = ['cap_jieyi', 'town_quwo', 'cap_yi', 'town_huo', 'v_jinzhong']
          .map((sid) => this.sim.settlementById.get(sid)?.anchor_id)
          .filter(Boolean);
        if (stops.length >= 3) {
          this.actors.push({
            id: 'ai_jin_north_caravan',
            name: '汾谷晋南北行商队',
            faction: 'neutral',
            role: 'caravan',
            unitKey: 'unit_supply',
            spriteType: 'actor_caravan',
            provId: stops[1],
            hp: 18,
            maxHp: 18,
            morale: 45,
            maxMorale: 45,
            chariot: true,
            ambush: false,
            ambushDaysLeft: 0,
            ambushMoving: false,
            facing: 1,
            path: [],
            stepProgress: 0,
            patrolTargets: stops,
            patrolIdx: 0,
          });
        }
      }
      if (!this.actors.some((a) => a.id === 'ai_henei_caravan')) {
        const hStops = ['cap_yi', 'v_taihang_east', 'town_henei', 'v_henei_huai', 'v_henei_zhiguan', 'town_quwo']
          .map((sid) => this.sim.settlementById.get(sid)?.anchor_id)
          .filter(Boolean);
        if (hStops.length >= 3) {
          this.actors.push({
            id: 'ai_henei_caravan',
            name: '太行河内通商队',
            faction: 'neutral',
            role: 'caravan',
            unitKey: 'unit_supply',
            spriteType: 'actor_caravan',
            provId: hStops[2] || hStops[0],
            hp: 18,
            maxHp: 18,
            morale: 45,
            maxMorale: 45,
            chariot: true,
            ambush: false,
            ambushDaysLeft: 0,
            ambushMoving: false,
            facing: -1,
            path: [],
            stepProgress: 0,
            patrolTargets: hStops,
            patrolIdx: 0,
          });
        }
      }
    }

    _initWorldActors() {
      const sidAnchor = (sid, fallbackName) => (
        this.sim.settlementById.get(sid)?.anchor_id || this._findProv(fallbackName)?.id || 1
      );
      const jieyi = sidAnchor('cap_jieyi', '解邑');
      const quwoTown = sidAnchor('town_quwo', '曲沃邑');
      const xuncheng = sidAnchor('v_xuncheng', '郇城');
      const yishi = sidAnchor('v_yishi', '猗氏');
      const sangquan = sidAnchor('v_sangquan', '桑泉');
      const pingyang = sidAnchor('v_pingyang', '平阳');
      const gujiang = sidAnchor('v_gujiang', '古绛');
      const ruijin = sidAnchor('v_ruijin', '芮津');
      const hanpo = sidAnchor('v_hanpo', '韩坡');
      const pujin = sidAnchor('v_pujin', '蒲津渡');
      const hezhong = sidAnchor('v_hezhong', '河中官渡');
      const yuqiu = sidAnchor('v_yuqiu', '榆丘坞');
      const yuban = this._findProv('虞坂古道')?.id || jieyi;
      const campWest = this._getCampAnchorById('camp_22', 'nomad_tribe');
      const campGreat = this._getCampAnchorById('camp_605', 'nomad_great') || this._getCampAnchorById('camp_23', 'nomad_band') || campWest;
      const fenglingValley = this._findProv('风陵匪谷')?.id || 1;
      const yandaoPass = this._findProv('盐道匪隘')?.id || fenglingValley;

      // 1. 国都【解邑城】官道斥候
      this.actors.push({
        id: 'ai_jieyi_town_scout',
        name: '解邑官道斥候',
        faction: 'jieyi',
        role: 'town_scout',
        unitKey: 'unit_inf_bronze',
        spriteType: 'unit_inf_bronze',
        provId: xuncheng,
        hp: 6,
        maxHp: 6,
        morale: 75,
        maxMorale: 75,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        scoutRange: 5,
        scoutState: 'patrolling',
        reportBadge: '巡',
        monitoredEnemyId: null,
        path: [],
        stepProgress: 0,
        patrolTargets: [jieyi, xuncheng, yuqiu, quwoTown, yuqiu, sangquan, jieyi, yishi, pujin, yishi],
        patrolIdx: 0,
      });

      // 2. 大城【解邑城】与【曲沃邑】常备巡军（按城邑户数历史实力、城门留守与扇区官道分路动态初始化）
      for (const spec of this._getAllStandingPatrolSpecs().filter((s) => ['ai_jieyi_patrol', 'ai_jieyi_chariot', 'ai_quwo_patrol'].includes(s.id))) {
        const town = this.sim.settlementById.get(spec.townId);
        if (!town || town.is_reserved_slot) continue;
        const startProv = spec.startProvName
          ? (this._findProv(spec.startProvName)?.id || town.anchor_id)
          : (spec.startSid ? sidAnchor(spec.startSid, town.name) : town.anchor_id);
        this._spawnStandingPatrolSquads(town, spec, {
          startProvOverride: startProv,
          patrolIdxOverride: spec.id === 'ai_jieyi_chariot' ? 1 : 0,
        });
      }

      // 3. 中立盐商车队
      this.actors.push({
        id: 'ai_salt_caravan',
        name: '晋南盐商车队',
        faction: 'neutral',
        role: 'caravan',
        unitKey: 'unit_supply',
        spriteType: 'actor_caravan',
        provId: pujin,
        hp: 16,
        maxHp: 16,
        morale: 40,
        maxMorale: 40,
        chariot: true,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        path: [],
        stepProgress: 0,
        patrolTargets: [jieyi, pujin],
        patrolIdx: 0,
      });

      // 4. 北境游牧游骑 + 中条山匪掠队（按 V7.0 早期战力规模校准，绑定稳定营寨 ID）
      const mainTribeCampId = this.sim.nomadCamps?.find((c) => c.id === 'camp_22')?.id
        || this.sim.nomadCamps?.find((c) => c.nomadType === 'nomad_tribe')?.id
        || this.sim.nomadCamps?.[0]?.id
        || null;
      this.actors.push({
        id: 'ai_di_raider',
        name: '北岭游骑',
        faction: 'di_tribes',
        role: 'hostile',
        sourceCampId: mainTribeCampId,
        unitKey: 'unit_nomad',
        spriteType: 'unit_nomad',
        provId: campWest,
        hp: 10,
        maxHp: 10,
        morale: this.sim.keyIndex.unit_nomad['基础士气'],
        maxMorale: this.sim.keyIndex.unit_nomad['基础士气'],
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        path: [],
        stepProgress: 0,
        patrolTargets: [campGreat, campWest],
        patrolIdx: 0,
      });

      this._ensureExpansionActorsOnce();

      const isBanditPlayer = this.sim.route === 'bandit';
      this.actors.push({
        id: 'ai_bandit_raider',
        name: isBanditPlayer ? '中条野盗散匪' : '中条山匪掠队',
        faction: 'bandits',
        role: 'hostile',
        sourceSettlementId: isBanditPlayer ? null : 'v_zhongzuo',
        unitKey: 'unit_militia_wood',
        spriteType: 'unit_militia_wood',
        provId: fenglingValley,
        hp: 8,
        maxHp: 8,
        morale: 62,
        maxMorale: 62,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        path: [],
        stepProgress: 0,
        patrolTargets: [yandaoPass, fenglingValley],
        patrolIdx: 0,
      });

      // 5. 巡边猎户（仅直辖核心村配置防匪哨探；口头庇护村永不报官索贿）
      const vYishi = this.sim.settlementById.get('v_yishi');
      if (vYishi) this._createHunterScout(vYishi);

      for (const a of this.actors) {
        if (!a.path || a.path.length === 0) {
          this._assignNextPatrolPath(a);
        }
      }
    }

    computeUnitMoraleSpec(unitKey, leaderId = null, isPatrolGuard = false) {
      const mStats = this.sim.keyIndex[unitKey] || this.sim.keyIndex.unit_militia_wood || {};
      const baseMor = (Number(mStats['基础士气']) || 55) + (this.sim.flags?.armyMoraleBonus || 0);
      const milStat = Math.max(0, Number(this.sim.lord?.military ?? 5));
      const spec = leaderId ? this.getLeaderSpec(leaderId) : null;
      const milBonus = spec ? Math.max(0, Number(spec.moraleBonus) || 0) : 0;
      const allowBreak110 = Boolean(spec?.allowBreak110);
      const prestigeAura = typeof this.sim.getPrestigeAuraBonus === 'function'
        ? this.sim.getPrestigeAuraBonus()
        : Math.min(20, Math.floor(Math.max(0, Number(this.sim.prestige) || 0) / 100) * 4);
      const rawTotal = baseMor + milBonus + prestigeAura;
      const inRally = (this.sim.rallyCrusadeActiveSeasons || 0) > 0;
      const cap = inRally ? 120 : ((allowBreak110 && (milStat >= 6 || prestigeAura >= 8 || rawTotal > 100)) ? 110 : 100);
      const maxMorale = Math.min(cap, Math.max(40, Math.round(rawTotal)));
      return {
        baseMor,
        milBonus,
        prestigeAura,
        maxMorale,
        cap,
        leaderId: leaderId || null,
        leaderName: spec ? spec.name : '无将领',
        leaderBonusLabel: spec ? `${spec.name} (+${milBonus})` : '无将领 (+0)',
      };
    }

    getMoraleCombatMultipliers(morale) {
      const m = Math.max(0, Math.min(120, Number(morale) || 0));
      if (m >= 100) {
        const t = (m - 100) / 20;
        return {
          bracket: 'high',
          label: '气贯长虹',
          atkMult: Number((1.25 + 0.15 * t).toFixed(3)),
          defTakenMult: 0.90,
        };
      }
      if (m >= 70) {
        const t = (m - 70) / 29;
        return {
          bracket: 'vigorous',
          label: '军心振作',
          atkMult: Number((1.00 + 0.20 * t).toFixed(3)),
          defTakenMult: 1.00,
        };
      }
      if (m >= 40) {
        const t = (m - 40) / 29;
        return {
          bracket: 'fatigued',
          label: '苦战疲惫',
          atkMult: Number((0.75 + 0.20 * t).toFixed(3)),
          defTakenMult: 1.10,
        };
      }
      if (m >= 1) {
        const t = (m - 1) / 38;
        return {
          bracket: 'shaken',
          label: '军心摇动',
          atkMult: Number((0.45 + 0.25 * t).toFixed(3)),
          defTakenMult: 1.25,
        };
      }
      return {
        bracket: 'routed',
        label: '彻底溃散',
        atkMult: 0.30,
        defTakenMult: 1.45,
      };
    }

    estimateActorCombatPower(a) {
      if (!a) return 0;
      const st = this.sim.keyIndex[a.unitKey] || {};
      const atk = Number(st['单人攻击']) || (a.unitKey === 'unit_nomad' ? 11 : 7);
      const morMul = this.getMoraleCombatMultipliers(a.morale ?? 65).atkMult;
      return Math.max(1, (a.hp || 1) * atk * morMul);
    }

    getPlayerPatrolGuards() {
      return this.actors.filter((a) => a.isPatrolGuard && a.faction === 'player' && (a.hp ?? 0) > 0);
    }

    getPlayerPatrolFormation() {
      return this.sim.patrolGuardState?.formation === 'concentrated' ? 'concentrated' : 'split';
    }

    getPlayerPatrolSplitPlan(totalMen, tier = 4, formation = null) {
      const total = Math.max(0, Math.round(Number(totalMen) || 0));
      const mode = formation || this.getPlayerPatrolFormation();
      if (total <= 0) return { gateReserve: 0, squadCount: 0, squadHps: [] };
      if (mode === 'concentrated' || tier < 5 || total < 80) {
        return { gateReserve: 0, squadCount: 1, squadHps: [total] };
      }
      const gateReserve = Math.round(total * 0.30);
      const fieldPool = Math.max(20, total - gateReserve);
      const squadCount = (tier >= 6 && total >= 180) ? 3 : 2;
      const baseHp = Math.max(12, Math.floor(fieldPool / squadCount));
      let rem = Math.max(0, fieldPool - baseHp * squadCount);
      const squadHps = [];
      for (let i = 0; i < squadCount; i++) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        squadHps.push(baseHp + extra);
      }
      return { gateReserve, squadCount, squadHps };
    }

    setPatrolFormation(formation) {
      const next = formation === 'concentrated' ? 'concentrated' : 'split';
      if (!this.sim.patrolGuardState || typeof this.sim.patrolGuardState !== 'object') {
        this.sim.patrolGuardState = {};
      }
      this.sim.patrolGuardState.formation = next;
      const guards = this.getPlayerPatrolGuards();
      if (guards.some((g) => this.isActorInCombat(g.id) || g.deployedInCombatId)) {
        return { ok: false, msg: '巡卫正在交战中，休战后方可切换分路/集结阵型。' };
      }
      this.syncPatrolGuardFromLabor();
      const label = next === 'split' ? '分路巡哨（城门留守 + 多路官道）' : '集结单队（全员集中巡防）';
      this.sim.pushEvent(`【巡卫变阵】主邑巡逻卫队已切换为「${label}」。`);
      return { ok: true, formation: next, msg: `已切换为${label}` };
    }

    syncPatrolGuardFromLabor() {
      if (this._syncingPatrol) return this.getPatrolGuard();
      this._syncingPatrol = true;
      try {
        const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
        const unlocked = Boolean(ps && (ps.tier || 1) >= 4);
        const desired = unlocked ? Math.max(0, Math.round(Number(this.sim.labor?.patrol) || 0)) : 0;
        const existingAll = this.actors.filter((a) => a.isPatrolGuard && a.faction === 'player');
        const existing = existingAll.find((a) => a.id === 'player_patrol_guard') || existingAll[0] || null;
        if (!unlocked || desired <= 0) {
          for (const g of existingAll) {
            if (!this.isActorInCombat(g.id) && !g.deployedInCombatId) {
              this._removeActor(g.id);
            }
          }
          if (ps) ps.gateGarrisonHp = 0;
          this._syncPatrolGuardStateMirror(null);
          return null;
        }
        if (existingAll.some((g) => this.isActorInCombat(g.id) || g.deployedInCombatId)) {
          return existing;
        }

        const unitKey = this.sim.hasTech('tech_build_3')
          ? 'unit_guard_iron'
          : (this.sim.hasTech('tech_build_2') ? 'unit_inf_bronze' : 'unit_militia_wood');
        const mode = (existing?.patrolMode || this.sim.patrolGuardState?.mode) === 'campaign' ? 'campaign' : 'patrol';
        const attachedArmyId = (mode === 'campaign' && (existing?.attachedArmyId || this.sim.patrolGuardState?.attachedArmyId) && (existing?.attachedArmyId || this.sim.patrolGuardState?.attachedArmyId) !== 'corps_patrol')
          ? (existing?.attachedArmyId || this.sim.patrolGuardState?.attachedArmyId)
          : null;
        const cid = existing ? this._getDefaultCorpsIdForActor(existing) : (attachedArmyId || 'corps_patrol');
        const lid = this.corpsLeaders[cid] ?? existing?.leaderId ?? null;
        this.corpsLeaders[cid] = lid;
        const morSpec = this.computeUnitMoraleSpec(unitKey, lid, mode === 'patrol');
        const radius = this.sim.getPatrolRadiusForSettlement(ps);

        // 征战模式合拢为 1 支满编出征；巡防模式按城级/人数与 formation 决定分路
        const plan = mode === 'campaign'
          ? { gateReserve: 0, squadCount: 1, squadHps: [desired] }
          : this.getPlayerPatrolSplitPlan(desired, ps.tier || 4);
        ps.gateGarrisonHp = plan.gateReserve;

        const sectorRoutes = this._buildSectorPatrolRoutes(ps, 'player', radius, plan.squadCount, false);
        const dirLabels = ['东路', '南路', '西路'];
        const keepIds = new Set();
        let primaryGuard = null;

        for (let i = 0; i < plan.squadCount; i++) {
          const actorId = i === 0 ? 'player_patrol_guard' : `player_patrol_guard_s${i + 1}`;
          keepIds.add(actorId);
          const sqHp = plan.squadHps[i];
          const route = sectorRoutes[i % sectorRoutes.length] || [ps.anchor_id];
          const sqName = plan.squadCount > 1 ? `城镇巡逻卫队·${dirLabels[i % dirLabels.length]}` : '城镇巡逻卫队';
          let g = existingAll.find((a) => a.id === actorId) || null;
          if (g) {
            g.name = sqName;
            g.unitKey = unitKey;
            g.spriteType = unitKey === 'unit_militia_wood' ? 'unit_militia_wood' : 'unit_inf_bronze';
            g.corpsId = cid;
            g.attachedArmyId = attachedArmyId;
            g.leaderId = lid;
            g.patrolMode = mode;
            g.hp = sqHp;
            g.maxHp = sqHp;
            g.maxMorale = morSpec.maxMorale;
            g.morale = Math.max(15, Math.min(morSpec.maxMorale, g.morale ?? morSpec.maxMorale));
            if (g.patrolSectorCount !== plan.squadCount || g.patrolRouteRadius !== radius) {
              g.patrolSectorIdx = i;
              g.patrolSectorCount = plan.squadCount;
              g.patrolTargets = route.length >= 2 ? route : [ps.anchor_id];
              g.patrolIdx = 0;
              g.patrolRouteRadius = radius;
            }
          } else {
            g = {
              id: actorId,
              name: sqName,
              faction: 'player',
              role: 'player_army',
              levyKind: 'main',
              corpsId: cid,
              attachedArmyId,
              leaderId: lid,
              isPatrolGuard: true,
              patrolMode: mode,
              patrolSectorIdx: i,
              patrolSectorCount: plan.squadCount,
              sourceSettlementId: 'player_main',
              originSettlementId: 'player_main',
              commanderId: null,
              unitKey,
              spriteType: unitKey === 'unit_militia_wood' ? 'unit_militia_wood' : 'unit_inf_bronze',
              provId: (i > 0 && route.length >= 2) ? route[1] : ps.anchor_id,
              hp: sqHp,
              maxHp: sqHp,
              morale: morSpec.maxMorale,
              maxMorale: morSpec.maxMorale,
              chariot: false,
              ambush: false,
              ambushDaysLeft: 0,
              ambushMoving: false,
              facing: 1,
              path: [],
              stepProgress: 0,
              patrolTargets: route.length >= 2 ? route : [ps.anchor_id],
              patrolIdx: 0,
              patrolRouteRadius: radius,
            };
            this.actors.push(g);
          }
          if (i === 0) primaryGuard = g;
        }

        for (const g of existingAll) {
          if (!keepIds.has(g.id)) this._removeActor(g.id);
        }
        this._syncPatrolGuardStateMirror(primaryGuard);
        return primaryGuard;
      } finally {
        this._syncingPatrol = false;
      }
    }

    recruitOrUpdatePatrolGuard(requestedMen = null) {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!ps || (ps.tier || 1) < 4) {
        return { ok: false, msg: '主邑晋升 T4「邑」后方可组建常驻「城镇巡逻卫队」。' };
      }
      const existing = this.getPatrolGuard();
      if (existing && (this.isActorInCombat(existing.id) || existing.deployedInCombatId)) {
        return { ok: false, msg: '巡卫正在阵前交战，休战后方可调整常驻人数。' };
      }
      const patCap = this.sim.getPatrolGuardCap(ps);
      const curPatrol = Math.max(0, Math.round(Number(this.sim.labor?.patrol) || 0));
      const remainingCap = Math.max(0, patCap - curPatrol);
      if (remainingCap <= 0) {
        return { ok: false, msg: `城镇巡逻卫队已达当前人口比例上限（${curPatrol}/${patCap} 人）。` };
      }
      const totalHh = this.sim.totalHouseholds();
      const usedLabor = Object.values(this.sim.labor || {}).reduce((acc, val) => acc + Math.max(0, Number(val) || 0), 0);
      const freeIdle = Math.max(0, totalHh - (this.sim.expeditionLaborLocked || 0) - usedLabor);
      const addTarget = requestedMen != null
        ? Math.max(0, Math.round(Number(requestedMen) || 0))
        : Math.min(freeIdle, remainingCap);
      if (addTarget <= 0) {
        return { ok: false, msg: freeIdle <= 0 ? '暂无空闲民户，请先于「治邑」腾出人手再调入【🛡 巡逻卫队】槽位。' : '请指定有效增编人数。' };
      }
      const actualAdd = Math.min(freeIdle, addTarget, remainingCap);
      if (actualAdd <= 0) {
        return { ok: false, msg: '暂无空闲民户，请先于「治邑」调整人力槽再编入巡卫。' };
      }
      const ok = this.sim.adjustLabor('patrol', actualAdd);
      if (!ok) {
        return { ok: false, msg: '调入【巡逻卫队】常驻槽失败（可能无闲置人口、已达上限或巡卫交战中）。' };
      }
      const guard = this.getPatrolGuard();
      this.sim.pushEvent(`【编制城镇巡逻卫队】由「治邑」拨入 +${actualAdd} 户常驻脱产巡卫（现 ${guard?.hp || actualAdd}/${patCap} 人，不占征兵名额亦不折减全邑劳作）。`);
      this.audio?.play('march');
      return { ok: true, army: guard, added: actualAdd, cap: patCap };
    }

    setPatrolGuardMode(mode, optArg = undefined) {
      const guard = this.getPatrolGuard();
      if (!guard) return { ok: false, msg: '尚未组建城镇巡逻卫队。' };
      if (this.isActorInCombat(guard.id) || guard.deployedInCombatId) {
        return { ok: false, msg: '「城镇巡逻卫队」正在阵前交战，休战或撤出战斗后方可切换编制！' };
      }
      const validMode = mode === 'campaign' ? 'campaign' : 'patrol';
      let targetCorpsOpt = undefined;
      let leaderOpt = undefined;
      let quietOpt = false;
      if (optArg && typeof optArg === 'object') {
        targetCorpsOpt = optArg.targetCorpsId;
        leaderOpt = optArg.leaderId;
        quietOpt = Boolean(optArg.quiet);
      } else if (typeof optArg === 'string') {
        if (optArg === 'INDEPENDENT' || optArg === 'corps_patrol') {
          targetCorpsOpt = 'INDEPENDENT';
        } else if (optArg.startsWith('corps_')) {
          targetCorpsOpt = optArg;
        } else if (optArg === 'cmd_1' || optArg === 'cmd_2') {
          targetCorpsOpt = undefined;
        } else {
          leaderOpt = optArg;
        }
      }

      const oldCid = this._getDefaultCorpsIdForActor(guard);
      const oldLid = this.corpsLeaders[oldCid] ?? guard.leaderId ?? null;

      if (validMode === 'campaign') {
        let attachCid = null;
        if (targetCorpsOpt === 'INDEPENDENT' || targetCorpsOpt === 'corps_patrol') {
          attachCid = null;
        } else if (targetCorpsOpt) {
          attachCid = this._resolveCorpsIdFromCmdOrId(targetCorpsOpt);
          if (attachCid === 'corps_patrol') attachCid = null;
        } else {
          attachCid = this._findDefaultLevyCorpsId();
        }
        guard.patrolMode = 'campaign';
        guard.attachedArmyId = attachCid;
        guard.corpsId = attachCid || 'corps_patrol';
        guard.targetActorId = null;
        guard.retreatingToAnchor = null;

        if (!attachCid && leaderOpt !== undefined && leaderOpt !== 'cmd_1') {
          const res = this.assignCorpsLeader('corps_patrol', leaderOpt || null);
          if (!res.ok) return res;
        }
        const newCid = guard.corpsId;
        const newLid = this.corpsLeaders[newCid] ?? null;
        this.corpsLeaders[newCid] = newLid;
        this._recalcUnitMoraleForLeaderChange(guard, oldLid, newLid);
        if (oldCid !== newCid) {
          this._vacateCorpsLeaderIfEmpty(oldCid);
          if (this.selectedCorpsId === oldCid) {
            this.selectedCorpsId = newCid;
            this.selectedCommanderId = newCid;
            this.activeCorpsId = newCid;
          }
        }
        this._syncPatrolGuardStateMirror(guard);
        this.syncMobilizedLabor();
        guard.orderStatusText = this.getActorOrderMeta(guard).statusText;
        if (!quietOpt) {
          if (attachCid) {
            this.sim.pushEvent(`【巡卫并入军团】「城镇巡逻卫队」已转为征战编制并并入【${this.getCorpsDefaultName(attachCid)}】统一指挥（暂停本土稳盘加成）。`);
          } else {
            this.sim.pushEvent('【巡卫编入征战】「城镇巡逻卫队」独立转为野战编制出征（暂停本土巡防稳盘加成）。');
          }
        }
      } else {
        guard.patrolMode = 'patrol';
        guard.attachedArmyId = null;
        guard.corpsId = 'corps_patrol';
        guard.targetAttackSettlementId = null;
        guard.targetActorId = null;
        guard.interceptTargetId = null;
        const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
        if (ps && guard.provId !== ps.anchor_id && !this.isActorInCombat(guard.id)) {
          guard.path = this.findPathAStar(guard.provId, ps.anchor_id, guard.chariot);
          this._updateActorFacing(guard);
        }
        if (leaderOpt !== undefined && leaderOpt !== 'cmd_1') {
          const res = this.assignCorpsLeader('corps_patrol', leaderOpt || null);
          if (!res.ok) return res;
        }
        const patLid = this.corpsLeaders['corps_patrol'] ?? null;
        this._recalcUnitMoraleForLeaderChange(guard, oldLid, patLid);
        if (oldCid !== 'corps_patrol') {
          this._vacateCorpsLeaderIfEmpty(oldCid);
        }
        this._syncPatrolGuardStateMirror(guard);
        this.syncMobilizedLabor();
        guard.orderStatusText = this.getActorOrderMeta(guard).statusText;
        if (!quietOpt) {
          this.sim.pushEvent('【脱离归城巡防】「城镇巡逻卫队」恢复本土巡防：按编制比例提供稳定度均衡加成并自动清剿境内游匪。');
        }
      }
      this.syncPatrolGuardFromLabor();
      this.audio?.play('policy');
      return {
        ok: true,
        mode: guard.patrolMode,
        attachedArmyId: guard.attachedArmyId || null,
        corpsId: guard.corpsId,
        patrolBonus: this.sim.computeStabilityEquilibrium().patrolBonus,
        orderMeta: this.getActorOrderMeta(guard),
      };
    }

    activateRallyCrusade() {
      const r = this.sim.applyPolicy('rally_crusade');
      if (!r.ok) return r;
      const seenRefs = new WeakSet();
      const seenIds = new Set();
      for (const cb of this.combats || []) {
        if (cb.player && !seenRefs.has(cb.player)) {
          seenRefs.add(cb.player);
          if (cb.player.id) seenIds.add(cb.player.id);
          cb.player.maxMorale = 120;
          cb.player.morale = Math.min(120, Math.round((cb.player.morale ?? 55) + 20));
        }
        for (const pu of cb.playerUnits || []) {
          if (pu.id) seenIds.add(pu.id);
        }
      }
      for (const a of this.actors) {
        if (a.faction !== 'player' || a.role !== 'player_army' || (a.hp ?? 0) <= 0) continue;
        if (seenRefs.has(a) || seenIds.has(a.id) || a.deployedInCombatId || this.isActorInCombat(a.id)) continue;
        seenRefs.add(a);
        seenIds.add(a.id);
        a.maxMorale = 120;
        a.morale = Math.min(120, Math.round((a.morale ?? 55) + 20));
      }
      this.audio?.play('march');
      return { ok: true, msg: r.msg };
    }

    _stepPatrolGuardAI() {
      const guards = this.getPlayerPatrolGuards().filter((g) => (g.patrolMode || 'patrol') === 'patrol');
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (guards.length === 0 || !ps || (ps.tier || 1) < 4) return;

      const radius = this.sim.getPatrolRadiusForSettlement(ps);
      const patZone = this._getSettlementPatrolZone(ps, 'player', radius, { avoidForeign: true });
      const visionRadius = 4 + (this.sim.flags?.scoutVisionBonus || 0);
      const fieldHostiles = this.actors.filter((e) => (
        !this.isActorInCombat(e.id)
        && !e.deployedInCombatId
        && this._isFieldHostileActor(e)
        && !((e.role === 'roaming_bandit' || e.role === 'bandit_raider') && this._banditKeepsPeaceWithPlayer(e))
      ));
      const passVer = typeof this.sim.getPassabilityVersion === 'function' ? this.sim.getPassabilityVersion() : 0;

      for (const guard of guards) {
        if (this.isActorInCombat(guard.id) || guard.deployedInCombatId) continue;

        const { outnumberedThreat, bestInterceptTarget } = this._assessPatrolThreats(
          guard, ps, patZone, visionRadius, fieldHostiles
        );

        if (outnumberedThreat) {
          guard.targetActorId = null;
          guard.interceptTargetId = null;
          const alertInfo = this._raiseTownBeaconAlert(ps, outnumberedThreat, patZone);
          if (guard.retreatingToAnchor !== ps.anchor_id) {
            guard.retreatingToAnchor = ps.anchor_id;
            const alertTxt = alertInfo.nearCity && guards.length > 1 ? '并举烽召回各路分队合守城门' : '并急报回防';
            this.sim.pushEvent(
              `【巡卫告警回防】${guard.name}侦见强敌【${outnumberedThreat.name}】${outnumberedThreat.clusterCount > 1 ? '等集群' : ''}（约 ${outnumberedThreat.clusterHp} 人，多于本队 ${guard.hp} 人），已${alertTxt}【${ps.name}】！`
            );
          }
          if (guard.provId !== ps.anchor_id) {
            const retForeign = this._getForeignTerritoryTilesForPatrol('player');
            const retPath = this.findPathAStar(guard.provId, ps.anchor_id, Boolean(guard.chariot), {
              preferRoad: true,
              avoidTiles: retForeign,
              strictAvoid: !retForeign.has(guard.provId),
            });
            if (retPath.length > 0) guard.path = retPath;
          } else {
            guard.path = [];
          }
          continue;
        }

        // 近城烽燧戒备：强敌距主邑 <= 8 格时，其他扇区分队立刻收拢回防城门合兵
        const beacon = this._getTownBeaconAlert(ps.id);
        if (beacon && beacon.nearCity) {
          guard.targetActorId = null;
          guard.retreatingToAnchor = ps.anchor_id;
          if (guard.provId !== ps.anchor_id) {
            const retForeign = this._getForeignTerritoryTilesForPatrol('player');
            const retPath = this.findPathAStar(guard.provId, ps.anchor_id, Boolean(guard.chariot), {
              preferRoad: true,
              avoidTiles: retForeign,
              strictAvoid: !retForeign.has(guard.provId),
              maxExpand: 1200,
            });
            if (retPath.length > 0) guard.path = retPath;
          } else {
            guard.path = [];
          }
          continue;
        }

        if (bestInterceptTarget) {
          const nearestEnemy = bestInterceptTarget.actor;
          guard.retreatingToAnchor = null;
          guard.targetActorId = nearestEnemy.id;
          if (guard.provId === nearestEnemy.provId) {
            const existingCb = this.getCombatAtProv(guard.provId);
            if (existingCb) this._joinExistingCombat(existingCb, guard, true);
            else this._startCombat(guard, nearestEnemy, { _fromStep: true });
            continue;
          }
          if (bestInterceptTarget.path.length > 0) {
            guard.path = bestInterceptTarget.path;
          }
          continue;
        }

        // 无敌情或原目标已逃出巡防圈：清空追击锁，沿各自扇区官道恢复巡逻
        guard.targetActorId = null;
        guard.retreatingToAnchor = null;
        if (!Array.isArray(guard.patrolTargets) || guard.patrolTargets.length < 2
            || guard.patrolRouteRadius !== radius || guard.patrolRouteConnVer !== passVer) {
          const secCount = Math.max(1, Number(guard.patrolSectorCount) || 1);
          const secIdx = Math.max(0, Number(guard.patrolSectorIdx) || 0);
          const rebuilt = secCount > 1
            ? (this._buildSectorPatrolRoutes(ps, 'player', radius, secCount, Boolean(guard.chariot))[secIdx % secCount] || [])
            : this._buildRoadPatrolTargets(ps, 'player', radius, Boolean(guard.chariot));
          guard.patrolTargets = rebuilt.length >= 2 ? rebuilt : [ps.anchor_id];
          guard.patrolIdx = 0;
          guard.patrolRouteRadius = radius;
          guard.patrolRouteConnVer = passVer;
        }
        if ((!guard.path || guard.path.length === 0) && guard.patrolTargets.length >= 2) {
          this._assignNextPatrolPath(guard);
        }
      }
    }

    /**
     * 集结低战力「木石乡勇」（unit_militia_wood：攻6 防6 士气55）
     * 开局立村时默认无常备军，仅在敌迫近告警或玩家手动征发时集结。
     */
    _nextFreeLevyCorpsId() {
      for (let i = 1; i <= 12; i++) {
        const cid = `corps_levy_${i}`;
        const used = this.actors.some(
          (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === cid
        );
        if (!used) return cid;
      }
      return `corps_levy_${Date.now().toString(36).slice(-4)}`;
    }

    mobilizeMilitia(provId, count = 15, emergency = false, opts = {}) {
      const originSid = opts.originSettlementId || opts.sourceSettlementId || 'player_main';
      const isMain = originSid === 'player_main' || originSid === 'player' || originSid === this.sim.playerSettlementId;
      const srcS = isMain
        ? (this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null)
        : this.sim.settlementById.get(originSid);
      const maxCap = srcS ? this.sim.getSettlementMaxArmyCap(srcS) : Math.floor((this.sim.getMainLevyBaseHouseholds?.() || this.sim.totalHouseholds?.() || 15) * 0.5);
      const deployed = this.getDeployedMenForSettlement(isMain ? 'player_main' : originSid);
      const room = Math.max(0, maxCap - deployed);
      if (room <= 0) return null;
      const addCount = Math.min(room, Math.max(1, Math.round(count || 1)));
      const unitKey = opts.unitKey || (this.sim.hasTech('tech_build_3')
        ? 'unit_guard_iron'
        : (this.sim.hasTech('tech_build_2') ? 'unit_inf_bronze' : 'unit_militia_wood'));
      const unitName = opts.customName || (
        unitKey === 'unit_nomad'
          ? '春秋游骑'
          : (String(unitKey).startsWith('unit_chariot')
            ? '亲卫战车'
            : (unitKey === 'unit_guard_iron'
              ? (emergency ? '铁器亲卫（急援）' : '主邑铁器亲卫')
              : (unitKey === 'unit_inf_bronze'
                ? (emergency ? '青铜轻步（急援）' : '主邑青铜轻步')
                : (emergency ? '主邑乡勇（鸣锣守御）' : '主邑乡勇'))))
      );
      const sourceSid = opts.sourceSettlementId || 'player_main';
      const levyKind = opts.levyKind || (sourceSid === 'player_main' ? 'main' : 'vassal');
      const reqCorpsId = opts.corpsId
        || (opts.commanderId === 'cmd_2' ? 'corps_levy_2' : (opts.commanderId === 'cmd_1' ? 'corps_levy_1' : null));

      const existing = opts.campaignId || opts.separate ? null : sourceSid === 'player_main'
        ? this.actors.find((a) => (
          a.faction === 'player'
          && a.role === 'player_army'
          && !a.isPatrolGuard
          && a.unitKey === unitKey
          && !a.deployedInCombatId
          && !this.isActorInCombat(a.id)
          && a.provId === provId
          && (!a.sourceSettlementId || a.sourceSettlementId === 'player_main' || String(a.sourceSettlementId).startsWith('player'))
          && (!reqCorpsId || this._getDefaultCorpsIdForActor(a) === reqCorpsId)
        ))
        : this.actors.find((a) => (
          a.faction === 'player'
          && a.role === 'player_army'
          && !a.isPatrolGuard
          && !a.deployedInCombatId
          && !this.isActorInCombat(a.id)
          && a.unitKey === unitKey
          && a.sourceSettlementId === sourceSid && !a.campaignId
        ));
      if (existing) {
        const cid = this._getDefaultCorpsIdForActor(existing);
        const curLid = this.corpsLeaders[cid] ?? existing.leaderId ?? null;
        this.corpsLeaders[cid] = curLid;
        existing.corpsId = cid;
        existing.leaderId = curLid;
        existing.unitKey = unitKey;
        existing.name = unitName;
        existing.sourceSettlementId = sourceSid;
        existing.originSettlementId = originSid;
        existing.levyKind = levyKind;
        const oldHp = Math.max(0, existing.hp || 0);
        const mSpecEx = this.computeUnitMoraleSpec(unitKey, curLid, false);
        const oldMor = Number.isFinite(existing.morale) ? existing.morale : mSpecEx.maxMorale;
        existing.hp = oldHp + addCount;
        existing.maxHp = Math.max(existing.maxHp, existing.hp);
        existing.maxMorale = mSpecEx.maxMorale;
        const blendedMor = Math.round(((oldHp * oldMor) + (addCount * mSpecEx.maxMorale)) / Math.max(1, existing.hp));
        existing.morale = Math.max(15, Math.min(mSpecEx.maxMorale, blendedMor));
        this.selectedActorId = existing.id;
        this.syncMobilizedLabor();
        return existing;
      }

      const assignedCorpsId = opts.campaignId ? 'corps_' + opts.campaignId : reqCorpsId || (
        sourceSid === 'player_main'
          ? (this.actors.some((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === 'corps_levy_1')
            ? this._nextFreeLevyCorpsId()
            : 'corps_levy_1')
          : `corps_vassal_${originSid}`
      );
      const corpsExists = this.actors.some(
        (a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0 && this._getDefaultCorpsIdForActor(a) === assignedCorpsId
      );
      const lid = opts.leaderId !== undefined
        ? (opts.leaderId || null)
        : (corpsExists ? (this.corpsLeaders[assignedCorpsId] ?? null) : null);
      this.corpsLeaders[assignedCorpsId] = lid;

      const hp = addCount;
      const mSpec = this.computeUnitMoraleSpec(unitKey, lid, false);
      const mor = mSpec.maxMorale;
      const armyId = opts.campaignId ? 'army_' + opts.campaignId + '_' + sourceSid : sourceSid === 'player_main'
        ? (this.actors.some((a) => a.id === 'player_militia') ? `player_militia_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}` : 'player_militia')
        : `army_levy_${sourceSid}_${Date.now().toString(36).slice(-4)}`;
      const army = {
        ...(opts.campaignId ? { campaignId: opts.campaignId } : {}),
        id: armyId,
        name: unitName,
        faction: 'player',
        role: 'player_army',
        levyKind,
        corpsId: assignedCorpsId,
        leaderId: lid,
        sourceSettlementId: sourceSid,
        originSettlementId: originSid,
        commanderId: null,
        unitKey,
        spriteType: unitKey === 'unit_nomad'
          ? 'unit_nomad'
          : (String(unitKey).startsWith('unit_chariot')
            ? 'unit_chariot_town'
            : (unitKey === 'unit_militia_wood' ? 'unit_militia_wood' : 'unit_inf_bronze')),
        provId,
        hp,
        maxHp: hp,
        morale: mor,
        maxMorale: mor,
        chariot: Boolean(opts.chariot || String(unitKey).startsWith('unit_chariot')),
        ...(String(unitKey).startsWith('unit_chariot') ? { chariotCount: Math.max(1, Math.floor(hp / 10)) } : {}),
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        path: [],
        stepProgress: 0,
      };
      this.actors.push(army);
      if (!opts.campaignId) {
        this.selectedActorId = army.id;
        this.selectedCorpsId = null;
      }
      this.syncMobilizedLabor();
      return army;
    }

    getArcherRecruitment(settlementId = this.sim.playerSettlementId, requested = 1) {
      const s = this.sim.settlementById.get(settlementId);
      const main = s?.id === this.sim.playerSettlementId;
      const treasury = this.sim.resources;
      if (this.sim.phase !== 'playing' || !s || s.is_reserved_slot || (s.owner !== 'player' && s.owner !== 'player_bandit'))
        return { ok: false, msg: '请选择我方已建聚落。' };
      if ((s.tier || 1) < 3) return { ok: false, msg: 'T3 垒壁大鄙解锁' };
      const room = Math.max(0, this.sim.getSettlementMaxArmyCap(s) - this.getDeployedMenForSettlement(s.id));
      const count = Math.min(room, Math.max(1, Math.round(Number(requested) || 1)));
      const wood = count * 3, wealth = count * 2;
      if (!count) return { ok: false, msg: '征召兵额已满' };
      if (treasury.wood < wood || treasury.wealth < wealth) return { ok: false, msg: `需 ${wood} 木石、${wealth} 财` };
      return { ok: true, count, wood, wealth, s, main };
    }

    recruitArchers(settlementId, count) {
      const quote = this.getArcherRecruitment(settlementId, count);
      if (!quote.ok) return quote;
      const { s, main, wood, wealth } = quote;
      const source = main ? 'player_main' : s.id;
      const army = this.mobilizeMilitia(s.anchor_id, quote.count, false, {
        sourceSettlementId: source, originSettlementId: source, unitKey: 'unit_archer', customName: '弓箭手',
      });
      if (!army) return { ok: false, msg: '征召兵额已满' };
      this.sim.resources.wood -= wood;
      this.sim.resources.wealth -= wealth;
      const msg = `【募集弓箭手】${s.name}募 ${quote.count} 人，耗 ${wood} 木石、${wealth} 财。`;
      this.sim.pushEvent(msg);
      return { ...quote, army, msg };
    }

    getPolityEnlistedForceBreakdown(polityKey = 'player') {
      const NON_MILITARY_ROLES = new Set([
        'player_scout', 'hunter_scout', 'town_scout', 'companion_scout', 'recon',
        'caravan', 'player_caravan', 'seat_caravan', 'refugee', 'messenger',
      ]);
      const breakdown = {
        polityKey,
        totalMen: 0,
        cavalryMen: 0,
        chariotMen: 0,
        chariotCount: 0,
        infantryMen: 0,
        archerMen: 0,
      };
      const addMen = (unitKey, men, extraArcher = 0) => {
        const hp = Math.max(0, Math.round(Number(men) || 0));
        if (hp <= 0) return;
        breakdown.totalMen += hp;
        if (unitKey === 'unit_nomad') {
          breakdown.cavalryMen += hp;
        } else if (unitKey && String(unitKey).startsWith('unit_chariot')) {
          breakdown.chariotMen += hp;
          breakdown.chariotCount += Math.floor(hp / 10);
        } else if (unitKey === 'unit_archer') {
          breakdown.archerMen += hp;
        } else {
          const arch = Math.min(hp, Math.max(0, Math.round(Number(extraArcher) || 0)));
          breakdown.archerMen += arch;
          breakdown.infantryMen += (hp - arch);
        }
      };

      const countedInCombat = new Set();
      for (const cb of (this.combats || [])) {
        for (const u of [...(cb.playerUnits || []), ...(cb.enemyUnits || [])]) {
          const actor = this.actors.find((a) => a.id === u.id);
          const fac = actor?.faction || u.warFaction || null;
          if (fac !== polityKey) continue;
          if (actor && NON_MILITARY_ROLES.has(actor.role)) continue;
          countedInCombat.add(u.id);
          const live = Math.max(0, Math.round(u.liveHp ?? u.contributeHp ?? 0));
          addMen(u.unitKey || actor?.unitKey || 'unit_militia_wood', live, u.archerCount || 0);
        }
      }

      for (const a of (this.actors || [])) {
        if (!a || (a.hp || 0) <= 0) continue;
        if (a.faction !== polityKey) continue;
        if (NON_MILITARY_ROLES.has(a.role)) continue;
        if (a.alliedDeployment || a.role === 'roaming_bandit' || a.role === 'bandit_raider' || a.role === 'nomad_raider') continue;
        if (countedInCombat.has(a.id) || a.deployedInCombatId || this.isActorInCombat(a.id)) continue;
        addMen(a.unitKey || 'unit_militia_wood', a.hp, a.archerCount || 0);
      }

      return breakdown;
    }

    computeSpecialBranchMaxAdd(polityKey, branchKey, opts = {}) {
      const bd = this.getPolityEnlistedForceBreakdown(polityKey);
      const extraTotal = Math.max(0, Math.round(Number(opts.extraTotalMen) || 0));
      const T = bd.totalMen + extraTotal;
      if (branchKey === 'cavalry') {
        const C = bd.cavalryMen;
        // 要求 (C + x) * 10 <= (T + x)  <=>  9*x <= T - 10*C
        let maxAdd = Math.max(0, Math.floor((T - 10 * C) / 9));
        while ((C + maxAdd + 1) * 10 <= (T + maxAdd + 1)) maxAdd += 1;
        while (maxAdd > 0 && (C + maxAdd) * 10 > (T + maxAdd)) maxAdd -= 1;
        return {
          ...bd,
          maxAddMen: maxAdd,
          ratioCapPct: 10,
          currentRatioPct: T > 0 ? Number(((C / T) * 100).toFixed(1)) : 0,
        };
      }
      if (branchKey === 'chariot') {
        const K = bd.chariotMen;
        // 要求 (K + 10*m) * 20 <= (T + 10*m)  <=>  19*(10*m) <= T - 20*K
        let maxMen = Math.max(0, Math.floor((T - 20 * K) / 19));
        while ((K + maxMen + 1) * 20 <= (T + maxMen + 1)) maxMen += 1;
        while (maxMen > 0 && (K + maxMen) * 20 > (T + maxMen)) maxMen -= 1;
        const maxChariots = Math.floor(maxMen / 10);
        return {
          ...bd,
          maxChariots,
          maxAddMen: maxChariots * 10,
          ratioCapPct: 5,
          currentRatioPct: T > 0 ? Number(((K / T) * 100).toFixed(1)) : 0,
        };
      }
      return { ...bd, maxAddMen: 0, maxChariots: 0, ratioCapPct: 0, currentRatioPct: 0 };
    }

    getCavalryRecruitment(settlementId = this.sim.playerSettlementId, requested = 1, opts = {}) {
      const s = this.sim.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.kind === 'bandit') {
        return { ok: false, reasonCode: 'invalid_seat', msg: '请选择有效已建聚落。' };
      }
      const isPlayer = s.id === this.sim.playerSettlementId || s.owner === 'player' || this.sim.isDirectPlayerSubject?.(s);
      const polityKey = isPlayer ? 'player' : this.sim.getPolityKeyForSettlement(s);
      const tier = Number(s.tier || 1);
      const capInfo = this.computeSpecialBranchMaxAdd(polityKey, 'cavalry', opts);
      const isMain = s.id === this.sim.playerSettlementId;
      const sourceSid = isMain ? 'player_main' : s.id;
      const maxCap = this.sim.getSettlementMaxArmyCap(s);
      const deployed = this.getDeployedMenForSettlement(sourceSid);
      const room = Math.max(0, maxCap - deployed);
      const maxRecruitable = Math.min(room, capInfo.maxAddMen);
      const baseMeta = {
        settlementId: s.id,
        settlementName: s.name,
        polityKey,
        tier,
        maxCap,
        deployed,
        room,
        totalMen: capInfo.totalMen,
        cavalryMen: capInfo.cavalryMen,
        maxByRatio: capInfo.maxAddMen,
        maxRecruitable,
        ratioCapPct: 10,
      };
      if (tier < 5) {
        return { ...baseMeta, ok: false, reasonCode: 'tier_locked', msg: '征召地需达到 T5「大城」方可征召游骑。' };
      }
      if (room <= 0) {
        return { ...baseMeta, ok: false, reasonCode: 'seat_cap_full', msg: `${s.name}征召兵额已满（${deployed}/${maxCap} 人）。` };
      }
      const reqCount = Math.max(1, Math.round(Number(requested) || 1));
      if (capInfo.maxAddMen <= 0 || reqCount > capInfo.maxAddMen) {
        const afterRatio = capInfo.totalMen + reqCount > 0
          ? (((capInfo.cavalryMen + reqCount) / (capInfo.totalMen + reqCount)) * 100).toFixed(1)
          : '100.0';
        return {
          ...baseMeta,
          ok: false,
          reasonCode: 'ratio_cap',
          requested: reqCount,
          msg: `游骑最多占势力在编兵力 10%（当前游骑 ${capInfo.cavalryMen}/${capInfo.totalMen} 人，最多再征 ${capInfo.maxAddMen} 人；征 ${reqCount} 人后占比 ${afterRatio}%）。`,
        };
      }
      const count = Math.min(room, capInfo.maxAddMen, reqCount);
      const inc = this.sim.getIncrementalLevyCost(count, Math.max(1, maxCap));
      const grainCost = Math.max(1, inc.grainCost);
      const wealthCost = count * 3;
      const seasonGrainUpkeep = Math.round(count * 0.85);
      const resGrain = isPlayer ? (this.sim.resources.grain || 0) : (this.sim.ensureSettlementStock(s).grain || 0);
      const resWealth = isPlayer ? (this.sim.resources.wealth || 0) : (this.sim.ensureSettlementStock(s).wealth || 0);
      if (resGrain < grainCost || resWealth < wealthCost) {
        return {
          ...baseMeta,
          ok: false,
          reasonCode: 'insufficient_resources',
          count,
          grainCost,
          wealthCost,
          seasonGrainUpkeep,
          msg: `军粮或财用不足（需 ${grainCost} 粮、${wealthCost} 财）。`,
        };
      }
      return {
        ...baseMeta,
        ok: true,
        count,
        men: count,
        grainCost,
        wealthCost,
        seasonGrainUpkeep,
        postRatioPct: Number((((capInfo.cavalryMen + count) / (capInfo.totalMen + count)) * 100).toFixed(1)),
        s,
        isPlayer,
        isMain,
      };
    }

    recruitCavalry(settlementId = this.sim.playerSettlementId, count = 1, opts = {}) {
      const q = this.getCavalryRecruitment(settlementId, count, opts);
      if (!q.ok) return q;
      const { s, isPlayer, isMain } = q;
      let army = null;
      if (isPlayer) {
        const source = isMain ? 'player_main' : s.id;
        army = this.mobilizeMilitia(s.anchor_id, q.count, false, {
          sourceSettlementId: source,
          originSettlementId: source,
          unitKey: 'unit_nomad',
          customName: isMain ? '主邑游骑' : `${s.name}游骑`,
          corpsId: opts.corpsId || null,
          separate: Boolean(opts.separate),
        });
        if (!army) return { ok: false, reasonCode: 'seat_cap_full', msg: '征召兵额已满。' };
        this.sim.resources.grain = Math.max(0, (this.sim.resources.grain || 0) - q.grainCost);
        this.sim.resources.wealth = Math.max(0, (this.sim.resources.wealth || 0) - q.wealthCost);
      } else {
        const st = this.sim.ensureSettlementStock(s);
        st.grain = Math.max(0, (st.grain || 0) - q.grainCost);
        st.wealth = Math.max(0, (st.wealth || 0) - q.wealthCost);
        army = {
          id: `npc_cav_${s.id}_${Date.now().toString(36)}_${Math.floor(this.sim.random() * 999)}`,
          name: `${s.name}游骑`,
          faction: q.polityKey,
          role: opts.role || 'patrol',
          sourceSettlementId: s.id,
          originSettlementId: s.id,
          unitKey: 'unit_nomad',
          spriteType: 'unit_nomad',
          provId: s.anchor_id,
          hp: q.count,
          maxHp: q.count,
          morale: 68,
          maxMorale: 68,
          chariot: false,
          facing: 1,
          path: [],
          stepProgress: 0,
        };
        this.actors.push(army);
      }
      const msg = `【征召游骑】${s.name}新征游骑 ${q.count} 人（占比 ${q.postRatioPct}% / 上限 10%），耗 ${q.grainCost} 粮、${q.wealthCost} 财。`;
      this.sim.pushEvent(msg);
      return { ...q, army, msg };
    }

    getChariotRecruitment(settlementId = this.sim.playerSettlementId, requestedChariots = 1, opts = {}) {
      const s = this.sim.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.kind === 'bandit') {
        return { ok: false, reasonCode: 'invalid_seat', msg: '请选择有效已建聚落。' };
      }
      const isPlayer = s.id === this.sim.playerSettlementId || s.owner === 'player' || this.sim.isDirectPlayerSubject?.(s);
      const polityKey = isPlayer ? 'player' : this.sim.getPolityKeyForSettlement(s);
      const tier = Number(s.tier || 1);
      const hasTech = isPlayer
        ? Boolean(this.sim.hasTech('tech_build_4'))
        : Boolean(s.techUnlocked?.includes('tech_build_4'));
      const capInfo = this.computeSpecialBranchMaxAdd(polityKey, 'chariot', opts);
      const isMain = s.id === this.sim.playerSettlementId;
      const sourceSid = isMain ? 'player_main' : s.id;
      const maxCap = this.sim.getSettlementMaxArmyCap(s);
      const deployed = this.getDeployedMenForSettlement(sourceSid);
      const room = Math.max(0, maxCap - deployed);
      const availHorses = this.sim.getAvailableHorses(s.id);
      const maxByRoom = Math.floor(room / 10);
      const maxByHorses = Math.floor(availHorses / 4);
      const maxChariotsRecruitable = Math.min(maxByRoom, maxByHorses, capInfo.maxChariots);

      const baseMeta = {
        settlementId: s.id,
        settlementName: s.name,
        polityKey,
        tier,
        hasTech,
        maxCap,
        deployed,
        room,
        availHorses,
        horsesPerChariot: 4,
        menPerChariot: 10,
        totalMen: capInfo.totalMen,
        chariotMen: capInfo.chariotMen,
        chariotCount: capInfo.chariotCount,
        maxByRatioChariots: capInfo.maxChariots,
        maxChariotsRecruitable,
        ratioCapPct: 5,
      };

      if (opts.rawMen != null && (Number(opts.rawMen) <= 0 || Number(opts.rawMen) % 10 !== 0)) {
        return { ...baseMeta, ok: false, reasonCode: 'whole_chariot_only', msg: '战车须按整乘征发（1 乘 = 10 人）。' };
      }
      const reqNum = Number(requestedChariots);
      if (!Number.isInteger(reqNum) || reqNum < 1) {
        return { ...baseMeta, ok: false, reasonCode: 'whole_chariot_only', msg: '战车须按整乘（≥ 1 乘，1 乘 = 10 人）征发。' };
      }
      const lockReasons = [];
      if (tier < 6) lockReasons.push('征召地需达到 T6「诸侯国都」');
      if (!hasTech) lockReasons.push('需完成「车战礼制与夯土城防」（tech_build_4）');
      if (lockReasons.length > 0) {
        return { ...baseMeta, ok: false, reasonCode: 'locked', msg: `${lockReasons.join('，且')}。` };
      }

      const chariots = reqNum;
      const men = chariots * 10;
      const needHorses = chariots * 4;
      if (room < men) {
        return { ...baseMeta, ok: false, reasonCode: 'seat_cap_full', chariots, men, msg: `${s.name}可用兵额不足（需 ${men} 人，余 ${room} 人）。` };
      }
      if (chariots > capInfo.maxChariots) {
        const afterRatio = (((capInfo.chariotMen + men) / (capInfo.totalMen + men)) * 100).toFixed(1);
        return {
          ...baseMeta,
          ok: false,
          reasonCode: 'ratio_cap',
          chariots,
          men,
          msg: `战车最多占势力在编兵力 5%（当前战车 ${capInfo.chariotCount} 乘/${capInfo.chariotMen} 人，最多再征 ${capInfo.maxChariots} 乘；征 ${chariots} 乘后占比 ${afterRatio}%）。`,
        };
      }
      if (availHorses < needHorses) {
        return {
          ...baseMeta,
          ok: false,
          reasonCode: 'insufficient_horses',
          chariots,
          men,
          needHorses,
          msg: `可用车马不足（${chariots} 乘需 ${needHorses} 匹战马，当前仅 ${availHorses} 匹）。`,
        };
      }
      const inc = this.sim.getIncrementalLevyCost(men, Math.max(1, maxCap));
      const grainCost = Math.max(5, inc.grainCost);
      const woodCost = chariots * 12;
      const wealthCost = chariots * 20;
      const seasonGrainUpkeep = Math.round(men * 1.2);
      const resGrain = isPlayer ? (this.sim.resources.grain || 0) : (this.sim.ensureSettlementStock(s).grain || 0);
      const resWood = isPlayer ? (this.sim.resources.wood || 0) : (this.sim.ensureSettlementStock(s).wood || 0);
      const resWealth = isPlayer ? (this.sim.resources.wealth || 0) : (this.sim.ensureSettlementStock(s).wealth || 0);
      if (resGrain < grainCost || resWood < woodCost || resWealth < wealthCost) {
        return {
          ...baseMeta,
          ok: false,
          reasonCode: 'insufficient_resources',
          chariots,
          men,
          needHorses,
          grainCost,
          woodCost,
          wealthCost,
          seasonGrainUpkeep,
          msg: `物资不足（${chariots} 乘需 ${grainCost} 粮、${woodCost} 木石、${wealthCost} 财）。`,
        };
      }
      return {
        ...baseMeta,
        ok: true,
        chariots,
        men,
        needHorses,
        grainCost,
        woodCost,
        wealthCost,
        seasonGrainUpkeep,
        postRatioPct: Number((((capInfo.chariotMen + men) / (capInfo.totalMen + men)) * 100).toFixed(1)),
        s,
        isPlayer,
        isMain,
      };
    }

    recruitChariots(settlementId = this.sim.playerSettlementId, chariots = 1, opts = {}) {
      const q = this.getChariotRecruitment(settlementId, chariots, opts);
      if (!q.ok) return q;
      const { s, isPlayer, isMain } = q;
      let army = null;
      if (isPlayer) {
        const source = isMain ? 'player_main' : s.id;
        army = this.mobilizeMilitia(s.anchor_id, q.men, false, {
          sourceSettlementId: source,
          originSettlementId: source,
          unitKey: 'unit_chariot_town',
          chariot: true,
          customName: isMain ? '主邑亲卫战车' : `${s.name}亲卫战车`,
          corpsId: opts.corpsId || null,
          separate: Boolean(opts.separate),
        });
        if (!army) return { ok: false, reasonCode: 'seat_cap_full', msg: '征召兵额已满。' };
        army.chariot = true;
        army.chariotCount = Math.max(1, Math.floor((army.hp || q.men) / 10));
        this.sim.resources.grain = Math.max(0, (this.sim.resources.grain || 0) - q.grainCost);
        this.sim.resources.wood = Math.max(0, (this.sim.resources.wood || 0) - q.woodCost);
        this.sim.resources.wealth = Math.max(0, (this.sim.resources.wealth || 0) - q.wealthCost);
        this.sim.adjustAvailableHorses(s.id, -q.needHorses);
      } else {
        const st = this.sim.ensureSettlementStock(s);
        st.grain = Math.max(0, (st.grain || 0) - q.grainCost);
        st.wood = Math.max(0, (st.wood || 0) - q.woodCost);
        st.wealth = Math.max(0, (st.wealth || 0) - q.wealthCost);
        this.sim.adjustAvailableHorses(s.id, -q.needHorses);
        army = {
          id: `npc_chariot_${s.id}_${Date.now().toString(36)}_${Math.floor(this.sim.random() * 999)}`,
          name: `${s.name}亲卫战车`,
          faction: q.polityKey,
          role: opts.role || 'patrol',
          sourceSettlementId: s.id,
          originSettlementId: s.id,
          unitKey: 'unit_chariot_town',
          spriteType: 'unit_chariot_town',
          provId: s.anchor_id,
          hp: q.men,
          maxHp: q.men,
          chariotCount: q.chariots,
          morale: 80,
          maxMorale: 80,
          chariot: true,
          facing: 1,
          path: [],
          stepProgress: 0,
        };
        this.actors.push(army);
      }
      const msg = `【征发战车】${s.name}新征战车 ${q.chariots} 乘（${q.men} 人，占比 ${q.postRatioPct}% / 上限 5%），耗 ${q.needHorses} 匹战马、${q.grainCost} 粮、${q.woodCost} 木石、${q.wealthCost} 财。`;
      this.sim.pushEvent(msg);
      return { ...q, army, msg };
    }

    draftMilitiaPolicy(requestedCount = null) {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!ps) return { ok: false, mode: 'none', msg: '尚未立村定居。' };
      const isObjReq = requestedCount && typeof requestedCount === 'object';
      const rawCount = isObjReq ? requestedCount.count : requestedCount;
      const rawArcher = isObjReq ? Math.round(Number(requestedCount.archerCount) || 0) : 0;
      const targetCorpsId = isObjReq ? (requestedCount.corpsId || null) : null;
      const maxCap = this.sim.getSettlementMaxArmyCap(ps);
      const deployed = this.getDeployedMenForSettlement('player_main');
      const room = Math.max(0, maxCap - deployed);
      if (room <= 0) {
        return {
          ok: false,
          mode: 'full',
          msg: `主邑现役征兵已满（${deployed}/${maxCap} 人），请先增户或于下方「解甲归农」后再征。`,
        };
      }
      if (rawArcher > 0 && (ps.tier || 1) < 3) {
        return { ok: false, mode: 'locked', msg: 'T3 垒壁大鄙解锁弓箭手。' };
      }
      const parsedReq = rawCount == null ? NaN : Math.round(Number(rawCount));
      const reqCount = Number.isFinite(parsedReq) && parsedReq > 0
        ? Math.min(room, Math.max(1, parsedReq))
        : room;
      const archerCount = Math.max(0, Math.min(reqCount, rawArcher));
      const frontCount = Math.max(0, reqCount - archerCount);
      const st = this.sim.getDraftStatus(deployed > 0, deployed, reqCount, archerCount);
      if (!st.ok) return { ok: false, mode: st.mode, msg: st.label };

      let frontArmy = null;
      let archerArmy = null;
      if (frontCount > 0) {
        frontArmy = this.mobilizeMilitia(ps.anchor_id, frontCount, false, {
          sourceSettlementId: 'player_main',
          originSettlementId: 'player_main',
          levyKind: 'main',
          corpsId: targetCorpsId,
        });
      }
      const sharedCorpsId = frontArmy ? this._getDefaultCorpsIdForActor(frontArmy) : targetCorpsId;
      if (archerCount > 0) {
        archerArmy = this.mobilizeMilitia(ps.anchor_id, archerCount, false, {
          sourceSettlementId: 'player_main',
          originSettlementId: 'player_main',
          levyKind: 'main',
          unitKey: 'unit_archer',
          customName: '弓箭手',
          corpsId: sharedCorpsId,
        });
      }
      const mainArmy = frontArmy || archerArmy;
      if (!mainArmy) {
        return { ok: false, mode: 'full', msg: '征发受限于非脱产民户征召上限。' };
      }
      if (frontArmy && archerArmy) {
        this.selectedCorpsId = this._getDefaultCorpsIdForActor(frontArmy);
        this.selectedActorId = frontArmy.id;
      }
      const grainCost = st.grainCost || 1;
      const stabCost = st.stabCost || 1;
      const woodCost = st.woodCost || 0;
      const wealthCost = st.wealthCost || 0;
      this.sim.resources.grain = Math.max(0, this.sim.resources.grain - grainCost);
      this.sim.resources.wood = Math.max(0, (this.sim.resources.wood || 0) - woodCost);
      this.sim.resources.wealth = Math.max(0, (this.sim.resources.wealth || 0) - wealthCost);
      this.sim.stability = Math.max(0, Number((this.sim.stability - stabCost).toFixed(2)));
      this.sim.recordSettlementDraftSuccess('player_main');
      const nowDep = this.getDeployedMenForSettlement('player_main');
      const effPct = Math.round((this.sim.getWorkEfficiency ? this.sim.getWorkEfficiency() : 1) * 100);
      const compTxt = frontCount > 0 && archerCount > 0
        ? `前排 ${frontCount} 人 + 弓箭手 ${archerCount} 人`
        : (archerCount > 0 ? `弓箭手 ${archerCount} 人` : `前排 ${frontCount} 人`);
      const extraCostTxt = `${woodCost > 0 ? `、木石 ${woodCost}` : ''}${wealthCost > 0 ? `、财货 ${wealthCost}` : ''}`;
      this.sim.pushEvent(`【征召】耗粮 ${grainCost}${extraCostTxt}、稳 -${stabCost}，于 ${ps.name} 集结 ${compTxt}（征召兵现 ${nowDep}/${maxCap} 人 · 全邑劳作效率 ${effPct}%）。`);
      return {
        ok: true,
        mode: 'draft',
        added: reqCount,
        frontCount,
        archerCount,
        deployed: nowDep,
        cap: maxCap,
        grainCost,
        stabCost,
        woodCost,
        wealthCost,
        army: mainArmy,
        frontArmy,
        archerArmy,
        msg: `已征召 ${compTxt}（征召现 ${nowDep}/${maxCap} · 全邑效率 ${effPct}%）。`,
      };
    }

    _detachPatrolFromLevyCorpsIfEmpty(corpsId) {
      if (!corpsId || corpsId === 'corps_patrol') return;
      const hasOtherUnits = this.actors.some((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && !a.isPatrolGuard
        && (a.hp ?? 0) > 0
        && this._getDefaultCorpsIdForActor(a) === corpsId
      ));
      if (hasOtherUnits) return;
      const guard = this.getPatrolGuard();
      if (guard && guard.attachedArmyId === corpsId) {
        const oldLid = this.corpsLeaders[corpsId] ?? guard.leaderId ?? null;
        guard.attachedArmyId = null;
        guard.corpsId = 'corps_patrol';
        this.corpsLeaders[corpsId] = null;
        this._recalcUnitMoraleForLeaderChange(guard, oldLid, this.corpsLeaders['corps_patrol'] ?? null);
        this._syncPatrolGuardStateMirror(guard);
        if (this.selectedCorpsId === corpsId) {
          this.selectedCorpsId = 'corps_patrol';
          this.selectedCommanderId = 'corps_patrol';
        }
      }
    }

    disbandMainLevies() {
      const units = this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && !a.isPatrolGuard
        && !a.alliedDeployment
        && !a.deployedInCombatId
        && !this.isActorInCombat(a.id)
        && ((this.getUnitOriginBreakdown(a).player_main || 0) > 0)
      ));
      if (units.length === 0) {
        return { ok: false, mode: 'none', count: 0, msg: '主邑当前暂无可解甲的未交战征召乡勇。' };
      }
      const touchedCorps = new Set();
      let releasedMen = 0;
      for (const u of units) {
        touchedCorps.add(this._getDefaultCorpsIdForActor(u));
        const bd = this.getUnitOriginBreakdown(u);
        const take = Math.max(0, bd.player_main || 0);
        if (String(u.unitKey || '').startsWith('unit_chariot') && take >= 10) {
          this.sim.adjustAvailableHorses(this.sim.playerSettlementId, Math.floor(take / 10) * 4);
        }
        releasedMen += take;
        delete bd.player_main;
        const remainHp = Object.values(bd).reduce((s, v) => s + (Number(v) || 0), 0);
        if (remainHp <= 0) {
          this._removeActor(u.id);
        } else {
          u.originBreakdown = bd;
          u.hp = remainHp;
          u.maxHp = Math.max(remainHp, Math.min(u.maxHp || remainHp, remainHp));
          this._rebalanceOriginBreakdownToHp(u, remainHp);
        }
      }
      for (const cid of touchedCorps) this._detachPatrolFromLevyCorpsIfEmpty(cid);
      this.syncMobilizedLabor();
      this.sim.stability = Math.min(100, Number(((this.sim.stability || 0) + 2).toFixed(2)));
      this.sim.pushEvent(`【全部解甲归农】解散主邑在野征召兵（${releasedMen} 人），全邑恢复 100% 劳作效率，稳定度 +2。`);
      this.audio?.play('policy');
      return { ok: true, mode: 'disband', count: units.length, men: releasedMen, msg: `主邑 ${releasedMen} 名征召兵已解甲归农（稳 +2）。` };
    }

    disbandVassalLevies(settlementId) {
      if (!settlementId || this._matchSourceSid(settlementId, 'player_main')) {
        return this.disbandMainLevies();
      }
      const normSid = this._normalizeOriginSid(settlementId);
      const s = this.sim.settlementById.get(settlementId);
      const units = this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && !a.isPatrolGuard
        && !a.alliedDeployment
        && !a.campaignId
        && !this._isAllianceUnitLocked(a)
        && !a.deployedInCombatId
        && !this.isActorInCombat(a.id)
        && ((this.getUnitOriginBreakdown(a)[normSid] || 0) > 0)
      ));
      if (units.length === 0) {
        return { ok: false, mode: 'none', count: 0, msg: '该属邑当前暂无可遣散的未交战协军。' };
      }
      const touchedCorps = new Set();
      let releasedMen = 0;
      for (const u of units) {
        touchedCorps.add(this._getDefaultCorpsIdForActor(u));
        const bd = this.getUnitOriginBreakdown(u);
        const take = Math.max(0, bd[normSid] || 0);
        releasedMen += take;
        delete bd[normSid];
        const remainHp = Object.values(bd).reduce((acc, v) => acc + (Number(v) || 0), 0);
        if (remainHp <= 0) {
          this._removeActor(u.id);
        } else {
          u.originBreakdown = bd;
          u.hp = remainHp;
          u.maxHp = Math.max(remainHp, Math.min(u.maxHp || remainHp, remainHp));
          this._rebalanceOriginBreakdownToHp(u, remainHp);
        }
      }
      for (const cid of touchedCorps) this._detachPatrolFromLevyCorpsIfEmpty(cid);
      this.syncMobilizedLabor();
      this.audio?.play('policy');
      this.sim.pushEvent(`【属邑解甲】遣散【${s?.name || settlementId}】在外协军（${releasedMen} 人），释还该邑兵额。`);
      return { ok: true, mode: 'disband_vassal', count: units.length, men: releasedMen, msg: `已遣散【${s?.name || settlementId}】协军 ${releasedMen} 人。` };
    }

    disbandMilitia(targetActorId = null) {
      if (!targetActorId) {
        const res = this.disbandMainLevies();
        return res.ok;
      }
      const army = this.getDisbandableUnit(targetActorId);
      if (!army) return false;
      const oldCid = this._getDefaultCorpsIdForActor(army);
      this._removeActor(army.id);
      this._detachPatrolFromLevyCorpsIfEmpty(oldCid);
      this.syncMobilizedLabor();
      this.sim.pushEvent(`【分队解甲】${army.name} ${army.hp} 人解甲，归还所属城邑兵额。`);
      return true;
    }

    getDisbandableUnit(id) {
      const unit = this.actors.find((a) => a.id === id && a.hp > 0 && a.faction === 'player' && a.role === 'player_army');
      return unit && !unit.isPatrolGuard && !unit.campaignId && !this._isAllianceUnitLocked(unit)
        && !unit.deployedInCombatId && !this.isActorInCombat(id) ? unit : null;
    }

    disbandCommanderArmies(corpsOrCmdId) {
      const targetCorpsId = this._resolveCorpsIdFromCmdOrId(corpsOrCmdId);
      if (targetCorpsId === 'corps_patrol') {
        return { ok: false, msg: '常驻巡逻卫队请在「治邑 → 🛡 巡逻卫队」下调编制户数归田。' };
      }
      const units = this.getCommanderArmies(targetCorpsId).filter((u) => (
        !u.isPatrolGuard
        && !u.campaignId
        && !this._isAllianceUnitLocked(u)
        && !this.isActorInCombat(u.id)
        && !u.deployedInCombatId
      ));
      if (units.length === 0) return { ok: false, msg: '该军团暂无未交战征召部队可解甲。' };
      let releasedMen = 0;
      const isVassalCorps = String(targetCorpsId).startsWith('corps_vassal_')
        || units.every((u) => !this._matchSourceSid(u.originSettlementId || u.sourceSettlementId || 'player_main', 'player_main'));
      for (const u of units) {
        if (String(u.unitKey || '').startsWith('unit_chariot') && (u.hp || 0) >= 10) {
          this.sim.adjustAvailableHorses(this.sim.playerSettlementId, Math.floor((u.hp || 0) / 10) * 4);
        }
        releasedMen += Math.max(0, u.hp || 0);
        this._removeActor(u.id);
      }
      this._detachPatrolFromLevyCorpsIfEmpty(targetCorpsId);
      this.syncMobilizedLabor();
      if (isVassalCorps) {
        this.sim.pushEvent(`【属邑解甲】解散【${this.getCorpsDefaultName(targetCorpsId)}】${units.length} 支协军（${releasedMen} 人），释还属邑兵额。`);
        return { ok: true, count: units.length, men: releasedMen, isVassal: true };
      }
      this.sim.stability = Math.min(100, this.sim.stability + 2);
      this.sim.pushEvent(`【军团解甲】解散【${this.getCorpsDefaultName(targetCorpsId)}】${units.length} 支征召军伍归农，稳定度 +2。`);
      return { ok: true, count: units.length, men: releasedMen, isVassal: false };
    }

    rallyCommanderArmies(corpsOrCmdId, targetProvId = null) {
      const targetCorpsId = this._resolveCorpsIdFromCmdOrId(corpsOrCmdId);
      const units = this.getCommanderArmies(targetCorpsId, { includePatrol: true }).filter((u) => !this.isActorInCombat(u.id));
      if (units.length === 0) return { ok: false, msg: '军团暂无可调动分队。' };
      const rallyId = targetProvId || units[0].provId;
      let moved = 0;
      for (const u of units) {
        if (u.provId === rallyId) {
          u.path = [];
          continue;
        }
        const res = this.orderMove(u.id, rallyId, { singleOnly: true, quiet: true });
        if (res.ok) moved += 1;
      }
      const p = this.sim.provById.get(rallyId);
      this.sim.pushEvent(`【🚩 军团集结】下令【${this.getCorpsDefaultName(targetCorpsId)}】${units.length} 支分队向【${p?.name || rallyId}】集结会师！`);
      return { ok: true, rallyId, moved, total: units.length };
    }

    mergeSameTileArmies(corpsOrCmdId = null, opts = {}) {
      const filterCorpsId = corpsOrCmdId ? this._resolveCorpsIdFromCmdOrId(corpsOrCmdId) : null;
      const crossCorps = Boolean(opts && opts.crossCorps);
      const allEligible = this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && !a.isPatrolGuard
        && !a.alliedDeployment
        && !a.campaignId
        && (a.hp ?? 0) > 0
        && !a.deployedInCombatId
        && !this.isActorInCombat(a.id)
      ));
      let targetUnits = allEligible;
      if (filterCorpsId && !crossCorps) {
        targetUnits = allEligible.filter((a) => this._getDefaultCorpsIdForActor(a) === filterCorpsId);
      } else if (filterCorpsId && crossCorps) {
        const corpsTiles = new Set(
          allEligible
            .filter((a) => this._getDefaultCorpsIdForActor(a) === filterCorpsId)
            .map((a) => a.provId)
        );
        targetUnits = allEligible.filter((a) => corpsTiles.has(a.provId));
      }

      const byTileAndUnitType = new Map();
      for (const u of targetUnits) {
        const key = `${u.provId}::${u.unitKey || 'unit_militia_wood'}`;
        if (!byTileAndUnitType.has(key)) byTileAndUnitType.set(key, []);
        byTileAndUnitType.get(key).push(u);
      }

      let mergedGroups = 0;
      let absorbedCount = 0;
      for (const list of byTileAndUnitType.values()) {
        if (list.length < 2) continue;
        // 优先保留属于当前军团、或主邑主力、或兵力最多的分队作为宿主
        list.sort((a, b) => {
          const aIn = filterCorpsId && this._getDefaultCorpsIdForActor(a) === filterCorpsId ? 1 : 0;
          const bIn = filterCorpsId && this._getDefaultCorpsIdForActor(b) === filterCorpsId ? 1 : 0;
          if (aIn !== bIn) return bIn - aIn;
          if (a.id === 'player_militia') return -1;
          if (b.id === 'player_militia') return 1;
          return (b.hp || 0) - (a.hp || 0);
        });
        const anchor = list[0];
        const totalHp = list.reduce((s, u) => s + Math.max(0, u.hp || 0), 0);
        const totalMorWeighted = list.reduce((s, u) => s + Math.max(0, u.hp || 0) * (u.morale || 55), 0);
        const avgMor = Math.round(totalMorWeighted / Math.max(1, totalHp));
        const mergedBreakdown = {};
        let totalArchers = 0;
        for (const u of list) {
          const bd = this.getUnitOriginBreakdown(u);
          for (const [sid, cnt] of Object.entries(bd)) {
            if (cnt > 0) mergedBreakdown[sid] = (mergedBreakdown[sid] || 0) + cnt;
          }
          totalArchers += Math.max(0, Number(u.archerCount) || 0);
        }
        anchor.originBreakdown = mergedBreakdown;
        anchor.hp = totalHp;
        anchor.maxHp = Math.max(anchor.maxHp || totalHp, totalHp);
        anchor.morale = Math.min(anchor.maxMorale || 100, avgMor);
        if (totalArchers > 0) anchor.archerCount = Math.min(totalHp, totalArchers);
        if (filterCorpsId) anchor.corpsId = filterCorpsId;
        this._rebalanceOriginBreakdownToHp(anchor, totalHp);
        const sourceCount = Object.keys(anchor.originBreakdown || {}).length;
        if (sourceCount > 1 && !/合编/.test(anchor.name)) {
          const baseNm = anchor.name.replace(/·[甲乙两分偏]+队$/, '');
          anchor.name = `${baseNm}（合编）`;
        }
        for (let i = 1; i < list.length; i++) {
          this._removeActor(list[i].id);
          absorbedCount += 1;
        }
        mergedGroups += 1;
      }

      if (mergedGroups > 0) {
        this.syncMobilizedLabor();
        const tag = crossCorps ? '跨军团同格收编' : '同格按兵种合编';
        this.sim.pushEvent(`【⚔ ${tag}】已将同地同兵种的 ${mergedGroups} 处兵伍合编整合（归并 ${absorbedCount} 支分队，内部保留各邑来源账本）！`);
        this.audio?.play('march');
        return { ok: true, mergedGroups, absorbedCount };
      }
      return {
        ok: false,
        msg: '当前无处于同一细地、同兵种且未交战的己方多支征召分队可合编。',
      };
    }

    splitArmyUnit(actorId, opts = {}) {
      const makeNewCorps = Boolean(opts && opts.makeNewCorps);
      const a = this.actors.find((it) => it.id === actorId && it.faction === 'player' && it.role === 'player_army' && !it.deployedInCombatId && !it.campaignId);
      if (!a) return { ok: false, msg: '未选中己方在野分队。' };
      if (a.alliedDeployment) return { ok: false, msg: '盟友援军须整队行动。' };
      if (a.isPatrolGuard) return { ok: false, msg: '常驻巡逻卫队须整体行动，不可拆队。' };
      if (this.isActorInCombat(a.id)) return { ok: false, msg: '交战中的分队不可直接拆队。' };
      if ((a.hp || 0) < 12) return { ok: false, msg: `兵力不足 12 人（当前 ${a.hp} 人），难以对半分兵。` };
      const origBd = this.getUnitOriginBreakdown(a);
      const secondHp = Math.floor(a.hp / 2);
      const firstHp = a.hp - secondHp;
      a.hp = firstHp;
      a.maxHp = Math.max(firstHp, a.maxHp || firstHp);
      const firstBd = this._rebalanceOriginBreakdownToHp(a, firstHp);
      const secondBd = {};
      for (const [k, v] of Object.entries(origBd)) {
        const diff = Math.max(0, (Number(v) || 0) - (Number(firstBd[k]) || 0));
        if (diff > 0) secondBd[k] = diff;
      }
      const splitId = `army_split_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}`;
      const baseName = a.name.replace(/·[甲乙两分偏]+队$/, '').replace(/（合编）$/, '');
      const targetCorpsId = makeNewCorps ? this._nextFreeLevyCorpsId() : this._getDefaultCorpsIdForActor(a);
      const targetLid = makeNewCorps ? null : (this.corpsLeaders[targetCorpsId] ?? a.leaderId ?? null);
      if (makeNewCorps) this.corpsLeaders[targetCorpsId] = null;
      const splitUnit = {
        ...JSON.parse(JSON.stringify(a)),
        id: splitId,
        name: `${baseName}·分队`,
        hp: secondHp,
        maxHp: secondHp,
        corpsId: targetCorpsId,
        leaderId: targetLid,
        originBreakdown: secondBd,
        originSettlementId: a.originSettlementId || a.sourceSettlementId || 'player_main',
        sourceSettlementId: a.sourceSettlementId ? `${a.sourceSettlementId}_split` : 'player_split',
        levyKind: 'split',
        path: [],
        stepProgress: 0,
        targetAttackSettlementId: null,
        interceptTargetId: null,
      };
      this._rebalanceOriginBreakdownToHp(splitUnit, secondHp);
      if (makeNewCorps) {
        const oldLid = this.corpsLeaders[this._getDefaultCorpsIdForActor(a)] ?? a.leaderId ?? null;
        this._recalcUnitMoraleForLeaderChange(splitUnit, oldLid, null);
      }
      this.actors.push(splitUnit);
      this.selectedActorId = a.id;
      this.sim.pushEvent(`【✂ 分兵拆队】${a.name}（${firstHp + secondHp}人）对半拆分为两支独立偏师（${firstHp}人 + ${secondHp}人）${makeNewCorps ? '并新编为独立军团（将领槽空）' : ''}！`);
      this.audio?.play('march');
      return { ok: true, primary: a, splitUnit };
    }

    moveUnitToCorps(actorId, targetCorpsId = 'NEW') {
      const a = this.actors.find((it) => it.id === actorId && it.faction === 'player' && it.role === 'player_army');
      if (!a) return { ok: false, msg: '无效军团分队。' };
      if (this.isActorInCombat(a.id) || a.deployedInCombatId) return { ok: false, msg: '交战中的分队休战后方可改隶军团。' };
      const oldCid = this._getDefaultCorpsIdForActor(a);
      if (a.isPatrolGuard) {
        if (targetCorpsId === 'corps_patrol' || targetCorpsId === 'INDEPENDENT') {
          if (oldCid === 'corps_patrol' && a.patrolMode === 'campaign') return { ok: true, corpsId: 'corps_patrol' };
          return this.setPatrolGuardMode('campaign', { targetCorpsId: 'INDEPENDENT' });
        }
        const nextCidPat = (!targetCorpsId || targetCorpsId === 'NEW')
          ? (this._findDefaultLevyCorpsId() || 'corps_patrol')
          : this._resolveCorpsIdFromCmdOrId(targetCorpsId);
        if (nextCidPat === oldCid && a.patrolMode === 'campaign') return { ok: true, corpsId: nextCidPat };
        return this.setPatrolGuardMode('campaign', { targetCorpsId: nextCidPat });
      }
      const nextCid = (!targetCorpsId || targetCorpsId === 'NEW') ? this._nextFreeLevyCorpsId() : this._resolveCorpsIdFromCmdOrId(targetCorpsId);
      if (nextCid === 'corps_patrol') return { ok: false, msg: '不可将征召兵调入独立常驻巡逻卫队。' };
      if (nextCid === oldCid) return { ok: true, corpsId: nextCid };
      const oldLid = this.corpsLeaders[oldCid] ?? a.leaderId ?? null;
      const newLid = this.corpsLeaders[nextCid] ?? null;
      this.corpsLeaders[nextCid] = newLid;
      a.corpsId = nextCid;
      this._recalcUnitMoraleForLeaderChange(a, oldLid, newLid);
      this._vacateCorpsLeaderIfEmpty(oldCid);
      this.sim.pushEvent(`【改隶编组】将【${a.name}】调拨至【${this.getCorpsDefaultName(nextCid)}】麾下（士气上限 ${a.maxMorale}）。`);
      this.audio?.play('policy');
      return { ok: true, corpsId: nextCid };
    }

    assignArmyCommander(actorId, targetCmdId) {
      return this.moveUnitToCorps(actorId, targetCmdId);
    }

    /**
     * 林野/山地掩体设伏 BUFF：仅密林、丘陵、山麓、险隘等有掩体地形可开启（纯开阔平地无掩体不可设伏）；
     * 持续 15 日，一旦移动将在 2 日内快速消散，步入开阔平地则立即失效。
     */
    activateAmbush() {
      const playerArmy = (this.selectedActorId
        ? this.actors.find((a) => a.id === this.selectedActorId && a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0)
        : null) || this.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      const st = this.sim.getAmbushStatus(playerArmy);
      if (!st.ok) {
        return { ok: false, msg: st.label };
      }
      const curP = this.sim.provById.get(playerArmy.provId);
      playerArmy.ambush = true;
      playerArmy.ambushDaysLeft = 15;
      playerArmy.ambushMoving = false;
      this.sim.ambushCooldownDays = 18;
      this.sim.pushEvent(`【依托掩体设伏】${playerArmy.name} 于【${curP.name}（${this.sim.getAmbushTerrainDesc(curP)}）】敛兵隐蔽（持续 15 日；移动后 2 日内快速消散）。`);
      this.audio?.play('policy');
      return { ok: true, msg: '已依托掩体设伏（持续15日，移动后2日内快速消散）' };
    }


    _pickRefugeeFoundingSite(actorId, origin = null, actor = null, blocked = new Set()) {
      const sim = this.sim;
      if (!sim.getSettlementCapacity(actorId).canFound) return null;
      const index = sim._getTerritoryIndex();
      const radius = actor ? this.sim.bfsGraphDist([origin], true, 15) : null;
      const reachable = new Set(origin == null ? [] : [origin]);
      if (origin != null) {
        const queue = [origin];
        for (let i = 0; i < queue.length; i++) {
          for (const edge of sim.provById.get(queue[i])?.neighbors || []) {
            const p = sim.provById.get(edge.id);
            if (reachable.has(edge.id) || (radius && !radius.has(edge.id)) || blocked.has(edge.id) ||
                !p?.passable || p.isFloodedNow ||
                (edge.crossing === 'river' && !sim.hasBridgeBetween(queue[i], edge.id))) continue;
            queue.push(edge.id);
            reachable.add(edge.id);
          }
        }
      }
      const opts = { index, main: false, reservationId: actorId, capacityChecked: true };
      const predefined = sim.settlements.filter((s) => s.is_reserved_slot).map((s) => s.anchor_id);
      const predefinedIds = new Set(predefined);
      const search = (anchorId, requireWater) => {
        if ((origin != null && !reachable.has(anchorId)) || blocked.has(anchorId) || sim.provById.get(anchorId)?.isFloodedNow) return null;
        const plan = sim.previewSettlementFounding(anchorId, requireWater, opts);
        if (!plan.ok) return null;
        const path = origin == null || origin === anchorId ? []
          : this.findPathAStar(origin, anchorId, false, { avoidTiles: blocked, strictAvoid: true, avoidGoalToo: true });
        if (origin != null && origin !== anchorId && !path.length) return null;
        if (actor && !this._canFinanceRefugeeVillage(actor, this._estimateActorEtaDays({ ...actor, path, stepProgress: 0 }))) return null;
        return { plan, path };
      };
      for (const id of predefined) {
        const result = search(id, true);
        if (result) return result;
      }
      const candidates = origin == null ? sim.provById.keys() : reachable;
      for (const id of candidates) {
        if (predefinedIds.has(id) || index.occupied.has(id)) continue;
        const result = search(id, true);
        if (result) return result;
      }
      return null;
    }


    _restoreRefugeeTerritories() {
      this.sim.refugeeTerritoryPlans.clear();
      for (const a of this.actors) {
        if (a.role !== 'refugee' || a.hp <= 0) continue;
        this._ensureRefugeeProvisions(a);
        if (a.refugeeMode !== 'wild_settle') continue;
        if (this._canFinanceRefugeeVillage(a, 0) && a.territoryPlan?.anchorId === a.targetSlotId &&
            this.sim.reserveRefugeeTerritory(a.id, a.territoryPlan)) {
          a.territoryPlan = this.sim.refugeeTerritoryPlans.get(a.id);
        } else {
          this._leaveRefugeesStranded(a);
        }
      }
    }

    spawnRefugeeBand({ foundingParty = false } = {}) {
      if (!foundingParty) {
        const entry = [...this.sim.provById.values()].find((p) => p.kind === 'border_exit' && p.passable && !p.isFloodedNow)
          || [...this.sim.provById.values()].find((p) => p.is_official_road && p.passable && !p.isFloodedNow);
        return entry ? this.spawnNpcCrisisRefugee({ anchorId: entry.id, households: 12, sourceName: '入晋流民' }) : null;
      }
      const id = 'ref_' + Date.now().toString(36) + '_' + this.sim.random().toString(36).slice(2, 7);
      const site = this._pickRefugeeFoundingSite(id);
      if (!site || !this.sim.reserveRefugeeTerritory(id, site.plan)) return null;
      const anchor = site.plan.anchorId;
      const start = [...this.sim.bfsGraphDist([anchor], false, 3)].find(([tileId, distance]) =>
        distance === 3 && this.findPathAStar(tileId, anchor, false).length > 0)?.[0] || anchor;
      const a = this._makeRefugeeActor(id, start, 12, '入晋流民', null, { rations: 24, cash: 10 });
      a.path = this.findPathAStar(start, anchor, false);
      this._updateActorFacing(a);
      a.refugeeMode = 'wild_settle';
      a.targetSlotId = site.plan.anchorId;
      a.territoryPlan = this.sim.refugeeTerritoryPlans.get(id);
      this.actors.push(a);
      return a;
    }

    _getRefugeeDailyStep(prov) {
      const terrain = this.sim.keyIndex[prov?.combat_terrain_key];
      const speed = Math.max(0.15, Number(terrain?.['移速倍率']) || 1);
      return 0.45 * speed * (prov?.is_official_road ? 1.35 : 1) * REFUGEE_SPEED_MULT;
    }

    _getRefugeeAsylumStock(s, sourceId, sourceUid = null) {
      const sim = this.sim;
      if (!s || s.is_reserved_slot || s.crisisState || s.kind === 'bandit') return null;
      const sameSourceEntity = s.id === sourceId && (!sourceUid || !s.entityUid || s.entityUid === sourceUid);
      if (sameSourceEntity) return null;
      const anchor = sim.provById.get(s.anchor_id);
      if (!anchor?.passable || anchor.isFloodedNow) return null;
      const isPlayerMain = s.id === sim.playerSettlementId;
      if (isPlayerMain) {
        if (!sim.canPlayerAcceptRefugeeCandidate().ok) return null;
        const stock = sim.resources;
        return stock && stock.grain >= 150 && stock.salt >= 15 && stock.wealth >= 40 ? stock : null;
      }
      if (s.owner === 'player_bandit' || sim.isSettlementHostile(s)) return null;
      if ((s.households || 0) >= sim.getSettlementPopCap(s)) return null;
      if (s.owner === 'player') {
        // 玩家自有分邑/附庸村：允许接收（非拒收政策）、未满且有自身补给或主邑后勤托底
        if (sim.refugeePolicy === 'reject') return null;
        const stock = sim.ensureSettlementStock(s);
        const ownReady = Boolean(stock && stock.grain >= 40 && stock.salt >= 4);
        const mainBacked = Boolean(stock && stock.grain >= 15 && sim.resources && sim.resources.grain >= 150 && sim.resources.salt >= 15);
        return (ownReady || mainBacked) ? stock : null;
      }
      const stock = sim.ensureSettlementStock(s);
      return stock && stock.grain >= 150 && stock.salt >= 15 && stock.wealth >= 40 ? stock : null;
    }

    _getRefugeePaidMeans(a, eta = 0) {
      return {
        wealthPerHousehold: a.refugeeCohorts?.length ? Math.min(...a.refugeeCohorts.map((group) => group.cash)) : 0,
        grainPerHousehold: Math.max(0, a.refugeeRationDays - eta) / 10,
      };
    }

    _canUseRefugeeAsylum(a, s, eta) {
      if (eta > a.refugeeRationDays) return false;
      if (s.id !== this.sim.playerSettlementId || this.sim.refugeePolicy !== 'paid_free') return true;
      const funds = this._getRefugeePaidMeans(a, eta);
      return funds.wealthPerHousehold >= 2 && funds.grainPerHousehold >= 0.2;
    }

    _pickRefugeeAsylumTarget(a, blocked, excludedId = null, opts = null) {
      const hasFiniteRations = Number.isFinite(a.refugeeRationDays);
      if (hasFiniteRations && a.refugeeRationDays < 0) return null;
      const maxRationHops = hasFiniteRations ? Math.floor(a.refugeeRationDays) : Infinity;
      const anyMatch = Boolean(opts?.anyMatch);
      const prefiltered = opts?.prefiltered || null;

      if (maxRationHops === 0) {
        let best = null;
        if (prefiltered) {
          for (let i = 0; i < prefiltered.length; i++) {
            const { s, stock } = prefiltered[i];
            if (s.anchor_id !== a.provId || s.id === excludedId || blocked?.has(s.anchor_id)) continue;
            if (!this._canUseRefugeeAsylum(a, s, 0)) continue;
            if (anyMatch) return { settlement: s, path: [], stepProgress: 0, eta: 0, score: 0 };
            const score = stock.grain * 3 + stock.salt * 2 + Number(stock.wealth);
            if (!best || score > best.score || (score === best.score && (0 < best.eta ||
                (0 === best.eta && s.id < best.settlement.id)))) {
              best = { settlement: s, path: [], stepProgress: 0, eta: 0, score };
            }
          }
        } else {
          for (const s of this.sim.settlements) {
            if (s.anchor_id !== a.provId || s.id === excludedId || blocked?.has(s.anchor_id)) continue;
            const stock = this._getRefugeeAsylumStock(s, a.sourceSettlementId, a.sourceSettlementUid);
            if (!stock || !this._canUseRefugeeAsylum(a, s, 0)) continue;
            if (anyMatch) return { settlement: s, path: [], stepProgress: 0, eta: 0, score: 0 };
            const score = stock.grain * 3 + stock.salt * 2 + Number(stock.wealth);
            if (!best || score > best.score || (score === best.score && (0 < best.eta ||
                (0 === best.eta && s.id < best.settlement.id)))) {
              best = { settlement: s, path: [], stepProgress: 0, eta: 0, score };
            }
          }
        }
        return best;
      }

      let candidates;
      if (prefiltered) {
        candidates = prefiltered;
      } else {
        const conn = this.sim.getDryConnectivity?.() || null;
        const startComp = (conn && Number.isInteger(a.provId) && a.provId >= 0 && a.provId < conn.footId.length)
          ? conn.footId[a.provId]
          : -1;
        candidates = [];
        for (const s of this.sim.settlements) {
          if (s.id === excludedId || blocked?.has(s.anchor_id)) continue;
          if (startComp >= 0 && Number.isInteger(s.anchor_id) && s.anchor_id >= 0 && s.anchor_id < conn.footId.length
              && conn.footId[s.anchor_id] !== startComp) {
            continue;
          }
          const stock = this._getRefugeeAsylumStock(s, a.sourceSettlementId, a.sourceSettlementUid);
          if (!stock || !this._canUseRefugeeAsylum(a, s, 0)) continue;
          candidates.push({ s, stock });
        }
      }
      if (candidates.length === 0) return null;

      let stampRes = null;
      let nearbyFallback = null;
      if (Number.isInteger(a.provId) && a.provId >= 0 && this._ensureEvacBuffers() && a.provId <= this._evacMaxId) {
        stampRes = maxRationHops <= 15
          ? this._bfsDryUnblockedStamp(a.provId, maxRationHops, blocked)
          : this._bfsAllowRiverStamp(a.provId, 15);
      } else {
        nearbyFallback = this.sim.bfsGraphDist([a.provId], true, 15);
      }

      let best = null;
      for (let i = 0; i < candidates.length; i++) {
        const { s, stock } = candidates[i];
        if (prefiltered && (s.id === excludedId || blocked?.has(s.anchor_id))) continue;
        if (stampRes) {
          if (s.anchor_id < 0 || s.anchor_id > this._evacMaxId || stampRes.evacStamp[s.anchor_id] !== stampRes.stamp) continue;
        } else if (!nearbyFallback.has(s.anchor_id)) {
          continue;
        }
        const path = this.findPathAStar(a.provId, s.anchor_id, false, { avoidTiles: blocked, strictAvoid: true, avoidGoalToo: true });
        if (a.provId !== s.anchor_id && !path.length) continue;
        const stepProgress = path[0] === a.path?.[0] ? a.stepProgress : 0;
        const eta = this._estimateActorEtaDays({ ...a, path, stepProgress });
        if (!this._canUseRefugeeAsylum(a, s, eta)) continue;
        if (anyMatch) return { settlement: s, path, stepProgress, eta, score: 0 };
        const score = stock.grain * 3 + stock.salt * 2 + Number(stock.wealth);
        if (!best || score > best.score || (score === best.score && (eta < best.eta ||
            (eta === best.eta && s.id < best.settlement.id)))) {
          best = { settlement: s, path, stepProgress, eta, score };
        }
      }
      return best;
    }

    _leaveRefugeesStranded(a) {
      this.sim.releaseRefugeeTerritory(a.id);
      a.refugeeMode = 'stranded';
      a.asylumSettlementId = null;
      a.asylumCampId = null;
      a.targetSlotId = null;
      a.territoryPlan = null;
      a.path = [];
      a.stepProgress = 0;
    }

    _canFinanceRefugeeVillage(a, eta) {
      if (!a || (a.households || 0) < 5 || !Array.isArray(a.refugeeCohorts) || a.refugeeCohorts.length === 0) return false;
      if (a.refugeeCohorts.every((group) => group.cash >= 6 && group.rations - eta >= 14)) return true;
      // 会合或受助流民按全队合并粮资核算，满足户均门槛即可立村
      const totalHh = Math.max(1, a.households);
      const avgCash = a.refugeeCohorts.reduce((s, g) => s + (g.cash || 0) * (g.households || 0), 0) / totalHh;
      const avgRations = a.refugeeCohorts.reduce((s, g) => s + (g.rations || 0) * (g.households || 0), 0) / totalHh;
      return avgCash >= 6 && (avgRations - eta) >= 14;
    }

    _canFinanceRefugeeCamp(a, eta) {
      if ((a.households || 0) < 7 || !a.refugeeCohorts?.length) return false;
      const cash = a.refugeeCohorts.reduce((sum, group) => sum + group.cash * group.households, 0);
      const rations = a.refugeeCohorts.reduce((sum, group) => sum + group.rations * group.households, 0);
      return cash >= a.households * 3 && rations >= a.households * (9 + eta);
    }

    _pickRefugeeCampSite(a, blocked) {
      const sim = this.sim;
      const region = a.nomadRefugeeRegion || 'north';
      if (a.isPioneerParty || !sim.isNomadPasture(sim.provById.get(a.provId), region, a.sourceNomadCampId)
        || !this._canFinanceRefugeeCamp(a, 0)) return null;
      for (const id of sim.bfsGraphDist([a.provId], false, 3).keys()) {
        if (blocked.has(id) || !sim.canFoundNomadCamp(sim.provById.get(id), region, a.sourceNomadCampId)) continue;
        const path = id === a.provId ? [] : this.findPathAStar(a.provId, id, false, { avoidTiles: blocked, strictAvoid: true, maxExpand: 160 });
        if (id !== a.provId && !path.length) continue;
        if (this._canFinanceRefugeeCamp(a, this._estimateActorEtaDays({ ...a, path, stepProgress: 0 }))) return { id, path };
      }
      return null;
    }

    _planRefugeeTravel(a, blocked, excludedId = null) {
      const host = this._pickRefugeeAsylumTarget(a, blocked, excludedId);
      const campHost = a.isPioneerParty ? null : this._pickNomadRefugeeHost(a, blocked, host?.eta ?? Infinity);
      const campSite = !host && !campHost ? this._pickRefugeeCampSite(a, blocked) : null;
      const canFinance = !host && !campHost && this._canFinanceRefugeeVillage(a, 0);
      const next = canFinance && !campSite ? this._pickRefugeeFoundingSite(a.id, a.provId, a, blocked) : null;
      const northernSite = next && !a.isPioneerParty && this.sim.isNorthernPasture(this.sim.provById.get(next.plan.anchorId));
      this._leaveRefugeesStranded(a);
      if (campHost) {
        a.refugeeMode = 'nomad_asylum';
        a.asylumCampId = campHost.camp.id;
        a.targetSlotId = campHost.camp.anchor_id;
        a.path = campHost.path;
        a.stepProgress = campHost.stepProgress;
        this._updateActorFacing(a);
      } else if (host) {
        a.refugeeMode = 'asylum';
        a.asylumSettlementId = host.settlement.id;
        a.targetSlotId = host.settlement.anchor_id;
        a.stepProgress = host.stepProgress || 0;
        a.path = host.path;
        this._updateActorFacing(a);
      } else if (campSite || (northernSite && a.households >= 7
          && this.sim.canFoundNomadCamp(this.sim.provById.get(next.plan.anchorId)))) {
        a.refugeeMode = 'nomad_found';
        a.targetSlotId = campSite?.id ?? next.plan.anchorId;
        a.path = campSite?.path ?? next.path;
        this._updateActorFacing(a);
      } else if (next && !northernSite && this.sim.reserveRefugeeTerritory(a.id, next.plan)) {
        a.refugeeMode = 'wild_settle';
        a.targetSlotId = next.plan.anchorId;
        a.territoryPlan = this.sim.refugeeTerritoryPlans.get(a.id);
        a.path = next.path;
        this._updateActorFacing(a);
      } else if (!host) {
        // 记录独立建村受阻原因（户数 / 钱粮 / 路线 / 选址）
        if ((a.households || 0) < 5) {
          this.sim.recordMigrationBlock?.('households', 1);
        } else if (!canFinance) {
          this.sim.recordMigrationBlock?.('provisions', 1);
        } else if (!this.sim.getSettlementCapacity(a.id).canFound) {
          this.sim.recordMigrationBlock?.('site', 1);
        } else if (this.sim.floodActive || (blocked && blocked.size > 0)) {
          this.sim.recordMigrationBlock?.('route', 1);
        } else {
          this.sim.recordMigrationBlock?.('site', 1);
        }
      }
      return a.refugeeMode !== 'stranded';
    }

    _nomadRefugeeRoom(camp) {
      if (!camp || camp.cleared || this.sim.provById.get(camp.anchor_id)?.isFloodedNow) return 0;
      const stock = this.sim.ensureNomadStock(camp);
      const reserve = this.sim.getNomadGrainNeed(camp);
      return Math.max(0, Math.min(this.sim.getNomadHouseholdCap(camp) - camp.households,
        Math.floor((stock.grain - reserve) / 3)));
    }

    _pickNomadRefugeeHost(a, blocked, villageEta) {
      const here = this.sim.provById.get(a.provId);
      if (!here || a.refugeeRationDays < 0) return null;
      let best = null;
      for (const camp of this.sim.nomadCamps) {
        if (camp.id === a.sourceNomadCampId || blocked.has(camp.anchor_id)
          || (a.nomadRefugeeRegion && a.nomadRefugeeRegion !== this.sim.getNomadRegion(camp))) continue;
        if (Math.hypot(here.centroid_200[0] - camp.pos_200[0], here.centroid_200[1] - camp.pos_200[1]) > 18) continue;
        if (this._nomadRefugeeRoom(camp) < 1) continue;
        const path = this.findPathAStar(a.provId, camp.anchor_id, false, { avoidTiles: blocked, strictAvoid: true, maxExpand: 400 });
        if (!path.length && a.provId !== camp.anchor_id) continue;
        const stepProgress = path[0] === a.path?.[0] ? (a.stepProgress || 0) : 0;
        const eta = this._estimateActorEtaDays({ ...a, path, stepProgress });
        if (eta > villageEta || eta > a.refugeeRationDays || (best && best.eta <= eta)) continue;
        best = { camp, path, stepProgress, eta };
      }
      return best;
    }

    _isOpenRefugeePath(a, blocked) {
      if (blocked.has(a.targetSlotId)) return false;
      if (a.provId === a.targetSlotId) return Boolean(this.sim.provById.get(a.provId)?.passable &&
        !this.sim.provById.get(a.provId).isFloodedNow);
      if (!a.path?.length || a.path[a.path.length - 1] !== a.targetSlotId) return false;
      let from = a.provId;
      for (const to of a.path) {
        if (blocked.has(to) || !this._canCrossDryEdge(from, to)) return false;
        from = to;
      }
      return true;
    }

    _canCrossDryEdge(from, to) {
      const edge = this.sim.provById.get(from)?.neighbors?.find((neighbor) => neighbor.id === to);
      const next = this.sim.provById.get(to);
      return Boolean(edge && next?.passable && !next.isFloodedNow &&
        (edge.crossing !== 'river' || this.sim.hasBridgeBetween(from, to)));
    }

    _syncRefugeeCohorts(a) {
      a.households = a.refugeeCohorts.reduce((sum, group) => sum + group.households, 0);
      a.hp = a.maxHp = a.households;
      a.refugeeRationDays = a.households
        ? Number(Math.min(...a.refugeeCohorts.map((group) => group.rations)).toFixed(2))
        : 0;
      a.refugeeDistressDays = a.households
        ? Math.max(...a.refugeeCohorts.map((group) => group.distressDays || 0))
        : 0;
      a.name = `流民队（${a.households}户）`;
    }

    _ensureRefugeeProvisions(a) {
      const today = this.sim.totalDays;
      if (Array.isArray(a.refugeeCohorts)) {
        for (const group of a.refugeeCohorts) {
          group.rations = Math.max(0, Number(group.rations) || 0);
          group.cash = Math.max(0, Number(group.cash) || 0);
          group.distressDays = Math.max(0, Math.floor(Number(group.distressDays) || 0));
          group.lastDistressDay = Number.isFinite(group.lastDistressDay) ? group.lastDistressDay : null;
        }
        if (!Number.isFinite(a.lastRationDay)) a.lastRationDay = today;
        this._syncRefugeeCohorts(a);
        return;
      }
      a.refugeeCohorts = [{
        households: a.households || a.hp || 1,
        departedDay: today,
        rations: a.refugeeRationDays ?? LEGACY_REFUGEE_RATION_DAYS,
        cash: 0,
        distressDays: 0,
        lastDistressDay: null,
      }];
      a.lastRationDay = today;
      this._syncRefugeeCohorts(a);
    }

    _makeRefugeeActor(id, start, households, sourceName, sourceId, provisions, sourceUid = null) {
      const today = this.sim.totalDays;
      const a = {
        id, faction: 'neutral', role: 'refugee', refugeeMode: 'stranded', provId: start,
        sourceName, sourceSettlementId: sourceId, sourceSettlementUid: sourceUid, lastRationDay: today,
        refugeeCohorts: [{
          households,
          departedDay: today,
          rations: provisions.rations,
          cash: provisions.cash,
          distressDays: Math.max(0, Math.floor(Number(provisions?.distressDays) || 0)),
          lastDistressDay: null,
        }],
        unitKey: 'unit_militia_wood', spriteType: 'actor_refugee', morale: 45, maxMorale: 45,
        chariot: false, ambush: false, facing: 1, path: [], stepProgress: 0,
      };
      this._syncRefugeeCohorts(a);
      return a;
    }

    spawnNpcCrisisRefugee(info) {
      if (!info || !this.sim.provById.get(info.anchorId)?.passable) return null;
      const households = Math.max(0, Math.round(info.households ?? 3));
      if (!households) return null;
      const roll = this.sim.random();
      const provisions = info.provisions || (roll < 0.78 ? { rations: 7, cash: Math.floor(this.sim.random() * 2) }
        : roll < 0.95 ? { rations: 10 + Math.floor(this.sim.random() * 5), cash: 2 + Math.floor(this.sim.random() * 4) }
          : { rations: 18 + Math.floor(this.sim.random() * 7), cash: 6 + Math.floor(this.sim.random() * 5) });
      const sourceId = info.sourceId || this.sim.provById.get(info.anchorId)?.settlement_id || null;
      const sourceObj = sourceId ? this.sim.settlementById.get(sourceId) : null;
      const sourceUid = info.sourceUid || sourceObj?.entityUid || null;
      const id = `ref_npc_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 7)}`;
      const a = this._makeRefugeeActor(id, info.anchorId, households, info.sourceName || info.villageName || '邻村', sourceId, provisions, sourceUid);
      a.sourceNomadCampId = info.sourceCampId || null;
      a.nomadRefugeeRegion = info.nomadRegion || null;
      this.sim.recordMigrationMetric?.('refugeesSpawned', 1);
      const blocked = this._getHostileRedZoneTiles();
      this.actors.push(a);
      const originProv = this.sim.provById.get(info.anchorId);
      const inFlood = Boolean(originProv?.isFloodedNow);
      if (!inFlood) {
        this._planRefugeeTravel(a, blocked);
      }
      if (inFlood || ((this.sim.floodActive || this.sim.floodPeakActive) && a.refugeeMode === 'stranded')) {
        const safeId = this._findNearestFloodSafeTile(a.provId, { forRefugee: true, blocked, probeActor: a });
        if (safeId && safeId !== a.provId) {
          a.provId = safeId;
          a.path = [];
          a.stepProgress = 0;
        }
        this._planRefugeeTravel(a, blocked);
      }
      if (a.refugeeMode === 'asylum') {
        const host = this.sim.settlementById.get(a.asylumSettlementId);
        this.sim.pushEvent(`【饥民投奔】${a.sourceName} ${households} 户携 ${a.refugeeRationDays} 日口粮，赴【${host.name}】投附。`);
      } else if (a.refugeeMode === 'wild_settle') {
        this.sim.pushEvent(`【流民垦荒】${a.sourceName} ${households} 户携资赴荒地立社。`);
      }
      return a;
    }

    _spendRefugeeRation(a, days) {
      if (!days) return;
      for (const group of a.refugeeCohorts) group.rations = Math.max(0, group.rations - days);
      this._syncRefugeeCohorts(a);
    }

    _isRefugeeFloodCutOff(a, blocked) {
      if (!this.sim.floodActive && !this.sim.floodPeakActive) return false;
      if (this._canFinanceRefugeeVillage(a, 0)) return true;
      const candidateAnchors = new Set();
      for (const s of this.sim.settlements) {
        if (!s || s.is_reserved_slot || s.crisisState || s.kind === 'bandit') continue;
        if (blocked?.has(s.anchor_id)) continue;
        if (this._getRefugeeAsylumStock(s, a.sourceSettlementId, a.sourceSettlementUid)) {
          candidateAnchors.add(s.anchor_id);
        }
      }
      if (candidateAnchors.size === 0) return false;
      if (candidateAnchors.has(a.provId)) return true;
      const seen = new Set([a.provId]);
      const queue = [a.provId];
      const depths = [0];
      for (let head = 0; head < queue.length; head++) {
        const u = queue[head];
        const d = depths[head];
        if (d >= 18) continue;
        const pu = this.sim.provById.get(u);
        if (!pu) continue;
        const nbs = pu.neighbors;
        for (let i = 0; i < nbs.length; i++) {
          const nid = nbs[i].id;
          if (seen.has(nid)) continue;
          const pv = this.sim.provById.get(nid);
          if (!pv || !pv.passable) continue;
          if (candidateAnchors.has(nid)) return true;
          seen.add(nid);
          queue.push(nid);
          depths.push(d + 1);
        }
      }
      return false;
    }

    _updateRefugeeDistress(a, today, { frozen = false } = {}) {
      for (const group of a.refugeeCohorts) {
        if (frozen) {
          group.lastDistressDay = today;
          continue;
        }
        if ((group.rations || 0) > 0 || (a.refugeeMode !== 'stranded' && a.refugeeMode !== 'merge_rally')) {
          group.distressDays = 0;
          group.lastDistressDay = today;
        } else if (group.lastDistressDay !== today) {
          group.distressDays = (group.distressDays || 0) + 1;
          group.lastDistressDay = today;
        }
      }
      this._syncRefugeeCohorts(a);
    }

    _prepareRefugeeDay(a) {
      this._ensureRefugeeProvisions(a);
      const today = this.sim.totalDays;
      const elapsed = Math.max(0, today - a.lastRationDay);
      const blocked = this._getHostileRedZoneTiles();
      const curProv = this.sim.provById.get(a.provId);
      if (curProv?.isFloodedNow) {
        const safeId = this._findNearestFloodSafeTile(a.provId, { forRefugee: true, blocked, probeActor: a });
        if (safeId && safeId !== a.provId) {
          a.provId = safeId;
          a.path = [];
          a.stepProgress = 0;
        }
      }
      const isFloodNow = Boolean(this.sim.floodActive || this.sim.floodPeakActive);
      if (!isFloodNow) {
        a.floodDelayed = false;
        this._spendRefugeeRation(a, Math.max(0, elapsed - 1));
      }
      const host = this.sim.settlementById.get(a.asylumSettlementId);
      const eta = this._estimateActorEtaDays(a);
      const campHost = a.asylumCampId ? this.sim.nomadCamps.find((camp) => camp.id === a.asylumCampId) : null;
      const mergeMate = a.refugeeMode === 'merge_rally' && a.mergeTargetActorId
        ? this.actors.find((u) => u.id === a.mergeTargetActorId && u.role === 'refugee' && u.households > 0 && (u.refugeeMode === 'stranded' || u.refugeeMode === 'merge_rally'))
        : null;
      let validIntent = false;
      switch (a.refugeeMode) {
        case 'asylum':
          validIntent = this._getRefugeeAsylumStock(host, a.sourceSettlementId, a.sourceSettlementUid) && this._canUseRefugeeAsylum(a, host, eta);
          break;
        case 'nomad_asylum':
          validIntent = campHost?.anchor_id === a.targetSlotId && this._nomadRefugeeRoom(campHost) > 0 && eta <= a.refugeeRationDays;
          break;
        case 'nomad_found':
          validIntent = this.sim.canFoundNomadCamp(this.sim.provById.get(a.targetSlotId)) && this._canFinanceRefugeeCamp(a, eta);
          break;
        case 'wild_settle':
          validIntent = this._canFinanceRefugeeVillage(a, eta);
          break;
        case 'merge_rally':
          validIntent = Boolean(mergeMate && a.path?.length);
          break;
      }
      const valid = validIntent && this._isOpenRefugeePath(a, blocked);
      const connVer = this.sim.getPassabilityVersion?.() ?? 0;
      const onCd = isFloodNow && a.refugeeMode === 'stranded'
        && (a.pathBlockedUntilDay || 0) > today
        && a.pathBlockedConnVer === connVer;
      if (!valid && !onCd) {
        this._planRefugeeTravel(a, blocked);
        if (isFloodNow && a.refugeeMode === 'stranded') {
          a.pathBlockedUntilDay = today + FLOOD_PATH_RETRY_DAYS;
          a.pathBlockedConnVer = connVer;
        } else {
          a.pathBlockedUntilDay = 0;
        }
      }
      if (isFloodNow) {
        const floodDelayed = a.refugeeMode === 'stranded' && this._isRefugeeFloodCutOff(a, blocked);
        a.floodDelayed = floodDelayed;
        if (floodDelayed) {
          if (elapsed > 0) {
            for (const group of a.refugeeCohorts) group.departedDay += elapsed;
            a.lastRationDay = today;
          }
          this._updateRefugeeDistress(a, today, { frozen: true });
          return elapsed > 0 || a.provId === a.targetSlotId;
        }
        this._spendRefugeeRation(a, Math.max(0, elapsed - 1));
      }
      if (elapsed > 0) {
        this._spendRefugeeRation(a, 1);
        a.lastRationDay = today;
      }
      this._updateRefugeeDistress(a, today, { frozen: false });
      return elapsed > 0 || a.provId === a.targetSlotId;
    }

    _takeRefugeeHouseholds(a, capacity, eligible = () => true) {
      let taken = 0;
      for (const group of a.refugeeCohorts) {
        if (taken >= capacity || !eligible(group)) continue;
        const count = Math.min(group.households, capacity - taken);
        group.households -= count;
        taken += count;
      }
      a.refugeeCohorts = a.refugeeCohorts.filter((group) => group.households > 0);
      this._syncRefugeeCohorts(a);
      return taken;
    }

    _finishRefugeeArrival(a) {
      const sim = this.sim;
      if (a.refugeeMode === 'wild_settle' && !a.isPioneerParty && sim.isNorthernPasture(sim.provById.get(a.provId))) {
        a.refugeeMode = 'nomad_found';
        sim.releaseRefugeeTerritory(a.id);
      }
      if (a.refugeeMode === 'nomad_asylum' || a.refugeeMode === 'nomad_found') {
        if (a.refugeeMode === 'nomad_asylum') {
          const camp = sim.nomadCamps.find((c) => c.id === a.asylumCampId && c.anchor_id === a.provId);
          const count = this._takeRefugeeHouseholds(a, this._nomadRefugeeRoom(camp));
          if (count > 0) {
            sim.receiveNomadHouseholds(camp, count);
            sim.ensureNomadStock(camp).grain -= count * 3;
            sim.recordMigrationMetric?.('refugeesAsylum', 1);
            sim.pushEvent(`【流民投帐】${a.sourceName}流民 ${count} 户获【${camp.name}】收留。`);
          }
        } else if (this._canFinanceRefugeeCamp(a, 0)) {
          const grain = a.refugeeCohorts.reduce((sum, group) => sum + group.rations * group.households, 0) / 10;
          if (sim.foundRefugeeNomadCamp(sim.provById.get(a.provId), a.households, grain, a.nomadRefugeeRegion || 'north', a.sourceNomadCampId)) {
            this._removeActor(a.id);
            return;
          }
        }
        if (!a.households) this._removeActor(a.id);
        else this._planRefugeeTravel(a, this._getHostileRedZoneTiles());
      } else if (a.refugeeMode === 'asylum') {
        const s = sim.settlementById.get(a.asylumSettlementId);
        let accepted = 0;
        if (this._getRefugeeAsylumStock(s, a.sourceSettlementId, a.sourceSettlementUid)) {
          if (s.id === sim.playerSettlementId) {
            const reception = sim.evaluatePlayerRefugeeReception(a.households, this._getRefugeePaidMeans(a));
            if (reception.accept) {
              accepted = sim.addPlayerHouseholdsCapped(reception.role, reception.gainHh);
              if (accepted > 0) {
                if (reception.mode === 'paid_free') {
                  sim.resources.grain = Number((sim.resources.grain + accepted * 0.2).toFixed(2));
                  sim.resources.wealth += accepted * 2;
                }
                sim.stability = Math.max(0, Math.min(100, sim.stability + reception.stabDelta));
                if (reception.presDelta) sim.applyPrestigeDelta(reception.presDelta, 'small');
              }
            }
          } else {
            accepted = Math.min(a.households, Math.max(0, sim.getSettlementPopCap(s) - (s.households || 0)));
            if (accepted > 0) {
              if (s.branchPop) s.branchPop.external = (s.branchPop.external || 0) + accepted;
              s.households = (s.households || 0) + accepted;
            }
          }
        }
        if (accepted > 0) {
          this._takeRefugeeHouseholds(a, accepted);
          sim.recordMigrationMetric?.('refugeesAsylum', 1);
          sim.pushEvent(`【流民入籍】${a.sourceName}流民 ${accepted} 户于【${s.name}】安身。`);
          if (!a.households) {
            this._removeActor(a.id);
            return;
          }
        }
        this._planRefugeeTravel(a, this._getHostileRedZoneTiles(), s?.id);
      } else if (a.refugeeMode === 'wild_settle') {
        const tile = sim.provById.get(a.provId);
        if (tile?.passable && !tile.isFloodedNow && this._canFinanceRefugeeVillage(a, 0)) {
          const grain = a.refugeeCohorts.reduce((sum, group) => sum + group.rations * group.households, 0) / 10;
          const wealth = Math.max(0, a.refugeeCohorts.reduce((sum, group) => sum + (group.cash - 6) * group.households, 0));
          const founded = sim.foundSettlement(a.provId, a.pioneerOwner || 'neutral', null, undefined, {
            requireWater: true, customHouseholds: a.households, reservationId: a.id,
            initialStock: { grain, wealth, salt: 0, wood: 0, copper: 0 },
          });
          if (founded) {
            if (a.isPioneerParty) {
              sim.recordMigrationMetric?.('villagesFoundedByPioneers', 1);
              sim.pushEvent(`【拓荒立村】${a.sourceName}派出的 ${a.households} 户拓荒队于【${founded.name}】建村定居！`);
            } else {
              sim.recordMigrationMetric?.('villagesFoundedByRefugees', 1);
            }
            this._removeActor(a.id);
            this.audio?.play('found');
            return;
          }
        }
        this._planRefugeeTravel(a, this._getHostileRedZoneTiles());
      }
    }

    rematchNearbyRefugees(anchorId, newSettlement = null, opts = {}) {
      if (anchorId == null) return 0;
      const radius = opts.radius ?? 14;
      const near = this.sim.bfsGraphDist([anchorId], true, radius);
      const blocked = this._getHostileRedZoneTiles();
      let rematched = 0;
      const refugees = this.actors.filter((a) => (
        a && a.role === 'refugee' && (a.households || 0) > 0 && !a.isPioneerParty
        && (a.provId === anchorId || near.has(a.provId))
        && (a.refugeeMode === 'stranded' || a.refugeeMode === 'merge_rally' || a.provId === anchorId)
      ));
      for (const a of refugees) {
        if (!a.households) continue;
        a.pathBlockedUntilDay = 0;
        this._planRefugeeTravel(a, blocked);
        if (a.refugeeMode === 'asylum') {
          rematched += 1;
          if (a.provId === a.targetSlotId) {
            this._finishRefugeeArrival(a);
          }
        }
      }
      return rematched;
    }

    _areStrandedGroupsAdjacent(a, b) {
      return a.provId === b.provId || this._canCrossDryEdge(a.provId, b.provId);
    }

    _settleStrandedRefugees() {
      const today = this.sim.totalDays;
      const groups = this.actors.filter((a) => a.role === 'refugee' && a.hp > 0 && a.refugeeCohorts);
      const bands = this.actors.filter((a) => a.role === 'roaming_bandit' && a.hp > 0 && !this.isActorInCombat(a.id));
      const destitute = (group) => group.cash < 6;
      const isDistressReady = (group) => (group.rations || 0) <= 0 && (group.distressDays || 0) >= 7;
      const isStarveReady = (group) => (group.rations || 0) <= 0 && (group.distressDays || 0) >= 14;
      const blocked = this._getHostileRedZoneTiles();

      // 0. 先安置，再判绝境：优先让滞留流民匹配有空位、愿接收的村镇（含新建分邑），同格零路程直接入籍
      for (const a of groups) {
        this._ensureRefugeeProvisions(a);
        if (!a.households || a.floodDelayed || a.isPioneerParty) continue;
        if (a.refugeeMode === 'stranded' || a.refugeeMode === 'merge_rally') {
          const sameTileHost = this.sim.settlements.find((s) => (
            s && s.anchor_id === a.provId && !blocked?.has(s.anchor_id)
            && this._getRefugeeAsylumStock(s, a.sourceSettlementId, a.sourceSettlementUid)
            && this._canUseRefugeeAsylum(a, s, 0)
          ));
          if (sameTileHost) {
            a.refugeeMode = 'asylum';
            a.asylumSettlementId = sameTileHost.id;
            a.targetSlotId = sameTileHost.anchor_id;
            a.path = [];
            a.stepProgress = 0;
            this._finishRefugeeArrival(a);
          }
        }
      }

      // 1b. 相近无着落流民小队允许会合（合并户数与钱粮，凑足人手与粮资后可立村或结伙）
      const isStrandedLike = (u) => u.refugeeMode === 'stranded' || u.refugeeMode === 'merge_rally';
      const strandedAll = groups.filter((a) => isStrandedLike(a) && !a.floodDelayed && a.households > 0);
      for (const a of strandedAll) {
        if (!a.households) continue;
        for (const b of strandedAll) {
          if (a === b || !b.households || a.households + b.households > 20) continue;
          if (!this._areStrandedGroupsAdjacent(a, b)) continue;
          a.refugeeCohorts.push(...b.refugeeCohorts);
          b.refugeeCohorts = [];
          this._syncRefugeeCohorts(a);
          this._syncRefugeeCohorts(b);
          if (a.refugeeMode === 'merge_rally') {
            a.refugeeMode = 'stranded';
            a.mergeTargetActorId = null;
          }
          this.sim.recordMigrationMetric?.('refugeesMerged', 1);
          if (a.households >= 5) {
            this._planRefugeeTravel(a, blocked);
          }
        }
        if (a.households > 0 && a.households < 5 && a.refugeeMode === 'stranded' && (!a.path || a.path.length === 0)) {
          const nearReach = this.sim.bfsGraphDist([a.provId], true, 14);
          const nearbyMate = strandedAll.find((b) => b !== a && b.households > 0 && a.households + b.households <= 20
            && !this._areStrandedGroupsAdjacent(a, b)
            && nearReach.has(b.provId));
          if (nearbyMate) {
            const rPath = this.findPathAStar(a.provId, nearbyMate.provId, false, { maxExpand: 500 });
            if (rPath && rPath.length > 0 && rPath.length <= 16) {
              a.refugeeMode = 'merge_rally';
              a.mergeTargetActorId = nearbyMate.id;
              a.targetSlotId = nearbyMate.provId;
              a.path = rPath;
              a.stepProgress = 0;
              this._updateActorFacing(a);
            }
          }
        }
      }

      // 1c. 周边粮财充裕的 NPC 城邑可拨粮资助困滞满 5 户的流民队定居立村（不干涉 0 粮临终测试）
      if (this.sim.getSettlementCapacity().canFound && (this._lastNpcRefugeeAidSeason ?? -1) < (this.sim.seasonCount || 0)) {
        const needAid = groups.find((a) => isStrandedLike(a) && !a.floodDelayed && (a.households || 0) >= 5
          && (a.refugeeRationDays || 0) >= 2 && !this._canFinanceRefugeeVillage(a, 0));
        if (needAid) {
          const ap = this.sim.provById.get(needAid.provId);
          const sponsor = this.sim.settlements.find((s) => {
            if (!s || s.is_reserved_slot || s.owner === 'player' || s.kind === 'bandit' || s.crisisState) return false;
            if ((s.tier || 1) < 3) return false;
            const st = this.sim.ensureSettlementStock(s);
            if ((st.grain || 0) < 300 || (st.wealth || 0) < 80) return false;
            const sp = this.sim.provById.get(s.anchor_id);
            const d = Math.hypot((sp?.centroid_200?.[0] || 0) - (ap?.centroid_200?.[0] || 0), (sp?.centroid_200?.[1] || 0) - (ap?.centroid_200?.[1] || 0));
            return d <= 32;
          });
          if (sponsor && this.aidRefugeeToSettle(needAid.id, sponsor.id).ok) {
            this._lastNpcRefugeeAidSeason = this.sim.seasonCount || 0;
          }
        }
      }

      // 2. 独立落草（每 7 天复算，基础概率 65%，触发时取绝境户 20% 向下取整且至少 5 户；优先补附近已有匪队至 15 户/30 人，余者同批最多新建 2 队）
      const isolated = groups.filter((a) => isStrandedLike(a) && !a.floodDelayed && a.households > 0 &&
        a.refugeeCohorts.every(destitute));
      for (const a of isolated) {
        if (!a.households) continue;
        for (const b of isolated) {
          if (a === b || !b.households || !this._areStrandedGroupsAdjacent(a, b) ||
              a.households + b.households > 20) continue;
          a.refugeeCohorts.push(...b.refugeeCohorts);
          b.refugeeCohorts = [];
          this._syncRefugeeCohorts(a);
          this._syncRefugeeCohorts(b);
        }
        const readyCount = a.refugeeCohorts.reduce((sum, group) => sum + (isDistressReady(group) ? group.households : 0), 0);
        const batchReady = a.lastBanditBatchDay == null || (today - a.lastBanditBatchDay) >= 7;
        if (readyCount >= 5 && batchReady) {
          a.lastBanditBatchDay = today;
          if (this.sim.random() < 0.65) {
            let quota = Math.max(5, Math.floor(readyCount * 0.20));
            let totalTurned = 0;
            for (const band of bands) {
              if (quota <= 0) break;
              if ((band.banditHouseholds || 0) >= 15 || !this._areStrandedGroupsAdjacent(a, band)) continue;
              const room = 15 - (band.banditHouseholds || 0);
              const joined = this._takeRefugeeHouseholds(a, Math.min(room, quota), isDistressReady);
              if (joined > 0) {
                band.banditHouseholds += joined;
                band.hp += joined * 2;
                band.maxHp = band.banditHouseholds * 2;
                quota -= joined;
                totalTurned += joined;
              }
            }
            let spawnedBands = 0;
            while (quota >= 5 && spawnedBands < 2) {
              const takeHh = Math.min(15, quota);
              const taken = this._takeRefugeeHouseholds(a, takeHh, isDistressReady);
              if (taken < 5) break;
              const nb = this._spawnRoamingBandit(a.provId, today);
              if (nb) {
                nb.banditHouseholds = taken;
                nb.hp = taken * 2;
                nb.maxHp = taken * 2;
                bands.push(nb);
              }
              quota -= taken;
              totalTurned += taken;
              spawnedBands += 1;
            }
            if (totalTurned > 0) {
              this.sim.pushEvent(`【流民分批落草】${a.sourceName}绝境流民本批落草 ${totalTurned} 户（合 ${totalTurned * 2} 人，新建 ${spawnedBands} 队），余 ${a.households} 户仍滞留。`);
            }
          }
        }
      }

      // 3. 独立「人相食」惨剧（绝境户 >= 10，每 7 天复算，概率 35%：折损 ~18% 绝境户，换取余下 ~45% 刷新 6 日饥饿续命，并冲击周边 3 格村镇稳定 -3）
      for (const a of groups) {
        if (!a.households || a.floodDelayed) continue;
        const readyNow = a.refugeeCohorts.reduce((sum, group) => sum + (isDistressReady(group) ? group.households : 0), 0);
        const canCheck = a.lastCannibalCheckDay == null || (today - a.lastCannibalCheckDay) >= 7;
        if (readyNow >= 10 && canCheck) {
          a.lastCannibalCheckDay = today;
          if (this.sim.random() < 0.35) {
            const sacrificed = Math.max(2, Math.floor(readyNow * 0.18));
            const lost = this._takeRefugeeHouseholds(a, sacrificed, isDistressReady);
            const remReady = a.refugeeCohorts.reduce((sum, group) => sum + (isDistressReady(group) ? group.households : 0), 0);
            const toRefresh = Math.max(1, Math.floor(remReady * 0.45));
            const refreshed = this._takeRefugeeHouseholds(a, toRefresh, isDistressReady);
            if (refreshed > 0) {
              a.refugeeCohorts.push({
                households: refreshed,
                departedDay: today,
                rations: 6,
                cash: 0,
                distressDays: 0,
                lastDistressDay: today,
              });
              this._syncRefugeeCohorts(a);
            }
            const ring3 = this.sim.bfsGraphDist([a.provId], false, 3);
            const affectedNames = [];
            for (const s of this.sim.settlements || []) {
              if (!s || s.is_reserved_slot || s.kind === 'bandit' || !ring3.has(s.anchor_id)) continue;
              if (s.id === this.sim.playerSettlementId) {
                this.sim.stability = Math.max(0, Number(((this.sim.stability || 0) - 3).toFixed(1)));
              } else if (this.sim.isDiplomaticNpc(s)) {
                this.sim.applyNpcStabilityShock?.(s, 3, { reason: '流民人相食', markWar: false });
              }
              affectedNames.push(s.name);
            }
            const shockTxt = affectedNames.length > 0 ? `，周边【${affectedNames.slice(0, 3).join('、')}】人心惶惶（稳定 -3）` : '';
            this.sim.pushEvent(`【荒年人相食】${a.sourceName}绝境流民爆发易子而食惨剧：折损 ${lost} 户，换得 ${refreshed} 户苟延续命（刷新 6 日饥饿）${shockTxt}，余 ${a.households} 户滞留。`);
          }
        }
      }

      // 4. 独立每日饿死（断粮满 7 天后每日折损约 5% 绝境户，至少 1 户；已刷新饥饿的幸存户暂免饿死）
      for (const a of groups) {
        if (!a.households) {
          this._removeActor(a.id);
          continue;
        }
        if (a.floodDelayed) continue;
        const readyNow = a.refugeeCohorts.reduce((sum, group) => sum + (isDistressReady(group) ? group.households : 0), 0);
        if (readyNow > 0) {
          const dailyDeath = readyNow <= 3 ? readyNow : Math.max(1, Math.round(readyNow * 0.05));
          const starved = this._takeRefugeeHouseholds(a, dailyDeath, isDistressReady);
          if (starved) this.sim.pushEvent(`【流民饿毙】${a.sourceName}绝境流民本日饿毙 ${starved} 户，余 ${a.households} 户滞留。`);
        }
        if (!a.households) this._removeActor(a.id);
      }
    }

    aidRefugeeToSettle(actorId, donorSettlementId = this.sim.playerSettlementId) {
      const a = this.actors.find((u) => u.id === actorId && u.role === 'refugee' && (u.households || 0) > 0);
      if (!a) return { ok: false, msg: '未找到有效流民队。' };
      this._ensureRefugeeProvisions(a);
      if ((a.households || 0) < 5) {
        this.sim.recordMigrationBlock?.('households', 1);
        return { ok: false, msg: `该流民队仅 ${a.households} 户，需至少 5 户方可受助立村。` };
      }
      const donor = donorSettlementId ? this.sim.settlementById.get(donorSettlementId) : null;
      if (!donor || donor.is_reserved_slot) return { ok: false, msg: '资助城邑无效。' };
      const isPlayer = donor.id === this.sim.playerSettlementId || this.sim.isDirectPlayerSubject?.(donor);
      let needGrain = 0;
      let needWealth = 0;
      for (const g of a.refugeeCohorts) {
        const lackRations = Math.max(0, 22 - (g.rations || 0));
        const lackCash = Math.max(0, 6 - (g.cash || 0));
        needGrain += Math.ceil((lackRations * g.households) / 10);
        needWealth += Math.ceil(lackCash * g.households);
      }
      needGrain = Math.max(2, needGrain);
      needWealth = Math.max(6, needWealth);
      const stock = isPlayer && donor.id === this.sim.playerSettlementId ? this.sim.resources : this.sim.ensureSettlementStock(donor);
      if ((stock.grain || 0) < needGrain || (stock.wealth || 0) < needWealth) {
        this.sim.recordMigrationBlock?.('provisions', 1);
        return { ok: false, msg: `资助物资不足（需 ${needGrain} 粮、${needWealth} 财）。` };
      }
      const blocked = this._getHostileRedZoneTiles();
      const site = this._pickRefugeeFoundingSite(a.id, a.provId, { ...a, refugeeCohorts: a.refugeeCohorts.map((g) => ({ ...g, rations: Math.max(g.rations, 22), cash: Math.max(g.cash, 6) })) }, blocked);
      if (!site || !this.sim.reserveRefugeeTerritory(a.id, site.plan)) {
        this.sim.recordMigrationBlock?.('site', 1);
        return { ok: false, msg: '周边暂无可达近水空地可供立村。' };
      }
      stock.grain = Math.max(0, Number((stock.grain - needGrain).toFixed(1)));
      stock.wealth = Math.max(0, Math.round(stock.wealth - needWealth));
      for (const g of a.refugeeCohorts) {
        g.rations = Math.max(g.rations || 0, 22);
        g.cash = Math.max(g.cash || 0, 6);
        g.distressDays = 0;
      }
      this._syncRefugeeCohorts(a);
      a.refugeeMode = 'wild_settle';
      a.targetSlotId = site.plan.anchorId;
      a.territoryPlan = this.sim.refugeeTerritoryPlans.get(a.id);
      a.path = site.path;
      a.sponsoredBy = donor.id;
      this._updateActorFacing(a);
      this.sim.recordMigrationMetric?.('refugeesAidedToSettle', 1);
      this.sim.pushEvent(`【资粮安民】${donor.name}拨粮 ${needGrain}、财 ${needWealth} 资助 ${a.households} 户流民赴近水空地立村！`);
      return { ok: true, needGrain, needWealth, targetSlotId: a.targetSlotId };
    }

    dispatchPioneerParty(settlementId = this.sim.playerSettlementId, opts = {}) {
      const s = this.sim.settlementById.get(settlementId);
      if (!s || s.is_reserved_slot || s.kind === 'bandit') return { ok: false, msg: '出发城邑无效。' };
      const isPlayer = s.id === this.sim.playerSettlementId;
      const curHh = isPlayer ? this.sim.totalHouseholds() : (s.households || 0);
      const popCap = this.sim.getSettlementPopCap(s);
      if (!opts.ignorePopThreshold && curHh < Math.max(20, Math.floor(popCap * 0.70))) {
        return { ok: false, msg: `${s.name}人口尚未接近上限（${curHh}/${popCap} 户），暂不需分派拓荒队。` };
      }
      const pioneerHh = Math.max(5, Math.min(12, Math.round(Number(opts.households) || 8)));
      if (curHh - pioneerHh < 10) {
        this.sim.recordMigrationBlock?.('households', 1);
        return { ok: false, msg: '源地留存户数不足，无法派出拓荒队。' };
      }
      const grainCost = Math.ceil(pioneerHh * 2.4);
      const wealthCost = pioneerHh * 6;
      const stock = isPlayer ? this.sim.resources : this.sim.ensureSettlementStock(s);
      const minGrainKeep = isPlayer ? 80 : this.sim.getSettlementGrainReserve(s);
      if ((stock.grain || 0) < minGrainKeep + grainCost || (stock.wealth || 0) < wealthCost) {
        this.sim.recordMigrationBlock?.('provisions', 1);
        return { ok: false, msg: `源地余粮或资财不足（需 ${grainCost} 粮、${wealthCost} 财）。` };
      }
      if (!this.sim.getSettlementCapacity().canFound) {
        this.sim.recordMigrationBlock?.('site', 1);
        return { ok: false, msg: '全图村落名额已满。' };
      }
      const id = `pioneer_${s.id}_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 6)}`;
      const provisions = { rations: 24, cash: 8 };
      const party = this._makeRefugeeActor(id, s.anchor_id, pioneerHh, `${s.name}拓荒队`, s.id, provisions);
      party.isPioneerParty = true;
      party.pioneerOwner = opts.owner || 'neutral';
      const blocked = this._getHostileRedZoneTiles();
      const site = this._pickRefugeeFoundingSite(id, s.anchor_id, party, blocked);
      if (!site || !this.sim.reserveRefugeeTerritory(id, site.plan)) {
        this.sim.recordMigrationBlock?.('site', 1);
        return { ok: false, msg: '周边暂无可达近水空地可供拓荒立村。' };
      }
      // 扣除源地真实户口与物资
      if (isPlayer) {
        let rem = pioneerHh;
        for (const k of ['external', 'inlaw', 'core']) {
          if (rem <= 0) break;
          const minKeep = k === 'core' ? 5 : 0;
          const take = Math.min(rem, Math.max(0, (this.sim.households[k] || 0) - minKeep));
          this.sim.households[k] -= take;
          rem -= take;
        }
        this.sim.reconcileHouseholdsAndLabor();
      } else {
        s.households = Math.max(5, (s.households || 0) - pioneerHh);
      }
      stock.grain = Math.max(0, Number((stock.grain - grainCost).toFixed(1)));
      stock.wealth = Math.max(0, Math.round(stock.wealth - wealthCost));
      party.refugeeMode = 'wild_settle';
      party.targetSlotId = site.plan.anchorId;
      party.territoryPlan = this.sim.refugeeTerritoryPlans.get(id);
      party.path = site.path;
      this.actors.push(party);
      this._updateActorFacing(party);
      this.sim.recordMigrationMetric?.('pioneerPartiesDispatched', 1);
      this.sim.pushEvent(`【城邑拓荒】${s.name}分遣 ${pioneerHh} 户携 ${grainCost} 粮、${wealthCost} 财前往近水荒地立村！`);
      return { ok: true, party, pioneerHh, grainCost, wealthCost, targetSlotId: party.targetSlotId };
    }

    _stepBanditTempCampWithdrawals() {
      if (!Array.isArray(this.sim.pendingBanditCampWithdrawals) || this.sim.pendingBanditCampWithdrawals.length === 0) return;
      const list = this.sim.pendingBanditCampWithdrawals.splice(0, this.sim.pendingBanditCampWithdrawals.length);
      for (const campId of list) {
        const camp = this.sim.settlementById.get(campId);
        if (!camp || camp.is_reserved_slot || camp.kind !== 'bandit') continue;
        const w = this.sim.withdrawBanditTempCamp(camp);
        if (!w.ok) continue;
        if (w.survivors >= 6) {
          const band = this._spawnRoamingBandit(w.anchorId, this.sim.totalDays);
          band.hp = w.survivors;
          band.maxHp = w.survivors;
          band.banditHouseholds = Math.max(3, Math.ceil(w.survivors / 2));
          band.carryingLoot = { grain: 0, wealth: w.lootWealth };
          band.banditTruces = { ...w.truces };
          band.banditRaidCooldowns = { ...w.cooldowns };
          this.sim.recordMigrationMetric?.('banditsCampWithdrawn', 1);
        } else {
          this.sim.recordMigrationMetric?.('banditsCampDisbanded', 1);
        }
      }
    }

    _getPlayerReliefDepots() {
      const depots = [];
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (ps && !ps.is_reserved_slot) depots.push(ps);
      for (const s of this.sim.settlements || []) {
        if (s && s.id !== ps?.id && this.sim.isDirectPlayerSubject(s)) {
          depots.push(s);
        }
      }
      return depots;
    }

    _getRefugeeReliefDepot(actor, blocked = null) {
      if (!actor || actor.role !== 'refugee' || (actor.hp ?? 0) <= 0 || (actor.households ?? 0) <= 0) return null;
      if (!this.sim.isVisible(actor.provId)) return null;
      const targetProv = this.sim.provById.get(actor.provId);
      if (!targetProv?.passable || targetProv.isFloodedNow) return null;
      const redTiles = blocked || this._getHostileRedZoneTiles();
      if (redTiles.has(actor.provId)) return null;

      let best = null;
      for (const s of this._getPlayerReliefDepots()) {
        const ap = this.sim.provById.get(s.anchor_id);
        if (!ap?.passable || ap.isFloodedNow || redTiles.has(ap.id)) continue;
        let steps = null;
        if (ap.id === actor.provId) {
          steps = 0;
        } else {
          const dist = new Map([[ap.id, 0]]);
          const queue = [ap.id];
          for (let i = 0; i < queue.length; i++) {
            const cur = queue[i];
            const d = dist.get(cur);
            if (d >= 3) continue;
            for (const nb of this.sim.provById.get(cur)?.neighbors || []) {
              if (dist.has(nb.id) || redTiles.has(nb.id) || !this._canCrossDryEdge(cur, nb.id)) continue;
              const nextDist = d + 1;
              if (nb.id === actor.provId) {
                steps = nextDist;
                break;
              }
              dist.set(nb.id, nextDist);
              queue.push(nb.id);
            }
            if (steps !== null) break;
          }
        }
        if (steps === null || steps > 3) continue;
        const cand = {
          settlementId: s.id,
          name: s.name,
          isMain: s.id === this.sim.playerSettlementId,
          steps,
        };
        if (
          !best
          || cand.steps < best.steps
          || (cand.steps === best.steps && cand.isMain !== best.isMain && cand.isMain)
          || (cand.steps === best.steps && cand.isMain === best.isMain && String(cand.settlementId).localeCompare(String(best.settlementId)) < 0)
        ) {
          best = cand;
        }
      }
      return best;
    }

    _simulateRefugeeReliefDistribution(cohorts, grainAmount = 0) {
      const capDays = 7;
      const list = (cohorts || []).map((g) => ({
        households: Math.max(0, Number(g.households) || 0),
        rations: Math.max(0, Number(g.rations) || 0),
      }));
      const totalDeficitHhDays = list.reduce(
        (sum, g) => sum + Math.max(0, capDays - g.rations) * g.households,
        0
      );
      const maxNeededGrain = totalDeficitHhDays > 1e-6 ? Math.ceil(totalDeficitHhDays / 10) : 0;
      const beforeMinDays = list.length ? Number(Math.min(...list.map((g) => g.rations)).toFixed(2)) : 0;
      let budget = Math.max(0, Number(grainAmount) || 0) * 10;
      while (budget > 1e-6) {
        const needy = list.filter((g) => g.households > 0 && g.rations < capDays - 1e-6);
        if (!needy.length) break;
        const minR = Math.min(...needy.map((g) => g.rations));
        const higher = needy.filter((g) => g.rations > minR + 1e-6).map((g) => g.rations);
        const nextR = higher.length ? Math.min(capDays, ...higher) : capDays;
        const floorGroup = needy.filter((g) => g.rations <= minR + 1e-6);
        const hhSum = floorGroup.reduce((s, g) => s + g.households, 0);
        if (hhSum <= 0) break;
        const needToNext = (nextR - minR) * hhSum;
        if (budget >= needToNext - 1e-6) {
          for (const g of floorGroup) g.rations = nextR;
          budget = Math.max(0, budget - needToNext);
        } else {
          const delta = budget / hhSum;
          for (const g of floorGroup) g.rations = Math.min(capDays, g.rations + delta);
          budget = 0;
        }
      }
      const afterRations = list.map((g) => Number(Math.min(capDays, g.rations).toFixed(4)));
      const afterMinDays = afterRations.length ? Number(Math.min(...afterRations).toFixed(2)) : 0;
      return { afterRations, beforeMinDays, afterMinDays, totalDeficitHhDays, maxNeededGrain };
    }

    getRefugeeReliefTargets() {
      if (this.sim.phase !== 'playing') return [];
      const blocked = this._getHostileRedZoneTiles();
      const targets = [];
      for (const a of this.actors) {
        if (a.role !== 'refugee' || (a.hp ?? 0) <= 0 || (a.households ?? 0) <= 0) continue;
        this._ensureRefugeeProvisions(a);
        const depot = this._getRefugeeReliefDepot(a, blocked);
        if (!depot) continue;
        const simRes = this._simulateRefugeeReliefDistribution(a.refugeeCohorts, 0);
        const availGrain = Math.floor(Math.max(0, this.sim.resources?.grain || 0));
        const maxGrain = Math.min(simRes.maxNeededGrain, availGrain);
        targets.push({
          actorId: a.id,
          name: a.name,
          households: a.households,
          sourceName: a.sourceName || '流民',
          provId: a.provId,
          depot,
          currentRationDays: simRes.beforeMinDays,
          maxNeededGrain: simRes.maxNeededGrain,
          maxGrain,
          canRelieve: simRes.maxNeededGrain > 0 && availGrain >= 1,
          distressDays: a.refugeeDistressDays || 0,
          floodDelayed: Boolean(a.floodDelayed),
          mode: a.refugeeMode || 'stranded',
        });
      }
      targets.sort((a, b) => a.depot.steps - b.depot.steps || a.currentRationDays - b.currentRationDays || String(a.actorId).localeCompare(String(b.actorId)));
      return targets;
    }

    previewRefugeeRelief(actorId, grainAmount = null) {
      if (this.sim.phase !== 'playing') return { ok: false, reasonCode: 'phase', msg: '当前非治理阶段，无法拨粮接济。' };
      const a = this.actors.find((it) => it.id === actorId && it.role === 'refugee' && (it.hp ?? 0) > 0 && (it.households ?? 0) > 0);
      if (!a) return { ok: false, reasonCode: 'missing', msg: '目标流民队已离开或不存在。' };
      this._ensureRefugeeProvisions(a);
      if (!this.sim.isVisible(a.provId)) {
        return { ok: false, reasonCode: 'fog', msg: '视野之外的流民队无法定位接济。' };
      }
      const depot = this._getRefugeeReliefDepot(a);
      if (!depot) {
        return { ok: false, reasonCode: 'range', msg: '该流民队不在主邑或直属附庸 3 步陆路接济范围内（或受洪汛/断桥/敌区阻隔）。' };
      }
      const baseSim = this._simulateRefugeeReliefDistribution(a.refugeeCohorts, 0);
      if (baseSim.maxNeededGrain <= 0) {
        return {
          ok: false,
          reasonCode: 'full',
          depot,
          maxNeededGrain: 0,
          maxGrain: 0,
          beforeRationDays: baseSim.beforeMinDays,
          afterRationDays: baseSim.beforeMinDays,
          msg: '该流民队口粮已足 7 日上限，无需再拨粮。',
        };
      }
      const availGrain = Math.floor(Math.max(0, this.sim.resources?.grain || 0));
      const maxGrain = Math.min(baseSim.maxNeededGrain, availGrain);
      if (availGrain < 1) {
        return {
          ok: false,
          reasonCode: 'no_grain',
          depot,
          maxNeededGrain: baseSim.maxNeededGrain,
          maxGrain: 0,
          beforeRationDays: baseSim.beforeMinDays,
          afterRationDays: baseSim.beforeMinDays,
          msg: '主邑公仓存粮不足 1 粮，无法拨粮接济。',
        };
      }
      const rawReq = grainAmount == null ? maxGrain : Number(grainAmount);
      if (!Number.isFinite(rawReq) || Math.round(rawReq) !== rawReq || rawReq < 1) {
        return {
          ok: false,
          reasonCode: 'invalid_amount',
          depot,
          maxNeededGrain: baseSim.maxNeededGrain,
          maxGrain,
          msg: '拨粮数量须为正整数。',
        };
      }
      if (rawReq > baseSim.maxNeededGrain) {
        return {
          ok: false,
          reasonCode: 'over_cap',
          depot,
          maxNeededGrain: baseSim.maxNeededGrain,
          maxGrain,
          msg: `本次最多只需拨付 ${baseSim.maxNeededGrain} 粮即可补足 7 日口粮。`,
        };
      }
      if (rawReq > availGrain) {
        return {
          ok: false,
          reasonCode: 'no_grain',
          depot,
          maxNeededGrain: baseSim.maxNeededGrain,
          maxGrain,
          msg: `公仓余粮仅 ${availGrain}，不足拨付 ${rawReq} 粮。`,
        };
      }
      const simRes = this._simulateRefugeeReliefDistribution(a.refugeeCohorts, rawReq);
      return {
        ok: true,
        actorId: a.id,
        actorName: a.name,
        households: a.households,
        depot,
        grainCost: rawReq,
        maxNeededGrain: baseSim.maxNeededGrain,
        maxGrain,
        beforeRationDays: simRes.beforeMinDays,
        afterRationDays: simRes.afterMinDays,
        afterRations: simRes.afterRations,
        msg: '',
      };
    }

    relieveRefugeeBand(actorId, grainAmount = null) {
      const quote = this.previewRefugeeRelief(actorId, grainAmount);
      if (!quote.ok) return quote;
      const a = this.actors.find((it) => it.id === actorId && it.role === 'refugee');
      if (!a) return { ok: false, reasonCode: 'missing', msg: '目标流民队已不存在。' };
      this.sim.resources.grain = Math.max(0, Number(((this.sim.resources.grain || 0) - quote.grainCost).toFixed(2)));
      const today = this.sim.totalDays;
      a.refugeeCohorts.forEach((group, idx) => {
        group.rations = quote.afterRations[idx] ?? group.rations;
        if (group.rations > 0) {
          group.distressDays = 0;
          group.lastDistressDay = today;
        }
      });
      a.lastRationDay = today;
      this._syncRefugeeCohorts(a);
      this._planRefugeeTravel(a, this._getHostileRedZoneTiles());
      if (a.refugeeMode !== 'stranded') {
        a.floodDelayed = false;
        for (const group of a.refugeeCohorts) {
          group.distressDays = 0;
          group.lastDistressDay = today;
        }
        this._syncRefugeeCohorts(a);
      }
      const hostName = a.refugeeMode === 'asylum' ? (this.sim.settlementById.get(a.asylumSettlementId)?.name || '邻邑') : null;
      const routeNote = a.refugeeMode === 'asylum'
        ? `，已重新启程投奔【${hostName}】`
        : (a.refugeeMode === 'wild_settle' ? '，已启程赴荒地立社' : '，本轮困境计时已清零');
      const msg = `由【${quote.depot.name}】（${quote.depot.steps}步）代发公仓 ${quote.grainCost} 粮接济 ${a.name}（口粮 ${quote.beforeRationDays}→${quote.afterRationDays} 日${routeNote}）。`;
      this.sim.pushEvent(`【拨粮接济】${msg}`);
      this.sim.emitToast?.(`已拨 ${quote.grainCost} 粮接济 ${a.name}（口粮 ${quote.afterRationDays} 日）`);
      this.audio?.play('policy');
      return { ...quote, refugeeMode: a.refugeeMode, msg };
    }

    getRefugeeInspectInfo(actorOrId) {
      const a = typeof actorOrId === 'string'
        ? this.actors.find((it) => it.id === actorOrId)
        : actorOrId;
      if (!a || a.role !== 'refugee' || (a.hp ?? 0) <= 0 || (a.households ?? 0) <= 0) return null;
      if (!this.sim.isVisible(a.provId)) return null;
      this._ensureRefugeeProvisions(a);
      const rationDays = a.refugeeRationDays || 0;
      const distressDays = a.refugeeDistressDays || 0;
      const mode = a.refugeeMode || 'stranded';
      const host = mode === 'asylum' ? this.sim.settlementById.get(a.asylumSettlementId) : null;
      let statusReason = '';
      if (mode === 'asylum') {
        statusReason = `正赴【${host?.name || '邻邑'}】投附`;
      } else if (mode === 'nomad_asylum') {
        const camp = this.sim.nomadCamps.find((entry) => entry.id === a.asylumCampId);
        statusReason = `正赴【${camp?.name || '邻近营寨'}】投帐`;
      } else if (mode === 'nomad_found') {
        statusReason = '携粮资赴北地牧区立帐';
      } else if (mode === 'wild_settle') {
        statusReason = '携资赴荒地垦荒立社';
      } else if (a.floodDelayed) {
        statusReason = '洪汛封路暂避高地（困境计时冻结）';
      } else if (rationDays <= 0) {
        statusReason = '断粮且无可行去处（持续困境中）';
      } else {
        statusReason = '暂无可投聚落（暂凭余粮撑持）';
      }
      const inDistress = mode === 'stranded' && !a.floodDelayed && rationDays <= 0;
      const daysUntilSettle = inDistress ? Math.max(0, 7 - distressDays) : null;
      const reliefDepot = this._getRefugeeReliefDepot(a);
      const reliefPreview = reliefDepot ? this.previewRefugeeRelief(a.id) : null;
      return {
        actorId: a.id,
        name: a.name,
        households: a.households,
        sourceName: a.sourceName || '邻近流民',
        rationDays,
        distressDays,
        daysUntilSettle,
        floodDelayed: Boolean(a.floodDelayed),
        mode,
        statusReason,
        reliefDepot,
        reliefPreview,
      };
    }


    _spawnRoamingBandit(provId, day) {
      const id = `roaming_bandit_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 8)}`;
      const band = {
        id, role: 'roaming_bandit', faction: 'bandits', name: '游荡劫匪', provId,
        hp: 10, maxHp: 10, morale: ROAMING_BANDIT_MORALE, maxMorale: ROAMING_BANDIT_MORALE,
        banditHouseholds: 5, banditBornDay: day,
        unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood', facing: 1, chariot: false,
        carryingLoot: { grain: 0, wealth: 0 }, successfulRaids: 0, banditTruces: {}, banditRaidCooldowns: {},
        path: [], stepProgress: 0,
      };
      this.actors.push(band);
      this.sim.recordMigrationMetric?.('roamingBanditsFormed', 1);
      this.sim.pushEvent('【饥民落草】5 户无处投靠的流民结成 10 人游荡劫匪。');
      return band;
    }

    _spawnDeserterBand(provId, men, sourceUnit = null) {
      const count = Math.max(1, Math.round(Number(men) || 1));
      const curProv = this.sim.provById.get(provId);
      const adj = (curProv?.neighbors || [])
        .map((e) => this.sim.provById.get(e.id))
        .find((p) => p && p.passable && !p.isFloodedNow);
      const spawnProvId = adj ? adj.id : provId;
      const deserterUnitKey = sourceUnit?.unitKey === 'unit_guard_iron' ? 'unit_guard_iron' : 'unit_inf_bronze';
      const id = `deserter_band_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 8)}`;
      const band = {
        id,
        role: 'roaming_bandit',
        faction: 'bandits',
        isDeserterBand: true,
        isSpecialRefugee: true,
        deserterFromName: sourceUnit?.name || '征召军',
        name: `欠粮溃卒(${count}人)`,
        provId: spawnProvId,
        hp: count,
        maxHp: count,
        morale: 46,
        maxMorale: 55,
        banditHouseholds: Math.max(1, Math.round(count / 2)),
        banditBornDay: this.sim.totalDays || 0,
        unitKey: deserterUnitKey,
        spriteType: deserterUnitKey,
        facing: 1,
        chariot: false,
        carryingLoot: { grain: 0, wealth: 0 },
        successfulRaids: 0,
        banditTruces: {},
        banditRaidCooldowns: {},
        path: [],
        stepProgress: 0,
      };
      this.actors.push(band);
      return band;
    }

    handleLevyGrainShortage({ shortfall = 0, required = 1, source = 'season' } = {}) {
      const leviedUnits = this.actors.filter((a) => (
        a.faction === 'player' && a.role === 'player_army' && !a.isPatrolGuard && !a.isAllyForce && (a.hp || 0) > 0
      ));
      if (leviedUnits.length === 0) return { moraleDrop: 0, desertedMen: 0, spawnedBands: [] };

      const ratio = Math.max(0.15, Math.min(1, Number(shortfall) / Math.max(1, Number(required) || 1)));
      const moraleDrop = source === 'daily' ? 2 : Math.round(18 + ratio * 20);
      let desertedMen = 0;
      const spawnedBands = [];
      const toRemove = new Set();

      for (const u of leviedUnits) {
        const curMorale = Number.isFinite(u.morale) ? u.morale : (u.maxMorale || 55);
        u.morale = Math.max(0, Math.round(curMorale - moraleDrop));
        const canDesertNow = u.morale <= 10 && !this.isActorInCombat(u.id) && !u.deployedInCombatId;
        if (canDesertNow && (source === 'season' || ((this.sim.totalDays || 0) % 5 === 0))) {
          const desertFrac = source === 'season' ? (0.20 + ratio * 0.15) : 0.20;
          const loss = Math.max(1, Math.min(u.hp, Math.round(u.hp * desertFrac)));
          u.hp = Math.max(0, u.hp - loss);
          this._rebalanceOriginBreakdownToHp(u, u.hp);
          desertedMen += loss;
          const band = this._spawnDeserterBand(u.provId, loss, u);
          if (band) spawnedBands.push(band);
          if (u.hp <= 0) toRemove.add(u.id);
        }
      }

      if (toRemove.size > 0) {
        this.actors = this.actors.filter((a) => !toRemove.has(a.id));
      }
      if (source === 'season') {
        const stabLoss = Math.max(1, Math.round(ratio * 4));
        this.sim.stability = Math.max(0, (this.sim.stability || 0) - stabLoss);
      }
      this.sim.mobilizedHouseholds = this.getDeployedMenForSettlement('player_main');

      if (desertedMen > 0) {
        this.sim.pushEvent(`【欠粮溃散 · 逃兵成患】公仓断粮且士气崩盘，共有 ${desertedMen} 名征召兵携械逃散，化作「欠粮溃卒」（正规军战力特殊流民）四散流窜！`);
      } else if (source === 'season') {
        this.sim.pushEvent(`【军粮告急 · 士气骤降】公仓断粮（欠军粮 ${Math.round(shortfall)}），现役征召军士气骤降 -${moraleDrop}！请速补存粮或解甲归农，否则士气跌近 0 后将有兵卒哗变逃散。`);
      }
      return { moraleDrop, desertedMen, spawnedBands };
    }

    _stepLevyGrainShortageDaily() {
      if ((this.sim.resources?.grain || 0) > 0) return;
      if ((this.sim.mobilizedHouseholds || 0) <= 0) return;
      this.handleLevyGrainShortage({ shortfall: 1, required: 1, source: 'daily' });
    }

    _banditPolity(s) {
      if (s.owner === 'player' || s.owner === 'player_bandit') return 'player';
      if (s.owner && s.owner !== 'neutral' && s.owner !== 'unclaimed') return s.owner;
      return s.entityUid || s.id;
    }

    _banditKeepsPeaceWithPlayer(band) {
      const home = this.sim.settlementById.get(band.banditHomeId);
      const until = band.banditTruces?.player || home?.banditTruces?.player || 0;
      return until > this.sim.totalDays || band.banditDemand?.state === 'pending';
    }

    _banditStock(s) {
      return s.id === this.sim.playerSettlementId ? this.sim.resources : this.sim.ensureSettlementStock(s);
    }

    _getBanditMoraleShock(regularMen, militiaMen) {
      return Math.min(18, regularMen * 0.35 + militiaMen * 0.07);
    }

    _getBanditVulnerability(unitKey, fallback = MILITIA_DEFENSE_BASELINE) {
      const defense = Number(this.sim.keyIndex?.[unitKey]?.['单人防御']) || fallback;
      return MILITIA_DEFENSE_BASELINE / Math.max(1, defense);
    }

    _getBanditDefenseQuality(unitKey) {
      const trainingFactor = REGULAR_UNIT_KEYS.has(unitKey) ? 2 : (unitKey === 'unit_militia_wood' ? 1.2 : 1);
      return trainingFactor / this._getBanditVulnerability(unitKey);
    }

    _getBanditDefense(s, garrison = this._getSiegeGarrisonSpec(s, { rallyVillageMilitia: true })) {
      const standing = this.actors.reduce((sum, u) => sum + (
        u.provId === s.anchor_id && u.hp > 0 && !this.isActorInCombat(u.id) &&
        ((u.sourceSettlementId === s.id && (u.role === 'patrol' || u.role === 'town_purge')) ||
          (this._banditPolity(s) === 'player' && u.role === 'player_army' && u.faction === 'player'))
          ? u.hp * this._getBanditDefenseQuality(u.unitKey) : 0), 0);
      const garrisonQuality = this._getBanditDefenseQuality(garrison?.unitKey);
      return (garrison?.expectedHp || 0) * (garrison?.fortMult || 1) * garrisonQuality + standing;
    }

    _canTargetBanditRaid(band, s) {
      if (!s || s.is_reserved_slot || s.kind === 'bandit' || s.households <= 0) return false;
      const now = this.sim.totalDays;
      return (band.banditTruces[this._banditPolity(s)] || 0) <= now &&
        (band.banditRaidCooldowns[s.entityUid || s.id] || 0) <= now;
    }

    _getBanditDemand(band) {
      const troops = band.hp;
      return { wealth: 20 + troops * 3, grain: 30 + troops * 4, troops };
    }

    _getBanditRaidLoot(stock, demand) {
      return {
        grain: Math.min(demand.grain * 2, Math.floor(stock.grain / 4)),
        wealth: Math.min(demand.wealth * 2, Math.floor(stock.wealth / 4)),
      };
    }

    _canNpcPayBanditDemand(s, stock, demand, defense) {
      const reserve = Math.ceil(this.sim.getSettlementGrainRationPerSeason(s) * 14 / (this.sim.daysPerSeason || 90));
      return defense < demand.troops * 0.75 &&
        stock.wealth >= demand.wealth && stock.grain - demand.grain >= reserve;
    }

    _targetRoamingBandit(band, range = BANDIT_LOCAL_RANGE) {
      const sim = this.sim;
      const nearby = sim.bfsGraphDist([band.provId], true, range);
      const demand = this._getBanditDemand(band);
      let best = null;
      for (const s of sim.settlements) {
        if (!nearby.has(s.anchor_id) || !this._canTargetBanditRaid(band, s)) continue;
        const stock = this._banditStock(s);
        if (!stock || (stock.grain < 4 && stock.wealth < 4)) continue;
        const defense = this._getBanditDefense(s);
        if (band.hp <= defense) continue;
        const canRansom = this._banditPolity(s) !== 'player' && this._canNpcPayBanditDemand(s, stock, demand, defense);
        const loot = canRansom ? demand : this._getBanditRaidLoot(stock, demand);
        if (loot.grain <= 0 && loot.wealth <= 0) continue;
        const path = this.findPathAStar(band.provId, s.anchor_id, false);
        if ((s.anchor_id !== band.provId && !path?.length) || path?.length > range) continue;
        const distance = path?.length || 0;
        const score = Math.min(160, loot.grain * 2 + loot.wealth) - defense * 3 - distance * 2;
        if (!best || score > best.score || (score === best.score && s.id < best.s.id)) best = { s, path, score };
      }
      band.banditTargetId = best?.s.id || null;
      band.banditTargetUid = best ? (best.s.entityUid || best.s.id) : null;
      band.banditTargetPolity = best ? this._banditPolity(best.s) : null;
      band.path = best?.path || [];
      band.stepProgress = 0;
      return best?.s || null;
    }

    _clearBanditOrder(band) {
      band.banditTargetId = null;
      band.banditTargetUid = null;
      band.banditTargetPolity = null;
      band.banditCampSite = null;
      band.banditDemand = null;
      band.path = [];
      band.stepProgress = 0;
    }

    _setBanditCampRoute(band) {
      const sim = this.sim;
      if (!sim.canProvisionBanditCamp(band) || !sim.getSettlementCapacity().canFound) return false;
      const territory = sim._getTerritoryIndex();
      const nearby = sim.bfsGraphDist([band.provId], true, BANDIT_TRAVEL_RANGE);
      const candidates = [...nearby.keys()].filter((id) => sim.canFoundBanditCamp(id, territory));
      for (const id of candidates) {
        const path = this.findPathAStar(band.provId, id, false);
        if (id !== band.provId && !path.length) continue;
        this._clearBanditOrder(band);
        band.banditCampSite = id;
        band.banditSearchSinceDay = null;
        band.path = path || [];
        sim.recordMigrationMetric?.('banditsCandidateSiteFound', 1);
        return true;
      }
      return false;
    }

    getBanditExtortionNotice() {
      for (const band of this.actors) {
        if (band.role !== 'roaming_bandit' || band.hp <= 0 || this.isActorInCombat(band.id)) continue;
        const demand = band.banditDemand;
        const s = demand && this.sim.settlementById.get(demand.targetId);
        if (demand?.state === 'pending' && s && !s.is_reserved_slot && this._banditPolity(s) === 'player' &&
            (s.entityUid || s.id) === demand.targetUid) {
          const stock = this._banditStock(s);
          return { band, target: s, ...demand, affordable: stock.grain >= demand.grain && stock.wealth >= demand.wealth };
        }
      }
      return null;
    }

    resolveBanditExtortion(choice) {
      const notice = this.getBanditExtortionNotice();
      if (!notice || (choice !== 'pay' && choice !== 'fight')) return { ok: false, msg: '索赎已结束。' };
      if (choice === 'pay' && !notice.affordable) return { ok: false, msg: '钱粮不足，无法交赎。' };
      this._finishBanditDemand(notice.band, notice.target, choice === 'pay');
      return { ok: true, msg: choice === 'pay' ? '劫匪已收赎退去，30 日内遵守停袭。' : '已拒绝索赎，劫匪将继续进逼。' };
    }

    _finishBanditDemand(band, s, paid) {
      const demand = band.banditDemand;
      if (!paid) {
        demand.state = 'fight';
        return;
      }
      const sim = this.sim;
      const stock = this._banditStock(s);
      stock.grain -= demand.grain;
      stock.wealth -= demand.wealth;
      band.carryingLoot.grain += demand.grain;
      band.carryingLoot.wealth += demand.wealth;
      sim.recordMigrationMetric?.('banditsGotLootOrRansom', 1);
      const polity = this._banditPolity(s);
      band.banditTruces[polity] = sim.totalDays + 30;
      if (polity === 'player') sim.stability = Math.max(0, sim.stability - 4);
      else s.stability = Math.max(0, sim.getNpcStability(s) - 4);
      this._clearBanditOrder(band);
      sim.pushEvent(`【交赎止劫】${s.name}付 ${demand.wealth} 财、${demand.grain} 粮，稳 -4。劫匪承诺停袭 30 日。`);
    }

    _checkBanditDemand(band, s) {
      if (!s || band.banditDemand) return;
      if (band.provId !== s.anchor_id && (!band.path.length || band.path[band.path.length - 1] !== s.anchor_id)) return;
      const nearby = new Map([[band.provId, 0]]);
      for (const [id, distance] of nearby) {
        if (distance >= 3) continue;
        for (const edge of this.sim.provById.get(id)?.neighbors || []) {
          if (!nearby.has(edge.id) && this._canCrossDryEdge(id, edge.id)) nearby.set(edge.id, distance + 1);
        }
      }
      if (!nearby.has(s.anchor_id)) return;
      band.banditDemand = {
        state: 'pending', targetId: s.id, targetUid: s.entityUid || s.id,
        ...this._getBanditDemand(band),
      };
      if (this._banditPolity(s) === 'player') {
        this.sim.speed = 0;
        return;
      }
      const stock = this._banditStock(s);
      const pays = this._canNpcPayBanditDemand(s, stock, band.banditDemand, this._getBanditDefense(s));
      this._finishBanditDemand(band, s, pays);
    }

    _prepareRoamingBandit(band) {
      if (band.banditCampSite != null) {
        const site = band.banditCampSite;
        if (!this.sim.canProvisionBanditCamp(band) || !this.sim.getSettlementCapacity().canFound ||
            !this.sim.canFoundBanditCamp(site)) {
          this._clearBanditOrder(band);
        } else {
          if (!band.path.length && band.provId !== site) band.path = this.findPathAStar(band.provId, site, false);
          if (band.path.length || band.provId === site) return true;
          this._clearBanditOrder(band);
        }
      }
      let s = this.sim.settlementById.get(band.banditTargetId);
      if (!this._canTargetBanditRaid(band, s) || (s.entityUid || s.id) !== band.banditTargetUid ||
          this._banditPolity(s) !== band.banditTargetPolity) {
        this._clearBanditOrder(band);
        const day = this.sim.totalDays;
        band.banditSearchSinceDay ??= day;
        const idleDays = day - band.banditSearchSinceDay;
        if (idleDays < BANDIT_DISBAND_DAYS && idleDays % BANDIT_SEARCH_INTERVAL !== 0) return false;
        if (this._setBanditCampRoute(band)) return true;
        s = this._targetRoamingBandit(band) || this._targetRoamingBandit(band, BANDIT_TRAVEL_RANGE);
        if (!s && idleDays >= BANDIT_DISBAND_DAYS) {
          this.sim.recordMigrationMetric?.('roamingBanditsDisbanded', 1);
          this.sim.pushEvent(`【游匪散伙】${band.name}久无可劫之处，也未能扎营，队伍散去。`);
          this._removeActor(band.id);
        }
      }
      if (!s) return false;
      band.banditSearchSinceDay = null;
      if (band.provId !== s.anchor_id && !band.path.length) {
        band.path = this.findPathAStar(band.provId, s.anchor_id, false);
        if (!band.path.length) {
          this._clearBanditOrder(band);
          return false;
        }
      }
      this._checkBanditDemand(band, s);
      return band.banditDemand?.state !== 'pending';
    }

    _finishRoamingBanditDay(band) {
      const sim = this.sim;
      if (band.banditCampSite != null) {
        if (band.provId === band.banditCampSite) {
          sim.recordMigrationMetric?.('banditsReachedSite', 1);
          const founded = sim.foundTempBanditCamp(band.provId, band);
          if (founded) this._removeActor(band.id);
          else this._clearBanditOrder(band);
        }
        return;
      }
      const s = sim.settlementById.get(band.banditTargetId);
      if (!this._canTargetBanditRaid(band, s)) return;
      this._checkBanditDemand(band, s);
      const demand = band.banditDemand;
      if (band.provId !== s.anchor_id || demand?.state !== 'fight' || this.getCombatAtProv(band.provId)) return;
      if (this._interceptProtectedRaid(band, s)) {
        band.banditRaidCooldowns[s.entityUid || s.id] = sim.totalDays + 30;
        this._clearBanditOrder(band);
        if (band.hp <= 0) this._removeActor(band.id);
        return;
      }
      const playerArmy = this.actors.find((u) => u.role === 'player_army' && u.faction === 'player' &&
        u.hp > 0 && u.provId === band.provId && !this.isActorInCombat(u.id) && !this._campaignArmyAvoidsCombat(u));
      if (playerArmy && this._banditPolity(s) === 'player') {
        this._startCombat(playerArmy, band, { _fromStep: true });
        return;
      }
      const garrison = this._getSiegeGarrisonSpec(s, { rallyVillageMilitia: true });
      const defense = this._getBanditDefense(s, garrison);
      const bandPreHp = Math.max(0, Math.round(band.hp || 0));
      if (band.hp <= defense) {
        const budget = Math.max(0, Math.min(garrison.expectedHp - 1, Math.round(garrison.expectedHp * 0.8 * band.hp / defense)));
        const back = (s.tier || 1) >= 3 ? Math.floor(garrison.expectedHp * 0.25) : 0;
        const frontDefense = Number(this.sim.keyIndex[garrison.unitKey]?.['单人防御']) || 6;
        const hit = this.resolveFormationDamage(
          { hp: garrison.expectedHp - back, defense: frontDefense }, { hp: back, defense: 3 },
          budget * frontDefense / 6, 0);
        const losses = hit.lossF + hit.lossB;
        sim.applyCombatKIAFifths(s, losses, '拒匪伤亡');
        if ((s.tier || 1) >= 4 && garrison.patrolHp > 0 && losses > 0) {
          const patLoss = Math.min(garrison.patrolHp, Math.max(0, Math.round(losses * (garrison.patrolHp / Math.max(1, garrison.expectedHp)))));
          if (patLoss > 0) {
            if (this._banditPolity(s) === 'player' && s.id === sim.playerSettlementId) {
              const g = this.getPatrolGuard();
              if (g) {
                g.hp = Math.max(0, Math.round((g.hp || 0) - patLoss));
                if (g.hp <= 0) {
                  this._removeActor(g.id);
                  if (sim.labor) sim.labor.patrol = 0;
                  this._syncPatrolGuardStateMirror(null);
                } else {
                  if (sim.labor) sim.labor.patrol = Math.min(sim.labor.patrol || g.hp, g.hp);
                  this._syncPatrolGuardStateMirror(g);
                }
              }
            } else if (Array.isArray(garrison.patrolActorIds) && garrison.patrolActorIds.length > 0) {
              let remLoss = patLoss;
              for (const pid of garrison.patrolActorIds) {
                if (remLoss <= 0) break;
                const pa = this.actors.find((x) => x.id === pid);
                if (!pa) continue;
                const cut = Math.min(remLoss, Math.max(0, Math.round(pa.hp || 0)));
                pa.hp = Math.max(0, Math.round((pa.hp || 0) - cut));
                remLoss -= cut;
                if (pa.hp <= 0) {
                  this._recordStandingPatrolLoss(pa);
                  this._removeActor(pa.id);
                }
              }
            }
          }
        }
        band.hp = Math.max(0, band.hp - Math.max(1, Math.ceil(defense / 3)));
        const casualties = losses ? `，守军阵亡 ${losses} 人` : '';
        if (band.hp <= 0 && this._banditPolity(s) === 'player') {
          const lootG = Math.max(0, Math.round(band.carryingLoot?.grain || 0));
          const lootW = Math.max(0, Math.round(band.carryingLoot?.wealth || 0));
          sim.resources.grain += lootG;
          sim.resources.wealth += lootW;
          const capRes = this._awardRoamingBanditCaptives(bandPreHp);
          const capNote = capRes.summary ? `，${capRes.summary}` : '';
          sim.pushEvent(`【守军歼匪】${s.name}守军全歼来犯游匪${casualties}${lootG || lootW ? `，缴回粮 ${lootG}、财 ${lootW}` : ''}${capNote}。`);
          if (capRes.raw > 0) sim.emitToast?.(`守军歼匪俘获 ${capRes.raw} 户隶农！`);
        } else {
          sim.pushEvent(`【守军拒匪】${s.name}守军击退游荡劫匪，护住粮仓${casualties}。`);
        }
      } else {
        band.hp -= Math.ceil(defense / 4);
        const stock = this._banditStock(s);
        const { grain, wealth } = this._getBanditRaidLoot(stock, demand);
        stock.grain -= grain;
        stock.wealth -= wealth;
        band.carryingLoot.grain += grain;
        band.carryingLoot.wealth += wealth;
        band.successfulRaids++;
        sim.recordMigrationMetric?.('banditsGotLootOrRansom', 1);
        if (this._banditPolity(s) === 'player') sim.stability = Math.max(0, sim.stability - 8);
        else sim.recordNpcBattleLoss(s);
        sim.pushEvent(`【游匪破聚】${s.name}守军失利，劫匪掠走 ${wealth} 财、${grain} 粮。`);
      }
      band.banditRaidCooldowns[s.entityUid || s.id] = sim.totalDays + 30;
      this._clearBanditOrder(band);
      if (band.hp <= 0) this._removeActor(band.id);
    }

    _stepBanditTownPurge() {
      const sim = this.sim;
      const bands = this.actors.filter((a) => a.role === 'roaming_bandit' && a.hp > 0 && !this.isActorInCombat(a.id));
      if (!bands.length) return;
      for (const s of sim.settlements) {
        if (s.is_reserved_slot || (s.tier || 1) < 4 || this._banditPolity(s) === 'player' || s.kind === 'bandit') continue;
        if (this.actors.some((a) => a.sourceSettlementId === s.id && a.hp > 0 &&
            (a.role === 'patrol' || a.role === 'town_purge'))) continue;
        const key = s.entityUid || s.id;
        if ((this.banditPurgeUntil[key] || 0) > sim.totalDays) continue;
        const stock = this._banditStock(s);
        if (!stock || stock.grain < 220) continue;
        const zone = sim.bfsGraphDist([s.anchor_id], true, 8);
        const band = bands.find((a) => zone.has(a.provId) && (a.banditTruces[this._banditPolity(s)] || 0) <= sim.totalDays);
        if (!band) continue;
        const path = this.findPathAStar(s.anchor_id, band.provId, false);
        if (!path.length && s.anchor_id !== band.provId) continue;
        const hp = Math.min(24, this._getSiegeGarrisonSpec(s).expectedHp);
        stock.grain -= 35;
        this.banditPurgeUntil[key] = sim.totalDays + 30;
        this.actors.push({
          id: `bandit_purge_${s.id}_${sim.totalDays}`, role: 'town_purge', banditPurge: true, faction: s.owner,
          sourceSettlementId: s.id, name: `${s.name}清剿军`, unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
          provId: s.anchor_id, hp, maxHp: hp, morale: 80, maxMorale: 80, chariot: false,
          pursuitTargetId: band.id, facing: 1, path, stepProgress: 0,
        });
        sim.pushEvent(`【官军清剿】${s.name}出 ${hp} 人追剿游荡劫匪。`);
      }
    }

    spawnHungryBanditRaider(info) {
      if (!info) return null;
      const banditS = this.sim.settlementById.get(info.banditId || 'v_zhongzuo');
      if (!banditS || banditS.is_reserved_slot || banditS.owner === 'player') return null;
      if (this.actors.some((a) => a.role === 'bandit_raider' && (a.hp ?? 0) > 0)) return null;

      const dMap = this.sim.bfsGraphDist([banditS.anchor_id], true, 16);
      let targetVillage = null;
      let bestDist = 999;
      for (const s of this.sim.settlements) {
        if (s.is_reserved_slot || s.id === banditS.id || s.id === this.sim.playerSettlementId || s.kind === 'bandit') continue;
        if (s.hierarchy === 'city' || s.hierarchy === 'town') continue;
        if ((banditS.banditTruces?.[this._banditPolity(s)] || 0) > this.sim.totalDays ||
            (banditS.banditRaidCooldowns?.[s.entityUid || s.id] || 0) > this.sim.totalDays) continue;
        const st = this.sim.ensureSettlementStock(s);
        if ((st?.grain || 0) < 40) continue;
        const d = dMap.get(s.anchor_id);
        if (d !== undefined && d < bestDist) {
          bestDist = d;
          targetVillage = s;
        }
      }
      if (!targetVillage) return null;

      let men = Math.max(6, Math.min(9, info.men || 7));
      if (banditS.banditGarrison != null) {
        const minKeep = Math.min(banditS.banditGarrison, Math.max(5, Math.ceil(banditS.banditGarrison * 0.5)));
        const availRaid = Math.max(0, banditS.banditGarrison - minKeep);
        men = Math.min(availRaid, men);
        if (men < 4) return null;
      }
      if (men < 2) return null;
      const path = this.findPathAStar(banditS.anchor_id, targetVillage.anchor_id, false);
      if (!path.length) return null;
      if (banditS.banditGarrison != null) banditS.banditGarrison -= men;
      const raider = {
        id: `bandit_raider_${Date.now().toString(36)}`,
        name: '山匪劫掠队',
        faction: 'bandits',
        role: 'bandit_raider',
        banditHomeId: banditS.id,
        sourceSettlementId: banditS.id,
        unitKey: 'unit_militia_wood',
        spriteType: 'unit_militia_wood',
        provId: banditS.anchor_id,
        hp: men,
        maxHp: men,
        morale: 64,
        maxMorale: 64,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        facing: 1,
        banditState: 'raiding',
        targetSettlementId: targetVillage.id,
        carryingLoot: null,
        path,
        stepProgress: 0,
      };
      this._updateActorFacing(raider);
      this.actors.push(raider);
      this.sim.pushEvent(`【饥匪下山】${banditS.name}缺粮断炊，纠集 ${men} 名亡命下山窜掠【${targetVillage.name}】！`);
      return raider;
    }

    _pickNomadRaidTarget(camp, isAutumnRaid = false) {
      if (!camp || !camp.anchor_id) return null;
      const nowDay = this.sim.totalDays || 1;
      if (camp.branch === 'quanrong') {
        const distances = this.sim.bfsGraphDist([camp.anchor_id], false, 65);
        return this.sim.settlements
          .filter((s) => this.sim.isQuanrongRaidTarget(s) && !s.is_reserved_slot && s.households >= 5 && (s.tier || 1) <= 2
            && (s.nomadRaidCooldownUntilDay || 0) <= nowDay && distances.has(s.anchor_id))
          .sort((a, b) => distances.get(a.anchor_id) - distances.get(b.anchor_id))[0] || null;
      }
      let dMap = this.sim.bfsGraphDist([camp.anchor_id], false, 18);
      let candidates = (this.sim.settlements || []).filter((s) => (
        !s.is_reserved_slot
        && (s.households ?? 0) >= 5
        && s.kind !== 'bandit'
        && (s.tier || 1) <= 2
        && (s.nomadRaidCooldownUntilDay || 0) <= nowDay
        && !this.actors.some((a) => a.role === 'nomad_raider' && a.nomadState === 'raiding' && a.targetSettlementId === s.id)
        && dMap.has(s.anchor_id)
        && (((camp.tier || 2) >= 3 && (camp.troops || 0) >= 60) || (s.id !== 'cap_jieyi' && s.id !== 'town_quwo'))
      ));
      if (candidates.length === 0) {
        dMap = this.sim.bfsGraphDist([camp.anchor_id], false, 26);
        candidates = (this.sim.settlements || []).filter((s) => (
          !s.is_reserved_slot
          && (s.households ?? 0) >= 5
          && s.kind !== 'bandit'
          && (s.tier || 1) <= 2
          && (s.nomadRaidCooldownUntilDay || 0) <= nowDay
          && !this.actors.some((a) => a.role === 'nomad_raider' && a.nomadState === 'raiding' && a.targetSettlementId === s.id)
          && dMap.has(s.anchor_id)
          && s.id !== 'cap_jieyi' && s.id !== 'town_quwo'
        ));
      }
      let best = null;
      let bestScore = -1e9;
      for (const s of candidates) {
        const dist = dMap.get(s.anchor_id) || 12;
        const st = s.id === this.sim.playerSettlementId
          ? { grain: this.sim.resources.grain || 0, wealth: this.sim.resources.wealth || 0 }
          : (this.sim.ensureSettlementStock(s) || { grain: 40, wealth: 20 });
        const hasGuard = this.actors.some((u) => (
          (u.hp ?? 0) >= 8 && u.provId === s.anchor_id
          && (u.role === 'player_army' || u.role === 'patrol' || u.role === 'town_purge')
        ));
        // 就近优先：优先扑掠眼前最近的弱防村落，不再越过近村直奔远处富村
        let score = 220 / (dist + 1.5)
          + (Math.min(200, st.grain || 0) * 0.18 + Math.min(120, st.wealth || 0) * 0.12 + (isAutumnRaid ? 8 : 0)) / (dist + 4);
        if ((s.households || 0) >= 8) score += 6;
        if ((s.nomadRaidCooldownUntilDay || 0) > nowDay) score -= 60;
        if (hasGuard) score -= 45;
        if (s.tier >= 3) score -= 25;
        if (score > bestScore) {
          bestScore = score;
          best = s;
        }
      }
      return best;
    }

    _getNomadDeployedMen(camp) {
      return this.actors.reduce((total, actor) => total + (
        actor.sourceCampId === camp.id ? (actor.nomadDeployed || 0) : 0), 0);
    }

    _getNomadReserveFloor(camp) {
      if (!camp || camp.cleared) return 0;
      const troops = Math.max(0, Math.round(camp.troops || 0));
      if (troops <= 12) return troops;
      const ratio = (camp.tier || 1) >= 3 ? 0.33 : ((camp.tier || 1) === 2 ? 0.25 : 0.20);
      return Math.min(troops, Math.max(10, Math.floor(troops * ratio)));
    }

    _getNomadAvailableTroops(camp) {
      if (!camp || camp.cleared) return 0;
      const reserve = this._getNomadReserveFloor(camp);
      return Math.max(0, Math.floor(camp.troops || 0) - reserve - this._getNomadDeployedMen(camp));
    }

    spawnNomadRaider(info) {
      if (!info) return null;
      const camp = (this.sim.nomadCamps || []).find((c) => c.id === info.campId);
      if (!camp || camp.cleared || (camp.troops || 0) < 8) return null;
      const activeRaids = this.actors.filter((a) => a.role === 'nomad_raider' && a.sourceCampId === camp.id
        && a.nomadState !== 'guarding' && !a.royalRaid && (a.hp ?? 0) > 0);
      if (!info.royalRaid && activeRaids.length >= (camp.tier >= 3 ? 3 : 1)) return null;
      const targetVillage = info.royalRaid
        ? this.sim.settlementById.get('v_luoyi_west')?.owner === 'state_zhou'
          ? this.sim.settlementById.get('v_luoyi_west')
          : this.sim.settlementById.get('cap_luoyi')
        : this._pickNomadRaidTarget(camp, Boolean(info.isAutumnRaid));
      if (!targetVillage) return null;
      const route = this.findPathAStar(camp.anchor_id, targetVillage.anchor_id, false);
      if (!route || route.length === 0) return null;

      const bonus = camp.branch === 'quanrong' && (camp.royalRaidBuffUntilDay || 0) > this.sim.totalDays ? 8 : 0;
      const stock = this.sim.ensureNomadStock(camp);
      const availTroops = this._getNomadAvailableTroops(camp);
      const sponsoredTroops = info.royalRaid && Number.isFinite(info.sponsorTroops) ? Math.max(0, Math.round(info.sponsorTroops)) : 0;
      const limit = info.royalRaid ? Math.max(availTroops, sponsoredTroops) : availTroops;
      const singleRaidCap = info.royalRaid ? Math.min(90, limit) : Math.min(45, limit);
      const desiredMen = Math.max(18, Math.round(info.men || 22) + bonus);
      let men = Math.min(singleRaidCap, desiredMen);
      let grain = Math.max(1, Math.ceil(men * (0.018 + route.length * 0.001)));
      let desperateShortRaid = false;

      if (info.royalRaid) {
        // 王室之乱袭扰也须走真实补给：优先动用外部赞助粮（如申侯/缯侯助粮），否则从本营扣减
        const sponsorGrain = Number.isFinite(info.sponsorGrain) ? Math.max(0, info.sponsorGrain) : 0;
        const fromCampGrain = Math.max(0, grain - sponsorGrain);
        if (stock.grain < fromCampGrain) {
          const affordable = Math.floor((stock.grain + sponsorGrain) / (0.018 + route.length * 0.001));
          men = Math.min(men, affordable);
          grain = Math.max(1, Math.ceil(men * (0.018 + route.length * 0.001)));
        }
        if (men < 8) return null;
        const spendCamp = Math.min(stock.grain, Math.max(0, grain - sponsorGrain));
        stock.grain = Math.max(0, stock.grain - spendCamp);
      } else if (stock.grain < grain) {
        // 缺粮时仅允许小规模近程冒险抢粮（<=10格、<=24骑、须有起步口粮），绝不允许无粮长途出兵
        if (route.length > 10) return null;
        const shortMen = Math.min(24, men, Math.floor(stock.grain / 0.012));
        const shortGrain = Math.max(1, Math.ceil(shortMen * 0.012));
        if (shortMen < 8 || stock.grain < shortGrain) return null;
        men = shortMen;
        grain = shortGrain;
        desperateShortRaid = true;
        stock.grain = Math.max(0, stock.grain - grain);
      } else {
        if (men < 8) return null;
        stock.grain = Math.max(0, stock.grain - grain);
      }

      const staging = info.royalRaid ? route.slice(-10) : route;
      const start = info.royalRaid && route.length > staging.length ? route.at(-11) : camp.anchor_id;
      const seq = ++this._nomadRaidSeq;
      const isAutumn = Boolean(info.isAutumnRaid);
      const campDeployed = info.royalRaid ? Math.min(availTroops, men) : men;
      const raider = {
        id: `nomad_raider_${Date.now().toString(36)}_${seq}`,
        name: info.royalRaid ? '犬戎寇周劲旅'
          : `${camp.branch === 'quanrong' ? '河西戎骑' : (isAutumn ? '狄人秋风骑' : '戎狄掠骑')}·${camp.name}`,
        faction: 'di_tribes',
        role: 'nomad_raider',
        sourceCampId: camp.id,
        tier: camp.tier || 2,
        unitKey: 'unit_nomad',
        spriteType: 'unit_nomad',
        provId: start,
        hp: men,
        maxHp: men,
        morale: this.sim.keyIndex.unit_nomad['基础士气'],
        maxMorale: this.sim.keyIndex.unit_nomad['基础士气'],
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        facing: 1,
        nomadState: 'raiding',
        isAutumnRaid: isAutumn,
        desperateShortRaid,
        nomadMarchFood: grain,
        targetSettlementId: targetVillage.id,
        targetSettlementUid: targetVillage.entityUid,
        carryingLoot: null,
        royalRaid: Boolean(info.royalRaid),
        nomadDeployed: campDeployed,
        nomadSettled: false,
        path: staging,
        stepProgress: 0,
      };
      this._updateActorFacing(raider);
      this.actors.push(raider);
      if (info.royalRaid) {
        this.sim.revealAroundProvs([start, targetVillage.anchor_id], 2, true);
        return raider;
      }
      const evtTag = desperateShortRaid
        ? '缺粮近掠'
        : (camp.branch === 'quanrong' ? '犬戎寇河西' : (isAutumn ? '狄骑打秋风' : '戎狄南下掠食'));
      const econNote = desperateShortRaid ? '乏食冒险近掠' : (info.economyState === 'desperate' ? '冬春乏食' : (isAutumn ? '趁秋收谷丰' : '牲粮吃紧'));
      this.sim.pushEvent(`【${evtTag}】【${camp.name}】因${econNote}，发 ${men} 骑扑掠【${targetVillage.name}】！`);
      return raider;
    }

    _settleRemovedNomadRaider(raider) {
      if (!raider || raider.nomadSettled) return;
      raider.nomadSettled = true;
      const camp = this.sim.nomadCamps.find((entry) => entry.id === raider.sourceCampId);
      if (camp && !camp.cleared && raider.nomadDeployed) {
        const losses = Math.max(0, raider.nomadDeployed - Math.max(0, Math.round(raider.hp || 0)));
        camp.troops = Math.max(0, camp.troops - losses);
        camp.seasonBattleLosses = (camp.seasonBattleLosses || 0) + losses;
        if (losses >= 20) this.sim.releaseNomadRefugees(camp, Math.ceil(losses / 20), '出征败退');
      }
      raider.nomadDeployed = 0;
      for (const captive of raider.nomadCaptives || []) {
        const home = this.sim.settlementById.get(captive.sourceId);
        let recovered = 0;
        if (home && !home.is_reserved_slot && home.entityUid === captive.sourceUid
            && home.owner === captive.sourceOwner && !home.flooded) {
          recovered = Math.min(captive.households, Math.max(0, this.sim.getSettlementPopCap(home) - home.households));
          if (home.branchPop) home.branchPop.external = (home.branchPop.external || 0) + recovered;
          home.households += recovered;
        }
        const displaced = captive.households - recovered;
        if (displaced > 0) this.spawnNpcCrisisRefugee({
          anchorId: raider.provId, sourceId: captive.sourceId, sourceName: captive.sourceName, households: displaced,
        });
        this.sim.pushEvent(`【被掳民户脱困】${captive.sourceName} ${recovered} 户归乡，${displaced} 户另寻安身处。`);
      }
    }

    _returnNomadRaider(raider, camp) {
      raider.nomadState = 'returning';
      raider.nomadExpeditionId = null;
      raider.targetSettlementId = null;
      raider.targetSettlementUid = null;
      raider.path = camp && !camp.cleared ? this.findPathAStar(raider.provId, camp.anchor_id, false) : [];
      raider.stepProgress = 0;
      raider.returnBlockedSince = null;
      this._updateActorFacing(raider);
    }

    _plunderNomadTarget(raider, target, camp) {
      const sim = this.sim;
      if ((target.nomadRaidCooldownUntilDay || 0) > sim.totalDays) return null;
      const main = target.id === sim.playerSettlementId;
      const player = target.owner === 'player';
      const stock = main ? sim.resources : sim.ensureSettlementStock(target);
      const before = target.households;
      const tier = raider.tier || 2;
      const pressure = raider.hp || 0;
      const fortified = (player && sim.fortifySeasonsLeft > 0) || ((target.evacAlertUntilDay || 0) >= sim.totalDays);
      const grainCap = player ? (fortified ? 22 : 45) : 35 + tier * 15;
      const wealthCap = player ? (fortified ? 8 : 18) : 15 + tier * 10;
      const grain = Math.min(stock.grain || 0, grainCap);
      const wealth = Math.min(stock.wealth || 0, wealthCap);
      stock.grain -= grain;
      stock.wealth -= wealth;
      target.nomadRaidCooldownUntilDay = sim.totalDays + 90;
      raider.carryingLoot = { grain, wealth };
      if (main) {
        sim.stability = Math.max(0, sim.stability - (fortified ? 2 : 4));
      } else if (player) {
        target.vassalLoyalty = Math.max(0, (target.vassalLoyalty ?? 70) - 6);
      } else {
        sim.recordNpcBattleLoss(target);
      }
      const reserve = sim.getSettlementGrainRationPerSeason(target);
      const smallVillage = !main && target.tier <= 2 && target.kind !== 'bandit'
        && !sim.isOriginalMajorCapital(target) && !sim.isOriginalMajorTown(target);
      const heavy = smallVillage && !fortified && pressure >= Math.max(15, 0.9 * before)
        && stock.grain < reserve * 0.8 && grain >= Math.max(4, reserve * 0.25);
      let dead = 0;
      let captured = 0;
      let fled = 0;
      if (!player && smallVillage) dead = Math.min(before, 3, Math.max(1, Math.floor(before / 10)));
      if (heavy) {
        captured = Math.min(before - dead, Math.floor(pressure / 7), Math.max(1, Math.floor(before * 0.32)));
        fled = Math.min(before - dead - captured, Math.max(1, Math.floor(before * 0.28)));
        const drop = 18 + Math.round((captured + fled + dead) / before * 45)
          + Math.round(12 * Math.max(0, 1 - stock.grain / reserve));
        target.stability = Math.max(0, sim.getNpcStability(target) - drop);
        target.lastNpcWarSeason = sim.seasonCount;
      }
      const lost = dead + captured + fled;
      if (lost) sim._deductBranchPopHh(target, lost);
      if (!main && stock.grain <= 18) target.crisisState = 'famine';
      if (captured) {
        raider.nomadCaptives = [{ sourceId: target.id, sourceUid: target.entityUid, sourceName: target.name,
          sourceOwner: target.owner, households: captured }];
      }
      if (fled) sim.pendingNpcRefugeeSpawns.push({
        anchorId: target.anchor_id, households: fled, sourceId: target.id, sourceName: target.name, reason: 'nomad_raid',
      });
      const collapse = smallVillage && (target.households < 5
        || (heavy && target.stability <= 20 && stock.grain < sim.getSettlementGrainRationPerSeason(target) * 0.45));
      const tag = heavy ? '狄骑重掠' : (raider.isAutumnRaid || sim.seasonIndex === 2 ? '狄骑打秋风' : '戎狄掠村');
      sim.pushEvent(`【${tag}】${raider.name}自【${target.name}】掠得 ${grain} 粮、${wealth} 财。${lost ? `伤亡 ${dead} 户，被掳 ${captured} 户，逃散 ${fled} 户。` : ''}`);
      this._recordNomadThreatAt(target, camp);
      this._recordNpcVillageRaidMemory(target, raider, camp);
      const polity = sim.getPolityKeyForSettlement(target);
      if (polity) raider.nomadRaidPolities = [polity];
      this._recordNpcNomadThreat(polity, camp?.id, heavy ? 3 : 1);
      if (camp) camp.raidCount = (camp.raidCount || 0) + 1;
      if (typeof sim.recordFrontierNomadOutcome === 'function') {
        sim.recordFrontierNomadOutcome(sim.getNomadFrontierRegion(camp), {
          kind: 'plunder',
          raidId: raider.id,
          campId: camp?.id || null,
          targetId: target.id,
          grain,
          wealth,
          hh: lost,
        });
      }
      if (collapse) this._checkSettlementCollapse(target, 'nomad_raid', { force: true });
      return { grain, wealth, lost, captured, fled, heavy, collapse };
    }

    _recordNomadThreatAt(target, camp) {
      for (const [faction, id] of [['jieyi', 'cap_jieyi'], ['quwo', 'town_quwo']]) {
        const seat = this.sim.settlementById.get(id);
        if (!seat) continue;
        if (target.owner === faction || target.protectorId === id || target.id === id) {
          this.sim.recordNomadBorderThreat(id, 3, camp?.id);
        } else if (this.sim.bfsGraphDist([seat.anchor_id], false, 16).has(target.anchor_id)) {
          this.sim.recordNomadBorderThreat(id, 2, camp?.id);
        }
      }
    }

    _warnNomadRaid(target, raider) {
      const sim = this.sim;
      if (!target || target.is_reserved_slot || raider.nomadWarningSent || (target.tier || 1) > 2 || target.id === sim.playerSettlementId
          || sim.getPolityKeyForSettlement(target) !== 'player' || !sim.isVisible(raider.provId)
          || raider.provId === target.anchor_id || !raider.path?.length) return;
      const raidEta = this._estimateActorEtaDays(raider);
      const inTime = this.actors.some((unit) => {
        if (unit.faction !== 'player' || unit.role !== 'player_army' || unit.hp <= 0 || unit.deployedInCombatId) return false;
        if (unit.provId === target.anchor_id) return false;
        const path = this.findPathAStar(unit.provId, target.anchor_id, Boolean(unit.chariot), { maxExpand: 600 });
        return path.length > 0 && this._estimateActorEtaDays({ ...unit, path, stepProgress: 0 }) < raidEta;
      });
      if (!inTime) return;
      raider.nomadWarningSent = true;
      sim.emitToast(`【属邑告急】${target.name}发现掠队，约 ${raidEta} 日后抵达，可派军增援。`);
      sim.pushEvent(`【属邑告急】斥报 ${raider.name} 逼近【${target.name}】，预计 ${raidEta} 日抵达。`);
    }

    _finishNomadRaiderDay(raider) {
      const sim = this.sim;
      const camp = sim.nomadCamps.find((entry) => entry.id === raider.sourceCampId);
      if (raider.nomadState === 'returning') {
        if (camp && !camp.cleared && raider.provId === camp.anchor_id) {
          const stock = sim.ensureNomadStock(camp);
          stock.grain += raider.carryingLoot?.grain || 0;
          stock.wealth += raider.carryingLoot?.wealth || 0;
          const arrived = (raider.nomadCaptives || []).reduce((sum, batch) => sum + batch.households, 0);
          if (arrived) sim.receiveNomadHouseholds(camp, arrived);
          raider.nomadCaptives = [];
          const result = arrived ? `，${arrived} 户进入待安置户籍` : '';
          sim.pushEvent(`【狄骑归营】${raider.name} 返回【${camp.name}】${result}。`);
          this._removeActor(raider.id);
        } else if (!camp || camp.cleared) {
          this._removeActor(raider.id);
        } else if (!raider.path?.length || raider.path.at(-1) !== camp.anchor_id) {
          raider.path = this.findPathAStar(raider.provId, camp.anchor_id, false);
          if (raider.path.length) raider.returnBlockedSince = null;
          else {
            raider.returnBlockedSince ??= sim.totalDays;
            if (sim.totalDays - raider.returnBlockedSince >= 18) {
              sim.pushEvent(`【掠队断路】${raider.name}久无归路，队伍散去。`);
              this._removeActor(raider.id);
            }
          }
        }
        return;
      }
      let target = sim.settlementById.get(raider.targetSettlementId);
      if (raider.nomadState === 'expedition') {
        this._warnNomadRaid(target, raider);
        const expedition = sim.nomadExpeditions.find((entry) => entry.id === raider.nomadExpeditionId);
        if (!expedition) {
          this._returnNomadRaider(raider, camp);
          return;
        }
        const atMuster = expedition.phase === 'assembly' && raider.provId === expedition.rallyId;
        if (!atMuster) raider.nomadMarchFood = Math.max(0, (raider.nomadMarchFood || 0) - raider.hp * 0.001);
        return;
      }
      if (raider.nomadState !== 'raiding') return;
      if (this._checkOutpostInterception(raider)) {
        if ((raider.hp ?? 0) <= 0 || raider.nomadState !== 'raiding') return;
      }
      // 沿途见弱村即掠：行军途中视野内（2 格）遇到无强军驻守、不在冷却中的 T1-T2 村落，直接顺手改道劫掠
      if (!raider.royalRaid && !raider.desperateShortRaid && target && raider.provId !== target.anchor_id) {
        const nowDay = sim.totalDays || 1;
        const nearMap = sim.bfsGraphDist([raider.provId], false, 2);
        const curRemain = Array.isArray(raider.path) ? raider.path.length : 99;
        let opportunistic = null;
        let oppDist = 99;
        for (const cand of sim.settlements || []) {
          if (!cand || cand.is_reserved_slot || cand.id === target.id || cand.kind === 'bandit') continue;
          if ((cand.tier || 1) > 2 || (cand.households ?? 0) < 5) continue;
          if ((cand.nomadRaidCooldownUntilDay || 0) > nowDay) continue;
          const d = nearMap.get(cand.anchor_id);
          if (d === undefined || d >= curRemain || d >= oppDist) continue;
          const guarded = this.actors.some((u) => (
            (u.hp ?? 0) >= 10 && u.provId === cand.anchor_id
            && (u.role === 'player_army' || u.role === 'patrol' || u.role === 'town_purge')
          ));
          if (guarded) continue;
          opportunistic = cand;
          oppDist = d;
        }
        if (opportunistic) {
          const oppPath = this.findPathAStar(raider.provId, opportunistic.anchor_id, false);
          if (oppPath && (oppPath.length > 0 || raider.provId === opportunistic.anchor_id)) {
            raider.targetSettlementId = opportunistic.id;
            raider.targetSettlementUid = opportunistic.entityUid;
            target = opportunistic;
            raider.path = oppPath;
            this._updateActorFacing(raider);
            sim.pushEvent(`【顺手掠村】${raider.name}沿途撞见弱防村落【${opportunistic.name}】，径直改道扑掠！`);
          }
        }
      }
      if (!target || target.is_reserved_slot || target.households <= 0
        || (raider.targetSettlementUid != null && target.entityUid !== raider.targetSettlementUid)) {
        this._returnNomadRaider(raider, camp);
        return;
      }
      this._warnNomadRaid(target, raider);
      this._respondNpcVillageRaidThreat(raider, target);
      if (raider.provId === target.anchor_id) {
        if (raider.royalRaid) {
          sim._onRoyalRaidEnded?.(raider.id, false);
          return;
        }
        if (this._interceptProtectedRaid(raider, target)) {
          if (raider.hp <= 0) this._removeActor(raider.id);
          else this._returnNomadRaider(raider, camp);
          return;
        }
        const defender = this.actors.find((unit) => unit !== raider && unit.hp > 0
          && unit.provId === target.anchor_id && ['player_army', 'patrol', 'town_purge', 'historical_army'].includes(unit.role)
          && (unit.faction === target.owner || unit.faction === sim.getPolityKeyForSettlement(target)));
        if (!defender && (target.tier || 1) <= 2) this._plunderNomadTarget(raider, target, camp);
        if (!defender || defender.faction !== 'player' || raider.hp < defender.hp || this.isActorInCombat(defender.id)) {
          this._returnNomadRaider(raider, camp);
        } else {
          this._startCombat(defender, raider, { _fromStep: true });
        }
      } else if (!raider.path?.length) {
        raider.path = this.findPathAStar(raider.provId, target.anchor_id, false);
        if (!raider.path.length) this._returnNomadRaider(raider, camp);
      }
    }

    _nomadFieldThreat(unit) {
      return unit && unit.hp >= (unit.role === 'town_purge' ? 25 : 35) && unit.faction !== 'di_tribes'
        && ['player_army', 'patrol', 'town_purge', 'historical_army', 'hostile'].includes(unit.role);
    }

    isNomadUnitUnbribable(actor) {
      if (!actor) return false;
      if (actor.courtExpedition || actor.unbribable) return true;
      if (actor.nomadExpeditionId) {
        const ex = (this.sim.nomadExpeditions || []).find((e) => e.id === actor.nomadExpeditionId);
        if (ex && (ex.courtCall || ex.unbribable)) return true;
      }
      return false;
    }

    _pickCourtGrandRaidTarget(camp) {
      const sim = this.sim;
      if (!camp || camp.cleared) return null;
      const dMap = sim.bfsGraphDist([camp.anchor_id], false, 96);
      const bigTowns = (sim.settlements || []).filter((s) => (
        s && !s.is_reserved_slot && !s.is_ruin && s.kind !== 'bandit'
        && s.owner !== 'di_tribes' && (s.households || 0) > 1000
        && !sim.getRoyalCapitalAttackBlock(s)
        && dMap.has(s.anchor_id)
      ));
      if (!bigTowns.length) return null;
      bigTowns.sort((a, b) => (dMap.get(a.anchor_id) - dMap.get(b.anchor_id)) || ((b.households || 0) - (a.households || 0)));
      for (const town of bigTowns) {
        const route = this.findPathAStar(camp.anchor_id, town.anchor_id, false, { maxExpand: 2800 });
        if (!route || (!route.length && camp.anchor_id !== town.anchor_id)) continue;
        const ring = sim.bfsGraphDist([town.anchor_id], false, 6);
        const peripherals = (sim.settlements || []).filter((v) => (
          v && !v.is_reserved_slot && v.id !== town.id && v.kind !== 'bandit'
          && v.owner !== 'di_tribes' && (v.tier || 1) <= 2 && (v.households || 0) >= 5
          && ring.has(v.anchor_id)
        )).sort((a, b) => (dMap.get(a.anchor_id) ?? 999) - (dMap.get(b.anchor_id) ?? 999));
        const firstTarget = peripherals[0] || town;
        return {
          kind: 'settlement',
          id: firstTarget.id,
          uid: firstTarget.entityUid,
          name: firstTarget.name,
          provId: firstTarget.anchor_id,
          isGrandRaid: true,
          grandTargetTownId: town.id,
          grandTargetTownUid: town.entityUid,
          grandTargetTownName: town.name,
          peripheralQueue: peripherals.slice(1, 5).map((v) => ({ id: v.id, uid: v.entityUid, name: v.name, provId: v.anchor_id })),
        };
      }
      return null;
    }

    _pickNomadExpeditionTarget(camp, courtCall) {
      if (courtCall && !this.sim.nomadCourt?.grandRaidLaunched) {
        const grandGoal = this._pickCourtGrandRaidTarget(camp);
        if (grandGoal) return grandGoal;
      }
      const north = this.sim.getNomadRegion(camp) === 'north';
      const range = courtCall ? 72 : (north ? 62 : 30);
      const assaultSeason = !courtCall || this.sim.year % 2 === 0;
      const nearby = this.sim.bfsGraphDist([camp.anchor_id], false, range);
      const scouting = this.actors.filter((unit) => unit.sourceCampId === camp.id && unit.nomadState === 'raiding');
      const scoutedTiles = new Set(scouting.flatMap((unit) => [...this.sim.bfsGraphDist([unit.provId], false, 2).keys()]));
      const threat = this.actors.filter((unit) => this._nomadFieldThreat(unit) && nearby.has(unit.provId)
        && (nearby.get(unit.provId) <= (courtCall ? 8 : 14) || (!courtCall && scoutedTiles.has(unit.provId)))
        && !this.isActorInCombat(unit.id))
        .sort((a, b) => nearby.get(a.provId) - nearby.get(b.provId))[0];
      if (threat) return { kind: 'field', id: threat.id, name: threat.name, provId: threat.provId };
      const target = this.sim.settlements.filter((s) => !s.is_reserved_slot && s.households > 0 && s.kind !== 'bandit'
        && (s.tier >= 3 || courtCall) && s.owner !== 'di_tribes' && nearby.has(s.anchor_id)
        && !this.sim.getRoyalCapitalAttackBlock(s) && (s.nomadRaidCooldownUntilDay || 0) <= this.sim.totalDays
        && (camp.branch !== 'quanrong' || this.sim.isQuanrongRaidTarget(s))
        && !this.sim.nomadExpeditions.some((expedition) => expedition.goal.kind === 'settlement' && expedition.goal.id === s.id))
        .sort((a, b) => {
          const score = (s) => (s.tier >= 3 ? (assaultSeason ? range : 12) : 0) - nearby.get(s.anchor_id)
            + Math.min(500, this.sim.ensureSettlementStock(s).grain) / 160
            - (s.id === camp.lastExpeditionTargetId ? 12 : 0);
          return score(b) - score(a);
        }).slice(0, 6).find((site) =>
          this.findPathAStar(camp.anchor_id, site.anchor_id, false, { maxExpand: 2600 }).length > 0);
      return target ? { kind: 'settlement', id: target.id, uid: target.entityUid, name: target.name, provId: target.anchor_id } : null;
    }

    _nomadExpeditionTarget(expedition) {
      const { goal } = expedition;
      if (goal.kind === 'field') {
        const unit = this.actors.find((actor) => actor.id === goal.id);
        return this._nomadFieldThreat(unit) ? { provId: unit.provId, unit, men: Math.ceil(unit.hp * 1.15) } : null;
      }
      const site = this.sim.settlementById.get(goal.id);
      if (!site || site.is_reserved_slot || site.entityUid !== goal.uid || site.households <= 0) return null;
      return { provId: site.anchor_id, site, men: Math.max(16, Math.ceil(this._getSiegeGarrisonSpec(site).expectedHp * 1.35)) };
    }

    _nomadMarchFood(men, steps) {
      return Math.max(1, Math.ceil(men * (0.045 + steps * 0.006)));
    }

    _orderNomadExpeditionUnit(camp, expedition, men, originPath, marchSteps) {
      const stock = this.sim.ensureNomadStock(camp);
      const steps = originPath.length + marchSteps;
      let count = Math.min(men, this._getNomadAvailableTroops(camp));
      count = Math.min(count, Math.floor(stock.grain / (0.045 + steps * 0.006)));
      if (count < 8) return null;
      const food = this._nomadMarchFood(count, steps);
      if (food > stock.grain) return null;
      stock.grain -= food;
      const morale = this.sim.keyIndex.unit_nomad['基础士气'];
      const unit = {
        id: `${expedition.id}_${camp.id}_${++this._nomadRaidSeq}`, name: `${camp.name}骑队`,
        faction: 'di_tribes', role: 'nomad_raider', sourceCampId: camp.id, tier: camp.tier,
        unitKey: 'unit_nomad', spriteType: 'unit_nomad', provId: camp.anchor_id,
        hp: count, maxHp: count, morale, maxMorale: morale, chariot: false,
        nomadState: 'expedition', nomadExpeditionId: expedition.id, nomadDeployed: count,
        nomadMarchFood: food, nomadSettled: false,
        courtExpedition: Boolean(expedition.courtCall),
        unbribable: Boolean(expedition.courtCall || expedition.unbribable),
        targetSettlementId: expedition.goal.kind === 'settlement' ? expedition.goal.id : null,
        path: originPath, stepProgress: 0, facing: 1,
      };
      this._updateActorFacing(unit);
      this.actors.push(unit);
      return unit;
    }

    _startNomadExpedition(camp, goal, courtCall = false) {
      const sim = this.sim;
      if (!goal || !sim.warLedger || sim.floodActive) return null;
      if (courtCall && (sim.nomadCourt.holderId !== camp.id || sim.nomadCourt.challengeUntilDay
          || sim.nomadCourt.lastCallYear === sim.year)) return null;
      const route = this.findPathAStar(camp.anchor_id, goal.provId, false, { maxExpand: 2600 });
      if (!route.length && camp.anchor_id !== goal.provId) return null;
      const rallyId = courtCall || route.length < 4 ? camp.anchor_id : route[Math.floor(route.length / 2) - 1];
      const expedition = {
        id: `nomad_expedition_${++sim.nomadExpeditionSequence}`,
        campId: camp.id, courtCall,
        unbribable: Boolean(courtCall),
        isGrandRaid: Boolean(courtCall && goal.isGrandRaid),
        grandTargetTownId: goal.grandTargetTownId || null,
        grandTargetTownUid: goal.grandTargetTownUid || null,
        grandTargetTownName: goal.grandTargetTownName || null,
        peripheralQueue: Array.isArray(goal.peripheralQueue) ? goal.peripheralQueue.map((p) => ({ ...p })) : [],
        goal, rallyId, phase: 'assembly',
        assemblyUntil: sim.totalDays + (courtCall ? 100 : 36), marchUntil: null, warId: null,
      };
      const contingents = courtCall ? sim.getNomadCourtStanding(camp).loyal : [camp];
      const marchSteps = courtCall ? route.length : Math.ceil(route.length / 2);
      const target = this._nomadExpeditionTarget(expedition);
      if (!target) return null;
      for (const member of contingents) {
        const path = member.anchor_id === rallyId ? [] : this.findPathAStar(member.anchor_id, rallyId, false);
        if (member.anchor_id !== rallyId && !path.length) continue;
        const quote = this._getNomadAvailableTroops(member);
        const men = courtCall
          ? Math.max(24, Math.ceil(quote * 0.85))
          : Math.min(member.strongTribe ? 360 : 240, Math.max(48, Math.ceil(target.men * 1.4)));
        if (member === camp && !courtCall) {
          for (const unit of this.actors.filter((actor) => actor.sourceCampId === camp.id && actor.nomadState === 'raiding'
             && actor.nomadDeployed > 0 && !this.isActorInCombat(actor.id))) {
            const toRally = unit.provId === rallyId ? [] : this.findPathAStar(unit.provId, rallyId, false);
            if (!toRally.length && unit.provId !== rallyId) continue;
            const provision = this._nomadMarchFood(unit.hp, toRally.length + marchSteps);
            const stock = sim.ensureNomadStock(camp);
            if (stock.grain < provision) continue;
            stock.grain -= provision;
            Object.assign(unit, { nomadState: 'expedition', nomadExpeditionId: expedition.id, nomadMarchFood: provision,
              targetSettlementId: goal.kind === 'settlement' ? goal.id : null, path: toRally, stepProgress: 0 });
          }
        }
        const groups = courtCall ? (men > 220 ? 2 : 1) : 2;
        for (let i = 0; i < groups; i++) {
          this._orderNomadExpeditionUnit(member, expedition, Math.ceil(men / groups), path.slice(), marchSteps);
        }
      }
      const assembledUnits = this.actors.filter((unit) => unit.nomadExpeditionId === expedition.id);
      if (!assembledUnits.length) return null;
      const totalMustered = assembledUnits.reduce((sum, u) => sum + (u.hp || 0), 0);
      sim.nomadExpeditions.push(expedition);
      if (courtCall) {
        sim.nomadCourt.lastCallYear = sim.year;
        if (expedition.isGrandRaid) sim.nomadCourt.grandRaidLaunched = true;
      }
      camp.lastMusterDay = sim.totalDays;
      camp.lastExpeditionTargetId = goal.id;
      if (expedition.isGrandRaid) {
        sim.pushEvent(`【王庭大南掠预警】北地王庭【${camp.name}】传檄诸部集结 ${totalMustered} 骑，直指【${expedition.grandTargetTownName || goal.name}】外围诸村（军令已下，不可赎买）！`);
      } else {
        sim.pushEvent(`【${courtCall ? '王庭征召' : '大部落集结'}】${camp.name}召骑会师（共 ${totalMustered} 骑），目标【${goal.name}】，${expedition.assemblyUntil - sim.totalDays} 日内集结。`);
      }
      return expedition;
    }

    _canNomadExpeditionFight(units, target, steps) {
      const men = units.reduce((sum, unit) => sum + unit.hp, 0);
      const grain = units.reduce((sum, unit) => sum + (unit.nomadMarchFood || 0), 0);
      return men >= target.men && grain + 0.01 >= this._nomadMarchFood(men, steps);
    }

    _endNomadExpedition(expedition, units, reason, { victory = false, raidFallback = false } = {}) {
      const sim = this.sim;
      const leader = sim.nomadCamps.find((camp) => camp.id === expedition.campId);
      if (expedition.npcThreatPolity && expedition.phase !== 'assembly') {
        if (victory || expedition.courtCall) this._recordNpcNomadThreat(expedition.npcThreatPolity, expedition.campId, 2);
        for (const polity of expedition.reliefPolities || []) this._recordNpcNomadThreat(polity, expedition.campId, 5);
      }
      if (expedition.warId) sim.warLedger?.closeNomadExpedition(expedition.warId, reason, victory);
      sim.nomadExpeditions = sim.nomadExpeditions.filter((entry) => entry !== expedition);
      if (leader && !victory && expedition.phase !== 'assembly' && leader.households >= 7
          && units.reduce((sum, a) => sum + a.hp, 0) === 0) {
        sim.releaseNomadRefugees(leader, Math.min(8, Math.ceil(leader.households / 75)), '远征溃败');
      }
      const site = sim.settlementById.get(expedition.goal.id);
      if (victory && expedition.isGrandRaid && units.length > 0) {
        // 王庭大南掠：先逐个劫掠外围村落，再依据余兵、余粮与守备决定是否逼近千户大镇
        const nextQueue = Array.isArray(expedition.peripheralQueue) ? expedition.peripheralQueue : [];
        let nextGoal = null;
        while (nextQueue.length > 0 && !nextGoal) {
          const cand = nextQueue.shift();
          const cs = sim.settlementById.get(cand.id);
          if (cs && !cs.is_reserved_slot && cs.entityUid === cand.uid && (cs.households || 0) >= 5 && (cs.nomadRaidCooldownUntilDay || 0) <= sim.totalDays) {
            nextGoal = { kind: 'settlement', id: cs.id, uid: cs.entityUid, name: cs.name, provId: cs.anchor_id };
          }
        }
        if (!nextGoal && expedition.grandTargetTownId && expedition.goal.id !== expedition.grandTargetTownId) {
          const grandTown = sim.settlementById.get(expedition.grandTargetTownId);
          if (grandTown && !grandTown.is_reserved_slot && grandTown.entityUid === expedition.grandTargetTownUid && (grandTown.households || 0) > 0) {
            const townTarget = { provId: grandTown.anchor_id, site: grandTown, men: Math.max(16, Math.ceil(this._getSiegeGarrisonSpec(grandTown).expectedHp * 1.15)) };
            const stepDist = this.findPathAStar(units[0].provId, grandTown.anchor_id, false, { maxExpand: 1200 }).length;
            if (stepDist > 0 && this._canNomadExpeditionFight(units, townTarget, stepDist)) {
              nextGoal = { kind: 'settlement', id: grandTown.id, uid: grandTown.entityUid, name: grandTown.name, provId: grandTown.anchor_id };
            }
          }
        }
        if (nextGoal) {
          const nextRoute = this.findPathAStar(units[0].provId, nextGoal.provId, false, { maxExpand: 1600 });
          if (nextRoute.length > 0) {
            expedition.goal = nextGoal;
            expedition.phase = 'march';
            expedition.marchUntil = sim.totalDays + Math.max(25, nextRoute.length * 4);
            for (const u of units) {
              u.nomadState = 'expedition';
              u.nomadExpeditionId = expedition.id;
              u.targetSettlementId = nextGoal.id;
              u.path = u.provId === nextGoal.provId ? [] : this.findPathAStar(u.provId, nextGoal.provId, false, { maxExpand: 1600 });
              u.stepProgress = 0;
              this._updateActorFacing(u);
            }
            sim.nomadExpeditions.push(expedition);
            sim.pushEvent(`【王庭南掠推进】${leader?.name || '王庭联军'}掠毕【${site?.name || ''}】，转锋直指【${nextGoal.name}】！`);
            return;
          }
        }
      }
      const regionalRaid = victory && expedition.courtCall && site && (site.tier || 1) <= 2;
      let detached = 0;
      for (const unit of units) {
        const camp = sim.nomadCamps.find((entry) => entry.id === unit.sourceCampId);
        if (expedition.npcThreatPolity) {
          unit.nomadRaidPolities = [...new Set([expedition.npcThreatPolity, ...(expedition.reliefPolities || [])])];
          if (unit.sourceCampId !== expedition.campId) {
            for (const polity of unit.nomadRaidPolities) this._recordNpcNomadThreat(polity, unit.sourceCampId, 2);
          }
        }
        if (regionalRaid && detached < 2 && camp && !unit.carryingLoot && !unit.nomadCaptives?.length) {
          const nearby = sim.bfsGraphDist([unit.provId], false, 5);
          const next = sim.settlements.filter((s) => s.id !== site.id && !s.is_reserved_slot && s.households >= 5
            && s.tier <= 2 && s.kind !== 'bandit' && nearby.has(s.anchor_id)
            && (s.nomadRaidCooldownUntilDay || 0) <= sim.totalDays
            && !this.actors.some((a) => a.nomadState === 'raiding' && a.targetSettlementId === s.id))
            .sort((a, b) => nearby.get(a.anchor_id) - nearby.get(b.anchor_id))[0];
          const path = next && this.findPathAStar(unit.provId, next.anchor_id, false);
          if (path?.length && unit.nomadMarchFood >= this._nomadMarchFood(unit.hp, path.length)) {
            Object.assign(unit, { nomadState: 'raiding', nomadExpeditionId: null, path, targetSettlementId: next.id,
              targetSettlementUid: next.entityUid, stepProgress: 0, nomadWarningSent: false });
            detached++;
            continue;
          }
        }
        if (raidFallback && camp && !expedition.courtCall && !unit.nomadCaptives?.length && unit.nomadMarchFood >= 1) {
          const next = this._pickNomadRaidTarget(camp, sim.seasonIndex === 2);
          const path = next && next.id !== expedition.goal.id ? this.findPathAStar(unit.provId, next.anchor_id, false) : null;
          if (path?.length && unit.nomadMarchFood >= this._nomadMarchFood(unit.hp, path.length)) {
            Object.assign(unit, { nomadState: 'raiding', nomadExpeditionId: null, path, targetSettlementId: next.id,
              targetSettlementUid: next.entityUid, stepProgress: 0, nomadWarningSent: false });
            continue;
          }
        }
        this._returnNomadRaider(unit, camp);
      }
      sim.pushEvent(`【部落远征结算】${leader?.name || '掠骑'}向【${expedition.goal.name}】出兵，${reason}`);
      if (detached) sim.pushEvent(`【王庭分骑打秋风】${detached} 支骑队在原战场附近继续掠边，其余返营。`);
    }

    _tryNomadExpeditions() {
      const sim = this.sim;
      if (!sim.warLedger || sim.floodActive || sim.totalDays < 180 || sim.totalDays % 15 !== 0) return;
      const court = sim.nomadCourt;
      for (const camp of sim.nomadCamps) {
        if (camp.cleared || camp.tier < 3 || camp.initialHostile === false
            || camp.suppressedUntilDay > sim.totalDays || this._getNomadAvailableTroops(camp) < 25
            || sim.nomadExpeditions.some((ex) => ex.campId === camp.id
                || this.actors.some((a) => a.nomadExpeditionId === ex.id && a.sourceCampId === camp.id))) continue;
        const courtCall = court.holderId === camp.id && !court.challengeUntilDay && court.lastCallYear !== sim.year
          && sim.seasonIndex === 2;
        if (!courtCall && (sim.totalDays - (camp.lastMusterDay ?? -180)) < 180) continue;
        if (!courtCall && sim.seasonIndex !== 2 && sim.random() >= 0.24) continue;
        const goal = this._pickNomadExpeditionTarget(camp, courtCall);
        if (goal && (courtCall || goal.kind === 'field' || sim.seasonIndex === 2)) this._startNomadExpedition(camp, goal, courtCall);
      }
    }

    _isPlayerRelevantNomadTarget(site) {
      if (!site || site.is_reserved_slot) return false;
      return Boolean(
        site.id === this.sim.playerSettlementId
        || site.owner === 'player'
        || site.owner === 'player_bandit'
        || site.isVassal
        || site.isKinBranch
        || this.sim.isPlayerNominal?.(site)
      );
    }

    _hasReconCoverageForTile(tileId, path = []) {
      const sim = this.sim;
      const checkTiles = [tileId, ...(Array.isArray(path) ? path.slice(0, 2) : [])].filter((t) => t != null);
      if (checkTiles.some((tid) => sim.isVisible?.(tid))) return true;
      const watchers = [];
      for (const a of this.actors) {
        if (!a || (a.hp ?? 0) <= 0 || a.faction !== 'player') continue;
        if (['player_scout', 'hunter_scout', 'player_army', 'patrol'].includes(a.role)) watchers.push(a.provId);
      }
      for (const op of sim.frontierOutposts || []) {
        if (op && op.owner === 'player' && op.anchor_id != null) watchers.push(op.anchor_id);
      }
      if (!watchers.length) return false;
      const ring = sim.bfsGraphDist(watchers, false, 4);
      return checkTiles.some((tid) => ring.has(tid));
    }

    _stepOrganizedNomadWarnings() {
      const sim = this.sim;
      if (sim.phase !== 'playing') return;
      sim.activeNomadWarnings ||= {};
      const nowDay = sim.totalDays || 1;
      const seenKeys = new Set();

      const processThreat = (key, leaderName, leadUnit, totalMen, target, isCourtCoalition = false) => {
        if (!leadUnit || !target || !this._isPlayerRelevantNomadTarget(target)) return;
        seenKeys.add(key);
        if (!this._hasReconCoverageForTile(leadUnit.provId, leadUnit.path)) return;
        const etaDays = Math.max(1, Math.round(this._estimateActorEtaDays(leadUnit)));
        const dir = sim.getCompassDirection?.(target.anchor_id, leadUnit.provId);
        const dirLabel = dir?.label || dir?.key || '边陲';
        const prev = sim.activeNomadWarnings[key];
        const estMen = Math.max(1, Math.round(totalMen));
        const unbribableNote = isCourtCoalition ? '（王庭联合军 · 不可赎买）' : '';

        if (!prev) {
          sim.activeNomadWarnings[key] = {
            id: key,
            leaderName,
            targetId: target.id,
            targetUid: target.entityUid || null,
            targetName: target.name,
            direction: dirLabel,
            estimatedMen: estMen,
            etaDays,
            detectedDay: nowDay,
            lastUpdatedDay: nowDay,
            isCourtCoalition: Boolean(isCourtCoalition),
            unbribable: Boolean(isCourtCoalition),
            lateDiscovery: etaDays < 5,
          };
          const urgency = etaDays < 5 ? '【紧急预警】' : '【成编骑军预警】';
          sim.pushEvent(`${urgency}侦知【${leaderName}】（约 ${estMen} 骑）自${dirLabel}逼近【${target.name}】，预计 ${etaDays} 日抵达${unbribableNote}！`);
          return;
        }
        const targetChanged = prev.targetId !== target.id || (prev.targetUid && target.entityUid && prev.targetUid !== target.entityUid);
        const menSurged = estMen >= prev.estimatedMen + Math.max(30, Math.ceil(prev.estimatedMen * 0.25));
        if (targetChanged) {
          prev.targetId = target.id;
          prev.targetUid = target.entityUid || null;
          prev.targetName = target.name;
          prev.direction = dirLabel;
          prev.estimatedMen = estMen;
          prev.etaDays = etaDays;
          prev.lastUpdatedDay = nowDay;
          sim.pushEvent(`【骑军改道预警】【${leaderName}】（约 ${estMen} 骑）已改道自${dirLabel}扑向【${target.name}】，预计 ${etaDays} 日抵达${unbribableNote}！`);
        } else if (menSurged) {
          prev.estimatedMen = estMen;
          prev.etaDays = etaDays;
          prev.lastUpdatedDay = nowDay;
          sim.pushEvent(`【敌骑增兵预警】扑向【${target.name}】的【${leaderName}】已增至约 ${estMen} 骑，预计 ${etaDays} 日抵达${unbribableNote}！`);
        } else {
          prev.etaDays = etaDays;
          prev.direction = dirLabel;
        }
      };

      // 1. 成编远征/王庭联合军
      for (const exp of sim.nomadExpeditions || []) {
        if (!exp || exp.phase !== 'march') continue;
        const target = exp.goal?.kind === 'settlement' ? sim.settlementById.get(exp.goal.id) : null;
        if (!target) continue;
        const units = this.actors.filter((a) => a && a.nomadExpeditionId === exp.id && (a.hp ?? 0) > 0);
        if (!units.length) continue;
        const totalMen = units.reduce((s, u) => s + Math.max(0, Math.round(u.hp || 0)), 0);
        const leader = sim.nomadCamps.find((c) => c.id === exp.campId);
        processThreat(`exp_${exp.id}`, leader?.name || '成编狄骑', units[0], totalMen, target, Boolean(exp.courtCall));
      }

      // 2. 较大规模成编掠骑（>=25 骑）
      for (const a of this.actors) {
        if (!a || a.role !== 'nomad_raider' || a.nomadState !== 'raiding' || a.nomadExpeditionId || (a.hp ?? 0) < 25) continue;
        const target = a.targetSettlementId ? sim.settlementById.get(a.targetSettlementId) : null;
        if (!target) continue;
        processThreat(`raid_${a.id}`, a.name || '成编游骑', a, a.hp, target, Boolean(a.royalRaid));
      }

      // 清理已结束的预警
      for (const key of Object.keys(sim.activeNomadWarnings)) {
        if (!seenKeys.has(key)) delete sim.activeNomadWarnings[key];
      }
    }

    _stepNomadExpeditions() {
      const sim = this.sim;
      if (sim.nomadCourt.holderId) {
        sim.stepNomadCourt();
      }
      for (const expedition of sim.nomadExpeditions.slice()) {
        const leader = sim.nomadCamps.find((camp) => camp.id === expedition.campId && !camp.cleared);
        let units = this.actors.filter((a) => a.nomadExpeditionId === expedition.id && a.hp > 0);
        const combat = expedition.warId && this.combats.find((c) => c.historicalWarId === expedition.warId);
        const court = sim.nomadCourt;
        const contested = expedition.courtCall && (court.holderId !== expedition.campId || court.challengeUntilDay);
        if (contested && expedition.phase === 'assembly') {
          this._endNomadExpedition(expedition, units, '王庭争位，取消会师。');
          continue;
        }
        if (combat) {
          this._stepNpcNomadDefense(expedition, this._nomadExpeditionTarget(expedition), units, combat);
          continue;
        }
        if (expedition.courtCall) {
          const loyal = sim.getNomadCourtStanding(leader).loyal;
          for (const unit of units) {
            const camp = sim.nomadCamps.find((entry) => entry.id === unit.sourceCampId && !entry.cleared);
            if (camp && loyal.includes(camp)) continue;
            this._returnNomadRaider(unit, camp);
          }
          units = units.filter((unit) => unit.nomadExpeditionId === expedition.id);
        }
        const target = this._nomadExpeditionTarget(expedition);
        if (!leader || !units.length || !target) {
          this._endNomadExpedition(expedition, units, '目标离去、营寨易手或军势已散。');
          continue;
        }
        if (expedition.phase === 'assembly') {
          const arrived = units.filter((unit) => unit.provId === expedition.rallyId && !this.isActorInCombat(unit.id));
          if (sim.totalDays < expedition.assemblyUntil && arrived.length < units.length) continue;
          const march = this.findPathAStar(expedition.rallyId, target.provId, false, { maxExpand: 2600 });
          const marchSteps = march.length;
          if ((!marchSteps && expedition.rallyId !== target.provId) || !this._canNomadExpeditionFight(arrived, target, marchSteps)) {
            this._endNomadExpedition(expedition, units, '到场兵粮不足或道路不通，未能发兵。', { raidFallback: true });
            continue;
          }
          for (const unit of units) {
            if (!arrived.includes(unit)) {
              const camp = sim.nomadCamps.find((entry) => entry.id === unit.sourceCampId);
              this._returnNomadRaider(unit, camp);
            }
          }
          expedition.phase = 'march';
          const eta = Math.max(...arrived.map((unit) => this._estimateActorEtaDays({ ...unit, path: march, stepProgress: 0 })));
          expedition.marchUntil = sim.totalDays + Math.min(185, Math.max(45, eta + 25));
          const war = sim.warLedger?.openNomadExpedition(expedition, leader, target);
          expedition.warId = war?.id || null;
          sim.pushEvent(`【联骑出征】${leader.name}会合 ${arrived.reduce((sum, unit) => sum + unit.hp, 0)} 骑，向【${expedition.goal.name}】进发。`);
          units = arrived;
        }
        if (sim.totalDays >= expedition.marchUntil || !this._canNomadExpeditionFight(units, target, 0)) {
          this._endNomadExpedition(expedition, units, '余军不足以继续攻坚，撤军。', { raidFallback: true });
          continue;
        }
        for (const unit of units) {
          if (unit.provId !== target.provId && unit.path.at(-1) !== target.provId && !this.isActorInCombat(unit.id)) {
            unit.path = this.findPathAStar(unit.provId, target.provId, false, { maxExpand: 2600 });
          }
        }
        this._stepNpcNomadDefense(expedition, target, units);
        const ready = units.filter((unit) => unit.provId === target.provId && !this.isActorInCombat(unit.id));
        if (!this._canNomadExpeditionFight(ready, target, 0) || this.getCombatAtProv(target.provId)) continue;
        const spearhead = ready[0];
        const started = target.site
          ? this._beginVillageSiege(spearhead, target.site, null, { warId: expedition.warId,
            defender: target.site.owner, allowPlayerTarget: true, vassalDispute: target.site.owner === 'player' })
          : this._startCombat(spearhead, target.unit, { historicalWarId: expedition.warId, _fromStep: true });
        if (!started) continue;
        const battle = this.getCombatAtProv(target.provId);
        for (const unit of ready.slice(1)) this._joinExistingCombat(battle, unit, true, expedition.warId);
        this._stepNpcNomadDefense(expedition, target, units, battle);
      }
    }

    assaultQuanrongCamp(campIdx) {
      const camp = this.sim.nomadCamps[campIdx];
      if (camp?.branch !== 'quanrong' || camp.troops <= 0 || !this.sim.isExplored(camp.anchor_id)) {
        return { ok: false, msg: '须先探明仍有守军的犬戎营寨。' };
      }
      const id = `guard_${camp.id}`;
      let guard = this.actors.find((actor) => actor.id === id);
      const created = !guard;
      if (created) {
        const morale = this.sim.keyIndex.unit_nomad['基础士气'];
        guard = {
          id, name: `${camp.name}守骑`, faction: 'di_tribes', role: 'nomad_raider',
          sourceCampId: camp.id, nomadState: 'guarding', tier: camp.tier,
          provId: camp.anchor_id, hp: camp.troops, maxHp: camp.troops,
          unitKey: 'unit_nomad', spriteType: 'unit_nomad', morale, maxMorale: morale,
          facing: 1, path: [], stepProgress: 0,
        };
        this.actors.push(guard);
      }
      const result = this.orderAttackActor(id);
      if (!result.ok && created) this._removeActor(id);
      return result;
    }

    clearRoyalRaid(actorId) {
      if (actorId) this._removeActor(actorId);
    }

    reassignTransferredPatrols(settlementIds, owner) {
      const changed = new Set(settlementIds);
      for (const actor of [...this.actors]) {
        if (!['patrol', 'hostile', 'hunter_scout', 'town_purge'].includes(actor.role)
          || !changed.has(actor.sourceSettlementId || actor.homeSettlementId)) continue;
        if (owner === 'player' || actor.role !== 'patrol') {
          this._removeActor(actor.id);
          continue;
        }
        const town = this.sim.settlementById.get(actor.sourceSettlementId);
        if (!town) {
          this._removeActor(actor.id);
          continue;
        }
        const radius = this.sim.getPatrolRadiusForSettlement(town);
        actor.faction = owner;
        actor.name = `${town.name}戍卫`;
        actor.pursuitTargetId = null;
        actor.retreatingToAnchor = null;
        actor.path = [];
        actor.patrolIdx = 0;
        actor.patrolRouteRadius = radius;
        const targets = this._buildRoadPatrolTargets(town, owner, radius, Boolean(actor.chariot));
        actor.patrolTargets = targets.length >= 2 ? targets : [town.anchor_id];
        this._assignNextPatrolPath(actor);
      }
    }

    _findStandingPatrolSpecForActor(u) {
      if (!u) return null;
      const specs = this._getAllStandingPatrolSpecs();
      if (u.patrolSpecId) {
        const bySpec = specs.find((s) => s.id === u.patrolSpecId);
        if (bySpec) return bySpec;
      }
      if (u.role === 'gate_garrison' && u.sourceSettlementId) {
        return specs.find((s) => s.townId === u.sourceSettlementId) || null;
      }
      return specs.find((s) => u.id === s.id || (typeof u.id === 'string' && u.id.startsWith(`${s.id}_s`))) || null;
    }

    _recordStandingPatrolLoss(u) {
      if (!u) return false;
      const spec = this._findStandingPatrolSpecForActor(u);
      if (!spec) return false;
      this.townPatrolRecovery = this.townPatrolRecovery || {};
      const key = u.role === 'gate_garrison' ? `${spec.id}_gate` : u.id;
      this.townPatrolRecovery[key] = (this.sim.totalDays || 1) + 45;
      return true;
    }

    _getSettlementDefenseGrainFloor(seat, mult = 0.60) {
      const sim = this.sim;
      if (!seat) return 12;
      if ((seat.tier || 1) >= 4) {
        const hh = Math.max(20, Number(seat.households) || 200);
        const arable = typeof sim.getSettlementArableBreakdown === 'function'
          ? sim.getSettlementArableBreakdown(seat)
          : { arableCap: hh };
        const farmHh = Math.min(hh, arable.arableCap || hh);
        const overflowHh = Math.max(0, hh - (arable.arableCap || hh));
        const deployedMen = this.getDeployedMenForSettlement(seat.id);
        const urbanQuarterlyCons = Math.max(15, Math.round(overflowHh * 0.34 + farmHh * 0.10) + Math.round(deployedMen * 0.65));
        return Math.max(80, Math.ceil(urbanQuarterlyCons * (mult >= 0.75 ? 1.8 : 1.5)));
      }
      return Math.max(8, Math.ceil(sim.getSettlementGrainRationPerSeason(seat) * mult));
    }

    _respawnTownPatrolsIfDue() {
      const specs = this._getAllStandingPatrolSpecs();
      const nowDay = this.sim.totalDays || 1;
      const dirLabels = ['东路', '南路', '西路', '北路'];
      for (const spec of specs) {
        const town = this.sim.settlementById.get(spec.townId);
        const recoveryKeys = Object.keys(this.townPatrolRecovery || {}).filter((k) => (
          k === spec.id || k === `${spec.id}_gate` || k.startsWith(`${spec.id}_s`)
        ));
        if (!town || town.is_reserved_slot || town.owner === 'player') {
          for (const k of recoveryKeys) delete this.townPatrolRecovery[k];
          continue;
        }
        // 已进入围攻战时暂停补员，但保留全部补员资格待解围后继续
        const underSiege = this.combats.some((c) => c?.targetSettlement?.id === town.id);
        if (underSiege) continue;

        const totalTargetHp = this._computeStandingPatrolHp(town, spec);
        const plan = this._getTownPatrolDivisionPlan(town, totalTargetHp, spec);
        town.gateGarrisonMaxHp = plan.gateReserve;
        const stock = this.sim.ensureSettlementStock(town);
        const grainFloor = this._getSettlementDefenseGrainFloor(town, 0.55);
        const radius = this.sim.getPatrolRadiusForSettlement(town);
        let sectorRoutes = null;

        // 1. 野战巡防各分路（主路、_s2、_s3）按各自编制上限分别计账、战损补员与覆灭重建
        for (let i = 0; i < plan.squadCount; i++) {
          const squadId = i === 0 ? spec.id : `${spec.id}_s${i + 1}`;
          const squadTargetHp = plan.squadHps[i];
          const existing = this.actors.find((a) => a.id === squadId && (a.hp ?? 0) > 0);
          const dueDay = this.townPatrolRecovery?.[squadId];

          if (existing) {
            if ((existing.hp || 0) >= squadTargetHp || this.isActorInCombat(existing.id) || existing.provId !== town.anchor_id) continue;
            const nextRefillDay = existing._nextPatrolRefillDay || 0;
            if (nowDay < nextRefillDay) continue;
            const availPool = Math.max(0, this.sim.getSettlementMaxArmyCap(town) - this.getDeployedMenForSettlement(town.id));
            const deficit = Math.max(0, squadTargetHp - (existing.hp || 0));
            const batchCap = Math.max(8, Math.round(squadTargetHp * 0.35));
            const maxByGrain = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / 0.4);
            const add = Math.min(deficit, batchCap, availPool, maxByGrain);
            if (add >= 4) {
              stock.grain = Math.max(0, (stock.grain || 0) - Math.ceil(add * 0.4));
              existing.hp = Math.min(squadTargetHp, (existing.hp || 0) + add);
              existing.maxHp = Math.max(existing.maxHp || squadTargetHp, squadTargetHp);
              existing._nextPatrolRefillDay = nowDay + 15;
            }
            continue;
          }

          if (!dueDay || nowDay < dueDay) continue;
          const availPool = Math.max(0, this.sim.getSettlementMaxArmyCap(town) - this.getDeployedMenForSettlement(town.id));
          const maxByGrain = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / 0.4);
          const initialBatch = Math.min(squadTargetHp, Math.max(10, Math.round(squadTargetHp * 0.45)), availPool, maxByGrain);
          if (initialBatch < 6) {
            // 缺兵或断粮：顺延 15 日再检，绝不丢弃补员资格
            this.townPatrolRecovery[squadId] = nowDay + 15;
            continue;
          }
          delete this.townPatrolRecovery[squadId];
          stock.grain = Math.max(0, (stock.grain || 0) - Math.ceil(initialBatch * 0.4));
          if (!sectorRoutes) {
            sectorRoutes = this._buildSectorPatrolRoutes(town, spec.faction, radius, plan.sectorCount, spec.chariot);
          }
          const secIdx = (plan.sectorOffset + i) % Math.max(1, sectorRoutes.length);
          const targets = sectorRoutes[secIdx] || this._buildRoadPatrolTargets(town, spec.faction, radius, spec.chariot);
          const squadName = plan.squadCount > 1 ? `${spec.name}·${dirLabels[i % dirLabels.length]}` : spec.name;
          this.actors.push({
            id: squadId,
            name: squadName,
            faction: spec.faction,
            role: 'patrol',
            sourceSettlementId: spec.townId,
            homeSettlementId: spec.townId,
            patrolSpecId: spec.id,
            patrolSectorIdx: secIdx,
            patrolSectorCount: plan.sectorCount,
            unitKey: spec.unitKey,
            spriteType: spec.spriteType,
            provId: town.anchor_id,
            hp: initialBatch,
            maxHp: squadTargetHp,
            morale: spec.morale,
            maxMorale: spec.morale,
            chariot: spec.chariot,
            ambush: false,
            ambushDaysLeft: 0,
            ambushMoving: false,
            facing: spec.facing ?? -1,
            path: [],
            stepProgress: 0,
            patrolTargets: targets.length >= 2 ? targets : [town.anchor_id],
            patrolIdx: 0,
            patrolRouteRadius: radius,
            _nextPatrolRefillDay: nowDay + 15,
          });
        }

        // 2. 驻守城门留守（gateGarrisonHp）独立计账与分批补员
        if (plan.gateReserve > 0) {
          const gateKey = `${spec.id}_gate`;
          const curGate = Math.max(0, Math.round(town.gateGarrisonHp || 0));
          const gateDue = this.townPatrolRecovery?.[gateKey];
          if (curGate < plan.gateReserve) {
            const waitingWipeCooldown = curGate <= 0 && gateDue && nowDay < gateDue;
            const nextGateRefill = town._nextGateRefillDay || 0;
            if (!waitingWipeCooldown && nowDay >= nextGateRefill) {
              const availPool = Math.max(0, this.sim.getSettlementMaxArmyCap(town) - this.getDeployedMenForSettlement(town.id));
              const maxByGrain = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / 0.4);
              const deficit = Math.max(0, plan.gateReserve - curGate);
              const batchCap = Math.max(6, Math.round(plan.gateReserve * 0.35));
              const add = Math.min(deficit, batchCap, availPool, maxByGrain);
              if (add >= 4) {
                stock.grain = Math.max(0, (stock.grain || 0) - Math.ceil(add * 0.4));
                town.gateGarrisonHp = Math.min(plan.gateReserve, curGate + add);
                town._nextGateRefillDay = nowDay + 15;
                if (this.townPatrolRecovery?.[gateKey]) delete this.townPatrolRecovery[gateKey];
              } else if (gateDue) {
                this.townPatrolRecovery[gateKey] = nowDay + 15;
              }
            }
          } else if (this.townPatrolRecovery?.[gateKey]) {
            delete this.townPatrolRecovery[gateKey];
          }
        }
      }
    }

    _raiseTownBeaconAlert(town, threat, townZone = null) {
      if (!town || !threat) return { nearCity: false, dist: 999 };
      if (!this.townAlertState) this.townAlertState = new Map();
      const nowDay = this.sim.totalDays || 1;
      let dist = townZone && Number.isFinite(townZone.get(threat.provId)) ? townZone.get(threat.provId) : 999;
      if (dist >= 999) {
        const tp = this.sim.provById.get(town.anchor_id);
        const ep = this.sim.provById.get(threat.provId);
        if (tp && ep && tp.centroid_px && ep.centroid_px) {
          dist = Math.round(Math.hypot(ep.centroid_px[0] - tp.centroid_px[0], ep.centroid_px[1] - tp.centroid_px[1]) / 68);
        }
      }
      const nearCity = dist <= 8;
      const prev = this.townAlertState.get(town.id);
      this.townAlertState.set(town.id, {
        alertUntilDay: nowDay + 10,
        threatProvId: threat.provId,
        threatName: threat.name || '强敌',
        threatHp: threat.clusterHp || threat.hp || 0,
        dist,
        nearCity: Boolean(nearCity || (prev && prev.alertUntilDay >= nowDay && prev.nearCity)),
      });
      return { nearCity, dist };
    }

    _getTownBeaconAlert(townId) {
      if (!this.townAlertState || !townId) return null;
      const st = this.townAlertState.get(townId);
      if (!st) return null;
      if ((this.sim.totalDays || 1) > st.alertUntilDay) {
        this.townAlertState.delete(townId);
        return null;
      }
      return st;
    }

    _stepTownPatrolInterceptAI() {
      const nowDay = this.sim.totalDays || 1;
      const baseRaiders = this.actors.filter((e) => (
        (e.hp ?? 0) > 0
        && !e.deployedInCombatId
        && !this.isActorInCombat(e.id)
        && (e.role === 'roaming_bandit' || e.role === 'nomad_raider' ||
          (e.role === 'bandit_raider' && this.sim.banditBountyActive))
      ));
      const playerArmies = this.actors.filter((e) => (
        (e.hp ?? 0) > 0
        && !e.deployedInCombatId
        && !this.isActorInCombat(e.id)
        && e.faction === 'player'
        && e.role === 'player_army'
      ));

      const clusterCache = new Map();
      for (const u of this.actors) {
        if (u.role !== 'patrol') continue;
        if ((u.hp ?? 0) <= 0 || u.deployedInCombatId || this.isActorInCombat(u.id)) continue;
        if (u.targetSettlementId || u.priorityOrder || u.nomadResponse) continue;
        const townId = u.sourceSettlementId || (u.faction === 'quwo' ? 'town_quwo' : 'cap_jieyi');
        const town = this.sim.settlementById.get(townId);
        if (!town || town.is_reserved_slot || town.owner === 'player') continue;

        const isHostile = this.sim.isFactionHostile(u.faction);
        const candidates = [];
        for (const r of baseRaiders) {
          if (r.role === 'roaming_bandit') {
            if ((r.banditTruces[this._banditPolity(town)] || 0) > nowDay) continue;
          } else if (isHostile) {
            continue;
          }
          candidates.push(r);
        }
        if (isHostile && playerArmies.length > 0) {
          for (const pa of playerArmies) candidates.push(pa);
        }

        if (candidates.length === 0) {
          if (u.pursuitTargetId || u.retreatingToAnchor) {
            u.pursuitTargetId = null;
            u.retreatingToAnchor = null;
            this._assignNextPatrolPath(u);
          }
          continue;
        }

        const radius = this.sim.getPatrolRadiusForSettlement(town);
        const townP = this.sim.provById.get(town.anchor_id);
        const uP = this.sim.provById.get(u.provId);
        const conn = typeof this.sim.getDryConnectivity === 'function' ? this.sim.getDryConnectivity() : null;
        const compArr = conn ? (u.chariot ? conn.chariotId : conn.footId) : null;
        const townComp = compArr && town.anchor_id < compArr.length ? compArr[town.anchor_id] : -1;
        const uComp = compArr && u.provId < compArr.length ? compArr[u.provId] : -1;
        const maxZonePx = radius * 68 + 90;
        const maxVisPx = 4 * 68 + 90;
        let hasNearbyCandidate = false;
        if (townP || uP) {
          for (const c of candidates) {
            if (compArr && c.provId < compArr.length) {
              const cComp = compArr[c.provId];
              if (cComp >= 0 && ((townComp >= 0 && cComp !== townComp) && (uComp >= 0 && cComp !== uComp))) continue;
            }
            const cP = this.sim.provById.get(c.provId);
            if (!cP) continue;
            if (townP && Math.hypot(cP.centroid_px[0] - townP.centroid_px[0], cP.centroid_px[1] - townP.centroid_px[1]) <= maxZonePx) {
              hasNearbyCandidate = true;
              break;
            }
            if (uP && Math.hypot(cP.centroid_px[0] - uP.centroid_px[0], cP.centroid_px[1] - uP.centroid_px[1]) <= maxVisPx) {
              hasNearbyCandidate = true;
              break;
            }
          }
        }
        if (!hasNearbyCandidate) {
          if (u.pursuitTargetId || u.retreatingToAnchor) {
            u.pursuitTargetId = null;
            u.retreatingToAnchor = null;
            this._assignNextPatrolPath(u);
          }
          continue;
        }

        const townZone = this._getSettlementPatrolZone(town, u.faction, radius, { avoidForeign: true });
        const { outnumberedThreat, bestInterceptTarget } = this._assessPatrolThreats(
          u, town, townZone, 4, candidates, { preferRoamingBandit: true, clusterCache }
        );

        if (outnumberedThreat) {
          u.pursuitTargetId = null;
          u.retreatingToAnchor = town.anchor_id;
          this._raiseTownBeaconAlert(town, outnumberedThreat, townZone);
          if (u.provId !== town.anchor_id) {
            const foreign = this._getForeignTerritoryTilesForPatrol(u.faction);
            const retPath = this.findPathAStar(u.provId, town.anchor_id, Boolean(u.chariot), {
              preferRoad: true,
              avoidTiles: foreign,
              strictAvoid: !foreign.has(u.provId),
            });
            if (retPath.length > 0) {
              u.path = retPath;
              this._updateActorFacing(u);
            }
          } else {
            u.path = [];
          }
          continue;
        }

        // 若本城已举烽且强敌逼近城郊(<=8格)，同城其他分队立即收拢回防城门合兵
        const beacon = this._getTownBeaconAlert(town.id);
        if (beacon && beacon.nearCity) {
          u.pursuitTargetId = null;
          u.retreatingToAnchor = town.anchor_id;
          if (u.provId !== town.anchor_id) {
            const foreign = this._getForeignTerritoryTilesForPatrol(u.faction);
            const retPath = this.findPathAStar(u.provId, town.anchor_id, Boolean(u.chariot), {
              preferRoad: true,
              avoidTiles: foreign,
              strictAvoid: !foreign.has(u.provId),
              maxExpand: 1200,
            });
            if (retPath.length > 0) {
              u.path = retPath;
              this._updateActorFacing(u);
            }
          } else {
            u.path = [];
          }
          continue;
        }

        if (bestInterceptTarget && bestInterceptTarget.actor.role !== 'player_army') {
          u.retreatingToAnchor = null;
          u.pursuitTargetId = bestInterceptTarget.actor.id;
          u.path = bestInterceptTarget.path || [];
          this._updateActorFacing(u);
        } else if (u.pursuitTargetId || u.retreatingToAnchor) {
          u.pursuitTargetId = null;
          u.retreatingToAnchor = null;
          this._assignNextPatrolPath(u);
        }
      }
    }

    _settleStoryTroopsAfterCampaign(unit) {
      if (!unit?.storyTroops || unit.storyTroops.settled) return null;
      const st = unit.storyTroops;
      st.settled = true;
      const sim = this.sim;
      sim.flags = sim.flags || {};
      sim.flags.storyTroopsSettled = sim.flags.storyTroopsSettled || {};
      const origin = st.originId ? sim.settlementById.get(st.originId) : null;
      const liveTotal = Math.max(0, Math.round(unit.hp || 0));
      const ratio = Math.min(1, (st.initialHp || 0) / Math.max(1, unit.maxHp || 1));
      const survivingStory = liveTotal > 0 ? Math.min(st.initialHp || 0, Math.round(liveTotal * ratio)) : 0;
      const lostStory = Math.max(0, (st.initialHp || 0) - survivingStory);
      let addedHh = 0;
      let refundedGrain = 0;
      if (origin && !origin.is_reserved_slot && origin.owner === unit.faction) {
        if ((unit.marchGrain || 0) > 0) {
          refundedGrain = Math.floor(unit.marchGrain);
          sim.ensureSettlementStock(origin).grain += refundedGrain;
          unit.marchGrain = 0;
        }
        if (st.postBattleDisposition === 'disband_to_households' && survivingStory >= 5) {
          addedHh = Math.floor(survivingStory / 5);
          origin.households = Math.min(sim.getSettlementPopCap(origin) || 99999, (origin.households || 0) + addedHh);
        }
      }
      const record = {
        campaignKey: st.campaignKey,
        issueKey: st.issueKey,
        sourceLabel: st.sourceLabel,
        mission: st.mission,
        originId: st.originId,
        initialHp: st.initialHp,
        survivingStory,
        lostStory,
        disposition: st.postBattleDisposition || 'return_to_polity',
        addedHh,
        refundedGrain,
        settledDay: sim.totalDays || 1,
      };
      sim.flags.storyTroopsSettled[st.issueKey] = record;
      return record;
    }

    _prepareHistoricalCampaignSeat(seat) {
      if (!seat || seat.is_reserved_slot || seat.owner === 'player') return false;
      seat.campaignPrepUntilDay = Math.max(seat.campaignPrepUntilDay || 0, (this.sim.totalDays || 1) + 90);
      return true;
    }

    launchQuwoRaidOnYi(opts = {}) {
      const sim = this.sim;
      const js = sim.ensureJinStrifeState?.();
      const quwo = sim.settlementById.get('town_quwo');
      const yi = sim.settlementById.get('cap_yi');
      if (!js || (js.outcome !== 'ongoing' && !opts.allowPending)) return null;
      if (!quwo || quwo.is_reserved_slot || quwo.owner !== 'quwo') return null;
      if (!yi || yi.is_reserved_slot || yi.owner !== 'jin_yi') return null;
      if (this.actors.some((a) => a.role === 'jin_strife_quwo' && (a.hp ?? 0) > 0)) return null;

      const route = this.findPathAStar(quwo.anchor_id, yi.anchor_id, false, { preferRoad: true, maxExpand: 1600 });
      if (!route || route.length === 0) return null;

      // 常规部队：严格使用曲沃实体兵源、留守底线、实仓军粮与 180 日征召冷却
      const cap = Math.max(0, sim.getSettlementMaxArmyCap(quwo));
      const reserve = this._getSettlementHomeReserveFloor(quwo);
      const deployed = Math.ceil(this.getDeployedMenForSettlement(quwo.id));
      const availMen = Math.max(0, cap - reserve - deployed);
      const cd = sim.getSettlementDraftCooldown(quwo.id);
      const stock = sim.ensureSettlementStock(quwo);
      const grainFloor = this._getSettlementDefenseGrainFloor(quwo, 0.60);
      const grainPerMan = 0.65;
      const desiredReg = Math.max(40, Math.min(220, Math.round(cap * 0.22)));
      let regularHp = 0;
      let grainPaid = 0;
      if (!cd.onCooldown && availMen >= 12) {
        const maxByGrain = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / grainPerMan);
        regularHp = Math.min(desiredReg, availMen, maxByGrain);
        if (regularHp >= 12) {
          grainPaid = Math.ceil(regularHp * grainPerMan);
          stock.grain = Math.max(0, (stock.grain || 0) - grainPaid);
          sim.recordSettlementDraftSuccess(quwo.id);
        } else {
          regularHp = 0;
        }
      }

      // 关键历史节点可附带少量剧情专用兵（写明来源与任务，单战役去重不重复生成，战后归还/解散）
      let storyTroops = null;
      const campaignKey = opts.campaignKey || `JIN_STRIFE_Y${sim.year || 1}`;
      const storyQuota = Math.max(0, Math.min(45, Math.round(Number(opts.storyQuota) || 0)));
      if (storyQuota > 0) {
        sim.flags = sim.flags || {};
        sim.flags.storyTroopsIssued = sim.flags.storyTroopsIssued || {};
        const issueKey = `${campaignKey}::town_quwo`;
        if (!sim.flags.storyTroopsIssued[issueKey]) {
          sim.flags.storyTroopsIssued[issueKey] = {
            day: sim.totalDays || 1,
            campaignKey,
            originId: 'town_quwo',
            quota: storyQuota,
            sourceLabel: opts.storySourceLabel || '曲沃宗族私兵',
            mission: opts.storyMission || '曲沃伐翼专项战役',
          };
          storyTroops = {
            campaignKey,
            issueKey,
            sourceLabel: opts.storySourceLabel || '曲沃宗族私兵',
            mission: opts.storyMission || '曲沃伐翼专项战役',
            quota: storyQuota,
            initialHp: storyQuota,
            originId: 'town_quwo',
            postBattleDisposition: opts.storyDisposition || 'return_to_polity',
            settled: false,
          };
        }
      }

      const hp = regularHp + (storyTroops ? storyTroops.initialHp : 0);
      if (hp < 12) return null;

      const seq = (this._jinStrifeSeq = (this._jinStrifeSeq || 0) + 1);
      const unit = {
        id: `jin_strife_quwo_${seq}`,
        name: opts.name || '曲沃伐翼精锐',
        faction: 'quwo',
        role: 'jin_strife_quwo',
        sourceSettlementId: 'town_quwo',
        homeSettlementId: 'town_quwo',
        targetSettlementId: 'cap_yi',
        campaignKey,
        strifeState: 'advancing',
        siegeDays: 0,
        reliefSummoned: false,
        regularHp,
        storyTroops,
        marchGrain: grainPaid,
        unitKey: 'unit_inf_bronze',
        spriteType: 'unit_inf_bronze',
        provId: quwo.anchor_id,
        hp,
        maxHp: hp,
        morale: 90,
        chariot: false,
        facing: 1,
        path: route,
        pathIdx: 0,
        moveProg: 0,
        speed: 1.05,
      };
      this.actors.push(unit);
      js.lastQuwoRaidYear = sim.year || 1;
      if (sim.spectatorMode) sim.warLedger?.recordJinStrifeDeparture(unit, yi);
      if (!opts.quiet) {
        const storyNote = storyTroops ? `（含${storyTroops.sourceLabel} ${storyTroops.initialHp} 人）` : '';
        sim.pushEvent(`【曲沃伐翼】${unit.name}（实征 ${regularHp} 人${storyNote}，共 ${hp} 人，拨粮 ${grainPaid}）自曲沃邑沿官道北上进逼翼城！`);
      }
      return unit;
    }

    launchZhouGuoReliefForYi(opts = {}) {
      const sim = this.sim;
      const js = sim.ensureJinStrifeState?.();
      const yi = sim.settlementById.get('cap_yi');
      if (!js || !yi || yi.is_reserved_slot || yi.owner !== 'jin_yi') return null;
      if (this.actors.some((a) => a.role === 'jin_strife_relief' && (a.hp ?? 0) > 0)) return null;

      const guo = sim.settlementById.get('town_guo');
      const luoyi = sim.settlementById.get('cap_luoyi');
      const origin = (guo && !guo.is_reserved_slot && guo.owner === 'state_guo')
        ? guo
        : ((luoyi && !luoyi.is_reserved_slot && luoyi.owner === 'state_zhou') ? luoyi : null);
      if (!origin) return null;

      const route = this.findPathAStar(origin.anchor_id, yi.anchor_id, false, { preferRoad: true, maxExpand: 2200 });
      if (!route || route.length === 0) return null;

      // 常规部队：严格受兵源邑实体兵额、实仓军粮与 180 日冷却约束
      const cap = Math.max(0, sim.getSettlementMaxArmyCap(origin));
      const reserve = this._getSettlementHomeReserveFloor(origin);
      const deployed = Math.ceil(this.getDeployedMenForSettlement(origin.id));
      const availMen = Math.max(0, cap - reserve - deployed);
      const cd = sim.getSettlementDraftCooldown(origin.id);
      const stock = sim.ensureSettlementStock(origin);
      const grainFloor = this._getSettlementDefenseGrainFloor(origin, 0.60);
      const grainPerMan = 0.70;
      const authFactor = Math.max(0.55, Math.min(1.10, ((js.zhouAuthority ?? 80) / 80)));
      const desiredReg = Math.max(40, Math.min(160, Math.round(125 * authFactor)));
      let regularHp = 0;
      let grainPaid = 0;
      if (!cd.onCooldown && availMen >= 12) {
        const maxByGrain = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / grainPerMan);
        regularHp = Math.min(desiredReg, availMen, maxByGrain);
        if (regularHp >= 12) {
          grainPaid = Math.ceil(regularHp * grainPerMan);
          stock.grain = Math.max(0, (stock.grain || 0) - grainPaid);
          sim.recordSettlementDraftSuccess(origin.id);
        } else {
          regularHp = 0;
        }
      }

      let storyTroops = null;
      const campaignKey = opts.campaignKey || `JIN_RELIEF_Y${sim.year || 1}`;
      const storyQuota = Math.max(0, Math.min(35, Math.round(Number(opts.storyQuota) || 0)));
      if (storyQuota > 0) {
        sim.flags = sim.flags || {};
        sim.flags.storyTroopsIssued = sim.flags.storyTroopsIssued || {};
        const issueKey = `${campaignKey}::${origin.id}`;
        if (!sim.flags.storyTroopsIssued[issueKey]) {
          const isGuo = origin.id === 'town_guo';
          const srcLbl = opts.storySourceLabel || (isGuo ? '王命虢公勤王特遣' : '天子王畿特遣');
          sim.flags.storyTroopsIssued[issueKey] = {
            day: sim.totalDays || 1,
            campaignKey,
            originId: origin.id,
            quota: storyQuota,
            sourceLabel: srcLbl,
            mission: opts.storyMission || '勤王援翼专项战役',
          };
          storyTroops = {
            campaignKey,
            issueKey,
            sourceLabel: srcLbl,
            mission: opts.storyMission || '勤王援翼专项战役',
            quota: storyQuota,
            initialHp: storyQuota,
            originId: origin.id,
            postBattleDisposition: opts.storyDisposition || 'return_to_polity',
            settled: false,
          };
        }
      }

      const hp = regularHp + (storyTroops ? storyTroops.initialHp : 0);
      if (hp < 12) return null;

      const seq = (this._jinStrifeSeq = (this._jinStrifeSeq || 0) + 1);
      const isGuo = origin.id === 'town_guo';
      const unit = {
        id: `jin_strife_relief_${seq}`,
        name: opts.name || (isGuo ? '王命虢公勤王军' : '周王室北援军'),
        faction: isGuo ? 'state_guo' : 'state_zhou',
        role: 'jin_strife_relief',
        sourceSettlementId: origin.id,
        homeSettlementId: origin.id,
        targetSettlementId: 'cap_yi',
        campaignKey,
        strifeState: 'advancing',
        regularHp,
        storyTroops,
        marchGrain: grainPaid,
        unitKey: 'unit_inf_bronze',
        spriteType: 'unit_inf_bronze',
        provId: origin.anchor_id,
        hp,
        maxHp: hp,
        morale: 88,
        chariot: true,
        facing: -1,
        path: route,
        pathIdx: 0,
        moveProg: 0,
        speed: 1.15,
      };
      this.actors.push(unit);
      js.lastReliefYear = sim.year || 1;
      if (!opts.quiet) {
        const storyNote = storyTroops ? `（含${storyTroops.sourceLabel} ${storyTroops.initialHp} 人）` : '';
        sim.pushEvent(`【王命勤王】翼城告急，${unit.name}（实征 ${regularHp} 人${storyNote}，共 ${hp} 人，拨粮 ${grainPaid}）自${origin.name}星夜北上驰援大宗！`);
      }
      return unit;
    }

    _stepJinStrifeCampaignAI() {
      if (this.sim.phase !== 'playing' || this.sim.floodActive) return;
      const js = this.sim.ensureJinStrifeState?.();
      if (!js || js.outcome !== 'ongoing') return;

      const yi = this.sim.settlementById.get('cap_yi');
      const quwo = this.sim.settlementById.get('town_quwo');
      const yearBce = this.sim.getHistoricalYearBce ? this.sim.getHistoricalYearBce(this.sim.year) : (730 - ((this.sim.year || 1) - 1));

      // 1. 推进活跃的曲沃伐翼军与王师/虢援勤王军
      const strifeUnits = this.actors.filter((a) => (a.role === 'jin_strife_quwo' || a.role === 'jin_strife_relief') && (a.hp ?? 0) > 0);
      for (const u of strifeUnits) {
        if (this.isActorInCombat(u.id)) continue;
        if (u.strifeState === 'returning') {
          if (Array.isArray(u.path) && u.pathIdx < u.path.length) {
            u.moveProg = (u.moveProg || 0) + (u.speed || 1.0);
            while (u.moveProg >= 1 && u.pathIdx < u.path.length) {
              u.moveProg -= 1;
              u.provId = u.path[u.pathIdx++];
            }
          }
          if (!u.path || u.pathIdx >= u.path.length || u.provId === this.sim.settlementById.get(u.homeSettlementId)?.anchor_id) {
            const home = this.sim.settlementById.get(u.homeSettlementId);
            if (u.storyTroops) {
              this._settleStoryTroopsAfterCampaign(u);
            } else if (home && !home.is_reserved_slot && home.owner === u.faction && (u.marchGrain || 0) > 0) {
              this.sim.ensureSettlementStock(home).grain += Math.floor(u.marchGrain);
              u.marchGrain = 0;
            }
            u.hp = 0;
          }
          continue;
        }

        // advancing
        if (Array.isArray(u.path) && u.pathIdx < u.path.length) {
          u.moveProg = (u.moveProg || 0) + (u.speed || 1.0);
          while (u.moveProg >= 1 && u.pathIdx < u.path.length) {
            u.moveProg -= 1;
            u.provId = u.path[u.pathIdx++];
          }
          continue;
        }

        // 已抵达翼城
        if (!yi || yi.owner !== 'jin_yi') {
          u.hp = 0;
          continue;
        }

        if (u.role === 'jin_strife_relief') {
          const quwoSieger = this.actors.find((a) => a.role === 'jin_strife_quwo' && (a.hp ?? 0) > 0 && a.strifeState !== 'returning');
          if (quwoSieger) {
            quwoSieger.hp = Math.max(15, Math.round(quwoSieger.hp * 0.65));
            quwoSieger.strifeState = 'returning';
            quwoSieger.path = this.findPathAStar(quwoSieger.provId, quwo?.anchor_id || quwoSieger.provId, false, { preferRoad: true, maxExpand: 1600 }) || [];
            quwoSieger.pathIdx = 0;
            this.sim.pushEvent(`【王师解围】${u.name}抵达翼城，逼退曲沃攻城之师！`);
            if (quwoSieger.siegeDays >= 5) {
              const res = this.sim.recordJinStrifeRestoration({ reason: '翼曲拉锯战乱流散' });
              if (res?.ok && res.lostHh > 0) {
                this.sim.pushEvent(`【旧贵复立】翼城经此一役再损 ${res.lostHh} 户（现存 ${res.afterHh} 户），宗室动荡升至 ${res.turmoilLevel} 层。`);
              }
            }
          }
          u.strifeState = 'returning';
          const home = this.sim.settlementById.get(u.homeSettlementId);
          u.path = home ? (this.findPathAStar(u.provId, home.anchor_id, false, { preferRoad: true, maxExpand: 2000 }) || []) : [];
          u.pathIdx = 0;
          continue;
        }

        // u.role === 'jin_strife_quwo' 在翼城城下攻城
        u.siegeDays = (u.siegeDays || 0) + 1;

        // 检查玩家是否派军在翼城附近协防援翼
        const yiProv = this.sim.provById.get(yi.anchor_id);
        const playerAllyNear = yiProv && this.sim.getSettlementRelScore('cap_yi') >= 0 && this.actors.some((pa) => {
          if (pa.faction !== 'player' || (pa.hp ?? 0) < 35) return false;
          const pp = this.sim.provById.get(pa.provId);
          if (!pp) return false;
          return Math.hypot((pp.cx || 0) - (yiProv.cx || 0), (pp.cy || 0) - (yiProv.cy || 0)) <= 75;
        });
        if (playerAllyNear) {
          js.playerAidedYi = (js.playerAidedYi || 0) + 25;
          this.sim.recordPlayerJinStrifeIntervention({
            kind: 'direct_relief_yi',
            side: 'yi',
            repelledQuwo: true,
            battleId: `relief_${u.id}_${this.sim.totalDays || 1}`,
            note: '玩家主力于翼城前线直接逼退曲沃伐翼军',
          });
          this.sim.adjustSettlementRelScore('cap_yi', 20);
          this.sim.adjustSettlementRelScore('town_quwo', -15);
          u.hp = Math.max(10, Math.round(u.hp * 0.72));
          u.strifeState = 'returning';
          u.path = quwo ? (this.findPathAStar(u.provId, quwo.anchor_id, false, { preferRoad: true, maxExpand: 1600 }) || []) : [];
          u.pathIdx = 0;
          this.sim.pushEvent('【我军援翼】我宗劲旅驰援翼城逼退曲沃攻势，翼城免于失血（已记入直接参战记录，翼城好感 +20）！');
          continue;
        }

        // 第一层阻尼：第 5 天触发王师/虢援勤王
        if (u.siegeDays >= 5 && !u.reliefSummoned && yearBce > 679 && (js.zhouAuthority ?? 0) >= 25) {
          u.reliefSummoned = true;
          this.launchZhouGuoReliefForYi({ campaignKey: u.campaignKey ? `${u.campaignKey}_relief` : undefined });
        }

        // 第 14 天尚未被解围 -> 结算真实军事兼并（统一转属翼城实际属邑，周室册命留待前 678 年独立结算）或旧贵复立
        if (u.siegeDays >= 14) {
          const canFinalizeUnify = yearBce <= 681 || (js.zhouAuthority ?? 0) < 25 || (yi.households || 0) <= 1800;
          if (canFinalizeUnify && quwo && quwo.owner === 'quwo') {
            const transferred = this.sim.transferDefeatedPolitySubjects('jin_yi', 'quwo', 'town_quwo', { fromCapitalId: 'cap_yi' });
            js.militaryAnnexed = true;
            js.militaryAnnexYearBce = yearBce;
            js.outcome = js.quwoLegitimized ? 'quwo_unified' : 'quwo_annexed_pending_mandate';
            if (u.storyTroops) this._settleStoryTroopsAfterCampaign(u);
            if (!js.quwoLegitimized) {
              for (const id of ['cap_luoyi', 'town_guo', 'town_yu', 'town_huo']) {
                if (this.sim.settlementById.has(id)) this.sim.adjustSettlementRelScore(id, -10);
              }
              this.sim.pushEvent(`【曲沃破翼 · 军事兼并】周室无力北顾，曲沃精锐攻克翼城并收编其直辖属邑（共 ${transferred.length} 处）！尚待周室册命晋侯。`);
              if (yearBce <= 678) {
                this.sim.resolveJinRoyalInvestiture678({ yearBce });
              }
            } else {
              this.sim.pushEvent(`【曲沃代翼】曲沃武公克翼并收编晋大宗余邑（共 ${transferred.length} 处），翼曲归于一统！`);
            }
            this.sim.dirtyTerritory = true;
            u.hp = 0;
          } else {
            const res = this.sim.recordJinStrifeRestoration({ reason: '曲沃攻翼 · 晋人复立流散' });
            this.sim.pushEvent(`【晋人复立】曲沃重创翼城，然晋国旧贵不服复立新君！翼城失血 ${res?.lostHh || 0} 户（现存 ${res?.afterHh || yi.households} 户），曲沃军力竭退归休整。`);
            u.hp = Math.max(15, Math.round(u.hp * 0.78));
            u.strifeState = 'returning';
            u.path = quwo ? (this.findPathAStar(u.provId, quwo.anchor_id, false, { preferRoad: true, maxExpand: 1600 }) || []) : [];
            u.pathIdx = 0;
          }
        }
      }

      // 清理阵亡/返程完毕的算子
      if (strifeUnits.some((u) => (u.hp ?? 0) <= 0)) {
        this.actors = this.actors.filter((a) => !((a.role === 'jin_strife_quwo' || a.role === 'jin_strife_relief') && (a.hp ?? 0) <= 0));
      }

      // 2. 提前备兵窗口与周期曲沃伐翼（关键节点前一季备粮蓄锐，每 5 年春季一次，若翼曲皆在且无活跃战事）
      if (yi && yi.owner === 'jin_yi' && quwo && quwo.owner === 'quwo') {
        const prepYears = new Set([725, 719, 706, 680]);
        if (prepYears.has(yearBce) && this.sim.seasonIndex === 3 && this.sim.day === 1) {
          this._prepareHistoricalCampaignSeat(quwo);
        }
        if (
          (this.sim.year || 1) >= 4
          && this.sim.seasonIndex === 0
          && this.sim.day === 12
          && ((this.sim.year || 1) - (js.lastQuwoRaidYear || 0)) >= 5
        ) {
          this.launchQuwoRaidOnYi();
        }
      }
    }

    _getProtectingNpcTown(site) {
      const sim = this.sim;
      if (!site || site.is_reserved_slot || site.owner === 'player' || site.owner === 'player_bandit') return null;
      // 城邑自身（T4+）遇袭时由本城自行组织防卫与征援
      if ((site.tier || 1) >= 4 || site.hierarchy === 'capital' || site.hierarchy === 'city' || site.hierarchy === 'town') {
        return site;
      }
      const suzId = site.suzerainSettlementId || site.protectorId;
      if (suzId) {
        const suz = sim.settlementById.get(suzId);
        if (suz && !suz.is_reserved_slot && suz.owner !== 'player' && (suz.tier || 1) >= 4) return suz;
      }
      const pk = sim.getPolityKeyForSettlement(site);
      if (pk && pk !== 'player' && pk !== 'neutral') {
        const cap = sim.getPolityCapital(pk);
        if (cap && !cap.is_reserved_slot && (cap.tier || 1) >= 4) return cap;
      }
      return null;
    }

    _recordNpcVillageRaidMemory(site, attacker, sourceObj = null) {
      const sim = this.sim;
      const town = this._getProtectingNpcTown(site);
      if (!town || !attacker) return null;
      // 正常路过的中立部队不算袭扰：须为明确敌对/袭扰行为
      const isHostileAct = Boolean(
        attacker.role === 'nomad_raider'
        || attacker.role === 'bandit_raider'
        || attacker.role === 'roaming_bandit'
        || attacker.role === 'mercenary_raider'
        || attacker.role === 'hostile'
        || attacker.role === 'historical_army'
        || attacker.targetAttackSettlementId === site.id
        || attacker.targetSettlementId === site.id
        || (attacker.role === 'player_army' && (attacker.surpriseAttack || attacker.targetAttackSettlementId === site.id || attacker.provId === site.anchor_id))
      );
      if (!isHostileAct) return null;

      const nowDay = sim.totalDays || 1;
      sim.npcRaidMemory ||= {};
      const townMem = sim.npcRaidMemory[town.id] || (sim.npcRaidMemory[town.id] = {});
      const rec = townMem[site.id] || (townMem[site.id] = {
        siteId: site.id,
        siteName: site.name,
        hitCount: 0,
        lastHitDay: 0,
        lastAttackerFaction: null,
        lastAttackerKind: null,
        approachDir: null,
        recentCorridorTiles: [],
        recentStrikes: [],
      });
      // 180 日滑动窗口：超过 180 日的旧记录自动过期
      rec.recentStrikes = (Array.isArray(rec.recentStrikes) ? rec.recentStrikes : [])
        .filter((entry) => entry && (nowDay - (Number(entry.day) || 0)) <= 180);

      const isCavalry = attacker.role === 'nomad_raider' || attacker.role === 'mercenary_raider' || attacker.unitKey === 'unit_nomad';
      const originAnchor = sourceObj?.anchor_id ?? attacker.provId;
      if (originAnchor != null && site.anchor_id != null) {
        const dir = sim.getCompassDirection?.(site.anchor_id, originAnchor);
        rec.approachDir = dir?.key || rec.approachDir;
      }
      let corridor = [];
      if (Array.isArray(attacker.path) && attacker.path.length >= 2) {
        corridor = attacker.path.slice(-Math.min(5, attacker.path.length), -1);
      } else if (Array.isArray(attacker._recentApproachTiles) && attacker._recentApproachTiles.length > 0) {
        corridor = attacker._recentApproachTiles.slice(-5);
      } else if (originAnchor != null && originAnchor !== site.anchor_id) {
        const routeFromOrigin = this.findPathAStar(originAnchor, site.anchor_id, false, { maxExpand: 1600 });
        if (routeFromOrigin.length >= 2) {
          corridor = routeFromOrigin.slice(-Math.min(5, routeFromOrigin.length), -1);
        } else if (originAnchor != null) {
          corridor = [originAnchor];
        }
      }
      // 优先提取渡口/山口/官道作为关键控制格
      const chokeSorted = [...corridor].sort((aId, bId) => {
        const pa = sim.provById.get(aId);
        const pb = sim.provById.get(bId);
        const sa = (pa?.is_ford ? 3 : 0) + (pa?.combat_terrain_key === 'terr_mountain' ? 2 : 0) + (pa?.is_official_road ? 1 : 0);
        const sb = (pb?.is_ford ? 3 : 0) + (pb?.combat_terrain_key === 'terr_mountain' ? 2 : 0) + (pb?.is_official_road ? 1 : 0);
        return sb - sa;
      });
      const corridorKey = chokeSorted[0] != null ? String(chokeSorted[0]) : (rec.approachDir || 'unknown');
      rec.recentStrikes.push({
        day: nowDay,
        corridorKey,
        corridorTiles: chokeSorted.slice(0, 4),
        faction: attacker.faction || sourceObj?.owner || 'unknown',
        kind: isCavalry ? 'cavalry' : 'siege_army',
      });
      rec.hitCount = rec.recentStrikes.length;
      rec.lastHitDay = nowDay;
      rec.lastAttackerFaction = attacker.faction || sourceObj?.owner || 'unknown';
      rec.lastAttackerKind = isCavalry ? 'cavalry' : 'siege_army';

      const sameRouteStrikes = rec.recentStrikes.filter((entry) => (
        entry.corridorKey === corridorKey
        || (chokeSorted.length > 0 && Array.isArray(entry.corridorTiles) && entry.corridorTiles.some((tid) => chokeSorted.includes(tid)))
      ));
      rec.sameRouteCount = sameRouteStrikes.length;
      rec.lastCorridorKey = corridorKey;
      if (chokeSorted.length > 0) {
        rec.recentCorridorTiles = [...new Set([...chokeSorted, ...(rec.recentCorridorTiles || [])])].slice(0, 6);
      }

      // 180 日内同路第二次确认来犯：先保主邑留守底线，再用余兵补戍/调巡/护援军通道
      if (rec.sameRouteCount >= 2 && chokeSorted.length > 0) {
        const chokeTile = chokeSorted[0];
        const townOutposts = (sim.frontierOutposts || []).filter((o) => o.homeSettlementId === town.id || o.owner === town.owner);
        let coveringOp = null;
        for (const op of townOutposts) {
          const r = this._outpostReliefRoute(op.anchor_id, site.anchor_id, op.alertRadius || 3);
          if (r) { coveringOp = op; break; }
        }
        const focusNote = isCavalry ? '扼守渡口与来路出入口' : '护住援军通道与粮道';
        const reserveFloor = this._getSettlementHomeReserveFloor(town);
        const surplusCap = Math.max(0, sim.getSettlementMaxArmyCap(town) - reserveFloor - this.getDeployedMenForSettlement(town.id));
        if (coveringOp && (coveringOp.garrisonMen || 0) < (coveringOp.maxGarrison || 40) && surplusCap >= 4) {
          const add = Math.min(16, (coveringOp.maxGarrison || 40) - (coveringOp.garrisonMen || 0), Math.floor(surplusCap * 0.4));
          if (add >= 4) {
            coveringOp.garrisonMen = (coveringOp.garrisonMen || 0) + add;
            sim.pushEvent(`【边防补戍】【${town.name}】鉴于【${site.name}】180 日内同路再犯，留守主邑后向【${coveringOp.name}】增补 ${add} 名戍卒（现驻 ${coveringOp.garrisonMen} 人），重点${focusNote}。`);
          }
        } else {
          town.priorityGuardTileId = chokeTile;
          sim.pushEvent(`【调巡护边】【${town.name}】记下【${site.name}】180 日内同路再犯通道，已改调巡卫重点${focusNote}。`);
        }
      } else if (rec.hitCount >= 2 && rec.sameRouteCount === 1 && chokeSorted.length > 0) {
        // 换路来袭：按新侦察/战报路线更新重点防务格
        town.priorityGuardTileId = chokeSorted[0];
        sim.pushEvent(`【换路应变】【${town.name}】侦知敌军改道进犯【${site.name}】，巡防重心已转向新来路。`);
      }
      return rec;
    }

    _detectNpcDefenseThreat(attacker, targetSite, town, isRepeat = false) {
      const sim = this.sim;
      if (!attacker || !targetSite || !town) return { detected: false, source: null };
      const polity = sim.getPolityKeyForSettlement(town);
      const targetAnchor = targetSite.anchor_id;
      const townAnchor = town.anchor_id;
      const aProv = attacker.provId;

      const nearTargetMap = sim.bfsGraphDist([targetAnchor], false, attacker.ambush ? 1 : 4);
      if (nearTargetMap.has(aProv)) {
        return { detected: true, source: 'target_watch' };
      }
      if (town.id !== targetSite.id) {
        const nearTownMap = sim.bfsGraphDist([townAnchor], false, attacker.ambush ? 1 : 4);
        if (nearTownMap.has(aProv)) {
          return { detected: true, source: 'town_watch' };
        }
      }
      if (!attacker.ambush && isRepeat && Array.isArray(attacker.path) && attacker.path.length > 0 && attacker.path.length <= 14) {
        return { detected: true, source: 'repeat_corridor_watch' };
      }
      // 友方斥候、巡军与前哨侦察
      for (const p of this.actors || []) {
        if (!p || (p.hp ?? 0) <= 0 || p.faction === 'player' || this.isActorInCombat(p.id)) continue;
        const pSeat = p.sourceSettlementId ? sim.settlementById.get(p.sourceSettlementId) : null;
        const sameSide = p.faction === town.owner || (polity && polity !== 'neutral' && sim.getPolityKeyForSettlement(pSeat) === polity);
        if (!sameSide) continue;
        const isScout = p.role === 'town_scout' || p.role === 'hunter_scout';
        const isMilitary = p.role === 'patrol' || p.role === 'town_purge' || p.role === 'hostile';
        if (!isScout && !isMilitary) continue;
        const range = attacker.ambush ? (isScout ? 2 : 1) : (isScout ? 5 : 3);
        if (p.provId === aProv || sim.bfsGraphDist([p.provId], false, range).has(aProv)) {
          return { detected: true, source: isScout ? 'scout' : 'patrol', spotterId: p.id, spotterName: p.name };
        }
      }
      if (!attacker.ambush) {
        for (const op of sim.frontierOutposts || []) {
          if (!op || (op.garrisonMen || 0) <= 0) continue;
          const opSame = op.owner === town.owner || op.homeSettlementId === town.id || (polity && polity !== 'neutral' && op.polityKey === polity);
          if (!opSame) continue;
          const r = Math.max(2, op.alertRadius || 3);
          if (op.anchor_id === aProv || sim.bfsGraphDist([op.anchor_id], false, r).has(aProv)) {
            return { detected: true, source: 'outpost', spotterId: op.id, spotterName: op.name };
          }
        }
        // 沿途直属村耳目（2 格内）
        for (const sv of sim.settlements || []) {
          if (!sv || sv.is_reserved_slot || sv.id === targetSite.id || sv.id === town.id || sv.owner === 'player') continue;
          if (sv.suzerainSettlementId !== town.id && sv.protectorId !== town.id && sv.owner !== town.owner) continue;
          if (sv.anchor_id === aProv || sim.bfsGraphDist([sv.anchor_id], false, 2).has(aProv)) {
            return { detected: true, source: 'vassal_village', spotterId: sv.id, spotterName: sv.name };
          }
        }
      }
      return { detected: false, source: null };
    }

    _evaluateTownDefenseLevy(town, targetSite, destProvId, desired, maxDays) {
      const sim = this.sim;
      if (!town || town.is_reserved_slot || town.owner === 'player') {
        return { ok: false, reason: 'invalid_town', detail: '无效守方城邑' };
      }
      const cd = sim.getSettlementDraftCooldown(town.id);
      if (cd.onCooldown) {
        return { ok: false, reason: 'cooldown', cooldownRemaining: cd.remainingDays, detail: `处于 180 日征召冷却（余 ${cd.remainingDays} 日）` };
      }
      if (this.combats.some((c) => c.targetSettlement?.id === town.id)) {
        return { ok: false, reason: 'under_siege', detail: '本城已入围城战，无法临阵新征' };
      }
      const selfDefend = town.id === targetSite.id && destProvId === town.anchor_id;
      let route = [];
      let back = [];
      let eta = 0;
      let backEta = 0;
      if (!selfDefend) {
        route = this._npcResponseRoute(town.anchor_id, destProvId);
        back = route ? this._npcResponseRoute(destProvId, town.anchor_id) : null;
        if (!route || !back) {
          return { ok: false, reason: 'no_route', detail: '通道受阻无法驰援' };
        }
        eta = this._estimateActorEtaDays({ provId: town.anchor_id, path: route, pursuitTargetId: targetSite?.id || 'relief' });
        backEta = this._estimateActorEtaDays({ provId: destProvId, path: back });
        if (eta > maxDays) {
          return { ok: false, reason: 'too_late', eta, maxDays, detail: `路程需 ${Math.ceil(eta)} 日，赶不及驰援（敌约 ${Math.ceil(maxDays)} 日抵）` };
        }
      } else if (maxDays < 1) {
        return { ok: false, reason: 'too_late', eta: 1, maxDays, detail: '敌军已临城下，来不及新征' };
      }

      const cap = Math.max(0, sim.getSettlementMaxArmyCap(town));
      const reserve = this._getSettlementHomeReserveFloor(town);
      const deployed = Math.ceil(this.getDeployedMenForSettlement(town.id));
      const menByPop = Math.max(0, cap - reserve - deployed);
      const stock = sim.ensureSettlementStock(town);
      const homeGrain = this._getSettlementDefenseGrainFloor(town, 0.60);
      const grainPerMan = 0.35 + (eta + backEta + 12) * 0.024;
      const menByGrain = Math.floor(Math.max(0, (stock.grain || 0) - homeGrain) / grainPerMan);
      const available = Math.min(menByPop, menByGrain);
      if (available < 8) {
        const reason = menByPop < 8 ? 'insufficient_men' : 'insufficient_grain';
        const detail = reason === 'insufficient_men'
          ? `扣除留守(${reserve})与在役(${deployed})后可用兵额仅 ${menByPop} 人（不足 8 人）`
          : `扣除本邑底粮(${homeGrain})后余粮仅够征 ${menByGrain} 人（不足 8 人）`;
        return { ok: false, reason, detail, cap, reserve, deployed, menByPop, menByGrain, homeGrain, stockGrain: stock.grain || 0, eta };
      }
      const men = Math.min(available, Math.max(8, Math.ceil(desired)));
      const grain = Math.ceil(men * grainPerMan);
      if ((stock.grain || 0) - grain < homeGrain) {
        return { ok: false, reason: 'insufficient_grain', detail: '拨粮将跌破本邑底粮', cap, reserve, deployed, menByPop, menByGrain, homeGrain, stockGrain: stock.grain || 0, eta };
      }
      return {
        ok: true,
        reason: 'ok',
        seat: town,
        route,
        eta,
        backEta,
        stock,
        homeGrain,
        grainPerMan,
        available,
        men,
        grain,
        cap,
        reserve,
        deployed,
        selfDefend,
      };
    }

    _planVassalMuster(town, targetSite, destProvId, desired, maxDays, opts = {}) {
      const sim = this.sim;
      if (!town || town.is_reserved_slot || town.owner === 'player') {
        return { ok: false, reason: 'invalid_town', musterProvId: null, entries: [], skipped: [], totalPlannedMen: 0 };
      }
      const townInCombat = this.combats.some((c) => c.targetSettlement?.id === town.id);
      let musterProvId = !townInCombat ? town.anchor_id : null;
      if (musterProvId == null) {
        const safeSub = (sim.settlements || []).find((sv) => (
          sv && !sv.is_reserved_slot && sv.id !== town.id && sv.id !== targetSite?.id
          && (sv.suzerainSettlementId === town.id || sv.protectorId === town.id || sv.owner === town.owner)
          && !this.getCombatAtProv(sv.anchor_id)
        ));
        musterProvId = safeSub?.anchor_id ?? null;
      }
      if (musterProvId == null) {
        return { ok: false, reason: 'no_safe_muster', musterProvId: null, entries: [], skipped: [], totalPlannedMen: 0 };
      }
      const musterToDestPath = musterProvId === destProvId ? [] : this._npcResponseRoute(musterProvId, destProvId);
      if (musterProvId !== destProvId && !musterToDestPath) {
        return { ok: false, reason: 'muster_route_blocked', musterProvId, entries: [], skipped: [], totalPlannedMen: 0 };
      }
      const musterToDestEta = musterToDestPath.length > 0
        ? this._estimateActorEtaDays({ provId: musterProvId, path: musterToDestPath })
        : 0;
      const entries = [];
      const skipped = [];
      const minPerVillage = Math.max(1, Number(opts.minPerVillage) || 1);
      for (const sub of sim.settlements || []) {
        if (!sub || sub.is_reserved_slot || sub.id === town.id || sub.id === targetSite?.id) continue;
        if (sub.owner === 'player' || sub.owner === 'player_bandit' || sub.kind === 'bandit' || sub.subType === 'nominal') continue;
        const belongs = sub.suzerainSettlementId === town.id
          || sub.protectorId === town.id
          || (town.owner && town.owner !== 'neutral' && sub.owner === town.owner);
        if (!belongs) continue;
        if (this.getCombatAtProv(sub.anchor_id)) {
          skipped.push({ id: sub.id, name: sub.name, reason: 'in_combat' });
          continue;
        }
        const cd = sim.getSettlementDraftCooldown(sub.id);
        if (!opts.ignoreCooldown && cd.onCooldown) {
          skipped.push({ id: sub.id, name: sub.name, reason: 'cooldown', cooldownRemaining: cd.remainingDays });
          continue;
        }
        const subCap = Math.max(0, sim.getSettlementMaxArmyCap(sub));
        const subDeployed = Math.ceil(this.getDeployedMenForSettlement(sub.id));
        const sendCap = Math.floor(subCap * 0.60);
        const homeReserve = Math.max(0, subCap - sendCap);
        const menByPop = Math.max(0, sendCap - subDeployed);
        if (menByPop < minPerVillage) {
          skipped.push({ id: sub.id, name: sub.name, reason: 'insufficient_men', cap: subCap, homeReserve, deployed: subDeployed });
          continue;
        }
        const toMusterPath = sub.anchor_id === musterProvId ? [] : this._npcResponseRoute(sub.anchor_id, musterProvId);
        const returnPath = sub.anchor_id === musterProvId ? [] : this._npcResponseRoute(musterProvId, sub.anchor_id);
        if (sub.anchor_id !== musterProvId && (!toMusterPath || !returnPath)) {
          skipped.push({ id: sub.id, name: sub.name, reason: 'no_route' });
          continue;
        }
        const toMusterEta = toMusterPath.length > 0 ? this._estimateActorEtaDays({ provId: sub.anchor_id, path: toMusterPath }) : 0;
        const returnEta = returnPath.length > 0 ? this._estimateActorEtaDays({ provId: musterProvId, path: returnPath }) : 0;
        const totalEta = toMusterEta + musterToDestEta;
        if (!opts.ignoreEta && totalEta > maxDays) {
          skipped.push({ id: sub.id, name: sub.name, reason: 'too_late', toMusterEta, totalEta, maxDays });
          continue;
        }
        const stock = sim.ensureSettlementStock(sub);
        const homeGrain = Math.max(8, Math.ceil(sim.getSettlementGrainRationPerSeason(sub) * 0.55));
        const grainPerMan = 0.35 + (totalEta + returnEta + 8) * 0.024;
        const menByGrain = Math.floor(Math.max(0, (stock.grain || 0) - homeGrain) / grainPerMan);
        const available = Math.min(menByPop, menByGrain, 45);
        if (available < minPerVillage) {
          skipped.push({ id: sub.id, name: sub.name, reason: 'insufficient_grain', homeReserve, homeGrain, stockGrain: stock.grain || 0 });
          continue;
        }
        entries.push({
          seat: sub,
          toMusterPath,
          toMusterEta,
          musterToDestEta,
          totalEta,
          returnEta,
          stock,
          homeGrain,
          grainPerMan,
          cap: subCap,
          homeReserve,
          deployed: subDeployed,
          available,
          men: available,
          grain: Math.ceil(available * grainPerMan),
        });
      }
      entries.sort((a, b) => a.totalEta - b.totalEta || b.available - a.available);
      let remaining = Math.max(8, Math.ceil(desired || 8));
      const chosen = [];
      let totalPlannedMen = 0;
      for (const entry of entries) {
        if (totalPlannedMen >= remaining && totalPlannedMen >= 8) break;
        const want = Math.min(entry.available, Math.max(1, remaining - totalPlannedMen));
        const men = Math.max(1, want);
        const grain = Math.ceil(men * entry.grainPerMan);
        if ((entry.stock.grain || 0) - grain < entry.homeGrain) continue;
        chosen.push({ ...entry, men, grain });
        totalPlannedMen += men;
      }
      const ok = totalPlannedMen >= 8 || (Boolean(opts.allowUnderThreshold) && totalPlannedMen > 0);
      return {
        ok,
        reason: ok ? 'ok' : (chosen.length === 0 ? (skipped.some((s) => s.reason === 'too_late') ? 'too_late' : 'no_eligible_villages') : 'under_muster_threshold'),
        musterProvId,
        musterToDestPath,
        musterToDestEta,
        entries: chosen,
        skipped,
        totalPlannedMen,
      };
    }

    _dispatchVassalMuster(town, targetSite, destProvId, plan, opts = {}) {
      if (!town || !plan || !Array.isArray(plan.entries) || plan.entries.length === 0) return null;
      const sim = this.sim;
      const nowDay = sim.totalDays || 1;
      const polity = sim.getPolityKeyForSettlement(town);
      const musterId = opts.musterId || `vassal_muster_${town.id}_${targetSite?.id || destProvId}_${nowDay}_${++this._nomadRaidSeq}`;
      const maxToMuster = Math.max(1, ...plan.entries.map((e) => Math.ceil(e.toMusterEta || 0)));
      const deadlineDay = opts.deadlineDay ?? (nowDay + maxToMuster + 3);
      const due = opts.due ?? (nowDay + Math.max(14, Math.ceil(opts.attackerEta || 6) + maxToMuster + 10));
      const dispatched = [];
      const villageRecords = [];

      for (const entry of plan.entries) {
        const sub = entry.seat;
        const unitId = `${musterId}_${sub.id}`;
        if (this.actors.some((a) => a.id === unitId)) continue;
        const stockBefore = entry.stock.grain || 0;
        entry.stock.grain = Math.max(0, stockBefore - entry.grain);
        sim.recordSettlementDraftSuccess(sub.id);
        const u = {
          id: unitId,
          name: `${sub.name}余兵`,
          faction: town.owner,
          role: 'vassal_muster',
          sourceSettlementId: sub.id,
          homeSettlementId: sub.id,
          unitKey: (sub.tier || 1) >= 3 ? 'unit_inf_bronze' : 'unit_militia_wood',
          spriteType: (sub.tier || 1) >= 3 ? 'unit_inf_bronze' : 'unit_militia_wood',
          provId: sub.anchor_id,
          hp: entry.men,
          maxHp: entry.men,
          morale: 80,
          maxMorale: 80,
          chariot: false,
          ambush: false,
          ambushDaysLeft: 0,
          ambushMoving: false,
          facing: -1,
          path: [...(entry.toMusterPath || [])],
          stepProgress: 0,
          vassalMuster: {
            musterId,
            townId: town.id,
            townName: town.name,
            polity,
            targetSiteId: targetSite?.id || null,
            targetName: targetSite?.name || '前线',
            musterProvId: plan.musterProvId,
            destProvId,
            attackerId: opts.attackerId || null,
            originId: sub.id,
            originUid: sub.entityUid,
            originName: sub.name,
            grain: entry.grain,
            deadlineDay,
            due,
            state: sub.anchor_id === plan.musterProvId ? 'waiting_muster' : 'to_muster',
          },
        };
        this._updateActorFacing(u);
        this.actors.push(u);
        dispatched.push(u);
        villageRecords.push({
          id: sub.id,
          name: sub.name,
          men: entry.men,
          homeReserve: entry.homeReserve,
          grainPaid: entry.grain,
          grainRemaining: entry.stock.grain,
          cooldownRemaining: sim.getSettlementDraftCooldown(sub.id).remainingDays,
          etaToMuster: entry.toMusterEta,
        });
      }
      if (dispatched.length > 0) {
        const musterName = sim.provById.get(plan.musterProvId)?.name || town.name;
        const summary = villageRecords.map((v) => `${v.name}${v.men}人`).join('、');
        sim.pushEvent(`【直属村集兵会合】【${town.name}】传檄直属村【${summary}】留足守村余兵赴【${musterName}】会合，实到满 8 人即合编协军驰援【${targetSite?.name || '本城'}】！`);
        if (dispatched.every((u) => u.provId === plan.musterProvId)) {
          this._stepVassalMusters(musterId);
        }
      }
      return { musterId, musterProvId: plan.musterProvId, deadlineDay, units: dispatched, villages: villageRecords };
    }

    _stepVassalMusters(onlyMusterId = null) {
      const sim = this.sim;
      const nowDay = sim.totalDays || 1;
      const groups = new Map();
      for (const a of this.actors.slice()) {
        if (!a || a.role !== 'vassal_muster' || !a.vassalMuster) continue;
        const vm = a.vassalMuster;
        if (onlyMusterId && vm.musterId !== onlyMusterId) continue;
        if ((a.hp ?? 0) <= 0) {
          this._removeActor(a.id);
          continue;
        }
        const home = sim.settlementById.get(vm.originId);
        if (!home || home.is_reserved_slot || (vm.originUid && home.entityUid !== vm.originUid) || home.owner === 'player') {
          this._removeActor(a.id);
          continue;
        }
        vm.grain = Math.max(0, Number(((vm.grain || 0) - a.hp * 0.023).toFixed(3)));
        if (vm.state === 'returning_home') {
          if (a.provId === home.anchor_id) {
            sim.ensureSettlementStock(home).grain += Math.floor(vm.grain || 0);
            this._removeActor(a.id);
          } else if (!a.path?.length || sim.provById.get(a.path[0])?.isFloodedNow) {
            const backPath = this._npcResponseRoute(a.provId, home.anchor_id);
            if (backPath) a.path = backPath;
            else this._removeActor(a.id);
          }
          continue;
        }
        if (a.provId === vm.musterProvId) {
          vm.state = 'waiting_muster';
          a.path = [];
        } else if (!a.path?.length || sim.provById.get(a.path[0])?.isFloodedNow) {
          const toMuster = this._npcResponseRoute(a.provId, vm.musterProvId);
          if (toMuster) a.path = toMuster;
        }
        if (!groups.has(vm.musterId)) groups.set(vm.musterId, []);
        groups.get(vm.musterId).push(a);
      }

      for (const [musterId, members] of groups.entries()) {
        const leadVm = members[0].vassalMuster;
        const town = sim.settlementById.get(leadVm.townId);
        const musterProvId = leadVm.musterProvId;
        const destProvId = leadVm.destProvId;
        const arrived = members.filter((m) => m.provId === musterProvId && !this.isActorInCombat(m.id));
        const enRoute = members.filter((m) => m.provId !== musterProvId && !this.isActorInCombat(m.id));
        const arrivedMen = arrived.reduce((s, m) => s + Math.max(0, Math.round(m.hp || 0)), 0);
        const enRouteMen = enRoute.reduce((s, m) => s + Math.max(0, Math.round(m.hp || 0)), 0);
        const musterName = sim.provById.get(musterProvId)?.name || town?.name || '会合地';

        // 实到合计满 8 人 -> 合编为协军出发驰援
        if (arrivedMen >= 8) {
          const originBreakdown = {};
          let totalGrain = 0;
          let hasBronze = false;
          const names = [];
          for (const m of arrived) {
            const sid = m.vassalMuster.originId || m.sourceSettlementId;
            const hp = Math.max(0, Math.round(m.hp || 0));
            originBreakdown[sid] = (originBreakdown[sid] || 0) + hp;
            totalGrain += Math.max(0, m.vassalMuster.grain || 0);
            const srcSeat = sim.settlementById.get(sid);
            if ((srcSeat?.tier || 1) >= 3) hasBronze = true;
            names.push(`${m.vassalMuster.originName || sid}(${hp}人)`);
            this._removeActor(m.id);
          }
          const route = musterProvId === destProvId ? [] : (this._npcResponseRoute(musterProvId, destProvId) || []);
          const corpsId = `${musterId}_corps`;
          const corps = {
            id: corpsId,
            name: `${town?.name || leadVm.townName || '本城'}属村协军`,
            faction: town?.owner || members[0].faction,
            role: 'town_purge',
            sourceSettlementId: town?.id || Object.keys(originBreakdown)[0],
            homeSettlementId: town?.id || Object.keys(originBreakdown)[0],
            originBreakdown,
            isSuzerainVassalLevy: true,
            unitKey: hasBronze ? 'unit_inf_bronze' : 'unit_militia_wood',
            spriteType: hasBronze ? 'unit_inf_bronze' : 'unit_militia_wood',
            provId: musterProvId,
            hp: arrivedMen,
            maxHp: arrivedMen,
            morale: 82,
            maxMorale: 82,
            chariot: false,
            ambush: false,
            ambushDaysLeft: 0,
            ambushMoving: false,
            facing: -1,
            path: route,
            stepProgress: 0,
            pursuitTargetId: leadVm.attackerId || null,
            nomadResponse: {
              id: musterId,
              kind: 'town_defense',
              isTownDefense: true,
              isMusteredCorps: true,
              polity: leadVm.polity,
              townId: leadVm.townId,
              targetSiteId: leadVm.targetSiteId,
              attackerId: leadVm.attackerId,
              dest: destProvId,
              originUid: town?.entityUid || null,
              originBreakdown: { ...originBreakdown },
              grain: Number(totalGrain.toFixed(2)),
              state: 'march',
              due: leadVm.due,
            },
          };
          this._updateActorFacing(corps);
          this.actors.push(corps);
          sim.pushEvent(`【属村合编出征】${names.join('、')}共 ${arrivedMen} 人于【${musterName}】实到满编，合编为【${corps.name}】驰援【${leadVm.targetName}】！`);
          if (corps.provId === destProvId) {
            const cb = this.getCombatAtProv(destProvId);
            if (cb && !this.isActorInCombat(corps.id)) {
              this._joinExistingCombat(cb, corps, false, cb.historicalWarId || null);
            }
          }
          // 其余尚在路上的小股若本身凑不满 8 人，待其后续自检或撤返
          continue;
        }

        // 实到不足 8 人：若仍有同任务在途余兵可补足 >= 8 且未超时且粮够 -> 继续等候；否则撤返各自本村
        const canStillReach8 = enRoute.length > 0 && (arrivedMen + enRouteMen) >= 8;
        const grainDry = members.some((m) => (m.vassalMuster.grain || 0) <= 0.5);
        const timedOut = nowDay >= (leadVm.deadlineDay || nowDay);
        const townLost = !town || town.is_reserved_slot || town.owner === 'player';
        if (!canStillReach8 || timedOut || grainDry || townLost) {
          for (const m of members) {
            m.vassalMuster.state = 'returning_home';
            const home = sim.settlementById.get(m.vassalMuster.originId);
            m.path = (home && m.provId !== home.anchor_id)
              ? (this._npcResponseRoute(m.provId, home.anchor_id) || [])
              : [];
            m.stepProgress = 0;
            this._updateActorFacing(m);
          }
          const why = townLost ? '主城已失' : (grainDry ? '随行军粮不足' : (timedOut ? '会合逾时' : `可到总兵力仅 ${arrivedMen + enRouteMen} 人`));
          sim.pushEvent(`【合编未满撤回】于【${musterName}】实到 ${arrivedMen} 人（未满 8 人门槛，${why}），各村余兵各自撤返本村归仓。`);
        }
      }
    }

    isPolityCurrentCapital(settlement) {
      if (!settlement || settlement.is_reserved_slot || settlement.kind === 'bandit') return false;
      if (settlement.owner === 'player' || settlement.owner === 'player_bandit' || settlement.owner === 'neutral') return false;
      const polity = this.sim.getPolityKeyForSettlement(settlement);
      if (!polity || polity === 'player' || polity === 'neutral') return false;
      const cap = this.sim.getPolityCapital(polity);
      return Boolean(cap && cap.id === settlement.id);
    }

    _isVanguardUnit(u) {
      if (!u) return false;
      return Boolean(u.expeditionRole === 'vanguard' || u.recruitedByAi === 'ordinary_ai_cavalry');
    }

    _isFormalCapitalSiegeThreat(attacker, town, detectedWave, detectedMainMen) {
      if (!attacker || !town || !this.isPolityCurrentCapital(town)) return false;
      const cfg = this.capitalEmergencyConfig || CAPITAL_EMERGENCY_CONFIG;
      const scoutRoles = new Set(['player_scout', 'hunter_scout', 'town_scout', 'companion_scout', 'recon']);
      if (scoutRoles.has(attacker.role)) return false;
      const targeting = attacker.targetAttackSettlementId === town.id
        || attacker.targetSettlementId === town.id
        || attacker.assignedTargetId === town.id
        || Boolean(attacker.deployedInCombatId && this.combats.some((c) => c.id === attacker.deployedInCombatId && c.targetSettlement?.id === town.id));
      if (!targeting) return false;
      const nonVanguard = (detectedWave || [attacker]).filter((u) => u && (u.hp ?? 0) > 0 && !this._isVanguardUnit(u) && !scoutRoles.has(u.role));
      if (nonVanguard.length === 0) return false;
      const mainMen = Number.isFinite(detectedMainMen)
        ? detectedMainMen
        : nonVanguard.reduce((s, u) => s + Math.max(0, Math.round(u.hp || 0)), 0);
      if (mainMen < (cfg.formalThreatMinMen || 25)) return false;
      const hasFormalUnit = nonVanguard.some((u) => {
        if (u.role === 'historical_army' && u.historicalWarId) {
          const hw = this.sim.warLedger?.find?.(u.historicalWarId);
          // 史实脚本战役「假途灭虢」（658/655）为借道突袭剧本且固定小编制发兵，不触发全城应急动员
          if (hw && (hw.campaignKey === 'HIST_658_BORROW_PATH_1' || hw.campaignKey === 'HIST_655_BORROW_PATH_2')) {
            return false;
          }
        }
        return (
          u.role === 'player_army'
          || u.role === 'historical_army'
          || u.role === 'historical_ally'
          || (u.role === 'mercenary_raider' && u.raidMode === 'assault')
          || (u.role === 'nomad_raider' && (u.nomadExpeditionId || u.courtExpedition))
        );
      });
      return hasFormalUnit;
    }

    _isCapitalIntelVisible(town) {
      if (!town) return false;
      return Boolean(this.sim.spectatorMode || this.sim.isVisible?.(town.anchor_id) || town.discoveredByPlayer);
    }

    _recallCapitalInServiceTroops(town, em, attackerId = null) {
      const recalled = [];
      const candidates = this.actors.filter((a) => (
        a && (a.hp ?? 0) > 0
        && a.sourceSettlementId === town.id
        && a.faction === town.owner
        && !this.isActorInCombat(a.id) && !a.deployedInCombatId
        && !a.isCapitalEmergencyUnit
        && !a.dutyTask?.isSortie
        && (a.role === 'patrol' || (a.role === 'hostile' && a.patrolSpecId) || (a.role === 'town_purge' && !a.nomadResponse?.isCapitalEmergency))
      ));
      for (const u of candidates) {
        if (em.recalledActorIds.includes(u.id)) continue;
        if (u.provId === town.anchor_id) {
          this.assignActorDutyTask(u, {
            type: 'relief',
            taskId: `cap_emerg_hold_${town.id}`,
            originId: town.id,
            targetSiteId: town.id,
            destProvId: town.anchor_id,
            isCapitalEmergency: true,
            men: u.hp,
          });
          u.path = [];
          em.recalledActorIds.push(u.id);
          recalled.push({ id: u.id, name: u.name, hp: Math.round(u.hp || 0), eta: 0, alreadyInCity: true });
          continue;
        }
        let route = this.findPathAStar(u.provId, town.anchor_id, Boolean(u.chariot), { maxExpand: 1200 }) || [];
        if (!route.length && u.chariot) {
          route = this.findPathAStar(u.provId, town.anchor_id, false, { maxExpand: 1200 }) || [];
        }
        if (!route.length) continue;
        const eta = this._estimateActorEtaDays({ ...u, path: route, interceptTargetId: attackerId || 'cap_emerg' });
        this.assignActorDutyTask(u, {
          type: 'relief',
          taskId: `cap_emerg_recall_${town.id}`,
          originId: town.id,
          targetSiteId: town.id,
          destProvId: town.anchor_id,
          isCapitalEmergency: true,
          men: u.hp,
        });
        u.path = route;
        u.stepProgress = 0;
        u.interceptTargetId = attackerId || 'cap_emerg';
        this._updateActorFacing(u);
        em.recalledActorIds.push(u.id);
        recalled.push({ id: u.id, name: u.name, hp: Math.round(u.hp || 0), eta, alreadyInCity: false });
      }
      return recalled;
    }

    _recallCapitalSorties(town, em, reason = '') {
      if (!em || !Array.isArray(em.sortieActorIds) || em.sortieActorIds.length === 0) return 0;
      let count = 0;
      for (const sid of em.sortieActorIds) {
        const u = this.actors.find((a) => a.id === sid && (a.hp ?? 0) > 0);
        if (!u) continue;
        if (u.dutyTask) {
          u.dutyTask.isSortie = false;
          u.dutyTask.destProvId = town.anchor_id;
          u.dutyTask.sortieTargetId = null;
        }
        if (!this.isActorInCombat(u.id) && u.provId !== town.anchor_id) {
          u.path = this._npcResponseRoute(u.provId, town.anchor_id) || this.findPathAStar(u.provId, town.anchor_id, Boolean(u.chariot), { maxExpand: 1200 }) || [];
          u.stepProgress = 0;
          this._updateActorFacing(u);
        }
        count += 1;
      }
      em.sortieActorIds = [];
      if (count > 0 && reason && this._isCapitalIntelVisible(town)) {
        this.sim.pushEvent(`【主城召回出击队】【${town.name}】${reason}，急召城外游击分队回防主城！`);
      }
      return count;
    }

    _triggerCapitalEmergencyMobilization(town, attacker, detectedWave, recon, attackerMen, attackerEta, { fromSiegeStart = false } = {}) {
      const sim = this.sim;
      const nowDay = sim.totalDays || 1;
      const cfg = this.capitalEmergencyConfig || CAPITAL_EMERGENCY_CONFIG;
      this.capitalEmergencies ||= {};
      const existing = this.capitalEmergencies[town.id];
      const sameOwnerActive = existing
        && existing.owner === town.owner
        && existing.townUid === town.entityUid
        && (existing.status === 'active' || existing.status === 'demobilizing');

      const waveIds = (detectedWave || [attacker]).filter(Boolean).map((u) => u.id);
      if (sameOwnerActive) {
        // 同一次围城周期绝不重开新动员或刷新额度；仅更新已确认敌军规模并在增援时校验召回出击队
        for (const wid of waveIds) {
          if (!existing.enemyThreatIds.includes(wid)) existing.enemyThreatIds.push(wid);
        }
        if (existing.status === 'demobilizing') {
          existing.status = 'active';
          existing.clearStreakDays = 0;
        }
        const liveKnownEnemyMen = this._computeCapitalConfirmedEnemyMen(town, existing);
        const prevConfirmed = existing.confirmedEnemyMen || 0;
        existing.confirmedEnemyMen = Math.max(prevConfirmed, liveKnownEnemyMen, attackerMen || 0);
        if (existing.confirmedEnemyMen > prevConfirmed) {
          const inCityMen = this._getSiegeGarrisonSpec(town)?.expectedHp || 0;
          const minStay = Math.floor(existing.confirmedEnemyMen * cfg.sortieStayMult) + 1;
          if (inCityMen < minStay) {
            this._recallCapitalSorties(town, existing, `确认敌军增援至约 ${existing.confirmedEnemyMen} 人（须留守 ≥${minStay} 人）`);
          }
        }
        for (const u of (detectedWave || [attacker])) if (u) u.npcAlertHandledFor = town.id;
        return { acted: false, mode: 'capital_emergency_existing', reason: 'already_handled', emergency: existing };
      }

      // 全新一轮主城告急紧急动员
      const polity = sim.getPolityKeyForSettlement(town);
      const em = {
        townId: town.id,
        townUid: town.entityUid,
        polity,
        owner: town.owner,
        startedDay: nowDay,
        status: 'active',
        detectSource: recon?.source || (fromSiegeStart ? 'siege_start' : 'target_watch'),
        confirmedEnemyMen: Math.max(cfg.formalThreatMinMen || 25, Math.round(attackerMen || 0)),
        enemyEta: Math.max(0, Math.round(attackerEta || 0)),
        enemyThreatIds: [...new Set(waveIds)],
        recalledActorIds: [],
        plannedMusterTotal: 0,
        musteredTotal: 0,
        batches: [],
        batchProgressDays: 0,
        emergencyUnitIds: [],
        sortieActorIds: [],
        sortieCount: 0,
        clearStreakDays: 0,
        demobRemainingBatches: 0,
        demobNextDay: 0,
        vassalMusterTriggered: false,
        vassalMusterMen: 0,
      };

      // 1. 优先召回能及时回防的现役巡卫与本城部队
      const recalled = this._recallCapitalInServiceTroops(town, em, attacker?.id || null);

      // 2. 打破 30% 外出留守底线，按真实未在役兵额与粮仓底粮尽量征（豁免 180 日普通冷却拦截）
      const cap = Math.max(0, sim.getSettlementMaxArmyCap(town));
      const deployed = Math.ceil(this.getDeployedMenForSettlement(town.id));
      const availPop = Math.max(0, cap - deployed);
      const stock = sim.ensureSettlementStock(town);
      const grainFloor = this._getSettlementDefenseGrainFloor(town, cfg.minGrainFloorMult);
      const grainPerMan = 0.35 + 14 * 0.024;
      const availGrainMen = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / grainPerMan);
      const plannedTotal = Math.min(availPop, availGrainMen);
      const failReason = plannedTotal > 0
        ? 'capital_emergency'
        : (availPop < 1 ? 'insufficient_men' : 'insufficient_grain');

      if (plannedTotal > 0) {
        const ratios = Array.isArray(cfg.batchRatios) && cfg.batchRatios.length > 0 ? cfg.batchRatios : [0.40, 0.35, 0.25];
        let assigned = 0;
        const batches = [];
        for (let i = 0; i < ratios.length; i++) {
          const isLast = i === ratios.length - 1;
          const men = isLast ? Math.max(0, plannedTotal - assigned) : Math.max(1, Math.round(plannedTotal * ratios[i]));
          const clamped = Math.min(men, Math.max(0, plannedTotal - assigned));
          if (clamped <= 0) continue;
          assigned += clamped;
          batches.push({ idx: batches.length, men: clamped, actualMen: 0, status: 'pending', readyDay: null });
        }
        em.plannedMusterTotal = assigned;
        em.batches = batches;
        // 同步触发普通 180 日征召冷却（防止战后立刻反手远征）
        sim.recordSettlementDraftSuccess(town.id);
      }

      this.capitalEmergencies[town.id] = em;

      // 3. 同步尝试传檄直属村按留守与满 8 人安全合编来援
      const maxDays = Math.max(4, Math.ceil(attackerEta || 6));
      const musterPlan = this._planVassalMuster(town, town, town.anchor_id, Math.max(8, Math.ceil(em.confirmedEnemyMen * 0.5)), maxDays);
      let musterDispatch = null;
      if (musterPlan.ok && musterPlan.totalPlannedMen >= 8) {
        musterDispatch = this._dispatchVassalMuster(town, town, town.anchor_id, musterPlan, {
          musterId: `cap_emerg_vm_${town.id}_${nowDay}_${++this._nomadRaidSeq}`,
          attackerId: attacker?.id || null,
          attackerEta: maxDays,
          due: nowDay + Math.max(18, maxDays + 12),
        });
        em.vassalMusterTriggered = true;
        em.vassalMusterMen = musterPlan.totalPlannedMen;
      }

      for (const u of (detectedWave || [attacker])) if (u) u.npcAlertHandledFor = town.id;

      const threatKey = `${town.id}::${town.id}`;
      sim.flags = sim.flags || {};
      sim.flags.npcDefenseThreats = sim.flags.npcDefenseThreats || {};
      const record = {
        day: nowDay,
        untilDay: nowDay + Math.max(18, Math.ceil(attackerEta || 6) + 12),
        townId: town.id,
        targetSiteId: town.id,
        attackerMen: em.confirmedEnemyMen,
        attackerEta: em.enemyEta,
        detectSource: em.detectSource,
        acted: Boolean(plannedTotal > 0 || recalled.length > 0 || musterDispatch),
        mode: 'capital_emergency',
        reason: failReason,
        recalledCount: recalled.length,
        recalledMen: recalled.reduce((s, r) => s + r.hp, 0),
        townLevy: {
          acted: plannedTotal > 0,
          men: plannedTotal,
          grain: 0,
          plannedBatches: em.batches.length,
          reason: failReason,
        },
        vassalMuster: {
          acted: Boolean(musterDispatch),
          musterId: musterDispatch?.musterId || null,
          totalPlannedMen: musterDispatch ? musterPlan.totalPlannedMen : 0,
          villages: musterDispatch?.villages || [],
          reason: musterPlan.reason,
        },
      };
      sim.flags.npcDefenseThreats[threatKey] = record;
      this.lastDefenseEval = record;

      if (this._isCapitalIntelVisible(town)) {
        const interval = fromSiegeStart ? cfg.batchIntervalDaysSiege : cfg.batchIntervalDaysNormal;
        const scheduleText = em.batches.map((_, idx) => `${(idx + 1) * interval}日`).join('/');
        const levyNote = plannedTotal > 0
          ? `紧急征召城中余丁 ${plannedTotal} 人（分 ${em.batches.length} 批集结，预计 ${scheduleText}陆续到位）`
          : (failReason === 'insufficient_grain' ? '仓粮贴近底线无力再征' : '城中适龄丁口已尽数在役');
        const recallEnRoute = recalled.filter((r) => !r.alreadyInCity).reduce((s, r) => s + r.hp, 0);
        const recallNote = recallEnRoute > 0 ? `急召在途巡卫 ${recallEnRoute} 人回防，` : '';
        sim.pushEvent(`【主城告急·紧急动员】【${town.name}】侦知敌主力（约 ${em.confirmedEnemyMen} 人）进逼主城，${recallNote}${levyNote}！`);
      }

      return { acted: record.acted, mode: 'capital_emergency', emergency: em, record };
    }

    _computeCapitalConfirmedEnemyMen(town, em) {
      if (!town || !em) return 0;
      const seen = new Set();
      let total = 0;
      const addActor = (a) => {
        if (!a || (a.hp ?? 0) <= 0 || seen.has(a.id)) return;
        if (a.faction === town.owner) return;
        seen.add(a.id);
        total += Math.max(0, Math.round(a.hp || 0));
      };
      for (const cb of this.combats || []) {
        if (cb.targetSettlement?.id !== town.id) continue;
        for (const pu of (cb.playerUnits || [])) {
          const act = this.actors.find((a) => a.id === pu.id);
          if (act) addActor({ ...act, hp: Number.isFinite(pu.liveHp) ? pu.liveHp : act.hp });
          else if (Number.isFinite(pu.liveHp) && pu.liveHp > 0) {
            seen.add(pu.id);
            total += Math.round(pu.liveHp);
          }
        }
      }
      for (const a of this.actors || []) {
        if (!a || (a.hp ?? 0) <= 0 || seen.has(a.id) || a.faction === town.owner) continue;
        const targeting = a.targetAttackSettlementId === town.id
          || a.targetSettlementId === town.id
          || a.assignedTargetId === town.id;
        if (!targeting) continue;
        const alreadyKnown = em.enemyThreatIds.includes(a.id);
        const detected = alreadyKnown || this._detectNpcDefenseThreat(a, town, town, false).detected;
        if (detected) {
          if (!em.enemyThreatIds.includes(a.id)) em.enemyThreatIds.push(a.id);
          addActor(a);
        }
      }
      return total;
    }

    _evaluateCapitalSortie(town, em) {
      const cfg = this.capitalEmergencyConfig || CAPITAL_EMERGENCY_CONFIG;
      const inCitySpec = this._getSiegeGarrisonSpec(town);
      const inCityMen = inCitySpec?.expectedHp || 0;
      const confirmedEnemy = Math.max(0, em.confirmedEnemyMen || 0);
      const minStay = Math.floor(confirmedEnemy * cfg.sortieStayMult) + 1;

      // 清理已阵亡或不存在的出击单位
      em.sortieActorIds = (em.sortieActorIds || []).filter((id) => this.actors.some((a) => a.id === id && (a.hp ?? 0) > 0));

      // 计算敌方攻城主力最早抵城 ETA
      let enemyMainEta = Infinity;
      const attackingFactions = new Set();
      const detectedHostiles = [];
      for (const a of this.actors || []) {
        if (!a || (a.hp ?? 0) <= 0 || a.faction === town.owner || this.isActorInCombat(a.id)) continue;
        const targeting = a.targetAttackSettlementId === town.id || a.targetSettlementId === town.id || a.assignedTargetId === town.id;
        if (!targeting) continue;
        const known = em.enemyThreatIds.includes(a.id) || this._detectNpcDefenseThreat(a, town, town, false).detected;
        if (!known) continue;
        attackingFactions.add(a.faction);
        detectedHostiles.push(a);
        if (!this._isVanguardUnit(a)) {
          const p = Array.isArray(a.path) && a.path.length > 0 ? a.path : (this.findPathAStar(a.provId, town.anchor_id, Boolean(a.chariot), { maxExpand: 900 }) || []);
          const eta = p.length > 0 ? this._estimateActorEtaDays({ ...a, path: p }) : 0;
          if (eta < enemyMainEta) enemyMainEta = eta;
        }
      }

      // 1. 已有出击队：检查留守门槛、主力逼近、或目标已清除 -> 必要时立即召回
      if (em.sortieActorIds.length > 0) {
        const sortieUnits = em.sortieActorIds.map((id) => this.actors.find((a) => a.id === id)).filter(Boolean);
        const targetId = sortieUnits[0]?.dutyTask?.sortieTargetId || null;
        const targetActor = targetId ? this.actors.find((a) => a.id === targetId && (a.hp ?? 0) > 0) : null;
        if (inCityMen < minStay) {
          this._recallCapitalSorties(town, em, `城内留守（${inCityMen}）已低于 1.5 倍安全线（${minStay}）`);
          return;
        }
        if (enemyMainEta <= 2) {
          this._recallCapitalSorties(town, em, '敌方攻城主力逼近城下');
          return;
        }
        if (!targetActor) {
          this._recallCapitalSorties(town, em, '城外目标已清除');
          return;
        }
        // 出击队与目标同格交锋
        for (const u of sortieUnits) {
          if (this.isActorInCombat(u.id)) continue;
          if (u.provId === targetActor.provId) {
            if (targetActor.role === 'player_caravan') {
              targetActor._settled = true;
              this._removeActor(targetActor.id);
              if (this._isCapitalIntelVisible(town)) {
                this.sim.pushEvent(`【出城袭粮】【${town.name}】出击分队截毁敌方辎重商队！`);
              }
              this._recallCapitalSorties(town, em, '袭扰补给得手');
              return;
            }
            const existingCb = this.getCombatAtProv(targetActor.provId);
            if (!existingCb) {
              if (targetActor.faction === 'player') {
                this._startCombat(targetActor, u, { isVillageAttack: false });
              } else {
                this._startCombat(u, targetActor, { isVillageAttack: false });
              }
            }
            return;
          }
          if (!u.path?.length || u.path[u.path.length - 1] !== targetActor.provId) {
            u.path = this.findPathAStar(u.provId, targetActor.provId, Boolean(u.chariot), { maxExpand: 900 }) || [];
            this._updateActorFacing(u);
          }
        }
        return;
      }

      // 2. 无出击队：严格检查出城后守城兵力仍 > 1.5 × confirmedEnemy
      const maxSortie = inCityMen - minStay;
      if (maxSortie < 12 || !Number.isFinite(enemyMainEta) || enemyMainEta < 4) return;

      // 寻找可出击的落单分队/先遣骑/在途增援/敌商队（绝不对唯一完整攻城主力鲁莽出城）
      const nearMap = this.sim.bfsGraphDist([town.anchor_id], false, 10);
      const candidates = [];
      for (const a of this.actors || []) {
        if (!a || (a.hp ?? 0) <= 0 || this.isActorInCombat(a.id) || a.faction === town.owner) continue;
        if (!nearMap.has(a.provId)) continue;
        const isHostileFaction = attackingFactions.has(a.faction);
        if (!isHostileFaction) continue;
        const isIsolated = this._isVanguardUnit(a)
          || a.role === 'player_caravan'
          || (detectedHostiles.length >= 2 && a.hp < Math.round(confirmedEnemy * 0.65));
        if (!isIsolated) continue;
        const targetHp = a.role === 'player_caravan' ? Math.max(6, a.guards || 6) : Math.round(a.hp || 0);
        const needMen = Math.ceil(targetHp * cfg.sortiePowerMult);
        if (needMen > maxSortie) continue;
        const toPath = this.findPathAStar(town.anchor_id, a.provId, false, { maxExpand: 900 }) || [];
        const backPath = this.findPathAStar(a.provId, town.anchor_id, false, { maxExpand: 900 }) || [];
        if (!toPath.length || !backPath.length) continue;
        const toEta = this._estimateActorEtaDays({ provId: town.anchor_id, path: toPath, interceptTargetId: a.id });
        const backEta = this._estimateActorEtaDays({ provId: a.provId, path: backPath, interceptTargetId: 'return' });
        if (toEta + backEta > enemyMainEta - 2) continue;
        candidates.push({ target: a, needMen, toPath, roundTripEta: toEta + backEta });
      }
      if (candidates.length === 0) return;
      candidates.sort((x, y) => x.roundTripEta - y.roundTripEta || x.needMen - y.needMen);
      const chosen = candidates[0];

      // 优先从在城常备巡卫中挑出（单队人数必须 <= maxSortie），不足再看已集结预备队
      const onSitePatrols = this.actors
        .filter((a) => (
          a && (a.hp ?? 0) > 0 && a.provId === town.anchor_id
          && a.sourceSettlementId === town.id && a.faction === town.owner
          && (a.role === 'patrol' || Boolean(a.patrolSpecId))
          && !this.isActorInCombat(a.id) && !a.deployedInCombatId && !a.dutyTask?.isSortie
          && Math.round(a.hp || 0) <= maxSortie
        ))
        .sort((a, b) => (b.hp || 0) - (a.hp || 0));
      const onSiteReserves = this.actors
        .filter((a) => (
          a && (a.hp ?? 0) > 0 && a.provId === town.anchor_id
          && a.sourceSettlementId === town.id && a.faction === town.owner
          && a.isCapitalEmergencyUnit
          && !this.isActorInCombat(a.id) && !a.deployedInCombatId && !a.dutyTask?.isSortie
          && Math.round(a.hp || 0) <= maxSortie
        ))
        .sort((a, b) => (b.hp || 0) - (a.hp || 0));

      const pool = [...onSitePatrols, ...onSiteReserves];
      const picked = [];
      let pickedMen = 0;
      for (const u of pool) {
        const uHp = Math.round(u.hp || 0);
        if (pickedMen + uHp > maxSortie) continue;
        picked.push(u);
        pickedMen += uHp;
        if (pickedMen >= chosen.needMen) break;
      }
      if (pickedMen < chosen.needMen || (inCityMen - pickedMen) < minStay) return;

      for (const u of picked) {
        this.assignActorDutyTask(u, {
          type: 'relief',
          taskId: `cap_sortie_${town.id}_${chosen.target.id}`,
          originId: town.id,
          targetSiteId: town.id,
          destProvId: chosen.target.provId,
          isCapitalEmergency: true,
          isSortie: true,
          sortieTargetId: chosen.target.id,
          allowOverride: true,
          men: u.hp,
        });
        u.path = this.findPathAStar(u.provId, chosen.target.provId, Boolean(u.chariot), { maxExpand: 900 }) || [...chosen.toPath];
        u.stepProgress = 0;
        u.interceptTargetId = chosen.target.id;
        this._updateActorFacing(u);
        em.sortieActorIds.push(u.id);
      }
      em.sortieCount = (em.sortieCount || 0) + 1;
      if (this._isCapitalIntelVisible(town)) {
        this.sim.pushEvent(`【主城余兵出击】【${town.name}】守城兵力充裕（留守 ${inCityMen - pickedMen} 人 > 1.5×敌 ${confirmedEnemy}），特遣 ${pickedMen} 人出城截击【${chosen.target.name}】！`);
      }
    }

    _stepCapitalEmergencies() {
      const sim = this.sim;
      const nowDay = sim.totalDays || 1;
      const cfg = this.capitalEmergencyConfig || CAPITAL_EMERGENCY_CONFIG;
      const map = this.capitalEmergencies || {};

      for (const [townId, em] of Object.entries(map)) {
        if (!em) { delete map[townId]; continue; }
        const town = sim.settlementById.get(townId);
        const ownerChanged = !town || town.is_reserved_slot || town.owner !== em.owner || town.entityUid !== em.townUid;
        if (ownerChanged) {
          // 城已易主：立刻终止所有未成军批次并释放原势力动员状态
          for (const b of (em.batches || [])) {
            if (b.status === 'pending') b.status = 'cancelled';
          }
          for (const uid of (em.emergencyUnitIds || [])) {
            const u = this.actors.find((a) => a.id === uid);
            if (u && !this.isActorInCombat(u.id)) this._removeActor(u.id);
          }
          delete map[townId];
          continue;
        }

        const activeSiege = this.combats.find((c) => c.targetSettlement?.id === town.id) || null;
        const underSiege = Boolean(activeSiege);
        const safeMap = sim.bfsGraphDist([town.anchor_id], false, cfg.liftSiegeSafeRadius || 4);
        const liveKnownEnemyMen = this._computeCapitalConfirmedEnemyMen(town, em);
        if (liveKnownEnemyMen > (em.confirmedEnemyMen || 0)) {
          em.confirmedEnemyMen = liveKnownEnemyMen;
        }
        const hostileNear = this.actors.some((a) => (
          a && (a.hp ?? 0) > 0 && a.faction !== town.owner
          && !['player_scout', 'hunter_scout', 'town_scout', 'companion_scout', 'recon', 'player_caravan'].includes(a.role)
          && (
            a.targetAttackSettlementId === town.id
            || a.targetSettlementId === town.id
            || a.assignedTargetId === town.id
            || (safeMap.has(a.provId) && (a.role === 'player_army' || a.role === 'historical_army' || a.role === 'nomad_raider' || a.role === 'mercenary_raider' || a.role === 'hostile'))
          )
        ));
        const hasThreat = Boolean(underSiege || liveKnownEnemyMen > 0 || hostileNear);

        if (hasThreat) {
          em.clearStreakDays = 0;
          if (em.status === 'demobilizing') {
            em.status = 'active';
          }
        } else {
          em.clearStreakDays = (em.clearStreakDays || 0) + 1;
        }

        // 1. 活跃状态：推进分批集结 + 围城入阵 + 1.5 倍出城评估
        if (em.status === 'active') {
          const nextPending = (em.batches || []).find((b) => b.status === 'pending');
          if (nextPending) {
            const needDays = underSiege ? cfg.batchIntervalDaysSiege : cfg.batchIntervalDaysNormal;
            em.batchProgressDays = (em.batchProgressDays || 0) + 1;
            if (em.batchProgressDays >= needDays) {
              em.batchProgressDays = 0;
              const stock = sim.ensureSettlementStock(town);
              const grainFloor = this._getSettlementDefenseGrainFloor(town, cfg.minGrainFloorMult);
              const grainPerMan = 0.35 + 14 * 0.024;
              const maxByGrain = Math.floor(Math.max(0, (stock.grain || 0) - grainFloor) / grainPerMan);
              // 计算除本批及后续 pending 批次之外的真实占用兵额
              const pendingAll = (em.batches || []).filter((b) => b.status === 'pending').reduce((s, b) => s + Math.max(0, b.men || 0), 0);
              const deployedExclPending = Math.max(0, Math.ceil(this.getDeployedMenForSettlement(town.id)) - pendingAll);
              const capNow = sim.getSettlementMaxArmyCap(town);
              const maxByPop = Math.max(0, capNow - deployedExclPending);
              const siegeBatchCap = underSiege ? Math.max(12, Math.round(capNow * 0.12)) : nextPending.men;
              const actualMen = Math.min(nextPending.men, siegeBatchCap, maxByPop, maxByGrain);
              if (actualMen >= 1) {
                const grainCost = Math.ceil(actualMen * grainPerMan);
                stock.grain = Math.max(0, (stock.grain || 0) - grainCost);
                const unitId = `cap_emerg_${town.id}_${em.startedDay}_b${nextPending.idx}`;
                const hastyUnderSiege = Boolean(underSiege);
                const hastyMorale = hastyUnderSiege
                  ? Math.min(50, Math.max(20, Math.round(activeSiege?.enemy?.morale || 45)))
                  : 80;
                const unit = {
                  id: unitId,
                  name: hastyUnderSiege ? `${town.name}仓促守城民丁` : `${town.name}紧急保城军`,
                  faction: town.owner,
                  role: 'town_purge',
                  isCapitalEmergencyUnit: true,
                  sourceSettlementId: town.id,
                  homeSettlementId: town.id,
                  provId: town.anchor_id,
                  hp: actualMen,
                  maxHp: actualMen,
                  archerCount: hastyUnderSiege ? 0 : Math.floor(actualMen * 0.22),
                  morale: hastyMorale,
                  maxMorale: hastyUnderSiege ? 50 : 80,
                  unitKey: hastyUnderSiege ? 'unit_militia_wood' : 'unit_inf_bronze',
                  spriteType: hastyUnderSiege ? 'unit_militia_wood' : 'unit_inf_bronze',
                  chariot: false,
                  facing: -1,
                  path: [],
                  stepProgress: 0,
                  nomadResponse: {
                    id: `cap_emerg_${town.id}_${em.startedDay}`,
                    kind: 'town_defense',
                    isTownDefense: true,
                    isCapitalEmergency: true,
                    polity: em.polity,
                    townId: town.id,
                    targetSiteId: town.id,
                    dest: town.anchor_id,
                    originUid: town.entityUid,
                    grain: grainCost,
                    state: 'hold',
                    due: nowDay + 180,
                  },
                };
                this.actors.push(unit);
                em.emergencyUnitIds.push(unitId);
                em.musteredTotal = (em.musteredTotal || 0) + actualMen;
                nextPending.status = 'ready';
                nextPending.actualMen = actualMen;
                nextPending.readyDay = nowDay;
                if (activeSiege) {
                  this._joinExistingCombat(activeSiege, unit, false, activeSiege.historicalWarId || null, { suppressMoraleBoost: true });
                }
                if (this._isCapitalIntelVisible(town)) {
                  sim.pushEvent(`【主城集结到位】【${town.name}】第 ${nextPending.idx + 1} 批紧急守军 ${actualMen} 人集结${activeSiege ? '并立刻登城增援' : '入城待命'}（已集结 ${em.musteredTotal}/${em.plannedMusterTotal} 人）。`);
                }
              } else {
                nextPending.status = 'cancelled';
                nextPending.cancelReason = maxByGrain < 1 ? 'insufficient_grain' : 'insufficient_men';
                if (maxByGrain < 1) {
                  for (const b of (em.batches || [])) {
                    if (b.status === 'pending') {
                      b.status = 'cancelled';
                      b.cancelReason = 'insufficient_grain';
                    }
                  }
                }
              }
            }
          }

          if (!underSiege && hasThreat) {
            this._evaluateCapitalSortie(town, em);
          }

          // 撤围确认：连续 N 日无敌军围城且 4 格内无敌军 -> 转入分批解甲
          if (!hasThreat && em.clearStreakDays >= (cfg.liftSiegeClearDays || 5)) {
            em.status = 'demobilizing';
            for (const b of (em.batches || [])) {
              if (b.status === 'pending') b.status = 'cancelled';
            }
            this._recallCapitalSorties(town, em);
            // 释放召回巡卫，恢复常态巡逻
            for (const rid of (em.recalledActorIds || [])) {
              const p = this.actors.find((a) => a.id === rid);
              if (p && p.dutyTask?.isCapitalEmergency && !this.isActorInCombat(p.id)) {
                this.releaseActorDutyTask(p, { refillOutpost: false });
              }
            }
            em.recalledActorIds = [];
            em.demobRemainingBatches = Math.max(1, cfg.demobBatchCount || 2);
            em.demobNextDay = nowDay + Math.max(1, cfg.demobIntervalDays || 3);
            if (this._isCapitalIntelVisible(town)) {
              sim.pushEvent(`【主城解围】【${town.name}】确认敌军撤围，召回巡卫恢复原防，紧急守军将分批解甲归农。`);
            }
          }
          continue;
        }

        // 2. 分批解甲阶段（每 demobIntervalDays 天解甲一部分并按比例退还余粮）
        if (em.status === 'demobilizing' && nowDay >= (em.demobNextDay || 0)) {
          const liveEmergUnits = (em.emergencyUnitIds || [])
            .map((id) => this.actors.find((a) => a.id === id && (a.hp ?? 0) > 0 && !this.isActorInCombat(a.id)))
            .filter(Boolean);
          const remBatches = Math.max(1, em.demobRemainingBatches || 1);
          const stock = sim.ensureSettlementStock(town);
          for (const u of liveEmergUnits) {
            const curHp = Math.max(0, Math.round(u.hp || 0));
            const releaseMen = remBatches <= 1 ? curHp : Math.max(1, Math.ceil(curHp / remBatches));
            const ratio = curHp > 0 ? Math.min(1, releaseMen / curHp) : 1;
            const curGrain = Math.max(0, Number(u.nomadResponse?.grain || 0));
            const refund = Math.floor(curGrain * ratio);
            if (refund > 0) {
              stock.grain = (stock.grain || 0) + refund;
              if (u.nomadResponse) u.nomadResponse.grain = Math.max(0, curGrain - refund);
            }
            if (releaseMen >= curHp) {
              this._removeActor(u.id);
            } else {
              u.hp = curHp - releaseMen;
              u.maxHp = Math.min(u.maxHp || u.hp, u.hp);
            }
          }
          em.emergencyUnitIds = (em.emergencyUnitIds || []).filter((id) => this.actors.some((a) => a.id === id && (a.hp ?? 0) > 0));
          em.demobRemainingBatches = remBatches - 1;
          em.demobNextDay = nowDay + Math.max(1, cfg.demobIntervalDays || 3);
          if (em.demobRemainingBatches <= 0 || em.emergencyUnitIds.length === 0) {
            for (const rid of (em.recalledActorIds || [])) {
              const p = this.actors.find((a) => a.id === rid);
              if (p && p.dutyTask?.isCapitalEmergency && !this.isActorInCombat(p.id)) {
                this.releaseActorDutyTask(p, { refillOutpost: false });
              }
            }
            delete map[townId];
          }
        }
      }
    }

    _respondNpcVillageRaidThreat(attacker, targetSite) {
      const sim = this.sim;
      if (!attacker || !targetSite) return { acted: false, reason: 'invalid_args' };
      const targetingThis = attacker.targetSettlementId === targetSite.id
        || attacker.targetAttackSettlementId === targetSite.id
        || attacker.assignedTargetId === targetSite.id;
      const hostileRole = ['nomad_raider', 'bandit_raider', 'roaming_bandit', 'mercenary_raider', 'hostile', 'historical_army'].includes(attacker.role)
        || (attacker.role === 'player_army' && attacker.targetAttackSettlementId === targetSite.id);
      if (!targetingThis || !hostileRole) return { acted: false, mode: 'ignored_neutral', reason: 'ignored_neutral' };
      if (attacker.provId === targetSite.anchor_id) return { acted: false, mode: 'already_arrived', reason: 'too_late' };
      const town = this._getProtectingNpcTown(targetSite);
      if (!town) return { acted: false, reason: 'no_protecting_town' };
      if (attacker.faction && attacker.faction === town.owner) return { acted: false, mode: 'friendly', reason: 'friendly' };

      const nowDay = sim.totalDays || 1;
      const threatKey = `${town.id}::${targetSite.id}`;
      sim.flags = sim.flags || {};
      sim.flags.npcDefenseThreats = sim.flags.npcDefenseThreats || {};
      const prevThreat = sim.flags.npcDefenseThreats[threatKey];
      if (attacker.npcAlertHandledFor === targetSite.id) {
        return { acted: false, mode: 'already_handled', reason: prevThreat?.reason || 'already_handled' };
      }

      const mem = sim.npcRaidMemory?.[town.id]?.[targetSite.id] || null;
      const recentValid = mem && ((Array.isArray(mem.recentStrikes)
        ? mem.recentStrikes.some((entry) => entry && (nowDay - (Number(entry.day) || 0)) <= 180)
        : ((nowDay - (Number(mem.lastHitDay) || 0)) <= 180 && (mem.hitCount || 0) >= 1)));
      const isRepeat = Boolean(recentValid);

      // 1. 侦察确认来军：未侦知时不锁定，留待后续行军日继续检定
      const recon = this._detectNpcDefenseThreat(attacker, targetSite, town, isRepeat);
      if (!recon.detected) {
        return { acted: false, mode: 'undetected', reason: 'undetected' };
      }

      // 2. 汇总同一波攻向该目标的全部敌军兵力与最早到达时间，并防同威胁重复扣粮/刷冷却/重复出兵
      const waveAttackers = attacker.role === 'player_army'
        ? this.actors.filter((a) => a && a.role === 'player_army' && (a.hp ?? 0) > 0 && a.targetAttackSettlementId === targetSite.id && a.provId !== targetSite.anchor_id)
        : (attacker.role === 'historical_army' && attacker.historicalWarId
          ? this.actors.filter((a) => a && a.role === 'historical_army' && a.historicalWarId === attacker.historicalWarId && (a.hp ?? 0) > 0 && (a.assignedTargetId === targetSite.id || a.targetSettlementId === targetSite.id) && a.provId !== targetSite.anchor_id)
          : [attacker]);
      const waveList = waveAttackers.length > 0 ? waveAttackers : [attacker];
      const attackerMen = Math.max(10, waveList.reduce((sum, u) => sum + Math.max(0, Math.round(u.hp || 0)), 0));
      let attackerEta = Infinity;
      const mainWave = waveList.filter((u) => !(u.expeditionRole === 'vanguard' || u.recruitedByAi === 'ordinary_ai_cavalry'));
      const etaBasisWave = mainWave.length > 0 ? mainWave : waveList;
      for (const u of etaBasisWave) {
        const uPath = Array.isArray(u.path) && u.path.length > 0
          ? u.path
          : (this.findPathAStar(u.provId, targetSite.anchor_id, Boolean(u.chariot), { maxExpand: 900 }) || []);
        const eta = uPath.length > 0 ? this._estimateActorEtaDays({ ...u, path: uPath }) : 1;
        if (eta < attackerEta) attackerEta = eta;
      }
      if (!Number.isFinite(attackerEta)) attackerEta = 1;
      attackerEta = Math.max(1, attackerEta);

      // 2.5 主城告急与紧急动员分流：仅对势力当前主城遭遇正式攻城主力时触发，斥候/先遣游骑/村落袭扰继续走下方巡防与按缺口征援
      if (targetSite.id === town.id && this.isPolityCurrentCapital(town)) {
        const detectedMainUnits = waveList.filter((u) => (
          u && (u.hp ?? 0) > 0 && !this._isVanguardUnit(u)
          && (u.id === attacker.id || this._detectNpcDefenseThreat(u, targetSite, town, isRepeat).detected)
        ));
        if (this._isVanguardUnit(attacker) && detectedMainUnits.length === 0) {
          // 仅侦知先遣游骑、尚未侦知在途主力 -> 不提前标记主力为已处理，先遣游骑走常规巡防截击
          attacker.npcAlertHandledFor = targetSite.id;
        } else if (detectedMainUnits.length > 0) {
          const detectedMainMen = detectedMainUnits.reduce((sum, u) => sum + Math.max(0, Math.round(u.hp || 0)), 0);
          if (this._isFormalCapitalSiegeThreat(attacker, town, detectedMainUnits, detectedMainMen)) {
            return this._triggerCapitalEmergencyMobilization(town, attacker, detectedMainUnits, recon, detectedMainMen, attackerEta);
          }
        }
      }

      if (prevThreat && nowDay <= (prevThreat.untilDay || 0) && prevThreat.acted) {
        for (const u of waveList) u.npcAlertHandledFor = targetSite.id;
        return { acted: false, mode: 'already_handled', reason: 'already_handled', prevThreat };
      }
      if (prevThreat && nowDay <= (prevThreat.untilDay || 0) && !prevThreat.acted && attackerMen <= Math.round((prevThreat.attackerMen || 0) * 1.25)) {
        for (const u of waveList) u.npcAlertHandledFor = targetSite.id;
        return { acted: false, mode: 'already_handled', reason: prevThreat.reason || 'already_handled', prevThreat };
      }

      for (const u of waveList) u.npcAlertHandledFor = targetSite.id;

      const isCavalry = attacker.role === 'nomad_raider' || attacker.role === 'mercenary_raider' || attacker.unitKey === 'unit_nomad';
      const interceptTile = (isCavalry && isRepeat && mem?.recentCorridorTiles?.length && Array.isArray(attacker.path))
        ? (attacker.path.find((tid) => mem.recentCorridorTiles.includes(tid)) || targetSite.anchor_id)
        : targetSite.anchor_id;
      const maxDays = attackerEta + (isRepeat ? 2 : 0);

      // 3. 核计已有守军（含城防/城门留守/在防巡卫/驻城援军）与可赶到的常备巡军
      const siteSpec = this._getSiegeGarrisonSpec(targetSite);
      const siteDefHp = siteSpec?.expectedHp || 0;
      const alreadyCountedIds = new Set([...(siteSpec?.patrolActorIds || []), ...(siteSpec?.garrisonActorIds || [])]);
      const activeReliefMen = this.actors
        .filter((a) => a && (a.hp ?? 0) > 0 && !alreadyCountedIds.has(a.id) && a.nomadResponse?.isTownDefense && a.nomadResponse.targetSiteId === targetSite.id && a.nomadResponse.state === 'march')
        .reduce((sum, a) => sum + Math.round(a.hp || 0), 0);

      const patrols = this.actors.filter((a) => (
        (a.role === 'patrol' || (a.role === 'hostile' && a.patrolSpecId && a.sourceSettlementId === town.id))
        && a.sourceSettlementId === town.id && (a.hp ?? 0) >= 10
        && !this.isActorInCombat(a.id) && !this.isActorDutyOccupied(a)
      ));
      const reachablePatrols = [];
      let bestEta = Infinity;
      for (const pat of patrols) {
        const pRoute = pat.provId === interceptTile ? [] : this.findPathAStar(pat.provId, interceptTile, Boolean(pat.chariot), { maxExpand: 900 });
        if (pat.provId !== interceptTile && !pRoute.length) continue;
        const pEta = pRoute.length ? this._estimateActorEtaDays({ ...pat, path: pRoute, interceptTargetId: attacker.id }) : 0;
        if (pEta < bestEta) bestEta = pEta;
        if (pEta <= maxDays) {
          reachablePatrols.push({ pat, pRoute, pEta, alreadyCounted: alreadyCountedIds.has(pat.id) });
        }
      }
      reachablePatrols.sort((a, b) => a.pEta - b.pEta);
      const extraPatrolHp = reachablePatrols.filter((x) => !x.alreadyCounted).reduce((sum, x) => sum + Math.round(x.pat.hp || 0), 0);
      const standingTotalHp = siteDefHp + extraPatrolHp + activeReliefMen;
      const desiredTotalDefense = Math.max(18, Math.ceil(attackerMen * 1.15));
      const deficit = Math.max(0, desiredTotalDefense - standingTotalHp);

      // 3a. 常备巡军与现有守备已足以迎敌 -> 按需调集足够覆盖敌军威胁的常备巡军截击/协防，不额外新征
      if (deficit <= 0) {
        let patrolDispatched = false;
        let patEtaUsed = bestEta;
        let coveredHp = siteDefHp + activeReliefMen;
        const dispatchedNames = [];
        for (const item of reachablePatrols) {
          const { pat, pRoute, pEta } = item;
          if (coveredHp >= desiredTotalDefense && patrolDispatched) break;
          if (pat.provId !== interceptTile || !item.alreadyCounted) {
            this.assignActorDutyTask(pat, {
              type: 'relief',
              taskId: `patrol_intercept_${town.id}_${attacker.id}`,
              originId: town.id,
              targetSiteId: targetSite.id,
              destProvId: interceptTile,
              men: pat.hp,
            });
            pat.path = pRoute;
            pat.stepProgress = 0;
            pat.interceptTargetId = attacker.id;
            this._updateActorFacing(pat);
            if (!patrolDispatched || pEta < patEtaUsed) patEtaUsed = pEta;
            patrolDispatched = true;
            if (!item.alreadyCounted) coveredHp += Math.round(pat.hp || 0);
            dispatchedNames.push(`${pat.name}(${pat.hp}人)`);
            if (coveredHp >= desiredTotalDefense) break;
          }
        }
        if (patrolDispatched) {
          const tactic = isCavalry ? '扼守来路截击骑队' : '驰援固守粮道与城防';
          sim.pushEvent(`【闻警截击】【${town.name}】侦知【${targetSite.name}】遭【${attacker.name}】（约 ${attackerMen} 人）进犯，常备守备充足，急调巡卫 ${dispatchedNames.join('、')}（预计 ${Math.max(1, Math.round(patEtaUsed))} 日抵）${tactic}！`);
        }
        const record = {
          day: nowDay,
          untilDay: nowDay + Math.max(10, Math.ceil(attackerEta) + 6),
          townId: town.id,
          targetSiteId: targetSite.id,
          attackerMen,
          attackerEta,
          detectSource: recon.source,
          acted: true,
          mode: patrolDispatched ? 'patrol' : 'standing_sufficient',
          reason: 'standing_patrol_sufficient',
          standingTotalHp,
          townLevy: { acted: false, men: 0, reason: 'standing_patrol_sufficient' },
          vassalMuster: { acted: false, totalPlannedMen: 0, reason: 'standing_patrol_sufficient' },
        };
        sim.flags.npcDefenseThreats[threatKey] = record;
        this.lastDefenseEval = record;
        return { acted: true, mode: record.mode, tactic: isCavalry ? 'choke_cavalry' : 'hold_supply', eta: patEtaUsed, attackerEta, record };
      }

      // 4. 常备巡军不足 -> 由本城独立评估征援 + 直属村余兵安全会合合编（实到满 8 人出征）
      const polity = sim.getPolityKeyForSettlement(town);
      const orderId = `npc_def_${town.id}_${targetSite.id}_${nowDay}_${++this._nomadRaidSeq}`;
      const due = nowDay + Math.max(12, Math.ceil(attackerEta) + 10);

      // 4a. 本城独立评估征援（按真实兵额、留守、粮草、路程与 180 日冷却）
      const townPlan = this._evaluateTownDefenseLevy(town, targetSite, interceptTile, deficit, maxDays);
      let townDispatchedMen = 0;
      let townGrainPaid = 0;
      if (townPlan.ok) {
        if (Number.isFinite(townPlan.eta) && townPlan.eta < bestEta) bestEta = townPlan.eta;
        townPlan.stock.grain = Math.max(0, (townPlan.stock.grain || 0) - townPlan.grain);
        sim.recordSettlementDraftSuccess(town.id);
        const unit = {
          id: `${orderId}_${town.id}`,
          name: `${town.name}${townPlan.selfDefend ? '守城征援军' : '驰援军'}`,
          faction: town.owner,
          role: 'town_purge',
          sourceSettlementId: town.id,
          homeSettlementId: town.id,
          provId: town.anchor_id,
          hp: townPlan.men,
          maxHp: townPlan.men,
          archerCount: Math.floor(townPlan.men * 0.25),
          morale: 84,
          maxMorale: 84,
          unitKey: 'unit_inf_bronze',
          spriteType: 'unit_inf_bronze',
          chariot: false,
          facing: -1,
          path: [...(townPlan.route || [])],
          stepProgress: 0,
          pursuitTargetId: townPlan.selfDefend ? null : attacker.id,
          nomadResponse: {
            id: orderId,
            kind: 'town_defense',
            isTownDefense: true,
            polity,
            townId: town.id,
            targetSiteId: targetSite.id,
            attackerId: attacker.id,
            dest: interceptTile,
            originUid: town.entityUid,
            grain: townPlan.grain,
            state: 'march',
            due,
          },
        };
        this._updateActorFacing(unit);
        this.actors.push(unit);
        townDispatchedMen = townPlan.men;
        townGrainPaid = townPlan.grain;
        sim.pushEvent(
          townPlan.selfDefend
            ? `【本城征援备防】【${town.name}】侦知【${attacker.name}】（约 ${attackerMen} 人，预计 ${Math.round(attackerEta)} 日抵）来犯，常备巡军不足，即刻自本城新征 ${townPlan.men} 人（拨粮 ${townPlan.grain}）协守城池！`
            : `【发兵驰援】【${town.name}】侦知【${targetSite.name}】遭【${attacker.name}】（约 ${attackerMen} 人）进犯，自本城新征 ${townPlan.men} 人（拨粮 ${townPlan.grain}，预计 ${Math.max(1, Math.round(townPlan.eta))} 日抵）火速驰援！`
        );
      }

      // 4b. 直属村余兵安全会合（即使本城因冷却/缺粮未能征援，直属村仍可合编；若直属村赶不及，本城已独立完成征援）
      const remDeficit = Math.max(0, deficit - townDispatchedMen);
      const musterPlan = remDeficit > 0
        ? this._planVassalMuster(town, targetSite, interceptTile, Math.max(8, remDeficit), maxDays)
        : { ok: false, reason: 'covered_by_town', entries: [], skipped: [], totalPlannedMen: 0 };
      let musterDispatch = null;
      if (musterPlan.ok && musterPlan.totalPlannedMen >= 8) {
        musterDispatch = this._dispatchVassalMuster(town, targetSite, interceptTile, musterPlan, {
          musterId: `${orderId}_vm`,
          attackerId: attacker.id,
          attackerEta,
          due,
        });
      }

      // 4c. 若合并新征/合编后兵力达到优势门槛（或守卫本城），一并调动可赶到的常备巡军协同迎敌
      const projectedTotal = standingTotalHp + townDispatchedMen + (musterDispatch ? musterPlan.totalPlannedMen : 0);
      let patrolJoined = false;
      if ((townDispatchedMen > 0 || musterDispatch || targetSite.id === town.id)
        || projectedTotal >= Math.round(attackerMen * 0.90)) {
        for (const item of reachablePatrols) {
          const { pat, pRoute } = item;
          if (pat.provId !== interceptTile && (projectedTotal >= Math.round(attackerMen * 0.90) || targetSite.id === town.id)) {
            this.assignActorDutyTask(pat, {
              type: 'relief',
              taskId: `patrol_intercept_${town.id}_${attacker.id}`,
              originId: town.id,
              targetSiteId: targetSite.id,
              destProvId: interceptTile,
              men: pat.hp,
            });
            pat.path = pRoute;
            pat.stepProgress = 0;
            pat.interceptTargetId = attacker.id;
            this._updateActorFacing(pat);
            patrolJoined = true;
          }
        }
      }

      const acted = Boolean(townDispatchedMen > 0 || musterDispatch || patrolJoined);
      const failReason = acted ? 'ok' : (townPlan.reason || musterPlan.reason || 'too_late');
      const record = {
        day: nowDay,
        untilDay: nowDay + Math.max(12, Math.ceil(attackerEta) + 8),
        townId: town.id,
        targetSiteId: targetSite.id,
        attackerMen,
        attackerEta,
        detectSource: recon.source,
        acted,
        mode: townDispatchedMen > 0
          ? (musterDispatch ? 'town_and_vassal_relief' : 'town_relief')
          : (musterDispatch ? 'vassal_muster' : (patrolJoined ? 'patrol' : 'warn_evac')),
        reason: failReason,
        standingTotalHp,
        deficit,
        townLevy: {
          acted: townDispatchedMen > 0,
          men: townDispatchedMen,
          grain: townGrainPaid,
          eta: townPlan.eta ?? null,
          reason: townPlan.reason,
          detail: townPlan.detail || '',
          cooldownRemaining: townPlan.cooldownRemaining || 0,
        },
        vassalMuster: {
          acted: Boolean(musterDispatch),
          musterId: musterDispatch?.musterId || null,
          totalPlannedMen: musterPlan.totalPlannedMen || 0,
          villages: musterDispatch?.villages || [],
          skipped: musterPlan.skipped || [],
          reason: musterPlan.reason,
        },
      };
      sim.flags.npcDefenseThreats[threatKey] = record;
      this.lastDefenseEval = record;

      if (acted) {
        return { acted: true, mode: record.mode, tactic: isCavalry ? 'choke_cavalry' : 'hold_supply', eta: bestEta, attackerEta, record };
      }

      targetSite.evacAlertUntilDay = Math.max(targetSite.evacAlertUntilDay || 0, nowDay + 15);
      const reasonTxt = townPlan.detail || (Number.isFinite(bestEta) ? `最近援军需 ${Math.round(bestEta)} 日` : '通道受阻或无可用兵粮');
      sim.pushEvent(`【警讯不及】【${town.name}】侦知【${targetSite.name}】遭【${attacker.name}】（约 ${attackerMen} 人，约 ${Math.round(attackerEta)} 日抵）逼近，因${reasonTxt}未能成援，遂急传警讯促村户暂避、依托城防固守。`);
      return { acted: false, mode: 'warn_evac', reason: failReason, bestEta, attackerEta, record };
    }

    _npcResponseSeats(polity, primary, allowVassals = false) {
      const sim = this.sim;
      const seats = sim.getPolitySeats(polity);
      return [primary, ...seats.filter((s) => s !== primary)].filter((s) => {
        if (!s || s.is_reserved_slot || s.crisisState || s.kind === 'bandit' || s.subType === 'nominal') return false;
        const suzerain = sim.getSubjectSuzerain(s);
        if (!suzerain) return s.owner === polity;
        return allowVassals && s.autonomousWarfare !== false && (s.vassalLoyalty ?? 60) >= 65
          && sim.getNpcStability(s) >= 55;
      });
    }

    _npcResponseRoute(from, to) {
      if (this.sim.provById.get(to)?.isFloodedNow) return null;
      if (from === to) return [];
      const roadPath = this.findPathAStar(from, to, false, { maxExpand: 1600, preferRoad: true });
      const directPath = this.findPathAStar(from, to, false, { maxExpand: 1600, preferRoad: false });
      if (!roadPath.length && !directPath.length) return null;
      if (!roadPath.length) return directPath;
      if (!directPath.length) return roadPath;
      const roadEta = this._estimateActorEtaDays({ provId: from, path: roadPath });
      const directEta = this._estimateActorEtaDays({ provId: from, path: directPath });
      return directEta < roadEta ? directPath : roadPath;
    }

    _planNpcResponse(polity, primary, dest, desired, maxDays, { allowVassals = false, defense = false, responseId = null } = {}) {
      const sim = this.sim;
      if (desired <= 0) return [];
      const nearby = sim.bfsGraphDist([primary.anchor_id], false, 9);
      const candidates = [];
      for (const seat of this._npcResponseSeats(polity, primary, allowVassals)) {
        if (!nearby.has(seat.anchor_id) || seat.id === dest.excludedSeatId) continue;
        if (this.sim.getSettlementDraftCooldown(seat.id).onCooldown) continue;
        if (responseId && this.actors.some((a) => a.id === `${responseId}_${seat.id}`)) continue;
        if (this.combats.some((combat) => combat.targetSettlement?.id === seat.id)) continue;
        const route = this._npcResponseRoute(seat.anchor_id, dest.provId);
        const back = route && this._npcResponseRoute(dest.provId, seat.anchor_id);
        if (!route || !back) continue;
        const eta = this._estimateActorEtaDays({ provId: seat.anchor_id, path: route, pursuitTargetId: dest.raiderId });
        if (eta > maxDays) continue;
        const backEta = this._estimateActorEtaDays({ provId: dest.provId, path: back });
        const cap = sim.getSettlementMaxArmyCap(seat);
        const reserve = Math.min(cap, Math.max((seat.tier || 1) >= 4 ? 50 : 8, Math.ceil(cap * 0.30)));
        const men = Math.max(0, cap - reserve - Math.ceil(this.getDeployedMenForSettlement(seat.id)));
        const stock = sim.ensureSettlementStock(seat);
        const homeGrain = this._getSettlementDefenseGrainFloor(seat, defense ? 0.60 : 0.80);
        const grainPerMan = 0.35 + (eta + backEta + 12) * 0.024;
        const available = Math.min(men, Math.floor(Math.max(0, stock.grain - homeGrain) / grainPerMan));
        if (available >= 8) candidates.push({ seat, route, eta, stock, homeGrain, grainPerMan, available });
      }
      candidates.sort((a, b) => (a.seat !== primary) - (b.seat !== primary) || a.eta - b.eta);
      let remaining = desired;
      const plan = [];
      for (const candidate of candidates) {
        if (remaining <= 0) break;
        const men = Math.min(candidate.available, Math.max(8, remaining));
        const grain = Math.ceil(men * candidate.grainPerMan);
        if (candidate.stock.grain - grain < candidate.homeGrain) continue;
        plan.push({ ...candidate, men, grain });
        remaining -= men;
      }
      return plan;
    }

    _dispatchNpcResponse(plan, order) {
      for (const entry of plan) {
        const { seat, men, grain, stock, route } = entry;
        const id = `${order.id}_${seat.id}`;
        if (this.actors.some((a) => a.id === id)) continue;
        stock.grain -= grain;
        const unit = {
          id, name: seat.name + (order.kind === 'relief' ? '援军' : '讨伐军'),
          faction: seat.owner, role: 'town_purge', sourceSettlementId: seat.id, homeSettlementId: seat.id,
          provId: seat.anchor_id, hp: men, maxHp: men, morale: 84, maxMorale: 84,
          unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', chariot: false,
          facing: 1, path: route, stepProgress: 0, pursuitTargetId: order.raiderId || null,
          nomadResponse: { ...order, originUid: seat.entityUid, grain, state: 'march' },
        };
        this._updateActorFacing(unit);
        this.actors.push(unit);
        this.sim.recordSettlementDraftSuccess(seat.id);
        if (this.sim.getSubjectSuzerain(seat)) this.sim.pushEvent(`【附庸应召】${seat.name}自出 ${men} 人。`);
      }
    }

    _recordNpcNomadThreat(polity, campId, severity) {
      if (!polity || polity === 'player' || !campId) return;
      const sim = this.sim;
      const records = sim.npcNomadThreats[polity] ||= {};
      const previous = records[campId];
      const fresh = previous && sim.totalDays - previous.day <= 360;
      records[campId] = { day: sim.totalDays, score: Math.min(12, severity + (fresh ? previous.score : 0)),
        lastDispatch: previous?.lastDispatch ?? -999 };
    }

    _stepNpcNomadDefense(expedition, target, units, combat = null) {
      const sim = this.sim;
      const site = target?.site;
      const polity = sim.getPolityKeyForSettlement(site);
      if (!expedition.warId || !polity || polity === 'player') return;
      const id = expedition.id;
      const active = this.actors.filter((a) => a.nomadResponse?.id === id && a.nomadResponse.state === 'march' && a.hp > 0);
      if (combat) {
        for (const a of active) if (a.provId === site.anchor_id && !this.isActorInCombat(a.id)) {
          if (this._joinExistingCombat(combat, a, false, expedition.warId)) {
            const contributors = expedition.reliefPolities ||= [];
            if (a.nomadResponse.polity !== polity && !contributors.includes(a.nomadResponse.polity)) {
              contributors.push(a.nomadResponse.polity);
            }
          }
        }
        return;
      }
      if (sim.floodActive || sim.totalDays < (expedition.nextReliefCheck || 0)) return;
      expedition.nextReliefCheck = sim.totalDays + 4;
      const attack = units.reduce((sum, a) => sum + a.hp, 0);
      const defense = this._getSiegeGarrisonSpec(site);
      if (attack < Math.max(35, defense.expectedHp * 1.10)) return;
      const sight = sim.bfsGraphDist([site.anchor_id], false, 13);
      const watch = this.actors.filter((a) => ['patrol', 'town_scout', 'hunter_scout'].includes(a.role) && a.hp > 0 && sight.has(a.provId)
        && sim.getPolityKeyForSettlement(sim.settlementById.get(a.sourceSettlementId)) === polity);
      const watchZones = watch.map((a) => sim.bfsGraphDist([a.provId], false, a.role === 'patrol' ? 5 : 6));
      const known = units.filter((a) => (sight.get(a.provId) ?? Infinity) <= 5 || watchZones.some((zone) => zone.has(a.provId)));
      if (!known.length) return;
      if (!expedition.npcThreatPolity) {
        expedition.npcThreatPolity = polity;
        this._recordNpcNomadThreat(polity, expedition.campId, 4);
      }
      const eta = Math.min(...known.map((a) => {
        const route = this._npcResponseRoute(a.provId, site.anchor_id);
        return route ? this._estimateActorEtaDays({ ...a, path: route }) : Infinity;
      }));
      if (!Number.isFinite(eta)) return;
      const due = sim.totalDays + eta + 6;
      let need = Math.ceil(attack * 0.92 - defense.expectedHp * Math.sqrt(defense.fortMult || 1)
        - active.filter((a) => !defense.patrolActorIds?.includes(a.id)).reduce((sum, a) => sum + a.hp, 0));
      for (const patrol of watch) {
        if (need <= 0) break;
        if (patrol.role !== 'patrol' || defense.patrolActorIds?.includes(patrol.id)
          || patrol.nomadResponse || this.isActorInCombat(patrol.id)) continue;
        const route = this._npcResponseRoute(patrol.provId, site.anchor_id);
        if (!route || this._estimateActorEtaDays({ ...patrol, path: route }) > eta + 3) continue;
        patrol.nomadResponse = { id, kind: 'relief', polity, state: 'march', due, dest: site.anchor_id, patrol: true };
        Object.assign(patrol, { path: route, stepProgress: 0, pursuitTargetId: null });
        need -= patrol.hp;
      }
      if (need <= 0) return;
      const home = sim.getPolityCapital(polity) || site;
      const dest = { provId: site.anchor_id, excludedSeatId: site.id };
      const local = this._planNpcResponse(polity, home, dest, need, eta + 3, { defense: true, allowVassals: true, responseId: id });
      this._dispatchNpcResponse(local, { id, kind: 'relief', polity, dest: site.anchor_id, due });
      need -= local.reduce((sum, entry) => sum + entry.men, 0);
      if (need < 8) return;
      if (!expedition.reliefRequested) {
        expedition.reliefRequested = true;
        sim.pushEvent(`【诸侯告急】${site.name}侦得约 ${attack} 骑将至，本国援兵不足，遣使求援。`);
      }
      const foreign = new Set(active.map((a) => a.nomadResponse.polity).filter((p) => p !== polity));
      const polities = new Set(sim.settlements.map((s) => sim.getPolityKeyForSettlement(s)));
      const helpers = [...polities].filter((p) => p && p !== polity && p !== 'player' && !foreign.has(p))
        .map((p) => {
          const allied = sim.arePolitiesAllied(polity, p);
          const relation = sim.getPolityRelation(polity, p);
          const threat = sim.npcNomadThreats[p]?.[expedition.campId];
          const shared = threat && sim.totalDays - threat.day <= 360;
          return { p, weight: allied ? 200 : relation >= 12 ? 100 + relation : shared && relation >= -10 ? 30 : 0 };
        }).filter((entry) => entry.weight > 0).sort((a, b) => b.weight - a.weight);
      for (const { p } of helpers) {
        if (need < 8 || foreign.size >= 3) break;
        if (sim.warLedger?.wars.some((w) => w.status === 'active' && w.warKind !== 'nomad_expedition'
          && !w.observationOnly && (w.attacker === p || w.targets?.some((target) => target.defender === p)))) continue;
        const capital = sim.getPolityCapital(p);
        if (!capital) continue;
        const plan = this._planNpcResponse(p, capital, dest, need, eta + 3, { defense: true, responseId: id });
        const men = plan.reduce((sum, entry) => sum + entry.men, 0);
        if (men < 8) continue;
        foreign.add(p);
        this._dispatchNpcResponse(plan, { id, kind: 'relief', polity: p, dest: site.anchor_id, due });
        need -= men;
        sim.pushEvent(`【邻国来援】${capital.name}遣 ${men} 人赴${site.name}解围。`);
      }
    }

    _stepTownPurgeAI() {
      const sim = this.sim;
      if (sim.phase !== 'playing' || sim.floodActive || sim.totalDays % 5 !== 0) return;
      const busy = new Set(this.actors.filter((a) => a.hp > 0 && a.role === 'town_purge'
        && !a.banditPurge && a.nomadResponse?.kind !== 'relief')
        .map((a) => a.nomadResponse?.polity || sim.getPolityKeyForSettlement(sim.settlementById.get(a.sourceSettlementId))));
      for (const [polity, records] of Object.entries(sim.npcNomadThreats)) {
        if (busy.has(polity)) continue;
        const capital = sim.getPolityCapital(polity);
        if (!capital || capital.owner !== polity || capital.crisisState || (capital.tier || 1) < 3) continue;
        for (const [campId, threat] of Object.entries(records).sort((a, b) => b[1].score - a[1].score)) {
          if (threat.score <= 0 || sim.totalDays - threat.day > 360 || sim.totalDays - threat.lastDispatch < 100) continue;
          const camp = sim.nomadCamps.find((c) => c.id === campId && !c.cleared);
          if (!camp) continue;
          const field = this.actors.filter((a) => a.sourceCampId === campId && a.nomadState === 'returning'
            && a.hp > 0 && !this.isActorInCombat(a.id) && a.nomadRaidPolities?.includes(polity));
          const targets = [];
          if (threat.score >= 5 && (camp.suppressedUntilDay || 0) <= sim.totalDays) {
            targets.push({ kind: 'camp', provId: camp.anchor_id, defense: this._nomadCampDefense(camp) });
          }
          for (const a of field) {
            for (const [index, provId] of a.path.slice(0, -1).slice(0, 10).entries()) {
              const deadline = this._estimateActorEtaDays({ ...a, path: a.path.slice(0, index + 1) });
              targets.push({ kind: 'pursuit', provId, defense: a.hp, raiderId: a.id, deadline });
            }
          }
          for (const goal of targets) {
            const pursuit = goal.kind === 'pursuit';
            const deadline = goal.deadline ?? 65;
            const plan = this._planNpcResponse(polity, capital, goal, Math.max(12, Math.ceil(goal.defense * 1.35)),
              deadline, { allowVassals: true });
            const men = plan.reduce((sum, entry) => sum + entry.men, 0);
            if (men < Math.max(12, Math.ceil(goal.defense * 1.06))) continue;
            const due = sim.totalDays + (pursuit ? deadline + 3 : Math.max(...plan.map((entry) => entry.eta)) + 12);
            this._dispatchNpcResponse(plan, { id: `npc_punitive_${polity}_${sim.totalDays}`, kind: goal.kind,
              polity, campId, raiderId: goal.raiderId, dest: goal.provId, due });
            threat.lastDispatch = sim.totalDays;
            busy.add(polity);
            sim.pushEvent(`【诸侯讨伐】${capital.name}出兵 ${men} 人${pursuit ? '追截掠队' : `讨伐【${camp.name}】`}。`);
            break;
          }
          if (busy.has(polity)) break;
        }
      }
    }

    _nomadCampDefense(camp) {
      const home = Math.max(0, camp.troops - this._getNomadDeployedMen(camp));
      return Math.max(4, Math.round(home * 0.68));
    }

    _finishNpcResponse(unit) {
      const order = unit.nomadResponse;
      if (order.state === 'return') return;
      if (order.patrol) {
        delete unit.nomadResponse;
        unit.path = [];
        this._assignNextPatrolPath(unit);
        return;
      }
      order.state = 'return';
      order.returnUntil = this.sim.totalDays + 85;
      unit.pursuitTargetId = null;
      unit.path = [];
      unit.stepProgress = 0;
    }

    _breachNomadCamp(camp, force) {
      const sim = this.sim;
      const stock = sim.ensureNomadStock(camp);
      const loss = Math.min(Math.max(0, camp.troops - this._getNomadDeployedMen(camp)), Math.ceil(force * 0.35));
      camp.troops -= loss;
      const fled = sim.releaseNomadRefugees(camp, Math.round(camp.households * 0.50), '营寨失守', true);
      const viable = camp.households >= 7 && camp.troops - this._getNomadDeployedMen(camp) >= Math.max(5, Math.ceil(camp.households * 0.10))
        && stock.grain >= sim.getNomadGrainNeed(camp);
      if (viable) {
        camp.suppressedUntilDay = sim.totalDays + 260;
      } else {
        sim.releaseNomadRefugees(camp, camp.households, '余众散营', true);
        Object.assign(camp, { cleared: true, initialHostile: false, troops: 0 });
        sim.releaseClearedNomadCampTile?.(camp);
      }
      for (const records of Object.values(sim.npcNomadThreats)) {
        if (records[camp.id]) records[camp.id].score = 0;
      }
      sim.pushEvent(`【营寨失守】${camp.name}有 ${fled} 户先行出走，${viable ? '余众暂守原营' : '残营无法自持，余户散去'}。`);
    }

    _stepNpcResponses() {
      const sim = this.sim;
      const groups = new Map();
      for (const unit of this.actors.slice()) {
        const order = unit.nomadResponse;
        if (!order || this.isActorInCombat(unit.id)) continue;
        const home = sim.settlementById.get(unit.sourceSettlementId);
        if (!home || home.is_reserved_slot || (order.originUid && home.entityUid !== order.originUid)
          || sim.getPolityKeyForSettlement(home) !== order.polity) {
          if (order.patrol) this._finishNpcResponse(unit);
          else this._removeActor(unit.id);
          continue;
        }
        if (!order.patrol) order.grain = Math.max(0, order.grain - unit.hp * 0.023);
        if (order.state === 'return') {
          if (unit.provId === home.anchor_id) {
            const refund = Math.floor(order.grain || 0);
            if (order.isMusteredCorps && order.originBreakdown && refund > 0) {
              const entries = Object.entries(order.originBreakdown).filter(([, v]) => (Number(v) || 0) > 0);
              const tot = Math.max(1, entries.reduce((s, [, v]) => s + Number(v), 0));
              for (const [sid, v] of entries) {
                const src = sim.settlementById.get(sid);
                if (src && !src.is_reserved_slot && src.owner !== 'player') {
                  sim.ensureSettlementStock(src).grain += Math.floor((refund * Number(v)) / tot);
                }
              }
            } else {
              sim.ensureSettlementStock(home).grain += refund;
            }
            this._removeActor(unit.id);
          } else if (sim.totalDays >= order.returnUntil) {
            sim.pushEvent(`【归途断绝】${unit.name}久困在外，余众散去。`);
            this._removeActor(unit.id);
          } else if (!unit.path.length || sim.provById.get(unit.path[0])?.isFloodedNow) {
            unit.path = this._npcResponseRoute(unit.provId, home.anchor_id) || [];
          }
          continue;
        }
        if (order.isTownDefense || order.kind === 'town_defense') {
          const cbAtDest = this.getCombatAtProv(order.dest);
          if (unit.provId === order.dest && cbAtDest && !this.isActorInCombat(unit.id)) {
            this._joinExistingCombat(cbAtDest, unit, false, cbAtDest.historicalWarId || null);
            continue;
          }
          if (order.isCapitalEmergency) {
            // 主城紧急保城军由 _stepCapitalEmergencies 统一管理解甲与回城
            if (!unit.dutyTask?.isSortie && unit.provId !== order.dest && (!unit.path.length || sim.provById.get(unit.path[0])?.isFloodedNow)) {
              unit.path = this._npcResponseRoute(unit.provId, order.dest) || [];
            }
            continue;
          }
          const threatStillActive = Boolean(
            cbAtDest
            || this.actors.some((e) => (
              e && (e.hp ?? 0) > 0
              && (e.id === order.attackerId || e.targetAttackSettlementId === order.targetSiteId || e.targetSettlementId === order.targetSiteId || e.assignedTargetId === order.targetSiteId)
            ))
          );
          if ((!order.patrol && order.grain <= 0) || (!threatStillActive && sim.totalDays > order.due)) {
            this._finishNpcResponse(unit);
            continue;
          }
          if (unit.provId !== order.dest && (!unit.path.length || sim.provById.get(unit.path[0])?.isFloodedNow)) {
            unit.path = this._npcResponseRoute(unit.provId, order.dest) || [];
          }
          continue;
        }
        const expedition = order.kind === 'relief' && sim.nomadExpeditions.find((entry) => entry.id === order.id);
        if ((!expedition && sim.totalDays > order.due) || (!order.patrol && order.grain <= 0)
          || (order.kind === 'relief' && !expedition)) {
          this._finishNpcResponse(unit);
          continue;
        }
        if (order.kind === 'relief') {
          if (unit.provId !== order.dest && !unit.path.length) unit.path = this._npcResponseRoute(unit.provId, order.dest) || [];
          continue;
        }
        if (!groups.has(order.id)) groups.set(order.id, []);
        groups.get(order.id).push(unit);
      }
      for (const units of groups.values()) {
        const order = units[0].nomadResponse;
        const camp = sim.nomadCamps.find((c) => c.id === order.campId && !c.cleared);
        const target = order.raiderId && this.actors.find((a) => a.id === order.raiderId && a.hp > 0);
        if (!camp || (order.kind === 'pursuit' && (!target || target.provId === camp.anchor_id))) {
          units.forEach((a) => this._finishNpcResponse(a));
          continue;
        }
        const dest = target?.path.includes(order.dest) ? order.dest : target?.provId || camp.anchor_id;
        for (const a of units) if (a.provId !== dest && (a.path.at(-1) !== dest || sim.provById.get(a.path[0])?.isFloodedNow)) {
          a.path = this._npcResponseRoute(a.provId, dest) || [];
        }
        const contact = target?.provId || camp.anchor_id;
        if (this.getCombatAtProv(contact)) continue;
        const arrived = units.filter((a) => a.provId === contact);
        const power = arrived.reduce((sum, a) => sum + a.hp, 0);
        const defense = target ? target.hp : this._nomadCampDefense(camp);
        if (power < Math.max(12, Math.ceil(defense * 1.03))) continue;
        const losses = Math.ceil(defense * (target ? 0.22 : 0.32));
        for (const unit of arrived) {
          unit.hp = Math.max(1, unit.hp - Math.floor(losses * unit.hp / power));
        }
        if (target) {
          target.hp = 0;
          const capital = sim.getPolityCapital(order.polity);
          if (capital && target.carryingLoot) {
            const stock = sim.ensureSettlementStock(capital);
            stock.grain += target.carryingLoot.grain || 0;
            stock.wealth += target.carryingLoot.wealth || 0;
          }
          this._removeActor(target.id);
          sim.pushEvent(`【截剿告捷】${arrived[0].name}击溃${target.name}。`);
        } else {
          this._breachNomadCamp(camp, power);
        }
        units.forEach((a) => this._finishNpcResponse(a));
      }
    }

    _stepAiVsAiCombats() {
      const nowDay = this.sim.totalDays || 1;
      const townUnits = this.actors.filter((u) => (
        (u.hp ?? 0) > 0
        && !u.deployedInCombatId
        && !this.isActorInCombat(u.id)
        && (u.role === 'patrol' || u.role === 'town_purge')
        && !u.nomadResponse
      ));
      for (const u of townUnits) {
        if (!this.actors.includes(u) || (u.hp ?? 0) <= 0) continue;
        if (this.getCombatAtProv(u.provId)) continue;
        const home = this.sim.settlementById.get(u.sourceSettlementId);
        const legacyTown = (u.faction === 'jieyi' || u.faction === 'quwo') && !this.sim.isFactionHostile(u.faction);
        const enemies = this.actors.filter((e) => (
          (e.hp ?? 0) > 0
          && !e.deployedInCombatId
          && !this.isActorInCombat(e.id)
          && e.provId === u.provId
          && ((e.role === 'roaming_bandit' && home && !home.is_reserved_slot && this._banditPolity(home) !== 'player' &&
            (e.banditTruces[this._banditPolity(home)] || 0) <= nowDay) ||
            (legacyTown && (e.role === 'nomad_raider' || e.role === 'bandit_raider' || (e.role === 'hostile' && e.faction === 'di_tribes'))))
        ));
        const enemy = enemies.find((e) => e.role === 'roaming_bandit') || enemies[0];
        if (enemy) {

          const roamingBandit = enemy.role === 'roaming_bandit';
          const townFormation = this._formationStats({ player: u }, 'player');
          const enemyFormation = this._formationStats({ enemy }, 'enemy');
          const townAttack = this._formationAttack(townFormation, {}, 20);
          const enemyAttack = this._formationAttack(enemyFormation, {}, 18);
          const hit = (actor, defense, attack, rate, minimum) => {
            const sum = attack.normal + attack.flank;
            const raw = sum ? Math.max(minimum, Math.round(sum * rate / 6)) : 0;
            const prior = actor.formationSkirmish;
            const active = prior && prior.day >= nowDay - 1;
            defense.front.remainder = active ? prior.frontDamageRemainder : 0;
            defense.back.remainder = active ? prior.backDamageRemainder : 0;
            const result = this.resolveFormationDamage(defense.front, defense.back,
              sum ? raw * attack.normal / sum : 0, sum ? raw * attack.flank / sum : 0);
            actor.formationSkirmish = { day: nowDay, frontDamageRemainder: result.remF, backDamageRemainder: result.remB };
            actor.hp -= result.lossF + result.lossB;
            if (actor.archerCount) actor.archerCount = Math.max(0, actor.archerCount - result.lossB);
            return result.lossF + result.lossB;
          };
          const townMen = u.hp;
          const uDmg = hit(enemy, enemyFormation, townAttack, 0.09, 2);
          hit(u, townFormation, enemyAttack, 0.06, 1);
          if (roamingBandit) {
            const regularMen = REGULAR_UNIT_KEYS.has(u.unitKey) ? townMen : 0;
            const militiaMen = u.unitKey === 'unit_militia_wood' ? townFormation.front.hp : 0;
            const moraleLoss = Math.max(1, Math.floor(uDmg * (regularMen ? 1.2 : 0.65))) +
              this._getBanditMoraleShock(regularMen, militiaMen) + townFormation.back.hp * 0.25;
            enemy.morale = Math.max(0, Number((Math.min(ROAMING_BANDIT_MORALE, enemy.morale ?? ROAMING_BANDIT_MORALE) -
              moraleLoss).toFixed(2)));
          }
          if (enemy.hp <= 0 || (roamingBandit && enemy.morale === 0)) {
            const townId = u.sourceSettlementId || (u.faction === 'quwo' ? 'town_quwo' : 'cap_jieyi');
            const town = this.sim.settlementById.get(townId);
            if (town && enemy.carryingLoot) {
              const tSt = this.sim.ensureSettlementStock(town);
              if (tSt) {
                tSt.grain += Math.max(0, Math.round(enemy.carryingLoot.grain || 0));
                tSt.wealth += Math.max(0, Math.round(enemy.carryingLoot.wealth || 0));
              }
            }
            if (enemy.sourceCampId) {
              const camp = (this.sim.nomadCamps || []).find((c) => c.id === enemy.sourceCampId);
              if (camp) {
                camp.suppressedUntilDay = Math.max(camp.suppressedUntilDay || 0, nowDay + 120);
                if (!enemy.nomadDeployed) {
                  camp.troops = Math.max(8, (camp.troops || 20) - Math.min(6, Math.max(1, (camp.troops || 20) - 8)));
                }
              }
            }
            if (this.sim.townFrontierState?.[townId]) {
              this.sim.townFrontierState[townId].threat = Math.max(0, (this.sim.townFrontierState[townId].threat || 0) - 2);
            }
            const provName = this.sim.provById.get(u.provId)?.name || '荒野';
            this.sim.pushEvent(`【官军截剿告捷】${u.name} 于【${provName}】击溃【${enemy.name}】${enemy.carryingLoot ? '，夺回所掠粮财' : ''}！`);
            this._removeActor(enemy.id);
            if (u.hp > 0) {
              if (u.role === 'patrol') {
                u.pursuitTargetId = null;
                this._assignNextPatrolPath(u);
              } else if (u.role === 'town_purge') {
                u.pursuitTargetId = null;
              }
            }
          }
          if (u.hp <= 0) {
            this.sim.pushEvent(`【官军受挫退守】${u.name} 遭【${enemy.name}】击溃退回整备！`);
            this._recordStandingPatrolLoss(u);
            this._removeActor(u.id);
          }
          continue;
        }

        // 清剿军抵达目标蛮族营地后的围营清剿回合
        if (u.role === 'town_purge' && u.purgeState === 'advancing') {
          const camp = (this.sim.nomadCamps || []).find((c) => c.id === u.targetCampId);
          const townId = u.homeSettlementId || u.sourceSettlementId || 'cap_jieyi';
          const town = this.sim.settlementById.get(townId);
          if (!camp || !town || town.is_reserved_slot) {
            u.purgeState = 'returning';
            continue;
          }
          if (u.provId === camp.anchor_id) {
            u.path = [];
            u.purgeSiegeDays = (u.purgeSiegeDays || 0) + 1;
            const homeTroops = Math.max(0, camp.troops - this._getNomadDeployedMen(camp));
            const campGarrison = Math.max(1, Math.min(camp.tier >= 3 ? 230 : 80, Math.round(homeTroops * 0.6)));
            const uLoss = Math.max(1, Math.round(campGarrison * 0.14));
            const campLoss = Math.max(2, Math.round(u.hp * 0.28));
            const campFloor = (camp.tier || 2) >= 3 ? 45 : 10;
            u.hp = Math.max(0, u.hp - uLoss);
            camp.troops -= Math.min(homeTroops, campLoss);
            if (u.hp <= 0) {
              this.sim.pushEvent(`【北伐受挫】${town.name}清剿偏师力战失利于【${camp.name}】营前。`);
              this._removeActor(u.id);
              continue;
            }
            if (homeTroops <= campFloor || (u.purgeSiegeDays >= 4 && campGarrison <= u.hp * 1.4)) {
              camp.suppressedUntilDay = nowDay + 300;
              const cSt = this.sim.ensureNomadStock(camp);
              const tSt = this.sim.ensureSettlementStock(town);
              if (cSt && tSt) {
                const takeG = Math.min(Math.round((cSt.grain || 0) * 0.40), 50);
                const takeW = Math.min(Math.round((cSt.wealth || 0) * 0.40), 40);
                cSt.grain = Math.max(0, (cSt.grain || 0) - takeG);
                cSt.wealth = Math.max(0, (cSt.wealth || 0) - takeW);
                tSt.grain += takeG;
                tSt.wealth += takeW;
              }
              if (this.sim.townFrontierState?.[townId]) {
                this.sim.townFrontierState[townId].threat = 0;
                this.sim.townFrontierState[townId].offendingCampId = null;
              }
              u.purgeState = 'returning';
              u.path = this.findPathAStar(u.provId, town.anchor_id, false);
              this._updateActorFacing(u);
              this.sim.pushEvent(`【北漠清剿大捷】${town.name}远征军攻破【${camp.name}】大营，重创敌骑（余 ${camp.troops} 骑）使其远遁蛰伏！`);
            }
          }
        }
      }
    }

    _syncCachedTroopCounts() {
      let player = 0;
      let jieyi = 0;
      let quwo = 0;
      for (const a of this.actors) {
        if ((a.hp ?? 0) <= 0) continue;
        if (a.faction === 'player' && a.role === 'player_army') {
          player += Math.max(0, Math.round(a.hp || 0));
        } else if (a.faction === 'jieyi' && (a.role === 'patrol' || a.role === 'hostile')) {
          jieyi += Math.max(0, Math.round(a.hp || 0));
        } else if (a.faction === 'quwo' && (a.role === 'patrol' || a.role === 'hostile')) {
          quwo += Math.max(0, Math.round(a.hp || 0));
        }
      }
      this.sim.cachedTroopCounts = { player, jieyi, quwo };
      return this.sim.cachedTroopCounts;
    }


    _getDiplomaticAggressor(actor) {
      if (!actor || actor.faction === 'player' || actor.faction === 'neutral_report') return null;
      const sim = this.sim;
      const origin = sim.settlementById.get(actor.sourceSettlementId || actor.homeSettlementId || actor.ownerVillageId);
      if (sim.isDiplomaticNpc(origin)) return sim.getSuzerainSettlement(origin) || origin;
      if (actor.faction === 'neutral' || !actor.faction) return null;
      const seats = sim.settlements.filter((s) => sim.isDiplomaticNpc(s) && s.owner === actor.faction && !s.protectorId && !s.suzerainSettlementId);
      return seats.sort((a, b) => b.tier - a.tier || b.households - a.households)[0] || null;
    }

    getProtectedAttackNotice() {
      return this.sim.pendingProtectedAttackState.find((item) => item.status === 'notice') || null;
    }

    _notifyProtectedAttack(incident) {
      incident.status = 'notice';
      this.sim.setSpeed(0);
      this.audio?.play('alarm');
    }

    _startProtectedAttack(village, actor, aggressor) {
      const sim = this.sim;
      const incident = {
        id: `${village.entityUid || village.id}:${aggressor.entityUid || aggressor.id}:${sim.totalDays}`,
        villageId: village.id,
        villageName: village.name,
        villageUid: village.entityUid || village.id,
        aggressorId: aggressor.id,
        aggressorName: aggressor.name,
        aggressorUid: aggressor.entityUid || aggressor.id,
        aggressorOwner: aggressor.owner,
        status: 'travel',
        startedDay: sim.totalDays,
        scoutId: null,
      };
      sim.pendingProtectedAttackState.push(incident);
      if (sim.isVisible(actor.provId) || village.tiles.some((tile) => sim.isVisible(tile))) {
        this._notifyProtectedAttack(incident);
        return incident;
      }
      const scout = {
        id: `protection_scout_${incident.id}`, name: `${village.name}报信猎户`, faction: 'neutral_report',
        role: 'hunter_scout', scoutState: 'reporting_town', reportBadge: '报', protectedReportId: incident.id,
        unitKey: 'unit_militia_wood', spriteType: 'unit_militia_wood', homeSettlementId: village.id,
        provId: village.anchor_id, hp: 4, maxHp: 4, morale: 75, maxMorale: 75,
        facing: 1, path: [], stepProgress: 0,
      };
      incident.scoutId = scout.id;
      this.actors.push(scout);
      this._routeProtectedScout(scout);
      return incident;
    }

    _routeProtectedScout(scout) {
      let nearest = null;
      for (const town of this.sim.getPlayerSeats()) {
        const path = this.findPathAStar(scout.provId, town.anchor_id);
        if (scout.provId !== town.anchor_id && path.length === 0) continue;
        if (!nearest || path.length < nearest.path.length) nearest = { town, path };
      }
      scout.protectedReportTownId = nearest?.town.id || null;
      scout.path = nearest?.path || [];
      this._updateActorFacing(scout);
    }

    _stepProtectedScout(scout) {
      const sim = this.sim;
      const incident = sim.pendingProtectedAttackState.find((item) => item.id === scout.protectedReportId && item.status === 'travel');
      if (!incident || sim.totalDays - incident.startedDay >= 180) {
        sim.pendingProtectedAttackState = sim.pendingProtectedAttackState.filter((item) => item.id !== scout.protectedReportId);
        this._removeActor(scout.id);
        return false;
      }
      const town = sim.settlementById.get(scout.protectedReportTownId);
      if (town && !town.is_reserved_slot && town.owner === 'player' && town.tier >= 4 && scout.provId === town.anchor_id) {
        this._removeActor(scout.id);
        this._notifyProtectedAttack(incident);
        return false;
      }
      const intercept = this.actors.some((a) => {
        if (a === scout || a.hp <= 0 || a.protectedRetreatSettlementId || a.provId !== scout.provId ||
            !['hostile', 'patrol', 'village_defender'].includes(a.role)) return false;
        const origin = this._getDiplomaticAggressor(a);
        return (origin?.entityUid || origin?.id) === incident.aggressorUid;
      });
      if (intercept) {
        this._removeActor(scout.id);
        if (sim.isVisible(scout.provId)) this._notifyProtectedAttack(incident);
        else sim.pendingProtectedAttackState = sim.pendingProtectedAttackState.filter((item) => item.id !== incident.id);
        return false;
      }
      if (!town || town.is_reserved_slot || town.owner !== 'player' || town.tier < 4 || !scout.path.length) {
        this._routeProtectedScout(scout);
      }
      return true;
    }

    _checkProtectedRaid(actor) {
      if (!actor.targetSettlementId || actor.faction === 'player' || actor.hp <= 0 ||
          !(actor.role === 'hostile' || actor.role === 'patrol' || actor.isPunitiveExpedition)) return false;
      const sim = this.sim;
      const village = sim.settlementById.get(actor.targetSettlementId);
      if (!sim.isPlayerNominal(village)) return false;
      const aggressor = this._getDiplomaticAggressor(actor);
      if (!aggressor || sim.getAllianceTruceDays(aggressor) > 0) return false;
      const nearVillage = village.tiles.includes(actor.provId) || sim.provById.get(actor.provId)?.neighbors.some((edge) => edge.id === village.anchor_id);
      if (nearVillage && actor.protectedRaidVillageUid !== (village.entityUid || village.id)) {
        const sibling = this.actors.find((a) => a !== actor && a.targetSettlementId === village.id
          && a.protectedRaidVillageUid === (village.entityUid || village.id) && this._getDiplomaticAggressor(a) === aggressor);
        const inProgress = sim.pendingProtectedAttackState.find((item) => item.villageUid === (village.entityUid || village.id)
          && item.aggressorUid === (aggressor.entityUid || aggressor.id));
        const incident = sibling ? null : (inProgress || this._startProtectedAttack(village, actor, aggressor));
        actor.protectedRaidVillageUid = village.entityUid || village.id;
        actor.protectedRaidIncidentId = sibling?.protectedRaidIncidentId || incident?.id || null;
        if (this.getProtectedAttackNotice()) return true;
      }
      if (actor.provId !== village.anchor_id) {
        if (!actor.path.length) actor.path = this.findPathAStar(actor.provId, village.anchor_id, Boolean(actor.chariot));
        return false;
      }
      if (this._interceptProtectedRaid(actor, village)) {
        if (actor.hp <= 0) this._removeActor(actor.id);
        else this._withdrawProtectedRaid(actor, aggressor);
        return false;
      }
      const stock = sim.ensureSettlementStock(village);
      stock.grain -= Math.min(stock.grain, 35);
      stock.wealth -= Math.min(stock.wealth, 15);
      sim.recordNpcBattleLoss(village);
      this._withdrawProtectedRaid(actor, aggressor);
      return false;
    }

    _withdrawProtectedRaid(actor, aggressor) {
      actor.targetSettlementId = null;
      actor.stepProgress = 0;
      actor.protectedRetreatSettlementId = aggressor.id;
      actor.path = this.findPathAStar(actor.provId, aggressor.anchor_id, Boolean(actor.chariot));
      this._updateActorFacing(actor);
    }

    _finishProtectedRetreat(actor) {
      if (!actor.protectedRetreatSettlementId) return false;
      const home = this.sim.settlementById.get(actor.protectedRetreatSettlementId);
      if (home && !home.is_reserved_slot && actor.provId !== home.anchor_id) {
        if (!actor.path.length) actor.path = this.findPathAStar(actor.provId, home.anchor_id, Boolean(actor.chariot));
        if (actor.path.length) return false;
      }
      if (Array.isArray(actor.patrolTargets) && actor.patrolTargets.length > 1) {
        actor.protectedRetreatSettlementId = null;
        actor.role = 'patrol';
        actor.isPunitiveExpedition = false;
        actor.threatAlerted = false;
        this._assignNextPatrolPath(actor);
      } else {
        this._removeActor(actor.id);
      }
      return true;
    }

    getProtectedAttackDemand(incident) {
      const aggressor = this.sim.settlementById.get(incident?.aggressorId);
      const size = Math.max(0, aggressor?.households || 0);
      return { wealth: Math.min(180, 80 + Math.floor(size * 0.35)), grain: Math.min(220, 100 + Math.floor(size * 0.45)) };
    }

    resolveProtectedAttack(choice) {
      const incident = this.getProtectedAttackNotice();
      if (!incident || !['demand', 'claim'].includes(choice)) return { ok: false, msg: '当前无待定的庇护告急。' };
      const sim = this.sim;
      sim.pendingProtectedAttackState = sim.pendingProtectedAttackState.filter((item) => item.id !== incident.id);
      const aggressor = sim.settlementById.get(incident.aggressorId);
      if (!sim.isDiplomaticNpc(aggressor) || (aggressor.entityUid || aggressor.id) !== incident.aggressorUid || aggressor.owner !== incident.aggressorOwner) {
        return { ok: false, msg: '原进攻方已失去外交主体资格。' };
      }
      const { wealth, grain } = this.getProtectedAttackDemand(incident);
      if (choice === 'demand') {
        const force = sim.getFactionPowerComparison(aggressor.id);
        const otherFront = this.actors.some((a) => a.protectedRaidIncidentId !== incident.id && a.targetSettlementId
          && ['hostile', 'patrol'].includes(a.role) && this._getDiplomaticAggressor(a) === aggressor
          && a.targetSettlementId !== incident.villageId && a.hp > 0);
        const stock = sim.ensureSettlementStock(aggressor);
        if ((force.aiPower < force.playerPower || otherFront) && stock.wealth >= wealth && stock.grain >= grain) {
          stock.wealth -= wealth;
          stock.grain -= grain;
          sim.resources.wealth += wealth;
          sim.resources.grain += grain;
          for (const a of this.actors) {
            if (a.targetSettlementId === incident.villageId && this._getDiplomaticAggressor(a) === aggressor) {
              this._withdrawProtectedRaid(a, aggressor);
            }
          }
          const msg = `${aggressor.name}交付 ${wealth} 财、${grain} 粮，并撤出对${incident.villageName}的进攻。`;
          sim.pushEvent(`【庇护索偿】${msg}`);
          return { ok: true, paid: true, wealth, grain, aggressorId: aggressor.id, msg };
        }
        sim.grantCasusBelli(aggressor.id, '拒绝赔偿庇护村', 360, 'protected_attack');
      } else {
        sim.grantCasusBelli(aggressor.id, '问罪犯庇之师', 540, 'protected_attack');
        sim.adjustSettlementRelScore(aggressor.id, -40);
        for (const subject of sim.settlements) {
          if (subject.owner === 'player' && subject.id !== sim.playerSettlementId && (subject.isVassal || subject.isKinBranch)) {
            subject.vassalLoyalty = Math.min(100, (subject.vassalLoyalty ?? 72) + 5);
          } else if (sim.isPlayerNominal(subject)) {
            sim.adjustSettlementRelScore(subject.id, 5);
          }
        }
      }
      const days = choice === 'claim' ? 540 : 360;
      const msg = `${choice === 'claim' ? '问罪' : '对方拒赔'}，获得对${aggressor.name}的 ${days} 日正当宣称。`;
      sim.pushEvent(`【庇护告急】${msg}`);
      return { ok: true, paid: false, days, aggressorId: aggressor.id, msg };
    }

    dispatchAiSuzerainExpedition(info) {
      if (!info) return [];
      const suzId = info.suzerainId || 'cap_jieyi';
      const suz = this.sim.settlementById.get(suzId);
      if (!suz || suz.is_reserved_slot || suz.owner === 'player') return [];
      const isZhouRoyal = Boolean(info.isZhouRoyalPunitive || info.cbSource === 'zhou_royal');
      const playerMain = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const zState = isZhouRoyal ? this.sim.evaluateZhouRoyalCampaignState(this) : null;
      let zhouMissionPhase = isZhouRoyal ? (info.zhouMissionPhase || zState?.phase || 'defend_royal') : null;
      let target = info.targetSettlementId ? this.sim.settlementById.get(info.targetSettlementId) : null;
      if (isZhouRoyal) {
        if (zhouMissionPhase === 'defend_royal' || zhouMissionPhase === 'hold_royal') {
          target = zState?.primaryRoyalAnchorSite || target || this.sim.settlementById.get('town_henei');
        } else {
          target = playerMain || target;
        }
      } else if (!target || target.is_reserved_slot || (target.owner !== 'player' && !this.sim.isPlayerNominal(target))) {
        target = playerMain;
      }
      if (!target || target.is_reserved_slot) return [];

      const factionKey = info.faction || (suzId === 'cap_jieyi' ? 'jieyi' : (suzId === 'town_quwo' ? 'quwo' : suz.owner));
      // 同一诸侯同时只发起一场出境讨伐（除非显式强制）
      if (!info.force) {
        const hasActiveOutbound = this.actors.some((a) => (
          a && a.isPunitiveExpedition && !a.rallyWithdrawing && (a.hp ?? 0) > 0
          && (a.faction === factionKey || a.sourceSettlementId === suz.id)
        ));
        if (hasActiveOutbound) return [];
      }

      let routeToTarget = this.findPathAStar(suz.anchor_id, target.anchor_id, false);
      if (suz.anchor_id !== target.anchor_id && (!routeToTarget || routeToTarget.length === 0)) {
        if (isZhouRoyal) this.sim.recordZhouRoyalOutcome('route_blocked', { reason: `${suz.name}赴靶路线不通` });
        return [];
      }

      // 王命出境讨伐时，若本国兵粮不足以远征，则改派守王畿/护路，不盲目孤军出境
      if (isZhouRoyal && (zhouMissionPhase === 'expedition_culprit' || zhouMissionPhase === 'coalition_rally')) {
        const stStock = this.sim.ensureSettlementStock(suz);
        const stFloor = Math.max(12, Math.ceil(this.sim.getSettlementGrainRationPerSeason(suz) * 0.55));
        const hasSurplusGrain = (stStock.grain || 0) > stFloor + 20;
        const capEst = Math.max(0, this.sim.getSettlementMaxArmyCap(suz) - this._getSettlementHomeReserveFloor(suz) - this.getDeployedMenForSettlement(suz.id));
        if (!info.force && (!hasSurplusGrain || capEst < 12)) {
          zhouMissionPhase = 'defend_royal';
          target = zState?.primaryRoyalAnchorSite || this.sim.settlementById.get('town_henei') || target;
          routeToTarget = this.findPathAStar(suz.anchor_id, target.anchor_id, false);
          if (suz.anchor_id !== target.anchor_id && (!routeToTarget || routeToTarget.length === 0)) return [];
        }
      }

      const dispatched = [];
      const standingIds = suzId === 'cap_jieyi'
        ? ['ai_jieyi_chariot', 'ai_jieyi_patrol']
        : (suzId === 'town_quwo' ? ['ai_quwo_patrol'] : []);

      for (const uid of standingIds) {
        const u = this.actors.find((a) => a.id === uid && (a.hp ?? 0) > 0 && !this.isActorInCombat(a.id) && !this.isActorDutyOccupied(a));
        if (!u) continue;
        u.role = 'hostile';
        u.threatAlerted = true;
        u.isPunitiveExpedition = true;
        u.sourceSettlementId = suz.id;
        u.protectedRaidVillageUid = null;
        u.protectedRaidIncidentId = null;
        u.protectedRetreatSettlementId = null;
        u.targetSettlementId = target.id;
        u.path = this.findPathAStar(u.provId, target.anchor_id, Boolean(u.chariot));
        u.stepProgress = 0;
        this._updateActorFacing(u);
        if ((suz.tier || 1) >= 3 && u.archerCount == null) u.archerCount = Math.floor(u.hp * 0.25);
        dispatched.push(u);
      }

      if (dispatched.length === 0) {
        const suzCd = !info.ignoreCooldown ? this.sim.getSettlementDraftCooldown(suz.id) : { onCooldown: false };
        if (suzCd.onCooldown) {
          return [];
        }
        const isJieyi = suzId === 'cap_jieyi';
        const useChariot = isJieyi;
        const cap = Math.max(22, this.sim.getSettlementMaxArmyCap(suz));
        const reserve = this._getSettlementHomeReserveFloor(suz);
        const deployableMain = Math.max(0, cap - reserve - this.getDeployedMenForSettlement(suz.id));
        const hp = Number.isFinite(info.overrideMainHp)
          ? Math.max(10, Math.round(info.overrideMainHp))
          : Math.max(isJieyi ? 30 : 22, Math.min(Math.max(90, deployableMain), Math.round(cap * 0.45)));
        const unit = {
          id: `${factionKey}_punitive_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}`,
          name: isJieyi ? '解邑亲卫战车' : (suzId === 'town_quwo' ? '曲沃讨伐精锐' : `${suz.name}讨伐军`),
          faction: factionKey,
          role: 'hostile',
          sourceSettlementId: suz.id,
          unitKey: useChariot ? 'unit_chariot_town' : 'unit_inf_bronze',
          spriteType: useChariot ? 'unit_chariot' : 'unit_inf_bronze',
          provId: suz.anchor_id,
          hp,
          maxHp: hp,
          archerCount: (suz.tier || 1) >= 3 ? Math.floor(hp * 0.25) : 0,
          morale: 88,
          maxMorale: 88,
          chariot: useChariot,
          ambush: false,
          ambushDaysLeft: 0,
          ambushMoving: false,
          facing: -1,
          threatAlerted: true,
          isPunitiveExpedition: true,
          targetSettlementId: target.id,
          path: this.findPathAStar(suz.anchor_id, target.anchor_id, useChariot),
          stepProgress: 0,
        };
        this._updateActorFacing(unit);
        this.actors.push(unit);
        dispatched.push(unit);
        this.sim.recordSettlementDraftSuccess(suz.id);
      }

      // 主邑拨付随军出发粮（留足本邑底粮）
      const suzStock = this.sim.ensureSettlementStock(suz);
      const suzGrainFloor = Math.max(12, Math.ceil(this.sim.getSettlementGrainRationPerSeason(suz) * 0.55));
      for (const u of dispatched) {
        const wantGrain = Math.max(12, Math.ceil((u.hp || 20) * 0.8));
        const draw = Math.min(wantGrain, Math.max(0, (suzStock.grain || 0) - suzGrainFloor));
        suzStock.grain = Math.max(0, (suzStock.grain || 0) - draw);
        u.marchGrain = Math.max(draw, Math.ceil((u.hp || 20) * 0.45));
      }

      const mainMen = dispatched.reduce((sum, u) => sum + Math.max(0, Math.round(u.hp || 0)), 0);
      for (const u of dispatched) {
        if (isZhouRoyal) {
          u.isZhouRoyalPunitive = true;
          u.zhouMissionPhase = zhouMissionPhase;
          u.zhouFinalTargetId = playerMain?.id || target.id;
          u.zhouCoalitionRally = Boolean(info.useCoalition || zState?.useCoalitionNext);
          u.jointAttackWindowStart = info.jointAttackWindowStart || null;
        }
      }
      // 征召直属邑与附庸于宗主城下会师，会师上限按实际可调兵力分段线性计算
      const vassalUnits = this._rallySuzerainVassals(suz, target.anchor_id, factionKey, {
        rallyAtSuzerain: true,
        finalTargetId: target.id,
        finalTargetUid: target.entityUid,
        targetName: target.name,
        mainMen,
        overrideDeployableMen: info.overrideDeployableMen,
        jointWindowId: info.jointWindowId || null,
      });
      const forceCoalitionRally = Boolean(isZhouRoyal && (info.useCoalition || zState?.useCoalitionNext));
      if (vassalUnits.length > 0 || Number.isFinite(info.overrideDeployableMen) || forceCoalitionRally) {
        const totalDeployable = Number.isFinite(info.overrideDeployableMen)
          ? Math.max(1, Math.round(info.overrideDeployableMen))
          : mainMen + vassalUnits.reduce((sum, v) => sum + Math.max(0, Math.round(v.hp || 0)), 0);
        const rallyMaxDays = this.sim.computePunitiveRallyDays(totalDeployable);
        const nowDay = this.sim.totalDays || 1;
        const rallyId = vassalUnits[0]?.rallyId || `rally_${suz.id}_${nowDay}_${this.sim.random().toString(36).slice(2, 5)}`;
        const deadlineDay = nowDay + rallyMaxDays;
        const targetSpec = this._getSiegeGarrisonSpec(target);
        const requiredLaunchMen = Number.isFinite(info.requiredLaunchMen)
          ? Math.max(10, Math.round(info.requiredLaunchMen))
          : Math.min(totalDeployable, Math.max(20, Math.round((targetSpec?.expectedHp || 30) * 1.05)));
        for (const u of [...dispatched, ...vassalUnits]) {
          u.rallyId = rallyId;
          u.rallySuzerainId = suz.id;
          u.rallyAnchorId = suz.anchor_id;
          u.rallyStartDay = nowDay;
          u.rallyDeadlineDay = deadlineDay;
          u.rallyMaxDays = rallyMaxDays;
          u.rallyFinalTargetId = target.id;
          u.rallyFinalTargetUid = target.entityUid || null;
          u.rallyRequiredMen = requiredLaunchMen;
          u.rallyJointWindowId = info.jointWindowId || null;
          u.rallyStopSummoning = false;
          if (isZhouRoyal) {
            u.isZhouRoyalPunitive = true;
            u.zhouMissionPhase = zhouMissionPhase;
            u.zhouFinalTargetId = playerMain?.id || target.id;
            u.zhouCoalitionRally = forceCoalitionRally;
          }
          this.assignActorDutyTask(u, { type: 'rally', taskId: rallyId, originId: u.sourceSettlementId || suz.id, men: u.hp });
        }
        for (const u of dispatched) {
          if (u.provId !== suz.anchor_id) {
            u.path = this.findPathAStar(u.provId, suz.anchor_id, Boolean(u.chariot), { maxExpand: 900 });
            u.stepProgress = 0;
          } else {
            u.path = [];
            u.stepProgress = 0;
          }
          u.rallyHolding = u.provId === suz.anchor_id;
        }
        dispatched.push(...vassalUnits);
      }
      if (!this.sim.isPlayerNominal(target)) this.audio?.play('alarm');
      return dispatched;
    }

    _rallySuzerainVassals(suz, destAnchorId, factionKey, opts = {}) {
      if (!suz || suz.is_reserved_slot || suz.owner === 'player') return [];
      const rallyAtSuz = Boolean(opts.rallyAtSuzerain);
      const marchDest = rallyAtSuz ? suz.anchor_id : destAnchorId;
      if (marchDest == null) return [];
      const subCandidates = [];
      for (const sub of this.sim.settlements || []) {
        if (!sub || sub.is_reserved_slot || sub.id === suz.id || sub.id === opts.excludeSettlementId || sub.id === opts.finalTargetId) continue;
        if (sub.owner === 'player' || sub.owner === 'player_bandit' || sub.kind === 'bandit') continue;
        if (sub.subType === 'nominal') continue;
        const belongsToSuz = sub.suzerainSettlementId === suz.id
          || sub.protectorId === suz.id
          || (suz.owner && suz.owner !== 'neutral' && sub.owner === suz.owner);
        if (!belongsToSuz) continue;
        if (this.getCombatAtProv(sub.anchor_id)) continue;
        if (!opts.ignoreCooldown && this.sim.getSettlementDraftCooldown(sub.id).onCooldown) continue;
        const subCap = Math.max(0, this.sim.getSettlementMaxArmyCap(sub));
        const subDeployed = this.getDeployedMenForSettlement(sub.id);
        // 至少保留 40% 守村留守兵力，最多征发 60% 兵额
        const maxSend = Math.max(0, Math.floor(subCap * 0.6) - subDeployed);
        if (maxSend < 8) continue;
        const path = sub.anchor_id === marchDest
          ? []
          : this.findPathAStar(sub.anchor_id, marchDest, false, { maxExpand: 900 });
        if (sub.anchor_id !== marchDest && (!path || path.length === 0 || path.length > 26)) continue;
        subCandidates.push({ sub, maxSend, path });
      }
      subCandidates.sort((a, b) => (b.maxSend - a.maxSend) || (a.path.length - b.path.length));
      const rallyId = rallyAtSuz ? `rally_${suz.id}_${this.sim.totalDays || 1}_${this.sim.random().toString(36).slice(2, 5)}` : null;
      const plannedTotalMen = (Number(opts.mainMen) || 0) + subCandidates.slice(0, 4).reduce((sum, x) => sum + Math.max(8, Math.min(45, x.maxSend)), 0);
      const rallyMaxDays = this.sim.computePunitiveRallyDays(Number.isFinite(opts.overrideDeployableMen) ? opts.overrideDeployableMen : plannedTotalMen);
      const deadlineDay = (this.sim.totalDays || 1) + rallyMaxDays;
      const summoned = [];
      const summonedNames = [];
      let summonedTotalMen = 0;
      for (const { sub, maxSend, path } of subCandidates.slice(0, 4)) {
        const vHp = Math.max(8, Math.min(45, maxSend));
        // 出发粮由各兵源邑仓拨入随军粮（留足本邑底粮）
        const subStock = this.sim.ensureSettlementStock(sub);
        const subFloor = Math.max(8, Math.ceil(this.sim.getSettlementGrainRationPerSeason(sub) * 0.55));
        const wantGrain = Math.max(8, Math.ceil(vHp * (0.45 + (path.length || 1) * 0.03)));
        const drawGrain = Math.min(wantGrain, Math.max(0, (subStock.grain || 0) - subFloor));
        subStock.grain = Math.max(0, (subStock.grain || 0) - drawGrain);
        const vUnit = {
          id: `${factionKey}_vassal_${rallyAtSuz ? 'punitive' : 'relief'}_${sub.id}_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}`,
          name: `${sub.name}协军`,
          faction: factionKey,
          role: 'hostile',
          sourceSettlementId: sub.id,
          unitKey: (sub.tier || 1) >= 3 ? 'unit_inf_bronze' : 'unit_militia_wood',
          spriteType: (sub.tier || 1) >= 3 ? 'unit_inf_bronze' : 'unit_militia_wood',
          provId: sub.anchor_id,
          hp: vHp,
          maxHp: vHp,
          archerCount: (sub.tier || 1) >= 3 ? Math.floor(vHp * 0.2) : 0,
          morale: 82,
          maxMorale: 82,
          chariot: false,
          ambush: false,
          ambushDaysLeft: 0,
          ambushMoving: false,
          facing: -1,
          threatAlerted: true,
          isPunitiveExpedition: true,
          isSuzerainVassalLevy: true,
          marchGrain: Math.max(drawGrain, Math.ceil(vHp * 0.4)),
          targetSettlementId: rallyAtSuz ? null : (opts.finalTargetId || null),
          rallyId,
          rallySuzerainId: rallyAtSuz ? suz.id : null,
          rallyAnchorId: rallyAtSuz ? suz.anchor_id : null,
          rallyStartDay: rallyAtSuz ? (this.sim.totalDays || 1) : null,
          rallyDeadlineDay: rallyAtSuz ? deadlineDay : null,
          rallyMaxDays: rallyAtSuz ? rallyMaxDays : null,
          rallyFinalTargetId: rallyAtSuz ? (opts.finalTargetId || null) : null,
          rallyFinalTargetUid: rallyAtSuz ? (opts.finalTargetUid || null) : null,
          rallyHolding: rallyAtSuz && sub.anchor_id === suz.anchor_id,
          path,
          stepProgress: 0,
        };
        this._updateActorFacing(vUnit);
        this.actors.push(vUnit);
        this.sim.recordSettlementDraftSuccess(sub.id);
        summoned.push(vUnit);
        summonedNames.push(sub.name);
        summonedTotalMen += vHp;
      }
      if (summonedNames.length > 0) {
        const targetLabel = opts.targetName || '前线';
        this.sim.pushEvent(
          rallyAtSuz
            ? `【宗主传檄会师】${suz.name}征召直属属邑【${summonedNames.join('、')}】共 ${summonedTotalMen} 名协军赴城下会师，齐集后联合讨伐【${targetLabel}】！`
            : `【宗主征召驰援】${suz.name}急召旗下直属属邑【${summonedNames.join('、')}】共 ${summonedTotalMen} 名协军驰援【${targetLabel}】反击！`
        );
      }
      return summoned;
    }

    _stepScoutFrontierWatch() {
      const sim = this.sim;
      const scouts = this.actors.filter((a) => (
        a && a.faction === 'player' && (a.role === 'player_scout' || a.role === 'hunter_scout') && (a.hp ?? 0) > 0
      ));
      if (!scouts.length) return 0;
      let revealed = 0;
      for (const sc of scouts) {
        const ring = sim.bfsGraphDist([sc.provId], false, 3);
        for (const u of this.actors) {
          if (!u || (u.hp ?? 0) <= 0 || u.faction === 'player' || !u.ambush) continue;
          if (!ring.has(u.provId)) continue;
          u.ambush = false;
          u.ambushDaysLeft = 0;
          revealed += 1;
          sim.pushEvent(`【斥候破伏】${sc.name}前沿警戒识破伏兵【${u.name}】（${u.hp}人），敌军已无所遁形！`);
        }
      }
      return revealed;
    }

    _stepOutOfCombatMoraleRecovery() {
      const sim = this.sim;
      const playerHasGrain = (sim.resources?.grain || 0) > 0;
      const nonMilitary = new Set(['refugee', 'player_caravan', 'seat_caravan', 'player_scout', 'hunter_scout', 'roaming_bandit']);
      for (const a of this.actors) {
        if (!a || (a.hp ?? 0) <= 0 || a.deployedInCombatId || nonMilitary.has(a.role)) continue;
        if (this.isActorInCombat(a.id)) continue;
        const cap = Number.isFinite(a.maxMorale) && a.maxMorale > 0 ? a.maxMorale : 0;
        const cur = Number.isFinite(a.morale) ? a.morale : cap;
        if (cap <= 0 || cur >= cap) continue;

        const prov = sim.provById.get(a.provId);
        if (a.faction === 'player') {
          if (!playerHasGrain) continue;
          const atFriendlySeat = Boolean(prov?.settlement_id && sim.settlementById.get(prov.settlement_id)?.owner === 'player');
          const atFriendlyOutpost = Boolean((sim.frontierOutposts || []).some((op) => op.owner === 'player' && op.anchor_id === a.provId));
          const inFriendlyTile = prov?.owner === 'player';
          const isStationary = !a.path || a.path.length === 0;
          let gain = 2;
          if (atFriendlySeat || atFriendlyOutpost) gain = 5;
          else if (a.isPatrolGuard || inFriendlyTile || isStationary) gain = 4;
          a.morale = Math.min(cap, Math.round(cur + gain));
        } else {
          const inOwnTile = Boolean(prov?.owner && prov.owner === a.faction);
          const gain = inOwnTile ? 3 : ((sim.totalDays || 0) % 2 === 0 ? 2 : 1);
          a.morale = Math.min(cap, Math.round(cur + gain));
        }
      }
    }

    _withdrawRallyGroup(members, suz, reason = '军粮不足撤回') {
      for (const m of members) {
        const origin = this.sim.settlementById.get(m.sourceSettlementId) || suz;
        if (origin && (m.marchGrain || 0) > 0) {
          const st = this.sim.ensureSettlementStock(origin);
          st.grain = (st.grain || 0) + Math.floor(m.marchGrain);
          m.marchGrain = 0;
        }
        m.rallyId = null;
        m.rallyHolding = false;
        m.rallyWithdrawing = true;
        m.rallyAnchorId = null;
        m.rallyDeadlineDay = null;
        m.rallySuzerainId = null;
        m.rallyFinalTargetId = null;
        m.targetSettlementId = null;
        this.releaseActorDutyTask(m, { refillOutpost: false });
        if (m.isSuzerainVassalLevy || (m.id !== 'ai_jieyi_patrol' && m.id !== 'ai_jieyi_chariot' && m.id !== 'ai_quwo_patrol')) {
          this._removeActor(m.id);
        } else if (origin && m.provId !== origin.anchor_id) {
          m.path = this.findPathAStar(m.provId, origin.anchor_id, Boolean(m.chariot), { maxExpand: 900 });
          m.stepProgress = 0;
        }
      }
      this.sim.pushEvent(`【会师撤兵】${suz?.name || '敌方宗主'}讨伐军因${reason}，余众返邑休整。`);
    }

    _pickFallbackPunitiveTarget(suz, anchorId, excludeId, availableMen) {
      const candidates = [];
      for (const s of this.sim.settlements || []) {
        if (!s || s.is_reserved_slot || s.id === excludeId) continue;
        if (s.owner !== 'player' && !this.sim.isPlayerNominal(s)) continue;
        if (this.sim.provById.get(s.anchor_id)?.isFloodedNow) continue;
        const spec = this._getSiegeGarrisonSpec(s);
        const defHp = spec?.expectedHp || 15;
        if (defHp > availableMen * 1.15) continue;
        const path = this.findPathAStar(anchorId, s.anchor_id, false, { maxExpand: 1200 });
        if (!path || path.length === 0) continue;
        candidates.push({ s, defHp, dist: path.length });
      }
      candidates.sort((a, b) => (a.dist - b.dist) || (a.defHp - b.defHp));
      return candidates[0]?.s || null;
    }

    _stepSuzerainRallyGroups() {
      const groups = new Map();
      for (const a of this.actors) {
        if (!a || (a.hp ?? 0) <= 0 || !a.rallyId) continue;
        if (!groups.has(a.rallyId)) groups.set(a.rallyId, []);
        groups.get(a.rallyId).push(a);
      }
      if (groups.size === 0) return;
      const nowDay = this.sim.totalDays || 1;
      for (const [rallyId, members] of groups.entries()) {
        const lead = members[0];
        const anchorId = lead.rallyAnchorId;
        const deadline = lead.rallyDeadlineDay || nowDay;
        const finalTargetId = lead.rallyFinalTargetId;
        const finalTargetUid = lead.rallyFinalTargetUid || null;
        const suz = lead.rallySuzerainId ? this.sim.settlementById.get(lead.rallySuzerainId) : null;
        let target = finalTargetId ? this.sim.settlementById.get(finalTargetId) : null;

        // 1. 会师期间每日口粮消耗与本方主邑补给（盟军各自备粮）
        const suzStock = suz ? this.sim.ensureSettlementStock(suz) : null;
        const suzGrainFloor = suz ? Math.max(12, Math.ceil(this.sim.getSettlementGrainRationPerSeason(suz) * 0.55)) : 12;
        let grainShortage = false;
        for (const m of members) {
          if (typeof m.marchGrain !== 'number') m.marchGrain = Math.max(10, Math.ceil((m.hp || 20) * 0.6));
          const dailyEat = Math.max(0.2, (m.hp || 10) * 0.022);
          m.marchGrain = Math.max(0, +(m.marchGrain - dailyEat).toFixed(3));
          const isOwnPolity = Boolean(suz && (m.faction === suz.owner || m.sourceSettlementId === suz.id || m.isSuzerainVassalLevy));
          if (m.provId === anchorId && isOwnPolity && suzStock) {
            const targetBuf = Math.max(12, Math.ceil((m.hp || 10) * 0.65));
            if (m.marchGrain < targetBuf) {
              const need = targetBuf - m.marchGrain;
              const avail = Math.max(0, (suzStock.grain || 0) - suzGrainFloor);
              const give = Math.min(need, avail);
              if (give > 0) {
                suzStock.grain = Math.max(0, (suzStock.grain || 0) - give);
                m.marchGrain = +(m.marchGrain + give).toFixed(3);
              }
            }
          }
          if (m.marchGrain <= Math.max(2, (m.hp || 10) * 0.18)) {
            grainShortage = true;
          }
        }

        // 2a. 王命联军会师期间王畿告急：已集结兵力一半回援、一半留守会师地待命（按实际兵员扣减，防重复占用）
        if (members.some((m) => m.isZhouRoyalPunitive && m.zhouCoalitionRally) && !lead.zhouRoyalReliefSplitDone) {
          const zState = this.sim.evaluateZhouRoyalCampaignState(this);
          if (zState.royalThreatened && zState.primaryRoyalAnchorSite) {
            const arrivedAtAnchor = members.filter((m) => m.provId === anchorId && (m.hp ?? 0) >= 2 && !this.isActorInCombat(m.id));
            const totalPresentMen = arrivedAtAnchor.reduce((sum, m) => sum + Math.max(0, Math.round(m.hp || 0)), 0);
            const targetHalfMen = Math.floor(totalPresentMen / 2);
            if (targetHalfMen >= 4) {
              let remainingToSplit = targetHalfMen;
              let actualSplitMen = 0;
              let actualSplitGrain = 0;
              for (const m of arrivedAtAnchor) {
                if (remainingToSplit <= 0) break;
                const availFromM = Math.max(0, Math.floor((m.hp || 0) - 1));
                if (availFromM <= 0) continue;
                const take = Math.min(remainingToSplit, Math.max(1, Math.floor((m.hp || 0) / 2)), availFromM);
                if (take <= 0) continue;
                const frac = take / Math.max(1, m.hp || 1);
                const gTake = Number(((m.marchGrain || 0) * frac).toFixed(3));
                m.hp = Math.max(1, Math.round((m.hp || 0) - take));
                m.marchGrain = Math.max(0, Number(((m.marchGrain || 0) - gTake).toFixed(3)));
                if (m.dutyTask && !m.dutyTask.released) {
                  m.dutyTask.men = m.hp;
                }
                remainingToSplit -= take;
                actualSplitMen += take;
                actualSplitGrain += gTake;
              }
              if (actualSplitMen > 0) {
                for (const m of members) m.zhouRoyalReliefSplitDone = true;
                const royalDest = zState.primaryRoyalAnchorSite;
                const relPath = this.findPathAStar(anchorId, royalDest.anchor_id, false);
                const reliefUnit = {
                  id: `zhou_split_relief_${rallyId}_${nowDay}`,
                  name: `${suz?.name || '联军'}护畿半师`,
                  faction: lead.faction,
                  role: 'hostile',
                  sourceSettlementId: suz?.id || lead.sourceSettlementId,
                  unitKey: 'unit_inf_bronze',
                  spriteType: 'unit_inf_bronze',
                  provId: anchorId,
                  hp: actualSplitMen,
                  maxHp: actualSplitMen,
                  morale: 86,
                  maxMorale: 86,
                  chariot: false,
                  ambush: false,
                  ambushDaysLeft: 0,
                  facing: -1,
                  threatAlerted: true,
                  isPunitiveExpedition: true,
                  isZhouRoyalPunitive: true,
                  zhouMissionPhase: 'defend_royal',
                  zhouReliefSplit: true,
                  marchGrain: Number(actualSplitGrain.toFixed(3)),
                  targetSettlementId: royalDest.id,
                  path: relPath,
                  stepProgress: 0,
                };
                this.assignActorDutyTask(reliefUnit, { type: 'royal_relief', taskId: `royal_relief_${rallyId}`, originId: suz?.id || lead.sourceSettlementId, men: actualSplitMen });
                this.actors.push(reliefUnit);
                const stayMen = arrivedAtAnchor.reduce((sum, m) => sum + Math.max(0, Math.round(m.hp || 0)), 0);
                this.sim.pushEvent(`【联军分兵护畿】王畿告急！会师联军（实到 ${totalPresentMen} 人）分出半数 ${actualSplitMen} 人急援【${royalDest.name}】，余 ${stayMen} 人续留会师地待命！`);
              }
            }
          }
        }

        // 2. 边村告急：附近留守/待命的一支分队可先解围，主力继续会师
        if (suz && members.length >= 2) {
          const threatenedVillage = (this.sim.settlements || []).find((sv) => (
            sv && !sv.is_reserved_slot && sv.id !== suz.id
            && (sv.suzerainSettlementId === suz.id || sv.owner === suz.owner)
            && this.getCombatAtProv(sv.anchor_id)
          ));
          if (threatenedVillage) {
            const reliever = members.find((m) => m.provId === anchorId && !m.rallyDetachedRelief && !this.isActorInCombat(m.id));
            if (reliever) {
              const rPath = this.findPathAStar(reliever.provId, threatenedVillage.anchor_id, Boolean(reliever.chariot), { maxExpand: 900 });
              if (rPath && rPath.length > 0 && rPath.length <= 12) {
                reliever.rallyId = null;
                reliever.rallyHolding = false;
                reliever.rallyDetachedRelief = true;
                reliever.targetSettlementId = null;
                reliever.path = rPath;
                reliever.stepProgress = 0;
                this.sim.pushEvent(`【边村先援】${suz.name}会师期间闻【${threatenedVillage.name}】告急，先遣 ${reliever.name}（${reliever.hp}人）驰援解围，主力继续会师！`);
              }
            }
          }
        }

        const activeMembers = members.filter((m) => m.rallyId === rallyId && (m.hp ?? 0) > 0);
        if (activeMembers.length === 0) continue;
        const arrivedMembers = activeMembers.filter((m) => m.provId === anchorId);
        const arrivedMen = arrivedMembers.reduce((sum, m) => sum + Math.max(0, Math.round(m.hp || 0)), 0);
        const requiredMen = Math.max(10, Number(lead.rallyRequiredMen) || 20);
        const allArrived = arrivedMembers.length === activeMembers.length;
        const anyInCombat = activeMembers.some((m) => this.isActorInCombat(m.id));
        const timedOut = nowDay >= deadline;
        const arrivedHasGrain = arrivedMembers.length > 0 && arrivedMembers.every((m) => (m.marchGrain || 0) >= Math.max(6, (m.hp || 10) * 0.30));

        // 3. 缺粮处理：先停追加调兵，再按余粮改打近处或撤回
        if (grainShortage) {
          for (const m of activeMembers) m.rallyStopSummoning = true;
          const fallback = arrivedMen >= 12 && arrivedHasGrain && !lead.isZhouRoyalPunitive
            ? this._pickFallbackPunitiveTarget(suz, anchorId, finalTargetId, arrivedMen)
            : null;
          if (fallback) {
            target = fallback;
            this.sim.pushEvent(`【缺粮改标】${suz?.name || '讨伐军'}会师粮草吃紧，停止追加调兵并改扑近处【${fallback.name}】！`);
          } else {
            if (lead.isZhouRoyalPunitive) this.sim.recordZhouRoyalOutcome('grain_shortage', { reason: '会师期间军粮耗竭' });
            this._withdrawRallyGroup(activeMembers, suz, '会师期间军粮耗竭');
            continue;
          }
        } else {
          // 4. 提前开拔判定：到场兵力与口粮已满足目标要求立即出发；兵力不足则继续等到期再决断
          const readyEarly = arrivedMen >= requiredMen && arrivedHasGrain && arrivedMembers.length > 0;
          const readyAll = allArrived && arrivedMen >= requiredMen && arrivedHasGrain;
          if (!readyAll && !readyEarly && !timedOut && !anyInCombat) {
            for (const m of activeMembers) {
              if (m.provId === anchorId) {
                m.rallyHolding = true;
                m.path = [];
              }
            }
            continue;
          }
        }

        // 5. 出发前重估目标有效性、路线可达性与到期兵力
        const targetInvalid = !target || target.is_reserved_slot
          || (target.owner !== 'player' && !this.sim.isPlayerNominal(target))
          || (finalTargetUid && target.entityUid !== finalTargetUid);
        const launchRoute = !targetInvalid
          ? this.findPathAStar(anchorId, target.anchor_id, false)
          : [];
        const routeBroken = !targetInvalid && anchorId !== target.anchor_id && (!launchRoute || launchRoute.length === 0);

        if (targetInvalid || routeBroken || (timedOut && arrivedMen < requiredMen)) {
          const fallback = arrivedMen >= 12 && !lead.isZhouRoyalPunitive
            ? this._pickFallbackPunitiveTarget(suz, anchorId, targetInvalid ? finalTargetId : null, arrivedMen)
            : null;
          if (fallback) {
            target = fallback;
            this.sim.pushEvent(`【会师改标】${suz?.name || '讨伐军'}原目标受阻或兵力未足，改攻可及目标【${fallback.name}】！`);
          } else {
            if (lead.isZhouRoyalPunitive && routeBroken) {
              this.sim.recordZhouRoyalOutcome('route_blocked', { reason: '会师后行军路线中断' });
            }
            this._withdrawRallyGroup(activeMembers, suz, targetInvalid ? '目标易手或失效' : (routeBroken ? '行军路线中断' : '到期兵力仍不足攻坚'));
            continue;
          }
        }

        const launchers = arrivedMembers.length > 0 ? arrivedMembers : activeMembers;
        let totalMen = 0;
        for (const m of activeMembers) {
          m.rallyId = null;
          m.rallyHolding = false;
          m.rallyAnchorId = null;
          m.rallyDeadlineDay = null;
          m.rallySuzerainId = null;
          m.rallyFinalTargetId = null;
          m.rallyFinalTargetUid = null;
          if (launchers.includes(m)) {
            totalMen += Math.max(0, Math.round(m.hp || 0));
            if (target && !target.is_reserved_slot && !this.isActorInCombat(m.id)) {
              m.targetSettlementId = target.id;
              m.path = this.findPathAStar(m.provId, target.anchor_id, Boolean(m.chariot), { maxExpand: 1200 });
              m.stepProgress = 0;
              this._updateActorFacing(m);
            }
          } else {
            // 未及赶到的滞后分队停止集结，返邑
            const origin = this.sim.settlementById.get(m.sourceSettlementId) || suz;
            if (origin && (m.marchGrain || 0) > 0) {
              const st = this.sim.ensureSettlementStock(origin);
              st.grain = (st.grain || 0) + Math.floor(m.marchGrain);
              m.marchGrain = 0;
            }
            this.releaseActorDutyTask(m, { refillOutpost: false });
            this._removeActor(m.id);
          }
        }
        if (target && !target.is_reserved_slot) {
          const earlyTag = !timedOut && nowDay < deadline ? `（提前 ${deadline - nowDay} 日开拔）` : '';
          this.sim.pushEvent(`【联军会师压境】${suz?.name || '敌方宗主'}会师完毕${earlyTag}（共 ${totalMen} 人），全军齐出直扑【${target.name}】！`);
        }
      }
    }

    /**
     * 刷出一支逼近玩家聚落 3 格范围的敌对掠队（同时触发本村猎户斥候回村+奔赴解邑汇报，并自动暂停）
     */
    spawnThreatRaider() {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!ps) {
        this.sim.pushEvent('请先立桩建村，再演练村落告急事件。');
        return null;
      }
      const dMap = this.sim.bfsGraphDist(ps.tiles, false, 4);
      let spawnId = null;
      for (const [tid, dist] of dMap.entries()) {
        if (dist === 3) {
          spawnId = tid;
          break;
        }
      }
      if (!spawnId) {
        for (const [tid, dist] of dMap.entries()) {
          if (dist === 2) {
            spawnId = tid;
            break;
          }
        }
      }
      if (!spawnId) return null;

      const isBanditRoute = this.sim.route === 'bandit';
      const raider = {
        id: `raider_${Date.now().toString(36)}`,
        name: isBanditRoute ? '野盗劫掠队' : '游猎狄人掠队',
        faction: isBanditRoute ? 'bandits' : 'di_tribes',
        role: 'hostile',
        unitKey: isBanditRoute ? 'unit_militia_wood' : 'unit_nomad',
        spriteType: isBanditRoute ? 'unit_militia_wood' : 'unit_nomad',
        provId: spawnId,
        hp: 20,
        maxHp: 20,
        morale: isBanditRoute ? 75 : this.sim.keyIndex.unit_nomad['基础士气'],
        maxMorale: isBanditRoute ? 75 : this.sim.keyIndex.unit_nomad['基础士气'],
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        facing: 1,
        threatAlerted: false,
        targetSettlementId: ps.id,
        path: this.findPathAStar(spawnId, ps.anchor_id, false),
        stepProgress: 0,
      };
      this._updateActorFacing(raider);
      this.actors.push(raider);

      // 触发玩家本村猎户斥候：发现敌军 -> 回村告警并即刻奔赴友好城镇【解邑】汇报
      const scout = this.ensureVillageHunterScout(ps.id);
      const jieyi = this.sim.settlementById.get('cap_jieyi');
      if (scout && jieyi) {
        ps.alertedByScout = true;
        scout.autoExplore = false;
        scout.exploreTargetTile = null;
        scout.reportedEnemyId = raider.id;
        scout.scoutState = 'reporting_town';
        scout.reportBadge = '报';
        scout.path = this.findPathAStar(scout.provId, jieyi.anchor_id, false);
        this._updateActorFacing(scout);
        this.sim.pushEvent(`【猎户急报】${scout.name} 窥见【${raider.name}】迫近，已回村敲锣告警并奔赴【解邑】求援！`);
      }

      this.checkVillageThreat();
      return raider;
    }

    _getSiegeGarrisonSpec(s, { rallyVillageMilitia = false } = {}) {
      if (!s) return null;
      const legacyDebuff = typeof this.sim.getLegacyDefenseDebuff === 'function'
        ? this.sim.getLegacyDefenseDebuff(s.id)
        : Math.min(0.45, this.sim.flags?.targetDefenseDebuff?.[s.id] || 0);
      const mercDebuff = typeof this.sim.getMercDefenseDebuff === 'function'
        ? this.sim.getMercDefenseDebuff(s.id) : 0;
      const debuff = typeof this.sim.getEffectiveDefenseDebuff === 'function'
        ? this.sim.getEffectiveDefenseDebuff(s.id)
        : Math.min(0.45, legacyDebuff + mercDebuff);
      const underMercAlert = Boolean(this.sim.isSettlementUnderMercAlert?.(s.id));
      const popCap = this.sim.getSettlementMaxArmyCap(s);
      const deployedOut = this.getDeployedMenForSettlement(s.id);
      const availPool = Math.max(2, popCap - deployedOut);
      let baseHp = Math.max(2, Math.min(availPool, Math.round(popCap * 0.85)));
      let morale = 45;
      let fortMult = 1.0;
      let unitKey = 'unit_militia_wood';
      let spriteType = 'unit_militia_wood';
      let chariot = false;
      let name = `${s.name}守村乡勇`;
      let fortLabel = '简陋柴篱（守防×1.00）';
      let riskLabel = '';
      let isMajorCity = false;
      let patrolHp = 0;
      let baseEmptyHp = 0;
      let isEmptyTown = false;
      let patrolActorIds = [];

      if (s.id === 'cap_luoyi') {
        baseHp = Math.min(availPool, s.cityDefense);
        morale = 95;
        fortMult = 1.75;
        unitKey = 'unit_inf_bronze';
        spriteType = unitKey;
        name = '洛邑王城禁卫';
        fortLabel = '王畿双郭（守防×1.75）';
        isMajorCity = true;
      } else if ((s.tier || 1) >= 4 || s.hierarchy === 'capital' || s.hierarchy === 'city' || s.hierarchy === 'town') {
        const EMPTY_TOWN_GARRISON = 50;
        const patDef = this._getHomePatrolDefenseState(s);
        baseEmptyHp = EMPTY_TOWN_GARRISON;
        patrolHp = patDef.liveHp;
        isEmptyTown = patrolHp <= 0;
        patrolActorIds = patDef.patrolActors.map((pa) => pa.id);
        baseHp = EMPTY_TOWN_GARRISON + patrolHp;
        const tierSpec = this.sim.getSettlementTierSpec(s.tier);
        const hasChariotPatrol = patDef.patrolActors.some((pa) => Boolean(pa.chariot));
        isMajorCity = Boolean((s.tier || 1) >= 5 || s.hierarchy === 'capital' || s.hierarchy === 'city' || this.sim.isOriginalMajorCapital(s) || this.sim.isOriginalMajorTown(s));
        if ((s.tier || 1) >= 6 || s.hierarchy === 'capital') {
          morale = isEmptyTown ? 78 : 92;
          fortMult = 1.65;
          unitKey = (hasChariotPatrol && this.sim.keyIndex?.unit_chariot_town) ? 'unit_chariot_town' : 'unit_inf_bronze';
          spriteType = hasChariotPatrol ? 'unit_chariot' : 'unit_inf_bronze';
          chariot = hasChariotPatrol;
          name = isEmptyTown ? `${s.name}空城守卒` : `${s.name}城卒与巡卫宗军`;
          fortLabel = '诸侯国都重郭（守防×1.65）';
          riskLabel = isEmptyTown
            ? `⚠ 诸侯国都空城：巡防未在防区，仅余 50 城卒凭重郭固守！`
            : `⚠ 极高风险：50 城卒 + 在防巡卫 ${patrolHp} 人 + 诸侯重郭高防！`;
        } else if ((s.tier || 1) >= 5 || s.hierarchy === 'city' || this.sim.isOriginalMajorCapital(s) || this.sim.isOriginalMajorTown(s)) {
          morale = isEmptyTown ? 72 : 85;
          fortMult = this.sim.isOriginalMajorCapital(s) ? 1.45 : tierSpec.fortMult;
          unitKey = (hasChariotPatrol && this.sim.keyIndex?.unit_chariot_town) ? 'unit_chariot_town' : 'unit_inf_bronze';
          spriteType = hasChariotPatrol ? 'unit_chariot' : 'unit_inf_bronze';
          chariot = hasChariotPatrol;
          name = isEmptyTown ? `${s.name}空城守卒` : `${s.name}城卒与巡防军`;
          fortLabel = this.sim.isOriginalMajorCapital(s) ? '双重郭城（守防×1.45）' : `大城重垣（守防×${fortMult.toFixed(2)}）`;
          riskLabel = isEmptyTown
            ? `⚠ T5 大城空城：巡卫不在城内，仅余 50 城卒凭垣固守！`
            : `⚠ 极高风险：T5 大城 50 城卒 + 在防巡卫 ${patrolHp} 人！`;
        } else {
          morale = isEmptyTown ? 64 : 74;
          fortMult = tierSpec.fortMult;
          unitKey = 'unit_inf_bronze';
          spriteType = 'unit_inf_bronze';
          name = isEmptyTown ? `${s.name}空城守卒` : `${s.name}城卒与巡卫`;
          fortLabel = `夯土城垣（守防×${fortMult.toFixed(2)}）`;
          riskLabel = isEmptyTown
            ? `空城守备：巡防未在城内（仅 50 城卒）`
            : `邦邑守备：50 城卒 + 在防巡卫 ${patrolHp} 人`;
        }
        const softWatchHp = Math.max(2, Math.round(EMPTY_TOWN_GARRISON * (1 - debuff)));
        let gateReserveHp = 0;
        let garrisonHp = 0;
        let garrisonActorIds = [];
        if (s.owner === 'player') {
          const roster = this.getPlayerSeatDefenseRoster(s);
          patrolHp = roster.patrolHp;
          patrolActorIds = roster.patrolActors.map((a) => a.id);
          garrisonHp = roster.garrisonHp;
          garrisonActorIds = roster.garrisonActors.map((a) => a.id);
          isEmptyTown = (patrolHp + garrisonHp) <= 0;
          riskLabel = isEmptyTown
            ? `空城守备：无在防巡卫与驻军（仅 ${softWatchHp} 城卒）`
            : `主邑防卫：${softWatchHp} 城卒${patrolHp > 0 ? ` + 在防巡卫 ${patrolHp} 人` : ''}${garrisonHp > 0 ? ` + 同格驻军 ${garrisonHp} 人` : ''}`;
        } else {
          gateReserveHp = Math.max(0, Math.round(s.gateGarrisonHp || 0));
          const seenDefIds = new Set(patrolActorIds);
          const sPolity = this.sim.getPolityKeyForSettlement(s);
          const coLocated = this.actors.filter((a) => (
            a && (a.hp ?? 0) > 0 && a.provId === s.anchor_id
            && !seenDefIds.has(a.id)
            && !a.deployedInCombatId && !this.isActorInCombat(a.id)
            && !a.vassalMuster
            && !a.dutyTask?.isSortie
            && (a.role === 'town_purge' || a.role === 'hostile' || a.role === 'patrol')
            && (a.faction === s.owner || (sPolity && sPolity !== 'neutral' && a.faction === sPolity))
          ));
          garrisonActorIds = coLocated.map((a) => a.id);
          garrisonHp = coLocated.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
          isEmptyTown = (gateReserveHp + patrolHp + garrisonHp) <= 0;
          if (!isEmptyTown && (gateReserveHp > 0 || garrisonHp > 0)) {
            const parts = [`${softWatchHp} 城卒`];
            if (gateReserveHp > 0) parts.push(`城门留守 ${gateReserveHp} 人`);
            if (patrolHp > 0) parts.push(`在防巡卫 ${patrolHp} 人`);
            if (garrisonHp > 0) parts.push(`驻城援军 ${garrisonHp} 人`);
            riskLabel = `守城实兵：${parts.join(' + ')}`;
          }
        }
        const expectedHp = softWatchHp + gateReserveHp + patrolHp + garrisonHp;
        return { baseHp, expectedHp, morale, fortMult, unitKey, spriteType, chariot, name, fortLabel, riskLabel, isMajorCity, gateReserveHp, patrolHp, garrisonHp, garrisonActorIds, baseEmptyHp, isEmptyTown, patrolActorIds, debuff, legacyDebuff, mercDebuff, underMercAlert };
      } else if ((s.tier || 1) >= 3) {
        baseHp = Math.max(4, Math.min(availPool, Math.round(popCap * 0.85)));
        morale = 64;
        fortMult = 1.15;
        name = `${s.name}大鄙健卒`;
        fortLabel = '垒壁高壕（守防×1.15）';
      } else if (s.tier >= 2 || s.kind === 'bandit') {
        baseHp = Math.max(3, Math.min(availPool, Math.round(popCap * 0.85)));
        morale = 55;
        fortMult = 1.08;
        name = `${s.name}守寨乡勇`;
        fortLabel = '鄙寨木栅（守防×1.08）';
      }

      let expectedHp = Math.max(2, Math.min(availPool, Math.round(baseHp * (1 - debuff))));
      if (s.kind === 'bandit' && s.banditGarrison != null) {
        expectedHp = Math.max(1, Math.round(s.banditGarrison * (1 - debuff)));
      } else if (rallyVillageMilitia && (s.tier || 1) === 1 && s.hierarchy === 'village') {
        expectedHp = Math.round(Math.max(0, popCap - deployedOut) * (1 - debuff));
      }
      let garrisonHp = 0;
      let garrisonActorIds = [];
      if (s.owner !== 'player' && s.kind !== 'bandit') {
        const sPolity = this.sim.getPolityKeyForSettlement(s);
        const protTown = this._getProtectingNpcTown(s);
        const protOwner = protTown?.owner || null;
        const seenIds = new Set(patrolActorIds);
        const coLocated = this.actors.filter((a) => (
          a && (a.hp ?? 0) > 0 && a.provId === s.anchor_id
          && !seenIds.has(a.id)
          && !a.deployedInCombatId && !this.isActorInCombat(a.id)
          && !a.vassalMuster
          && (a.role === 'town_purge' || a.role === 'hostile' || a.role === 'patrol')
          && (
            (s.owner && s.owner !== 'neutral' && a.faction === s.owner)
            || (sPolity && sPolity !== 'neutral' && a.faction === sPolity)
            || (protOwner && protOwner !== 'neutral' && a.faction === protOwner)
          )
        ));
        garrisonActorIds = coLocated.map((a) => a.id);
        garrisonHp = coLocated.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
        expectedHp += garrisonHp;
      }
      return { baseHp, expectedHp, morale, fortMult, unitKey, spriteType, chariot, name, fortLabel, riskLabel, isMajorCity, patrolHp, garrisonHp, garrisonActorIds, baseEmptyHp, isEmptyTown, patrolActorIds, debuff, legacyDebuff, mercDebuff, underMercAlert };
    }

    /**
     * P 社式自由接敌宣战 + 近距奇袭 + 截留逃信斥候机制：
     * 玩家可先自由行军潜伏到目标附近（<=2格）甚至截断其赴解邑官道，再突然宣战奇袭！
     */
    _getCommandedAttackUnits() {
      const selSingle = this.selectedActorId
        ? this.actors.find((a) => a.id === this.selectedActorId && a.faction === 'player' && a.role === 'player_army' && !a.campaignId && !this._isAllianceUnitLocked(a) && (a.hp ?? 0) > 0 && !a.deployedInCombatId)
        : null;
      const activeGroupId = this.selectedCorpsId || this.selectedCommanderId;
      if (activeGroupId) {
        const group = this.getCommanderArmies(activeGroupId, { includePatrol: true }).filter((u) => !this.isActorInCombat(u.id) && !this._isAllianceUnitLocked(u));
        if (group.length > 0) return group;
      }
      if (selSingle) return [selSingle];
      const fallback = this.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && !a.campaignId && !this._isAllianceUnitLocked(a) && (a.hp ?? 0) > 0 && !a.deployedInCombatId);
      return fallback ? [fallback] : [];
    }

    canLaunchCloseSurpriseAttack(actorOrUnits, targetVillageOrId) {
      const units = Array.isArray(actorOrUnits)
        ? actorOrUnits.filter(Boolean)
        : (actorOrUnits ? [actorOrUnits] : this._getCommandedAttackUnits());
      const target = typeof targetVillageOrId === 'string'
        ? this.sim.settlementById.get(targetVillageOrId)
        : targetVillageOrId;
      const royalBlock = this.sim.getRoyalCapitalAttackBlock(target);
      if (royalBlock || !target || target.is_reserved_slot || units.length === 0) {
        const msg = royalBlock || '无效目标或当前无可用攻击部队。';
        return { ok: false, exempt: false, isClose: false, dist: 99, reason: msg, msg };
      }

      const dMap = this.sim.bfsGraphDist([units[0].provId], false, 4);
      const dist = dMap.has(target.anchor_id) ? dMap.get(target.anchor_id) : 99;
      const totalMen = units.reduce((sum, u) => sum + Math.max(0, Math.round(u.hp || 0)), 0);

      // 最高优先级豁免铁律：已翻红敌对聚落与山匪据点豁免奇袭平地/警戒限制
      if (typeof this.sim.isWarJustificationExempt === 'function' && this.sim.isWarJustificationExempt(target)) {
        return {
          ok: true,
          exempt: true,
          isClose: dist <= 2,
          dist,
          totalMen,
          reason: '',
          msg: '',
        };
      }

      if (dist > 2) {
        const msg = `距目标超过 2 格（当前 ${dist === 99 ? '>4' : dist} 格），无法发动近距奇袭`;
        return { ok: false, exempt: false, isClose: false, dist, totalMen, reason: msg, msg };
      }

      const nowDay = this.sim.totalDays || 1;
      if ((target.alertedUntilDay || 0) > nowDay) {
        const rem = target.alertedUntilDay - nowDay;
        const msg = `【${target.name}】全村闭栅戒备中（余 ${rem} 日），无法再行奇袭`;
        return {
          ok: false,
          exempt: false,
          isClose: true,
          blockedByAlert: true,
          alertRemainingDays: rem,
          dist,
          totalMen,
          reason: msg,
          msg,
        };
      }

      const isLightForce = totalMen <= 20;
      const hasCoverOrAmbush = units.every((u) => {
        const p = this.sim.provById.get(u.provId);
        const tid = p ? Number(p.terrain_id) : -1;
        const terrainCover = tid >= 2 && tid <= 5;
        const ambushBuff = Boolean(u.ambush && (u.ambushDaysLeft || 0) > 0);
        return terrainCover || ambushBuff;
      });
      const leadProv = this.sim.provById.get(units[0].provId);
      const terrainId = leadProv ? Number(leadProv.terrain_id) : -1;
      if (!hasCoverOrAmbush && !isLightForce) {
        const msg = '大军列阵平地无处藏形，仅可正面宣战攻伐';
        return {
          ok: false,
          exempt: false,
          isClose: true,
          blockedByOpenPlain: true,
          dist,
          totalMen,
          terrainId,
          hasTerrainCover: false,
          hasAmbushBuff: false,
          isLightForce: false,
          reason: msg,
          msg,
        };
      }

      return {
        ok: true,
        exempt: false,
        isClose: true,
        dist,
        totalMen,
        terrainId,
        hasTerrainCover: terrainId >= 2 && terrainId <= 5,
        hasAmbushBuff: Boolean(units[0].ambush && (units[0].ambushDaysLeft || 0) > 0),
        isLightForce,
        reason: '',
        msg: '',
      };
    }

    canAttackVillage(settlementId) {
      const s = this.sim.settlementById.get(settlementId);
      const royalBlock = this.sim.getRoyalCapitalAttackBlock(s);
      if (royalBlock) return { ok: false, targetAllowed: false, msg: royalBlock };
      const isPlayerBanditHome = Boolean(
        s && s.owner === 'player_bandit' && (this.sim.route === 'bandit' || s.id === this.sim.playerSettlementId)
      );
      if (
        !s || s.is_reserved_slot || s.owner === 'player' || isPlayerBanditHome
      ) {
        return { ok: false, targetAllowed: false, hasArmy: false, isMajorCity: false, msg: '仅可向非己方在籍城邑、大鄙或山寨发起进攻。' };
      }
      if (this.sim.getAllianceTruceDays(s) > 0) {
        return { ok: false, targetAllowed: false, hasArmy: false, msg: '互不侵犯条约有效，无法进攻盟友。' };
      }
      if ([this.campaign, this.autonomousCampaign].some((c) =>
        c?.targetId === s.id && !['returning', 'awaitingOrder'].includes(c.phase))) {
        return { ok: false, targetAllowed: true, hasArmy: false, msg: '此村正在由联军征讨。' };
      }
      const spec = this._getSiegeGarrisonSpec(s);
      const anyArmy = this.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && !a.campaignId && !this._isAllianceUnitLocked(a) && (a.hp ?? 0) > 0 && !a.deployedInCombatId);
      if (!anyArmy) {
        return { ok: false, targetAllowed: true, hasArmy: false, isMajorCity: spec.isMajorCity, garrisonSpec: spec, settlement: s, msg: '开局暂无可用常备军，须先在「礼政」征发木石乡勇。' };
      }
      const commanded = this._getCommandedAttackUnits();
      const playerArmy = commanded[0] || anyArmy;
      return { ok: true, targetAllowed: true, hasArmy: true, isMajorCity: spec.isMajorCity, garrisonSpec: spec, settlement: s, playerArmy, attackUnits: commanded.length > 0 ? commanded : [anyArmy], msg: '' };
    }

    attackVillage(settlementId, opts = {}) {
      const chk = this.canAttackVillage(settlementId);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      const { settlement: s, playerArmy } = chk;
      const openedWar = !this.sim.isSettlementHostile(s);
      const units = (chk.attackUnits && chk.attackUnits.length > 0) ? chk.attackUnits : [playerArmy];

      const dMap = this.sim.bfsGraphDist([playerArmy.provId], false, 4);
      const attackDist = dMap.has(s.anchor_id) ? dMap.get(s.anchor_id) : 99;
      const isExempt = typeof this.sim.isWarJustificationExempt === 'function' && this.sim.isWarJustificationExempt(s);
      const modeOpt = (opts && typeof opts === 'object' && opts.mode) ? opts.mode : 'auto';
      let isSurprise = false;
      if (!isExempt) {
        const surpChk = this.canLaunchCloseSurpriseAttack(units, s);
        if (modeOpt === 'surprise') {
          if (!surpChk.ok) {
            return { ok: false, reason: surpChk.reason || surpChk.msg, msg: surpChk.msg || surpChk.reason };
          }
          isSurprise = true;
        } else if (modeOpt === 'formal') {
          isSurprise = false;
        } else {
          isSurprise = attackDist <= 2 && surpChk.ok;
        }
      }

      let anyReachable = false;
      let lastReason = '';
      let maxEtaDays = 0;
      let totalHp = 0;
      for (const u of units) {
        u.interceptTargetId = null;
        if (u.isPatrolGuard && u.patrolMode !== 'campaign') {
          this.setPatrolGuardMode('campaign', { targetCorpsId: u.attachedArmyId || 'INDEPENDENT', quiet: true });
        }
        if (this.isActorInCombat(u.id)) {
          const curCb = this.combats.find((c) => c.prov?.id === u.provId);
          if (curCb && u.provId === s.anchor_id) anyReachable = true;
          continue;
        }
        const moveRes = this.orderMove(u.id, s.anchor_id, { singleOnly: true, quiet: true });
        if (moveRes.ok || u.provId === s.anchor_id) {
          u.targetAttackSettlementId = s.id;
          u.surpriseAttack = isSurprise;
          const meta = this.getActorOrderMeta(u);
          u.orderStatusText = meta.statusText;
          maxEtaDays = Math.max(maxEtaDays, meta.etaDays || 0);
          totalHp += Math.max(0, u.hp || 0);
          anyReachable = true;
        } else {
          lastReason = moveRes.reason || lastReason;
        }
      }
      if (!anyReachable) {
        return { ok: false, msg: lastReason || '部队无法抵达该聚落。' };
      }

      // V5.2 / V7.4d：「师出有名」判定与远宣/奇袭/豁免差异惩罚（瞬间结算）
      const cbEval = this.sim.applyWarJustificationPenalty(s, { isSurprise });

      // V6.1 模块 3：严格区分「直辖村（立即激怒城/镇调兵）」与「口头庇护村 / 中立村（绝不报官、绝不翻脸索贿）」
      const esc = this.sim.evaluateVillageAttackEscalation(s);
      s.scoutReportedToTown = false;
      s.scoutIntercepted = false;

      if (esc.mode === 'direct_hostile') {
        this.sim.declareHostilityOnVillage(s);
        const parentFaction = esc.parentFaction;
        const defenders = this.actors.filter((a) => a.faction === parentFaction && a.role === 'patrol' && (a.hp ?? 0) > 0);
        const totalDefenderPatrolHp = defenders.reduce((sum, u) => sum + Math.max(0, Math.round(u.hp || 0)), 0);
        const isCapitalAttack = this.sim.isOriginalMajorCapital(s) || this.sim.isOriginalMajorTown(s) || (s.tier || 1) >= 4;
        // 首轮翻红调动现役巡防备防：兵力占优可迎击来军，兵力不足或本城受攻则先回防受攻目标城池
        const rallyDestProv = (!isCapitalAttack && totalDefenderPatrolHp >= Math.round(totalHp * 0.90))
          ? playerArmy.provId
          : s.anchor_id;
        for (const u of defenders) {
          u.role = 'hostile';
          u.threatAlerted = true;
          u.path = u.provId === rallyDestProv ? [] : this.findPathAStar(u.provId, rallyDestProv, u.chariot);
          u.stepProgress = 0;
          this._updateActorFacing(u);
        }
        this.sim.pushEvent(
          isCapitalAttack
            ? `【兵临城下 · 宗庭震怒！】我军直指【${s.name}】本体！${esc.parentName}及其全境直辖村立时全面翻红宣战，现役巡军急回城备防！`
            : `【敢犯直辖 · 城主翻红出兵！】我军进攻【${esc.parentName}】直辖核心村【${s.name}】，${esc.parentName}宗庭立时全面宣战，现役巡军调动备防！`
        );
        // 若发起攻令时我军已暴露在守方侦察范围内，立即触发守方征援评估；未发现则留待行军阶段侦知后再征援
        if (playerArmy.provId !== s.anchor_id) {
          this._respondNpcVillageRaidThreat(playerArmy, s);
        }
        this.audio?.play('alarm');
      } else {
        this.sim.markSingleVillageHostile(s);
        // 清理此村任何巡边猎户（口头庇护村与独立中立村绝不发报信斥候赴城索贿）
        this.actors = this.actors.filter((a) => !(a.role === 'hunter_scout' && a.homeSettlementId === s.id));
        const modeTag = s.subType === 'nominal'
          ? `（【${esc.parentName}】仅为口头庇护，绝不会出兵或索贿）`
          : '（独立村落无主城庇护）';
        const multiTxt = units.length > 1 ? `（共 ${units.length} 路分队合围进发）` : '';
        this.sim.pushEvent(
          isSurprise
            ? `【近距奇袭】${playerArmy.name}${multiTxt} 突袭【${s.name}】${modeTag}！${cbEval.hasCb ? '师出有名！' : `师出无名(威望${cbEval.appliedPrestigeDelta})！`}`
            : `【宣战攻村】${playerArmy.name}${multiTxt} 进犯【${s.name}】${modeTag}！${cbEval.hasCb ? '名正言顺。' : `无名兴师(威望${cbEval.appliedPrestigeDelta})。`}`
        );
        this.audio?.play('alarm');
      }

      if (openedWar || !isSurprise) this.sim.recordPlayerOffensiveWar(s);
      for (const u of units) {
        if (u.provId === s.anchor_id && !this.isActorInCombat(u.id)) {
          this._beginVillageSiege(u, s);
        }
      }
      const activeGroupId = this.selectedCorpsId || this.selectedCommanderId;
      const groupName = activeGroupId
        ? this.getCorpsDefaultName(this._resolveCorpsIdFromCmdOrId(activeGroupId))
        : (units[0]?.name || playerArmy.name);
      return {
        ok: true,
        isSurprise,
        cbEval,
        escalation: esc,
        unitCount: units.length,
        totalHp,
        groupName,
        settlementId: s.id,
        settlementName: s.name,
        destProvId: s.anchor_id,
        etaDays: maxEtaDays,
        orderKind: 'attack',
        msg: esc.mode === 'direct_hostile'
          ? `已直犯【${esc.parentName}】直辖村！${esc.parentName}已全面翻红并调兵反击！`
          : `已向【${s.name}】宣战${s.subType === 'nominal' ? `（${esc.parentName}口头庇护村 · 宗主不管死活）` : ''}！`,
      };
    }

    purgeSettlementFormerUnits(settlementId, opts = {}) {
      if (!settlementId) return 0;
      const st = this.sim.settlementById.get(settlementId);
      const tileSet = new Set(st?.tiles || []);
      const isPlayerNow = Boolean(st && !st.is_reserved_slot && (st.owner === 'player' || st.owner === 'player_bandit' || st.isVassal || st.isKinBranch));
      const isOrigMajor = Boolean(st && (this.sim.isOriginalMajorCapital(st) || this.sim.isOriginalMajorTown(st)));
      const factionMatch = (opts.purgeFaction && isOrigMajor)
        ? (settlementId === 'cap_jieyi' ? 'jieyi' : (settlementId === 'town_quwo' ? 'quwo' : null))
        : null;
      let cancelledRaiders = 0;
      const removedIds = this._removeActorsWhere((a) => {
        if (a.faction === 'player') return false;
        if (a.role === 'mercenary_raider' && a.targetSettlementId === settlementId) {
          cancelledRaiders += 1;
          return true;
        }
        if (factionMatch && a.faction === factionMatch && a.role !== 'caravan') {
          return true;
        }
        const belongsByLink = a.homeSettlementId === settlementId || a.ownerVillageId === settlementId;
        const belongsByTile = a.role === 'village_defender' && tileSet.has(a.provId);
        return belongsByLink || belongsByTile;
      });
      if (cancelledRaiders > 0 && isPlayerNow) {
        this.sim.pushEvent(`【雇佣狄骑散归】目标【${st.name}】已归顺我宗，原定南下袭扰的雇佣游骑自行退散北荒。`);
      }
      // 同步清除我军对该村的残留进攻/追击指向，杜绝招安或易主后自己打自己
      for (const a of this.actors) {
        if (a.targetAttackSettlementId === settlementId) {
          a.targetAttackSettlementId = null;
          a.surpriseAttack = false;
          if (a.role === 'player_army') a.path = [];
        }
      }
      if (this.pendingThreat && this.pendingThreat.settlement?.id === settlementId) {
        this.pendingThreat = null;
      }
      if (this.pendingProtectorEvent && this.pendingProtectorEvent.settlement?.id === settlementId) {
        this.pendingProtectorEvent = null;
      }
      if (!opts.keepPendingConquest && this.pendingConquest?.settlement?.id === settlementId) {
        if (this.pendingConquest.campaignId) this._endCampaignOrders('战果已失效。');
        this.pendingConquest = null;
      }
      for (const cb of this.combats || []) {
        if (cb.campaignId && (removedIds.has(cb.enemy?.id) || cb.targetSettlement?.id === settlementId)) {
          this._distributeCombatUnitsAfterEnd(cb, (cb.player?.hp || 0) > 0);
          this._distributeEnemyUnitsAfterEnd(cb);
        }
      }
      this.combats = (this.combats || []).filter((c) => !(removedIds.has(c.enemy?.id) || c.targetSettlement?.id === settlementId));
      if (this.focusedCombatId && !this.combats.some((c) => c.id === this.focusedCombatId)) {
        this.focusedCombatId = this.combats[0]?.id || null;
      }
      return removedIds.size;
    }

    _cleanupOrphanDefenders() {
      const removedIds = this._removeActorsWhere((a) => {
        if (a.role === 'outpost_garrison') return !this.isActorInCombat(a.id);
        if (a.faction === 'player') return false;
        if (a.role !== 'village_defender' && a.role !== 'hunter_scout') return false;
        const sid = a.homeSettlementId || a.ownerVillageId;
        let s = sid ? this.sim.settlementById.get(sid) : null;
        if (!s && a.role === 'village_defender') {
          const p = this.sim.provById.get(a.provId);
          if (p?.settlement_id) s = this.sim.settlementById.get(p.settlement_id);
        }
        const invalidOrPlayerOwned = Boolean(
          !s
          || s.is_reserved_slot
          || s.owner === 'player'
          || s.owner === 'player_bandit'
          || s.isVassal
          || s.isKinBranch
          || s.subType === 'kin_branch'
        );
        return invalidOrPlayerOwned && (a.role === 'village_defender' || Boolean(sid));
      });
      return removedIds.size;
    }


    isCampaignTarget(s, continuing = false, sponsor = null) {
      return Boolean(this.sim.phase === 'playing' && this.sim.isDiplomaticNpc(s)
        && (continuing || (s.households || 0) > 0)
        && s.owner !== 'companion' && !this.sim.isPlayerNominal(s)
        && !this.sim.getRoyalCapitalAttackBlock(s) && this.sim.getAllianceTruceDays(s) <= 0
        && (continuing || sponsor || s.discoveredByPlayer || this.sim.isExplored(s.anchor_id)));
    }

    getCampaignResponders(sponsor = null) {
      const leaders = sponsor ? [sponsor] : [...this.sim.getExternalVassals(), ...this.sim.getKinBranches()];
      return leaders.map((leader) => ({
        leader,
        quote: this.canLevyVassalMilitia(leader.id),
        children: this.sim.getIndirectVassals(leader).map((s) => ({
          settlement: s,
          quote: this.canLevyVassalMilitia(s.id, { campaignParentId: leader.id }),
        })),
      }));
    }

    _campaignFor(id) {
      if (!id) return null;
      return [this.campaign, this.autonomousCampaign].find((campaign) => campaign?.id === id) || null;
    }

    _campaignSponsor(campaign) {
      if (!campaign?.sponsorId) return null;
      const sponsor = this.sim.settlementById.get(campaign.sponsorId);
      return sponsor?.entityUid === campaign.sponsorUid ? sponsor : null;
    }

    _campaignCanLead(leader, target) {
      return (leader?.tier || 1) >= (target.tier || 1);
    }

    _campaignGrainStock(campaign) {
      if (!campaign.sponsorId) return this.sim.resources;
      const sponsor = this._campaignSponsor(campaign);
      return sponsor ? this.sim.ensureSettlementStock(sponsor) : null;
    }

    _campaignRationBudget(target, rallyId, legs, hazards) {
      const assault = this._campaignAttackRoute(rallyId, target, hazards);
      if (!assault) return null;
      const marchDays = this._estimateActorEtaDays({ provId: rallyId, path: assault });
      let provisions = 0;
      let returnRations = 0;
      for (const { home, men, daysToRally } of legs) {
        const returnPath = this._campaignPath(target.anchor_id, home.anchor_id);
        if (!returnPath) return null;
        const returnDays = this._estimateActorEtaDays({ provId: target.anchor_id, path: returnPath });
        returnRations += men * returnDays;
        provisions += men * (daysToRally + marchDays + 10 + returnDays);
      }
      return { provisions, returnRations, marchDays };
    }

    _stepCampaignGrain(campaign) {
      if (campaign.grainRations == null || campaign.grainChargedDay === this.sim.totalDays) return;
      campaign.grainChargedDay = this.sim.totalDays;
      const engaged = this.combats.filter((battle) => battle.campaignId === campaign.id);
      const engagedIds = new Set(engaged.flatMap((battle) => battle.playerUnits.map((unit) => unit.id)));
      const fieldMen = this._assembledMen(this.actors.filter((actor) => actor.campaignId === campaign.id
        && actor.faction === 'player' && !engagedIds.has(actor.id)));
      const battleMen = engaged.reduce((sum, battle) => {
        const all = battle.playerUnits.reduce((total, unit) => total + unit.contributeHp, 0);
        const own = battle.playerUnits.reduce((total, unit) => total +
          (campaign.members.some((m) => m.actorId === unit.id) ? unit.contributeHp : 0), 0);
        return sum + (all > 0 ? Math.ceil(Math.max(0, battle.player.hp) * own / all) : 0);
      }, 0);
      const dailyRations = fieldMen + battleMen;
      campaign.grainRations = Math.max(0, campaign.grainRations - dailyRations);
      if (dailyRations && campaign.phase !== 'returning' && campaign.grainRations <= campaign.returnRations) {
        this._endCampaignOrders('军粮只够班师，全军返乡并退回未发悬赏。', campaign);
      }
    }

    _openCampaignWar(campaign, target, units) {
      const sponsor = this._campaignSponsor(campaign);
      if (sponsor) {
        this.sim.pushEvent(`【自主宣战】${sponsor.name}出本邑军粮，起兵攻打${target.name}。`);
      } else {
        const escalation = this.sim.evaluateVillageAttackEscalation(target);
        const wasHostile = this.sim.isSettlementHostile(target);
        this.sim.applyWarJustificationPenalty(target, { isSurprise: false });
        if (escalation.mode === 'direct_hostile') {
          this.sim.declareHostilityOnVillage(target);
          if (!wasHostile) {
            for (const actor of this.actors) {
              if (actor.faction !== escalation.parentFaction || actor.role !== 'patrol') continue;
              actor.role = 'hostile';
              actor.threatAlerted = true;
              actor.path = actor.provId === target.anchor_id ? [] : this.findPathAStar(actor.provId, target.anchor_id, actor.chariot);
              this._updateActorFacing(actor);
            }
            if (units[0] && units[0].provId !== target.anchor_id) {
              this._respondNpcVillageRaidThreat(units[0], target);
            }
          }
        } else {
          this.sim.markSingleVillageHostile(target);
        }
        this.sim.recordPlayerOffensiveWar(target);
        target.campaignDeclared = true;
      }
      this._removeActorsWhere((actor) => actor.role === 'hunter_scout' && actor.homeSettlementId === target.id);
    }

    _isHostileMilitaryForCampaign(a) {
      if (!a || (a.hp ?? 0) <= 0 || a.deployedInCombatId) return false;
      return (
        this._isFieldHostileActor(a)
        || a.role === 'village_defender'
        || a.faction === 'rebel'
      );
    }

    _getCampaignHazardTiles(campaignId = null, extraIds = []) {
      const hardAvoid = new Set(extraIds || []);
      const softAvoid = new Set();
      for (const cb of this.combats || []) {
        if (!cb || (campaignId && cb.campaignId === campaignId)) continue;
        if (cb.prov?.id !== undefined && cb.prov?.id !== null) hardAvoid.add(cb.prov.id);
      }
      for (const a of this.actors || []) {
        if (!this._isHostileMilitaryForCampaign(a)) continue;
        if (a.provId !== undefined && a.provId !== null) {
          hardAvoid.add(a.provId);
          const ap = this.sim.provById.get(a.provId);
          for (const nb of ap?.neighbors || []) {
            if (nb.crossing !== 'river') softAvoid.add(nb.id);
          }
        }
      }
      for (const id of hardAvoid) softAvoid.delete(id);
      return { hardAvoid, softAvoid };
    }

    _campaignPath(from, to, avoidOrOpts = null) {
      const toProv = this.sim.provById.get(to);
      if (!toProv?.passable || toProv.isFloodedNow) return null;
      let hardAvoid = null;
      let softAvoid = null;
      let avoidGoalToo = false;
      if (avoidOrOpts && typeof avoidOrOpts === 'object' && !(avoidOrOpts instanceof Set)) {
        hardAvoid = avoidOrOpts.hardAvoid || avoidOrOpts.avoidTiles || null;
        softAvoid = avoidOrOpts.softAvoid || avoidOrOpts.softAvoidTiles || null;
        avoidGoalToo = Boolean(avoidOrOpts.avoidGoalToo);
      } else if (avoidOrOpts instanceof Set) {
        hardAvoid = avoidOrOpts;
      } else if (avoidOrOpts !== null && avoidOrOpts !== undefined) {
        hardAvoid = new Set([avoidOrOpts]);
      }
      if (avoidGoalToo && hardAvoid?.has(to)) return null;
      if (from === to) return [];
      const hasHard = Boolean(hardAvoid && hardAvoid.size > 0);
      const hasSoft = Boolean(softAvoid && softAvoid.size > 0);
      const options = (hasHard || hasSoft) ? {
        avoidTiles: hardAvoid,
        strictAvoid: hasHard,
        avoidGoalToo,
        softAvoidTiles: softAvoid,
      } : null;
      const route = this.findPathAStar(from, to, false, options);
      return route.length ? route : null;
    }


    _campaignAttackRoute(from, target, hazards) {
      return this._campaignPath(from, target.anchor_id, {
        hardAvoid: hazards?.hardAvoid,
        softAvoid: hazards?.softAvoid,
      });
    }

    _campaignRallyDistance(target, rallyId) {
      return this.sim.bfsGraphDist([target.anchor_id], true, 10).get(rallyId) ?? 0;
    }

    _campaignRallyCandidates(target, origins, hazards, excludeRallyId = null) {
      const sim = this.sim;
      const territory = new Set(target.tiles || []);
      const ring = sim.bfsGraphDist([target.anchor_id], true, 10);
      const ranks = [];
      for (const [id, distance] of ring) {
        if (distance < 6 || id === excludeRallyId || territory.has(id) || hazards?.hardAvoid?.has(id)) continue;
        const p = sim.provById.get(id);
        if (!p?.passable || p.isFloodedNow || p.kind === 'tribe' || p.kind === 'border_exit') continue;
        const holder = sim.settlementById.get(p.settlement_id);
        if (holder && !holder.is_reserved_slot && holder.owner !== 'player') continue;
        const landCost = p.owner === 'player' ? 0 : 12;
        const travel = origins.reduce((sum, origin) =>
          sum + Math.hypot(origin.centroid_200[0] - p.centroid_200[0], origin.centroid_200[1] - p.centroid_200[1]), 0);
        ranks.push({ id, score: distance + landCost + travel / Math.max(1, origins.length) });
      }
      ranks.sort((a, b) => a.score - b.score || a.id - b.id);
      return ranks.map(({ id }) => id);
    }

    _alliedAttackUnits(targetId) {
      return this.actors.filter((a) => {
        const d = a.alliedDeployment;
        if (!d || d.mode !== 'attack' || d.targetId !== targetId || d.returning || d.fought || a.hp <= 0 ||
            this.sim.totalDays >= d.expires) return false;
        const pact = this.sim.getNpcAlliance(d.allyId);
        return pact && this.sim.getPlayerOffensiveWar(targetId)?.uid === d.targetUid && pact.wars[targetId] === d.targetUid;
      });
    }

    _assembledMen(armies) {
      return armies.reduce((sum, a) => sum + Math.max(0, a.hp || 0), 0);
    }

    _orderRallyReinforcements(target, rallyId, units, battle, campaign = null) {
      const hazards = this._getCampaignHazardTiles(campaign?.id);
      const rallyHard = new Set([...hazards.hardAvoid, ...(target.tiles || []), target.anchor_id]);
      const orders = campaign || { phase: 'rally' };
      for (const a of units) {
        if (this.isActorInCombat(a.id)) continue;
        if (a.provId === target.anchor_id) {
          if (this._joinExistingCombat(battle, a, true) && a.alliedDeployment) a.alliedDeployment.fought = true;
        } else if (a.provId === rallyId || a.rallyReinforceBattleId === battle.id) {
          a.rallyReinforceBattleId = battle.id;
          if (a.alliedDeployment) a.alliedDeployment.marching = true;
          this._directCampaignUnit({ ...orders, phase: 'siege' }, a, target.anchor_id, hazards);
        } else {
          this._directCampaignUnit(orders, a, rallyId, rallyHard, hazards.softAvoid);
        }
      }
    }

    _selectCampaignRally(target, groupsOrActive, hazards, opts = {}) {
      const requireAll = Boolean(opts.requireAll);
      const excludeRallyId = opts.excludeRallyId ?? null;
      const targetTile = this.sim.provById.get(target?.anchor_id);
      if (!targetTile) return null;
      const rallyHard = new Set([...(hazards?.hardAvoid || []), ...(target.tiles || []), target.anchor_id]);
      const hasSiegeApproach = targetTile.neighbors.some((edge) => {
        const neighbor = this.sim.provById.get(edge.id);
        return neighbor?.passable && !neighbor.isFloodedNow && !hazards?.hardAvoid?.has(edge.id)
          && (edge.crossing !== 'river' || this.sim.hasBridgeBetween(target.anchor_id, edge.id));
      });
      if (!hasSiegeApproach) return null;
      const starts = requireAll ? groupsOrActive.map(({ a }) => a.provId) : groupsOrActive.map(({ leader }) => leader.anchor_id);
      const origins = starts.map((id) => this.sim.provById.get(id)).filter(Boolean);
      const possibleMen = requireAll ? this._assembledMen(groupsOrActive.map(({ a }) => a)) :
        groupsOrActive.reduce((sum, group) => sum + group.quote.actualGain +
          group.children.reduce((total, m) => total + (m.quote.ok ? m.quote.actualGain : 0), 0), 0);
      let best = null;
      let searched = 0;
      for (const id of this._campaignRallyCandidates(target, origins, hazards, excludeRallyId)) {
        if (best && searched >= 12) break;
        searched++;
        const rally = this.sim.provById.get(id);
        if (!this._campaignAttackRoute(id, target, hazards)) continue;

        if (requireAll) {
          let eta = 0;
          let troops = 0;
          let okAll = true;
          const routes = new Map();
          for (const entry of groupsOrActive) {
            const a = entry.a;
            const route = this._campaignPath(a.provId, rally.id, {
              hardAvoid: rallyHard,
              softAvoid: hazards?.softAvoid,
              avoidGoalToo: true,
            });
            if (!route) {
              okAll = false;
              break;
            }
            const days = this._estimateActorEtaDays({ ...a, path: route });
            routes.set(a.id, route);
            troops += Math.max(0, a.hp || entry.m?.men || 0);
            eta = Math.max(eta, days);
          }
          if (!okAll) continue;
          if (!best || troops > best.troops || (troops === best.troops
            && (eta < best.eta || (eta === best.eta && String(rally.id) < String(best.rallyId))))) {
            best = { rallyId: rally.id, routes, troops, eta };
          }
        } else {
          const units = [];
          let eta = 0;
          let troops = 0;
          for (const { leader, children, quote } of groupsOrActive) {
            const leaderRoute = this._campaignPath(leader.anchor_id, rally.id, {
              hardAvoid: rallyHard,
              softAvoid: hazards?.softAvoid,
              avoidGoalToo: true,
            });
            if (!leaderRoute) continue;
            const members = [{ settlement: leader, quote, route: leaderRoute }];
            for (const member of children) {
              if (!member.quote.ok) continue;
              const mRoute = this._campaignPath(member.settlement.anchor_id, rally.id, {
                hardAvoid: rallyHard,
                softAvoid: hazards?.softAvoid,
                avoidGoalToo: true,
              });
              if (mRoute) members.push({ ...member, route: mRoute });
            }
            for (const member of members) {
              const days = this._estimateActorEtaDays({ provId: member.settlement.anchor_id, path: member.route });
              units.push({ ...member, leaderId: leader.id, eta: days });
              troops += member.quote.actualGain;
              eta = Math.max(eta, days);
            }
          }
          if (opts.needsEligibleLeader && !units.some((unit) => unit.settlement.id === unit.leaderId
            && this._campaignCanLead(unit.settlement, target))) continue;
          if (troops && (!best || troops > best.troops || (troops === best.troops
            && (eta < best.eta || (eta === best.eta && String(rally.id) < String(best.rallyId)))))) {
            best = { rallyId: rally.id, units, troops, eta };
          }
        }
        if (best?.troops >= possibleMen) break;
      }
      return best;
    }

    previewCampaign(targetId, selectedIds, sponsor = null) {
      const target = this.sim.settlementById.get(targetId);
      const royalBlock = this.sim.getRoyalCapitalAttackBlock(target);
      if (royalBlock) return { ok: false, msg: royalBlock };
      if ((sponsor ? this.autonomousCampaign : this.campaign) || this.pendingConquest) {
        return { ok: false, msg: '须等当前征讨和战果处置结束。' };
      }
      if (!this.isCampaignTarget(target, false, sponsor)) return { ok: false, msg: '此聚落目前不能成为会盟征讨目标。' };
      if ([this.campaign, this.autonomousCampaign].some((c) => c?.targetId === targetId
        && !['returning', 'awaitingOrder'].includes(c.phase))) return { ok: false, msg: '该聚落已有联军在进攻。' };
      if (sponsor && (sponsor.autonomousWarfare === false || sponsor.crisisState
        || !this.sim.canAwardConquest(targetId, sponsor.id, true).ok)) {
        return { ok: false, msg: '发起属邑当前无法自行出征或收附该目标。' };
      }
      if (this.getCombatAtProv(target.anchor_id) || this.actors.some((a) => a.targetAttackSettlementId === targetId)) {
        return { ok: false, msg: '该村已有进攻命令或正在交战。' };
      }
      const selected = Array.isArray(selectedIds) ? new Set(selectedIds) : null;
      const groups = this.getCampaignResponders(sponsor).filter(({ leader, quote }) => quote.ok && (!selected || selected.has(leader.id)));
      if (!groups.length) return { ok: false, msg: '没有可出兵的直属属邑。' };
      if (!groups.some(({ leader }) => this._campaignCanLead(leader, target))) {
        return { ok: false, msg: `至少需要一家能出兵的 T${target.tier || 1} 或更高等阶属邑带队。` };
      }
      const hazards = this._getCampaignHazardTiles();
      const best = this._selectCampaignRally(target, groups, hazards, { needsEligibleLeader: true });
      if (!best) return { ok: false, msg: '没有合资格属邑能抵达共同集结地，或渡河路线已中断。' };
      const ration = this._campaignRationBudget(target, best.rallyId, best.units.map((unit) => ({
        home: unit.settlement, men: unit.quote.actualGain, daysToRally: unit.eta,
      })), hazards);
      if (!ration) return { ok: false, msg: '联军缺少可通行的往返路线。' };
      const grainCost = Math.ceil(ration.provisions / 10);
      const grain = sponsor ? this.sim.ensureSettlementStock(sponsor).grain : this.sim.resources.grain;
      return { ok: true, target, ...best, garrison: this._getSiegeGarrisonSpec(target),
        grainCost, grain, returnRations: ration.returnRations,
        justification: this.sim.evaluateWarJustification(target, { isSurprise: false }) };
    }

    startCampaign(targetId, selectedIds, amounts = {}, sponsor = null) {
      const preview = this.previewCampaign(targetId, selectedIds, sponsor);
      if (!preview.ok) return preview;
      const funds = this.sim.quotePublicTransfer(sponsor ? {} : amounts, ['grain', 'salt', 'wealth']);
      if (!funds.ok) return funds;
      if (preview.grain < preview.grainCost + funds.transfer.grain) {
        return { ok: false, msg: `军粮不足，须预拨 ${preview.grainCost} 粮，另计悬赏。` };
      }
      if (sponsor && preview.troops <= preview.garrison.expectedHp) {
        return { ok: false, msg: '发起邑兵力不足。' };
      }
      const id = 'campaign_' + (++this._campaignSeq);
      const campaign = {
        id, targetId, targetUid: preview.target.entityUid, targetName: preview.target.name,
        rallyId: preview.rallyId, phase: 'rally', deadline: this.sim.totalDays + preview.eta + 15,
        bounty: funds.transfer, bountyStatus: 'held', members: [],
        sponsorId: sponsor?.id || null, sponsorUid: sponsor?.entityUid || null,
        grainRations: preview.grainCost * 10, returnRations: preview.returnRations,
        grainChargedDay: this.sim.totalDays,
      };
      for (const item of preview.units) {
        const sid = item.settlement.id;
        if (sid !== item.leaderId && !campaign.members.some((m) => m.sid === item.leaderId)) continue;
        const levy = this.levyVassalMilitia(sid, { campaignId: id, campaignParentId: item.leaderId });
        if (!levy.ok) continue;
        campaign.members.push({ sid, uid: item.settlement.entityUid, leaderId: item.leaderId, actorId: levy.army.id,
          name: item.settlement.name, men: levy.levyCount, returnDeadline: null });
        this.orderMove(levy.army.id, campaign.rallyId, { campaignId: id, precomputedPath: item.route, quiet: true });
      }
      if (!campaign.members.length) return { ok: false, msg: '当前已无可动员的联军。' };
      const stock = this._campaignGrainStock(campaign);
      stock.grain -= preview.grainCost;
      for (const key of Object.keys(campaign.bounty)) this.sim.resources[key] -= campaign.bounty[key];
      if (sponsor) this.autonomousCampaign = campaign;
      else this.campaign = campaign;
      this._openCampaignWar(campaign, preview.target, campaign.members.map(({ actorId }) => this.actors.find((a) => a.id === actorId)));
      const msg = '【会盟征讨】' + campaign.members.length + ' 邑共发 ' +
        campaign.members.reduce((sum, m) => sum + m.men, 0) + ' 人，集结攻取【' + campaign.targetName + '】。';
      this.sim.pushEvent(msg);
      this.audio?.play('march');
      return { ok: true, msg };
    }

    _campaignTarget(campaign) {
      const s = this.sim.settlementById.get(campaign.targetId);
      return s?.entityUid === campaign.targetUid && this.isCampaignTarget(s, true) ? s : null;
    }

    _considerAutonomousCampaign() {
      if (this.autonomousCampaign || this.sim.totalDays <= 0 || this.sim.totalDays % 30 !== 0) return;
      for (const sponsor of this.sim.getExternalVassals()) {
        if (sponsor.autonomousWarfare === false || sponsor.crisisState || !this.canLevyVassalMilitia(sponsor.id).ok) continue;
        const nearby = this.sim.bfsGraphDist([sponsor.anchor_id], true, 12);
        const targets = this.sim.settlements.filter((target) => nearby.has(target.anchor_id)
          && this._campaignCanLead(sponsor, target) && this.isCampaignTarget(target, false, sponsor)
          && (!target.protectorId || this.sim.isSettlementHostile(target))
          && this.sim.canAwardConquest(target.id, sponsor.id, true).ok);
        targets.sort((a, b) => nearby.get(a.anchor_id) - nearby.get(b.anchor_id) || a.id.localeCompare(b.id));
        for (const target of targets) {
          if (this.startCampaign(target.id, [sponsor.id], {}, sponsor).ok) return;
        }
      }
    }

    previewCampaignContinuation(targetId) {
      const campaign = this.campaign;
      const target = this.sim.settlementById.get(targetId);
      const fail = (msg) => ({ ok: false, msg });
      if (campaign?.phase !== 'awaitingOrder' || this.pendingConquest) return fail('联军尚未等待下一道征讨令。');
      if (!this.isCampaignTarget(target) || this.autonomousCampaign?.targetId === targetId
        || this.getCombatAtProv(target?.anchor_id) || this.actors.some((army) => army.targetAttackSettlementId === targetId)) {
        return fail('此聚落目前不能成为续征目标。');
      }
      const active = campaign.members.map((member) => ({
        member, home: this._campaignMemberHome(member),
        army: this.actors.find((unit) => unit.id === member.actorId && unit.hp > 0 && unit.faction === 'player'),
      })).filter(({ member, home, army }) => !member.withdrawing && home && army && !this.isActorInCombat(army.id));
      if (!active.some(({ member, home }) => member.sid === member.leaderId
        && this.sim.isDirectPlayerSubject(home) && this._campaignCanLead(home, target))) {
        return fail(`没有幸存的 T${target.tier || 1} 或以上属邑可以带队。`);
      }
      const leaders = new Set(active.filter(({ member, home }) => member.sid === member.leaderId
        && this.sim.isDirectPlayerSubject(home)).map(({ member }) => member.sid));
      const hazards = this._getCampaignHazardTiles(campaign.id);
      const formation = active.filter(({ member, home }) => leaders.has(member.leaderId) &&
        (member.sid === member.leaderId || this.sim.getSubjectSuzerain(home)?.id === member.leaderId));
      let provisions = 0;
      let returnRations = 0;
      let eta = 0;
      for (const item of formation) {
        const { army, home } = item;
        item.route = this._campaignAttackRoute(army.provId, target, hazards);
        const back = this._campaignPath(target.anchor_id, home.anchor_id);
        if (!item.route || !back) return fail('联军缺少可通行的续征或返乡路线。');
        const travel = this._estimateActorEtaDays({ ...army, path: item.route });
        const returnDays = this._estimateActorEtaDays({ ...army, provId: target.anchor_id, path: back });
        returnRations += army.hp * returnDays;
        provisions += army.hp * (travel + 10 + returnDays);
        eta = Math.max(eta, travel);
      }
      const troops = this._assembledMen(formation.map(({ army }) => army));
      const garrison = this._getSiegeGarrisonSpec(target);
      if (troops <= garrison.expectedHp) return fail(`幸存联军 ${troops} 人，须多于预计守军 ${garrison.expectedHp} 人。`);
      return {
        ok: true, target, formation, eta, returnRations, troops, garrison,
        grainCost: Math.ceil(Math.max(0, provisions - (campaign.grainRations || 0)) / 10),
        grain: this.sim.resources.grain, justification: this.sim.evaluateWarJustification(target, { isSurprise: false }),
      };
    }

    continueCampaign(targetId, amounts = {}) {
      const preview = this.previewCampaignContinuation(targetId);
      if (!preview.ok) return preview;
      const funds = this.sim.quotePublicTransfer(amounts, ['grain', 'salt', 'wealth']);
      if (!funds.ok) return funds;
      if (preview.grain < preview.grainCost + funds.transfer.grain) {
        return { ok: false, msg: `续征须补 ${preview.grainCost} 粮，另计悬赏。` };
      }
      const campaign = this.campaign;
      const { target, formation } = preview;
      this.sim.resources.grain -= preview.grainCost;
      for (const key of Object.keys(funds.transfer)) this.sim.resources[key] -= funds.transfer[key];
      Object.assign(campaign, {
        targetId, targetUid: target.entityUid, targetName: target.name, phase: 'march',
        deadline: this.sim.totalDays + preview.eta + 15, bounty: funds.transfer, bountyStatus: 'held',
        grainRations: (campaign.grainRations || 0) + preview.grainCost * 10,
        returnRations: preview.returnRations, grainChargedDay: this.sim.totalDays,
        vanguardIds: formation.map(({ army }) => army.id),
      });
      for (const { army, route } of formation) {
        delete army.rallyReinforceBattleId;
        this.orderMove(army.id, target.anchor_id, { campaignId: campaign.id, precomputedPath: route, quiet: true });
      }
      this._openCampaignWar(campaign, target, formation.map(({ army }) => army));
      const msg = `【续征】幸存联军 ${preview.troops} 人，发兵攻打${target.name}。`;
      this.sim.pushEvent(msg);
      return { ok: true, msg };
    }

    _campaignMemberHome(m) {
      const s = this.sim.settlementById.get(m.sid);
      return s && !s.is_reserved_slot && s.entityUid === m.uid && s.owner === 'player' ? s : null;
    }

    _releaseCampaignOrigin(sid) {
      const m = [this.campaign, this.autonomousCampaign].map((c) => c?.members.find((it) => it.sid === sid)).find(Boolean);
      if (m && this.actors.some((a) => a.id === m.actorId && a.faction === 'player')) this.handleSettlementRebellion(sid);
      const released = this._removeActorsWhere((a) => a.faction === 'rebel' && a.sourceSettlementId === sid);
      for (const cb of [...this.combats]) {
        if (released.has(cb.enemy?.id)) {
          this._distributeCombatUnitsAfterEnd(cb, cb.player.hp > 0);
          this._distributeEnemyUnitsAfterEnd(cb);
          this.combats = this.combats.filter((b) => b !== cb);
          if (this.focusedCombatId === cb.id) this.focusedCombatId = this.combats[0]?.id || null;
        } else {
          const remaining = cb.enemyUnits.filter((u) => !released.has(u.id));
          const lost = cb.enemyUnits.length - remaining.length;
          if (lost) {
            const before = cb.enemyUnits.reduce((sum, u) => sum + u.contributeHp, 0);
            const after = remaining.reduce((sum, u) => sum + u.contributeHp, 0);
            cb.enemy.hp = Math.max(1, Math.round(cb.enemy.hp * after / Math.max(1, before)));
            cb.enemyUnits = remaining;
          }
        }
      }
    }

    _endCampaignOrders(reason, c = this.campaign) {
      if (!c || c.phase === 'returning') return;
      if (c.bountyStatus === 'held') {
        for (const key of Object.keys(c.bounty)) this.sim.resources[key] += c.bounty[key];
        c.bountyStatus = 'refunded';
      }
      c.phase = 'returning';
      if (!c.sponsorId) for (const a of this._alliedAttackUnits(c.targetId)) a.alliedDeployment.fought = true;
      this.sim.pushEvent('【会盟战报】' + reason + ' 幸存联军返乡归农。');
      for (const m of c.members) this._orderCampaignReturn(c, m);
    }

    cancelCampaign() {
      const c = this.campaign;
      if (!c || c.phase === 'returning' || c.phase === 'disposition') {
        return { ok: false, msg: '当前没有可撤回的征讨。' };
      }
      this._endCampaignOrders('宗主撤回征讨令。');
      return { ok: true };
    }

    _orderCampaignReturn(c, m) {
      const a = this.actors.find((actor) => actor.id === m.actorId && actor.faction === 'player');
      if (!a) return false;
      m.withdrawing = true;
      if (this.isActorInCombat(a.id)) return true;
      const home = this._campaignMemberHome(m);
      if (!home || a.provId === home.anchor_id) {
        this._removeActor(a.id);
        return false;
      }
      if (m.returnDeadline === null) {
        const route = this._campaignPath(a.provId, home.anchor_id);
        m.returnDeadline = this.sim.totalDays + this._estimateActorEtaDays({ ...a, path: route || [] }) + 15;
        a.path = [];
        a.targetAttackSettlementId = null;
      }
      if (this.sim.totalDays > m.returnDeadline) {
        this.sim.pushEvent('【联军解编】' + m.name + '返乡路阻，余众就地解编。');
        this._removeActor(a.id);
        return false;
      }
      this._directCampaignUnit(c, a, home.anchor_id);
      return true;
    }

    _directCampaignUnit(c, a, goal, avoidOrOpts = null, softAvoid = null) {
      if (this.isActorInCombat(a.id) || a.provId === goal) return true;
      const hardAvoid = avoidOrOpts instanceof Set
        ? avoidOrOpts
        : (avoidOrOpts && typeof avoidOrOpts === 'object' ? (avoidOrOpts.hardAvoid || avoidOrOpts.avoidTiles) : (avoidOrOpts ? new Set([avoidOrOpts]) : null));
      const softTiles = softAvoid || (avoidOrOpts && typeof avoidOrOpts === 'object' ? avoidOrOpts.softAvoid : null);
      const pathHitsBlocked = a.path?.some((id) => this.sim.provById.get(id)?.isFloodedNow || hardAvoid?.has(id));
      if (a.path?.length > 0 && a.path.at(-1) === goal && !pathHitsBlocked) return true;
      const route = this._campaignPath(a.provId, goal, {
        hardAvoid,
        softAvoid: softTiles,
        avoidGoalToo: Boolean(c.phase === 'rally'),
      });
      if (route) {
        this.orderMove(a.id, goal, { campaignId: c.id, allianceOrder: Boolean(a.alliedDeployment), precomputedPath: route, quiet: true });
        return true;
      }
      a.path = [];
      return false;
    }

    _stepCampaign(c = this.campaign) {
      if (!c || c.phase === 'disposition') return;
      this._stepCampaignGrain(c);
      if (c.phase === 'returning') {
        for (const battle of [...this.combats]) {
          if (battle.campaignId === c.id && battle.day > 3) this.retreatFromCombat(battle.id, { campaignOrder: true });
        }
        let any = false;
        for (const m of c.members) if (this._orderCampaignReturn(c, m)) any = true;
        if (!any) {
          delete this.corpsLeaders['corps_' + c.id];
          const stock = this._campaignGrainStock(c);
          if (stock && c.grainRations > 0) {
            const refund = c.grainRations / 10;
            stock.grain = Number((stock.grain + refund).toFixed(2));
            this.sim.pushEvent(`【联军归仓】余粮 ${refund} 入库。`);
          }
          if (c.sponsorId) this.autonomousCampaign = null;
          else this.campaign = null;
          this.syncMobilizedLabor();
        }
        return;
      }
      if (c.phase === 'awaitingOrder') return;
      const sponsor = this._campaignSponsor(c);
      if (c.sponsorId && (!this.sim.isDirectPlayerSubject(sponsor) || sponsor.autonomousWarfare === false)) {
        this._endCampaignOrders('发起邑已变更军令，自主征讨结束。', c);
        return;
      }
      const target = this._campaignTarget(c);
      if (!target) {
        this._endCampaignOrders('目标已易主或失效，征讨终止。', c);
        return;
      }
      if (c.phase === 'siege') {
        const battle = this.combats.find((b) => b.campaignId === c.id);
        if (!battle) {
          this._endCampaignOrders('围攻已中断。', c);
        } else {
          const own = this.actors.filter((a) => a.campaignId === c.id && a.faction === 'player' && a.hp > 0 &&
            c.members.some((m) => m.actorId === a.id && !m.withdrawing));
          const allies = sponsor ? [] : this._alliedAttackUnits(target.id);
          this._orderRallyReinforcements(target, c.rallyId, [...own, ...allies], battle, c);
        }
        return;
      }
      const active = [];
      for (const m of c.members) {
        if (m.withdrawing) {
          this._orderCampaignReturn(c, m);
          continue;
        }
        const a = this.actors.find((actor) => actor.id === m.actorId && actor.faction === 'player' && actor.hp > 0);
        if (!a) continue;
        const home = this._campaignMemberHome(m);
        const leader = this.sim.settlementById.get(m.leaderId);
        if (!home || !this.sim.isDirectPlayerSubject(leader) || (m.sid !== m.leaderId && this.sim.getSubjectSuzerain(home) !== leader)) {
          this._orderCampaignReturn(c, m);
          continue;
        }
        active.push({ m, a });
      }
      const canLead = (actor) => {
        const member = c.members.find((m) => m.actorId === actor.id);
        return member && member.sid === member.leaderId && this._campaignCanLead(this._campaignMemberHome(member), target);
      };
      const hasLeaderActive = active.some(({ a }) => canLead(a));
      if (!active.length || !hasLeaderActive) {
        this._endCampaignOrders('无同阶或更高等阶的直属属邑可带队，征讨终止。', c);
        return;
      }

      const activeLeaderIds = new Set(active.filter(({ m }) => m.sid === m.leaderId).map(({ m }) => m.sid));
      const formation = [];
      for (const item of active) {
        if (activeLeaderIds.has(item.m.leaderId)) formation.push(item);
        else this._orderCampaignReturn(c, item.m);
      }


      const allies = sponsor ? [] : this._alliedAttackUnits(target.id);
      const armies = [...formation.map(({ a }) => a), ...allies];
      const defense = this._getSiegeGarrisonSpec(target).expectedHp;
      const hazards = this._getCampaignHazardTiles(c.id);
      const rallyHard = new Set([...hazards.hardAvoid, ...(target.tiles || []), target.anchor_id]);

      if (c.phase === 'rally') {
        const rallyProv = this.sim.provById.get(c.rallyId);
        const assaultRoute = rallyProv?.passable && !rallyProv.isFloodedNow &&
          !rallyHard.has(c.rallyId) && this._campaignRallyDistance(target, c.rallyId) >= 6
          ? this._campaignAttackRoute(c.rallyId, target, hazards) : null;
        const ready = [];
        let needsReroute = !assaultRoute;
        for (const a of armies) {
          if (this.isActorInCombat(a.id)) continue;
          if (assaultRoute && a.provId === c.rallyId) ready.push(a);
          else if (assaultRoute && !this._directCampaignUnit(c, a, c.rallyId, rallyHard, hazards.softAvoid)) needsReroute = true;
        }
        if (assaultRoute && ready.some(canLead) && this._assembledMen(ready) > defense && !this.getCombatAtProv(target.anchor_id)) {
          c.phase = 'march';
          c.vanguardIds = ready.map((a) => a.id);
          c.deadline = this.sim.totalDays + this._estimateActorEtaDays({ provId: c.rallyId, path: assaultRoute }) + 15;
          for (const a of ready) {
            if (a.alliedDeployment) a.alliedDeployment.marching = true;
            this.orderMove(a.id, target.anchor_id, { campaignId: c.id, allianceOrder: true, precomputedPath: assaultRoute, quiet: true });
          }
          this.sim.pushEvent('【会盟进军】已会师 ' + this._assembledMen(ready) + ' 人，超过守军 ' + defense + ' 人，先行出征。');
          return;
        }
        if (this.sim.totalDays > c.deadline) {
          this._endCampaignOrders('联军逾期未能集结足够兵力或攻村道路受阻，全军返乡并退回未发悬赏。', c);
          return;
        }
        if (needsReroute) {
          const rerally = this._selectCampaignRally(target, armies.map((a) => ({ a })), hazards, {
            requireAll: true,
            excludeRallyId: assaultRoute ? null : c.rallyId,
          });
          if (rerally) {
            const changed = rerally.rallyId !== c.rallyId;
            c.rallyId = rerally.rallyId;
            for (const a of armies) {
              if (this.isActorInCombat(a.id)) continue;
              const route = rerally.routes.get(a.id);
              if (route?.length) this.orderMove(a.id, c.rallyId, { campaignId: c.id, allianceOrder: true, precomputedPath: route, quiet: true });
              else if (a.provId === c.rallyId) { a.path = []; a.stepProgress = 0; }
            }
            if (changed) {
              const rp = this.sim.provById.get(c.rallyId);
              this.sim.pushEvent('【会盟改址】原集结点或道路受阻，联军改赴【' + (rp?.name || c.rallyId) + '】。');
            }
          } else {
            for (const a of armies) {
              if (this.isActorInCombat(a.id)) continue;
              a.path = [];
              if (hazards.hardAvoid.has(a.provId)) {
                const safe = this.sim.provById.get(a.provId)?.neighbors.find((edge) =>
                  !rallyHard.has(edge.id) && this._campaignPath(a.provId, edge.id)?.length === 1);
                if (safe) this.orderMove(a.id, safe.id, { campaignId: c.id, allianceOrder: true, precomputedPath: [safe.id], quiet: true });
              }
            }
          }
        }
        return;
      }

      const committed = new Set(c.vanguardIds || formation.map(({ a }) => a.id));
      const vanguard = armies.filter((a) => committed.has(a.id));
      const available = armies.filter((a) => !committed.has(a.id) && a.provId === c.rallyId && !this.isActorInCombat(a.id));
      if (this._assembledMen(vanguard) <= defense && this._assembledMen([...vanguard, ...available]) > defense) {
        const supportRoute = this._campaignAttackRoute(c.rallyId, target, hazards);
        if (supportRoute) {
          for (const a of available) {
            committed.add(a.id);
            if (a.alliedDeployment) a.alliedDeployment.marching = true;
          }
          c.vanguardIds = [...committed];
          c.deadline = Math.max(c.deadline, this.sim.totalDays + this._estimateActorEtaDays({ provId: c.rallyId, path: supportRoute }) + 15);
        }
      }
      const arrived = [];
      for (const a of armies) {
        if (this.isActorInCombat(a.id)) continue;
        if (!committed.has(a.id)) {
          this._directCampaignUnit({ ...c, phase: 'rally' }, a, c.rallyId, rallyHard, hazards.softAvoid);
        } else if (a.provId === target.anchor_id) {
          arrived.push(a);
        } else {
          this._directCampaignUnit(c, a, target.anchor_id, hazards);
        }
      }
      const battleHere = this.getCombatAtProv(target.anchor_id);
      if (arrived.some(canLead) && this._assembledMen(arrived) > defense && !battleHere) {
        const commander = arrived.find(canLead);
        if (!this._beginVillageSiege(commander, target, c.id)) {
          this._endCampaignOrders('联军无法开始攻村，全军返乡并退回悬赏。', c);
          return;
        }
        const battle = this.getCombatAtProv(target.anchor_id);
        for (const a of arrived) {
          if (a === commander || this._joinExistingCombat(battle, a, true)) {
            if (a.alliedDeployment) a.alliedDeployment.fought = true;
          }
        }
        c.phase = 'siege';
      } else if (this.sim.totalDays > c.deadline) {
        this._endCampaignOrders('联军进军逾期未能形成兵力优势，全军返乡并退回未发悬赏。', c);
      }
    }

    _payCampaignBounty(combat) {
      const c = this._campaignFor(combat.campaignId);
      if (c?.id !== combat.campaignId || c.bountyStatus !== 'held') return;
      const recipients = (combat.playerUnits || []).flatMap((u) => {
        const m = c.members.find((m) => m.actorId === u.id);
        const home = m && this._campaignMemberHome(m);
        return home && u.contributeHp > 0 ? [{ home, men: u.contributeHp }] : [];
      });
      const total = recipients.reduce((sum, r) => sum + r.men, 0);
      if (!total) {
        for (const key of Object.keys(c.bounty)) this.sim.resources[key] += c.bounty[key];
        c.bountyStatus = 'refunded';
        return;
      }
      c.bountyStatus = 'paid';
      const paid = recipients.map((r) => ({ ...r, amounts: {} }));
      for (const [key, amount] of Object.entries(c.bounty)) {
        const shares = paid.map((r) => {
          const weighted = BigInt(amount) * BigInt(r.men);
          r.amounts[key] = Number(weighted / BigInt(total));
          return { r, remainder: Number(weighted % BigInt(total)) };
        }).sort((a, b) => b.remainder - a.remainder || a.r.home.id.localeCompare(b.r.home.id));
        const left = amount - paid.reduce((sum, r) => sum + r.amounts[key], 0);
        for (let i = 0; i < left; i++) shares[i].r.amounts[key]++;
        for (const { home, amounts } of paid) this.sim.ensureSettlementStock(home)[key] += amounts[key];
      }
      if (Object.values(c.bounty).some(Boolean)) {
        this.sim.pushEvent('【会盟分赏】' + paid.map(({ home, amounts }) => home.name + ' ' +
          amounts.grain + '粮/' + amounts.salt + '盐/' + amounts.wealth + '财').join('、') + '。');
      }
    }

    _validateCampaignSave(saved, actorIds, combats) {
      if (!Number.isSafeInteger(saved.campaignSeq ?? 0) || (saved.campaignSeq ?? 0) < 0) return false;
      if (saved.campaign?.sponsorId || (saved.autonomousCampaign && !saved.autonomousCampaign.sponsorId)) return false;
      const campaigns = [saved.campaign, saved.autonomousCampaign].filter(Boolean);
      const ids = new Set(campaigns.map((c) => c.id));
      if (ids.size !== campaigns.length) return false;
      const pending = saved.pendingConquestState?.campaignId;
      if (pending && pending !== saved.campaign?.id) return false;
      if (saved.actors.some((a) => a.campaignId && !ids.has(a.campaignId)) || combats.some((b) => b.campaignId && !ids.has(b.campaignId))) return false;
      return campaigns.every((c) => this._validateCampaignOrder(c, saved, actorIds, combats));
    }

    _validateCampaignOrder(c, saved, actorIds, combats) {
      const sequence = typeof c.id === 'string' && /^campaign_[1-9]\d*$/.test(c.id) ? Number(c.id.slice(9)) : 0;
      if (!sequence || sequence > (saved.campaignSeq || 0)
        || !['rally', 'march', 'siege', 'disposition', 'awaitingOrder', 'returning'].includes(c.phase)
        || !['held', 'paid', 'refunded'].includes(c.bountyStatus)
        || !Number.isSafeInteger(c.deadline) || !this.sim.provById.has(c.rallyId)
        || typeof c.targetName !== 'string' || typeof c.targetUid !== 'string'
        || !Array.isArray(c.members) || !c.members.length || !c.bounty) return false;
      if (c.sponsorId && (typeof c.sponsorId !== 'string' || typeof c.sponsorUid !== 'string'
        || c.phase === 'disposition' || c.phase === 'awaitingOrder')) return false;
      if (c.grainRations != null && [c.grainRations, c.returnRations, c.grainChargedDay].some((n) => !Number.isSafeInteger(n) || n < 0)) return false;
      if (['grain', 'salt', 'wealth'].some((k) => !Number.isSafeInteger(c.bounty[k]) || c.bounty[k] < 0)
        || Object.keys(c.bounty).length !== 3) return false;
      if (c.vanguardIds !== undefined && (!Array.isArray(c.vanguardIds) || c.vanguardIds.some((id) => typeof id !== 'string') ||
          new Set(c.vanguardIds).size !== c.vanguardIds.length)) return false;
      if (['rally', 'march', 'siege'].includes(c.phase) && c.bountyStatus !== 'held') return false;
      if (['disposition', 'awaitingOrder', 'returning'].includes(c.phase) && c.bountyStatus === 'held') return false;
      if ((c.phase === 'disposition') !== (saved.pendingConquestState?.campaignId === c.id)) return false;
      if (saved.pendingConquestState?.campaignId === c.id && saved.pendingConquestState.settlementId !== c.targetId) return false;
      if (c.phase === 'disposition' && !this._campaignTarget(c)) return false;
      if (combats.some((b) => b.campaignId === c.id && b.targetSettlementId !== c.targetId)) return false;
      const members = new Set();
      const originIds = new Set();
      for (const m of c.members) {
        if (!m || typeof m.sid !== 'string' || typeof m.uid !== 'string' || typeof m.leaderId !== 'string'
          || m.actorId !== 'army_' + c.id + '_' + m.sid || members.has(m.actorId) || originIds.has(m.sid)
          || !Number.isSafeInteger(m.men) || m.men <= 0
          || (m.returnDeadline !== null && !Number.isSafeInteger(m.returnDeadline))) return false;
        members.add(m.actorId);
        originIds.add(m.sid);
      }
      return saved.actors.every((a) => a.campaignId !== c.id || (actorIds.has(a.id) && members.has(a.id)));
    }

    canLevyVassalMilitia(settlementId, opts = {}) {
      const s = this.sim.settlementById.get(settlementId);
      const parent = opts.campaignParentId ? this.sim.getSubjectSuzerain(s) : null;
      if (!this.sim.isDirectPlayerSubject(s) && !(s?.owner === 'player' && parent?.id === opts.campaignParentId && this.sim.isDirectPlayerSubject(parent))) {
        return { ok: false, fullCap: false, levyCount: 0, room: 0, actualGain: 0, maxCap: 0, deployed: 0, archerUnlocked: false, archerCount: 0, frontCount: 0, woodCost: 0, wealthCost: 0, msg: '仅可向我方外姓附庸或宗支半直辖村征召协战乡勇。' };
      }
      const maxCap = this.sim.getSettlementMaxArmyCap(s);
      const deployed = this.getDeployedMenForSettlement(s.id);
      const room = Math.max(0, maxCap - deployed);
      const baseMen = Math.max(4, Math.min(12, Math.round(maxCap * 0.45))) + Math.max(0, (s.tier || 1) - 1);
      const levyCount = s.buildFocus === 'defense' ? Math.round(baseMen * 1.30) : baseMen;
      const batchLimit = Math.min(levyCount, room);
      const requested = opts.count == null ? batchLimit : opts.count;
      const actualGain = Math.min(batchLimit, Math.max(0, requested));
      const archerUnlocked = (s.tier || 1) >= 3;
      const reqArchers = Math.max(0, Math.min(actualGain, Math.round(Number(opts.archerCount) || 0)));
      const frontCount = Math.max(0, actualGain - reqArchers);
      const woodCost = reqArchers * 3;
      const wealthCost = reqArchers * 2;
      const curLoy = Math.max(0, Math.min(100, Math.round(s.vassalLoyalty ?? (s.isKinBranch ? 92 : 72))));
      if (!Number.isSafeInteger(requested) || (opts.count != null && (requested < 1 || requested > batchLimit))) {
        return { ok: false, actualGain: 0, msg: `【${s.name}】本次最多可征 ${batchLimit} 人。` };
      }
      const vassalCd = this.sim.getSettlementDraftCooldown(s.id);
      if (vassalCd.onCooldown) {
        return { ok: false, yearDone: true, onCooldown: true, cooldownDays: vassalCd.remainingDays, fullCap: false, loyalty: curLoy, levyCount, room, actualGain, maxCap, deployed, archerUnlocked, archerCount: reqArchers, frontCount, woodCost, wealthCost, msg: `【${s.name}】普通征召冷却中（余 ${vassalCd.remainingDays} 日 · 尚可征 ${batchLimit} 人）。` };
      }
      if (curLoy < 40) {
        return { ok: false, refuseLevy: true, fullCap: false, loyalty: curLoy, levyCount, room, actualGain, maxCap, deployed, archerUnlocked, archerCount: reqArchers, frontCount, woodCost, wealthCost, msg: `【${s.name}】忠心/好感跌破 40 预警线（当前 ${curLoy}），离心拒不应征！请先赐盐帛安抚。` };
      }
      if (room <= 0) {
        return { ok: false, fullCap: true, loyalty: curLoy, levyCount, room: 0, actualGain: 0, maxCap, deployed, archerUnlocked, archerCount: 0, frontCount: 0, woodCost: 0, wealthCost: 0, msg: `【${s.name}】在外协军已达本邑人口兵力上限（${deployed}/${maxCap} 人，按户数与聚落等阶），无法继续增编。` };
      }
      if (reqArchers > 0 && !archerUnlocked) {
        return { ok: false, archerLocked: true, fullCap: false, loyalty: curLoy, levyCount, room, actualGain, maxCap, deployed, archerUnlocked, archerCount: reqArchers, frontCount, woodCost, wealthCost, msg: `【${s.name}】须升至 T3 垒壁大鄙方可编练弓箭手。` };
      }
      if (reqArchers > 0 && ((this.sim.resources.wood || 0) < woodCost || (this.sim.resources.wealth || 0) < wealthCost)) {
        return { ok: false, archerResShort: true, fullCap: false, loyalty: curLoy, levyCount, room, actualGain, maxCap, deployed, archerUnlocked, archerCount: reqArchers, frontCount, woodCost, wealthCost, msg: `主邑资财不足，编练 ${reqArchers} 名弓箭手需 ${woodCost} 木石、${wealthCost} 财。` };
      }
      return { ok: true, fullCap: false, loyalty: curLoy, levyCount, room, actualGain, maxCap, deployed, archerUnlocked, archerCount: reqArchers, frontCount, woodCost, wealthCost, msg: '' };
    }

    _apportionLevies(count, capacities) {
      const total = capacities.reduce((sum, capacity) => sum + capacity, 0);
      if (!total) return capacities.map(() => 0);
      const shares = capacities.map((capacity) => Math.floor(count * capacity / total));
      const order = capacities.map((capacity, i) => ({ i, remainder: count * capacity % total }))
        .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
      const remainder = count - shares.reduce((sum, share) => sum + share, 0);
      for (let i = 0; i < remainder; i++) shares[order[i].i]++;
      return shares;
    }

    quoteVassalBatch(selectedIds, count = null, archers = 0) {
      const selected = new Set(selectedIds);
      const rows = this.getCampaignResponders().map(({ leader, quote }) => ({ settlement: leader, quote }));
      const capacities = rows.map(({ settlement, quote }) => selected.has(settlement.id) && quote.ok ? quote.actualGain : 0);
      const max = capacities.reduce((sum, capacity) => sum + capacity, 0);
      const men = count ?? max;
      const details = { rows, max, men };
      if (!Number.isSafeInteger(men) || men < 1 || men > max) {
        return { ...details, ok: false, maxArchers: 0, msg: max ? `可征 1 至 ${max} 人。` : '所选属邑目前无可征兵员。' };
      }
      const shares = this._apportionLevies(men, capacities);
      const archerCaps = rows.map(({ quote }, i) => quote.archerUnlocked ? shares[i] : 0);
      const maxArchers = archerCaps.reduce((sum, capacity) => sum + capacity, 0);
      if (!Number.isSafeInteger(archers) || archers < 0 || archers > maxArchers) {
        return { ...details, ok: false, maxArchers, msg: `可编入 0 至 ${maxArchers} 名弓手。` };
      }
      const bowShares = this._apportionLevies(archers, archerCaps);
      const orders = rows.map(({ settlement }, i) => ({ settlement, count: shares[i], archerCount: bowShares[i] }));
      const woodCost = archers * 3;
      const wealthCost = archers * 2;
      const ok = this.sim.resources.wood >= woodCost && this.sim.resources.wealth >= wealthCost;
      return { ...details, ok, maxArchers, orders, woodCost, wealthCost, archers,
        msg: ok ? '' : `公仓不足，弓手需 ${woodCost} 木石、${wealthCost} 财。` };
    }

    levyVassalBatch(selectedIds, count, archers) {
      const batch = this.quoteVassalBatch(selectedIds, count, archers);
      if (!batch.ok) return batch;
      const orders = batch.orders.filter((order) => order.count > 0);
      for (const order of orders) {
        const check = this.canLevyVassalMilitia(order.settlement.id, order);
        if (!check.ok) return check;
      }
      for (const order of orders) this.levyVassalMilitia(order.settlement.id, order);
      return { ...batch, msg: `已从 ${orders.length} 邑征召 ${batch.men} 人（前排 ${batch.men - batch.archers}，弓手 ${batch.archers}）。` };
    }

    levyVassalMilitia(settlementId, opts = {}) {
      const chk = this.canLevyVassalMilitia(settlementId, opts);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      const s = this.sim.settlementById.get(settlementId);
      const levyCount = chk.actualGain;
      const frontCount = chk.frontCount;
      const archerCount = chk.archerCount;
      const isKin = Boolean(s.isKinBranch || s.subType === 'kin_branch');
      const customName = opts.campaignId ? `联军 · ${s.name}` : (isKin ? `${s.name}宗兵` : `${s.name}协军`);
      const archerName = opts.campaignId ? `联军弓手 · ${s.name}` : (isKin ? `${s.name}宗弓` : `${s.name}协弓`);
      const spawnId = s.anchor_id;
      let frontArmy = null;
      let archerArmy = null;
      if (frontCount > 0) {
        frontArmy = this.mobilizeMilitia(spawnId, frontCount, false, {
          sourceSettlementId: s.id,
          originSettlementId: s.id,
          levyKind: isKin ? 'kin' : 'vassal',
          campaignId: opts.campaignId,
          customName,
          keepPos: true,
        });
      }
      const sharedCorpsId = frontArmy
        ? this._getDefaultCorpsIdForActor(frontArmy)
        : (opts.campaignId ? `corps_${opts.campaignId}` : `corps_vassal_${s.id}`);
      if (archerCount > 0) {
        archerArmy = this.mobilizeMilitia(spawnId, archerCount, false, {
          sourceSettlementId: s.id,
          originSettlementId: s.id,
          levyKind: isKin ? 'kin' : 'vassal',
          campaignId: opts.campaignId,
          unitKey: 'unit_archer',
          customName: archerName,
          corpsId: sharedCorpsId,
          keepPos: true,
        });
      }
      const army = frontArmy || archerArmy;
      if (!army) {
        return { ok: false, msg: `【${s.name}】兵员上限已满。` };
      }
      if (archerCount > 0) {
        this.sim.resources.wood = Math.max(0, (this.sim.resources.wood || 0) - chk.woodCost);
        this.sim.resources.wealth = Math.max(0, (this.sim.resources.wealth || 0) - chk.wealthCost);
      }
      if (frontArmy && archerArmy && !opts.campaignId) {
        this.selectedCorpsId = this._getDefaultCorpsIdForActor(frontArmy);
        this.selectedActorId = frontArmy.id;
      }
      const beforeLoy = chk.loyalty;
      const loyCost = (this.sim.rallyCrusadeActiveSeasons || 0) > 0 ? 0 : 6;
      s.vassalLoyalty = Math.max(0, beforeLoy - loyCost);
      const loyNet = s.vassalLoyalty - beforeLoy;
      s.lastLevyYear = this.sim.year;
      this.sim.recordSettlementDraftSuccess(s.id);
      if (!opts.campaignId) {
        const compNote = frontCount > 0 && archerCount > 0
          ? `（前排 ${frontCount} + 弓手 ${archerCount}，另耗 ${chk.woodCost} 木石/${chk.wealthCost} 财）`
          : (archerCount > 0 ? `（弓手 ${archerCount}，另耗 ${chk.woodCost} 木石/${chk.wealthCost} 财）` : '');
        this.sim.pushEvent(`【属邑出兵】自【${s.name}】征发 +${levyCount} 名${isKin ? '宗兵' : '协军'}${compNote}于本邑立旗（总兵额 ${this.getDeployedMenForSettlement(s.id)}/${chk.maxCap} 人 · 忠心 ${loyCost === 0 ? '0(誓师讨逆免扣)' : loyNet}）！`);
        this.audio?.play('march');
      }
      return { ok: true, levyCount, frontCount, archerCount, woodCost: chk.woodCost, wealthCost: chk.wealthCost, armyHp: army.hp, loyNet, army, frontArmy, archerArmy };
    }

    onPlayerCapitalRelocated(previous, target) {
      this.syncPlayerReconUnits({ quiet: true });
      this.syncMobilizedLabor();
      this.applyPlayerCustomPatrolRoute();
      // 以旧主邑为发车地的在途商队改投新主邑；指定了前哨基地的路线保持原配置。
      for (const caravan of this.actors) {
        if (caravan.role !== 'player_caravan' || caravan._settled || caravan.homeSettlementId !== previous.id
            || (caravan.homeAnchorId != null && caravan.homeAnchorId !== previous.anchor_id)) continue;
        caravan.homeSettlementId = target.id;
        caravan.homeAnchorId = target.anchor_id;
        if (caravan.caravanState === 'returning') {
          const avoid = caravan.isAutoCaravan ? this._getHostileRedZoneTiles() : null;
          caravan.path = this._findPackCaravanPath(caravan.provId, target.anchor_id, avoid, { strictAvoid: Boolean(caravan.isAutoCaravan) });
          caravan.stepProgress = 0;
          caravan.blockedDays = 0;
          this._updateActorFacing(caravan);
        }
      }
    }

    resolvePendingConquest(mode, opts = {}) {
      const pq = this.pendingConquest;
      if (!pq || !pq.settlement) return { ok: false, msg: '无待处置战果。' };
      const sid = pq.settlement.id;
      const isOrigMajor = Boolean(this.sim.isOriginalMajorCapital(pq.settlement) || this.sim.isOriginalMajorTown(pq.settlement));
      if (mode === 'subvassal' && !pq.campaignId) return { ok: false, msg: '只有联军战果可交由属邑收附。' };
      const res = this.sim.resolveConquestChoice(sid, mode, opts);
      if (!res.ok) return res;
      // 强制清除原聚落残留敌对守军与外派斥候（含溃散残兵）
      this.purgeSettlementFormerUnits(sid, { purgeFaction: isOrigMajor, keepPendingConquest: true });
      if (Array.isArray(this.sim.pendingNpcRefugeeSpawns) && this.sim.pendingNpcRefugeeSpawns.length > 0) {
        const list = this.sim.pendingNpcRefugeeSpawns.splice(0, this.sim.pendingNpcRefugeeSpawns.length);
        const prevMemo = this._floodSafeMemo;
        this._floodSafeMemo = prevMemo || new Map();
        try {
          for (const info of list) this.spawnNpcCrisisRefugee(info);
        } finally {
          this._floodSafeMemo = prevMemo;
        }
      }
      if (pq.settlement) pq.settlement.preSiegeHouseholds = null;
      this.pendingConquest = null;
      if (pq.campaignId && this.campaign?.id === pq.campaignId) {
        if (opts.keepCampaign) this._holdCampaignForOrders(this.campaign, pq.settlement.anchor_id);
        else this._endCampaignOrders('已完成战后处置。');
      }
      this.audio?.play((mode === 'enslave' || mode === 'raze') ? 'combat' : 'found');
      return res;
    }


    _holdCampaignForOrders(campaign, anchorId) {
      if (!this.actors.some((actor) => actor.campaignId === campaign.id && actor.faction === 'player' && actor.hp > 0)) {
        this._endCampaignOrders('已完成战后处置。', campaign);
        return;
      }
      campaign.phase = 'awaitingOrder';
      campaign.rallyId = anchorId;
      for (const actor of this.actors) {
        if (actor.campaignId !== campaign.id || this.isActorInCombat(actor.id)) continue;
        actor.path = [];
        actor.stepProgress = 0;
        delete actor.rallyReinforceBattleId;
      }
      this.sim.pushEvent('【征讨告捷】联军待命，可发布续征令或下令班师。');
    }

    _campaignArmyAvoidsCombat(a) {
      const d = a.alliedDeployment;
      if (d?.returning || (d?.mode === 'attack' && !d.marching)) return true;
      const c = this._campaignFor(a.campaignId);
      return Boolean(c && (c.phase === 'rally' || c.phase === 'returning' || c.phase === 'awaitingOrder' ||
        (c.phase === 'march' && c.vanguardIds && !c.vanguardIds.includes(a.id)) ||
        (c.phase === 'siege' && c.vanguardIds && !c.vanguardIds.includes(a.id) && !a.rallyReinforceBattleId)));
    }

    _isAllianceUnitLocked(a) {
      return Boolean(a?.alliedDeployment && (a.alliedDeployment.mode === 'attack' || a.alliedDeployment.returning));
    }

    quoteNpcAllySupport(allyId, targetId, mode) {
      const invalid = (msg) => ({ ok: false, msg });
      const pact = this.sim.getNpcAlliance(allyId);
      if (!pact) return invalid('须先与该聚落缔结盟约。');
      if (!['aid', 'attack'].includes(mode)) return invalid('无效的援军请求。');
      const war = targetId ? this.sim.getPlayerOffensiveWar(targetId) : null;
      const joinedWar = Boolean(war && pact.wars[targetId] === war.uid);
      const peacetimeAid = mode === 'aid' && !joinedWar;
      if (mode === 'attack' && !joinedWar) return invalid('须先邀请盟友加入此战。');
      const ally = this.sim.settlementById.get(allyId);
      const target = joinedWar ? this.sim.settlementById.get(targetId) : null;
      if (!ally || ally.is_reserved_slot) return invalid('盟友聚落状态无效。');
      if (target && ally.owner !== 'neutral' && ally.owner === target.owner) return invalid('盟友不愿进攻本方辖地。');
      if (this.actors.some((a) => a.alliedDeployment?.allyId === allyId && (a.hp || 0) > 0)) {
        return invalid('本邑已有一支援军在外。');
      }
      if ((pact.nextSupportDay || 0) > this.sim.totalDays) return invalid('援军整备尚需 ' + (pact.nextSupportDay - this.sim.totalDays) + ' 日。');
      const available = this.sim.getSettlementMaxArmyCap(ally) - this.getDeployedMenForSettlement(allyId);
      const men = Math.min(12, Math.max(0, available));
      if (!men) return invalid('盟友兵额已满，暂时无兵可派。');
      const fee = { wealth: men * 3, grain: men * 2, salt: men };
      const main = this.sim.settlementById.get(this.sim.playerSettlementId);
      if (this.sim.provById.get(ally.anchor_id)?.isFloodedNow || (mode === 'aid' && !main)) return { ...invalid('集结地点不可通行。'), men, fee };
      let rallyId = null;
      let path = null;
      if (mode === 'attack') {
        const hazards = this._getCampaignHazardTiles();
        const current = this.campaign?.targetId === targetId && this.campaign.phase !== 'returning'
          ? this.campaign.rallyId : this._alliedAttackUnits(targetId).find((a) => a.alliedDeployment.rallyId)?.alliedDeployment.rallyId;
        if (current && this._campaignRallyDistance(target, current) >= 6 && !hazards.hardAvoid.has(current)) {
          rallyId = current;
        } else {
          rallyId = this._selectCampaignRally(target, [{ a: { id: allyId, provId: ally.anchor_id, hp: men } }],
            hazards, { requireAll: true })?.rallyId;
        }
        if (rallyId) path = this._campaignPath(ally.anchor_id, rallyId, {
          hardAvoid: new Set([...hazards.hardAvoid, ...target.tiles, target.anchor_id]),
          softAvoid: hazards.softAvoid,
          avoidGoalToo: true,
        });
      } else {
        path = this._campaignPath(ally.anchor_id, main.anchor_id);
      }
      const goal = mode === 'attack' ? this.sim.provById.get(rallyId) : main;
      if (!goal || !path) return { ...invalid('盟友暂无可通往安全集结地的路线。'), men, fee };
      const funds = this.sim.quotePublicTransfer(fee, ['wealth', 'grain', 'salt']);
      return { ...funds, men, fee, ally, target, goal, path, pact, war: joinedWar ? war : null, peacetimeAid };
    }

    requestNpcAllySupport(allyId, targetId, mode) {
      const check = this.quoteNpcAllySupport(allyId, targetId, mode);
      if (!check.ok) return check;
      const { ally, target, goal, path, men, fee, pact, war, peacetimeAid } = check;
      const previousSelection = this.selectedActorId;
      const army = this.mobilizeMilitia(ally.anchor_id, men, false, {
        sourceSettlementId: allyId, originSettlementId: allyId, levyKind: 'allied',
        corpsId: 'corps_alliance_' + allyId, customName: ally.name + (mode === 'attack' ? '讨军' : '援军'),
        keepPos: true, separate: true,
      });
      if (!army) return { ok: false, msg: '援军无法成编。' };
      this.orderMove(army.id, mode === 'attack' ? goal.id : goal.anchor_id, { precomputedPath: path, singleOnly: true, quiet: true });
      army.alliedDeployment = {
        allyId,
        allyUid: pact.uid,
        allyOwner: ally.owner,
        targetId: war ? targetId : null,
        targetUid: war ? war.uid : null,
        mode,
        peacetimeAid: Boolean(peacetimeAid),
        rallyId: mode === 'attack' ? goal.id : null,
        marching: false,
        expires: this.sim.totalDays + Math.max(180, path.length * 4 + 60),
        returning: false,
        fought: false,
      };
      if (mode === 'attack') this.selectedActorId = previousSelection;
      for (const [key, amount] of Object.entries(fee)) {
        this.sim.resources[key] = Math.max(0, Number(((this.sim.resources[key] || 0) - amount).toFixed(1)));
      }
      if (typeof this.sim.applySettlementStockDelta === 'function') {
        this.sim.applySettlementStockDelta(ally, fee);
      } else {
        const stock = this.sim.ensureSettlementStock(ally);
        for (const [key, amount] of Object.entries(fee)) stock[key] = (stock[key] || 0) + amount;
      }
      pact.nextSupportDay = this.sim.totalDays + (this.sim.daysPerSeason || 90);
      const purpose = mode === 'attack'
        ? '赴【' + goal.name + '】会师，兵力占优后进攻【' + target.name + '】'
        : (peacetimeAid
          ? '赴【' + goal.name + '】听候调遣（和平借兵，可供机动/奇袭）'
          : '赴【' + goal.name + '】交由你指挥');
      this.sim.pushEvent('【盟军应援】' + ally.name + '派 ' + men + ' 人' + purpose + '，耗 ' + fee.wealth + ' 财、'
        + fee.grain + ' 粮、' + fee.salt + ' 盐。');
      this.audio?.play('march');
      return { ok: true, army };
    }

    _stepNpcAllyDeployments() {
      const groups = new Map();
      for (const army of [...this.actors]) {
        const d = army.alliedDeployment;
        if (!d || (army.hp || 0) <= 0 || this.isActorInCombat(army.id)) continue;
        const home = this.sim.settlementById.get(d.allyId);
        if (!home || home.is_reserved_slot || (home.entityUid || home.id) !== d.allyUid || home.owner !== d.allyOwner) {
          this._removeActor(army.id);
          continue;
        }
        const pact = this.sim.getNpcAlliance(d.allyId);
        const war = d.peacetimeAid ? null : this.sim.getPlayerOffensiveWar(d.targetId);
        const warLost = !d.peacetimeAid && war?.uid !== d.targetUid;
        if (!d.returning && (!pact || warLost || d.fought || this.sim.totalDays >= d.expires)) {
          d.returning = true;
          d.returnDeadline = this.sim.totalDays + 90;
          army.path = [];
          army.stepProgress = 0;
          army.targetAttackSettlementId = null;
          army.targetActorId = null;
          army.interceptTargetId = null;
          this.sim.pushEvent('【盟军还师】' + army.name + '结束协战，返回【' + home.name + '】。');
        }
        if (d.returning) {
          if (army.provId === home.anchor_id || this.sim.totalDays >= d.returnDeadline) {
            this._removeActor(army.id);
          } else if (!army.path.length) {
            this.orderMove(army.id, home.anchor_id, { allianceOrder: true, quiet: true });
          }
          continue;
        }
        if (d.mode !== 'attack') continue;
        const target = this.sim.settlementById.get(d.targetId);
        if (!target) continue;
        if (!groups.has(target.id)) groups.set(target.id, []);
        groups.get(target.id).push(army);
      }
      for (const [id, armies] of groups) this._stepAlliedAttackGroup(this.sim.settlementById.get(id), armies);
    }


    _stepAlliedAttackGroup(target, armies) {
      const c = this.campaign;
      if (c?.targetId === target.id && ['rally', 'march', 'siege', 'disposition'].includes(c.phase)) return;
      const existing = this.getCombatAtProv(target.anchor_id);
      const hazards = this._getCampaignHazardTiles();
      let rallyId = armies.find((a) => a.alliedDeployment.rallyId)?.alliedDeployment.rallyId;
      let route = rallyId && this._campaignRallyDistance(target, rallyId) >= 6 &&
        !hazards.hardAvoid.has(rallyId) && !target.tiles.includes(rallyId)
        ? this._campaignAttackRoute(rallyId, target, hazards) : null;
      const marching = armies.filter((a) => a.alliedDeployment.marching);
      const defense = this._getSiegeGarrisonSpec(target).expectedHp;
      if ((!rallyId || !route) && !existing && marching.length === 0) {
        const point = this._selectCampaignRally(target, armies.map((a) => ({ a })), hazards, { requireAll: true });
        if (!point) {
          for (const a of armies) a.path = [];
          return;
        }
        rallyId = point.rallyId;
        route = this._campaignAttackRoute(rallyId, target, hazards);
      }
      const ready = [];
      const rallyHard = new Set([...hazards.hardAvoid, ...target.tiles, target.anchor_id]);
      for (const a of armies) {
        a.alliedDeployment.rallyId = rallyId;
        if (a.alliedDeployment.marching) {
          this._directCampaignUnit({}, a, target.anchor_id, hazards);
        } else if (a.provId === rallyId) {
          ready.push(a);
        } else if (rallyId) {
          this._directCampaignUnit({ phase: 'rally' }, a, rallyId, rallyHard, hazards.softAvoid);
        }
      }
      if (existing?.targetSettlement?.id === target.id) {
        this._orderRallyReinforcements(target, rallyId, armies, existing);
      } else if (!existing && route && this._assembledMen(marching) <= defense && this._assembledMen([...marching, ...ready]) > defense) {
        for (const a of ready) {
          a.alliedDeployment.marching = true;
          this.orderMove(a.id, target.anchor_id, { allianceOrder: true, precomputedPath: route, quiet: true });
        }
        this.sim.pushEvent('【盟军进军】' + this._assembledMen(ready) + ' 人会师，守军 ' + defense + ' 人，出兵【' + target.name + '】。');
      } else if (!existing) {
        const arrived = marching.filter((a) => a.provId === target.anchor_id);
        if (this._assembledMen(arrived) <= defense || !this._beginVillageSiege(arrived[0], target)) return;
        const battle = this.getCombatAtProv(target.anchor_id);
        for (const a of arrived) {
          if (a === arrived[0] || this._joinExistingCombat(battle, a, true)) a.alliedDeployment.fought = true;
        }
      }
    }

    canDispatchPlayerCaravan(targetSettlementId, cargoType = 'grain') {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const targetS = this.sim.settlementById.get(targetSettlementId);
      if (!ps || !targetS || targetS.is_reserved_slot || targetS.owner === 'player') {
        return { ok: false, msg: '无效商贸目标。' };
      }
      if (this.sim.isSettlementHostile(targetS)) {
        return { ok: false, msg: `【${targetS.name}】已与我方交恶，商道断绝。` };
      }
      const manualExisting = this.actors.filter((a) => a.role === 'player_caravan' && !a.isAutoCaravan);
      if (manualExisting.length >= 2) {
        return { ok: false, msg: '最多同时在外运营 2 支手动加派商队。' };
      }
      const legacyMap = {
        grain: { sellKey: 'grain', buyKey: 'wealth' },
        wood: { sellKey: 'wood', buyKey: 'wealth' },
        salt_buy: { sellKey: 'wealth', buyKey: 'salt' },
        buy_grain: { sellKey: 'wealth', buyKey: 'grain' },
        buy_wood: { sellKey: 'wealth', buyKey: 'wood' },
        buy_copper: { sellKey: 'wealth', buyKey: 'metal' },
        bitter_salt: { sellKey: 'bitter_salt', buyKey: 'grain' },
      };
      const pair = (cargoType && typeof cargoType === 'object')
        ? { sellKey: cargoType.sellKey || 'grain', buyKey: cargoType.buyKey || 'wealth' }
        : legacyMap[cargoType];
      if (!pair) return { ok: false, msg: '未知贸易品类。' };
      const quote = this.sim.computeTradeQuote({
        sellKey: pair.sellKey,
        buyKey: pair.buyKey,
        volumeMult: 1.4,
        targetObj: targetS,
        isNomad: false,
        ignoreFloors: true,
      });
      if (!quote.ok) {
        return { ok: false, msg: quote.reason || '当前无法凑齐该商贸货单。' };
      }
      const homeAnchor = typeof this.sim.getCaravanHomeAnchorId === 'function'
        ? (this.sim.getCaravanHomeAnchorId() || ps.anchor_id)
        : ps.anchor_id;
      const path = this.findPathAStar(homeAnchor, targetS.anchor_id, false, { isCaravan: true, avoidTiles: this._getHostileRedZoneTiles() });
      if (path.length === 0 && homeAnchor !== targetS.anchor_id) {
        return { ok: false, msg: '无可行山道或大车通途可达该地（或战火阻断商道）。' };
      }
      return { ok: true, ps, homeAnchor, targetS, tradeSpec: quote, path, msg: '' };
    }

    dispatchPlayerCaravan(targetSettlementId, cargoType = 'grain') {
      const chk = this.canDispatchPlayerCaravan(targetSettlementId, cargoType);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      const { ps, homeAnchor, targetS, tradeSpec, path } = chk;

      if (tradeSpec.costKey === 'slave') {
        const used = this.sim.consumeSlaveTradeUnits(tradeSpec.cost);
        tradeSpec.slaveBreakdown = { captiveUsed: used.captiveUsed, serfUsed: used.serfUsed };
      } else {
        this.sim.resources[tradeSpec.costKey] = Number(((this.sim.resources[tradeSpec.costKey] || 0) - tradeSpec.cost).toFixed(1));
      }
      const caravan = {
        id: `player_caravan_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}`,
        name: `我方商队(${targetS.name})`,
        faction: 'player',
        role: 'player_caravan',
        isAutoCaravan: false,
        isLightCaravan: true,
        unitKey: 'unit_supply',
        spriteType: 'actor_caravan',
        provId: homeAnchor || ps.anchor_id,
        homeAnchorId: homeAnchor || ps.anchor_id,
        hp: 8,
        maxHp: 8,
        morale: 60,
        maxMorale: 60,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        reportBadge: '商',
        caravanState: 'outbound',
        targetKind: 'settlement',
        targetSettlementId: targetS.id,
        targetNomadId: null,
        targetAnchorId: targetS.anchor_id,
        targetName: targetS.name,
        homeSettlementId: ps.id,
        tradeSpec,
        path,
        stepProgress: 0,
      };
      this._updateActorFacing(caravan);
      this.actors.push(caravan);
      this.sim.pushEvent(`【商队启程】遣牛车护卫队赴【${targetS.name}】行商：${tradeSpec.label}。`);
      this.audio?.play('march');
      return { ok: true, caravan };
    }

    canDispatchSeatCaravan(seatId = 'companion', targetSettlementId, pair = { sellKey: 'wealth', buyKey: 'salt' }) {
      const seat = this.sim.getSeatState?.(seatId);
      const hs = seat?.settlementId ? this.sim.settlementById.get(seat.settlementId) : null;
      const targetS = this.sim.settlementById.get(targetSettlementId);
      if (!seat || !hs || hs.is_reserved_slot || !targetS || targetS.is_reserved_slot || targetS.id === hs.id) {
        return { ok: false, msg: '无效商贸目标。' };
      }
      if (targetS.kind === 'bandit') {
        return { ok: false, msg: '不可向匪巢派驻商队。' };
      }
      const existing = this.actors.filter((a) => a.role === 'seat_caravan' && a.seatId === seatId && !a._settled);
      if (existing.length >= 1) {
        return { ok: false, msg: '已有商队在途，待返乡交割后再派新队。' };
      }
      const quote = this.sim.computeSeatTradeQuote(seatId, {
        sellKey: pair?.sellKey || 'wealth',
        buyKey: pair?.buyKey || 'salt',
        targetObj: targetS,
        volumeMult: 1.0,
      });
      if (!quote.ok) return { ok: false, msg: quote.reason || '当前无法凑齐该商贸货单。' };
      const path = this.findPathAStar(hs.anchor_id, targetS.anchor_id, false, { isCaravan: true });
      if (path.length === 0 && hs.anchor_id !== targetS.anchor_id) {
        return { ok: false, msg: '暂无可达该目标的商道。' };
      }
      return { ok: true, seat, hs, targetS, tradeSpec: quote, path, msg: '' };
    }

    dispatchSeatCaravan(seatId = 'companion', targetSettlementId, pair = { sellKey: 'wealth', buyKey: 'salt' }) {
      const chk = this.canDispatchSeatCaravan(seatId, targetSettlementId, pair);
      if (!chk.ok) return { ok: false, msg: chk.msg };
      const { hs, targetS, tradeSpec, path } = chk;
      this.sim.applySettlementStockDelta(hs, { [tradeSpec.costKey]: -tradeSpec.cost });
      const caravan = {
        id: `seat_caravan_${seatId}_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 5)}`,
        name: `${hs.name}商队(${targetS.name})`,
        faction: seatId === 'companion' ? 'ally' : seatId,
        seatId,
        role: 'seat_caravan',
        isLightCaravan: true,
        unitKey: 'unit_supply',
        spriteType: 'actor_caravan',
        provId: hs.anchor_id,
        hp: 6,
        maxHp: 6,
        morale: 60,
        maxMorale: 60,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        reportBadge: '商',
        caravanState: 'outbound',
        targetKind: 'settlement',
        targetSettlementId: targetS.id,
        targetAnchorId: targetS.anchor_id,
        targetName: targetS.name,
        homeSettlementId: hs.id,
        tradeSpec,
        path,
        stepProgress: 0,
      };
      this._updateActorFacing(caravan);
      this.actors.push(caravan);
      return { ok: true, caravan, msg: `已派商队赴【${targetS.name}】：${tradeSpec.label}（单程约 ${Math.max(1, path.length)} 格）。` };
    }

    quoteHireNomadRaid(campIdx, targetSettlementId, opts = {}) {
      const nc = this.sim.nomadCamps[campIdx];
      const targetS = this.sim.settlementById.get(targetSettlementId);
      const raidMode = opts?.mode === 'assault' ? 'assault' : 'harass';
      const royalBlock = targetS?.discoveredByPlayer && this.sim.getRoyalCapitalAttackBlock(targetS);
      if (royalBlock) return { ok: false, msg: royalBlock };
      if (!nc || nc.cleared || !this.canHireNomadRaidAgainst(targetS)) {
        return { ok: false, msg: '须择一已探非己方目标村镇。' };
      }
      if (nc.nomadType === 'nomad_band' || nc.tier === 1) {
        return { ok: false, msg: '「戎狄散户」兵微无车营，无法受雇南下攻坚（仅「部落 / 大部落」可雇佣袭扰）。' };
      }
      const isGreat = nc.nomadType === 'nomad_great' || nc.tier >= 3;
      const desiredMen = isGreat ? 36 : 22;
      const reserveFloor = this._getNomadReserveFloor(nc);
      const available = this._getNomadAvailableTroops(nc);
      if (available < 10) {
        return {
          ok: false,
          available,
          reserveFloor,
          msg: `【${nc.name}】当前机动兵力不足（可用 ${available} 骑，须留 ${reserveFloor} 骑守营），暂拒受雇。`,
        };
      }
      const men = Math.min(desiredMen, available);
      const scaledDown = men < desiredMen;
      const scaleRatio = men / desiredMen;
      const baseGrain = isGreat ? 90 : 60;
      const baseSalt = isGreat ? 15 : 10;
      const grainCost = Math.max(20, Math.round(baseGrain * scaleRatio));
      const saltCost = Math.max(4, Math.round(baseSalt * scaleRatio));
      const path = this.findPathAStar(nc.anchor_id, targetS.anchor_id, false);
      if (!path.length && nc.anchor_id !== targetS.anchor_id) return { ok: false, msg: '掠队无法抵达目标。' };
      const marchFood = this._nomadMarchFood(men, path.length);
      if (this.sim.resources.grain < grainCost || this.sim.resources.salt < saltCost) {
        return {
          ok: false,
          men,
          scaledDown,
          grainCost,
          saltCost,
          raidMode,
          msg: `雇佣【${nc.name}】${scaledDown ? `缩编 ${men} 骑` : `${men} 骑`}${raidMode === 'assault' ? '强攻' : '袭扰'}需耗 ${grainCost} 粮 + ${saltCost} 盐。`,
        };
      }
      return { ok: true, camp: nc, targetS, isGreat, men, desiredMen, scaledDown, grainCost, saltCost, marchFood, path, available, reserveFloor, raidMode };
    }

    hireNomadRaid(campIdx, targetSettlementId, opts = {}) {
      const q = this.quoteHireNomadRaid(campIdx, targetSettlementId, opts);
      if (!q.ok) return q;
      const { camp: nc, targetS, isGreat, men, scaledDown, grainCost, saltCost, marchFood, path, raidMode } = q;
      this.sim.resources.grain -= grainCost;
      this.sim.resources.salt -= saltCost;
      const st = this.sim.ensureNomadStock(nc);
      st.grain = (st.grain || 0) + Math.max(0, grainCost - marchFood);
      st.salt = (st.salt || 0) + saltCost;
      const seq = ++this._nomadRaidSeq;
      const raidIncidentId = `merc_inc_${this.sim.totalDays || 1}_${seq}_${targetS.id}`;
      const modeLabel = raidMode === 'assault' ? '强攻' : '袭扰';
      const raider = {
        id: `merc_raider_${Date.now().toString(36)}_${seq}`,
        name: `雇佣${isGreat ? '大部落精骑' : '狄部游骑'}(${modeLabel}${targetS.name})`,
        faction: 'di_tribes',
        role: 'mercenary_raider',
        raidMode,
        raidIncidentId,
        employerFaction: 'player',
        mercState: 'raiding',
        sourceCampId: nc.id,
        tier: nc.tier || 2,
        unitKey: 'unit_nomad',
        spriteType: 'unit_nomad',
        provId: nc.anchor_id,
        hp: men,
        maxHp: men,
        morale: this.sim.keyIndex.unit_nomad['基础士气'],
        maxMorale: this.sim.keyIndex.unit_nomad['基础士气'],
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        ambushMoving: false,
        facing: 1,
        hiredByPlayer: true,
        nomadDeployed: men,
        nomadMarchFood: marchFood,
        nomadSettled: false,
        targetSettlementId: targetS.id,
        targetSettlementUid: targetS.entityUid,
        path,
        stepProgress: 0,
      };
      this._updateActorFacing(raider);
      this.actors.push(raider);
      const scaleTxt = scaledDown ? `（原营机动受限，按实有兵池缩编为 ${men} 骑）` : `（自营池调拨 ${men} 骑）`;
      this.sim.pushEvent(`【借刀杀人】耗 ${grainCost} 粮 + ${saltCost} 盐驱使【${nc.name}】${scaleTxt}南下${modeLabel}【${targetS.name}】！`);
      this.audio?.play('march');
      return { ok: true, raider, men, scaledDown, grainCost, saltCost, raidMode, raidIncidentId };
    }

    _returnMercRaider(raider, camp = null) {
      if (!raider) return;
      const nc = camp || (this.sim.nomadCamps || []).find((c) => c.id === raider.sourceCampId);
      raider.mercState = 'returning';
      raider.targetSettlementId = null;
      raider.targetSettlementUid = null;
      raider.deployedInCombatId = null;
      raider.path = nc && !nc.cleared && raider.provId !== nc.anchor_id
        ? this.findPathAStar(raider.provId, nc.anchor_id, false)
        : [];
      raider.stepProgress = 0;
      this._updateActorFacing(raider);
    }

    _resolveMercCaptiveIntel(raider, defenderSettlement, outcomeKind = 'retreat', capturedAlive = true) {
      if (!raider || !raider.hiredByPlayer || !defenderSettlement) return { triggered: false, chance: 0 };
      const sim = this.sim;
      const incId = raider.raidIncidentId || raider.id;
      if (!sim.flags) sim.flags = {};
      if (!sim.flags.mercCaptiveIntelLogged || typeof sim.flags.mercCaptiveIntelLogged !== 'object') {
        sim.flags.mercCaptiveIntelLogged = {};
      }
      if (sim.flags.mercCaptiveIntelLogged[incId]) {
        return { triggered: false, duplicate: true, chance: 0 };
      }
      const hasLiveCaptives = Boolean(capturedAlive && outcomeKind !== 'wiped' && outcomeKind !== 'none');
      const chance = !hasLiveCaptives ? 0 : (outcomeKind === 'rout' || outcomeKind === 'surrender' ? 0.50 : 0.25);
      if (chance <= 0 || sim.random() >= chance) {
        return { triggered: false, chance };
      }
      const victimSeat = this._getProtectingNpcTown(defenderSettlement) || defenderSettlement;
      const camp = (sim.nomadCamps || []).find((c) => c.id === raider.sourceCampId);
      const record = {
        day: sim.totalDays || 1,
        incidentId: incId,
        defenderId: victimSeat.id,
        targetId: defenderSettlement.id,
        campId: raider.sourceCampId || null,
        employer: raider.employerFaction || 'player',
        outcomeKind,
      };
      sim.flags.mercCaptiveIntelLogged[incId] = record;
      if (record.employer === 'player' && victimSeat && victimSeat.owner !== 'player') {
        sim.grantCasusBelli(victimSeat.id, '雇狄袭境 · 俘虏供认', 360, 'merc_raid_intel', 'against_player');
        sim.pushEvent(`【俘虏供词】【${victimSeat.name}】审讯被俘雇骑，查明来源【${camp?.name || '北荒部落'}】并供出幕后雇主为我方，【${victimSeat.name}】已取得对我的宣战理由！`);
      }
      return { triggered: true, chance, record, victimSeatId: victimSeat.id };
    }

    _applyMercSoloTownPlunder(raider, ts) {
      if (!raider || !ts) return null;
      const beforeHh = Math.max(0, Math.round(ts.households ?? 25));
      this.sim.recordNpcBattleLoss(ts);
      const isGreat = (raider.maxHp || 22) >= 30;
      const minFloor = (this.sim.isOriginalMajorCapital(ts) || this.sim.isOriginalMajorTown(ts)) ? 20 : 0;
      const rawKill = isGreat ? (10 + Math.floor(this.sim.random() * 5)) : (6 + Math.floor(this.sim.random() * 5));
      const killHh = Math.min(Math.max(0, beforeHh - minFloor), rawKill);
      ts.households = Math.max(minFloor, beforeHh - killHh);
      const st = this.sim.ensureSettlementStock ? this.sim.ensureSettlementStock(ts) : ts.stock;
      let gLoot = 0;
      if (st) {
        gLoot = Math.min(st.grain || 0, Math.max(12, killHh * 6));
        st.grain = Math.max(0, (st.grain || 0) - gLoot);
        if (st.grain <= 18) ts.crisisState = 'famine';
      }
      raider.carryingLootGrain = (raider.carryingLootGrain || 0) + gLoot;
      const debRes = this.sim.applyMercDefenseDebuff(ts.id, isGreat ? 0.15 : 0.12);
      this.sim.pushEvent(`【雇骑破城掠返】${raider.name}独自攻破【${ts.name}】，掠粮 ${gLoot}、掳损丁口 -${killHh} 户（${beforeHh}→${ts.households}户），守防减益 ${Math.round((debRes.value || 0) * 100)}%，正携获返营！`);
      if (ts.households < 5) {
        this._checkSettlementCollapse(ts.id, '遭雇佣狄骑破城瓦解');
      }
      return { killHh, gLoot, debuff: debRes.value };
    }

    _stepMercenaryRaider(a) {
      const camp = (this.sim.nomadCamps || []).find((c) => c.id === a.sourceCampId);
      if (a.mercState === 'returning') {
        if (!camp || camp.cleared || a.provId === camp.anchor_id || !a.path?.length) {
          if (camp && !camp.cleared && (a.carryingLootGrain || 0) > 0) {
            const st = this.sim.ensureNomadStock(camp);
            st.grain = (st.grain || 0) + a.carryingLootGrain;
            a.carryingLootGrain = 0;
          }
          this._removeActor(a.id);
        }
        return;
      }
      const ts = this.sim.settlementById.get(a.targetSettlementId);
      const isFriendlyToPlayer = Boolean(ts && (ts.owner === 'player' || ts.owner === 'player_bandit' || ts.isVassal || ts.isKinBranch));
      if (!ts || ts.is_reserved_slot || (ts.households ?? 0) <= 0 || isFriendlyToPlayer
        || (a.targetSettlementUid != null && ts.entityUid !== a.targetSettlementUid)) {
        this.sim.pushEvent(
          isFriendlyToPlayer
            ? `【游骑撤离】目标【${ts.name}】已归顺我宗，雇佣游骑自行退返北荒。`
            : `【游骑撤离】原袭扰目标已成废墟或易实，雇佣游骑自行退返北荒。`
        );
        this._returnMercRaider(a, camp);
        return;
      }

      // 沿途被侦知：触发守方巡防/驰援响应，并检定前哨与同格巡军截击
      if (a.provId !== ts.anchor_id) {
        this._respondNpcVillageRaidThreat(a, ts);
        if (this._checkOutpostInterception(a)) return;
        const interceptPatrol = this.actors.find((p) => (
          p && p.id !== a.id && (p.hp ?? 0) > 0 && !this.isActorInCombat(p.id)
          && (p.role === 'patrol' || p.role === 'town_purge')
          && p.faction !== 'player' && p.faction !== 'di_tribes'
          && p.provId === a.provId
        ));
        if (interceptPatrol) {
          const underAlert = Boolean(this.sim.isSettlementUnderMercAlert?.(ts.id));
          const patMult = underAlert ? 0.55 : 0.42;
          const raiderLoss = Math.min(a.hp, Math.max(2, Math.round(interceptPatrol.hp * patMult)));
          const patLoss = Math.min(interceptPatrol.hp, Math.max(1, Math.round(a.hp * 0.25)));
          a.hp = Math.max(0, a.hp - raiderLoss);
          interceptPatrol.hp = Math.max(0, interceptPatrol.hp - patLoss);
          if (interceptPatrol.hp <= 0) {
            this._recordStandingPatrolLoss(interceptPatrol);
            this._removeActor(interceptPatrol.id);
          }
          this._recordNpcVillageRaidMemory(ts, a, camp);
          const repelled = a.hp <= Math.max(5, Math.round((a.maxHp || 22) * (underAlert ? 0.52 : 0.40)));
          if (repelled) {
            const outcomeKind = a.hp <= 0 ? 'wiped' : (a.morale <= 25 || a.hp <= 7 ? 'rout' : 'retreat');
            this._resolveMercCaptiveIntel(a, ts, outcomeKind, a.hp > 0);
            this.sim.pushEvent(`【巡军截退雇骑】${interceptPatrol.name}于途截击${a.name}（雇骑损 ${raiderLoss}，巡军损 ${patLoss}），迫其撤返！`);
            if (a.hp <= 0) this._removeActor(a.id);
            else this._returnMercRaider(a, camp);
            return;
          }
          this.sim.pushEvent(`【沿途阻击】${interceptPatrol.name}阻击${a.name}（雇骑损 ${raiderLoss}，巡军损 ${patLoss}），骑队仍继续南进！`);
        }
        return;
      }

      // 抵达目标聚落：先校验名义庇护村 3 格内同势力前哨协防
      if (this._interceptProtectedRaid(a, ts)) {
        this._recordNpcVillageRaidMemory(ts, a, camp);
        const outcomeKind = a.hp <= 0 ? 'wiped' : (a.morale <= 25 ? 'rout' : 'retreat');
        this._resolveMercCaptiveIntel(a, ts, outcomeKind, a.hp > 0);
        if (a.hp <= 0) this._removeActor(a.id);
        else this._returnMercRaider(a, camp);
        return;
      }

      this._recordNpcVillageRaidMemory(ts, a, camp);
      const existingCombat = this.getCombatAtProv(ts.anchor_id);
      if (existingCombat) {
        this._joinExistingCombat(existingCombat, a, true);
        return;
      }

      const spec = this._getSiegeGarrisonSpec(ts);
      const isTown = (ts.tier || 1) >= 4 || ts.hierarchy === 'capital' || ts.hierarchy === 'city' || ts.hierarchy === 'town';
      const hasDefenders = Boolean(spec && spec.expectedHp > 0 && (isTown || (ts.tier || 1) >= 2 || spec.patrolHp > 0 || (ts.households || 0) >= 10));

      // 强攻模式：进入现有真实围城战，双方均按兵池结算真实伤亡
      if (a.raidMode === 'assault') {
        if (hasDefenders) {
          this._beginVillageSiege(a, ts, null, { mercSoloAssault: true });
        } else {
          this._applyMercSoloTownPlunder(a, ts);
          this._returnMercRaider(a, camp);
        }
        return;
      }

      // 袭扰模式：针对 T4+ 外屯/商路/补给；城卫与在防巡军迎战结算真实伤亡，戒备期内截退率提高
      const underAlert = Boolean(this.sim.isSettlementUnderMercAlert?.(ts.id));
      if (isTown && spec) {
        const patDef = this._getHomePatrolDefenseState(ts);
        const defPower = Math.max(12, Math.round((spec.expectedHp || 50) * (underAlert ? 1.35 : 1.0) * (spec.fortMult || 1.15)));
        const raiderPower = Math.max(10, Math.round((a.hp || 20) * 1.15));
        const ratio = defPower / Math.max(1, raiderPower);
        const raiderLoss = Math.min(a.hp, Math.max(2, Math.round(a.hp * Math.min(0.82, 0.16 * ratio))));
        const defLossTotal = Math.max(1, Math.round(a.hp * 0.24));
        a.hp = Math.max(0, a.hp - raiderLoss);
        if (patDef.patrolActors.length > 0) {
          const perPat = Math.max(1, Math.round(defLossTotal / patDef.patrolActors.length));
          for (const pa of patDef.patrolActors) {
            pa.hp = Math.max(0, (pa.hp || 0) - perPat);
            if (pa.hp <= 0) this._removeActor(pa.id);
          }
        }
        const repelledThreshold = Math.max(5, Math.round((a.maxHp || 22) * (underAlert ? 0.55 : 0.42)));
        const repelled = a.hp <= repelledThreshold || (underAlert && ratio >= 3.2 && this.sim.random() < 0.65);
        if (repelled) {
          const outcomeKind = a.hp <= 0 ? 'wiped' : (a.hp <= 8 ? 'rout' : 'retreat');
          this._resolveMercCaptiveIntel(a, ts, outcomeKind, a.hp > 0);
          this.sim.pushEvent(`【城卫截退雇骑】【${ts.name}】${underAlert ? '戒备森严，' : ''}城卫巡军迎击${a.name}（雇骑损 ${raiderLoss}，守军损 ${defLossTotal}），将其击退！`);
          if (a.hp <= 0) this._removeActor(a.id);
          else this._returnMercRaider(a, camp);
          return;
        }
        const isGreat = (a.maxHp || 22) >= 30;
        const delta = isGreat ? (0.12 + Math.floor(this.sim.random() * 4) * 0.01) : (0.10 + Math.floor(this.sim.random() * 4) * 0.01);
        const debRes = this.sim.applyMercDefenseDebuff(ts.id, delta);
        const beforeHh = Math.max(0, Math.round(ts.households ?? 25));
        const minFloor = (this.sim.isOriginalMajorCapital(ts) || this.sim.isOriginalMajorTown(ts)) ? 20 : 5;
        const outerLoss = Math.min(Math.max(0, beforeHh - minFloor), isGreat ? 3 : 2);
        ts.households = Math.max(minFloor, beforeHh - outerLoss);
        const st = this.sim.ensureSettlementStock ? this.sim.ensureSettlementStock(ts) : ts.stock;
        let gLoot = 0;
        if (st) {
          gLoot = Math.min(st.grain || 0, Math.max(8, outerLoss * 8 + (isGreat ? 14 : 8)));
          st.grain = Math.max(0, (st.grain || 0) - gLoot);
        }
        a.carryingLootGrain = (a.carryingLootGrain || 0) + gLoot;
        this.sim.recordNpcBattleLoss(ts);
        this.sim.pushEvent(`【雇骑袭扰外屯】${a.name}袭掠【${ts.name}】外屯与补给线（掠粮 ${gLoot}、外屯损 -${outerLoss} 户，雇骑损 ${raiderLoss}、守军损 ${defLossTotal}），城防临时减益 -${Math.round((debRes.value || 0) * 100)}% 并触发 30 日戒备！`);
        this._returnMercRaider(a, camp);
        return;
      }

      // T1–T3 村落袭扰
      const beforeHh = Math.max(0, Math.round(ts.households ?? 25));
      this.sim.recordNpcBattleLoss(ts);
      const isGreat = (a.maxHp || 22) >= 30;
      const rawKill = isGreat ? (8 + Math.floor(this.sim.random() * 4)) : (5 + Math.floor(this.sim.random() * 4));
      const killHh = Math.min(beforeHh, rawKill);
      ts.households = Math.max(0, beforeHh - killHh);
      const st = this.sim.ensureSettlementStock ? this.sim.ensureSettlementStock(ts) : ts.stock;
      let gLoot = 0;
      if (st) {
        gLoot = Math.min(st.grain || 0, Math.max(6, killHh * 6));
        st.grain = Math.max(0, (st.grain || 0) - gLoot);
        if (st.grain <= 18) ts.crisisState = 'famine';
      }
      a.carryingLootGrain = (a.carryingLootGrain || 0) + gLoot;
      const debRes = this.sim.applyMercDefenseDebuff(ts.id, isGreat ? 0.14 : 0.11);
      this.sim.pushEvent(`【狄骑掠村】${a.name}突袭【${ts.name}】，掠粮 ${gLoot}、损户 -${killHh} 户（${beforeHh}→${ts.households}户），临时守防 -${Math.round((debRes.value || 0) * 100)}%！`);
      if (ts.households < 5) {
        this._checkSettlementCollapse(ts.id, '遭雇佣狄骑屠掠瓦解');
      }
      this._returnMercRaider(a, camp);
    }

    canHireNomadRaidAgainst(site) {
      return Boolean(site?.discoveredByPlayer && !site.is_reserved_slot && site.households > 0 && site.kind !== 'bandit'
        && !['player', 'player_bandit'].includes(site.owner) && !site.isVassal && !site.isKinBranch
        && !['cap_jieyi', 'town_quwo'].includes(site.id) && !this.sim.getRoyalCapitalAttackBlock(site));
    }

    spawnCrisisRaider(kind = 'di_invasion') {
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!ps) return null;
      const nc = this.sim.nomadCamps[0];
      const spawnId = nc ? nc.anchor_id : ps.anchor_id;
      const isDi = kind === 'di_invasion' || kind === 'superpower_transit';
      const raider = {
        id: `crisis_raider_${Date.now().toString(36)}`,
        name: isDi ? '北原游猎精骑' : '溃兵游匪',
        faction: isDi ? 'di_tribes' : 'bandits',
        role: 'hostile',
        unitKey: isDi ? 'unit_nomad' : 'unit_militia_wood',
        spriteType: isDi ? 'unit_nomad' : 'unit_militia_wood',
        provId: spawnId,
        hp: kind === 'di_invasion' ? 28 : 18,
        maxHp: kind === 'di_invasion' ? 28 : 18,
        morale: isDi ? this.sim.keyIndex.unit_nomad['基础士气'] : 78,
        maxMorale: isDi ? this.sim.keyIndex.unit_nomad['基础士气'] : 78,
        chariot: false,
        ambush: false,
        ambushDaysLeft: 0,
        facing: 1,
        threatAlerted: false,
        targetSettlementId: ps.id,
        path: this.findPathAStar(spawnId, ps.anchor_id, false),
        stepProgress: 0,
      };
      this.actors.push(raider);
      return raider;
    }

    orderInterceptScout(scoutId) {
      const playerArmy = this.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      if (!playerArmy) return { ok: false, msg: '无可用我军战团截留斥候。' };
      const scout = this.actors.find((a) => a.id === scoutId && a.scoutState === 'reporting_town');
      if (!scout) return { ok: false, msg: '目标报信斥候已不在逃窜途中。' };

      playerArmy.targetAttackSettlementId = null;
      playerArmy.surpriseAttack = false;
      playerArmy.interceptTargetId = scout.id;
      const moveRes = this.orderMove(playerArmy.id, scout.provId, { keepIntercept: true });
      this._checkScoutInterception();
      if (!moveRes.ok && playerArmy.provId !== scout.provId) {
        return { ok: false, msg: moveRes.reason || '无法追击该斥候。' };
      }
      this.sim.pushEvent(`【急追截信】${playerArmy.name} 疾驰截杀【${scout.name}】，封锁消息传往【解邑】！`);
      return { ok: true, msg: `正追截【${scout.name}】！` };
    }

    _checkScoutInterception() {
      const playerArmy = this.actors.find((a) => a.faction === 'player' && a.role === 'player_army' && (a.hp ?? 0) > 0);
      if (!playerArmy) return false;
      const pProv = this.sim.provById.get(playerArmy.provId);
      if (!pProv) return false;

      let interceptedAny = false;
      for (const s of [...this.actors]) {
        if (s.role !== 'hunter_scout' || !s.hostileToPlayer || s.scoutState !== 'reporting_town') continue;
        const sameTile = s.provId === playerArmy.provId;
        const adjIntercept = playerArmy.interceptTargetId === s.id
          && pProv.neighbors.some((nb) => nb.crossing !== 'river' && nb.id === s.provId);
        if (sameTile || adjIntercept) {
          const homeS = this.sim.settlementById.get(s.homeSettlementId);
          if (homeS) homeS.scoutIntercepted = true;
          this._removeActor(s.id);
          playerArmy.interceptTargetId = null;
          interceptedAny = true;
          this.sim.prestige += 4;
          this.sim.pushEvent(`【半道截杀】我军成功截获【${s.name}】！消息未达【解邑】，威望 +4！`);
          this.audio?.play('combat');

          // 若目标村庄尚未占领，我军截信后自动续行夺村
          if (homeS && !homeS.is_reserved_slot && homeS.owner !== 'player') {
            playerArmy.targetAttackSettlementId = homeS.id;
            const pBack = this.findPathAStar(playerArmy.provId, homeS.anchor_id, playerArmy.chariot);
            playerArmy.path = pBack;
            this._updateActorFacing(playerArmy);
          }
        }
      }
      return interceptedAny;
    }

    dispatchHistoricalArmy(war, origin, { maxMen = 125, minMen = 12, name = '晋师南征军', rationOverride = null, ignoreCooldown = false, storyQuota = 0, storySourceLabel = null, storyMission = null, storyDisposition = 'return_to_polity' } = {}) {
      if (!origin || origin.is_reserved_slot) return false;
      const cd = this.sim.getSettlementDraftCooldown(origin.id);
      if (!ignoreCooldown && cd.onCooldown) return false;
      const reserve = this._getSettlementHomeReserveFloor(origin);
      const avail = Math.max(0, this.sim.getSettlementMaxArmyCap(origin) - reserve - Math.ceil(this.getDeployedMenForSettlement(origin.id)));
      const regHp = Math.min(avail, maxMen);
      const stock = this.sim.ensureSettlementStock(origin);
      const grainFloor = this._getSettlementDefenseGrainFloor(origin, 0.55);
      let defaultRation = Math.ceil(regHp * 0.8);
      if (war?.warKind === 'expansion' && war?.targets?.[0]) {
        const firstT = this.sim.settlementById.get(war.targets[0].id);
        if (firstT && !firstT.is_reserved_slot) {
          const rPath = this.findPathAStar(origin.anchor_id, firstT.anchor_id, false, { maxExpand: 900 }) || [];
          const rEta = rPath.length > 0 ? this._estimateActorEtaDays({ provId: origin.anchor_id, path: rPath }) : 12;
          const desiredRation = Math.ceil(regHp * Math.max(0.8, Math.min(1.6, 0.35 + (rEta * 2 + 18) * 0.0095)));
          if ((stock.grain || 0) - desiredRation >= grainFloor) defaultRation = desiredRation;
        }
      }
      const ration = Number.isFinite(rationOverride) ? Math.max(1, Math.round(rationOverride)) : defaultRation;
      if (regHp < minMen || (stock.grain || 0) - ration < grainFloor) {
        // 兼容历史验收档粮仓贴线情形：若至少满足基本口粮（stock.grain >= ration）则照旧核发
        if (regHp < minMen || (stock.grain || 0) < ration) return false;
      }

      let storyTroops = null;
      const q = Math.max(0, Math.min(40, Math.round(Number(storyQuota) || 0)));
      if (q > 0 && war?.campaignKey) {
        this.sim.flags = this.sim.flags || {};
        this.sim.flags.storyTroopsIssued = this.sim.flags.storyTroopsIssued || {};
        const issueKey = `${war.campaignKey}::${origin.id}`;
        if (!this.sim.flags.storyTroopsIssued[issueKey]) {
          this.sim.flags.storyTroopsIssued[issueKey] = {
            day: this.sim.totalDays || 1,
            campaignKey: war.campaignKey,
            originId: origin.id,
            quota: q,
            sourceLabel: storySourceLabel || `${origin.name}战役特遣`,
            mission: storyMission || war.title || war.campaignKey,
          };
          storyTroops = {
            campaignKey: war.campaignKey,
            issueKey,
            sourceLabel: storySourceLabel || `${origin.name}战役特遣`,
            mission: storyMission || war.title || war.campaignKey,
            quota: q,
            initialHp: q,
            originId: origin.id,
            postBattleDisposition: storyDisposition,
            settled: false,
          };
        }
      }

      const hp = regHp + (storyTroops ? storyTroops.initialHp : 0);
      stock.grain = Math.max(0, (stock.grain || 0) - ration);
      this.sim.recordSettlementDraftSuccess(origin.id);
      this.actors.push({ id: war.armyId, historicalWarId: war.id, name, role: 'historical_army',
        expeditionRole: 'main',
        faction: war.attacker, sourceSettlementId: origin.id, provId: origin.anchor_id, hp, maxHp: hp,
        regularHp: regHp, storyTroops, marchGrain: ration,
        unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze', morale: 88, maxMorale: 100,
        archerCount: Math.floor(hp * 0.18), facing: 1, path: [], stepProgress: 0 });
      war.armyIds = [war.armyId];

      // 普通 AI 政权在主动拓土战中按可负担兵额、马匹、军粮与路线地形自动征召游骑（T5+ ≤10%）与战车（T6 + tech_build_4 ≤5%）
      if (war.warKind === 'expansion' && (origin.tier || 1) >= 5 && war.attacker && war.attacker !== 'player' && war.attacker !== 'di_tribes') {
        const firstTarget = war.targets?.[0] ? this.sim.settlementById.get(war.targets[0].id) : null;
        // 地形评估：官道/平原优先配战车；山地/丘陵路线受阻或占比过高时以游骑为主、不强配战车
        let chariotRouteOk = false;
        if ((origin.tier || 1) >= 6 && firstTarget && !firstTarget.is_reserved_slot) {
          const chPath = this.findPathAStar(origin.anchor_id, firstTarget.anchor_id, true, { maxExpand: 900 });
          if (Array.isArray(chPath) && chPath.length > 0) {
            let roughCount = 0;
            for (const tid of chPath) {
              const tp = this.sim.provById.get(tid);
              if (tp && !tp.is_official_road && (tp.terrain === 'mountain' || tp.terrain === 'hill' || tp.terrain === 'cliff')) {
                roughCount += 1;
              }
            }
            chariotRouteOk = (roughCount / chPath.length) < 0.45;
          }
        }
        if (chariotRouteOk) {
          const chQuote = this.getChariotRecruitment(origin.id, 1);
          if (chQuote.ok) {
            const wantCh = Math.min(2, Math.max(1, chQuote.maxChariotsRecruitable || 1));
            const chRes = this.recruitChariots(origin.id, wantCh, { role: 'historical_army' });
            if (chRes.ok && chRes.army) {
              chRes.army.historicalWarId = war.id;
              chRes.army.recruitedByAi = 'ordinary_ai_chariot';
              chRes.army.expeditionRole = 'support';
              war.armyIds.push(chRes.army.id);
              if (this.sim.aiExpansionState?.stats) {
                this.sim.aiExpansionState.stats.aiChariotsRecruited = (this.sim.aiExpansionState.stats.aiChariotsRecruited || 0) + chRes.chariots;
                this.sim.aiExpansionState.stats.aiChariotMenRecruited = (this.sim.aiExpansionState.stats.aiChariotMenRecruited || 0) + chRes.men;
              }
            }
          }
        }
        const cavQuote = this.getCavalryRecruitment(origin.id, 6);
        if (cavQuote.ok || (cavQuote.maxRecruitable || 0) >= 4) {
          const wantCav = Math.min(16, Math.max(4, Math.min(10, cavQuote.maxRecruitable || 6)));
          const cavRes = this.recruitCavalry(origin.id, wantCav, { role: 'historical_army' });
          if (cavRes.ok && cavRes.army) {
            cavRes.army.historicalWarId = war.id;
            cavRes.army.recruitedByAi = 'ordinary_ai_cavalry';
            cavRes.army.expeditionRole = 'vanguard';
            war.armyIds.push(cavRes.army.id);
            if (this.sim.aiExpansionState?.stats) {
              this.sim.aiExpansionState.stats.aiCavalryRecruited = (this.sim.aiExpansionState.stats.aiCavalryRecruited || 0) + cavRes.count;
            }
          }
        }
      }
      return true;
    }

    dispatchHistoricalTwoArmies(war, origin) {
      if (!origin || origin.is_reserved_slot) return false;
      if (this.sim.getSettlementDraftCooldown(origin.id).onCooldown) return false;
      const reserve = this._getSettlementHomeReserveFloor(origin);
      const avail = Math.max(0, this.sim.getSettlementMaxArmyCap(origin) - reserve - Math.ceil(this.getDeployedMenForSettlement(origin.id)));
      const stock = this.sim.ensureSettlementStock(origin);
      if (avail < 120 || (stock.grain || 0) < 160) {
        return this.dispatchHistoricalArmy(war, origin);
      }
      const totalHp = Math.min(avail, 260);
      const upperHp = Math.round(totalHp * 0.55);
      const lowerHp = Math.max(40, totalHp - upperHp);
      const ration = Math.ceil((upperHp + lowerHp) * 0.6);
      if ((stock.grain || 0) < ration) {
        return this.dispatchHistoricalArmy(war, origin);
      }
      stock.grain -= ration;
      this.sim.recordSettlementDraftSuccess(origin.id);
      const upperId = war.armyId;
      const lowerId = `${war.armyId}_lower`;
      const targets = war.targets || [];
      this.actors.push(
        {
          id: upperId, historicalWarId: war.id, name: '晋上军（公亲将）', role: 'historical_army',
          faction: war.attacker, sourceSettlementId: origin.id, provId: origin.anchor_id,
          hp: upperHp, maxHp: upperHp, unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
          morale: 90, maxMorale: 100, archerCount: Math.floor(upperHp * 0.18),
          assignedTargetId: targets[0]?.id || null, facing: 1, path: [], stepProgress: 0,
        },
        {
          id: lowerId, historicalWarId: war.id, name: '晋下军（太子申生将）', role: 'historical_army',
          faction: war.attacker, sourceSettlementId: origin.id, provId: origin.anchor_id,
          hp: lowerHp, maxHp: lowerHp, unitKey: 'unit_inf_bronze', spriteType: 'unit_inf_bronze',
          morale: 88, maxMorale: 100, archerCount: Math.floor(lowerHp * 0.18),
          assignedTargetId: targets[1]?.id || targets[0]?.id || null, facing: 1, path: [], stepProgress: 0,
        }
      );
      war.armyIds = [upperId, lowerId];
      return true;
    }

    dispatchHistoricalAllyArmy(war, allySeat, targetSeat) {
      if (!war || !allySeat || !targetSeat) return null;
      if (this.sim.getSettlementDraftCooldown(allySeat.id).onCooldown) return null;
      const reserve = this._getSettlementHomeReserveFloor(allySeat);
      const avail = Math.max(0, this.sim.getSettlementMaxArmyCap(allySeat) - reserve - Math.ceil(this.getDeployedMenForSettlement(allySeat.id)));
      const stock = this.sim.ensureSettlementStock(allySeat);
      const hp = Math.min(avail, 95);
      const ration = Math.ceil(hp * 0.6);
      if (hp < 20 || (stock.grain || 0) < ration) return null;
      stock.grain -= ration;
      this.sim.recordSettlementDraftSuccess(allySeat.id);
      const id = `hist_ally_${war.id}_${allySeat.id}`;
      const route = this.findPathAStar(allySeat.anchor_id, targetSeat.anchor_id, false, { maxExpand: 1200 }) || [];
      const unit = {
        id,
        historicalWarId: war.id,
        historicalAllyTargetId: targetSeat.id,
        name: `${allySeat.name}援军`,
        role: 'historical_ally',
        faction: allySeat.owner,
        sourceSettlementId: allySeat.id,
        provId: allySeat.anchor_id,
        hp,
        maxHp: hp,
        unitKey: 'unit_inf_bronze',
        spriteType: 'unit_inf_bronze',
        morale: 84,
        maxMorale: 95,
        archerCount: Math.floor(hp * 0.15),
        facing: 1,
        path: route,
        stepProgress: 0,
      };
      this.actors.push(unit);
      return unit;
    }

    _stepHistoricalAllyArmies() {
      for (const a of this.actors) {
        if (a.role !== 'historical_ally' || (a.hp || 0) <= 0 || a.historicalReturnUntil || this.isActorInCombat(a.id) || a.deployedInCombatId) continue;
        const war = this.sim.warLedger?.find(a.historicalWarId);
        if (!war || war.status !== 'active') {
          this.finishHistoricalArmy(a, a.sourceSettlementId);
          continue;
        }
        const targetSeat = this.sim.settlementById.get(a.historicalAllyTargetId);
        if (!targetSeat || targetSeat.is_reserved_slot) continue;
        if (a.provId === targetSeat.anchor_id) {
          const invite = war.allianceInvites?.find((entry) => entry.armyId === a.id);
          if (invite) invite.arrivedDay ??= this.sim.totalDays;
          const combat = this.getCombatAtProv(targetSeat.anchor_id);
          if (combat?.historicalWarId === war.id && this._joinExistingCombat(combat, a, false, war.id) && invite) {
            invite.engagedDay ??= this.sim.totalDays;
          }
        } else if (!a.path || a.path.length === 0) {
          a.path = this.findPathAStar(a.provId, targetSeat.anchor_id, false, { maxExpand: 900 }) || [];
        }
      }
    }

    finishHistoricalArmy(army, originId) {
      if (army?.storyTroops) {
        this._settleStoryTroopsAfterCampaign(army);
      }
      const origin = this.sim.settlementById.get(originId);
      if (!origin || origin.owner !== army.faction || army.hp <= 0) {
        this._removeActor(army.id);
        return;
      }
      army.historicalReturnUntil = this.sim.totalDays + 150;
      army.path = this.findPathAStar(army.provId, origin.anchor_id);
    }

    orderHistoricalSupport(war, target, attackSide, opposingSeat) {
      const army = this.actors.find((a) => a.id === this.selectedActorId && a.faction === 'player' && a.role === 'player_army'
        && !a.isPatrolGuard && !a.campaignId && !this.isActorInCombat(a.id));
      if (!army) return { ok: false, message: '请先在地图上选中一支未交战的我方野战部队。' };
      const result = this.orderMove(army.id, target.anchor_id, { quiet: true });
      if (!result.ok) return { ok: false, message: result.reason };
      army.historicalSupport = { warId: war.id, targetId: target.id, attackSide, opposingId: opposingSeat?.id };
      return { ok: true, message: `${army.name} 已受命前往${target.name}，抵达时若仍交战将加入该方。` };
    }

    _stepHistoricalSupport(army) {
      const order = army.historicalSupport;
      const war = this.sim.warLedger?.find(order.warId);
      const target = war?.targets.find((entry) => entry.id === order.targetId && entry.state === 'pending');
      if (war?.status !== 'active' || !target) {
        delete army.historicalSupport;
        return;
      }
      const s = this.sim.warLedger.historicalTarget(target);
      if (!s) {
        delete army.historicalSupport;
        return;
      }
      if (army.provId !== s.anchor_id) return;
      const combat = this.getCombatAtProv(s.anchor_id);
      if (combat?.historicalWarId !== war.id) return;
      delete army.historicalSupport;
      if (this._joinExistingCombat(combat, army, order.attackSide, war.id) && order.opposingId) {
        this.sim.adjustSettlementRelScore(order.opposingId, -25);
        this.sim.grantCasusBelli(order.opposingId, '兵临虞坂 · 介入战局', 360, war.campaignKey, 'against_player');
      }
    }

    beginHistoricalSiege(attacker, target, warId, defender, vassalDispute = false, opts = {}) {
      return this._beginVillageSiege(attacker, target, null, {
        warId,
        defender,
        vassalDispute,
        isVanguardSkirmish: Boolean(opts?.isVanguardSkirmish),
      });
    }

    joinVassalDisputeDefenders(combat) {
      for (const unit of this.actors) {
        if (unit.role !== 'player_army' || unit.faction !== 'player' || unit.provId !== combat.prov.id
            || unit.deployedInCombatId || this.isActorInCombat(unit.id)) continue;
        combat.enemy.maxMorale = Math.max(combat.enemy.maxMorale || 0, unit.maxMorale || unit.morale || 0);
        this._joinExistingCombat(combat, unit, false, combat.historicalWarId);
      }
    }

    _beginVillageSiege(attacker, targetSettlement, campaignId = attacker?.campaignId || null, historical = null) {
      if (!attacker || (attacker.hp ?? 0) <= 0) return false;
      if (!historical && this.sim.getAllianceTruceDays(targetSettlement) > 0) {
        attacker.targetAttackSettlementId = null;
        attacker.path = [];
        return false;
      }
      attacker.targetAttackSettlementId = null;
      const surpriseAttack = Boolean(attacker.surpriseAttack);
      attacker.surpriseAttack = false;
      if (!targetSettlement || targetSettlement.is_reserved_slot || (targetSettlement.owner === 'player'
          && !historical?.vassalDispute && !historical?.allowPlayerTarget)) {
        attacker.path = [];
        return false;
      }
      const existingCombat = this.getCombatAtProv(targetSettlement.anchor_id);
      if (existingCombat) {
        return this._joinExistingCombat(existingCombat, attacker, true, historical?.warId || null);
      }
      const relief = this._getArrivedOutpostRelief(targetSettlement, attacker);
      const spec = this._getSiegeGarrisonSpec(targetSettlement);
      const defHp = spec ? spec.expectedHp : 10;
      const defMor = spec ? spec.morale : 45;
      const attachedPatrols = Array.isArray(spec?.patrolActorIds) && spec.patrolActorIds.length > 0
        ? spec.patrolActorIds
          .map((id) => this.actors.find((a) => a.id === id))
          .filter((a) => a && (a.hp ?? 0) > 0 && !a.deployedInCombatId && !this.isActorInCombat(a.id))
        : [];
      const attachedSet = new Set(attachedPatrols.map((a) => a.id));
      const attachedGarrisons = Array.isArray(spec?.garrisonActorIds) && spec.garrisonActorIds.length > 0
        ? spec.garrisonActorIds
          .filter((id) => !attachedSet.has(id))
          .map((id) => this.actors.find((a) => a.id === id))
          .filter((a) => a && (a.hp ?? 0) > 0 && !a.deployedInCombatId && !this.isActorInCombat(a.id))
        : [];
      const gateReserveHp = Math.max(0, Math.round(spec?.gateReserveHp || 0));
      const attachedHp = attachedPatrols.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0)
        + attachedGarrisons.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
      const watchHp = (attachedHp + gateReserveHp) > 0 ? Math.max(1, defHp - attachedHp - gateReserveHp) : defHp;
      const garrison = {
        id: `garrison_${targetSettlement.id}_${Date.now().toString(36)}`,
        name: spec ? spec.name : `${targetSettlement.name}守村乡勇`,
        faction: historical?.defender || targetSettlement.owner,
        role: 'village_defender',
        homeSettlementId: targetSettlement.id,
        ownerVillageId: targetSettlement.id,
        unitKey: spec ? spec.unitKey : 'unit_militia_wood',
        spriteType: spec ? spec.spriteType : 'unit_militia_wood',
        hp: watchHp,
        maxHp: watchHp,
        archerCount: (targetSettlement.tier || 1) >= 3 ? Math.floor(watchHp * 0.25) : 0,
        morale: defMor,
        maxMorale: defMor,
        fortMult: spec ? spec.fortMult : 1.0,
        chariot: attachedHp > 0 ? false : Boolean(spec && spec.chariot),
        provId: targetSettlement.anchor_id,
        ambush: false,
        ambushDaysLeft: 0,
        facing: -1,
        path: [],
        stepProgress: 0,
      };
      this.actors.push(garrison);
      let gateDefender = null;
      if (gateReserveHp > 0 && targetSettlement.owner !== 'player') {
        gateDefender = {
          id: `gate_garrison_${targetSettlement.id}_${Date.now().toString(36)}`,
          name: `${targetSettlement.name}城门留守`,
          faction: historical?.defender || targetSettlement.owner,
          role: 'gate_garrison',
          sourceSettlementId: targetSettlement.id,
          homeSettlementId: targetSettlement.id,
          unitKey: spec?.unitKey === 'unit_chariot_town' ? 'unit_inf_bronze' : (spec?.unitKey || 'unit_inf_bronze'),
          spriteType: 'unit_inf_bronze',
          hp: gateReserveHp,
          maxHp: Math.max(gateReserveHp, targetSettlement.gateGarrisonMaxHp || gateReserveHp),
          archerCount: Math.floor(gateReserveHp * 0.25),
          morale: defMor,
          maxMorale: defMor,
          fortMult: spec ? spec.fortMult : 1.0,
          chariot: false,
          provId: targetSettlement.anchor_id,
          ambush: false,
          ambushDaysLeft: 0,
          facing: -1,
          path: [],
          stepProgress: 0,
        };
        this.actors.push(gateDefender);
      }
      const started = this._startCombat(attacker, garrison, {
        isVillageAttack: true,
        targetSettlement,
        campaignId,
        surpriseAttack,
        mercSoloAssault: Boolean(historical?.mercSoloAssault),
        isVanguardSkirmish: Boolean(historical?.isVanguardSkirmish),
        historicalWarId: historical?.warId,
        _fromStep: Boolean(historical?.vassalDispute),
      });
      if (!started && gateDefender) {
        this._removeActor(gateDefender.id);
      }
      if (started && targetSettlement && targetSettlement.owner !== attacker.faction) {
        this._recordNpcVillageRaidMemory(targetSettlement, attacker);
        // 若此前未侦知、直到城下开战才发现正式围城 -> 当场启动主城紧急动员（未集结好的批次严格不算当场守军）
        if (this.isPolityCurrentCapital(targetSettlement)) {
          const activeCb = this.getCombatAtProv(targetSettlement.anchor_id);
          const atkMen = activeCb ? Math.max(Math.round(attacker.hp || 0), Math.round(activeCb.player?.hp || 0)) : Math.round(attacker.hp || 0);
          if (this._isFormalCapitalSiegeThreat(attacker, targetSettlement, [attacker], atkMen)) {
            this._triggerCapitalEmergencyMobilization(targetSettlement, attacker, [attacker], { detected: true, source: 'siege_start' }, atkMen, 0, { fromSiegeStart: true });
          }
        }
      }
      const extraDefenders = [
        ...(gateDefender ? [gateDefender] : []),
        ...attachedPatrols,
        ...attachedGarrisons,
        ...(relief ? [relief] : []),
      ];
      if (started && extraDefenders.length > 0) {
        const cb = this.getCombatAtProv(targetSettlement.anchor_id);
        if (cb) {
          for (const pa of extraDefenders) {
            this._joinExistingCombat(cb, pa, false, historical?.warId || null);
          }
        }
      }
      if (started && historical?.vassalDispute) {
        const combat = this.getCombatAtProv(targetSettlement.anchor_id);
        if (combat) this.joinVassalDisputeDefenders(combat);
        this.newCombatStartedToday = true;
      }
      return started;
    }

    resolveProtectorEvent(choice) {
      const ev = this.pendingProtectorEvent;
      if (!ev) return;
      if (choice === 'bribe') {
        if (this.sim.resources.wealth >= ev.bribeWealth) {
          this.sim.resources.wealth -= ev.bribeWealth;
          this.sim.diplomacy.jieyi = 'friendly';
          this.sim.pushEvent(`【纳贿平息】向【解邑】提交税钱贿赂 ${ev.bribeWealth} 财，解邑使者满意而归，终止探查！`);
          this.audio?.play('policy');
          this.pendingProtectorEvent = null;
          return;
        }
      }
      // 拒交或财货不足 -> 遭到庇护者警告，再有下次必交恶！
      this.sim.protectorWarnings += 1;
      this.sim.diplomacy.jieyi = 'warned';
      const prefix = choice === 'bribe' ? '财货不足缴纳贿赂，' : '我宗拒交税钱贿赂，';
      this.sim.pushEvent(`【解邑严词警告】${prefix}解邑使者当庭警告（第 ${this.sim.protectorWarnings} 次）：下次再敢攻打受庇护村庄将立刻交恶！`);
      this.audio?.play('alarm');
      this.pendingProtectorEvent = null;
    }

    /**
     * 核心：检测敌军是否进入玩家村庄 3 格范围内；一旦进入，立即自动暂停并弹出居中告警事件！
     */
    checkVillageThreat() {
      if (this.pendingThreat || this.combat) return false;
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!ps) return false;

      const dMap = this.sim.bfsGraphDist(ps.tiles, false, 3);
      for (const a of this.actors) {
        if (a.threatAlerted || (a.role !== 'hostile' && !(a.role === 'nomad_raider' && a.nomadState === 'raiding' && a.targetSettlementId === ps.id))) continue;
        if (dMap.has(a.provId)) {
          const dist = dMap.get(a.provId);
          a.threatAlerted = true;
          this.sim.speed = 0; // 自动暂停时间！
          this.pendingThreat = {
            settlement: ps,
            enemy: a,
            dist,
            unbribable: this.isNomadUnitUnbribable(a),
            prov: this.sim.provById.get(a.provId),
          };
          this.sim.pushEvent(`【烽火告警】${a.name}（${a.hp}人）已逼近 ${ps.name} ${dist} 格以内！${this.pendingThreat.unbribable ? '此乃北地王庭大军，不可赎买，' : ''}时间已自动暂停。`);
          this.audio?.play('alarm');
          return true;
        }
      }
      return false;
    }

    resolveThreat(choice) {
      const th = this.pendingThreat;
      if (!th) return;
      const { settlement: ps, enemy } = th;
      if (choice === 'militia') {
        const mainCd = this.sim.getSettlementDraftCooldown('player_main');
        if (mainCd.onCooldown) {
          this.sim.pushEvent(`【征召冷却】主邑普通征召冷却中（余 ${mainCd.remainingDays} 日），无法鸣锣新征，改调既有守军迎敌！`);
          this.pendingThreat = null;
          return { ok: false, mode: 'cooldown', cooldownDays: mainCd.remainingDays };
        }
        const emergRoom = Math.max(0, this.sim.getSettlementMaxArmyCap(ps) - this.getDeployedMenForSettlement('player_main'));
        const army = emergRoom > 0 ? this.mobilizeMilitia(ps.anchor_id, emergRoom, true) : null;
        if (army) {
          this.sim.stability = Math.max(0, this.sim.stability - 3);
          this.sim.recordSettlementDraftSuccess('player_main');
          this.sim.pushEvent(`【鸣锣聚众】集结 ${army.hp} 名乡勇迎敌守村，稳定 -3。`);
        } else {
          this.sim.pushEvent('【鸣锣备战】全邑可战男丁均已在编，改调守军回援迎敌。');
        }
        this.audio?.play('march');
      } else if (choice === 'fortify') {
        this.sim.fortifySeasonsLeft = 2;
        this.sim.pushEvent('【闭栅固守】乡民携粮入深窖，凭木栅土垣硬扛掠队（防御+35%）。');
        this.audio?.play('found');
      } else if (choice === 'bribe') {
        if (this.isNomadUnitUnbribable(enemy)) {
          this.sim.pushEvent(`【王庭拒赎】${enemy.name}奉北地王庭联合南掠军令而来，绝不接受纳粮赎买，我军只得闭栅迎战！`);
          this.sim.fortifySeasonsLeft = Math.max(this.sim.fortifySeasonsLeft || 0, 2);
          this.pendingThreat = null;
          return { ok: false, blocked: true, msg: '王庭联合南掠不可花钱消灾。' };
        }
        if (this.sim.resources.grain >= 40 && this.sim.resources.salt >= 5) {
          this.sim.resources.grain -= 40;
          this.sim.resources.salt -= 5;
          const northExit = this._getCampAnchorById(enemy.sourceCampId, 'nomad_tribe') || enemy.provId;
          enemy.role = 'patrol';
          enemy.path = this.findPathAStar(enemy.provId, northExit, false);
          this._updateActorFacing(enemy);
          this.sim.pushEvent(`【纳粮买路】馈粟 40、池盐 5 退敌，${enemy.name} 折返北原。`);
          this.audio?.play('policy');
        } else {
          this.sim.pushEvent('粮盐不足（需 40 粮 5 盐），只得紧急闭栅守御！');
          this.sim.fortifySeasonsLeft = 2;
        }
      }
      this.pendingThreat = null;
    }

    _ensureAstarBuffers() {
      const map = this.sim.provById;
      if (this._astarMapRef === map) return this._astarMaxId >= 0;
      this._astarMapRef = map;
      let maxId = 0;
      for (const id of map.keys()) {
        if (!Number.isInteger(id) || id < 0) {
          this._astarMaxId = -1;
          return false;
        }
        if (id > maxId) maxId = id;
      }
      this._astarMaxId = maxId;
      const n = maxId + 1;
      this._astarProvArr = new Array(n);
      for (const [id, p] of map.entries()) this._astarProvArr[id] = p;
      this._astarGStamp = new Int32Array(n);
      this._astarClosedStamp = new Int32Array(n);
      this._astarSeqStamp = new Int32Array(n);
      this._astarG = new Float64Array(n);
      this._astarF = new Float64Array(n);
      this._astarCame = new Int32Array(n);
      this._astarSeq = new Int32Array(n);
      this._astarStampId = 0;
      return true;
    }

    _heapPush(node, f, seq) {
      let idx = this._astarHeapLen++;
      if (idx >= this._astarHeapNode.length) {
        const nextCap = this._astarHeapNode.length * 2;
        const nNode = new Int32Array(nextCap);
        const nF = new Float64Array(nextCap);
        const nSeq = new Int32Array(nextCap);
        nNode.set(this._astarHeapNode);
        nF.set(this._astarHeapF);
        nSeq.set(this._astarHeapSeq);
        this._astarHeapNode = nNode;
        this._astarHeapF = nF;
        this._astarHeapSeq = nSeq;
      }
      const hNode = this._astarHeapNode;
      const hF = this._astarHeapF;
      const hSeq = this._astarHeapSeq;
      while (idx > 0) {
        const parent = (idx - 1) >> 1;
        const pf = hF[parent];
        if (f > pf || (f === pf && seq >= hSeq[parent])) break;
        hNode[idx] = hNode[parent];
        hF[idx] = pf;
        hSeq[idx] = hSeq[parent];
        idx = parent;
      }
      hNode[idx] = node;
      hF[idx] = f;
      hSeq[idx] = seq;
    }

    _findPathAStarLegacy(startId, goalId, isChariot = false, options = null) {
      if (startId === goalId) return [];
      const startP = this.sim.provById.get(startId);
      const goalP = this.sim.provById.get(goalId);
      if (!startP || !goalP || !startP.passable || !goalP.passable || goalP.isFloodedNow) return [];
      const isCaravan = Boolean(options?.isCaravan);
      const isHeavyChariot = Boolean(isChariot && !isCaravan);
      if (isHeavyChariot && goalP.chariot_forbidden && !goalP.is_official_road) return [];
      const allowedSet = options?.allowedSet || null;
      const avoidTiles = options?.avoidTiles || null;
      const softAvoidTiles = options?.softAvoidTiles || null;
      const strictAvoid = Boolean(options?.strictAvoid);
      const avoidGoalToo = Boolean(options?.avoidGoalToo);

      const open = [startId];
      const cameFrom = new Map();
      const gScore = new Map([[startId, 0]]);
      const fScore = new Map([
        [startId, Math.hypot(startP.centroid_200[0] - goalP.centroid_200[0], startP.centroid_200[1] - goalP.centroid_200[1])],
      ]);
      const closed = new Set();

      while (open.length > 0) {
        let bestIdx = 0;
        let bestF = fScore.get(open[0]) ?? 1e9;
        for (let i = 1; i < open.length; i++) {
          const f = fScore.get(open[i]) ?? 1e9;
          if (f < bestF) {
            bestF = f;
            bestIdx = i;
          }
        }
        const cur = open.splice(bestIdx, 1)[0];
        if (cur === goalId) {
          const path = [];
          let c = cur;
          while (cameFrom.has(c)) {
            path.push(c);
            c = cameFrom.get(c);
          }
          return path.reverse();
        }
        closed.add(cur);

        const cp = this.sim.provById.get(cur);
        for (const nb of cp.neighbors) {
          const isBridged = typeof this.sim.hasBridgeBetween === 'function' && this.sim.hasBridgeBetween(cur, nb.id);
          if (closed.has(nb.id) || (nb.crossing === 'river' && !isBridged)) continue;
          if (allowedSet && nb.id !== goalId && !allowedSet.has(nb.id)) continue;
          const np = this.sim.provById.get(nb.id);
          if (!np || !np.passable || np.isFloodedNow) continue;
          if (isHeavyChariot && np.chariot_forbidden && !np.is_official_road) continue;
          if (strictAvoid && avoidTiles && avoidTiles.has(nb.id) && (avoidGoalToo || nb.id !== goalId)) continue;

          const combatRow = this.sim.keyIndex[np.combat_terrain_key] || {};
          const spd = Number(combatRow['移速倍率']) || 1.0;
          const roadMod = np.is_official_road ? (options?.preferRoad ? 0.32 : 0.72) : 1.0; // 官道优先寻路与加速
          const avoidPenalty = (avoidTiles && avoidTiles.has(nb.id) && nb.id !== goalId ? 25 : 0)
            + (softAvoidTiles && softAvoidTiles.has(nb.id) && nb.id !== goalId ? 12 : 0);
          const crossCost = (nb.crossing === 'ford' && !isBridged) ? 1.25 : 1.0;
          const stepCost = (crossCost * roadMod) / Math.max(0.35, spd) + avoidPenalty;
          const tentative = (gScore.get(cur) ?? 1e9) + stepCost;
          if (tentative < (gScore.get(nb.id) ?? 1e9)) {
            cameFrom.set(nb.id, cur);
            gScore.set(nb.id, tentative);
            const h = Math.hypot(np.centroid_200[0] - goalP.centroid_200[0], np.centroid_200[1] - goalP.centroid_200[1]) * 0.25;
            fScore.set(nb.id, tentative + h);
            if (!open.includes(nb.id)) open.push(nb.id);
          }
        }
      }
      return [];
    }

    findPathAStar(startId, goalId, isChariot = false, options = null) {
      if (startId === goalId) return [];
      const startP = this.sim.provById.get(startId);
      const goalP = this.sim.provById.get(goalId);
      if (!startP || !goalP || !startP.passable || !goalP.passable || goalP.isFloodedNow) return [];
      const isCaravan = Boolean(options?.isCaravan);
      const isHeavyChariot = Boolean(isChariot && !isCaravan);
      if (isHeavyChariot && goalP.chariot_forbidden && !goalP.is_official_road) return [];

      const hasPerfNow = typeof performance !== 'undefined' && typeof performance.now === 'function';
      const t0 = hasPerfNow ? performance.now() : 0;
      this.perf.astarCalls += 1;

      try {
        if (!Number.isInteger(startId) || !Number.isInteger(goalId) || startId < 0 || goalId < 0
            || !this._ensureAstarBuffers() || startId > this._astarMaxId || goalId > this._astarMaxId) {
          return this._findPathAStarLegacy(startId, goalId, isChariot, options);
        }

        const allowedSet = options?.allowedSet || null;
        const avoidTiles = options?.avoidTiles || null;
        const softAvoidTiles = options?.softAvoidTiles || null;
        const strictAvoid = Boolean(options?.strictAvoid);
        const avoidGoalToo = Boolean(options?.avoidGoalToo);
        const preferRoad = Boolean(options?.preferRoad);
        const hasBridgeFn = typeof this.sim.hasBridgeBetween === 'function'
        && this.sim.builtBridges && Object.keys(this.sim.builtBridges).length > 0;

        const conn = this.sim.getDryConnectivity?.();
        if (conn) {
          const ids = isHeavyChariot ? conn.chariotId : conn.footId;
          if (goalId < ids.length && startId < ids.length) {
            const gc = ids[goalId];
            if (gc < 0) {
              this.perf.astarFastFail += 1;
              return [];
            }
            const sc = ids[startId];
            if (sc >= 0) {
              if (sc !== gc) {
                this.perf.astarFastFail += 1;
                return [];
              }
            } else {
              let canEscape = false;
              const nbs = startP.neighbors;
              for (let i = 0; i < nbs.length; i++) {
                const nb = nbs[i];
                if (nb.crossing === 'river' && !(hasBridgeFn && this.sim.hasBridgeBetween(startId, nb.id))) continue;
                if (allowedSet && nb.id !== goalId && !allowedSet.has(nb.id)) continue;
                if (strictAvoid && avoidTiles && avoidTiles.has(nb.id) && (avoidGoalToo || nb.id !== goalId)) continue;
                if (nb.id >= 0 && nb.id < ids.length && ids[nb.id] === gc) {
                  canEscape = true;
                  break;
                }
              }
              if (!canEscape) {
                this.perf.astarFastFail += 1;
                return [];
              }
            }
          }
        }

        if (this._astarStampId >= 0x7fffffff) {
          this._astarGStamp.fill(0);
          this._astarClosedStamp.fill(0);
          this._astarSeqStamp.fill(0);
          this._astarStampId = 0;
        }
        const stamp = ++this._astarStampId;
        const provArr = this._astarProvArr;
        const gStamp = this._astarGStamp;
        const closedStamp = this._astarClosedStamp;
        const seqStamp = this._astarSeqStamp;
        const gScore = this._astarG;
        const fScore = this._astarF;
        const cameFrom = this._astarCame;
        const nodeSeq = this._astarSeq;

        const goalX = goalP.centroid_200[0];
        const goalY = goalP.centroid_200[1];
        const startF = Math.hypot(startP.centroid_200[0] - goalX, startP.centroid_200[1] - goalY);

        gStamp[startId] = stamp;
        gScore[startId] = 0;
        fScore[startId] = startF;
        seqStamp[startId] = stamp;
        nodeSeq[startId] = 0;
        let nextSeq = 1;

        this._astarHeapLen = 0;
        this._heapPush(startId, startF, 0);

        const maxExpand = options?.maxExpand ?? Math.max(6000, this.sim.provById.size);
        let expanded = 0;
        const keyIndex = this.sim.keyIndex;

        while (this._astarHeapLen > 0) {
          const hNode = this._astarHeapNode;
          const hF = this._astarHeapF;
          const hSeq = this._astarHeapSeq;

          const cur = hNode[0];
          const curF = hF[0];
          const lastIdx = --this._astarHeapLen;
          if (lastIdx > 0) {
            const mNode = hNode[lastIdx];
            const mF = hF[lastIdx];
            const mSeq = hSeq[lastIdx];
            let idx = 0;
            const half = lastIdx >> 1;
            while (idx < half) {
              let child = (idx << 1) + 1;
              let cf = hF[child];
              let cseq = hSeq[child];
              const right = child + 1;
              if (right < lastIdx) {
                const rf = hF[right];
                const rseq = hSeq[right];
                if (rf < cf || (rf === cf && rseq < cseq)) {
                  child = right;
                  cf = rf;
                  cseq = rseq;
                }
              }
              if (mF < cf || (mF === cf && mSeq <= cseq)) break;
              hNode[idx] = hNode[child];
              hF[idx] = cf;
              hSeq[idx] = cseq;
              idx = child;
            }
            hNode[idx] = mNode;
            hF[idx] = mF;
            hSeq[idx] = mSeq;
          }

          if (closedStamp[cur] === stamp || curF !== fScore[cur]) continue;

          if (cur === goalId) {
            const path = [];
            let c = cur;
            while (c !== startId) {
              path.push(c);
              c = cameFrom[c];
            }
            return path.reverse();
          }

          if (++expanded > maxExpand) {
            this.perf.astarCapHits += 1;
            return [];
          }
          closedStamp[cur] = stamp;

          const cp = provArr[cur];
          const nbs = cp.neighbors;
          const curG = gScore[cur];
          for (let i = 0; i < nbs.length; i++) {
            const nb = nbs[i];
            const nid = nb.id;
            const isBridged = hasBridgeFn && this.sim.hasBridgeBetween(cur, nid);
            if (closedStamp[nid] === stamp || (nb.crossing === 'river' && !isBridged)) continue;
            if (allowedSet && nid !== goalId && !allowedSet.has(nid)) continue;
            const np = provArr[nid];
            if (!np || !np.passable || np.isFloodedNow) continue;
            if (isHeavyChariot && np.chariot_forbidden && !np.is_official_road) continue;
            if (strictAvoid && avoidTiles && avoidTiles.has(nid) && (avoidGoalToo || nid !== goalId)) continue;

            const combatRow = keyIndex[np.combat_terrain_key] || {};
            const spd = Number(combatRow['移速倍率']) || 1.0;
            const chariotTerrainMult = isHeavyChariot ? this._getUnitBranchSpeedMult('unit_chariot_town', np) : 1.0;
            const roadMod = np.is_official_road ? (preferRoad ? 0.32 : 0.72) : 1.0;
            const avoidPenalty = (avoidTiles && avoidTiles.has(nid) && nid !== goalId ? 25 : 0)
              + (softAvoidTiles && softAvoidTiles.has(nid) && nid !== goalId ? 12 : 0);
            const crossCost = (nb.crossing === 'ford' && !isBridged) ? 1.25 : 1.0;
            const stepCost = (crossCost * roadMod) / Math.max(0.25, spd * chariotTerrainMult) + avoidPenalty;
            const tentative = curG + stepCost;
            const prevG = gStamp[nid] === stamp ? gScore[nid] : 1e9;
            if (tentative < prevG) {
              cameFrom[nid] = cur;
              gStamp[nid] = stamp;
              gScore[nid] = tentative;
              const h = Math.hypot(np.centroid_200[0] - goalX, np.centroid_200[1] - goalY) * 0.25;
              const nf = tentative + h;
              fScore[nid] = nf;
              if (seqStamp[nid] !== stamp) {
                seqStamp[nid] = stamp;
                nodeSeq[nid] = nextSeq++;
              }
              this._heapPush(nid, nf, nodeSeq[nid]);
            }
          }
        }
        return [];
      } finally {
        if (hasPerfNow) this.perf.pathfindMs += performance.now() - t0;
      }
    }

    orderMove(actorId, goalId, opts = {}) {
      const a = this.actors.find((it) => it.id === actorId);
      if (!a) return { ok: false, reason: '未选中部队' };
      if (this._isAllianceUnitLocked(a) && !opts.allianceOrder) return { ok: false, reason: '该盟军正自行执行任务。' };
      if (a.campaignId && opts.campaignId !== a.campaignId) return { ok: false, reason: '会盟联军由属邑自行指挥。' };
      if (!opts.allowNonPlayer && a.faction !== 'player') return { ok: false, reason: '非我方归属部队，无法下达行军指令。' };
      if ((a.hp ?? 0) <= 0) return { ok: false, reason: '该部队已溃散消灭' };
      if (this.isActorInCombat(a.id) && !opts.allowInCombat) {
        return { ok: false, reason: `${a.name} 正在阵前交锋中，须开战满 3 日后在战况抽屉点「断尾撤退」方可脱战。` };
      }
      const moveOpts = (a.role === 'player_caravan' || a.role === 'seat_caravan')
        ? { ...(opts.pathOpts || {}), isCaravan: true }
        : (opts.pathOpts || null);
      const isChariotMove = Boolean(opts.forceChariot || this._actorHasChariot(a));
      const p = Array.isArray(opts.precomputedPath)
        ? [...opts.precomputedPath]
        : this.findPathAStar(a.provId, goalId, isChariotMove, moveOpts);
      if (p.length === 0 && a.provId !== goalId) {
        return { ok: false, reason: isChariotMove ? '战车不可入深山险隘或无桥渡河' : '目标不可达（可能被大河或汛涝阻隔）' };
      }
      if (Array.isArray(opts.marchGroupUnitKeys) && opts.marchGroupUnitKeys.length > 0) {
        a.marchGroupUnitKeys = [...opts.marchGroupUnitKeys];
      } else {
        delete a.marchGroupUnitKeys;
      }
      if (!opts.keepAttack) {
        a.targetAttackSettlementId = null;
        a.surpriseAttack = false;
      }
      delete a.targetOutpostId;
      if (!opts.keepTargetActor) {
        a.targetActorId = null;
      }
      if (!opts.keepIntercept) {
        a.interceptTargetId = null;
      }
      delete a.historicalSupport;
      if (a.role === 'player_scout' && !opts.keepAuto) {
        a.autoExplore = false;
        a.exploreTargetTile = null;
        if (a.scoutState !== 'reporting_town') a.reportBadge = null;
      }
      a.path = p;
      if (!opts.preserveProgress) a.stepProgress = 0;
      this._updateActorFacing(a);
      const orderMeta = this.getActorOrderMeta(a);
      a.orderStatusText = orderMeta.statusText;

      // 移动后暴露行踪，设伏 BUFF 将在 2 日内快速消散，绝不能带着设伏永久白嫖
      if (a.ambush && a.ambushDaysLeft > 0 && p.length > 0) {
        a.ambushMoving = true;
        a.ambushDaysLeft = Math.min(a.ambushDaysLeft, 2);
        this.sim.pushEvent(`【拔营暴露】${a.name} 开拔行军，设伏 BUFF 将在 ${a.ambushDaysLeft} 日内快速消散！`);
      }

      const gp = this.sim.provById.get(goalId);
      const destName = this.sim.isExplored(goalId) ? (gp?.name || goalId) : '未探迷雾之地';
      if (!opts.quiet) {
        const roadNote = this.sim.isExplored(goalId) && gp?.is_official_road ? '（行经官道提速）' : '';
        this.sim.pushEvent(`【行军下令】${a.name} 启程往 ${destName}（预计 ${orderMeta.etaDays || p.length} 日）${roadNote}。`);
      }
      this.audio?.play('march');
      return {
        ok: true,
        steps: p.length,
        etaDays: orderMeta.etaDays || 0,
        orderKind: orderMeta.orderKind,
        destProvId: goalId,
        destName,
        unitName: a.name,
        totalHp: Math.max(0, a.hp || 0),
      };
    }

    orderSelectedMove(goalId) {
      const activeGroupId = this.selectedCorpsId || this.selectedCommanderId;
      if (activeGroupId) {
        const cmdUnits = this.getCommanderArmies(activeGroupId, { includePatrol: true });
        if (cmdUnits.length > 0) {
          let moved = 0;
          let lastReason = '';
          let minSteps = 999;
          let maxEtaDays = 0;
          let totalHp = 0;
          let corpsOrderKind = 'march';
          const activeMoveUnits = cmdUnits.filter((u) => !this.isActorInCombat(u.id));
          const groupUnitKeys = [...new Set(activeMoveUnits.flatMap((u) => this._getActorEffectiveUnitKeys({ ...u, marchGroupUnitKeys: null })))];
          const groupHasChariot = activeMoveUnits.some((u) => this._actorHasChariot({ ...u, marchGroupUnitKeys: null }));
          for (const u of cmdUnits) {
            if (this.isActorInCombat(u.id)) continue;
            if (u.isPatrolGuard && u.patrolMode !== 'campaign') {
              this.setPatrolGuardMode('campaign', { targetCorpsId: u.attachedArmyId || 'INDEPENDENT', quiet: true });
            }
            const res = this.orderMove(u.id, goalId, {
              quiet: true,
              singleOnly: true,
              marchGroupUnitKeys: activeMoveUnits.length > 1 ? groupUnitKeys : null,
              forceChariot: activeMoveUnits.length > 1 && groupHasChariot,
            });
            if (res.ok) {
              moved += 1;
              minSteps = Math.min(minSteps, res.steps || 0);
              maxEtaDays = Math.max(maxEtaDays, res.etaDays || 0);
              totalHp += Math.max(0, u.hp || 0);
              if (res.orderKind === 'reinforce') corpsOrderKind = 'reinforce';
            } else if (res.reason) {
              lastReason = res.reason;
            }
          }
          if (moved > 0) {
            const corpsName = this.getCorpsDefaultName(this._resolveCorpsIdFromCmdOrId(activeGroupId));
            const gp = this.sim.provById.get(goalId);
            const destName = this.sim.isExplored(goalId) ? (gp?.name || goalId) : '未探迷雾之地';
            this.sim.pushEvent(`【军团联合进军】${corpsName}（${moved} 支分队 · ${totalHp}人）齐向 ${destName} 进发（预计 ${maxEtaDays || 1} 日抵达）！`);
            return {
              ok: true,
              moved,
              steps: minSteps === 999 ? 0 : minSteps,
              etaDays: maxEtaDays,
              orderKind: corpsOrderKind,
              destProvId: goalId,
              destName,
              groupName: corpsName,
              totalHp,
              mode: 'commander',
            };
          }
          return { ok: false, reason: lastReason || '所选军团麾下部队均在交战或无法抵达目标' };
        }
      }
      if (!this.selectedActorId) return { ok: false, reason: '请先选中军团或己方分队/猎户' };
      const selA = this.actors.find((it) => it.id === this.selectedActorId);
      if (selA?.isPatrolGuard && selA.patrolMode !== 'campaign') {
        this.setPatrolGuardMode('campaign', { targetCorpsId: selA.attachedArmyId || 'INDEPENDENT', quiet: true });
      }
      const res = this.orderMove(this.selectedActorId, goalId);
      return { ...res, mode: 'single' };
    }

    _isHostileToObserver(observer, target) {
      if (!observer || !target || target.id === observer.id || (target.hp ?? 0) <= 0) return false;
      if (target.faction && observer.faction && target.faction === observer.faction) return false;
      if (observer.faction === 'jieyi') {
        if (target.faction === 'di_tribes' || target.faction === 'bandits') return true;
        if (target.faction === 'player' && this.sim.diplomacy.jieyi === 'hostile') {
          return target.role === 'player_army' || target.role === 'hostile';
        }
        return false;
      }
      if (observer.faction === 'quwo') {
        if (target.faction === 'di_tribes' || target.faction === 'bandits') return true;
        if (target.faction === 'player' && this.sim.diplomacy.quwo === 'hostile') {
          return target.role === 'player_army' || target.role === 'hostile';
        }
        return false;
      }
      if (observer.faction === 'player') {
        return target.role === 'hostile' || this.sim.isFactionHostile(target.faction);
      }
      return target.faction === 'di_tribes' || target.faction === 'bandits';
    }

    _updateScouts() {
      const jieyi = this.sim.settlementById.get('cap_jieyi');

      for (const a of this.actors) {
        if (a.role === 'town_scout') {
          const dMap = this.sim.bfsGraphDist([a.provId], false, a.scoutRange || 5);
          for (const e of this.actors) {
            if (!this._isHostileToObserver(a, e)) continue;
            if (dMap.has(e.provId) && a.monitoredEnemyId !== e.id) {
              a.monitoredEnemyId = e.id;
              const ep = this.sim.provById.get(e.provId);
              this.sim.pushEvent(`【官道斥候监敌】${a.name} 沿官道巡哨至近境，侦知敌对【${e.name}】出没于 ${ep?.name || ''}！`);
              const patrol = this.actors.find((p) => p.id === 'ai_jieyi_patrol');
              if (patrol && patrol.id !== e.id && !(patrol.path && patrol.path.length > 0 && patrol.priorityOrder)) {
                patrol.path = this.findPathAStar(patrol.provId, e.provId, false);
                this._updateActorFacing(patrol);
              }
              break;
            }
          }
        } else if (a.role === 'hunter_scout' && a.scoutState === 'patrolling') {
          const home = this.sim.settlementById.get(a.homeSettlementId);
          if (!home || home.is_reserved_slot) continue;
          const isPlayerHome = home.owner === 'player' || home.owner === 'player_bandit';
          const watchTargets = isPlayerHome
            ? this.actors.filter((h) => this._isHostileToObserver(a, h))
            : this.actors.filter((h) => (h.hp ?? 0) > 0 && (h.faction === 'di_tribes' || h.faction === 'bandits'));
          const sources = Array.from(new Set([a.provId, ...home.tiles]));
          const dMap = this.sim.bfsGraphDist(sources, false, a.scoutRange || 4);
          for (const e of watchTargets) {
            if (dMap.has(e.provId) && a.reportedEnemyId !== e.id) {
              a.reportedEnemyId = e.id;
              a.scoutState = 'returning_village';
              a.reportBadge = '报';
              a.path = this.findPathAStar(a.provId, home.anchor_id, false);
              this._updateActorFacing(a);
              const ep = this.sim.provById.get(e.provId);
              this.sim.pushEvent(`【猎户窥敌】${a.name} 于 ${ep?.name || ''} 发现敌对【${e.name}】，正疾奔回【${home.name}】汇报！`);
              break;
            }
          }
          // 玩家主动发兵攻村时，中立/敌对村庄猎户也会发现我军并汇报
          if (a.scoutState === 'patrolling' && !isPlayerHome) {
            const pa = this.actors.find((p) => p.faction === 'player' && p.role === 'player_army' && (p.hp ?? 0) > 0 && p.targetAttackSettlementId === home.id);
            if (pa && dMap.has(pa.provId) && jieyi) {
              a.hostileToPlayer = true;
              a.reportedEnemyId = pa.id;
              a.scoutState = 'returning_village';
              a.reportBadge = '报';
              a.path = this.findPathAStar(a.provId, home.anchor_id, false);
              this._updateActorFacing(a);
            }
          }
        }
      }
    }

    _tickAmbushDay(a) {
      if (!a.ambush || (a.ambushDaysLeft || 0) <= 0) return;
      const curP = this.sim.provById.get(a.provId);
      if (!this.sim.isAmbushEligibleTerrain(curP)) {
        a.ambush = false;
        a.ambushDaysLeft = 0;
        a.ambushMoving = false;
        this.sim.pushEvent(`【设伏失效】${a.name} 步入无掩体开阔平地（${this.sim.getTerrainName(curP?.terrain_id)}），设伏 BUFF 立即消散！`);
        return;
      }
      if (a.path && a.path.length > 0) {
        a.ambushMoving = true;
        if (a.ambushDaysLeft > 2) a.ambushDaysLeft = 2;
      }
      a.ambushDaysLeft -= 1;
      if (a.ambushDaysLeft <= 0) {
        a.ambush = false;
        a.ambushMoving = false;
        this.sim.pushEvent(`【设伏到期】${a.name} 的掩体设伏 BUFF 已消散。`);
      }
    }

    _getHostileRedZoneTiles() {
      const avoid = new Set();
      for (const h of this.actors) {
        if ((h.role !== 'hostile' && h.role !== 'nomad_raider' && h.role !== 'roaming_bandit') || (h.hp || 0) < 10) continue;
        avoid.add(h.provId);
        const hp = this.sim.provById.get(h.provId);
        if (hp) {
          for (const nb of hp.neighbors) {
            if (nb.crossing !== 'river') avoid.add(nb.id);
          }
        }
      }
      return avoid;
    }

    _pickAutoTradeTarget(ps, busyTargetIds = new Set(), tierSpec = null) {
      if (!ps) return null;
      const cfg = this.sim.tradeConfig || { routePref: 'smart', priorityTargetId: null };
      const pref = cfg.routePref || 'smart';
      const priId = cfg.priorityTargetId || null;
      const avoidTiles = this._getHostileRedZoneTiles();
      const tier = tierSpec || this.sim.getAutoTradeTierSpec();
      const rawCandidates = [];

      for (const s of this.sim.settlements) {
        if (s.is_reserved_slot || s.owner === 'player' || s.kind === 'bandit') continue;
        if (this.sim.isSettlementHostile(s)) continue;
        if (!s.discoveredByPlayer && !this.sim.isExplored(s.anchor_id)) continue;
        const isBigCity = this.sim.isOriginalMajorCapital(s) || this.sim.isOriginalMajorTown(s) || s.hierarchy === 'city' || s.hierarchy === 'town';
        if (pref === 'cities' && !isBigCity) continue;
        if (pref === 'local' && isBigCity) continue;
        rawCandidates.push({
          kind: 'settlement',
          id: s.id,
          name: s.name,
          anchorId: s.anchor_id,
          isBigCity,
          targetObj: s,
        });
      }

      if (pref !== 'cities') {
        for (const nc of this.sim.nomadCamps || []) {
          if (nc.nomadType !== 'nomad_band' && nc.tier > 1) continue;
          if (!nc.discoveredByPlayer && !this.sim.isExplored(nc.anchor_id)) continue;
          rawCandidates.push({
            kind: 'nomad',
            id: nc.id,
            name: `戎狄散户·${nc.name}`,
            anchorId: nc.anchor_id,
            isBigCity: false,
            targetObj: nc,
          });
        }
      }

      const reachable = [];
      let hadOutOfStock = false;
      for (const c of rawCandidates) {
        if (!c.anchorId || c.anchorId === ps.anchor_id) continue;
        const plan = this.sim.computeAutoTradePlan(tier.volumeMult, c.targetObj, tier, c.kind === 'nomad');
        if (!plan.ok) {
          if (plan.outOfStock) hadOutOfStock = true;
          continue;
        }
        const path = this.findPathAStar(ps.anchor_id, c.anchorId, false, {
          isCaravan: true,
          avoidTiles,
          strictAvoid: true,
          avoidGoalToo: true,
        });
        if (path.length === 0) continue;
        const profitRatio = plan.gain / Math.max(1, plan.cost);
        const routeScore = (plan.crisisBonus ? 0.35 : 0) + (plan.sellMult || 1.0) * 0.6 + profitRatio - path.length * 0.02;
        reachable.push({
          ...c,
          plan,
          path,
          steps: path.length,
          routeScore,
          isPriority: Boolean(priId && c.id === priId),
          isBusy: busyTargetIds.has(c.id),
        });
      }
      if (reachable.length === 0) return { none: true, hadOutOfStock };

      reachable.sort((a, b) => {
        if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1;
        if (a.isBusy !== b.isBusy) return a.isBusy ? 1 : -1;
        if (Math.abs(a.routeScore - b.routeScore) > 0.05) return b.routeScore - a.routeScore;
        return a.steps - b.steps;
      });
      return reachable[0];
    }

    _tickAutoTradeManager() {
      const nowDay = this.sim.totalDays || 1;
      this.autoCaravanRestUntil = (this.autoCaravanRestUntil || []).filter((d) => d > nowDay);

      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const tier = this.sim.getAutoTradeTierSpec();
      const autoCaravans = this.actors.filter((a) => a.role === 'player_caravan' && a.isAutoCaravan);

      if (this.sim.phase !== 'playing' || !ps) {
        this.autoTradeStatus = {
          state: 'stopped',
          text: '尚未立社，行商待命中',
          activeCount: 0,
          targetCount: tier.maxCaravans,
          restingCount: 0,
          standbyReason: '',
        };
        return;
      }

      if (tier.maxCaravans <= 0) {
        this.autoCaravanRestUntil = [];
        for (const c of autoCaravans) c.disbandOnReturn = true;
        this.autoTradeStatus = {
          state: autoCaravans.length > 0 ? 'winding_down' : 'stopped',
          text: autoCaravans.length > 0
            ? `已调为 0 户，在途 ${autoCaravans.length} 支商队返乡交货后解散归农`
            : '停运（0户）',
          activeCount: autoCaravans.length,
          targetCount: 0,
          restingCount: 0,
          standbyReason: '',
        };
        return;
      }

      for (const c of autoCaravans) c.disbandOnReturn = false;

      let standbyReason = '';
      while (autoCaravans.length + this.autoCaravanRestUntil.length < tier.maxCaravans) {
        const basePlan = this.sim.computeAutoTradePlan(tier.volumeMult, null, tier);
        if (!basePlan.ok) {
          standbyReason = basePlan.reason;
          break;
        }
        const busyIds = new Set(autoCaravans.map((c) => c.targetSettlementId || c.targetNomadId).filter(Boolean));
        const pick = this._pickAutoTradeTarget(ps, busyIds, tier);
        if (!pick || pick.none) {
          const pref = this.sim.tradeConfig?.routePref || 'smart';
          standbyReason = pick?.hadOutOfStock
            ? '已探明目标对应货物本季存货告罄，待下季补货或请扩展探图路线'
            : (pref === 'cities'
              ? '存货充足但未探明诸侯大城（解邑/曲沃）或无大车通途'
              : '暂无已探明且车马可达的非敌对商贸目标（请先遣猎户探查周边）');
          break;
        }
        const plan = pick.plan || basePlan;
        if (plan.costKey === 'slave') {
          const used = this.sim.consumeSlaveTradeUnits(plan.cost);
          plan.slaveBreakdown = { captiveUsed: used.captiveUsed, serfUsed: used.serfUsed };
        } else {
          this.sim.resources[plan.costKey] = Number(((this.sim.resources[plan.costKey] || 0) - plan.cost).toFixed(1));
        }
        const caravan = {
          id: `auto_caravan_${Date.now().toString(36)}_${this.sim.random().toString(36).slice(2, 6)}`,
          name: tier.guards > 0 ? `护卫商队(${pick.name})` : `轻装商队(${pick.name})`,
          faction: 'player',
          role: 'player_caravan',
          isAutoCaravan: true,
          isLightCaravan: true,
          disbandOnReturn: false,
          guards: tier.guards,
          passedCrisisVillage: Boolean(pick.targetObj?.crisisState),
          unitKey: 'unit_supply',
          spriteType: 'actor_caravan',
          provId: ps.anchor_id,
          hp: tier.guards > 0 ? tier.guards : 4,
          maxHp: tier.guards > 0 ? tier.guards : 4,
          morale: tier.guards > 0 ? 75 : 55,
          maxMorale: tier.guards > 0 ? 75 : 55,
          chariot: false,
          ambush: false,
          ambushDaysLeft: 0,
          ambushMoving: false,
          facing: 1,
          reportBadge: '商',
          caravanState: 'outbound',
          targetKind: pick.kind,
          targetSettlementId: pick.kind === 'settlement' ? pick.id : null,
          targetNomadId: pick.kind === 'nomad' ? pick.id : null,
          targetAnchorId: pick.anchorId,
          targetName: pick.name,
          homeSettlementId: ps.id,
          tradeSpec: plan,
          path: pick.path,
          stepProgress: 0,
        };
        this._updateActorFacing(caravan);
        this.actors.push(caravan);
        autoCaravans.push(caravan);
      }

      if (standbyReason && autoCaravans.length === 0) {
        this.autoTradeStatus = {
          state: 'standby',
          text: standbyReason,
          activeCount: 0,
          targetCount: tier.maxCaravans,
          restingCount: this.autoCaravanRestUntil.length,
          standbyReason,
        };
      } else if (autoCaravans.length > 0) {
        const tripsSummary = autoCaravans.map((c) => `${c.caravanState === 'returning' ? '返程' : '去程'}·${c.targetName}`).join('，');
        this.autoTradeStatus = {
          state: 'running',
          text: `运行中 (${autoCaravans.length}/${tier.maxCaravans} 队)：${tripsSummary}${standbyReason ? ` · 余位待命：${standbyReason}` : ''}`,
          activeCount: autoCaravans.length,
          targetCount: tier.maxCaravans,
          restingCount: this.autoCaravanRestUntil.length,
          standbyReason,
        };
      } else {
        const soonest = Math.min(...this.autoCaravanRestUntil) - nowDay;
        this.autoTradeStatus = {
          state: 'resting',
          text: `商队返乡休整中（约 ${Math.max(1, soonest)} 日后再发车 · 累计 ${this.autoTradeStats.completedTrips || 0} 趟）`,
          activeCount: 0,
          targetCount: tier.maxCaravans,
          restingCount: this.autoCaravanRestUntil.length,
          standbyReason: '',
        };
      }
    }

    _tryCaravanEscortRefugees(caravan, forcedRoll = null) {
      if (!caravan || (caravan.guards || 0) < 7) return 0;
      if (this.sim.refugeePolicy === 'closed') return 0;
      if (
        (this.sim.stability || 0) < 55
        || (this.sim.resources?.grain || 0) < 180
        || (this.sim.resources?.salt || 0) < 15
      ) {
        return 0;
      }
      const hasWave = Boolean(
        this.sim.floodActive
        || this.sim.flags?.disaster
        || caravan.passedCrisisVillage
        || this.actors.some((a) => a.role === 'refugee')
      );
      const stabBonusProb = (this.sim.stability || 0) >= 80 ? 0.12 : 0;
      const prob = (hasWave ? 0.45 : 0.25) + stabBonusProb;
      const roll = forcedRoll !== null ? forcedRoll : this.sim.random();
      if (roll >= prob) return 0;
      const gainHh = (hasWave && roll < 0.20) ? 2 : 1;
      const added = typeof this.sim.addPlayerHouseholdsCapped === 'function'
        ? this.sim.addPlayerHouseholdsCapped('external', gainHh)
        : gainHh;
      if (added <= 0) return 0;
      const msg = `护卫商队返乡沿途护送 +${added} 户避乱流民投奔入籍（+姻亲/外姓自由户）！`;
      this.sim.pushEvent(`【商道招民】${msg}`);
      this.sim.emitToast?.(msg);
      return added;
    }

    _applyCaravanArrivalStockTrade(caravan, targetObj, isNomad = false) {
      if (!caravan || !targetObj || !caravan.tradeSpec) return { executed: false };
      const isPlayerTarget = !isNomad && targetObj.id === this.sim.playerSettlementId;
      const isSeatCaravan = caravan.role === 'seat_caravan';
      const st = isNomad
        ? this.sim.ensureNomadStock(targetObj)
        : (isPlayerTarget ? this.sim.resources : this.sim.ensureSettlementStock(targetObj));
      if (!st) return { executed: false };
      const spec = caravan.tradeSpec;
      const availGain = spec.gainKey === 'slave'
        ? this.sim.getTargetSlaveSupply(targetObj, isNomad)
        : (isPlayerTarget
          ? this.sim.getPlayerTradableSurplus(spec.gainKey)
          : Math.max(0, Math.floor(st[spec.gainKey] || 0)));

      if (availGain <= 0) {
        spec.gain = 0;
        caravan.abortedRefund = true;
        if (!isSeatCaravan) {
          this.sim.pushEvent(`【商队扑空折返】我方商队抵【${targetObj.name}】时，对方${spec.gainLabel || ''}存货已告罄，携原货 ${spec.cost}${spec.costLabel || ''} 返程。`);
        } else if (isPlayerTarget) {
          this.sim.pushEvent(`【客商扑空折返】【${caravan.name}】来邑求购${spec.gainLabel || ''}，因我方未留可售余量或已禁售，携原货折返。`);
        }
        return { executed: false, outOfStock: true };
      }

      if (spec.gain > availGain) {
        const ratio = availGain / Math.max(1, spec.gain);
        spec.gain = availGain;
        const refundedCost = Math.max(0, Math.floor(spec.cost * (1 - ratio)));
        if (refundedCost > 0) {
          if (isSeatCaravan) {
            caravan.partialRefundCost = (caravan.partialRefundCost || 0) + refundedCost;
          } else if (spec.costKey === 'slave') {
            const capRef = Math.min(refundedCost, spec.slaveBreakdown?.captiveUsed || 0);
            const serfRef = refundedCost - capRef;
            this.sim.refundSlaveTradeUnits(capRef, serfRef);
            if (spec.slaveBreakdown) {
              spec.slaveBreakdown.captiveUsed = Math.max(0, spec.slaveBreakdown.captiveUsed - capRef);
              spec.slaveBreakdown.serfUsed = Math.max(0, spec.slaveBreakdown.serfUsed - serfRef);
            }
          } else {
            this.sim.resources[spec.costKey] = Number(((this.sim.resources[spec.costKey] || 0) + refundedCost).toFixed(1));
          }
          spec.cost -= refundedCost;
        }
      }
      if (spec.gainKey === 'slave') {
        const takeSlaves = Math.min(availGain, Math.max(0, Math.round(spec.gain || 0)));
        spec.gain = takeSlaves;
        targetObj.households = Math.max(1, Math.round(Number(targetObj.households) || 0) - takeSlaves);
        if (targetObj.branchPop) {
          let rem = takeSlaves;
          for (const k of ['serf', 'external', 'inlaw', 'core']) {
            if (rem <= 0) break;
            const cut = Math.min(rem, Math.max(0, targetObj.branchPop[k] || 0));
            targetObj.branchPop[k] -= cut;
            rem -= cut;
          }
        }
      } else {
        if (spec.gainKey === 'grain' && !isNomad && !isPlayerTarget && typeof this.sim.syncSettlementGrainBatches === 'function') {
          const tBatches = this.sim.syncSettlementGrainBatches(targetObj);
          const taken = this.sim.consumeGrainFIFO(tBatches, spec.gain);
          spec.grainBatches = taken.takenBatches;
        }
        if (!isNomad && typeof this.sim.applySettlementStockDelta === 'function') {
          this.sim.applySettlementStockDelta(targetObj, { [spec.gainKey]: -spec.gain });
        } else {
          st[spec.gainKey] = Math.max(0, Number(((st[spec.gainKey] || 0) - spec.gain).toFixed(1)));
        }
      }
      if (spec.costKey === 'slave') {
        if (!isNomad) {
          const capRoom = Math.max(0, this.sim.getSettlementPopCap(targetObj) - Math.round(Number(targetObj.households) || 0));
          const addHh = Math.min(spec.cost, capRoom);
          if (addHh > 0) {
            targetObj.households = Math.round(Number(targetObj.households) || 0) + addHh;
            if (targetObj.branchPop) targetObj.branchPop.serf = (targetObj.branchPop.serf || 0) + addHh;
          }
        }
      } else {
        if (!isNomad && typeof this.sim.applySettlementStockDelta === 'function') {
          this.sim.applySettlementStockDelta(targetObj, { [spec.costKey]: spec.cost });
        } else {
          st[spec.costKey] = Math.max(0, Number(((st[spec.costKey] || 0) + spec.cost).toFixed(1)));
        }
      }
      if (!isNomad && !isPlayerTarget && targetObj.crisisState) {
        caravan.passedCrisisVillage = true;
        if (!isSeatCaravan && (spec.costKey === 'grain' || spec.costKey === 'salt')) {
          this.sim.adjustSettlementRelScore(targetObj.id, 6);
          this.sim.pushEvent(`【雪中送炭】商队赴闹荒中的【${targetObj.name}】急售紧缺物资，该村感念义举好感额外 +6！`);
        }
        const postSt = this.sim.ensureSettlementStock(targetObj);
        if ((postSt?.grain || 0) > 25 && (postSt?.salt || 0) > 3) {
          targetObj.crisisState = null;
        }
      }
      return { executed: true, outOfStock: false, cost: spec.cost, gain: spec.gain };
    }

    _activateOfficialBanditPursuit(raider) {
      this.sim.banditBountyActive = true;
      const hunters = this.actors.filter(
        (u) => (u.id === 'ai_jieyi_patrol' || u.id === 'ai_quwo_patrol') && (u.hp ?? 0) > 0 && !this.isActorInCombat(u.id)
      );
      for (const h of hunters) {
        if (raider) {
          h.path = this.findPathAStar(h.provId, raider.provId, false);
          this._updateActorFacing(h);
        }
      }
      this.sim.pushEvent('【官府悬赏剿匪】山匪屡犯村郭商道，解邑与曲沃已发兵巡剿并张贴悬赏（击破奖 45 财 · 12 威望 · +10 城镇好感）！');
    }

    _refreshAutoTradeStatus() {
      const nowDay = this.sim.totalDays || 1;
      this.autoCaravanRestUntil = (this.autoCaravanRestUntil || []).filter((d) => d > nowDay);
      const ps = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const tier = this.sim.getAutoTradeTierSpec();
      const autoCaravans = this.actors.filter((a) => a.role === 'player_caravan' && a.isAutoCaravan && !a._settled);
      if (this.sim.phase !== 'playing' || !ps) {
        this.autoTradeStatus = {
          state: 'stopped',
          text: '尚未立社，行商待命中',
          activeCount: 0,
          targetCount: tier.maxCaravans,
          restingCount: 0,
          standbyReason: '',
        };
        return this.autoTradeStatus;
      }
      if (tier.maxCaravans <= 0) {
        this.autoCaravanRestUntil = [];
        for (const c of autoCaravans) c.disbandOnReturn = true;
        this.autoTradeStatus = {
          state: autoCaravans.length > 0 ? 'winding_down' : 'stopped',
          text: autoCaravans.length > 0
            ? `已调为 0 户，在途 ${autoCaravans.length} 支商队返乡交货或避险撤散后归农`
            : '停运（0户）',
          activeCount: autoCaravans.length,
          targetCount: 0,
          restingCount: 0,
          standbyReason: '',
        };
        return this.autoTradeStatus;
      }
      if (autoCaravans.length > 0) {
        const tripsSummary = autoCaravans.map((c) => `${c.caravanState === 'returning' ? '返程' : '去程'}·${c.targetName}`).join('，');
        this.autoTradeStatus = {
          state: 'running',
          text: `运行中 (${autoCaravans.length}/${tier.maxCaravans} 队)：${tripsSummary}`,
          activeCount: autoCaravans.length,
          targetCount: tier.maxCaravans,
          restingCount: this.autoCaravanRestUntil.length,
          standbyReason: '',
        };
      } else if (this.autoCaravanRestUntil.length > 0) {
        const soonest = Math.min(...this.autoCaravanRestUntil) - nowDay;
        this.autoTradeStatus = {
          state: 'resting',
          text: `商队返乡休整中（约 ${Math.max(1, soonest)} 日后再发车 · 累计 ${this.autoTradeStats.completedTrips || 0} 趟）`,
          activeCount: 0,
          targetCount: tier.maxCaravans,
          restingCount: this.autoCaravanRestUntil.length,
          standbyReason: '',
        };
      } else {
        this.autoTradeStatus = {
          state: 'standby',
          text: '行商待命发车中',
          activeCount: 0,
          targetCount: tier.maxCaravans,
          restingCount: 0,
          standbyReason: '',
        };
      }
      return this.autoTradeStatus;
    }

    _abortStrandedCaravan(a, hs, reasonText) {
      if (!a || a._settled) return false;
      a._settled = true;
      const spec = a.tradeSpec;
      let note = '';
      if (spec) {
        if (a.abortedRefund || a.caravanState === 'outbound') {
          if (spec.costKey === 'slave') {
            this.sim.refundSlaveTradeUnits(spec.slaveBreakdown?.captiveUsed || 0, spec.slaveBreakdown?.serfUsed ?? spec.cost);
          } else {
            this.sim.resources[spec.costKey] = Number(((this.sim.resources[spec.costKey] || 0) + spec.cost).toFixed(1));
          }
          note = `保本退还 ${spec.cost}${spec.costLabel || ''}`;
        } else if (spec.gainKey === 'slave') {
          const salvage = Math.max(1, Math.floor((spec.gain || 0) * 0.7));
          this.sim.addCaptiveSerfsWithOverflow(salvage);
          note = `弃车保货折收 +${salvage}奴隶`;
        } else {
          const salvage = Number((spec.gain * 0.7).toFixed(1));
          this.sim.resources[spec.gainKey] = Number(((this.sim.resources[spec.gainKey] || 0) + salvage).toFixed(1));
          note = `弃车保货折收 +${salvage}${spec.gainLabel || ''}`;
        }
      }
      this._removeActor(a.id);
      if (a.isAutoCaravan) {
        const tierNow = this.sim.getAutoTradeTierSpec();
        if (tierNow.maxCaravans > 0 && !a.disbandOnReturn) {
          this.autoCaravanRestUntil.push((this.sim.totalDays || 1) + 4);
        }
        this._refreshAutoTradeStatus();
      }
      this.sim.pushEvent(`【商队断路撤散】${a.name} 因${reasonText}，就地撤散解除编组${note ? `（${note}）` : ''}！`);
      return true;
    }

    getFloodExposedCaravans(level) {
      return this.actors.filter((a) => a.role === 'player_caravan' && !a._settled).flatMap((a) => {
        const riskyId = [a.provId, ...(a.path || [])].find((id) =>
          this.sim.getTileFloodStage(this.sim.provById.get(id), level) > 0);
        if (riskyId == null) return [];
        return [{ id: a.id, name: a.name, location: this.sim.provById.get(riskyId)?.name,
          canRecall: a.caravanState === 'outbound' && this.getCaravanRecallPath(a) !== null }];
      });
    }

    getCaravanRecallPath(caravan) {
      const home = this.sim.settlementById.get(this.sim.playerSettlementId);
      if (!home) return null;
      const route = this._findPackCaravanPath(caravan.provId, home.anchor_id, this._getHostileRedZoneTiles(), {
        strictAvoid: Boolean(caravan.isAutoCaravan),
      });
      return route.length || caravan.provId === home.anchor_id ? route : null;
    }

    recallFloodExposedCaravan(id) {
      const caravan = this.actors.find((a) => a.id === id && a.role === 'player_caravan'
        && a.caravanState === 'outbound' && !a._settled);
      if (!caravan) return false;
      const route = this.getCaravanRecallPath(caravan);
      if (!route) return false;
      caravan.abortedRefund = true;
      caravan.caravanState = 'returning';
      caravan.path = route;
      caravan.stepProgress = 0;
      caravan.blockedDays = 0;
      this._updateActorFacing(caravan);
      this.sim.pushEvent(`【避汛折返】${caravan.name}携货返乡。`);
      return true;
    }

    _findPackCaravanPath(startId, goalId, avoidTiles = null, opts = null) {
      if (startId === goalId) return [];
      const strictAvoid = Boolean(opts?.strictAvoid);
      const avoidGoalToo = Boolean(opts?.avoidGoalToo);
      if (avoidTiles && avoidTiles.size > 0) {
        const safePath = this.findPathAStar(startId, goalId, false, {
          isCaravan: true,
          avoidTiles,
          strictAvoid,
          avoidGoalToo,
        });
        if (safePath.length > 0 || strictAvoid) return safePath;
      }
      return this.findPathAStar(startId, goalId, false, { isCaravan: true });
    }

    _syncCaravanState(a) {
      if (!a || a.role !== 'player_caravan' || a._settled) return 'skip';
      const hs = this.sim.settlementById.get(a.homeSettlementId);
      if (!hs || hs.is_reserved_slot) {
        this._removeActor(a.id);
        return 'removed';
      }

      const nowDay = this.sim.totalDays || 1;
      const avoidTiles = this._getHostileRedZoneTiles();
      const useStrict = Boolean(a.isAutoCaravan);

      if (a.caravanState === 'outbound') {
        if (a.targetKind === 'nomad') {
          const nc = this.sim.nomadCamps.find((c) => c.id === a.targetNomadId);
          if (!nc || (nc.nomadType !== 'nomad_band' && nc.tier > 1)) {
            a.abortedRefund = true;
            a.caravanState = 'returning';
            a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
            this._updateActorFacing(a);
            this.sim.pushEvent(`【狄帐消散折返】${a.name} 原定戎狄散户已迁并或改制，携货安全折返主邑！`);
          } else if (nc.anchor_id !== a.targetAnchorId) {
            a.targetAnchorId = nc.anchor_id;
            const repath = this._findPackCaravanPath(a.provId, nc.anchor_id, avoidTiles, { strictAvoid: useStrict, avoidGoalToo: true });
            if (repath.length > 0 || a.provId === nc.anchor_id) {
              a.path = repath;
              a.blockedDays = 0;
            } else {
              a.abortedRefund = true;
              a.caravanState = 'returning';
              a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
            }
          }
        } else {
          const ts = a.targetSettlementId ? this.sim.settlementById.get(a.targetSettlementId) : null;
          if (!ts || ts.is_reserved_slot || (ts.households ?? 0) <= 0 || ts.owner === 'player' || this.sim.isSettlementHostile(ts)) {
            a.abortedRefund = true;
            a.caravanState = 'returning';
            a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
            this._updateActorFacing(a);
            this.sim.pushEvent(`【商路中断折返】${a.name} 途闻【${a.targetName || ts?.name || '目标'}】已成废墟或易主翻红，携原货安全折返！`);
          }
        }
      }

      if (a.caravanState === 'returning' && a.provId === hs.anchor_id) {
        return 'ok';
      }

      const goal = a.caravanState === 'outbound' ? a.targetAnchorId : hs.anchor_id;
      const goalCheckSkip = a.caravanState === 'returning' ? hs.anchor_id : null;
      const pathHitsRed = Boolean(
        a.path && a.path.length > 0 && a.path.some((pid) => pid !== goalCheckSkip && avoidTiles.has(pid))
      );

      if (a.caravanState === 'outbound' && goal && a.provId !== goal && (pathHitsRed || !a.path || a.path.length === 0)) {
        const detour = this._findPackCaravanPath(a.provId, goal, avoidTiles, { strictAvoid: useStrict, avoidGoalToo: useStrict });
        if (detour.length > 0 && (!useStrict || !detour.some((pid) => avoidTiles.has(pid)))) {
          a.path = detour;
          a.blockedDays = 0;
          this._updateActorFacing(a);
        } else {
          a.abortedRefund = true;
          a.caravanState = 'returning';
          a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
          this._updateActorFacing(a);
          this.sim.pushEvent(`【避敌折返】${a.name} 前路遇敌封锁，携货转向绕道归乡！`);
        }
      }

      if (a.caravanState === 'returning' && a.provId !== hs.anchor_id) {
        const returnHitsRed = Boolean(
          a.path && a.path.length > 0 && a.path.some((pid) => pid !== hs.anchor_id && avoidTiles.has(pid))
        );
        if (returnHitsRed || !a.path || a.path.length === 0) {
          const homeDetour = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
          const cleanHome = Boolean(
            homeDetour.length > 0
            && (!useStrict || !homeDetour.some((pid) => pid !== hs.anchor_id && avoidTiles.has(pid)))
          );
          if (cleanHome) {
            a.path = homeDetour;
            a.blockedDays = 0;
            this._updateActorFacing(a);
          } else {
            a.path = [];
            if (a._blockedDay !== nowDay) {
              a._blockedDay = nowDay;
              a.blockedDays = (a.blockedDays || 0) + 1;
            }
            if (a.blockedDays === 1) {
              this.sim.pushEvent(`【商队避敌暂驻】${a.name} 归途受红区阻隔，暂止安全处待机避险。`);
            }
            if (a.blockedDays >= 6) {
              this._abortStrandedCaravan(a, hs, `连续 ${a.blockedDays} 日断路无安全归途`);
              return 'removed';
            }
          }
        } else {
          a.blockedDays = 0;
        }
      }
      return 'ok';
    }

    stepDay() {
      this.newCombatStartedToday = false;
      this.syncCommanders();
      this.combatFloatTexts = (this.combatFloatTexts || [])
        .map((f) => ({ ...f, ttl: (f.ttl || 1) - 1 }))
        .filter((f) => f.ttl > 0);
      if (this.pendingThreat || this.pendingProtectorEvent || this.pendingConquest || this.pendingMajorVictory ||
          this.getProtectedAttackNotice() || this.getBanditExtortionNotice()) return;
      this.sim.pendingProtectedAttackState = this.sim.pendingProtectedAttackState.filter((item) => item.status !== "travel" || this.actors.some((a) => a.id === item.scoutId && a.hp > 0));
      this._cleanupOrphanDefenders();
      for (const s of this.sim.settlements || []) {
        if (!s.is_reserved_slot && s.owner !== 'player') {
          this.handleSettlementRebellion(s.id);
        }
      }
      this.syncPlayerReconUnits({ quiet: false });
      this.handlePendingCollapses();
      this.stepBridgeProjectsDay();
      this._stepPatrolGuardAI();
      this._respawnTownPatrolsIfDue();
      this._stepLevyGrainShortageDaily();
      this._stepHistoricalAllyArmies();
      this._stepNomadExpeditions();
      this._tryNomadExpeditions();
      this._stepOrganizedNomadWarnings();
      this._stepOutpostRelief();

      if (typeof this.sim.stepNomadRaidChecks === 'function') {
        const activeNomads = this.actors.filter((a) => a.role === 'nomad_raider' && a.nomadDeployed && !a.nomadExpeditionId && a.hp > 0);
        const busyNomadCamps = new Map();
        for (const unit of activeNomads) busyNomadCamps.set(unit.sourceCampId, (busyNomadCamps.get(unit.sourceCampId) || 0) + 1);
        this.sim.stepNomadRaidChecks(busyNomadCamps, activeNomads.length);
      }

      if (Array.isArray(this.sim.pendingNpcRefugeeSpawns) && this.sim.pendingNpcRefugeeSpawns.length > 0) {
        const list = this.sim.pendingNpcRefugeeSpawns.splice(0, this.sim.pendingNpcRefugeeSpawns.length);
        const prevMemo = this._floodSafeMemo;
        this._floodSafeMemo = prevMemo || new Map();
        try {
          for (const info of list) this.spawnNpcCrisisRefugee(info);
        } finally {
          this._floodSafeMemo = prevMemo;
        }
      }
      if (Array.isArray(this.sim.pendingBanditRaids) && this.sim.pendingBanditRaids.length > 0) {
        const list = this.sim.pendingBanditRaids.splice(0, this.sim.pendingBanditRaids.length);
        for (const info of list) this.spawnHungryBanditRaider(info);
      }
      this._stepBanditTempCampWithdrawals();
      if (Array.isArray(this.sim.pendingPioneerDispatches) && this.sim.pendingPioneerDispatches.length > 0) {
        const pList = this.sim.pendingPioneerDispatches.splice(0, this.sim.pendingPioneerDispatches.length);
        for (const pInfo of pList) this.dispatchPioneerParty(pInfo.settlementId, { households: pInfo.households });
      }
      if (Array.isArray(this.sim.pendingNomadRaids) && this.sim.pendingNomadRaids.length > 0) {
        const nList = this.sim.pendingNomadRaids.splice(0, this.sim.pendingNomadRaids.length);
        for (const info of nList) this.spawnNomadRaider(info);
      }
      if (Array.isArray(this.sim.pendingAiWarDispatches) && this.sim.pendingAiWarDispatches.length > 0) {
        const warList = this.sim.pendingAiWarDispatches.splice(0, this.sim.pendingAiWarDispatches.length);
        for (const info of warList) this.dispatchAiSuzerainExpedition(info);
      }
      this._stepSuzerainRallyGroups();
      // 巡防部队驰援到位协同参战，并在威胁解除后自动释放统一任务占用
      for (const p of this.actors) {
        if (p && (p.role === 'patrol' || (p.role === 'hostile' && p.patrolSpecId)) && p.dutyTask && !p.dutyTask.released && p.dutyTask.type === 'relief') {
          if (p.dutyTask.isCapitalEmergency) {
            const em = this.capitalEmergencies?.[p.dutyTask.originId];
            if (em && (em.status === 'active' || em.status === 'demobilizing')) {
              const destProv = p.dutyTask.destProvId ?? null;
              if (!p.dutyTask.isSortie && destProv != null && p.provId === destProv && !this.isActorInCombat(p.id)) {
                const cbAtDest = this.getCombatAtProv(destProv);
                if (cbAtDest && cbAtDest.enemy?.faction === p.faction) {
                  this._joinExistingCombat(cbAtDest, p, false, cbAtDest.historicalWarId || null);
                }
              }
              continue;
            }
          }
          const destProv = p.dutyTask.destProvId ?? null;
          if (destProv != null && p.provId === destProv && !this.isActorInCombat(p.id)) {
            const cbAtDest = this.getCombatAtProv(destProv);
            if (cbAtDest && cbAtDest.enemy?.faction === p.faction) {
              this._joinExistingCombat(cbAtDest, p, false, cbAtDest.historicalWarId || null);
              continue;
            }
          }
          const targetSiteId = p.dutyTask.targetSiteId || null;
          const stillChasing = Boolean(
            (p.interceptTargetId && this.actors.some((t) => t.id === p.interceptTargetId && (t.hp ?? 0) > 0))
            || (targetSiteId && this.actors.some((t) => t && (t.hp ?? 0) > 0 && (t.targetAttackSettlementId === targetSiteId || t.targetSettlementId === targetSiteId || t.assignedTargetId === targetSiteId)))
          );
          if (!stillChasing && !this.isActorInCombat(p.id) && (!p.path || p.path.length === 0)) {
            this.releaseActorDutyTask(p, { refillOutpost: false });
          }
        }
      }
      this.sim.tickMercDefenseDebuffs?.();
      this._stepOutOfCombatMoraleRecovery();
      this._stepScoutFrontierWatch();
      this._stepTownPatrolInterceptAI();
      this._stepBanditTownPurge();
      this._stepTownPurgeAI();
      this._stepJinStrifeCampaignAI();
      this._syncCachedTroopCounts();

      this._considerAutonomousCampaign();
      this._stepCampaign();
      if (this.autonomousCampaign) this._stepCampaign(this.autonomousCampaign);
      this._stepNpcAllyDeployments();
      this.sim.warLedger?.stepHistorical?.();
      this._tickAutoTradeManager();

      if (this.combats && this.combats.length > 0) {
        for (const army of this.actors) if (army.historicalSupport) this._stepHistoricalSupport(army);
        this._tickCombatDay();
        if (this.pendingConquest || this.pendingMajorVictory) {
          this.sim.refreshVisibility(this.actors, this.getPlayerCombatVisionProvince());
          return;
        }
      }

      if (this.sim.ambushCooldownDays > 0) {
        this.sim.ambushCooldownDays -= 1;
      }

      const jieyi = this.sim.settlementById.get('cap_jieyi');

      for (const a of [...this.actors]) {
        if (!this.actors.includes(a)) continue;
        if (this.isActorInCombat(a.id) || a.deployedInCombatId) continue;
        if (a.historicalReturnUntil) {
          const home = this.sim.settlementById.get(a.sourceSettlementId);
          if (!home || home.is_reserved_slot || home.owner !== a.faction || home.anchor_id === a.provId
            || this.sim.totalDays >= a.historicalReturnUntil) {
            this._removeActor(a.id);
            continue;
          }
          if (!a.path.length) a.path = this.findPathAStar(a.provId, home.anchor_id);
        }
        if (a.historicalSupport) this._stepHistoricalSupport(a);
        if (this.isActorInCombat(a.id)) continue;

        if (a.protectedReportId && !this._stepProtectedScout(a)) {
          if (this.getProtectedAttackNotice()) return;
          continue;
        }
        if (this._finishProtectedRetreat(a) || !this.actors.includes(a)) continue;
        if (this._checkProtectedRaid(a)) return;
        this._tickAmbushDay(a);

        // 动态追踪截留目标斥候
        if (a.role === 'player_army' && a.interceptTargetId) {
          const ts = this.actors.find((s) => s.id === a.interceptTargetId && (s.hp ?? 0) > 0);
          if (!ts) {
            a.interceptTargetId = null;
          } else if (a.path.length === 0 || a.path[a.path.length - 1] !== ts.provId) {
            a.path = this.findPathAStar(a.provId, ts.provId, a.chariot);
          }
        }
        // AI 官军 / 清剿军动态追踪掠骑
        if (!a.nomadResponse && (a.role === 'patrol' || a.role === 'town_purge') && a.pursuitTargetId) {
          const te = this.actors.find((s) => s.id === a.pursuitTargetId && (s.hp ?? 0) > 0 && !this.isActorInCombat(s.id));
          const home = this.sim.settlementById.get(a.sourceSettlementId);
          const outOfLeash = a.role === 'patrol' && home && !home.is_reserved_slot && te
            && !this._getSettlementPatrolZone(home, a.faction, this.sim.getPatrolRadiusForSettlement(home)).has(te.provId);
          if (!te || outOfLeash || (te.role === 'roaming_bandit' && home &&
              (te.banditTruces[this._banditPolity(home)] || 0) > this.sim.totalDays)) {
            a.pursuitTargetId = null;
            if (a.banditPurge) a.path = [];
            else if (a.role === 'patrol') this._assignNextPatrolPath(a);
          } else if (a.provId !== te.provId && (a.path.length === 0 || a.path[a.path.length - 1] !== te.provId)) {
            const chasePath = this.findPathAStar(a.provId, te.provId, Boolean(a.chariot));
            if (chasePath.length > 0) a.path = chasePath;
            else a.pursuitTargetId = null;
          }
        }
        // 动态追击野外敌军目标（V7.0）
        if (a.role === 'player_army' && a.targetActorId) {
          const te = this.actors.find((s) => s.id === a.targetActorId && (s.hp ?? 0) > 0);
          const psMain = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
          const outOfPatrolLeash = a.isPatrolGuard && (a.patrolMode || 'patrol') !== 'campaign' && psMain && te
            && !this._getSettlementPatrolZone(psMain, 'player', this.sim.getPatrolRadiusForSettlement(psMain)).has(te.provId);
          if (!te || outOfPatrolLeash) {
            a.targetActorId = null;
            if (a.isPatrolGuard && (a.patrolMode || 'patrol') !== 'campaign') this._assignNextPatrolPath(a);
          } else if (a.provId === te.provId && !this.isActorInCombat(a.id)) {
            const existingHere = this.getCombatAtProv(te.provId);
            if (existingHere) this._joinExistingCombat(existingHere, a, true);
            else this._startCombat(a, te, { _fromStep: true });
            continue;
          } else if (a.path.length === 0 || a.path[a.path.length - 1] !== te.provId) {
            a.path = this.findPathAStar(a.provId, te.provId, a.chariot);
          }
        }

        if (a.role === 'hunter_scout' && (a.escapeDelayDays || 0) > 0) {
          a.escapeDelayDays -= 1;
          continue;
        }

        if (a.role === 'player_caravan') {
          if (this._syncCaravanState(a) !== 'ok') continue;
        }

        if (a.role === 'refugee' && !this._prepareRefugeeDay(a)) continue;
        if (a.role === 'roaming_bandit' && !this._prepareRoamingBandit(a)) continue;
        if (a.banditPurge) {
          const home = this.sim.settlementById.get(a.sourceSettlementId);
          if (!home || home.is_reserved_slot || home.owner !== a.faction ||
              (!a.pursuitTargetId && home.anchor_id === a.provId)) {
            this._removeActor(a.id);
            continue;
          }
          if (!a.pursuitTargetId && !a.path.length) a.path = this.findPathAStar(a.provId, home.anchor_id, false);
        }

        const prevProvId = a.provId;
        const prevStepProg = a.stepProgress || 0;
        const hadPathBeforeMove = Boolean(a.path && a.path.length > 0);

        if (hadPathBeforeMove) {
          this._updateActorFacing(a);
          const curP = this.sim.provById.get(a.provId);
          const rawStep = this._getActorDailyStep(a, curP);
          a.stepProgress += rawStep;
          if (a.stepProgress >= 1.0) {
            const nextId = a.path[0];
            const nextP = this.sim.provById.get(nextId);
            if (!nextP || nextP.isFloodedNow) {
              a.path = [];
              a.stepProgress = 0;
              if (a.faction === 'player') {
                this.sim.pushEvent(`【夏汛阻道】前路【${nextP?.name || nextId}】正值洪峰漫灌无法通行，${a.name} 驻留岸边待命。`);
              }
              continue;
            }
            if (this._campaignArmyAvoidsCombat(a)) {
              const hasBattleAhead = Boolean(this.getCombatAtProv(nextId));
              const hasEnemyAhead = this.actors.some((e) => e.provId === nextId && this._isHostileMilitaryForCampaign(e));
              if (hasBattleAhead || hasEnemyAhead) {
                a.path = [];
                a.stepProgress = 0;
                continue;
              }
            }
            const fromId = a.provId;
            const edge = curP.neighbors?.find((nb) => nb.id === nextId);
            const bridged = typeof this.sim.hasBridgeBetween === 'function' && this.sim.hasBridgeBetween(fromId, nextId);
            if (!edge || (edge.crossing === 'river' && !bridged)) {
              a.path = [];
              a.stepProgress = 0;
              if (a.faction === 'player') this.sim.pushEvent('【前路中断】' + a.name + '在岸边停下，原路线已无法通行。');
              continue;
            }
            a.prevProvId = fromId;
            a.lastCrossingType = bridged ? 'bridge' : (edge?.crossing || 'land');
            a.lastCrossingDay = this.sim.totalDays || 1;
            a.stepProgress -= 1.0;
            a.provId = a.path.shift();
            if (bridged && a.faction !== 'player' && ['historical_army', 'hostile'].includes(a.role)) {
              this.captureBridge(a.id, fromId);
            }
            this._updateActorFacing(a);
            if (a.protectedReportId && !this._stepProtectedScout(a)) {
              if (this.getProtectedAttackNotice()) return;
              continue;
            }
            if (this._finishProtectedRetreat(a)) continue;
            if (this._checkProtectedRaid(a)) return;
            if (a.role === 'player_scout') {
              a.lastProvId = a.provId;
              a.stuckDays = 0;
            }
            if (a.faction === 'player') {
              this.sim.refreshVisibility(this.actors, this.getPlayerCombatVisionProvince());
            }
            if (a.role === 'player_army' || (a.role === 'hunter_scout' && a.hostileToPlayer)) {
              this._checkScoutInterception();
              if (!this.actors.includes(a)) continue;
            }
            if (a.role === 'hunter_scout' && a.hostileToPlayer && a.scoutState === 'reporting_town') {
              if (this._checkHunterScoutRoadOrRelay(a)) continue;
            }
            if (a.role === 'player_army') {
              const inRallyOrReturn = this._campaignArmyAvoidsCombat(a);
              const existingHere = this.getCombatAtProv(a.provId);
              if (!inRallyOrReturn && existingHere && !this.isActorInCombat(a.id)) {
                this._joinExistingCombat(existingHere, a, true);
                a.orderStatusText = this.getActorOrderMeta(a).statusText;
                continue;
              }
            }
            if (a.role === 'player_scout' && a.autoExplore && a.path.length === 0) {
              this.autoExploreWithScout(true);
            } else if (a.role === 'player_scout' && a.scoutMission && a.path.length === 0) {
              const m = a.scoutMission;
              a.scoutMission = null;
              a.reportBadge = null;
              if (a.provId === m.targetId) {
                const newlyFound = this.sim.settlements
                  .filter((s) => !s.is_reserved_slot && s.discoveredByPlayer && !(m.seenBefore instanceof Set && m.seenBefore.has(s.id)))
                  .map((s) => s.name);
                if (newlyFound.length > 0) {
                  this.sim.pushEvent(`【侦察抵达】${a.name}已向${m.direction}抵达目标地域，途中新探明：${newlyFound.join('、')}。`);
                } else {
                  this.sim.pushEvent(`【侦察抵达】${a.name}已向${m.direction}抵达，在本次可见范围内未发现新聚落或部队。`);
                }
              } else {
                this.sim.pushEvent(`【侦察受阻】${a.name}向${m.direction}探查途中受阻，未能抵达预定目标。`);
              }
            }
          }
          if (a.role === 'player_army') {
            a.orderStatusText = this.getActorOrderMeta(a).statusText;
          }

          // 移动结算后再行卡死判定：只要跨格或小数推进有进益就不累计卡死天数
          if (a.role === 'player_scout' && a.autoExplore && a.path && a.path.length > 0) {
            const advanced = a.provId !== prevProvId || (a.stepProgress || 0) > prevStepProg + 0.001;
            if (advanced) {
              a.stuckDays = 0;
              a.lastProvId = a.provId;
            } else {
              a.stuckDays = (a.stuckDays || 0) + 1;
            }
            if (a.stuckDays >= 2) {
              if (a.exploreTargetTile) {
                a.tempBlacklist = a.tempBlacklist || {};
                a.tempBlacklist[a.exploreTargetTile] = (this.sim.totalDays || 1) + 30;
              }
              a.stuckDays = 0;
              this.autoExploreWithScout(true);
            } else if (a.exploreTargetTile && !this._isFrontierTile(a.exploreTargetTile) && a.path.length <= 1) {
              this.autoExploreWithScout(true);
            } else if (a.exploreTargetTile && Number.isFinite(a.maxExploreRadius)) {
              const fMapNow = this.computeFriendlyAnchorDistMap();
              if ((fMapNow.get(a.exploreTargetTile) ?? 9999) > a.maxExploreRadius) {
                this.autoExploreWithScout(true);
              }
            }
          }
        }
        if (a.role === 'player_army' && a.targetOutpostId) {
          this._stepOutpostAssault(a);
          continue;
        }
        // 玩家主力行军攻城/攻村：无论本步是否仍在行军路线中，每日均校验抵达围攻与守方侦察响应
        if (a.role === 'player_army' && a.targetAttackSettlementId) {
          const targetS = this.sim.settlementById.get(a.targetAttackSettlementId);
          if (!targetS || targetS.is_reserved_slot || targetS.owner === 'player') {
            a.targetAttackSettlementId = null;
            a.surpriseAttack = false;
            a.path = [];
          } else {
            if (!Array.isArray(a._recentApproachTiles)) a._recentApproachTiles = [];
            if (a._recentApproachTiles[a._recentApproachTiles.length - 1] !== a.provId) {
              a._recentApproachTiles.push(a.provId);
              if (a._recentApproachTiles.length > 6) a._recentApproachTiles.shift();
            }
            if (a.provId === targetS.anchor_id) {
              this._beginVillageSiege(a, targetS);
              continue;
            }
            this._respondNpcVillageRaidThreat(a, targetS);
          }
          continue;
        }
        if (a.role === 'vassal_muster') continue;
        if (a.role === 'roaming_bandit') {
          this._finishRoamingBanditDay(a);
          continue;
        }
        if (a.role === 'bandit_raider') {
          const banditS = this.sim.settlementById.get(a.banditHomeId || 'v_zhongzuo');
          const ts = a.targetSettlementId ? this.sim.settlementById.get(a.targetSettlementId) : null;
          if (a.banditState === 'raiding') {
            const hitCaravan = !this._banditKeepsPeaceWithPlayer(a) &&
              this.actors.find((c) => c.role === 'player_caravan' && !c._settled && c.provId === a.provId);
            if (hitCaravan) {
              if ((hitCaravan.guards || 0) >= 7) {
                a.hp = Math.max(2, (a.hp || 16) - 5);
                a.banditState = 'returning';
                a.carryingLoot = null;
                if (banditS && !banditS.is_reserved_slot) {
                  a.path = this.findPathAStar(a.provId, banditS.anchor_id, false);
                }
                this.sim.pushEvent(`【护卫击退山匪】${hitCaravan.name} 的 ${hitCaravan.guards} 名护卫列阵迎战，击伤退走【${a.name}】，货车毫发无损！`);
                continue;
              } else {
                const cSpec = hitCaravan.tradeSpec;
                const gLoot = Math.max(20, Math.round((cSpec?.costKey === 'grain' ? cSpec.cost : 25)));
                a.carryingLoot = { grain: gLoot, wealth: 18 };
                this._removeActor(hitCaravan.id);
                if (hitCaravan.isAutoCaravan) {
                  this.autoCaravanRestUntil.push((this.sim.totalDays || 1) + 4);
                  this._refreshAutoTradeStatus();
                }
                a.banditState = 'returning';
                if (banditS) {
                  banditS.raidCount = (banditS.raidCount || 0) + 1;
                  a.path = this.findPathAStar(a.provId, banditS.anchor_id, false);
                  if (banditS.raidCount >= 2 || this.sim.provById.get(a.provId)?.is_official_road) {
                    this._activateOfficialBanditPursuit(a);
                  }
                }
                this.sim.pushEvent(`【轻商队遭劫！】1 户无护卫小商队（${hitCaravan.name}）于路遇【${a.name}】截掠失货！`);
                continue;
              }
            }
            const curProv = this.sim.provById.get(a.provId);
            if (curProv?.is_official_road && banditS && (banditS.raidCount || 0) >= 1 && !this.sim.banditBountyActive) {
              this._activateOfficialBanditPursuit(a);
            }
            if (ts && !ts.is_reserved_slot && a.provId === ts.anchor_id) {
              if (this._interceptProtectedRaid(a, ts)) {
                if (a.hp <= 0) this._removeActor(a.id);
                else {
                  a.banditState = 'returning';
                  a.carryingLoot = null;
                  a.path = banditS ? this.findPathAStar(a.provId, banditS.anchor_id, false) : [];
                }
                continue;
              }
              const st = this.sim.ensureSettlementStock(ts);
              const gLoot = Math.min(st?.grain || 0, 45);
              const wLoot = Math.min(st?.wealth || 0, 20);
              if (st) {
                st.grain = Math.max(0, st.grain - gLoot);
                st.wealth = Math.max(0, st.wealth - wLoot);
                if (st.grain <= 18) ts.crisisState = 'famine';
              }
              this.sim.recordNpcBattleLoss(ts);
              const beforeHh = Math.max(0, Math.round(ts.households || 15));
              const hhLost = Math.min(2, Math.max(1, Math.floor(beforeHh / 8)));
              ts.households = Math.max(0, beforeHh - hhLost);
              a.carryingLoot = { grain: Math.max(25, gLoot), wealth: wLoot };
              a.banditState = 'returning';
              if (banditS && !banditS.is_reserved_slot) {
                banditS.raidCount = (banditS.raidCount || 0) + 1;
                a.path = this.findPathAStar(a.provId, banditS.anchor_id, false);
                if (banditS.raidCount >= 2 || ts.owner === 'jieyi' || ts.owner === 'quwo') {
                  this._activateOfficialBanditPursuit(a);
                }
              }
              this.sim.pushEvent(`【山匪劫掠乡聚】${a.name} 攻掠【${ts.name}】外屯，劫得粮 ${gLoot}、财 ${wLoot}，村丁伤散 -${hhLost} 户！`);
              if (ts.households < 5) {
                this._checkSettlementCollapse(ts.id, '遭山匪洗掠人丁散尽');
              }
            } else if (!ts || ts.is_reserved_slot || (!a.path || a.path.length === 0)) {
              a.banditState = 'returning';
              if (banditS && !banditS.is_reserved_slot) {
                a.path = this.findPathAStar(a.provId, banditS.anchor_id, false);
              }
            }
          } else if (a.banditState === 'returning') {
            if (!banditS || banditS.is_reserved_slot || banditS.owner === 'player') {
              this._removeActor(a.id);
              continue;
            }
            if (a.provId === banditS.anchor_id) {
              const bSt = this.sim.ensureSettlementStock(banditS);
              if (bSt && a.carryingLoot) {
                bSt.grain += a.carryingLoot.grain || 0;
                bSt.wealth += a.carryingLoot.wealth || 0;
              }
              banditS.noRaidSeasons = 0;
              if (banditS.banditGarrison != null) banditS.banditGarrison += a.hp;
              this.sim.pushEvent(`【山匪携赃归寨】${a.name} 携掠获入屯【${banditS.name}】！`);
              this._removeActor(a.id);
            }
          }
          continue;
        }
        if (a.role === 'nomad_raider') {
          this._finishNomadRaiderDay(a);
          continue;
        }
        if (a.banditPurge || a.nomadResponse) continue;
        if (a.role === 'town_purge') {
          const townId = a.homeSettlementId || a.sourceSettlementId || 'cap_jieyi';
          const town = this.sim.settlementById.get(townId);
          const camp = (this.sim.nomadCamps || []).find((c) => c.id === a.targetCampId);
          if (!town || town.is_reserved_slot || town.owner === 'player' || this.sim.isFactionHostile(a.faction)) {
            this._removeActor(a.id);
            continue;
          }
          if (a.purgeState === 'advancing') {
            if (this.sim.floodActive || !camp) {
              a.purgeState = 'returning';
              a.pursuitTargetId = null;
              a.path = this.findPathAStar(a.provId, town.anchor_id, false);
              continue;
            }
            if (!a.pursuitTargetId && a.provId !== camp.anchor_id && (!a.path || a.path.length === 0)) {
              const campPath = this.findPathAStar(a.provId, camp.anchor_id, false);
              if (campPath && campPath.length > 0) a.path = campPath;
              else a.purgeState = 'returning';
            }
          } else if (a.purgeState === 'returning') {
            if (a.provId === town.anchor_id) {
              this.sim.pushEvent(`【官军凯旋】${a.name} 圆满清剿还驻【${town.name}】。`);
              this._removeActor(a.id);
            } else if (!a.path || a.path.length === 0) {
              const retPath = this.findPathAStar(a.provId, town.anchor_id, false);
              if (retPath && retPath.length > 0) a.path = retPath;
              else this._removeActor(a.id);
            }
          }
          continue;
        }
        if (!hadPathBeforeMove) {
        if (a.role === 'player_scout') {
          if (a.scoutState === 'reporting_town' && jieyi) {
            const home = this.sim.settlementById.get(this.sim.playerSettlementId);
            this.sim.pushEvent(`【猎户向城镇汇报】${a.name} 抵达友好城镇【解邑】呈报危急！解邑遣【解邑巡逻队】沿官道驰援【${home?.name || '本邑'}】！`);
            const patrol = this.actors.find((p) => p.id === 'ai_jieyi_patrol');
            if (patrol) {
              const targetProv = this.actors.find((e) => e.id === a.reportedEnemyId)?.provId || home?.anchor_id || a.provId;
              patrol.path = this.findPathAStar(patrol.provId, targetProv, false);
              this._updateActorFacing(patrol);
            }
            a.scoutState = null;
            a.reportBadge = null;
            a.reportedEnemyId = null;
            if (home && a.provId !== home.anchor_id) {
              a.path = this.findPathAStar(a.provId, home.anchor_id, false);
              this._updateActorFacing(a);
            }
          } else if (a.autoExplore) {
            this.autoExploreWithScout(true);
          }
        } else if (a.role === 'player_caravan') {
          if (a._settled) continue;
          const ts = a.targetSettlementId ? this.sim.settlementById.get(a.targetSettlementId) : null;
          const ncTarget = a.targetKind === 'nomad' ? this.sim.nomadCamps.find((c) => c.id === a.targetNomadId) : null;
          const hs = this.sim.settlementById.get(a.homeSettlementId);
          const homeReturnAnchor = a.homeAnchorId || (typeof this.sim.getCaravanHomeAnchorId === 'function' ? this.sim.getCaravanHomeAnchorId() : null) || hs?.anchor_id;
          const destAnchor = a.targetAnchorId || ts?.anchor_id || ncTarget?.anchor_id;
          const destName = a.targetName || ts?.name || ncTarget?.name || '外邑';
          const avoidTiles = a.isAutoCaravan ? this._getHostileRedZoneTiles() : null;
          const useStrict = Boolean(a.isAutoCaravan);

          if (a.caravanState === 'outbound' && hs) {
            const liveValid = a.targetKind === 'nomad'
              ? Boolean(ncTarget && (ncTarget.nomadType === 'nomad_band' || ncTarget.tier === 1))
              : Boolean(ts && !ts.is_reserved_slot && (ts.households ?? 0) > 0 && ts.owner !== 'player' && !this.sim.isSettlementHostile(ts));

            if (!liveValid) {
              a.abortedRefund = true;
              a.caravanState = 'returning';
              a.path = this._findPackCaravanPath(a.provId, homeReturnAnchor, avoidTiles, { strictAvoid: useStrict });
              if (!a.path.length && a.provId !== hs.anchor_id) {
                a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
              }
              this._updateActorFacing(a);
              this.sim.pushEvent(`【商路中断折返】${a.name} 原定目标【${destName}】已失效，携原货急返本邑！`);
            } else if (destAnchor && a.provId === destAnchor) {
              const tradeRes = this._applyCaravanArrivalStockTrade(a, a.targetKind === 'nomad' ? ncTarget : ts, a.targetKind === 'nomad');
              a.caravanState = 'returning';
              a.path = this._findPackCaravanPath(a.provId, homeReturnAnchor, avoidTiles, { strictAvoid: useStrict });
              this._updateActorFacing(a);
              if (tradeRes?.executed) {
                if (ts) this.sim.adjustSettlementRelScore(ts.id, a.isAutoCaravan ? 2 : 5);
                if (!a.isAutoCaravan && a.tradeSpec) {
                  this.sim.pushEvent(`【商队返程】我方商队于【${destName}】完成实账互市（出 ${a.tradeSpec.cost}${a.tradeSpec.costLabel || ''} → 换 ${a.tradeSpec.gain}${a.tradeSpec.gainLabel || ''}，好感 +5），正载货返归本邑！`);
                }
              }
            } else if (destAnchor && a.provId !== destAnchor) {
              const repath = this._findPackCaravanPath(a.provId, destAnchor, avoidTiles, { strictAvoid: useStrict, avoidGoalToo: useStrict });
              if (repath.length > 0) {
                a.path = repath;
              } else {
                a.abortedRefund = true;
                a.caravanState = 'returning';
                a.path = this._findPackCaravanPath(a.provId, homeReturnAnchor, avoidTiles, { strictAvoid: useStrict });
                if (!a.path.length && a.provId !== hs.anchor_id) {
                  a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
                }
              }
            }
          } else if (a.caravanState === 'returning' && hs) {
            if (a.provId === homeReturnAnchor || a.provId === hs.anchor_id) {
              a._settled = true;
              const spec = a.tradeSpec;
              if (a.abortedRefund && spec) {
                if (spec.costKey === 'slave') {
                  this.sim.refundSlaveTradeUnits(spec.slaveBreakdown?.captiveUsed || 0, spec.slaveBreakdown?.serfUsed ?? spec.cost);
                } else {
                  this.sim.resources[spec.costKey] = Number(((this.sim.resources[spec.costKey] || 0) + spec.cost).toFixed(1));
                }
                this.sim.pushEvent(`【商队退货归仓】自【${destName}】中途折返，退回 ${spec.cost}${spec.costLabel || ''}。`);
              } else if (spec) {
                let gainNote = '';
                if (spec.gainKey === 'slave') {
                  const res = this.sim.addCaptiveSerfsWithOverflow(spec.gain);
                  const parts = [];
                  if (res.mainAdded > 0) parts.push(`主邑隶农 +${res.mainAdded} 户`);
                  for (const vt of res.vassalTransfers) parts.push(`拨属邑【${vt.name}】+${vt.count} 户`);
                  if (res.captiveAdded > 0) parts.push(`待售俘奴 +${res.captiveAdded} 户`);
                  gainNote = parts.join('、') || `奴隶 +${spec.gain} 户`;
                } else {
                  this.sim.resources[spec.gainKey] = Number(((this.sim.resources[spec.gainKey] || 0) + spec.gain).toFixed(1));
                  if (spec.gainKey === 'grain') {
                    if (Array.isArray(spec.grainBatches) && spec.grainBatches.length && typeof this.sim.addGrainBatches === 'function') {
                      const pBatches = this.sim.syncPlayerGrainBatches();
                      const newest = pBatches.find((b) => b.ageSeasons === 0);
                      if (newest && newest.amount >= spec.gain) {
                        newest.amount = Number((newest.amount - spec.gain).toFixed(2));
                        if (newest.amount <= 0.01) pBatches.splice(pBatches.indexOf(newest), 1);
                        this.sim.addGrainBatches(pBatches, spec.grainBatches);
                      }
                    }
                    if (this.sim.granaryLedger) {
                      this.sim.granaryLedger.lastSeasonTradeBuyReceived = (this.sim.granaryLedger.lastSeasonTradeBuyReceived || 0) + Math.round(spec.gain || 0);
                    }
                  }
                  if (spec.gainKey === 'salt') {
                    this.sim.recordSaltTradeDelivery?.(spec.gain, destName);
                  }
                }
                this.sim.applyPrestigeDelta(a.isAutoCaravan ? 2 : 4, 'small');
                if (a.isAutoCaravan) {
                  this.autoTradeStats.completedTrips = (this.autoTradeStats.completedTrips || 0) + 1;
                  this.autoTradeStats.totalGainByKey[spec.gainKey] = (this.autoTradeStats.totalGainByKey[spec.gainKey] || 0) + spec.gain;
                  const gLbl = spec.gainLabel || (spec.gainKey === 'salt' ? '盐' : (spec.gainKey === 'grain' ? '粮' : (spec.gainKey === 'copper' ? '铜' : (spec.gainKey === 'slave' ? '奴隶' : '财'))));
                  const cLbl = spec.costLabel || '';
                  this.sim.pushEvent(`【自动行商入库】商队自【${destName}】返抵，出 ${spec.cost}${cLbl} 得 +${spec.gain}${gLbl}${gainNote ? `（${gainNote}）` : ''}（第 ${this.autoTradeStats.completedTrips} 趟）。`);
                } else {
                  const gLbl = spec.gainLabel || (spec.gainKey === 'salt' ? '盐' : (spec.gainKey === 'grain' ? '粮' : (spec.gainKey === 'copper' ? '铜' : (spec.gainKey === 'slave' ? '奴隶' : '财'))));
                  this.sim.pushEvent(`【商队满载归来】自【${destName}】返抵主邑，入账 ${spec.gain}${gLbl}${gainNote ? `（${gainNote}）` : ''}！`);
                }
                this._tryCaravanEscortRefugees(a);
                this.audio?.play('policy');
              }
              this._removeActor(a.id);
              if (a.isAutoCaravan) {
                const tierNow = this.sim.getAutoTradeTierSpec();
                if (tierNow.maxCaravans > 0 && !a.disbandOnReturn) {
                  this.autoCaravanRestUntil.push((this.sim.totalDays || 1) + 12);
                } else {
                  this.sim.pushEvent('【商队解编归农】在途自动商队交货完毕，已平安解编归农。');
                }
                this._refreshAutoTradeStatus();
              }
            } else {
              let repathHome = this._findPackCaravanPath(a.provId, homeReturnAnchor, avoidTiles, { strictAvoid: useStrict });
              if (!repathHome.length && homeReturnAnchor !== hs.anchor_id) {
                repathHome = this._findPackCaravanPath(a.provId, hs.anchor_id, avoidTiles, { strictAvoid: useStrict });
              }
              if (!repathHome.length && useStrict) {
                repathHome = this._findPackCaravanPath(a.provId, homeReturnAnchor, null, { strictAvoid: false });
              }
              if (repathHome.length > 0) {
                a.path = repathHome;
                a.blockedDays = 0;
              } else {
                a.blockedDays = (a.blockedDays || 0) + 1;
                if (a.blockedDays >= 8) {
                  this._abortStrandedCaravan(a, hs, '返程商道久阻，弃车保货归仓');
                }
              }
            }
          }
        } else if (a.role === 'seat_caravan') {
          if (a._settled) continue;
          const ts = a.targetSettlementId ? this.sim.settlementById.get(a.targetSettlementId) : null;
          const hs = a.homeSettlementId ? this.sim.settlementById.get(a.homeSettlementId) : null;
          const destAnchor = a.targetAnchorId || ts?.anchor_id;
          const destName = a.targetName || ts?.name || '外邑';
          if (!hs || hs.is_reserved_slot) {
            this._removeActor(a.id);
            continue;
          }
          if (a.caravanState === 'outbound') {
            const liveValid = Boolean(ts && !ts.is_reserved_slot && (ts.households ?? 0) > 0);
            if (!liveValid) {
              a.abortedRefund = true;
              a.caravanState = 'returning';
              a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, null, {});
              this._updateActorFacing(a);
            } else if (destAnchor && a.provId === destAnchor) {
              const tradeRes = this._applyCaravanArrivalStockTrade(a, ts, false);
              a.caravanState = 'returning';
              a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, null, {});
              this._updateActorFacing(a);
              if (tradeRes?.executed && ts.id === this.sim.playerSettlementId && a.tradeSpec) {
                this.sim.pushEvent(`【客商互市】【${hs.name}】商队抵我主邑完成交易：对方交出 ${a.tradeSpec.cost}${a.tradeSpec.costLabel || ''}，购走 ${a.tradeSpec.gain}${a.tradeSpec.gainLabel || ''}。`);
              }
            } else if (destAnchor && a.provId !== destAnchor && (!a.path || a.path.length === 0)) {
              const repath = this._findPackCaravanPath(a.provId, destAnchor, null, {});
              if (repath.length > 0) a.path = repath;
              else {
                a.abortedRefund = true;
                a.caravanState = 'returning';
                a.path = this._findPackCaravanPath(a.provId, hs.anchor_id, null, {});
              }
            }
          } else if (a.caravanState === 'returning') {
            if (a.provId === hs.anchor_id) {
              a._settled = true;
              const spec = a.tradeSpec;
              if (spec) {
                if (a.abortedRefund) {
                  this.sim.applySettlementStockDelta(hs, { [spec.costKey]: spec.cost });
                } else {
                  const deltas = { [spec.gainKey]: spec.gain };
                  if ((a.partialRefundCost || 0) > 0) {
                    deltas[spec.costKey] = (deltas[spec.costKey] || 0) + a.partialRefundCost;
                  }
                  this.sim.applySettlementStockDelta(hs, deltas);
                }
              }
              this._removeActor(a.id);
            } else if (!a.path || a.path.length === 0) {
              const repathHome = this._findPackCaravanPath(a.provId, hs.anchor_id, null, {});
              if (repathHome.length > 0) a.path = repathHome;
            }
          }
        } else if (a.role === 'outpost_relief') {
          this._stepOutpostReliefUnit(a);
        } else if (a.role === 'mercenary_raider') {
          this._stepMercenaryRaider(a);
        } else if (a.role === 'refugee') {
          if (a.targetSlotId === a.provId) this._finishRefugeeArrival(a);
        } else if (a.role === 'hunter_scout') {
          if (a.protectedReportId) continue;
          const home = this.sim.settlementById.get(a.homeSettlementId);
          const isPlayerHome = home && (home.owner === 'player' || home.owner === 'player_bandit');
          const canAppealToJieyi = Boolean(jieyi && (!isPlayerHome || this.sim.diplomacy.jieyi !== 'hostile'));
          if (a.scoutState === 'returning_village' && home) {
            home.alertedByScout = true;
            if (canAppealToJieyi) {
              this.sim.pushEvent(`【猎户回村汇报】${a.name} 赶回【${home.name}】通传敌情，旋即快马/徒步奔赴友好城镇【解邑】求援！`);
              a.scoutState = 'reporting_town';
              a.reportBadge = '报';
              a.path = this.findPathAStar(a.provId, jieyi.anchor_id, false);
            } else {
              this.sim.pushEvent(`【猎户回村告警】${a.name} 赶回【${home.name}】禀报敌军动向（解邑已交恶，仅守本村）！`);
              a.scoutState = 'patrolling';
              a.reportBadge = null;
              this._assignNextPatrolPath(a);
            }
            this._updateActorFacing(a);
          } else if (a.scoutState === 'reporting_town' && home) {
            if (!this._completeHunterScoutTownReport(a, '')) {
              continue;
            }
          } else {
            this._assignNextPatrolPath(a);
          }
        } else if (a.role === 'hostile' && a.targetSettlementId) {
          const ps = this.sim.settlementById.get(a.targetSettlementId);
          if (this.sim.isPlayerNominal(ps)) continue;
          if (ps && !ps.is_reserved_slot && ps.owner === 'player' && a.provId === ps.anchor_id) {
            const isFortifiedPlayerSeat = (ps.tier || 1) >= 4;
            const roster = isFortifiedPlayerSeat ? this.getPlayerSeatDefenseRoster(ps) : null;
            if (isFortifiedPlayerSeat && !this.getCombatAtProv(ps.anchor_id) && roster && roster.watchHp > 0) {
              // 玩家 T4+ 主邑遇袭：无论城格上是否有驻军/巡卫，基础 50 城卒 + 符合条件的巡卫 + 同格常规驻军共用同一份去重名单参战
              const pSpec = this._getSiegeGarrisonSpec(ps);
              const watchDefender = this._spawnPlayerTownWatchDefender(ps, pSpec, roster.watchHp);
              const startedWatchCb = this._startCombat(watchDefender, a, { _fromStep: true, _playerSeatDefenseJoined: true });
              if (startedWatchCb) {
                const cbW = this.getCombatAtProv(ps.anchor_id);
                if (cbW) {
                  for (const unit of [...roster.patrolActors, ...roster.garrisonActors]) {
                    if (!this.isActorInCombat(unit.id) && !unit.deployedInCombatId) {
                      this._joinExistingCombat(cbW, unit, true);
                    }
                  }
                }
              }
              continue;
            }
            const playerArmy = this.actors.find((p) => p.faction === 'player' && p.role === 'player_army' && (p.hp ?? 0) > 0 && p.provId === a.provId && !this.isActorInCombat(p.id) && !p.deployedInCombatId);
            if (!playerArmy) {
              const loot = this.sim.fortifySeasonsLeft > 0 ? 25 : 55;
              const isPlayerMainSeat = ps.id === this.sim.playerSettlementId;
              if (isPlayerMainSeat) {
                this.sim.resources.grain = Math.max(0, this.sim.resources.grain - loot);
                this.sim.stability = Math.max(0, this.sim.stability - (this.sim.fortifySeasonsLeft > 0 ? 3 : 8));
                this.sim.pushEvent(`【主邑遭掠】${a.name} 袭扰 ${ps.name}${this.sim.fortifySeasonsLeft > 0 ? '（凭栅拒敌减损）' : ''}，主仓失粮 ${loot}！`);
                if (a.isZhouRoyalPunitive) {
                  this.sim.recordZhouRoyalOutcome('capital_breached', { reason: `${a.name}攻破玩家主邑` });
                }
              } else {
                // 击中附庸/分邑时只动用当地库存与忠心，不扣主邑公仓
                const vst = this.sim.ensureSettlementStock(ps);
                const localLoot = Math.min(vst.grain || 0, loot);
                vst.grain = Math.max(0, (vst.grain || 0) - localLoot);
                if (ps.isVassal || ps.isKinBranch) {
                  ps.vassalLoyalty = Math.max(0, (ps.vassalLoyalty ?? 70) - 8);
                }
                this.sim.pushEvent(`【属邑遭掠】${a.name} 袭扰属邑 ${ps.name}，当地仓失粮 ${localLoot}、忠心 -8！`);
                // 王命讨伐掠完沿途附庸绝不结案，继续指向玩家主邑
                if (a.isZhouRoyalPunitive && a.zhouFinalTargetId && a.zhouFinalTargetId !== ps.id) {
                  const mainS = this.sim.settlementById.get(a.zhouFinalTargetId);
                  if (mainS && !mainS.is_reserved_slot) {
                    a.targetSettlementId = mainS.id;
                    a.path = this.findPathAStar(a.provId, mainS.anchor_id, Boolean(a.chariot));
                    a.stepProgress = 0;
                    this._updateActorFacing(a);
                    continue;
                  }
                }
              }
              if (a.id === 'ai_jieyi_patrol' || a.id === 'ai_jieyi_chariot' || a.id === 'ai_quwo_patrol') {
                a.targetSettlementId = null;
                this.releaseActorDutyTask(a, { refillOutpost: false });
                this._assignNextPatrolPath(a);
              } else {
                this._removeActor(a.id);
              }
              this.audio?.play('alarm');
              continue;
            }
          } else if (ps && !ps.is_reserved_slot && ps.owner === 'player' && a.provId !== ps.anchor_id) {
            a.path = this.findPathAStar(a.provId, ps.anchor_id, Boolean(a.chariot));
            this._updateActorFacing(a);
          } else {
            a.targetSettlementId = null;
            if (a.patrolTargets && a.patrolTargets.length >= 2) {
              this._assignNextPatrolPath(a);
            }
          }
        } else if (a.patrolTargets && a.patrolTargets.length >= 2) {
          if (a.retreatingToAnchor) continue;
          if (a.isPatrolGuard && (a.patrolMode || 'patrol') === 'campaign') continue;
          if (a.role === 'patrol' && a.pursuitTargetId) continue;
          // 战时已调动备防或存在活跃来袭威胁时，守城/守村巡军须坚守目标防位，不得擅离回平时巡路
          if (a.faction !== 'player' && a.sourceSettlementId && (a.role === 'hostile' || this.isActorDutyOccupied(a) || this.sim.isFactionHostile(a.faction))) {
            const homeTown = this.sim.settlementById.get(a.sourceSettlementId);
            const activeThreatAtk = this.actors.find((e) => {
              if (!e || (e.hp ?? 0) <= 0 || e.faction === a.faction) return false;
              const tSid = e.targetAttackSettlementId || e.targetSettlementId;
              if (!tSid) return false;
              const ts = this.sim.settlementById.get(tSid);
              return ts && (ts.id === a.sourceSettlementId || this._getProtectingNpcTown(ts)?.id === a.sourceSettlementId);
            });
            const activeSiege = (this.combats || []).find((c) => c?.targetSettlement && (c.targetSettlement.id === a.sourceSettlementId || this._getProtectingNpcTown(c.targetSettlement)?.id === a.sourceSettlementId));
            const defendTarget = activeSiege?.targetSettlement
              || (activeThreatAtk ? this.sim.settlementById.get(activeThreatAtk.targetAttackSettlementId || activeThreatAtk.targetSettlementId) : null);
            if (defendTarget && !defendTarget.is_reserved_slot && defendTarget.owner !== 'player') {
              if (a.provId !== defendTarget.anchor_id) {
                const defPath = this.findPathAStar(a.provId, defendTarget.anchor_id, Boolean(a.chariot), { maxExpand: 900 });
                if (defPath && defPath.length > 0) {
                  a.path = defPath;
                  a.stepProgress = 0;
                  this._updateActorFacing(a);
                }
              }
              continue;
            }
            if (this.isActorDutyOccupied(a) && a.dutyTask?.type === 'relief') {
              this.releaseActorDutyTask(a, { refillOutpost: false });
            }
            if (a.role === 'hostile' && a.patrolSpecId && homeTown && !this.sim.isFactionHostile(a.faction)) {
              a.role = 'patrol';
            }
          }
          this._assignNextPatrolPath(a);
        }
        }
      }

      if (this.sim.playerSettlementId) {
        const curGuard = this.getPatrolGuard();
        this._syncPatrolGuardStateMirror(curGuard || null);
      }

      this._stepCampaign();
      if (this.autonomousCampaign) this._stepCampaign(this.autonomousCampaign);
      this._stepNpcAllyDeployments();

      this._settleStrandedRefugees();

      // 场外多支部队与并发接战 / 添油增援汇流判定（集结中或返乡中的联军主动避战，不在此触发散战）
      const playerArmies = this.actors.filter((a) => (
        a.faction === 'player'
        && a.role === 'player_army'
        && (a.hp ?? 0) > 0
        && !a.deployedInCombatId
        && !this._campaignArmyAvoidsCombat(a)
      ));
      for (const p of playerArmies) {
        if (!this.actors.includes(p)) continue;
        const activeCb = this.getCombatAtProv(p.provId);
        if (activeCb) {
          if (!this.isActorInCombat(p.id)) {
            this._joinExistingCombat(activeCb, p, true);
          }
          continue;
        }
        const enemy = this.actors.find((a) => (
          !a.deployedInCombatId
          && !this.isActorInCombat(a.id)
          && this._isFieldHostileActor(a)
          && !((a.role === 'roaming_bandit' || a.role === 'bandit_raider') && this._banditKeepsPeaceWithPlayer(a))
          && a.provId === p.provId
        ));
        if (enemy) {
          this._startCombat(p, enemy, { _fromStep: true });
        }
      }

      // 敌方场外部队步入正在交战的战格 -> 全部作为敌军生力军汇入该战局
      for (const cb of this.combats || []) {
        if (cb._startedThisStep) {
          cb._startedThisStep = false;
          continue;
        }
        const extraEnemies = this.actors.filter((e) => (
          !e.deployedInCombatId
          && !this.isActorInCombat(e.id)
          && this._isFieldHostileActor(e)
          && !((e.role === 'roaming_bandit' || e.role === 'bandit_raider') && this._banditKeepsPeaceWithPlayer(e))
          && e.provId === cb.prov?.id
        ));
        for (const extraEnemy of extraEnemies) {
          this._joinExistingCombat(cb, extraEnemy, false);
        }
      }

      // 斥候遇敌阵亡判定（4人斥候遇强敌则覆灭且永久减损 1 户丁口）
      const playerScouts = this.actors.filter((s) => s.faction === 'player' && s.role === 'player_scout' && (s.hp ?? 0) > 0);
      for (const sc of playerScouts) {
        if (!this.actors.includes(sc)) continue;
        const killer = this.actors.find((h) => (
          (h.hp ?? 0) >= 6
          && !h.deployedInCombatId
          && this._isFieldHostileActor(h)
          && !((h.role === 'roaming_bandit' || h.role === 'bandit_raider') && this._banditKeepsPeaceWithPlayer(h))
          && h.provId === sc.provId
        ));
        if (killer) {
          sc.autoExplore = false;
          sc.hp = 0;
          sc.path = [];
          this._removeActor(sc.id);
          this.sim.labor.recon = Math.max(0, (this.sim.labor.recon || 0) - 1);
          if (typeof this.sim.deductPlayerHouseholds === 'function') {
            this.sim.deductPlayerHouseholds(1, `斥候【${sc.name}】遭【${killer.name}】围杀阵亡`);
          }
          this.sim.pushEvent(`【斥候殉职】${sc.name} 于荒野遭【${killer.name}】截杀覆灭，永久折损 1 户丁口！`);
          this.audio?.play('alarm');
        }
      }

      this.sim.tickSettlementLevyModifiers?.({ seasonal: false });
      this._stepVassalMusters();
      this._stepCapitalEmergencies();
      this._stepNpcResponses();
      this._stepAiVsAiCombats();
      this._stepBorderLoiterAlertDay();
      this.sim.refreshVisibility(this.actors, this.getPlayerCombatVisionProvince());
      this._updateScouts();
      this.checkVillageThreat();
    }

    _completeHunterScoutTownReport(a, relayNote = '') {
      if (!a || a.role !== 'hunter_scout' || a.scoutState !== 'reporting_town') return false;
      const home = this.sim.settlementById.get(a.homeSettlementId);
      const jieyi = this.sim.settlementById.get('cap_jieyi');
      if (!home) return false;
      const isPlayerHome = home.owner === 'player' || home.owner === 'player_bandit';
      const canAppealToJieyi = Boolean(jieyi && (!isPlayerHome || this.sim.diplomacy.jieyi !== 'hostile'));
      if (!canAppealToJieyi) {
        a.scoutState = 'patrolling';
        a.reportBadge = null;
        a.path = this.findPathAStar(a.provId, home.anchor_id, false);
        this._updateActorFacing(a);
        return false;
      }
      if (isPlayerHome || !a.hostileToPlayer) {
        if (isPlayerHome) {
          this.sim.pushEvent(`【猎户向城镇汇报】${a.name} ${relayNote || '抵达友好城镇【解邑】'}呈报危急！解邑遣【解邑巡逻队】沿官道驰援【${home.name}】！`);
        } else {
          this.sim.pushEvent(`【边村防匪急报】${a.name} ${relayNote || '抵【解邑】'}通报戎狄/山匪出没，解邑巡逻队遂循官道驱逐贼寇。`);
        }
        const patrol = this.actors.find((p) => p.id === 'ai_jieyi_patrol');
        if (patrol) {
          const targetProv = this.actors.find((e) => e.id === a.reportedEnemyId)?.provId || home.anchor_id;
          patrol.path = this.findPathAStar(patrol.provId, targetProv, false);
          this._updateActorFacing(patrol);
        }
        a.scoutState = 'patrolling';
        a.reportBadge = null;
        a.reportedEnemyId = null;
        a.path = this.findPathAStar(a.provId, home.anchor_id, false);
        this._updateActorFacing(a);
        return true;
      }

      home.scoutReportedToTown = true;
      const esc = this.sim.evaluateVillageAttackEscalation(home);
      const reachTxt = relayNote || '奔抵【解邑】';
      if (esc.mode === 'direct_hostile') {
        this.sim.declareHostilityOnVillage(home);
        const pUnit = this.actors.find((p) => p.id === 'ai_jieyi_patrol');
        if (pUnit) {
          pUnit.role = 'hostile';
          pUnit.threatAlerted = true;
          const targetProv = this.actors.find((e) => e.id === a.reportedEnemyId)?.provId || home.anchor_id;
          pUnit.path = this.findPathAStar(pUnit.provId, targetProv, false);
          this._updateActorFacing(pUnit);
        }
        const chUnit = this.actors.find((p) => p.id === 'ai_jieyi_chariot');
        if (chUnit) {
          chUnit.role = 'hostile';
          chUnit.threatAlerted = true;
        }
        const rNote = esc.reason === 'large_village'
          ? '解邑见我宗已成大村，'
          : esc.reason === 'repeat_offender'
            ? '此前已有严词警告，'
            : '';
        this.sim.pushEvent(`【密使达邑 · 直接交恶】${a.name} ${reachTxt}告急！${rNote}解邑立刻全面翻红宣战出兵问罪！`);
        this.audio?.play('alarm');
      } else if (home.owner === 'player') {
        this.sim.diplomacy.jieyi = 'investigating';
        this.sim.speed = 0;
        this.pendingProtectorEvent = {
          settlement: home,
          bribeWealth: 50,
        };
        this.sim.pushEvent(`【消息走漏 · 庇护探查】${a.name} ${reachTxt}告发兼并！解邑使者临境探查，时间已暂停！`);
        this.audio?.play('alarm');
      } else {
        this.sim.diplomacy.jieyi = 'investigating';
        this.sim.pushEvent(`【村猎入邑禀报】${a.name} ${reachTxt}禀明摩擦，解邑遂遣使关注【${home.name}】战局！`);
      }
      if (home.owner === 'player') {
        this._removeActor(a.id);
      } else {
        a.scoutState = 'patrolling';
        a.reportBadge = null;
        a.path = this.findPathAStar(a.provId, home.anchor_id, false);
        this._updateActorFacing(a);
      }
      return true;
    }

    _checkHunterScoutRoadOrRelay(a) {
      if (!a || !a.hostileToPlayer || a.role !== 'hunter_scout' || a.scoutState !== 'reporting_town') return false;
      const curP = this.sim.provById.get(a.provId);
      if (curP && (curP.is_official_road || curP.isRoad)) {
        return this._completeHunterScoutTownReport(a, '踏上官道驿路接力报信，急讯瞬间传抵主城');
      }
      const visMap = this.sim.bfsGraphDist([a.provId], false, 4);
      const relayUnit = this.actors.find((u) => (
        (u.hp ?? 0) > 0
        && (u.faction === 'jieyi' || u.faction === 'quwo')
        && (u.role === 'town_scout' || u.role === 'patrol')
        && !this.sim.isFactionHostile(u.faction)
        && visMap.has(u.provId)
      ));
      if (relayUnit) {
        return this._completeHunterScoutTownReport(a, `进入【${relayUnit.name}】4格视野接力传讯`);
      }
      return false;
    }


    _stepBorderLoiterAlertDay() {
      const day = this.sim.totalDays || 1;
      const owned = new Set();
      for (const s of this.sim.settlements) {
        if (!s.is_reserved_slot && s.owner === 'player') for (const id of s.tiles) owned.add(id);
      }
      const armed = this.actors.filter((a) => a.faction === 'player' && a.role === 'player_army' &&
        a.hp > 0 && !a.deployedInCombatId && !this._campaignArmyAvoidsCombat(a) &&
        !(a.isPatrolGuard && a.patrolMode !== 'campaign') && !owned.has(a.provId));
      const menInField = this._assembledMen(armed);
      let toast = null;
      let nearestAlert = Infinity;
      for (const s of this.sim.settlements) {
        if (s.is_reserved_slot || s.owner === 'player' || s.owner === 'player_bandit') continue;
        if (menInField <= 20 || this.sim.isWarJustificationExempt(s) ||
            this.sim.getAllianceTruceDays(s) > 0 || s.militaryAccess) {
          s.borderLoiterDays = 0;
          continue;
        }
        const nearby = this.sim.bfsGraphDist([s.anchor_id], false, 5);
        const threatening = armed.filter((a) => {
          if (!nearby.has(a.provId)) return false;
          const orderedTarget = a.targetAttackSettlementId ||
            this._campaignFor(a.campaignId)?.targetId ||
            (a.alliedDeployment?.mode === 'attack' ? a.alliedDeployment.targetId : null);
          if (orderedTarget) return orderedTarget === s.id;
          const destination = a.path?.at(-1);
          return destination == null || nearby.has(destination);
        });
        if (this._assembledMen(threatening) <= 20) {
          s.borderLoiterDays = 0;
          continue;
        }
        s.borderLoiterDays = Math.min(3, (s.borderLoiterDays || 0) + 1);
        if (s.borderLoiterDays < 2 || (s.alertedUntilDay || 0) > day) continue;
        s.alertedUntilDay = day + 15;
        if (s.borderLoiterDays === 2) {
          const msg = '【' + s.name + '】巡山猎户察觉村心近郊有大军停驻，全村闭栅戒备。';
          this.sim.pushEvent(msg);
          const alertDistance = Math.min(...threatening.map((a) => s.tiles.includes(a.provId) ? -1 : nearby.get(a.provId)));
          if (alertDistance < nearestAlert) {
            nearestAlert = alertDistance;
            toast = msg;
          }
        }
      }
      if (toast && day - (this.lastBorderAlertToastDay ?? -100) >= 5) {
        this.lastBorderAlertToastDay = day;
        this.sim.emitToast?.(toast);
        this.audio?.play('alarm');
      }
    }

    getCombatTerrainWidth(prov) {
      if (!prov) return 50;
      if (prov.terrain_id === 5 || prov.sub_terrain === 'narrow_pass') return 20;
      if (prov.terrain_id === 4 || prov.terrain_id === 6 || prov.combat_terrain_key === 'terr_marsh') return 28;
      if (prov.terrain_id === 2 || prov.terrain_id === 3 || prov.combat_terrain_key === 'terr_hills_forest') return 35;
      return 50;
    }

    _startCombat(player, enemy, opts = {}) {
      if (!player || !enemy || (player.hp ?? 0) <= 0 || (enemy.hp ?? 0) <= 0) return false;
      const existing = this.getCombatAtProv(player.provId);
      if (existing) {
        let joined = false;
        if (!this.isActorInCombat(player.id)) joined = this._joinExistingCombat(existing, player, true) || joined;
        if (!this.isActorInCombat(enemy.id)) joined = this._joinExistingCombat(existing, enemy, false) || joined;
        return joined;
      }

      const prov = this.sim.provById.get(player.provId);
      const tRow = this.sim.keyIndex[prov.combat_terrain_key] || this.sim.keyIndex.terr_plains;
      const isMountainOrForest = this.sim.isAmbushEligibleTerrain(prov);
      const ambushTriggered = Boolean(player.ambush && (player.ambushDaysLeft || 0) > 0 && isMountainOrForest);
      const surpriseTriggered = Boolean(opts.surpriseAttack);
      if (ambushTriggered || surpriseTriggered) {
        enemy.morale = Math.max(10, enemy.morale - (ambushTriggered ? 25 : 12));
        if (ambushTriggered) {
          player.ambush = false;
          player.ambushDaysLeft = 0;
          player.ambushMoving = false;
        }
      }

      const combatId = `cb_${++this._combatSeq}`;
      const combatWidth = this.getCombatTerrainWidth(prov);
      player.path = [];
      player.targetAttackSettlementId = null;
      player.targetActorId = null;
      enemy.path = [];
      let preSiegeHouseholds = null;
      if (opts.isVillageAttack && opts.targetSettlement && !opts.historicalWarId) {
        const ts = opts.targetSettlement;
        preSiegeHouseholds = Number.isFinite(ts.preSiegeHouseholds)
          ? ts.preSiegeHouseholds
          : Math.max(0, Math.round(Number(ts.households) || 0));
        ts.preSiegeHouseholds = preSiegeHouseholds;
      }

      const nowDay = this.sim.totalDays || 1;
      const crossType = opts.crossingType || ((nowDay - (player.lastCrossingDay || 0) <= 1) ? player.lastCrossingType : 'land');
      const isWaterAttack = crossType === 'ford' || crossType === 'river';
      let crossingMod = 1.0;
      let resolvedCrossType = crossType === 'bridge' ? 'bridge' : 'land';
      let crossingNote = '';
      if (isWaterAttack) {
        if (opts.historicalWarId || this.sim.hasTech('tech_agri_boat')) {
          crossingMod = 0.80;
          resolvedCrossType = 'ford_boat';
          crossingNote = '舟楫强渡（《舟楫渡河术》）：我军攻防战力保持 ×0.80';
        } else {
          crossingMod = 0.15;
          resolvedCrossType = 'ford_unbridged';
          crossingNote = '⚠ 无桥半渡受击：我军战力暴跌至 15%（极易溃灭 · 请先修浮桥或研习舟楫渡河术）！';
        }
      }

      const cb = {
        id: combatId,
        day: 1,
        startedTotalDay: this.sim.totalDays || 1,
        prov,
        tRow,
        combatWidth,
        player,
        enemy,
        playerUnits: [{
          id: player.id,
          name: player.name,
          contributeHp: player.hp,
          origMaxHp: player.maxHp || player.hp,
          originSettlementId: player.originSettlementId || player.sourceSettlementId || 'player_main',
          leaderId: player.leaderId ?? this.corpsLeaders[this._getDefaultCorpsIdForActor(player)] ?? null,
          isPatrolGuard: Boolean(player.isPatrolGuard),
          isPrimary: true,
        }],
        enemyUnits: [{ id: enemy.id, name: enemy.name, contributeHp: enemy.hp, origMaxHp: enemy.maxHp || enemy.hp, sourceSettlementId: enemy.sourceSettlementId || enemy.banditHomeId || null, isPrimary: true }],
        reinforcedUnitIds: [player.id, enemy.id],
        stance: 'steady',
        assaultState: {
          player: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
          enemy: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
        },
        playerReserveMoraleRem: 0,
        enemyReserveMoraleRem: 0,
        ambushTriggered,
        surpriseTriggered,
        isVillageAttack: Boolean(opts.isVillageAttack),
        mercSoloAssault: Boolean(opts.mercSoloAssault),
        isVanguardSkirmish: Boolean(opts.isVanguardSkirmish),
        historicalWarId: opts.historicalWarId || null,
        campaignId: opts.campaignId || null,
        targetSettlement: opts.targetSettlement || null,
        preSiegeHouseholds,
        crossingMod,
        crossingType: resolvedCrossType,
        crossingNote,
        totalPlayerKIA: 0,
        totalEnemyKIA: 0,
        activeCmd: null,
        cooldowns: {},
        _startedThisStep: Boolean(opts._fromStep),
        logs: [
          `双方于【${prov.name}】（${tRow['地形区块']} · 战线宽度 ${combatWidth} 人）接战！`,
          ...(crossingNote ? [crossingNote] : []),
          surpriseTriggered
            ? '我军近距突袭触发【奇袭先手】：守军仓促应战，首日攻击 +35%，敌士气 -20！'
            : (ambushTriggered ? '我军依托地形掩体触发【伏击先手】：首日攻击 +35%，敌士气骤降 -25！' : '大地图实时交锋开始（常速照常推进 · 满 3 日方可断尾撤退）。'),
        ],
      };
      this._bindCombatDamageRemainders(cb);
      this.combats.push(cb);
      this.sim.warLedger?.battle(cb);
      player.deployedInCombatId = combatId;
      enemy.deployedInCombatId = combatId;
      if (!this.focusedCombatId) this.focusedCombatId = cb.id;
      if (!cb.historicalWarId && !player.campaignId && !this._isAllianceUnitLocked(player)) this.newCombatStartedToday = true;
      if (!cb.historicalWarId || this.sim.isVisible(prov.id)) {
        this.sim.pushEvent(`【阵前接锋】${player.name} 与 ${enemy.name} 于【${prov.name}】交战（正面宽度 ${combatWidth} 人）！`);
        this.audio?.play('combat');
      }
      // 玩家 T4+ 主邑城格上发生守城战时，若由驻军/巡卫先接敌，自动拉入基础 50 城卒与其余符合条件的协防部队（每队只算一次）
      if (!opts.isVillageAttack && !opts._playerSeatDefenseJoined && !cb.historicalWarId
        && player.faction === 'player' && enemy.faction !== 'player' && prov?.settlement_id) {
        const defSeat = this.sim.settlementById.get(prov.settlement_id);
        if (defSeat && defSeat.owner === 'player' && (defSeat.tier || 1) >= 4 && defSeat.anchor_id === prov.id) {
          const hasWatch = (cb.playerUnits || []).some((u) => {
            const act = this.actors.find((x) => x.id === u.id);
            return act && act.isCityWatch;
          });
          const roster = this.getPlayerSeatDefenseRoster(defSeat);
          if (!hasWatch && roster.watchHp > 0) {
            const pSpec = this._getSiegeGarrisonSpec(defSeat);
            const watchDef = this._spawnPlayerTownWatchDefender(defSeat, pSpec, roster.watchHp);
            this._joinExistingCombat(cb, watchDef, true);
          }
          for (const extra of [...roster.patrolActors, ...roster.garrisonActors]) {
            if (!this.isActorInCombat(extra.id) && !extra.deployedInCombatId) {
              this._joinExistingCombat(cb, extra, true);
            }
          }
        }
      }
      return true;
    }

    _joinExistingCombat(cb, unit, isPlayerSide = true, historicalWarId = null, opts = {}) {
      if (!cb || !unit || (unit.hp ?? 0) <= 0) return false;
      if (cb.historicalWarId && cb.historicalWarId !== historicalWarId) return false;
      cb.playerUnits = cb.playerUnits || [{ id: cb.player.id, name: cb.player.name, contributeHp: cb.player.hp, origMaxHp: cb.player.maxHp || cb.player.hp, isPrimary: true }];
      cb.enemyUnits = cb.enemyUnits || [{ id: cb.enemy.id, name: cb.enemy.name, contributeHp: cb.enemy.hp, origMaxHp: cb.enemy.maxHp || cb.enemy.hp, isPrimary: true }];
      cb.reinforcedUnitIds = cb.reinforcedUnitIds || [cb.player.id, cb.enemy.id];

      if (isPlayerSide && cb.isVillageAttack && (cb.campaignId || unit.campaignId)
        && cb.campaignId !== unit.campaignId) return false;
      const sideUnits = isPlayerSide ? cb.playerUnits : cb.enemyUnits;
      const sideAnchor = isPlayerSide ? cb.player : cb.enemy;
      if (!sideAnchor || unit.id === sideAnchor.id || sideUnits.some((u) => u.id === unit.id)) return false;

      this._formationStats(cb, isPlayerSide ? 'player' : 'enemy');
      const prevHp = Math.max(1, sideAnchor.hp || 1);
      const prevMor = sideAnchor.morale ?? 55;
      const addHp = Math.max(1, unit.hp || 1);
      const addMor = unit.morale ?? 55;

      sideUnits.push({
        id: unit.id,
        name: unit.name,
        contributeHp: addHp,
        liveHp: addHp,
        unitKey: unit.unitKey,
        origMaxHp: unit.maxHp || addHp,
        originSettlementId: unit.originSettlementId || unit.sourceSettlementId || 'player_main',
        leaderId: isPlayerSide ? (unit.leaderId ?? this.corpsLeaders[this._getDefaultCorpsIdForActor(unit)] ?? null) : null,
        isPatrolGuard: Boolean(unit.isPatrolGuard),
        ...(unit.role === 'outpost_relief' ? { warFaction: unit.faction } : {}),
        isPrimary: false,
      });
      unit.deployedInCombatId = cb.id;
      unit.provId = cb.prov.id;
      unit.path = [];
      unit.targetAttackSettlementId = null;

      sideAnchor.hp += addHp;
      sideAnchor.maxHp = Math.max(sideAnchor.maxHp || 0, sideAnchor.hp);
      sideAnchor.maxMorale = Math.max(sideAnchor.maxMorale || 0, unit.maxMorale || addMor);
      const weightedMor = Math.round(((prevHp * prevMor) + (addHp * addMor)) / Math.max(1, prevHp + addHp));

      if (!opts?.suppressMoraleBoost && cb.day >= 2 && !cb.reinforcedUnitIds.includes(unit.id)) {
        cb.reinforcedUnitIds.push(unit.id);
        const boost = Math.min(14, Math.max(8, 6 + Math.round(addHp * 0.5)));
        const morCap = Math.max(sideAnchor.maxMorale || 100, weightedMor + boost, prevMor + boost);
        sideAnchor.morale = Math.min(morCap, Math.max(prevMor + boost, weightedMor + boost));
        const msg = isPlayerSide
          ? `【${unit.name} ${addHp}人】驰援投入战阵，士气大振 +${boost}！`
          : `敌援【${unit.name} ${addHp}人】投入战阵，敌军士气 +${boost}！`;
        cb.logs.unshift(`第 ${cb.day} 日生力军添油：${msg}`);
        this.sim.pushEvent(`【添油驰援】于【${cb.prov.name}】战局：${msg}`);
        if (isPlayerSide) {
          this.combatFloatTexts.push({
            provId: cb.prov.id,
            text: `🔥 ${unit.name}(${addHp}) 驰援 +${boost}士气!`,
            ttl: 45,
            color: '#8ef0a8',
          });
        }
      } else {
        sideAnchor.morale = Math.min(sideAnchor.maxMorale || 100, weightedMor);
        cb.logs.unshift(`第 ${cb.day} 日：${unit.name}（${addHp}人）赶抵【${cb.prov.name}】汇合夹击！`);
        this.sim.pushEvent(`【汇合夹击】${unit.name}（${addHp}人）赶抵【${cb.prov.name}】汇合投入战阵！`);
      }
      if (cb.logs.length > 10) cb.logs.length = 10;
      this.sim.warLedger?.battle(cb);
      this.audio?.play('march');
      return true;
    }

    _ensureCombatAssaultState(c, { lockInitial = false } = {}) {
      if (!c) return null;
      if (!c.assaultState) {
        c.assaultState = {
          player: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
          enemy: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
        };
      }
      for (const side of ['player', 'enemy']) {
        if (!c.assaultState[side]) {
          c.assaultState[side] = { used: false, queued: false, initialFrontHp: null, initialTotalHp: null };
        }
        const st = c.assaultState[side];
        if (lockInitial) {
          if (!Number.isFinite(st.initialFrontHp)) {
            const form = this._formationStats(c, side);
            st.initialFrontHp = Math.max(0, Math.round(form.front.hp || 0));
          }
          if (!Number.isFinite(st.initialTotalHp)) {
            st.initialTotalHp = Math.max(1, Math.round(c[side]?.hp || 1));
          }
        }
      }
      return c.assaultState;
    }

    _isDefenderFortIntact(c, defenderSide = 'enemy') {
      if (!c) return false;
      const st = c.assaultState?.[defenderSide];
      const defActor = c[defenderSide];
      if (!defActor) return false;
      const initTotal = Math.max(1, Number.isFinite(st?.initialTotalHp) ? st.initialTotalHp : (defActor.maxHp || defActor.hp || 1));
      const hpRatio = Math.max(0, (defActor.hp || 0) / initTotal);
      const morale = Number(defActor.morale || 0);
      if (defenderSide === 'enemy') {
        const fortMult = (c.isVillageAttack && (defActor.fortMult || 1) > 1.0) ? defActor.fortMult : 1.0;
        if (fortMult <= 1.0) return false;
        const ts = c.targetSettlement;
        const legacyDebuff = ts ? (typeof this.sim.getLegacyDefenseDebuff === 'function'
          ? this.sim.getLegacyDefenseDebuff(ts.id)
          : Math.min(0.45, this.sim.flags?.targetDefenseDebuff?.[ts.id] || 0)) : 0;
        const mercDebuff = ts && typeof this.sim.getMercDefenseDebuff === 'function'
          ? this.sim.getMercDefenseDebuff(ts.id) : 0;
        const debuff = legacyDebuff + mercDebuff;
        return debuff <= 0 && hpRatio >= 0.75 && morale >= 50;
      }
      // 玩家守城（己方驻守有城防的本方聚落）同规则判定
      const provSeat = c.prov?.settlement_id ? this.sim.settlementById.get(c.prov.settlement_id) : null;
      if (!provSeat || provSeat.owner !== 'player' || provSeat.anchor_id !== c.prov?.id || (provSeat.tier || 1) < 2) {
        return false;
      }
      const pSpec = this._getSiegeGarrisonSpec(provSeat);
      const fortMult = pSpec?.fortMult || 1.0;
      const debuff = pSpec?.debuff || 0;
      return fortMult > 1.0 && debuff <= 0 && hpRatio >= 0.75 && morale >= 50;
    }

    getAllOutAssaultStatus(combatOrId = null, side = 'player') {
      const c = typeof combatOrId === 'string' || combatOrId == null ? this.getCombatById(combatOrId) : combatOrId;
      if (!c || !c[side]) {
        return { ok: false, reasonCode: 'no_combat', msg: '无活跃战局。', used: false, queued: false };
      }
      this._ensureCombatAssaultState(c, { lockInitial: false });
      const st = c.assaultState[side];
      const oppSide = side === 'player' ? 'enemy' : 'player';
      const form = this._formationStats(c, side);
      const frontHp = Math.max(0, Math.round(form.front.hp || 0));
      const initialFrontHp = Number.isFinite(st.initialFrontHp) ? st.initialFrontHp : frontHp;
      const minFrontHp = initialFrontHp > 0 ? Math.ceil(initialFrontHp * 0.5) : 1;
      const morale = Math.round(Number(c[side].morale || 0));
      const fortIntact = this._isDefenderFortIntact(c, oppSide);
      const extraMoraleCap = fortIntact ? 4 : 8;

      if (st.queued) {
        return {
          ok: false, reasonCode: 'queued', msg: '本回合「全军突击」已下达（生效1回合）。',
          used: true, queued: true, morale, minMorale: 60, frontHp, initialFrontHp, minFrontHp, fortIntact, extraMoraleCap,
        };
      }
      if (st.used) {
        return {
          ok: false, reasonCode: 'already_used', msg: '本场战斗「全军突击」已使用（换将、增援与变阵均不刷新）。',
          used: true, queued: false, morale, minMorale: 60, frontHp, initialFrontHp, minFrontHp, fortIntact, extraMoraleCap,
        };
      }
      if (morale < 60) {
        return {
          ok: false, reasonCode: 'low_morale', msg: `士气不足 60（当前 ${morale}），无法发动全军突击。`,
          used: false, queued: false, morale, minMorale: 60, frontHp, initialFrontHp, minFrontHp, fortIntact, extraMoraleCap,
        };
      }
      if (initialFrontHp <= 0 || frontHp <= 0 || frontHp < minFrontHp) {
        return {
          ok: false, reasonCode: 'front_depleted', msg: `前排兵力不足开战半数（当前 ${frontHp} / 须 ≥${minFrontHp}），无法发动全军突击。`,
          used: false, queued: false, morale, minMorale: 60, frontHp, initialFrontHp, minFrontHp, fortIntact, extraMoraleCap,
        };
      }
      return {
        ok: true, reasonCode: 'ready', msg: `可下达（先扣8士气，本回合攻+20%、前排承伤+25%，额外压士气≤${extraMoraleCap}）`,
        used: false, queued: false, morale, minMorale: 60, frontHp, initialFrontHp, minFrontHp, fortIntact, extraMoraleCap,
      };
    }

    triggerAllOutAssault(combatOrId = null, side = 'player', opts = {}) {
      const c = typeof combatOrId === 'string' || combatOrId == null ? this.getCombatById(combatOrId) : combatOrId;
      if (!c || !c.player || !c.enemy || (c.player.hp ?? 0) <= 0 || (c.enemy.hp ?? 0) <= 0) {
        return { ok: false, reasonCode: 'no_combat', msg: '无活跃战局。' };
      }
      if (side === 'player' && !opts.isAutonomous) {
        if (c.historicalWarId) return { ok: false, reasonCode: 'autonomous', msg: '此战由交战诸侯指挥。' };
        if (c.player.faction === 'companion') return { ok: false, reasonCode: 'autonomous', msg: '这支盟军由汾中小邑指挥。' };
        if (this._campaignFor(c.campaignId)?.sponsorId) return { ok: false, reasonCode: 'autonomous', msg: '该战局由发兵属邑自行指挥。' };
      }
      this._ensureCombatAssaultState(c, { lockInitial: true });
      const status = this.getAllOutAssaultStatus(c, side);
      if (!status.ok) return { ok: false, reasonCode: status.reasonCode, msg: status.msg, status };

      const st = c.assaultState[side];
      st.used = true;
      st.queued = true;
      c[side].morale = Math.max(0, Number(((c[side].morale || 0) - 8).toFixed(2)));
      if (side === 'player' && c.stance === 'hold') {
        c.stance = 'steady';
      }
      const sideLabel = side === 'player' ? (c.historicalWarId ? `${c.player.name}` : '我军') : `${c.enemy.name}`;
      c.logs.unshift(`第 ${c.day} 日${sideLabel}下达短令「全军突击」：先扣 8 士气，本回合攻+20%、前排承伤+25%（单场限1次，额外压士气上限 ${status.extraMoraleCap}）。`);
      if (c.logs.length > 10) c.logs.length = 10;
      if (side === 'player' && !opts.isAutonomous) this.audio?.play('combat');
      return {
        ok: true,
        side,
        moraleAfter: c[side].morale,
        extraMoraleCap: status.extraMoraleCap,
        fortIntact: status.fortIntact,
        status: this.getAllOutAssaultStatus(c, side),
      };
    }

    _maybeTriggerNpcAssault(c) {
      if (!c || !c.player || !c.enemy) return;
      const aiSides = ['enemy'];
      if (c.historicalWarId || c.player.faction === 'companion' || this._campaignFor(c.campaignId)?.sponsorId) {
        aiSides.unshift('player');
      }
      for (const side of aiSides) {
        const status = this.getAllOutAssaultStatus(c, side);
        if (!status.ok) continue;
        const oppSide = side === 'player' ? 'enemy' : 'player';
        const oppMorale = Number(c[oppSide]?.morale || 0);
        const oppMaxMorale = Math.max(1, Number(c[oppSide]?.maxMorale || oppMorale || 60));
        const oppForm = this._formationStats(c, oppSide);
        const oppFrontHp = Math.max(0, Math.round(oppForm.front.hp || 0));
        // NPC 遵循与玩家完全相同的条件与代价；战术上仅在对手士气确有折损动摇（非满士气村落开战首日）或次日起非完整城防占优时择机启用
        const oppShaken = oppMorale <= 55 && oppMorale < Math.round(oppMaxMorale * 0.78);
        const breachWindow = (c.day || 1) >= 2 && !status.fortIntact && oppMorale <= 65;
        const localAdvantage = (c.day || 1) >= 2 && !status.fortIntact && status.frontHp >= Math.max(12, Math.ceil(oppFrontHp * 1.15)) && oppMorale <= 68;
        if (oppShaken || breachWindow || localAdvantage) {
          this.triggerAllOutAssault(c, side, { isAutonomous: true });
        }
      }
    }

    setCombatStance(stanceKey, combatId = null) {
      const cb = this.getCombatById(combatId);
      if (!cb) return { ok: false, msg: '无活跃战局。' };
      if (cb.historicalWarId) return { ok: false, msg: '此战由交战诸侯指挥。' };
      if (cb.player.faction === 'companion') return { ok: false, msg: '这支盟军由汾中小邑指挥。' };
      if (this._campaignFor(cb.campaignId)?.sponsorId) return { ok: false, msg: '该战局由发兵属邑自行指挥。' };
      if (stanceKey === 'assault') {
        return { ok: false, msg: '「全军突击」已改为单场限用1次的1回合短令，请直接点击突击短令按钮发动。' };
      }
      const valid = { hold: '扼守险隘', steady: '稳阵交锋' };
      if (!valid[stanceKey]) return { ok: false, msg: '无效阵前姿态。' };
      cb.stance = stanceKey;
      cb.logs.unshift(`第 ${cb.day} 日变阵：改采「${valid[stanceKey]}」战法。`);
      if (cb.logs.length > 10) cb.logs.length = 10;
      this.audio?.play('policy');
      return { ok: true, stance: stanceKey };
    }

    retreatFromCombat(combatId = null, opts = {}) {
      const cb = this.getCombatById(combatId);
      if (!cb || !cb.player || !cb.enemy) return { ok: false, msg: '未找到指定战局。' };
      if (cb.historicalWarId) return { ok: false, msg: '此战由交战诸侯指挥。' };
      if (cb.player.faction === 'companion') return { ok: false, msg: '这支盟军由汾中小邑指挥。' };
      if (this._campaignFor(cb.campaignId)?.sponsorId && !opts.campaignOrder) {
        return { ok: false, msg: '该战局由发兵属邑自行指挥。' };
      }
      if (!opts.bypassLock && (cb.day || 1) <= 3) {
        const daysLeft = Math.max(1, 4 - (cb.day || 1));
        return { ok: false, locked: true, daysLeft, msg: `开战前 3 日军阵胶着禁止撤离（尚须坚守 ${daysLeft} 日方能断尾撤退）。` };
      }

      const maxRearguardLoss = Math.max(0, (cb.player.hp || 0) - 1);
      const lost = maxRearguardLoss > 0
        ? Math.min(maxRearguardLoss, Math.max(1, Math.round(cb.player.hp * 0.10)))
        : 0;
      cb.player.hp = Math.max(1, (cb.player.hp || 1) - lost);
      if (lost > 0) {
        this._applySideKIALoss(cb.playerUnits, lost, true, null, null);
      }
      this.sim.warLedger?.retreat(cb, lost);
      const safeNb = cb.prov.neighbors.find((n) => n.crossing === 'land' && this.sim.provById.get(n.id)?.passable && !this.sim.provById.get(n.id)?.isFloodedNow);
      const retreatProvId = safeNb ? safeNb.id : cb.prov.id;

      this._distributeCombatUnitsAfterEnd(cb, true, retreatProvId);
      this._distributeEnemyUnitsAfterEnd(cb);

      this.combats = this.combats.filter((x) => x.id !== cb.id);
      if (this.focusedCombatId === cb.id) {
        this.focusedCombatId = this.combats[0]?.id || null;
        if (!this.focusedCombatId) this.combatDrawerOpen = false;
      }
      this.syncMobilizedLabor();
      if (cb.isVillageAttack && cb.targetSettlement && this.sim.isSettlementBelowCollapseThreshold(cb.targetSettlement)) {
        this._checkSettlementCollapse(cb.targetSettlement.id, '守军战损过重村落瓦解');
      }
      const retMsg = lost > 0
        ? `【断尾脱战】我军舍弃 ${lost} 名断后兵卒（记入战损孤寡），保住主力成功撤出【${cb.prov.name}】！`
        : `【孤骑突围】我军残存 1 人奋死突围撤出【${cb.prov.name}】（无人阵亡）！`;
      this.sim.pushEvent(retMsg);
      this.audio?.play('march');
      return { ok: true, lost, retreatProvId };
    }

    _distributeEnemyUnitsAfterEnd(cb) {
      if (!cb || !cb.enemy) return;
      const units = (cb.enemyUnits && cb.enemyUnits.length > 0)
        ? cb.enemyUnits
        : [{ id: cb.enemy.id, name: cb.enemy.name, contributeHp: cb.enemy.hp, origMaxHp: cb.enemy.maxHp || cb.enemy.hp, isPrimary: true }];
      const hasSpecialGarrison = cb.enemy.role === 'outpost_garrison'
        || units.some((eu) => {
          const ea = this.actors.find((a) => a.id === eu.id);
          return ea && (ea.role === 'outpost_garrison' || ea.role === 'gate_garrison');
        });
      if (hasSpecialGarrison) this._formationStats(cb, 'enemy');

      const totalUnitContrib = Math.max(1, units.reduce((acc, u) => acc + Math.max(1, u.contributeHp || 1), 0));
      const remainingEnemyTotal = Math.max(0, Math.round(cb.enemy.hp || 0));
      const fieldEntries = [];
      for (const eu of units) {
        const ea = this.actors.find((a) => a.id === eu.id);
        if (!ea) continue;
        if (ea.role === 'outpost_garrison') {
          const outpost = this.sim.frontierOutposts.find((op) => op.id === ea.outpostId);
          if (outpost) outpost.garrisonMen = Math.max(0, Math.round(eu.liveHp || 0));
          this._removeActor(ea.id);
          continue;
        }
        if (ea.role === 'gate_garrison') {
          const homeTown = this.sim.settlementById.get(ea.sourceSettlementId || ea.homeSettlementId);
          const fallbackShare = Math.round((remainingEnemyTotal * Math.max(1, eu.contributeHp || 1)) / totalUnitContrib);
          const survHp = remainingEnemyTotal <= 0
            ? 0
            : (Number.isFinite(eu.liveHp) ? Math.max(0, Math.round(eu.liveHp)) : fallbackShare);
          if (homeTown && homeTown.owner !== 'player') {
            homeTown.gateGarrisonHp = survHp;
            if (survHp <= 0) this._recordStandingPatrolLoss(ea);
          }
          this._removeActor(ea.id);
          continue;
        }
        if (ea.role === 'village_defender') {
          this._removeActor(ea.id);
          continue;
        }
        fieldEntries.push({ unit: eu, actor: ea });
      }
      if (fieldEntries.length === 0) return;

      const remainingTotal = Math.max(0, Math.round(cb.enemy.hp || 0));
      if (remainingTotal <= 0) {
        for (const it of fieldEntries) {
          this._recordStandingPatrolLoss(it.actor);
          this._removeActor(it.actor.id);
        }
        return;
      }

      if (units.every((unit) => Number.isFinite(unit.liveHp))) {
        this._formationStats(cb, 'enemy');
        for (const { actor, unit } of fieldEntries) {
          if (!unit.liveHp) {
            this._recordStandingPatrolLoss(actor);
            this._removeActor(actor.id);
            continue;
          }
          actor.hp = unit.liveHp;
          if (actor.unitKey !== 'unit_archer') actor.archerCount = unit.liveArchers || 0;
          actor.maxHp = Math.max(actor.hp, unit.origMaxHp || actor.hp);
          actor.morale = Math.max(15, Math.min(actor.maxMorale || 100, Math.round(cb.enemy.morale || 15)));
          actor.deployedInCombatId = null;
        }
        return;
      }
      if (fieldEntries.length === 1) {
        const only = fieldEntries[0];
        only.actor.hp = remainingTotal;
        only.actor.maxHp = Math.max(only.actor.hp, only.unit.origMaxHp || only.actor.hp);
        only.actor.morale = Math.max(15, Math.min(only.actor.maxMorale || 100, Math.round(cb.enemy.morale || 15)));
        only.actor.deployedInCombatId = null;
        return;
      }

      const totalContrib = Math.max(1, fieldEntries.reduce((acc, it) => acc + Math.max(1, it.unit.contributeHp || 1), 0));
      const shares = fieldEntries.map((it) => Math.floor((remainingTotal * Math.max(1, it.unit.contributeHp || 1)) / totalContrib));
      let rem = remainingTotal - shares.reduce((a, b) => a + b, 0);
      for (let i = 0; i < fieldEntries.length && rem > 0; i++) {
        shares[i] += 1;
        rem -= 1;
      }
      fieldEntries.forEach((it, idx) => {
        const sh = shares[idx];
        if (sh <= 0) {
          this._recordStandingPatrolLoss(it.actor);
          this._removeActor(it.actor.id);
        } else {
          it.actor.hp = sh;
          it.actor.maxHp = Math.max(it.actor.hp, it.unit.origMaxHp || it.actor.hp);
          it.actor.morale = Math.max(15, Math.min(it.actor.maxMorale || 100, Math.round(cb.enemy.morale || 15)));
          it.actor.deployedInCombatId = null;
        }
      });
    }

    issueCombatCommand(cmdKey, combatId = null) {
      const c = this.getCombatById(combatId);
      if (!c || !c.player || !c.enemy || (c.player.hp ?? 0) <= 0 || (c.enemy.hp ?? 0) <= 0) return;
      if (c.historicalWarId) return { ok: false, msg: '此战由交战诸侯指挥。' };
      if (this._campaignFor(c.campaignId)?.sponsorId) return { ok: false, msg: '该战局由发兵属邑自行指挥。' };

      if (cmdKey === 'cmd_disengage') {
        return this.retreatFromCombat(c.id, { bypassLock: false });
      }
      if (cmdKey === 'cmd_all_out') {
        return this.triggerAllOutAssault(c, 'player');
      }
      if ((c.cooldowns[cmdKey] || 0) > 0) return;

      c.activeCmd = cmdKey;
      c.cooldowns[cmdKey] = 3;
      if (cmdKey === 'cmd_hold_pass') c.stance = 'hold';
      const cmdName = this.sim.keyIndex[cmdKey]?.['机制 / 战中指令'] || cmdKey;
      c.logs.unshift(`第 ${c.day} 日下达指令：${cmdName}`);
      this.audio?.play('combat');
      this._tickSingleCombatDay(c);
    }

    _tickCombatDay(targetCombat = null) {
      if (targetCombat) {
        this._tickSingleCombatDay(targetCombat);
        return;
      }
      for (const cb of [...(this.combats || [])]) {
        if (!this.combats.includes(cb)) continue;
        this._tickSingleCombatDay(cb);
      }
    }

    _distributeCombatUnitsAfterEnd(cb, isPlayerWinOrRetreat, overrideProvId = null) {
      const units = (cb.playerUnits && cb.playerUnits.length > 0)
        ? cb.playerUnits
        : [{ id: cb.player.id, name: cb.player.name, contributeHp: cb.player.hp, origMaxHp: cb.player.maxHp || cb.player.hp, isPrimary: true }];

      if (!isPlayerWinOrRetreat) {
        const hadPatrol = units.some((u) => u.isPatrolGuard || u.id === 'player_patrol_guard');
        for (const u of units) {
          this._removeActor(u.id);
        }
        if (hadPatrol && this.sim.labor) {
          this.sim.labor.patrol = 0;
        }
        return;
      }

      if (units.every((unit) => Number.isFinite(unit.liveHp))) {
        this._formationStats(cb, 'player');
        for (const unit of units) {
          const actor = this.actors.find((a) => a.id === unit.id);
          if (!actor) continue;
          if (actor.isCityWatch) {
            this._removeActor(actor.id);
            continue;
          }
          if (!unit.liveHp) {
            if (actor.isPatrolGuard) this.sim.labor.patrol = 0;
            this._removeActor(actor.id);
            continue;
          }
          actor.hp = unit.liveHp;
          if (actor.unitKey !== 'unit_archer') actor.archerCount = unit.liveArchers || 0;
          actor.maxHp = Math.max(actor.hp, unit.origMaxHp || actor.hp);
          actor.morale = Math.max(15, Math.min(actor.maxMorale || 100, cb.player.morale));
          actor.deployedInCombatId = null;
          if (overrideProvId) {
            actor.provId = overrideProvId;
            actor.path = [];
          }
          if (actor.isPatrolGuard) this.sim.labor.patrol = Math.min(this.sim.labor.patrol || actor.hp, actor.hp);
        }
        return;
      }
      if (units.length === 1) {
        const primary = this.actors.find((a) => a.id === units[0].id);
        if (primary) {
          if (primary.isCityWatch) {
            this._removeActor(primary.id);
            return;
          }
          primary.hp = Math.max(1, cb.player.hp);
          primary.maxHp = Math.max(primary.hp, units[0].origMaxHp || primary.hp);
          primary.morale = Math.max(15, cb.player.morale);
          primary.deployedInCombatId = null;
          if (overrideProvId) {
            primary.provId = overrideProvId;
            primary.path = [];
          }
          if (primary.isPatrolGuard && this.sim.labor) {
            this.sim.labor.patrol = Math.min(this.sim.labor.patrol || primary.hp, primary.hp);
          }
        }
        return;
      }

      const remainingTotal = Math.max(1, cb.player.hp || 1);
      const totalContrib = Math.max(1, units.reduce((acc, u) => acc + Math.max(1, u.contributeHp || 1), 0));
      const shares = units.map((u) => Math.floor((remainingTotal * Math.max(1, u.contributeHp || 1)) / totalContrib));
      let rem = remainingTotal - shares.reduce((a, b) => a + b, 0);
      for (let i = 0; i < units.length && rem > 0; i++) {
        shares[i] += 1;
        rem -= 1;
      }
      units.forEach((u, idx) => {
        const actor = this.actors.find((a) => a.id === u.id);
        if (!actor) return;
        if (actor.isCityWatch) {
          this._removeActor(actor.id);
          return;
        }
        const sh = shares[idx];
        if (sh <= 0) {
          if (actor.isPatrolGuard && this.sim.labor) this.sim.labor.patrol = 0;
          this._removeActor(actor.id);
        } else {
          actor.hp = Math.max(1, sh);
          actor.maxHp = Math.max(actor.hp, u.origMaxHp || actor.hp);
          actor.morale = Math.max(15, Math.min(actor.maxMorale || 100, cb.player.morale));
          actor.deployedInCombatId = null;
          if (overrideProvId) {
            actor.provId = overrideProvId;
            actor.path = [];
          }
          if (actor.isPatrolGuard && this.sim.labor) {
            this.sim.labor.patrol = Math.min(this.sim.labor.patrol || actor.hp, actor.hp);
          }
        }
      });
    }


    resolveFormationDamage(front, back, H1, H2, opts = {}) {
      const F = front.hp, B = back.hp;
      const S1 = !B ? 1 : Math.min(1, F / B);
      const S2 = !B ? 1 : Math.min(1, F / (2 * B));
      const frontMult = Number.isFinite(opts?.frontDamageMult) && opts.frontDamageMult > 0 ? opts.frontDamageMult : 1.0;
      const rawFront = (H1 * S1 + H2 * S2) * frontMult;
      let rawBack = H1 * (1 - S1) + H2 * (1 - S2);
      const remaining = (pool, raw) => {
        if (!pool.hp) return { loss: 0, remainder: 0 };
        const total = (pool.remainder || 0) + raw * (6 / pool.defense);
        const loss = Math.min(pool.hp, Math.floor(total + FORMATION_EPS));
        const remainder = total - loss;
        return { loss, remainder: loss === pool.hp || remainder <= FORMATION_EPS ? 0 : remainder };
      };
      let f = { loss: 0, remainder: 0 };
      if (F) {
        const capacity = Math.max(0, F - (front.remainder || 0)) * front.defense / 6;
        if (rawFront + FORMATION_EPS >= capacity) {
          f = { loss: F, remainder: 0 };
          if (rawFront - capacity > FORMATION_EPS) rawBack += rawFront - capacity;
        } else {
          f = remaining(front, rawFront);
        }
      }
      const b = remaining(back, rawBack);
      return { lossF: f.loss, lossB: b.loss, remF: f.remainder, remB: b.remainder, S1, S2, rawFront, rawBack };
    }

    _formationStats(c, side) {
      const anchor = c[side];
      const entries = c[side + 'Units'];
      const effective = Array.isArray(entries) && entries.length ? entries : [{ id: anchor.id, contributeHp: anchor.hp }];
      const total = Math.max(0, anchor.hp);
      if (effective.some((unit) => !Number.isFinite(unit.liveHp))) {
        let left = total;
        const shares = effective.reduce((sum, unit) => sum + (unit.contributeHp || 0), 0) || 1;
        effective.forEach((unit, i) => {
          unit.liveHp = i === effective.length - 1 ? left : Math.min(left, Math.floor(total * (unit.contributeHp || 0) / shares));
          left -= unit.liveHp;
        });
      }
      const sumLive = effective.reduce((sum, unit) => sum + unit.liveHp, 0);
      if (sumLive > total) {
        let excess = sumLive - total;
        for (const unit of effective) {
          const cut = Math.min(excess, unit.liveHp);
          unit.liveHp -= cut;
          excess -= cut;
          if (!excess) break;
        }
      }
      const front = { hp: 0, defense: 0, rows: [], remainder: anchor.frontDamageRemainder || 0 };
      const back = { hp: 0, defense: 0, rows: [], remainder: anchor.backDamageRemainder || 0 };
      const append = (pool, unit, unitKey, hp, role) => {
        if (!hp) return;
        const spec = this.sim.keyIndex[unitKey] || this.sim.keyIndex.unit_militia_wood;
        pool.rows.push({ unit, unitKey, hp, spec, role });
        pool.hp += hp;
        pool.defense += hp * (Number(spec['单人防御']) || 6);
      };
      for (const unit of effective) {
        const actor = this.actors.find((item) => item.id === unit.id) || anchor;
        const key = unit.unitKey ||= actor.unitKey || 'unit_militia_wood';
        const ranged = this.sim.keyIndex[key]?.combatRole === 'backline';
        unit.liveArchers ??= ranged ? unit.liveHp : Math.min(unit.liveHp, Number(actor.archerCount) || 0);
        unit.liveArchers = Math.min(unit.liveArchers, unit.liveHp);
        append(front, unit, key, unit.liveHp - unit.liveArchers, actor.role);
        append(back, unit, 'unit_archer', unit.liveArchers, actor.role);
      }
      for (const pool of [front, back]) pool.defense = pool.hp ? pool.defense / pool.hp : 6;
      return { front, back };
    }

    getFormationCoverage(combat, side) {
      const { front, back } = this._formationStats(combat, side);
      const { S1, S2 } = this.resolveFormationDamage(front, back, 0, 0);
      return { front: front.hp, back: back.hp, normal: S1, flank: S2 };
    }

    _formationAttack(formation, terrain, width) {
      const rows = [...formation.front.rows, ...formation.back.rows];
      const frontContacts = Math.min(width, formation.front.hp);
      const backContacts = Math.min(width, formation.back.hp);
      let normal = 0, flank = 0, riders = 0;
      for (const row of rows) {
        const isBack = row.spec.combatRole === 'backline';
        const hp = row.hp * (isBack ? backContacts / formation.back.hp : frontContacts / formation.front.hp);
        const terrainKey = row.unitKey.startsWith('unit_chariot') ? '战车战力倍率'
          : row.unitKey === 'unit_nomad' ? '游猎骑步倍率' : '轻步兵战力倍率';
        const attack = hp * (Number(row.spec['单人攻击']) || 6) * (Number(terrain[terrainKey]) || 1);
        if (row.spec.breachRatio === 2) flank += attack;
        else normal += attack;
        if (row.unitKey === 'unit_nomad') riders += attack;
      }
      return { normal, flank, pursuit: normal + flank ? 1 + 0.3 * riders / (normal + flank) : 1 };
    }

    _applyFormationCasualties(c, side, formation, lossF, lossB) {
      const isPlayer = side === 'player';
      const results = new Map();
      for (const [rows, loss, isBack] of [[formation.front.rows, lossF, false], [formation.back.rows, lossB, true]]) {
        const count = rows.reduce((sum, row) => sum + row.hp, 0);
        let allocated = 0, subtotal = 0;
        for (const row of rows) {
          subtotal += row.hp;
          const share = Math.floor(loss * subtotal / count + FORMATION_EPS) - allocated;
          allocated += share;
          if (!share) continue;
          row.unit.liveHp -= share;
          if (isBack) row.unit.liveArchers -= share;
          results.set(row.unit, (results.get(row.unit) || 0) + share);
        }
      }
      for (const [unit, loss] of results) {
        this.sim.warLedger?.loss(c, side, unit, loss);
        const playerOwned = c.historicalWarId ? unit.warFaction === 'player' : isPlayer;
        const collapsed = this._applySideKIALoss([unit], loss, playerOwned, isPlayer || c.historicalWarId ? null : c.targetSettlement, c[side]);
        for (const s of collapsed) this._checkSettlementCollapse(s.id, '战阵覆灭丁口散尽');
      }
    }

    _applyFormationPursuit(c, side, count) {
      const remaining = this._formationStats(c, side);
      const frontLoss = Math.min(count, remaining.front.hp);
      const backLoss = count - frontLoss;
      this._applyFormationCasualties(c, side, remaining, frontLoss, backLoss);
      c[side].hp -= count;
      if (remaining.front.hp === frontLoss) c[side].frontDamageRemainder = 0;
      if (remaining.back.hp === backLoss) c[side].backDamageRemainder = 0;
    }

    _bindCombatDamageRemainders(c, saved = {}) {
      c.player.frontDamageRemainder = saved.frontDamageRemainder ?? saved.roamingBanditDamageRemainder ?? 0;
      c.player.backDamageRemainder = saved.backDamageRemainder ?? 0;
      c.enemy.frontDamageRemainder = saved.enemyFrontDamageRemainder ?? 0;
      c.enemy.backDamageRemainder = saved.enemyBackDamageRemainder ?? 0;
      Object.defineProperties(c, {
        frontDamageRemainder: {
          get() { return c.player.frontDamageRemainder; },
          set(value) { c.player.frontDamageRemainder = value; },
        },
        backDamageRemainder: {
          get() { return c.player.backDamageRemainder; },
          set(value) { c.player.backDamageRemainder = value; },
        },
        roamingBanditDamageRemainder: {
          get() { return c.frontDamageRemainder; },
          set(value) { c.frontDamageRemainder = value; },
        },
      });
      return c;
    }

    _tickSingleCombatDay(c) {
      if (!c || !c.player || !c.enemy) return;
      const width = c.combatWidth || this.getCombatTerrainWidth(c.prov);
      c.combatWidth = width;
      if (!Object.getOwnPropertyDescriptor(c, 'frontDamageRemainder')) this._bindCombatDamageRemainders(c, { ...c });
      if (c.stance === 'assault') c.stance = 'steady';

      // 首回合锁定双方开战初始前排与总兵力（后续换将/增援/变阵均不刷新）
      this._ensureCombatAssaultState(c, { lockInitial: true });
      // NPC 侧按完全相同的条件与代价评估是否在本回合发动一次性「全军突击」
      this._maybeTriggerNpcAssault(c);

      const playerAssault = Boolean(c.assaultState?.player?.queued);
      const enemyAssault = Boolean(c.assaultState?.enemy?.queued);
      const enemyFortIntact = this._isDefenderFortIntact(c, 'enemy');
      const playerFortIntact = this._isDefenderFortIntact(c, 'player');

      let pAtkMod = 1.0;
      if (c.day === 1 && c.ambushTriggered) {
        pAtkMod = this.sim.hasTech('tech_pol_2') ? 1.50 : 1.35;
      } else if (c.day === 1 && c.surpriseTriggered) {
        pAtkMod = 1.20;
      }
      pAtkMod *= (c.crossingMod ?? 1.0);
      let pCasMod = !c.historicalWarId && this.sim.fortifySeasonsLeft > 0 ? 0.72 : 1.0;
      if ((c.crossingMod ?? 1.0) < 0.5) pCasMod *= 1.35;

      const effHold = !playerAssault && (c.activeCmd === 'cmd_hold_pass' || c.stance === 'hold');
      const effFeint = !playerAssault && c.activeCmd === 'cmd_feint';
      let eAtkMod = 1.0;
      let playerFrontDmgMult = 1.0;
      let enemyFrontDmgMult = 1.0;

      if (effHold) {
        pAtkMod *= 0.6;
        pCasMod *= 0.6;
        eAtkMod *= 0.6;
      } else if (effFeint) {
        pAtkMod *= 0.9;
      }
      if (playerAssault) {
        pAtkMod *= 1.20;
        playerFrontDmgMult = 1.25;
      }
      if (enemyAssault) {
        eAtkMod *= 1.20;
        enemyFrontDmgMult = 1.25;
      }

      const effPlayerHp = Math.max(1, Math.min(c.player.hp, width));
      const effEnemyHp = Math.max(1, Math.min(c.enemy.hp, width));
      const resPlayerHp = Math.max(0, c.player.hp - width);
      const resEnemyHp = Math.max(0, c.enemy.hp - width);


      const pf = this._formationStats(c, 'player');
      const ef = this._formationStats(c, 'enemy');
      const pp = this._formationAttack(pf, c.tRow, width);
      const ep = this._formationAttack(ef, c.tRow, width);
      const roamingBandits = ef.front.hp > 0 && !ef.back.hp && ef.front.rows.every((row) => row.role === 'roaming_bandit');
      let regularFront = 0;
      let banditMoraleShock = 0;
      if (roamingBandits) {
        c.enemy.morale = Math.min(c.enemy.morale, ROAMING_BANDIT_MORALE);
        const ratio = Math.min(1, width / Math.max(1, pf.front.hp)) * (c.crossingMod ?? 1);
        const regular = pf.front.rows.reduce((sum, row) => sum + (REGULAR_UNIT_KEYS.has(row.unitKey) ? row.hp : 0), 0);
        const militia = pf.front.rows.reduce((sum, row) => sum + (row.unitKey === 'unit_militia_wood' ? row.hp : 0), 0);
        regularFront = Math.floor(regular * ratio + FORMATION_EPS);
        banditMoraleShock = this._getBanditMoraleShock(regularFront, Math.floor(militia * ratio + FORMATION_EPS));
      }
      const pMorSpec = this.getMoraleCombatMultipliers(c.player.morale);
      const eMorSpec = this.getMoraleCombatMultipliers(c.enemy.morale);
      const fortMult = (c.isVillageAttack && (c.enemy.fortMult || 1) > 1) ? c.enemy.fortMult : 1.0;
      const pBase = pAtkMod * pMorSpec.atkMult * eMorSpec.defTakenMult;
      const eBase = fortMult * eAtkMod * eMorSpec.atkMult * pMorSpec.defTakenMult;
      const pPower = (pp.normal + pp.flank) * pBase;
      const ePower = (ep.normal + ep.flank) * eBase;
      const minELoss = (c.crossingMod ?? 1.0) < 0.5 ? 0 : 1;
      const outgoing = (attack, raw) => {
        const sum = attack.normal + attack.flank;
        return sum ? [raw * attack.normal / sum, raw * attack.flank / sum] : [0, 0];
      };
      const eRawBase = pPower / (100 * fortMult);
      const eRawRoll = eRawBase * (0.9 + this.sim.random() * 0.2);
      const suppressSiegeChip = Boolean(c.isVillageAttack && eRawBase < 0.30 && (pPower * 2.5 < ePower));
      const eRaw = minELoss > 0
        ? (suppressSiegeChip ? eRawRoll : Math.max(minELoss, Math.round(eRawRoll)))
        : Math.round(eRawRoll);
      const pRaw = Math.max(1, Math.round(ePower / 100 * pCasMod * (0.9 + this.sim.random() * 0.2)));

      // 强制双方同步结算战损（先按回合初状态同时计算双方伤亡与前排承伤+25%，绝不因先打空士气跳过反击）
      const hitEnemy = this.resolveFormationDamage(ef.front, ef.back, ...outgoing(pp, eRaw), { frontDamageMult: enemyFrontDmgMult });
      const hitPlayer = this.resolveFormationDamage(pf.front, pf.back, ...outgoing(ep, pRaw), { frontDamageMult: playerFrontDmgMult });
      c.frontDamageRemainder = hitPlayer.remF;
      c.backDamageRemainder = hitPlayer.remB;
      c.enemy.frontDamageRemainder = hitEnemy.remF;
      c.enemy.backDamageRemainder = hitEnemy.remB;
      const eLoss = hitEnemy.lossF + hitEnemy.lossB;
      const pLoss = hitPlayer.lossF + hitPlayer.lossB;
      const actualPLoss = Math.min(c.player.hp, pLoss);
      const actualELoss = Math.min(c.enemy.hp, eLoss);
      c.totalPlayerKIA = (c.totalPlayerKIA || 0) + actualPLoss;
      c.totalEnemyKIA = (c.totalEnemyKIA || 0) + actualELoss;

      let pReserveMorDrop = 0;
      if (resPlayerHp > 0) {
        c.playerReserveMoraleRem = (c.playerReserveMoraleRem || 0) + 1.5;
        pReserveMorDrop = Math.floor(c.playerReserveMoraleRem);
        c.playerReserveMoraleRem -= pReserveMorDrop;
      }
      let eReserveMorDrop = 0;
      if (resEnemyHp > 0) {
        c.enemyReserveMoraleRem = (c.enemyReserveMoraleRem || 0) + 1.5;
        eReserveMorDrop = Math.floor(c.enemyReserveMoraleRem);
        c.enemyReserveMoraleRem -= eReserveMorDrop;
      }

      // 保留正常战损带来的士气下降；突击额外压士气严格封顶（常规/破防≤8，城防完整≤4）
      const calcAssaultExtraMorale = (loss, fortIntact) => {
        const cap = fortIntact ? 4 : 8;
        if (loss <= 0) return fortIntact ? 1 : 2;
        const base = fortIntact ? 2 : 4;
        const slope = fortIntact ? 0.5 : 0.6;
        return Math.min(cap, Math.max(1, Math.round(base + loss * slope)));
      };
      const pAssaultExtraMor = playerAssault ? calcAssaultExtraMorale(actualELoss, enemyFortIntact) : 0;
      const eAssaultExtraMor = enemyAssault ? calcAssaultExtraMorale(actualPLoss, playerFortIntact) : 0;

      c.enemy.hp = Math.max(0, c.enemy.hp - eLoss);
      c.player.hp = Math.max(0, c.player.hp - pLoss);
      const baseMoraleLoss = Math.round(eLoss * 1.4) + pAssaultExtraMor;
      const moraleLoss = Math.max(baseMoraleLoss, roamingBandits && regularFront >= 5 && eLoss > 0 ? 2 : 0);
      const remainingMorale = c.enemy.morale - moraleLoss - eReserveMorDrop - banditMoraleShock - Math.min(width, pf.back.hp) * 0.25;
      c.enemy.morale = Math.max(0, roamingBandits ? Number(remainingMorale.toFixed(2)) : remainingMorale);
      c.player.morale = Math.max(0, c.player.morale - Math.round(pLoss * 1.2) - eAssaultExtraMor - pReserveMorDrop - Math.min(width, ef.back.hp) * 0.25);

      this._applyFormationCasualties(c, 'player', pf, hitPlayer.lossF, hitPlayer.lossB);
      this._applyFormationCasualties(c, 'enemy', ef, hitEnemy.lossF, hitEnemy.lossB);

      c.lastRoundSummary = {
        day: c.day,
        playerAssault,
        enemyAssault,
        pLoss: actualPLoss,
        eLoss: actualELoss,
        pFrontLoss: hitPlayer.lossF,
        pBackLoss: hitPlayer.lossB,
        eFrontLoss: hitEnemy.lossF,
        eBackLoss: hitEnemy.lossB,
        pAssaultExtraMor,
        eAssaultExtraMor,
        enemyFortIntact,
        playerFortIntact,
      };

      // 短令仅持续 1 个交战回合，结算完毕即刻清除挂起标记（used 保持 true）
      if (c.assaultState?.player) c.assaultState.player.queued = false;
      if (c.assaultState?.enemy) c.assaultState.enemy.queued = false;

      // V7.1 0 士气溃散追击重损（防止零士气无损白嫖撤离）
      if (c.player.morale <= 0 && c.player.hp > 0) {
        const pursuitP = Math.min(c.player.hp, Math.max(2, Math.round(Math.max(ePower * 1.45 / 100, c.player.hp * 0.22) * ep.pursuit)));
        this._applyFormationPursuit(c, 'player', pursuitP);
        c.totalPlayerKIA = (c.totalPlayerKIA || 0) + pursuitP;
        c.logs.unshift(`【溃散追击】我军士气溃尽（×1.45 承伤），溃逃遭追斩 ${pursuitP} 人！`);
      }
      if (c.enemy.morale <= 0 && c.enemy.hp > 0) {
        const pursuitE = Math.min(c.enemy.hp, Math.max(2, Math.round(Math.max((pPower * 1.45) / (100 * fortMult), c.enemy.hp * 0.22) * pp.pursuit)));
        this._applyFormationPursuit(c, 'enemy', pursuitE);
        c.totalEnemyKIA = (c.totalEnemyKIA || 0) + pursuitE;
        c.logs.unshift(`【趁胜追击】敌军士气归零溃散（×1.45 承伤），我军追歼 ${pursuitE} 人！`);
      }
      this.syncMobilizedLabor();

      const resNote = resPlayerHp > 0 ? `（宽${width}·后备${resPlayerHp}人焦躁士气-1.5/日）` : '';
      c.logs.unshift(`第 ${c.day} 日交锋（${pMorSpec.label} 攻×${pMorSpec.atkMult}）：歼敌 ${actualELoss} 人，我阵亡 ${actualPLoss} 人（孤寡 ${this.sim.casualtyFifths || 0}/5）${resNote}。`);
      const hasLordInBattle = (c.playerUnits || []).some((u) => {
        const act = this.actors.find((a) => a.id === u.id);
        const lid = u.leaderId ?? act?.leaderId ?? null;
        return lid === 'leader_lord';
      });
      if (hasLordInBattle && pLoss >= 2 && (this.sim.totalDays - (this.sim.flags?.pendingLordCombatInjuryDay ?? -999)) > 30) {
        const injProb = pLoss >= 3 ? 0.25 : 0.14;
        if (this.sim.random() < injProb) {
          this.sim.flags.pendingLordCombatInjuryDay = this.sim.totalDays;
          c.logs.unshift(`第 ${c.day} 日战急：流矢擦伤家主肩甲，须防创口发热！`);
        }
      }
      if (c.logs.length > 10) c.logs.length = 10;

      for (const k of Object.keys(c.cooldowns)) {
        if (c.cooldowns[k] > 0) c.cooldowns[k] -= 1;
      }
      if (c.campaignId && !this.combats.includes(c)) return;
      c.activeCmd = null;
      c.day += 1;

      const playerDead = c.player.hp <= 0 || c.player.morale <= 0;
      const enemyDead = c.enemy.hp <= 0 || c.enemy.morale <= 0;

      if (playerDead && enemyDead) {
        this._concludeCombat(c, 'mutual_wipe');
      } else if (enemyDead) {
        this._concludeCombat(c, 'win');
      } else if (playerDead) {
        this._concludeCombat(c, 'lose');
      }
    }

    _awardRoamingBanditCaptives(defeatedMen) {
      const raw = Math.floor(Math.max(0, Math.round(Number(defeatedMen) || 0)) / 5);
      if (raw <= 0) return { raw: 0, mainAdded: 0, vassalTransfers: [], captiveAdded: 0, summary: '' };
      const res = this.sim.addCaptiveSerfsWithOverflow(raw);
      const parts = [];
      if (res.mainAdded > 0) parts.push(`主邑隶农 +${res.mainAdded} 户`);
      for (const vt of res.vassalTransfers) parts.push(`超限拨属邑【${vt.name}】+${vt.count} 户`);
      if (res.captiveAdded > 0) parts.push(`余 ${res.captiveAdded} 户编入待售俘奴（可经商队出货贩卖）`);
      return { ...res, summary: parts.length ? `俘获游匪编口：${parts.join('、')}` : '' };
    }

    _concludeCombat(c, outcome) {
      this.sim.warLedger?.finishBattle(c, outcome);
      this.combats = (this.combats || []).filter((x) => x.id !== c.id);
      if (this.focusedCombatId === c.id) {
        this.focusedCombatId = this.combats[0]?.id || null;
        if (!this.focusedCombatId) this.combatDrawerOpen = false;
      }
      if (c.enemyUnits?.some((entry) => this.actors.some((a) => a.id === entry.id && a.role === 'outpost_relief'))) {
        this._formationStats(c, 'enemy');
        for (const entry of c.enemyUnits) {
          const unit = this.actors.find((a) => a.id === entry.id && a.role === 'outpost_relief');
          if (unit) this._returnOutpostRelief(unit, entry.liveHp);
        }
      }

      if (c.enemy.role === 'outpost_garrison') {
        const outpost = this.sim.frontierOutposts.find((op) => op.id === c.enemy.outpostId);
        this._distributeCombatUnitsAfterEnd(c, outcome === 'win');
        if (outcome === 'win' && this._demolishEnemyOutpost(outpost, false)) {
          for (const entry of c.enemyUnits) this._removeActor(entry.id);
          this.sim.flags.hasWonBattle = true;
          this.audio?.play('found');
        } else {
          this._distributeEnemyUnitsAfterEnd(c);
          if (outpost) this.sim.pushEvent(`【攻哨未克】${outpost.name}仍存，守军余 ${outpost.garrisonMen} 人。`);
        }
        this.syncMobilizedLabor();
        return;
      }

      if (c.historicalWarId) {
        const expedition = this.sim.nomadExpeditions.find((e) => e.warId === c.historicalWarId);
        for (const side of ['player', 'enemy']) {
          this._formationStats(c, side);
          for (const unit of c[side + 'Units']) {
            const actor = this.actors.find((item) => item.id === unit.id);
            if (!actor || actor.role === 'outpost_relief') continue;
            actor.hp = unit.liveHp;
            if (actor.role === 'gate_garrison') {
              const homeTown = this.sim.settlementById.get(actor.sourceSettlementId || actor.homeSettlementId);
              const survHp = Math.max(0, Math.round(unit.liveHp || 0));
              if (homeTown && homeTown.owner !== 'player') {
                homeTown.gateGarrisonHp = survHp;
                if (survHp <= 0) this._recordStandingPatrolLoss(actor);
              }
              this._removeActor(actor.id);
              continue;
            }
            if (actor.role === 'village_defender' || unit.liveHp <= 0) {
              if (unit.liveHp <= 0) this._recordStandingPatrolLoss(actor);
              this._removeActor(actor.id);
            }
            else {
              actor.hp = unit.liveHp;
              if (actor.unitKey !== 'unit_archer') actor.archerCount = unit.liveArchers || 0;
              actor.morale = Math.max(20, c[side].morale);
              actor.deployedInCombatId = null;
            }
          }
        }
        if (expedition) {
          const survivors = this.actors.filter((unit) => unit.nomadExpeditionId === expedition.id && unit.hp > 0);
          const victory = outcome === 'win';
          const target = expedition.goal.kind === 'settlement' && this.sim.settlementById.get(expedition.goal.id);
          if (victory && target && !target.is_reserved_slot && target.entityUid === expedition.goal.uid) {
            const escort = c.playerUnits.map((entry) => survivors.find((unit) => unit.id === entry.id)).find(Boolean);
            if (escort) {
              const camp = this.sim.nomadCamps.find((entry) => entry.id === escort.sourceCampId);
              this._plunderNomadTarget(escort, target, camp);
            }
          }
          this._endNomadExpedition(expedition, survivors,
            victory ? '守军败退，取战果后返营。' : '攻坚失利，撤军。', { victory });
          this.syncMobilizedLabor();
          return;
        }
        this.sim.warLedger?.finishHistoricalCombat(c, outcome);
        this.syncMobilizedLabor();
        return;
      }

      const campaign = this._campaignFor(c.campaignId);
      const sponsor = this._campaignSponsor(campaign);

      const enemyActors = (c.enemyUnits && c.enemyUnits.length > 0)
        ? c.enemyUnits.filter((entry) => !entry.id.startsWith('outpost_relief_')) : [{ id: c.enemy.id }];

      if (outcome === 'mutual_wipe') {
        const mercParticipants = (c.playerUnits || [])
          .map((u) => this.actors.find((a) => a.id === u.id))
          .filter((a) => a && a.role === 'mercenary_raider');
        const hasPlayerArmy = (c.playerUnits || []).some((u) => {
          const a = this.actors.find((x) => x.id === u.id);
          return a && a.role === 'player_army';
        });
        this._distributeCombatUnitsAfterEnd(c, false);
        for (const eu of enemyActors) {
          const eAct = this.actors.find((a) => a.id === eu.id);
          if (eAct) {
            if (eAct.role === 'gate_garrison') {
              const homeTown = this.sim.settlementById.get(eAct.sourceSettlementId || eAct.homeSettlementId);
              if (homeTown && homeTown.owner !== 'player') homeTown.gateGarrisonHp = 0;
            }
            this._recordStandingPatrolLoss(eAct);
          }
          this._removeActor(eu.id);
        }
        for (const mAct of mercParticipants) {
          this._resolveMercCaptiveIntel(mAct, c.targetSettlement, 'wiped', false);
          this._removeActor(mAct.id);
        }
        if (c.isVillageAttack && c.targetSettlement) {
          c.targetSettlement.preSiegeHouseholds = null;
          const tsId = c.targetSettlement.id;
          // 攻城未克而两败俱伤：仅清理参战双方与本战临时守村乡勇，严禁借此清剿城邑大阵营巡防部队
          this._removeActorsWhere((a) => a.role === 'village_defender' && (a.homeSettlementId === tsId || a.ownerVillageId === tsId));
          if (this.sim.isSettlementBelowCollapseThreshold(c.targetSettlement)) {
            this._checkSettlementCollapse(tsId, '攻防惨烈丁口散尽成墟');
          }
        }
        this.syncMobilizedLabor();
        if (campaign) this._endCampaignOrders('联军未能攻克目标。', campaign);
        if (!sponsor && (!c.mercSoloAssault || hasPlayerArmy)) this.sim.stability = Math.max(0, this.sim.stability - 6);
        this.sim.pushEvent(`【两败俱伤】${c.player.name}与${c.enemy.name}拼杀俱溃${sponsor || (c.mercSoloAssault && !hasPlayerArmy) ? '。' : '，稳定度 -6！'}`);
        return;
      }

      if (outcome === 'win') {
        const survivingActor = this.actors.find((a) => a.id === c.enemy.id);
        const origin = survivingActor ? this.sim.settlementById.get(survivingActor.homeSettlementId || survivingActor.sourceSettlementId || survivingActor.ownerVillageId) : null;
        this.sim.recordNpcBattleLoss(c.targetSettlement || origin || this._getDiplomaticAggressor(survivingActor));
        if (!sponsor) this.sim.flags.hasWonBattle = true;
        this._distributeCombatUnitsAfterEnd(c, true);
        let defeatedBanditRaider = c.enemy.role === 'bandit_raider';
        const capturedLoot = { grain: 0, wealth: 0 };
        let defeatedRoamingBandit = false;
        let defeatedRoamingBanditMen = 0;
        let defeatedNomadRaider = c.enemy.role === 'nomad_raider';
        let defeatedLeasedNomads = false;
        let defeatedNomadCampId = c.enemy.sourceCampId || null;
        let clearedQuanrongCamp = false;
        const defeatedRoyalRaiders = [];
        let defeatedZhouRoyalOutbound = false;
        const playerMainAnchor = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId)?.anchor_id : null;
        for (const eu of enemyActors) {
          const eAct = this.actors.find((a) => a.id === eu.id);
          if (eAct?.isZhouRoyalPunitive && eAct.zhouMissionPhase !== 'defend_royal' && eAct.zhouMissionPhase !== 'hold_royal') {
            defeatedZhouRoyalOutbound = true;
          }
          if (eAct && eAct.role === 'bandit_raider') defeatedBanditRaider = true;
          if (eAct?.role === 'roaming_bandit') {
            defeatedRoamingBandit = true;
            defeatedRoamingBanditMen += Math.max(0, Math.round(eu.contributeHp || eAct.maxHp || eAct.hp || 0));
            capturedLoot.grain += eAct.carryingLoot.grain;
            capturedLoot.wealth += eAct.carryingLoot.wealth;
          }
          if (eAct && eAct.role === 'nomad_raider') {
            defeatedNomadRaider = true;
            defeatedLeasedNomads ||= Boolean(eAct.nomadDeployed);
            if (!defeatedNomadCampId && eAct.sourceCampId) defeatedNomadCampId = eAct.sourceCampId;
            if (eAct.nomadState === 'guarding') clearedQuanrongCamp = true;
            if (eAct.royalRaid) defeatedRoyalRaiders.push(eAct.id);
          }
          if (eAct) {
            if (eAct.role === 'gate_garrison') {
              const homeTown = this.sim.settlementById.get(eAct.sourceSettlementId || eAct.homeSettlementId);
              if (homeTown && homeTown.owner !== 'player') homeTown.gateGarrisonHp = 0;
            }
            this._recordStandingPatrolLoss(eAct);
          }
          this._removeActor(eu.id);
        }
        for (const id of defeatedRoyalRaiders) this.sim._onRoyalRaidEnded?.(id, true);
        if (defeatedZhouRoyalOutbound) {
          const atPlayerMain = playerMainAnchor != null && c.prov?.id === playerMainAnchor;
          this.sim.recordZhouRoyalOutcome(atPlayerMain ? 'capital_assault_failed' : 'battle_repelled', {
            reason: atPlayerMain ? '攻玩家主邑失利' : '出境讨伐遭玩家主力击退',
          });
        }

        if (c.isVillageAttack && c.targetSettlement) {
          const ts = c.targetSettlement;
          const attackerActors = (c.playerUnits || []).map((u) => this.actors.find((a) => a.id === u.id)).filter(Boolean);
          const mercSurvivors = attackerActors.filter((a) => a.role === 'mercenary_raider' && (a.hp ?? 0) > 0);
          const hasPlayerRegular = attackerActors.some((a) => a.role === 'player_army' && (a.hp ?? 0) > 0);
          if (c.mercSoloAssault && !hasPlayerRegular) {
            ts.preSiegeHouseholds = null;
            const leadMerc = mercSurvivors[0] || c.player;
            this._applyMercSoloTownPlunder(leadMerc, ts);
            for (const m of mercSurvivors) this._returnMercRaider(m);
            this.syncMobilizedLabor();
            return;
          }
          for (const m of mercSurvivors) this._returnMercRaider(m);
          if (campaign && (campaign.phase !== 'siege' || this._campaignTarget(campaign) !== ts)) {
            ts.preSiegeHouseholds = null;
            this._endCampaignOrders('战果已失效。', campaign);
            this.syncMobilizedLabor();
            return;
          }
          const isOrigCap = this.sim.isOriginalMajorCapital(ts);
          const isOrigMajor = isOrigCap || this.sim.isOriginalMajorTown(ts);
          // 破寨瞬间先清剿本村残余溃散守军与在途巡边猎户；仅原城/镇易主时清除对应阵营野战巡防
          this.purgeSettlementFormerUnits(ts.id, { purgeFaction: isOrigMajor });
          if (sponsor && this.sim.isDirectPlayerSubject(sponsor)) {
            ts.preSiegeHouseholds = null;
            this._payCampaignBounty(c);
            const result = this.sim.resolveConquestChoice(ts.id, 'subvassal', { parentId: sponsor.id, autonomous: true });
            if (!result.ok) {
              const defender = this.sim.ensureSettlementStock(ts);
              const winner = this.sim.ensureSettlementStock(sponsor);
              const gained = {};
              for (const key of ['grain', 'wealth', 'salt']) {
                gained[key] = Math.floor((defender[key] || 0) * 0.35);
                defender[key] -= gained[key];
                winner[key] += gained[key];
              }
              this.sim.pushEvent(`【属邑自主战果】${sponsor.name}从${ts.name}缴得 ${gained.grain} 粮、${gained.wealth} 财、${gained.salt} 盐。`);
            }
            this._endCampaignOrders('发起邑已结算战果。', campaign);
            this.syncMobilizedLabor();
            return;
          }
          if (campaign?.sponsorId) {
            this._endCampaignOrders('发起邑已易主，联军返乡。', campaign);
            this.syncMobilizedLabor();
            return;
          }
          const isJieyiProtected = Boolean(ts.protectorId === 'cap_jieyi' || ts.owner === 'jieyi');
          if (isJieyiProtected && ts.scoutIntercepted && !ts.scoutReportedToTown) {
            this.sim.flags.hasSilentAnnex = true;
            this.sim.flags.silentAnnexJieyi = true;
          }
          if (isOrigCap) {
            ts.preSiegeHouseholds = null;
            if (campaign) this._payCampaignBounty(c);
            const capRes = this.sim.conquerJieyiCapital();
            if (campaign) this._holdCampaignForOrders(campaign, ts.anchor_id);
            this.pendingMajorVictory = {
              settlement: ts,
              prestigeNet: capRes.prestigeNet || 0,
              saltGain: capRes.saltGain || 80,
              wealthGain: capRes.wealthGain || 180,
              grainGain: capRes.grainGain || 220,
            };
            this.sim.speed = 0;
            this.audio?.play('found');
          } else {
            // V6.3 / V7.3：攻克聚落后记录战前/战损/现存户数并自动暂停弹出处置弹窗
            const preSiegeHh = Number.isFinite(c.preSiegeHouseholds)
              ? c.preSiegeHouseholds
              : (Number.isFinite(ts.preSiegeHouseholds) ? ts.preSiegeHouseholds : Math.max(0, Math.round(Number(ts.households) || 0)));
            const survivingHh = Math.max(0, Math.round(Number(ts.households) || 0));
            const siegeLostHh = Math.max(0, preSiegeHh - survivingHh);
            if (campaign) {
              this._payCampaignBounty(c);
              campaign.phase = 'disposition';
            }
            this.pendingConquest = {
              campaignId: campaign?.id || null,
              settlement: ts,
              preSiegeHouseholds: preSiegeHh,
              siegeLostHouseholds: siegeLostHh,
              survivingHouseholds: survivingHh,
            };
            this.sim.speed = 0;
            const disposition = this.sim.getCapitalRelocationPreview(ts.id, { capture: true }).city
              ? '可收附、迁宗立为主邑，或掳口；请核对各项战后处置。'
              : '请宗主在「纳为外姓附庸 / 破村掳口」间择一定夺！';
            this.sim.pushEvent(`【攻克【${ts.name}】 · 请择处置】守军已溃散归降（战前 ${preSiegeHh} 户 · 战损 -${siegeLostHh} 户 · 现存 ${survivingHh} 户）！${disposition}`);
            this.audio?.play('found');
          }
        } else if (defeatedRoamingBandit) {
          this.sim.resources.grain += capturedLoot.grain;
          this.sim.resources.wealth += capturedLoot.wealth;
          const capRes = this._awardRoamingBanditCaptives(defeatedRoamingBanditMen);
          const capNote = capRes.summary ? `，${capRes.summary}` : '';
          this.sim.pushEvent(`【剿灭游匪】缴回所掠粮 ${capturedLoot.grain}、财 ${capturedLoot.wealth}${capNote}。`);
          if (capRes.raw > 0) this.sim.emitToast?.(`剿灭游匪俘获 ${capRes.raw} 户隶农！`);
        } else if (defeatedBanditRaider) {
          this.sim.resources.wealth += 45;
          this.sim.applyPrestigeDelta(12, 'mid');
          this.sim.adjustSettlementRelScore('cap_jieyi', 10);
          this.sim.adjustSettlementRelScore('town_quwo', 10);
          this.sim.banditBountyActive = false;
          this.sim.emitToast?.('剿灭下山贼匪！获官府悬赏 +45 财货 · +12 威望 · +10 城镇好感！');
          this.sim.pushEvent(`【剿匪领赏】我军于【${c.prov.name}】击破【${c.enemy.name}】！解邑与曲沃发下悬赏：+45 财货 · +12 威望 · 城镇好感 +10！`);
          this.audio?.play('found');
        } else if (defeatedNomadRaider) {
          const nowDay = this.sim.totalDays || 1;
          if (defeatedNomadCampId) {
            const camp = (this.sim.nomadCamps || []).find((nc) => nc.id === defeatedNomadCampId);
            if (camp && typeof this.sim.recordFrontierNomadOutcome === 'function') {
              this.sim.recordFrontierNomadOutcome(this.sim.getNomadFrontierRegion(camp), { kind: 'repel', raidId: c.enemy?.id || `cb_${c.id}`, campId: camp.id });
            }
            if (camp) {
              camp.suppressedUntilDay = Math.max(camp.suppressedUntilDay || 0, nowDay + 90);
              if (clearedQuanrongCamp) {
                this.sim.releaseNomadRefugees(camp, camp.households || 0, '营寨被攻破');
                camp.troops = 0;
                camp.initialHostile = false;
                camp.cleared = true;
                this.sim.releaseClearedNomadCampTile?.(camp);
              } else if (!camp.cleared && !defeatedLeasedNomads) {
                camp.troops = Math.max(8, (camp.troops || 20) - Math.min(5, Math.max(1, (camp.troops || 20) - 8)));
              }
              if (camp.branch === 'quanrong') {
                const copper = clearedQuanrongCamp ? 8 + 2 * camp.tier : 8;
                this.sim.resources.copper += copper;
                this.sim.pushEvent(`【缴获关西兵戈】自${camp.name}缴获战马与青铜兵戈，入公仓 ${copper} 铜铁。`);
              }
            }
          }
          const coopTowns = [];
          for (const tId of ['cap_jieyi', 'town_quwo']) {
            const fac = tId === 'cap_jieyi' ? 'jieyi' : 'quwo';
            if (this.sim.isFactionHostile(fac)) continue;
            const hasActivePurge = this.actors.some((u) => (
              u.role === 'town_purge' && u.sourceSettlementId === tId && (!defeatedNomadCampId || u.targetCampId === defeatedNomadCampId)
            ));
            const fr = this.sim.townFrontierState?.[tId];
            if (hasActivePurge || (fr && (fr.threat || 0) >= 1 && (!defeatedNomadCampId || !fr.offendingCampId || fr.offendingCampId === defeatedNomadCampId))) {
              coopTowns.push(tId);
              if (fr) fr.threat = Math.max(0, (fr.threat || 0) - 2);
            }
          }
          if (coopTowns.length > 0) {
            this.sim.resources.wealth += 30;
            this.sim.applyPrestigeDelta(15, 'mid');
            for (const tId of coopTowns) this.sim.adjustSettlementRelScore(tId, 10);
            const tNames = coopTowns.map((id) => this.sim.settlementById.get(id)?.name || id).join('与');
            this.sim.emitToast?.(`协剿狄骑有功！获${tNames}厚赏 +30 财 · +15 威望 · 好感 +10！`);
            this.sim.pushEvent(`【协剿获赏】我军配合【${tNames}】截杀【${c.enemy.name}】！获赏 +30 财货 · +15 威望 · ${tNames}好感 +10！`);
          } else {
            this.sim.resources.wealth += 25;
            this.sim.applyPrestigeDelta(15, 'mid');
            this.sim.pushEvent(`【破狄夺马】我军于【${c.prov.name}】截破【${c.enemy.name}】！缴获 +25 财货，威望上升！`);
          }
          this.audio?.play('found');
        } else {
          this.sim.applyPrestigeDelta(20, 'mid');
          this.sim.resources.grain += 35;
          this.sim.pushEvent(`【战报大捷】我军于 ${c.prov.name} 击退 ${c.enemy.name}！获粮 +35，威望上升。`);
          this.audio?.play('found');
        }
        this.syncMobilizedLabor();
        return;
      }

      if (outcome === 'lose') {
        const mercParticipants = (c.playerUnits || [])
          .map((u) => this.actors.find((a) => a.id === u.id))
          .filter((a) => a && a.role === 'mercenary_raider');
        const hasPlayerRegular = (c.playerUnits || []).some((u) => {
          const a = this.actors.find((x) => x.id === u.id);
          return a && a.role === 'player_army';
        });
        this._distributeCombatUnitsAfterEnd(c, false);
        this._distributeEnemyUnitsAfterEnd(c);
        for (const mAct of mercParticipants) {
          const alive = (mAct.hp ?? 0) > 0;
          const outcomeKind = !alive ? 'wiped' : ((c.player?.morale ?? 0) <= 25 ? 'rout' : 'retreat');
          this._resolveMercCaptiveIntel(mAct, c.targetSettlement, outcomeKind, alive);
          if (alive) this._returnMercRaider(mAct);
          else this._removeActor(mAct.id);
        }
        this.syncMobilizedLabor();
        if (c.isVillageAttack && c.targetSettlement) {
          c.targetSettlement.preSiegeHouseholds = null;
          if (this.sim.isSettlementBelowCollapseThreshold(c.targetSettlement)) {
            this._checkSettlementCollapse(c.targetSettlement.id, '守军死战减员过半村落瓦解');
          }
        }
        if (campaign) this._endCampaignOrders('联军未能攻克目标。', campaign);
        if (!sponsor && (!c.mercSoloAssault || hasPlayerRegular)) this.sim.stability = Math.max(0, this.sim.stability - 8);
        this.sim.pushEvent(
          c.mercSoloAssault && !hasPlayerRegular
            ? `【雇骑强攻受挫】${c.player.name}未能攻克【${c.targetSettlement?.name || '目标'}】，余部退返北荒。`
            : (sponsor ? '【乡勇溃散】属邑部队战力不支，溃回村中。' : '【乡勇溃散】部队战力不支溃回村中，稳定度 -8！')
        );
      }
    }

    _serializeSingleCombat(c) {
      if (!c) return null;
      return {
        id: c.id || null,
        day: c.day,
        startedTotalDay: c.startedTotalDay || 1,
        provId: c.prov?.id || null,
        combatWidth: c.combatWidth || 50,
        playerId: c.player?.id || null,
        enemyId: c.enemy?.id || null,
        playerUnits: JSON.parse(JSON.stringify(c.playerUnits || [])),
        enemyUnits: JSON.parse(JSON.stringify(c.enemyUnits || [])),
        reinforcedUnitIds: [...(c.reinforcedUnitIds || [])],
        stance: c.stance === 'assault' ? 'steady' : (c.stance || 'steady'),
        assaultState: c.assaultState ? JSON.parse(JSON.stringify(c.assaultState)) : {
          player: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
          enemy: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
        },
        playerReserveMoraleRem: c.playerReserveMoraleRem || 0,
        enemyReserveMoraleRem: c.enemyReserveMoraleRem || 0,
        frontDamageRemainder: c.frontDamageRemainder || 0,
        backDamageRemainder: c.backDamageRemainder || 0,
        enemyFrontDamageRemainder: c.enemy.frontDamageRemainder || 0,
        enemyBackDamageRemainder: c.enemy.backDamageRemainder || 0,
        ambushTriggered: Boolean(c.ambushTriggered),
        surpriseTriggered: Boolean(c.surpriseTriggered),
        isVillageAttack: Boolean(c.isVillageAttack),
        mercSoloAssault: Boolean(c.mercSoloAssault),
        isVanguardSkirmish: Boolean(c.isVanguardSkirmish),
        historicalWarId: c.historicalWarId || null,
        campaignId: c.campaignId || null,
        targetSettlementId: c.targetSettlement?.id || null,
        preSiegeHouseholds: Number.isFinite(c.preSiegeHouseholds) ? c.preSiegeHouseholds : null,
        crossingMod: c.crossingMod ?? 1.0,
        crossingType: c.crossingType || null,
        crossingNote: c.crossingNote || '',
        totalPlayerKIA: c.totalPlayerKIA || 0,
        totalEnemyKIA: c.totalEnemyKIA || 0,
        activeCmd: c.activeCmd || null,
        cooldowns: { ...(c.cooldowns || {}) },
        logs: [...(c.logs || [])],
      };
    }

    _restoreSingleCombat(cs, idx = 0) {
      if (!cs || !cs.playerId || !cs.enemyId) return null;
      const player = this.actors.find((a) => a.id === cs.playerId && (a.hp ?? 0) > 0);
      const enemy = this.actors.find((a) => a.id === cs.enemyId && (a.hp ?? 0) > 0);
      const prov = cs.provId ? this.sim.provById.get(cs.provId) : null;
      if (!player || !enemy || !prov) return null;
      const tRow = this.sim.keyIndex[prov.combat_terrain_key] || this.sim.keyIndex.terr_plains;
      const targetSettlement = cs.targetSettlementId ? (this.sim.settlementById.get(cs.targetSettlementId) || null) : null;
      const id = cs.id || `cb_${++this._combatSeq}`;
      return this._bindCombatDamageRemainders({
        id,
        day: cs.day || 1,
        startedTotalDay: cs.startedTotalDay || 1,
        prov,
        historicalWarId: cs.historicalWarId || null,
        campaignId: cs.campaignId || null,
        tRow,
        combatWidth: cs.combatWidth || this.getCombatTerrainWidth(prov),
        player,
        enemy,
        playerUnits: Array.isArray(cs.playerUnits) && cs.playerUnits.length > 0
          ? JSON.parse(JSON.stringify(cs.playerUnits))
          : [{ id: player.id, name: player.name, contributeHp: player.hp, origMaxHp: player.maxHp || player.hp, isPrimary: true }],
        enemyUnits: Array.isArray(cs.enemyUnits) && cs.enemyUnits.length > 0
          ? JSON.parse(JSON.stringify(cs.enemyUnits))
          : [{ id: enemy.id, name: enemy.name, contributeHp: enemy.hp, origMaxHp: enemy.maxHp || enemy.hp, isPrimary: true }],
        reinforcedUnitIds: Array.isArray(cs.reinforcedUnitIds) ? [...cs.reinforcedUnitIds] : [player.id, enemy.id],
        stance: cs.stance === 'assault' ? 'steady' : (cs.stance || 'steady'),
        assaultState: cs.assaultState ? JSON.parse(JSON.stringify(cs.assaultState)) : {
          player: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
          enemy: { used: false, queued: false, initialFrontHp: null, initialTotalHp: null },
        },
        playerReserveMoraleRem: cs.playerReserveMoraleRem || 0,
        enemyReserveMoraleRem: cs.enemyReserveMoraleRem || 0,
        ambushTriggered: Boolean(cs.ambushTriggered),
        surpriseTriggered: Boolean(cs.surpriseTriggered),
        isVillageAttack: Boolean(cs.isVillageAttack),
        mercSoloAssault: Boolean(cs.mercSoloAssault),
        isVanguardSkirmish: Boolean(cs.isVanguardSkirmish),
        targetSettlement,
        preSiegeHouseholds: Number.isFinite(cs.preSiegeHouseholds) ? cs.preSiegeHouseholds : (Number.isFinite(targetSettlement?.preSiegeHouseholds) ? targetSettlement.preSiegeHouseholds : null),
        crossingMod: cs.crossingMod ?? 1.0,
        crossingType: cs.crossingType || null,
        crossingNote: cs.crossingNote || '',
        totalPlayerKIA: cs.totalPlayerKIA || 0,
        totalEnemyKIA: cs.totalEnemyKIA || 0,
        activeCmd: cs.activeCmd || null,
        cooldowns: { ...(cs.cooldowns || {}) },
        logs: [...(cs.logs || [])],
      }, cs);
    }

    exportActorsState() {
      const firstCombat = this.combats && this.combats.length > 0 ? this.combats[0] : null;
      const extraCombats = this.combats && this.combats.length > 1 ? this.combats.slice(1) : [];
      const th = this.pendingThreat;
      const pev = this.pendingProtectorEvent;
      const pq = this.pendingConquest;
      const pmv = this.pendingMajorVictory;
      return {
        geoVersion: this.sim?.meta?.geoVersion || 'v9_true_geo',
        expansionActorsInitialized: true,
        selectedActorId: this.selectedActorId,
        activeCommanderId: this.activeCommanderId || 'cmd_1',
        selectedCommanderId: this.selectedCommanderId ?? null,
        selectedCorpsId: this.selectedCorpsId ?? null,
        activeCorpsId: this.activeCorpsId || 'corps_levy_1',
        corpsLeaders: { ...(this.corpsLeaders || {}) },
        focusedCombatId: this.focusedCombatId || null,
        campaignSeq: this._campaignSeq,
        lastBorderAlertToastDay: this.lastBorderAlertToastDay ?? -100,
        campaign: this.campaign ? JSON.parse(JSON.stringify(this.campaign)) : null,
        autonomousCampaign: this.autonomousCampaign ? JSON.parse(JSON.stringify(this.autonomousCampaign)) : null,
        townPatrolRecovery: { ...(this.townPatrolRecovery || {}) },
        capitalEmergencies: JSON.parse(JSON.stringify(this.capitalEmergencies || {})),
        banditPurgeUntil: { ...this.banditPurgeUntil },
        combatSeq: this._combatSeq || 0,
        commanders: JSON.parse(JSON.stringify(this.commanders || [])),
        actors: JSON.parse(JSON.stringify(this.actors)),
        autoCaravanRestUntil: [...(this.autoCaravanRestUntil || [])],
        autoTradeStats: JSON.parse(JSON.stringify(this.autoTradeStats || { completedTrips: 0, totalGainByKey: {} })),
        autoTradeStatus: JSON.parse(JSON.stringify(this.autoTradeStatus || {})),
        combatState: firstCombat ? this._serializeSingleCombat(firstCombat) : null,
        extraCombatsState: extraCombats.map((cb) => this._serializeSingleCombat(cb)).filter(Boolean),
        pendingThreatState: th ? {
          settlementId: th.settlement?.id || null,
          enemyId: th.enemy?.id || null,
          dist: th.dist ?? 1,
          provId: th.prov?.id || null,
        } : null,
        pendingProtectorState: pev ? {
          settlementId: pev.settlement?.id || null,
          bribeWealth: pev.bribeWealth || 50,
        } : null,
        pendingConquestState: pq ? {
          campaignId: pq.campaignId || null,
          settlementId: pq.settlement?.id || null,
          preSiegeHouseholds: Number.isFinite(pq.preSiegeHouseholds) ? pq.preSiegeHouseholds : null,
          siegeLostHouseholds: Number.isFinite(pq.siegeLostHouseholds) ? pq.siegeLostHouseholds : null,
          survivingHouseholds: Number.isFinite(pq.survivingHouseholds) ? pq.survivingHouseholds : null,
        } : null,
        pendingMajorVictoryState: pmv ? {
          settlementId: pmv.settlement?.id || 'cap_jieyi',
          prestigeNet: pmv.prestigeNet || 0,
          saltGain: pmv.saltGain || 80,
          wealthGain: pmv.wealthGain || 180,
          grainGain: pmv.grainGain || 220,
        } : null,
      };
    }

    importActorsState(saved) {
      if (!saved || typeof saved !== 'object' || !Array.isArray(saved.actors)) return false;
      const migInfo = this.sim?._lastGeoMigrationInfo;
      const targetGeo = this.sim?.meta?.geoVersion || null;
      const isLegacyGeoMigration = Boolean(migInfo?.active && targetGeo && saved.geoVersion !== targetGeo);
      const actorIds = new Set();
      for (const a of saved.actors) {
        if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id) return false;
        if (actorIds.has(a.id)) return false;
        if (!isLegacyGeoMigration && !this.sim.provById.has(a.provId)) return false;
        if (a.path !== undefined) {
          if (!Array.isArray(a.path)) return false;
          if (!isLegacyGeoMigration) {
            for (const pid of a.path) {
              if (!this.sim.provById.has(pid)) return false;
            }
          }
        }
        actorIds.add(a.id);
      }

      const rawCombats = [];
      if (Array.isArray(saved.combatsState)) {
        rawCombats.push(...saved.combatsState);
      } else {
        if (saved.combatState) rawCombats.push(saved.combatState);
        if (Array.isArray(saved.extraCombatsState)) rawCombats.push(...saved.extraCombatsState);
      }
      if (!isLegacyGeoMigration) {
        for (const cs of rawCombats) {
          if (!cs || typeof cs !== 'object' || !cs.provId || !this.sim.provById.has(cs.provId)) return false;
          if (cs.playerId === cs.enemyId || !actorIds.has(cs.playerId) || !actorIds.has(cs.enemyId)) return false;
          if (cs.targetSettlementId && !this.sim.settlementById.has(cs.targetSettlementId)) return false;
        }
      }

      if (!isLegacyGeoMigration && saved.pendingThreatState) {
        const pt = saved.pendingThreatState;
        if (typeof pt !== 'object') return false;
        if (pt.provId !== undefined && pt.provId !== null && !this.sim.provById.has(pt.provId)) return false;
        if (pt.settlementId && !this.sim.settlementById.has(pt.settlementId)) return false;
        if (pt.enemyId && !actorIds.has(pt.enemyId)) return false;
      }
      if (saved.pendingProtectorState?.settlementId && !this.sim.settlementById.has(saved.pendingProtectorState.settlementId)) {
        return false;
      }
      if (saved.pendingConquestState?.settlementId && !this.sim.settlementById.has(saved.pendingConquestState.settlementId)) {
        return false;
      }
      if (saved.pendingMajorVictoryState?.settlementId && !this.sim.settlementById.has(saved.pendingMajorVictoryState.settlementId)) {
        return false;
      }

      if (!isLegacyGeoMigration && !this._validateCampaignSave(saved, actorIds, rawCombats)) return false;
      this._campaignSeq = saved.campaignSeq || 0;
      this.lastBorderAlertToastDay = saved.lastBorderAlertToastDay ?? -100;
      this.campaign = (!isLegacyGeoMigration && saved.campaign) ? JSON.parse(JSON.stringify(saved.campaign)) : null;
      this.autonomousCampaign = (!isLegacyGeoMigration && saved.autonomousCampaign) ? JSON.parse(JSON.stringify(saved.autonomousCampaign)) : null;
      this.townPatrolRecovery = (saved.townPatrolRecovery && typeof saved.townPatrolRecovery === 'object' && !Array.isArray(saved.townPatrolRecovery))
        ? { ...saved.townPatrolRecovery }
        : {};
      this.capitalEmergencies = (saved.capitalEmergencies && typeof saved.capitalEmergencies === 'object' && !Array.isArray(saved.capitalEmergencies))
        ? JSON.parse(JSON.stringify(saved.capitalEmergencies))
        : {};
      this.banditPurgeUntil = { ...(saved.banditPurgeUntil || {}) };
      this.actors = JSON.parse(JSON.stringify(saved.actors));
      for (const actor of this.actors) {
        if ((actor.role === 'mercenary_raider' || (actor.role === 'nomad_raider' && actor.nomadState === 'raiding'))
          && actor.targetSettlementUid == null) {
          actor.targetSettlementUid = this.sim.settlementById.get(actor.targetSettlementId)?.entityUid ?? null;
        }
      }
      if (isLegacyGeoMigration) {
        const fallbackPid = this.sim.settlementById.get(this.sim.playerSettlementId)?.anchor_id
          || this.sim.settlementById.get('cap_jieyi')?.anchor_id
          || 1;
        for (const a of this.actors) {
          a.path = [];
          a.stepProgress = 0;
          let mappedPid = null;
          if (a.sourceCampId && migInfo.campAnchors?.has(a.sourceCampId)) {
            mappedPid = migInfo.campAnchors.get(a.sourceCampId);
          } else if ((a.homeSettlementId || a.sourceSettlementId) && migInfo.settlementAnchors?.has(a.homeSettlementId || a.sourceSettlementId)) {
            mappedPid = migInfo.settlementAnchors.get(a.homeSettlementId || a.sourceSettlementId);
          } else if (a.faction === 'player' && this.sim.playerSettlementId) {
            mappedPid = this.sim.settlementById.get(this.sim.playerSettlementId)?.anchor_id || fallbackPid;
          } else if (migInfo.oldToNewTile?.has(a.provId)) {
            mappedPid = migInfo.oldToNewTile.get(a.provId);
          }
          if (!mappedPid || !this.sim.provById.get(mappedPid)?.passable) {
            mappedPid = fallbackPid;
          }
          a.provId = mappedPid;
          if (Array.isArray(a.patrolTargets)) {
            const remappedTargets = a.patrolTargets
              .map((tid) => migInfo.oldToNewTile?.get(tid) || (this.sim.provById.get(tid)?.passable ? tid : null))
              .filter(Boolean);
            a.patrolTargets = remappedTargets.length >= 2 ? [...new Set(remappedTargets)] : [mappedPid];
            a.patrolIdx = 0;
          }
        }
      }
      this.selectedActorId = (saved.selectedActorId && this.actors.some((a) => a.id === saved.selectedActorId))
        ? saved.selectedActorId
        : null;
      if (Array.isArray(saved.commanders) && saved.commanders.length >= 2) {
        this.commanders = JSON.parse(JSON.stringify(saved.commanders));
      } else {
        this.commanders = [
          { id: 'cmd_1', slot: 1, name: '家主亲领', title: '中军主将', icon: '⚔', unlocked: true, bonusAtk: 0.05 },
          { id: 'cmd_2', slot: 2, name: '偏师副将', title: '偏师统领', icon: '🛡', unlocked: false, officerName: null, bonusSpeed: 0.08 },
        ];
      }
      this.activeCommanderId = saved.activeCommanderId || 'cmd_1';
      this.selectedCommanderId = saved.selectedCommanderId !== undefined ? saved.selectedCommanderId : null;
      this.activeCorpsId = saved.activeCorpsId || 'corps_levy_1';
      this.selectedCorpsId = saved.selectedCorpsId !== undefined ? saved.selectedCorpsId : null;
      this.corpsLeaders = (saved.corpsLeaders && typeof saved.corpsLeaders === 'object' && !Array.isArray(saved.corpsLeaders))
        ? { ...saved.corpsLeaders }
        : {};
      this.syncCommanders();

      this.autoCaravanRestUntil = Array.isArray(saved.autoCaravanRestUntil) ? [...saved.autoCaravanRestUntil] : [];
      this.autoTradeStats = saved.autoTradeStats
        ? JSON.parse(JSON.stringify(saved.autoTradeStats))
        : { completedTrips: 0, totalGainByKey: {} };
      this.autoTradeStatus = (saved.autoTradeStatus && typeof saved.autoTradeStatus.text === 'string')
        ? JSON.parse(JSON.stringify(saved.autoTradeStatus))
        : { state: 'stopped', text: '行商未启用（0户）', activeCount: 0, targetCount: 0, restingCount: 0, standbyReason: '' };

      this._combatSeq = isLegacyGeoMigration ? 0 : (saved.combatSeq || rawCombats.length || 0);
      this.combats = [];
      if (!isLegacyGeoMigration) {
        for (let i = 0; i < rawCombats.length; i++) {
          const restored = this._restoreSingleCombat(rawCombats[i], i);
          if (restored) this.combats.push(restored);
        }
      }
      this.focusedCombatId = (saved.focusedCombatId && this.combats.some((c) => c.id === saved.focusedCombatId))
        ? saved.focusedCombatId
        : (this.combats[0]?.id || null);
      this.combatDrawerOpen = false;
      this.newCombatStartedToday = false;
      this.combatFloatTexts = [];
      if (this.combats.length === 0) {
        this._removeActorsWhere((a) => a.role === 'village_defender' || a.role === 'gate_garrison');
      }

      this.pendingThreat = null;
      if (!isLegacyGeoMigration && saved.pendingThreatState && saved.pendingThreatState.enemyId) {
        const pt = saved.pendingThreatState;
        const settlement = pt.settlementId ? this.sim.settlementById.get(pt.settlementId) : null;
        const enemy = this.actors.find((a) => a.id === pt.enemyId);
        const prov = pt.provId ? this.sim.provById.get(pt.provId) : null;
        if (settlement && enemy) {
          this.pendingThreat = { settlement, enemy, dist: pt.dist ?? 1, prov };
          this.sim.speed = 0;
        }
      }

      this.pendingProtectorEvent = null;
      if (saved.pendingProtectorState && saved.pendingProtectorState.settlementId) {
        const pp = saved.pendingProtectorState;
        const settlement = this.sim.settlementById.get(pp.settlementId);
        if (settlement && !settlement.is_reserved_slot) {
          this.pendingProtectorEvent = { settlement, bribeWealth: pp.bribeWealth || 50 };
          this.sim.speed = 0;
        }
      }

      this.pendingConquest = null;
      if (saved.pendingConquestState && saved.pendingConquestState.settlementId) {
        const pcq = saved.pendingConquestState;
        const settlement = this.sim.settlementById.get(pcq.settlementId);
        if (settlement && !settlement.is_reserved_slot) {
          const curHh = Math.max(0, Math.round(Number(settlement.households) || 0));
          const preHh = Number.isFinite(pcq.preSiegeHouseholds)
            ? pcq.preSiegeHouseholds
            : (Number.isFinite(settlement.preSiegeHouseholds) ? settlement.preSiegeHouseholds : curHh);
          const survHh = Number.isFinite(pcq.survivingHouseholds) ? pcq.survivingHouseholds : curHh;
          const lostHh = Number.isFinite(pcq.siegeLostHouseholds) ? pcq.siegeLostHouseholds : Math.max(0, preHh - survHh);
          this.pendingConquest = {
            settlement,
            campaignId: pcq.campaignId || null,
            preSiegeHouseholds: preHh,
            siegeLostHouseholds: lostHh,
            survivingHouseholds: survHh,
          };
          this.sim.speed = 0;
        }
      }

      this.pendingMajorVictory = null;
      if (saved.pendingMajorVictoryState && saved.pendingMajorVictoryState.settlementId) {
        const pmv = saved.pendingMajorVictoryState;
        const settlement = this.sim.settlementById.get(pmv.settlementId);
        if (settlement) {
          this.pendingMajorVictory = {
            settlement,
            prestigeNet: pmv.prestigeNet || 0,
            saltGain: pmv.saltGain || 80,
            wealthGain: pmv.wealthGain || 180,
            grainGain: pmv.grainGain || 220,
          };
          this.sim.speed = 0;
        }
      }

      this.syncPlayerReconUnits({ quiet: true });
      this.syncMobilizedLabor();
      for (const a of this.actors) {
        if (a.id === 'ai_di_raider') {
          a.name = '北岭游骑';
          if (!a.sourceCampId) a.sourceCampId = 'camp_22';
        }
        if (a.faction === 'player' && a.role === 'player_army') {
          a.corpsId = this._getDefaultCorpsIdForActor(a);
          a.orderStatusText = this.getActorOrderMeta(a).statusText;
        }
      }
      if (!saved.expansionActorsInitialized || isLegacyGeoMigration) this._ensureExpansionActorsOnce();
      // 兼容旧档：若 T5+ NPC 城邑未序列化 gateGarrisonHp，仅在缺字段时补齐留守初值，绝不重复造兵
      for (const spec of this._getAllStandingPatrolSpecs()) {
        const town = this.sim.settlementById.get(spec.townId);
        if (!town || town.is_reserved_slot || town.owner === 'player') continue;
        const plan = this._getTownPatrolDivisionPlan(town, this._computeStandingPatrolHp(town, spec), spec);
        if (!Number.isFinite(town.gateGarrisonMaxHp)) town.gateGarrisonMaxHp = plan.gateReserve;
        if (!Number.isFinite(town.gateGarrisonHp)) town.gateGarrisonHp = plan.gateReserve;
      }
      this._restoreRefugeeTerritories();
      if (isLegacyGeoMigration) {
        for (const a of this.actors) if (a.role === 'roaming_bandit') this._clearBanditOrder(a);
      }
      if (this.sim) this.sim._lastGeoMigrationInfo = null;
      this.sim.refreshVisibility(this.actors, this.getPlayerCombatVisionProvince());
      return true;
    }
  }

  return { ActorsManager };
})();
