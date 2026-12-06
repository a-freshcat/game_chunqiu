window.HedongWar = (() => {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const WAR_HISTORY_LIMIT = 100;
  const amounts = () => ({ losses: 0, inflicted: 0, grain: 0, wealth: 0, salt: 0, objectives: 0 });
  const historicalNames = { quwo: '晋（曲沃）', jin_yi: '晋（翼城）', jieyi: '解邑', state_yu: '虞', state_guo: '虢',
    state_geng: '耿', state_huo: '霍', state_wei: '魏', state_qin: '秦', state_zhou: '东周', state_liang: '梁', state_rui: '芮' };

  class WarLedger {
    constructor(sim, actors) {
      this.sim = sim;
      this.actors = actors;
      if (this.sim) {
        this.sim._warLedger = this;
        this.sim.warLedger = this;
      }
      this.reset();
    }

    reset(saved = null) {
      this.wars = Array.isArray(saved?.wars) ? clone(saved.wars) : [];
      this.sequence = Number.isSafeInteger(saved?.sequence) ? saved.sequence : 0;
      this.milestones = [];
      this.milestoneSequence = 0;
      this.archivedTruces = new Map();
      if (Array.isArray(saved?.archivedTruces)) {
        for (const record of saved.archivedTruces) {
          if (!Array.isArray(record)) continue;
          this._rememberArchivedTruce(record[0], record[1]);
        }
      }
      this.archivedHistoricalCampaigns = new Set(Array.isArray(saved?.archivedHistoricalCampaigns)
        ? saved.archivedHistoricalCampaigns.filter((key) => typeof key === 'string' && key.length) : []);
      this.trimWarHistory();
    }

    _rememberArchivedTruce(enemy, until) {
      if (typeof enemy !== 'string' || !enemy.length || !Number.isFinite(until) || until <= (this.sim?.totalDays || 0)) return;
      this.archivedTruces.set(enemy, Math.max(until, this.archivedTruces.get(enemy) || 0));
    }

    trimWarHistory() {
      const today = this.sim?.totalDays || 0;
      for (const [enemy, until] of this.archivedTruces) {
        if (until <= today) this.archivedTruces.delete(enemy);
      }
      const ended = this.wars.filter((war) => war.status === 'closed' || war.status === 'cancelled');
      if (ended.length <= WAR_HISTORY_LIMIT) return;
      const date = (war) => Number.isFinite(war.ended) ? war.ended : Number.isFinite(war.started) ? war.started : -Infinity;
      const serial = (war) => Number(/^war_(\d+)$/.exec(war.id || '')?.[1]) || 0;
      // Preserve list order in the ledger; use conclusion date (not declaration date) to decide what to discard.
      ended.sort((a, b) => (date(b) - date(a) || serial(b) - serial(a)));
      const overflow = new Set(ended.slice(WAR_HISTORY_LIMIT));
      for (const war of overflow) {
        this._rememberArchivedTruce(war.enemy, war.truceUntil);
        // Retain only the one-shot event key, not the report itself. Dynamic wars bypass openHistorical.
        if (!war.previousWarId && typeof war.campaignKey === 'string'
            && (war.warKind === 'historical' || /^HIST_/.test(war.campaignKey))) {
          this.archivedHistoricalCampaigns.add(war.campaignKey);
        }
      }
      this.wars = this.wars.filter((war) => !overflow.has(war));
    }

    export() {
      this.trimWarHistory();
      return clone({ wars: this.wars, sequence: this.sequence, archivedTruces: [...this.archivedTruces],
        archivedHistoricalCampaigns: [...this.archivedHistoricalCampaigns] });
    }

    recordMilestone(type, war) {
      const day = this.sim.totalDays;
      this.milestones.push({ id: ++this.milestoneSequence, warId: war.id, day, type });
      if (this.milestones.length > 32) this.milestones.shift();
      this.sim.flags.lastWarEventDay = day;
      this.sim.flags.lastWarEventType = type;
      if (type === 'peace' || type === 'conclude') this.trimWarHistory();
    }

    recordJinStrifeDeparture(army, yi) {
      const war = { id: 'war_' + ++this.sequence, observationOnly: true, observedArmyId: army.id,
        title: '曲沃伐翼', attacker: army.faction, started: this.sim.totalDays, status: 'active',
        participants: {}, targets: [{ id: yi.id, name: yi.name, state: 'pending' }], battles: [], talks: [] };
      this.wars.unshift(war);
      this.recordMilestone('mobilize', war);
    }

    updateJinStrifeObservations() {
      for (const war of this.wars) {
        if (!war.observationOnly || war.status !== 'active') continue;
        const army = this.actors.actors.find((a) => a.id === war.observedArmyId && a.hp > 0);
        if (army && army.strifeState !== 'returning') continue;
        war.status = 'closed';
        war.ended = this.sim.totalDays;
        const captured = this.sim.settlementById.get(war.targets[0].id)?.owner === war.attacker;
        war.targets[0].state = captured ? 'settled' : 'unsettled';
        war.targets[0].heldAtPeace = captured;
        war.talks.push({ day: war.ended, reason: captured ? '曲沃攻克翼城。' : '此次出兵结束，翼城未归曲沃。' });
        this.recordMilestone('conclude', war);
      }
    }

    name(faction) {
      if (faction === 'player') return this.sim.getPlayerStateName() || '我方宗社';
      if (historicalNames[faction]) return historicalNames[faction];
      return this.sim.settlements.find((s) => !s.is_reserved_slot && s.owner === faction && !s.protectorId)?.name
        || this.sim.settlementById.get(faction)?.name || faction;
    }

    opponent(target) {
      const ruler = this.sim.settlementById.get(target.suzerainSettlementId || target.protectorId);
      if (ruler && ruler.owner !== 'player' && ruler.owner !== 'neutral' && target.subType === 'direct') return ruler.owner;
      const escalation = this.sim.evaluateVillageAttackEscalation(target);
      return escalation.parentFaction || (target.owner === 'neutral' ? target.id : target.owner);
    }

    open(target, defending = null) {
      const enemy = this.opponent(target);
      let war = this.wars.find((item) => !item.campaignKey && !item.observationOnly && item.enemy === enemy && item.status === 'active');
      if (!war) {
        war = { id: 'war_' + ++this.sequence, enemy, name: this.name(enemy), status: 'active',
          started: this.sim.totalDays, participants: { player: amounts(), [enemy]: amounts() },
          targets: [], battles: [], talks: [] };
        this.wars.unshift(war);
        this.recordMilestone('declare', war);
      }
      const objective = defending || target;
      if (!war.targets.some((item) => item.id === objective.id)) {
        war.targets.push({ id: objective.id, name: objective.name, originalOwner: objective.owner });
      }
      return war;
    }

    find(id) { return this.wars.find((war) => war.id === id); }

    openNomadExpedition(expedition, camp, target) {
      const id = 'war_' + ++this.sequence;
      const defender = target.site?.owner || target.unit?.faction || 'neutral';
      const title = `${expedition.courtCall ? '王庭联军' : camp.name}攻${expedition.goal.name}`;
      const tribeUid = this.sim.getNomadTribeIdentity?.(camp)?.tribeUid || camp?.id || null;
      const war = { id, campaignKey: expedition.id, warKind: 'nomad_expedition', title,
        attacker: 'di_tribes', modeTag: '部落远征', status: 'active', phase: 'march', started: this.sim.totalDays,
        tribeUid, campId: camp?.id || null, allianceInvites: [],
        participants: { di_tribes: amounts(), [defender]: amounts() },
        targets: [{ id: expedition.goal.id, name: expedition.goal.name, defender, state: 'pending' }], battles: [], talks: [] };
      this.wars.unshift(war);
      this.recordMilestone('declare', war);
      return war;
    }

    closeNomadExpedition(warId, reason, victory) {
      const war = this.find(warId);
      if (!war || war.status !== 'active') return;
      war.status = 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
      war.targets[0].state = victory ? 'settled' : 'repelled';
      war.targets[0].heldAtPeace = false;
      war.talks.push({ day: war.ended, reason });
      this.sim.settlePlayerWarInvitationOutcome?.({ warId: war.id, expeditionId: war.campaignKey, victory: !victory });
      this.recordMilestone('conclude', war);
    }

    openNomadPunitiveCoalition(coalition) {
      if (!coalition) return null;
      const existing = this.wars.find((w) => w.coalitionId === coalition.id);
      if (existing) return existing;
      const id = 'war_' + ++this.sequence;
      const isFeudal = coalition.scope === 'feudal';
      const title = isFeudal
        ? `${coalition.convenerName}会诸侯讨伐${coalition.tribeName}`
        : `${coalition.convenerName}联军讨伐${coalition.tribeName}`;
      const war = {
        id,
        campaignKey: coalition.id,
        coalitionId: coalition.id,
        coalitionScope: coalition.scope,
        warKind: 'nomad_punitive',
        title,
        attacker: coalition.convenerPolity,
        modeTag: isFeudal ? '诸侯级联合讨伐' : '局部联合讨伐',
        status: 'active',
        phase: coalition.phase || 'scouting',
        started: this.sim.totalDays,
        tribeUid: coalition.tribeUid || null,
        targetCampId: coalition.targetCampId || null,
        rally: {
          provId: coalition.rallyProvId ?? null,
          name: coalition.rallyName || coalition.convenerName || '',
          deadlineDay: coalition.assemblyDeadlineDay ?? null,
        },
        allianceInvites: [],
        participants: { [coalition.convenerPolity]: amounts(), di_tribes: amounts() },
        targets: [{
          id: coalition.targetCampId || coalition.tribeUid || 'nomad_camp',
          name: coalition.tribeName || '蛮族主帐',
          defender: 'di_tribes',
          state: 'pending',
          isNomadCamp: true,
        }],
        battles: [],
        talks: [{
          day: this.sim.totalDays,
          reason: isFeudal
            ? `因【${coalition.victimTownName}】倾覆，【${coalition.convenerName}】牵头传檄诸侯，合兵讨伐【${coalition.tribeName}】。`
            : `因【${coalition.tribeName}】连番实掠【${coalition.victimTownName}】防区，【${coalition.convenerName}】邀约盟友/邻镇联合讨伐主帐。`,
        }],
        coalitionSummary: {
          scope: coalition.scope,
          phase: coalition.phase || 'scouting',
          convener: coalition.convenerPolity,
          convenerName: coalition.convenerName,
          victimTownName: coalition.victimTownName || '',
          tribeUid: coalition.tribeUid || null,
          tribeName: coalition.tribeName || '',
          rallyName: coalition.rallyName || '',
          outcome: null,
          outcomeReason: '',
        },
      };
      this.wars.unshift(war);
      this.recordMilestone('declare', war);
      return war;
    }

    upgradeNomadPunitiveCoalition(warId, coalition, reason = '') {
      const war = this.find(warId);
      if (!war || !coalition) return null;
      war.coalitionScope = 'feudal';
      war.modeTag = '诸侯级联合讨伐';
      war.title = `${coalition.convenerName}会诸侯讨伐${coalition.tribeName}`;
      if (war.coalitionSummary) {
        war.coalitionSummary.scope = 'feudal';
        war.coalitionSummary.upgradedFromLocal = true;
        war.coalitionSummary.victimTownName = coalition.victimTownName || war.coalitionSummary.victimTownName;
      }
      war.talks ||= [];
      war.talks.push({
        day: this.sim.totalDays,
        reason: reason || `因【${coalition.victimTownName}】倾覆，原局部讨伐联军就地升格为诸侯级联合讨伐，复用既有战役与集结进度。`,
      });
      return war;
    }

    recordWarAllianceInvite(warId, entry) {
      const war = this.find(warId);
      if (!war || !entry) return null;
      war.allianceInvites ||= [];
      const existing = war.allianceInvites.find((e) => (
        (entry.playerInviteId && e.playerInviteId === entry.playerInviteId)
        || (e.ally === entry.ally && (e.targetId || null) === (entry.targetId || null) && (e.missionRole || null) === (entry.missionRole || null))
      ));
      if (existing) {
        Object.assign(existing, entry);
        return existing;
      }
      war.allianceInvites.push({ ...entry });
      if (entry.status === 'accepted' && entry.ally) {
        war.participants ||= {};
        war.participants[entry.ally] ||= amounts();
      }
      return war.allianceInvites[war.allianceInvites.length - 1];
    }

    updateWarAllianceInvite(warId, allyPolity, patch = {}, matchFn = null) {
      const war = this.find(warId);
      if (!war || !Array.isArray(war.allianceInvites)) return null;
      const entry = war.allianceInvites.find((e) => (
        matchFn ? matchFn(e) : (e && e.ally === allyPolity)
      ));
      if (!entry) return null;
      Object.assign(entry, patch);
      return entry;
    }

    closeNomadPunitiveCoalition(warId, outcome, reason, summaryPatch = {}) {
      const war = this.find(warId);
      if (!war || (war.status !== 'active')) return;
      const cancelledOutcomes = new Set(['cancelled', 'insufficient_muster', 'camp_vanished', 'route_blocked', 'grain_shortage', 'capital_emergency']);
      const won = outcome === 'breached' || outcome === 'suppressed';
      war.status = cancelledOutcomes.has(outcome) ? 'cancelled' : 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
      if (war.targets?.[0]) {
        war.targets[0].state = won ? 'settled' : (war.status === 'cancelled' ? 'unsettled' : 'repelled');
        war.targets[0].heldAtPeace = won;
      }
      war.coalitionSummary = {
        ...(war.coalitionSummary || {}),
        ...summaryPatch,
        phase: 'settled',
        outcome,
        outcomeReason: reason || '',
      };
      war.talks ||= [];
      war.talks.push({ day: war.ended, reason: reason || '联合讨伐告结。' });
      this.sim.settlePlayerWarInvitationOutcome?.({ warId: war.id, coalitionId: war.coalitionId, victory: won });
      this.recordMilestone('conclude', war);
    }

    openHistorical(options) {
      const { campaignKey } = options;
      if (this.archivedHistoricalCampaigns.has(campaignKey) ||
          this.wars.some((war) => war.campaignKey === campaignKey && !war.previousWarId)) return null;
      return this._declareHistorical(options);
    }

    _declareHistorical({ campaignKey, title, attacker, originId, objectiveIds, passage, passageOwner, followUpId, previousWarId, twoArmies = false, allowAllianceRequests = false, modeTag = '史实基线', dispatch, keepCancelled = false, warKind = 'historical', claimType = 'annex', contestedSubjectId = null, allowPlayerTarget = false, defenderOverride = null }) {
      const origin = this.sim.settlementById.get(originId);
      const targets = [...new Set(objectiveIds)].flatMap((id) => {
        const s = this.sim.settlementById.get(id);
        if (!s || s.is_reserved_slot || s.owner === attacker) return [];
        if (!allowPlayerTarget && this.sim.getPolityKeyForSettlement(s) === 'player') return [];
        const dist = origin ? (this.actors.findPathAStar(origin.anchor_id, s.anchor_id, false, { maxExpand: 900 })?.length || 999) : 999;
        return [{ id, uid: s.entityUid, name: s.name, originalOwner: s.owner, dist,
          claimType, contestedSubjectId, allowPlayerTarget: Boolean(allowPlayerTarget),
          defender: defenderOverride || (id === 'v_maojin' && s.owner === 'state_yu' && /^HIST_65[58]_/.test(campaignKey)
            ? 'state_guo' : this.opponent(s)), state: 'pending' }];
      });
      if (!targets.length) return null;
      // 局势驱动行军次序：按当前地图实际可达距离由近及远排序
      if (targets.length > 1) targets.sort((a, b) => (a.dist || 999) - (b.dist || 999));
      const id = 'war_' + ++this.sequence;
      const war = { id, campaignKey, warKind, claimType, contestedSubjectId, title, attacker, originId, passage, passageOwner, followUpId, previousWarId,
        twoArmies: Boolean(twoArmies), modeTag, allowAllianceRequests: Boolean(allowAllianceRequests),
        status: 'active', phase: 'march', started: this.sim.totalDays, deadline: this.sim.totalDays + 220,
        armyId: 'historical_' + id, armyIds: [], allianceInvites: [],
        participants: { [attacker]: amounts() }, targets, battles: [], talks: [] };
      for (const target of targets) war.participants[target.defender] ||= amounts();
      if (dispatch && !dispatch(war, origin)) {
        if (!keepCancelled) return null;
        war.status = 'cancelled';
        war.phase = 'settled';
        war.ended = this.sim.totalDays;
        for (const target of targets) target.state = 'unsettled';
        war.talks.push({ day: war.ended, reason: '可用兵力或出征口粮不足，未能发兵。' });
      }
      this.wars.unshift(war);
      if (war.status === 'active') this.recordMilestone('declare', war);
      else this.trimWarHistory();
      return war;
    }

    hasActiveOffensiveExpansionWar(polityKey) {
      if (!polityKey) return false;
      return this.wars.some((w) => w.status === 'active'
        && w.attacker === polityKey
        && (w.warKind === 'expansion' || w.warKind === 'vassal_dispute' || w.campaignKey === 'HEGEMON_CHALLENGE'));
    }

    declareExpansionWar({ attacker, originId, objectiveIds, claimType = 'annex', contestedSubjectId = null, title = null, defenderOverride = null, allowPlayerTarget = false, dispatch = null, summonAllies = true, warKind = 'expansion' }) {
      if (!attacker || !originId || !Array.isArray(objectiveIds) || !objectiveIds.length) return null;
      if (this.hasActiveOffensiveExpansionWar(attacker)) return null;
      const firstSeat = this.sim.settlementById.get(objectiveIds[0]);
      const subjectSeat = contestedSubjectId ? this.sim.settlementById.get(contestedSubjectId) : null;
      const warTitle = title || (claimType === 'release_protection'
        ? `${this.name(attacker)}争${subjectSeat?.name || firstSeat?.name || '边邑'}庇护`
        : `${this.name(attacker)}伐${firstSeat?.name || '邻邑'}`);
      const war = this._declareHistorical({
        campaignKey: `AI_EXPANSION_${this.sequence + 1}`,
        warKind,
        claimType,
        contestedSubjectId,
        allowPlayerTarget,
        defenderOverride,
        title: warTitle,
        attacker,
        originId,
        objectiveIds,
        allowAllianceRequests: warKind !== 'vassal_dispute',
        modeTag: warKind === 'vassal_dispute' ? '附庸争端' : (claimType === 'release_protection' ? '争夺庇护' : '诸侯拓土'),
        dispatch,
      });
      if (war && war.status === 'active' && summonAllies) {
        this.evaluateHistoricalAllianceRequests(war);
      }
      return war;
    }

    considerHegemonChallenge() {
      const { incumbent, claimantKeys } = this.sim.ensureHegemonState();
      const defender = incumbent?.polityKey;
      const attacker = claimantKeys[0];
      if (!defender || !attacker || attacker === 'player' || defender === 'player'
        || !this.sim.hasHegemonWarClaim(attacker, defender)) return null;
      if (this.wars.some((war) => war.status === 'active'
        ? (war.participants[attacker] || war.participants[defender])
        : war.campaignKey === 'HEGEMON_CHALLENGE' && war.attacker === attacker
          && war.targets.some((target) => target.defender === defender)
          && this.sim.totalDays - war.ended < (this.sim.daysPerSeason || 90) * 4)) return null;
      const directSeats = (faction) => this.sim.settlements.filter((s) =>
        s.owner === faction && !s.is_reserved_slot && s.kind !== 'bandit');
      const origin = this.sim._selectPolityCapital(attacker, directSeats(attacker));
      const target = directSeats(defender).find((s) => s.id === incumbent.capitalId)
        || this.sim._selectPolityCapital(defender, directSeats(defender));
      if (!origin || !target || this.sim.getRoyalCapitalAttackBlock(target) || this.opponent(target) !== defender) return null;
      const route = this.actors.findPathAStar(origin.anchor_id, target.anchor_id, false);
      if (!route?.length && origin.anchor_id !== target.anchor_id) return null;
      const defense = this.actors._getSiegeGarrisonSpec(target).expectedHp;
      const maxMen = Math.max(125, Math.min(300, Math.ceil(defense * 1.5)));
      const title = `${this.name(attacker)}向${this.name(defender)}挑战霸位`;
      const war = this._declareHistorical({ campaignKey: 'HEGEMON_CHALLENGE', title, attacker,
        originId: origin.id, objectiveIds: [target.id], modeTag: '争霸宣称',
        dispatch: (entry) => this.actors.dispatchHistoricalArmy(entry, origin,
          { maxMen, minMen: Math.max(25, defense), name: `${this.name(attacker)}争霸军` }) });
      if (war) this.sim.pushEvent(`【争霸宣战】${title}，讨伐军向${target.name}进发。`);
      return war;
    }

    evaluateHistoricalAllianceRequests(war, opts = {}) {
      if (!war || war.status !== 'active') return [];
      const defenders = [...new Set(war.targets.map((t) => t.defender).filter((d) => d && d !== war.attacker))];
      const defenderSeats = war.targets
        .map((t) => ({ target: t, seat: this.sim.settlementById.get(t.id) }))
        .filter((x) => x.seat && !x.seat.is_reserved_slot);
      if (!defenderSeats.length) return [];

      // 候选求盟对象：优先已有正式同盟，其次周边非参战、非天子、非攻方、非玩家控制的独立城镇
      const isExpansionWar = war.warKind === 'expansion';
      const candidatePool = this.sim.settlements.filter((s) => (
        s && !s.is_reserved_slot && s.kind !== 'bandit'
        && (Number(s.tier) || 1) >= 4
        && s.owner !== war.attacker && s.owner !== 'state_zhou' && s.owner !== 'player'
        && !defenders.includes(s.owner)
        && (!isExpansionWar || defenders.some((d) => this.sim.arePolitiesAllied?.(s.owner, d))
          || ((defenderSeats[0]?.seat?.tier || 1) >= 4 && Number(this.sim.getPolityRelation?.(s.owner, war.attacker) ?? 0) <= -10))
      )).sort((a, b) => {
        const aAlly = defenders.some((d) => this.sim.arePolitiesAllied?.(a.owner, d)) ? 1 : 0;
        const bAlly = defenders.some((d) => this.sim.arePolitiesAllied?.(b.owner, d)) ? 1 : 0;
        return bAlly - aAlly;
      });
      const results = [];
      const forcedAllyId = opts.forceAllySettlementId || null;

      for (const allySeat of candidatePool) {
        if (results.length >= 2 && allySeat.id !== forcedAllyId) continue;
        const allyPolity = allySeat.owner;
        const targetEntry = defenderSeats[0];
        const targetSeat = targetEntry.seat;
        const path = this.actors.findPathAStar(allySeat.anchor_id, targetSeat.anchor_id, false, { maxExpand: 1200 });
        const reachable = Boolean(path && path.length > 0 && path.length <= 36);
        const stock = this.sim.ensureSettlementStock(allySeat);
        const availMen = Math.max(0, this.sim.getSettlementMaxArmyCap(allySeat) - this.actors.getDeployedMenForSettlement(allySeat.id));
        const busyInWar = this.wars.some((w) => w.id !== war.id && w.status === 'active' && w.participants?.[allyPolity]);
        const isFormalAlly = Boolean(this.sim.arePolitiesAllied?.(allyPolity, targetEntry.target.defender));
        const relWithAttacker = Number(this.sim.getPolityRelation?.(allyPolity, war.attacker) ?? 0);
        const relWithDefender = Number(this.sim.getPolityRelation?.(allyPolity, targetEntry.target.defender) ?? 0);
        const hostileToDefender = !isFormalAlly && relWithDefender <= -35;
        const sameJiClan = ['state_guo', 'state_yu', 'state_huo', 'state_wei', 'state_geng', 'state_rui', 'jieyi'].includes(allyPolity);
        const basis = isFormalAlly
          ? '履约援盟 · 同盟互助'
          : ((war.campaignKey === 'HIST_661_GENG_HUO_WEI' && sameJiClan) ? '沙盘推演 · 姬姓唇齿求盟' : '沙盘推演 · 局势邀约');

        let accepted = false;
        let reason = '';
        if (!reachable) {
          reason = '道路受阻或路途过远，无法派兵驰援。';
        } else if (busyInWar && !isFormalAlly) {
          reason = '自身正卷入战事，无暇分兵。';
        } else if (hostileToDefender) {
          reason = '与求援方素有嫌隙，拒绝出兵。';
        } else if (availMen < 25 || (stock.grain || 0) < 40) {
          reason = '兵力或存粮不足，婉拒出兵。';
        } else if (!isFormalAlly && relWithAttacker > 45 && allySeat.id !== forcedAllyId) {
          reason = '与攻方交好，不愿开罪强邻。';
        } else {
          accepted = true;
          reason = isFormalAlly ? '既结盟约，义当发兵驰援！' : '唇亡齿寒且兵粮尚足，应约发兵驰援！';
        }

        const invite = {
          day: this.sim.totalDays,
          requester: targetEntry.target.defender,
          requesterName: targetSeat.name,
          ally: allyPolity,
          allySettlementId: allySeat.id,
          allyName: allySeat.name,
          targetId: targetSeat.id,
          status: accepted ? 'accepted' : 'refused',
          basis,
          reason,
          dispatchedHp: 0,
        };
        if (accepted) {
          const aidArmy = this.actors.dispatchHistoricalAllyArmy?.(war, allySeat, targetSeat);
          if (aidArmy) {
            invite.dispatchedHp = aidArmy.hp;
            invite.armyId = aidArmy.id;
            war.participants[allyPolity] ||= amounts();
          } else {
            invite.status = 'refused';
            invite.reason = '临阵集结受挫，未能成行。';
          }
        }
        war.allianceInvites.push(invite);
        results.push(invite);
      }

      // 若受害守方与玩家已结正式同盟，向玩家发出可接受/拒绝/暂存待办的事件邀约（绝不代玩家派兵或扣粮）
      const primaryEntry = defenderSeats[0];
      const primaryDef = primaryEntry?.target?.defender;
      const primarySeat = primaryEntry?.seat;
      const playerSeat = this.sim.getPolityCapital?.('player');
      const playerIsFormalAlly = Boolean(
        !this.sim.spectatorMode
        && playerSeat && !playerSeat.is_reserved_slot
        && war.attacker !== 'player'
        && primaryDef && primaryDef !== 'player'
        && (this.sim.arePolitiesAllied?.('player', primaryDef)
          || defenderSeats.some((x) => this.sim.getNpcAlliance?.(x.seat.id)))
      );
      if (playerIsFormalAlly && !war.allianceInvites.some((e) => e.ally === 'player')) {
        const pinv = this.sim.queuePlayerWarInvitation?.({
          kind: 'ally_war',
          dedupKey: `ally_war::${war.id}::player`,
          warId: war.id,
          inviterPolity: primaryDef,
          inviterSeatId: primarySeat.id,
          inviterName: primarySeat.name,
          title: `盟邦【${primarySeat.name}】遭【${this.name(war.attacker)}】进犯求援`,
          reason: `与我方结盟的【${primarySeat.name}】正遭【${this.name(war.attacker)}】发兵攻伐（${war.title}），特遣使依约请援。`,
          targetName: primarySeat.name,
          targetProvId: primarySeat.anchor_id,
          replyDays: 18,
        });
        if (pinv) {
          const pEntry = {
            day: this.sim.totalDays,
            requester: primaryDef,
            requesterName: primarySeat.name,
            ally: 'player',
            allySettlementId: playerSeat.id,
            allyName: this.name('player'),
            targetId: primarySeat.id,
            status: 'pending',
            basis: '履约援盟 · 玩家抉择',
            reason: '已发参战邀约，待玩家裁决（接受后由玩家自主调兵）。',
            dispatchedHp: 0,
            playerInviteId: pinv.id,
          };
          war.allianceInvites.push(pEntry);
          results.push(pEntry);
        }
      }
      return results;
    }

    historicalTarget(target) {
      const s = this.sim.settlementById.get(target.id);
      if (!s || s.is_reserved_slot || s.entityUid !== target.uid || s.owner !== target.originalOwner) return null;
      if (!target.allowPlayerTarget && this.sim.getPolityKeyForSettlement(s) === 'player') return null;
      return s;
    }

    knownHistoricalWars() {
      return this.wars.filter((war) => (war.campaignKey || (this.sim.spectatorMode && war.observationOnly)) && (war.participants.player
        || (war.allianceInvites || []).some((inv) => inv.ally === 'player')
        || war.targets.some((target) => this.sim.isExplored(this.sim.settlementById.get(target.id)?.anchor_id))
        || ((war.warKind === 'nomad_expedition' || war.warKind === 'nomad_punitive') && (this.sim.spectatorMode || this.sim.isExplored(war.rally?.provId)))));
    }

    isVanguardDetachment(army, war = null) {
      if (!army) return false;
      if (army.expeditionRole === 'vanguard' || army.recruitedByAi === 'ordinary_ai_cavalry') return true;
      if (war && army.unitKey === 'unit_nomad' && army.id !== war.armyId) return true;
      return false;
    }

    _isMainExpeditionArmyViable(army, war = null) {
      if (!army || (army.hp || 0) < 8) return false;
      if (war?.warKind === 'expansion' && Number.isFinite(army.marchGrain) && army.marchGrain <= 0) return false;
      return true;
    }

    stepHistorical() {
      for (const war of this.wars.slice()) {
        if (!war.campaignKey || war.status !== 'active' || war.warKind === 'nomad_expedition' || war.warKind === 'nomad_punitive') continue;
        if (war.marchAfterDay > this.sim.totalDays) continue;
        const origin = this.sim.settlementById.get(war.originId);
        const armyIds = Array.isArray(war.armyIds) && war.armyIds.length > 0 ? war.armyIds : [war.armyId];
        const liveArmies = armyIds
          .map((aid) => this.actors.actors.find((a) => a.id === aid && (a.hp || 0) > 0))
          .filter(Boolean);
        const activeSieges = this.actors.combats.filter((c) => c.historicalWarId === war.id);
        if (war.warKind === 'vassal_dispute') {
          for (const combat of activeSieges) this.actors.joinVassalDisputeDefenders(combat);
        }

        // 拓土远征军行军每日按标准军粮折耗随军口粮（0.85粮/季 ≈ 0.0095粮/人/日）
        if (war.warKind === 'expansion') {
          for (const army of liveArmies) {
            if (Number.isFinite(army.marchGrain) && !this.actors.isActorInCombat(army.id)) {
              army.marchGrain = Math.max(0, Number((army.marchGrain - Math.max(1, army.hp || 0) * 0.0095).toFixed(3)));
            }
          }
        }

        const mainArmies = liveArmies.filter((a) => !this.isVanguardDetachment(a, war));
        const viableMainArmies = mainArmies.filter((a) => this._isMainExpeditionArmyViable(a, war));

        if (liveArmies.length === 0 && activeSieges.length === 0) {
          this._endHistorical(war, '军势已衰，按实际占领结算宣战目标。');
          continue;
        }
        if (war.warKind === 'expansion' && mainArmies.length > 0 && viableMainArmies.length === 0 && activeSieges.length === 0) {
          const grainDry = mainArmies.every((a) => Number.isFinite(a.marchGrain) && a.marchGrain <= 0);
          this._endHistorical(war, grainDry ? '主力随军余粮不足，撤军结束远征。' : '主力折损过甚，撤军结束远征。', liveArmies[0] || null);
          continue;
        }
        if (mainArmies.length === 0 && liveArmies.length > 0 && activeSieges.length === 0
          && liveArmies.every((a) => this.isVanguardDetachment(a, war) && a.vanguardSpentForTargetId)) {
          this._endHistorical(war, '主力已失，先遣余骑无力独克，结束远征。', liveArmies[0] || null);
          continue;
        }
        if (!origin || origin.is_reserved_slot || origin.owner !== war.attacker || this.sim.totalDays >= war.deadline) {
          if (activeSieges.length === 0) {
            this._endHistorical(war, '出征邑易手或道路久阻，结束征讨。', liveArmies[0] || null);
          }
          continue;
        }
        const pendingTargets = war.targets.filter((item) => item.state === 'pending');
        if (pendingTargets.length === 0) {
          if (activeSieges.length === 0) {
            this._endHistorical(war, '按实际占领结算宣战目标。', liveArmies[0] || null);
          }
          continue;
        }

        const claimedTargets = new Set(liveArmies.map((a) => a.assignedTargetId).filter((tid) => pendingTargets.some((t) => t.id === tid)));
        for (const army of liveArmies) {
          if (this.actors.isActorInCombat(army.id) || army.deployedInCombatId) continue;
          let target = pendingTargets.find((t) => t.id === army.assignedTargetId)
            || pendingTargets.find((t) => !claimedTargets.has(t.id))
            || pendingTargets[0];
          if (!target) continue;
          army.assignedTargetId = target.id;
          claimedTargets.add(target.id);

          const settlement = this.historicalTarget(target);
          if (!settlement) {
            target.state = 'changed';
            army.assignedTargetId = null;
            army.path = [];
            continue;
          }
          const waypoint = war.passage && this.sim.settlementById.get(war.passage);
          if (waypoint && !war.passed) {
            if (waypoint.is_reserved_slot || (waypoint.owner !== war.attacker && waypoint.owner !== war.passageOwner)) {
              this._endHistorical(war, '借道路口易主，晋军撤回。');
              break;
            }
            war.passed = army.provId === waypoint.anchor_id;
          }
          const goal = waypoint && !war.passed ? waypoint.anchor_id : settlement.anchor_id;
          const isVanguard = this.isVanguardDetachment(army, war);
          const leadMain = viableMainArmies.find((m) => m.id !== army.id) || mainArmies.find((m) => m.id !== army.id) || null;
          const existingCombat = this.actors.getCombatAtProv(goal);

          // 若先遣游骑已经在该目标外围受挫且主力尚在途，先退回靠拢主力；待主力开打正式攻城时再合流参战
          if (isVanguard && army.vanguardSpentForTargetId === target.id && leadMain
            && !(existingCombat && existingCombat.historicalWarId === war.id && !existingCombat.isVanguardSkirmish)) {
            if (army.provId !== leadMain.provId && army.path.at(-1) !== leadMain.provId) {
              army.path = this.actors.findPathAStar(army.provId, leadMain.provId);
            }
            continue;
          }

          if (army.provId !== goal) {
            if (army.path.at(-1) !== goal) army.path = this.actors.findPathAStar(army.provId, goal);
            // 远征/历史军队行军途经守方侦察网时，触发真实侦察、常备巡防截击与城邑征援评估
            if (goal === settlement.anchor_id && settlement.owner !== 'player') {
              this.actors._respondNpcVillageRaidThreat?.(army, settlement);
            }
            continue;
          }
          if (existingCombat) {
            if (existingCombat.historicalWarId === war.id) {
              if (this.actors._joinExistingCombat(existingCombat, army, true, war.id) && !isVanguard) {
                // 主力抵达加入先遣交战 -> 正式升级为全军主力攻城
                existingCombat.isVanguardSkirmish = false;
                war.phase = 'siege';
              }
            }
            continue;
          }
          const hasMainEnRoute = isVanguard && viableMainArmies.some((m) => m.id !== army.id && m.provId !== goal);
          if (this.actors.beginHistoricalSiege(army, settlement, war.id, target.defender, war.warKind === 'vassal_dispute', { isVanguardSkirmish: hasMainEnRoute })) {
            war.phase = hasMainEnRoute ? 'vanguard' : 'siege';
          }
        }
      }
    }

    finishHistoricalCombat(combat, outcome) {
      const war = this.find(combat.historicalWarId);
      const target = war?.targets.find((item) => item.id === combat.targetSettlement?.id && item.state === 'pending');
      if (!target) return;
      const armyIds = Array.isArray(war.armyIds) && war.armyIds.length > 0 ? war.armyIds : [war.armyId];
      const liveArmies = armyIds
        .map((aid) => this.actors.actors.find((a) => a.id === aid && (a.hp || 0) > 0))
        .filter(Boolean);
      const remainingMainArmies = liveArmies.filter((a) => !this.isVanguardDetachment(a, war));
      const anyActiveSiege = this.actors.combats.some((c) => c.historicalWarId === war.id && c.id !== combat.id);
      const battle = war.battles.find((entry) => entry.id === combat.id);

      // 先遣交战与正式攻城分开结算：先遣游骑败退只结算该队损失，不替在途主力判定攻坚失败或结束远征
      if (combat.isVanguardSkirmish && outcome !== 'win') {
        if (battle) {
          battle.engagementKind = 'vanguard';
          battle.disposition = '先遣失利';
        }
        war.phase = 'march';
        const viableMain = remainingMainArmies.filter((a) => this._isMainExpeditionArmyViable(a, war));
        const leadMain = viableMain[0] || remainingMainArmies[0] || null;
        for (const u of (combat.playerUnits || [])) {
          const act = this.actors.actors.find((a) => a.id === u.id && (a.hp || 0) > 0);
          if (act && this.isVanguardDetachment(act, war)) {
            act.vanguardSpentForTargetId = target.id;
            if (leadMain && act.provId !== leadMain.provId) {
              act.path = this.actors.findPathAStar(act.provId, leadMain.provId);
            }
          }
        }
        if (viableMain.length > 0 && this.sim.totalDays < war.deadline) {
          const mainMen = viableMain.reduce((sum, a) => sum + Math.max(0, Math.round(a.hp || 0)), 0);
          this.sim.pushEvent(`【先遣受挫】${war.title}先遣游骑于【${target.name}】外围交战失利（仅结算先遣队损失），主力 ${mainMen} 人兵粮犹足，仍在途继续推进！`);
          return;
        }
        target.state = 'repelled';
        if (!anyActiveSiege) {
          this._endHistorical(war, '先遣失利且主力兵粮不足或已逾限，结束远征。');
        }
        return;
      }

      target.state = outcome === 'win' && this.historicalTarget(target) ? 'occupied' : 'repelled';
      war.phase = 'march';
      if (target.state === 'occupied') {
        if (battle) battle.disposition = '占领';
        if (war.targets.length === 1 && !['expansion', 'vassal_dispute'].includes(war.warKind)) this._settleHistoricalTarget(war, target);
      } else if (battle) {
        battle.disposition = '攻坚受挫';
      }
      if (outcome !== 'win' && liveArmies.length === 0 && !anyActiveSiege) {
        this._endHistorical(war, '攻军败退，按实际占领结算。');
      } else if (!war.targets.some((item) => item.state === 'pending') && !anyActiveSiege) {
        this._endHistorical(war, '按实际占领结算宣战目标。', combat.player);
      }
    }

    _settleHistoricalTarget(war, target) {
      const s = this.historicalTarget(target);
      if (!s) {
        target.state = 'changed';
        return;
      }
      const origin = this.sim.settlementById.get(war.originId);
      if (!origin || origin.is_reserved_slot || origin.owner !== war.attacker) {
        target.state = 'changed';
        return;
      }
      if (target.claimType === 'release_protection') {
        const subj = this.sim.settlementById.get(target.contestedSubjectId || target.id);
        if (subj && !subj.is_reserved_slot) {
          subj.protectorId = null;
          subj.nominalProtectorUid = null;
          subj.nominalProtectorKey = null;
          subj.suzerainId = null;
          subj.suzerainSettlementId = null;
          subj.suzerainEntityUid = null;
          subj.isVassal = false;
          subj.tributeToPlayer = false;
          if (subj.owner !== 'neutral' && subj.tier <= 3) {
            subj.owner = 'neutral';
          }
          subj.subType = 'neutral';
          subj.affiliation = 'neutral';
          if ((origin.tier || 1) >= 4 && subj.owner === 'neutral' && (subj.tier || 1) <= 3) {
            this.sim._assignNominalProtection(subj, origin);
          }
          target.releasedProtection = true;
        }
        const score = war.participants[war.attacker];
        if (score) score.objectives++;
        target.state = 'settled';
        target.heldAtPeace = true;
        this.sim.dirtyTerritory = true;
        return;
      }
      s.owner = war.attacker;
      s.affiliation = war.attacker;
      s.protectorId = s.tier >= 3 ? null : origin.id;
      s.suzerainSettlementId = s.protectorId;
      s.suzerainEntityUid = s.protectorId ? origin.entityUid : null;
      s.subType = s.tier >= 3 ? 'town' : 'direct';
      s.relation = this.sim.isFactionHostile(war.attacker) ? 'hostile' : war.attacker;
      for (const id of s.tiles) {
        const tile = this.sim.provById.get(id);
        if (tile && tile.owner !== 'player') tile.owner = war.attacker;
      }
      this.actors.reassignTransferredPatrols([s.id], war.attacker);
      const winner = this.sim.ensureSettlementStock(origin);
      const loser = this.sim.ensureSettlementStock(s);
      const score = war.participants[war.attacker];
      for (const key of ['grain', 'wealth', 'salt']) {
        const gains = Math.floor((loser[key] || 0) * 0.15);
        loser[key] -= gains;
        winner[key] += gains;
        score[key] += gains;
      }
      score.objectives++;
      target.state = 'settled';
      target.heldAtPeace = true;
      this.sim.recordPolityConquest?.(war.attacker, s.id);
      this.sim.dirtyTerritory = true;
    }

    _endHistorical(war, reason, survivors = null) {
      if (war.status !== 'active') return;
      if (war.warKind === 'vassal_dispute') {
        this.endVassalDisputeWar(war, reason);
        return;
      }
      for (const target of war.targets) {
        if (target.state === 'occupied') this._settleHistoricalTarget(war, target);
        if (target.state === 'pending') target.state = 'unsettled';
      }
      war.status = 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
      if (war.warKind === 'expansion') {
        const dps = this.sim.daysPerSeason || 90;
        const baseSeasons = this.sim.aiExpansionConfig?.postWarCooldownSeasons ?? 4;
        for (const t of (war.targets || [])) {
          const outcome = t.heldAtPeace ? 'won' : 'repelled';
          if (typeof this.sim.recordExpansionWarOutcome === 'function') {
            this.sim.recordExpansionWarOutcome(war.attacker, t.defender, t.id, outcome);
          } else if (t.defender) {
            this.sim.setPolityTruce?.(war.attacker, t.defender, dps * baseSeasons);
          }
        }
      }
      this.recordMilestone('peace', war);
      war.talks.push({ day: war.ended, reason });
      if (war.campaignKey === 'HIST_658_BORROW_PATH_1') {
        this.sim.flags.yubanStage1Result = war.targets.some((target) => target.heldAtPeace) ? 'xiayang_taken' : 'repelled';
      }
      if (war.campaignKey === 'HIST_655_BORROW_PATH_2') {
        const guoWasTaken = war.targets.some((target) => target.id === 'town_guo' && target.heldAtPeace);
        const yuWasTaken = war.targets.some((target) => target.id === 'town_yu' && target.heldAtPeace);
        if (!war.previousWarId) this.sim.flags.yubanStage2Result = guoWasTaken ? 'guo_taken' : 'repelled';
        if (yuWasTaken) this.sim.flags.yubanStage2Result = 'guo_and_yu_taken';
        if (guoWasTaken) {
          this.sim.flags.yubanFerryOpen = true;
          if (this.sim.flags.yubanStage2Outcome === 'refugees') this.actors.spawnRefugeeBand();
        }
      }
      if (war.followUpId && war.targets.every((target) => target.heldAtPeace) && survivors?.hp > 0) {
        const next = this._declareHistorical({ campaignKey: war.campaignKey, title: '晋师转攻虞邑',
          attacker: war.attacker, originId: war.originId, objectiveIds: [war.followUpId], previousWarId: war.id });
        if (next) {
          next.armyId = survivors.id;
          next.marchAfterDay = this.sim.totalDays + 8;
          survivors.historicalWarId = next.id;
          survivors.morale = Math.max(85, survivors.morale);
          survivors.path = [];
          return;
        }
      }
      const armyIds = Array.isArray(war.armyIds) && war.armyIds.length > 0 ? war.armyIds : [war.armyId];
      for (const aid of armyIds) {
        const army = this.actors.actors.find((a) => a.id === aid);
        if (army) this.actors.finishHistoricalArmy(army, war.originId);
      }
      for (const allyArmy of this.actors.actors.filter((a) => a.role === 'historical_ally' && a.historicalWarId === war.id)) {
        this.actors.finishHistoricalArmy(allyArmy, allyArmy.sourceSettlementId);
      }
      this.sim.settlePlayerWarInvitationOutcome?.({
        warId: war.id,
        victory: !war.targets.some((t) => t.heldAtPeace),
      });

      // 历史战役正式结算后，检验在位霸主是否正式战败
      if (typeof this.sim.resolveHegemonWarOutcome === 'function') {
        const hasMerit = (polity, front) => war.battles.some((battle) => (battle.merit?.[front]?.[polity] || 0) > 0);
        const heldAny = war.targets.some((t) => t.heldAtPeace);
        const heldAll = war.targets.length > 0 && war.targets.every((t) => t.heldAtPeace);
        const defenders = [...new Set(war.targets.map((t) => t.defender).filter(Boolean))];
        const alliedToAttacker = Object.keys(war.participants || {}).filter((s) =>
          s !== war.attacker && s !== 'coalition' && hasMerit(s, 'attack')
        );
        if (heldAll) {
          for (const def of defenders) {
            this.sim.resolveHegemonWarOutcome(war, {
              winnerPolities: [war.attacker],
              loserPolity: def,
              meritAllies: alliedToAttacker,
              formalDefeat: true,
              actorsMgr: this.actors,
            });
          }
        } else if (!heldAny && defenders.length > 0) {
          const meritDefenders = defenders.filter((d) => hasMerit(d, 'defense') || war.participants[d]?.inflicted > 0);
          const defAllies = Object.keys(war.participants || {}).filter((s) =>
            s !== war.attacker && s !== 'coalition' && !defenders.includes(s)
            && (hasMerit(s, 'defense') || (war.participants[s]?.inflicted > 0
              && war.allianceInvites?.some((invite) => invite.ally === s && invite.status === 'accepted')))
          );
          if (meritDefenders.length > 0 || defAllies.length > 0) {
            this.sim.resolveHegemonWarOutcome(war, {
              winnerPolities: meritDefenders.length > 0 ? meritDefenders : defenders,
              loserPolity: war.attacker,
              meritAllies: defAllies,
              formalDefeat: true,
              actorsMgr: this.actors,
            });
          }
        }
      }
    }

    endVassalDisputeWar(war, reason) {
      if (war.status !== 'active' || war.warKind !== 'vassal_dispute') return;
      const target = war.targets[0];
      const dispute = this.sim.vassalDisputes[target.id];
      const restored = target.state === 'occupied' && dispute && this.sim.restoreDisputedProtection(dispute);
      if (restored) {
        target.state = 'settled';
        target.heldAtPeace = true;
        war.participants[war.attacker].objectives++;
        reason = `${target.name}失守，恢复旧宗主庇护。`;
      } else if (target.state === 'pending') {
        target.state = 'unsettled';
      }
      war.status = 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
      war.talks.push({ day: war.ended, reason });
      this.recordMilestone('peace', war);
      for (const army of this.actors.actors.filter((a) => war.armyIds.includes(a.id))) {
        this.actors.finishHistoricalArmy(army, war.originId);
      }
      if (dispute) this.sim.closeVassalDispute(dispute, reason);
    }

    supportHistorical(warId, targetId, ally) {
      const war = this.find(warId);
      const target = war?.targets.find((item) => item.id === targetId && item.state === 'pending');
      const s = target && this.historicalTarget(target);
      if (!war?.campaignKey || war.warKind === 'nomad_expedition' || war.status !== 'active' || !s || !this.sim.isExplored(s.anchor_id)
        || ![war.attacker, target.defender].includes(ally)) return { ok: false, message: '此战已无法加入。' };
      return this.actors.orderHistoricalSupport(war, s, ally === war.attacker, ally === war.attacker ? s : this.sim.settlementById.get(war.originId));
    }

    side(actor) {
      return actor?.alliedDeployment?.allyId || actor?.faction || null;
    }

    warForCombat(combat) {
      if (combat.isNpcNomadField) return combat.npcFieldWarId ? this.find(combat.npcFieldWarId) : null;
      if (combat.historicalWarId) return this.find(combat.historicalWarId);
      return this.wars.find((war) => war.status === 'active' &&
        !war.campaignKey && !war.observationOnly &&
        (war.targets.some((t) => t.id === combat.targetSettlement?.id)
          || (war.enemy !== 'neutral' && (war.enemy === combat.enemy?.faction
            || war.enemy === combat.enemy?.homeSettlementId))));
    }

    battle(combat) {
      const war = this.warForCombat(combat);
      if (!war) return null;
      let entry = war.battles.find((item) => item.id === combat.id);
      const isNew = !entry;
      if (!entry) {
        entry = { id: combat.id, day: this.sim.totalDays, place: combat.prov?.name || '野战',
          target: combat.targetSettlement?.id || null, participants: [], losses: {}, result: '交锋中' };
        war.battles.push(entry);
      }
      for (const unit of [...(combat.playerUnits || []), ...(combat.enemyUnits || [])]) {
        const actor = this.actors.actors.find((item) => item.id === unit.id);
        let side = this.side(actor) || unit.warFaction;
        if (side === 'neutral') {
          side = actor?.homeSettlementId || actor?.sourceSettlementId || combat.targetSettlement?.id || war.enemy || side;
        }
        if (!side) continue;
        unit.warFaction = side;
        if (!entry.participants.includes(side)) entry.participants.push(side);
        war.participants[side] ||= amounts();
      }
      if (isNew) this.onBattleObserved?.(combat, entry.result);
      return { war, entry };
    }

    loss(combat, side, unit, loss) {
      const battle = this.battle(combat);
      if (!battle || loss <= 0) return;
      const { war, entry } = battle;
      const victim = unit.warFaction || this.side(combat[side]) || war.enemy;
      war.participants[victim] ||= amounts();
      war.participants[victim].losses += loss;
      entry.losses[victim] = (entry.losses[victim] || 0) + loss;
      const opposingUnits = side === 'player' ? combat.enemyUnits : combat.playerUnits;
      const active = opposingUnits.filter((item) => item.warFaction && (item.liveHp ?? item.contributeHp) > 0);
      const sides = new Set(active.map((item) => item.warFaction));
      const credit = (polity, count) => {
        war.participants[polity] ||= amounts();
        war.participants[polity].inflicted += count;
        if (!war.campaignKey || polity === 'coalition' || count <= 0) return;
        entry.merit ||= { attack: {}, defense: {} };
        const front = entry.merit[side === 'enemy' ? 'attack' : 'defense'];
        front[polity] = (front[polity] || 0) + count;
      };
      if (war.campaignKey && sides.size > 1) {
        const hp = active.reduce((sum, item) => sum + (item.liveHp ?? item.contributeHp), 0);
        let cumulative = 0;
        let allocated = 0;
        for (const item of active) {
          cumulative += item.liveHp ?? item.contributeHp;
          const next = Math.floor(cumulative * loss / hp);
          credit(item.warFaction, next - allocated);
          allocated = next;
        }
        return;
      }
      const inflictor = sides.size === 1 ? [...sides][0] : (side === 'player' && war.enemy ? war.enemy : 'coalition');
      credit(inflictor, loss);
    }

    retreat(combat, lost) {
      const units = (combat.playerUnits || []).filter((unit) => (unit.liveHp || 0) > 0);
      let allocation = 0;
      const total = units.reduce((sum, unit) => sum + unit.liveHp, 0);
      let cumulative = 0;
      for (const unit of units) {
        cumulative += unit.liveHp;
        const share = Math.floor(cumulative * lost / total) - allocation;
        allocation += share;
        this.loss(combat, 'player', unit, share);
      }
      this.finishBattle(combat, '撤退');
    }

    finishBattle(combat, outcome) {
      const battle = this.battle(combat);
      if (!battle) return;
      battle.entry.result = { win: '击溃敌军', lose: '败退', mutual_wipe: '两败俱伤' }[outcome] || outcome;
      battle.entry.ended = this.sim.totalDays;
      this.onBattleObserved?.(combat, battle.entry.result);
      if (outcome === 'win' && battle.entry.target) {
        const attackers = [...new Set((combat.playerUnits || []).map((u) => u.warFaction).filter(Boolean))];
        battle.entry.claimant = attackers.length === 1 ? attackers[0] : 'coalition';
      }
    }

    capture(target, gains) {
      for (const war of this.wars) {
        if (war.campaignKey || war.status !== 'active' || !war.targets.some((item) => item.id === target.id)) continue;
        const tEntry = war.targets.find((item) => item.id === target.id);
        if (tEntry) {
          tEntry.state = target.is_reserved_slot ? 'razed' : 'settled';
        }
        const battle = [...war.battles].reverse().find((entry) => entry.target === target.id && entry.claimant && !entry.disposition);
        if (battle) {
          battle.disposition = target.is_reserved_slot ? '夷平' : '收附';
          war.participants[battle.claimant] ||= amounts();
          const stats = war.participants[battle.claimant];
          for (const key of ['grain', 'wealth', 'salt']) stats[key] += Math.max(0, Number(gains[key]) || 0);
          stats.objectives += 1;
        }
        this.tryAutoCloseDefeatedWar(war);
      }
    }

    _enemyStillExists(war) {
      if (!war || !war.enemy) return false;
      const byId = this.sim.settlementById.get(war.enemy);
      const hasSettlement = byId
        ? (!byId.is_reserved_slot && !['player', 'companion'].includes(byId.owner))
        : this.sim.settlements.some((s) => !s.is_reserved_slot && s.owner === war.enemy);
      if (hasSettlement) return true;
      const hasArmy = this.actors.actors.some((a) => a.hp > 0
        && ['patrol', 'hostile', 'war_reinforcement', 'town_purge'].includes(a.role)
        && (a.faction === war.enemy || a.homeSettlementId === war.enemy || a.sourceSettlementId === war.enemy));
      return hasArmy;
    }

    tryAutoCloseDefeatedWar(war) {
      if (!war || war.campaignKey || war.observationOnly || war.status !== 'active') return false;
      if (this.actors.combats.some((combat) => this.warForCombat(combat) === war)) return false;
      if (this.actors.pendingConquest && war.targets.some((t) => t.id === this.actors.pendingConquest.settlement?.id)) return false;
      const allResolved = war.targets.length > 0 && war.targets.every((t) => {
        const cur = this.sim.settlementById.get(t.id);
        return this.controlled(t) || t.state === 'razed' || Boolean(cur?.is_reserved_slot);
      });
      if (!allResolved || this._enemyStillExists(war)) return false;
      const allRazed = war.targets.every((t) => {
        const cur = this.sim.settlementById.get(t.id);
        return t.state === 'razed' || Boolean(cur?.is_reserved_slot);
      });
      war.status = 'closed';
      war.ended = this.sim.totalDays;
      for (const t of war.targets) {
        const cur = this.sim.settlementById.get(t.id);
        const razed = t.state === 'razed' || Boolean(cur?.is_reserved_slot);
        t.state = razed ? 'razed' : (this.controlled(t) ? 'settled' : 'unsettled');
        t.heldAtPeace = this.controlled(t);
      }
      const reason = allRazed ? '敌方聚落已被夷平剿灭，战事告结。' : '敌方势力已悉数平定，战事告结。';
      war.talks.push({ day: war.ended, accepted: true, reason });
      for (const target of this.sim.settlements) {
        if (target.owner !== war.enemy && !war.targets.some((entry) => entry.id === target.id)) continue;
        this.sim.hostileSettlementIds.delete(target.id);
        if (target.relation === 'hostile') target.relation = 'neutral';
        delete this.sim.playerOffensiveWars[target.id];
        for (const pact of Object.values(this.sim.npcAlliances)) if (pact?.wars) delete pact.wars[target.id];
      }
      if (this.sim.diplomacy[war.enemy] === 'hostile') this.sim.diplomacy[war.enemy] = 'neutral';
      this.recordMilestone('peace', war);
      return true;
    }

    controlled(target) {
      const current = this.sim.settlementById.get(target.id);
      return Boolean(current && !current.is_reserved_slot && ['player', 'companion'].includes(current.owner));
    }

    peaceQuote(war) {
      const targetsHeld = war.targets.filter((target) => this.controlled(target)).length;
      const opposing = this.actors.actors.filter((a) => a.faction === war.enemy && a.hp > 0
        && ['patrol', 'hostile', 'war_reinforcement'].includes(a.role))
        .reduce((sum, a) => sum + a.hp, 0);
      const friendly = this.actors.actors.filter((a) => ['player', 'companion'].includes(a.faction) && a.hp > 0
        && ['player_army', 'companion_army'].includes(a.role))
        .reduce((sum, a) => sum + a.hp, 0);
      const losses = war.participants[war.enemy]?.losses || 0;
      const counter = opposing >= 12 && opposing > Math.max(8, friendly * 0.24) && losses < opposing;
      if (targetsHeld && counter) return { accepted: false, reason: '宗主仍有兵力反攻，拒绝承认当前战果。' };
      if (!targetsHeld && opposing > friendly * 1.25) return { accepted: false, reason: '对方认为战事仍占上风，拒绝按现状停战。' };
      return { accepted: true, reason: losses > 0 ? '双方战损已现，对方同意按当前战果停战。' : '对方接受按当前战果停战。' };
    }

    negotiate(id, surrender = false) {
      const war = this.find(id);
      if (!war || war.campaignKey || war.status !== 'active') return { ok: false, message: '这场战争无法由我方直接议和。' };
      if (this.actors.combats.some((combat) => this.warForCombat(combat) === war) || this.actors.pendingConquest) {
        return { ok: false, message: '请先完成正在进行的交战和攻克处置。' };
      }
      const quote = surrender ? { accepted: true, reason: '我方认输，双方停战。' } : this.peaceQuote(war);
      war.talks.push({ day: this.sim.totalDays, ...quote, surrender });
      if (!quote.accepted) return { ok: true, ...quote, message: quote.reason };
      war.status = 'closed';
      war.ended = this.sim.totalDays;
      war.targets.forEach((target) => { target.heldAtPeace = this.controlled(target); });
      const performed = (side) => {
        const scores = war.participants[side];
        return Boolean(scores && (scores.inflicted || scores.grain || scores.wealth || scores.salt || scores.objectives));
      };
      war.sharedVictory = !surrender && war.targets.length > 0 && war.targets.every((target) => target.heldAtPeace)
        && performed('player') && performed('companion');
      war.truceUntil = this.sim.totalDays + (this.sim.daysPerSeason || 90) * 4;
      for (const target of this.sim.settlements) {
        if (target.owner !== war.enemy && !war.targets.some((entry) => entry.id === target.id)) continue;
        this.sim.hostileSettlementIds.delete(target.id);
        if (target.relation === 'hostile') target.relation = 'neutral';
        delete this.sim.playerOffensiveWars[target.id];
        for (const pact of Object.values(this.sim.npcAlliances)) if (pact?.wars) delete pact.wars[target.id];
      }
      if (this.sim.diplomacy[war.enemy] === 'hostile') this.sim.diplomacy[war.enemy] = 'neutral';
      for (const actor of this.actors.actors) {
        if (actor.faction === war.enemy && ['hostile', 'war_reinforcement'].includes(actor.role)) {
          actor.role = 'patrol';
          actor.targetSettlementId = null;
          actor.targetActorId = null;
          actor.path = [];
        }
        if (war.targets.some((target) => target.id === actor.targetAttackSettlementId)) {
          actor.targetAttackSettlementId = null;
          actor.path = [];
        }
      }
      this.sim.dirtyTerritory = true;
      this.sim.pushEvent('【和谈】' + quote.reason + (war.sharedVictory ? ' 盟军共同胜利。' : ''));
      if (typeof this.sim.resolveHegemonWarOutcome === 'function') {
        const hasMerit = (side) => {
          const sc = war.participants?.[side];
          return Boolean(sc && ((sc.inflicted || 0) > 0 || (sc.objectives || 0) > 0));
        };
        const heldAllTargets = war.targets.length > 0 && war.targets.every((t) => t.heldAtPeace);
        if (surrender) {
          const enemyAllies = Object.keys(war.participants || {}).filter((s) =>
            s !== 'player' && s !== war.enemy && s !== 'coalition' && hasMerit(s)
          );
          this.sim.resolveHegemonWarOutcome(war, {
            winnerPolities: [war.enemy],
            loserPolity: 'player',
            meritAllies: enemyAllies,
            formalDefeat: true,
            actorsMgr: this.actors,
          });
        } else if (heldAllTargets) {
          const playerAllies = Object.keys(war.participants || {}).filter((s) =>
            s !== 'player' && s !== war.enemy && s !== 'coalition' && hasMerit(s)
          );
          this.sim.resolveHegemonWarOutcome(war, {
            winnerPolities: ['player'],
            loserPolity: war.enemy,
            meritAllies: playerAllies,
            formalDefeat: true,
            actorsMgr: this.actors,
          });
        }
      }
      this.recordMilestone('peace', war);
      return { ok: true, ...quote, sharedVictory: war.sharedVictory, message: quote.reason };
    }

    truceDays(target) {
      if (!target || target.owner === 'player') return 0;
      const side = this.opponent(target);
      return this.wars.reduce((days, war) => Math.max(days, war.enemy === side
        ? (war.truceUntil || 0) - this.sim.totalDays : 0),
      Math.max(0, (this.archivedTruces.get(side) || 0) - this.sim.totalDays));
    }

    view() {
      for (const war of this.wars) {
        if (!war.campaignKey && !war.observationOnly && war.status === 'active') {
          this.tryAutoCloseDefeatedWar(war);
        }
      }
      return this.wars.flatMap((war) => {
        if (war.observationOnly && !this.sim.spectatorMode) return [];
        const isNomadCoalitionWar = war.warKind === 'nomad_punitive' || war.warKind === 'nomad_expedition';
        const playerInvolved = Boolean(war.participants?.player || (war.allianceInvites || []).some((inv) => inv.ally === 'player'));
        const show = (target) => !war.campaignKey || playerInvolved || this.sim.spectatorMode
          || this.sim.isExplored(this.sim.settlementById.get(target.id)?.anchor_id)
          || (isNomadCoalitionWar && (this.sim.isExplored(war.rally?.provId)
            || this.sim.isExplored(this.sim.nomadCamps?.find((c) => c.id === target.id)?.anchor_id)));
        const targets = war.targets.filter(show);
        if (war.campaignKey && !targets.length) return [];
        const fullReport = !war.campaignKey || isNomadCoalitionWar || targets.length === war.targets.length;
        return [{ ...clone(war), participants: fullReport ? Object.entries(war.participants).map(([id, value]) =>
          ({ id, name: id === 'coalition' ? '联军共同战果' : this.name(id), ...value })) : [],
        allianceInvites: isNomadCoalitionWar
          ? clone(war.allianceInvites || [])
          : (war.allianceInvites || []).filter((invite) => targets.some((target) => target.targetId === invite.targetId || target.id === invite.targetId)),
        battles: isNomadCoalitionWar
          ? clone(war.battles || [])
          : war.battles.filter((battle) => !war.campaignKey || targets.some((target) => target.id === battle.target)),
        targets: targets.map((target) => {
          const cur = this.sim.settlementById.get(target.id);
          const razed = !war.campaignKey && (target.state === 'razed' || Boolean(cur?.is_reserved_slot));
          return {
            ...target,
            state: razed ? 'razed' : target.state,
            held: target.heldAtPeace ?? (war.campaignKey ? target.state === 'occupied' : this.controlled(target)),
          };
        }) }];
      });
    }
  }

  return { WarLedger };
})();
