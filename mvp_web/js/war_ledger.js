window.HedongWar = (() => {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const amounts = () => ({ losses: 0, inflicted: 0, grain: 0, wealth: 0, salt: 0, objectives: 0 });
  const historicalNames = { quwo: '晋（曲沃）', jin_yi: '晋（翼城）', state_yu: '虞', state_guo: '虢' };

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
    }

    export() { return clone({ wars: this.wars, sequence: this.sequence }); }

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
      let war = this.wars.find((item) => !item.campaignKey && item.enemy === enemy && item.status === 'active');
      if (!war) {
        war = { id: 'war_' + ++this.sequence, enemy, name: this.name(enemy), status: 'active',
          started: this.sim.totalDays, participants: { player: amounts(), [enemy]: amounts() },
          targets: [], battles: [], talks: [] };
        this.wars.unshift(war);
        this.sim.flags.lastWarEventDay = this.sim.totalDays;
        this.sim.flags.lastWarEventType = 'declare';
      }
      const objective = defending || target;
      if (!war.targets.some((item) => item.id === objective.id)) {
        war.targets.push({ id: objective.id, name: objective.name, originalOwner: objective.owner });
      }
      return war;
    }

    find(id) { return this.wars.find((war) => war.id === id); }

    openHistorical(options) {
      const { campaignKey } = options;
      if (this.wars.some((war) => war.campaignKey === campaignKey && !war.previousWarId)) return null;
      return this._declareHistorical(options);
    }

    _declareHistorical({ campaignKey, title, attacker, originId, objectiveIds, passage, passageOwner, followUpId, previousWarId, twoArmies = false, allowAllianceRequests = false, modeTag = '史实基线' }) {
      const origin = this.sim.settlementById.get(originId);
      const targets = [...new Set(objectiveIds)].flatMap((id) => {
        const s = this.sim.settlementById.get(id);
        if (!s || s.is_reserved_slot || s.owner === attacker || this.sim.getPolityKeyForSettlement(s) === 'player') return [];
        const dist = origin ? (this.actors.findPathAStar(origin.anchor_id, s.anchor_id, false, { maxExpand: 900 })?.length || 999) : 999;
        return [{ id, uid: s.entityUid, name: s.name, originalOwner: s.owner, dist,
          defender: id === 'v_maojin' && s.owner === 'state_yu' ? 'state_guo' : this.opponent(s), state: 'pending' }];
      });
      if (!targets.length) return null;
      // 局势驱动行军次序：按当前地图实际可达距离由近及远排序
      if (targets.length > 1) targets.sort((a, b) => (a.dist || 999) - (b.dist || 999));
      const id = 'war_' + ++this.sequence;
      const war = { id, campaignKey, title, attacker, originId, passage, passageOwner, followUpId, previousWarId,
        twoArmies: Boolean(twoArmies), modeTag, allowAllianceRequests: Boolean(allowAllianceRequests),
        status: 'active', phase: 'march', started: this.sim.totalDays, deadline: this.sim.totalDays + 220,
        armyId: 'historical_' + id, armyIds: [], allianceInvites: [],
        participants: { [attacker]: amounts() }, targets, battles: [], talks: [] };
      for (const target of targets) war.participants[target.defender] ||= amounts();
      this.wars.unshift(war);
      this.sim.flags.lastWarEventDay = this.sim.totalDays;
      this.sim.flags.lastWarEventType = 'declare';
      return war;
    }

    evaluateHistoricalAllianceRequests(war, opts = {}) {
      if (!war || war.status !== 'active') return [];
      const defenders = [...new Set(war.targets.map((t) => t.defender).filter((d) => d && d !== war.attacker))];
      const defenderSeats = war.targets
        .map((t) => ({ target: t, seat: this.sim.settlementById.get(t.id) }))
        .filter((x) => x.seat && !x.seat.is_reserved_slot);
      if (!defenderSeats.length) return [];

      // 候选求盟对象：周边非参战、非天子、非攻方、非玩家控制的独立城镇
      const candidatePool = this.sim.settlements.filter((s) => (
        s && !s.is_reserved_slot && s.kind !== 'bandit'
        && (Number(s.tier) || 1) >= 4
        && s.owner !== war.attacker && s.owner !== 'state_zhou' && s.owner !== 'player'
        && !defenders.includes(s.owner)
      ));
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
        const relWithAttacker = Number(this.sim.diplomacyScores?.[allySeat.id] ?? 0);
        const hostileToDefender = Boolean(allySeat.hostileTo?.includes?.(targetSeat.owner));
        const sameJiClan = ['state_guo', 'state_yu', 'state_huo', 'state_wei', 'state_geng', 'state_rui', 'jieyi'].includes(allyPolity);
        const basis = (war.campaignKey === 'HIST_661_GENG_HUO_WEI' && sameJiClan) ? '沙盘推演 · 姬姓唇齿求盟' : '沙盘推演 · 局势邀约';

        let accepted = false;
        let reason = '';
        if (!reachable) {
          reason = '道路受阻或路途过远，无法派兵驰援。';
        } else if (busyInWar) {
          reason = '自身正卷入战事，无暇分兵。';
        } else if (hostileToDefender) {
          reason = '与求援方素有嫌隙，拒绝出兵。';
        } else if (availMen < 25 || (stock.grain || 0) < 40) {
          reason = '兵力或存粮不足，婉拒出兵。';
        } else if (relWithAttacker > 45 && allySeat.id !== forcedAllyId) {
          reason = '与晋交好，不愿开罪强邻。';
        } else {
          accepted = true;
          reason = '唇亡齿寒且兵粮尚足，应约发兵驰援！';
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
      return results;
    }

    historicalTarget(target) {
      const s = this.sim.settlementById.get(target.id);
      return s && !s.is_reserved_slot && s.entityUid === target.uid && s.owner === target.originalOwner
        && this.sim.getPolityKeyForSettlement(s) !== 'player' ? s : null;
    }

    knownHistoricalWars() {
      return this.wars.filter((war) => war.campaignKey && (war.participants.player || war.targets.some((target) =>
        this.sim.isExplored(this.sim.settlementById.get(target.id)?.anchor_id))));
    }

    stepHistorical() {
      for (const war of this.wars.slice()) {
        if (!war.campaignKey || war.status !== 'active') continue;
        if (war.marchAfterDay > this.sim.totalDays) continue;
        const origin = this.sim.settlementById.get(war.originId);
        const armyIds = Array.isArray(war.armyIds) && war.armyIds.length > 0 ? war.armyIds : [war.armyId];
        const liveArmies = armyIds
          .map((aid) => this.actors.actors.find((a) => a.id === aid && (a.hp || 0) > 0))
          .filter(Boolean);
        const activeSieges = this.actors.combats.filter((c) => c.historicalWarId === war.id);

        if (liveArmies.length === 0 && activeSieges.length === 0) {
          this._endHistorical(war, '军势已衰，按实际占领结算宣战目标。');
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
          if (army.provId !== goal) {
            if (army.path.at(-1) !== goal) army.path = this.actors.findPathAStar(army.provId, goal);
            continue;
          }
          if (this.actors.getCombatAtProv(goal)) continue;
          if (this.actors.beginHistoricalSiege(army, settlement, war.id, target.defender)) {
            war.phase = 'siege';
          }
        }
      }
    }

    finishHistoricalCombat(combat, outcome) {
      const war = this.find(combat.historicalWarId);
      const target = war?.targets.find((item) => item.id === combat.targetSettlement?.id && item.state === 'pending');
      if (!target) return;
      target.state = outcome === 'win' && this.historicalTarget(target) ? 'occupied' : 'repelled';
      war.phase = 'march';
      if (target.state === 'occupied') {
        const battle = war.battles.find((entry) => entry.id === combat.id);
        if (battle) battle.disposition = '占领';
        if (war.targets.length === 1) this._settleHistoricalTarget(war, target);
      }
      const armyIds = Array.isArray(war.armyIds) && war.armyIds.length > 0 ? war.armyIds : [war.armyId];
      const remainingArmies = armyIds.filter((aid) => this.actors.actors.some((a) => a.id === aid && (a.hp || 0) > 0));
      const anyActiveSiege = this.actors.combats.some((c) => c.historicalWarId === war.id && c.id !== combat.id);
      if (outcome !== 'win' && remainingArmies.length === 0 && !anyActiveSiege) {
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
      this.sim.dirtyTerritory = true;
    }

    _endHistorical(war, reason, survivors = null) {
      if (war.status !== 'active') return;
      for (const target of war.targets) {
        if (target.state === 'occupied') this._settleHistoricalTarget(war, target);
        if (target.state === 'pending') target.state = 'unsettled';
      }
      war.status = 'closed';
      war.phase = 'settled';
      war.ended = this.sim.totalDays;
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

      // 历史战役正式结算后，检验在位霸主是否正式战败
      if (typeof this.sim.resolveHegemonWarOutcome === 'function') {
        const hasMerit = (side) => {
          const sc = war.participants?.[side];
          return Boolean(sc && ((sc.inflicted || 0) > 0 || (sc.objectives || 0) > 0));
        };
        const heldAny = war.targets.some((t) => t.heldAtPeace);
        const heldAll = war.targets.length > 0 && war.targets.every((t) => t.heldAtPeace);
        const defenders = [...new Set(war.targets.map((t) => t.defender).filter(Boolean))];
        const alliedToAttacker = Object.keys(war.participants || {}).filter((s) =>
          s !== war.attacker && s !== 'coalition' && !defenders.includes(s) && hasMerit(s)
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
          const meritDefenders = defenders.filter((d) => hasMerit(d));
          const defAllies = Object.keys(war.participants || {}).filter((s) =>
            s !== war.attacker && s !== 'coalition' && !defenders.includes(s) && hasMerit(s)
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
      this.sim.flags.lastWarEventDay = this.sim.totalDays;
      this.sim.flags.lastWarEventType = 'peace';
    }

    supportHistorical(warId, targetId, ally) {
      const war = this.find(warId);
      const target = war?.targets.find((item) => item.id === targetId && item.state === 'pending');
      const s = target && this.historicalTarget(target);
      if (!war?.campaignKey || war.status !== 'active' || !s || !this.sim.isExplored(s.anchor_id)
        || ![war.attacker, target.defender].includes(ally)) return { ok: false, message: '此战已无法加入。' };
      return this.actors.orderHistoricalSupport(war, s, ally === war.attacker, ally === war.attacker ? s : this.sim.settlementById.get(war.originId));
    }

    side(actor) {
      return actor?.alliedDeployment?.allyId || actor?.faction || null;
    }

    warForCombat(combat) {
      if (combat.historicalWarId) return this.find(combat.historicalWarId);
      return this.wars.find((war) => war.status === 'active' &&
        !war.campaignKey &&
        (war.targets.some((t) => t.id === combat.targetSettlement?.id)
          || (war.enemy !== 'neutral' && (war.enemy === combat.enemy?.faction
            || war.enemy === combat.enemy?.homeSettlementId))));
    }

    battle(combat) {
      const war = this.warForCombat(combat);
      if (!war) return null;
      let entry = war.battles.find((item) => item.id === combat.id);
      if (!entry) {
        entry = { id: combat.id, day: this.sim.totalDays, place: combat.prov?.name || '野战',
          target: combat.targetSettlement?.id || null, participants: [], losses: {}, result: '交锋中' };
        war.battles.push(entry);
      }
      for (const unit of [...(combat.playerUnits || []), ...(combat.enemyUnits || [])]) {
        const actor = this.actors.actors.find((item) => item.id === unit.id);
        const side = this.side(actor) || unit.warFaction;
        if (!side) continue;
        unit.warFaction = side;
        if (!entry.participants.includes(side)) entry.participants.push(side);
        war.participants[side] ||= amounts();
      }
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
      if (war.campaignKey && sides.size > 1) {
        const hp = active.reduce((sum, item) => sum + (item.liveHp ?? item.contributeHp), 0);
        let cumulative = 0;
        let allocated = 0;
        for (const item of active) {
          cumulative += item.liveHp ?? item.contributeHp;
          const next = Math.floor(cumulative * loss / hp);
          war.participants[item.warFaction].inflicted += next - allocated;
          allocated = next;
        }
        return;
      }
      const inflictor = sides.size === 1 ? [...sides][0] : (side === 'player' && war.enemy ? war.enemy : 'coalition');
      war.participants[inflictor] ||= amounts();
      war.participants[inflictor].inflicted += loss;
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
      if (outcome === 'win' && battle.entry.target) {
        const attackers = [...new Set((combat.playerUnits || []).map((u) => u.warFaction).filter(Boolean))];
        battle.entry.claimant = attackers.length === 1 ? attackers[0] : 'coalition';
      }
    }

    capture(target, gains) {
      for (const war of this.wars) {
        if (war.campaignKey || war.status !== 'active' || !war.targets.some((item) => item.id === target.id)) continue;
        const battle = [...war.battles].reverse().find((entry) => entry.target === target.id && entry.claimant && !entry.disposition);
        if (!battle) continue;
        battle.disposition = target.is_reserved_slot ? '夷平' : '收附';
        war.participants[battle.claimant] ||= amounts();
        const stats = war.participants[battle.claimant];
        for (const key of ['grain', 'wealth', 'salt']) stats[key] += Math.max(0, Number(gains[key]) || 0);
        if (!target.is_reserved_slot) stats.objectives += 1;
      }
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
      this.sim.flags.lastWarEventDay = this.sim.totalDays;
      this.sim.flags.lastWarEventType = 'peace';
      return { ok: true, ...quote, sharedVictory: war.sharedVictory, message: quote.reason };
    }

    truceDays(target) {
      if (!target || target.owner === 'player') return 0;
      const side = this.opponent(target);
      return this.wars.reduce((days, war) => Math.max(days, war.enemy === side
        ? (war.truceUntil || 0) - this.sim.totalDays : 0), 0);
    }

    view() {
      return this.wars.flatMap((war) => {
        const show = (target) => !war.campaignKey || war.participants.player
          || this.sim.isExplored(this.sim.settlementById.get(target.id)?.anchor_id);
        const targets = war.targets.filter(show);
        if (war.campaignKey && !targets.length) return [];
        const fullReport = !war.campaignKey || targets.length === war.targets.length;
        return [{ ...clone(war), participants: fullReport ? Object.entries(war.participants).map(([id, value]) =>
          ({ id, name: id === 'coalition' ? '联军共同战果' : this.name(id), ...value })) : [],
        battles: war.battles.filter((battle) => !war.campaignKey || targets.some((target) => target.id === battle.target)),
        targets: targets.map((target) => ({ ...target, held: target.heldAtPeace ??
          (war.campaignKey ? target.state === 'occupied' : this.controlled(target)) })) }];
      });
    }
  }

  return { WarLedger };
})();
