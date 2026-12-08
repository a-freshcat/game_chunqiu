window.HedongWar = (() => {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const WAR_HISTORY_LIMIT = 100;
  const amounts = () => ({ losses: 0, inflicted: 0, grain: 0, wealth: 0, salt: 0, objectives: 0 });
  const historicalNames = { quwo: '曲沃', jin_yi: '晋（翼城）', jieyi: '解邑', state_yu: '虞', state_guo: '虢',
    state_geng: '耿', state_huo: '霍', state_wei: '魏', state_qin: '秦', state_zhou: '东周', state_liang: '梁', state_rui: '芮' };

  /**
   * 历史战役共用字段配置表（试点）：
   * 统一声明年份、季节窗口、出兵邑、目标、常见前置条件与标准出兵规格；
   * 单路标准战役可直接走 `_openConfiguredCampaign(campaignKey)`，
   * 具有独立状态机/多路会师/特殊结算的战役（如前718王师介入与复立、前708双军围魏、前679克晋册命）
   * 通过 `getHistoricalCampaignSpec(campaignKey)` 复用共用字段并保留专用处理。
   */
  const HISTORICAL_CAMPAIGN_TABLE = Object.freeze({
    HIST_709_XINGTING: Object.freeze({
      campaignKey: 'HIST_709_XINGTING',
      yearBce: 709,
      warKind: 'yi709_field',
      title: '曲沃武公伐翼 · 陉庭野战',
      attacker: 'quwo',
      originId: 'town_quwo',
      objectiveIds: Object.freeze(['cap_yi']),
      defenderOverride: 'jin_yi',
      customHandler: '_openYi709FieldBattle',
      source: '《左传·桓公三年》',
    }),
    HIST_708_QIN_INVADES_RUI: Object.freeze({
      campaignKey: 'HIST_708_QIN_INVADES_RUI',
      yearBce: 708,
      seasonIndex: 2,
      warKind: 'qin_708_rui',
      title: '前708年秋 · 秦侵芮',
      attacker: 'state_qin',
      originId: 'town_qin_border',
      originFallbackPolity: 'state_qin',
      objectiveIds: Object.freeze(['town_rui']),
      defenderOverride: 'state_rui',
      requirePath: true,
      trackMarchGrain: true,
      noAnnex: true,
      keepCancelled: true,
      dispatchSpec: Object.freeze({
        maxMen: 160,
        minMen: 16,
        ignoreCooldown: true,
        fundedRationsPerMan: 1.0,
        name: '彭衙秦侵芮军',
      }),
      source: '《左传·桓公四年》',
    }),
    HIST_708_ZHOU_QIN_SIEGE_WEI: Object.freeze({
      campaignKey: 'HIST_708_ZHOU_QIN_SIEGE_WEI',
      yearBce: 708,
      minSeasonIndex: 3,
      warKind: 'zhou_qin_708_wei',
      title: '王师、秦师围魏',
      attacker: 'state_zhou',
      originId: 'cap_luoyi',
      coAttacker: Object.freeze({
        polity: 'state_qin',
        originId: 'town_qin_border',
        originFallbackPolity: 'state_qin',
        dispatchSpec: Object.freeze({
          maxMen: 220,
          minMen: 20,
          ignoreCooldown: true,
          fundedRationsPerMan: 1.25,
          name: '秦师伐魏军',
        }),
      }),
      objectiveIds: Object.freeze(['town_wei']),
      defenderOverride: 'state_wei',
      requiredFlag: Object.freeze({ path: 'ruiBoWan.status', equals: 'exiled_in_wei' }),
      trackMarchGrain: true,
      noAnnex: true,
      keepCancelled: true,
      dispatchSpec: Object.freeze({
        maxMen: 900,
        minMen: 25,
        ignoreCooldown: true,
        fundedRationsPerMan: 1.65,
        name: '洛邑王师',
      }),
      customHandler: '_openZhouQin708SiegeWei',
      source: '《左传·桓公四年》',
    }),
    HIST_703_COALITION_ATTACKS_QUWO: Object.freeze({
      campaignKey: 'HIST_703_COALITION_ATTACKS_QUWO',
      yearBce: 703,
      minSeasonIndex: 2,
      warKind: 'guo703_coalition',
      title: '虢率芮、梁、荀、贾伐曲沃',
      attacker: 'state_guo',
      originId: 'town_guo',
      objectiveIds: Object.freeze(['town_quwo']),
      defenderOverride: 'quwo',
      customHandler: '_openGuo703Coalition',
      source: '《左传·桓公九年》',
    }),
    HIST_702_ZHOU_ATTACKS_GUO: Object.freeze({
      campaignKey: 'HIST_702_ZHOU_ATTACKS_GUO',
      yearBce: 702,
      warKind: 'zhou702_guo',
      title: '王师伐虢',
      attacker: 'state_zhou',
      originId: 'cap_luoyi',
      objectiveIds: Object.freeze(['town_guo']),
      defenderOverride: 'state_guo',
      customHandler: '_openZhou702War',
      source: '《左传·桓公十年》',
    }),
    HIST_679_QUWO_FINAL_CAMPAIGN: Object.freeze({
      campaignKey: 'HIST_679_QUWO_FINAL_CAMPAIGN',
      yearBce: 679,
      minSeasonIndex: 1,
      warKind: 'jin679_conquest',
      title: '曲沃武公再举 · 克晋',
      attacker: 'quwo',
      originId: 'town_quwo',
      objectiveIds: Object.freeze(['cap_yi']),
      defenderOverride: 'jin_yi',
      dispatchSpec: Object.freeze({
        maxMen: 2400,
        minMen: 40,
        fundedRationsPerMan: 1.2,
        ignoreCooldown: true,
        name: '曲沃武公征晋军',
        commanderName: '曲沃武公',
        commanderMorale: 8,
      }),
      customHandler: 'openJin679Conquest',
      source: '《左传·庄公十六年》',
    }),
    HIST_661_GENG_HUO_WEI: Object.freeze({
      campaignKey: 'HIST_661_GENG_HUO_WEI',
      yearBce: 661,
      minSeasonIndex: 3,
      warKind: 'historical',
      title: '晋献公灭耿、霍、魏',
      attacker: 'jin_yi',
      originId: 'cap_yi',
      objectiveIds: Object.freeze(['town_geng', 'town_huo', 'town_wei']),
      customHandler: '_concludeJin661GengHuoWei',
      source: '《左传·闵公元年》',
    }),
  });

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
        campaignTimeline: [{ day: this.sim.totalDays, stage: 'march', text: `曲沃发兵 ${army.hp} 人，向翼城行军。` }],
        participants: {}, targets: [{ id: yi.id, name: yi.name, state: 'pending' }], battles: [], talks: [] };
      this.wars.unshift(war);
      this.recordMilestone('mobilize', war);
    }

    recordJinStrifeStage(army, stage, text) {
      const war = this.wars.find(w => w.observationOnly && w.status === 'active' && w.observedArmyId === army?.id);
      if (!war) return;
      const events = war.campaignTimeline ||= [];
      if (events.some(e => e.stage === stage)) return;
      events.push({day:this.sim.totalDays,stage,text});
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
        const timeline = war.campaignTimeline || [];
        const actualOutcome = timeline.find(e => ['relieved','playerRelief','restored','captured','withdrawn'].includes(e.stage));
        war.talks.push({ day: war.ended, reason: actualOutcome?.text || (captured ? '曲沃攻克翼城。' : '此次出兵结束，翼城未归曲沃。') });
        this.recordMilestone('conclude', war);
      }
    }

    name(faction) {
      if (faction === 'player') return this.sim.getPlayerStateName() || '我方宗社';
      if (faction === 'quwo') return this.sim.getQuwoPolityName?.() || '曲沃';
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
        attacker: 'di_tribes', modeTag: expedition.courtRecoveryRaid ? '王庭强劫掠' : '部落远征', status: 'active', phase: 'march', started: this.sim.totalDays,
        tribeUid, campId: camp?.id || null, allianceInvites: [],
        participants: { di_tribes: amounts(), [defender]: amounts() },
        targets: [{ id: expedition.goal.id, name: expedition.goal.name, defender, state: 'pending' }], battles: [], talks: [] };
      this.wars.unshift(war);
      this.recordMilestone('declare', war);
      return war;
    }

    recordNomadSack(warId, combatId, result) {
      const war = this.find(warId);
      const battle = war?.battles?.find(b => b.id === combatId);
      if (!battle || battle.raidSack) return;
      battle.raidSack = { grain: result.grain, wealth: result.wealth,
        captured: result.captured, delivered: result.annexedHouseholds || 0, fled: result.fled, dead: result.dead };
      const side = war.participants.di_tribes ||= amounts();
      side.grain += result.grain;
      side.wealth += result.wealth;
    }

    closeNomadExpedition(warId, reason, victory) {
      const war = this.find(warId);
      if (!war || war.status !== 'active') return;
      war.status = 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
      war.targets[0].state = victory ? 'settled' : 'repelled';
      war.targets[0].heldAtPeace = Boolean(victory && war.occupiedVillageId === war.targets[0].id);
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
      const title = coalition.royalPunitive ? `王室讨伐${coalition.tribeName}` : isFeudal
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
        modeTag: coalition.royalPunitive ? '王室讨伐' : isFeudal ? '诸侯级联合讨伐' : '局部联合讨伐',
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

    recordWarAllianceInvite(warId, entry, opts = {}) {
      const war = this.find(warId);
      if (!war || !entry) return null;
      war.allianceInvites ||= [];
      const campaignId = entry.campaignId || war.campaignKey || war.id;
      const targetId = entry.targetId ?? null;
      const taskId = entry.taskId || null;
      const normalized = {
        ...entry,
        campaignId,
        targetId,
        ...(taskId ? { taskId } : {}),
      };
      const existing = war.allianceInvites.find((e) => {
        if (!e) return false;
        if (normalized.playerInviteId && e.playerInviteId === normalized.playerInviteId) return true;
        if (normalized.taskId && e.taskId === normalized.taskId) return true;
        const sameCampaign = (e.campaignId || war.campaignKey || war.id) === campaignId;
        const sameTarget = (e.targetId ?? null) === targetId;
        const sameRole = (e.missionRole || null) === (normalized.missionRole || null);
        if (!(sameCampaign && sameTarget && e.ally === normalized.ally && sameRole)) return false;
        if (e.status === 'refused' && normalized.status === 'refused') {
          return e.day === normalized.day || (e.reason || '') === (normalized.reason || '');
        }
        return e.status === normalized.status && !e.withdrewDay && !e.reassignedDay && !e.returnedDay;
      });
      if (normalized.status === 'accepted' && normalized.ally) {
        war.participants ||= {};
        war.participants[normalized.ally] ||= amounts();
      }
      if (existing) {
        for (const [k, v] of Object.entries(normalized)) {
          if (['arrivedDay', 'engagedDay', 'arrivedTargetDay', 'withdrewDay', 'returnedDay', 'reassignedDay'].includes(k)
            && existing[k] != null) continue;
          existing[k] = v;
        }
        return existing;
      }
      war.allianceInvites.push(normalized);
      return war.allianceInvites[war.allianceInvites.length - 1];
    }

    updateWarAllianceInvite(warId, allyPolity, patch = {}, matchOrFilter = null) {
      const war = this.find(warId);
      if (!war || !Array.isArray(war.allianceInvites)) return null;
      let entry = null;
      if (typeof matchOrFilter === 'function') {
        entry = war.allianceInvites.find((e) => matchOrFilter(e));
      } else {
        const filter = matchOrFilter && typeof matchOrFilter === 'object' ? matchOrFilter : {};
        if (filter.taskId) {
          entry = war.allianceInvites.find((e) => e && e.taskId === filter.taskId);
        }
        if (!entry) {
          const roleMatches = (e, role) => {
            if (!role) return true;
            const er = e.missionRole || null;
            if (er === role) return true;
            if (role === 'build_outpost' && er === 'relief_outpost') return true;
            return false;
          };
          const matchesBase = (e, strictTarget, strictRole) => {
            if (!e || e.ally !== allyPolity) return false;
            if (!filter.allowRefused && e.status === 'refused') return false;
            if (!filter.allowClosed && e.reassignedDay != null) return false;
            if (filter.campaignId != null && (e.campaignId || war.campaignKey || war.id) !== filter.campaignId) return false;
            if (strictTarget && filter.targetId != null && (e.targetId ?? null) !== filter.targetId) return false;
            if (strictRole && filter.missionRole != null && !roleMatches(e, filter.missionRole)) return false;
            return true;
          };
          const list = war.allianceInvites;
          for (let i = list.length - 1; i >= 0; i--) {
            if (matchesBase(list[i], true, true)) { entry = list[i]; break; }
          }
          if (!entry && (filter.targetId != null || filter.missionRole != null)) {
            for (let i = list.length - 1; i >= 0; i--) {
              if (matchesBase(list[i], filter.targetId != null, false)) { entry = list[i]; break; }
            }
          }
          if (!entry && !filter.taskId && filter.targetId == null) {
            for (let i = list.length - 1; i >= 0; i--) {
              if (matchesBase(list[i], false, false)) { entry = list[i]; break; }
            }
          }
        }
      }
      if (!entry) return null;
      const monotonicDays = new Set(['arrivedDay', 'engagedDay', 'arrivedTargetDay', 'withdrewDay', 'returnedDay', 'reassignedDay']);
      for (const [k, v] of Object.entries(patch || {})) {
        if (v === undefined) continue;
        if (monotonicDays.has(k) && entry[k] != null) continue;
        if (entry.outcome === 'reassigned' && k === 'outcome' && v !== 'reassigned') continue;
        entry[k] = v;
      }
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

    openYi718Campaign(choice) {
      this.sim.flags.zhouIntervened718 = choice;
      if (this.sim.getHistoricalYearBce() !== 719 || this.sim.seasonIndex < 2) return null;
      const origin = this.sim.settlementById.get('town_quwo');
      const yi = this.sim.settlementById.get('cap_yi');
      if (origin?.owner !== 'quwo' || yi?.owner !== 'jin_yi') return null;
      const span=this.actors.findPathAStar(origin.anchor_id,yi.anchor_id)?.length || 0;
      if (!span) return null;
      const outskirts=this.sim._getLocalStaticRing(yi.anchor_id,false,span);
      const center=this.sim.provById.get(yi.anchor_id)?.centroid_200;
      const facing=this.sim.provById.get(origin.anchor_id)?.centroid_200;
      if (!center || !facing) return null;
      const towardQuwo=s=>{
        const point=this.sim.provById.get(s.anchor_id)?.centroid_200;
        return point && (point[0]-center[0])*(facing[0]-center[0])+(point[1]-center[1])*(facing[1]-center[1])>=0;
      };
      const objectives = this.sim.settlements
        .filter(s => s.id !== yi.id && s.id !== 'v_e_yi' && !s.is_reserved_slot && !s.polityCollapsed
          && !s.flooded && s.kind !== 'bandit' && s.households >= 5 && s.tier < 4 && outskirts.has(s.anchor_id) && towardQuwo(s)
          && this.sim.getPolityKeyForSettlement(s) === 'jin_yi')
        .map(s=>({id:s.id,fromYi:this.actors.findPathAStar(s.anchor_id,yi.anchor_id)?.length,
          distance:this.actors.findPathAStar(origin.anchor_id,s.anchor_id)?.length}))
        .filter(t=>t.fromYi>0 && t.fromYi<=span && t.distance>0)
        .sort((a,b)=>a.fromYi-b.fromYi || a.distance-b.distance || a.id.localeCompare(b.id))
        .map(t=>t.id);
      if (!objectives.length) return null;
      return this.openHistorical({
        campaignKey: 'HIST_719_YI_PERIPHERY', warKind: 'yi718_periphery',
        title: '庄伯夺翼境外围', attacker: 'quwo', originId: origin.id, defenderOverride: 'jin_yi',
        objectiveIds: objectives, keepCancelled: true,
        dispatch: (war) => this.actors.dispatchHistoricalArmy(war, origin, {
          maxMen: 480, ignoreCooldown: true, name: '曲沃伐翼联军',
          storyQuota: 30, storySourceLabel: '郑、邢援曲沃特遣',
        }),
      });
    }

    _openYi718CitySiege() {
      const sim=this.sim, day=sim.totalDays || 1;
      const quwo=sim.settlementById.get('town_quwo'), yi=sim.settlementById.get('cap_yi');
      if (yi?.owner!=='jin_yi'||yi.polityCollapsed||yi.is_reserved_slot||quwo?.owner!=='quwo'||quwo.polityCollapsed
        || sim.floodActive || day<(sim.flags.yi718CityNextProbeDay||0)
        || this.wars.some(w=>w.warKind==='yi718_periphery'&&w.status==='active')
        || sim.flags.yi718RoyalPeace || sim.flags.yi718Flight) return;
      const current=this.wars.find(w=>w.warKind==='yi718_city'&&w.status==='active');
      if (current && (current.phase!=='regroup' || day<(current.nextAttackDay || 0))) return;
      sim.flags.yi718CityNextProbeDay=day+45;
      if (!this.actors.findPathAStar(quwo.anchor_id,yi.anchor_id)?.length) return;
      if (current) return this._resumeQuwoConflict(current,quwo,[yi],true);
      return this.openHistorical({campaignKey:'HIST_718_YI_CITY_'+day,warKind:'yi718_city',
        title:'庄伯围攻翼城',attacker:'quwo',originId:quwo.id,defenderOverride:'jin_yi',objectiveIds:[yi.id],
        dispatch:(entry)=>this.actors.dispatchHistoricalArmy(entry,quwo,{
          maxMen:1550,minMen:40,ignoreCooldown:true,name:'庄伯攻翼主力',
        }),
      });
    }

    _yi718OccupiedDistrict(target) {
      const s = this.sim.settlementById.get(target.id);
      return s && !s.is_reserved_slot && s.entityUid === target.uid && s.owner === 'quwo'
        && this.sim.getPolityKeyForSettlement(s) !== 'player' ? s : null;
    }

    _queueYiRoyalIntervention(war) {
      const yi = this.sim.settlementById.get('cap_yi');
      if (yi?.owner !== 'quwo' || !war.targets.some(t => t.id === yi.id && t.heldAtPeace
        && t.yiBefore718 && this._yi718OccupiedDistrict(t))) return;
      const fall704 = war.warKind === 'yi704_siege';
      if (!fall704) this.sim.flags.yi718Flight = {day:this.sim.totalDays, seatId:yi.id};
      const earliestSeason = fall704 ? 3 : 2;
      const note = fall704
        ? '翼城确已被攻克，失守之报已至王廷；最早冬季可下王命，拟复立晋侯缗。'
        : '翼城失守，晋侯出奔向周王申诉；最早秋季可下王命。';
      war.royalInterventionPending = { earliestSeason };
      war.status = 'active';
      war.phase = 'mediation';
      war.ended = null;
      war.talks.push({ day: this.sim.totalDays, reason: note });
      this.sim.pushEvent(note);
      this._stepYiRoyalIntervention(war);
    }

    _stepYiRoyalIntervention(war) {
      const pending = war.royalInterventionPending;
      if (!pending) return;
      const yi = this.sim.settlementById.get('cap_yi');
      const stillOccupied = yi?.owner === 'quwo' && war.targets.some(t => t.id === yi.id && t.heldAtPeace
        && t.yiBefore718 && this._yi718OccupiedDistrict(t));
      if (stillOccupied && this.sim.seasonIndex < pending.earliestSeason) return;
      delete war.royalInterventionPending;
      const intervention = stillOccupied ? this._openYi718RoyalIntervention(war) : null;
      if (intervention?.status === 'active') return;
      war.status = 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
      if (!stillOccupied) war.talks.push({day:war.ended,reason:'翼城归属已变，不再发出原定王命。'});
      this.recordMilestone('conclude',war);
    }

    _openYi718RoyalIntervention(war) {
      const captured = war.targets.filter(t => t.heldAtPeace && t.yiBefore718 && this._yi718OccupiedDistrict(t));
      const fell = captured.find(t=>t.id==='cap_yi');
      if (!fell) return;
      const yi = this.sim.settlementById.get('cap_yi');
      const fall704 = war.warKind === 'yi704_siege';
      if (yi?.owner !== 'quwo') return;
      const notice = fall704 ? '冬季王命已下：命虢仲讨曲沃，拟立晋侯缗。'
        : '王命已下：虢公奉命讨曲沃。';
      war.talks.push({ day: this.sim.totalDays, reason: notice });
      this.sim.pushEvent(notice);
      const guo = this.sim.settlementById.get('town_guo');
      const zhou = this.sim.settlementById.get('cap_luoyi');
      // In 718 the punitive army fights at Quwo itself, rather than treating one occupied hamlet as the entire campaign.
      // The 704 restoration still goes directly to Yi.
      const objective = fall704 ? this._yi718OccupiedDistrict(captured.find(t=>t.id==='cap_yi') || captured[0]) : this.sim.settlementById.get('town_quwo');
      if (!objective || objective.is_reserved_slot || objective.owner !== 'quwo'
          || this.sim.getPolityKeyForSettlement(objective) !== 'quwo') {
        war.talks.push({ day: this.sim.totalDays, reason: '曲沃已易手，王命讨伐未能发兵。' });
        return;
      }
      const anchor = objective.anchor_id;
      const bases = [[guo, 'state_guo'], [zhou, 'state_zhou']];
      if (fall704) bases.reverse();
      const origin = bases.find(([s, owner]) => s && !s.is_reserved_slot && !s.polityCollapsed
        && s.owner === owner && this.actors.findPathAStar(s.anchor_id, anchor)?.length)?.[0];
      if (!origin) {
        war.talks.push({ day: this.sim.totalDays, reason: '虢、周无可达援路，暂未出兵。' });
        return;
      }
      const intervention = this.openHistorical({
        campaignKey: fall704 ? 'HIST_704_ROYAL_RESTORATION' : 'HIST_718_ROYAL_INTERVENTION', warKind: 'yi718_royal',
        title: fall704 ? '周命虢仲复立晋侯' : '周命虢公讨曲沃', attacker: origin.owner, originId: origin.id, defenderOverride: 'quwo',
        objectiveIds: [objective.id], keepCancelled: true,
        dispatch: (entry) => this.actors.dispatchHistoricalArmy(entry, origin, {
          maxMen: fall704 ? 1800 : origin === zhou ? this._yi718ZhouMusterCap(zhou) : 700,
          fundedRationsPerMan: !fall704 && origin === zhou ? 1.6 : 0, ignoreCooldown: true, name: fall704 ? '虢仲领王畿军' : origin === guo ? '虢公讨曲沃军' : '洛邑王师',
          storyQuota: 30, storySourceLabel: '勤王特遣',
        }),
      });
      if (intervention) {
        intervention.yi718PriorWarId = war.id;
        war.talks.push({ day: this.sim.totalDays, reason: intervention.status === 'active'
          ? (fall704 ? `王命讨伐军自${origin.name}出发，进军${objective.name}。` : `王命已下，诸军先赴${origin.name}会师。`) : '王命已下，援军兵粮不足，未能出发。' });
        if (!fall704 && intervention.status === 'active') this._musterYi718RoyalAllies(intervention,origin,guo,zhou,this.sim.getPolityCapital('jin_yi'));
      }
      return intervention;
    }

    _yi718ZhouMusterCap(zhou) {
      const quota = Math.min(2400, Math.floor(Math.max(0, zhou?.households || 0) * 0.08));
      return Math.floor(quota * this.sim.getSettlementTierLevyBonus(zhou));
    }

    _musterYi718RoyalAllies(war, lead, guo, zhou, yi) {
      const sim=this.sim;
      war.phase='rally';
      war.royalRally={rallyProvId:lead.anchor_id,rallyDeadline:sim.totalDays+65,required:[lead.owner]};
      for (const [origin,faction,name,maxMen] of [
        [guo,'state_guo','虢公讨曲沃军',700],[zhou,'state_zhou','洛邑王师',this._yi718ZhouMusterCap(zhou)],[yi,'jin_yi','翼城复邑军',450],
      ]) {
        if (origin===lead) continue;
        const route=origin?.owner===faction && !origin.is_reserved_slot && !origin.polityCollapsed
          && this.actors.findPathAStar(origin.anchor_id,lead.anchor_id);
        const detachment={id:war.id,attacker:faction,armyId:'historical_718_'+war.id+'_'+faction};
        if (!route?.length || !this.actors.dispatchHistoricalArmy(detachment,origin,{maxMen,minMen:20,ignoreCooldown:true,name,rallyReserveRatio:faction==='jin_yi'?0.5:1,
          fundedRationsPerMan:faction==='state_zhou'?1.6:0})) {
          war.talks.push({day:sim.totalDays,reason:name+'未能出兵：兵粮或赴盟道路不足。'});
          continue;
        }
        const army=this.actors.actors.find(a=>a.id===detachment.armyId);
        if (!army) continue;
        if (!war.armyIds.includes(war.armyId)) war.armyIds.unshift(war.armyId);
        war.armyIds.push(army.id);
        war.participants[faction] ||= amounts();
        war.royalRally.required.push(faction);
        army.path=route;
        const eta=this.actors._estimateActorEtaDays(army);
        if (Number.isFinite(eta)) war.royalRally.rallyDeadline=Math.max(war.royalRally.rallyDeadline,
          sim.totalDays+Math.min(135,Math.ceil(eta)+20));
      }
      if (!war.royalRally.required.includes('state_zhou') || war.royalRally.required.length < 2) {
        this._endHistorical(war,'周师未能与援军组成联军，不派一国独攻。');
      }
    }

    _restoreYi718Districts(intervention) {
      const prior = this.find(intervention.yi718PriorWarId);
      const yi = this.sim.settlementById.get('cap_yi');
      const fall704 = prior?.warKind === 'yi704_siege';
      if (!prior || yi?.owner !== 'quwo') return;
      if (!intervention.battles.length) return;
      const royalWon = intervention.targets.some(t => t.state === 'settled');
      if (!royalWon) {
        if (!fall704) {
          const reason = '讨伐军未攻下曲沃，未触发王命归还，已占属地仍按当前归属结算。';
          prior.talks.push({ day: this.sim.totalDays, reason });
          intervention.talks.push({ day: this.sim.totalDays, reason });
          this.sim.pushEvent(reason);
          return;
        }
        const refuge = this.sim.settlementById.get('v_e_yi');
        if (fall704 && refuge && !refuge.is_reserved_slot && !refuge.polityCollapsed && refuge.households > 0
          && refuge.owner === 'jin_yi' && this.sim.getPolityKeyForSettlement(refuge) === 'jin_yi') {
          this.sim.flags.yi704RoyalRestoration = { day: this.sim.totalDays, districts: [], seatId: refuge.id };
          const note = '【鄂邑复立】王师未能收回翼城。周命立晋侯缗于仍属晋大宗的鄂邑，翼城仍由曲沃控制。';
          prior.talks.push({ day: this.sim.totalDays, reason: note });
          intervention.talks.push({ day: this.sim.totalDays, reason: note });
          this.sim.pushEvent(note);
        }
        return;
      }
      const restored = [];
      for (const t of prior.targets) {
        const s = this._yi718OccupiedDistrict(t);
        if (t.id !== 'cap_yi' || !t.heldAtPeace || !t.yiBefore718 || !s) continue;
        Object.assign(s, t.yiBefore718);
        for (const id of s.tiles) {
          const tile = this.sim.provById.get(id);
          if (tile?.owner === 'quwo') tile.owner = s.owner;
        }
        this.actors.reassignTransferredPatrols([s.id], s.owner);
        t.heldAtPeace = false;
        t.returnedByRoyalOrder = true;
        restored.push(s.name);
      }
      if (!restored.length) return;
      this.sim.dirtyTerritory = true;
      this.sim.setPolityTruce?.('quwo', 'jin_yi', 180);
      this.sim.setPolityTruce?.('quwo', intervention.attacker, 180);
      this.sim.flags[fall704 ? 'yi704RoyalRestoration' : 'yi718RoyalPeace'] = { day: this.sim.totalDays, districts: restored, seatId: yi.id };
      const reason = `【王命止战】曲沃归还${restored.join('、')}，立${fall704 ? '晋侯缗' : '哀侯'}于翼，双方停战。`;
      if (fall704) {
        const retreat = '【武公退保曲沃】只归还翼城，曲沃本邑仍由武公守治。';
        prior.talks.push({day:this.sim.totalDays,reason:retreat});
        intervention.talks.push({day:this.sim.totalDays,reason:retreat});
      }
      prior.talks.push({ day: this.sim.totalDays, reason });
      intervention.talks.push({ day: this.sim.totalDays, reason });
      this.sim.pushEvent(reason);
    }

    openZhouDisobedience(polity) {
      const sim=this.sim;
      if (!sim.isZhouEnfeoffedPolity(polity)) return null;
      const origin=sim.getPolityCapital('state_zhou'), target=sim.getPolityCapital(polity);
      if (!origin || !target || target===origin || origin.polityCollapsed || target.polityCollapsed
        || this.actors._isPolityCapitalInEmergency('state_zhou')) return null;
      const path=this.actors._npcResponseRoute(origin.anchor_id,target.anchor_id,7000);
      if (!path?.length) return null;
      const eta=this.actors._estimateActorEtaDays({provId:origin.anchor_id,path});
      if (!Number.isFinite(eta) || eta>260) return null;
      const r=this.openHistorical({campaignKey:`ZHOU_DISOBEDIENCE_${polity}_${sim.totalDays}`,
        title:`周王讨伐不臣 · ${target.name}`, attacker:'state_zhou',originId:origin.id,objectiveIds:[target.id],
        warKind:'zhou_disobedience',claimType:'punish',modeTag:'王命问罪',allowPlayerTarget:true,defenderOverride:polity,
        dispatch:war=>this.actors.dispatchHistoricalArmy(war,origin,{maxMen:Math.min(1800,Math.floor(origin.households*.08)),
          minMen:30,ignoreCooldown:true,fundedRationsPerMan:Math.max(1.6,(eta*2+24)*.024),name:'王命问罪军'})});
      if (r?.status==='active') {
        r.deadline=sim.totalDays+Math.max(220,Math.ceil(eta)+70);
        const army=this.actors.actors.find(u=>u.id===r.armyId);
        if (army) army.path=path;
        sim.pushEvent(`【王命讨不臣】${target.name}忠诚低于 20，洛邑出兵问罪。`);
      }
      return r;
    }

    getHistoricalCampaignSpec(campaignKey) {
      return HISTORICAL_CAMPAIGN_TABLE[campaignKey] || null;
    }

    _resolveConfiguredOrigin(spec) {
      if (!spec) return null;
      const primary = spec.originId ? this.sim.settlementById.get(spec.originId) : null;
      if (primary && !primary.is_reserved_slot && !primary.polityCollapsed && primary.owner === spec.attacker) {
        return primary;
      }
      if (spec.originFallbackPolity) {
        const cap = this.sim.getPolityCapital(spec.originFallbackPolity);
        if (cap && !cap.is_reserved_slot && !cap.polityCollapsed && cap.owner === spec.attacker) {
          return cap;
        }
      }
      return null;
    }

    _matchesConfiguredFlag(requiredFlag) {
      if (!requiredFlag || !requiredFlag.path) return true;
      let cur = this.sim.flags || {};
      for (const seg of String(requiredFlag.path).split('.')) {
        if (cur == null) return false;
        cur = cur[seg];
      }
      return cur === requiredFlag.equals;
    }

    _openConfiguredCampaign(campaignKey, overrides = {}) {
      const spec = this.getHistoricalCampaignSpec(campaignKey);
      if (!spec) return null;
      if (Number.isInteger(spec.seasonIndex) && this.sim.seasonIndex !== spec.seasonIndex) return null;
      if (Number.isInteger(spec.minSeasonIndex) && this.sim.seasonIndex < spec.minSeasonIndex) return null;
      if (this.archivedHistoricalCampaigns.has(spec.campaignKey)
        || this.wars.some((w) => w.campaignKey === spec.campaignKey)) return null;
      if (!this._matchesConfiguredFlag(spec.requiredFlag)) return null;

      const origin = overrides.origin || this._resolveConfiguredOrigin(spec);
      if (!origin) return null;
      const objectiveIds = overrides.objectiveIds || [...(spec.objectiveIds || [])];
      const targets = objectiveIds.map((id) => this.sim.settlementById.get(id)).filter((s) => (
        s && !s.is_reserved_slot && !s.polityCollapsed
        && (!spec.defenderOverride || s.owner === spec.defenderOverride)
      ));
      if (!targets.length || targets.length !== objectiveIds.length) return null;
      if (spec.requirePath && !targets.every((s) => this.actors.findPathAStar(origin.anchor_id, s.anchor_id)?.length)) {
        return null;
      }

      const dispatchFn = overrides.dispatch || (spec.dispatchSpec
        ? (war) => this.actors.dispatchHistoricalArmy(war, origin, { ...spec.dispatchSpec })
        : undefined);
      return this.openHistorical({
        campaignKey: spec.campaignKey,
        warKind: spec.warKind,
        title: spec.title,
        attacker: spec.attacker,
        originId: origin.id,
        objectiveIds,
        defenderOverride: spec.defenderOverride || null,
        trackMarchGrain: Boolean(spec.trackMarchGrain),
        noAnnex: Boolean(spec.noAnnex),
        keepCancelled: Boolean(spec.keepCancelled),
        ...overrides.openOptions,
        dispatch: dispatchFn,
      });
    }

    openHistorical(options) {
      const { campaignKey } = options;
      if (this.archivedHistoricalCampaigns.has(campaignKey) ||
          this.wars.some((war) => war.campaignKey === campaignKey && !war.previousWarId)) return null;
      return this._declareHistorical(options);
    }

    _declareHistorical({ campaignKey, title, attacker, originId, objectiveIds, passage, passageOwner, followUpId, previousWarId, twoArmies = false, allowAllianceRequests = false, modeTag = '史实基线', dispatch, keepCancelled = false, warKind = 'historical', claimType = 'annex', contestedSubjectId = null, allowPlayerTarget = false, defenderOverride = null, trackMarchGrain = false, noAnnex = false }) {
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
        trackMarchGrain: Boolean(trackMarchGrain), noAnnex: Boolean(noAnnex),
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

    _tryQuwoBorderEncroachment() {
      const sim=this.sim, day=sim.totalDays || 1;
      const quwo=sim.settlementById.get('town_quwo'), yi=sim.settlementById.get('cap_yi');
      const captured=sim.flags.yi709DukeCaptured;
      const existing=this.wars.find(w=>w.quwoConflict && w.status==='active');
      if (existing && existing.phase!=='regroup') return;
      if (!captured || day < captured.day + 90 || day < (sim.flags.quwoEncroachmentNextDay || 0)
        || quwo?.owner!=='quwo' || quwo.polityCollapsed || quwo.is_reserved_slot
        || yi?.owner!=='jin_yi' || yi.polityCollapsed || yi.is_reserved_slot || sim.floodActive
        || this.wars.some(w=>w!==existing && w.status==='active' && (w.attacker==='quwo' || w.targets?.some(t=>t.defender==='quwo')))) return;
      sim.flags.quwoEncroachmentNextDay=day+30;
      const edge=sim._getLocalStaticRing(quwo.anchor_id,false,16);
      const objectives=sim.settlements.filter(s=>!s.is_reserved_slot && !s.polityCollapsed && !s.flooded
        && s.kind!=='bandit' && s.tier<=3 && s.households>=5 && sim.getPolityKeyForSettlement(s)==='jin_yi' && edge.has(s.anchor_id))
        .map(s=>({s,path:this.actors.findPathAStar(quwo.anchor_id,s.anchor_id,false,{maxExpand:950})}))
        .filter(x=>x.path?.length && x.path.length<=20)
        .sort((a,b)=>a.path.length-b.path.length || a.s.households-b.s.households);
      if (!objectives.length) return;
      if (existing) {
        this._resumeQuwoConflict(existing,quwo,objectives.slice(0,2).map(x=>x.s),false);
        return;
      }
      const war=this.openHistorical({
        campaignKey:'QUWO_BORDER_'+day, warKind:'quwo_encroachment', title:'曲沃争晋 · 蚕食外围',
        attacker:'quwo', originId:quwo.id, objectiveIds:objectives.slice(0,2).map(x=>x.s.id), defenderOverride:'jin_yi',
        modeTag:'局势推演',
        dispatch:(entry)=>this.actors.dispatchHistoricalArmy(entry,quwo,{maxMen:450,minMen:65,name:'曲沃拓境军'}),
      });
      if (!war) return;
      war.quwoConflict=true;
      sim.flags.quwoEncroachmentNextDay=day+180;
      war.talks.push({day,reason:'晋哀侯被俘后，曲沃出实兵争夺翼城外围属邑；战果按实际胜负结算。'});
      sim.pushEvent('【曲沃蚕食晋境】曲沃拓境军已出兵，争夺'+war.targets.map(t=>t.name).join('、')+'。');
    }

    _resumeQuwoConflict(war, origin, sites, siege) {
      const sim=this.sim, day=sim.totalDays || 1;
      if (day < (war.nextAttackDay || 0)) return false;
      const armyId='historical_'+war.id+'_r'+day;
      if (!this.actors.dispatchHistoricalArmy({...war,armyId},origin,{
        maxMen:siege?1550:450,minMen:siege?40:65,ignoreCooldown:siege,name:siege?'曲沃攻翼主力':'曲沃拓境军',
      })) {
        war.nextAttackDay=day+30;
        return false;
      }
      const old=war.targets.filter(t=>t.heldAtPeace && !sites.some(s=>s.id===t.id));
      war.targets=[...old,...sites.map(s=>({id:s.id,uid:s.entityUid,name:s.name,originalOwner:s.owner,defender:'jin_yi',state:'pending'}))];
      war.armyId=armyId;
      war.armyIds=[armyId];
      war.phase='march';
      war.deadline=day+220;
      if (war.warKind!=='yi718_city') war.warKind=siege?'yi704_siege':'quwo_encroachment';
      war.talks.push({day,reason:siege?'曲沃整军再攻翼城。':'曲沃再出实兵争夺'+sites.map(s=>s.name).join('、')+'。'});
      return true;
    }

    _openYi704Siege() {
      const yi = this.sim.settlementById.get('cap_yi');
      const quwo = this.sim.settlementById.get('town_quwo');
      const key = 'HIST_704_FALL_OF_YI';
      if (this.wars.some(w=>w.warKind==='yi718_city'&&w.status==='active')) return;
      if (yi?.owner !== 'jin_yi' || quwo?.owner !== 'quwo' || yi.is_reserved_slot || yi.polityCollapsed
        || quwo.is_reserved_slot || quwo.polityCollapsed || this.sim.floodActive) return;
      const existing=this.wars.find(w=>w.quwoConflict&&w.status==='active');
      if (existing && existing.phase!=='regroup') return;
      const legacy=this.wars.find(w=>w!==existing && w.campaignKey===key && w.status==='active');
      if (legacy) { legacy.quwoConflict=true; return; }
      if (this.sim.flags.yi704RoyalRestoration) return;
      if (this.sim.totalDays < (this.sim.flags.quwoSiegeNextProbeDay || 0)) return;
      this.sim.flags.quwoSiegeNextProbeDay=this.sim.totalDays+30;
      if (!this.actors.findPathAStar(quwo.anchor_id, yi.anchor_id)?.length) return;
      if (existing) {
        this._resumeQuwoConflict(existing,quwo,[yi],true);
        return;
      }
      const war=this.openHistorical({
        campaignKey: key, title: '曲沃武公攻翼', warKind: 'yi704_siege',
        attacker: 'quwo', originId: quwo.id, objectiveIds: [yi.id],
        defenderOverride: 'jin_yi', keepCancelled: true,
        dispatch: (entry) => this.actors.dispatchHistoricalArmy(entry, quwo, {
          maxMen: 1550, ignoreCooldown: true, name: '曲沃攻翼主力',
        }),
      });
      if (war?.status==='active') war.quwoConflict=true;
    }

    openJin679Conquest() {
      const sim = this.sim;
      const yearBce = sim.getHistoricalYearBce();
      if (yearBce !== 679 || sim.seasonIndex < 1 || sim.floodActive) return null;
      const key = 'HIST_679_QUWO_FINAL_CAMPAIGN';
      if (this.archivedHistoricalCampaigns.has(key) || this.wars.some(w => w.campaignKey === key)) return null;
      const js = sim.ensureJinStrifeState();
      if (js.militaryAnnexed || js.quwoLegitimized || ['yi_revived','player_jin'].includes(sim.evaluateJinStrifeFinale().branch)) return null;
      const origin = sim.settlementById.get('town_quwo');
      const yi = sim.settlementById.get('cap_yi');
      if (origin?.owner !== 'quwo' || origin.is_reserved_slot || origin.polityCollapsed
        || !yi || yi.is_reserved_slot || !['quwo','jin_yi'].includes(yi.owner)) return null;
      if (this.wars.some(w => w.status === 'active' && (w.quwoConflict || w.warKind === 'yi718_city' || w.warKind === 'yi718_royal'))) return null;
      const isJinSeat = s => s && !s.is_reserved_slot && !s.polityCollapsed && s.owner === 'jin_yi'
        && sim.getPolityKeyForSettlement(s) === 'jin_yi';
      const restored = sim.settlementById.get(sim.flags.yi704RoyalRestoration?.seatId);
      const seat = [restored, yi, sim.getPolityCapital('jin_yi')].find(isJinSeat);
      if (!seat) return null;
      const sites = [...new Set([seat, yi].filter(isJinSeat))];
      if (!sites.every(s => this.actors.findPathAStar(origin.anchor_id, s.anchor_id)?.length)) return null;
      if (sim.totalDays < (sim.flags.quwo679NextProbeDay || 0)) return null;
      sim.flags.quwo679NextProbeDay = sim.totalDays + 30;
      const spec679 = this.getHistoricalCampaignSpec(key);
      const war = this.openHistorical({
        campaignKey: key,
        warKind: spec679.warKind,
        title: spec679.title,
        attacker: spec679.attacker,
        originId: origin.id,
        objectiveIds: sites.map(s => s.id),
        defenderOverride: spec679.defenderOverride,
        dispatch: (entry) => this.actors.dispatchHistoricalArmy(entry, origin, { ...spec679.dispatchSpec }),
      });
      if (war) {
        war.jinCourtId = seat.id;
        war.talks.push({ day: sim.totalDays, reason: '武公亲率实兵再争晋国，克晋与周室册命分别结算。' });
      }
      return war;
    }

    _concludeJin679Conquest(war) {
      const sim = this.sim;
      const yi = sim.settlementById.get('cap_yi');
      const court = war.targets.find(t => t.id === war.jinCourtId);
      const wonCourt = court?.heldAtPeace && war.battles.some(b => b.target === court.id && b.result === '击溃敌军');
      if (!wonCourt || yi?.owner !== 'quwo' || !war.targets.every(t => t.heldAtPeace)
        || sim.settlementById.get(war.originId)?.owner !== 'quwo') {
        war.talks.push({ day: sim.totalDays, reason: '曲沃未能实际攻克晋廷与翼城，不并晋，不触发册命。' });
        return;
      }
      const moved = sim.transferDefeatedPolitySubjects('jin_yi', 'quwo', war.originId, { fromCapitalId: war.jinCourtId, actualOwnersOnly: true });
      const js = sim.ensureJinStrifeState();
      js.militaryAnnexed = true;
      js.militaryAnnexYearBce = sim.getHistoricalYearBce();
      js.outcome = 'quwo_annexed_pending_mandate';
      const reason = '【曲沃克晋】武公实克晋廷，晋侯缗败；其余实际属邑（'+moved.length+'处）归曲沃，尚待周室册命。';
      war.talks.push({ day: sim.totalDays, reason });
      sim.pushEvent(reason);
      sim.resolveJinRoyalInvestiture678();
    }

    _openYi709FieldBattle() {
      const yi = this.sim.settlementById.get('cap_yi');
      const quwo = this.sim.settlementById.get('town_quwo');
      const key = 'HIST_709_XINGTING';
      if (yi?.owner !== 'jin_yi' || quwo?.owner !== 'quwo') return;
      if (this.archivedHistoricalCampaigns.has(key) || this.wars.some(w => w.campaignKey === key)) return;
      const site = this.sim.settlementById.get('v_xingting');
      const legacyRoute = !site || site.is_reserved_slot ? this.actors.findPathAStar(quwo.anchor_id, yi.anchor_id) : null;
      const meeting = site && !site.is_reserved_slot ? site.anchor_id : legacyRoute?.at(-2);
      if (!meeting || meeting === quwo.anchor_id || meeting === yi.anchor_id
        || (site && this.sim.getPolityKeyForSettlement(site) === 'player')
        || !this.actors.findPathAStar(quwo.anchor_id, meeting)?.length
        || !this.actors.findPathAStar(yi.anchor_id, meeting)?.length) return;
      const war = this.openHistorical({
        campaignKey: key, title: '曲沃武公伐翼 · 陉庭野战', warKind: 'yi709_field',
        attacker: 'quwo', originId: quwo.id, objectiveIds: [yi.id],
        defenderOverride: 'jin_yi', keepCancelled: true,
        dispatch: (entry) => this.actors.dispatchHistoricalArmy(entry, quwo, {
          maxMen: 700, ignoreCooldown: true, name: '曲沃武公伐翼军', commanderName: '曲沃武公', commanderMorale: 8,
        }),
      });
      if (!war || war.status !== 'active') return;
      war.fieldProvId = meeting;
      war.targets[0].name = '陉庭（会战地点）';
      war.targets[0].fieldOnly = true;
      const wing = { id: war.id, attacker: 'jin_yi', armyId: `historical_yi_def_${war.id}` };
      if (!this.actors.dispatchHistoricalArmy(wing, yi, { maxMen: 390, ignoreCooldown: true, name: '晋哀侯夺陉庭军', commanderName: '晋哀侯' })) {
        this._endHistorical(war, '翼城未能拨出实兵迎战，未发生俘侯。');
        return;
      }
      war.fieldDefenderId = wing.armyId;
      war.armyIds.push(wing.armyId);
      war.talks.push({ day: this.sim.totalDays, reason: '晋哀侯率军出翼，欲夺陉庭田地；曲沃武公率军进抵陉庭迎击。' });
    }

    _stepYi709FieldBattle(war) {
      const attackers = this.actors.actors;
      const quwo = attackers.find(a => a.id === war.armyId && a.hp > 0);
      const wing = attackers.find(a => a.id === war.fieldDefenderId && a.hp > 0);
      const active = this.actors.combats.some(c => c.historicalWarId === war.id);
      if (active) return;
      if (!quwo || !wing || this.sim.totalDays >= war.deadline
        || this.sim.settlementById.get('cap_yi')?.owner !== 'jin_yi'
        || this.sim.settlementById.get('town_quwo')?.owner !== 'quwo') {
        this._endHistorical(war, '出兵未能在翼城外会战，未发生俘侯。');
        return;
      }
      for (const army of [quwo, wing]) {
        if (army.provId !== war.fieldProvId && army.path?.at(-1) !== war.fieldProvId) {
          army.path = this.actors.findPathAStar(army.provId, war.fieldProvId) || [];
        }
      }
      if (quwo.provId === war.fieldProvId && wing.provId === war.fieldProvId
        && !this.actors.getCombatAtProv(war.fieldProvId)
        && !this.actors.isActorInCombat(quwo.id) && !this.actors.isActorInCombat(wing.id)) {
        if (this.actors._startCombat(quwo, wing, { historicalWarId: war.id, attackerSide: 'player' })) war.phase = 'field';
      }
    }

    _openGuo703Coalition() {
      const key = 'HIST_703_COALITION_ATTACKS_QUWO';
      if (this.archivedHistoricalCampaigns.has(key) || this.wars.some(w => w.campaignKey === key)) return;
      const restored = this.sim.flags.yi704RoyalRestoration;
      const seat = restored?.seatId ? this.sim.settlementById.get(restored.seatId) : this.sim.getPolityCapital('jin_yi');
      const guo = this.sim.settlementById.get('town_guo');
      const quwo = this.sim.settlementById.get('town_quwo');
      if (!restored || !seat || seat.is_reserved_slot || seat.polityCollapsed || seat.owner !== 'jin_yi'
        || guo?.owner !== 'state_guo' || guo.is_reserved_slot || guo.polityCollapsed
        || quwo?.owner !== 'quwo' || quwo.is_reserved_slot || quwo.polityCollapsed) return;
      if (!this.actors.findPathAStar(guo.anchor_id, quwo.anchor_id)?.length) return;
      const war = this.openHistorical({
        campaignKey: key, warKind: 'guo703_coalition', title: '虢率芮、梁、荀、贾伐曲沃',
        attacker: 'state_guo', originId: guo.id, objectiveIds: [quwo.id],
        defenderOverride: 'quwo', keepCancelled: true, modeTag: '惩戒远征',
        dispatch: (war) => this.actors.dispatchHistoricalArmy(war, guo, {
          maxMen: 650, minMen: 30, ignoreCooldown: true, name: '虢仲联军主力',
        }),
      });
      if (!war) return;
      this.sim.pushEvent('【诸侯伐曲沃】晋侯缗复立，虢仲邀芮伯、梁伯、荀侯、贾伯出征。');
      if (war.status !== 'active') return;
      const contingents = [['state_rui','town_rui','芮军'], ['state_liang','town_liang','梁军'], ['state_xun','town_xun','荀军'], ['state_jia','town_jia','贾军']];
      war.phase = 'rally';
      war.coalition703 = { rallyProvId: guo.anchor_id, rallyDeadline: this.sim.totalDays + 65, contributors: [guo.owner] };
      for (const [faction, originId, name] of contingents) {
        const origin = this.sim.settlementById.get(originId);
        const route = origin?.owner === faction && !origin.is_reserved_slot && !origin.polityCollapsed
          && this.actors.findPathAStar(origin.anchor_id, guo.anchor_id);
        const expedition = { id: war.id, attacker: faction, armyId: `historical_703_${war.id}_${originId}` };
        if (!route?.length || !this.actors.dispatchHistoricalArmy(expedition, origin, {
          maxMen: 360, minMen: 20, ignoreCooldown: true, name,
        })) {
          war.talks.push({ day: this.sim.totalDays, reason: `${name}未能赴盟，不虚列参战。` });
          continue;
        }
        war.armyIds.push(expedition.armyId);
        war.participants[faction] = amounts();
        war.coalition703.contributors.push(faction);
        const army = this.actors.actors.find(unit => unit.id === expedition.armyId);
        if (army) {
          army.path = route;
          const eta = this.actors._estimateActorEtaDays({ ...army, path: route });
          if (Number.isFinite(eta)) {
            war.coalition703.rallyDeadline = Math.max(war.coalition703.rallyDeadline,
              this.sim.totalDays + Math.min(115, Math.ceil(eta) + 15));
          }
        }
      }
    }

    _stepGuo703Rally(war) {
      const royal = war.campaignKey === 'HIST_718_ROYAL_INTERVENTION';
      const r = royal ? war.royalRally : war.coalition703;
      const origin = this.sim.settlementById.get(war.originId);
      const goal = this.historicalTarget(war.targets[0]);
      const armies = war.armyIds.map(id => this.actors.actors.find(a => a.id === id && a.hp > 0)).filter(Boolean);
      const lead = armies.find(a => a.id === war.armyId);
      if (!r || !origin || origin.owner !== war.attacker || origin.is_reserved_slot || !goal || !lead || armies.length < 2) {
        this._endHistorical(war, '会师条件已失，诸军各还其邑。');
        return false;
      }
      for (const a of armies) {
        if (a.provId !== r.rallyProvId && a.path?.at(-1) !== r.rallyProvId && !this.actors.isActorInCombat(a.id)) {
          a.path = this.actors.findPathAStar(a.provId, r.rallyProvId) || [];
        }
      }
      const ready = armies.filter(a => a.provId === r.rallyProvId && !this.actors.isActorInCombat(a.id));
      if (ready.length !== armies.length && this.sim.totalDays < r.rallyDeadline) return false;
      if (ready.length < 2 || !ready.includes(lead) || (royal && r.required.some(f => !ready.some(a => a.faction === f)))) {
        this._endHistorical(war, '会师逾期，未形成联军，诸军各还其邑。');
        return false;
      }
      for (const a of armies) if (!ready.includes(a)) this.actors.finishHistoricalArmy(a, a.sourceSettlementId);
      war.armyIds = ready.map(a => a.id);
      r.marchedDay = this.sim.totalDays;
      r.marchedFactions = ready.map(a => a.faction);
      war.phase = 'march';
      const note = `【联军会师】${ready.map(a => `${a.name} ${a.hp} 人`).join('、')}会于${royal ? origin.name : '上阳'}，同赴曲沃。`;
      war.talks.push({ day: this.sim.totalDays, reason: note });
      this.sim.pushEvent(note);
      return true;
    }

    _openZhou702War() {
      const key = 'HIST_702_ZHOU_ATTACKS_GUO';
      if (this.archivedHistoricalCampaigns.has(key) || this.wars.some(w => w.campaignKey === key)) return;
      const zhou = this.sim.settlementById.get('cap_luoyi');
      const guo = this.sim.settlementById.get('town_guo');
      if (zhou?.owner !== 'state_zhou' || guo?.owner !== 'state_guo' || zhou.is_reserved_slot || guo.is_reserved_slot) return;
      if (!this.actors.findPathAStar(zhou.anchor_id, guo.anchor_id)?.length) return;
      this.openHistorical({
        campaignKey: key, warKind: 'zhou702_guo', title: '王师伐虢',
        attacker: 'state_zhou', originId: zhou.id, objectiveIds: [guo.id], defenderOverride: 'state_guo',
        keepCancelled: true, dispatch: (war) => this.actors.dispatchHistoricalArmy(war, zhou, {
          maxMen: 1900, ignoreCooldown: true, name: '詹父所领王师',
        }),
      });
    }

    _recordGuo702Occupation(war) {
      const t = war.targets.find(t => t.id === 'town_guo' && t.heldAtPeace && t.guoBefore702);
      if (!t || !war.battles.length) return;
      const flags = this.sim.flags;
      if (flags.guo702Appeal) return;
      const refuge = this.sim.getPolityCapital('state_yu');
      const alive = refuge && !refuge.polityCollapsed && this.sim.getPolityKeyForSettlement(refuge) === 'state_yu';
      flags.guo702Appeal = { warId: war.id, settlementId: t.id, uid: t.uid, before: t.guoBefore702,
        status: alive ? 'pending' : 'no_refuge', dueDay: this.sim.totalDays + 30, refugeId: alive ? refuge.id : null };
      const reason = alive ? `王师攻取上阳，虢公出奔【${refuge.name}】。虞国仅接纳虢公，未参战。`
        : '王师攻取上阳；虞已不存在，虢公无法借虞申诉。';
      war.talks.push({ day: this.sim.totalDays, reason });
      this.sim.pushEvent(reason);
    }

    _stepGuo702Appeal() {
      const pending = this.sim.flags.guo702Appeal;
      if (pending?.status !== 'pending') return;
      const refuge = this.sim.getPolityCapital('state_yu');
      const guo = this.sim.settlementById.get(pending.settlementId);
      const zhou = this.sim.settlementById.get('cap_luoyi');
      const war = this.find(pending.warId);
      const note = (reason) => {
        war?.talks.push({ day: this.sim.totalDays, reason });
        this.sim.pushEvent(reason);
      };
      if (!refuge || refuge.polityCollapsed || this.sim.getPolityKeyForSettlement(refuge) !== 'state_yu') {
        pending.status = 'no_refuge';
        // No appeal event: retain the real occupation, and only explain the cancelled branch in the report.
        war?.talks.push({ day: this.sim.totalDays, reason: '虞国已亡，虢公未能申诉。' });
        return;
      }
      if (this.sim.totalDays < pending.dueDay) return;
      if (!guo || guo.is_reserved_slot || guo.entityUid !== pending.uid || guo.owner !== 'state_zhou'
        || guo.polityCollapsed || zhou?.owner !== 'state_zhou' || zhou.is_reserved_slot) {
        pending.status = 'occupation_changed';
        return;
      }
      Object.assign(guo, pending.before);
      for (const id of guo.tiles) {
        const tile = this.sim.provById.get(id);
        if (tile?.owner === 'state_zhou') tile.owner = guo.owner;
      }
      this.actors.reassignTransferredPatrols([guo.id], guo.owner);
      this.sim.dirtyTerritory = true;
      pending.status = 'returned';
      pending.resolvedDay = this.sim.totalDays;
      const target = war?.targets.find(t => t.id === guo.id);
      if (target) {
        target.heldAtPeace = false;
        target.returnedByRoyalOrder = true;
      }
      this.sim.setPolityTruce('state_zhou', 'state_guo', 180);
      note('【虢公申诉】周王准虢公返国，归还本役占领的上阳。');
    }

    _stepQin702RuiRestoration() {
      if (this.sim.seasonIndex < 2 || this.sim.flags.rui702Restoration) return;
      const rui = this.sim.settlementById.get('town_rui');
      const qin = this.sim.getPolityCapital('state_qin');
      const exileState = this.sim.flags.ruiBoWan;
      if (exileState && exileState.status !== 'captured_by_qin_zhou') {
        this.sim.flags.rui702Restoration = { day: this.sim.totalDays, status: 'not_captured' };
        return;
      }
      const possible = rui?.owner === 'state_rui' && !rui.is_reserved_slot && !rui.polityCollapsed && qin && !qin.polityCollapsed;
      this.sim.flags.rui702Restoration = { day: this.sim.totalDays, status: possible ? 'returned' : 'unavailable' };
      if (!possible) return;
      if (exileState) {
        exileState.status = 'restored_to_rui';
        exileState.locationId = 'town_rui';
        exileState.restoredDay = this.sim.totalDays;
      }
      rui.stability = Math.min(100, this.sim.getNpcStability(rui) + 10);
      this.sim.pushEvent('【秦纳芮伯】秦送芮伯万返芮复位，芮城安定提升。秦未吞并芮城（《左传·桓公十年》）。');
    }

    _stepRui709ExileToWei() {
      if (this.sim.seasonIndex < 3 || this.sim.flags.rui709ExileChecked) return;
      this.sim.flags.rui709ExileChecked = true;
      const rui = this.sim.settlementById.get('town_rui');
      const wei = this.sim.settlementById.get('town_wei');
      const ruiAlive = Boolean(rui && !rui.is_reserved_slot && !rui.polityCollapsed && rui.owner === 'state_rui');
      const weiAlive = Boolean(wei && !wei.is_reserved_slot && !wei.polityCollapsed && wei.owner === 'state_wei');
      if (!ruiAlive || !weiAlive) {
        this.sim.flags.ruiBoWan = {
          status: 'not_triggered',
          sinceYearBce: 709,
          sinceDay: this.sim.totalDays,
          reason: !ruiAlive ? '芮国已亡，不复活' : '魏邑已亡，无法奔魏',
        };
        return;
      }
      this.sim.flags.ruiBoWan = {
        status: 'exiled_in_wei',
        locationId: 'town_wei',
        sinceYearBce: 709,
        sinceDay: this.sim.totalDays,
        capturedBy: null,
      };
      this.sim.pushEvent('【芮伯奔魏】芮伯万为其母所逐，出奔古魏【魏邑】避居，芮、魏仍各自立国（《左传·桓公三年》）。');
    }

    _openQin708InvadesRui() {
      return this._openConfiguredCampaign('HIST_708_QIN_INVADES_RUI');
    }

    _openZhouQin708SiegeWei() {
      const spec = this.getHistoricalCampaignSpec('HIST_708_ZHOU_QIN_SIEGE_WEI');
      if (!spec || this.sim.seasonIndex < spec.minSeasonIndex) return null;
      const key = spec.campaignKey;
      if (this.archivedHistoricalCampaigns.has(key) || this.wars.some((w) => w.campaignKey === key)) return null;
      if (!this._matchesConfiguredFlag(spec.requiredFlag)) return null;
      const zhou = this.sim.settlementById.get(spec.originId);
      const qinBorder = this.sim.settlementById.get(spec.coAttacker.originId);
      const qin = (qinBorder && !qinBorder.is_reserved_slot && !qinBorder.polityCollapsed && qinBorder.owner === spec.coAttacker.polity)
        ? qinBorder
        : this.sim.getPolityCapital(spec.coAttacker.originFallbackPolity);
      const wei = this.sim.settlementById.get(spec.objectiveIds[0]);
      if (!wei || wei.is_reserved_slot || wei.polityCollapsed || wei.owner !== spec.defenderOverride) return null;
      const zhouOk = Boolean(zhou && !zhou.is_reserved_slot && !zhou.polityCollapsed && zhou.owner === spec.attacker);
      const qinOk = Boolean(qin && !qin.is_reserved_slot && !qin.polityCollapsed && qin.owner === spec.coAttacker.polity);
      if (!zhouOk && !qinOk) return null;

      let zhouArmy = null;
      let qinArmy = null;
      const war = this.openHistorical({
        campaignKey: key,
        warKind: spec.warKind,
        title: spec.title,
        attacker: zhouOk ? spec.attacker : spec.coAttacker.polity,
        originId: zhouOk ? zhou.id : qin.id,
        objectiveIds: [...spec.objectiveIds],
        defenderOverride: spec.defenderOverride,
        trackMarchGrain: spec.trackMarchGrain,
        noAnnex: spec.noAnnex,
        keepCancelled: spec.keepCancelled,
        dispatch: (entry) => {
          const dispatchedIds = [];
          const targets = entry.targets;
          if (zhouOk && this.actors.findPathAStar(zhou.anchor_id, wei.anchor_id)?.length) {
            const zStub = { id: entry.id, warKind: entry.warKind, campaignKey: key, attacker: spec.attacker, armyId: `historical_708_zhou_${entry.id}`, targets };
            if (this.actors.dispatchHistoricalArmy(zStub, zhou, { ...spec.dispatchSpec })) {
              zhouArmy = this.actors.actors.find((a) => a.id === zStub.armyId);
              if (zhouArmy) {
                dispatchedIds.push(zhouArmy.id);
                entry.participants[spec.attacker] ||= amounts();
              }
            }
          }
          if (qinOk && this.actors.findPathAStar(qin.anchor_id, wei.anchor_id)?.length) {
            const qStub = { id: entry.id, warKind: entry.warKind, campaignKey: key, attacker: spec.coAttacker.polity, armyId: `historical_708_qin_${entry.id}`, targets };
            if (this.actors.dispatchHistoricalArmy(qStub, qin, { ...spec.coAttacker.dispatchSpec })) {
              qinArmy = this.actors.actors.find((a) => a.id === qStub.armyId);
              if (qinArmy) {
                dispatchedIds.push(qinArmy.id);
                entry.participants[spec.coAttacker.polity] ||= amounts();
              }
            }
          }
          if (dispatchedIds.length === 0) return false;
          entry.armyId = dispatchedIds[0];
          entry.armyIds = dispatchedIds;
          return true;
        },
      });
      if (!war || war.status !== 'active') return war;
      war.qinOriginId = qin?.id || 'town_qin_border';
      war.talks.push({
        day: this.sim.totalDays,
        reason: `因芮伯万尚居魏邑，${[zhouArmy ? `${zhou.name}出师 ${zhouArmy.hp} 人` : '周师未发', qinArmy ? `${qin.name}出师 ${qinArmy.hp} 人` : '秦师未发'].join('、')}，并向【魏邑】进发。`,
      });
      return war;
    }

    _concludeJin661GengHuoWei(war) {
      const sim = this.sim;
      const weiTarget = war.targets.find((t) => t.id === 'town_wei');
      const wei = sim.settlementById.get('town_wei');
      const wonWei = Boolean(
        weiTarget?.heldAtPeace
        && wei && !wei.is_reserved_slot && wei.owner === war.attacker
        && war.battles.some((b) => b.target === 'town_wei' && b.result === '击溃敌军')
      );
      const transferredDependencies = [];
      if (wonWei) {
        const jieyi = sim.settlementById.get('cap_jieyi');
        if (jieyi && !jieyi.is_reserved_slot && jieyi.owner === 'state_wei') {
          jieyi.owner = war.attacker;
          jieyi.affiliation = war.attacker;
          jieyi.relation = sim.isFactionHostile(war.attacker) ? 'hostile' : war.attacker;
          jieyi.protectorId = wei.id;
          jieyi.suzerainSettlementId = wei.id;
          jieyi.suzerainEntityUid = wei.entityUid || `${wei.id}_0`;
          for (const tid of jieyi.tiles || []) {
            const tp = sim.provById.get(tid);
            if (tp && tp.owner !== 'player') tp.owner = war.attacker;
          }
          this.actors.reassignTransferredPatrols([jieyi.id], war.attacker);
          transferredDependencies.push(jieyi.id);
          for (const depV of sim.settlements || []) {
            if (!depV.is_reserved_slot && depV.protectorId === 'cap_jieyi' && depV.owner === 'state_wei') {
              depV.owner = war.attacker;
              depV.affiliation = war.attacker;
              depV.relation = jieyi.relation;
              for (const tid of depV.tiles || []) {
                const tp = sim.provById.get(tid);
                if (tp && tp.owner !== 'player') tp.owner = war.attacker;
              }
              transferredDependencies.push(depV.id);
            }
          }
          sim.dirtyTerritory = true;
        }
        sim.flags.jin661WeiConquest = {
          day: sim.totalDays,
          status: 'conquered',
          conqueror: war.attacker,
          biWanEnfeoffed: true,
          transferredDependencies,
        };
        const note = `【晋献公灭魏 · 毕万受封】晋师实克魏邑，始封毕万于魏（《左传·闵公元年》）${transferredDependencies.length > 0 ? `；原属古魏之${transferredDependencies.includes('cap_jieyi') ? '解邑等' : ''}${transferredDependencies.length}处属地随之易属` : ''}。`;
        war.talks.push({ day: sim.totalDays, reason: note });
        sim.pushEvent(note);
      } else {
        sim.flags.jin661WeiConquest = {
          day: sim.totalDays,
          status: 'held',
          conqueror: null,
          biWanEnfeoffed: false,
          transferredDependencies: [],
        };
      }
    }

    stepHistorical() {
      const yearBce = this.sim.getHistoricalYearBce();
      if (yearBce === 719 && this.sim.seasonIndex >= 2 && !this.archivedHistoricalCampaigns.has('HIST_719_YI_PERIPHERY')
          && !this.wars.some(w=>w.campaignKey==='HIST_719_YI_PERIPHERY')) this.openYi718Campaign('neutral');
      if (yearBce === 718) this.sim.flags.yi718CityDue=true;
      if (yearBce === 718 || (yearBce < 718 && (this.wars.some(w=>w.warKind==='yi718_city'&&w.status==='active')
          || (yearBce > 709 && this.sim.flags.yi718CityDue)))) this._openYi718CitySiege();
      if (yearBce === 709) {
        this._openYi709FieldBattle();
        this._stepRui709ExileToWei();
      }
      if (yearBce === 708) {
        this._openQin708InvadesRui();
        this._openZhouQin708SiegeWei();
      }
      if (yearBce <= 709 && yearBce > 704) this._tryQuwoBorderEncroachment();
      if (yearBce === 704 || (yearBce > 679 && yearBce < 704 && (this.sim.flags.yi709DukeCaptured
          || this.wars.some(w=>w.quwoConflict&&w.status==='active')))) this._openYi704Siege();
      if (yearBce === 703 && this.sim.seasonIndex >= 2) this._openGuo703Coalition();
      if (yearBce === 702) {
        this._openZhou702War();
        this._stepQin702RuiRestoration();
      }
      this._stepGuo702Appeal();
      if (yearBce === 679 && this.sim.seasonIndex >= 1) {
        for (const w of this.wars.slice()) {
          if (w.status === 'active' && w.phase === 'regroup' && (w.quwoConflict || w.warKind === 'yi718_city')) {
            this._endHistorical(w, '旧轮伐翼告结，晋国归属仍待最后一役。');
          }
        }
        this.openJin679Conquest();
      }
      for (const war of this.wars.slice()) {
        if (!war.campaignKey || war.status !== 'active' || war.warKind === 'nomad_expedition' || war.warKind === 'nomad_punitive') continue;
        if (war.warKind==='zhou_disobedience' && !this.sim.isZhouEnfeoffedPolity(war.targets[0]?.defender)) {
          this._endHistorical(war,'查无受封记录，撤回王师，不追究应召。');
          continue;
        }
        if (war.royalInterventionPending) {
          this._stepYiRoyalIntervention(war);
          continue;
        }
        const persistentYiWar=war.quwoConflict || war.warKind==='yi718_city';
        if (persistentYiWar && war.phase==='mediation') continue;
        if (persistentYiWar && war.phase==='regroup') {
          const wing=this.sim.settlementById.get('cap_yi'), quwo=this.sim.settlementById.get('town_quwo');
          if (wing?.owner!=='jin_yi' || wing.is_reserved_slot || wing.polityCollapsed
              || quwo?.owner!=='quwo' || quwo.is_reserved_slot || quwo.polityCollapsed) {
            this._endHistorical(war,'一方已失国或不再控制本城，无法继续争晋，按现有归属结案。');
          }
          continue;
        }
        if (war.marchAfterDay > this.sim.totalDays) continue;
        if (war.warKind === 'yi709_field') { this._stepYi709FieldBattle(war); continue; }
        if ((war.warKind === 'guo703_coalition' || war.royalRally) && war.phase === 'rally' && !this._stepGuo703Rally(war)) continue;
        const origin = this.sim.settlementById.get(war.originId);
        const armyIds = Array.isArray(war.armyIds) && war.armyIds.length > 0 ? war.armyIds : [war.armyId];
        const liveArmies = armyIds
          .map((aid) => this.actors.actors.find((a) => a.id === aid && (a.hp || 0) > 0))
          .filter(Boolean);
        const activeSieges = this.actors.combats.filter((c) => c.historicalWarId === war.id);
        if (war.royalRally && !activeSieges.length && !war.battles.some(b => b.target === war.targets[0]?.id)
          && war.royalRally.required.some(f => !liveArmies.some(a => a.faction === f))) {
          this._endHistorical(war, '联军尚未攻城便失去一路，不由余下一国独攻。');
          continue;
        }
        if (war.warKind === 'vassal_dispute') {
          for (const combat of activeSieges) this.actors.joinVassalDisputeDefenders(combat);
        }

        // 拓土远征与指定历史远征行军每日按标准军粮折耗随军口粮（0.85粮/季 ≈ 0.0095粮/人/日）
        if (war.warKind === 'expansion' || war.trackMarchGrain) {
          for (const army of liveArmies) {
            if (Number.isFinite(army.marchGrain) && !this.actors.isActorInCombat(army.id)) {
              army.marchGrain = Math.max(0, Number((army.marchGrain - Math.max(1, army.hp || 0) * 0.0095).toFixed(3)));
            }
          }
          if (war.trackMarchGrain && !activeSieges.length) {
            for (const army of liveArmies) {
              if (Number.isFinite(army.marchGrain) && army.marchGrain <= 0) {
                war.talks.push({ day: this.sim.totalDays, reason: `【缺粮撤军】${army.name}随军口粮告罄，撤回本邑。` });
                this.actors.finishHistoricalArmy(army, army.sourceSettlementId || war.originId);
                army.withdrawnFromWar = true;
              }
            }
          }
        }
        const remainingTrackable = liveArmies.filter((a) => !a.withdrawnFromWar && this.actors.actors.includes(a));
        if (war.trackMarchGrain && remainingTrackable.length === 0 && activeSieges.length === 0) {
          this._endHistorical(war, '征军因粮尽或道路阻绝撤还，未取战果。');
          continue;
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
            if (war.trackMarchGrain) {
              const route = this.actors.findPathAStar(army.provId, goal);
              const goalFlooded = Boolean(this.sim.provById.get(goal)?.isFloodedNow);
              if (!route?.length || (this.sim.floodActive && goalFlooded)) {
                army.path = [];
                if (this.sim.floodActive) {
                  if (army.blockedStatus !== 'flood_hold') {
                    army.blockedStatus = 'flood_hold';
                    war.talks.push({ day: this.sim.totalDays, reason: `【洪水阻道待援】${army.name}行军受水患阻隔，原地暂候退水。` });
                  }
                  if ((war.floodExtendDays || 0) < 45) {
                    war.floodExtendDays = (war.floodExtendDays || 0) + 1;
                    war.deadline += 1;
                  }
                } else {
                  army.blockedStatus = 'road_blocked';
                  army.roadBlockedDays = (army.roadBlockedDays || 0) + 1;
                  if (army.roadBlockedDays >= 3) {
                    war.talks.push({ day: this.sim.totalDays, reason: `【断路撤军】${army.name}赴【${settlement.name}】道路断绝已逾三日，撤军返城。` });
                    this.actors.finishHistoricalArmy(army, army.sourceSettlementId || war.originId);
                    army.withdrawnFromWar = true;
                  }
                }
                continue;
              }
              army.blockedStatus = null;
              army.roadBlockedDays = 0;
              if (army.path.at(-1) !== goal) army.path = route;
            } else if (army.path.at(-1) !== goal) {
              army.path = this.actors.findPathAStar(army.provId, goal);
            }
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
          if (war.warKind === 'zhou_qin_708_wei') {
            const partner = liveArmies.find((other) => other.id !== army.id && !other.withdrawnFromWar
              && other.provId !== goal && other.blockedStatus !== 'road_blocked'
              && (!Number.isFinite(other.marchGrain) || other.marchGrain > 0));
            if (partner) {
              war.convergeWaitUntilDay ||= this.sim.totalDays + 42;
              if (!war.convergeWaitLogged) {
                war.convergeWaitLogged = true;
                war.talks.push({ day: this.sim.totalDays, reason: `【待援会师】${army.name}先抵【${settlement.name}】，暂候友军会合围攻。` });
              }
              if (this.sim.totalDays < war.convergeWaitUntilDay) continue;
            }
          }
          if (war.royalRally && mainArmies.some(m => m.provId !== goal || this.actors.isActorInCombat(m.id))) continue;
          const hasMainEnRoute = isVanguard && viableMainArmies.some((m) => m.id !== army.id && m.provId !== goal);
          if (this.actors.beginHistoricalSiege(army, settlement, war.id, target.defender, war.warKind === 'vassal_dispute', { isVanguardSkirmish: hasMainEnRoute,allowPlayerTarget:target.allowPlayerTarget })) {
            war.phase = hasMainEnRoute ? 'vanguard' : 'siege';
          }
        }
      }
    }

    finishHistoricalCombat(combat, outcome) {
      const war = this.find(combat.historicalWarId);
      if (war?.warKind === 'yi709_field') {
        const captured = outcome === 'win';
        if (war.targets[0]) war.targets[0].state = 'settled';
        if (captured) this.sim.flags.yi709DukeCaptured = { day: this.sim.totalDays, combatId: combat.id };
        const reason = captured ? '曲沃野战得胜，俘晋哀侯；翼城未因此转属。' : '翼军未被曲沃击溃，未发生俘侯。';
        this.sim.pushEvent(`【陉庭野战】${reason}`);
        this._endHistorical(war, reason);
        return;
      }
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
        if (battle) battle.disposition = war.warKind === 'yi718_royal' ? '王命讨曲沃军得胜' : war.warKind === 'guo703_coalition' ? '联军得胜，议和撤兵' : '占领';
        if (war.warKind === 'yi718_periphery') this._settleHistoricalTarget(war, target);
        if (war.targets.length === 1 && !['expansion', 'vassal_dispute'].includes(war.warKind)) this._settleHistoricalTarget(war, target);
      } else if (battle) {
        battle.disposition = '攻坚受挫';
      }
      if (outcome !== 'win' && liveArmies.length === 0 && !anyActiveSiege) {
        this._endHistorical(war, '攻军败退，按实际占领结算。');
      } else if (!war.targets.some((item) => item.state === 'pending') && !anyActiveSiege) {
        const conclusion = war.warKind !== 'guo703_coalition' ? '按实际占领结算宣战目标。'
          : outcome === 'win' ? '联军得胜，按惩戒战目标议和撤兵。' : '联军未能攻克曲沃，回师。';
        this._endHistorical(war, conclusion, combat.player);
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
      if (war.warKind === 'zhou_disobedience') {
        const pledge=this.sim.getZhouEnfeoffedRealms()[target.defender];
        if (pledge) pledge.loyalty=Math.max(40,pledge.loyalty);
        target.state='settled';target.heldAtPeace=false;
        war.participants[war.attacker].objectives++;
        this.sim.pushEvent(`【王命问罪告结】${s.name}重新奉王命，城邑不易主。`);
        return;
      }
      if (war.warKind === 'yi718_royal' || war.warKind === 'guo703_coalition' || war.noAnnex || ['zhou_qin_708_wei', 'qin_708_rui'].includes(war.warKind)) {
        target.state = 'settled';
        target.heldAtPeace = false;
        const creditSide = war.warKind === 'zhou_qin_708_wei' ? (war.attacker || 'state_zhou') : war.attacker;
        if (war.participants[creditSide]) war.participants[creditSide].objectives++;
        if (war.warKind === 'zhou_qin_708_wei' && target.id === 'town_wei') {
          const wonBattle = war.battles.find((b) => b.target === 'town_wei' && b.result === '击溃敌军');
          if (wonBattle && this.sim.flags.ruiBoWan?.status === 'exiled_in_wei') {
            this.sim.flags.ruiBoWan = {
              ...this.sim.flags.ruiBoWan,
              status: 'captured_by_qin_zhou',
              locationId: war.qinOriginId || 'town_qin_border',
              capturedDay: this.sim.totalDays,
              capturedBy: 'zhou_qin',
              combatId: wonBattle.id,
            };
            const msg = '【王师秦师围魏】周、秦联军实克魏邑城下，执芮伯万归秦（未吞魏邑、解邑），载于《左传·桓公四年》。';
            war.talks.push({ day: this.sim.totalDays, reason: msg });
            this.sim.pushEvent(msg);
          }
        }
        return;
      }
      if (['yi718_periphery','yi718_city','yi704_siege','quwo_encroachment'].includes(war.warKind)) {
        if (this.sim.getPolityKeyForSettlement(s) !== 'jin_yi') {
          target.state = 'changed';
          return;
        }
        target.yiBefore718 = Object.fromEntries([
          'owner', 'affiliation', 'protectorId', 'suzerainSettlementId',
          'suzerainEntityUid', 'subType', 'relation',
        ].map(key => [key, s[key] ?? null]));
      }
      if (war.warKind === 'zhou702_guo') {
        target.guoBefore702 = Object.fromEntries([
          'owner', 'affiliation', 'protectorId', 'suzerainSettlementId',
          'suzerainEntityUid', 'subType', 'relation',
        ].map(key => [key, s[key] ?? null]));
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
      // Ordinary NPC expansion cannot create unlimited direct holdings through battlefield settlement.
      const admin = war.warKind === 'expansion' && war.attacker !== 'state_zhou' && war.attacker !== 'player'
        ? this.sim.getPolityCapital(war.attacker) || origin : null;
      let conqueredVassal = false;
      if (admin) {
        const usage = this.sim.getNpcDomainUsage(admin);
        const minTier = Math.max(3, (admin.tier || 4) - 1);
        const direct = (s.tier || 1) >= minTier && usage.direct < usage.directCap;
        if (!direct && usage.vassals >= usage.vassalCap) {
          target.state = 'settled'; target.heldAtPeace = false;
          war.talks.push({day:this.sim.totalDays,reason:s.name+'战败，但直辖和附庸名额均不足，未易主。'});
          return;
        }
        conqueredVassal = !direct;
      }
      s.owner = war.attacker;
      s.affiliation = war.attacker;
      s.protectorId = admin?.id || (s.tier >= 3 ? null : origin.id);
      s.suzerainSettlementId = s.protectorId;
      s.suzerainEntityUid = admin?.entityUid || (s.protectorId ? origin.entityUid : null);
      s.subType = admin ? (conqueredVassal ? 'vassal' : 'direct') : (s.tier >= 3 ? 'town' : 'direct');
      if (admin) Object.assign(s,{isVassal:conqueredVassal,isKinBranch:false,tributeToPlayer:false,
        vassalLoyalty:conqueredVassal ? 60 : 100,tributeLevel:'normal',suzerainId:null,
        nominalProtectorUid:null,nominalProtectorKey:null,nominalProtectionRequest:null});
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
      const wing=this.sim.settlementById.get('cap_yi');
      const quwo=this.sim.settlementById.get('town_quwo');
      if (this.sim.getHistoricalYearBce() > 679 && (war.quwoConflict || war.warKind==='yi718_city') && wing?.owner==='jin_yi' && !wing.is_reserved_slot && !wing.polityCollapsed
          && quwo?.owner==='quwo' && !quwo.is_reserved_slot && !quwo.polityCollapsed) {
        const day=this.sim.totalDays || 1;
        const ids=war.armyIds.length ? war.armyIds : [war.armyId];
        for (const id of ids) {
          const u=this.actors.actors.find(a=>a.id===id);
          if (u) this.actors.finishHistoricalArmy(u,u.sourceSettlementId || war.originId);
        }
        war.armyIds=[];
        war.phase='regroup';
        war.nextAttackDay=day+(war.warKind==='yi718_city'?60:war.warKind==='yi704_siege'?90:180);
        war.talks.push({day,reason});
        war.talks.push({day,reason:'本轮攻势收兵，晋、曲沃未停战，待兵粮恢复再出师。'});
        return;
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
        if (army) this.actors.finishHistoricalArmy(army, army.sourceSettlementId || war.originId);
      }
      for (const allyArmy of this.actors.actors.filter((a) => a.role === 'historical_ally' && a.historicalWarId === war.id)) {
        this.actors.finishHistoricalArmy(allyArmy, allyArmy.sourceSettlementId);
      }
      this.sim.settlePlayerWarInvitationOutcome?.({
        warId: war.id,
        victory: !war.targets.some((t) => t.heldAtPeace),
      });

      if (war.warKind === 'yi709_field') return;
      if (war.warKind === 'jin679_conquest') { this._concludeJin679Conquest(war); return; }
      if (war.warKind === 'jin661_geng_huo_wei') { this._concludeJin661GengHuoWei(war); return; }
      if (war.warKind === 'zhou702_guo') { this._recordGuo702Occupation(war); return; }
      if (war.warKind === 'guo703_coalition') {
        if (war.targets.some(t => t.state === 'settled')) {
          for (const faction of war.coalition703.marchedFactions || []) this.sim.setPolityTruce(faction, 'quwo', 120);
          const note = '【曲沃议和】联军得胜后撤兵，未兼并曲沃。';
          war.talks.push({ day: this.sim.totalDays, reason: note });
          this.sim.pushEvent(note);
        }
        return;
      }
      if (war.warKind === 'yi718_city' || war.warKind === 'yi704_siege') {
        this._queueYiRoyalIntervention(war);
        return;
      }
      if (war.warKind === 'yi718_royal') {
        this._restoreYi718Districts(war);
        const prior=this.find(war.yi718PriorWarId);
        if (prior && (prior.quwoConflict || prior.warKind==='yi718_city') && prior.phase==='mediation') {
          prior.status='closed';
          prior.phase='settled';
          prior.ended=this.sim.totalDays;
          prior.talks.push({day:prior.ended,reason:'翼城已历攻陷，王命干预按实战结果结算，争晋大战结案。'});
          this.recordMilestone('conclude',prior);
        }
        return;
      }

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
        this.actors.finishHistoricalArmy(army, war.warKind === 'yi709_field'
          ? (army.sourceSettlementId || war.originId) : war.originId);
      }
      if (dispute) this.sim.closeVassalDispute(dispute, reason);
    }

    supportHistorical(warId, targetId, ally) {
      const war = this.find(warId);
      const target = war?.targets.find((item) => item.id === targetId && item.state === 'pending');
      const s = target && this.historicalTarget(target);
      if (!war?.campaignKey || war.warKind === 'nomad_expedition' || war.warKind === 'yi709_field' || war.status !== 'active' || !s || !this.sim.isExplored(s.anchor_id)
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
        entry = { id: combat.id, day: this.sim.totalDays, place: war.warKind === 'yi709_field' ? '陉庭' : (combat.prov?.name || '野战'),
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
          || this.sim.isExplored(target.fieldOnly ? war.fieldProvId : this.sim.settlementById.get(target.id)?.anchor_id)
          || (isNomadCoalitionWar && (this.sim.isExplored(war.rally?.provId)
            || this.sim.isExplored(this.sim.nomadCamps?.find((c) => c.id === target.id)?.anchor_id)));
        const targets = war.targets.filter(show);
        if (war.campaignKey && !targets.length) return [];
        const fullReport = !war.campaignKey || isNomadCoalitionWar || targets.length === war.targets.length;
        const response = fullReport && war.warKind === 'yi718_city'
          ? this.wars.find((w) => w.yi718PriorWarId === war.id && w.campaignKey === 'HIST_718_ROYAL_INTERVENTION')
          : null;
        const trackedCampaign = response || (war.campaignKey === 'HIST_718_ROYAL_INTERVENTION' ? war : null);
        const royalArmiesOnMap = trackedCampaign?.status === 'active'
          ? this.actors.actors.filter(a => a.role === 'historical_army' && a.historicalWarId === trackedCampaign.id
            && a.hp > 0 && (this.sim.spectatorMode || this.sim.isVisible(a.provId)))
            .map(a => ({id:a.id,name:a.name,men:a.hp,provId:a.provId,tilesLeft:a.path?.length || 0}))
          : [];
        const royalArmyOnMap = royalArmiesOnMap.find(a=>a.id===trackedCampaign?.armyId) || royalArmiesOnMap[0] || null;
        const royalResponse = response ? { id: response.id, title: response.title, status: response.status,
          phase: response.phase, started: response.started, ended: response.ended, battles: response.battles.length,
          reason: response.talks.at(-1)?.reason || null,
        } : null;
        return [{ ...clone(war), royalResponse, royalArmyOnMap, royalArmiesOnMap, participants: fullReport ? Object.entries(war.participants).map(([id, value]) =>
          ({ id, name: id === 'coalition' ? '联军共同战果' : this.name(id), ...value })) : [],
        allianceInvites: isNomadCoalitionWar
          ? clone(war.allianceInvites || [])
          : (war.allianceInvites || []).filter((invite) => targets.some((target) => target.targetId === invite.targetId || target.id === invite.targetId)),
        battles: isNomadCoalitionWar
          ? clone(war.battles || [])
          : war.battles.filter((battle) => !war.campaignKey || war.warKind === "yi709_field" || targets.some((target) => target.id === battle.target)),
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

  return { WarLedger, HISTORICAL_CAMPAIGN_TABLE };
})();
