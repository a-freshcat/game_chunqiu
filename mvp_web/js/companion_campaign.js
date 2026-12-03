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

  class CompanionBriefing {
    constructor(campaign) { this.campaign = campaign; }

    get state() {
      return this.campaign.state.intelligence ??= {
        sequence: 0, alert: 0, acknowledged: 0, events: [], units: {}, targets: {}, battles: {}, receipts: [], intentions: [],
      };
    }

    record(type, detail, alert = true) {
      const state = this.state;
      const event = { seq: ++state.sequence, day: this.campaign.sim.totalDays, type, ...detail };
      state.events.push(event);
      if (state.events.length > 96) state.events.shift();
      if (alert) state.alert = event.seq;
    }

    ownOrAllied(unit) {
      return unit.faction === ALLY || (this.campaign.state.alliance && unit.faction === 'player');
    }

    watch(war) {
      const c = this.campaign;
      const state = this.state;
      const current = Object.create(null);
      for (const unit of c.actors.actors) {
        const own = unit.faction === ALLY;
        const friendly = this.ownOrAllied(unit);
        const enemy = Boolean(war && c.state.alliance && unit.faction === war.enemy);
        if (unit.hp <= 0 || (!own && !c.visible.has(unit.provId))
            || (!own && !((friendly || enemy) && MILITARY.has(unit.role)))) continue;
        const id = unit.id;
        const place = c.sim.provById.get(unit.provId)?.name;
        const info = { name: unit.name, faction: unit.faction };
        const detail = { unitId: id, ...info, place };
        const previous = Object.hasOwn(state.units, id) ? state.units[id] : null;
        const goal = unit.path?.at(-1);
        const knownGoal = friendly && (own || c.visible.has(goal)) ? goal : undefined;
        const retreating = friendly && Boolean(unit.retreatingToAnchor || unit.deployment?.returning);
        current[id] = { ...info, goal: knownGoal ?? null, retreating };
        if (enemy && previous?.faction !== unit.faction) this.record('enemy_seen', detail);
        if (friendly && knownGoal != null && previous?.goal == null) this.record('march_started', detail, false);
        if (friendly && previous?.goal != null && previous.goal === unit.provId && goal == null) {
          this.record('arrived', detail);
        }
        if (retreating && !previous?.retreating) this.record('retreating', detail);
      }
      for (const [id, previous] of Object.entries(state.units)) {
        if (!Object.hasOwn(current, id) && previous.faction === war?.enemy && c.state.alliance) {
          this.record('lost_contact', { unitId: id, name: previous.name, faction: previous.faction });
        }
      }
      state.units = current;
      if (c.state.alliance && c.state.warOffer?.status === 'pending' && state.invitation !== c.state.warOffer.id) {
        state.invitation = c.state.warOffer.id;
        this.record('war_invitation', { warId: state.invitation, side: 'player' });
      }
      if (c.state.warOffer?.status !== 'pending') state.invitation = null;
      if (c.state.alliance && state.war && state.war !== war?.id) {
        const ended = c.ledger.find(state.war);
        if (ended?.status === 'closed') this.record('war_closed', { warId: ended.id, result: ended.talks.at(-1)?.reason });
      }
      state.war = c.state.alliance ? (war?.id ?? null) : null;
      if (!war || !c.state.alliance) return;
      for (const target of war.targets) {
        const site = c.sim.settlementById.get(target.id);
        if (!site || !c.visible.has(site.anchor_id)) continue;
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
        observedDay: known?.day ?? null, visible: Boolean(site && this.campaign.visible.has(site.anchor_id)) };
    }

    battle(combat, result, sightCurrent = false) {
      const c = this.campaign;
      const members = [combat.player, combat.enemy].filter(Boolean);
      const sides = [...(combat.playerUnits || []), ...(combat.enemyUnits || [])].map((u) => u.warFaction);
      const participant = (side) => sides.includes(side) || members.some((u) => u.faction === side);
      const own = participant(ALLY);
      if (!own && !(c.state.alliance && participant('player'))) return;
      const key = combat.id;
      const known = this.state.battles[key];
      if (known?.result === result) return;
      if (!sightCurrent) c.updateSight(false);
      if (!own && !c.visible.has(combat.prov?.id)) return;
      const type = result === '交锋中' ? 'battle_started' : ['撤退', '败退'].includes(result) ? 'battle_retreat' : 'battle_ended';
      this.state.battles[key] = { result, day: c.sim.totalDays };
      const ids = Object.keys(this.state.battles);
      if (ids.length > 96) delete this.state.battles[ids[0]];
      this.record(type, { battleId: key, result, resultFor: combat.player?.faction, place: combat.prov?.name,
        units: members.map((u) => ({ unitId: u.id, name: u.name, faction: u.faction })) });
    }

    receipt(request, result, alert = false) {
      const { id, target, unitId } = request;
      const receipt = { day: this.campaign.sim.totalDays, action: id, target, unitId, ok: result.ok, message: result.message };
      this.state.receipts.push(receipt);
      if (this.state.receipts.length > 12) this.state.receipts.shift();
      if (!result.ok) this.record('order_failed', receipt, alert);
    }

    remember(text) {
      if (!text) return;
      this.state.intentions.push({ day: this.campaign.sim.totalDays, text });
      if (this.state.intentions.length > 8) this.state.intentions.shift();
    }

    summary(own) {
      const state = this.state;
      const c = this.campaign;
      const orders = own.flatMap((unit) => {
        const order = Object.hasOwn(c.state.orders, unit.id) ? c.state.orders[unit.id] : null;
        const action = order?.id || (unit.role === 'companion_scout'
          ? (c.state.offer === 'travelling' ? 'envoy' : 'scout') : 'march');
        return order || unit.path?.length
          ? [{ unitId: unit.id, action, target: order?.target ?? unit.path.at(-1),
            phase: unit.deployedInCombatId ? '交战' : unit.path?.length ? '行军' : '等待' }] : [];
      });
      const unseen = state.events.filter((event) => event.seq > state.acknowledged);
      return { through: state.sequence, alert: state.alert, changes: unseen.slice(-32),
        omitted: Math.max(0, state.sequence - state.acknowledged - Math.min(32, unseen.length)),
        coordination: { intentions: state.intentions, orders, receipts: state.receipts,
        outcomes: state.events.filter((e) => ['arrived', 'objective_changed', 'battle_retreat', 'battle_ended', 'war_closed'].includes(e.type)).slice(-8) } };
    }

    lookup(query) {
      const c = this.campaign;
      if (query.kind === 'chronicle') {
        return { kind: 'chronicle', events: this.state.events.slice(-24) };
      }
      const unit = c.unit(query.id);
      if (!unit || (unit.faction !== ALLY && !c.visible.has(unit.provId))) {
        return { kind: 'unit', id: query.id, available: false, status: '当前无法确认该部队。' };
      }
      return { kind: 'unit', available: true, id: unit.id, name: unit.name, faction: unit.faction,
        troops: unit.hp, place: c.sim.provById.get(unit.provId)?.name,
        fighting: Boolean(unit.deployedInCombatId), marching: Boolean(unit.path?.length) };
    }
  }

  class CompanionCampaign {
    constructor(sim, actors, events, ledger, mode) {
      this.sim = sim;
      this.actors = actors;
      this.events = events;
      this.ledger = ledger;
      this.mode = mode;
      if (mode === 'companion') {
        this.briefing = new CompanionBriefing(this);
        this.ledger.onBattleObserved = (combat, result) => this.briefing.battle(combat, result);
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

    observe(side, forAgent = true) {
      const briefing = side === ALLY && forAgent ? this.briefing : null;
      if (briefing) {
        this.updateSight(false);
        for (const combat of this.actors.combats) briefing.battle(combat, '交锋中', true);
      }
      const own = this.actors.actors.filter((unit) => unit.faction === side && unit.hp > 0);
      const seen = side === ALLY ? this.visible : this.sim.visibleProvIds;
      const home = this.sim.settlementById.get(side === ALLY ? HOME : this.sim.playerSettlementId);
      const asUnit = (unit) => ({ id: unit.id, name: unit.name, troops: unit.hp, province: unit.provId,
        ...(briefing ? { faction: unit.faction } : {}),
        place: this.sim.provById.get(unit.provId)?.name, fighting: Boolean(unit.deployedInCombatId),
        marching: Boolean(unit.path?.length) });
      const war = this.activeWar();
      briefing?.watch(war);
      return { side, day: this.sim.totalDays, home: home?.name,
        stores: side === ALLY ? home?.stock : this.sim.resources,
        ownedUnits: own.map(asUnit), visibleUnits: this.actors.actors.filter((unit) =>
          unit.faction !== side && unit.hp > 0 && seen.has(unit.provId)).slice(0, 28).map(asUnit),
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
      if (side === ALLY && this.briefing) this.updateSight(false);
      const receipt = this.applyCommand(side, request);
      if (side === ALLY && this.briefing && request?.id) this.briefing.receipt(request, receipt);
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
      return ok(choice.label + '。');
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
        const tracked = this.briefing && (unit?.faction === ALLY || (!unit && unitId === 'alliance_army'));
        const seen = target && (unit?.faction === ALLY ? this.visible.has(target.provId) : this.sim.isVisible(target.provId));
        const warActive = this.ledger.find(order.war)?.status === 'active';
        if (tracked && (!unit || !warActive)) {
          delete this.state.orders[unitId];
          if (plan) plan.status = unit ? '战事已结' : '协军已离场';
          continue;
        }
        if (tracked && !seen) {
          if (unit.deployedInCombatId) continue;
          if (unit.provId === order.lastSeen) {
            delete this.state.orders[unitId];
            if (plan) plan.status = '失去接触';
            this.post(ALLY, '我军已到最后发现的位置，当前无法确认目标去向。');
          } else if (unit.path.at(-1) !== order.lastSeen) {
            const result = this.move(unit, order.lastSeen);
            if (!result.ok) {
              delete this.state.orders[unitId];
              if (plan) plan.status = '行军受阻';
              this.briefing.receipt({ ...order, unitId }, fail(result.reason), true);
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

  return { CompanionCampaign };
})();
