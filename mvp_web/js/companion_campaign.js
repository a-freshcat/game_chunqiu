window.HedongCompanion = (() => {
  const ALLY = 'companion';
  const HOME = 'slot_w_fenmid';
  const OBJECTIVE = 'v_linjin';
  const PATROL = [11502, 8926, 6885];
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const ok = (message, details = {}) => ({ ok: true, message, ...details });
  const fail = (message) => ({ ok: false, message });
  const action = (id, label, target = null, unitId = null) => ({ id, label, target, unitId });
  const MILITARY = new Set(['player_army', 'companion_army', 'historical_army', 'historical_ally',
    'patrol', 'hostile', 'war_reinforcement', 'town_purge']);

  const ASYNC_ORDERS = new Set(['scout', 'envoy', 'siege', 'intercept']);

  class CompanionBriefing {
    constructor(campaign, seat = ALLY) {
      this.campaign = campaign;
      this.seat = seat;
    }

    get state() {
      const key = this.seat === ALLY ? 'intelligence' : 'playerIntelligence';
      return this.campaign.state[key] ??= {
        sequence: 0, alert: 0, acknowledged: 0, events: [], units: {}, targets: {}, battles: {}, receipts: [], intentions: [],
      };
    }

    seatVisible() {
      return this.seat === ALLY ? this.campaign.visible : this.campaign.sim.visibleProvIds;
    }

    record(type, detail, alert = true) {
      const state = this.state;
      const event = { seq: ++state.sequence, day: this.campaign.sim.totalDays, type, ...detail };
      state.events.push(event);
      if (state.events.length > 96) state.events.shift();
      if (alert) state.alert = event.seq;
    }

    acknowledgeThrough(seq = null) {
      const state = this.state;
      const target = seq == null ? state.sequence : Number(seq) || 0;
      if (target > state.acknowledged) state.acknowledged = target;
    }

    ownOrAllied(unit) {
      if (unit.faction === this.seat) return true;
      const partner = this.seat === ALLY ? 'player' : ALLY;
      return Boolean(this.campaign.state.alliance && unit.faction === partner);
    }

    estimateEta(unit) {
      if (!unit || !unit.path?.length) return { etaDays: null, etaText: null };
      const fn = this.campaign.actors?._estimateActorEtaDays;
      const raw = typeof fn === 'function' ? fn.call(this.campaign.actors, unit) : null;
      if (Number.isFinite(raw) && raw > 0) {
        const days = Math.max(1, Math.round(raw));
        return { etaDays: days, etaText: `预计 ${days} 日抵达` };
      }
      return { etaDays: null, etaText: '预计到达未知' };
    }

    waitReason(unit, order = null) {
      const c = this.campaign;
      if (!unit) return null;
      if (unit.deployedInCombatId) return '正在交战';
      if (unit.path?.length) {
        const nextProv = c.sim.provById.get(unit.path[0]);
        if (nextProv?.isFloodedNow) return '前路漫水受阻，暂缓行进';
        if (c.actors.getCombatAtProv?.(unit.path[0])) return '前路交战受阻';
        const prev = Object.hasOwn(this.state.units, unit.id) ? this.state.units[unit.id] : null;
        if (prev?.provId === unit.provId && (c.sim.totalDays - (prev.movedDay ?? c.sim.totalDays)) >= 2) {
          return '地形行进中，尚未跨格';
        }
        return null;
      }
      if (order) {
        const target = c.unit(order.target);
        const seen = target && this.seatVisible().has(target.provId);
        if (!seen) return '目标失联，停驻等待新线索或新命令';
      }
      if (unit.role === 'companion_scout' && c.state.offer === 'delivered' && !c.state.alliance) {
        return '盟书已递交，等待宗社答复';
      }
      if (this.seat === ALLY && c.state.warOffer?.status === 'pending') {
        return '收到参战邀约，等待答复';
      }
      if (c.sim.provById.get(unit.provId)?.isFloodedNow) return '当地漫水受阻';
      return '无当前行军或作战任务，待命';
    }

    watch(war) {
      const c = this.campaign;
      const state = this.state;
      const seen = this.seatVisible();
      const canTrackWar = Boolean(war && (this.seat === 'player' || c.state.alliance));
      const current = Object.create(null);
      for (const unit of c.actors.actors) {
        const own = unit.faction === this.seat;
        const friendly = this.ownOrAllied(unit);
        const enemy = Boolean(canTrackWar && unit.faction === war.enemy);
        if (unit.hp <= 0 || (!own && !seen.has(unit.provId))
            || (!own && !((friendly || enemy) && MILITARY.has(unit.role)))) continue;
        const id = unit.id;
        const place = c.sim.provById.get(unit.provId)?.name;
        const info = { name: unit.name, faction: unit.faction };
        const detail = { unitId: id, ...info, place };
        const previous = Object.hasOwn(state.units, id) ? state.units[id] : null;
        const goal = unit.path?.at(-1);
        const knownGoal = friendly && (own || seen.has(goal)) ? goal : undefined;
        const retreating = friendly && Boolean(unit.retreatingToAnchor || unit.deployment?.returning);
        const movedDay = previous?.provId === unit.provId ? (previous.movedDay ?? c.sim.totalDays) : c.sim.totalDays;
        const eta = own && unit.path?.length ? this.estimateEta(unit) : { etaDays: null, etaText: null };
        current[id] = { ...info, provId: unit.provId, movedDay, goal: knownGoal ?? null, retreating };
        if (enemy && previous?.faction !== unit.faction) this.record('enemy_seen', detail);
        if (friendly && knownGoal != null && previous?.goal == null) {
          this.record('march_started', { ...detail, ...(eta.etaText ? { etaDays: eta.etaDays, etaText: eta.etaText } : {}) }, false);
        }
        if (friendly && previous?.goal != null && previous.goal === unit.provId && goal == null) {
          this.record('arrived', detail);
        }
        if (retreating && !previous?.retreating) this.record('retreating', detail);
      }
      for (const [id, previous] of Object.entries(state.units)) {
        if (!Object.hasOwn(current, id) && previous.faction === war?.enemy && canTrackWar) {
          // 失联后仅记录部队名称与阵营，不泄露敌军实时位置
          this.record('lost_contact', { unitId: id, name: previous.name, faction: previous.faction });
        }
      }
      state.units = current;
      if (this.seat === ALLY) {
        if (c.state.alliance && c.state.warOffer?.status === 'pending' && state.invitation !== c.state.warOffer.id) {
          state.invitation = c.state.warOffer.id;
          this.record('war_invitation', { warId: state.invitation, side: 'player' });
        }
        if (c.state.warOffer?.status !== 'pending') state.invitation = null;
      } else {
        if (c.state.offer === 'delivered' && !c.state.alliance && state.invitation !== 'alliance_offer') {
          state.invitation = 'alliance_offer';
          this.record('alliance_invitation', { side: ALLY });
        }
        if (c.state.offer !== 'delivered' || c.state.alliance) state.invitation = null;
      }
      if (canTrackWar && state.war && state.war !== war?.id) {
        const ended = c.ledger.find(state.war);
        if (ended?.status === 'closed') this.record('war_closed', { warId: ended.id, result: ended.talks.at(-1)?.reason });
      } else if (!war && state.war) {
        const ended = c.ledger.find(state.war);
        if (ended?.status === 'closed') this.record('war_closed', { warId: ended.id, result: ended.talks.at(-1)?.reason });
      }
      state.war = canTrackWar ? (war?.id ?? null) : null;
      if (!canTrackWar) return;
      for (const target of war.targets) {
        const site = c.sim.settlementById.get(target.id);
        if (!site || !seen.has(site.anchor_id)) continue;
        const owner = site.is_reserved_slot ? null : site.owner;
        const key = war.id + ':' + target.id;
        const last = state.targets[key];
        if (!last) this.record('objective_seen', { warId: war.id, targetId: target.id, name: target.name, owner });
        else if (last.owner !== owner) {
          this.record('objective_changed', { warId: war.id, targetId: target.id, name: target.name, owner });
        }
        state.targets[key] = { owner, held: c.ledger.controlled(target), day: c.sim.totalDays };
      }
    }

    objective(war, target) {
      const site = this.campaign.sim.settlementById.get(target.id);
      const known = this.state.targets[war.id + ':' + target.id];
      return { name: target.name, held: known?.held ?? null, owner: known?.owner ?? null,
        observedDay: known?.day ?? null, visible: Boolean(site && this.seatVisible().has(site.anchor_id)) };
    }

    battle(combat, result, sightCurrent = false) {
      const c = this.campaign;
      const members = [combat.player, combat.enemy].filter(Boolean);
      const sides = [...(combat.playerUnits || []), ...(combat.enemyUnits || [])].map((u) => u.warFaction);
      const participant = (side) => sides.includes(side) || members.some((u) => u.faction === side);
      const partner = this.seat === ALLY ? 'player' : ALLY;
      const own = participant(this.seat);
      if (!own && !(c.state.alliance && participant(partner))) return;
      const key = combat.id;
      const known = this.state.battles[key];
      if (known?.result === result) return;
      if (!sightCurrent && this.seat === ALLY) c.updateSight(false);
      if (!own && !this.seatVisible().has(combat.prov?.id)) return;
      const type = result === '交锋中' ? 'battle_started' : ['撤退', '败退'].includes(result) ? 'battle_retreat' : 'battle_ended';
      this.state.battles[key] = { result, day: c.sim.totalDays };
      const ids = Object.keys(this.state.battles);
      if (ids.length > 96) delete this.state.battles[ids[0]];
      this.record(type, { battleId: key, result, resultFor: combat.player?.faction, place: combat.prov?.name,
        units: members.map((u) => ({ unitId: u.id, name: u.name, faction: u.faction })) });
    }

    receipt(request, result, alert = false) {
      const { id, label, target, unitId } = request;
      const isAsync = ASYNC_ORDERS.has(id);
      const stage = result.ok ? (isAsync ? 'received' : 'applied') : 'rejected';
      const completed = Boolean(result.ok && !isAsync);
      const receipt = {
        day: this.campaign.sim.totalDays,
        action: id,
        label: label || id,
        target: target ?? null,
        unitId: unitId ?? null,
        ok: result.ok,
        stage,
        completed,
        message: result.message,
      };
      this.state.receipts.push(receipt);
      if (this.state.receipts.length > 12) this.state.receipts.shift();
      if (!result.ok) {
        this.record('order_failed', receipt, alert);
      } else {
        this.record('order_received', {
          action: id,
          label: receipt.label,
          unitId: receipt.unitId,
          completed,
          stage,
          message: result.message,
        }, false);
      }
    }

    remember(text) {
      if (!text) return;
      this.state.intentions.push({ day: this.campaign.sim.totalDays, text });
      if (this.state.intentions.length > 8) this.state.intentions.shift();
    }

    formatEvent(event) {
      const prefix = `第 ${event.day} 日 · `;
      switch (event.type) {
        case 'war_invitation': return `${prefix}新邀约：收到参战邀请（${event.warId}）。`;
        case 'alliance_invitation': return `${prefix}新邀约：汾中使者递交盟书，等待答复。`;
        case 'enemy_seen': return `${prefix}发现敌军：${event.name} 现身于${event.place || '可见区域'}。`;
        case 'lost_contact': return `${prefix}敌军失联：已失去 ${event.name} 接触，当前位置未知。`;
        case 'order_received': {
          const msg = event.message || event.label || '';
          if (msg.startsWith('命令已接收') || msg.startsWith('命令已生效')) return `${prefix}${msg}`;
          return `${prefix}${event.completed ? '命令已生效' : '命令已接收（未完成）'}：${msg}`;
        }
        case 'order_failed': return `${prefix}命令未执行：${event.message || event.label}`;
        case 'order_ended': return `${prefix}任务中止：${event.unitName || event.unitId}（${event.reason}）。`;
        case 'march_started': return `${prefix}开始行军：${event.name}${event.etaText ? `（${event.etaText}）` : ''}。`;
        case 'arrived': return `${prefix}已抵达：${event.name} 到达${event.place || '目标位置'}。`;
        case 'retreating': return `${prefix}撤退中：${event.name} 正自${event.place || '前线'}后撤。`;
        case 'battle_started': return `${prefix}已接战：${event.place || '战地'}爆发战斗。`;
        case 'battle_retreat': return `${prefix}战果（撤退）：${event.place || '战地'}战斗以${event.result}结束。`;
        case 'battle_ended': return `${prefix}战果：${event.place || '战地'}战斗结束（${event.result}）。`;
        case 'objective_seen': return `${prefix}侦见目标：${event.name}。`;
        case 'objective_changed': return `${prefix}目标易手：${event.name}。`;
        case 'war_closed': return `${prefix}战事结束：${event.result || '已停战'}。`;
        default: return `${prefix}${event.type}`;
      }
    }

    summary(own) {
      const state = this.state;
      const c = this.campaign;
      const orders = own.flatMap((unit) => {
        const order = Object.hasOwn(c.state.orders, unit.id) ? c.state.orders[unit.id] : null;
        const action = order?.id || (unit.role === 'companion_scout'
          ? (c.state.offer === 'travelling' ? 'envoy' : 'scout') : 'march');
        if (!order && !unit.path?.length) return [];
        const phase = unit.deployedInCombatId ? '交战' : unit.path?.length ? '行军' : '等待';
        const eta = phase === '行军' ? this.estimateEta(unit) : { etaDays: null, etaText: null };
        const waitReason = this.waitReason(unit, order);
        return [{
          unitId: unit.id,
          action,
          target: order?.target ?? unit.path.at(-1),
          phase,
          ...(phase === '行军' ? { etaDays: eta.etaDays, etaText: eta.etaText } : {}),
          ...(waitReason ? { waitReason } : {}),
        }];
      });
      const unseen = state.events.filter((event) => event.seq > state.acknowledged);
      const sliced = unseen.slice(-32);
      const digest = [];
      for (const ev of sliced) {
        const line = this.formatEvent(ev);
        if (digest.at(-1) !== line) digest.push(line);
      }
      return {
        through: state.sequence,
        alert: state.alert,
        hasNewChanges: sliced.length > 0,
        digest,
        changes: sliced,
        omitted: Math.max(0, state.sequence - state.acknowledged - Math.min(32, unseen.length)),
        coordination: {
          intentions: state.intentions,
          orders,
          receipts: state.receipts,
          outcomes: state.events.filter((e) => ['arrived', 'objective_changed', 'battle_retreat', 'battle_ended', 'war_closed', 'order_ended'].includes(e.type)).slice(-8),
        },
      };
    }

    lookup(query) {
      const c = this.campaign;
      if (query.kind === 'chronicle') {
        return { kind: 'chronicle', events: this.state.events.slice(-24) };
      }
      const unit = c.unit(query.id);
      if (!unit || (unit.faction !== this.seat && !this.seatVisible().has(unit.provId))) {
        return { kind: 'unit', id: query.id, available: false, status: '当前无法确认该部队。' };
      }
      const eta = unit.path?.length ? this.estimateEta(unit) : { etaDays: null, etaText: null };
      return { kind: 'unit', available: true, id: unit.id, name: unit.name, faction: unit.faction,
        troops: unit.hp, place: c.sim.provById.get(unit.provId)?.name,
        fighting: Boolean(unit.deployedInCombatId), marching: Boolean(unit.path?.length),
        ...(eta.etaText ? { etaDays: eta.etaDays, etaText: eta.etaText } : {}) };
    }
  }

  class CompanionCampaign {
    constructor(sim, actors, events, ledger, mode) {
      this.sim = sim;
      this.actors = actors;
      this.events = events;
      this.ledger = ledger;
      this.mode = mode;
      this.briefings = {};
      if (mode === 'companion') {
        this.briefings[ALLY] = new CompanionBriefing(this, ALLY);
        this.briefing = this.briefings[ALLY];
        this.ledger.onBattleObserved = (combat, result) => this.briefing.battle(combat, result);
      } else if (mode === 'test') {
        this.briefings[ALLY] = new CompanionBriefing(this, ALLY);
        this.briefings.player = new CompanionBriefing(this, 'player');
        this.briefing = this.briefings[ALLY];
        this.ledger.onBattleObserved = (combat, result) => {
          for (const b of Object.values(this.briefings)) b.battle(combat, result);
        };
      }
      this.reset();
    }

    reset(saved = null) {
      this.state = saved ? copy(saved) : { contact: null, offer: 'none', alliance: false,
        explored: [], joined: [], warOffer: null, messages: [], plans: [], orders: {}, log: [],
        patrol: 0, lastDecisionKey: '', seed: 65825, reinforcement: {}, replay: [] };
      this.visible = new Set();
      this.updateSight(false);
    }

    export() { return copy(this.state); }

    random() {
      this.state.seed = ((Math.imul(this.state.seed, 1664525) + 1013904223) >>> 0);
      return this.state.seed / 4294967296;
    }

    loadFixture() {
      const save = copy(window.HEDONG_COMPANION_START);
      if (!this.sim.importState(save.sim) || !this.actors.importActorsState(save.actors)
        || !this.events.importState(save.events)) throw new Error('盟军固定剧本载入失败。');
      this.reset();
      this.ledger.reset();
      const main = this.sim.settlementById.get(this.sim.playerSettlementId);
      const base = this.sim.settlementById.get(HOME);
      Object.assign(base, { name: '汾中小邑', is_reserved_slot: false, owner: ALLY,
        relation: 'neutral', hierarchy: 'village', subType: 'neutral', households: 26,
        stability: 70, stock: { grain: 420, wealth: 145, salt: 22, wood: 110 } });
      for (const id of base.tiles) this.sim.provById.get(id).owner = ALLY;
      main.tier = 4;
      this.sim.households = { core: 24, inlaw: 22, external: 74, serf: 19 };
      main.households = this.sim.totalHouseholds();
      this.sim.resources.grain = 850;
      this.sim.setSpeed(0);
      this.sim.dirtyTerritory = true;
      this.makeUnit('alliance_scout', '汾中斥候', ALLY, 'companion_scout', base, 5, 'unit_militia_wood');
      this.makeUnit('alliance_army', '汾中协军', ALLY, 'companion_army', base, 58);
      this.makeUnit('alliance_player', '宗社征军', 'player', 'player_army', main, 58);
      this.actors.selectedActorId = 'alliance_player';
      this.sim.refreshVisibility(this.actors.actors);
      this.updateSight(false);
      this.events.nextRollDay = this.sim.totalDays + 180;
      this.record('scenario', '前658年·临晋盟军剧本已就绪。');
    }

    makeUnit(id, name, faction, role, home, hp, unitKey = 'unit_inf_bronze') {
      const unit = { id, name, faction, role, homeSettlementId: home.id, originSettlementId: home.id,
        sourceSettlementId: home.id, provId: home.anchor_id, unitKey, spriteType: unitKey,
        hp, maxHp: hp, morale: 82, maxMorale: 95, chariot: false, facing: 1,
        ambush: false, ambushDaysLeft: 0, path: [], stepProgress: 0 };
      this.actors.actors.push(unit);
      return unit;
    }

    record(type, message) {
      this.state.log.push({ day: this.sim.totalDays, type, message });
    }

    post(side, message) {
      const text = String(message || '').trim().slice(0, 500);
      if (!text || !this.state.alliance) return fail('盟约成立后可以发送文字。');
      this.state.messages.push({ id: this.state.messages.length + 1, side, text, day: this.sim.totalDays });
      return ok('已送达。');
    }

    unit(id) { return this.actors.actors.find((unit) => unit.id === id && unit.hp > 0); }

    updateSight(markContact = true) {
      this.visible.clear();
      const base = this.sim.settlementById.get(HOME);
      if (base?.owner !== ALLY) return;
      const groups = [[base.tiles, 3], ...this.actors.actors.filter((unit) => unit.faction === ALLY && unit.hp > 0)
        .map((unit) => [[unit.provId], unit.role === 'companion_scout' ? 3 : 2])];
      for (const [tiles, radius] of groups) {
        for (const id of this.sim.bfsGraphDist(tiles, false, radius).keys()) this.visible.add(id);
      }
      this.state.explored = [...new Set([...this.state.explored, ...this.visible])];
      if (!markContact || this.state.contact) return;
      const scout = this.unit('alliance_scout');
      const home = this.sim.settlementById.get(this.sim.playerSettlementId);
      if (!scout || !home) return;
      const scoutSight = this.sim.bfsGraphDist([scout.provId], false, 3);
      const playerUnit = this.actors.actors.find((unit) => unit.faction === 'player' && unit.hp > 0 && scoutSight.has(unit.provId));
      const anchor = scoutSight.has(home.anchor_id) ? home.anchor_id : playerUnit?.provId;
      if (anchor === undefined) return;
      this.state.contact = { day: this.sim.totalDays, anchor };
      this.record('contact', '汾中斥候已在地图上发现宗社。');
    }

    activeWar() {
      return this.ledger.wars.find((war) => war.status === 'active' && war.targets.some((target) => target.id === OBJECTIVE));
    }

    actions(side) {
      const choices = [];
      const state = this.state;
      const war = this.activeWar();
      const pendingEvent = this.events.pendingEvent?.event;
      if (side === 'player' && pendingEvent) {
        for (const [index, option] of (pendingEvent.choices || []).entries()) {
          if (this.events.checkChoiceReq(option).ok && this.events.checkChoiceAffordable(pendingEvent, option).ok) {
            choices.push(action('event_choice', pendingEvent.title + ' · ' + option.label, index, pendingEvent.id));
          }
        }
        return choices.length ? choices : [action('event_choice', '资粮竭蹶 · 暂罢其议', -1, pendingEvent.id)];
      }
      if (side === ALLY) {
        const scout = this.unit('alliance_scout');
        if (!state.contact && scout && scout.path.length === 0) {
          const target = PATROL.slice(state.patrol).find((id) => id !== scout.provId);
          if (target !== undefined) choices.push(action('scout', '沿汾中商道侦察', target, scout.id));
        }
        if (state.contact && scout && ['none', 'deferred'].includes(state.offer) && !state.alliance
          && (state.offer !== 'deferred' || this.sim.totalDays >= (state.reofferDay || 0))) {
          choices.push(action('envoy', '遣斥候递交盟书', state.contact.anchor, scout.id));
        }
        if (state.warOffer?.status === 'pending' && war?.id === state.warOffer.id) {
          choices.push(action('join', '接受参战邀请', war.id), action('decline_war', '暂缓参战', war.id));
        }
      } else {
        if (state.alliance && this.sim.getNpcAlliance(HOME)) choices.push(action('dissolve_alliance', '解除盟约'));
        if (state.offer === 'delivered' && !state.alliance) {
          choices.push(action('accept', '接受盟约'), action('defer', '暂缓答复'), action('decline', '拒绝盟约'));
        }
        if (state.alliance && !war) {
          const target = this.sim.settlementById.get(OBJECTIVE);
          if (this.sim.isExplored(target?.anchor_id) && this.sim.canDeclareNpcWar(OBJECTIVE).ok) {
            choices.push(action('declare', '以攻取临晋为战争目标', OBJECTIVE));
          }
        }
        if (war) {
          if (state.alliance && !state.joined.includes(war.id) && state.warOffer?.status !== 'pending') {
            choices.push(action('invite', '邀请汾中小邑参战', war.id));
          }
          const army = this.unit('alliance_player');
          const target = this.sim.settlementById.get(OBJECTIVE);
          if (army && !army.deployedInCombatId && target?.owner !== 'player' && !target?.is_reserved_slot
            && army.targetAttackSettlementId !== target.id && !this.actors.pendingConquest) {
            choices.push(action('siege', '进军攻取临晋', target.id, army.id));
          }
          if (this.actors.pendingConquest?.settlement?.id === OBJECTIVE) {
            choices.push(action('capture', '收附临晋', OBJECTIVE), action('raze', '破村掳口', OBJECTIVE));
          }
        }
      }
      if (war && (side === 'player' || state.joined.includes(war.id))) {
        const army = this.unit(side === 'player' ? 'alliance_player' : 'alliance_army');
        if (army && !army.deployedInCombatId && !this.state.orders[army.id]) {
          for (const target of this.actors.actors) {
            const seen = side === ALLY ? this.visible.has(target.provId) : this.sim.isVisible(target.provId);
            if (seen && target.faction === war.enemy && target.hp > 0 && !target.deployedInCombatId
              && ['patrol', 'hostile', 'war_reinforcement'].includes(target.role)
              && this.state.orders[army.id]?.target !== target.id) {
              choices.push(action('intercept', '截击' + target.name, target.id, army.id));
            }
          }
        }
        if (side === 'player' && !this.actors.pendingConquest
          && !this.actors.combats.some((c) => this.ledger.warForCombat(c) === war)) {
          choices.push(action('peace', '请求按当前战果停战', war.id), action('surrender', '我方认输停战', war.id));
        }
      }
      return choices;
    }

    briefingFor(side, forAgent = true) {
      if (this.mode === 'test') return this.briefings?.[side] || null;
      return side === ALLY && forAgent ? (this.briefing || null) : null;
    }

    acknowledgeBriefing(side) {
      const b = this.briefingFor(side, true);
      if (b) b.acknowledgeThrough();
    }

    observe(side, forAgent = true) {
      const briefing = this.briefingFor(side, forAgent);
      if (briefing) {
        if (side === ALLY) this.updateSight(false);
        for (const combat of this.actors.combats) briefing.battle(combat, '交锋中', true);
      }
      const own = this.actors.actors.filter((unit) => unit.faction === side && unit.hp > 0);
      const seen = side === ALLY ? this.visible : this.sim.visibleProvIds;
      const home = this.sim.settlementById.get(side === ALLY ? HOME : this.sim.playerSettlementId);
      const asUnit = (unit, isOwn = false) => {
        const base = {
          id: unit.id, name: unit.name, troops: unit.hp, province: unit.provId,
          ...(briefing ? { faction: unit.faction } : {}),
          place: this.sim.provById.get(unit.provId)?.name,
          fighting: Boolean(unit.deployedInCombatId),
          marching: Boolean(unit.path?.length),
        };
        if (briefing && isOwn) {
          const order = Object.hasOwn(this.state.orders, unit.id) ? this.state.orders[unit.id] : null;
          if (unit.path?.length) {
            const eta = briefing.estimateEta(unit);
            base.etaDays = eta.etaDays;
            base.etaText = eta.etaText;
          }
          const wr = briefing.waitReason(unit, order);
          if (wr) base.waitReason = wr;
        }
        return base;
      };
      const war = this.activeWar();
      briefing?.watch(war);
      return { side, day: this.sim.totalDays, home: home?.name,
        stores: side === ALLY ? home?.stock : this.sim.resources,
        ownedUnits: own.map((u) => asUnit(u, true)),
        visibleUnits: this.actors.actors.filter((unit) =>
          unit.faction !== side && unit.hp > 0 && seen.has(unit.provId)).slice(0, 28).map((u) => asUnit(u, false)),
        contact: Boolean(this.state.contact), alliance: this.state.alliance, offer: this.state.offer,
        war: war && (side === 'player' || this.state.alliance)
          ? { id: war.id, targets: war.targets.map((target) => briefing ? briefing.objective(war, target)
            : ({ name: target.name, held: this.ledger.controlled(target) })),
            joined: this.state.joined.includes(war.id), lastPeace: war.talks.at(-1)?.reason } : null,
        actions: this.actions(side),
        messages: this.state.alliance ? this.state.messages.slice(-12) : [],
        plans: this.state.alliance ? this.state.plans.slice(-8) : [],
        ...(briefing ? { briefing: briefing.summary(own) } : {}) };
    }

    move(unit, tile, quiet = true) {
      return this.actors.orderMove(unit.id, tile, { allowNonPlayer: unit.faction !== 'player', quiet, singleOnly: true });
    }

    execute(side, request) {
      if (side === ALLY && this.briefings?.[ALLY]) this.updateSight(false);
      const receipt = this.applyCommand(side, request);
      const seatBriefing = this.briefingFor(side, true);
      if (seatBriefing && request?.id) seatBriefing.receipt(request, receipt);
      if (this.mode === 'test' && receipt.ok) this.state.replay.push({ day: this.sim.totalDays, side,
        action: { id: request.id, target: request.target ?? null, unitId: request.unitId ?? null } });
      return receipt;
    }

    sendMessage(text) {
      const receipt = this.post('player', text);
      if (this.mode === 'test' && receipt.ok) {
        this.state.replay.push({ day: this.sim.totalDays, message: this.state.messages.at(-1).text });
      }
      return receipt;
    }

    applyCommand(side, request) {
      if (!['player', ALLY].includes(side)) return fail('无法识别指令席位。');
      const choice = this.actions(side).find((item) => item.id === request?.id
        && item.target === (request.target ?? null) && item.unitId === (request.unitId ?? null));
      if (!choice) return fail('局势已变化，或该席位无权下达这条指令。');
      const war = this.activeWar();
      let result;
      switch (choice.id) {
        case 'event_choice':
          result = this.events.resolveChoice(choice.target);
          if (!result.ok) return fail(result.msg || '此事件已处理。');
          break;
        case 'scout': {
          const unit = this.unit(choice.unitId);
          result = this.move(unit, choice.target);
          if (!result.ok) return fail(result.reason);
          this.state.patrol = PATROL.indexOf(choice.target) + 1;
          break;
        }
        case 'envoy': {
          const unit = this.unit(choice.unitId);
          result = this.move(unit, choice.target);
          if (!result.ok) return fail(result.reason);
          this.state.offer = 'travelling';
          unit.reportBadge = '盟';
          break;
        }
        case 'accept': {
          const home = this.sim.settlementById.get(HOME);
          const pact = this.sim.formNpcAlliance(home.id, { acceptedContact: true });
          if (!pact.ok) return fail(pact.msg);
          this.state.alliance = true;
          this.state.offer = 'accepted';
          this.post(ALLY, '汾中愿与宗社为盟。若有共同目标，遣信与我商量。');
          break;
        }
        case 'dissolve_alliance': {
          result = this.sim.dissolveNpcAlliance(HOME);
          if (!result.ok) return fail(result.msg);
          this.state.alliance = false;
          this.state.offer = 'deferred';
          this.state.reofferDay = this.sim.totalDays + 30;
          if (this.state.warOffer?.status === 'pending') this.state.warOffer = null;
          break;
        }
        case 'defer':
          this.state.offer = 'deferred';
          this.state.reofferDay = this.sim.totalDays + 30;
          break;
        case 'decline': this.state.offer = 'declined'; break;
        case 'declare':
          result = this.sim.declareNpcWar(choice.target);
          if (!result.ok) return fail(result.msg);
          this.prepareEnemyForces(this.activeWar());
          break;
        case 'invite':
          this.state.warOffer = { id: choice.target, status: 'pending' };
          this.post('player', '邀请汾中小邑参加临晋之战。');
          break;
        case 'join':
          this.state.warOffer.status = 'accepted';
          this.state.joined.push(choice.target);
          war.participants[ALLY] ||= { losses: 0, inflicted: 0, grain: 0, wealth: 0, salt: 0, objectives: 0 };
          this.post(ALLY, '汾中同意参战。我军由我指挥，可商量夹击援军。');
          break;
        case 'decline_war':
          this.state.warOffer.status = 'declined';
          this.post(ALLY, '汾中暂缓参战，请容我重新衡量兵力。');
          break;
        case 'siege':
          this.actors.selectedActorId = choice.unitId;
          result = this.actors.attackVillage(choice.target, { mode: 'formal' });
          if (!result.ok) return fail(result.msg);
          break;
        case 'capture':
        case 'raze':
          result = this.actors.resolvePendingConquest(choice.id === 'capture' ? 'vassal' : 'enslave');
          if (!result?.ok) return fail(result?.msg || '该处置当前无法执行。');
          break;
        case 'intercept': {
          const unit = this.unit(choice.unitId);
          const target = this.unit(choice.target);
          result = this.move(unit, target.provId);
          if (!result.ok) return fail(result.reason);
          this.state.orders[unit.id] = { id: choice.id, target: target.id, lastSeen: target.provId, war: war.id };
          if (side === ALLY) {
            const moving = !this.briefing || unit.path.length > 0;
            const text = (moving ? '我军已出发截击' : '我军已下令截击') + target.name + '。';
            this.state.plans.push({ text, unitId: unit.id, target: target.id, status: moving ? '行军中' : '已下令' });
            this.post(ALLY, text);
          }
          break;
        }
        case 'peace':
        case 'surrender': {
          const receipt = this.ledger.negotiate(choice.target, choice.id === 'surrender');
          if (receipt.ok) this.record(choice.id, receipt.message);
          return receipt;
        }
        default: return fail('未知指令。');
      }
      this.record(choice.id, choice.label);
      if (ASYNC_ORDERS.has(choice.id)) {
        const u = choice.unitId ? this.unit(choice.unitId) : null;
        const b = this.briefingFor(side, true);
        const eta = b && u?.path?.length ? b.estimateEta(u) : { etaText: null };
        const detail = eta.etaText ? `（行军中，${eta.etaText}，尚未完成）` : '（尚未完成）';
        return ok(`命令已接收：${choice.label}${detail}。`, { stage: 'received', completed: false });
      }
      return ok(choice.label + '。', { stage: 'applied', completed: true });
    }

    prepareEnemyForces(war) {
      if (!war || this.state.reinforcement[war.id]) return;
      this.state.reinforcement[war.id] = true;
      const target = this.sim.settlementById.get(OBJECTIVE);
      const ruler = this.sim.settlementById.get('cap_jieyi');
      const screen = this.makeUnit('screen_' + war.id, '解邑先遣军', war.enemy, 'war_reinforcement', ruler, 18, 'unit_militia_wood');
      const reserve = this.makeUnit('reserve_' + war.id, '解邑援军', war.enemy, 'war_reinforcement', ruler, 34);
      screen.provId = 8926;
      reserve.warReserve = war.id;
      reserve.targetSettlementId = target.id;
      this.record('reinforce', '解邑先遣军进入临晋外道，宗主援军尚可反攻。');
    }

    step() {
      this.updateSight();
      if (this.state.alliance && !this.sim.getNpcAlliance(HOME)) {
        this.state.alliance = false;
        this.record('alliance', '汾中盟约已因势力变化失效。');
      }
      const scout = this.unit('alliance_scout');
      if (this.state.offer === 'travelling' && scout) {
        if (scout.provId === this.state.contact.anchor) {
          this.state.offer = 'delivered';
          this.record('invitation', '汾中使者已递交盟书。');
        } else if (!scout.path.length) {
          this.state.offer = 'none';
          this.record('invitation', '使者行路受阻，等待再次遣使。');
        }
      }
      const war = this.activeWar();
      if (war) {
        this.prepareEnemyForces(war);
        this.stepCounterattack(war);
      }
      for (const [unitId, order] of Object.entries(this.state.orders)) {
        const unit = this.unit(unitId);
        const target = this.unit(order.target);
        const plan = this.state.plans.findLast((item) => item.unitId === unitId && item.target === order.target);
        const orderSide = unit?.faction || (unitId === 'alliance_army' ? ALLY : 'player');
        const seatBrief = this.briefingFor(orderSide, true);
        const tracked = Boolean(seatBrief && (orderSide === ALLY || this.mode === 'test'));
        const seen = target && (orderSide === ALLY ? this.visible.has(target.provId) : this.sim.isVisible(target.provId));
        const warActive = this.ledger.find(order.war)?.status === 'active';
        if (tracked && (!unit || !warActive)) {
          delete this.state.orders[unitId];
          const endReason = unit ? '战事已结' : '部队已离场';
          if (plan) plan.status = unit ? '战事已结' : '协军已离场';
          seatBrief.record('order_ended', { unitId, unitName: unit?.name || unitId, reason: endReason }, false);
          continue;
        }
        if (tracked && !seen) {
          if (unit.deployedInCombatId) continue;
          if (unit.provId === order.lastSeen) {
            delete this.state.orders[unitId];
            if (plan) plan.status = '失去接触';
            seatBrief.record('order_ended', { unitId, unitName: unit.name, reason: '已抵达最后发现位置，目标失联' }, true);
            if (orderSide === ALLY) this.post(ALLY, '我军已到最后发现的位置，当前无法确认目标去向。');
          } else if (unit.path.at(-1) !== order.lastSeen) {
            const result = this.move(unit, order.lastSeen);
            if (!result.ok) {
              delete this.state.orders[unitId];
              if (plan) plan.status = '行军受阻';
              seatBrief.receipt({ ...order, unitId }, fail(result.reason), true);
            }
          }
          continue;
        }
        if (!unit || !target || !warActive) {
          delete this.state.orders[unitId];
          if (plan && plan.status === '行军中') {
            plan.status = '目标已离场';
            this.post(ALLY, '目标已离场，我军等待新的协同计划。');
          }
          continue;
        }
        if (unit.deployedInCombatId || target.deployedInCombatId) continue;
        if (seen) order.lastSeen = target.provId;
        if (seen && unit.provId === target.provId && this.actors._startCombat(unit, target)) {
          delete this.state.orders[unitId];
          if (plan) {
            plan.status = '已接战';
            this.post(ALLY, '已在地图上接战' + target.name + '，损耗会进入战争记录。');
          }
        } else if (unit.path.at(-1) !== order.lastSeen && unit.provId !== order.lastSeen) {
          const result = this.move(unit, order.lastSeen);
          if (tracked && !result.ok) {
            delete this.state.orders[unitId];
            if (plan) plan.status = '行军受阻';
            this.briefing.receipt({ ...order, unitId }, fail(result.reason), true);
          }
        } else if (!seen && unit.provId === order.lastSeen) {
          delete this.state.orders[unitId];
          if (plan) {
            plan.status = '失去接触';
            this.post(ALLY, '斥候失去敌军踪迹，我军已停在最后发现的位置。');
          }
        }
      }
    }

    stepCounterattack(war) {
      const objective = war.targets.find((target) => target.id === OBJECTIVE);
      if (!objective || !this.ledger.controlled(objective) || !war.talks.some((talk) => !talk.accepted)) return;
      const reserve = this.unit('reserve_' + war.id);
      if (!reserve || reserve.deployedInCombatId) return;
      const target = this.sim.settlementById.get(objective.id);
      if (reserve.provId !== target.anchor_id) {
        if (!reserve.path.length) this.move(reserve, target.anchor_id);
        return;
      }
      const guards = this.actors.actors.find((unit) => ['player', ALLY].includes(unit.faction) && unit.hp > 0
        && ['player_army', 'companion_army'].includes(unit.role) && unit.provId === reserve.provId && !unit.deployedInCombatId);
      if (guards) {
        this.actors._startCombat(guards, reserve);
        return;
      }
      if (this.actors.getCombatAtProv(reserve.provId)) return;
      Object.assign(target, { owner: war.enemy, relation: 'hostile', subType: 'direct', protectorId: 'cap_jieyi',
        isVassal: false, tributeToPlayer: false, suzerainSettlementId: null, suzerainEntityUid: null });
      for (const id of target.tiles) this.sim.provById.get(id).owner = war.enemy;
      this.sim.hostileSettlementIds.add(target.id);
      this.sim.dirtyTerritory = true;
      this.record('counterattack', '解邑援军夺回临晋，目标恢复为未达成。');
    }

    localDecision() {
      const view = this.observe(ALLY, false);
      const choice = view.actions.find((item) => ['scout', 'envoy', 'join'].includes(item.id))
        || view.actions.find((item) => item.id === 'intercept');
      if (choice) return this.execute(ALLY, choice);
      if (view.alliance && view.messages.at(-1)?.side === 'player') {
        return this.post(ALLY, this.state.orders.alliance_army
          ? '协军仍在执行已商定的截击，接战后我会通报战况。' : '收到。汾中协军在待命，等参战邀约或斥候报告新的目标。');
      }
      return null;
    }
  }

  const LABOR_LABELS = {
    farm: '农耕',
    water: '水利',
    craft: '采伐',
    road: '筑路',
    recon: '斥候',
    trade: '行商',
  };

  function normalizePersonaCard(card) {
    if (!card || typeof card !== 'object') return null;
    const clean = (v, max = 160) => String(v || '').trim().slice(0, max);
    const name = clean(card.name, 24) || '河东客宗';
    return {
      prompt: clean(card.prompt, 240),
      name,
      traits: clean(card.traits, 120) || '审慎务实',
      speechStyle: clean(card.speechStyle, 120) || '言辞简明古雅，重信守诺',
      priorities: clean(card.priorities, 160) || '先稳粮储与基建，再图交涉拓土',
      taboos: clean(card.taboos, 120) || '不轻启无名之战，不违契约',
      summary: clean(card.summary, 200) || `${name}立足河东，循势自守。`,
      confirmed: Boolean(card.confirmed),
      lockedAt: card.lockedAt || null,
    };
  }

  class SandboxCompanionCampaign {
    constructor(sim, actors, events, ledger, opts = {}) {
      this.sim = sim;
      this.actors = actors;
      this.events = events;
      this.ledger = ledger;
      this.mode = 'sandbox_companion';
      this.isSandboxCompanion = true;
      this.briefing = null;
      this._initControlMode = opts.controlMode === 'bridge' ? 'bridge' : 'api';
      this._lastBridgePacket = null;
      this.reset();
      if (opts.personaCard) this.setPersonaCard(opts.personaCard);
    }

    _createDefaultBridgeState() {
      const rand = Math.floor(Math.random() * 1e6).toString(36);
      return {
        sessionId: `hedong_${Date.now().toString(36)}_${rand}`,
        turnId: 0,
        pendingTurn: null,
        consumedTurns: [],
        skippedTurns: [],
        supersededTurns: [],
        lastReceipt: null,
        pausedByBridge: false,
        prevSpeed: 1,
        stateVersion: 0,
      };
    }

    reset(saved = null) {
      if (saved && typeof saved === 'object') {
        this.state = copy(saved);
        this.state.controlMode = this.state.controlMode === 'bridge' ? 'bridge' : (this._initControlMode || 'api');
        this.state.bridge = this.state.bridge && typeof this.state.bridge === 'object'
          ? { ...this._createDefaultBridgeState(), ...copy(this.state.bridge) }
          : this._createDefaultBridgeState();
        this.state.personaCard = normalizePersonaCard(this.state.personaCard);
        this.state.messages ||= [];
        this.state.log ||= [];
        this.state.receipts ||= [];
        this.state.intentions ||= [];
        this.state.explored ||= [];
        this.state.discoveredSettlementIds ||= [];
        this.state.discoveredUnitIds ||= [];
        this.state.lastSeenUnits ||= {};
        this.state.scoutMission ||= null;
        this.state.structuredEvents ||= [];
        this.state.emittedEventKeys ||= [];
        this.state.pendingNonBlockingReasons ||= [];
        if (this.state.foundingRevision == null) this.state.foundingRevision = 0;
        if (this.state.lastHandledMessageId == null) this.state.lastHandledMessageId = 0;
        if (this.state.lastDecidedSeason == null) this.state.lastDecidedSeason = -1;
        if (this.state.nextDecisionDay == null) this.state.nextDecisionDay = 0;
      } else {
        this.state = {
          controlMode: this._initControlMode || 'api',
          bridge: this._createDefaultBridgeState(),
          personaCard: null,
          contact: null,
          alliance: false,
          allianceProposal: null,
          messages: [],
          log: [],
          receipts: [],
          intentions: [],
          explored: [],
          discoveredSettlementIds: [],
          discoveredUnitIds: [],
          lastSeenUnits: {},
          scoutMission: null,
          structuredEvents: [],
          emittedEventKeys: [],
          pendingNonBlockingReasons: [],
          hasPendingStateRefresh: false,
          foundingRevision: 0,
          lastHandledMessageId: 0,
          lastDecidedSeason: -1,
          nextDecisionDay: 0,
          lastDecisionKey: '',
          lastAlertSeq: 0,
          acknowledgedAlertSeq: 0,
        };
      }
      this._lastBridgePacket = null;
      this.visible = new Set(this.sim.companionSeat?.visibleProvIds || []);
      this.updateSight(false);
    }

    export() {
      // 严禁导出任何 API 密钥或请求地址，仅导出本局沙盘陪玩状态与锁定角色卡
      return copy(this.state);
    }

    setPersonaCard(card) {
      const normalized = normalizePersonaCard(card);
      if (!normalized) return null;
      normalized.confirmed = true;
      normalized.lockedAt ||= new Date().toISOString();
      this.state.personaCard = normalized;
      this.record('persona', `已确认本局 AI 角色卡：${normalized.name}`);
      return normalized;
    }

    record(type, message) {
      this.state.log.push({ day: this.sim.totalDays, type, message });
      if (this.state.log.length > 80) this.state.log.shift();
    }

    _emitStructuredEvent(type, summary, detail = {}, dedupKey = null) {
      this.state.emittedEventKeys ||= [];
      this.state.structuredEvents ||= [];
      if (dedupKey && this.state.emittedEventKeys.includes(dedupKey)) return null;
      if (dedupKey) {
        this.state.emittedEventKeys.push(dedupKey);
        if (this.state.emittedEventKeys.length > 200) this.state.emittedEventKeys.shift();
      }
      const seq = (this.state.structuredEvents[this.state.structuredEvents.length - 1]?.seq || 0) + 1;
      const evt = { seq, day: this.sim.totalDays, type, summary, detail: detail || {} };
      this.state.structuredEvents.push(evt);
      if (this.state.structuredEvents.length > 40) this.state.structuredEvents.shift();
      this.record(type, summary);
      return evt;
    }

    _queueNonBlockingReason(reason) {
      if (!reason) return;
      this.state.pendingNonBlockingReasons ||= [];
      if (!this.state.pendingNonBlockingReasons.includes(reason)) {
        this.state.pendingNonBlockingReasons.push(reason);
      }
    }

    _pushReceipt(req, res) {
      const entry = {
        day: this.sim.totalDays,
        action: req?.id || 'unknown',
        label: req?.label || req?.id || '行动',
        target: req?.target ?? null,
        ok: Boolean(res?.ok),
        code: res?.code || null,
        message: res?.message || res?.msg || '',
      };
      this.state.receipts.push(entry);
      if (this.state.receipts.length > 16) this.state.receipts.shift();
      return entry;
    }

    remember(text) {
      const t = String(text || '').trim().slice(0, 240);
      if (!t) return;
      this.state.intentions.push({ day: this.sim.totalDays, text: t });
      if (this.state.intentions.length > 8) this.state.intentions.shift();
    }

    getAiName() {
      const s = this.sim.getSeatSettlement('companion');
      return this.state.personaCard?.name || s?.name || '河东客宗';
    }

    getAiSettlement() {
      return this.sim.getSeatSettlement('companion');
    }

    needsFounding() {
      return Boolean(this.sim.phase === 'playing' && this.sim.playerSettlementId && this.sim.companionSeat && !this.getAiSettlement());
    }

    getDiplomaticStatus() {
      const s = this.getAiSettlement();
      return this.sim.getSettlementDiplomaticTags(s?.id || null);
    }

    syncCompanionScout() {
      const seat = this.sim.companionSeat;
      const home = this.getAiSettlement();
      if (!seat || !home) return null;
      const want = Math.max(0, Math.min(2, Math.floor(seat.labor?.recon || 0)));
      const existing = this.actors.actors.find((u) => u.id === 'sandbox_companion_scout' && u.hp > 0);
      if (want <= 0) {
        if (existing) existing.hp = 0;
        return null;
      }
      const targetHp = want * 2;
      if (existing) {
        existing.maxHp = targetHp;
        if (existing.hp > targetHp) existing.hp = targetHp;
        return existing;
      }
      const scout = {
        id: 'sandbox_companion_scout',
        name: `${this.getAiName()}斥候`,
        faction: ALLY,
        role: 'companion_scout',
        homeSettlementId: home.id,
        originSettlementId: home.id,
        sourceSettlementId: home.id,
        provId: home.anchor_id,
        unitKey: 'unit_militia_wood',
        spriteType: 'unit_militia_wood',
        hp: targetHp,
        maxHp: targetHp,
        morale: 80,
        maxMorale: 90,
        chariot: false,
        facing: 1,
        ambush: false,
        ambushDaysLeft: 0,
        path: [],
        stepProgress: 0,
      };
      this.actors.actors.push(scout);
      return scout;
    }

    updateSight(markContact = true) {
      const seat = this.sim.companionSeat;
      const home = this.getAiSettlement();
      this.visible.clear();
      if (!seat || !home) return;
      const groups = [
        [home.tiles || [home.anchor_id], 3],
        ...this.actors.actors
          .filter((u) => u.faction === ALLY && u.hp > 0)
          .map((u) => [[u.provId], u.role === 'companion_scout' ? 3 : 2]),
      ];
      // 正式结盟后与玩家共享盟友视野（中立未结盟时严格保持视野隔离）
      if (this.state.alliance || this.sim.getNpcAlliance?.(home.id)) {
        for (const ps of this.sim.settlements || []) {
          if (!ps.is_reserved_slot && (ps.owner === 'player' || this.sim.isDirectPlayerSubject?.(ps))) {
            groups.push([ps.tiles && ps.tiles.length ? ps.tiles : [ps.anchor_id], 3]);
          }
        }
        for (const pu of this.actors.actors || []) {
          if (pu.faction === 'player' && (pu.hp ?? 0) > 0 && pu.provId) {
            groups.push([[pu.provId], pu.role === 'player_scout' ? 3 : 2]);
          }
        }
      }
      for (const [tiles, radius] of groups) {
        for (const id of this.sim.bfsGraphDist(tiles, false, radius).keys()) this.visible.add(id);
      }
      seat.visibleProvIds = [...this.visible];
      seat.exploredProvIds = [...new Set([...(seat.exploredProvIds || []), ...this.visible])];
      this.state.explored = seat.exploredProvIds;
      if (home.tiles?.some((tid) => this.sim.isExplored(tid))) {
        home.discoveredByPlayer = true;
      }

      // 1. 席位视野内首次发现聚落与部队（严格按 this.visible 过滤，绝不泄漏战争迷雾；读档去重不重报）
      this.state.discoveredSettlementIds ||= [];
      this.state.discoveredUnitIds ||= [];
      this.state.lastSeenUnits ||= {};
      const mission = this.state.scoutMission;
      for (const s of this.sim.settlements) {
        if (!s || s.is_reserved_slot || s.id === home.id) continue;
        if (!(s.tiles || [s.anchor_id]).some((tid) => this.visible.has(tid))) continue;
        if (!this.state.discoveredSettlementIds.includes(s.id)) {
          this.state.discoveredSettlementIds.push(s.id);
          const dir = this.sim.getCompassDirection(home.anchor_id, s.anchor_id);
          const dirText = dir.label !== '未知' ? `${dir.label}方向` : '周边';
          const summary = `首次发现聚落：【${s.name}】（位于${dirText}，规模约 ${s.households || 0} 户）。`;
          if (mission) {
            mission.discoveredDuringMission ||= [];
            if (!mission.discoveredDuringMission.includes(s.name)) mission.discoveredDuringMission.push(s.name);
          }
          const emitted = this._emitStructuredEvent('scout_discovered', summary, {
            kind: 'settlement',
            id: s.id,
            name: s.name,
            direction: dir.label,
          }, `discover_s:${s.id}`);
          if (emitted && markContact) this._queueNonBlockingReason('scout_discovered');
        }
      }

      const visibleForeignUnitIds = new Set();
      for (const u of this.actors.actors) {
        if (!u || u.faction === ALLY || (u.hp || 0) <= 0) continue;
        if (!this.visible.has(u.provId)) continue;
        visibleForeignUnitIds.add(u.id);
        const pr = this.sim.provById.get(u.provId);
        const place = pr?.name || '可见地域';
        this.state.lastSeenUnits[u.id] = {
          id: u.id,
          name: u.name,
          faction: u.faction,
          place,
          province: u.provId,
          lastDay: this.sim.totalDays,
          currentlyVisible: true,
        };
        if (!this.state.discoveredUnitIds.includes(u.id)) {
          this.state.discoveredUnitIds.push(u.id);
          const summary = `首次发现部队：${u.name}（位于${place}）。`;
          if (mission) {
            mission.discoveredDuringMission ||= [];
            if (!mission.discoveredDuringMission.includes(u.name)) mission.discoveredDuringMission.push(u.name);
          }
          const emitted = this._emitStructuredEvent('scout_discovered', summary, {
            kind: 'unit',
            id: u.id,
            name: u.name,
            faction: u.faction,
            place,
          }, `discover_u:${u.id}`);
          if (emitted && markContact) this._queueNonBlockingReason('scout_discovered');
        }
      }
      // 离开视野的目标仅保留最后可见地点与日期，绝不更新之后去向
      for (const [uid, entry] of Object.entries(this.state.lastSeenUnits)) {
        if (!visibleForeignUnitIds.has(uid)) {
          entry.currentlyVisible = false;
        }
      }

      if (!markContact || this.state.contact) return;
      const pHome = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      if (!pHome || pHome.is_reserved_slot) return;
      const aiSeesPlayerHome = (pHome.tiles || [pHome.anchor_id]).some((tid) => this.visible.has(tid));
      const playerSeesAiHome = (home.tiles || [home.anchor_id]).some((tid) => this.sim.isVisible(tid) || this.sim.isExplored(tid));
      const aiSeesPlayerUnit = this.actors.actors.some((u) => u.faction === 'player' && u.hp > 0 && this.visible.has(u.provId));
      const playerSeesAiUnit = this.actors.actors.some((u) => u.faction === ALLY && u.hp > 0 && this.sim.isVisible(u.provId));
      if (aiSeesPlayerHome || playerSeesAiHome || aiSeesPlayerUnit || playerSeesAiUnit) {
        this.establishContact({ anchor: pHome.anchor_id });
      }
    }

    establishContact(opts = {}) {
      if (this.state.contact) return this.state.contact;
      const home = this.getAiSettlement();
      if (home) home.discoveredByPlayer = true;
      this.state.contact = {
        day: this.sim.totalDays,
        anchor: opts.anchor ?? this.sim.settlementById.get(this.sim.playerSettlementId)?.anchor_id ?? null,
      };
      this.state.lastAlertSeq += 1;
      this.record('contact', `已与【${this.getAiName()}】建立外交接触，双方现可书信往来。`);
      return this.state.contact;
    }

    post(side, message) {
      const text = String(message || '').trim().slice(0, 500);
      if (!text) return fail('消息内容不能为空。');
      if (!this.state.contact) return fail('需先在地图上建立外交接触后方可书信往来。');
      const entry = { id: this.state.messages.length + 1, side, text, day: this.sim.totalDays };
      this.state.messages.push(entry);
      if (this.state.messages.length > 60) this.state.messages.shift();
      return ok('已送达。', { messageEntry: entry });
    }

    sendMessage(text) {
      // 发送消息本身不改变结盟状态，也不构成正式盟约
      const receipt = this.post('player', text);
      if (receipt.ok) this.state.lastAlertSeq += 1;
      return receipt;
    }

    _syncAllianceFact() {
      const home = this.getAiSettlement();
      if (!home) {
        this.state.alliance = false;
        return;
      }
      const realAllied = Boolean(this.sim.getNpcAlliance(home.id));
      if (this.state.alliance && !realAllied) {
        this.state.alliance = false;
        if (this.state.allianceProposal?.status === 'accepted') {
          this.state.allianceProposal = { ...this.state.allianceProposal, status: 'broken', brokenDay: this.sim.totalDays };
        }
        this.state.lastAlertSeq += 1;
        this.record('alliance', `与【${home.name}】的盟约因势力归属或外交变动已失效。`);
      } else if (!this.state.alliance && realAllied) {
        this.state.alliance = true;
      }
    }

    _canProposeAlliance(side) {
      if (!this.state.contact) return false;
      const home = this.getAiSettlement();
      if (!home) return false;
      const diplo = this.getDiplomaticStatus();
      if (diplo.relationKey === 'ally' || diplo.relationKey === 'hostile' || diplo.vassal) return false;
      if (this.state.allianceProposal?.status === 'pending') return false;
      return this.sim.canFormNpcAlliance(home.id, { acceptedContact: true }).ok;
    }

    actions(side) {
      this._syncAllianceFact();
      const choices = [];
      const home = this.getAiSettlement();
      if (side === ALLY) {
        if (this.needsFounding()) {
          const cacheKey = `${this.state.foundingRevision || 0}:${this.sim.settlements.length}:${this.sim.playerSettlementId || ''}:${this.sim.totalDays}`;
          let candidates;
          if (this._foundingCache?.key === cacheKey) {
            candidates = this._foundingCache.candidates;
          } else {
            candidates = this.sim.getSeatFoundingCandidates(ALLY, { limit: 8 });
            this._foundingCache = { key: cacheKey, candidates };
          }
          for (const c of candidates) {
            choices.push({
              id: 'found_settlement',
              label: `于【${c.name}】建邑（${c.terrain} · ${c.waterTag} · ${c.floodRisk}）`,
              target: c.tileId,
              unitId: null,
              meta: c,
            });
          }
          return choices;
        }
        if (!home || !this.sim.companionSeat) return choices;
        const seat = this.sim.companionSeat;
        const labor = seat.labor || {};
        // 1. 正式外交行动（与聊天严格分离）
        if (this.state.allianceProposal?.status === 'pending' && this.state.allianceProposal.proposer === 'player') {
          const canAccept = this.sim.canFormNpcAlliance(home.id, { acceptedContact: true }).ok;
          if (canAccept) choices.push(action('accept_alliance', '正式接受宗社结盟提议', home.id));
          choices.push(action('decline_alliance', '婉拒宗社结盟提议', home.id));
        } else if (this._canProposeAlliance(ALLY)) {
          choices.push(action('propose_alliance', '向宗社正式提出结盟', home.id));
        }
        // 2. 基础营建（复用引擎同口径校验；修路按已探视野列出可选线路，并支持取消在建工程）
        for (const proj of this.sim.getSeatConstructionOptions(ALLY)) {
          choices.push({
            id: 'construct',
            label: proj.label,
            target: proj.id,
            unitId: null,
            ...(proj.targetKey ? { targetKey: proj.targetKey } : {}),
          });
        }
        // 2.5 荒滩寻盐（应急采盐 + 解锁土法煎盐，与主玩家同口径，冷却 2 季）
        const forecastForSalt = this.sim.forecastSeatSeason(ALLY);
        const saltNeedNow = forecastForSalt?.saltNeed || 10;
        if ((seat.resources?.salt || 0) < Math.max(30, saltNeedNow * 3) && this.sim.canSeatForageSalt?.(ALLY)?.ok) {
          choices.push(action(
            'forage_salt',
            seat.bitterSaltUnlocked
              ? '荒滩寻盐（耗 15 粮 8 木，应急采得 14 盐 · 冷却 2 季）'
              : '荒滩寻盐（耗 15 粮 8 木，采得 14 盐并解锁土法煎盐 · 冷却 2 季）',
            home.id
          ));
        }
        // 3. 劳力调配（单步合法转移，复用引擎规则）
        const arableCap = this.sim.getSettlementArableCap(home);
        const shiftSpecs = [
          ['farm', 'craft', 1, '调 1 户农耕转入采伐木石'],
          ['farm', 'water', 1, '调 1 户农耕转入水利防汛'],
          ['farm', 'recon', 1, '调 1 户农耕编为斥候探图'],
          ['craft', 'farm', 1, '调 1 户采伐转回农耕'],
          ['water', 'farm', 1, '调 1 户水利转回农耕'],
          ['recon', 'farm', 1, '撤回 1 户斥候归农'],
        ];
        if (seat.bitterSaltUnlocked) {
          shiftSpecs.unshift(
            ['farm', 'salt', 1, '调 1 户农耕煎熬苦盐（每季耗 5 木产 6 盐）'],
            ['craft', 'salt', 1, '调 1 户采伐转入煎熬苦盐（每季耗 5 木产 6 盐）'],
            ['salt', 'farm', 1, '撤回 1 户煎盐归农']
          );
        }
        if (seat.roadProject?.active) {
          shiftSpecs.unshift(['farm', 'road', 1, '调 1 户农耕投入修路'], ['craft', 'road', 1, '调 1 户采伐投入修路']);
        }
        for (const [fromSlot, toSlot, count, label] of shiftSpecs) {
          if ((labor[fromSlot] || 0) < count) continue;
          if (toSlot === 'farm' && (labor.farm || 0) + count > arableCap) continue;
          if (toSlot === 'recon' && (labor.recon || 0) + count > 2) continue;
          if (toSlot === 'salt' && (!seat.bitterSaltUnlocked || (labor.salt || 0) + count > 2)) continue;
          if (toSlot === 'road' && !seat.roadProject?.active) continue;
          choices.push({ id: 'labor_shift', label, target: `${fromSlot}->${toSlot}:${count}`, unitId: null, fromSlot, toSlot, count });
        }
        // 4. 税率调整
        for (const [rate, label] of [[0.15, '调低田租至 15%（薄赋安民）'], [0.25, '恢复常规田租 25%'], [0.40, '提高田租至 40%（聚粮备急）']]) {
          if (Math.abs((seat.taxRate || 0.25) - rate) > 0.01) {
            choices.push(action('set_tax', label, rate));
          }
        }
        // 5. 斥候按八方位巡探（附相对方位、距离格数与预计行程，绝不拿地块 ID 冒充方向）
        const scout = this.actors.actors.find((u) => u.id === 'sandbox_companion_scout' && u.hp > 0);
        if (scout && (!scout.path || scout.path.length === 0)) {
          const exploredSet = new Set([...(seat.exploredProvIds || []), ...(this.visible || [])]);
          const dirKeys = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
          const dirTargets = [];
          for (const dirKey of dirKeys) {
            const t = typeof this.actors.findDirectionalScoutTarget === 'function'
              ? this.actors.findDirectionalScoutTarget(scout, dirKey, { exploredSet, maxDist: 8, minDist: 3 })
              : null;
            if (t) dirTargets.push(t);
          }
          dirTargets.sort((a, b) => (Number(b.unexplored) - Number(a.unexplored)) || (b.distance - a.distance));
          for (const t of dirTargets.slice(0, 4)) {
            const distText = Number.isFinite(t.distance) ? `约 ${t.distance} 格` : '距离未知';
            const etaText = Number.isFinite(t.etaDays) ? `预计 ${t.etaDays} 日` : '预计未知';
            const placeSuffix = t.knownPlace ? `（${t.knownPlace}一带）` : '';
            choices.push({
              id: 'scout_move',
              label: `向${t.direction}探查，${distText}，${etaText}${placeSuffix}`,
              target: t.tileId,
              unitId: scout.id,
              dirKey: t.dirKey,
              direction: t.direction,
              distance: t.distance,
              etaDays: t.etaDays,
            });
          }
        }
        // 6. 派商队买盐 / 互市（复用引擎实账与玩家对外交易底线口径）
        const activeSeatCaravans = this.actors.actors.filter((u) => u.role === 'seat_caravan' && u.seatId === ALLY && !u._settled);
        if (activeSeatCaravans.length === 0 && typeof this.actors.canDispatchSeatCaravan === 'function') {
          const seenSet = new Set([...(this.visible || []), ...(seat.exploredProvIds || [])]);
          const tradeTargets = this.sim.settlements.filter((s) => (
            s && !s.is_reserved_slot && s.id !== home.id && s.kind !== 'bandit'
            && (s.tiles || [s.anchor_id]).some((tid) => seenSet.has(tid))
          ));
          const saltLow = (seat.resources?.salt || 0) < 40;
          const grainLow = (seat.resources?.grain || 0) < 120;
          const pairs = [];
          if (saltLow) {
            pairs.push({ sellKey: 'wealth', buyKey: 'salt', prio: 1 }, { sellKey: 'grain', buyKey: 'salt', prio: 2 });
          } else {
            pairs.push({ sellKey: 'wealth', buyKey: 'salt', prio: 4 });
          }
          if (grainLow) pairs.push({ sellKey: 'wealth', buyKey: 'grain', prio: 2 });
          pairs.push({ sellKey: 'grain', buyKey: 'wealth', prio: 3 }, { sellKey: 'wood', buyKey: 'wealth', prio: 4 });
          const cands = [];
          for (const targetS of tradeTargets) {
            for (const pair of pairs) {
              const chk = this.actors.canDispatchSeatCaravan(ALLY, targetS.id, pair);
              if (!chk.ok) continue;
              cands.push({
                targetS,
                pair,
                quote: chk.tradeSpec,
                steps: Math.max(1, chk.path.length),
              });
            }
          }
          cands.sort((a, b) => (a.pair.prio - b.pair.prio) || (a.steps - b.steps));
          const pickedKeys = new Set();
          for (const c of cands) {
            if (pickedKeys.size >= 4) break;
            const k = `${c.targetS.id}:${c.pair.sellKey}:${c.pair.buyKey}`;
            if (pickedKeys.has(k)) continue;
            pickedKeys.add(k);
            choices.push({
              id: 'dispatch_caravan',
              label: `派商队赴【${c.targetS.name}】${c.quote.label}（往返约 ${c.steps * 2} 格）`,
              target: c.targetS.id,
              unitId: null,
              sellKey: c.pair.sellKey,
              buyKey: c.pair.buyKey,
            });
          }
        }
        return choices;
      }

      // 人类玩家席位在陪玩面板中的正式外交按钮
      if (home && this.sim.getNpcAlliance(home.id)) choices.push(action('dissolve_alliance', '解除盟约', home.id));
      if (this.state.allianceProposal?.status === 'pending' && this.state.allianceProposal.proposer === ALLY) {
        if (home && this.sim.canFormNpcAlliance(home.id, { acceptedContact: true }).ok) {
          choices.push(action('accept_alliance', '接受结盟', home.id));
        }
        choices.push(action('decline_alliance', '婉拒结盟', home.id));
      } else if (this._canProposeAlliance('player')) {
        choices.push(action('propose_alliance', '提出结盟', home.id));
      }
      return choices;
    }

    observe(side, forAgent = true) {
      this._syncAllianceFact();
      this.updateSight(false);
      const seat = this.sim.companionSeat;
      const home = this.getAiSettlement();
      const diplo = this.getDiplomaticStatus();
      const pHome = this.sim.playerSettlementId ? this.sim.settlementById.get(this.sim.playerSettlementId) : null;
      const seen = side === ALLY ? this.visible : this.sim.visibleProvIds;
      const ownUnits = this.actors.actors
        .filter((u) => u.faction === side && u.hp > 0)
        .map((u) => ({
          id: u.id,
          name: u.name,
          troops: u.hp,
          province: u.provId,
          place: this.sim.provById.get(u.provId)?.name,
          marching: Boolean(u.path?.length),
        }));
      const visibleUnits = this.actors.actors
        .filter((u) => u.faction !== side && u.hp > 0 && seen.has(u.provId))
        .slice(0, 20)
        .map((u) => ({
          id: u.id,
          name: u.name,
          faction: u.faction,
          troops: u.hp,
          province: u.provId,
          place: this.sim.provById.get(u.provId)?.name,
        }));
      const visibleSettlements = this.sim.settlements
        .filter((s) => !s.is_reserved_slot && s.id !== home?.id && (s.tiles || [s.anchor_id]).some((tid) => seen.has(tid)))
        .slice(0, 12)
        .map((s) => ({
          id: s.id,
          name: s.name,
          owner: s.owner,
          tier: s.tier || 1,
          households: s.households || 0,
        }));
      const actList = this.actions(side);
      const isFounding = this.needsFounding();
      const forecast = home ? this.sim.forecastSeatSeason(ALLY) : null;
      return {
        mode: 'sandbox_companion',
        side,
        day: this.sim.totalDays,
        year: this.sim.year,
        season: '春夏秋冬'[this.sim.seasonIndex] || '春',
        phase: this.sim.phase === 'founding' ? 'waiting_player_founding' : (isFounding ? 'ai_founding' : 'playing'),
        personaCard: this.state.personaCard,
        aiName: this.getAiName(),
        home: home ? {
          id: home.id,
          name: home.name,
          anchorId: home.anchor_id,
          tier: home.tier || 1,
          tiles: home.tiles?.length || 0,
          households: this.sim.getSeatTotalHouseholds(ALLY),
          floodDefenseLv: home.floodDefenseLv || 0,
          addons: [...(home.addons || [])],
        } : null,
        route: seat?.route || this.sim.route,
        difficulty: seat?.difficulty || this.sim.difficulty,
        stores: side === ALLY ? (seat ? { ...seat.resources } : null) : { ...this.sim.resources },
        labor: side === ALLY ? (seat ? { ...seat.labor } : null) : { ...this.sim.labor },
        taxRate: side === ALLY ? seat?.taxRate : this.sim.taxRate,
        stability: side === ALLY ? seat?.stability : this.sim.stability,
        prestige: side === ALLY ? seat?.prestige : this.sim.prestige,
        roadProject: side === ALLY && seat?.roadProject?.active
          ? {
              title: seat.roadProject.title,
              remaining: seat.roadProject.pendingIds.length,
              built: seat.roadProject.builtIds?.length || 0,
              total: seat.roadProject.totalTiles || seat.roadProject.pendingIds.length,
              stalledReason: seat.roadProject.stalledReason || null,
            }
          : null,
        scoutMission: side === ALLY && this.state.scoutMission
          ? {
              direction: this.state.scoutMission.direction,
              distance: this.state.scoutMission.distance,
              etaDays: this.state.scoutMission.etaDays,
              startDay: this.state.scoutMission.startDay,
              remainingDays: (() => {
                const sc = this.actors.actors.find((u) => u.id === this.state.scoutMission.unitId && u.hp > 0);
                return sc && sc.path?.length ? this.actors.estimatePathEtaDays?.(sc, sc.path) ?? null : 0;
              })(),
            }
          : null,
        lastSeenUnits: side === ALLY
          ? Object.values(this.state.lastSeenUnits || {})
              .filter((u) => !u.currentlyVisible)
              .slice(-10)
              .map((u) => ({ id: u.id, name: u.name, faction: u.faction, lastPlace: u.place, lastDay: u.lastDay }))
          : undefined,
        events: side === ALLY ? (this.state.structuredEvents || []).slice(-16) : undefined,
        caravans: side === ALLY
          ? this.actors.actors
            .filter((u) => u.role === 'seat_caravan' && u.seatId === ALLY && !u._settled)
            .map((u) => ({
              id: u.id,
              targetId: u.targetSettlementId,
              targetName: u.targetName,
              state: u.caravanState,
              label: u.tradeSpec?.label || '',
              province: u.provId,
            }))
          : undefined,
        seasonForecast: side === ALLY ? forecast : null,
        saltStatus: side === ALLY && seat ? (() => {
          const forageChk = this.sim.canSeatForageSalt?.(ALLY) || { ok: false, msg: '' };
          const storesSalt = Number((seat.resources?.salt || 0).toFixed(1));
          const needSalt = forecast?.saltNeed || 0;
          const gainSalt = forecast?.saltGain || 0;
          const low = storesSalt < Math.max(15, needSalt * 2);
          return {
            stores: storesSalt,
            seasonNeed: needSalt,
            seasonGain: gainSalt,
            bitterSaltUnlocked: Boolean(seat.bitterSaltUnlocked),
            saltLabor: seat.labor?.salt || 0,
            forageAvailable: Boolean(forageChk.ok),
            forageReason: forageChk.ok ? null : (forageChk.msg || null),
            warning: low
              ? (seat.bitterSaltUnlocked
                ? '存盐偏紧：可调拨劳力至 salt 煎熬苦盐（每户每季耗 5 木产 6 盐）、执行 forage_salt 荒滩寻盐，或修通官道后派商队买盐。'
                : '存盐偏紧：可执行 forage_salt 荒滩寻盐（耗 15 粮 8 木得 14 盐并解锁土法煎盐），或修通官道后派商队买盐。')
              : null,
          };
        })() : undefined,
        ownedUnits: ownUnits,
        visibleUnits,
        visibleSettlements: side === ALLY ? visibleSettlements : undefined,
        contact: Boolean(this.state.contact),
        alliance: diplo.relationKey === 'ally',
        allianceProposal: this.state.allianceProposal ? { ...this.state.allianceProposal } : null,
        diplomacy: diplo,
        playerKnownName: this.state.contact && pHome ? pHome.name : null,
        actions: actList,
        messages: this.state.contact ? this.state.messages.slice(-16) : [],
        receipts: this.state.receipts.slice(-8),
        intentions: this.state.intentions.slice(-6),
        foundingRevision: this.state.foundingRevision,
        needsDecision: this.shouldDecide(),
        ...(forAgent ? {} : {}),
      };
    }

    shouldDecide() {
      if (this.sim.phase !== 'playing' || !this.sim.playerSettlementId || !this.sim.companionSeat) return false;
      if (this.needsFounding()) return true;
      const lastPlayerMsg = this.state.messages.findLast((m) => m.side === 'player');
      if (lastPlayerMsg && lastPlayerMsg.id > (this.state.lastHandledMessageId || 0)) return true;
      if (this.state.allianceProposal?.status === 'pending' && this.state.allianceProposal.proposer === 'player') return true;
      if ((this.state.lastAlertSeq || 0) > (this.state.acknowledgedAlertSeq || 0)) return true;
      if ((this.sim.seasonCount || 0) > (this.state.lastDecidedSeason ?? -1)) return true;
      if (this.sim.totalDays >= (this.state.nextDecisionDay || 0)) return true;
      return false;
    }

    markDecisionCycle(waitDays = 30, seenPlayerMessageId = null) {
      const clamped = Math.max(10, Math.min(90, Math.round(Number(waitDays) || 30)));
      const handledId = seenPlayerMessageId ?? this.state.messages.findLast((m) => m.side === 'player')?.id ?? 0;
      this.state.lastHandledMessageId = Math.max(this.state.lastHandledMessageId || 0, handledId);
      this.state.acknowledgedAlertSeq = Math.max(this.state.acknowledgedAlertSeq || 0, this.state.lastAlertSeq || 0);
      this.state.lastDecidedSeason = this.sim.seasonCount || 0;
      this.state.nextDecisionDay = this.sim.totalDays + clamped;
    }

    execute(side, request) {
      if (!['player', ALLY].includes(side)) return fail('无法识别指令席位。');
      const reqId = request?.id;
      const reqTarget = request?.target ?? null;
      const reqUnit = request?.unitId ?? null;

      // 建邑动作：始终走引擎二次实时校验，即使候选在请求在途期间失效也绝不静默替换
      if (side === ALLY && reqId === 'found_settlement') {
        if (!this.needsFounding()) {
          const r = fail('该势力已建邑或尚未进入 AI 选址阶段。');
          this._pushReceipt(request, r);
          return r;
        }
        const preferredName = typeof request?.name === 'string' && request.name.trim()
          ? request.name.trim().slice(0, 16)
          : (this.state.personaCard?.name ? `${this.state.personaCard.name}邑` : null);
        const placed = this.sim.foundSeatSettlement(ALLY, reqTarget, { name: preferredName });
        if (!placed.ok) {
          this.state.foundingRevision = (this.state.foundingRevision || 0) + 1;
          this.state.lastAlertSeq += 1;
          const r = { ok: false, code: 'invalid_candidate', message: `候选地点（#${reqTarget}）已失效或冲突：${placed.msg}，需重新选择。` };
          this._pushReceipt({ id: 'found_settlement', label: `建邑 #${reqTarget}`, target: reqTarget }, r);
          this.record('founding_rejected', r.message);
          return r;
        }
        this.syncCompanionScout();
        this.updateSight(true);
        this.state.nextDecisionDay = this.sim.totalDays;
        const r = ok(placed.msg, { settlementId: placed.settlement.id });
        this._pushReceipt({ id: 'found_settlement', label: placed.msg, target: reqTarget }, r);
        this.record('found_settlement', placed.msg);
        return r;
      }

      const choice = this.actions(side).find((item) => item.id === reqId
        && item.target === reqTarget
        && (item.unitId ?? null) === reqUnit
        && (!request?.targetKey || item.targetKey === request.targetKey)
        && (!request?.sellKey || item.sellKey === request.sellKey)
        && (!request?.buyKey || item.buyKey === request.buyKey));
      if (!choice) {
        const r = fail('局势已变化，或该席位无权执行此动作。');
        this._pushReceipt(request, r);
        return r;
      }

      let res;
      switch (choice.id) {
        case 'labor_shift':
          res = this.sim.shiftSeatLabor(ALLY, choice.fromSlot, choice.toSlot, choice.count);
          if (res.ok) this.syncCompanionScout();
          break;
        case 'forage_salt':
          res = this.sim.executeSeatForageSalt(ALLY);
          break;
        case 'construct':
          res = this.sim.executeSeatConstruction(ALLY, choice.target, choice.targetKey ? { targetKey: choice.targetKey } : {});
          break;
        case 'set_tax':
          res = this.sim.executeSeatConstruction(ALLY, 'set_tax_rate', { taxRate: choice.target });
          break;
        case 'scout_move': {
          const scout = this.actors.actors.find((u) => u.id === choice.unitId && u.hp > 0);
          if (!scout) { res = { ok: false, msg: '斥候不在场。' }; break; }
          const path = this.actors.findPathAStar(scout.provId, choice.target, false);
          if (!path || path.length === 0) {
            res = { ok: false, msg: '目标不可达，斥候无法启程。' };
            break;
          }
          const dirObj = this.sim.getCompassDirection(scout.provId, choice.target);
          const direction = choice.direction || dirObj.label || '未知';
          const distance = path.length;
          const etaDays = this.actors.estimatePathEtaDays?.(scout, path) ?? null;
          const mv = this.actors.orderMove(scout.id, choice.target, {
            allowNonPlayer: true,
            quiet: true,
            singleOnly: true,
            precomputedPath: path,
          });
          if (!mv.ok) {
            res = { ok: false, msg: mv.reason || '斥候行进受阻。' };
            break;
          }
          this.state.scoutMission = {
            unitId: scout.id,
            targetId: choice.target,
            dirKey: choice.dirKey || dirObj.key,
            direction,
            distance,
            etaDays,
            startDay: this.sim.totalDays,
            discoveredDuringMission: [],
          };
          const etaText = Number.isFinite(etaDays) ? `预计 ${etaDays} 日` : '预计未知';
          const depMsg = `斥候出发：向${direction}探查，约 ${distance} 格，${etaText}。`;
          this._emitStructuredEvent('scout_departed', depMsg, { direction, distance, etaDays });
          res = { ok: true, msg: depMsg };
          break;
        }
        case 'dispatch_caravan': {
          res = this.actors.dispatchSeatCaravan(ALLY, choice.target, {
            sellKey: choice.sellKey,
            buyKey: choice.buyKey,
          });
          break;
        }
        case 'propose_alliance': {
          this.state.allianceProposal = { proposer: side, status: 'pending', day: this.sim.totalDays };
          this.state.lastAlertSeq += 1;
          const label = side === 'player' ? '宗社正式提出结盟，等待对方答复。' : `${this.getAiName()}正式提出结盟，等待宗社答复。`;
          res = { ok: true, msg: label };
          break;
        }
        case 'accept_alliance': {
          const home = this.getAiSettlement();
          const pact = home ? this.sim.formNpcAlliance(home.id, { acceptedContact: true }) : { ok: false, msg: '对方尚未立邑。' };
          if (!pact.ok) { res = { ok: false, msg: pact.msg }; break; }
          this.state.alliance = true;
          this.state.allianceProposal = { ...(this.state.allianceProposal || {}), status: 'accepted', decidedDay: this.sim.totalDays };
          this.state.lastAlertSeq += 1;
          res = { ok: true, msg: `双方正式缔结盟约，【${home.name}】已成为盟友。` };
          break;
        }
        case 'dissolve_alliance': {
          if (side !== 'player') { res = { ok: false, msg: '只有玩家可从此处解除盟约。' }; break; }
          res = this.sim.dissolveNpcAlliance(choice.target);
          if (res.ok) {
            this.state.alliance = false;
            this.state.allianceProposal = { ...(this.state.allianceProposal || {}), status: 'broken', brokenDay: this.sim.totalDays };
            this.state.lastAlertSeq += 1;
          }
          break;
        }
        case 'decline_alliance': {
          this.state.alliance = false;
          this.state.allianceProposal = { ...(this.state.allianceProposal || {}), status: 'declined', decidedDay: this.sim.totalDays };
          this.state.lastAlertSeq += 1;
          res = { ok: true, msg: side === 'player' ? '已婉拒对方结盟提议。' : `${this.getAiName()}婉拒了结盟提议。` };
          break;
        }
        default:
          res = { ok: false, msg: '未知沙盘陪玩指令。' };
      }

      const receipt = res.ok ? ok(res.msg || choice.label) : fail(res.msg || '动作执行失败。');
      this._pushReceipt(choice, receipt);
      if (receipt.ok) this.record(choice.id, receipt.message);
      return receipt;
    }

    step() {
      if (this.sim.phase !== 'playing') return;
      if (this.getAiSettlement()) {
        this.syncCompanionScout();
        this.updateSight(true);
        this._syncAllianceFact();

        // 斥候任务抵达 / 中途受阻判定（绝不误报抵达）
        const m = this.state.scoutMission;
        if (m) {
          const sc = this.actors.actors.find((u) => u.id === m.unitId && u.hp > 0);
          if (!sc) {
            this._emitStructuredEvent('scout_blocked', `侦察中止：向${m.direction}探查的斥候已撤编或失联。`, {
              direction: m.direction,
              reason: 'missing_unit',
            });
            this.state.scoutMission = null;
            this.state.hasPendingStateRefresh = true;
          } else if (sc.provId === m.targetId && (!sc.path || sc.path.length === 0)) {
            const found = m.discoveredDuringMission || [];
            const summary = found.length > 0
              ? `斥候已向${m.direction}抵达，途中发现：${found.join('、')}。`
              : `斥候已向${m.direction}抵达，在本次可见范围内未发现新聚落或部队。`;
            this._emitStructuredEvent('scout_arrived', summary, {
              direction: m.direction,
              discovered: found,
            });
            this.state.scoutMission = null;
            this.state.hasPendingStateRefresh = true;
          } else if ((!sc.path || sc.path.length === 0) && sc.provId !== m.targetId) {
            const repath = this.actors.findPathAStar(sc.provId, m.targetId, false);
            if (repath && repath.length > 0) {
              sc.path = repath;
            } else {
              this._emitStructuredEvent('scout_blocked', `侦察受阻：向${m.direction}探查途中路线受阻，未能抵达预定目标。`, {
                direction: m.direction,
                reason: 'path_blocked',
              });
              this.state.scoutMission = null;
              this.state.hasPendingStateRefresh = true;
            }
          }
        }

        // 引擎侧工程结算事件（完工 / 缺人停工 / 取消），仅通知不强制暂停
        if (typeof this.sim.drainSeatEngineEvents === 'function') {
          const engEvents = this.sim.drainSeatEngineEvents(ALLY);
          for (const ev of engEvents) {
            const emitted = this._emitStructuredEvent(ev.type, ev.summary, ev, ev.dedupKey);
            if (emitted) this.state.hasPendingStateRefresh = true;
          }
        }
      }
    }

    classifyBridgeNeed() {
      if (this.sim.phase !== 'playing' || !this.sim.playerSettlementId || !this.sim.companionSeat) {
        return { kind: 'none', reason: '' };
      }
      // 白名单：仅明确需要答复的大事才暂停
      if (this.needsFounding()) return { kind: 'blocking', reason: 'ai_founding' };
      if (this.state.allianceProposal?.status === 'pending' && this.state.allianceProposal.proposer === 'player') {
        return { kind: 'blocking', reason: 'formal_proposal' };
      }
      // 非阻塞通知：来信或一般侦察发现，不拦住真人操作
      const lastPlayerMsg = this.state.messages.findLast((m) => m.side === 'player');
      if (lastPlayerMsg && lastPlayerMsg.id > (this.state.lastHandledMessageId || 0)) {
        return { kind: 'non_blocking', reason: 'player_message' };
      }
      if ((this.state.pendingNonBlockingReasons || []).length > 0) {
        return { kind: 'non_blocking', reason: this.state.pendingNonBlockingReasons.join('+') };
      }
      // 例行复盘 / 工程完工 / 进度刷新：仅更新状态快照，不暂停、不新开 turnId
      if (
        this.state.hasPendingStateRefresh
        || (this.sim.seasonCount || 0) > (this.state.lastDecidedSeason ?? -1)
        || this.sim.totalDays >= (this.state.nextDecisionDay || 0)
      ) {
        return { kind: 'state_update', reason: 'routine_sync' };
      }
      return { kind: 'none', reason: '' };
    }

    _snapshotActions(actionsList) {
      return (actionsList || []).map((a) => ({
        id: a.id,
        label: a.label,
        target: a.target ?? null,
        unitId: a.unitId ?? null,
        ...(a.fromSlot ? { fromSlot: a.fromSlot, toSlot: a.toSlot, count: a.count } : {}),
        ...(a.sellKey ? { sellKey: a.sellKey, buyKey: a.buyKey } : {}),
        ...(a.targetKey ? { targetKey: a.targetKey } : {}),
        ...(a.dirKey ? { dirKey: a.dirKey, direction: a.direction, distance: a.distance, etaDays: a.etaDays } : {}),
      }));
    }

    buildBridgeStateUpdatePacket(reason = 'state_update') {
      const bridge = this.state.bridge || (this.state.bridge = this._createDefaultBridgeState());
      const view = this.observe(ALLY, true);
      bridge.stateVersion = (bridge.stateVersion || 0) + 1;
      this.state.hasPendingStateRefresh = false;
      if ((this.sim.seasonCount || 0) > (this.state.lastDecidedSeason ?? -1)) {
        this.state.lastDecidedSeason = this.sim.seasonCount || 0;
      }
      if (this.sim.totalDays >= (this.state.nextDecisionDay || 0)) {
        this.state.nextDecisionDay = this.sim.totalDays + 30;
      }
      const pt = bridge.pendingTurn;
      const packet = {
        protocol: 'hedong_external_bridge_v1',
        kind: pt ? (pt.blocking ? 'blocking_turn' : 'non_blocking_turn') : 'state_update',
        blocking: Boolean(pt?.blocking),
        paused: this.sim.speed === 0,
        sessionId: bridge.sessionId,
        turnId: pt ? pt.turnId : null,
        stateVersion: bridge.stateVersion,
        createdAt: new Date().toISOString(),
        reason: pt ? pt.reason : reason,
        seat: ALLY,
        view: pt ? { ...view, actions: pt.actions } : view,
        replyTemplate: pt ? {
          sessionId: bridge.sessionId,
          turnId: pt.turnId,
          action: pt.actions.length ? 0 : null,
          message: '',
          intent: '',
          waitDays: 30,
          ...(pt.phase === 'ai_founding' ? { name: '' } : {}),
        } : null,
      };
      this._lastBridgePacket = packet;
      return packet;
    }

    buildBridgeStatePacket(reason = 'decision', opts = {}) {
      const bridge = this.state.bridge || (this.state.bridge = this._createDefaultBridgeState());
      const blockingWhitelist = new Set(['ai_founding', 'formal_proposal', 'manual_wait', 'invalid_candidate_rechoose']);
      const isBlocking = typeof opts.blocking === 'boolean'
        ? opts.blocking
        : (blockingWhitelist.has(reason) || this.needsFounding());

      // 若已有未决轮次：普通/非阻塞不冲掉现有轮；新阻塞大事升级并作废旧非阻塞轮
      if (bridge.pendingTurn) {
        if (!isBlocking) {
          return this.buildBridgeStateUpdatePacket(reason);
        }
        if (bridge.pendingTurn.blocking && !opts.forceNew) {
          return this.getCurrentBridgePacket();
        }
        bridge.supersededTurns ||= [];
        bridge.supersededTurns.push(bridge.pendingTurn.turnId);
        if (bridge.supersededTurns.length > 64) bridge.supersededTurns.shift();
        bridge.pendingTurn = null;
      }

      const view = this.observe(ALLY, true);
      const snapActions = this._snapshotActions(view.actions);
      bridge.turnId = (bridge.turnId || 0) + 1;
      bridge.stateVersion = (bridge.stateVersion || 0) + 1;
      this.state.pendingNonBlockingReasons = [];
      this.state.hasPendingStateRefresh = false;
      const lastPlayerMsg = this.state.messages.findLast((m) => m.side === 'player');
      if (lastPlayerMsg) {
        this.state.lastHandledMessageId = Math.max(this.state.lastHandledMessageId || 0, lastPlayerMsg.id);
      }

      const createdAt = new Date().toISOString();
      if (isBlocking && this.sim.speed > 0) {
        bridge.prevSpeed = this.sim.speed;
        this.sim.setSpeed(0);
        bridge.pausedByBridge = true;
      }
      const packet = {
        protocol: 'hedong_external_bridge_v1',
        kind: isBlocking ? 'blocking_turn' : 'non_blocking_turn',
        blocking: isBlocking,
        paused: this.sim.speed === 0,
        sessionId: bridge.sessionId,
        turnId: bridge.turnId,
        stateVersion: bridge.stateVersion,
        createdAt,
        reason,
        seat: ALLY,
        view: { ...view, actions: snapActions },
        replyTemplate: {
          sessionId: bridge.sessionId,
          turnId: bridge.turnId,
          action: snapActions.length ? 0 : null,
          message: '',
          intent: '',
          waitDays: 30,
          ...(view.phase === 'ai_founding' ? { name: '' } : {}),
        },
      };
      bridge.pendingTurn = {
        turnId: packet.turnId,
        reason,
        blocking: isBlocking,
        createdAt,
        phase: view.phase,
        actions: snapActions,
      };
      this._lastBridgePacket = packet;
      this.record(
        'bridge_state',
        isBlocking
          ? `已生成第 #${packet.turnId} 轮阻塞决策（${reason}），时钟已暂停等待回复。`
          : `已推送第 #${packet.turnId} 轮非阻塞通知（${reason}），游戏继续运行。`
      );
      return packet;
    }

    skipPendingTurn(reason = 'player_skipped') {
      const bridge = this.state.bridge || (this.state.bridge = this._createDefaultBridgeState());
      const pt = bridge.pendingTurn;
      if (!pt) return { ok: false, code: 'no_pending_turn', message: '当前没有等待答复的轮次。' };
      bridge.skippedTurns ||= [];
      bridge.skippedTurns.push(pt.turnId);
      if (bridge.skippedTurns.length > 64) bridge.skippedTurns.shift();
      bridge.pendingTurn = null;
      this._lastBridgePacket = null;
      this.markDecisionCycle(30);
      if (bridge.pausedByBridge) {
        bridge.pausedByBridge = false;
        this.sim.setSpeed(bridge.prevSpeed || 1);
      }
      this.record('bridge_skip', `玩家跳过第 #${pt.turnId} 轮等待（${reason}），游戏已继续。`);
      return { ok: true, code: 'skipped', turnId: pt.turnId, message: `已跳过第 #${pt.turnId} 轮并恢复运行。` };
    }

    getCurrentBridgePacket() {
      if (this._lastBridgePacket && (!this.state.bridge?.pendingTurn || this.state.bridge.pendingTurn.turnId === this._lastBridgePacket.turnId)) {
        return this._lastBridgePacket;
      }
      if (!this.state.bridge?.pendingTurn) return this.buildBridgeStateUpdatePacket('snapshot');
      const pt = this.state.bridge.pendingTurn;
      const view = this.observe(ALLY, true);
      return {
        protocol: 'hedong_external_bridge_v1',
        kind: pt.blocking ? 'blocking_turn' : 'non_blocking_turn',
        blocking: Boolean(pt.blocking),
        paused: this.sim.speed === 0,
        sessionId: this.state.bridge.sessionId,
        turnId: pt.turnId,
        stateVersion: this.state.bridge.stateVersion || 0,
        createdAt: pt.createdAt,
        reason: pt.reason,
        seat: ALLY,
        view: { ...view, actions: pt.actions },
        replyTemplate: {
          sessionId: this.state.bridge.sessionId,
          turnId: pt.turnId,
          action: pt.actions.length ? 0 : null,
          message: '',
          intent: '',
          waitDays: 30,
          ...(pt.phase === 'ai_founding' ? { name: '' } : {}),
        },
      };
    }

    applyBridgeCommand(rawCmd) {
      const bridge = this.state.bridge || (this.state.bridge = this._createDefaultBridgeState());
      let cmd = rawCmd;
      if (typeof rawCmd === 'string') {
        const cleaned = rawCmd.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi, '');
        try { cmd = JSON.parse(cleaned); } catch {
          return { ok: false, code: 'invalid_json', message: '外部指令不是有效 JSON。' };
        }
      }
      if (!cmd || typeof cmd !== 'object') {
        return { ok: false, code: 'invalid_json', message: '外部指令格式无效。' };
      }
      if (String(cmd.sessionId || '') !== bridge.sessionId) {
        return {
          ok: false,
          code: 'session_mismatch',
          sessionId: bridge.sessionId,
          message: `局号不匹配（当前局号 ${bridge.sessionId}，收到 ${cmd.sessionId || '空'}），已拒绝执行。`,
        };
      }
      const turnId = Number(cmd.turnId);
      if (!Number.isInteger(turnId)) {
        return { ok: false, code: 'invalid_turn', sessionId: bridge.sessionId, message: '缺少有效的决策编号 turnId。' };
      }
      if ((bridge.consumedTurns || []).includes(turnId)) {
        return {
          ok: false,
          code: 'duplicate_turn',
          sessionId: bridge.sessionId,
          turnId,
          message: `决策编号 #${turnId} 已执行过，已自动去重忽略。`,
        };
      }
      if ((bridge.skippedTurns || []).includes(turnId)) {
        return {
          ok: false,
          code: 'skipped_turn',
          sessionId: bridge.sessionId,
          turnId,
          message: `决策编号 #${turnId} 已被玩家跳过，指令未执行。`,
        };
      }
      if ((bridge.supersededTurns || []).includes(turnId)) {
        return {
          ok: false,
          code: 'superseded_turn',
          sessionId: bridge.sessionId,
          turnId,
          expectedTurnId: bridge.pendingTurn?.turnId ?? null,
          message: `决策编号 #${turnId} 已被新大事取代，请改用第 #${bridge.pendingTurn?.turnId ?? '新'} 轮。`,
        };
      }
      const pending = bridge.pendingTurn;
      if (!pending || pending.turnId !== turnId) {
        return {
          ok: false,
          code: 'stale_turn',
          sessionId: bridge.sessionId,
          turnId,
          expectedTurnId: pending?.turnId ?? null,
          message: pending
            ? `决策编号不匹配（当前等待 #${pending.turnId}，收到 #${turnId}），已拒绝旧指令。`
            : '当前没有等待执行的外部决策轮次。',
        };
      }

      const actIdx = cmd.action === undefined ? null : cmd.action;
      if (!(actIdx === null || Number.isInteger(actIdx))) {
        return { ok: false, code: 'invalid_action', sessionId: bridge.sessionId, turnId, message: 'action 须为整数下标或 null。' };
      }
      // 始终按本轮快照 pending.actions 解析下标，绝不拿旧下标去读新列表
      const selected = actIdx === null ? null : pending.actions[actIdx];
      if (actIdx !== null && !selected) {
        return { ok: false, code: 'action_out_of_range', sessionId: bridge.sessionId, turnId, message: 'action 下标超出本轮合法选项范围。' };
      }
      if (pending.phase === 'ai_founding' && !selected) {
        return { ok: false, code: 'founding_required', sessionId: bridge.sessionId, turnId, message: '建邑阶段须从合法候选中择一落脚点。' };
      }

      // 非阻塞轮次游戏仍在运行：执行前二次复查该快照动作与目标在当前是否仍合法
      if (selected && pending.phase !== 'ai_founding') {
        const liveMatch = this.actions(ALLY).find((item) => item.id === selected.id
          && item.target === selected.target
          && (item.unitId ?? null) === (selected.unitId ?? null)
          && (!selected.targetKey || item.targetKey === selected.targetKey)
          && (!selected.sellKey || item.sellKey === selected.sellKey)
          && (!selected.buyKey || item.buyKey === selected.buyKey));
        if (!liveMatch) {
          bridge.consumedTurns ||= [];
          bridge.consumedTurns.push(turnId);
          bridge.pendingTurn = null;
          this._lastBridgePacket = null;
          if (bridge.pausedByBridge) {
            bridge.pausedByBridge = false;
            this.sim.setSpeed(bridge.prevSpeed || 1);
          }
          const expiredReceipt = {
            protocol: 'hedong_external_bridge_v1',
            sessionId: bridge.sessionId,
            turnId,
            ok: false,
            code: 'action_expired',
            message: `原选动作「${selected.label}」在等待期间已失效，已拒绝执行（未替换为其他动作）。`,
            day: this.sim.totalDays,
          };
          bridge.lastReceipt = expiredReceipt;
          this._pushReceipt(selected, expiredReceipt);
          return expiredReceipt;
        }
      }

      bridge.consumedTurns ||= [];
      bridge.consumedTurns.push(turnId);
      if (bridge.consumedTurns.length > 128) bridge.consumedTurns.shift();

      const customName = typeof cmd.name === 'string' ? cmd.name.trim().slice(0, 16) : '';
      const execReq = selected ? { ...selected, ...(customName ? { name: customName } : {}) } : null;
      const result = execReq ? this.execute(ALLY, execReq) : null;
      const intent = typeof cmd.intent === 'string' ? cmd.intent.trim().slice(0, 240) : '';
      const msg = typeof cmd.message === 'string' ? cmd.message.trim().slice(0, 500) : '';
      const waitDays = Number.isInteger(cmd.waitDays) ? Math.max(10, Math.min(90, cmd.waitDays)) : 30;
      if (intent) this.remember(intent);

      if (result?.ok === false) {
        bridge.pendingTurn = null;
        this._lastBridgePacket = null;
        let nextPacket = null;
        if (result.code === 'invalid_candidate' && this.needsFounding()) {
          // 候选失效或冲突：绝不静默代选，生成新一轮候选请外部陪玩重选
          nextPacket = this.buildBridgeStatePacket('invalid_candidate_rechoose');
        }
        const receiptObj = {
          protocol: 'hedong_external_bridge_v1',
          sessionId: bridge.sessionId,
          turnId,
          ok: false,
          code: result.code || 'execution_failed',
          message: result.message,
          nextTurnId: nextPacket?.turnId ?? null,
          day: this.sim.totalDays,
        };
        bridge.lastReceipt = receiptObj;
        return { ...receiptObj, nextPacket };
      }

      // 聊天与结盟严格分离：有接触即允许中立聊天，口头表态绝不直接改写盟约状态
      if (msg && this.state.contact) {
        this.post(ALLY, msg);
      }
      bridge.pendingTurn = null;
      this._lastBridgePacket = null;
      if (pending.phase === 'ai_founding') {
        this.state.lastDecidedSeason = this.sim.seasonCount || 0;
        this.state.nextDecisionDay = this.sim.totalDays + Math.max(10, Math.min(90, waitDays || 15));
      } else {
        this.markDecisionCycle(waitDays);
      }
      if (bridge.pausedByBridge) {
        bridge.pausedByBridge = false;
        this.sim.setSpeed(bridge.prevSpeed || 1);
      }
      const summaryMsg = result?.message || (msg ? '已收到外部陪玩回信' : '外部陪玩本轮选择观望待时');
      const receiptObj = {
        protocol: 'hedong_external_bridge_v1',
        sessionId: bridge.sessionId,
        turnId,
        ok: true,
        code: 'applied',
        message: summaryMsg,
        diplomacy: this.getDiplomaticStatus(),
        day: this.sim.totalDays,
      };
      bridge.lastReceipt = receiptObj;
      return receiptObj;
    }
  }

  return { CompanionCampaign, SandboxCompanionCampaign, normalizePersonaCard };
})();
